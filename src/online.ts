// Online play around a match: the host / join dialog (OnlineLobby), and the
// session once both browsers are connected (OnlineSession): the handshake,
// the shared ship picker, starting matches on both
// screens, spectators, and leaving. The connection and the lockstep itself are in net.ts,
// the messages in protocol.ts. The MatchFlow (match-flow.ts) owns the menu's state and the world, and the Game
// (main.ts), which is one, shows them; a session reads and changes them through `this.game`.
//
// Spectators: whoever joins a room after the other player watches. They talk
// only to the host, who sends them the picker as it stands ('view'), each
// match as it starts, or as it is when they arrive ('match', with a
// snapshot), and both players' inputs as they are played ('feed'). Their own
// copy of the match runs from those, checked against the host's fingerprints
// like the guest's. They never send input, so they can't change the game.
//
// When the guest leaves, the room stays: the host goes back to the dialog, which shows the same
// code, and the spectators to the picker, until someone joins and takes the seat, or a spectator
// asks for it ('sit'): their page then joins again by itself, as a guest. Each guest gets a session of its own on the host, made when the
// one before left (guestLeft), so nothing of the last game reaches the next. When the host leaves,
// everyone's game is over.
//
// A fight or its result stays on screen when the other side goes (Game.stayBehind), until the player moves
// on. The host's room is open again meanwhile: whoever joins finds it in the picker, or on the result screen.
//
// A guest whose page reloads, or whose connection is lost, in the middle of a match gets the match back. The host
// stops where it is and keeps their seat for a while (hold); their page joins again, by the invite link in its address
// or by itself (OnlineLobby.comeBack), with the token it first had the seat with (choices.ts); and once it plays with the host's
// config it gets the match as it stands (sendGame), just as a spectator would, and both go on from there, paused.
//
// A host whose page reloads gets the room back, and the match in it. As it closes, the page keeps what a guest who is back would be
// sent (savedGame); the next one opens the room with the same code, plays on from that (restore), and holds the guest's seat as above.
// The others can't tell a reload from a closed tab, so they try to join again for as long as a guest's seat would be kept
// (hostGone). So do spectators who lose touch, at any time; they ask only to watch, so that they never get the seat by it.
//
// A player whose page goes out of sight says so ('away'), and the match pauses until both are back and one of them resumes.
//
// Melees, of up to four players: the host seats whoever is in the room (src/melee.ts), spectators too, and everyone but the host
// plays from what a spectator gets: the picker ('view', which says whose seat is whose) and each match ('match'). Nobody is waited for,
// so none of what is said above about lost guests, or pages out of sight but the host's, goes for them.
//
// Gauntlets for two (src/coop.ts): the guest flies beside the host, whose page flies the computers' ships and sends their keys with its
// own. Each fight ends by the host's word. In between each player says what they have settled on
// ('choose'), and once the host has both it says so ('fight') and the next begins, on whatever that names: a guest who takes theirs back
// just then is too late, on both screens. Whoever is left when the other goes, for a while or for good, is not made to give up the run: it waits
// for as long as they like, and they can have the computer fly on in the other's place (carryOn). A guest who comes back to the host gets their ship back;
// a guest whose host is gone plays on alone, as the match lives with the host's page.
//
// Config: the host's tweaks are the session's. Whoever's config differs gets
// them on arrival ('tweaks'), and everyone gets them again whenever the host
// saves new ones in the picker. Each side says which config it plays with
// ('hello', again after loading the host's), and the host starts a match, or
// shows one to a spectator, only once theirs is the host's.
//
// Releases: two copies of the game from before and after an update don't play each other, and the
// older side is offered a reload (versionsDiffer). A host's reload would lose the room, which lives with the page:
// the page that comes back opens it again with the same code (Game.pageClosing, OnlineLobby.host), and
// the others try to join until it is there (waitForHost). Only a guest who comes back to a match with a newer copy
// plays it to its end, if protocol and config are the same, as a reload of the host's would lose it: the host's
// snapshots put right whatever goes differently. Whoever is ready for another match is told then.

import { loadConfig, browserReadJson, DownloadError } from './config.ts';
import { tweakedReadJson, checkTweakFiles, countFightFiles, tweaksMissions } from './tweaks.ts';
import { CONFIG_VERSION, migrateTweaks } from './migrations.ts';
import { NetLink, JoinError, Lockstep, SPECTATOR, MAX_DELAY_TICKS, GOODBYE_MS, delayTicksFor, hashText, inputDelayFor, isPlayer, joinError, playersCanMend, normalizeCode, linkCode, type BrokerState, type Channel, type JoinStage } from './net.ts';
import { asReported, countEvent, reportError, reportOutOfTurn, reportOverLimit, reportPlayerProblem } from './telemetry.ts';
import { PROTOCOL_VERSION, isInt, isNum, type MatchMode, type NetMessage, type FleetView, type PickView, type PilotInfo, type Received, type StartInfo } from './protocol.ts';
import { otherRelease, type Release } from './release.ts';
import { isSkill } from './skill.ts';
import { checkArena, sameArena } from './arena-choice.ts';
import { saveWorld, loadWorld } from './netstate.ts';
import { Foresight } from './foresight.ts';
import { Pacing } from './pacing.ts';
import { FloodGuard, TooSlowError, WorkBudget } from './flood.ts';
import { World, WorldFullError } from './sim.ts';
import { starters, TEAMS } from './sides.ts';
import { playerIds, seatNames } from './seats.ts';
import { checkTeam, checkDuelResult, resultOf } from './teams.ts';
import { clamp, makeRng } from './util.ts';
import { cleanName } from './player-name.ts';
import { isMode, isOnlineMode, type Mode } from './modes.ts';
import { CoopRun } from './coop.ts';
import { rulesHash } from './gauntlet.ts';
import { checkGoal, goalRules, LAST_TEAM, type GoalChoice } from './goals.ts';
import { checkMission, missionRules, OURS, type MissionChoice } from './missions.ts';
import { AIPilot } from './ai.ts';
import { seatToken, rememberSeat, type RoomToReopen } from './choices.ts';
import { RANDOM_SHIP } from './picks.ts';
import { MELEE_SEATS, type MeleeSides, type Leaving, type MatchFlow, type PlayerPick } from './match-flow.ts';
import { MeleeRoom, checkSeats, type SavedSeat } from './melee.ts';
import { checkFleets, type SideFleet } from './fleets.ts';
import type { DuelResult } from './teams.ts';
import { checkTally, forThese, NO_TALLY, packTally, unpackTally, type Tally } from './tally.ts';
import type { Config, DelayTuning, Input, NetConfig, TweakFiles } from './types.ts';

/** Which side each player of a melee is on, as the host sent it: 0 or 1, with someone on each and a ship of these teams' for everyone. Null if not. */
const checkSides = (sent: unknown, teams: readonly string[][]): number[] | null =>
  (Array.isArray(sent) && sent.every((s) => s === 0 || s === 1) && teams.every((team, side) => { const n = sent.filter((s) => s === side).length; return n > 0 && n <= team.length; }) ? sent.slice() : null);

/** What a player picked, as another browser sent it: unchecked (OnlineSession.checkPick). */
interface SentPick { ship?: unknown; budget?: unknown; team?: unknown }

/** ...and as the host shows it: as unchecked. */
type SentView = { [K in keyof PickView]?: unknown };

/** Host: what its page keeps over a reload of what is played in the room (OnlineSession.savedGame). */
interface SavedGame {
  mode: MatchMode;
  /** The match under way, as a guest who is back would be sent it, if there is one... */
  match?: NetMessage;
  /** ...between two fights of a gauntlet, how the last one ended, what both have taken since, and what the host has settled on... */
  last?: DuelResult; since?: [number, number][]; pick?: number | null;
  /** ...how the guest had left it, if they had (hold)... */
  goneFor?: string;
  /** ...under which protocol and config it is played... */
  v?: number; config?: string;
  /** ...by whom, and in a melee, who has which seat, what the fleets of two teams may cost, and the room's running score, which a mission leaves out. */
  names?: string[]; seats?: SavedSeat[]; fleets?: SideFleet[]; tally?: Tally;
}

/** Host: one spectator's connection. */
interface Spectator {
  ch: Channel;
  /** Their config matches ours (after loading our tweaks, if needed), so they get the game. */
  ready: boolean;
  /** The config they last said they play with (their hello). */
  config: string;
  /** The release they named in it. */
  release?: unknown;
  /** performance.now() when they came. */
  came: number;
  /** performance.now() of their last message. */
  heard: number;
  flood: FloodGuard;
}

/** A silence this long is no mere hiccup: say when we give up on the other side, and let the host do so at once. */
const SILENT_SECONDS = 2;

/** Our own page did nothing for this many times the ping interval: it was asleep, so the silence says nothing about the others. */
const ASLEEP_PINGS = 3;

/** The free seat is kept this long for the spectator it was offered to, whose page has to join again: of two at once, one would only get to watch. */
const SEAT_KEPT_MS = 5000;

/** A spectator redraws the host's picker at most this often, however fast it changes. */
const VIEW_MS = 50;

/** Messages that don't touch the picker, so a view of it still to be drawn can wait past them. */
const BESIDE_PICKER: readonly NetMessage['type'][] = ['view', 'in', 'ticks', 'feed', 'hash', 'snap', 'ping', 'pong'];

/** What the dialog says while each step of hosting or joining is under way. */
const STAGE_TEXT: Partial<Record<JoinStage, string>> = {
  library: 'Loading online play...',
  server: 'Contacting the matchmaking server...',
  connect: 'Connecting to the host...',
  answer: 'Connected. Waiting for the host to answer...',
};
/** In a gauntlet they fly on the same side. */
const otherIs = ({ mode }: MatchFlow): 'partner' | 'opponent' => (mode === 'gauntlet' ? 'partner' : 'opponent');
const waiting = (game: MatchFlow): string => `Waiting for your ${otherIs(game)} to join...`;
const SERVER_LOST = 'Lost touch with the matchmaking server, so nobody can join right now. Reconnecting...';
/** Seconds of trying to reach the host before the dialog says it is still trying. */
const SLOW_CONNECT_SECONDS = 6;
/** What a guest or spectator being taken back into the room is told, before the step it is at. */
const COMING_BACK = 'Lost the connection, so getting you back into the game.';
const NOT_BACK = 'Could not get back into the game.';
/**
 * A guest or spectator waits this long for a host who has to reload, with this long between two tries to join again. A try
 * has only so many seconds to connect: one that began as the old page closed gets no answer, and must not hold up the next.
 * After one that ran out of time they get as long as any join, for a connection that is slow to open.
 */
const RELOAD_WAIT_SECONDS = 300, RELOAD_RETRY_MS = 2000, RELOAD_TRY_SECONDS = 8;
const NOT_RELOADED = 'Could not get back into the host\'s room. Ask them for a new code.';
/** ...and a guest who can decide meanwhile to play on alone. */
const TRYING = 'Trying to get back to them...';
/** What the ship of a player who is gone is called while the computer flies it. */
const WINGMAN = 'Computer wingman';
const NO_CODE = 'Type the room code your friend sees.';
/** The first protocol version whose host opens its room again when it reloads. */
const REOPENS_SINCE = 44;

/** A join that is tried again until it works (or `until`, by performance.now()): in which room, how often (ms), and what the dialog says meanwhile. */
interface Return {
  code: string; until: number; every: number; why: string;
  /** Whether we wait for a host who reloads, rather than go back to a match we were lost from. */
  reload: boolean;
  /** Their page has closed, for good for all we know. */
  closed?: boolean;
  /** The most seconds each step of a try may take. */
  trySeconds: number;
}
/** How long Esc does nothing after the online dialog comes up in the middle of something else (Game.dialogGrace). */
export const DIALOG_GRACE_SECONDS = 1;
/** The wait before the next try to get back into a match. */
const RETRY_MS = 2000;
/** Failures that trying again a moment later won't mend. */
const FINAL_KINDS = ['version', 'load', 'browser-incompatible'];

/** The room code of the invite link this page was opened with (?join=CODE), if it still counts. */
export function invitedTo(): string | null {
  return new URLSearchParams(location.search).get('join');
}

/**
 * The room the invite link led to is gone, or the player turned away from it: take the code out of the address, so
 * that a reload, a restored tab or a bookmark opens the menu and doesn't try a dead room. (While the room may still
 * be there the code stays: after a network failure, or a lost connection to the host, a reload tries again.)
 */
export function forgetInvite(): void {
  if (invitedTo() === null) return;
  const url = new URL(location.href);
  url.searchParams.delete('join');
  history.replaceState(history.state, '', url.href);
}

/** We play in this room: a reload leads back to it, also if its code was typed. */
function rememberInvite(code: string): void {
  if (normalizeCode(invitedTo()) === code) return;
  const url = new URL(location.href);
  url.searchParams.set('join', code);
  history.replaceState(history.state, '', url.href);
}

/** Tell Sentry of an online failure of this kind: in its logs if players can mend it, or else as an error. */
function reportOnline(err: Error, kind: string, where: Record<string, string>): void {
  const report = playersCanMend(kind, where.stage) ? reportPlayerProblem : reportError;
  report(err, { where: 'online', ...where, kind });
}

/** Tell the reports how hosting or joining failed (never the room code): Sentry (reportOnline), and a count in GoatCounter. */
export function reportJoinFailure(role: 'host' | 'join' | 'watch', e: JoinError): void {
  reportOnline(e, e.kind, { role, stage: e.stage });
  countEvent(`online/failed/${role}/${e.stage}/${e.kind}`);
}

/** PeerJS reported an error on a connection in use. */
class LinkError extends Error {
  constructor(kind: string, to: string) {
    super(`PeerJS error on the connection to the ${to}: ${kind}`);
    this.name = 'LinkError';
  }
}

/** The host / join dialog: a room code to share, or one to type. */
export class OnlineLobby {
  game: MatchFlow;
  code: string | null = null;
  /** Host: out of touch with the matchmaking server, which our room code lives on, so nobody can join. */
  serverLost = false;
  /** The invite link for `code`. */
  link = '';
  joinCode = '';
  /** The last code that came from an invite link, followed or pasted. */
  linked = '';
  status = '';
  error = false;
  /** The connection being made, until it connects or fails. */
  pending: NetLink | null = null;
  /** Whether `pending` is hosting or joining. */
  role: 'host' | 'join' = 'join';
  /** The step `pending` is on. */
  stage: JoinStage | null = null;
  slowTimer?: ReturnType<typeof setTimeout>;
  /** Trying to get back into a room. Null for any other join. */
  back: Return | null = null;
  /** Host: this page has to be reloaded, which then opens this room again (Game.pageClosing). */
  roomToReopen: RoomToReopen | null = null;
  /** Host: the room from before a reload, until it is open again. If that fails, hosting tries for it once more. */
  again: RoomToReopen | null = null;
  retryTimer?: ReturnType<typeof setTimeout>;
  /** The room that we last left while we only watched, without a seat (OnlineSession.close): whoever comes back to that by themselves doesn't ask for one. */
  watched = '';

  constructor(game: MatchFlow) { this.game = game; }

  /** Host: our room that nobody has joined yet. */
  get openRoom(): RoomToReopen | null { return this.pending && this.role === 'host' && this.code ? { code: this.code } : null; }

  /** Show the dialog afresh (optionally joining a code straight away). */
  open(code?: string): void {
    this.show(code);
    if (code) this.join(code);
  }

  /** The dialog afresh, with this code in its box, or asking for a reload that opens `roomToReopen` again. */
  show(code = '', roomToReopen: RoomToReopen | null = null): void {
    this.reset(code, roomToReopen);
    this.game.setOverlay('online');
  }

  private reset(code: string, roomToReopen: RoomToReopen | null = null): void {
    Object.assign(this, { code: null, link: '', joinCode: code, linked: normalizeCode(code), status: '', error: false, roomToReopen, again: null });
  }

  /**
   * What was typed or pasted in the code box. Of an invite link only its code stays. The rest is left as it is until
   * Join: rewriting it as it is typed moves the cursor, and doubles the letters of a keyboard that composes words.
   */
  setJoinCode(text: string): void {
    const code = linkCode(text);
    if (code) this.linked = code;
    this.joinCode = code ?? text;
    this.game.render();
  }

  /**
   * Join the code in the box, by its letters and digits. One of the wrong length is not looked up, unless an invite
   * link gave it: its host's codes may be another length than ours. While we wait for a reload, theirs or our own,
   * only the code of another room ends that.
   */
  submit(): void {
    const code = this.joinCode = normalizeCode(this.joinCode), want = this.game.config.net.roomCodeLength;
    const { back } = this, waits = !!back?.reload, keeps = waits || !!(this.roomToReopen ?? this.again);
    const wrong = (why: string) => this.setStatus(waits ? `${why} ${back.why}` : why, true);
    if (waits && code === normalizeCode(back.code)) { this.setStatus(back.why); void this.join(code, back); return; }
    if (!code && keeps) { wrong(NO_CODE); return; }
    if (!code || code.length === want || code === this.linked) { this.game.render(); void this.join(code); return; }
    if (!keeps) this.cancel(false); // whatever was still connecting would write over this
    wrong(`A room code has ${want} letters and digits.`);
  }

  setStatus(text: string, isError = false): void {
    Object.assign(this, { status: text, error: isError });
    this.game.render();
  }

