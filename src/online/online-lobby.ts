// The Play online dialog (OnlineLobby): hosting a room, joining one by its code or an invite link, joining it again by itself when
// the connection or the host's page was lost, and what the player reads meanwhile. Once two browsers are connected it hands over
// to `GoingOnline.connect` (src/match/going-online.ts), which begins an OnlineSession (src/online/online.ts). The connection itself: src/online/net.ts.

import { NetLink, JoinError, joinError, playersCanMend, normalizeCode, linkCode, type JoinStage } from './net.ts';
import { type BrokerState, DIALOG_GRACE_SECONDS } from '../match/online-room.ts';
import { countEvent, reportError, reportPlayerProblem } from '../telemetry/telemetry.ts';
import { seatToken, rememberSeat, type RoomToReopen } from '../match/choices.ts';
import { roleOf } from './online-log.ts';
import type { OnlineGame } from './online-game.ts';
import { HOST, PLAYER_2, type PlayerNumber, SPECTATOR } from '../config/players.ts';

/** What the dialog says while each step of hosting or joining is under way. */
const STAGE_TEXT: Partial<Record<JoinStage, string>> = {
  library: 'Loading online play...',
  server: 'Contacting the matchmaking server...',
  connect: 'Connecting to the host...',
  answer: 'Connected. Waiting for the host to answer...',
};
/** What GoatCounter knows each of them by. */
const ROLES_COUNTED = { host: 'host', guest: 'join', spectator: 'watch' };
/** In a gauntlet they fly on the same side. */
export const otherIs = ({ mode }: OnlineGame): 'partner' | 'opponent' => (mode === 'gauntlet' ? 'partner' : 'opponent');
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
const RELOAD_WAIT_SECONDS = 300,
  RELOAD_RETRY_MS = 2000,
  RELOAD_TRY_SECONDS = 8;
const NOT_RELOADED = "Could not get back into the host's room. Ask them for a new code.";
/** ...and a guest who can decide meanwhile to play on alone. */
const TRYING = 'Trying to get back to them...';
const NO_CODE = 'Type the room code your friend sees.';

/** A join that is tried again until it works (or `until`, by performance.now()): in which room, how often (ms), and what the dialog says meanwhile. */
interface Return {
  code: string;
  until: number;
  every: number;
  why: string;
  /** Whether we wait for a host who reloads, rather than go back to a match we were lost from. */
  reload: boolean;
  /** Their page has closed, for good for all we know. */
  closed?: boolean;
  /** The most seconds each step of a try may take. */
  trySeconds: number;
}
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

/** Tell Sentry of an online failure of this kind: in its logs if players can mend it, or else as an error. */
export function reportOnline(err: Error, kind: string, where: Record<string, string>): void {
  const report = playersCanMend(kind, where.stage) ? reportPlayerProblem : reportError;
  report(err, { where: 'online', ...where, kind });
}

/** Tell the reports how hosting or joining failed (never the room code): Sentry (reportOnline), and a count in GoatCounter. */
export function reportJoinFailure(role: 'host' | 'join' | 'watch', e: JoinError): void {
  reportOnline(e, e.kind, { role, stage: e.stage });
  countEvent(`online/failed/${role}/${e.stage}/${e.kind}`);
}

/** The host / join dialog: a room code to share, or one to type. */
export class OnlineLobby {
  game: OnlineGame;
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

  constructor(game: OnlineGame) {
    this.game = game;
  }

