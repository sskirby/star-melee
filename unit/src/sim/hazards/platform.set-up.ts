// Fights with platforms, for the tests of them.
import { degrees, radians } from '../../../../src/maths/angles.ts';
import { campaignRules } from '../../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { byId, hold, put, weightless } from '../arena.ts';
import { readJson } from '../../../support/helpers.ts';
import type { Input, PlatformConfig, ShipConfig } from '../../../../src/config/types.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);
const shipped = campaign.platforms;

/** Two ships that do nothing, and one platform of the second one's side at the right of the planet, which stays there and is ready to aim. */
export function guarded({
  spec = {},
  a = byId('iron_swarm'),
  b = byId('chrome_raider'),
  count = 1,
}: {
  spec?: Partial<PlatformConfig>;
  a?: ShipConfig;
  b?: ShipConfig;
  count?: number;
} = {}) {
  const w = new Fight(weightless, [a, b], {
      seed: 2,
      platforms: { side: 1, count, spec: { ...shipped, orbitSpeed: degrees(0), ...spec } },
    }),
    [s, t] = w.ships,
    [p] = w.platforms;
  p.orbit = p.angle = radians(0);
  p.rest = 0;
  w.step([{}]);
  put(s, p.x + 400, p.y, { invuln: 0 });
  put(t, -1500, 0, { invuln: 0 }); // (behind the planet)
  return { w, s, t, p };
}

/** Lets time pass with every ship kept where it is. */
export const holdShips = (w: Fight, seconds: number, input: Partial<Input>[] = [{}]) =>
  hold(w, seconds, input, ...w.ships);
