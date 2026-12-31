// Things given off steadily while something lasts (exhaust, sparks, specks of
// matter): how many are due this frame, going by the time that has passed and
// not by the frame, so there are as many at any frame rate and none while the
// picture stands still (a pause is drawn with no time passing).

export class Emission {
  /** The part of the next one that is already due: 0 up to 1. */
  private owed = 0;

  /** How many to give off for a frame of `dt` seconds at `perSecond`. What is left over counts towards the next frame. */
  due(perSecond: number, dt: number): number {
    this.owed += perSecond * dt;
    const n = Math.floor(this.owed);
    this.owed -= n;
    return n;
  }
}
