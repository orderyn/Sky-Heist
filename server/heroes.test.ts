import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keep, makeUnique } from '../src/hero/gear';
import { newHero } from '../src/hero/hero';
import { experienceFor } from '../src/hero/levels';
import { STARTS } from '../src/hero/tree';
import { addressOf, answerHero } from './api';
import { Heroes, type Welcome } from './heroes';
import { newWords, readWords } from './words';

const folders: string[] = [];
const newFolder = () => {
  folders.push(mkdtempSync(join(tmpdir(), 'heroes-')));
  return folders.at(-1)!;
};
const open: Heroes[] = [];
const start = (folder?: string) => {
  open.push(new Heroes(folder));
  return open.at(-1)!;
};
const stop = (heroes: Heroes) => open.splice(open.indexOf(heroes), 1)[0]!.close();

afterEach(() => {
  for (const heroes of open.splice(0)) heroes.close();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a code', () => {
  it('has four words, and can be typed in many ways', () => {
    const words = newWords();
    expect(words).toMatch(/^[a-z]+( [a-z]+){3}$/);
    expect(readWords(words)).toBe(words);
    expect(readWords(`  ${words.toUpperCase().replaceAll(' ', ', ')}.`)).toBe(words);
    expect(readWords(words.split(' ').map((word) => word.slice(0, 4)).join('-'))).toBe(words);
    for (const wrong of ['', 'hello', `${words} able`, words.replace(/^\w+/, 'qqqq')]) expect(readWords(wrong)).toBeUndefined();
  });
});

describe('the heroes', () => {
  it('are still there after a restart, with the same key and the same words', async () => {
    const folder = newFolder();
    const before = start(folder);
    expect(before.areKept).toBe(true);
    const { key, words } = (await before.begin('a'))!;
    const id = before.find(key)!;
    before.learned(id, experienceFor(1) + 7, 'warden');
    expect(before.changeTree(id, 'dps', [STARTS.dps[0]!])).toBe(true);
    stop(before);
    const after = start(folder);
    const hero = after.heroOf(after.find(key)!);
    expect(hero).toMatchObject({ experience: experienceFor(1) + 7, beaten: ['warden'], trees: { dps: [STARTS.dps[0]] } });
    expect(await after.openWith(words, 'b')).toMatchObject({ hero });
    // The file does not give away how to get in.
    const file = readFileSync(join(folder, 'heroes.db')).toString('latin1');
    expect(file).not.toContain(key);
    expect(file).not.toContain(words);
  });

  it('do not take a tree that nobody could have', async () => {
    const heroes = start();
    const id = heroes.find((await heroes.begin('a'))!.key)!;
    expect(heroes.changeTree(id, 'dps', [STARTS.dps[0]!])).toBe(false);
    expect(heroes.heroOf(id)).toEqual(newHero());
  });

  it('open on another device, until there is a new code', async () => {
    const heroes = start();
    const { key, words } = (await heroes.begin('a'))!;
    const phone = (await heroes.openWith(words, 'b')) as Welcome;
    expect(phone.key).not.toBe(key);
    expect(heroes.find(phone.key)).toBe(heroes.find(key));
    const id = heroes.find(key)!;
    const next = await heroes.changeWords(id, key);
    expect(heroes.find(phone.key)).toBeUndefined();
    expect(heroes.find(key)).toBe(id);
    expect(await heroes.openWith(words, 'b')).toBe('wrong');
    expect(await heroes.openWith(next, 'b')).toMatchObject({ words: next });
  });

  it('do not let anybody guess for long', async () => {
    const heroes = start();
    const { words } = (await heroes.begin('a'))!;
    const answers = await Promise.all(Array.from({ length: 14 }, () => heroes.openWith(newWords(), 'thief')));
    expect(answers.filter((answer) => answer === 'wrong')).toHaveLength(12);
    expect(await heroes.openWith(words, 'thief')).toBe('wait');
    expect(await heroes.openWith(words, 'owner')).toMatchObject({ words });
  });

  it('go on with what a browser remembers only while the file is new', async () => {
    const remembered = { ...newHero(), experience: 5000 };
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 1) });
    const folder = newFolder();
    const heroes = start(folder);
    expect((await heroes.begin('a', remembered))!.hero).toEqual(remembered);
    expect((await heroes.begin('a', { experience: 'all' }))!.hero).toEqual(newHero());
    stop(heroes);
    vi.setSystemTime(Date.UTC(2026, 11, 9));
    expect((await start(folder).begin('a', remembered))!.hero).toEqual(newHero());
    // Without a file, there is nothing else to go by.
    expect((await start().begin('a', remembered))!.hero).toEqual(remembered);
  });

  it('are copied every day, and the last seven copies stay', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: Date.UTC(2026, 11, 1, 12) });
    const folder = newFolder();
    const heroes = start(folder);
    const { key } = (await heroes.begin('a'))!;
    heroes.learned(heroes.find(key)!, 50);
    vi.advanceTimersByTime(9.5 * 86_400_000);
    const copies = readdirSync(join(folder, 'copies')).sort();
    expect(copies).toHaveLength(7);
    expect(copies.at(-1)).toBe('heroes-2026-12-11.db');
    stop(heroes);
    // Any of them can take the place of the file.
    const other = newFolder();
    writeFileSync(join(other, 'heroes.db'), readFileSync(join(folder, 'copies', copies[0]!)));
    const again = start(other);
    expect(again.heroOf(again.find(key)!).experience).toBe(50);
  });

  it('are forgotten after a month if they never learned anything', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 1) });
    const folder = newFolder();
    const heroes = start(folder);
    const [idle, busy] = [(await heroes.begin('a'))!, (await heroes.begin('a'))!];
    heroes.learned(heroes.find(busy.key)!, 10);
    stop(heroes);
    vi.setSystemTime(Date.UTC(2027, 0, 15));
    const later = start(folder);
    expect(later.find(idle.key)).toBeUndefined();
    expect(later.find(busy.key)).toBeDefined();
  });

  it('keep their items after a restart, and those from before there were any just have none', async () => {
    const folder = newFolder();
    const before = start(folder);
    const { gear: _, ...older } = { ...newHero(), experience: 700 };
    const [old, rich] = [(await before.begin('a', older))!, (await before.begin('a'))!];
    before.change(before.find(rich.key)!, (hero) => keep(hero.gear, makeUnique(hero.gear, 'stoneheart', 1), true));
    stop(before);
    const after = start(folder);
    expect(after.heroOf(after.find(old.key)!)).toEqual({ ...newHero(), experience: 700 });
    expect(after.buildOf(after.find(rich.key)!, 'tank').gear).not.toBe('');
    expect(after.heroOf(after.find(rich.key)!).gear.worn).toMatchObject([{ unique: 'stoneheart' }]);
  });

  it('are only remembered for now where nothing can be written, and the log says so', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const folder = newFolder();
    writeFileSync(join(folder, 'heroes.db'), 'This is not a database, but it is long enough to look like one. '.repeat(20));
    const heroes = start(folder);
    expect(heroes.areKept).toBe(false);
    expect(said).toHaveBeenCalledWith(expect.stringContaining('NOT kept'), expect.anything());
    expect(await heroes.begin('a')).toBeDefined();
    expect(start(join(folder, 'heroes.db')).areKept).toBe(false);
  });
});

