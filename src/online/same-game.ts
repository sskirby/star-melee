// Whether both sides have the same game: its rules, its protocol and its release. A match starts only once they have.
//
// Config: the host's tweaks are the session's. Whoever's config differs gets them on arrival ('tweaks'), and everyone gets them again
// whenever the host saves new ones in the picker. Each side says which config it plays with ('hello', again after loading the host's),
// and the host starts a match, or shows one to a spectator, only once theirs is the host's.
//
// Releases: two copies of the game from before and after an update don't play each other, and the older side is offered a reload
// (versionsDiffer). A host's reload would lose the room, which lives with the page: the page that comes back opens it again with the same
// code (Game.pageClosing, OnlineLobby.host), and the others try to join until it is there (waitForHost). Only a guest who comes back to a
// match with a newer copy plays it to its end, if protocol and config are the same, as a reload of the host's would lose it: the host's
// snapshots put right whatever goes differently. Whoever is ready for another match is told then.

import { type Release, otherRelease } from '../browser/release.ts';
import { loadConfig } from '../config/config.ts';
import { migrateTweaks } from '../config/migrations.ts';
import { checkTweakFiles, tweakedReadJson } from '../config/tweaks.ts';
import { type Ruleset, fingerprintOf, rulesetOf, sameRules } from '../match/ruleset.ts';
import { isInt, isNum } from '../maths/util.ts';
import { clearReady } from '../melee/player-pick.ts';
import { JoinError } from './net.ts';
import { reportJoinFailure } from './online-lobby.ts';
import type { OnlineSession } from './online.ts';
import type { OnlineGame } from './online-game.ts';
import { type Came, PROTOCOL_VERSION } from './protocol.ts';
import { asReported, countEvent } from '../telemetry/telemetry.ts';

/** The first protocol version whose host opens its room again when it reloads. */
const REOPENS_SINCE = 44;

/** Whose copy of the game is older, as the log of an online game says it (versionsDiffer). */
const COPY_NOTED = { older: 'own-copy-older', newer: 'own-copy-newer', version: 'unclear' } as const;

/** How our copy of the game compares with the other side's: 'version' if it isn't known which is older. */
type OurCopy = keyof typeof COPY_NOTED;

/** Whether everyone plays the same game. `OnlineSession.sameGame`. */
export class SameGame {
  private readonly session: OnlineSession;
  /** The release the other player named, if it isn't ours: one of us came back to the match with another copy of the game. */
  mixed: unknown = null;
  /** Guest and spectators: playing with the host's config (theirs matched, or its tweaks are loaded). */
  settled = false;
  /** Guest and spectators: the number the tweaks last loaded came with, for our hello. */
  private tweaksLoaded = 0;

  constructor(session: OnlineSession) {
    this.session = session;
  }

  private get game(): OnlineGame {
    return this.session.game;
  }

  /** The fingerprint of what we play by: everyone in the room must come to the same. */
  get fingerprint(): string {
    return fingerprintOf(this.session.ruleset);
  }

  /** The other side plays by our rules, as far as we have heard. A match starts only once the guest does. */
  get otherHasOurRules(): boolean {
    return this.session.other.playsBy(this.session.ruleset);
  }

  /** Tell the other side which version and config we play with. */
  sayHello(): void {
    this.session.link.send({
      type: 'hello',
      v: PROTOCOL_VERSION,
      release: this.game.release,
      config: this.fingerprint,
      n: this.tweaksLoaded,
      ...this.roomId,
    });
  }

  /** Host: what the reports call our room, for the others' hello. */
  get roomId(): { room?: string } {
    const { room } = this.game.onlineLog;
    return this.session.isHost && room ? { room } : {};
  }