  /** Open a room: a new one, or the one from before a reload `again`, for whoever waits for it (waitForHost). */
  async host(again: RoomToReopen | null = this.again): Promise<void> {
    forgetInvite();
    const link = this.newLink('host');
    this.again = again;
    this.game.render();
    try {
      const code = await link.host(() => {
        const { online } = this.game;
        if (online?.link === link && online.absence) online.guestBack();
        else if (this.pending === link) this.connected(link, 0, code); // (not if the host closed the room as they came in)
      }, again ?? undefined);
      if (this.pending !== link) return;
      this.again = null;
      this.showCode(code);
      if (again && code === again.code && this.game.reopenOnline(link, again)) {
        Object.assign(this, { pending: null, stage: null });
        countEvent('online/reopened/match');
        return;
      }
      this.setStatus(!again || (code === again.code && !again.token) ? waiting(this.game) : code === again.code ? `Your room is open again, with the same code. Waiting for your ${otherIs(this.game)} to come back...`
        : 'Your old room code could not be had again, so send your friend this one.', !!again && code !== again.code);
      countEvent(again ? 'online/reopened' : 'online/hosting');
    } catch (err) {
      this.failed(link, err);
    }
  }

  /** The room code to share, and its invite link. */
  showCode(code: string): void {
    const url = new URL(location.href);
    url.search = `?join=${code}`;
    url.hash = '';
    Object.assign(this, { code, link: url.href });
  }

  /** Host, with the last fight still on screen: whether someone else can come. */
  get roomNote(): string { return this.serverLost ? SERVER_LOST : 'Your room is still open.'; }

  /** Host: the other player is gone (`reason` says how) but the room is still open: the dialog, once it comes up, waits for the next with the same code. */
  reopen(link: NetLink, code: string, reason: string, broker: BrokerState): void {
    Object.assign(this, { pending: link, role: 'host', stage: null, serverLost: broker === 'lost' });
    this.showCode(code);
    if (broker === 'lost') this.setStatus(`${reason} ${SERVER_LOST}`, true);
    else this.setStatus(`${reason} Your room is still open: waiting for someone to join with the same code...`);
  }

  /** We play in this room, and asked for our seat with this token: a reloaded page gets it back. */
  seated(code: string, token: string): void {
    rememberSeat(code, token);
    rememberInvite(code);
  }

  /** Guest: we were lost from a match in this room. Try to get back into it, for as long as the host keeps our seat. */
  comeBack(code: string, seconds = this.game.config.net.rejoinSeconds): void {
    this.game.dialogGrace = DIALOG_GRACE_SECONDS; // it comes up unasked, so an Esc now is meant for the fight
    this.show(code);
    this.tryToReturn(code, seconds);
  }

  /** ...without the dialog, for one who still looks at the fight or its result, and may play on alone meanwhile (returnNote says how it goes). `closed`: the host's page has closed. */
  comeBackBehind(code: string, { closed = false, seconds = RELOAD_WAIT_SECONDS } = {}): void {
    this.reset(code);
    if (closed) this.waitFor(code, TRYING, seconds, true);
    else this.tryToReturn(code, seconds);
    this.game.render();
  }

  private tryToReturn(code: string, seconds: number): void {
    void this.join(code, { code, until: performance.now() + seconds * 1000, every: RETRY_MS, why: COMING_BACK, reload: false, trySeconds: Infinity });
  }

  /** How that goes. */
  get returnNote(): string { return this.back ? TRYING : this.status; }

  /** Guest or spectator: the host has to reload (`reason`), which opens this room again. Join it once it is there. */
  waitForHost(code: string, reason: string): void {
    this.game.dialogGrace = DIALOG_GRACE_SECONDS;
    this.show(code);
    this.waitFor(code, `${reason} You will rejoin automatically.`, RELOAD_WAIT_SECONDS);
  }

  /** ...or their page has closed (`reason`), and may only be reloading. */
  waitForReload(code: string, reason: string): void {
    this.game.dialogGrace = DIALOG_GRACE_SECONDS;
    this.show(code);
    this.waitFor(code, `${reason} If that was a reload, you will rejoin automatically.`, this.game.config.net.rejoinSeconds, true);
  }

  private waitFor(code: string, why: string, seconds: number, closed = false): void {
    this.back = { code, until: performance.now() + seconds * 1000, every: RELOAD_RETRY_MS, why, reload: true, closed, trySeconds: RELOAD_TRY_SECONDS };
    this.setStatus(why);
    this.retry(this.back); // (not at once: their page may still be saying goodbye)
  }

  /** Host: this page has to be reloaded (`why`), which opens the room again. */
  askReload(room: RoomToReopen, why: string): void {
    this.game.dialogGrace = DIALOG_GRACE_SECONDS;
    this.show('', room);
    this.setStatus(why, true);
    this.game.notify('Reload to play');
  }

  /** Try this join again in a moment. */
  retry(back: Return): void {
    this.retryTimer = setTimeout(() => void this.join(back.code, back), back.every);
  }

  async join(raw: string, back: OnlineLobby['back'] = null): Promise<void> {
    if (normalizeCode(raw) !== normalizeCode(invitedTo())) forgetInvite(); // another room than the link's
    const link = this.newLink('join');
    this.back = back;
    if (back) link.net = { ...link.net, connectTimeoutSeconds: Math.min(link.net.connectTimeoutSeconds, back.trySeconds) };
    try {
      const { code, role } = await link.join(raw, seatToken(normalizeCode(raw)), !!back && normalizeCode(raw) === this.watched);
      if (this.pending !== link) return;
      if (role === 'play') this.seated(code, link.token);
      else rememberInvite(code);
      this.connected(link, role === 'watch' ? SPECTATOR : 1, code);
    } catch (err) {
      this.failed(link, err);
    }
  }

  /**
   * Drop a connection still being made. `gaveUp`: the player closed the dialog or left while a join
   * was still trying, which is a join that didn't work: count it (not as an error, they chose to).
   */
  cancel(gaveUp = true): void {
    clearTimeout(this.retryTimer);
    const waited = this.back?.reload;
    this.back = this.roomToReopen = this.again = null;
    const link = this.pending;
    if (!link) return;
    if (gaveUp && !waited && this.role === 'join' && this.stage) countEvent(`online/gave-up/join/${this.stage}`);
    this.pending = null;
    this.stage = null;
    clearTimeout(this.slowTimer);
    // (A room with a session, waiting for its next guest, is closed by that: it says goodbye to the spectators first.)
    if (this.game.online?.link !== link) link.close();
  }

  newLink(role: 'host' | 'join'): NetLink {
    this.cancel(false); // trying again is not giving up
    const link = new NetLink(this.game.config.net);
    Object.assign(this, { pending: link, role, stage: null });
    link.onStage = (stage) => this.stageBegun(link, stage);
    link.onBroker = (state) => this.brokerChanged(link, state);
    link.onKnockFailed = (err) => this.knockFailed(link, err);
    return link;
  }

  /** A step of hosting or joining began: say so, and if reaching the host drags on, that it is still trying. */
  stageBegun(link: NetLink, stage: JoinStage): void {
    if (this.pending !== link) return;
    this.stage = stage;
    clearTimeout(this.slowTimer);
    if (this.back?.reload) return; // it says what we wait for all along
    this.setStatus(`${this.back ? `${this.back.why} ` : ''}${STAGE_TEXT[stage] ?? ''}`);
    if (stage !== 'connect') return;
    this.slowTimer = setTimeout(() => {
      if (this.pending !== link || this.stage !== 'connect') return;
      this.setStatus(`Still trying to reach the host. Some networks block direct connections; this gives up after ${this.game.config.net.connectTimeoutSeconds} seconds.`);
    }, SLOW_CONNECT_SECONDS * 1000);
  }

  /** Host, waiting for the other player: our link to the matchmaking server (which our room code lives on) changed. */
  brokerChanged(link: NetLink, state: BrokerState): void {
    // (In a duel nobody needs the code until the guest has left. A melee has room for more, and goes on without it: the menu says so too.)
    const { online } = this.game;
    if (state === 'gone' && online?.link === link) {
      if (online.melee) this.game.toast('Your room code has stopped working, so nobody else can join.');
      else online.codeDied();
    } else if (state === 'back' && online?.link === link) online.codeBack();
    if (this.pending !== link || this.code === null) return;
    this.serverLost = state === 'lost';
    if (state === 'lost') this.setStatus(SERVER_LOST, true);
    else if (state === 'back') this.setStatus(waiting(this.game));
    else this.failed(link, new JoinError('server', 'lost', 'Lost touch with the matchmaking server, so your room code stopped working. Check your internet connection, then host again.'));
  }

  /**
   * Host: someone tried to take the seat, but their connection never opened. We keep waiting. Only
   * counted, not reported as an error: from here a network that blocks it looks the same as a
   * joiner who gave up (their own report says which).
   */
  knockFailed(link: NetLink, err: JoinError): void {
    if (this.pending !== link) return;
    countEvent(`online/knock-failed/${err.kind}`);
    this.setStatus('Someone tried to join, but their connection never opened: they may have given up, or their network blocks direct connections '
      + '(another network, such as a phone hotspot, can help). Still waiting for your ' + otherIs(this.game) + '...', true);
  }

  connected(link: NetLink, me: number, code: string): void {
    clearTimeout(this.slowTimer);
    Object.assign(this, { pending: null, stage: null });
    countEvent(`online/connected/${me === 0 ? 'host' : me === SPECTATOR ? 'watch' : 'join'}`);
    this.game.connectOnline(link, me, code);
  }

  failed(link: NetLink, err: unknown): void {
    if (this.pending !== link) return;
    console.error(err);
    const e = joinError(this.stage ?? 'library', err);
    clearTimeout(this.slowTimer);
    const { back } = this, final = FINAL_KINDS.includes(e.kind);
    Object.assign(this, { pending: null, stage: null, code: null, link: '' });
    if (back && !final && performance.now() + back.every < back.until) {
      link.close();
      if (e.kind === 'timeout') back.trySeconds = Infinity;
      if (!back.reload) this.setStatus(`${back.why} Could not reach the host yet, trying again...`);
      this.retry(back);
      return;
    }
    this.back = null;
    if (this.game.online?.link !== link) link.close();
    // It was waiting for its next guest: tell the spectators, then close it.
    else if (this.game.parted) this.game.roomLost('Your room code has stopped working.');
    else this.game.leaveOnline({ quiet: true });
    if (e.kind === 'peer-unavailable') forgetInvite(); // the only failure that says the room is gone
    if (back?.reload && !final) {
      countEvent(back.closed ? 'online/host-closed' : 'online/not-reloaded');
      this.setStatus(NOT_RELOADED, true);
      return;
    }
    if (back && !final) {
      countEvent('online/not-back/join'); // no fault of the join: the host is gone, or out of reach
      this.setStatus(e.kind === 'peer-unavailable' ? `${NOT_BACK} The host's game is gone.` : `${NOT_BACK} ${e.message}`, true);
      return;
    }
    if (e.kind !== 'empty-code') reportJoinFailure(this.role, e);
    this.setStatus(e.message, true);
  }
}

/** A live connection to the other browser (and the host's to its spectators). */
export class OnlineSession {
  game: MatchFlow;
  /** To the other player; a spectator's goes to the host. */
  link: Channel;
  /** 0 = host (left column, player 1), 1 = guest, SPECTATOR = watching. In a melee, our seat, which can change between matches. */
  me: number;
  /** We joined as a spectator, though a melee may have a seat for us: the host shows us the game once we ask ('watch'). */
  readonly asWatcher: boolean;
  /** The ship we fly in the match on screen: our seat as it began. */
  flies: number;
  /** Host, in a melee: everyone's seats. */
  melee: MeleeRoom | null = null;
  /** Host, after a reload: the next guest to come starts a melee, as we were in one. */
  meleeNext = false;
  /** Host, after a reload that no match came back from: the token of the guest whose seat is kept for a while (NetLink), until somebody has it. */
  private expected = '';
  /** Host: we are going back to a match from before a reload, which has been counted. */
  restoring = false;
  /** Host, in a melee: whoever was at the other end of `link` has gone. The room goes on without them. */
  linkLost = false;
  /** In a melee, a guest's page: the picker as it is since the match we still play was over for the host. */
  nextView: Extract<Received, { type: 'view' }> | null = null;
  code: string;
  /** The running match's lockstep, if any. */
  lock: Lockstep | null = null;
  /** Round-trip time in ms, once measured. */
  rtt: number | null = null;
  /** The round trips measured lately (delayWindowSeconds), oldest first: the slowest but one sets the input delay. */
  rtts: number[] = [];
  /** The pings not answered yet, by when they were sent. */
  pings = new Set<number>();
  /** The kinds of message that came out of turn so far (see outOfTurn). */
  odd = new Set<string>();
  /** performance.now() of the last message. */
  heard = performance.now();
  /** How many more messages the other side may send for now. */
  flood = new FloodGuard();
  /** The time its messages, rules and world may still take up. */
  work = new WorkBudget();
  /** Spectator: the host's picker as last sent, if it is still to be drawn, and the wait until the next may be. */
  newestView: Extract<Received, { type: 'view' }> | null = null;
  viewTimer: ReturnType<typeof setTimeout> | undefined;
  /** How fast we play the match: what our clock owes, and how long the other side has kept us waiting. */
  readonly pace: Pacing;
  /** Seconds of the match played in the last frame. */
  played = 0;
  /** Hash of the game, ship and team config in use: both sides must match. */
  configHash: string;
  /** Host: the config the guest last said it plays with (its hello); a match starts only once it is ours. */
  guestConfig = '';
  /** Guest playing with the host's tweaks: how many files they change (not counting what only the host uses, such as its controls). */
  hostTweaks?: number;
  /** Guest and spectators: host tweaks received so far; only the latest is loaded. */
  tweaksSeen = 0;
  /** Guest and spectators: the number the tweaks last loaded came with, for our hello. */
  tweaksLoaded = 0;
  /** Guest and spectators: playing with the host's config (theirs matched, or its tweaks are loaded). */
  settled = false;
  /** Guest: a start that came while the host's tweaks for it were still loading. */
  waitingStart: { start: StartInfo; config: string } | null = null;
  /** The running match, as the host started it. */
  start?: StartInfo;
  /** Gauntlets: how each fight of this match ended so far. */
  results: DuelResult[] = [];
  /** Host: the config whose tweaks each connection was last sent, and how often it was sent any. */
  tweaksSent = new WeakMap<Channel, { config: string; n: number }>();
  /** How often the guest changed each of these in the menu: its own count, or on the host the latest it has taken. */
  guestChanges = { mode: 0, arena: 0 };
  /** Host: the spectators. */
  spectators: Spectator[] = [];
  /** Host and spectators: the other player left, and the host waits for someone else to take the seat. */
  waiting = false;
  /** Spectator: we have seen the host's picker before, so somebody who is gone now has left since. */
  viewed = false;
  /** Host: performance.now() when the free seat was last offered to a spectator. */
  seatOffered = -Infinity;
  /** Spectator: we asked for the free seat, and have no answer yet. */
  askedForSeat = false;
  /** Player of a melee, but for the host: how many picks we have sent in melees... */
  picksSaid = 0;
  /** ...and before we got this seat. */
  picksBefore = 0;
  /** Guest and spectators: how many are watching, as the host last said. */
  watchers = 0;
  /** Host: every player's inputs played since the last feed to spectators, tick by tick, from tick feedStart. */
  feed: number[] = [];
  feedStart = 0;
  /** We have hung up, though the last fight or its result may still be on screen. */
  closed = false;
  /** Whether each player's page is out of sight, by player. */
  away: boolean[] = [false, false];
  /** Whether each player's page has been out of sight since the match last ran. */
  wentAway: boolean[] = [false, false];
  /** What each player calls themselves, by player: '' if nothing (or, to a spectator, if nobody has the seat). */
  names: string[] = ['', ''];
  /** The players of the fight on screen still have their seats, so a new name is for that fight too. */
  samePlayers = false;
  /** Host: the guest was lost in the middle of the match, which waits for them: 'gone', or 'back' in their seat but without the match yet. */
  absence: 'gone' | 'back' | null = null;
  /** Host: ...and how, if that is for good. */
  goneFor = '';
  /** Host, with the match held up: the guest's seat is kept for them... */
  private seatKept = false;
  /** ...but nobody can get in, them included. */
  private shutOut = false;
  /** Gauntlets: the other player (to a spectator, the guest) is gone, and the computer flies in their place. */
  covered = false;
  /** Gauntlets: ...and this page plays the run by itself, as nobody is at the other end any more. */
  alone = false;
  /** Whoever flies the ships of this page's fight but its player, by ship: the computers of a gauntlet. */
  private pilots: AIPilot[] = [];
  /** Host: performance.now() until which their seat is kept. */
  heldUntil = 0;
  /** Host: ...and since when, until the time that this page slept has been added to that. */
  heldAt: number | null = null;
  /** Spectator: the host waits for a guest who was lost. */
  absent = false;
  /** The match goes on after a guest was lost, and nobody has resumed it yet. */
  resumed = false;
  /** The release the other player named, if it isn't ours: one of us came back to the match with another copy of the game. */
  mixed: unknown = null;
  /** performance.now() when keepInTouch last looked. */
  lastBeat = performance.now();
  /** Host: the other player came while this page was out of sight, as it still is. */
  cameUnseen = false;
  /** The other player has gone back to the picker since the last match. */
  themInPicker = false;
  /** What the last match was played with, as termsNow had it. */
  terms = '';
  /** Matches begun this session (every pick says how many its sender had begun). */
  matches = 0;
  /** The running score as the last match began, so without its result. */
  tallyBefore = NO_TALLY;
  /** Guest and spectators, matches of one fight: how the host's match ended, until this screen reaches that tick. */
  final: { n: number; s: object } | null = null;
  /** Gauntlets: what both took, each time there was something to pick: offers, and ways. */
  taken: [number, number][] = [];
  /** How many of those there were as the last fight began. */
  private takenBefore = 0;
  /** Host, gauntlets: this fight's result has been sent. */
  duelSent = false;
  /** Guest: what this screen shows of the match, ahead of what the host has told us. */
  ahead: Foresight | null = null;
  pingTimer?: ReturnType<typeof setInterval>;

