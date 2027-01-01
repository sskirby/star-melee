// The campaign's side of the matches: the map between two battles, with what the player looks at and does there, and the battles
// themselves, where the ark can be called, a way out opens, and a player takes over a ship of the crew's. How a campaign goes is
// in src/campaign/campaign.ts, what the map says in src/campaign/campaign-words.ts, and its screens are in src/campaign/ui/campaign-ui.tsx.

import {
  type ArkHelp,
  avengesNow,
  canHelp,
  crewCallsFor,
  hasHelp,
  hasTurnable,
  HELP_KINDS,
  nextInReserve,
  type HelpKind,
  withoutCall,
} from '../../fight-setup/ark-help.ts';
import { Campaign, type FleetShip, type Outcome } from '../../campaign/campaign.ts';
import { foeName, howItWent } from '../../campaign/campaign-battle.ts';
import type { DominionNews } from '../../campaign/dominion.ts';
import {
  actionsAt,
  alarmNews,
  END_TURN,
  hasWorkLeft,
  mayEndTurn,
  type MapAction,
  TAKE_BACK,
} from '../../campaign/campaign-words.ts';
import {
  isOpen,
  NO_RECORD,
  startOf,
  StartsStore,
  withCampaign,
  type StartsRecord,
} from '../../campaign/campaign-starts.ts';
import { pickShip, shipPick } from '../../campaign/factions.ts';
import { resultCue } from '../../sim/fight-cues.ts';
import { sameHex, type Hex } from '../../maths/hex.ts';
import type { HeldAction } from '../match-flow.ts';
import { NO_NAMES } from '../../settings/player-name.ts';
import { both, nothing } from '../../campaign/quests.ts';
import { leftBy, type LastArk } from '../../campaign/last-ark.ts';
import {
  canPickMod,
  canRaise,
  levelOf,
  modChoices,
  pickMod,
  raiseMod,
  skipMods,
  takeOutMod,
} from '../../campaign/ark-mods.ts';
import { captainOf, tradeShip } from '../../campaign/rival.ts';
import { CampaignStore } from '../../campaign/saved-campaign.ts';
import { isGuest, type Seat } from '../../sim/world/seats.ts';
import { placesInTeam } from '../../sim/world/sides.ts';
import type { World } from '../../sim/world/world.ts';
import { shipsToCome } from '../../sim/world/fleets.ts';
import { canLeave } from '../../sim/gates/way-out.ts';
import { countEvent } from '../../telemetry/telemetry.ts';
import type { CampaignStart, ShipConfig, Skill } from '../../config/types.ts';
import { clamp } from '../../maths/util.ts';
import { GameMode } from './mode.ts';
import { newSeed } from '../../maths/chance.ts';
import { campaignRules, FIRST_START, startsOf } from '../../config/campaign-rules.ts';

/** How long after a player's ship was lost they are given one of the crew's, in seconds: long enough to see it blow up. */
const TAKE_OVER_SECONDS = 1.5;
/** How long the crew flies on after that at most, for a ship that is in danger all that time. */
const MOST_DANGER_SECONDS = 6;
/** How long into the fight the screen still says that the player flies it. */
const SAID_SECONDS = 1;

const alarmOf = ({ state: { alarm, turn } }: Campaign) => ({ alarm, turn });
const isBuild = (action: HeldAction): action is `build ${string}` => action.startsWith('build ');
const modToTakeOut = (action: HeldAction): string | null =>
  action.startsWith('take out ') ? action.slice('take out '.length) : null;
/** What the map says of a mod that has come up to this level. */
const upTo = (name: string, level: number): string =>
  level > 1 ? `${name}: level ${level} now.` : `The ark has this now: ${name}.`;
const shipToBuild = (action: `build ${string}`): string => action.slice('build '.length);

/** A player who lost their ship, `from`, gets one that the crew flies, `seat`: from when in the fight, and once they fly it, until when the screen says so. */
export interface TakeOver {
  player: number;
  from: number;
  seat: number;
  since: number;
  until: number | null;
}

/** The keys that may pick what the ark does (CampaignMode.helpKey). */
const THREES = [
  [1, 2, 3],
  [4, 5, 6],
  [7, 8, 9],
].map((three) => three.map((n) => `Digit${n}`));

