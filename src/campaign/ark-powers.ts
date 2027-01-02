// What the ark's mods add up to. A mod's level says what it does by itself (ArkModLevel), and here is, for each of these
// things, what comes of several mods that do it: a sum, the best of them... Whoever it matters to asks the campaign: `c.powers.shipMetal`.

import type { ArkModLevel, CampaignHelp } from '../config/campaign-types.ts';
import type { UpgradeStats } from '../config/types.ts';
import type { ArkHelp } from '../fight-setup/ark-help.ts';
import type { Seat } from '../sim/world/seats.ts';

export type ArkAdds = Required<NonNullable<ArkModLevel['adds']>>;

/** The fields of a level that are a number. */
type Amount = {
  [K in keyof ArkModLevel]-?: NonNullable<ArkModLevel[K]> extends number ? K : never;
}[keyof ArkModLevel];

export class ArkPowers {
  private readonly mods: readonly ArkModLevel[];

  /** `mods`: what each does, at its level. (Those of a campaign that work now: `powersOf`.) */
  constructor(mods: readonly ArkModLevel[]) {
    this.mods = mods;
  }

  // ------------------------------------------------------------ the ark on the map

  /** How much more the ark has of this than without mods. */
  added(what: keyof ArkAdds): number {
    return this.mods.reduce((n, { adds }) => n + (adds?.[what] ?? 0), 0);
  }
  /** The ark can still move once it has done something. */
  get movesOn(): boolean {
    return this.mods.some((m) => m.movesOn);
  }
  /** It can jump once in so many turns: never if that is Infinity. */
  get jumpsEvery(): number {
    return this.least('jumps');
  }
  /** The same for taking back a fight. */
  get takesBackEvery(): number {
    return this.least('takesBack');
  }
  /** How many hexes less far the Dominion sees the ark. */
  get unseen(): number {
    return this.sum('unseen');
  }
  /** The part of it by which the alarm still rises each turn. */
  get alarm(): number {
    return this.product('alarm');
  }

  // ------------------------------------------------------------ the fleet

  /** The part of its metal that a ship still costs. */
  get shipMetal(): number {
    return this.product('shipMetal');
  }
  /** How many wins less make a ship an ace. */
  get soonerAces(): number {
    return this.sum('soonerAces');
  }
  /** A perk of the best ace counts for the whole fleet. */
  get sharesPerk(): boolean {
    return this.mods.some((m) => m.sharesPerk);
  }
  /** What ships that fight one at a time get, one after the other... */
  get loneShips(): UpgradeStats[] {
    return this.mods.flatMap(({ lone }) => lone?.multiply ?? []);
  }
  /** ...and whether the perks of their aces count twice. */
  get perksTwice(): boolean {
    return this.mods.some(({ lone }) => lone?.perksTwice);
  }

  // ------------------------------------------------------------ a fight

  /** How many ships fewer the enemies have at a time where a probe has been. */
  get fewerProbed(): number {
    return this.sum('fewerProbed');
  }
  /** The part of their crew that enemies start with whom the ark comes upon: 1 if it has nothing for that. */
  get surprise(): number {
    return Math.min(1, this.least('surprise'));
  }
  /** How the ark's next ships come in: sooner, or safer. */
  get gates(): Pick<Seat, 'prompt' | 'guardSeconds'> {
    const guardSeconds = this.most('guardSeconds');
    return {
      ...(this.mods.some((m) => m.atOnce) ? { prompt: true } : {}),
      ...(guardSeconds ? { guardSeconds } : {}),
    };
  }
  /** The part of its crew with which the first ship that is lost comes back: 0 if it doesn't. */
  get phoenix(): number {
    return this.most('phoenix');
  }
  /** What the ark can do in a fight when it is called, from what the rules say of it. Undefined if that is nothing. `turncoats`: there are ships that would listen to codes. */
  help(rules: CampaignHelp, { turncoats }: { turncoats: boolean }): ArkHelp | undefined {
    const all = this.mods.flatMap((m) => m.help ?? []).filter((h) => turncoats || h.kind !== 'turncoat');
    if (!all.length) return undefined;
    const calls: ArkHelp['calls'] = {};
    for (const { kind, calls: n } of all) calls[kind] = (calls[kind] ?? 0) + n;
    const damage = all.reduce((n, h) => n * (h.kind === 'volley' ? (h.damage ?? 1) : 1), rules.volley.damage);
    return {
      ...rules,
      volley: { ...rules.volley, damage },
      calls,
      ...(all.some((h) => h.forLosses) ? { avenges: true } : {}),
      ...(all.some((h) => h.energy) ? { energy: true } : {}),
    };
  }

  // ------------------------------------------------------------ after a fight

  /** The part of the crew lost that is saved. */
  get saves(): number {
    return this.share('saves');
  }
  /** The part of what a lost ship cost that comes out of its wreck. */
  get scrap(): number {
    return this.share('scrap');
  }
  /** How likely an ace gets out of a ship that is lost. */
  get pods(): number {
    return this.share('pods');
  }
  /** The part of the crew of beaten ships that joins. */
  get recruits(): number {
    return this.share('recruits');
  }
  /** How likely a beaten ship is towed home after a win. */
  get tows(): number {
    return this.share('tows');
  }

  // ------------------------------------------------------------ ways to add up

  private sum(what: Amount): number {
    return this.mods.reduce((n, m) => n + (m[what] ?? 0), 0);
  }
  /** A sum that can't be more than all of it, or than certain. */
  private share(what: Amount): number {
    return Math.min(1, this.sum(what));
  }
  private product(what: Amount): number {
    return this.mods.reduce((n, m) => n * (m[what] ?? 1), 1);
  }
  /** 0 if none has it. */
  private most(what: Amount): number {
    return Math.max(0, ...this.mods.map((m) => m[what] ?? 0));
  }
  /** Infinity if none has it. */
  private least(what: Amount): number {
    return Math.min(...this.mods.map((m) => m[what] ?? Infinity));
  }
}