  /** The other side says with which version and config it plays. Once that is ours, they can play with us. */
  helloCame(msg: Came<'hello'>): void {
    const { session } = this,
      g = this.game;
    session.other.helloCame(msg);
    if (!session.isHost) g.onlineLog.isIn(msg.room);
    if (msg.v !== PROTOCOL_VERSION) {
      this.versionsDiffer(PROTOCOL_VERSION, msg.v, msg.release, isNum(msg.v) && msg.v >= REOPENS_SINCE);
      return;
    }
    if (otherRelease(g.release, msg.release)) {
      if (!this.mixed && !session.awaitsMatch && session.lostGuest !== 'back') {
        this.releasesDiffer(msg.release);
        return;
      }
      this.mixed = msg.release;
    } else this.mixed = null; // (they may be back once more, with a copy like ours)
    if (!this.otherHasOurRules) {
      // Different config: the host sends its tweaks and the guest plays with them for this session.
      // (A guest that has just loaded tweaks we have changed since was sent the newer ones as we saved them.)
      if (session.isHost) session.other.sendNewTweaks(session.ruleset);
      return;
    }
    this.settled = true;
    if (session.asWatcher) session.link.send({ type: 'watch' });
    // Host: our pick again. The guest checked the one before by the config it had then, which may
    // not know our ship or may cost our team differently.
    if (session.melee) session.melee.arrived(session.link);
    else if (session.isHost && session.betweenMatches) session.sendPick();
    if (session.lostGuest === 'back') session.guestSeat.sendGame();
  }

  /**
   * Host: we saved new tweaks in the picker (Game.applyTweaks). Nobody is ready for a match under
   * rules they haven't seen: the guest and spectators get the tweaks, and the guest's next "ready"
   * counts once it says it plays with them.
   */
  rulesetChanged(): void {
    const { session } = this,
      g = this.game;
    if (!session.isHost || g.online !== session) return;
    const before = session.ruleset;
    session.ruleset = g.ruleset; // (whoever comes from now on gets its files, also if the fingerprint is the same)
    if (sameRules(before, session.ruleset)) return;
    clearReady(g.picks);
    session.other.sendNewTweaks(session.ruleset);
    session.sendPick();
    for (const sp of session.spectators.list) {
      sp.ready = false; // until they say they have them, as when they arrived
      sp.sendNewTweaks(session.ruleset);
    }
    session.spectators.sendWatchers();
  }

  /** Guest or spectator: the host's tweaks, which it changes only in the picker. (A spectator behind it is there too by now: HostsPicker.showPending, in OnlineSession.take.) */
  tweaksCame(msg: Came<'tweaks'>): void {
    const { session } = this;
    if (session.isHost || !session.betweenMatches) session.outOfTurn(msg);
    else this.useHostTweaks(msg);
  }

  /**
   * Guest or spectator: load the game with the host's tweaks (on top of the game's own files) and play
   * with that, on joining or whenever the host changes them. Then say so, and go to the picker.
   */
  useHostTweaks({ files: sent, configVersion, config, n: number }: Came<'tweaks'>): void {
    const changed = this.settled, // the host changed them after we joined
      ruleset = this.loadTweaks(sent, configVersion),
      isTheirs = !!ruleset && fingerprintOf(ruleset) === config;
    this.tweaksLoaded = isInt(number) ? number : 0;
    if (this.mixed && !isTheirs)
      this.endMixed(); // that is why
    else if (!ruleset) this.leaveOverTweaks('tweaks');
    else if (isTheirs) this.playWith(ruleset, { changed });
    else this.leaveOverTweaks('config');
  }

  /** Guest or spectator: the game's own files with these tweaks of the host's on top, or null if they can't be used. */
  private loadTweaks(sent: unknown, configVersion: unknown): Ruleset | null {
    const g = this.game;
    try {
      // Treat the host's tweaks like an imported file: checked shape, then loaded through the
      // same checks as any config (loadConfig). They are only kept in memory, never saved.
      const checked = checkTweakFiles(sent);
      // A host on an older build may send tweaks in an older format: update them the same way saved ones are.
      const { files, newer, older } = migrateTweaks(checked, configVersion);
      if (newer) throw new Error('tweaks from a newer build');
      if (older) throw new Error('tweaks of no version, or too old a one');
      const readJson = tweakedReadJson(g.readJson, files);
      // Sound and connection settings stay our own (Ruleset), whatever the host has.
      const { sound, net } = g.config,
        own: Record<string, unknown> = { 'config/sound.json': sound, 'config/net.json': net };
      return rulesetOf(
        loadConfig((path) => own[path] ?? readJson(path)),
        files,
        'host',
      );
    } catch (err) {
      console.error(asReported(err)); // (Sentry keeps what the console says, to send with a report)
      return null;
    }
  }

  /** Guest or spectator: we can't play by the host's rules, as its tweaks can't be used, or something else in our config files differs. */
  private leaveOverTweaks(why: 'tweaks' | 'config'): void {
    const { session } = this,
      them = session.watching ? 'the host' : session.theirSide,
      reason =
        why === 'tweaks'
          ? `The host's config tweaks could not be used, so you left their game.`
          : `You and ${them} are running different versions of the game (or of its config files). Reload the page to join again. If that doesn't help, the host has to reload it too, and host again.`;
    reportJoinFailure(session.role, new JoinError('hello', why, reason));
    session.note('connecting-failed', { reason: `hello-${why}` });
    this.game.goingOnline.leave({ reason, reload: why === 'config', ...session.mayReturn });
  }

