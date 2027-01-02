// Melees (src/online/melee.ts) as properties: whatever players do in the room, and in whatever order their messages arrive, everyone ends up
// with the same seats, teams and match; and whatever a broken page sends, nothing throws. One case at a time: unit/src/online/melee.test.ts.
import { MELEE_SIDES } from '../../../src/melee/melee-seating.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { check } from '../../support/property.ts';
import { Room, shipped, wait, type RoomLink } from './room.ts';
import { FakeGame } from './fakes/game.ts';
import { outOfShips } from '../sim/arena.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { teamFits } from '../../../src/fight-setup/teams.ts';
import { sideSizes } from '../../../src/melee/fleets.ts';
import { GOAL_KINDS } from '../../../src/melee/goals.ts';
import { SKILLS } from '../../../src/config/skill.ts';
import type { NetMessage } from '../../../src/online/protocol.ts';
import { OURS, sideNumber } from '../../../src/sim/world/sides.ts';
import { playerNumber, SPECTATOR } from '../../../src/config/players.ts';

/** (Fewer ships: each case makes new games.) */
const config = { ...shipped, ships: shipped.ships.toSorted((a, b) => a.score - b.score).slice(0, 12) };
const PEOPLE = 5;
const MISSIONS = config.missions.list;

/** What one of them does: 0 is the host. */
const DEEDS = [
  'ready',
  'not ready',
  'new team',
  'name',
  'look away',
  'look back',
  'leave',
  'lose touch',
  'come',
  'more budget',
  'add a computer',
  'remove a computer',
  'hazards',
  'pause',
  'to the menu',
  'end the match',
  'another mode',
  'come back',
  'reload',
  'notice',
  'other sides',
  'another mission',
  'another goal',
  'other side',
  'keep a ship',
  'new ships for the team',
] as const;
interface Step {
  who: number;
  does: (typeof DEEDS)[number];
  /** How many messages arrive before the next. */
  arrive: number;
  frames: number;
}
const steps: fc.Arbitrary<Step[]> = fc.array(
  fc.record({
    who: fc.nat(PEOPLE - 1),
    does: fc.oneof(
      { weight: 5, arbitrary: fc.constant('ready' as const) },
      { weight: 8, arbitrary: fc.constantFrom(...DEEDS) },
    ),
    arrive: fc.constantFrom(0, 1, 2, 5, 1000),
    frames: fc.constantFrom(0, 0, 0, 1, 8),
  }),
  { minLength: 5, maxLength: 40, size: 'max' },
);

class Party {
  readonly room: Room;
  /** Everyone in the room but the host and the first guest, and the connection of each. */
  readonly ends = new Map<FakeGame, RoomLink>();
  /** What each of them joined with. */
  readonly tokens = new Map<FakeGame, string>();
  private n = 0;

  constructor() {
    this.room = new Room(this.newGame(), this.newGame());
    this.ends.set(this.room.guest, this.room.guestLink);
    this.tokens.set(this.room.guest, 'token-first');
    this.room.hostLink.token = this.room.guestLink.token = 'token-first';
    this.room.settle();
    this.room.host.setMode('melee');
    this.room.settle();
  }

  private newGame(): FakeGame {
    const g = new FakeGame(config);
    g.myName = `N${this.n++}`;
    return g;
  }

  /** Pages that are gone, though the host has yet to notice. */
  readonly unnoticed = new Set<FakeGame>();

  /** Those who are here, host first. */
  get here(): FakeGame[] {
    return this.room.all((g) => g).filter((g) => g.online && !g.online.closed && !this.unnoticed.has(g));
  }

  /** The page is gone, without a word. */
  vanish(g: FakeGame): void {
    const end = this.ends.get(g)!;
    end.sending = [];
    end.closed = true;
    this.unnoticed.add(g);
  }