  /** Host: our room that nobody has joined yet. */
  get openRoom(): RoomToReopen | null {
    return this.pending && this.role === 'host' && this.code ? { code: this.code } : null;
  }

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
    Object.assign(this, {
      code: null,
      link: '',
      joinCode: code,
      linked: normalizeCode(code),
      status: '',
      error: false,
      roomToReopen,
      again: null,
    });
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
    const code = (this.joinCode = normalizeCode(this.joinCode)),
      want = this.game.config.net.roomCodeLength;
    const { back } = this,
      waits = !!back?.reload,
      keeps = waits || !!(this.roomToReopen ?? this.again);
    const wrong = (why: string) => this.setStatus(waits ? `${why} ${back.why}` : why, { isError: true });
    if (waits && code === normalizeCode(back.code)) {
      this.setStatus(back.why);
      void this.join(code, back);
      return;
    }
    if (!code && keeps) {
      wrong(NO_CODE);
      return;
    }
    if (!code || code.length === want || code === this.linked) {
      this.game.render();
      void this.join(code);
      return;
    }
    if (!keeps && this.back) this.givesUp();
    if (!keeps) this.cancel(false); // whatever was still connecting would write over this
    wrong(`A room code has ${want} characters.`);
  }

  setStatus(text: string, { isError = false }: { isError?: boolean } = {}): void {
    Object.assign(this, { status: text, error: isError });
    this.game.render();
  }

  /** Open a room: a new one, or the one from before a reload `again`, for whoever waits for it (waitForHost). */
  async host(again: RoomToReopen | null = this.again): Promise<void> {
    if (this.role === 'join') this.givesUp();
    forgetInvite();
    const link = this.newLink('host');
    this.again = again;
    this.game.onlineLog.opens(again?.id);
    this.game.render();
    try {
      const code = await link.host(() => {
        const { online } = this.game;
        if (online?.link === link && online.lostGuest) online.guestBack();
        else if (this.pending === link) this.connected(link, HOST, code); // (not if the host closed the room as they came in)
      }, again ?? undefined);
      if (this.pending !== link) return;
      this.again = null;
      this.showCode(code);
      if (!again) this.newRoomOpened();
      else if (code === again.code) this.sameRoomOpened(link, again);
      else this.otherRoomOpened();
    } catch (err) {
      this.failed(link, err);
    }
  }

  private newRoomOpened(): void {
    this.game.onlineLog.note('host', 'room-opened', { reason: 'new' });
    this.setStatus(waiting(this.game));
    countEvent('online/hosting');
  }

  /** The room from before a reload is open again, with the match that was played in it if there was one. */
  private sameRoomOpened(link: NetLink, again: RoomToReopen): void {
    this.game.onlineLog.note('host', 'room-opened', { reason: 'after-reload' });
    if (this.game.goingOnline.reopen(link, again)) {
      Object.assign(this, { pending: null, stage: null });
      countEvent('online/reopened/match');
      return;
    }
    this.setStatus(
      again.token
        ? `Your room is open again, with the same code. Waiting for your ${otherIs(this.game)} to come back...`
        : waiting(this.game),
    );
    countEvent('online/reopened');
  }

  /** ...or another instead, as its code could not be had. */
  private otherRoomOpened(): void {
    this.game.onlineLog.opens();
    this.game.onlineLog.note('host', 'room-opened', { reason: 'after-reload-new-code' });
    this.setStatus('Your old room code could not be had again, so send your friend this one.', { isError: true });
    countEvent('online/reopened');
  }

  /** The room code to share, and its invite link. */
  showCode(code: string): void {
    const url = new URL(location.href);
    url.search = `?join=${code}`;
    url.hash = '';
    Object.assign(this, { code, link: url.href });
  }

  /** Host, with the last fight still on screen: whether someone else can come. */
  get roomNote(): string {
    return this.serverLost ? SERVER_LOST : 'Your room is still open.';
  }

  /** Host: the other player is lost for good (`reason` says how) but the room is still open: the dialog, once it comes up, waits for the next with the same code. */
  reopen(link: NetLink, code: string, reason: string, broker: BrokerState): void {
    Object.assign(this, { pending: link, role: 'host', stage: null, serverLost: broker === 'lost' });
    this.showCode(code);
    if (broker === 'lost') this.setStatus(`${reason} ${SERVER_LOST}`, { isError: true });
    else this.setStatus(`${reason} Your room is still open: waiting for someone to join with the same code...`);
  }

  /** We play in this room, and asked for our seat with this token: a reloaded page gets it back. */
  seated(code: string, token: string): void {
    rememberSeat(code, token);
    rememberInvite(code);
  }

  /** Guest: we were lost from a match in this room. Try to get back into it, for as long as the host keeps our seat. */
  comeBack(code: string, seconds = this.game.config.net.rejoinSeconds): void {
    this.game.goingOnline.dialogGrace = DIALOG_GRACE_SECONDS; // it comes up unasked, so an Esc now is meant for the fight
    this.show(code);
    this.tryToReturn(code, seconds);
  }

  /** ...without the dialog, for one who still looks at the fight or its result, and may play on alone meanwhile (returnNote says how it goes). `closed`: the host's page has closed. */
  comeBackBehind(code: string, { closed = false, seconds = RELOAD_WAIT_SECONDS } = {}): void {
    this.reset(code);
    if (closed) this.waitFor(code, TRYING, seconds, { closed: true });
    else this.tryToReturn(code, seconds);
    this.game.render();
  }

  private tryToReturn(code: string, seconds: number): void {
    void this.join(code, {
      code,
      until: performance.now() + seconds * 1000,
      every: RETRY_MS,
      why: COMING_BACK,
      reload: false,
      trySeconds: Infinity,
    });
  }

  /** How that goes. */
  get returnNote(): string {
    return this.back ? TRYING : this.status;
  }

  /** Guest or spectator: the host has to reload (`reason`), which opens this room again. Join it once it is there. */
  waitForHost(code: string, reason: string): void {
    this.game.goingOnline.dialogGrace = DIALOG_GRACE_SECONDS;
    this.show(code);
    this.waitFor(code, `${reason} You will rejoin automatically.`, RELOAD_WAIT_SECONDS);
  }

  /** ...or their page has closed (`reason`), and may only be reloading. */
  waitForReload(code: string, reason: string): void {
    this.game.goingOnline.dialogGrace = DIALOG_GRACE_SECONDS;
    this.show(code);
    this.waitFor(
      code,
      `${reason} If that was a reload, you will rejoin automatically.`,
      this.game.config.net.rejoinSeconds,
      { closed: true },
    );
  }

  private waitFor(code: string, why: string, seconds: number, { closed = false }: { closed?: boolean } = {}): void {
    this.back = {
      code,
      until: performance.now() + seconds * 1000,
      every: RELOAD_RETRY_MS,
      why,
      reload: true,
      closed,
      trySeconds: RELOAD_TRY_SECONDS,
    };
    this.setStatus(why);
    this.retry(this.back); // (not at once: their page may still be saying goodbye)
  }

  /** Host: this page has to be reloaded (`why`), which opens the room again. */
  askReload(room: RoomToReopen, why: string): void {
    this.game.goingOnline.dialogGrace = DIALOG_GRACE_SECONDS;
    this.show('', room);
    this.setStatus(why, { isError: true });
    this.game.notify('Reload to play');
  }

  /** Try this join again in a moment. */
  retry(back: Return): void {
    this.retryTimer = setTimeout(() => void this.join(back.code, back), back.every);
  }

  async join(raw: string, back: OnlineLobby['back'] = null): Promise<void> {
    const returns = !!this.back && normalizeCode(raw) === normalizeCode(this.back.code); // (also if they pressed Join themselves meanwhile)
    if (this.back && !returns) this.givesUp();
    if (normalizeCode(raw) !== normalizeCode(invitedTo())) forgetInvite(); // another room than the link's
    const link = this.newLink('join');
    this.back = back;
    if (!back && !returns) this.game.onlineLog.setsOut();
    if (back)
      link.net = { ...link.net, connectTimeoutSeconds: Math.min(link.net.connectTimeoutSeconds, back.trySeconds) };
    try {
      const { code, role } = await link.join(
        raw,
        seatToken(normalizeCode(raw)),
        !!back && normalizeCode(raw) === this.watched,
      );
      if (this.pending !== link) return;
      if (role === 'play') this.seated(code, link.token);
      else rememberInvite(code);
      this.connected(link, role === 'watch' ? SPECTATOR : PLAYER_2, code);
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
    if (gaveUp) this.givesUp();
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

  /** What a player who tries to get back into this room was there, for the usage service. */
  private wasThere(code: string): 'spectator' | 'guest' {
    return normalizeCode(code) === this.watched ? 'spectator' : 'guest';
  }

  /** Tell the usage service that the player gives up what is under way here, if anything is. `how`: if not by leaving. */
  givesUp(how?: string): void {
    const { back, pending, role, game, code } = this,
      stage = role === 'host' && code ? 'waiting' : this.stage;
    if (back) game.onlineLog.note(this.wasThere(back.code), 'not-back', { reason: how ?? 'given-up' });
    else if (pending && stage && game.online?.link !== pending)
      game.onlineLog.note(role === 'host' ? 'host' : 'guest', 'connecting-given-up', { reason: how ?? stage });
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
      this.setStatus(
        `Still trying to reach the host. Some networks block direct connections; this gives up after ${this.game.config.net.connectTimeoutSeconds} seconds.`,
      );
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
    if (state === 'lost') this.setStatus(SERVER_LOST, { isError: true });
    else if (state === 'back') this.setStatus(waiting(this.game));
    else
      this.failed(
        link,
        new JoinError(
          'server',
          'lost',
          'Lost touch with the matchmaking server, so your room code stopped working. Check your internet connection, then host again.',
        ),
      );
  }

  /**
   * Host: someone tried to take the seat, but their connection never opened. We keep waiting. Only
   * counted, not reported as an error: from here a network that blocks it looks the same as a
   * joiner who gave up (their own report says which).
   */
  knockFailed(link: NetLink, err: JoinError): void {
    if (this.pending !== link) return;
    countEvent(`online/knock-failed/${err.kind}`);
    this.game.onlineLog.note('host', 'knock-failed', { reason: err.kind });
    this.setStatus(
      'Someone tried to join, but their connection never opened: they may have given up, or their network blocks direct connections ' +
        '(another network, such as a phone hotspot, can help). Still waiting for your ' +
        otherIs(this.game) +
        '...',
      { isError: true },
    );
  }

  connected(link: NetLink, me: PlayerNumber, code: string): void {
    clearTimeout(this.slowTimer);
    const back = !!this.back || link.back; // (the page before this one may have had the seat)
    Object.assign(this, { pending: null, stage: null, back: null });
    countEvent(`online/connected/${ROLES_COUNTED[roleOf(me)]}`);
    this.game.onlineLog.note(roleOf(me), 'joined', { reason: back ? 'came-back' : 'new' });
    this.game.goingOnline.connect(link, me, code);
  }

  failed(link: NetLink, err: unknown): void {
    if (this.pending !== link) return;
    console.error(err);
    const e = joinError(this.stage ?? 'library', err);
    clearTimeout(this.slowTimer);
    const { back } = this,
      final = FINAL_KINDS.includes(e.kind);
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
    else if (this.game.goingOnline.stranded) this.game.goingOnline.roomLost('Your room code has stopped working.');
    else this.game.goingOnline.leave({ quiet: true });
    if (e.kind === 'peer-unavailable') forgetInvite(); // the only failure that says the room is gone
    if (back && !final) {
      if (back.reload) this.hostStayedAway(back);
      else this.notBack(back, e);
      return;
    }
    if (e.kind !== 'empty-code') {
      reportJoinFailure(this.role, e);
      this.game.onlineLog.note(this.role === 'host' ? 'host' : 'guest', 'connecting-failed', {
        reason: `${e.stage}-${e.kind}`,
      });
    }
    this.setStatus(e.message, { isError: true });
  }

  /** The host's page was to open the room again, and has not. */
  private hostStayedAway({ code, closed }: Return): void {
    countEvent(closed ? 'online/host-closed' : 'online/not-reloaded');
    this.game.onlineLog.note(this.wasThere(code), 'not-back', {
      reason: closed ? 'host-page-closed' : 'host-not-reloaded',
    });
    this.setStatus(NOT_RELOADED, { isError: true });
  }

  /** We were lost from a match, and could not get back into it in time. */
  private notBack({ code }: Return, e: JoinError): void {
    countEvent('online/not-back/join'); // no fault of the join: the host is gone, or out of reach
    this.game.onlineLog.note(this.wasThere(code), 'not-back', { reason: e.kind });
    this.setStatus(`${NOT_BACK} ${e.kind === 'peer-unavailable' ? "The host's game is gone." : e.message}`, {
      isError: true,
    });
  }
}

const waiting = (game: OnlineGame): string => `Waiting for your ${otherIs(game)} to join...`;

/** We play in this room: a reload leads back to it, also if its code was typed. */
function rememberInvite(code: string): void {
  if (normalizeCode(invitedTo()) === code) return;
  const url = new URL(location.href);
  url.searchParams.set('join', code);
  history.replaceState(history.state, '', url.href);
}