export class CampaignMode extends GameMode {
  readonly id = 'campaign';
  /** The campaign being played: its map is on screen (MatchFlow.choosing), or a battle of it or that one's result. */
  run: Campaign | null = null;
  /** The campaign to go on with, played or not: the one this browser keeps. */
  kept: Campaign | null = null;
  /** There is one, but it doesn't fit the ships and rules in use, so it can't be played for now. */
  unfit = false;
  /** What a lost campaign that these rules don't allow any more still leaves for the next one. */
  private lost: LastArk | undefined;
  private readonly store = new CampaignStore();
  /** Which ways to set off the player has unlocked, and what they have done for the others. */
  record: StartsRecord = NO_RECORD;
  private readonly startsStore = new StartsStore();
  /** The start (id) that the player picked for the next campaign: until then, that of the last one. */
  private pickedStart: string | null = null;
  /** The same for how hard it is. */
  private pickedDifficulty: Skill | null = null;
  /** The fewest turns in which the player had won from the start and on the difficulty of the campaign that is over, before it: 0 if that wasn't kept. Undefined if they hadn't, or it doesn't count. */
  fewestBefore: number | undefined;
  /** The starts that the last thing the player did has unlocked, and all (ids) that were since they last set off. */
  unlockedNow: CampaignStart[] = [];
  freshStarts: string[] = [];
  /** What came of the last thing the player did in it, until they do something else. */
  news: Outcome | DominionNews | null = null;
  /** What that did to the alarm, in words. */
  alarmedNow = '';
  /** The ark's crew flies the battles, and the player only watches. */
  crewFlies = false;
  /** A second player at this keyboard flies along in the campaign's battles, unless the crew flies: the fleet's second ship. */
  wingman = false;
  /** Who is taking over a ship of the crew's in this battle, or has just done so. */
  takeOvers: TakeOver[] = [];
  /** Who a campaign's battle is with. */
  foes = '';
  /** The ark's help in the battle that is on: it can be called, the player is choosing what for, or it has been. Null if it isn't there. */
  help: 'ready' | 'asked' | 'used' | null = null;
  override readonly keysFirst = true;

  /** (Nothing to pick.) */
  override columnKeys(): boolean {
    return false;
  }

  // (What the map's panel shows.)
  /** The hex the player looks at on the map. Null: the ark's. */
  mapCursor: Hex | null = null;
  /** The list in the map's panel: the ships that can be built, what makes the ark better, the perks of a new ace, or the ships that a faction shares. */
  list: 'ships' | 'ark' | 'ace' | 'pick' | 'market' | 'rival' | null = null;
  /** The blueprint (ship id) that the player wants from the market's table, while they pick one to give. */
  wanted: string | null = null;
  /** The player is picking a way to send a probe. */
  probing = false;
  /** What a blueprint has just got, for a screen reader. */
  improvedNow = '';
  /** An ace who waited got the ship that has just been built, while the list of ships is open. */
  boardedNow: Outcome | null = null;
  /** The list of improvements to choose from is open, with this one (id) picked: '' for none yet. Null if it is closed. */
  improving: string | null = null;

  // ---------------------------------------------------------------- a campaign

  /** Find the campaign that this browser keeps, under the rules in use now. */
  read(): void {
    const { campaign, unfit, leaves, tweaked } = this.store.load(this.game.config);
    this.kept = campaign;
    this.unfit = unfit;
    this.lost = campaign || (tweaked && this.game.fightTweaked !== 'yes') ? undefined : leaves;
    this.record = this.startsStore.load();
  }

  /** To the map: of the campaign under way, or of a new one if there is none. If the player has not seen the ways to set off since the last one, or there is a new one, first to the menu, to pick. */
  start(seed?: number): void {
    const toGoOn = this.kept && !this.kept.state.over;
    this.read(); // (it may have gone on in another tab, or be over there)
    const over = !this.kept || this.kept.state.over,
      unlocked = !!this.kept?.state.over && this.count(this.kept);
    if (
      this.unfit /* which the menu says */ ||
      (over && (this.game.state === 'over' || toGoOn || unlocked)) /* and hasn't picked yet */
    ) {
      if (this.game.state !== 'menu') this.game.showMenu();
      else this.game.render();
      return;
    }
    if (over) this.startNew(seed);
    else this.showMap(this.kept!);
  }

  /** How the next campaign sets off. */
  get from(): CampaignStart {
    const open = startsOf(this.game.config.campaign).filter((s) => isOpen(this.record, s)),
      last = this.pickedStart ?? this.kept?.state.start ?? FIRST_START;
    return open.find((s) => s.id === last) ?? open[0];
  }
  pickStart(id: string): void {
    this.pickedStart = id;
    this.game.render();
  }

  /** How hard the next campaign is. */
  get difficulty(): Skill {
    return this.pickedDifficulty ?? this.kept?.state.difficulty ?? 'normal';
  }
  pickDifficulty(difficulty: Skill): void {
    this.pickedDifficulty = difficulty;
    this.game.render();
  }

