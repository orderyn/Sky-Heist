import { type Line, nobody } from './line';

/** The server closes the connection with this code when it is newer than the page. */
export const OUTDATED = 4001;

/** Wait this long before another try, in ms. */
const TRY_AGAIN_AFTER = 1000;
/** A connection that brings nothing for this long is broken, even if the browser has not noticed. */
const BROKEN_AFTER = 5000;

/** Leads to a room on a server. When the connection breaks, it makes a new one. */
export class SocketLine implements Line {
  onMessage: Line['onMessage'] = nobody;
  private socket: WebSocket | undefined;
  private triedAt = -Infinity;
  private heardAt = -Infinity;

  constructor(
    private readonly address: string,
    private readonly onOutdated = nobody,
  ) {}

  send(message: object): void {
    // Every message holds the whole state, so there is no use in lining them up on a slow connection.
    if (this.socket?.readyState === WebSocket.OPEN && this.socket.bufferedAmount === 0) {
      this.socket.send(JSON.stringify(message));
    }
  }

  tick(now: number): void {
    if (this.socket && now - Math.max(this.triedAt, this.heardAt) > BROKEN_AFTER) this.drop();
    if (this.socket || now - this.triedAt < TRY_AGAIN_AFTER) return;
    this.triedAt = now;
    const socket = new WebSocket(this.address);
    this.socket = socket;
    socket.onmessage = ({ data }) => {
      this.heardAt = performance.now();
      this.onMessage(parse(data), this.heardAt);
    };
    socket.onclose = ({ code }) => {
      if (code === OUTDATED) this.onOutdated();
      if (this.socket === socket) this.drop();
    };
  }

  rest(): void {}

  close(): void {
    this.triedAt = Infinity;
    this.drop(1000);
  }

  private drop(code?: number): void {
    const { socket } = this;
    this.socket = undefined;
    if (!socket) return;
    socket.onmessage = socket.onclose = null;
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
