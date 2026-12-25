import { createHash, randomBytes, scrypt } from 'node:crypto';
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { type Gear, type GearChange, changeGear } from '../src/hero/gear';
import { type Build, buildOf, changeTree, type Hero, learn, levelOf, newHero, noteWin, readHero } from '../src/hero/hero';
import type { Boss } from '../src/sim/bosses';
import type { Role } from '../src/sim/roles';
import { newWords, readWords } from './words';

/** Changes go to the file this often, in ms. */
const SAVE_EVERY = 2000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The days of which a copy is kept. */
const COPIES = 7;
const COPY = /^heroes-\d{4}-\d\d-\d\d\.db$/;
/** A hero who never learned anything is forgotten after this long without a visit. */
const FORGET_AFTER = 30 * DAY;
/**
 * For this long, a new file takes over what the browsers remember of their
 * heroes, so that nobody starts over when the file did not move along.
 */
const MOVING_IN = 7 * DAY;
const VERSION = 1;

/** Nobody needs their code this often, and nobody finds one by trying with this few. */
const CHANCES = { inAll: 300, each: 12, per: HOUR };
/** New heroes, for a whole school behind one address. */
const BEGINNERS = { inAll: 2000, each: 60, per: HOUR };

const TABLES = `
  CREATE TABLE IF NOT EXISTS heroes (
    id INTEGER PRIMARY KEY,
    data TEXT NOT NULL,
    words TEXT NOT NULL UNIQUE,
    seen INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS keys (
    hash TEXT PRIMARY KEY,
    hero INTEGER NOT NULL REFERENCES heroes ON DELETE CASCADE
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS keys_of_hero ON keys (hero);
  CREATE TABLE IF NOT EXISTS facts (name TEXT PRIMARY KEY, value ANY NOT NULL) STRICT, WITHOUT ROWID;
`;

/** Counts what each address asks for, and says when that is too much. */
class Limit {
  private counts = new Map<string, number>();
  private total = 0;
  private endsAt = 0;

  constructor(private readonly most: { inAll: number; each: number; per: number }) {}

  allows(address: string, now = Date.now()): boolean {
    if (now >= this.endsAt) {
      this.counts.clear();
      this.total = 0;
      this.endsAt = now + this.most.per;
    }
    return this.total < this.most.inAll && (this.counts.get(address) ?? 0) < this.most.each;
  }

  count(address: string): void {
    this.total += 1;
    this.counts.set(address, (this.counts.get(address) ?? 0) + 1);
  }
}

interface Open {
  id: number;
  hero: Hero;
  isChanged: boolean;
  usedAt: number;
}

/** What a browser gets to know about its hero. Nobody can find out the key or the words from the file. */
export interface Welcome {
  key: string;
  words: string;
  hero: Hero;
}

const hashOf = (key: string) => createHash('sha256').update(key).digest('base64url');

/**
 * Keeps the heroes of everyone in one small file in `folder`, and copies of the
 * last days next to it. Without a folder, or when it cannot write there, it only
 * remembers them until it stops.
 */
export class Heroes {
  /** Whether the heroes are still there after a restart. */
  readonly areKept: boolean;
  private readonly database: DatabaseSync;
  private readonly open = new Map<number, Open>();
  private readonly guesses = new Limit(CHANCES);
  private readonly beginners = new Limit(BEGINNERS);
  private readonly salt: string;
  private readonly startedAt: number;
  private readonly known = new Map<string, StatementSync>();
  private readonly timers = [setInterval(() => this.save(), SAVE_EVERY), setInterval(() => this.tidy(), HOUR)];

  constructor(private readonly folder?: string) {
    let database: DatabaseSync | undefined;
    if (folder) {
      try {
        mkdirSync(join(folder, 'copies'), { recursive: true });
        database = prepare(join(folder, 'heroes.db'));
      } catch (error) {
        console.error(`Heroes are NOT kept: ${join(folder, 'heroes.db')} cannot be used. DEPLOY.md says what to do.`, error);
      }
    } else console.warn('Heroes are NOT kept: HEROES names no folder for them.');
    this.areKept = database !== undefined;
    this.database = database ?? prepare(':memory:');
    this.salt = this.fact('salt', randomBytes(16).toString('base64url'));
    this.startedAt = this.fact('startedAt', Date.now());
    this.tidy();
  }