  /** The player has picked something that only this page knows: another way to set off next time, or that the ark's crew flies the battles. */
  get holdsUnsaved(): boolean {
    const { start = FIRST_START, difficulty = 'normal' } = this.kept?.state ?? {};
    return this.crewFlies || (this.pickedStart ?? start) !== start || this.difficulty !== difficulty;
  }

  /** Keep the campaign as it is now, and what the player has unlocked by it. */
  private keep(campaign: Campaign): void {
    if (this.game.fightTweaked === 'yes') campaign.state.tweaked = true;
    this.store.save(campaign);
    // (What the player does after a lost battle may be taken back with it. It counts once it can't be.)
    if (campaign.state.over || !campaign.canTakeBack) this.count(campaign);
  }

  /** Does what the player did in this campaign count for the starts? Not if it has or had tweaked rules or ships, which could make that as easy as you like. */
  private counts({ state }: Campaign): boolean {
    return !state.tweaked && this.game.fightTweaked !== 'yes';
  }

  /** Count it, if it does. Returns whether it unlocks any. */
  private count(campaign: Campaign): boolean {
    if (!this.counts(campaign)) return false;
    const was = this.startsStore.load() /* (another tab may have added to it) */,
      now = withCampaign(was, campaign);
    this.record = now;
    if (JSON.stringify(now) !== JSON.stringify(was)) this.startsStore.save(now);
    const fresh = startsOf(campaign.rules).filter((s) => !isOpen(was, s) && isOpen(now, s));
    this.unlockedNow = [...this.unlockedNow, ...fresh];
    this.freshStarts = [...this.freshStarts, ...fresh.map((s) => s.id)];
    for (const { id } of fresh) countEvent(`campaign/unlocked/${id}`);
    return fresh.length > 0;
  }

  /** The player gives up the campaign that is kept, to pick how to set off on another. */
  private giveUp(): void {
    this.pickedStart ??= this.kept?.state.start ?? null;
    this.pickedDifficulty ??= this.difficulty;
    if (this.kept) this.count(this.kept); // (one from an earlier release may not have been)
    this.kept = null;
    this.unfit = false;
    this.store.clear();
    this.game.render();
  }

  /** What the campaign that is kept leaves for the next one to find, if it was lost. Nothing from tweaked rules or ships, which could make that anything, unless they are still in use. */
  get leaves(): LastArk | undefined {
    if (!this.kept) return this.lost;
    const { state, rules, ships } = this.kept;
    return !state.tweaked || this.game.fightTweaked === 'yes' ? leftBy(state, rules, ships) : undefined;
  }

  /** Begin a campaign, in place of any other. */
  startNew(seed = newSeed()): void {
    countEvent('campaign/start');
    const { game } = this,
      { ships, gauntlet } = game.config;
    game.mode = 'campaign';
    const { from, difficulty } = this;
    if (game.fightTweaked === 'no') countEvent(`campaign/from/${from.id}`);
    countEvent(`campaign/on/${difficulty}`);
    this.kept = Campaign.start(
      campaignRules(game.config),
      ships,
      seed,
      gauntlet.upgrades,
      from,
      this.leaves,
      difficulty,
    );
    this.pickedStart = this.pickedDifficulty = null;
    this.unlockedNow = [];
    this.freshStarts = [];
    this.unfit = false;
    this.keep(this.kept);
    this.news = this.kept.state.lastArk ? { ...nothing(), wreckAhead: true } : null;
    this.alarmedNow = '';
    this.showMap(this.kept);
  }

  private showMap(campaign: Campaign): void {
    const { game } = this;
    game.enter(this);
    this.run = campaign;
    this.wingman ||= campaign.pilots === 2; // (as it was when the page was last open)
    this.seatPilots();
    game.fightNames = NO_NAMES;
    game.fightCrowd = null;
    game.state = 'between';
    this.mapCursor = null;
    this.probing = false;
    this.improvedNow = '';
    this.list = campaign.newAce ? 'ace' : modChoices(campaign).length && !campaign.state.battle ? 'ark' : null;
    this.improving = campaign.choices.length && !campaign.battle ? '' : null;
    game.setOverlay('campaign');
  }

  clear(): void {
    this.run = this.help = null;
    this.takeOvers = [];
  }

