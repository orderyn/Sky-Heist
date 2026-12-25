import { changeGear, type GearChange, readGear } from '../hero/gear';
import { changeTree, type Hero, levelOf, newHero, readHero } from '../hero/hero';
import { attempt } from './checks';
import type { Role } from '../sim/roles';

/** Where a browser remembers things between visits. */
export interface Memory {
  recall(name: string): string | undefined;
  store(name: string, value: string): void;
}

/** What came of opening a hero with four words. */
export type Opened = 'opened' | 'wrong' | 'wait' | 'unreachable';

/** What a browser remembers of its hero. */
interface Note {
  hero: unknown;
  /** Only with a server that keeps the hero. The words are for other devices. */
  key?: unknown;
  words?: unknown;
}

/** A server that takes longer than this is not there, in ms. */
const PATIENCE = 8000;

/**
 * Keeps this player's hero from one visit to the next. A server does that if
 * there is one that can. Everywhere else, the hero lives in this browser.
 */
export class Keeper {
  /** Always the same object, which changes as the player learns. */
  readonly hero: Hero = newHero();
  /** Whether a server keeps the hero. */
  hasServer = false;
  /** The server keeps the hero, but has not answered. */
  isLost = false;
  key: string | undefined;
  words: string | undefined;
  /** What this browser remembers right now. */
  private written = '';

  constructor(
    private readonly memory: Memory,
    /** Where the server would be. There is none on a Claude page. */
    private readonly address?: string,
    private readonly ask: typeof fetch = (...asked) => fetch(...asked),
  ) {
    const note = parse(memory.recall('hero')) as Note | undefined;
    this.take(readHero(note?.hero));
    if (typeof note?.key === 'string') this.key = note.key;
    if (typeof note?.words === 'string') this.words = note.words;
    this.isLost = this.key !== undefined;
  }

  /** Finds the server and the hero there, or begins a new one. */
  async start(): Promise<void> {
    if (!this.address) {
      this.isLost = false;
      return;
    }
    if (this.key && (await this.refresh()) !== 'unknown') return;
    // A new server goes on with what this browser remembers.
    const answer = await this.post('', { hero: this.hero });
    const { key, words } = answer?.body ?? {};
    if (typeof key !== 'string' || !this.take(readHero(answer!.body.hero))) return;
    Object.assign(this, { key, words, hasServer: true, isLost: false });
    this.save();
  }

  /** Asks the server for the hero as it is there. */
  async refresh(): Promise<'known' | 'unknown' | 'unreachable'> {
    if (!this.key || !this.address) return 'unreachable';
    const answer = await this.request('');
    if (answer?.status === 401) return 'unknown';
    const hero = answer?.status === 200 ? readHero(answer.body.hero) : undefined;
    this.isLost = !hero;
    if (!hero) return 'unreachable';
    this.hasServer = true;
    this.take(hero);
    this.save();
    return 'known';
  }

  /** Changes the skill tree of one role. It counts right away, and goes back if the server says no. */
  async changeTree(role: Role, nodes: number[]): Promise<boolean> {
    if (!changeTree(this.hero, role, nodes)) return false;
    this.save();
    if (!this.hasServer) return true;
    const answer = await this.post('/tree', { role, nodes });
    if (answer?.status === 200) {
      // Taking nodes back costs shards, and the server knows best how many are left.
      this.takeGear(answer.body.hero?.gear);
      this.save();
      return true;
    }
    // What the server has may be newer than the change. It counts either way.
    await this.refresh();
    return false;
  }

  /** Does something with an item. Only the server knows what comes of it, if there is one. */
  async changeGear(change: GearChange): Promise<boolean> {
    const { hero } = this;
    let isDone: boolean;
    if (this.hasServer) {
      const answer = await this.post('/gear', change);
      this.takeGear(answer?.body.gear);
      isDone = answer?.status === 200;
    } else isDone = changeGear(hero.gear, levelOf(hero), change, Math.random);
    this.save();
    return isDone;
  }

  /** Goes on with the hero that has this code. */
  async open(typed: string): Promise<Opened> {
    const answer = await this.post('/open', { words: typed });
    if (answer?.status === 429) return 'wait';
    if (answer?.status === 404 || answer?.status === 400) return 'wrong';
    const { key, words } = answer?.body ?? {};
    if (typeof key !== 'string' || !this.take(readHero(answer!.body.hero))) return 'unreachable';
    Object.assign(this, { key, words, hasServer: true, isLost: false });
    this.save();
    return 'opened';
  }

  /** Gets a new code. The old one and all other devices stop working. */
  async changeWords(): Promise<boolean> {
    const answer = await this.post('/words', {});
    if (typeof answer?.body.words !== 'string') return false;
    this.words = answer.body.words;
    this.save();
    return true;
  }

  /** Remembers the hero in this browser, if there is something new. */
  save(): void {
    const { hero, key, words } = this;
    const note = JSON.stringify({ hero, key, words });
    if (note === this.written) return;
    this.written = note;
    this.memory.store('hero', note);
  }

  /** What the room has said in the meantime may be newer. */
  private takeGear(sent: unknown): void {
    const gear = attempt(readGear, sent);
    if (gear && gear.changes >= this.hero.gear.changes) this.hero.gear = gear;
  }

  private take(hero: Hero | undefined): boolean {
    if (hero) Object.assign(this.hero, hero);
    return hero !== undefined;
  }

  private post(path: string, body: object) {
    return this.request(path, { method: 'POST', body: JSON.stringify(body) });
  }

  private async request(path: string, options: RequestInit = {}): Promise<{ status: number; body: any } | undefined> {
    const headers: Record<string, string> = this.key ? { authorization: `Bearer ${this.key}` } : {};
    try {
      const signal = AbortSignal.timeout(PATIENCE);
      const answer = await this.ask(`${this.address}${path}`, { ...options, headers, signal });
      return { status: answer.status, body: (await answer.json().catch(() => ({}))) ?? {} };
    } catch {
      return undefined;
    }
  }
}

function parse(note: string | undefined): unknown {
  try {
    return JSON.parse(note ?? '');
  } catch {
    return undefined;
  }
}
