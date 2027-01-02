// The campaign's side of the matches: the map between two fights, with what the player looks at and does there, and the fights
// themselves, where the ark can be called, a way out opens, and a player takes over a ship of the crew's. How a campaign goes is
// in src/campaign/campaign.ts, what the map says in src/campaign/campaign-words.ts, and its screens are in src/campaign/ui/campaign-ui.tsx.

import { isFreeFor, keyOf } from '../../config/key-priority.ts';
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
import type { CampaignFight } from '../../campaign/campaign-fight.ts';
import { type CrewLoss, crewLosses, type FightResult, fightResultOf } from '../../campaign/fight-result.ts';
import type { DominionNews } from '../../campaign/dominion.ts';
import { alarmNews } from '../../campaign/campaign-words.ts';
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
import { act, heldAct, NOTHING, type Act, type KeyUse } from '../screen-keys.ts';
import { NO_NAMES } from '../../settings/player-name.ts';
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
import { isGuest, NO_SHIP, type ShipNumber, shipNumber, shipOf } from '../../sim/world/seats.ts';
import { OURS, placesInTeam, type Side, THEIRS } from '../../sim/world/sides.ts';
import type { World } from '../../sim/world/world.ts';
import { shipsToCome } from '../../sim/world/fleets.ts';
import { canLeave } from '../../sim/gates/way-out.ts';
import { countEvent } from '../../telemetry/telemetry.ts';
import type { CampaignStart } from '../../config/campaign-types.ts';
import type { ShipConfig, Skill } from '../../config/types.ts';
import { clamp } from '../../maths/util.ts';
import { GameMode } from './mode.ts';
import { newSeed } from '../../maths/chance.ts';
import { campaignRules, FIRST_START, startsOf } from '../../config/campaign-rules.ts';
import { PLAYER_1, PLAYER_2, type PlayerNumber } from '../../config/players.ts';
import { boardWaitingAces, choosePerk, newAce } from '../../campaign/aces.ts';
import { canImprove, idsOfImprovementsOn, improvementChoices } from '../../campaign/blueprints.ts';
import { improveBlueprint } from '../../campaign/refits.ts';
import { allShips, assignTo, buildShip, canBuild, shipsOfWing } from '../../campaign/fleet.ts';
import { probeWay } from '../../campaign/probes.ts';
import { type MapAction, TAKE_BACK, actionsAt, END_TURN, hasWorkLeft, mayEndTurn } from '../../campaign/map-actions.ts';
import { foeName } from '../../campaign/fight-cause.ts';
import { both, nothing } from '../../campaign/outcome.ts';

/** How long after a player's ship was lost they are given one of the crew's, in seconds: long enough to see it blow up. */
const TAKE_OVER_SECONDS = 1.5;
/** How long the crew flies on after that at most, for a ship that is in danger all that time. */
const MOST_DANGER_SECONDS = 6;
/** How long into the fight the screen still says that the player flies it. */
const SAID_SECONDS = 1;

/** A player who lost their ship, `from`, gets one that the crew flies, `seat`: from when in the fight, and once they fly it, until when the screen says so. */
export interface TakeOver {
  player: PlayerNumber;
  from: ShipNumber;
  seat: ShipNumber;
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
  /** The campaign being played: its map is on screen (MatchFlow.choosing), or a fight of it or that one's result. */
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
  /** What the last fight was settled by, for the headline of its result. */
  fightResult: FightResult | null = null;
  /** What the last fight cost each ship that the ark sent into it, in crew. (The ships drift on behind the result, and may lose more.) */
  crewLosses: readonly (CrewLoss | null)[] = [];
  /** What that did to the alarm, in words. */
  alarmedNow = '';
  /** The ark's crew flies the fights, and the player only watches. */
  crewFlies = false;
  /** A second player at this keyboard flies along in the campaign's fights, unless the crew flies: the fleet's second ship. */
  wingman = false;
  /** Who is taking over a ship of the crew's in this fight, or has just done so. */
  takeOvers: TakeOver[] = [];
  /** Who a campaign's fight is with. */
  foes = '';
  /** The ark's help in the fight that is on: it can be called, the player is choosing what for, or it has been. Null if it isn't there. */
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
      if (this.game.state === 'menu') this.game.render();
      else this.game.showMenu();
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