  /**
   * The player does something on the map: `what` is any of the campaign's own methods (src/campaign/campaign.ts), such as
   * `(c) => c.move(hex)`. If a battle comes of it, that comes up at once, and `crewFlies` says who flies it.
   */
  onMap(what: (campaign: Campaign) => unknown, crewFlies = this.crewFlies): void {
    const { game, run: campaign } = this,
      at = campaign?.state.ark;
    this.improvedNow = this.alarmedNow = '';
    if (this.list !== 'ark') this.unlockedNow = []; // (while the player raises one mod after the other, it stays)
    this.wanted = null;
    this.probing = false;
    game.hold = null; // what it was held for may be different now
    if (!campaign || !game.choosing) return;
    const before = alarmOf(campaign),
      said = this.news,
      came = what(campaign);
    this.alarmedNow ||= alarmNews(campaign, before);
    if (campaign.state.ark !== at || campaign.state.battle) this.mapCursor = null; // on to where the ark is now, or who caught it
    const news = came && typeof came === 'object' ? (came as Outcome | DominionNews) : null;
    this.boardedNow = campaign.battle ? null : campaign.board(); // (the ends of a battle and a turn do that themselves)
    this.news = this.boardedNow ? both(news && 'caught' in news ? null : news, this.boardedNow) : news;
    if (news && news !== said && 'mods' in news && news.mods && !campaign.battle) {
      this.list = 'ark';
      this.mapCursor = null;
    }
    this.keep(campaign);
    if (
      campaign.battle &&
      !(
        this.news &&
        ('caught' in this.news || this.news.met)
      ) /* the player sees first who has caught the ark, or whom it ran into */
    )
      this.startBattle(crewFlies);
    else if (campaign.state.over) this.overWithout(campaign);
    else game.render();
  }

  /** The same for the buttons of the fleet. What the map says above them stays, so that they don't move away from under the finger. */
  onFleet(what: (campaign: Campaign) => unknown): void {
    const { improvedNow, unlockedNow, news, alarmedNow } = this;
    this.onMap((c) => {
      what(c);
      this.improvedNow = improvedNow;
      this.unlockedNow = unlockedNow;
      this.alarmedNow = alarmedNow;
      return news;
    });
  }

  /** The hex that the map's panel is about. */
  get cursor(): Hex {
    return this.mapCursor ?? this.run!.state.ark;
  }

  pointAt(h: Hex): void {
    this.mapCursor = h;
    this.list = null;
    this.improving = null;
    this.game.render();
  }

  /** Have the player pick a way for a probe, or not after all. */
  aimProbe(on: boolean): void {
    this.probing = on;
    if (on && sameHex(this.cursor, this.run!.state.ark))
      this.mapCursor = this.run!.probeWay(0)[0] ?? this.run!.probeWay(3)[0]; // (one it can go to)
    this.game.render();
  }

  showList(list: typeof this.list): void {
    this.wanted = this.boardedNow = null;
    this.list = list;
    this.game.render();
  }

  /** Open the list of improvements to choose from, with this one picked ('' for none yet), or close it (null). */
  showImprovements(picked: string | null): void {
    this.improving = picked;
    this.game.render();
  }

  /** Give this ship's blueprint the improvement that is picked, and go on to the next choice if there is one. */
  improve(ship: string): void {
    const { run: campaign, improving } = this;
    if (!campaign || !improving || !campaign.canImprove(ship, improving)) return;
    const name = (one: { name: string } | undefined) => one?.name ?? '';
    const news = `The ${name(this.game.shipById(ship))} has ${name(campaign.choices.find((i) => i.id === improving))} now.`;
    this.onMap((c) => {
      this.improvedNow = news;
      c.improve(ship, improving);
      this.improving = c.choices.length ? '' : null;
    });
  }

  /** Do something with a mod (id) of the ark's, and say so. */
  private onMod(id: string, what: (c: Campaign) => unknown, said: (name: string, level: number) => string): void {
    const { name } = this.run!.rules.arkMods.list.find((m) => m.id === id)!;
    this.onMap((c) => {
      const came = what(c);
      this.improvedNow = said(name, levelOf(c, id));
      return came;
    });
  }
  /** Pick one of the mods on offer for the ark. */
  pickMod(id: string): void {
    if (this.run && canPickMod(this.run, id)) this.onMod(id, (c) => pickMod(c, id), upTo);
  }
  /** Take a little metal in place of any of them. */
  skipMods(): void {
    this.onMap(skipMods);
  }
  /** Raise a mod of the ark's by a level. */
  raiseMod(id: string): void {
    if (this.run && canRaise(this.run, id)) this.onMod(id, (c) => raiseMod(c, id), upTo);
  }