  /** Begins a new hero. A new file goes on with a hero that a browser remembers. Gives nothing if there have been too many. */
  async begin(address: string, remembered?: unknown): Promise<Welcome | undefined> {
    if (!this.beginners.allows(address)) return undefined;
    this.beginners.count(address);
    const isNew = !this.areKept || Date.now() - this.startedAt < MOVING_IN;
    const hero = (isNew && readHero(remembered)) || newHero();
    const { words, hash } = await this.freshWords();
    const { lastInsertRowid } = this.run('INSERT INTO heroes (data, words, seen) VALUES (?, ?, ?)', JSON.stringify(hero), hash, Date.now());
    return { key: this.addKey(Number(lastInsertRowid)), words, hero };
  }

  /** Finds the hero that a browser has the key to. */
  find(key: string): number | undefined {
    const row = this.get('SELECT hero FROM keys WHERE hash = ?', hashOf(key));
    return row && this.load(Number(row.hero)) ? Number(row.hero) : undefined;
  }

  /** Gives another key to somebody who knows the four words. */
  async openWith(typed: string, address: string): Promise<Welcome | 'wrong' | 'wait'> {
    if (!this.guesses.allows(address)) return 'wait';
    // It counts right away, so that asking many times at once does not help.
    this.guesses.count(address);
    const words = readWords(typed);
    const row = words && this.get('SELECT id FROM heroes WHERE words = ?', await this.hashWords(words));
    const hero = row && this.load(Number(row.id));
    return hero ? { key: this.addKey(hero.id), words, hero: hero.hero } : 'wrong';
  }

  /** Makes a new code for a hero. The old one and the keys of all other browsers stop working. */
  async changeWords(id: number, key: string): Promise<string> {
    const { words, hash } = await this.freshWords();
    this.run('UPDATE heroes SET words = ? WHERE id = ?', hash, id);
    this.run('DELETE FROM keys WHERE hero = ? AND hash <> ?', id, hashOf(key));
    return words;
  }

  heroOf(id: number): Hero {
    return this.load(id)?.hero ?? newHero();
  }

  buildOf(id: number, role: Role): Build {
    return buildOf(this.heroOf(id), role);
  }

  learned(id: number, experience: number, boss?: Boss): void {
    const one = this.load(id);
    if (!one) return;
    learn(one.hero, experience);
    if (boss) noteWin(one.hero, boss);
    one.isChanged = true;
  }

  /** Lets somebody change a hero, and notes that they may have. */
  change<T>(id: number, change: (hero: Hero) => T): T | undefined {
    const one = this.load(id);
    if (!one) return undefined;
    const { changes } = one.hero.gear;
    const result = change(one.hero);
    if (one.hero.gear.changes !== changes) one.isChanged = true;
    return result;
  }

  /** Does what a player asks for with their items, and says how they are then, and whether it could be done. */
  changeGear(id: number, change: GearChange): { isDone: boolean; gear: Gear } | undefined {
    return this.change(id, (hero) => ({ isDone: changeGear(hero.gear, levelOf(hero), change, Math.random), gear: hero.gear }));
  }

  changeTree(id: number, role: Role, nodes: number[]): boolean {
    const one = this.load(id);
    if (!one || !changeTree(one.hero, role, nodes)) return false;
    return (one.isChanged = true);
  }

  /** Writes down everything that has changed. */
  save(): void {
    const changed = [...this.open.values()].filter(({ isChanged }) => isChanged);
    const now = Date.now();
    try {
      if (changed.length > 0) {
        this.database.exec('BEGIN');
        for (const { id, hero } of changed) this.run('UPDATE heroes SET data = ?, seen = ? WHERE id = ?', JSON.stringify(hero), now, id);
        this.database.exec('COMMIT');
      }
      for (const one of changed) one.isChanged = false;
    } catch (error) {
      if (this.database.isTransaction) this.database.exec('ROLLBACK');
      // A full disk may have space again the next time.
      console.error('The heroes could not be saved. The next try is in a moment.', error);
    }
    for (const { id, usedAt, isChanged } of this.open.values()) if (!isChanged && now - usedAt > HOUR) this.open.delete(id);
  }

