/**
 * Backpressure for the worker's render stream.
 *
 * The worker clock pumps about 60 times a second and used to post a render
 * packet after every pump, whether or not the main thread had read the last
 * one. A main thread that falls behind (a loaded machine, a slow software-GL
 * frame, a long panel render) left the packets queued in the page's renderer
 * process: measured at 3.7 MB/s with 500 villagers at 100x, growing for as
 * long as the main thread lagged and never released while it kept lagging.
 *
 * Now at most `window` packets are unread at once. The main thread acks each
 * tickResult once it has decoded it (sim-client.ts); a pump that finds the
 * window full owes a packet instead of queueing one, and the next ack sends
 * one packet of the state at that moment. Packets are diffs against what was
 * last *sent* (render-state.ts), so skipped pumps lose nothing.
 */

/** Unread tickResult packets allowed at once: one being decoded, one on the
 *  way, so a prompt main thread still gets a packet every pump. */
export const STREAM_WINDOW = 2;

/** The message kind the main thread posts once it has read a tickResult. */
export const STREAM_ACK = 'streamAck';

export class StreamFlow {
  private unread = 0;
  private owed = false;

  /** `send` builds and posts one packet of the current state. */
  constructor(
    private readonly send: () => void,
    private readonly window = STREAM_WINDOW,
  ) {
    if (!Number.isInteger(window) || window < 1) {
      throw new RangeError(`StreamFlow: window must be an integer >= 1, got ${String(window)}`);
    }
  }

  /** Packets posted and not yet acked. */
  get inFlight(): number {
    return this.unread;
  }

  /** The sim advanced: send now if the window has room, else owe a packet. */
  advanced(): void {
    if (this.unread >= this.window) {
      this.owed = true;
      return;
    }
    this.post();
  }

  /** The main thread read one packet: send the owed one, if any. */
  acked(): void {
    this.unread = Math.max(0, this.unread - 1);
    if (this.owed && this.unread < this.window) this.post();
  }

  private post(): void {
    this.send();
    // Counted once the packet is out: a send that throws (a failing tick
    // pauses the clock, router.ts) must not leak a window slot.
    this.owed = false;
    this.unread += 1;
  }
}