  /** Give the new ace this perk (id), and go on to the next ace if there is one. */
  choosePerk(perk: string): void {
    const { ship, perks } = this.run?.newAce ?? {},
      one = perks?.find((p) => p.id === perk);
    if (!ship || !one) return;
    this.onMap((c) => {
      c.choosePerk(perk);
      this.improvedNow = `${ship.name} has ${one.name} now.`;
      this.list = c.newAce ? 'ace' : null;
    });
  }

  /** Take this ship (id) from the faction that shares one, and go on to the next choice if there is one. */
  pickShip(id: string): void {
    const pick = this.run && shipPick(this.run);
    if (!pick?.ships.some((s) => s.id === id)) return;
    this.onMap((c) => {
      const came = pickShip(c, id);
      this.list = shipPick(c) ? 'pick' : null;
      return came;
    });
  }

  /** Pick a blueprint on the market's table (ship id), to choose which of the ark's goes for it, or none (null). */
  wantPlans(id: string | null): void {
    this.wanted = id;
    this.game.render();
  }

  /** Give the captain that the ark has met this ship of the fleet for theirs. */
  tradeShip(ship: FleetShip): void {
    this.onMap((c) => {
      this.list = null;
      return tradeShip(c, ship);
    });
  }

  /** Do what a button of the map does. */
  doOnMap(a: MapAction): void {
    if (a.opens)
      this.showList(a.opens); // (which leaves what the map says as it is)
    else if (a.id === TAKE_BACK.id) this.takeBack();
    else this.onMap(a.run);
  }

  /** Go back to the battle that was just lost, from the map or its result, or from the menu if the campaign was lost with it, and fly it again. */
  takeBack(): void {
    const { run } = this;
    if (!run) this.read(); // (another may have begun in another tab)
    const campaign = run ?? this.kept;
    if (!campaign || (!run && !campaign.state.over) || !campaign.takeBack()) {
      this.game.render();
      return;
    }
    countEvent('campaign/taken-back');
    this.keep(campaign);
    this.showMap(campaign);
    this.startBattle();
  }

  /** On the campaign's map: either player's keys move the cursor, Space does the first thing there is to do there, and Enter ends the turn: apart, so that nobody ends one by mistake. While the ark could still move, or do something where it is, Enter has to be held. */
  choosingKeys(): void {
    const { game } = this,
      { keys } = game,
      campaign = this.run!;
    const act = keys.consumeForScreen('Space'),
      end = keys.consumeEnter(); // first, as in Game.pauseKeys
    const listed = this.list || this.improving !== null /* which have buttons of their own */,
      { width, height } = campaign.rules.map;
    let { row, col } = this.cursor;
    for (const k of game.steering) {
      if (keys.consumeRepeating(k.left)) col--;
      if (keys.consumeRepeating(k.right)) col++;
      if (keys.consumeRepeating(k.thrust)) row--;
      if (k.down && keys.consumeRepeating(k.down)) row++;
    }
    const to = { row: clamp(row, 0, height - 1), col: clamp(col, 0, width - 1) };
    if (!sameHex(to, this.cursor)) this.pointAt(to);
    else if (!listed && act) {
      const [first] = actionsAt(campaign, this.cursor, this.probing);
      if (first) this.doOnMap(first);
    } else if (end && this.mayHold('endTurn')) game.hold = { action: 'endTurn', by: 'Enter', seconds: 0 };
    else if (!listed && !this.probing && end && mayEndTurn(campaign)) this.onMap(END_TURN.run);
  }

  /** Esc closes what is open on the map, or else leaves for the menu: nothing is lost, as the campaign is kept. */
  back(): boolean {
    if (this.list) this.showList(null);
    else if (this.probing) this.aimProbe(false);
    else if (this.improving !== null) this.showImprovements(null);
    else this.game.showMenu();
    return true;
  }

  mayHold(action: HeldAction): boolean {
    const { game, run, list } = this;
    const mod = modToTakeOut(action);
    if (mod !== null) return game.choosing && list === 'ark' && !!run?.canDoQuests && levelOf(run, mod) > 0;
    if (isBuild(action)) return game.choosing && list === 'ships' && !!run?.canBuild(shipToBuild(action));
    switch (action) {
      case 'newCampaign':
        return game.overlay === 'menu';
      case 'retreat':
        return this.mayRetreat;
      case 'endTurn':
        return (
          game.choosing &&
          !game.sidePage &&
          !list &&
          this.improving === null &&
          !this.probing &&
          !!run &&
          hasWorkLeft(run)
        );
      default:
        return false;
    }
  }