  constructor(game: MatchFlow, link: Channel, me: number, code: string) {
    this.game = game;
    this.pace = new Pacing(game);
    this.link = link;
    this.me = this.flies = me;
    this.asWatcher = me === SPECTATOR;
    this.code = code;
    this.configHash = configHash(game.config);
  }

  /** Player `p`, as the others call them. */
  nameOf(p: number): string { return this.names[p] || `Player ${p + 1}`; }

  /** The player at the other end of our connection: in a melee the host, or, to the host, whoever joined first. */
  get across(): number { return !this.inMelee ? 1 - this.me : this.me === 0 ? this.melee?.seatOf(this.link) ?? -1 : 0; }

  /** Who a player plays against, at the start of a sentence... */
  get opponent(): string { return this.names[this.across] || (this.inMelee && this.me ? 'The host' : `Your ${this.otherIs}`); }
  /** ...and further on in one. */
  get theOpponent(): string { return this.names[this.across] || (this.inMelee && this.me ? 'the host' : `your ${this.otherIs}`); }
  /** ...and where it makes no difference what they are called. */
  private get theirSide(): string { return `your ${this.otherIs}`; }
  get otherIs(): 'partner' | 'opponent' { return otherIs(this.game); }

  /** What to tell a host who looks elsewhere of someone who came to play. */
  get joinedNews(): string { return this.otherIs === 'partner' ? 'Your partner has joined!' : 'Opponent joined!'; }

  /** This session is over for us: we left the game, or the other side did. */
  get gone(): boolean { return this.closed || this.game.online !== this; }

  /** What the next match would be played with, to compare. */
  termsNow(): string {
    const { mode, arena, picks, inTeams, inMission, mission, hasGoal, goal, fleets } = this.game;
    return JSON.stringify([mode, arena, inMission ? mission : hasGoal && goal, inTeams ? [picks.map((p) => p.side), fleets.map((f) => f.team)] : picks.map((p) => (this.inMelee ? p.team : p.ship))]);
  }

  /** A match now would be the last one again: against the same player, and nobody has changed anything in the picker. */
  get sameAgain(): boolean { return this.matches > 0 && this.terms === this.termsNow(); }

  /** The other side of a spectator's or a guest's connection is the host, the host's is the guest. */
  get theirAway(): boolean { return this.me !== 0 ? !!this.away[0] : !this.inMelee && this.away[1]; } // (a melee's host has the computer fly for whoever is away)

  /** The match on screen goes on over several fights: a gauntlet. The host's word ends each of them. */
  get inParts(): boolean { return !!this.game.current?.inParts; }

  /** We play, or are about to play, a melee. */
  get inMelee(): boolean { return this.game.mode === 'melee'; }

  /** Host: why it is no use, or not known to be any, to wait for the guest, if so. */
  get noWayBack(): string {
    const { goneFor } = this;
    return !this.shutOut ? goneFor : goneFor ? `${goneFor} Nobody can join with your room code any more.` : `${this.opponent} lost the connection, and nobody can join with your room code any more.`;
  }

  /** Whom the match waits for: a guest who is gone, unless the computer flies for them. */
  get awaited(): 'gone' | 'back' | null { return this.covered ? null : this.absence; }

  /** A gauntlet is under way on this screen, or stands still where the other player went. */
  get inRun(): boolean {
    const { coop: { run }, state } = this.game;
    return !!run && !run.over && !this.watching && (state === 'playing' || state === 'between' || state === 'stopped');
  }

  /**
   * Gauntlets: the other player is gone, or has long said nothing, so this one may have the computer fly on for them. (Also a host
   * it flew for already, once their room is closed: the guest came back with a newer game.)
   */
  get mayCarryOn(): boolean { return this.inRun && (!!this.game.parted || (!this.covered && (!!this.absence || this.longStalled))); }

  /** The players of a gauntlet, as this fight has them. */
  private get flyers(): string[] {
    return this.names.map((name, i) => (i === this.wingman ? WINGMAN : name));
  }

  /** Gauntlets: the player who is gone, for whom the computer flies on. */
  get wingman(): number | null { return this.covered && this.game.coop.run ? (this.me === 1 ? 0 : 1) : null; }

  /** A match is under way (or we are back for one, and have yet to get it): a guest lost now has something to come back to. */
  get inMatch(): boolean {
    return this.awaitsMatch || (!!this.start && (this.game.state === 'playing' || this.game.state === 'between'));
  }

  /** Guest: we have our seat back, and the match we were lost from is still to come. */
  get awaitsMatch(): boolean { return this.me === 1 && !!this.link.back && !this.matches; }

  /** Both browsers are connected: start listening and say hello. Call once game.online is this session. */
  begin(): void {
    const { game, me } = this;
    this.waiting = false;
    if (!this.listen()) return;
    // Host is always player 1 (left column), the guest player 2.
    game.picks.forEach((p) => { p.human = true; p.ready = false; });
    game.tally = NO_TALLY; // someone else to play (a guest who is back gets theirs with the match)
    // Both sides start in the host's mode.
    if (me === 0) { this.sendSetting('mode'); this.sendSetting('arena'); }
    this.sightChanged();
    this.cameUnseen = me === 0 && game.hidden;
    if (me === 0) game.opponentJoined();
    if (this.watcherCount && me === 0) this.sendWatchers(); // they stayed on from before this guest came
    this.keepInTouch();
  }

  /** Someone is at the other end of the link: listen to them, and say hello. False if they have left already. */
  listen(): boolean {
    const { link } = this;
    this.heard = this.lastBeat = performance.now();
    this.away = [false, false];
    this.tweaksSent.delete(link); // (any we saved while waiting went to nobody)
    // Hello first: what the other side said before we listened is taken in as soon as we do, and
    // a spectator answers a hello that matches with 'watch', which the host only takes after ours.
    this.sayHello();
    if (!this.sayName() && isPlayer(this.me)) this.link.send({ type: 'name', who: this.me, name: this.game.myName }); // (new to this one, if not to the spectators)
    link.onMessage = (msg) => this.receive(msg);
    if (this.gone) return false; // that was their goodbye
    link.onPart = () => { this.heard = performance.now(); };
    this.reportErrors(link, this.watching ? 'host' : 'player');
    // (Not once we have left: the link stays open a moment longer, and the other side closing it then
    // must not replace what we told the player.)
    link.onClose = () => {
      if (this.gone) return;
      // They said no goodbye: a closed tab, a crash, or a send that failed (PeerJS closes the connection over one without a word).
      countEvent(`online/closed/${this.role}`);
      this.lost(this.watching ? 'Lost the connection to the host.' : this.me === 1 ? `Lost the connection to ${this.theOpponent}.` /* (they may have given up on us) */ : `${this.opponent} left the game.`);
    };
    if (this.me === 0 && 'onSpectator' in link) link.onSpectator = (ch) => this.addSpectator(ch);
    if (this.me === 0) link.onReturn = () => !this.gone && !this.melee /* whose players all come back as spectators (MeleeRoom.arrived) */ && performance.now() - this.heard >= SILENT_SECONDS * 1000 && this.hold();
    return true;
  }

  /** Milliseconds of silence after which someone is taken to be gone. */
  get patience(): number { return this.melee ? this.patienceFor(this.link) : this.patienceWith(this.theirAway); }

  /** ...which is longer if we know that their page is out of sight. */
  patienceWith(away: boolean): number {
    const { connectTimeoutSeconds, awaySeconds } = this.game.config.net;
    return Math.max(5000, connectTimeoutSeconds * 500, away ? awaySeconds * 1000 : 0);
  }

  /** Host: ...of a spectator, or a player of a melee. */
  patienceFor(ch: Channel): number { return this.patienceWith(!!this.game.crowd[this.melee?.seatOf(ch) ?? -1]?.away); }

  /** Host: performance.now() of the last message from this end... */
  heardFrom(ch: Channel): number { return ch === this.link ? this.heard : this.spectators.find((sp) => sp.ch === ch)?.heard ?? 0; }

  /** ...and when they came. */
  cameAt(ch: Channel): number { return this.spectators.find((sp) => sp.ch === ch)?.came ?? -Infinity; }

  /** Host: nothing was heard from this end for longer than a hiccup. */
  quiet(ch: Channel): boolean { return performance.now() - this.heardFrom(ch) >= SILENT_SECONDS * 1000; }

  /** Seconds until we take the other side to be gone, or the host gives up on a guest who is; null while we hear from them. */
  get givesUpIn(): number | null {
    if (this.game.coop.run) return null; // (it waits for as long as the other player likes)
    if (this.absence === 'gone') return Math.max(1, Math.ceil((this.heldUntil - performance.now()) / 1000));
    if (this.melee) return null; // it goes on without them
    const silent = performance.now() - this.heard;
    return silent < SILENT_SECONDS * 1000 ? null : Math.max(1, Math.ceil((this.patience - silent) / 1000));
  }

  /** Host, with the match (or the next fight of it) held up for want of the other player: long enough to offer not to wait for them. */
  get mayStopWaiting(): boolean { return this.me === 0 && !this.inMelee /* which goes on by itself */ && (this.longStalled || !!this.awaited); }

  /** The match has stood still for want of the other player for longer than a hiccup. */
  get longStalled(): boolean { return this.game.state === 'playing' && this.pace.stalled >= SILENT_SECONDS; }

  /** Host: the other player is not coming back to this match (or says so by phone): end it now, and keep the room open. */
  stopWaiting(): void {
    if (!this.mayStopWaiting) return;
    countEvent('online/stopped-waiting');
    this.link.send({ type: 'bye', stopped: true }); // should they still be there after all
    this.lost(`You stopped waiting for ${this.theOpponent}.`, { stay: false });
  }

  /** Gauntlets: this player won't wait for the other, but plays on with the computer in their place. */
  carryOn(): void {
    const g = this.game, { lock } = this;
    if (!this.mayCarryOn) return;
    countEvent('online/wingman');
    if (this.me !== 0 || this.closed) { this.flyAlone(); return; }
    const back = this.absence ? undefined : this.unseenReturn;
    if (!this.absence) this.hold(); // (they had only gone quiet)
    this.setCovered(true);
    this.broadcast({ type: 'absent', absent: false, covered: true });
    this.pace.goOn();
    if (lock) {
      lock.leave(1);
      if (lock.countdown) lock.pauseFor(0); // (so that it counts down first, for those who watch too)
      if (lock.paused) lock.request = 'resume';
    }
    g.waitMenu = false;
    this.coverPick();
    if (back) this.offerSeat(back);
    g.render();
  }

  /** ...without a host, or a room: what this page has of the run goes on here, just as it is. */
  private flyAlone(): void {
    const g = this.game;
    this.close();
    g.lobby.cancel();
    this.goneFor = g.parted?.reason ?? `Lost the connection to ${this.theOpponent}.`;
    this.alone = true;
    this.ahead = this.absence = null;
    this.away = [false, false];
    this.pace.goOn();
    this.resumed = g.waitMenu = false;
    g.parted = null;
    this.setCovered(true);
    if (g.state === 'between') { this.coverPick(); g.render(); return; }
    this.pilots = this.pilotsFor(g.world!, g.coop.run!);
    g.beginPlaying();
  }

  setCovered(on: boolean): void {
    this.covered = on;
    this.nameFlyers();
  }

  /** Gauntlets, between two fights: the computer picks for whoever it flies for. Of the ways it goes along with the other player. */
  private coverPick(): void {
    const { coop: { run }, state } = this.game, who = 1 - this.me;
    if (!this.covered || this.watching || !run || state !== 'between') return;
    run.settle(who, run.ways.length ? run.picked[this.me] : run.computersPick(who));
    if (!this.alone) this.sayChoice(who);
    this.maybeNextFight();
  }

  /**
   * Gauntlets: a fight is over. If that was the run, and the computer flew for the other player to its end, there is nobody to play another with.
   * (One who is just on their way back has no match to come back to any more: they join again, by themselves, as a newcomer.)
   */
  fightOver(run: CoopRun): void {
    if (!this.covered || this.watching) return;
    if (!run.over) this.coverPick();
    else if (this.alone) this.game.stayBehind(this.goneFor);
    else this.guestLeft(this.goneFor || `${this.opponent} lost the connection and did not come back.`);
  }

  /** Gauntlets, alone: what each ship does in the next step. */
  inputsAlone(): Input[] { return this.game.world!.ships.map((_, i) => (i === this.flies ? this.localInput() : this.pilots[i].update())); }

  /** This page went out of sight or came back: tell everyone, and pause the match. It goes on once a player says so. */
  sightChanged(): void {
    const { hidden } = this.game, { me } = this;
    if (this.gone || this.watching || hidden === !!this.away[me]) return;
    if (!hidden) this.cameUnseen = false;
    if (this.inMelee && me) { // the match goes on
      this.away[me] = hidden;
      this.link.send({ type: 'away', who: me, away: hidden });
      return;
    }
    if (this.melee) this.melee.hostAway(hidden);
    else {
      this.setAway(me, hidden);
      this.link.send({ type: 'away', who: me, away: hidden });
    }
    if (!this.lock || this.game.state !== 'playing') return;
    if (hidden) { this.lock.pauseNow(); this.flushFeed(); }
    else this.lock.pauseAgain();
  }

  /** This player's name, to everyone, if it has changed since they were told. Returns whether it has. */
  sayName(): boolean {
    const { me } = this, name = this.game.myName;
    if (this.gone || this.watching || name === this.names[me]) return false;
    if (this.melee) { this.melee.sayMyName(); this.syncView(); return true; }
    this.link.send({ type: 'name', who: me, name });
    if (!this.inMelee) this.setName(me, name); // (else the host says so)
    return true;
  }

  setName(who: number, name: string): void {
    this.names[who] = name;
    this.nameFlyers();
    if (this.me === 0) this.broadcast({ type: 'name', who, name });
    this.game.render();
  }

  /** What the players of the fight on screen are called. */
  private nameFlyers(): void {
    if (this.samePlayers) this.game.fightNames = [...this.flyers, ...this.game.fightNames.slice(2)]; // (a gauntlet's computers keep theirs)
  }

  /** Guest or spectator of a melee: the computer flies for this player from now on, or no longer. Or the host looks elsewhere, for whom nobody flies. */
  flownFor(who: number, lost: unknown): void {
    const pick = this.game.crowd[who];
    if (!pick || typeof lost !== 'boolean') return;
    if (who) pick.lost = lost;
    else {
      this.away[0] = pick.away = lost;
      if (lost) this.wentAway[0] = true;
    }
    this.game.render();
  }

  setAway(who: number, away: boolean): void {
    this.away[who] = away;
    if (away) this.wentAway[who] = true;
    if (this.me === 0) this.broadcast({ type: 'away', who, away });
    this.game.render();
  }

