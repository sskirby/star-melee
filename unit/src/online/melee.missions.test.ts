// Missions played online: who picks them, and that everyone flies the same one (src/online/melee.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { room, shipped, browser, type Room } from './room.ts';
import { isDone } from '../../../src/fight-setup/missions.ts';
import type { MatchFlow } from '../../../src/match/match-flow.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { SKILLS } from '../../../src/config/skill.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/helpers.ts';
import { lose, online, atTheKraken } from './missions.set-up.ts';
import { all, ready, playToTheEnd, nothingSaved } from './melee.set-up.ts';
import { outOfShips } from '../sim/arena.ts';
import { sides } from '../melee/seats.set-up.ts';
import { ORANGE_TEAM, OURS, THEIRS } from '../../../src/sim/world/sides.ts';
import { PLAYER_2, playerNumber } from '../../../src/config/players.ts';
import { rulesetOf } from '../../../src/match/ruleset.ts';
const loaded = loadConfig(readJson),
  {
    missions: { list },
  } = loaded;
/** Notes what each page's world is like after every step: what it was for this one at that step. */
function hashesOf(r: Room): (g: MatchFlow, tick: number) => string | number {
  const seen = new Map(all(r).map((g) => [g as MatchFlow, new Map<number, string | number>()]));
  for (const g of all(r)) {
    const hostTicks = g.online!.fight.hostTicks!,
      was = hostTicks.onTick;
    hostTicks.onTick = (t, a, b) => {
      was?.(t, a, b);
      seen.get(g)!.set(t, hashWorld(hostTicks.world));
    };
  }
  return (g, tick) => {
    const hash = seen.get(g)!.get(tick);
    assert.ok(hash !== undefined, `step ${tick} was seen`);
    return hash;
  };
}
const alike = (r: Room) => {
  for (const g of all(r))
    assert.deepEqual(
      [g.seating.sides, g.seating.mission, sides(g), g.seating.fleets.map((f) => f.team)],
      [r.host.seating.sides, r.host.seating.mission, sides(r.host), r.host.seating.fleets.map((f) => f.team)],
    );
};
/** The first two seats end up on one side, whatever sides they were put on. */
function teamUpTheFirstTwo(r: Room): void {
  const together = () => r.host.seating.crowd[1].side === r.host.seating.crowd[0].side;
  if (!together()) r.host.seating.switchSide(playerNumber(2));
  if (!together()) r.guest.seating.switchSide(PLAYER_2);
  r.settle();
}
/** The keys that the guest hears for seat `seat` over this many frames. */
function keysHeard(r: Room, seat: number, frames: number): Set<number> {
  const heard = new Set<number>();
  for (let i = 0; i < frames; i++) {
    r.run(1);
    for (const bits of r.guest.online!.fight.hostTicks!.inputs[seat].values()) heard.add(bits);
  }
  return heard;
}

test('online everyone follows a host who never picked a mission', async () => {
  nothingSaved();
  const r = await room();
  r.host.setMode('melee');
  r.host.seating.setSides('pve');
  r.settle();
  alike(r);
  ready(r);
  assert.deepEqual(
    r.all((g) => g.state),
    ['playing', 'playing'],
  );
});

test('online a guest who never picked a mission can ask for PvE', async () => {
  nothingSaved();
  const r = await room();
  r.host.setMode('melee');
  r.settle();
  r.guest.seating.setSides('pve');
  r.settle();
  assert.equal(r.guest.seating.sides, 'pve');
  alike(r);
});

test('online the other team keeps its extra budget while the room looks at PvE', async () => {
  const r = await room();
  r.host.setMode('melee');
  r.host.seating.setSides('teams');
  r.host.seating.stepSideBudget(ORANGE_TEAM, 1);
  const before = r.host.seating.fleets.map((f) => f.budget);
  r.host.seating.setSides('pve');
  r.host.seating.setSides('teams');
  assert.deepEqual(
    r.host.seating.fleets.map((f) => f.budget),
    before,
  );
});