  /** Guest or spectator: switch to what the host plays by, and say so. `changed`: we were already playing with an earlier one. */
  playWith(ruleset: Ruleset, { changed }: { changed: boolean }): void {
    const { session } = this,
      g = this.game;
    g.useRuleset(ruleset);
    session.ruleset = ruleset;
    this.settled = true;
    this.sayHello(); // before our pick (showMenu), so the host counts it
    g.showMenu();
    if (session.isOver) return; // its demo fight could not be played, so we left
    if (session.asWatcher) session.link.send({ type: 'watch' });
    if (changed) g.toast('The host changed the config tweaks.');
  }

  /**
   * The other side runs another version of the game: one of us loaded the page before the
   * site was updated. Say whose copy is older, by these two numbers of ours and theirs (protocol
   * versions, or when the releases were built), offer the older side a reload, and leave. A fight or its result stays on screen.
   * A reload leads an older guest back into the room; an older host's opens it again (unless it can't yet: `reopens`), and the others wait for that.
   */
  private versionsDiffer(ours: number, theirs: unknown, release: unknown, reopens = true): void {
    const { session } = this,
      ourCopy = compareCopies(ours, theirs),
      reason = this.versionAdvice(ourCopy, reopens);
    session.note('versions-differ', { reason: COPY_NOTED[ourCopy], release });
    if (this.mixed)
      countEvent(`online/outdated/${session.role}`); // (they did play)
    else reportJoinFailure(session.role, new JoinError('hello', ourCopy, reason));
    this.leaveOverVersions(ourCopy, reason, reopens);
  }

  /** What to do about two versions of the game, in words. */
  private versionAdvice(ourCopy: OurCopy, reopens: boolean): string {
    const { session } = this,
      host = session.isHost,
      them = session.watching || (session.inMelee && !host) ? 'the host' : session.theirSide;
    if (ourCopy === 'version')
      return `You and ${them} are running different versions of the game. Both reload the page, then host and join again.`;
    if (ourCopy === 'older')
      return `Your copy of the game is older than ${them}'s. Reload the page for the latest version, ${host ? 'which opens your room again with the same code.' : 'then join again.'}`;
    if (host)
      return `Your ${session.otherIs}'s copy of the game is older than yours. Ask them to reload the page and join again.`;
    const rejoin = session.watching ? ', then join again' : '',
      then = reopens ? rejoin : ' and host again';
    return `The host's copy of the game is older than yours. Ask them to reload the page${then}.`;
  }

  private leaveOverVersions(ourCopy: OurCopy, reason: string, reopens: boolean): void {
    const { session } = this;
    if (session.isHost && ourCopy === 'newer') session.loseGuestForGood(reason);
    // (Only a guest waits for the host's reload: nobody asks a host for one because of a spectator.)
    else if (ourCopy === 'newer')
      session.endHere(
        reason,
        reopens ? { ...session.mayReturn, ...(!session.watching && { rejoin: session.code }) } : {},
      );
    else if (session.isHost && ourCopy === 'older') {
      for (const sp of session.spectators.list) sp.ch.send({ type: 'bye', outdated: true }); // so they wait too
      session.endHere(reason, {
        reload: true,
        reopen: { code: session.code, ...(session.link.token && { token: session.link.token }) },
      });
    } else session.endHere(reason, { ...session.mayReturn, reload: true });
  }

  /** The same, for releases that differ (Release). */
  releasesDiffer(theirs: unknown): void {
    this.versionsDiffer(this.game.release.at, (theirs as Partial<Release>).at, theirs);
  }

  /** With two releases in the room, this is as far as we can play together: tell the other side so, and this player. */
  endMixed(): void {
    this.session.link.send({ type: 'bye', outdated: true });
    this.releasesDiffer(this.mixed);
  }
}

/** How our copy of the game compares with theirs, by when each was released or by its protocol version: the higher number is the newer. */
function compareCopies(ours: number, theirs: unknown): OurCopy {
  if (!isNum(theirs) || theirs === ours) return 'version';
  return theirs > ours ? 'older' : 'newer';
}
