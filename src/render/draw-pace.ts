// Which of the screen's frames get a new picture of the arena. A picture costs a phone's battery more than anything else
// the game does, so one that would look the same as the last isn't drawn again, and a player who saves battery
// (src/settings/settings.ts) gets fewer. The game itself goes on at every frame, drawn or not: keys, rules and online play don't notice.

/** A picture that stands still is still drawn this often (seconds), in case it changed in a way that nobody here knew of. */
const STILL_SECONDS = 1;
/** A frame that comes this much too early (share of the time between two pictures) counts as in time: screens don't keep time exactly. */
export const EARLY = 0.1;

export interface Moment {
  /** Seconds since the last frame. */
  real: number;
  /** Seconds that the arena moved on in them: 0 while it stands still. */
  passed: number;
  /** The most pictures a second, if there is a limit. */
  most: number;
  /** Something still arrives that changes the picture by itself. */
  arriving: boolean;
  /** What the last picture is of and on: with another of these there is none yet, so one is due at once, whatever the limit. */
  on: readonly unknown[];
  /** All else that the picture depends on. */
  looks: readonly unknown[];
}

const same = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((one, i) => Object.is(one, b[i]));

export class DrawPace {
  /** Since the last picture. */
  #real = 0;
  #passed = 0;
  /** The last picture's. */
  #arriving = true;
  #on?: readonly unknown[];
  #looks: readonly unknown[] = [];
  /** The last picture shows the arena at rest: it was like the one before. */
  still = false;

  /** How much time the picture that is due now has to move on by, or null if none is. */
  due({ real, passed, most, arriving, on, looks }: Moment): { real: number; passed: number } | null {
    this.#real += real;
    this.#passed += passed;
    if (this.#on && same(on, this.#on)) {
      if (this.#real < (1 - EARLY) / most) return null;
      if (
        this.still &&
        !passed &&
        !arriving &&
        !this.#arriving &&
        same(looks, this.#looks) &&
        this.#real < STILL_SECONDS
      )
        return null;
    }
    const since = { real: this.#real, passed: this.#passed };
    this.still = !since.passed && same(looks, this.#looks);
    this.#real = this.#passed = 0;
    this.#arriving = arriving;
    this.#on = on;
    this.#looks = looks;
    return since;
  }
}