test('online two teams are as they were, also after a mission', async () => {
  const r = await room();
  r.host.setMode('melee');
  for (const _ of [1, 2]) r.host.online!.melee!.addComputer();
  r.settle();
  r.host.seating.setSides('teams');
  teamUpTheFirstTwo(r);
  const before = sides(r.host);
  r.host.seating.setSides('pve');
  r.host.seating.setMission({ id: 'kraken' });
  r.settle();
  ready(r);
  lose(r.host.world!, THEIRS);
  r.runUntil(() => r.host.state === 'over', "the host's match is over");
  r.host.showMenu();
  r.host.seating.setSides('teams');
  assert.deepEqual(sides(r.host), before);
});

test('online everyone sees the team and the mission that the host picked', async () => {
  const r = await online(3);
  r.host.seating.setMission({ id: 'storm', level: 'easy' });
  r.settle();
  assert.deepEqual(sides(r.host), [OURS, OURS, OURS]);
  alike(r);
});

test('online any player can pick another mission', async () => {
  const r = await online(3);
  r.watchers[0].seating.setMission({ id: 'kraken' });
  r.settle();
  assert.equal(r.host.seating.mission.id, 'kraken');
  alike(r);
});

test('online another mission asks everyone again whether they are ready', async () => {
  const r = await online(3);
  r.guest.online!.setReady();
  r.settle();
  assert.equal(r.host.seating.crowd[1].ready, true);
  r.host.seating.setMission({ level: 'hard' });
  r.settle();
  assert.equal(r.host.seating.crowd[1].ready, false);
});

test("online a ready that crosses a change of the mission doesn't count", async () => {
  const r = await online(2);
  r.host.seating.setMission({ id: 'storm' });
  r.guest.online!.setReady();
  r.settle();
  assert.equal(!!r.host.seating.crowd[1].ready, false);
});

for (const { id } of shipped.missions.list) {
  test(`online everyone flies the same fight: ${id}`, async () => {
    const r = await online(3);
    r.host.seating.setMission({ id });
    r.settle();
    ready(r);
    const hashAt = hashesOf(r);
    r.run(200);
    for (const g of all(r)) {
      assert.equal(g.state, 'playing');
      assert.equal(g.world!.sides.join(), r.host.world!.sides.join());
      assert.equal(g.online!.fight.hostTicks!.resyncs, 0);
      assert.ok(g.online!.fight.hostTicks!.tick > 100);
    }
    assert.equal(hashAt(r.guest, 100), hashAt(r.host, 100));
  });
}

test("online the host's computer flies the enemies", async () => {
  const r = await atTheKraken(),
    pressed = keysHeard(r, 2, 120);
  assert.ok(pressed.size > 1, `keys ${[...pressed]}`);
});

test('online the enemies are no players', async () => {
  assert.deepEqual((await atTheKraken()).guest.people(), [0, 1]);
});

for (const level of SKILLS)
  test(`online the enemies of a mission on ${level} fly as well as its level says`, async () => {
    const r = await atTheKraken(level),
      { skill } = list[1].levels![SKILLS.indexOf(level)];
    r.run(10);
    assert.equal(r.host.online!.melee!.pilots[2]!.skill, skill);
  });

test('online another mission is no rematch', async () => {
  const r = await atTheKraken();
  lose(r.host.world!, THEIRS);
  lose(r.guest.world!, THEIRS);
  playToTheEnd(r);
  assert.equal(r.host.online!.sameAgain, true);
  r.host.seating.mission = { id: 'storm', level: 'normal' };
  assert.equal(r.host.online!.sameAgain, false);
});

for (const [what, file, tweak] of [
  ['missions', 'config/missions.json', { list: list.slice(1) }],
  ['ship to protect', 'config/missions.json', { wards: { ship: 'iron_swarm' } }],
  ['flagship', 'config/campaign.json', { flagship: { ship: 'iron_swarm' } }],
] as const) {
  test(`online a guest is told of the host\'s tweaks if they are only to the ${what}`, async () => {
    const r = await room({ host: { [file]: tweak } });
    r.settleTo(() => r.guest.online!.sameGame.settled, 'the guest has the tweaks');
    r.host.setMode('melee');
    r.host.seating.setSides('pve');
    r.settle();
    assert.deepEqual([r.guest.ruleset.from, r.guest.fightTweaked, r.host.fightTweaked], ['host', 'yes', 'yes']);
    assert.equal(r.guest.coop.keepsRuns, false); // (a gauntlet goes by them too)
  });
}

