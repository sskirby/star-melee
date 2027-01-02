// A computer that plays the campaign (not a test file itself): it goes to the nearest place it knows of, takes it if it can,
// and spends all it has on ships. For the tests, and to see how hard a campaign is.
import { AIPilot } from '../../../src/ai/ai.ts';
import { avengesNow, crewCallsFor, sendHelp, withoutCall } from '../../../src/fight-setup/ark-help.ts';
import { modChoices, modsAboard, pickMod, raiseMod, skipMods } from '../../../src/campaign/ark-mods.ts';
import type { Campaign } from '../../../src/campaign/campaign.ts';
import type { CampaignFight } from '../../../src/campaign/campaign-fight.ts';
import { type FightResult, fightResultOf } from '../../../src/campaign/fight-result.ts';
import { hexDistance, hexesOf, sameHex, type Hex } from '../../../src/maths/hex.ts';
import {
  canHear,
  choose,
  giveFor,
  hasSpot,
  lend,
  lookAt,
  questsHere,
  stepOf,
  takeReading,
} from '../../../src/campaign/quests.ts';
import { pickShip, shipPick } from '../../../src/campaign/factions.ts';
import { Fight } from '../../../src/sim/fight.ts';
import type { GameConfig } from '../../../src/config/types.ts';
import { fightTheme } from '../../../src/fight-setup/fight-setting.ts';
import { choosePerk, newAce } from '../../../src/campaign/aces.ts';
import { canJump, canMove, jumpTo, moveArk, movesLeft } from '../../../src/campaign/ark-moves.ts';
import { canImprove, improvementChoices } from '../../../src/campaign/blueprints.ts';
import { improveBlueprint } from '../../../src/campaign/refits.ts';
import { buildShip, canBuild, costOf, fillAllCrews } from '../../../src/campaign/fleet.ts';
import { questsOf } from '../../../src/campaign/quest-state.ts';

/** A fight nobody has won by now is stopped as it stands. */
const MAX_SECONDS = 300;

/** The world a fight is flown in. */
export const worldOf = (
  game: GameConfig,
  { seats, teamFleets, seed, hazards, setting, platforms, mines, convoy, ambush, tug, holdOut, phoenix }: CampaignFight,
): Fight =>
  new Fight(game, seats, {
    teamFleets,
    seed,
    hazardLevel: hazards,
    platforms,
    mines,
    convoy,
    ambush,
    tug,
    holdOut,
    phoenix,
    defenses: false,
    theme: fightTheme(game, hazards, seed, setting),
  });

/** Fly a fight with computers on both sides, and return how it ended. */
export function flyFight(game: GameConfig, fight: CampaignFight): FightResult {
  const world = worldOf(game, fight),
    pilots = world.ships.map((s, i) => new AIPilot(world, s, fight.seats[i].skill));
  let { help } = fight,
    avenged = 0;
  while (!world.over && world.time < MAX_SECONDS) {
    const kind = help && crewCallsFor(world, help);
    if (kind && sendHelp(world, kind, help!)) help = withoutCall(help!, kind);
    if (fight.help && avengesNow(world, fight.help, avenged) && sendHelp(world, 'volley', fight.help)) avenged++;
    world.step(pilots.map((p) => p.update()));
  }
  return fightResultOf(world);
}

type Fly = (fight: CampaignFight) => FightResult;

/** How far each hex is from a goal, as far as a player can see: around stars and black holes, and better not through rocks. */
function wayFrom(c: Campaign, goal: Hex): (h: Hex) => number {
  const hexes = hexesOf(c.rules.map),
    far = new Map([[hexes.find((h) => sameHex(h, goal)), 0]]),
    cost = (h: Hex) => {
      const known = c.isSeen(h) ? c.terrainAt(h) : [];
      if (known.some((t) => t.blocks || t.leads)) return Infinity;
      return known.some((t) => t.stops) ? 2 : 1;
    };
  for (let changed = true; changed; ) {
    changed = false;
    for (const h of hexes)
      for (const o of hexes) {
        const by = (far.get(o) ?? Infinity) + cost(o);
        if (hexDistance(h, o) === 1 && by < (far.get(h) ?? Infinity)) {
          far.set(h, by);
          changed = true;
        }
      }
  }
  return ({ row, col }) => far.get(hexes[row * c.rules.map.width + col]) ?? Infinity;
}

/** The mods (ids) that it would have, the best first. */
const LIKES = [
  'bays',
  'crates',
  'sickbay',
  'docks',
  'guns',
  'scramble',
  'salvage',
  'drive',
  'sensors',
  'school',
  'stealth',
  'cradle',
  'codes',
  'phoenix',
  'hive',
  'time',
  'wormhole',
  'lab',
];

/** Spends what the ark has and takes what it is offered: improvements, perks, shared ships, crew, mods and new ships. */
function spend(c: Campaign): void {
  const { state } = c;
  // The first improvement that is any good to a ship: one it has in the fleet if there is one.
  while (improvementChoices(c).length) {
    const ids = [...state.fleet.map((s) => s.id), ...state.blueprints],
      pick = improvementChoices(c).flatMap(({ id }) =>
        ids.flatMap((ship) => (canImprove(c, ship, id) ? [{ ship, id }] : [])),
      )[0];
    if (!pick || !improveBlueprint(c, pick.ship, pick.id)) break;
  }
  for (let ace = newAce(c); ace; ace = newAce(c)) choosePerk(c, ace.perks[0].id);
  // The strongest ship that a faction shares.
  for (let pick = shipPick(c); pick; pick = shipPick(c))
    pickShip(c, pick.ships.reduce((a, b) => (b.score > a.score ? b : a)).id);
  fillAllCrews(c);
  takeMods(c);
  buildShips(c);
}