  /** The player has picked something that only this page knows: another way to set off next time, or that the ark's crew flies the fights. */
  get holdsUnsaved(): boolean {
    const { start = FIRST_START, difficulty = 'normal' } = this.kept?.state ?? {};
    return this.crewFlies || (this.pickedStart ?? start) !== start || this.difficulty !== difficulty;
  }

  /** Keep the campaign as it is now, and what the player has unlocked by it. */
  private keep(campaign: Campaign): void {
    if (this.game.fightTweaked === 'yes') campaign.state.tweaked = true;
    this.store.save(campaign);
    // (What the player does after a lost fight may be taken back with it. It counts once it can't be.)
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
    this.kept = Campaign.start(campaignRules(game.config), ships, seed, gauntlet.upgrades, {
      from,
      last: this.leaves,
      difficulty,
    });
    this.pickedStart = this.pickedDifficulty = null;
    this.unlockedNow = [];
    this.freshStarts = [];
    this.unfit = this.questWon = false;
    this.keep(this.kept);
    this.news = this.kept.state.lastArk ? { ...nothing(), wreckAhead: true } : null;
    this.alarmedNow = '';
    this.showMap(this.kept);
  }

  private showMap(campaign: Campaign): void {
    const { game } = this;
    game.enter(this);
    if (this.questWon) game.acted('questDone');
    this.questWon = false;
    this.run = campaign;
    this.wingman ||= campaign.pilots === 2; // (as it was when the page was last open)
    this.seatPilots();
    game.flyers = { ...game.flyers, names: NO_NAMES, crowd: null };
    game.state = 'between';
    this.mapCursor = null;
    this.probing = false;
    this.improvedNow = '';
    this.list = listToOpen(campaign);
    this.improving = improvementChoices(campaign).length && !campaign.fight ? '' : null;
    game.setOverlay('campaign');
  }

  clear(): void {
    this.run = this.help = null;
    this.takeOvers = [];
  }

