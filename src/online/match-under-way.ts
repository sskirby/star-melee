// A match that is under way, or has just ended, as the host sends it to whoever comes to it ('match'), and as their screen takes it up
// (watchMatch): a spectator, a guest who was lost, a player of a melee, or a host whose own page has reloaded.

import { HOST, type PlayerNumber, SPECTATOR, playerNumber } from '../config/players.ts';
import type { DuelResult } from '../fight-setup/teams.ts';
import type { CoopRun } from '../gauntlet/coop.ts';
import { type Tally, packTally, unpackTally } from '../match/tally.ts';
import { isInt } from '../maths/util.ts';
import type { Channel } from './net.ts';
import type { OnlineSession } from './online.ts';
import { contendersOf } from './match-start.ts';
import type { Came, NetMessage, StartInfo } from './protocol.ts';
import { checkStart } from './received-checks.ts';
import { loadWorld, saveWorld } from '../sim/netstate.ts';
import type { World } from '../sim/world/world.ts';

/** A match that the host has sent as it stands (`match`), checked: see checkSentMatch. */
interface SentMatch {
  start: StartInfo;
  /** The tick that it is at, and the world then, if it is not at its beginning: unchecked. */
  n: number;
  s: unknown;
  /** The matches begun in the room, and in a melee our seat. (Only what goes for us is checked.) */
  round: number;
  you: PlayerNumber;
  /** The running score before it. */
  tally: Tally;
  /** How its fights so far ended, and in a gauntlet, the run that has come as far as that. */
  results: DuelResult[];
  run?: CoopRun;
  /** That fight is over. */
  ended: boolean;
  /** We had a part in it before we were lost, in a mode for two... */
  back: boolean;
  /** ...or a melee of which this screen has the fight still. */
  again: boolean;
}

/** Host: the running match for spectators; `withWorld` sends the world as it is (for someone arriving mid-match). */
export function matchMessage(
  session: OnlineSession,
  { withWorld = false, to }: { withWorld?: boolean; to?: Channel } = {},
): NetMessage {
  const hostTicks = session.fight.hostTicks!;
  const mid = withWorld && hostTicks.tick > 0;
  return {
    type: 'match',
    start: session.match!.start,
    duels: session.match!.results,
    ...session.gauntlet.takenAtFight,
    n: mid ? hostTicks.tick : 0,
    ...(mid ? { s: saveWorld(hostTicks.world) } : {}),
    p: mid && hostTicks.paused,
    by: hostTicks.pausedBy,
    goes: hostTicks.goesAt,
    ended: false,
    ...standingOf(session),
    ...(session.melee && to && { you: session.melee.seatOf(to) }),
  };
}

/** Host: what 'match' says besides the fight. */
function standingOf(session: OnlineSession): { round: number; tally: number[] } {
  return { round: session.matches, tally: packTally(session.match!.tallyBefore) };
}

/** Host: for a spectator who comes between two duels, or on the result screen, or a guest who is back between two duels: the fight that ended last, and how. */
export function sendEnded(session: OnlineSession, ch: Channel): void {
  const g = session.game,
    world = g.resultWorld ?? g.world; // (the host may be watching the replay)
  if (!session.match || !world || (g.state !== 'between' && g.state !== 'over')) return;
  const { results } = session.match,
    last = results.at(-1),
    message = endedMatch(session, world);
  ch.send(message);
  ch.send(
    last
      ? { type: 'duel', k: results.length - 1, crew: last.crew, ...(last.failed && { failed: true }) }
      : { type: 'over', n: message.n, s: message.s! },
  );
  session.gauntlet.sendPicks(ch);
}

/** ...as it stood in the end, in this world. */
export function endedMatch(session: OnlineSession, world: World): Extract<NetMessage, { type: 'match' }> {
  const n = session.fight.hostTicks?.tick ?? 1; // (any tick but 0 will do: nothing more is played of it)
  return {
    type: 'match',
    start: session.match!.start,
    duels: session.match!.results.slice(0, -1),
    ...session.gauntlet.takenAtFight,
    n,
    s: saveWorld(world),
    p: false,
    by: -1,
    goes: 0,
    ended: true,
    ...standingOf(session),
  };
}

