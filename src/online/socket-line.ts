import { type Line, nobody } from './line';

/** The server closes the connection with this code when it is newer than the page. */
export const OUTDATED = 4001;

/** Wait this long before another try, in ms. */
const TRY_AGAIN_AFTER = 1000;
/** A connection that brings nothing for this long is broken, even if the browser has not noticed. */
const BROKEN_AFTER = 5000;

interface Options {
  onOutdated?: () => void;
  /** The key to this player's hero, which a server asks for. */
  hero?: string | undefined;
  /** The time that the player goes by, in ms, if it is not the time of the page. */
  clock?: () => number;
}

/** Leads to a room on a server. When the connection breaks, it makes a new one. */
export class SocketLine implements Line {
  onMessage: Line['onMessage'] = nobody;
  onHaul: NonNullable<Line['onHaul']> = nobody;
  private socket: WebSocket | undefined;
  private triedAt = -Infinity;
  private heardAt = -Infinity;
  private rests = false;

  constructor(
    private readonly address: string,
    private readonly options: Options = {},
  ) {}

  /** Lets the time in the room stand still, or go on. Only for somebody who plays alone. */
  pause(rests: boolean): void {
    if (rests === this.rests) return;
    this.rests = rests;
    this.tell({ rests });
  }

  send(message: object): void {
    // Every message holds the whole state, so there is no use in lining them up on a slow connection.
    if (this.socket?.readyState === WebSocket.OPEN && this.socket.bufferedAmount === 0) {
      this.socket.send(JSON.stringify(message));
    }
  }

  tick(): void {
    const now = performance.now();
    if (this.socket && now - Math.max(this.triedAt, this.heardAt) > BROKEN_AFTER) this.drop();
    if (this.socket || now - this.triedAt < TRY_AGAIN_AFTER) return;
    this.triedAt = now;
    const socket = new WebSocket(this.address);
    this.socket = socket;
    socket.onopen = () => {
      const { hero } = this.options;
      if (hero) this.tell({ hero });
      if (this.rests) this.tell({ rests: true });
    };
    socket.onmessage = ({ data }) => {
      const { clock = () => performance.now() } = this.options;
      this.heardAt = performance.now();
      const message = parse(data);
      // Everything about the room comes in a list.
      if (message && typeof message === 'object' && 'haul' in message) this.onHaul(message.haul);
      else this.onMessage(message, clock());
    };
    socket.onclose = ({ code }) => {
      if (code === OUTDATED) this.options.onOutdated?.();
      if (this.socket === socket) this.drop();
    };
  }

  rest(): void {}

  close(): void {
    this.triedAt = Infinity;
    this.drop(1000);
  }

  /** Sends something besides the state of the player. */
  private tell(word: object): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(word));
  }

  private drop(code?: number): void {
    const { socket } = this;
    this.socket = undefined;
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onclose = null;
    socket.close(code);
  }
}

function parse(data: unknown): unknown {
  try {
    return JSON.parse(String(data));
  } catch {
    return undefined;
  }
}