  /**
   * The player does something on the map: `what` is anything that changes the campaign (src/campaign/), such as
   * `(c) => moveArk(c, hex)`. If a fight comes of it, that comes up at once, and `crewFlies` says who flies it.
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
      { turn, questsDone } = campaign.state,
      said = this.news,
      came = what(campaign);
    this.alarmedNow ||= alarmNews(campaign, before);
    if (campaign.state.ark !== at || campaign.state.fight) this.mapCursor = null; // on to where the ark is now, or who caught it
    const news = newsIn(came);
    this.boardedNow = campaign.fight ? null : boardWaitingAces(campaign); // (the ends of a fight and a turn do that themselves)
    this.news = this.boardedNow ? both(news && 'caught' in news ? null : news, this.boardedNow) : news;
    if (news && news !== said && 'mods' in news && news.mods && !campaign.fight) {
      this.list = 'ark';
      this.mapCursor = null;
    }
    this.keep(campaign);
    if (!campaign.state.over /* that has a sound of its own */) {
      if (campaign.state.questsDone !== questsDone) game.acted('questDone');
      else if (campaign.state.turn !== turn) game.acted('turnEnded');
      else if (campaign.state.ark !== at) game.acted('moved');
    }
    if (campaign.fight && !this.mustSeeNewsFirst) this.startFight(crewFlies);
    else if (campaign.state.over) this.overWithout(campaign);
    else game.render();
  }

  /** Has the ark been caught, or run into somebody? The player sees that on the map before the fight comes up. */
  private get mustSeeNewsFirst(): boolean {
    return !!this.news && ('caught' in this.news || !!this.news.met);
  }

  /** Buy or swap something at a market. */
  trade(what: (campaign: Campaign) => unknown): void {
    this.onMap((c) => {
      const came = what(c);
      if (came) this.game.acted('bought');
      return came;
    });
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
      this.mapCursor = probeWay(this.run!, 0)[0] ?? probeWay(this.run!, 3)[0]; // (one it can go to)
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
    if (!campaign || !improving || !canImprove(campaign, ship, improving)) return;
    const name = (one: { name: string } | undefined) => one?.name ?? '';
    const news = `The ${name(this.game.shipById(ship))} has ${name(improvementChoices(campaign).find((i) => i.id === improving))} now.`;
    this.onMap((c) => {
      this.improvedNow = news;
      if (improveBlueprint(c, ship, improving)) this.game.acted('upgraded');
      this.improving = improvementChoices(c).length ? '' : null;
    });
  }

  /** Do something with a mod (id) of the ark's, and say so. */
  private onMod(id: string, what: (c: Campaign) => unknown, said: (name: string, level: number) => string): void {
    const { name } = this.run!.rules.arkMods.list.find((m) => m.id === id)!;
    this.onMap((c) => {
      const level = levelOf(c, id),
        came = what(c);
      if (levelOf(c, id) > level) this.game.acted('upgraded');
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
    const { ship, perks } = (this.run && newAce(this.run)) ?? {},
      one = perks?.find((p) => p.id === perk);
    if (!ship || !one) return;
    this.onMap((c) => {
      choosePerk(c, perk);
      this.game.acted('upgraded');
      this.improvedNow = `${ship.name} has ${one.name} now.`;
      this.list = newAce(c) ? 'ace' : null;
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

  /** Go back to the fight that was just lost, from the map or its result, or from the menu if the campaign was lost with it, and fly it again. */
  takeBack(): void {
    const { run } = this;
    if (!run) this.read(); // (another may have begun in another tab)
    const campaign = run ?? this.kept;
    if (!campaign || (!run && !campaign.state.over) || !campaign.takeBack()) {
      this.game.render();
      return;
    }
    countEvent('campaign/taken-back');
    this.questWon = false;
    this.keep(campaign);
    this.showMap(campaign);
    this.startFight();
  }

  /** Do the first thing there is to do at the cursor. */
  readonly doFirst = act(() => {
    const [first] = actionsAt(this.run!, this.cursor, { probing: this.probing });
    if (first) this.doOnMap(first);
  });
  readonly endTurn = act(() => this.onMap(END_TURN.run));
  private readonly holdEndTurn = heldAct('endTurn');
  readonly toMenu = act(() => this.game.showMenu());
  /** Close what is open on the map. */
  readonly putAway = act(() => {
    if (this.list) this.showList(null);
    else if (this.probing) this.aimProbe(false);
    else this.showImprovements(null);
  });

  /** On the campaign's map Space does the first thing there is to do at the cursor, and Enter ends the turn: apart, so that nobody ends one by mistake. While the ark could still move, or do something where it is, Enter has to be held. Esc closes what is open, or else leaves for the menu: nothing is lost, as the campaign is kept. */
  override choosingUses(): KeyUse[] {
    const campaign = this.run!,
      { listed } = this,
      may = !listed && actionsAt(campaign, this.cursor, { probing: this.probing }).length > 0,
      ends = !listed && !this.probing && mayEndTurn(campaign);
    const endTurn = ends ? this.endTurn : NOTHING;
    return [
      { key: 'Space', act: may ? this.doFirst : NOTHING, onItsOwn: true, noButton: !may },
      {
        key: 'Enter',
        act: this.mayHold('endTurn') ? this.holdEndTurn : endTurn,
        onItsOwn: true,
        noButton: !ends,
      },
      { key: 'Escape', act: listed || this.probing ? this.putAway : this.toMenu },
    ];
  }

  /** Either player's keys move the cursor over the map. */
  override choosingKeys(): boolean {
    const to = this.cursorByKeys(this.run!.rules.map);
    if (sameHex(to, this.cursor)) return false;
    this.pointAt(to);
    return true;
  }

  /** The hex that the cursor comes to by the keys that either player has pressed. */
  private cursorByKeys({ width, height }: { width: number; height: number }): Hex {
    const { keys, steering } = this.game;
    let { row, col } = this.cursor;
    for (const k of steering) {
      if (keys.consumeRepeating(k.left)) col--;
      if (keys.consumeRepeating(k.right)) col++;
      if (keys.consumeRepeating(k.thrust)) row--;
      if (k.down && keys.consumeRepeating(k.down)) row++;
    }
    return { row: clamp(row, 0, height - 1), col: clamp(col, 0, width - 1) };
  }

  mayHold(action: HeldAction): boolean {
    const { game, run, list } = this;
    const mod = modToTakeOut(action);
    if (mod !== null) return game.choosing && list === 'ark' && !!run?.canDoQuests && levelOf(run, mod) > 0;
    if (isBuild(action)) return game.choosing && list === 'ships' && !!run && canBuild(run, shipToBuild(action));
    switch (action) {
      case 'newCampaign':
        return game.overlay === 'menu';
      case 'retreat':
        return this.mayRetreat;
      case 'endTurn':
        return game.choosing && !game.sidePage && !this.listed && !this.probing && !!run && hasWorkLeft(run);
      default:
        return false;
    }
  }

  /** Something lies open on the map that has buttons of its own. */
  private get listed(): boolean {
    return !!this.list || this.improving !== null;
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
        if (buildShip(c, shipToBuild(action))) this.game.acted('built');
      });
    else if (action === 'newCampaign') this.giveUp();
    else if (action === 'retreat') this.retreat();
    else if (action === 'endTurn') this.onMap(END_TURN.run);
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

  // ---------------------------------------------------------------- a fight

  /** Who flies the fights to come: one player, two at this keyboard, or the ark's crew. */
  setWhoFlies(who: 'one' | 'two' | 'crew'): void {
    this.crewFlies = who === 'crew';
    this.wingman = who === 'two';
    this.seatPilots();
    if (this.run) this.keep(this.run);
    this.game.render();
  }

  /** Two fly the campaign's fights. (Not by touch alone, as in the other modes.) */
  get twoFly(): boolean {
    return this.wingman && !this.crewFlies && !this.game.touchOnly;
  }

  /** Two players have a ship each in the fights to come, with one launch bay too. */
  private seatPilots(): void {
    if (this.run) this.run.pilots = this.twoFly ? 2 : 1;
  }

  /** Start the fight that is on, or watch the crew fly it. One that was left half way begins again. */
  startFight(crewFlies = this.crewFlies): void {
    const { game, run: campaign } = this;
    if (!campaign?.state.fight || !game.choosing) return;
    this.crewFlies = crewFlies;
    this.seatPilots();
    const { seats, seed, ...start } = campaign.fight!;
    const isHuman = (side: Side, i: number) =>
      !crewFlies && (i === shipOf(PLAYER_1) || (i === shipOf(PLAYER_2) && side === OURS && this.twoFly));
    this.news = null;
    this.foes = foesTitle(campaign);
    const names = namesOnScreen(campaign, seats, isHuman);
    this.readyArkHelp(start.help);
    this.takeOvers = [];
    game.newWorld(
      seats.map((seat, i) => ({ ...seat, human: isHuman(seat.side, i), name: names[i] })),
      seed,
      { ...start, defenses: false, crowd: this.columnsOf(seats, start.teamFleets, isHuman) },
    ); // (its worlds have platforms of a side of their own)
    game.trackMatch(); // (which counts who flies in it)
    game.beginPlaying();
  }

  /** The ark's help for a fight that begins, if it has any: none of it has been used. */
  private readyArkHelp(help: ArkHelp | undefined): void {
    this.help = help ? 'ready' : null;
    this.left = help ?? null;
    this.avenged = 0;
  }

  /** The columns of a fight's seats, as if they had been picked on the menu. */
  private columnsOf(
    seats: CampaignFight['seats'],
    teamFleets: CampaignFight['teamFleets'],
    isHuman: (side: Side, i: number) => boolean,
  ) {
    return seats.map(({ side, skill }, i) => ({
      ...this.game.firstChoice(PLAYER_2),
      side,
      human: isHuman(side, i),
      skill,
      team: teamFleets[side].map((s) => s.id),
      filter: '',
    }));
  }

  /** Is the ark there to be called, by a player who flies and still has a ship in the fight or to come? Not if all it could do is to send a ship of the reserve, or have an enemy come over, and there is none. */
  get mayAskArk(): boolean {
    return (
      this.game.state === 'playing' &&
      !this.crewFlies &&
      !(this.game.startsIn > 0) &&
      (this.help === 'ready' || this.help === 'asked') &&
      this.game.world?.endTimer === null &&
      HELP_KINDS.some((kind) => hasHelp(this.left!, kind) && hasShipFor(this.game.world!, kind))
    );
  }

  /** Call the ark in a fight that the player flies: show what it can do, or put that away again. The fight goes on. */
  askArk(): void {
    if (!this.mayAskArk) return;
    this.help = this.help === 'asked' ? 'ready' : 'asked';
    this.game.render();
  }

  /** The ark does this for the ships that are out there, as often in a fight as it can be called. */
  callArk(kind: HelpKind): void {
    if (this.game.state !== 'playing' || this.game.startsIn > 0 || !this.left || !hasHelp(this.left, kind)) return;
    if (!this.game.recording?.call(kind, this.callingShip())) return;
    this.left = withoutCall(this.left, kind);
    this.help = HELP_KINDS.some((one) => hasHelp(this.left!, one)) ? 'ready' : 'used';
    this.game.render();
  }

  /** The ship that calls the ark: a player's that is still there, or else the one that they are about to fly. */
  private callingShip(): number | undefined {
    const here = this.game.playersHere();
    return (
      here.find((i) => this.game.world!.ships[i].alive) ??
      this.takeOvers[0]?.seat ??
      (here.length ? this.nextShip(this.game.world!, OURS) : undefined)
    );
  }

  /** Can the player's ships still leave the fight that is on? Also while the crew flies them. */
  get mayRetreat(): boolean {
    return (
      !!this.run &&
      this.game.state === 'playing' &&
      !(this.game.startsIn > 0) &&
      !!this.game.world &&
      canLeave(this.game.world, OURS)
    );
  }

  /** Call for a way out of the fight: a gate opens some way off, and the player's ships that reach it get away. */
  retreat(): void {
    if (!this.mayRetreat || !this.game.recording?.callWayOut()) return;
    countEvent('campaign/retreat');
    this.game.render();
  }

  /** The ship that a player of this side would take over now: the one of the crew's with the most people. */
  private nextShip({ ships, seats }: World, side: Side): ShipNumber | undefined {
    const crews = ships.flatMap((s, i) =>
      s.alive &&
      s.side === side &&
      'ai' in this.game.flyers.controllers[i] &&
      !isGuest(seats[i]) &&
      !this.takeOvers.some((t) => t.seat === i)
        ? [shipNumber(i)]
        : [],
    );
    return crews.sort((a, b) => ships[b].crew - ships[a].crew)[0];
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

  /**
   * In a fight of the campaign that people fly: a player who lost their ship, with none in reserve for them, takes over one that the crew flies, the
   * one with the most people left. The screen says so at once, but the crew flies on until the ship is out of danger. Then the fight
   * stands still for a countdown, as after a pause, for the player to find the ship.
   */
  private seeToTakeOvers(world: World): void {
    const had = this.takeOvers;
    this.dropTakeOvers(world);
    if (world.endTimer === null) {
      this.planTakeOvers(world);
      this.handOverWhenSafe(world);
    }
    if (!sameItems(had, this.takeOvers)) this.game.render();
  }

  /** Forget those that the screen has said for long enough, and those planned for which there is no need or no ship any more. */
  private dropTakeOvers(world: World): void {
    this.takeOvers = this.takeOvers.filter((t) =>
      t.until === null
        ? world.endTimer === null && world.ships[t.seat].alive && hasNoShip(world, t.from)
        : world.time < t.until,
    );
  }

  /** Pick a ship of the crew's for each player who has been without one long enough, one player after the other, and point it out. */
  private planTakeOvers(world: World): void {
    const { ships, time } = world;
    const waiting = this.game
      .playersHere()
      .filter(
        (i) =>
          hasNoShip(world, i) && ships[i].lostFor >= TAKE_OVER_SECONDS && !this.takeOvers.some((t) => t.from === i),
      );
    for (const from of waiting) {
      const seat = this.nextShip(world, ships[from].side);
      if (seat === undefined) break;
      this.takeOvers = [...this.takeOvers, { player: this.game.playerAt(from), from, seat, since: time, until: null }];
      this.game.pointOut();
    }
  }

  /** Hand the ships that are out of danger to their players, and count them in. */
  private handOverWhenSafe(world: World): void {
    const due = this.takeOvers.filter((t) => t.until === null && this.mayHandOver(t, world.time));
    if (!due.length) return;
    this.takeOvers = this.takeOvers.map((t) => (due.includes(t) ? this.handOver(t, world) : t));
    this.game.countIn();
    this.game.holdSound();
  }

  private mayHandOver({ seat, since }: TakeOver, time: number): boolean {
    const c = this.game.flyers.controllers[seat];
    return time - since >= MOST_DANGER_SECONDS || !('ai' in c && c.ai.inDanger);
  }

  /** The player flies that ship from the next step on. */
  private handOver(t: TakeOver, world: World): TakeOver {
    const { game } = this,
      { controllers, names, crowd } = game.flyers;
    game.recording!.handOver(t.seat);
    game.changeHands({
      controllers: controllers.with(t.from, { target: true }).with(t.seat, { human: t.player }),
      names: names.with(t.from, `Wing ${placesInTeam(world.sides)[t.from] + 1}`).with(t.seat, ''),
      crowd: crowd!.map((p, i) => (i === t.from || i === t.seat ? { ...p, human: i === t.seat } : p)),
    });
    return { ...t, until: world.time + SAID_SECONDS };
  }

  people(): number {
    return this.game.playersHere().length;
  }
  override upgradesOf(seat: ShipNumber, ship: string): readonly string[] {
    const { sides, seats } = this.game.world!;
    return sides[seat] === THEIRS || seats[seat].turncoat ? [] : idsOfImprovementsOn(this.run!, ship);
  }

  fightOver(): void {
    const campaign = this.run!,
      [first, theirs] = campaign.state.fleet;
    const before = alarmOf(campaign),
      { questsDone } = campaign.state;
    const world = this.game.world!,
      result = fightResultOf(world),
      came = campaign.settle(result);
    this.fightResult = result;
    this.news = came;
    this.crewLosses = came.trial ? [] : crewLosses(world); // (the ship of a trial was only lent)
    this.questWon = !campaign.state.over && campaign.state.questsDone !== questsDone;
    this.alarmedNow = alarmNews(campaign, before);
    if (this.twoFly) keepSecondPlayersShip(campaign, first, theirs);
    this.fewestBefore = this.fewestWonBefore(campaign);
    this.keep(campaign);
    if (campaign.state.over) countEvent(`campaign/${campaign.state.over}`);
    this.game.showResult();
  }

  /** In how few turns the player has won from the start and on the difficulty of this campaign: see `fewestBefore`. */
  private fewestWonBefore(campaign: Campaign): number | undefined {
    if (!this.counts(campaign)) return undefined;
    const { start, difficulty = 'normal' } = campaign.state;
    return this.startsStore.load().wins[startOf(campaign.rules, start).id]?.[difficulty];
  }

  /** It ended without a fight: the flagship caught the ark, and there was no ship left to meet it. */
  private overWithout({ state }: Campaign): void {
    const { game } = this;
    countEvent(`campaign/${state.over}`);
    game.state = 'over';
    game.world = game.recording = game.resultWorld = null; // (there is no fight to look at)
    game.clearFight();
    game.flyers = { ...game.flyers, names: NO_NAMES };
    game.setOverlay('over');
    game.playResult(resultCue([1], [0]));
  }

  winners(): ShipNumber[] {
    const { over } = this.run!.state,
      { world } = this.game;
    if (over) return [shipNumber(over === 'won' ? 0 : 1)];
    return world?.ward && !world.decided ? [NO_SHIP] : (world?.winners() ?? []); // (a ship lost to the rocks is no draw, though nobody else was there)
  }

  shipsToStart(): ShipConfig[] {
    return this.kept ? shipsOfWing(this.kept) : [];
  }
  shipsToCome(): ShipConfig[] {
    return this.shipsToStart();
  }

  // ---------------------------------------------------------------- the keys of a fight

  /** The key that calls the ark in a fight of the campaign, if it has one. */
  get arkKey(): string | undefined {
    return keyOf(this.game.config.controls, 'ark');
  }
  /** The key that is held to call for a way out of a fight of the campaign, if it has one. */
  get retreatKey(): string | undefined {
    return keyOf(this.game.config.controls, 'retreat');
  }
  /** The key for what the ark can do at this place in the list, while it is up: 1, 2 and 3, or the next three if one of those does something else. If there are no such three, whichever digits are free. The fourth thing has the next free one. */
  helpKey(i: number): string | undefined {
    const free = (key: string) => isFreeFor(this.game.config.controls, 'help', key);
    const digits = THREES.flat().filter(free),
      three = THREES.find((one) => one.every(free)) ?? [];
    return [...three, ...digits.filter((key) => !three.includes(key))][i];
  }

  readonly callTheArk = act(() => this.askArk());
  /** Have the ark do each of the things that it can. */
  readonly calls = Object.fromEntries(HELP_KINDS.map((kind) => [kind, act(() => this.callArk(kind))])) as Record<
    HelpKind,
    Act
  >;
  /** (The list goes, as it is in the place of the button that shows how far it is.) */
  private readonly holdRetreat = heldAct('retreat', () => {
    if (this.help === 'asked') this.askArk();
  });

  override fightUses(): KeyUse[] {
    const { help, retreatKey } = this;
    return [
      ...(help ? this.helpUses : []),
      ...(this.mayRetreat ? [{ key: retreatKey, act: this.holdRetreat, noButton: help === 'asked' }] : []),
    ];
  }

  private get helpUses(): KeyUse[] {
    const { help, arkKey } = this,
      could = this.game.setup?.help;
    return [
      { key: arkKey, act: this.callTheArk, noButton: !this.mayAskArk },
      ...(help === 'asked'
        ? HELP_KINDS.flatMap((kind, i) =>
            could && hasHelp(could, kind)
              ? [{ key: this.helpKey(i), act: this.calls[kind], noButton: !this.mayAskArk }]
              : [],
          )
        : []),
    ];
  }

  /** The last fight finished a quest, which the map has yet to sound. */
  private questWon = false;
  /** What the ark can still do in this fight when it is called. */
  left: ArkHelp | null = null;
  /** How many volleys it has fired by itself for ships that were lost. */
  private avenged = 0;
  /** What the buttons for the ark's help showed last. */
  private arkShown = '';
  override followFight(): void {
    if (!this.help) return;
    const { world } = this.game,
      shown = [
        this.mayAskArk,
        ...HELP_KINDS.map((kind) => canHelp(world!, kind) && (kind !== 'reserve' || nextInReserve(world!)!.id)),
      ].join();
    if (shown !== this.arkShown) {
      this.arkShown = shown;
      this.game.render();
    } // (a ship of the reserve has come in, or it is decided)
  }
}

/** The list that the map comes up with: of a new ace's perks, or of the ark's mods if there are some to pick. */
function listToOpen(campaign: Campaign): CampaignMode['list'] {
  if (newAce(campaign)) return 'ace';
  return modChoices(campaign).length && !campaign.state.fight ? 'ark' : null;
}

const alarmOf = ({ state: { alarm, turn } }: Campaign) => ({ alarm, turn });

/** What something that was done on the map has brought, if it says. */
const newsIn = (came: unknown): Outcome | DominionNews | null =>
  came && typeof came === 'object' ? (came as Outcome | DominionNews) : null;

/** What the map says of a mod that has come up to this level. */
const upTo = (name: string, level: number): string =>
  level > 1 ? `${name}: level ${level} now.` : `The ark has this now: ${name}.`;

const modToTakeOut = (action: HeldAction): string | null =>
  action.startsWith('take out ') ? action.slice('take out '.length) : null;

const isBuild = (action: HeldAction): action is `build ${string}` => action.startsWith('build ');

const shipToBuild = (action: `build ${string}`): string => action.slice('build '.length);

/** Who a campaign's fight is with, as the screen says it: "The Dominion", or a captain's own name. */
function foesTitle(campaign: Campaign): string {
  const name = foeName(campaign),
    { here } = campaign;
  if (name === true) return 'The Dominion';
  return here && captainOf(campaign, here)?.name === name ? name : `The ${name}`;
}

/** What each seat of a fight is called on screen: '' for a player's own. */
function namesOnScreen(
  campaign: Campaign,
  seats: CampaignFight['seats'],
  isHuman: (side: Side, i: number) => boolean,
): string[] {
  const name = foeName(campaign),
    foe = name === true ? 'Dominion' : name,
    alone = name !== true && seats.filter((s) => s.side === THEIRS).length === 1,
    places = placesInTeam(seats.map((s) => s.side));
  return seats.map(({ side, joins, turncoat }, i) => {
    if (side === THEIRS) return alone ? foe : `${foe} ${places[i] + 1}`;
    if (joins) return 'Rebel';
    if (turncoat) return 'Turncoat';
    return isHuman(OURS, i) ? '' : `Wing ${places[i] + 1}`;
  });
}

/** Is there a ship for this help of the ark's: one in reserve to send in, or an enemy to come over? */
const hasShipFor = (world: World, kind: HelpKind): boolean =>
  kind === 'reserve' ? !!nextInReserve(world) : kind !== 'turncoat' || hasTurnable(world);

/** Do both lists hold the same things, in the same order? */
const sameItems = <T>(a: readonly T[], b: readonly T[]): boolean =>
  a.length === b.length && a.every((item, i) => item === b[i]);

/** Has a player nothing to fly in this seat: their ship is lost, and none is to come in its place? */
const hasNoShip = (world: World, seat: ShipNumber): boolean => {
  const s = world.ships[seat];
  return !s.alive && !s.flewOff && !shipsToCome(world, s);
};

/** Player 1 lost theirs, `first`: player 2 keeps their own all the same. (One that waits for the next round of a quest isn't lost.) */
function keepSecondPlayersShip(campaign: Campaign, first: FleetShip, second: FleetShip | undefined): void {
  if (second && campaign.state.fleet[0] === second && !allShips(campaign).includes(first))
    assignTo(campaign, second, 1);
}
