// The Dominion's flagship in a fight, for the tests of it.
import assert from 'node:assert/strict';
import { radians, times } from '../../../../src/maths/angles.ts';
import { campaignRules } from '../../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { damage } from '../../../../src/sim/encounters/damage.ts';
import type { PartName } from '../../../../src/sim/world/parts.ts';
import { byId, hold, put, weightless, seated } from '../arena.ts';
import { readJson } from '../../../support/helpers.ts';
import type { FittedShip, FlagshipFit, Input, ShipConfig } from '../../../../src/config/types.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);
/** The flagship as a campaign has it: the hull and parts of `flagship` in config/campaign.json on one of our ships, with what its size and `multiply` give it, but nothing from the Dominion's worlds. */
export function bigShip(): FittedShip {
  const { name, ship, fit, multiply } = campaign.flagship,
    of = byId(ship),
    size = campaign.sizes.middle.multiply;
  const crew = Math.round(Math.round(of.crew * size.crew!) * multiply.crew!);
  return {
    ...of,
    name,
    radius: fit.radius,
    mass: fit.mass,
    model: { ...of.model, type: 'flagship', scale: fit.size / fit.radius },
    flagship: fit,
    crew,
    crewMax: crew,
    energy: {
      max: Math.round(Math.round(of.energy.max * size.energy!) * multiply.energy!),
      regenPerSecond: of.energy.regenPerSecond * size.regen! * multiply.regen!,
    },
    thrust: of.thrust * multiply.thrust!,
    turnRate: times(of.turnRate, multiply.turnRate!),
  };
}
const shipped = bigShip(),
  fit = campaign.flagship.fit;

/** Its batteries hold their fire, to see what the rest of it does. */
export const quiet = (w: Fight) => {
  for (const p of w.parts) if (p.name === 'port' || p.name === 'starboard') p.rest = 1000;
};
/** The flagship at the right of the planet, pointing right, with a ship that does nothing ahead of it, and an escort far away if it is to have one. It has no abilities of its own to get in the way. */
export function facing({
  mine = byId('concord_explorer'),
  escort = false,
  change = {},
}: {
  mine?: ShipConfig;
  escort?: boolean;
  change?: Partial<FlagshipFit>;
} = {}) {
  const boss: FittedShip = {
    ...shipped,
    primary: null,
    secondary: null,
    flagship: { ...fit, ...change },
  } as unknown as FittedShip;
  const w = new Fight(
      weightless,
      seated([mine, boss, ...(escort ? [byId('chrome_raider')] : [])], { sides: [0, 1, ...(escort ? [1] : [])] }),
      { seed: 2 },
    ),
    [s, b, e] = w.ships;
  for (const ship of w.ships) ship.invuln = 0;
  put(b, 600, 0, { angle: radians(0) });
  put(s, 1100, 0);
  if (e) put(e, -900, 0);
  for (const p of w.parts) p.angle = b.angle;
  w.step([{}]);
  return { w, s, b, e, part: (name: PartName) => w.parts.find((p) => p.name === name)! };
}
/** Plays on with every ship held where it is. */
export const standStill = (w: Fight, seconds: number, input: Partial<Input>[] = [{}]) =>
  hold(w, seconds, input, ...w.ships);
export const beat = (w: Fight, ship: Fight['ships'][number]) => {
  damage(w, ship, 1000, ship.x, ship.y);
  w.step([{}]);
};

/** The battle has gone on for a while, with an escort left. */
export function escorted() {
  const all = facing({ escort: true });
  standStill(all.w, 8);
  return all;
}
/** Then the escort was beaten. */
export function escortBeaten() {
  const all = escorted();
  beat(all.w, all.e);
  return all;
}

/** With no escort, the flagship has just been damaged badly. */
export function desperate() {
  const all = facing(),
    { w, b } = all;
  standStill(w, 0.2);
  assert.equal(b.flagship!.phase, 2);
  b.crew = Math.floor(b.cfg.crew * fit.rage.crewShare);
  w.step([{}]);
  return all;
}