describe('the web interface', () => {
  it('answers only to whoever has the key', async () => {
    const heroes = start();
    const server = createServer((request, response) => {
      if (!answerHero(heroes, request, response)) response.end('something else');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const ask = async (path: string, body?: unknown, key?: string) => {
      const headers: Record<string, string> = key ? { authorization: `Bearer ${key}` } : {};
      const sent = typeof body === 'string' ? body : JSON.stringify(body);
      const answer = await fetch(address + path, body === undefined ? { headers } : { method: 'POST', body: sent, headers });
      return { status: answer.status, body: (await answer.json().catch(() => undefined)) as any };
    };
    const { status, body } = await ask('/hero', {});
    expect(status).toBe(200);
    const { key, words } = body as Welcome;
    expect(await ask('/hero', undefined, key)).toEqual({ status: 200, body: { hero: newHero() } });
    heroes.learned(heroes.find(key)!, experienceFor(1));
    const change = { role: 'tank', nodes: [STARTS.tank[1]] };
    expect(await ask('/hero/tree', change, key)).toMatchObject({ status: 200, body: { hero: { trees: { tank: change.nodes } } } });
    expect((await ask('/hero/tree', { role: 'tank', nodes: [STARTS.tank[0], STARTS.tank[1]] }, key)).status).toBe(409);
    const id = heroes.find(key)!;
    const helmet = { id: 1, slot: 'helmet', rarity: 'magic', level: 1, extras: [] } as const;
    heroes.change(id, ({ gear }) => gear.bag.push({ ...helmet, extras: [] }) && (gear.changes += 1));
    expect(await ask('/hero/gear', { act: 'wear', item: 1 }, key)).toMatchObject({ status: 200, body: { gear: { worn: [helmet], bag: [] } } });
    expect(await ask('/hero/gear', { act: 'add', item: 1 }, key)).toMatchObject({ status: 409, body: { gear: { shards: 0 } } });
    expect((await ask('/hero/gear', { act: 'give', item: 1 }, key)).status).toBe(400);
    expect((await ask('/hero/gear', { act: 'wear', item: 1 })).status).toBe(401);
    expect(await ask('/hero/open', { words })).toMatchObject({ status: 200, body: { hero: { experience: experienceFor(1) } } });
    const fresh = await ask('/hero/words', {}, key);
    expect(readWords(fresh.body.words)).toBe(fresh.body.words);
    const statuses = [
      ask('/hero'),
      ask('/hero', undefined, 'x'.repeat(43)),
      ask('/hero/tree', change),
      ask('/hero/tree', { role: 'king', nodes: [] }, key),
      ask('/hero/tree', { role: 'tank', nodes: [120] }, key),
      ask('/hero/open', { words: 7 }),
      ask('/hero/open', { words }),
      ask('/hero/open', 'not json'),
      ask('/hero/open', { words: 'x'.repeat(40_000) }),
      ask('/hero/other', undefined, key),
    ];
    expect((await Promise.all(statuses)).map((one) => one.status)).toEqual([401, 401, 401, 400, 400, 400, 404, 400, 413, 404]);
    expect(await (await fetch(`${address}/heroes`)).text()).toBe('something else');
    server.close();
  });

  it('knows who asks behind another web server, but does not trust strangers about it', () => {
    const from = (remoteAddress: string, forwarded?: string) =>
      addressOf({ socket: { remoteAddress }, headers: { 'x-forwarded-for': forwarded } } as any);
    expect(from('::ffff:172.18.0.3', '1.1.1.1, 203.0.113.9')).toBe('203.0.113.9');
    expect(from('203.0.113.9', '1.1.1.1')).toBe('203.0.113.9');
    expect(from('172.18.0.1')).toBe('172.18.0.1');
  });
});