  /** Ping the other side, and notice whoever has gone quiet. */
  keepInTouch(): void {
    const { game, link } = this;
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      if (this.gone) return;
      const quiet = this.patience, now = performance.now();
      // Our own page was asleep: what the others said meanwhile is still to be read.
      if (now - this.lastBeat > ASLEEP_PINGS * game.config.net.pingSeconds * 1000) {
        for (const from of [this, ...this.spectators]) from.heard = now;
        // Nobody could get in either. (Added once: a tab long out of sight may only get to look once a minute.)
        if (this.heldAt !== null) this.heldUntil += now - Math.max(this.lastBeat, this.heldAt);
        this.heldAt = null;
      }
      this.lastBeat = now;
      // Out of sight no frames are played, so what was lost of our last keys, the pause among them, goes again from here.
      if (this.game.hidden) this.lock?.flush();
      if (this.absence === 'gone') {
        if (now >= this.heldUntil) { countEvent('online/not-back'); this.guestLeft(`${this.opponent} lost the connection and did not come back.`); return; }
      } else if (!this.linkLost && (this.watching || !this.waiting)) {
        const ts = performance.now();
        this.pings.add(ts);
        link.send({ type: 'ping', ts });
        if (ts - this.heard > quiet) {
          countEvent(`online/dropped/${this.role}`);
          this.lost(this.watching ? 'Lost the connection to the host.' : `Lost the connection to ${this.theOpponent}.`);
          return;
        }
      }
      // Spectators ping us; one that has gone quiet has gone.
      for (const sp of this.spectators.slice()) if (now - sp.heard > this.patienceFor(sp.ch)) { sp.ch.close(); this.dropSpectator(sp); }
      this.melee?.seatLate();
    }, game.config.net.pingSeconds * 1000);
  }

  /**
   * The other side is gone without a goodbye (or the host won't wait to be sure of it, with `stay` false): in the
   * middle of a match the host waits for the guest to come back, and the guest tries to. A spectator always does. Else the host keeps
   * its room open, and the guest leaves (and may come back to it).
   */
  lost(reason: string, { stay = true } = {}): void {
    if (this.me !== 0) {
      if (!this.hostMovedOn()) return; // (the ending may be here already: then there is no match to go back to)
      if (this.inRun || this.watching || (this.inMatch && this.link.token)) this.hostGone(reason);
      else this.endHere(reason, this.mayReturn);
      return;
    }
    if (this.melee) { this.linkGone(false); return; }
    const back = this.unseenReturn;
    if (stay && this.hold()) {
      if (back) this.offerSeat(back);
      return;
    }
    this.guestLeft(reason, { stay });
    const room = this.game.online;
    if (back && room?.maySit) room.offerSeat(back);
  }

  /**
   * Host: the guest may be here already (their browser crashed, and they opened the link again), let in to watch as we
   * had yet to notice: their token tells. The latest of several: the ones before may be tries that died too.
   * Only one, as the seat goes to one of those who knock at once (NetLink.host).
   */
  private get unseenReturn(): Spectator | undefined {
    const { token } = this.link;
    return this.spectators.filter((sp) => sp.came > this.heard && sp.ch.token === token).at(-1);
  }

  /** Guest, in a gauntlet: likewise, but the fight stays on screen meanwhile, as this player may rather play on alone (carryOn). */
  private partedFromHost(reason: string, closed: boolean): void {
    const returns = !!this.link.token && !!this.game.config.net.rejoinSeconds;
    this.close(returns);
    this.game.stayBehind(reason, { ...this.mayReturn, returns });
    if (!returns) return;
    countEvent('online/coming-back');
    this.game.lobby.comeBackBehind(this.code, { closed });
  }

  /**
   * Guest or spectator: we have lost the host, so join again by ourselves, to get back into the match, or the room. `closed`: their page has
   * closed, perhaps to reload. A result stays on screen meanwhile.
   */
  private hostGone(reason: string, closed = false): void {
    const g = this.game, seconds = g.config.net.rejoinSeconds;
    if (this.inRun) { this.partedFromHost(reason, closed); return; }
    if (!seconds) { this.endHere(reason, this.mayReturn); return; }
    countEvent('online/coming-back');
    this.close(true);
    if (g.state === 'over') {
      g.stayBehind(reason, { ...this.mayReturn, returns: true });
      g.lobby.comeBackBehind(this.code, { closed, seconds });
      return;
    }
    g.leaveOnline({ keepInvite: true });
    if (closed) g.lobby.waitForReload(this.code, reason);
    else g.lobby.comeBack(this.code);
  }

  // ------------------------------------------------------------ host: over a reload of its page

  /** Host: our room, for the page that comes back if this one is only reloading. Null if there is none to come back to. */
  get roomToReopen(): RoomToReopen | null {
    if (this.me !== 0 || this.gone || this.codeGone) return null;
    const token = this.link.token || (this.waiting && this.expected);
    return { code: this.code, ...(token && { token }), game: this.savedGame };
  }

  private get savedGame(): SavedGame {
    const g = this.game, { names, melee, goneFor } = this, mode = this.meleeNext ? 'melee' : matchMode(g), between = g.state === 'between', world = g.world;
    if (!this.inMatch || !world || (!between && !this.lock)) return { mode };
    const match = between ? this.endedMatch(world) : this.matchMessage(true);
    return { mode, match, v: PROTOCOL_VERSION, config: this.configHash, names, ...(between && { last: this.results.at(-1)!, since: this.takenSince, pick: g.coop.run!.picked[0] }), ...(this.absence && goneFor && { goneFor }), ...(melee && { seats: melee.toSave, fleets: g.fleets, tally: g.tally }) };
  }

  /**
   * Host, after a reload: go on with the match in what the page before kept (savedGame), and keep the seat for the guest, who had it with this token. In a
   * melee the match is paused, and the others are let in as they come. False if there was no match, or it can't go on: with a newer copy of the game, say.
   */
  restore(sent: unknown, token = ''): boolean {
    const g = this.game, { match: kept, last, since, pick, goneFor, v, config, names, seats, fleets, tally } = (sent ?? {}) as { [K in keyof SavedGame]?: unknown };
    if (!kept || typeof kept !== 'object' || v !== PROTOCOL_VERSION || config !== this.configHash) return false;
    const match = kept as Extract<Received, { type: 'match' }>, { link } = this;
    if (seats !== undefined) {
      const checked = checkSeats(seats), both = checkFleets(fleets);
      if (!checked || !both) return false;
      g.mode = 'melee';
      this.linkLost = true;
      this.melee = new MeleeRoom(this, checked);
      g.fleets = both;
    }
    this.names = [g.myName, cleanName(Array.isArray(names) ? names[1] : '')];
    this.watchMatch(match);
    if (!this.start || (this.start.mode === 'melee') !== !!this.melee) return false; // it made no sense
    if (this.start.mission) g.tally = checkTally(tally);
    if (match.ended === true) {
      const run = g.coop.run, result = run && checkDuelResult(last, limitsOf(run));
      if (!result || !Array.isArray(since)) return false;
      this.duelSent = this.restoring = true;
      this.duelOver(result);
      this.restoring = false;
      for (const picks of since as unknown[]) {
        if (!run.choosing || !takesOffers(run, picks)) return false;
        this.taken.push(run.take()!);
      }
      if (!run.choosing) return false; // (then the next fight would have begun)
      if (isInt(pick)) run.settle(0, pick);
    }
    this.openRoom();
    if (this.melee) {
      link.closeSeat?.(); // (they all come as spectators: MeleeRoom.arrived)
      this.melee.flyForAll();
      this.lock!.pauseFor(0);
    } else {
      if (token) link.holdSeat?.(token);
      if (!this.hold(typeof goneFor === 'string' ? goneFor : '')) { link.freeSeat?.(); return false; }
    }
    this.sightChanged();
    return true;
  }

  /** Host, after a reload that no match came back from: wait for a guest, in the mode that we were in (or the menu's, `picked`). The one with this token is expected. */
  waitAgain(sent: unknown, picked: string, token = ''): void {
    const { mode = picked } = (sent ?? {}) as { mode?: unknown };
    this.expected = token;
    this.waiting = true;
    this.names[0] = this.game.myName;
    this.meleeNext = mode === 'melee';
    if (mode === 'duel' || mode === 'gauntlet') this.game.mode = mode;
    this.openRoom();
  }

  /** Host: let in whoever comes to watch, whether there is a guest or not. */
  private openRoom(): void {
    this.link.onSpectator = (ch) => this.addSpectator(ch);
    this.keepInTouch();
  }

  /**
   * Host: the guest was lost in the middle of a match. Stop it here and keep their seat for a while. False if there is
   * nothing to keep it for, or they can't come back: then their game with us is over. But a gauntlet always stops here, for as
   * long as this player likes, also if they can't, or have left (`goneFor` says how).
   */
  hold(goneFor = ''): boolean {
    const { link, inRun } = this, net = this.game.config.net;
    const seconds = inRun ? Infinity : net.rejoinSeconds && Math.max(net.rejoinSeconds, this.theirAway ? net.awaySeconds : 0);
    if (!seconds || !this.inMatch) return false;
    const kept = !!link.token && !!link.holdSeat, reached = kept && link.holdSeat!() !== 'gone'; // (the server may be there again later)
    if (!reached && !inRun) return false;
    if (!kept) link.closeSeat?.();
    this.goneFor = goneFor;
    this.seatKept = kept;
    this.shutOut = !reached;
    countEvent('online/held');
    this.heldAt = performance.now();
    this.heldUntil = this.heldAt + seconds * 1000;
    this.absence = 'gone';
    this.rtt = null;
    this.setAway(1, false); // (nobody knows)
    if (!this.covered) { // (else the match goes on: they were on their way back to it)
      this.resumed = false;
      this.takePickBack();
      if (inRun) this.game.dialogGrace = DIALOG_GRACE_SECONDS; // (carryOn is offered unasked)
      this.broadcast({ type: 'absent', absent: true, covered: false });
    }
    this.game.render();
    return true;
  }

  /** Host: our room code has stopped working. A gauntlet waits for as long as the host likes, so it has to say that nobody will come. */
  codeDied(): void {
    if (this.absence !== 'gone' || !this.inRun) return;
    this.shutOut = true;
    this.game.render();
  }

  /** ...and works again. (A seat that could not be kept stays closed.) */
  codeBack(): void {
    if (!this.shutOut || !this.seatKept) return;
    this.shutOut = false;
    this.game.render();
  }

  /** Host, in a gauntlet: what the guest had settled on, or the computer for them, is open again. */
  private takePickBack(): void {
    const { run } = this.game.coop;
    if (run?.picked[1] == null) return;
    run.settle(1, null);
    this.sayChoice(1);
  }

  /** Host: the guest who was lost has the seat again (called by OnlineLobby.host). They get the match once their hello says that they have our config. */
  guestBack(): void {
    this.absence = 'back';
    this.guestConfig = '';
    this.guestChanges = { mode: 0, arena: 0 };
    this.rtt = null;
    this.rtts = [];
    this.pings.clear();
    this.flood = new FloodGuard();
    if (!this.listen()) return;
    this.sightChanged();
    if (this.watcherCount) this.sendWatchers();
    this.game.render();
  }

  /** Host: the guest is back, with our config: send the match as it stands, and go on with it, paused. Between two fights, how the last one ended. */
  sendGame(): void {
    const g = this.game;
    countEvent('online/rejoined');
    this.absence = null;
    this.goneFor = '';
    if (this.covered) { this.setCovered(false); this.takePickBack(); }
    this.pace.goOn();
    const { lock } = this;
    if (lock && g.state === 'playing') {
      lock.pauseFor(1); // as if they had asked for it
      this.flushFeed();
      lock.startAt(lock.tick, lock.paused, lock.pausedBy, lock.goesAt);
      this.start = { ...this.start!, delayTicks: this.guestDelay() };
      this.resumed = true;
      this.link.send(this.matchMessage(true));
    } else {
      this.sendEnded(this.link);
    }
    this.broadcast({ type: 'absent', absent: false, covered: false });
    g.notify(`Your ${this.otherIs} is back`);
    g.render();
  }

  /** The game is over and no room is left. A fight or its result stays on screen. */
  endHere(reason: string, may: Leaving = {}): void {
    const g = this.game;
    if (!this.hostMovedOn()) return; // the ending may be here already, though this screen has not played up to it
    if (!g.showsMatch) { g.leaveOnline({ reason, ...may }); return; }
    this.close();
    g.stayBehind(reason, may);
  }

  /**
   * Host: the other player is gone. Keep the room open for whoever joins next, with its code and
   * spectators, unless the code has stopped working. `stay`: a fight or its result stays on screen.
   */
  guestLeft(reason: string, { stay = true } = {}): void {
    const g = this.game;
    if (this.melee) { this.linkGone(true); return; }
    if (stay && this.inRun && this.hold(reason)) return;
    const broker = this.link.freeSeat?.() ?? 'gone';
    if (broker === 'gone') {
      this.endHere(`${reason} Your room code has stopped working too, so host again and send the new one.`);
      return;
    }
    clearInterval(this.pingTimer);
    const room = new OnlineSession(g, this.link, 0, this.code);
    room.takeOver(this);
    g.keepRoom(room, reason, broker, stay && g.showsMatch);
    room.sightChanged(); // (only the game's own session says anything)
  }

  /** Host, in a melee: whoever was at the other end of `link` is gone (`forGood`: they said so), and the rest play on. Who joins from now on comes as a spectator, and is seated from there. */
  linkGone(forGood: boolean): void {
    if (this.linkLost) return;
    this.linkLost = true;
    this.pings.clear();
    this.rtt = null; // (nobody is pinged from now on: an old answer would stay on screen)
    this.link.closeSeat?.();
    this.melee!.left(this.link, forGood);
  }

  /** Host: nobody can join with the room code any more. */
  get codeGone(): boolean { return this.me === 0 && this.link.broker === 'gone'; }

  /** Host: hang up on someone in the room who has come back on another connection. */
  hangUpOn(ch: Channel): void {
    if (ch === this.link) { this.linkLost = true; this.rtt = null; this.link.closeSeat?.(); return; }
    const sp = this.spectators.find((s) => s.ch === ch);
    if (sp) this.dropSpectator(sp);
    ch.close();
  }

  /** Host: the mode is a melee now, or no longer. */
  meleeChanged(): void {
    if (this.inMelee) {
      this.melee = new MeleeRoom(this);
      this.melee.tell();
      return;
    }
    const last = this.melee!, seat = last.seats.findIndex((s) => !!s.ch && s.ch !== this.link), token = last.seats[seat]?.token;
    // (Their latest connection: one of the page before it may be there still, dead.)
    const first = seat > 0 ? this.spectators.filter((sp) => last.seatOf(sp.ch) === seat || (sp.ch.token === token && last.seatOf(sp.ch) < 0 && last.maybeSeated(sp.ch))).at(-1) : undefined;
    const other = this.linkLost ? undefined : this.game.crowd[last.seatOf(this.link)]; // (without a seat, they are about to say: leaveMelee)
    const who = this.nameOf(seat);
    this.names = [this.game.myName, other?.name ?? ''];
    this.away = [this.game.hidden, !!other?.away];
    this.melee = null;
    this.game.crowd = [];
    if (this.linkLost) { // those left came to watch, as far as their connections go: the first of them joins again to play
      this.linkLost = false;
      this.guestLeft(!first ? 'Everyone else has left.' : this.codeGone ? 'Whoever joined first has left.' : `${who} joins again to play against you.`);
      const room = this.game.online;
      if (first && room?.maySit) room.offerSeat(first);
      return;
    }
    this.sendSetting('mode');
    this.sendSetting('arena');
    this.link.send({ type: 'name', who: 0, name: this.names[0] });
    this.sendPick(); // (and the view, before what only makes sense in a mode for two)
    this.names.forEach((name, who) => this.broadcast({ type: 'name', who, name }));
    this.away.forEach((away, who) => this.broadcast({ type: 'away', who, away }));
    this.sendWatchers();
  }

  /** Host: go on with the room, and the spectators, of a session whose guest has gone. */
  takeOver(last: OnlineSession): void {
    this.waiting = true;
    this.names[0] = last.names[0]; // as they know it
    this.spectators = last.spectators;
    last.spectators = [];
    for (const sp of this.spectators) {
      const sent = last.tweaksSent.get(sp.ch);
      if (sent !== undefined) this.tweaksSent.set(sp.ch, sent);
      this.listenTo(sp);
    }
    this.openRoom();
  }

  /** Tell the reports what goes wrong on this connection: each kind of error at most once, as one can come with every message. */
  reportErrors(ch: Channel, to: 'player' | 'host' | 'spectator'): void {
    const seen = new Set<string>();
    ch.onError = (kind) => {
      if (this.gone || seen.has(kind)) return;
      seen.add(kind);
      reportOnline(new LinkError(kind, to), kind, { role: this.role, to });
    };
  }

  /** A world the host sent could not be loaded, or something that came of it went wrong, so we are leaving. */
  reportBadWorld(err: unknown, kind: 'load-match' | 'load-ending' | 'play'): void {
    reportError(err, { where: 'online', role: this.role, kind });
    this.countOverLimit(err, kind);
  }

  /** If this error is a limit the game went over, count it: too many would mean that honest matches meet it. */
  countOverLimit(err: unknown, kind: string): void {
    const limit = err instanceof WorldFullError ? 'things' : err instanceof TooSlowError ? 'time' : null;
    if (limit) reportOverLimit(limit, this.game.matchStats?.info ?? { mode: this.game.mode }, { role: this.role, kind, tweaked: this.game.fightTweaked });
  }

  /**
   * Run something that works on what the other browser sent. Its rules or its world may be broken, or
   * too much for the page: then this player leaves with a message, where the error would have stopped
   * the whole game. Returns whether it went well.
   */
  playable(part: () => void): boolean {
    try {
      part();
      return true;
    } catch (err) {
      console.error(err);
      if (this.game.online !== this) return false; // it left the game before it went wrong: counted then, if need be
      this.reportBadWorld(err, 'play');
      this.game.leaveOnline({ reason: 'Something went wrong in the online game, so it ended.', ...this.mayReturn });
      return false;
    }
  }

  /** Who we are, as the reports name it. */
  get role(): 'host' | 'join' | 'watch' { return this.me === 0 ? 'host' : this.watching ? 'watch' : 'join'; }

  /**
   * The other side runs another version of the game: one of us loaded the page before the
   * site was updated. Say whose copy is older, by these two numbers of ours and theirs (protocol
   * versions, or when the releases were built), offer the older side a reload, and leave. A fight or its result stays on screen.
   * A reload leads an older guest back into the room; an older host's opens it again (unless it can't yet: `reopens`), and the others wait for that.
   */
  versionsDiffer(ours: number, theirs: unknown, reopens = true): void {
    const them = this.watching || (this.inMelee && this.me) ? 'the host' : this.theirSide;
    const mineOlder = isNum(theirs) && theirs > ours;
    const theirsOlder = isNum(theirs) && theirs < ours;
    const reason = mineOlder ? `Your copy of the game is older than ${them}'s. Reload the page for the latest version, ${this.me === 0 ? 'which opens your room again with the same code.' : 'then join again.'}`
      : theirsOlder ? (this.me === 0 ? `Your ${this.otherIs}'s copy of the game is older than yours. Ask them to reload the page and join again.`
        : `The host's copy of the game is older than yours. Ask them to reload the page${!reopens ? ' and host again' : this.watching ? ', then join again' : ''}.`)
        : `You and ${them} are running different versions of the game. Both reload the page, then host and join again.`;
    if (this.mixed) countEvent(`online/outdated/${this.role}`); // (they did play)
    else reportJoinFailure(this.role, new JoinError('hello', mineOlder ? 'older' : theirsOlder ? 'newer' : 'version', reason));
    if (this.me === 0 && theirsOlder) this.guestLeft(reason);
    // (Only a guest waits for the host's reload: nobody asks a host for one because of a spectator.)
    else if (theirsOlder) this.endHere(reason, reopens ? { ...this.mayReturn, ...(!this.watching && { rejoin: this.code }) } : {});
    else if (this.me === 0 && mineOlder) {
      for (const sp of this.spectators) sp.ch.send({ type: 'bye', outdated: true }); // so they wait too
      this.endHere(reason, { reload: true, reopen: { code: this.code, ...(this.link.token && { token: this.link.token }) } });
    } else this.endHere(reason, { ...this.mayReturn, reload: true });
  }

  /** The same, for releases that differ (Release). */
  releasesDiffer(theirs: unknown): void {
    this.versionsDiffer(this.game.release.at, (theirs as Partial<Release>).at);
  }

  /** With two releases in the room, this is as far as we can play together: tell the other side so, and this player. */
  endMixed(): void {
    this.link.send({ type: 'bye', outdated: true });
    this.releasesDiffer(this.mixed);
  }

  /** For leaving without a goodbye: the host's room stays open, so the invite link a guest or spectator came by still works. */
  get mayReturn(): { keepInvite?: boolean } { return this.me === 0 ? {} : { keepInvite: true }; }

  /** This browser is only watching. */
  get watching(): boolean { return this.me === SPECTATOR; }

  /** How many people are watching the match. */
  get watcherCount(): number { return this.melee ? this.melee.watcherCount : this.me === 0 ? this.spectators.filter((sp) => sp.ready).length : this.watchers; }

  /** Say goodbye and hang up (on the spectators too). `closing`: we may be back in a moment: a guest or spectator, or a host with the room. */
  close(closing = false): void {
    if (this.closed) return;
    this.closed = true;
    this.game.lobby.watched = this.watching ? this.code : '';
    this.waiting = false;
    this.lock = null;
    clearInterval(this.pingTimer);
    const bye: NetMessage = { type: 'bye', ...(closing && { closing }) };
    this.link.send(bye);
    for (const sp of this.spectators) sp.ch.send(bye);
    const all = [this.link, ...this.spectators.map((sp) => sp.ch)];
    this.spectators = [];
    setTimeout(() => all.forEach((ch) => ch.close()), GOODBYE_MS);
  }

  // ------------------------------------------------------------ host: spectators

  /** Host: someone joined after the other player. False turns them away (the room is full). */
  addSpectator(ch: Channel): boolean {
    if (this.gone) return false;
    // They knocked while the last guest was still here, who has left since: they are only passing through.
    const mayPlay = this.maySit;
    // (A melee's players came as spectators too, and there may be a seat left for one more.)
    const watching = this.spectators.filter((s) => !(this.melee && this.melee.seatOf(s.ch) >= 0)).length, seats = this.melee ? this.game.crowd.filter((p) => !p.human).length + MELEE_SEATS - this.game.crowd.length : 0;
    const returning = !!this.melee?.isTheirs(ch.token) && !this.spectators.some((s) => s.ch.token === ch.token && this.melee!.seatOf(s.ch) < 0);
    if (!mayPlay && !returning && watching >= this.game.config.net.maxSpectators + seats) return false;
    const sp: Spectator = { ch, ready: false, config: '', came: performance.now(), heard: performance.now(), flood: new FloodGuard() };
    this.spectators.push(sp);
    this.listenTo(sp);
    ch.send({ type: 'welcome', role: 'watch' });
    // (The guest of our match, whom we have yet to miss, only waits for its seat here, and may go on with another release.)
    const guest = this.inMatch && !!ch.token && (this.melee ? this.melee.isTheirs(ch.token) : ch.token === this.link.token);
    this.greet(ch, !guest);
    if (mayPlay) this.offerSeat(sp);
    return true;
  }

  /** Host: hello to a spectator. If it names another `release` than theirs, their page tells them to reload, and leaves. */
  greet(ch: Channel, release: boolean): void {
    ch.send({ type: 'hello', v: PROTOCOL_VERSION, ...(release && { release: this.game.release }), config: this.configHash, n: 0 });
  }

  /** Host: nobody has the seat, is on their way to it, or was just offered it. */
  get maySit(): boolean {
    return this.waiting && !!this.link.seatFree && performance.now() - this.seatOffered > SEAT_KEPT_MS;
  }

  /** Host: this spectator gets the free seat. */
  offerSeat(sp: Spectator): void {
    this.seatOffered = performance.now();
    sp.ch.send({ type: 'seat', free: true });
  }

  /** Host: this session takes what a spectator says (one who stayed on from the last guest's session too). */
  listenTo(sp: Spectator): void {
    sp.ch.onMessage = (msg) => this.fromSpectator(sp, msg);
    sp.ch.onPart = () => { sp.heard = performance.now(); };
    this.reportErrors(sp.ch, 'spectator');
    sp.ch.onClose = () => this.dropSpectator(sp);
  }

  dropSpectator(sp: Spectator, forGood = false): void {
    const i = this.spectators.indexOf(sp);
    if (i < 0) return;
    this.spectators.splice(i, 1);
    this.melee?.left(sp.ch, forGood);
    if (sp.ready) this.sendWatchers();
  }

  /** Host: a message from a spectator. They can only ask to watch, ask for a snapshot, ask for a free seat, ping, or leave. */
  fromSpectator(sp: Spectator, msg: Received): void {
    const g = this.game;
    if (this.gone || !this.spectators.includes(sp)) return;
    sp.heard = performance.now();
    if (!sp.flood.allows(msg.type, performance.now())) {
      countEvent('online/flooded/watch');
      sp.ch.send({ type: 'bye' });
      setTimeout(() => sp.ch.close(), GOODBYE_MS);
      this.dropSpectator(sp, true);
      return;
    }
    if (this.melee?.receive(sp.ch, msg)) return;
    switch (msg.type) {
      case 'hello':
        // Different config: they watch with our tweaks. (A different version or release leaves on its own, seeing our hello.)
        // (A hello from before our latest tweaks reached them names a config they are about to leave, though we may be back on it.)
        sp.release = msg.release;
        sp.config = typeof msg.config === 'string' && msg.n === (this.tweaksSent.get(sp.ch)?.n ?? 0) ? msg.config : '';
        if (msg.v === PROTOCOL_VERSION && sp.config !== this.configHash) this.sendTweaks(sp.ch);
        break;
      case 'watch':
        // A watch from before our latest tweaks reached them waits for the hello that follows them.
        if (sp.ready || sp.config !== this.configHash) break;
        this.flushFeed(); // what's in it predates them
        sp.ready = true;
        if (this.melee) { this.melee.arrived(sp.ch); this.sendWatchers(); break; }
        this.names.forEach((name, who) => sp.ch.send({ type: 'name', who, name }));
        sp.ch.send(this.view());
        if (this.lock && g.state === 'playing' && this.start) sp.ch.send(this.matchMessage(true));
        else this.sendEnded(sp.ch);
        if (this.absence || this.resumed) sp.ch.send({ type: 'absent', absent: !!this.awaited, covered: this.covered });
        // (Both, away or not: they may have missed one coming back while they loaded our tweaks.)
        this.away.forEach((away, who) => sp.ch.send({ type: 'away', who, away }));
        this.sendWatchers();
        break;
      case 'resync':
        // Their copy drifted: the world as it is now. They get there from the feed, then replay on top.
        if (!sp.ready || !this.lock || g.state !== 'playing') break;
        this.sendWorld(sp.ch);
        break;
      case 'sit':
        if (this.maySit) this.offerSeat(sp);
        else sp.ch.send({ type: 'seat', free: false });
        break;
      case 'ping': if (isNum(msg.ts)) sp.ch.send({ type: 'pong', ts: msg.ts }); break;
      case 'bye': sp.ch.close(); this.dropSpectator(sp, msg.closing !== true); break;
      default: break;
    }
  }

  /** Host: the world as it is now, for someone who watches. */
  sendWorld(ch: Channel): void {
    const lock = this.lock!;
    this.flushFeed();
    ch.send({ type: 'snap', n: lock.tick, s: saveWorld(lock.world), p: lock.paused, by: lock.pausedBy, goes: lock.goesAt });
  }

  /** Host: send to every spectator who is watching. */
  broadcast(msg: NetMessage): void {
    for (const sp of this.spectators) if (sp.ready) sp.ch.send(msg);
  }

  /**
   * Host: send our tweaks to someone whose config differs, unless they are on their way already.
   * (They can be big, so a page that keeps asking must not make us queue them again and again.)
   */
  sendTweaks(ch: Channel): void {
    const last = this.tweaksSent.get(ch);
    if (last?.config === this.configHash) return;
    const n = (last?.n ?? 0) + 1;
    this.tweaksSent.set(ch, { config: this.configHash, n });
    ch.send({ type: 'tweaks', files: this.game.tweaks.files ?? {}, configVersion: CONFIG_VERSION, config: this.configHash, n });
  }

  /**
   * Host: we saved new tweaks in the picker (Game.applyTweaks). Nobody is ready for a match under
   * rules they haven't seen: the guest and spectators get the tweaks, and the guest's next "ready"
   * counts once it says it plays with them.
   */
  configChanged(): void {
    const g = this.game;
    if (this.me !== 0 || g.online !== this || configHash(g.config) === this.configHash) return; // nothing changed for the game
    this.configHash = configHash(g.config);
    this.guestConfig = ''; // only a hello sent after these tweaks counts
    for (const p of g.picks) p.ready = false;
    this.sendTweaks(this.link);
    this.sendPick();
    for (const sp of this.spectators) {
      sp.ready = false; // until they say they have them, as when they arrived
      sp.config = '';
      this.sendTweaks(sp.ch);
    }
    this.sendWatchers();
  }

  /** Host: tell the guest and the spectators how many are watching. */
  sendWatchers(): void {
    const msg: NetMessage = { type: 'watchers', n: this.watcherCount };
    this.link.send(msg);
    this.broadcast(msg);
    this.game.render();
  }

  /** Host: the picker as spectators see it. */
  view(to?: Channel): NetMessage {
    const g = this.game;
    if (this.melee) {
      const picks = g.crowd.map(({ ship, ready, budget, team, human, skill, name = '', away = false, side }) => ({ ship, ready: !!ready, budget, team, human, skill, name, away, ...(g.inTeams && { side }) }));
      const fleets = g.inTeams ? { fleets: g.fleets.map((f) => ({ budget: f.budget, team: f.team, kept: g.keptOf(f) })), ...(g.inMission && { mission: g.mission }), ...(!g.inMission && { goal: g.goal }) } : {};
      return { type: 'view', mode: 'melee', arena: g.arena, menu: g.state === 'menu', waiting: false, picks, you: to ? this.melee.seatOf(to) : SPECTATOR, round: this.matches, heard: to ? this.melee.heardOf(to) : 0, ...fleets };
    }
    return { type: 'view', mode: matchMode(g), arena: g.arena, menu: g.state === 'menu' || (this.waiting && g.state !== 'over'), waiting: this.waiting, picks: g.picks.map((p) => ({ ship: p.ship, ready: !!p.ready })) };
  }

  /** Host: the running match for spectators; `now` sends the world as it is (for someone arriving mid-match). */
  matchMessage(now = false, to?: Channel): NetMessage {
    const lock = this.lock!;
    const mid = now && lock.tick > 0;
    return { type: 'match', start: this.start!, duels: this.results, ...this.takenAtFight, n: mid ? lock.tick : 0, ...(mid ? { s: saveWorld(lock.world) } : {}), p: mid && lock.paused, by: lock.pausedBy, goes: lock.goesAt, ended: false, ...this.standing, ...(this.melee && to && { you: this.melee.seatOf(to) }) };
  }

  /** What both took before the fight that is on, or was last... */
  private get takenAtFight(): { taken?: [number, number][] } { return this.game.coop.run ? { taken: this.taken.slice(0, this.takenBefore) } : {}; }
  /** ...and since. */
  private get takenSince(): [number, number][] { return this.taken.slice(this.takenBefore); }

  /** Host: what 'match' says besides the fight. */
  get standing(): { round: number; tally: number[] } {
    return { round: this.matches, tally: packTally(this.tallyBefore) };
  }

  /** Host: for a spectator who comes between two duels, or on the result screen, or a guest who is back between two duels: the fight that ended last, and how. */
  sendEnded(ch: Channel): void {
    const g = this.game, { start, results } = this;
    const world = g.resultWorld ?? g.world; // (the host may be watching the replay)
    if (!start || !world || (g.state !== 'between' && g.state !== 'over')) return;
    const last = results.at(-1), match = this.endedMatch(world);
    ch.send(match);
    ch.send(last ? { type: 'duel', k: results.length - 1, crew: last.crew, ...(last.failed && { failed: true }) } : { type: 'over', n: match.n, s: match.s! });
    this.takenSince.forEach((picks, i) => ch.send({ type: 'fight', k: this.takenBefore + i, picks }));
    g.coop.run?.picked.forEach((pick, who) => { if (pick !== null) ch.send(this.choiceOf(who)); });
  }

  /** ...as it stood in the end, in this world. */
  private endedMatch(world: World): Extract<NetMessage, { type: 'match' }> {
    const n = this.lock?.tick ?? 1; // (any tick but 0 will do: nothing more is played of it)
    return { type: 'match', start: this.start!, duels: this.results.slice(0, -1), ...this.takenAtFight, n, s: saveWorld(world), p: false, by: -1, goes: 0, ended: true, ...this.standing };
  }

  /** Host: pass the inputs played since last time to the spectators. */
  flushFeed(): void {
    if (!this.feed.length) return;
    const feed: NetMessage = { type: 'feed', t: this.feedStart, b: this.feed };
    if (this.melee) this.melee.sendToWatchers(feed); else this.broadcast(feed);
    this.feed = [];
  }

  /** A message from the other browser. Every field is checked before it is used. */
  receive(msg: Received): void {
    const g = this.game;
    if (this.gone) return; // a session we already left
    this.heard = performance.now();
    if (!this.flood.allows(msg.type, performance.now())) {
      countEvent(`online/flooded/${this.role}`);
      if (this.melee) { this.link.send({ type: 'bye' }); this.linkGone(true); return; } // (the others stay)
      const reason = `${this.watching ? 'The host' : this.opponent}'s game sent far too many messages, so you left it.`;
      if (this.inRun) this.endHere(reason); // (which this player can fly on alone)
      else g.leaveOnline({ reason });
      return;
    }
    this.playable(() => this.work.run(() => this.take(msg)));
  }

  /**
   * The other side sent something that makes no sense where the game stands. It is ignored, and logged
   * the first time for each kind: it takes a bug or a changed copy of the game.
   */
  outOfTurn({ type }: Received): void {
    if (this.odd.has(type)) return;
    this.odd.add(type);
    reportOutOfTurn(type, { role: this.role, state: this.game.state, mode: this.game.mode });
  }

  /** In the picker or on the result screen, where the next match is agreed on. */
  get betweenMatches(): boolean { return this.game.state === 'menu' || this.game.state === 'over'; }

  /** Act on a message from the other browser. */
  take(msg: Received): void {
    const g = this.game;
    if (!BESIDE_PICKER.includes(msg.type)) this.showNewestView();
    if (this.gone) return; // as in playWith
    if (this.melee?.receive(this.link, msg)) return;
    if (!this.melee && this.lock?.receive(msg)) return;
    const them = 1 - this.me;
    switch (msg.type) {
      case 'hello':
        if (this.me === 0) this.guestConfig = typeof msg.config === 'string' ? msg.config : '';
        if (msg.v !== PROTOCOL_VERSION) { this.versionsDiffer(PROTOCOL_VERSION, msg.v, isNum(msg.v) && msg.v >= REOPENS_SINCE); break; }
        if (otherRelease(g.release, msg.release)) {
          if (!this.mixed && !this.awaitsMatch && this.absence !== 'back') { this.releasesDiffer(msg.release); break; }
          this.mixed = msg.release;
        } else this.mixed = null; // (they may be back once more, with a copy like ours)
        if (msg.config !== this.configHash) {
          // Different config: the host sends its tweaks and the guest plays with them for this session.
          // (A guest that has just loaded tweaks we have changed since was sent the newer ones as we saved them.)
          if (this.me === 0) this.sendTweaks(this.link);
          break;
        }
        this.settled = true;
        if (this.asWatcher) this.link.send({ type: 'watch' });
        // Host: our pick again. The guest checked the one before by the config it had then, which may
        // not know our ship or may cost our team differently.
        if (this.melee) this.melee.arrived(this.link);
        else if (this.me === 0 && this.betweenMatches) this.sendPick();
        if (this.absence === 'back') this.sendGame();
        break;
      case 'tweaks':
        // The host changes them only in the picker. (A spectator behind it is there too by now: showNewestView, above.)
        if (this.me === 0 || !this.betweenMatches) { this.outOfTurn(msg); break; }
        this.useHostTweaks(msg);
        break;
      case 'watchers': if (this.me !== 0 && isInt(msg.n) && msg.n >= 0) { this.watchers = msg.n; g.render(); } break;
      case 'view': if (this.me !== 0) this.viewCame(msg); break;
      case 'match':
        if (this.watching || (this.inMelee && this.me !== 0) || (this.awaitsMatch && this.settled && g.state === 'menu')) this.watchMatch(msg);
        else this.outOfTurn(msg);
        break;
      case 'absent':
        if (!this.watching) break;
        if (msg.absent === false && msg.covered !== true && g.state === 'playing') this.resumed = true;
        this.setCovered(msg.covered === true && !!g.coop.run);
        this.absent = msg.absent === true;
        g.render();
        break;
      case 'ping': if (isNum(msg.ts)) this.link.send({ type: 'pong', ts: msg.ts }); break;
      case 'pong':
        if (!isNum(msg.ts) || !this.pings.delete(msg.ts)) { this.outOfTurn(msg); break; } // no ping of ours
        this.measured(performance.now() - msg.ts);
        break;
      case 'pick': {
        // A pick sent before the latest start belongs to the match that has begun since: its "ready" is spent.
        if (this.watching || msg.round !== this.matches) break;
        if (!this.hostMovedOn()) break;
        const pick = g.picks[them];
        const { ship } = this.checkPick(msg, pick);
        // If their pick changed after I readied, I haven't seen what I'd be playing against: unready.
        const changed = ship !== pick.ship;
        // A "ready" from before the guest had our latest tweaks (the host knows: guestConfig), or given at
        // another arena or in the other mode, was for another game.
        const current = (this.me === 1 || this.guestConfig === this.configHash) && sameArena(g.arena, msg.arena) && msg.mode === g.mode;
        const wasReady = pick.ready;
        Object.assign(pick, { ship, ready: !!msg.ready && current });
        this.noteReady(wasReady);
        this.themInPicker = msg.menu === true;
        const mine = g.picks[this.me];
        if (changed && mine.ready) { mine.ready = false; this.sendPick(); }
        g.render();
        this.syncView();
        this.maybeStart();
        break;
      }
      case 'start': {
        // The host starts a match only once we are ready for one, never while we play.
        if (this.me !== 1 || !this.betweenMatches) { this.outOfTurn(msg); break; }
        const start = this.checkStart(msg);
        if (!start) break;
        // Under the host's config only: if its latest tweaks are still loading here, start once they are.
        if (msg.config === this.configHash) this.beginMatch(start);
        else this.waitingStart = { start, config: String(msg.config) };
        break;
      }
      case 'mode': {
        if (this.watching && (this.asWatcher || !this.inMelee)) break; // (whoever joined first may have had no seat in a melee, but plays again now)
        if (!this.hostMovedOn()) break; // or we would miss the mode
        if (!this.settingCounts('mode', msg.n) || !this.betweenMatches || msg.mode === 'melee') break; // (a melee comes with its 'view')
        if (this.inMelee) { if (this.me !== 0 && isMode(msg.mode)) this.leaveMelee(msg.mode); break; }
        const before = g.mode, wasReady = g.picks[them].ready;
        g.setMode(msg.mode, { fromNet: true });
        this.noteReady(wasReady);
        if (this.me !== 0 && g.mode === before) break;
        // Host: say it back, changed or not: the guest may have passed over our last word on it, or be off it
        // again (it changed just as we started a match, which put it back).
        if (this.me === 0) this.sendSetting('mode');
        // Our "ready" (cleared, if it changed) was for the mode before: let the other side know.
        this.sendPick();
        break;
      }
      case 'ask-mode':
        // (In a melee: MeleeRoom.receive. One that asks for a mode for two came after the host had left the melee.)
        if (this.me !== 0) this.outOfTurn(msg);
        else if (this.betweenMatches && msg.mode === 'melee') g.setMode('melee');
        break;
      case 'arena': {
        if (this.watching) break;
        if (!this.hostMovedOn()) break; // or we would miss it
        if (!this.settingCounts('arena', msg.n) || !this.betweenMatches) break;
        const before = g.arena, wasReady = g.picks[them].ready;
        g.setArena(msg.arena, { fromNet: true });
        this.noteReady(wasReady);
        if (this.me !== 0 && g.arena === before) break;
        if (this.me === 0) this.sendSetting('arena'); // as with the mode
        // Our "ready" (cleared, if it changed) was for the arena before: let the other side know.
        this.sendPick();
        break;
      }
      // Gauntlets: the host's word on how each fight ended, so both screens agree.
      case 'duel': {
        if (this.me === 0 || g.state !== 'playing' || !g.world || !this.inParts || msg.k !== this.results.length) { this.outOfTurn(msg); break; }
        const result = checkDuelResult(msg, limitsOf(g.coop.run!)); // (in a mission this page may be behind, with a ship still there that another has replaced)
        if (result) this.duelOver(result);
        break;
      }
      // Gauntlets: what a player has settled on between two fights...
      case 'choose': {
        const { who, k, pick } = msg, run = g.coop.run;
        if (this.me === 0 && isInt(k) && (k < this.taken.length || g.state !== 'between')) break; // it has gone on without it
        if (!run || g.state !== 'between' || !isPlayer(who) || (!this.watching && who !== them) || k !== this.taken.length || (pick !== null && !isInt(pick)) || !run.settle(who, pick)) { this.outOfTurn(msg); break; }
        if (!this.watching) g.notify(pick !== null ? 'Your partner is ready' : null);
        if (this.me === 0) this.sayChoice(who);
        g.render();
        this.maybeNextFight();
        break;
      }
      // ...and the host's word that both have.
      case 'fight': {
        const { k, picks } = msg, run = g.coop.run;
        if (this.me === 0 || !run || g.state !== 'between' || k !== this.taken.length || !takesOffers(run, picks)) { this.outOfTurn(msg); break; }
        this.playable(() => this.nextFight(run));
        break;
      }
      case 'seat':
        // (Unasked, it is for one who came to play; a no answers only a question.)
        if (!this.watching || (msg.free !== true && !this.askedForSeat)) { this.outOfTurn(msg); break; }
        if (msg.free === true) { this.takeSeat(); break; }
        this.askedForSeat = false;
        g.toast('Someone else is already taking that place.');
        break;
      case 'away': {
        // Each player speaks for themselves, and the host tells spectators of both.
        if (this.inMelee && this.me) { this.flownFor(Number(msg.who), msg.away); break; }
        if (!isPlayer(msg.who) || typeof msg.away !== 'boolean' || (!this.watching && msg.who !== them)) { this.outOfTurn(msg); break; }
        this.setAway(msg.who, msg.away);
        // Their page asks for a pause with its last keys, but those can get lost, and it sends no more while out of sight.
        if (this.me === 0 && msg.away) this.lock?.guestLooksAway();
        break;
      }
      case 'name':
        // Likewise.
        if (!isPlayer(msg.who) || (!this.watching && msg.who !== them)) { this.outOfTurn(msg); break; }
        this.setName(msg.who, cleanName(msg.name));
        break;
      case 'over': if (this.me !== 0 && !this.inParts) this.hostEnded(msg); break;
      case 'bye':
        if (this.mixed && msg.outdated === true) this.releasesDiffer(this.mixed);
        else if (this.watching && msg.outdated === true) this.endHere('The host has to reload the page for the latest version of the game.', { ...this.mayReturn, rejoin: this.code });
        else if (this.me === 0 && msg.closing === true) this.lost(`${this.opponent} left the game.`); // perhaps a reload
        else if (this.me === 0) this.guestLeft(`${this.opponent} left the game.`);
        else if (msg.closing === true) { if (this.hostMovedOn()) this.hostGone(`${this.watching ? 'The host' : this.opponent}'s page closed.`, true); }
        else if (this.me === 1 && msg.stopped === true) this.endHere('The host stopped waiting for you. Join again with the same code to play on.', this.mayReturn);
        else this.endHere(this.watching ? 'The host left, so the game is over.' : `${this.opponent} left the game.`);
        break;
      default: break;
    }
  }

  /**
   * Guest or spectator: load the game with the host's tweaks (on top of this site's files) and play
   * with that, on joining or whenever the host changes them. Then say so, and go to the picker.
   */
  async useHostTweaks({ files: sent, configVersion, config, n: number }: Extract<Received, { type: 'tweaks' }>): Promise<void> {
    const g = this.game;
    const n = ++this.tweaksSeen;
    const changed = this.settled; // the host changed them after we joined
    let loaded: Config | undefined;
    let files: TweakFiles = {};
    let missing: DownloadError | undefined;
    try {
      // Treat the host's tweaks like an imported file: checked shape, then loaded through the
      // same checks as any config (loadConfig). They are only kept in memory, never saved.
      files = checkTweakFiles(sent);
      if (configVersion !== undefined && !isInt(configVersion)) throw new Error('bad configVersion');
      // A host on an older build may send tweaks in an older format: update them the same way saved ones are.
      const m = migrateTweaks(files, configVersion ?? 1);
      if (m.newer) throw new Error('tweaks from a newer build');
      files = m.files;
      const readJson = tweakedReadJson(browserReadJson, files);
      // Sound and connection settings stay our own (Game.useGameConfig), so don't fetch those files again.
      const { sound, net } = g.config, own: Record<string, unknown> = { 'config/sound.json': sound, 'config/net.json': net };
      loaded = await loadConfig(async (path) => own[path] ?? readJson(path));
    } catch (err) {
      console.error(asReported(err)); // (Sentry keeps what the console says, to send with a report)
      if (err instanceof DownloadError) missing = err;
    }
    if (this.gone || n !== this.tweaksSeen) return; // left while loading, or newer tweaks came meanwhile
    const hash = loaded ? configHash(loaded) : '';
    this.tweaksLoaded = isInt(number) ? number : 0;
    if (loaded && hash === this.configHash && this.settled) {
      // Tweaks we already play with (the host sent them again, or saved the same config): just say so,
      // and whether we are ready, which the host forgot when it saved.
      this.sayHello();
      this.sendPick();
      if (this.asWatcher) this.link.send({ type: 'watch' });
      return;
    }
    // A match began meanwhile, which a real host starts only under the config it last sent us.
    if (this.me >= 1 && !this.betweenMatches) { this.outOfTurn({ type: 'tweaks' }); return; }
    if (this.mixed && !missing && hash !== config) { this.endMixed(); return; } // that is why
    if (!loaded || hash !== config) {
      const them = this.watching ? 'the host' : this.theirSide;
      const reason = missing ? `${missing.message}, so you left the game. Check your internet connection, then reload the page to join again.`
        : !loaded ? `The host's config tweaks could not be used, so you left their game.`
        : `You and ${them} are running different versions of the game (or of its config files). Reload the page to join again. If that doesn't help, the host has to reload it too, and host again.`;
      reportJoinFailure(this.role, new JoinError('hello', missing ? 'download' : loaded ? 'config' : 'tweaks', reason));
      g.leaveOnline({ reason, reload: !!(loaded || missing), ...this.mayReturn });
      return;
    }
    this.playable(() => this.playWith(loaded, hash, files, changed));
  }

  /** Guest or spectator: switch to the host's config, with these of its tweaks, and say so. `changed`: we were already playing with an earlier one. */
  playWith(config: Config, hash: string, files: TweakFiles, changed: boolean): void {
    const g = this.game;
    this.hostTweaks = countFightFiles(files) || Number(tweaksMissions(files));
    g.useGameConfig({ ...config, tweaks: countFightFiles(files) });
    this.configHash = hash;
    this.settled = true;
    this.sayHello(); // before our pick (showMenu), so the host counts it
    const waiting = this.waitingStart;
    this.waitingStart = null;
    if (waiting?.config === hash) { this.beginMatch(waiting.start); return; }
    g.showMenu();
    if (this.gone) return; // its demo fight could not be played, so we left
    if (this.asWatcher) this.link.send({ type: 'watch' });
    if (changed) g.toast('The host changed the config tweaks.');
  }

  // ------------------------------------------------------------ spectator

  /** Spectator: the host's picker changed. Drawn at once, or a moment later if one was only just drawn. */
  viewCame(msg: Extract<Received, { type: 'view' }>): void {
    this.newestView = msg;
    if (this.viewTimer) return;
    this.showNewestView();
    this.viewTimer = setTimeout(() => { this.viewTimer = undefined; this.playable(() => this.showNewestView()); }, VIEW_MS);
  }

  showNewestView(): void {
    const msg = this.newestView;
    this.newestView = null;
    if (msg && !this.gone) this.showView(msg);
  }

  /** Spectator: the host's picker. Only shown, so it is checked only enough to draw. */
  showView(msg: Extract<Received, { type: 'view' }>): void {
    const g = this.game;
    if (msg.mode === 'melee') { this.showMelee(msg); return; }
    if (!Array.isArray(msg.picks) || msg.picks.length !== 2 || !isMode(msg.mode) || (!this.watching && !this.inMelee)) return;
    if (this.me >= 0 && g.state === 'over') { // our result can't stay: it is of a match we have a seat in
      g.showMenu();
      if (this.gone) return; // as in playWith
      g.toast('Another player went back to a mode for two, so you watch.');
    }
    this.me = SPECTATOR; // (we may have had a seat in a melee until now)
    if (this.inMelee) this.meleeOver();
    // The host went back to the picker (after a match; the host is never in it during one).
    if (msg.menu === true && g.state !== 'menu') g.showMenu();
    if (this.gone) return; // as in playWith
    if (msg.waiting === true && !this.waiting && this.viewed && g.state !== 'over') g.toast('The other player left. The host is waiting for someone else to join.');
    if (this.waiting && msg.waiting !== true) g.tally = NO_TALLY; // someone took the seat: the host counts from nothing too
    this.waiting = msg.waiting === true;
    this.viewed = true;
    this.absent = false;
    if (this.waiting) { this.away[1] = this.samePlayers = false; this.names[1] = ''; } // whoever comes next is another
    if (!this.betweenMatches) return;
    g.setMode(msg.mode, { fromNet: true });
    g.setArena(msg.arena, { fromNet: true });
    msg.picks.forEach((sent: unknown, i) => {
      const v = (sent ?? {}) as SentPick & { ready?: unknown };
      const pick = g.picks[i], { ship } = this.checkPick(v, pick);
      Object.assign(pick, { ship, ready: v.ready === true });
    });
    g.render();
  }

  /** Guest: we have just been given this seat. */
  sayWhoWeAre(): void {
    this.away[this.me] = this.game.hidden;
    this.picksBefore = this.picksSaid;
    this.link.send({ type: 'name', who: this.me, name: this.game.myName });
    this.link.send({ type: 'away', who: this.me, away: this.game.hidden });
  }

  /** Guest or spectator: the host is back in another mode, which is for two. */
  meleeOver(): void {
    this.game.crowd = [];
    this.names.length = 2;
    this.away = [!!this.away[0], false];
  }

  /** ...and whoever joined first plays it, whichever seat they had. */
  leaveMelee(mode: Mode): void {
    const g = this.game;
    this.me = 1;
    this.meleeOver();
    this.names[1] = g.myName;
    g.setMode(mode, { fromNet: true });
    this.sayWhoWeAre();
    this.sendPick();
  }

  /**
   * Guest or spectator: the host's picker in a melee, with everyone's seat, ours too. Our own pick is ours to say, but for what
   * the team may cost.
   */
  showMelee(msg: Extract<Received, { type: 'view' }>): void {
    const g = this.game, { picks, you, round } = msg;
    if (!isInt(msg.heard)) return;
    if (!Array.isArray(picks) || !picks.length || picks.length > MELEE_SEATS || !isInt(you) || !isInt(round) || you === 0 || you < SPECTATOR || you >= picks.length) return;
    const mission = msg.mission === undefined ? null : checkMission(g.config.missions, msg.mission);
    if (msg.mission !== undefined && !mission) return;
    const fleets = msg.fleets === undefined ? null : this.checkFleets(msg.fleets, mission ? 1 : 2), sides = fleets && checkSides(picks.map((p: SentView | null) => p?.side), fleets.map((f) => f.team));
    if ((mission || msg.fleets !== undefined) && !sides) return;
    const goal = msg.goal === undefined ? LAST_TEAM : checkGoal(msg.goal);
    if (!goal) return;
    if (msg.menu === true) {
      if (!this.hostMovedOn()) return; // the host sends no more of the match
      if (you < 0 && g.state !== 'menu') g.showMenu();
      if (this.gone) return;
    }
    if (!this.betweenMatches) { this.nextView = msg; return; } // once we have seen the match to its end
    this.nextView = null;
    this.waiting = this.absent = false;
    const mine = this.inMelee && !this.watching ? g.crowd[this.me] : undefined;
    if (!this.inMelee) g.crowd = [];
    g.setMode('melee', { fromNet: true });
    g.setArena(msg.arena, { fromNet: true });
    this.matches = round;
    const away = mine ? !!this.away[this.me] : g.hidden; // (what we last said of ourselves: just seated, we say it below)
    this.me = you;
    this.away = [(picks[0] as SentView | null)?.away === true];
    if (you >= 0) this.away[you] = away;
    let changed = false;
    g.crowd = picks.map((sent: unknown, i) => {
      const v = (sent ?? {}) as SentView, old = g.crowd[i] ?? g.newcomer(true);
      const { ship, budget, team } = this.checkPick(v, old);
      if (i === you && mine) {
        mine.name = g.myName;
        mine.away = away;
        if (budget === mine.budget) {
          // Nothing of ours is on its way, so the host may have taken "ready" back, or drawn another team, for something that has passed again.
          if (msg.heard === this.picksSaid || this.picksBefore === this.picksSaid) {
            mine.ready = v.ready === true;
            if (team && String(team) !== String(mine.team)) mine.team = team;
          }
          return mine;
        }
        changed = true;
        mine.budget = budget;
        mine.ready = false;
        g.rollTeam(mine);
        return mine;
      }
      const view = i === you ? { sort: old.sort } : {}; // (only this browser's)
      return { ...old, ...view, ship, budget, team: team ?? old.team, ready: v.ready === true, human: v.human !== false, skill: isSkill(v.skill) ? v.skill : 'normal', name: cleanName(v.name), away: v.away === true };
    });
    g.crowd.forEach((p, i) => { p.side = sides?.[i]; });
    g.sides = mission ? 'pve' : fleets ? 'teams' : 'free';
    if (mission) g.mission = mission; else if (fleets) g.goal = goal;
    g.fleets = fleets ?? [];
    this.names = seatNames(g.crowd);
    if (you >= 0 && !mine) { // we have just been seated
      if (this.link.token) g.lobby.seated(this.code, this.link.token);
      this.sayWhoWeAre();
      g.notify('You have a seat');
    }
    if (changed) this.sendPick();
    g.render();
  }

  /** The ships of so many teams, as the host shows them, or null if they make no sense here. */
  private checkFleets(sent: unknown, teams: number): SideFleet[] | null {
    if (!Array.isArray(sent) || sent.length !== teams) return null;
    const fleets = sent.map((f: { [K in keyof FleetView]?: unknown } | null): SideFleet | null => {
      const team = checkTeam(f?.team, (id) => !!this.game.shipById(id)), { budget, kept } = f ?? {};
      if (!team || !isNum(budget) || !Array.isArray(kept) || !kept.every((k) => isInt(k) && k in team)) return null;
      return { team, budget: Math.round(budget), extra: 0, keep: { of: String(team), places: kept } };
    });
    return fleets.every((f) => f !== null) ? fleets : null;
  }

  /** A pick as another browser sent it, as far as it makes sense here: a ship or budget that doesn't is left as in `pick`, and such a team is null. */
  checkPick(sent: SentPick, pick: PlayerPick): { ship: string; budget: number; team: string[] | null } {
    const g = this.game, isShip = (id: string) => !!g.shipById(id);
    return {
      ship: typeof sent.ship === 'string' && (sent.ship === RANDOM_SHIP || isShip(sent.ship)) ? sent.ship : pick.ship,
      budget: isNum(sent.budget) ? g.withinBudgets(Math.round(sent.budget)) : pick.budget,
      team: checkTeam(sent.team, isShip),
    };
  }

  /** Spectator, or a guest who was lost and is back, or a host whose page reloaded (restore): a match is running. Build it the way the players did, then go on from where the host is. */
  watchMatch(msg: Extract<Received, { type: 'match' }>): void {
    const g = this.game;
    const sent = msg.start as Extract<Received, { type: 'start' }> | null;
    const start = sent && typeof sent === 'object' ? this.checkStart(sent) : null;
    const { n, s, round, you } = msg, melee = start?.mode === 'melee', back = !this.watching && !melee;
    const ours = this.me === 0; // (nobody tells the host of its seat)
    if (melee && (!isInt(round) || (!ours && (!isInt(you) || you === 0 || you < SPECTATOR || you >= start.ships.length)))) return;
    const again = melee && this.matches === round && g.state === 'playing'; // we lost touch with it
    if (back && (!isInt(round) || round < 1)) return;
    const tally = start && unpackTally(msg.tally, contendersOf(start));
    if (!start || !tally || !isInt(n) || n < 0 || n > 0xffffffff /* (two years; and a count that can't go up by 1 would never end) */ || !Array.isArray(msg.duels)) return;
    if (n > 0 && (!s || typeof s !== 'object')) return; // under way, but not how it stands
    let results: DuelResult[] = [];
    let run: CoopRun | undefined;
    if (start.mode === 'gauntlet') {
      // Check each fight so far against the ships that fought it, with what both took after it.
      const { duels, taken } = msg;
      if (!Array.isArray(taken)) return;
      run = this.newRun(start);
      let at = 0;
      for (const d of duels) {
        const r = checkDuelResult(d, limitsOf(run));
        if (!r) return;
        run.record(r.crew, !r.failed);
        if (run.over) return;
        for (; run.choosing; at++) {
          if (!takesOffers(run, taken[at])) return;
          run.take();
        }
        results.push(r);
      }
      if (at !== taken.length) return;
      this.taken = taken.map(([a, b]: [number, number]) => [a, b]);
    }
    if (melee && !ours && this.me !== you) { // (they let us in to watch, before they noticed that we had been lost)
      this.me = you as number;
      if (!this.watching) this.sayWhoWeAre();
    }
    // (Seats are given between matches: who has one in the middle of this melee has been in it before, perhaps on another page.)
    this.beginMatch(start, results, { ended: msg.ended === true, back: back || again || ours || (melee && !this.watching && n > 0), tally, run });
    if (melee) this.matches = round as number;
    if (back) { this.matches = round as number; this.resumed = msg.ended !== true; }
    if (n > 0) {
      try {
        loadWorld(g.world!, s as Parameters<typeof loadWorld>[1]);
      } catch (err) {
        if (ours) throw err; // (MatchFlow.reopenOnline goes on without it)
        console.error(err);
        this.reportBadWorld(err, 'load-match');
        g.leaveOnline({ reason: 'Could not load the match from the host.', ...this.mayReturn });
        return;
      }
    }
    this.lock!.startAt(n, msg.p === true, msg.by, msg.goes);
    this.ahead?.startAgain();
    if (msg.ended === true) g.startsIn = -Infinity;
    else this.showCountdown();
    g.render();
  }

  /** Spectator: play in the place of the player who left, if nobody was quicker. */
  askForSeat(): void {
    if (this.askedForSeat) return; // the answer is on its way
    this.askedForSeat = true;
    this.link.send({ type: 'sit' });
  }

  /** Spectator: the free seat is ours. Join again, as a newcomer. */
  takeSeat(): void {
    const g = this.game;
    g.leaveOnline({ ...this.mayReturn });
    g.lobby.open(this.code);
    if (!this.askedForSeat) g.toast('The other player left, so you are joining to play.');
  }

  /** The picker keys: either set of keys drives this player's own column. Returns whether anything changed. */
  menuKeys(pick: PlayerPick): boolean {
    const g = this.game, keys = g.keys;
    let changed = false;
    for (const k of g.config.controls.players) {
      changed = g.pickKeys(pick, k) || changed;
      if (keys.consume(k.secondary) && g.inTeams) g.switchSide(this.me); // (no human/computer switch online)
    }
    return changed;
  }

  /** Tell the other side which version and config we play with. */
  sayHello(): void {
    this.link.send({ type: 'hello', v: PROTOCOL_VERSION, release: this.game.release, config: this.configHash, n: this.tweaksLoaded });
  }

  /** This player changed the mode or the arena in the menu: tell the other side, and that we are no longer ready. */
  settingChanged(what: 'mode' | 'arena'): void {
    if (this.me === 0 && this.inMelee !== !!this.melee) { this.meleeChanged(); return; }
    if (this.melee) { this.syncView(); return; }
    if (this.me === 1) this.guestChanges[what]++;
    this.sendSetting(what);
    this.sendPick();
  }

  /** Player, but for the host: this mode is a melee, or the one now is. Nothing changes here until the host has changed it. */
  askMode(mode: Mode, melee: { sides?: MeleeSides; mission?: MissionChoice; goal?: GoalChoice } = {}): void { if (isOnlineMode(mode)) this.link.send({ type: 'ask-mode', mode, ...melee }); }

  /** ...nor of our team's ships, or of who is in it. */
  askFleet(what: 'draw' | 'keep' | 'switch', at?: number, on?: boolean): void { this.link.send({ type: 'ask-fleet', what, team: this.game.fleetOf(this.me).team, ...(at !== undefined && { at, on }) }); }

  sendSetting(what: 'mode' | 'arena'): void {
    const g = this.game, n = this.guestChanges[what];
    this.link.send(what === 'mode' ? { type: 'mode', mode: matchMode(g), n } : { type: 'arena', arena: g.arena, n });
  }

  /**
   * The other side's mode or arena came, with this count of the guest's changes. The host takes the
   * guest's whenever it comes. The guest takes the host's only if the host had the guest's latest by then:
   * otherwise that one is about to replace it.
   */
  settingCounts(what: 'mode' | 'arena', n: unknown): boolean {
    const count = isInt(n) ? n : 0;
    if (this.me !== 0) return count >= this.guestChanges[what];
    this.guestChanges[what] = count;
    return true;
  }

  /** Tell the other side what this player has picked. */
  sendPick(): void {
    if (this.watching) return;
    const p = this.game.picks[this.me];
    if (this.melee || !p) { this.syncView(); return; } // (no pick yet: a melee that has yet to seat us)
    if (this.inMelee) this.picksSaid++;
    const { inTeams } = this.game, { budget, team } = this.game.fleetOf(this.me);
    this.link.send({ type: 'pick', ship: p.ship, ready: !!p.ready, round: this.matches, mode: matchMode(this.game), arena: this.game.arena, menu: this.game.state === 'menu', ...(this.inMelee && { budget, team, n: this.picksSaid, ...(inTeams && { terms: this.game.teamTerms(p.side!) }) }) });
    this.syncView();
  }

  /** Host: show spectators the picker as it is now. */
  syncView(): void {
    if (this.melee) this.melee.tell();
    else if (this.me === 0 && this.spectators.length) this.broadcast(this.view());
  }

  /** Fight / Rematch / Enter online: this player is ready. */
  setReady(): void {
    if (this.watching) return;
    this.game.picks[this.me].ready = true;
    this.sendPick();
    this.game.render();
    this.maybeStart();
  }

  /** A round trip to the other side took `ms`. */
  measured(ms: number): void {
    const net = this.game.config.net;
    this.rtt = ms;
    this.rtts.push(ms);
    const g = this.game, lock = this.lock;
    if (lock && g.state === 'playing' && !lock.paused) g.matchStats?.net?.measured(ms, lock.delayTicks * lock.world.dt * 1000);
    const keep = Math.max(1, Math.ceil(this.tuning().delayWindowSeconds / net.pingSeconds));
    if (this.rtts.length > keep) this.rtts.splice(0, this.rtts.length - keep);
  }

  /** The settings the input delay follows: in a match, the host's (sent with the start); else our own. */
  tuning(): DelayTuning {
    return this.start?.tune ?? this.game.config.net;
  }

  /** An input delay of `ms`, in ticks. */
  ticksFor(ms: number): number {
    return Math.max(1, Math.min(MAX_DELAY_TICKS, Math.round(ms / 1000 / this.game.config.game.physics.timestep)));
  }

  /** Host: how long its own keys wait, in ticks: the least a guest's may, as nothing has to travel. */
  hostDelay(): number {
    const tune = this.tuning();
    return this.ticksFor(tune.adaptiveDelay ? tune.minInputDelayMs : this.game.config.net.inputDelayMs);
  }

  /**
   * Host: the input delay to start the guest with, in ticks, enough for the slowest round trip
   * in the last delayWindowSeconds but one (a single late answer is more often a long
   * frame here or there, compiling shaders say, than the network). Fixed at
   * net.inputDelayMs when adaptiveDelay is off, or before the first ping comes back.
   */
  guestDelay(): number {
    const g = this.game, tune = this.tuning();
    if (!tune.adaptiveDelay || !this.rtts.length) return this.ticksFor(g.config.net.inputDelayMs);
    const slowest = this.rtts.slice().sort((a, b) => b - a);
    return inputDelayFor(slowest[Math.min(1, slowest.length - 1)], tune, g.config.game.physics.timestep);
  }

  /** Guest: set the input delay by how our keys have fared lately. (Over all the match: the next fight of a gauntlet goes on from there.) */
  tuneDelay(lock: Lockstep): void {
    const tune = this.tuning(), { dt } = lock.world, { needed } = this.pace.timing;
    if (tune.adaptiveDelay && needed !== null) lock.retune(delayTicksFor((needed - 0.25) * dt * 1000, tune, dt)); // (a hair late is not late)
  }

  /** Host: once both players are ready, pick a seed and start the same match on both screens. */
  maybeStart(): void {
    const g = this.game;
    if (this.mixed && !this.melee && g.picks[this.me].ready && !this.awaitsMatch) { // there won't be another until one of us reloads
      this.endMixed();
      return;
    }
    if (this.me !== 0 || (this.melee ? !this.melee.allReady : !g.picks.every((p) => p.ready) || this.guestConfig !== this.configHash)) return;
    // The host is changing the config (see Game.openEditor), or what it saved is still loading: ConfigEditor.onSettled asks again.
    if (g.overlay === 'tweaks' || g.editor?.saving) return;
    const sides = g.inTeams ? g.crowd.map((p) => p.side!) : undefined;
    const start: StartInfo = {
      seed: crypto.getRandomValues(new Uint32Array(1))[0],
      mode: matchMode(g),
      ships: sides ? starters(g.fleets.map((f) => f.team), sides) : this.melee ? g.crowd.map((p) => p.team[0]) : g.resolveShips(), // the host draws Random picks for both
      teams: !this.melee ? null : sides ? g.fleets.map((f) => f.team) : g.crowd.map((p) => p.team),
      arena: g.arena,
      // Within what the guest accepts (checkStart), or it would ignore the start and leave us waiting.
      delayTicks: this.guestDelay(),
      tune: pickTuning(g.config.net),
      hashEvery: Math.max(1, Math.min(Number.MAX_SAFE_INTEGER, Math.round(g.config.net.hashCheckSeconds / g.config.game.physics.timestep))),
      countdown: Math.min(Number.MAX_SAFE_INTEGER, Math.floor(g.config.campaign.countdown / g.config.game.physics.timestep)),
      ...(this.melee && { pilots: this.melee.pilotInfo }),
      ...(sides && (g.inMission ? { mission: g.mission } : { sides, goal: g.goal })),
      ...(g.mode === 'gauntlet' && { at: Date.now() }),
    };
    if (this.melee) { this.playable(() => this.beginMatch(start)); return; }
    this.link.send({ type: 'start', ...start, config: this.configHash });
    this.playable(() => this.beginMatch(start));
  }

  /** Guest: the host's start message, checked; null to ignore it. */
  checkStart(msg: Extract<Received, { type: 'start' }>): StartInfo | null {
    const isShip = (id: string) => !!this.game.shipById(id);
    const melee = msg.mode === 'melee', most = melee ? MELEE_SEATS : 2;
    const ships = checkTeam(msg.ships, isShip, most);
    const mission = melee && msg.mission !== undefined ? checkMission(this.game.config.missions, msg.mission) : null;
    if (melee && msg.mission !== undefined && !mission) return null;
    const goal = melee && msg.goal !== undefined ? checkGoal(msg.goal) : undefined;
    if (goal === null) return null;
    if (!ships || ships.length < (mission ? 1 : 2)) return null;
    const { seed, delayTicks, hashEvery, countdown } = msg, arena = checkArena(msg.arena);
    if (!arena) return null;
    const tune = checkTuning(msg.tune);
    if (!tune) return null;
    if (!isInt(seed) || seed < 0 || seed > 0xffffffff) return null;
    if (!isInt(delayTicks) || delayTicks < 1 || delayTicks > MAX_DELAY_TICKS) return null;
    if (!isInt(hashEvery) || hashEvery < 1 || !isInt(countdown) || countdown < 0) return null;
    let teams: string[][] | null = null;
    if (melee) {
      const count = mission ? 1 : msg.sides === undefined ? ships.length : 2;
      if (!Array.isArray(msg.teams) || msg.teams.length !== count) return null;
      teams = msg.teams.map((t: unknown) => checkTeam(t, isShip)).filter((t): t is string[] => !!t);
      if (teams.length !== count) return null;
    }
    if (melee) {
      if (!Array.isArray(msg.pilots) || msg.pilots.length !== ships.length) return null;
      const pilots = msg.pilots.map((p: { [K in keyof PilotInfo]?: unknown } | null): PilotInfo => ({ name: cleanName(p?.name), human: p?.human !== false, skill: isSkill(p?.skill) ? p.skill : 'normal' }));
      const allOurs = mission && ships.map(() => OURS);
      const sides = allOurs ? checkSides(allOurs, teams!) : msg.sides === undefined ? undefined : checkSides(msg.sides, teams!);
      if (sides === null || (sides && sides.length !== ships.length)) return null;
      return { seed, mode: 'melee', ships: sides ? starters(teams!, sides) : teams!.map((t) => t[0]), teams, arena, delayTicks, tune, hashEvery, countdown, pilots, ...(mission ? { mission } : sides && { sides, ...(goal && { goal }) }) };
    }
    if (msg.mode === 'gauntlet') {
      const { at } = msg;
      return isInt(at) && at > 0 ? { seed, mode: 'gauntlet', ships, teams, arena, delayTicks, tune, hashEvery, countdown, at } : null;
    }
    return { seed, mode: 'duel', ships, teams, arena, delayTicks, tune, hashEvery, countdown };
  }

  /** Start a match on this screen; `results` are fights of it already over (a spectator arriving in the middle of a gauntlet), `ended` says that this one has been too, `back` that we go on with one we were lost from, `tally` is the running score before it, if not our own count, and `run` is a gauntlet that has come as far as `results` (and this.taken). */
  beginMatch(start: StartInfo, results: DuelResult[] = [], { ended = false, back = false, tally = this.game.tally, run }: { ended?: boolean; back?: boolean; tally?: Tally; run?: CoopRun } = {}): void {
    const { seed, mode, ships } = start;
    const g = this.game;
    g.arena = start.arena; // the host's, for this match
    this.flies = this.me;
    if (mode === 'melee') { this.beginMelee(start, back, tally); return; }
    ships.forEach((id, i) => { if (g.picks[i].ship !== RANDOM_SHIP) g.picks[i].ship = id; g.picks[i].human = true; });
    for (const p of g.picks) p.ready = false;
    this.matches++;
    this.pace.newMatch();
    this.tallyBefore = g.tally = forThese(tally, contendersOf(start));
    this.final = null;
    this.waitingStart = null;
    this.start = start;
    this.samePlayers = true;
    this.covered = false;
    this.results = results.slice();
    g.mode = mode === 'gauntlet' ? mode : 'duel';
    g.enter(null);
    g.enter(g.picked);
    this.themInPicker = false;
    if (!results.length && !ended && !back) g.trackMatch();
    this.terms = this.termsNow();
    if (mode === 'gauntlet') {
      if (!run) this.taken = [];
      g.coop.begin(run ?? this.newRun(start), start.at!);
      this.beginFight(back);
      return;
    }
    g.newWorld(ships.map((id, i) => ({ ship: g.ship(id), human: true, name: this.names[i] })), seed);
    this.beginLockstep(back);
  }

  /** ...a melee: every player's whole team in one fight, ship after ship. `again`: we have been in it before. */
  beginMelee(start: StartInfo, again: boolean, tally: Tally): void {
    const g = this.game, { teams, pilots, mission, goal } = start, sides = mission ? pilots!.map(() => OURS) : start.sides;
    g.mode = 'melee';
    g.enter(g.melee);
    g.sides = mission ? 'pve' : sides ? 'teams' : 'free';
    if (mission) g.mission = mission; else if (sides) g.goal = goal ?? LAST_TEAM;
    g.crowd = pilots!.map((pilot, i) => ({ ...(g.crowd[i] ?? g.newcomer(true)), ...pilot, ...(sides ? { side: sides[i] } : { team: teams![i].slice() }), ready: false, lost: false }));
    if (sides) g.fleets = teams!.map((team, side) => ({ ...(g.fleets[side] ?? { budget: 0, extra: 0 }), team: team.slice() }));
    this.matches++;
    this.pace.newMatch();
    this.final = this.nextView = this.waitingStart = null;
    this.start = start;
    this.names = seatNames(g.crowd);
    this.samePlayers = false;
    this.results = [];
    this.terms = this.termsNow();
    if (!again) g.trackMatch();
    g.melee.newFight(teams!, this.names.map((name) => ({ human: true, name })), { sides, goal, mission, seed: start.seed });
    g.fightCrowd = [...g.crowd, ...g.melee.enemies];
    // (The host knows whether they are the same as in the last one, and tells the others the score. A mission has none, and leaves it as it was.)
    this.tallyBefore = NO_TALLY;
    if (!mission) this.tallyBefore = g.tally = !this.melee ? tally : again ? { ...tally, who: g.melee.contenders()! } : forThese(tally, g.melee.contenders()!);
    this.beginLockstep(again);
  }

  /** The gauntlet that this begins, the same on every screen. */
  private newRun({ ships, seed }: StartInfo): CoopRun {
    const { config } = this.game;
    return new CoopRun(ships.map((id) => this.game.ship(id)), config, seed);
  }

  /** Gauntlet: the fight that comes next, on every screen. */
  private beginFight(back = false): void {
    this.duelSent = false;
    this.takenBefore = this.taken.length;
    const g = this.game, run = g.coop.run!;
    g.coop.newFight(run, this.flyers);
    if (!this.alone) { this.beginLockstep(back); return; }
    this.pilots = this.pilotsFor(g.world!, run);
    g.beginPlaying();
  }

  /** `back`: we go on with a match we were lost from, so nothing is to be sent before Lockstep.startAt. */
  beginLockstep(back = false): void {
    const g = this.game, world = g.world!;
    this.lock = new Lockstep({
      world,
      me: this.flies,
      // (Of a melee's players the host only knows how far the first is.)
      delayTicks: this.me === 0 ? this.hostDelay() : this.inMelee && this.rtts.length ? this.guestDelay() : this.start!.delayTicks,
      hashEvery: this.start!.hashEvery,
      countdown: this.start!.countdown,
      send: (m, to) => {
        if (this.melee) {
          if (m.type === 'hash') this.flushFeed();
          this.melee.send(m, to);
          return;
        }
        this.tellOther(m);
        if (m.type === 'hash') { this.flushFeed(); this.broadcast(m); } // spectators check their copy too
      },
      computers: g.coop.run ? world.ships.flatMap((s, i) => (s.side ? [i] : [])) : this.inMelee ? world.ships.flatMap((_, i) => (i < g.crowd.length ? [] : [i])) : [], // (a mission's enemies)
    });
    if (this.me === 0 && g.coop.run) {
      this.pilots = this.pilotsFor(world, g.coop.run);
      this.lock.autopilot = (p) => this.pilots[p].update();
      if (this.covered) this.lock.leave(1);
    }
    if (this.me >= 1) {
      this.lock.timing = this.pace.timing;
      const { game, seats, options } = g.setup!;
      this.ahead = new Foresight(this.lock, new World(game, seats, { ...options, seed: world.seed }), (ev, w) => g.happened(ev, w));
    }
    this.wentAway = [...this.away];
    const { lock } = this, { recording } = g;
    lock.onPause = () => {
      if (!lock.paused) { this.wentAway = [...this.away]; this.resumed = false; g.sidePage = null; } // (a guest may have it open already as their own pause arrives)
      g.pauseChoice = 0; g.holdSound(); g.render();
    };
    lock.onTick = (t, ...keys) => {
      if (!lock.still) recording?.add(keys);
      if (this.me !== 0 || !this.watcherCount) return;
      if (!this.feed.length) this.feedStart = t;
      this.feed.push(...keys);
    };
    if (this.me === 0) {
      this.feed = [];
      if (this.melee) this.melee.begin(lock);
      else {
        this.broadcast(this.matchMessage());
        if (this.covered) this.broadcast({ type: 'absent', absent: false, covered: true });
      }
    }
    this.pace.newFight();
    this.resumed = false;
    g.beginPlaying();
    if (!back && isPlayer(this.me) && (!this.inMelee || this.me === 0) && this.away[this.me]) { this.lock.pauseNow(); this.flushFeed(); } // it began while we were looking elsewhere
  }

  /** In a gauntlet, computers for all its ships: our page, the host's or one that plays alone, has them fly the other side's, and that of a player who is gone. */
  private pilotsFor(world: World, { start: { seats } }: CoopRun): AIPilot[] {
    const rng = makeRng(world.seed); // (of their own: the world's is the same on every screen, and no computer flies on the others)
    return world.ships.map((s, i) => Object.assign(new AIPilot(world, s, seats[i].skill), { rng }));
  }

  /** To the other player, if they are there to play with (one who is on their way back gets the whole match: sendGame). */
  private tellOther(msg: NetMessage): void { if (!this.absence && !this.closed) this.link.send(msg); }

  /** Whether the match is paused, as this screen shows it: a guest's own pause is seen at once. */
  get paused(): boolean { return !!this.lock && (this.ahead ?? this.lock).paused; }
  /** And who paused it: 0 host, 1 guest, -1 nobody. */
  get pausedBy(): number { return this.lock ? (this.ahead ?? this.lock).pausedBy : -1; }

  /** Online: either set of keys flies your ship. */
  localInput(): Input {
    const keys = this.game.keys;
    const a = keys.player(0), b = keys.player(1);
    const both = { thrust: a.thrust || b.thrust, left: a.left || b.left, right: a.right || b.right, primary: a.primary || b.primary, secondary: a.secondary || b.secondary };
    // The touch stick drives player 0's slot (Game.touchPlayer) but steers our own ship.
    if (this.watching) return both; // a spectator's input goes nowhere
    return this.game.humanInput(0, both, this.flies, this.lock?.queuedTurns(this.ahead?.tick) ?? 0);
  }

  /** Say on screen how long it is until the match moves. */
  private showCountdown(): void {
    const { goesAt, tick, paused } = this.ahead ?? this.lock!;
    if (!paused) this.game.goesOnIn((goesAt - tick) * this.lock!.world.dt);
  }

  /** Run the match for one frame: as many ticks as both players' inputs allow. */
  step(lock: Lockstep, dt: number): void {
    const g = this.game, world = g.world!, { pace } = this;
    if (this.awaited) { // the match waits for the guest, wherever it stands
      pace.standStill(dt, g.config.net.waitingNoticeSeconds);
      this.played = 0;
      return;
    }
    const missed = pace.begin(dt, world.dt, this.me, this.tuning().delayWindowSeconds);
    let steps = 0, waiting = false;
    if (this.me >= 1) this.tuneDelay(lock);
    // A guest or spectator plays the ticks the host tells it of in real time, but catches up faster when it falls
    // behind (arriving mid-match, or a hiccup on the way): it keeps no more than the input delay in hand.
    const behind = () => lock.backlog > 2 * lock.delayTicks;
    const from = lock.tick;
    const played = this.playable(() => this.work.run(() => {
      this.ahead?.check(() => this.work.check()); // (what we know of the ticks to come may tell already)
      while ((pace.due(world.dt) || behind()) && steps < 30) {
        pace.beforeTick(world.dt);
        if (!lock.advance(this.localInput())) { waiting = true; break; }
        pace.afterTick(world.dt);
        steps++;
        this.work.check();
      }
      // The guest's own clock goes on while the host's word is late, and its keys with it, or the host would hear of none pressed meanwhile.
      if (waiting && this.me >= 1) for (let i = 1; i * world.dt <= g.acc; i++) lock.scheduleNext(this.localInput(), lock.tick + i);
      this.ahead?.step(dt + missed, () => this.work.check());
      if (this.ahead) world.drainEvents(); // (shown in the world that we draw)
    }));
    if (!played) return;
    this.showCountdown();
    pace.end(dt, world.dt, lock.tick - from, lock.backlog, waiting);
    lock.flush();
    this.flushFeed();
    this.played = this.ahead ? this.ahead.played : steps * world.dt;
    const long = this.longStalled;
    pace.stood(waiting && !steps, dt);
    if (!long && this.longStalled && this.mayCarryOn) g.dialogGrace = DIALOG_GRACE_SECONDS; // (it is offered unasked)
    this.melee?.waited(pace.stalled);
    // (What is missing of a melee's last ticks is not sent again once the host has begun another.)
    if (this.inMelee && this.final && pace.stalled > 1) { this.playable(() => this.reachFinal(true)); return; }
    pace.showWait(dt, g.config.net.waitingNoticeSeconds);
    // Time that stands still is left out of the match stats (Game.frame).
    if (!lock.still) g.matchStats?.net?.frame(dt * 1000, this.played * 1000, waiting, lock.delayTicks * world.dt * 1000, lock);
    if (!this.inParts) {
      // Duel: the host says how it ended. The others' worlds could be a hair off (a drift in the
      // last second, too late for a resync), and would show another winner or never end at all.
      if (this.me !== 0) { this.playable(() => this.reachFinal()); return; }
      if (!world.over) return;
      const over: NetMessage = { type: 'over', n: lock.tick, s: saveWorld(world) };
      if (!this.melee) this.link.send(over);
      this.flushFeed(); // spectators play every tick up to the end first
      if (this.melee) this.melee.send(over); else this.broadcast(over);
      g.current!.fightOver(resultOf(world)); // (which also counts how a goal or a mission ended)
      this.melee?.ended();
      return;
    }
    if (!world.over) return;
    // Gauntlet: the host says how the fight ended (the guest's world could be a hair off).
    if (this.me === 0 && !this.duelSent) {
      this.duelSent = true;
      const r = resultOf(world);
      const duel: NetMessage = { type: 'duel', k: this.results.length, crew: r.crew, ...(r.failed && { failed: true }) };
      this.tellOther(duel);
      this.flushFeed();
      this.broadcast(duel);
      this.duelOver(r);
    }
  }

  /** The other player's choice came in: a tab out of sight says so if it made them ready, or takes that back. */
  noteReady(wasReady: boolean | undefined): void {
    const { ready } = this.game.picks[1 - this.me];
    if (ready && !wasReady) this.game.notify(this.otherIs === 'partner' ? 'Your partner is ready' : 'Opponent is ready');
    else if (wasReady && !ready) this.game.notify(this.cameUnseen ? this.joinedNews : null);
  }

  /** Guest or spectator, matches of one fight: the host's match ended at tick n with world s. */
  hostEnded({ n, s }: Extract<Received, { type: 'over' }>): void {
    if (!this.lock || this.game.state !== 'playing' || !isInt(n) || n < 0 || !s || typeof s !== 'object') return;
    this.final = { n, s };
    this.reachFinal();
  }

  /**
   * The other player sent something from the picker or the result screen. If we are the guest and have
   * the host's ending but still lack its last keys, show the ending without them: once back at the
   * picker, the host no longer sends them again, and we could never play to the end.
   * False if that ending could not be loaded, so we have left the game.
   */
  hostMovedOn(): boolean {
    this.reachFinal(true);
    return !this.gone;
  }

  /** Guest or spectator: once this screen has played up to the host's last tick (or `now`, wherever it is), show the host's ending. */
  reachFinal(now = false): void {
    const g = this.game, f = this.final;
    if (!f || !this.lock || (!now && this.lock.tick < f.n)) return;
    this.final = null;
    try {
      g.recording?.hostEnding(f.s as Parameters<typeof loadWorld>[1]);
      loadWorld(g.world!, f.s as Parameters<typeof loadWorld>[1]);
    } catch (err) {
      console.error(err);
      this.reportBadWorld(err, 'load-ending');
      g.leaveOnline({ reason: 'Could not load the end of the match from the host.', ...this.mayReturn });
      return;
    }
    g.showResult();
    if (this.nextView) this.showMelee(this.nextView);
  }

  duelOver(result: DuelResult): void {
    this.results.push(result);
    this.lock = null; // this duel's lockstep is done; ships drift until the next one
    const { recording, world } = this.game;
    // Our copy may have gone another way since worlds were last compared, or not have got to the end.
    if (recording && resultOf(world!).crew.join() !== result.crew.join()) recording.spoilt = true;
    this.game.current!.fightOver(result);
  }

  // ------------------------------------------------------------ between two fights of a gauntlet

  /** We settle on one of our offers or on a way, or take that back by picking it again. */
  choose(index: number): void {
    const { me } = this, run = this.game.coop.run!;
    if ((this.gone && !this.alone) || this.watching || !run.settle(me, run.picked[me] === index ? null : index)) return;
    this.tellOther(this.choiceOf(me));
    if (me === 0) this.sayChoice(me);
    if (this.covered && run.ways.length) { this.coverPick(); this.game.render(); return; }
    this.game.render();
    this.maybeNextFight();
  }

  private choiceOf(who: number): NetMessage { return { type: 'choose', who, k: this.taken.length, pick: this.game.coop.run!.picked[who] }; }

  /** Host: tell the spectators what a player has settled on. */
  private sayChoice(who: number): void { this.broadcast(this.choiceOf(who)); }

  /** Host, or whoever plays alone: once both have settled, it goes on on every screen. */
  private maybeNextFight(): void {
    const run = this.game.coop.run!, [a, b] = run.picked;
    if ((this.me !== 0 && !this.alone) || this.awaited || a === null || b === null) return;
    const message: NetMessage = { type: 'fight', k: this.taken.length, picks: [a, b] };
    this.tellOther(message);
    this.playable(() => this.nextFight(run));
  }

  /** Each gets what they have settled on, and on it goes: to more to pick, or to the next fight. */
  private nextFight(run: CoopRun): void {
    const k = this.taken.length, picks = run.take()!;
    this.taken.push(picks);
    this.game.coop.save(run); // with what was picked, in case the run is left before the next win
    if (!run.choosing) { this.beginFight(); return; }
    if (this.me === 0) this.broadcast({ type: 'fight', k, picks }); // (as a fight begins, the spectators get the whole match: beginLockstep)
    this.game.coop.choice.fill(0);
    this.game.render();
    this.coverPick();
  }
}

