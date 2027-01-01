// Host: what is known of a guest who went in the middle of a match (OnlineSession.seat), and whether and for how long their seat is kept. Made as they go
// (OnlineSession.hold); gone once they have the match again, when the host plays on without a room, or with the session as the host gives up on them. The match waits for them meanwhile, unless the computer flies in their place (OnlineGauntlet).

/** How long a seat is kept, and what for. */
interface Held {
  /** How the guest went, if that is for good: '' if they were lost. */
  goneFor: string;
  /** For how long they may take. */
  seconds: number;
  /** Nobody can get in, as things are. */
  shutOut: boolean;
  /** They can have it back once somebody can. */
  kept: boolean;
}

export class HeldSeat {
  /** The guest is gone, or back in the seat but without the match yet. */
  guest: 'gone' | 'back' = 'gone';
  readonly goneFor: string;
  private readonly kept: boolean;
  private shutOut: boolean;
  /** performance.now() until which it is kept. */
  private until: number;
  /** ...and since when, until the time that this page slept has been added to that. */
  private since: number | null = performance.now();

  constructor({ goneFor, seconds, shutOut, kept }: Held) {
    this.goneFor = goneFor;
    this.shutOut = shutOut;
    this.kept = kept;
    this.until = performance.now() + seconds * 1000;
  }

  /** The guest has had all the time there was. */
  get givenUp(): boolean {
    return performance.now() >= this.until;
  }

  /** Seconds until then. */
  get secondsLeft(): number {
    return Math.max(1, Math.ceil((this.until - performance.now()) / 1000));
  }

  /** This page has slept since `lastBeat`, when nobody could get in either. (Added once: a tab long out of sight may only get to look once a minute.) */
  slept(lastBeat: number): void {
    if (this.since !== null) this.until += performance.now() - Math.max(lastBeat, this.since);
    this.since = null;
  }

  /** The room code works again, or has stopped working. False if it works again and that changes nothing here: a seat that could not be kept stays closed. */
  codeWorks(works: boolean): boolean {
    if (works && !(this.shutOut && this.kept)) return false;
    this.shutOut = !works;
    return true;
  }

  /** Why it is no use, or not known to be any, to wait for the guest, if so. `name`: what they are called. */
  noWayBack(name: string): string {
    const { goneFor } = this;
    return !this.shutOut
      ? goneFor
      : goneFor
        ? `${goneFor} Nobody can join with your room code any more.`
        : `${name} lost the connection, and nobody can join with your room code any more.`;
  }
}
