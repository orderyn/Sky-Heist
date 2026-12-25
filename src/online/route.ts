import type { Line } from './line';
import { PageLine, type PageRoom, type Peer, shortName } from './page-line';
import { SocketLine } from './socket-line';

/** The way from this page to a room with friends. */
export interface Route {
  /** What the room knows this player by. */
  id: string;
  line: Line;
}

/** A page's live room, as Claude offers it. */
interface LiveRoom extends PageRoom {
  onPeers(
    changed: (change: { peers: readonly Peer[] }) => void,
    refused: () => void,
  ): () => void;
}

const { claude } = window as {
  claude?: { use(capability: 'room'): Promise<LiveRoom | null> };
};

/** On a Claude page, everyone who has the page open can meet. Anywhere else, it takes a link and a server. */
export const onClaude = typeof claude?.use === 'function';

const CODE = /^[a-z0-9]{8,32}$/;
const LETTERS = 'abcdefghijkmnpqrstuvwxyz23456789';

function randomCode(length: number): string {
  const numbers = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(numbers, (n) => LETTERS[n % LETTERS.length]).join('');
}

/** The name of the file that this runs from, which changes with every version of the game. */
const SCRIPT = new URL(import.meta.url).pathname.split('/').at(-1)!;

const codeInAddress = () => location.hash.slice(1);

/** Whether the player followed a link to a room. */
export const isInvited = () => !onClaude && CODE.test(codeInAddress());

/** Finds the way to a room, for the player who has the key to this `hero`. Gives nothing where Claude does not let this person meet the others. */
export async function findRoute(hero?: string): Promise<Route | undefined> {
  if (onClaude) {
    const room = await claude!.use('room');
    const peer = room && (await ownPeer(room));
    return peer ? { id: shortName(peer), line: new PageLine(room, peer) } : undefined;
  }

  if (!isInvited()) history.replaceState(null, '', `#${randomCode(12)}`);
  const id = randomCode(16);
  return { id, line: new SocketLine(addressOf(codeInAddress(), id), { hero, onOutdated: getNewVersion }) };
}

/** The way to a room of one's own on the server that keeps the hero. */
export function wayAlone(hero: string, clock: () => number): Route & { line: SocketLine } {
  const id = randomCode(16);
  return { id, line: new SocketLine(`${addressOf(randomCode(24), id)}&alone=1`, { hero, clock, onOutdated: getNewVersion }) };
}

function addressOf(room: string, player: string): string {
  const address = new URL(`room/${room}?player=${player}&script=${SCRIPT}`, location.href);
  address.protocol = address.protocol.replace('http', 'ws');
  return address.href;
}

/** Loads the page again after an update of the server. The address leads back to the same room. */
function getNewVersion(): void {
  // Once is enough. If the old page comes back, trying again would go on forever.
  if (sessionStorage.getItem('replaced') === SCRIPT) return;
  sessionStorage.setItem('replaced', SCRIPT);
  location.reload();
}

/** Takes the room out of the page's address, so that loading the page again does not lead back to it. */
export function forgetRoom(): void {
  if (!onClaude) history.replaceState(null, '', location.pathname + location.search);
}

function ownPeer(room: LiveRoom): Promise<string | undefined> {
  return new Promise((resolve) => {
    const stop = room.onPeers(
      ({ peers }) => {
        const me = peers.find(({ sameTab }) => sameTab);
        if (!me) return;
        stop();
        resolve(me.peer);
      },
      () => resolve(undefined),
    );
  });
}