/** Of the mods to pick from, the one that it thinks most of. It raises those once there is no dock free for a ship, but a launch bay as soon as a ship waits for one. */
function takeMods(c: Campaign): void {
  while (modChoices(c).length) {
    const picked = [...modChoices(c)]
      .sort((a, b) => LIKES.indexOf(a.id) - LIKES.indexOf(b.id))
      .some((m) => pickMod(c, m.id));
    if (!picked) skipMods(c);
  }
  for (const {
    mod: { id },
  } of modsAboard(c))
    if (c.state.fleet.length >= (id === 'bays' ? c.launches + 1 : c.ark.docks)) raiseMod(c, id);
}

/** The dearest ship that it has the metal and the people for, again and again. */
function buildShips(c: Campaign): void {
  for (;;) {
    const best = c.state.blueprints
      .filter((id) => canBuild(c, id) && c.state.crew >= costOf(c, id).crew)
      .sort((a, b) => costOf(c, b).metal - costOf(c, a).metal)[0];
    if (!best) return;
    buildShip(c, best);
  }
}

/** Flies every fight that is on. */
function fightOn(c: Campaign, fly: Fly): void {
  while (c.fight) {
    c.settle(fly(c.fight));
    if (c.canTakeBack) c.takeBack();
  }
}

/** The nearest of the places and quests that it would go to, or the flagship once it is ready for that. */
function goalOf(c: Campaign, ready: boolean): Hex {
  const { state } = c,
    crew = state.fleet.reduce((sum, s) => sum + s.crew, 0);
  const goals: Hex[] = ready ? [state.flagship] : placesWorthTaking(c, crew);
  goals.push(...questSpots(c, crew), ...signalsToLookInto(c));
  return nearest(state.ark, goals) ?? furtherEast(c);
}

/** Places to take that are known of, and that the fleet is up to: with few crew, only those that nobody guards. */
function placesWorthTaking(c: Campaign, crew: number): Hex[] {
  return c.state.places.filter(
    (p) =>
      !p.ours && !c.kindOf(p).gate /* which bring nothing */ && c.isNoticed(p) && (crew > 25 || !p.guards[0].length),
  );
}

/** Where quests want the ark, if the fleet is up to it. */
function questSpots(c: Campaign, crew: number): Hex[] {
  return questsOf(c)
    .filter((q) => hasSpot(q) && (stepOf(c, q).go || crew > 25))
    .map((q) => q.at);
}

function signalsToLookInto(c: Campaign): Hex[] {
  return questsOf(c)
    .filter((q) => q.signal)
    .map((q) => lookAt(c, q));
}

function nearest(from: Hex, goals: Hex[]): Hex | undefined {
  return goals.sort((a, b) => hexDistance(from, a) - hexDistance(from, b))[0];
}

/** Where to head with nothing to go to. */
function furtherEast(c: Campaign): Hex {
  const { ark } = c.state;
  return { row: ark.row, col: Math.min(c.rules.map.width - 1, ark.col + 2) };
}

/** Goes as far toward it as the turn's moves take the ark, jumping if that is too far and it can. */
function goToward(c: Campaign, goal: Hex, fly: Fly): void {
  const { state } = c;
  if (hexDistance(state.ark, goal) > movesLeft(c) && canJump(c, goal)) {
    jumpTo(c, goal);
    fightOn(c, fly);
  }
  for (let far = wayFrom(c, goal), i = 0; i < 2; i++) {
    // (a second time, past a star)
    const step = hexesOf(c.rules.map)
      .filter((h) => canMove(c, h))
      .sort((a, b) => far(a) - far(b))[0];
    if (step && far(step) < far(state.ark)) {
      moveArk(c, step);
      fightOn(c, fly);
    } // (if it goes for ships of the Dominion, or runs into them)
  }
}

/** Takes the first way on with a quest where the ark is, and fights what that brings. */
function doQuest(c: Campaign, fly: Fly): void {
  const [job] = questsHere(c);
  if (!job) return;
  choose(c, job, 0);
  giveFor(c, job);
  lend(c, job, c.state.fleet.at(-1)?.id ?? '');
  while (c.fightFor(job)) {
    fightOn(c, fly);
    if (!job.entered) break;
  }
}

/** Play one turn. `bold`: how many ships it wants before it goes for the flagship by itself. Once that hunts it, all docks full will do. */
export function playTurn(c: Campaign, fly: Fly, bold = Infinity): void {
  const ready = () => c.state.fleet.length >= (c.hunted ? Math.min(bold, c.ark.docks) : bold);
  spend(c);
  if (c.canAttackFlagship && ready()) {
    c.attackFlagship();
    fightOn(c, fly);
    return;
  }
  goToward(c, goalOf(c, ready()), fly);
  doQuest(c, fly);
  const [signal] = canHear(c);
  if (signal && !c.placeAt(c.state.ark)) takeReading(c, signal);
  if (c.options.length) {
    c.act(c.options.length - 1);
    fightOn(c, fly);
  }
  spend(c);
  c.endTurn();
  fightOn(c, fly); // (if ships of the Dominion caught it)
}