  close(): void {
    for (const timer of this.timers) clearInterval(timer);
    this.save();
    this.database.close();
  }

  /** Forgets who never played, and makes the copy of the day. */
  private tidy(now = Date.now()): void {
    try {
      const { gear, ...older } = newHero();
      // Heroes looked different before there was equipment.
      for (const blank of [{ ...older, gear }, older]) this.run('DELETE FROM heroes WHERE seen < ? AND data = ?', now - FORGET_AFTER, JSON.stringify(blank));
      if (this.folder && this.areKept) this.copy(join(this.folder, 'copies'), new Date(now).toISOString().slice(0, 10));
    } catch (error) {
      console.error('There is no copy of the heroes for today.', error);
    }
  }

  private copy(folder: string, day: string): void {
    const name = `heroes-${day}.db`;
    if (readdirSync(folder).includes(name)) return;
    const unfinished = join(folder, 'unfinished.db');
    rmSync(unfinished, { force: true });
    this.run('VACUUM INTO ?', unfinished);
    renameSync(unfinished, join(folder, name));
    const copies = readdirSync(folder).filter((one) => COPY.test(one)).sort();
    for (const old of copies.slice(0, -COPIES)) rmSync(join(folder, old));
  }

  private load(id: number): Open | undefined {
    let one = this.open.get(id);
    if (!one) {
      const row = this.get('SELECT data FROM heroes WHERE id = ?', id);
      const hero = row && readHero(JSON.parse(String(row.data)));
      if (!hero) return undefined;
      this.open.set(id, (one = { id, hero, isChanged: false, usedAt: 0 }));
      this.run('UPDATE heroes SET seen = ? WHERE id = ?', Date.now(), id);
    }
    one.usedAt = Date.now();
    return one;
  }

  private addKey(id: number): string {
    const key = randomBytes(32).toString('base64url');
    this.run('INSERT INTO keys (hash, hero) VALUES (?, ?)', hashOf(key), id);
    return key;
  }

  private async freshWords(): Promise<{ words: string; hash: string }> {
    for (;;) {
      const words = newWords();
      const hash = await this.hashWords(words);
      if (!this.get('SELECT id FROM heroes WHERE words = ?', hash)) return { words, hash };
    }
  }

  /** Four words are few enough to try them all, so this takes a while on purpose. */
  private hashWords(words: string): Promise<string> {
    return new Promise((resolve, reject) => {
      scrypt(words, this.salt, 24, (error, hash) => (error ? reject(error) : resolve(hash.toString('base64url'))));
    });
  }

  /** Something that the file knows about itself, which it learns when it is new. */
  private fact<T extends string | number>(name: string, first: T): T {
    this.run('INSERT OR IGNORE INTO facts (name, value) VALUES (?, ?)', name, first);
    return this.get('SELECT value FROM facts WHERE name = ?', name)!.value as T;
  }

  private get(sql: string, ...values: (string | number)[]) {
    return this.statement(sql).get(...values);
  }

  private run(sql: string, ...values: (string | number)[]) {
    return this.statement(sql).run(...values);
  }

  private statement(sql: string): StatementSync {
    let statement = this.known.get(sql);
    if (!statement) this.known.set(sql, (statement = this.database.prepare(sql)));
    return statement;
  }
}

function prepare(path: string): DatabaseSync {
  const database = new DatabaseSync(path);
  try {
    const { user_version: version } = database.prepare('PRAGMA user_version').get()!;
    if (Number(version) > VERSION) throw new Error('It was written by a newer version of the game.');
    database.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; ${TABLES} PRAGMA user_version = ${VERSION};`);
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}
