import type { Line } from './line';
import { PageLine, type PageRoom, type Peer } from './page-line';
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

/** Finds the way to a room. Gives nothing where Claude does not let this person meet the others. */
export async function findRoute(): Promise<Route | undefined> {
  if (onClaude) {
    const room = await claude!.use('room');
    const id = room && (await ownPeer(room));
    return id ? { id, line: new PageLine(room, id) } : undefined;
  }

  if (!isInvited()) history.replaceState(null, '', `#${randomCode(12)}`);
  const id = randomCode(16);
  const address = new URL(`room/${codeInAddress()}?player=${id}&script=${SCRIPT}`, location.href);
  address.protocol = address.protocol.replace('http', 'ws');
  return { id, line: new SocketLine(address.href, getNewVersion) };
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