/** The most that each ship in this run's next fight can have left of its crew, whichever of its side's it is by then. */
function limitsOf({ start: { seats, teamFleets } }: CoopRun): { crewMax: number }[] {
  return seats.map(({ ship, side }) => {
    const flown = side && teamFleets ? teamFleets[side] : [ship];
    return { crewMax: Math.max(...flown.map((s) => s.crewMax ?? s.crew)) };
  });
}

/** Has both players of this run settle on what another browser named, if there is such to pick. */
const takesOffers = (run: CoopRun, picks: unknown): boolean =>
  Array.isArray(picks) && picks.length === 2 && picks.every(isInt) && picks.every((index, i) => index >= 0 && index < run.choices(i)) && picks.every((index, i) => run.settle(i, index));

/** Whom a match is between, for its running score (GameMode.contenders), as far as every screen knows: in a melee the host tells them more surely apart. A mission has none. */
function contendersOf({ mode, ships, sides, mission }: StartInfo): string[] {
  if (mode !== 'melee') return playerIds(ships.map(() => ({ human: true })));
  return mission ? [] : sides ? [...TEAMS] : ships.map((_, i) => `seat ${i}`);
}

/** The mode to tell the other side. (connectOnline sees to it that it is one to play online.) */
const matchMode = ({ mode }: Pick<MatchFlow, 'mode'>): MatchMode => (isOnlineMode(mode) ? mode : 'duel');

