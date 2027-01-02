// A browser in an online game, for the unit tests: the real rules of the menu, matches and online play
// (MatchFlow, src/match/match-flow.ts) without a page. Nothing is drawn or heard, nobody types, and what a player would
// be told is kept for the test to look at. The real Game's own side of online play (its keys, screens and config
// editor) is tested in integration/online/screens.*.test.ts and integration/online/tweaks.test.ts, against one of these.
import type { FromPage, SentMatch } from '../../../../src/match/match-usage.ts';
import { OnlineLog, type NotedStep } from '../../../../src/online/online-log.ts';
import { OnlineSession } from '../../../../src/online/online.ts';
import { MatchFlow, type TweakInfo } from '../../../../src/match/match-flow.ts';
import type { PlayerPick } from '../../../../src/melee/player-pick.ts';
import type { Channel, NetLink } from '../../../../src/online/net.ts';
import type { BrokerState } from '../../../../src/match/online-room.ts';
import type { SimEvent } from '../../../../src/sim/world/entities.ts';
import type { Fight } from '../../../../src/sim/fight.ts';
import type { Release } from '../../../../src/browser/release.ts';
import type { Config, Input } from '../../../../src/config/types.ts';
import type { PlayerNumber } from '../../../../src/config/players.ts';
import { GoingOnline, type Leaving } from '../../../../src/match/going-online.ts';

const NO_KEYS: Input = { thrust: false, left: false, right: false, primary: false, secondary: false };

/** Notes why an online game was left. */
class NotedGoingOnline extends GoingOnline {
  private readonly fake: FakeGame;

  constructor(game: FakeGame) {
    super(game);
    this.fake = game;
  }

  connect(link: Channel, me: PlayerNumber, code: string): void {
    this.fake.left = this.fake.awaiting = null;
    super.connect(link, me, code);
  }

  leave(how: { reason?: string; quiet?: boolean } & Leaving = {}): void {
    this.fake.left = how;
    super.leave(how);
  }
}

export class FakeGame extends MatchFlow {
  readonly goingOnline = new NotedGoingOnline(this);
  online: OnlineSession | null = null;
  readonly onlineLog = new OnlineLog((step) => {
    this.steps.push(step);
  });
  /** The release this page runs: the tests' own, unless one says otherwise before it goes online. */
  release: Release = { id: 'one', at: 1 };
  /** The room this browser went on to join by itself, if any. */
  joining: string | null = null;
  /** Host: why the room is waiting for another player, and whether they can reach it; null once one has come. */
  awaiting: { reason: string; broker: BrokerState } | null = null;
  lobby = {
    watched: '',
    open: (code?: string) => {
      this.joining = code ?? null;
    },
    seated() {},
    comeBack: (code: string) => {
      this.joining = code;
    },
    comeBackBehind: (code: string) => {
      this.joining = code;
    },
    reopen: (_link: NetLink, _code: string, reason: string, broker: BrokerState) => {
      this.awaiting = { reason, broker };
    },
    cancel() {},
    askReload() {},
    waitForHost() {},
    waitForReload: (code: string) => {
      this.joining = code;
    },
  };
  /** The keys held down here. */
  held: Input = NO_KEYS;
  keys = {
    player: (i: number): Input => (i === 0 ? this.held : NO_KEYS),
    consume: () => false,
    consumeRepeating: () => false,
    consumeEnter: () => false,
    consumeForScreen: () => false,
    clearPressed() {},
  };
  steering = [];
  /** What the last toast said. */
  toastText: string | null = null;
  /** How this browser last left an online game: what the player is told, whether they are offered a reload, and whether their invite link still leads to the game. */
  left: ({ reason?: string } & Leaving) | null = null;
  /** This browser's page is out of sight (see hide). */
  hidden = false;
  /** What the tab's title would have told a player looking elsewhere. */
  notices: string[] = [];
  /** How many matches it has counted. */
  tracked = 0;
  /** What it told the usage service, of each match. */
  usages: SentMatch[] = [];
  /** ...and of its online games. */
  steps: NotedStep[] = [];
  /** The world as each match ended, when its result came up. */
  endings: { winner: number | null; crew: number[] }[] = [];

  constructor(config: Config, tweaks?: TweakInfo) {
    super(config, tweaks);
  }

  render(): void {}
  rulesChanged(): void {}
  clearFight(): void {}
  fightReady(): void {}
  pointOut(): void {}
  happened(_ev: SimEvent, _world: Fight): void {}
  trackMatch(): void {
    this.tracked++;
  }
  endTracking(how: 'finished' | 'quit'): void {
    this.endUsage({ finished: how === 'finished' });
  }
  usageFromPage(): FromPage {
    return { changed_settings_json: {}, tweaked_field_names_json: [] };
  }
  sendUsage(match: SentMatch): void {
    this.usages.push(match);
  }
  newRoom(link: Channel, me: PlayerNumber, code: string): OnlineSession {
    return new OnlineSession(this, link, me, code);
  }
  playResult(): void {}
  acted(): void {}
  holdSound(): void {}
  silence(): void {}
  dropInvite(): void {}
  humanInput(_i: PlayerNumber, keys: Input = NO_KEYS): Input {
    return keys;
  }
  opponentJoined(): void {
    this.notify(this.online!.joinedNews);
  }
  toast(text: string): void {
    this.toastText = text;
  }
  notify(text: string | null): void {
    if (text === null) this.notices = [];
    else if (this.hidden) this.notices.push(text);
  }

  /** Random is always the last ship here. */
  randomShip(): string {
    return this.config.ships.at(-1)!.id;
  }

  /** A player changed their own pick in the picker. */
  pick(change: Partial<PlayerPick>): void {
    Object.assign(this.picks[this.online!.me], { ready: false }, change);
    this.online!.sendPick();
  }

  showResult(): void {
    super.showResult();
    this.endings.push({ winner: this.world!.winner, crew: this.world!.ships.map((s) => s.crew) });
  }

  /** The player looks elsewhere, or (`hidden` false) back at the page. */
  hide(hidden = true): void {
    this.hidden = hidden;
    this.online?.sightChanged();
  }

  /** One frame, as the real loop plays an online match. (The menu's demo stands still: nobody sees it.) */
  tick(dt: number): void {
    if (this.hidden) return; // the browser asks for no frames then
    if (this.state !== 'menu') this.advance(dt);
  }
}
