// The goals of two teams online: who picks them, and that everyone flies the same fight (src/online/melee.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { room, shipped, type Room } from './room.ts';
import { lose } from './missions.set-up.ts';
import { all, ready, playToTheEnd, nothingSaved } from './melee.set-up.ts';
import type { GoalChoice } from '../../../src/melee/goals.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { checkStart } from '../../../src/online/received-checks.ts';
import { watchedRoom } from './online-room.ts';
import { BLUE_TEAM, ORANGE_TEAM } from '../../../src/sim/world/sides.ts';
const TUG: GoalChoice = { kind: 'tug', attackers: BLUE_TEAM };

// ---------------------------------------------------------------- online

/** A room of three, where the host has picked two teams. */
async function twoTeams(): Promise<Room> {
  nothingSaved();
  const r = await watchedRoom();
  r.host.setMode('melee');
  r.host.seating.setSides('teams');
  r.settle();
  return r;
}
const goals = (r: Room) => all(r).map((g) => g.seating.goal);

test('online everyone sees the goal that the host picked', async () => {
  const r = await twoTeams();
  r.host.seating.setGoal({ kind: 'convoy', attackers: ORANGE_TEAM });
  r.settle();
  assert.deepEqual(
    goals(r),
    all(r).map(() => ({ kind: 'convoy', attackers: 1 })),
  );
});

test('online a guest may pick the goal', async () => {
  const r = await twoTeams();
  r.guest.seating.setGoal({ kind: 'tug' });
  r.settle();
  assert.deepEqual(
    goals(r),
    all(r).map(() => TUG),
  );
});

test('online another goal takes back who was ready', async () => {
  const r = await twoTeams();
  r.guest.online!.setReady();
  r.settle();
  assert.equal(r.host.seating.crowd[1].ready, true);
  r.host.seating.setGoal({ kind: 'tug' });
  r.settle();
  assert.deepEqual(
    r.host.seating.crowd.map((p) => !!p.ready),
    r.host.seating.crowd.map(() => false),
  );
});

for (const kind of ['tug', 'convoy', 'tow'] as const)
  test(`online every page flies the same ${kind} fight`, async () => {
    const r = await twoTeams();
    r.host.seating.setGoal({ kind });
    r.settle();
    ready(r);
    const worlds = all(r).map((g) => g.world!);
    assert.deepEqual(
      worlds.map((w) => [w.wrecks.length, w.convoys.length]),
      worlds.map(() => (kind === 'convoy' ? [0, 1] : [1, 0])),
    );
    assert.equal(new Set(worlds.map(hashWorld)).size, 1);
  });

test('online a guest who picks the convoy again keeps who the host had attack it', async () => {
  const r = await twoTeams();
  r.host.seating.setGoal({ kind: 'convoy', attackers: ORANGE_TEAM });
  r.host.seating.setGoal({ kind: 'last' });
  r.settle();
  r.guest.seating.setGoal({ kind: 'convoy' });
  r.settle();
  assert.deepEqual(
    goals(r),
    all(r).map(() => ({ kind: 'convoy', attackers: 1 })),
  );
});

test('online everyone sees the host go back to the last team flying', async () => {
  const r = await twoTeams();
  r.host.seating.setGoal({ kind: 'tug' });
  r.settle();
  r.host.seating.setGoal({ kind: 'last' });
  r.settle();
  assert.deepEqual(
    goals(r).map((g) => g.kind),
    all(r).map(() => 'last'),
  );
});

test("online a ready that crosses a change of the goal doesn't count", async () => {
  const r = await twoTeams();
  r.host.seating.setGoal({ kind: 'tug' });
  r.guest.online!.setReady();
  r.settle();
  assert.equal(!!r.host.seating.crowd[1].ready, false);
});

test("online the goal that is picked already takes nobody's ready back", async () => {
  const r = await twoTeams();
  r.host.seating.setGoal({ kind: 'tug' });
  r.settle();
  r.guest.online!.setReady();
  r.settle();
  r.host.seating.setGoal({ kind: 'tug' });
  r.settle();
  assert.equal(r.host.seating.crowd[1].ready, true);
});

test('online another goal is no rematch', async () => {
  const r = await twoTeams();
  ready(r);
  for (const g of all(r)) lose(g.world!, ORANGE_TEAM);
  playToTheEnd(r);
  assert.equal(r.host.online!.sameAgain, true);
  r.host.seating.goal = TUG;
  assert.equal(r.host.online!.sameAgain, false);
});

for (const [field, tweak] of Object.entries({
  list: { entries: { tug: { tasks: { tugOfWar: { wrecks: 1 } } } } },
  tugs: { mass: 20 },
  convoys: { speed: 90 },
}))
  test(`online a guest plays with the host's tweaks if they are only to the ${field}`, async () => {
    const r = await room({ host: { 'config/missions.json': { [field]: tweak } } });
    r.settleTo(() => r.guest.online!.sameGame.settled, 'the guest has the tweaks');
    r.host.setMode('melee');
    r.host.seating.setSides('teams');
    r.host.seating.setGoal({ kind: 'tug' });
    r.settle();
    assert.deepEqual(r.guest.config.missions[field as 'list'], r.host.config.missions[field as 'list']);
    assert.notDeepEqual(r.guest.config.missions[field as 'list'], shipped.missions[field as 'list']);
    assert.deepEqual([r.guest.fightTweaked, r.host.fightTweaked], ['yes', 'yes']);
  });

test('online a guest has their own goals back after a host who had tweaked them', async () => {
  const r = await room({
    host: { 'config/missions.json': { tugs: { mass: 20 } } },
    guest: { 'config/missions.json': { tugs: { mass: 77 } } },
  });
  r.settleTo(() => r.guest.online!.sameGame.settled, 'the guest has the tweaks');
  assert.equal(r.guest.config.missions.tugs.mass, 20);
  r.guest.goingOnline.leave();
  assert.equal(r.guest.config.missions.tugs.mass, 77);
});

test('online a view with a goal that makes no sense changes nothing', async () => {
  const r = await twoTeams(),
    view = r.host.online!.spectators.view();
  r.guest.online!.receive({ ...view, you: 1, goal: { kind: 'mad', attackers: 0 } } as never);
  assert.equal(r.guest.seating.goal.kind, 'last');
});

test('online a start with a goal that makes no sense is refused', async () => {
  const r = await twoTeams();
  ready(r);
  const start = r.host.online!.match!.start;
  assert.ok(checkStart(r.guest, { type: 'start', ...start } as never));
  assert.equal(checkStart(r.guest, { type: 'start', ...start, goal: { kind: 'mad', attackers: 0 } } as never), null);
});