  held(action: HeldAction): void {
    const mod = modToTakeOut(action);
    if (mod !== null)
      this.onMod(
        mod,
        (c) => takeOutMod(c, mod),
        (name) => `The ark has this no more: ${name}.`,
      );
    else if (isBuild(action))
      this.onMap((c) => {
        if (c.build(shipToBuild(action))) this.game.shipBuilt();
      });
    else if (action === 'newCampaign') this.giveUp();
    else if (action === 'retreat') this.retreat();
    else if (action === 'endTurn') this.onMap(END_TURN.run);
  }

  // ---------------------------------------------------------------- a battle

  /** Who flies the battles to come: one player, two at this keyboard, or the ark's crew. */
  setWhoFlies(who: 'one' | 'two' | 'crew'): void {
    this.crewFlies = who === 'crew';
    this.wingman = who === 'two';
    this.seatPilots();
    if (this.run) this.keep(this.run);
    this.game.render();
  }

  /** Two fly the campaign's battles. (Not by touch alone, as in the other modes.) */
  get twoFly(): boolean {
    return this.wingman && !this.crewFlies && !this.game.touchOnly;
  }

  /** Two players have a ship each in the battles to come, with one launch bay too. */
  private seatPilots(): void {
    if (this.run) this.run.pilots = this.twoFly ? 2 : 1;
  }

  /** Fly the battle that is on, or watch the crew fly it. One that was left half way begins again. */
  startBattle(crewFlies = this.crewFlies): void {
    const { game, run: campaign } = this;
    if (!campaign?.state.battle || !game.choosing) return;
    this.crewFlies = crewFlies;
    this.seatPilots();
    const battle = campaign.battle!;
    const { seats, seed, ...start } = battle,
      places = placesInTeam(seats.map((s) => s.side));
    const isHuman = (side: number, i: number) => !crewFlies && (!i || (i === 1 && !side && this.twoFly));
    this.news = null;
    const { here } = campaign,
      name = foeName(campaign),
      foe = name === true ? 'Dominion' : name,
      alone = name !== true && seats.filter((s) => s.side).length === 1;
    this.foes = here && captainOf(campaign, here)?.name === name ? foe : `The ${foe}`; // (a captain goes by a name of their own)
    const nameOf = ({ side, joins, turncoat }: Seat, i: number) =>
      side
        ? alone
          ? foe
          : `${foe} ${places[i] + 1}`
        : joins
          ? 'Rebel'
          : turncoat
            ? 'Turncoat'
            : isHuman(0, i)
              ? ''
              : `Wing ${places[i] + 1}`;
    this.help = start.help ? 'ready' : null;
    this.left = start.help ?? null;
    this.avenged = 0;
    this.takeOvers = [];
    game.newWorld(
      seats.map((seat, i) => ({ ...seat, human: isHuman(seat.side, i), name: nameOf(seat, i) })),
      seed,
      { ...start, defenses: false },
    ); // (its worlds have platforms of a side of their own)
    game.trackMatch(); // (which counts who flies in it)
    game.fightCrowd = seats.map(({ side, skill }, i) => ({
      ...game.firstChoice(1),
      side,
      human: isHuman(side, i),
      skill,
      team: start.teamFleets[side].map((s) => s.id),
      filter: '',
    }));
    game.beginPlaying();
  }

  /** Is the ark there to be called, by a player who flies and still has a ship in the battle or to come? Not if all it could do is to send a ship of the reserve, or have an enemy come over, and there is none. */
  get mayAskArk(): boolean {
    return (
      this.game.state === 'playing' &&
      !this.crewFlies &&
      !(this.game.startsIn > 0) &&
      (this.help === 'ready' || this.help === 'asked') &&
      this.game.world?.endTimer === null &&
      HELP_KINDS.some(
        (kind) =>
          hasHelp(this.left!, kind) &&
          (kind === 'reserve'
            ? !!nextInReserve(this.game.world!)
            : kind !== 'turncoat' || hasTurnable(this.game.world!)),
      )
    );
  }

  /** Call the ark in a battle that the player flies: show what it can do, or put that away again. The fight goes on. */
  askArk(): void {
    if (!this.mayAskArk) return;
    this.help = this.help === 'asked' ? 'ready' : 'asked';
    this.game.render();
  }

  /** The ark does this for the ships that are fighting, as often in a battle as it can be called. */
  callArk(kind: HelpKind): void {
    if (this.game.state !== 'playing' || this.game.startsIn > 0 || !this.left || !hasHelp(this.left, kind)) return;
    const here = this.game.playersHere(),
      theirs =
        here.find((i) => this.game.world!.ships[i].alive) ??
        this.takeOvers[0]?.seat ??
        (here.length ? this.nextShip(this.game.world!, 0) : undefined); // (or the one that they are about to fly)
    if (!this.game.recording?.call(kind, theirs)) return;
    this.left = withoutCall(this.left, kind);
    this.help = HELP_KINDS.some((one) => hasHelp(this.left!, one)) ? 'ready' : 'used';
    this.game.render();
  }

