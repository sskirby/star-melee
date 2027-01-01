// Ship models built ahead of time. A detailed hull takes long enough to build
// that making both ships of a duel in its first frame would hold the start up,
// so the menu orders the ships that are picked and they are built, one at a
// time, while the players are still looking at it.

import { buildShipModel, type ModelledShip, type ShipModel } from './models.ts';

/** How long an order has to stand before building starts (ms), so that flicking through the picker builds nothing. */
const SETTLE_MS = 350;
/** The time left between two ships for a few frames to be drawn (ms). */
const BREATHER_MS = 60;

export class ShipYard {
  /** Built and not yet taken. (Never drawn, so there is nothing on the GPU to free when one is let go.) */
  ready: { key: string; model: ShipModel }[] = [];
  /** Ordered and not yet built. */
  waiting: { key: string; cfg: ModelledShip }[] = [];
  /** What was last ordered, to tell a new order from the same one again. */
  last = '';
  timer?: ReturnType<typeof setTimeout>;

  /** Have these ships ready, in place of any ordered before. (The same order again changes nothing, until a ship of it is taken.) */
  order(cfgs: ModelledShip[]): void {
    const wanted = cfgs.map((cfg) => ({ key: keyOf(cfg), cfg }));
    const all = wanted.map((w) => w.key).join('\n');
    if (all === this.last) return;
    this.last = all;
    const kept: ShipYard['ready'] = [];
    this.waiting = wanted.filter(({ key }) => {
      const i = this.ready.findIndex((r) => r.key === key);
      if (i >= 0) kept.push(...this.ready.splice(i, 1));
      return i < 0;
    });
    this.ready = kept;
    this.schedule(SETTLE_MS);
  }

  /** Build one of the ships ordered. Returns whether there are more to build. */
  buildNext(): boolean {
    const next = this.waiting.shift();
    if (next) this.ready.push({ key: next.key, model: buildShipModel(next.cfg) });
    return this.waiting.length > 0;
  }

  schedule(ms: number): void {
    clearTimeout(this.timer);
    if (this.waiting.length)
      this.timer = setTimeout(() => {
        if (this.buildNext()) this.schedule(BREATHER_MS);
      }, ms);
  }

  /** Build nothing more until the next order: a match is on. What is ready stays ready. */
  stop(): void {
    clearTimeout(this.timer);
    this.waiting = [];
    this.last = '';
  }

  /** A model of this ship for the arena: the one built ahead, or else one made now. */
  take(cfg: ModelledShip): ShipModel {
    const key = keyOf(cfg),
      i = this.ready.findIndex((r) => r.key === key),
      late = this.waiting.findIndex((w) => w.key === key);
    this.last = '';
    if (i < 0 && late >= 0) this.waiting.splice(late, 1);
    return i < 0 ? buildShipModel(cfg) : this.ready.splice(i, 1)[0].model;
  }
}

/** The same for two ships that look the same in every way. */
const keyOf = (cfg: ModelledShip): string => JSON.stringify([cfg.id, cfg.radius, cfg.model, cfg.secondary?.color]);