/** Fingerprint of the config both sides must share. */
function configHash(config: Pick<Config, 'teams' | 'campaign' | 'missions'> & Parameters<typeof rulesHash>[0]): string {
  return hashText(JSON.stringify([rulesHash(config), config.teams, missionRules(config), goalRules(config.missions)]));
}

/** The highest number the guest takes for an input delay setting. */
const MAX_TUNING = 60_000;

/** Host: the input delay settings a start carries to the guest (StartInfo.tune), within what checkTuning takes. */
function pickTuning({ adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds }: NetConfig): DelayTuning {
  const within = (v: number) => clamp(v, 0, MAX_TUNING);
  return {
    adaptiveDelay, minInputDelayMs: within(minInputDelayMs), maxInputDelayMs: within(maxInputDelayMs),
    delayMarginMs: within(delayMarginMs), delayWindowSeconds: within(delayWindowSeconds),
  };
}

/** Guest: the host's input delay settings, checked; null if they are not sensible numbers. */
function checkTuning(t: unknown): DelayTuning | null {
  if (!t || typeof t !== 'object') return null;
  const { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds } = t as Record<string, unknown>;
  const ms = [minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds];
  if (typeof adaptiveDelay !== 'boolean' || !ms.every((v) => isNum(v) && v >= 0 && v <= MAX_TUNING)) return null;
  return { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds } as DelayTuning;
}