  /** The host learns of it. */
  notice(g: FakeGame): void {
    this.unnoticed.delete(g);
    const hosts = this.ends.get(g)!.other;
    if (!hosts.closed) hosts.drop();
    if (g.online) g.goingOnline.leave();
  }

  come(token = `token-${this.n}`): void {
    if (
      this.here.length >= PEOPLE + 1 ||
      this.room.host.online!.waiting /* then they would take the free seat of a duel */
    )
      return;
    const g = this.newGame();
    this.tokens.set(g, token);
    this.ends.set(g, this.room.watch(g, { token }));
  }

  /** Up to `n` messages arrive, one from each connection in turn. */
  arrive(n: number): void {
    let left = n;
    for (let moved = true; moved && left > 0; ) {
      moved = false;
      for (const l of this.room.links)
        if (left > 0 && l.deliver()) {
          moved = true;
          left--;
        }
      if (!moved)
        for (const g of this.here)
          if (g.online!.hostsPicker.newest) {
            g.online!.hostsPicker.showPending();
            moved = true;
          }
    }
  }

  do({ who, does, arrive, frames }: Step): void {
    const { host } = this.room,
      g = this.here[who % this.here.length],
      o = g.online!,
      me = o.me,
      pick = g.picks[me];
    const between = g.state === 'menu' || g.state === 'over';
    switch (does) {
      case 'ready':
        if (pick && between && !pick.ready) g.startMatch();
        break;
      case 'not ready':
        if (pick?.ready && g.state === 'menu') g.startMatch();
        break;
      case 'new team':
        if (pick && g.state === 'menu') g.seating.reroll(me);
        break;
      case 'name':
        if (between) {
          g.setMyName(`N${this.n++}`);
          o.sayName();
        }
        break;
      case 'look away':
        g.hide();
        break;
      case 'look back':
        g.hide(false);
        break;
      case 'leave':
        if (g !== host) g.goingOnline.leave();
        break;
      case 'lose touch':
        if (g !== host) this.ends.get(g)!.drop();
        break;
      case 'come':
        this.come();
        break;
      // (With the old connection gone; or still there, as far as the host knows.)
      case 'come back':
        this.comeBack();
        break;
      case 'reload':
        if (g !== host) this.reload(g);
        break;
      case 'notice':
        this.noticeOne();
        break;
      // (Not without a guest: whoever watches then joins again to play, which is another room's test.)
      case 'another mode':
        if (host.state === 'menu' && !host.online!.linkLost && !host.online!.waiting)
          g.setMode(g.mode === 'melee' ? 'duel' : 'melee');
        break;
      case 'more budget':
        if (host.state === 'menu') this.stepBudgets(who);
        break;
      case 'add a computer':
        if (host.state === 'menu') host.online!.melee?.addComputer();
        break;
      case 'remove a computer':
        if (host.state === 'menu')
          host.online!.melee?.removeComputer(playerNumber(host.seating.crowd.findIndex((p) => !p.human)));
        break;
      case 'other sides':
        if (g.state === 'menu') g.seating.setSides(MELEE_SIDES[(arrive + frames) % 3]);
        break;
      case 'another goal':
        if (g.state === 'menu')
          g.seating.setGoal({
            kind: GOAL_KINDS[(arrive + frames) % GOAL_KINDS.length],
            attackers: sideNumber(who % 2),
          });
        break;
      case 'another mission':
        if (g.state === 'menu')
          g.seating.setMission({ id: MISSIONS[(arrive + frames) % MISSIONS.length].id, level: SKILLS[who % 3] });
        break;
      case 'other side':
        if (pick && g.state === 'menu') g.seating.switchSide(me);
        break;
      case 'keep a ship':
        if (pick && g.state === 'menu' && g.seating.inTeams) g.seating.toggleKeepIn(pick.side!, frames % 2);
        break;
      case 'new ships for the team':
        if (pick && g.state === 'menu' && g.seating.inTeams) g.seating.rerollSide(pick.side!);
        break;
      case 'hazards':
        if (host.state === 'menu') host.setArena({ hazards: who % 2 ? 'high' : 'low' });
        break;
      case 'pause':
        if (g.state === 'playing' && !o.watching) g.togglePause();
        break;
      case 'to the menu':
        if (g.state === 'over') g.showMenu();
        break;
      case 'end the match':
        if (host.state === 'playing' && host.flyers.crowd) endMatch(host);
        break;
    }
    this.passFrames(frames, arrive);
  }