  /** Can the player's ships still leave the battle that is on? Also while the crew flies them. */
  get mayRetreat(): boolean {
    return (
      !!this.run &&
      this.game.state === 'playing' &&
      !(this.game.startsIn > 0) &&
      !!this.game.world &&
      canLeave(this.game.world, 0)
    );
  }

  /** Call for a way out of the battle: a gate opens some way off, and the player's ships that reach it get away. */
  retreat(): void {
    if (!this.mayRetreat || !this.game.recording?.callWayOut()) return;
    countEvent('campaign/retreat');
    this.game.render();
  }

  /**
   * In a battle of the campaign that people fly: a player who lost their ship, with none in reserve for them, takes over one that the crew flies, the
   * one with the most people left. The screen says so at once, but the crew flies on until the ship is out of danger. Then the fight
   * stands still for a countdown, as after a pause, for the player to find the ship.
   */
  private seeToTakeOvers(world: World): void {
    const { ships, time } = world,
      had = this.takeOvers;
    const without = (i: number) => {
      const s = ships[i];
      return !s.alive && !s.left && !shipsToCome(world, s);
    };
    this.takeOvers = had.filter((t) =>
      t.until === null ? world.endTimer === null && ships[t.seat].alive && without(t.from) : time < t.until,
    );
    if (world.endTimer === null) {
      const waiting = this.game
        .playersHere()
        .filter(
          (i) => without(i) && ships[i].lostFor >= TAKE_OVER_SECONDS && !this.takeOvers.some((t) => t.from === i),
        );
      for (const from of waiting) {
        const seat = this.nextShip(world, ships[from].side);
        if (seat === undefined) break;
        this.takeOvers = [
          ...this.takeOvers,
          { player: this.game.playerAt(from), from, seat, since: time, until: null },
        ];
        this.game.pointOut();
      }
      const due = this.takeOvers.filter((t) => t.until === null && this.mayHandOver(t, time));
      if (due.length) {
        this.takeOvers = this.takeOvers.map((t) => (due.includes(t) ? this.handOver(t, world) : t));
        this.game.countIn();
        this.game.holdSound();
      }
    }
    if (had.length !== this.takeOvers.length || had.some((t, i) => t !== this.takeOvers[i])) this.game.render();
  }

  /** The ship that a player of this side would take over now: the one of the crew's with the most people. */
  private nextShip({ ships, seats }: World, side: number): number | undefined {
    const crews = ships.flatMap((s, i) =>
      s.alive &&
      s.side === side &&
      'ai' in this.game.controllers[i] &&
      !isGuest(seats[i]) &&
      !this.takeOvers.some((t) => t.seat === i)
        ? [i]
        : [],
    );
    return crews.sort((a, b) => ships[b].crew - ships[a].crew)[0];
  }

  private mayHandOver({ seat, since }: TakeOver, time: number): boolean {
    const c = this.game.controllers[seat];
    return time - since >= MOST_DANGER_SECONDS || !('ai' in c && c.ai.inDanger);
  }

  /** The player flies that ship from the next step on. */
  private handOver(t: TakeOver, world: World): TakeOver {
    const { game } = this;
    game.recording!.handOver(t.seat);
    game.changeHands({
      controllers: game.controllers.map((c, i) =>
        i === t.from ? { target: true } : i === t.seat ? { human: t.player } : c,
      ),
      fightNames: game.fightNames.map((name, i) =>
        i === t.from ? `Wing ${placesInTeam(world.sides)[i] + 1}` : i === t.seat ? '' : name,
      ),
      fightCrowd: game.fightCrowd!.map((p, i) => (i === t.from || i === t.seat ? { ...p, human: i === t.seat } : p)),
    });
    return { ...t, until: world.time + SAID_SECONDS };
  }

  beforeStep(world: World): void {
    if (this.left && avengesNow(world, this.game.setup!.help!, this.avenged) && this.game.recording?.call('volley'))
      this.avenged++;
    if (!this.crewFlies) {
      this.seeToTakeOvers(world);
      return;
    }
    const kind = this.help === 'ready' && crewCallsFor(world, this.left!); // (before the pilots look, as in a replay)
    if (kind) this.callArk(kind);
  }

  people(): number {
    return this.game.playersHere().length;
  }
  override upgradesOf(seat: number, ship: string): readonly string[] {
    const { sides, seats } = this.game.world!;
    return sides[seat] || seats[seat].turncoat ? [] : (this.run!.state.improved?.[ship] ?? []);
  }