/** Spectator, or a guest who was lost and is back, or a host whose page reloaded (RoomReload.restore): a match is running. Build it the way the players did, then go on from where the host is. */
export function watchMatch(session: OnlineSession, msg: Came<'match'>): void {
  const g = session.game,
    sent = checkSentMatch(session, msg);
  if (!sent) return;
  const { n, s, ended } = sent;
  takeSeatAsSent(session, sent);
  beginSentMatch(session, sent);
  if (n > 0 && !loadHostsWorld(session, s, 'load-match')) return;
  if (n > 0) g.usage?.cameLate();
  session.fight.hostTicks!.startAt(n, msg.p === true, msg.by, msg.goes);
  session.fight.ahead?.startAgain();
  if (ended) g.startsIn = -Infinity;
  else session.fight.showCountdown();
  g.render();
}

/** What another browser sent of a running match, or null if it makes no sense here. */
function checkSentMatch(session: OnlineSession, msg: Came<'match'>): SentMatch | null {
  const { n, s, round, you } = msg,
    sent = msg.start as Came<'start'> | null,
    start = sent && typeof sent === 'object' ? checkStart(session.game, sent) : null;
  if (!start) return null;
  const melee = start.mode === 'melee',
    back = !session.watching && !melee;
  if (melee && !isInt(round)) return null;
  if (melee && !session.isHost /* (nobody tells the host of its seat) */ && !maySitAt(you, start)) return null;
  if (back && (!isInt(round) || round < 1)) return null;
  const tally = unpackTally(msg.tally, contendersOf(start));
  if (!tally || !isTickCount(n) || !Array.isArray(msg.duels)) return null;
  if (n > 0 && (!s || typeof s !== 'object')) return null; // under way, but not how it stands
  const fought = start.mode === 'gauntlet' ? session.gauntlet.checkSent(start, msg.duels, msg.taken) : { results: [] };
  if (!fought) return null;
  return {
    start,
    n,
    s,
    round: round as number,
    you: playerNumber(you as number),
    tally,
    ...fought,
    ended: msg.ended === true,
    back,
    again: melee && session.matches === round && session.game.state === 'playing',
  };
}

/** Another browser says that this is our seat in a melee that began like this: may it be? */
const maySitAt = (you: unknown, { ships }: StartInfo): boolean =>
  isInt(you) && you !== HOST && you >= SPECTATOR && you < ships.length;

/** ...that so many ticks of a match were played? */
const isTickCount = (n: unknown): n is number =>
  isInt(n) && n >= 0 && n <= 0xffffffff; /* (two years; and a count that can't go up by 1 would never end) */

/** Our seat in a melee that is on may be another than we knew. (They let us in to watch, before they noticed that we had been lost.) */
function takeSeatAsSent(session: OnlineSession, { start, you }: SentMatch): void {
  if (start.mode !== 'melee' || session.isHost || session.me === you) return;
  session.me = you;
  if (!session.watching) session.hostsPicker.sayWhoWeAre();
}

/** The match that the host has sent is on here too, though the world is still as it was when the fight began. */
function beginSentMatch(
  session: OnlineSession,
  { start, n, round, tally, results, run, ended, back, again }: SentMatch,
): void {
  const melee = start.mode === 'melee',
    ours = session.isHost;
  // (Seats are given between matches: who has one in the middle of this melee has been in it before, perhaps on another page.)
  if ((!ended || back) && (!ours || melee)) session.noteMatch(start, back || again || n > 0 || results.length > 0); // (a duel's host waits for the guest first: GuestSeat.sendGame)
  session.beginMatch(start, results, {
    ended,
    back: back || again || ours || (melee && !session.watching && n > 0),
    tally,
    run,
  });
  if (melee || back) session.matches = round;
  if (back) session.match!.resumed = !ended;
}

/** The world as the host has sent it takes the place of ours: of a match under way, or as a match ended. If it can't be loaded, we leave the game. Returns whether it could. */
export function loadHostsWorld(session: OnlineSession, sent: unknown, kind: 'load-match' | 'load-ending'): boolean {
  const g = session.game,
    state = sent as Parameters<typeof loadWorld>[1];
  try {
    if (kind === 'load-ending') g.recording?.hostEnding(state);
    loadWorld(g.world!, state);
    return true;
  } catch (err) {
    if (session.isHost) throw err; // (our own, from before a reload: GoingOnline.reopen goes on without it)
    console.error(err);
    session.reportBadWorld(err, kind);
    const what = kind === 'load-match' ? 'the match' : 'the end of the match';
    g.goingOnline.leave({ reason: `Could not load ${what} from the host.`, ...session.mayReturn });
    return false;
  }
}