  /** The last who left joins again. */
  private comeBack(): void {
    const gone = [...this.tokens].filter(([x]) => !this.here.includes(x)).at(-1);
    if (gone) this.come(gone[1]);
  }

  private reload(g: FakeGame): void {
    this.vanish(g);
    this.come(this.tokens.get(g));
  }

  private noticeOne(): void {
    const [gone] = this.unnoticed;
    if (gone) this.notice(gone);
  }

  /** The host steps the budget of a seat, and of a side if there are sides. */
  private stepBudgets(who: number): void {
    const { host } = this.room;
    host.seating.stepBudget(playerNumber(who % host.picks.length), who % 2 ? 1 : -1);
    if (host.seating.fleets.length)
      host.seating.stepSideBudget(sideNumber(who % host.seating.fleets.length), who % 3 ? 1 : -1);
  }

  /** Messages arrive, and then after each frame of everyone's page. */
  private passFrames(frames: number, arrive: number): void {
    this.arrive(arrive);
    for (let i = 0; i < frames; i++) {
      for (const p of this.here) p.tick(1 / 60);
      this.arrive(arrive);
    }
  }

  close(): void {
    for (const g of [...this.unnoticed]) this.notice(g);
    for (const g of this.here) g.goingOnline.leave();
    wait(1000);
  }
}

/**
 * One side loses all its ships, which has to end the match: only the host's page knows of it, so if the match went on, the others would
 * bring new ships. In a mission it is the players' side, as one may go on without their enemies, and otherwise everyone but one player.
 */
function endMatch({ world, seating }: FakeGame): void {
  const { ships } = world!;
  outOfShips(world!, ...(seating.inMission ? ships.filter((s) => s.side === OURS) : ships.slice(1)));
}

// ---------------------------------------------------------------- what must hold once all is quiet

/** Everyone looks, those who are gone are missed, and all that is on its way arrives. */
function allLook(p: Party): void {
  for (const g of [...p.unnoticed]) p.notice(g);
  for (const g of p.here) g.hide(false);
  p.room.settle();
}

/** From another mode, the host takes the room back to the picker of a melee. */
function backToMelee(p: Party): void {
  p.room.host.showMenu();
  p.room.settle();
  p.room.host.setMode('melee');
  p.room.settle();
}

/** Nobody does anything for a while: nothing is paused, and the pages play on. */
function idle(p: Party): void {
  const { host } = p.room;
  p.room.pass(3); // (nobody lost is brought back more often: GIVE_BACK_MS)
  if (host.onlinePaused) host.togglePause();
  for (let i = 0; i < 240; i++) {
    for (const g of p.here) g.tick(1 / 60);
    p.room.settle();
  }
}

/** Everyone who is here is in the fight, which is one and the same, and none is far behind the host. */
function assertOneFight({ here, room: { host } }: Party): void {
  for (const g of here) assert.equal(g.state, 'playing', `${g.myName}`);
  const at = Math.min(...here.map((g) => g.online!.fight.hostTicks!.tick)),
    alike = here.filter((g) => g.online!.fight.hostTicks!.tick === at);
  assert.equal(new Set(alike.map((g) => hashWorld(g.world!))).size, 1, 'one fight');
  for (const g of here.slice(1))
    assert.ok(
      g.online!.fight.hostTicks!.tick > host.online!.fight.hostTicks!.tick - 60,
      `${g.myName} at ${g.online!.fight.hostTicks!.tick} of ${host.online!.fight.hostTicks!.tick}`,
    );
}