  fightOver(): void {
    const campaign = this.run!,
      [first, theirs] = campaign.state.fleet;
    const before = alarmOf(campaign);
    this.news = campaign.settle(...howItWent(this.game.world!));
    this.alarmedNow = alarmNews(campaign, before);
    // (Player 1 lost theirs: player 2 keeps their own all the same. One that waits for the next round of a quest isn't lost.)
    if (this.twoFly && theirs && campaign.state.fleet[0] === theirs && !campaign.allShips.includes(first))
      campaign.assign(theirs, 1);
    this.fewestBefore = !this.counts(campaign)
      ? undefined
      : this.startsStore.load().wins[startOf(campaign.rules, campaign.state.start).id]?.[
          campaign.state.difficulty ?? 'normal'
        ];
    this.keep(campaign);
    if (campaign.state.over) countEvent(`campaign/${campaign.state.over}`);
    this.game.showResult();
  }

  /** It ended without a battle: the flagship caught the ark, and there was no ship left to meet it. */
  private overWithout({ state }: Campaign): void {
    const { game } = this;
    countEvent(`campaign/${state.over}`);
    game.state = 'over';
    game.world = game.recording = game.resultWorld = null; // (there is no fight to look at)
    game.clearFight();
    game.fightNames = NO_NAMES;
    game.setOverlay('over');
    game.playResult(resultCue([1], [0]));
  }

  winners(): number[] {
    const { over } = this.run!.state,
      { world } = this.game;
    if (over) return [over === 'won' ? 0 : 1];
    return world?.ward && !world.held ? [-1] : (world?.winners() ?? []); // (a ship lost to the rocks is no draw, though nobody else was there)
  }

  shipsToStart(): ShipConfig[] {
    return this.kept?.wing ?? [];
  }
  shipsToCome(): ShipConfig[] {
    return this.shipsToStart();
  }

  // ---------------------------------------------------------------- the keys of a battle

  /** The key that calls the ark in a battle of the campaign: none if a player flies with it, or it does something else. */
  get arkKey(): string | undefined {
    const { ark, pause, mute, mode } = this.game.config.controls;
    return [pause, mute, mode].includes(ark) ? undefined : this.game.unlessFlown(ark);
  }
  /** The key that is held to call for a way out of a battle of the campaign: none if a player flies with it, or it does something else. */
  get retreatKey(): string | undefined {
    const { ark, retreat, pause, mute, mode } = this.game.config.controls;
    return [ark, pause, mute, mode].includes(retreat) ? undefined : this.game.unlessFlown(retreat);
  }
  /** The key for what the ark can do at this place in the list, while it is up: 1, 2 and 3, or the next three if one of those does something else. If there are no such three, whichever digits are free. The fourth thing has the next free one. */
  helpKey(i: number): string | undefined {
    const { ark, retreat, pause, mute, mode } = this.game.config.controls;
    const free = (key: string) => ![ark, retreat, pause, mute, mode].includes(key) && !!this.game.unlessFlown(key);
    const digits = THREES.flat().filter(free),
      three = THREES.find((one) => one.every(free)) ?? [];
    return [...three, ...digits.filter((key) => !three.includes(key))][i];
  }

  fightKeys(): void {
    const { game } = this;
    if (this.help) this.helpKeys();
    if (!this.mayRetreat || !game.keys.consume(this.retreatKey)) return;
    if (this.help === 'asked') this.askArk(); // (the list goes, as it is in the place of the button that shows how far it is)
    game.hold = { action: 'retreat', by: 'key', seconds: 0 };
  }

  /** What the ark can still do in this battle when it is called. */
  left: ArkHelp | null = null;
  /** How many volleys it has fired by itself for ships that were lost. */
  private avenged = 0;
  /** What the buttons for the ark's help showed last. */
  private arkShown = '';
  private helpKeys(): void {
    const { world } = this.game,
      shown = [
        this.mayAskArk,
        ...HELP_KINDS.map((kind) => canHelp(world!, kind) && (kind !== 'reserve' || nextInReserve(world!)!.id)),
      ].join();
    if (shown !== this.arkShown) {
      this.arkShown = shown;
      this.game.render();
    } // (a ship of the reserve has come in, or it is decided)
    if (this.game.keys.consume(this.arkKey)) this.askArk();
    if (this.help !== 'asked') return;
    const kind = HELP_KINDS.find((one, i) => hasHelp(this.left!, one) && this.game.keys.consume(this.helpKey(i)));
    if (kind) this.callArk(kind);
  }
}