test('online a guest with the same tweaks to the missions as the host plays a tweaked mission', async () => {
  const tweaks = { 'config/missions.json': { list: list.slice(1) } };
  const r = await room({ host: tweaks, guest: tweaks });
  r.host.setMode('melee');
  r.host.seating.setSides('pve');
  r.settle();
  assert.deepEqual([r.guest.ruleset.from, r.guest.fightTweaked, r.host.fightTweaked], ['own', 'yes', 'yes']);
});

test("online a guest's own tweaks to the missions are not in use", async () => {
  const r = await room({ guest: { 'config/missions.json': { list: list.slice(1) } } });
  r.settleTo(() => r.guest.online!.sameGame.settled, "the guest has the host's config");
  r.host.setMode('melee');
  r.host.seating.setSides('pve');
  r.settle();
  assert.equal(r.guest.fightTweaked, 'no');
});

test('online a host whose tweak takes the picked mission away has everyone on the first that is left', async () => {
  const r = await online(2);
  r.host.useRuleset(rulesetOf({ ...shipped, missions: { ...shipped.missions, list: list.slice(1) } }));
  assert.equal(r.host.seating.mission.id, list[1].id);
});

test('online who comes in the middle of a mission sees it as it is', async () => {
  const r = await online(4);
  r.host.seating.setMission({ id: 'kraken' });
  r.settle();
  ready(r);
  r.run(60);
  const late = await browser();
  r.watch(late);
  r.settle();
  r.run(20);
  const g = all(r).at(-1)!;
  assert.deepEqual(
    [g.state, g.seating.sides, g.melee.mission?.id, g.world!.sides.join()],
    ['playing', 'pve', 'kraken', r.host.world!.sides.join()],
  );
});

test('online who comes in the middle of a mission sees it after a melee that somebody won, too', async () => {
  const r = await online(3);
  r.host.seating.setSides('free');
  r.settle();
  ready(r);
  r.run(20);
  for (const { world } of all(r)) outOfShips(world!, ...world!.ships.slice(1));
  playToTheEnd(r);
  r.host.seating.setSides('pve');
  r.settle();
  ready(r);
  r.run(60);
  const late = await browser();
  r.watch(late);
  r.settle();
  assert.equal(late.state, 'playing');
});

test('online a mission that was won is so for everyone, and they can go again', async () => {
  const r = await online(2);
  r.host.seating.setMission({ id: 'kraken' });
  r.settle();
  ready(r);
  r.run(20);
  lose(r.host.world!, THEIRS);
  playToTheEnd(r);
  for (const g of all(r)) assert.equal(isDone(g.world!), true);
  ready(r);
  r.run(10);
  for (const g of all(r)) assert.deepEqual([g.state, g.melee.mission?.id], ['playing', 'kraken']);
});

/** The guest hears the host say that a melee with this mission has begun. */
function guestHearsOfMatch(r: Room, mission: string): void {
  const { pilotInfo } = r.host.online!.melee!,
    [{ team }] = r.host.seating.fleets,
    { net } = r.host.config;
  const start = {
    seed: 1,
    mode: 'melee',
    ships: team.slice(0, 2),
    teams: [team],
    arena: r.host.arena,
    delayTicks: 3,
    tune: net,
    hashEvery: 60,
    countdown: 0,
    pilots: pilotInfo,
    mission: { id: mission, level: 'easy' },
  };
  r.guest.online!.receive({
    type: 'match',
    start,
    duels: [],
    n: 0,
    p: false,
    by: -1,
    goes: 0,
    ended: false,
    round: 1,
    tally: [0],
    you: 1,
  } as never);
}

for (const [name, id, state] of [
  ['a guest flies the mission that the host starts', 'kraken', 'playing'],
  ["a guest stays out of a mission that there isn't", 'x', 'menu'],
]) {
  test(`online ${name}`, async () => {
    const r = await online(2);
    guestHearsOfMatch(r, id);
    assert.equal(r.guest.state, state);
  });
}