/** No seat is had twice, and everyone with one is here, as is anyone without one if all four are taken. */
function assertSeatsFilled({ here, room: { host } }: Party): void {
  const seen = here.map((g) => g.online!.me).filter((i) => i !== SPECTATOR);
  const people = host.seating.crowd.filter((c) => c.human);
  assert.equal(seen.length, people.length, 'everyone with a seat is here');
  assert.ok(people.length === 4 || people.length === here.length, 'nobody is left without a seat while there are any');
}

/** Everyone sees the picker as the host does. */
function assertSamePicker({ here, room: { host } }: Party): void {
  for (const g of here) {
    const what = (x: FakeGame) =>
      x.seating.crowd.map((c) => [c.team.join(), c.budget, c.name ?? '', c.human, c.skill, !!c.ready, !!c.away]);
    assert.deepEqual(what(g), what(host), `${g.myName} sees`);
    assert.equal(g.arena.hazards, host.arena.hazards);
    assert.deepEqual(
      [g.seating.sides, g.seating.inMission && g.seating.mission, g.seating.hasGoal && g.seating.goal],
      [host.seating.sides, host.seating.inMission && host.seating.mission, host.seating.hasGoal && host.seating.goal],
      `whom ${g.myName} is to fight`,
    );
    const teams = (x: FakeGame) =>
      x.seating.inTeams && [
        x.seating.crowd.map((c) => c.side),
        x.seating.fleets.map((f) => [f.team.join(), f.budget, x.seating.keptOf(f).join()]),
      ];
    assert.deepEqual(teams(g), teams(host), `the teams ${g.myName} sees`);
    if (g.online!.me !== SPECTATOR) assert.equal(g.seating.crowd[g.online!.me].name, g.myName);
  }
}

/** No side is empty, and every team fits its budget. */
function assertTeamsFit({ room: { host } }: Party): void {
  if (host.seating.inTeams) {
    const sizes = sideSizes(host.seating.crowd);
    assert.ok(
      host.seating.crowd.length < 2 || (host.seating.inMission ? sizes[1] === 0 : sizes.every((n) => n > 0)),
      `sides ${sizes}`,
    );
    host.seating.fleets.forEach((f, side) =>
      assert.ok(teamFits(f.team, f.budget, config.ships, config.teams, sizes[side])),
    );
  }
  for (const c of host.seating.crowd) assert.ok(teamFits(c.team, c.budget, config.ships, config.teams));
}

test('whatever they do in a room, in any order, all see the same seats, teams and match, which starts when all are ready', () =>
  check(
    steps,
    (all) => {
      const p = new Party(),
        { host } = p.room;
      try {
        for (const s of all) p.do(s);
        allLook(p);
        if (host.online!.waiting) return; // the guest of a duel has left: unit/src/online/received-checks.property.test.ts
        if (host.mode !== 'melee') {
          if (host.state === 'playing') return;
          backToMelee(p);
        }
        idle(p);

        const { melee } = host.online!;
        assert.equal(host.seating.crowd.length, melee!.seats.length);
        const seen = p.here.map((g) => g.online!.me).filter((i) => i !== SPECTATOR);
        assert.equal(new Set(seen).size, seen.length, `seats ${seen}`);
        assert.ok(host.seating.crowd.length <= 4);
        if (host.state === 'playing') return assertOneFight(p);
        assertSeatsFilled(p);
        assertSamePicker(p);
        assertTeamsFit(p);
        assert.ok(
          !(host.seating.crowd.length > 1 && host.seating.crowd.every((c) => !c.human || c.ready)),
          'all are ready, and nothing starts',
        );
      } finally {
        p.close();
      }
    },
    { runs: 150 },
  ));

// ---------------------------------------------------------------- junk

const value = fc.oneof(
  fc.integer({ min: -3, max: 70 }),
  fc.double(),
  fc.boolean(),
  fc.constantFrom(null, undefined, 'melee', 'duel', '', '__proto__'),
  fc.array(fc.anything({ maxDepth: 1 }), { maxLength: 5 }),
  fc.anything({ maxDepth: 2 }),
);
interface Spoiled {
  from: number;
  nth: number;
  at: number;
  deeper: number;
  v: unknown;
  then: Step;
}
const spoiled: fc.Arbitrary<Spoiled[]> = fc.array(
  fc.record({
    from: fc.nat(PEOPLE - 1),
    nth: fc.nat(200),
    at: fc.nat(20),
    deeper: fc.nat(8),
    v: value,
    then: steps.map((s) => s[0]),
  }),
  { minLength: 1, maxLength: 20 },
);

/** Notes in `said` what is sent on every connection there is by now. */
function overhear(room: Room, said: Map<RoomLink, NetMessage[]>): void {
  for (const l of room.links)
    if (!said.has(l)) {
      const kept: NetMessage[] = [];
      said.set(l, kept);
      l.loses = (m) => {
        kept.push(JSON.parse(JSON.stringify(m)) as NetMessage);
        return false;
      };
    }
}

type Fields = Record<string, unknown>;

/** A copy of one of the melee's messages that a connection which is still open has sent, and that connection. */
function oneSent(said: Map<RoomLink, NetMessage[]>, from: number, nth: number) {
  const links = [...said.keys()].filter((l) => !l.closed && said.get(l)!.length);
  if (!links.length) return null;
  const link = links[from % links.length],
    kept = said
      .get(link)!
      .filter((m) => m.type !== 'bye' && m.type !== 'hello' && m.type !== 'tweaks' && m.type !== 'snap');
  if (!kept.length) return null;
  return { link, m: structuredClone(kept[nth % kept.length]) as unknown as Fields };
}

/** Makes one of the message's fields, or something inside that, `v`. False if it has no field to spoil. */
function spoilOne(m: Fields, at: number, deeper: number, v: unknown): boolean {
  const fields = Object.keys(m).filter((k) => k !== 'type' && k !== 's');
  if (!fields.length) return false;
  const field = fields[at % fields.length],
    inner = m[field];
  if (deeper % 2 && typeof inner === 'object' && inner) {
    const keys = Object.keys(inner),
      key = keys[deeper % Math.max(1, keys.length)],
      leaf = (inner as Fields)[key];
    if (typeof leaf === 'object' && leaf && deeper > 3)
      (leaf as Fields)[Object.keys(leaf)[at % Math.max(1, Object.keys(leaf).length)]] = v;
    else (inner as Fields)[key] = v;
  } else m[field] = v;
  return true;
}

/**
 * One of the melee's messages that a connection has sent, with one of its fields (or something inside that) made `v`, and
 * that connection. Null if there is none to spoil.
 */
function wrongMessage(said: Map<RoomLink, NetMessage[]>, { from, nth, at, deeper, v }: Omit<Spoiled, 'then'>) {
  const sent = oneSent(said, from, nth);
  if (!sent || !spoilOne(sent.m, at, deeper, v)) return null;
  return { link: sent.link, message: sent.m as unknown as NetMessage };
}

test("a page that sends messages of a melee with something wrong in them breaks nobody else's", () =>
  check(
    spoiled,
    (all) => {
      const p = new Party(),
        said = new Map<RoomLink, NetMessage[]>();
      try {
        p.come();
        overhear(p.room, said);
        p.room.settle();
        for (const { then, ...spoil } of all) {
          overhear(p.room, said);
          p.do(then);
          const wrong = wrongMessage(said, spoil);
          if (!wrong) continue;
          wrong.link.send(wrong.message);
          p.arrive(1000);
          for (const g of p.here) g.tick(1 / 60);
          assert.ok(p.room.host.online, 'the host still has its room');
        }
      } finally {
        p.close();
      }
    },
    { runs: 200 },
  ));
