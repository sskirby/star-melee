// The campaign's screens: its side of the menu, the galaxy map with its panel, and its part of the result screen. The
// rules are in src/campaign/campaign.ts, what there is to say and do in src/campaign/campaign-words.ts, and the map's picture in
// src/campaign/ui/campaign-map.ts. src/match/modes/campaign.ts runs it.

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentProps, MouseEvent, ReactNode, RefObject } from 'react';
import { type ArkHelp, callsOf, canHelp, hasHelp, nextInReserve, type HelpKind } from '../../fight-setup/ark-help.ts';
import { clickOf, isAgain, type Click } from '../../browser/double-clicks.ts';
import { keyLabel } from '../../settings/key-letters.ts';
import { hexAt, MapPainter, placeOf, type MapSize } from './campaign-map.ts';
import {
  difficultyText,
  fewestTurnsText,
  recapFacts,
  actionsAt,
  alarmSteps,
  alarmText,
  atOnceText,
  battleResult,
  END_TURN,
  enteredText,
  goodsText,
  hasWorkLeft,
  HEADED,
  hexInfo,
  inSentence,
  mayEndTurn,
  nextShipText,
  ODD,
  oddText,
  ONE_PLAYER,
  SIGNAL,
  signalText,
  TAKE_BACK,
  outcomeText,
  modHints,
  modNow,
  modsNews,
  modText,
  slotsText,
  pickText,
  progressText,
  startText,
  PROBE_TEXT,
  probeWayText,
  scansText,
  shipsLeft,
  trialResult,
  trustText,
  turnsText,
  whyNot,
  type MapAction,
  placesWithFact,
  type HexInfo,
  lotText,
  marketNews,
  marketText,
  newGoodsText,
  picksText,
  CAMPAIGN_INTRO,
} from '../campaign-words.ts';
import {
  canPickMod,
  canRaise,
  freeSlots,
  isForOnePlayer,
  levelOf,
  modChoices,
  type ModAboard,
  modsAboard,
  pairsOf,
  raisingCost,
  refundOf,
  switchedOffBy,
  workingOf,
} from '../ark-mods.ts';
import { hardestWin, isOpen } from '../campaign-starts.ts';
import { SKILL_NAMES, SKILLS } from '../../config/skill.ts';
import { buy, canBuy, canPay, isOfUse, marketOf, onTheTable, swapGoods, swapPlans, type Lot } from '../market.ts';
import { shipTrade } from '../rival.ts';
import { factionCard, knownFactions, shipPick, type ShipPick, SIZES } from '../factions.ts';
import { listed, counted } from '../../maths/util.ts';
import { Icon } from '../../gauntlet/ui/gauntlet-ui.tsx';
import { sameHex, type Hex } from '../../maths/hex.ts';
import { cardOf, lookAt, type QuestState, questsOf, questText, roundsOf, stepOf } from '../quests.ts';
import { canGraft, type Improvement } from '../../fight-setup/improvements.ts';
import { scoreText } from '../../fight-setup/teams.ts';
import { isGuest } from '../../sim/world/seats.ts';
import {
  Badge,
  Button,
  Card,
  CardList,
  cx,
  Detail,
  Hint,
  HoldButton,
  KeyButton,
  KeyOf,
  ListHeading,
  Panel,
  Picture,
  playerColor,
  SwitchButton,
  SwitchRow,
  useKeysTakeFocus,
} from '../../ui/kit/ui-kit.tsx';
import type { Campaign, FleetShip } from '../campaign.ts';
import type { Game } from '../../app/main.ts';
import type {
  ArkMod,
  CampaignMarket,
  CampaignStart,
  GauntletUpgrade,
  KeyCode,
  ShipConfig,
} from '../../config/types.ts';
import { Fleets } from '../../melee/ui/melee-ui.tsx';
import { wardLost } from '../../sim/missions/ward.ts';
import type { World } from '../../sim/world/world.ts';
import type { ModeScreens, Result } from '../../ui/kit/mode-ui.ts';
import { startsOf } from '../../config/campaign-rules.ts';

type GameProps = { g: Game };
type MapProps = GameProps & { c: Campaign };

/** A ship's picture, or room for it until it is drawn. */
const ShipPicture = ({ g, s, className }: GameProps & { s: ShipConfig; className: string }) => (
  <Picture url={g.portraits.ship(s)?.url} className={cx('flex-none', className)} />
);

// ---------------------------------------------------------------- menu

const UNFIT =
  "There is a campaign under way that doesn't fit the ships and rules in use now. It stays kept: if your tweaks have changed since, put them back as they were to go on with it. If not, the game itself has changed.";

/** How the campaign that is kept stands, for a screen reader too. */
export function keptCampaignNews(g: Game): string {
  const c = g.campaign.kept;
  if (g.campaign.unfit) return UNFIT;
  if (!c || c.state.over) return 'No campaign is under way.';
  const { turn, places, metal, crew, alarm, difficulty } = c.state,
    ships = shipsLeft(c),
    held = places.filter((p) => p.held).length;
  return `${difficulty ? `On ${SKILL_NAMES[difficulty]}. ` : ''}Turn ${turn}. ${counted(ships, 'ship')}, ${Math.floor(metal)} metal, ${Math.floor(crew)} crew, ${counted(held, 'place')} held. Alarm ${Math.floor(alarm)} of ${c.rules.alarm.max}.`;
}

const GiveUp = ({ g }: GameProps) => (
  <div>
    <HoldButton g={g} action="newCampaign" id="btn-new-campaign">
      Give it up
    </HoldButton>
  </div>
);

/** The ways to set off, to pick one of. Those that are locked show only the outlines of their ships, and what to do to unlock them. */
function Starts({ g }: GameProps) {
  const {
      campaign: { from, record },
      config: { campaign: rules },
    } = g,
    all = startsOf(rules),
    backed = all.filter((s) => s.patron),
    shown = useRef(from.id);
  // What is said about the one just picked may be longer, and would then cover the bottom of its card.
  useLayoutEffect(() => {
    if (shown.current !== from.id) document.getElementById(`start-${from.id}`)?.scrollIntoView({ block: 'nearest' });
    shown.current = from.id;
  }, [from.id]);
  return (
    <>
      {/* (On a phone there is no room for both this and the way back into the last one.) */}
      <p className={cx('m-0 phone:text-xs', g.campaign.kept?.canTakeBack && 'phone:[display:none]')}>
        Every campaign has a new map, takes an hour or so, and is saved after every step.{' '}
        {all.some((s) => !isOpen(record, s)) && 'What you do in it unlocks other ways to set off.'}
      </p>
      <ul
        id="campaign-starts"
        aria-label="How to set off"
        className="m-0 grid list-none grid-cols-4 gap-2 p-0 narrow:grid-cols-2 phone:gap-1.5"
      >
        {all
          .filter((s) => !s.patron)
          .map((s) => (
            <StartCard key={s.id} g={g} s={s} />
          ))}
      </ul>
      {backed.length > 0 && (
        <>
          <ListHeading>With a faction behind you</ListHeading>
          <ul
            id="campaign-patrons"
            aria-label="With a faction behind you"
            className="m-0 grid list-none grid-cols-5 gap-2 p-0 max-[820px]:grid-cols-3 phone:grid-cols-5 narrow:grid-cols-2 phone:gap-1.5"
          >
            {backed.map((s) => (
              <StartCard key={s.id} g={g} s={s} />
            ))}
          </ul>
        </>
      )}
      <PickedStart g={g} />
    </>
  );
}

/** The first ships of the start that is picked. */
const StartShips = ({ g, className, size }: GameProps & { className: string; size: string }) =>
  g.campaign.from.ships.slice(0, 4).map((id, i) => {
    const ship = g.shipById(id);
    return (
      ship && (
        <span key={i} data-tip-ship={id} className={cx('flex-none cursor-help', className)}>
          <ShipPicture g={g} s={ship} className={size} />
        </span>
      )
    );
  });

/** What is picked, and how hard it is to be. In view all the time, also while the list above it scrolls under it. */
function PickedStart({ g }: GameProps) {
  const { from } = g.campaign,
    { campaign: rules, ships } = g.config;
  return (
    <div
      id="campaign-start"
      className="sticky -bottom-3.5 flex items-center gap-4 rounded-md border border-line bg-panel px-3 py-2.5 phone:-bottom-2 phone:gap-2.5 phone:py-1.5"
    >
      <StartShips g={g} className="phone:[display:none] max-[900px]:[display:none]" size="block size-16" />
      <div className="flex min-w-0 flex-1 flex-col gap-1 phone:gap-0 phone:text-xs">
        <span className="flex items-center gap-2">
          <b className="text-gold">{from.name}</b>
          {/* (A phone or a small window has no room for them on the left.) */}
          <StartShips g={g} className="-my-1 [display:none] phone:block max-[900px]:block" size="block size-6" />
        </span>
        <span>{from.description}</span>
        <span className="opacity-75">{startText(rules, ships, from)}</span>
      </div>
      <DifficultySwitch g={g} />
    </div>
  );
}

function DifficultySwitch({ g }: GameProps) {
  const { from, record, difficulty } = g.campaign,
    { campaign: rules } = g.config;
  return (
    <div
      id="campaign-difficulty"
      className="flex w-50 flex-none flex-col gap-1 self-start text-center phone:w-auto phone:gap-0.5"
    >
      <SwitchRow label="Difficulty" className="flex-col gap-1! phone:[&>span]:[display:none]">
        {SKILLS.map((skill) => (
          <SwitchButton
            key={skill}
            className="px-2.5 phone:px-1.5"
            pressed={skill === difficulty}
            onClick={() => g.campaign.pickDifficulty(skill)}
          >
            {SKILL_NAMES[skill]}
          </SwitchButton>
        ))}
      </SwitchRow>
      {/* (Always as high, so that the buttons stay where they are.) */}
      <span className="min-h-[2lh] text-xs opacity-75 phone:min-h-[1lh] phone:text-2xs">
        <span className="phone:[display:none]">{difficultyText(rules, difficulty)} </span>
        {fewestTurnsText(record, from.id, difficulty)}
      </span>
    </div>
  );
}

/** One way to set off, with what unlocks it, or did. */
function StartCard({ g, s }: GameProps & { s: CampaignStart }) {
  const {
      campaign: { from, record, freshStarts },
      config: { campaign: rules },
    } = g,
    open = isOpen(record, s),
    progress = open ? '' : progressText(rules, record, s),
    picked = s.id === from.id,
    won = hardestWin(record, s.id);
  return (
    <li className="flex">
      <Button
        id={`start-${s.id}`}
        aria-pressed={open ? picked : undefined}
        disabled={!open}
        onClick={() => g.campaign.pickStart(s.id)}
        className={cx(
          'flex w-full flex-col items-center gap-1 rounded-md border bg-field px-1.5 py-2 text-center disabled:opacity-100 phone:gap-0.5 phone:py-1',
          picked ? 'border-gold' : 'border-line enabled:hover:border-card-hover',
        )}
      >
        <span className="flex h-12 items-center justify-center phone:h-8">
          {s.ships.slice(0, 4).map((id, i) => {
            const ship = g.shipById(id);
            return (
              ship && (
                <ShipPicture
                  key={i}
                  g={g}
                  s={ship}
                  className={cx('block size-12 phone:size-8', !open && '[filter:brightness(0)_invert(0.28)]')}
                />
              )
            );
          })}
        </span>
        <span className={cx('font-bold', picked && 'text-gold')}>
          {s.name}
          {freshStarts.includes(s.id) && (
            <>
              {' '}
              <Badge>New</Badge>
            </>
          )}
        </span>
        {/* (A phone has no room for the mark as well as for what unlocked it.) */}
        {s.unlock && (
          <span className={cx('text-xs leading-tight opacity-75', won && 'phone:[display:none]')}>
            {open ? (
              <>
                <span aria-hidden="true" className="text-energy">
                  ✓{' '}
                </span>
                <span className="sr-only">Unlocked. </span>
              </>
            ) : (
              <span className="sr-only">Locked. </span>
            )}
            {s.unlock.text}
          </span>
        )}
        {won && <Badge className="whitespace-nowrap text-energy">Won on {SKILL_NAMES[won]}</Badge>}
        {progress && <span className="text-xs leading-tight text-energy">{progress}</span>}
      </Button>
    </li>
  );
}

/** The way back into the battle that was just lost, for an ark that can take it back. */
const TakeBack = ({ g, className }: GameProps & { className?: string }) => (
  <Button id="btn-take-back" className={className} onClick={() => g.campaign.takeBack()}>
    {TAKE_BACK.label}
  </Button>
);

/** In place of the players' columns: the campaign to go on with, or what a new one is like, and the way back into one that was lost with its last battle. */
function CampaignPanel({ g }: GameProps) {
  const c = g.campaign.kept,
    on = c && !c.state.over;
  return (
    <Panel
      color="var(--color-gold)"
      id="campaign-panel"
      className={cx(
        'flex max-h-full max-w-[calc(96*var(--vw))] flex-col gap-3 self-start overflow-y-auto px-4 py-3.5 phone:mx-auto phone:gap-1.5 phone:px-3 phone:py-2',
        on || g.campaign.unfit ? 'w-[640px]' : 'w-[860px] scroll-pb-40 phone:scroll-pb-30',
      )}
    >
      <h2 className="m-0 text-lg text-gold phone:text-md">
        {on || g.campaign.unfit ? 'Your campaign' : 'A new campaign'}
      </h2>
      {on ? (
        <>
          <p className="m-0">{keptCampaignNews(g)}</p>
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {c.state.fleet.map((f, i) => {
              const s = g.shipById(f.id)!;
              return (
                <li
                  key={i}
                  data-tip-ship={s.id}
                  data-tip-own={i}
                  title={f.name ? `${f.name}, ${s.name}` : s.name}
                  className="cursor-help rounded-md border border-line bg-field p-1"
                >
                  <ShipPicture g={g} s={s} className="block size-14 phone:size-9" />
                </li>
              );
            })}
          </ul>
          <GiveUp g={g} />
        </>
      ) : g.campaign.unfit ? (
        <>
          <p className="m-0">{UNFIT}</p>
          <GiveUp g={g} />
        </>
      ) : (
        <>
          {c?.canTakeBack && (
            <p className="m-0 flex flex-wrap items-center gap-x-4 gap-y-1 phone:text-xs">
              The ark was lost, but its time core still works.{' '}
              <TakeBack g={g} className="phone:px-2.5 phone:py-1 phone:text-xs" />
            </p>
          )}
          <Starts g={g} />
        </>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- the map

/** What a screen reader hears of a new ace, and of the perks to pick from. */
function aceNews(g: Game, c: Campaign): string {
  const { ship, perks } = c.newAce!;
  return [g.campaign.improvedNow, news(g), aceText(c, ship), ...perks.map((one) => `${one.name}: ${one.description}.`)]
    .filter(Boolean)
    .join(' ');
}

/** What a screen reader hears of the ships that a faction shares. */
const pickNews = (g: Game, pick: ShipPick): string =>
  [news(g), `${pick.faction.name}: choose a ship. ${pickText(pick)}`, ...pick.ships.map((s) => `${s.name}.`)]
    .filter(Boolean)
    .join(' ');

/** One improvement to choose, with which ships can have it if not all. */
function improvementNews(g: Game, one: Improvement): string {
  const only = one.signature
    ? `, only for the ${g.shipById(one.signature.ship)!.name}`
    : one.graft
      ? `, a graft from the ${one.graft.from.name}`
      : '';
  return `${one.name}${only}: ${one.description}.`;
}

const improveNews = (g: Game, c: Campaign): string =>
  [g.campaign.improvedNow, news(g), 'Improve a blueprint.', ...c.choices.map((one) => improvementNews(g, one))]
    .filter(Boolean)
    .join(' ');

const probeNews = (g: Game, c: Campaign): string =>
  ['Send a probe.', PROBE_TEXT, probeWayText(c, g.campaign.cursor)].filter(Boolean).join(' ');

/** What a screen reader hears of the hex under the cursor, and of what came of the last step. */
function hexNews(g: Game, c: Campaign): string {
  const { title, text, facts, ships, atOnce, quest } = hexInfo(c, g.campaign.cursor, (id) => g.shipById(id));
  return [
    g.campaign.improvedNow,
    `Turn ${c.state.turn}.`,
    news(g),
    `${title}${sameHex(g.campaign.cursor, c.state.ark) ? ', where the ark is' : ''}. ${text}`,
    ...facts
      .filter(([what]) => quest || what === HEADED || what === ODD || what === SIGNAL)
      .map(([what, that]) => `${what}${what === HEADED ? '' : ':'} ${that.replace(/\.$/, '')}.`),
    ships.length > 0 && `Ships: ${ships.map((s) => s.name).join(', ')}.`,
    atOnce && `${Object.values(atOnceText(atOnce, ships.length)).filter(Boolean).join(', ')}.`,
    whyNot(c, g.campaign.cursor),
  ]
    .filter(Boolean)
    .join(' ');
}

/** What a screen reader hears as the map changes: what is up in the map's panel. */
function campaignNews(g: Game): string {
  const c = g.campaign.run;
  if (!c) return '';
  if (g.campaign.list === 'ace' && c.newAce) return aceNews(g, c);
  const pick = g.campaign.list === 'pick' && shipPick(c);
  if (pick) return pickNews(g, pick);
  if (g.campaign.list === 'ships') return `Build ships. ${buildText(g, c)}`;
  if (g.campaign.list === 'ark') return [g.campaign.improvedNow, news(g), modsNews(c)].filter(Boolean).join(' ');
  if (g.campaign.list === 'market' && marketOf(c)) return [news(g), marketNews(c)].filter(Boolean).join(' ');
  if (g.campaign.list === 'rival' && shipTrade(c))
    return `${tradeText(c)} Your ships: ${listed(c.state.fleet.map((f) => c.builtAs(f).name))}.`;
  if (g.campaign.improving !== null) return improveNews(g, c);
  if (g.campaign.probing) return probeNews(g, c);
  return hexNews(g, c);
}

const unlockedText = ({ campaign: { unlockedNow } }: Game): string =>
  unlockedNow.length
    ? `You unlocked ${unlockedNow.length > 1 ? 'new starts' : 'a new start'} for your next campaigns: ${listed(unlockedNow.map((s) => s.name))}.`
    : '';
/** What came of the last thing the player did. (Once the campaign is over, only what is of use in the next one.) */
const news = (g: Game): string =>
  [
    !g.campaign.run?.state.over &&
      g.campaign.news &&
      outcomeText(g.campaign.news, (id) => g.shipById(id), g.config.campaign.quests.list),
    !g.campaign.run?.state.over && g.campaign.alarmedNow,
    g.campaign.leaves && 'What is left of your ark will be on your next map. Look for the wreck.',
    unlockedText(g),
  ]
    .filter(Boolean)
    .join(' ');

type List = NonNullable<Game['campaign']['list']> | 'improvements' | 'probe';
/** What is open in the map's panel. Null if it shows a hex. */
function openList({ campaign: { list, improving, probing } }: Game): List | null {
  if (list) return list;
  if (improving !== null) return 'improvements';
  return probing ? 'probe' : null;
}
/** The buttons of the map's panel that open its lists. */
const OPENERS: Record<List, string> = {
  ships: 'map-build',
  ark: 'map-ark',
  ace: 'map-ace',
  pick: 'map-pick',
  market: 'map-trade',
  rival: 'map-trade-ships',
  improvements: 'map-improve',
  probe: 'map-aim',
};

/**
 * The map's panel starts at its top for another hex or list, and not where the last one was scrolled to. Where the focus goes:
 * a button that opens or closes a list of the panel goes as it does so, and so does one that picks something from it. If it had
 * the focus, that goes to the list's first button, which closes it, or back to the button that opened it. (A mouse gives no
 * button the focus: see leaveButtonsToKeyboard.) Where that one has gone too, and for a button that goes as it is pressed, such as "Move here",
 * "Build ships" is as good: from nowhere, Enter would end the turn, and the next button in line may start a battle.
 * (A probe's panel only gives it back, to who keeps the probe by key: Space is to send it, and a second Enter is not. Not once
 * it is sent, as Space may still be down.)
 */
function usePanel(g: Game) {
  const panel = useRef<HTMLDivElement>(null),
    list = openList(g),
    was = useRef(list),
    forProbe = useRef<number>(null);
  const had = panel.current?.contains(document.activeElement) ? document.activeElement : null; // (before this is drawn)
  const c = g.campaign.run,
    showing = c && `${list} ${g.campaign.cursor.row} ${g.campaign.cursor.col}`,
    ark = c?.state.ark;
  const picks = c && picksText(c);
  const shown = useRef({ showing, ark });
  useLayoutEffect(() => {
    panel.current?.scrollTo(0, 0);
  }, [showing, picks]); // (before the focus moves, which scrolls to where it goes)
  useLayoutEffect(() => {
    const closed = list ? null : was.current;
    was.current = list;
    const elsewhere = shown.current.showing !== showing && shown.current.ark === ark; // (a hole in space or a star in the way takes the ark to another hex than the one it was sent to, and the panel with it)
    shown.current = { showing, ark };
    const gone = !!had && !had.isConnected;
    if (list === 'probe') {
      if (gone) forProbe.current = c!.probes.left;
      return;
    }
    const back =
      forProbe.current === c?.probes.left &&
      document.activeElement === document.body &&
      !document.documentElement.dataset.pointer;
    forProbe.current = null;
    // (Another hex has buttons of its own: whoever goes there by the map's keys goes on with those.)
    if (!(gone || back) || (!list && !closed && elsewhere)) return;
    const to = list
      ? panel.current?.querySelector('button')
      : ((closed && document.getElementById(OPENERS[closed])) ?? document.getElementById(OPENERS.ships));
    to?.focus();
  });
  return panel;
}

function CampaignScreen({ g }: GameProps) {
  const c = g.campaign.run,
    panel = usePanel(g);
  if (!c) return null;
  return (
    <div
      id="campaign"
      className="isolate absolute inset-0 flex flex-col before:fixed before:inset-0 before:-z-10 before:bg-space"
    >
      <TopBar g={g} c={c} />
      <div className="flex min-h-0 flex-1 max-[720px]:flex-col phone:flex-row!">
        <GalaxyMap g={g} c={c} />
        <aside
          id="map-side"
          className="flex w-[340px] flex-none flex-col border-line bg-panel shadow-[-1px_0_0_var(--color-line)] max-[720px]:h-1/2 max-[720px]:w-auto max-[720px]:border-t max-[720px]:border-l-0 max-[720px]:shadow-none phone:h-auto! phone:w-[270px]! phone:border-t-0! phone:border-l! phone:shadow-none phone:text-xs"
        >
          <div
            ref={panel}
            id="map-panel"
            className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3 phone:gap-2 phone:px-3 phone:py-2"
          >
            <PanelContent g={g} c={c} />
          </div>
          <EndTurn g={g} c={c} />
        </aside>
      </div>
    </div>
  );
}

/** The list that is open in the map's panel, as long as there is something in it, or else the hex under the cursor. */
function PanelContent({ g, c }: MapProps) {
  const { list, improving, probing } = g.campaign;
  if (list === 'ships') return <BuildList g={g} c={c} />;
  if (list === 'ark') return <ArkList g={g} c={c} />;
  if (list === 'ace' && c.newAce) return <AcePanel g={g} c={c} />;
  if (list === 'pick' && shipPick(c)) return <PickPanel g={g} c={c} />;
  if (list === 'market' && marketOf(c)) return <MarketPanel g={g} c={c} />;
  if (list === 'rival' && shipTrade(c)) return <TradePanel g={g} c={c} />;
  if (improving !== null && c.choices.length > 0) return <ImproveList g={g} c={c} />;
  return probing ? <ProbePanel g={g} c={c} /> : <HexPanel g={g} c={c} />;
}

const Amount = ({
  id,
  n,
  each,
  label,
  className,
}: {
  id: string;
  n: number;
  each: number;
  label: string;
  className: string;
}) => (
  <span id={id} className={cx('whitespace-nowrap', className)}>
    <b className="text-lg phone:text-md">{Math.floor(n)}</b> {label}
    {each > 0 && <small className="opacity-70"> +{each}</small>}
  </span>
);

function TopBar({ g, c }: MapProps) {
  const { turn, metal, crew, alarm } = c.state,
    { max } = c.rules.alarm,
    { income } = c;
  return (
    <div className="flex flex-none flex-wrap items-center gap-x-6 gap-y-1 border-b border-line bg-panel px-4 py-2 tabular-nums phone:flex-nowrap phone:gap-x-4 phone:px-3 phone:py-1 phone:text-xs">
      <span className="whitespace-nowrap">
        Turn <b className="text-lg phone:text-md">{turn}</b>
      </span>
      <Amount id="map-metal" n={metal} each={income.metal} label="metal" className="text-gold" />
      <Amount id="map-crew" n={crew} each={income.crew} label="crew" className="text-crew" />
      <span
        id="map-alarm"
        className="flex min-w-0 items-center gap-2 whitespace-nowrap"
        title="When it is full, the flagship leaves home to hunt you down."
      >
        Alarm
        <span className="relative block h-2 w-28 flex-none overflow-hidden rounded-sm bg-track phone:w-16">
          <span className="block h-full bg-muted" style={{ width: `${(100 * alarm) / max}%` }} />
          {alarmSteps(c.rules)
            .filter((s) => s.at > 0 && s.at < max)
            .map(({ at, who }) => (
              <span
                key={who}
                className="alarm-step absolute inset-y-0 w-0.5 bg-gold"
                style={{ left: `${(100 * at) / max}%` }}
              />
            ))}
        </span>
        <span className="flex-none">
          {Math.floor(alarm)} of {max}
        </span>{' '}
        <small className="min-w-0 truncate opacity-70">{alarmText(c)}</small>
      </span>
      <KeyButton id="btn-map-menu" className="ml-auto flex-none phone:py-1" g={g} act={g.campaign.toMenu} room="Escape">
        Menu
      </KeyButton>
    </div>
  );
}

/** Scroll a map that is larger than its room so that a hex is in view: with some way to spare, or in the `middle`. */
function scrollToHex(box: HTMLElement, size: MapSize, h: Hex, middle: boolean): void {
  const { x, y } = placeOf(h, size),
    least = size.hex * 2.5;
  const to = (at: number, from: number, length: number) =>
    middle ? at - length / 2 : Math.max(at + least - length, Math.min(at - least, from));
  box.scrollTo({ left: to(x, box.scrollLeft, box.clientWidth), top: to(y, box.scrollTop, box.clientHeight) });
}

/** Space does what there is to do on the map, and scrolls nothing. (A button that Tab moved to is pressed with it.) */
function useSpaceForMap(g: Game, room: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const noScroll = (e: KeyboardEvent) => {
      if (e.code === 'Space' && (e.target === document.body || e.target === room.current) && !g.sidePage)
        e.preventDefault();
    };
    window.addEventListener('keydown', noScroll);
    return () => window.removeEventListener('keydown', noScroll);
  }, [g]);
}

function GalaxyMap({ g, c }: MapProps) {
  const canvas = useRef<HTMLCanvasElement>(null),
    room = useRef<HTMLDivElement>(null),
    painter = useRef<MapPainter>(null),
    size = useRef<MapSize>(null),
    clicked = useRef<Click & { left: number; top: number }>(null);
  const { cursor } = g.campaign;
  /** Keep a hex in view on a map that is larger than its room. */
  const reveal = (h: typeof cursor, middle = false) => {
    if (room.current && size.current) scrollToHex(room.current, size.current, h, middle);
  };
  useLayoutEffect(() => {
    const p = (painter.current = new MapPainter(canvas.current!)),
      box = room.current!;
    const fit = () => {
      size.current = p.fit({ width: box.clientWidth, height: box.clientHeight }, c.rules.map);
      reveal(c.state.ark, true);
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    return () => {
      watch.disconnect();
      p.stop();
    };
  }, [c]);
  useEffect(() => {
    painter.current!.show({
      campaign: c,
      cursor,
      probing: g.campaign.probing,
      game: g.config.game,
      ships: g.config.ships,
      portraits: g.portraits,
    });
  });
  useEffect(() => reveal(cursor), [cursor.row, cursor.col]);
  useKeysTakeFocus(g.steering.flatMap((k) => [k.left, k.right, k.thrust, k.down]));
  useSpaceForMap(g, room);
  /** The hex that was clicked, if any. */
  const hexClicked = (e: MouseEvent<HTMLCanvasElement>) => {
    // (The first click of a double one may have scrolled the map to keep its hex in view: the second is for what was there before that.)
    const click = clickOf(e),
      { left, top } = isAgain(click, clicked.current) ? clicked.current : e.currentTarget.getBoundingClientRect();
    clicked.current = { ...click, left, top };
    return hexAt(c.rules.map, size.current!, click.x - left, click.y - top, placesWithFact(c));
  };
  return (
    <div ref={room} id="map-room" className="flex min-h-0 min-w-0 flex-1 overflow-auto">
      <canvas
        ref={canvas}
        id="map"
        role="img"
        aria-label="Map of the galaxy"
        className="m-auto block flex-none cursor-pointer"
        onClick={(e) => {
          const h = hexClicked(e);
          if (h) g.campaign.pointAt(h);
        }}
        onDoubleClick={() => {
          if (!g.campaign.probing && c.canMove(g.campaign.cursor)) g.campaign.onMap((x) => x.move(g.campaign.cursor));
        }}
      />
    </div>
  );
}

/** `first`: the one that CampaignMode.doFirst does. */
const ActionButton = ({ g, a, first }: GameProps & { a: MapAction; first: boolean }) => (
  <Button
    id={`map-${a.id}`}
    data-for={a.label}
    big={first}
    className={cx(first && 'px-4! text-md!')}
    onClick={() => g.campaign.doOnMap(a)}
  >
    {a.label}
    {first && <KeyOf g={g} act={g.campaign.doFirst} />}
  </Button>
);

/** Under the map's panel, where it stays however long that is, also while there is no turn to end: a battle waits, or a list is open. */
function EndTurn({ g, c }: MapProps) {
  const { list, improving, probing, cursor } = g.campaign,
    off = !mayEndTurn(c) || !!list || improving !== null || probing;
  const work = hasWorkLeft(c),
    main = !off && !work && !actionsAt(c, cursor).length;
  return (
    <div className="flex flex-none border-t border-line px-4 py-3 phone:px-3 phone:py-2">
      {/* (`disabled` too, so that it doesn't keep the focus, and with it the Space that is for the map.) */}
      <HoldButton
        g={g}
        action="endTurn"
        atOnce={off || work ? undefined : g.campaign.endTurn}
        id="map-end"
        data-for={c.state.turn}
        disabled={off}
        aria-disabled={off || undefined}
        className={cx('flex-1 py-2 text-md disabled:opacity-45 phone:py-1.5', main && 'border-accent-edge bg-accent')}
        title={!off && work ? 'The ark can still move or do something here this turn' : undefined}
      >
        {END_TURN.label}
      </HoldButton>
    </div>
  );
}

/** The keys that move over the map: player 1's, or the arrows or player 2's for a direction where that is Space, which has other work here. */
const mapKeys = ({ steering: [one, ...rest] }: Game): KeyCode[] =>
  (['left', 'right', 'thrust', 'down'] as const)
    .map((k) => [one, ...[...rest].reverse()].map((keys) => keys[k]).find((key) => key && key !== 'Space'))
    .filter((k) => k !== undefined);

/** The ships at a hex. If only some of them fight at a time, those that wait are dimmed, after the others. */
function ShipsThere({ g, c, ships, atOnce }: MapProps & Pick<HexInfo, 'ships' | 'atOnce'>) {
  const boss = 'flagship' in ships[0],
    first = atOnce?.theirs ?? ships.length,
    said = atOnce && atOnceText(atOnce, ships.length);
  return (
    <>
      {said && (
        <p id="at-once" className="m-0 mt-2 text-sm phone:mt-1 phone:text-2xs">
          <b className="text-error">{said.who}</b>
          {said.against && <span className="opacity-70">, {said.against}</span>}
        </p>
      )}
      <ul
        aria-label="Ships there"
        className={cx('m-0 flex list-none flex-wrap items-center gap-1.5 p-0 phone:mt-1', said ? 'mt-1' : 'mt-2')}
      >
        {ships.map((s, i) => (
          <Fragment key={i}>
            {i === first && (
              <li aria-hidden="true" className="text-xs opacity-70 phone:text-2xs">
                then
              </li>
            )}
            <li
              data-tip-ship={i || !boss ? s.id : undefined /* the flagship isn't what the card says */}
              title={s.name}
              className={cx(
                'relative cursor-help rounded-md border bg-field p-0.5',
                i < first ? 'border-danger' : 'border-line opacity-60',
              )}
            >
              <ShipPicture g={g} s={s} className="block size-11 phone:size-8" />
              {(i || !boss) && <ScanMark c={c} s={s} />}
            </li>
          </Fragment>
        ))}
      </ul>
    </>
  );
}

/** What is known of the hex under the cursor, what can be done, and the fleet. */
function HexPanel({ g, c }: MapProps) {
  const { title, text, facts, ships, atOnce } = hexInfo(c, g.campaign.cursor, (id) => g.shipById(id)),
    why = whyNot(c, g.campaign.cursor),
    said = news(g);
  return (
    <>
      <div id="hex-info">
        <h2 className="m-0 text-xl phone:text-md">{title}</h2>
        <p className="m-0 mt-0.5">{text}</p>
        {facts.length > 0 && <HexFacts facts={facts} />}
        {ships.length > 0 && <ShipsThere g={g} c={c} ships={ships} atOnce={atOnce} />}
      </div>
      {why && <Hint className="text-sm phone:text-2xs">{why}</Hint>}
      <PendingChoices g={g} c={c} />
      <MapActions g={g} c={c} />
      {said && (
        <p id="map-news" className="m-0 text-gold">
          {said}
        </p>
      )}
      <QuestList g={g} c={c} />
      <TrustList c={c} />
      <FleetList g={g} c={c} />
      <WhoFlies g={g} />
      {!g.touchUi && <Hint className="text-xs">{mapKeys(g).map(keyLabel).join(' ')} move over the map.</Hint>}
    </>
  );
}

const HexFacts = ({ facts }: Pick<HexInfo, 'facts'>) => (
  <dl className="m-0 mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm phone:mt-1 phone:text-2xs">
    {facts.map(([what, is], i) => (
      <div key={i} className="contents">
        <dt className="opacity-70">{what}</dt>
        <dd className="m-0">{is}</dd>
      </div>
    ))}
  </dl>
);

/** What waits for the player to choose something, each behind a golden button. */
function PendingChoices({ g, c }: MapProps) {
  const pick = shipPick(c),
    { battle } = c.state;
  return (
    <>
      {c.newAce && (
        <Button id="map-ace" className="self-start border-gold! text-gold" onClick={() => g.campaign.showList('ace')}>
          Choose a perk for {c.newAce.ship.name}
        </Button>
      )}
      {pick && (
        <Button id="map-pick" className="self-start border-gold! text-gold" onClick={() => g.campaign.showList('pick')}>
          Choose a ship from {inSentence(pick.faction.name)}
        </Button>
      )}
      {modChoices(c).length > 0 && !battle && (
        <Button id="map-mod" className="self-start border-gold! text-gold" onClick={() => g.campaign.showList('ark')}>
          Pick a mod for the ark
        </Button>
      )}
      {c.choices.length > 0 && !battle && (
        <Button
          id="map-improve"
          className="self-start border-gold! text-gold"
          onClick={() => g.campaign.showImprovements('')}
        >
          Choose an improvement
        </Button>
      )}
    </>
  );
}

/** What can be done at the hex, and what the ark can do anywhere. */
function MapActions({ g, c }: MapProps) {
  const { battle } = c.state;
  return (
    <div className="flex flex-wrap gap-2 phone:gap-1.5">
      {actionsAt(c, g.campaign.cursor).map((a, i) => (
        <ActionButton key={a.id} g={g} a={a} first={!i} />
      ))}
      {c.canProbe && (
        <Button
          id="map-aim"
          title="A probe flies straight and uncovers every hex it crosses"
          onClick={() => g.campaign.aimProbe(true)}
        >
          Send a probe <small>({c.probes.left} left)</small>
        </Button>
      )}
      {!battle && (
        <Button id="map-build" onClick={() => g.campaign.showList('ships')}>
          Build ships
        </Button>
      )}
      {!battle && c.rules.arkMods.list.length > 0 && (
        <Button id="map-ark" onClick={() => g.campaign.showList('ark')}>
          Improve the ark
        </Button>
      )}
    </div>
  );
}

/** Who flies the battles to come: one player, two at this keyboard, or the ark's crew. */
const WhoFlies = ({ g }: GameProps) => (
  <SwitchRow id="who-flies" label="Battles">
    {/* (Two need a keyboard.) */}
    <SwitchButton
      className="px-2 phone:px-1"
      pressed={!g.campaign.crewFlies && !g.campaign.twoFly}
      onClick={() => g.campaign.setWhoFlies('one')}
    >
      {g.touchOnly ? 'You fly' : 'One flies'}
    </SwitchButton>
    {!g.touchOnly && (
      <SwitchButton
        className="px-2 phone:px-1"
        pressed={g.campaign.twoFly}
        title="A second player at this keyboard flies along"
        onClick={() => g.campaign.setWhoFlies('two')}
      >
        Two fly
      </SwitchButton>
    )}
    <SwitchButton
      className="px-2 phone:px-1"
      pressed={g.campaign.crewFlies}
      onClick={() => g.campaign.setWhoFlies('crew')}
    >
      {g.touchOnly ? 'Your crew flies' : 'Crew flies'}
    </SwitchButton>
  </SwitchRow>
);

/** The player picks a way for a probe on the map. */
function ProbePanel({ g, c }: MapProps) {
  const {
    probes: { left, extra = 0 },
    ark: { probes: carried },
    rules: {
      probes: { every },
    },
  } = c;
  return (
    <>
      <div id="hex-info">
        <h2 className="m-0 text-xl phone:text-md">Send a probe</h2>
        <p className="m-0 mt-0.5">{PROBE_TEXT}</p>
        <p className="m-0 mt-2 opacity-75">
          {left - extra} of {carried} left{extra > 0 && `, and ${extra} more that you bought`}. A new one takes{' '}
          {turnsText(every)}.
        </p>
      </div>
      <div className="flex flex-wrap gap-2 phone:gap-1.5">
        {actionsAt(c, g.campaign.cursor, true).map((a, i) => (
          <ActionButton key={a.id} g={g} a={a} first={!i} />
        ))}
        <KeyButton id="map-aim-off" g={g} act={g.campaign.putAway}>
          Keep it
        </KeyButton>
      </div>
    </>
  );
}

/** The quests that the player has taken on: what is next, and how long there is for it. Pressing one shows where on the map. */
function QuestList({ g, c }: MapProps) {
  const quests = questsOf(c);
  if (!quests.length) return null;
  return (
    <section id="quests" className="flex flex-col gap-1.5">
      <ListHeading>
        Your quests, {quests.length} of {c.rules.quests.carried}
      </ListHeading>
      {quests.map((q) => (
        <QuestCard key={q.id} g={g} c={c} q={q} />
      ))}
    </section>
  );
}

function QuestCard({ g, c, q }: MapProps & { q: QuestState }) {
  const left = (q.lent?.back ?? q.held ?? q.until) - c.state.turn,
    lent = q.lent && g.shipById(q.lent.id)!.name,
    isUrgent = !lent && q.held === undefined && left < 2,
    { name, odd } = cardOf(c, q.id);
  return (
    <Button
      type="button"
      title="Show it on the map"
      onClick={() => g.campaign.pointAt(lookAt(c, q))}
      className="rounded-md border border-line bg-field px-2.5 py-1.5 text-left hover:border-card-hover phone:py-1"
    >
      <span className="flex items-baseline justify-between gap-2">
        <b>{name}</b>
        <span className={cx('text-xs whitespace-nowrap phone:text-2xs', isUrgent ? 'text-error' : 'text-gold')}>
          {questTime(left, !!lent)}
        </span>
      </span>
      <Detail>{lent ? `The ${lent} is away.` : questText(c, q, stepOf(c, q).text)}</Detail>
      {q.signal && <Detail>{signalText(c, q)}</Detail>}
      {!!q.won && <Detail>{roundText(c, q, q.won)}</Detail>}
      {odd && <Detail>{oddText(c)}</Detail>}
    </Button>
  );
}

/** How many turns are left for a quest, or until the ship that it has comes back. */
function questTime(left: number, isLent: boolean): string {
  if (isLent) return `Back in ${turnsText(left)}`;
  return left > 0 ? `${turnsText(left)} left` : 'Last turn';
}

/** Which round of a quest's fight is next, once so many are `won`. */
const roundText = (c: Campaign, q: QuestState, won: number): string =>
  `Round ${won + 1} of ${roundsOf(c, q)} is next${q.entered ? `, for ${enteredText(c, q.entered)}` : ''}.`;

/** The small buttons of the fleet. */
const SMALL = 'px-1.5 py-0.5 text-xs whitespace-nowrap phone:text-2xs';

/**
 * Sends people from the ark: `need` of them, if it has that many. It goes once nobody is needed (or `offered` says so), but not
 * from under the keyboard's focus: a second Enter would end the turn.
 */
function CrewButton({
  need,
  has,
  offered = need > 0,
  label = 'Crew',
  title,
  className,
  onClick,
  ...props
}: Omit<ComponentProps<typeof Button>, 'onClick'> & {
  need: number;
  has: number;
  offered?: boolean;
  label?: string;
  onClick: () => void;
}) {
  const [kept, keep] = useState(false),
    off = !need || !has;
  if (!offered && !kept) return null;
  return (
    <Button
      {...props}
      title={need ? title : undefined}
      className={cx(SMALL, 'aria-disabled:opacity-45', className)}
      disabled={off && !kept}
      aria-disabled={(off && kept) || undefined}
      onBlur={(e) => {
        if (e.currentTarget !== document.activeElement /* the window lost it, which gives it back */) keep(false);
      }}
      onClick={(e) => {
        if (off) return;
        keep(e.currentTarget === document.activeElement);
        onClick();
      }}
    >
      {need ? `${label} +${Math.min(need, has)}` : 'Full'}
    </Button>
  );
}

/** Who flies the ship at a place in the fleet. `wing`: how many of it fly at a time. */
function roleText(g: Game, at: number, wing: number): string {
  if (at < (g.campaign.twoFly ? 2 : 0)) return `Player ${at + 1}`;
  if (!at && !g.campaign.crewFlies) return 'You';
  return at < wing ? 'Wing' : 'Reserve';
}

/** The fleet: who flies, who waits in reserve, and the crew each ship has left. */
function FleetList({ g, c }: MapProps) {
  const { fleet, crew } = c.state,
    wing = c.launches,
    short = fleet.map((f) => c.shortOf(f)).filter((n) => n > 0),
    all = short.reduce((sum, n) => sum + n, 0);
  return (
    <section id="fleet" className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <ListHeading>
          Your fleet,{' '}
          {fleet.length > c.ark.docks
            ? `${fleet.length} ships, ${c.ark.docks} docks`
            : `${fleet.length} of ${c.ark.docks} docks`}
        </ListHeading>
        {/* (No taller than the line it is on, so that the ships below stay where they are when it comes and goes.) */}
        {!c.state.battle && (
          <CrewButton
            id="map-crew-all"
            label="Crew all"
            className="-my-1"
            need={all}
            offered={short.length > 1}
            has={crew}
            title={`Send up to ${all} people from the ark, to the first ships of your fleet first`}
            onClick={() => g.campaign.onFleet((x) => x.fillAll())}
          />
        )}
      </div>
      {fleet.length === 0 && <p className="m-0">{shipsLeft(c) ? 'No others. Build some.' : 'No ships. Build some.'}</p>}
      <CardList className="m-0 flex-none list-none overflow-visible p-0">
        {fleet.map((f, i) => (
          <FleetCard key={i} g={g} c={c} f={f} role={roleText(g, i, wing)} at={i} />
        ))}
      </CardList>
      {(c.state.waiting ?? []).map((ace, i) => (
        <p key={i} className="m-0 text-sm phone:text-2xs">
          <span className="text-gold">★ {ace.name}</span> waits for a ship.
        </p>
      ))}
    </section>
  );
}

/** More than this don't fit under a ship's picture. */
const MOST_STARS = 4;

/** What a screen reader calls a ship of the fleet in the names of its buttons: two of a kind are told apart by their docks. */
function dockName(c: Campaign, ship: FleetShip): string {
  const { name } = c.builtAs(ship);
  return c.state.fleet.filter((other) => c.builtAs(other).name === name).length > 1
    ? `${name} in dock ${c.state.fleet.indexOf(ship) + 1}`
    : name;
}

function FleetCard({
  g,
  c,
  f,
  role,
  at,
}: MapProps & {
  f: FleetShip;
  role: string;
  /** Its place in the fleet. */
  at: number;
}) {
  const s = c.builtAs(f),
    perks = c.perksOf(f),
    kind = g.shipById(f.id)!.name,
    pilotColor = g.campaign.twoFly && at < 2 ? pilotColors(g)[at] : undefined;
  return (
    <Card data-tip-ship={s.id} data-tip-own={c.state.fleet.indexOf(f)} className="flex items-center gap-2 px-2! py-1!">
      <span className="relative flex-none">
        <ShipPicture g={g} s={g.shipById(f.id)!} className="block size-9 phone:size-7" />
        <WinMark c={c} f={f} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold">
          {f.name && (
            <span className="text-gold" title={`An ace. Kind of ship: ${kind}. Battles won: ${f.wins ?? 0}`}>
              ★ <span className="sr-only">Ace, {kind}: </span>
            </span>
          )}
          {s.name}
        </div>
        <div
          className="flex flex-wrap items-center gap-x-1.5 text-xs whitespace-nowrap phone:text-2xs" /* (who flies it goes on a line of its own where there is no room) */
        >
          <span className="block h-1.5 max-w-14 min-w-4 flex-1 overflow-hidden rounded-sm bg-track">
            <span className="block h-full bg-crew" style={{ width: `${(100 * f.crew) / s.crew}%` }} />
          </span>
          {f.crew} / {s.crew}{' '}
          <span
            className={pilotColor ? 'font-semibold' : 'opacity-60'}
            style={pilotColor ? { color: pilotColor } : undefined}
          >
            {role}
          </span>
        </div>
        {(perks.length > 0 || c.improvementsOf(s.id).length > 0) && (
          <div className="mt-0.5 leading-none">
            <Improvements c={c} id={s.id} own={perks} />
          </div>
        )}
      </div>
      <span data-no-tip className="flex flex-none gap-1">
        {!c.state.battle && <FleetButtons g={g} c={c} f={f} at={at} />}
      </span>
    </Card>
  );
}

/** The colours of two players who fly along, as in the battle. */
const pilotColors = (g: Game) => g.config.game.render.teamColors.blue;

/** Over the picture of a ship of the fleet: how many wins it has of those it takes to be an ace, or an ace to get another perk. */
function WinMark({ c, f }: { c: Campaign; f: FleetShip }) {
  const { wins = 0, name } = f,
    needed = name ? c.nextRank(f) : c.winsForAce;
  if (!needed || !(name || wins)) return null;
  return (
    <span
      className="absolute inset-x-0 -bottom-0.5 text-center text-2xs leading-none tracking-tighter whitespace-nowrap text-gold"
      title={`${wins} of ${needed} wins: then it ${name ? 'gets another perk' : 'is an ace'}`}
    >
      <span className="sr-only">
        {wins} of {needed} wins{' '}
      </span>
      <span aria-hidden="true">
        {name || needed > MOST_STARS ? `${wins}/${needed}` : <WinStars wins={wins} of={needed} />}
      </span>
    </span>
  );
}

const WinStars = ({ wins, of }: { wins: number; of: number }) => (
  <>
    {'★'.repeat(wins)}
    <span className="opacity-35">{'★'.repeat(Math.max(0, of - wins))}</span>
  </>
);

/** What can be done with a ship of the fleet between battles: fill it up, and say who flies it. */
function FleetButtons({ g, c, f, at }: MapProps & { f: FleetShip; at: number }) {
  const { twoFly } = g.campaign,
    { crew, fleet } = c.state,
    short = c.shortOf(f),
    called = dockName(c, f);
  return (
    <>
      <CrewButton
        need={short}
        has={crew}
        title={`Send up to ${short} people from the ark`}
        aria-label={short ? `Crew +${Math.min(short, crew)}, ${called}` : `Full, ${called}`}
        onClick={() => g.campaign.onFleet((x) => x.fill(f))}
      />
      {twoFly &&
        fleet.length > 1 &&
        ([0, 1] as const).map((p) => <PilotButton key={p} g={g} c={c} f={f} at={at} p={p} />)}
      {!twoFly && at > 0 && (
        <Button
          className={SMALL}
          title="Put this ship first: the one you fly"
          aria-label={`Lead with the ${called}`}
          onClick={() => g.campaign.onFleet((x) => x.lead(f))}
        >
          Lead
        </Button>
      )}
    </>
  );
}

/** Player p, of two, flies this ship. */
const PilotButton = ({ g, c, f, at, p }: MapProps & { f: FleetShip; at: number; p: 0 | 1 }) => (
  <Button
    className={cx(
      SMALL,
      'font-bold text-(--pc) aria-pressed:border-(--pc) aria-pressed:bg-(--pc) aria-pressed:text-black',
    )}
    style={playerColor(pilotColors(g)[p])}
    aria-pressed={at === p}
    aria-label={`Player ${p + 1} flies the ${dockName(c, f)}`}
    title={`Player ${p + 1} flies this one`}
    onClick={() => g.campaign.onFleet((x) => x.assign(f, p))}
  >
    P{p + 1}
  </Button>
);

/** How many docks are free (which the row of docks shows too), or that an ace who waited has the ship just built, in no more lines than that. */
const buildText = (g: Game, { ark: { docks }, state: { fleet, metal, crew } }: Campaign) => {
  const { boardedNow } = g.campaign,
    boarded = boardedNow && outcomeText(boardedNow, (id) => g.shipById(id), []);
  return `${boarded || (fleet.length >= docks ? 'All docks are taken.' : `${docks - fleet.length} of ${docks} docks are free.`)} You have ${goodsText({ metal, crew }) || 'nothing left'}.`;
};

/** How long a new ship takes to its dock, in ms: until the clunk of its sound (dockShip in config/sound.json). */
const DOCKING_MS = 500;
/** The docks stay in sight while the list scrolls under them, unless there are more than this: they would take too much of the panel. */
const MOST_IN_SIGHT = 12;

/** A ship that has just been built flies to its dock from `from`, where its picture was in the list. */
function flyIn(ship: Element, from: DOMRect): void {
  const to = ship.getBoundingClientRect(),
    x = from.x + from.width / 2 - to.x - to.width / 2,
    y = from.y + from.height / 2 - to.y - to.height / 2,
    k = from.width / to.width;
  ship.animate(
    [
      { transform: `translate(${x}px, ${y}px) scale(${k})` },
      { transform: `translate(${x * 0.6}px, ${y * 0.45}px) scale(${k * 1.35})` },
      { transform: 'none' },
    ],
    { duration: DOCKING_MS, easing: 'ease-in-out' },
  );
}

/** A dock glows as a ship comes into it, after `delay` ms. */
function flashDock(dock: Element, delay: number): void {
  dock.animate(
    [
      { boxShadow: '0 0 0 2px var(--color-gold), 0 0 20px var(--color-gold)' },
      { boxShadow: '0 0 0 0 transparent, 0 0 0 transparent' },
    ],
    { duration: 900, delay, easing: 'ease-out' },
  );
}

/** While the docks are `sticky`, a button under them that Tab goes back to comes out from there. */
function useRoomUnderDocks(list: RefObject<HTMLUListElement | null>, sticky: boolean): void {
  useLayoutEffect(() => {
    if (!sticky) return;
    const docks = list.current!,
      panel = docks.closest<HTMLElement>('#map-panel')!;
    const watch = new ResizeObserver(() => {
      panel.style.scrollPaddingTop = `${docks.offsetHeight + 4}px`;
    });
    watch.observe(docks);
    return () => {
      watch.disconnect();
      panel.style.scrollPaddingTop = '';
    };
  }, [sticky]);
}

/** A ship that has just been built flies to its dock. */
function useArrivals(list: RefObject<HTMLUListElement | null>, fleet: readonly FleetShip[]): void {
  const had = useRef(fleet.length);
  useLayoutEffect(() => {
    const built = fleet.length > had.current;
    had.current = fleet.length;
    const dock = list.current?.children[fleet.length - 1],
      ship = dock?.firstElementChild;
    if (!built || !dock || !ship) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const from = document
      .querySelector(`[data-builds="${CSS.escape(fleet.at(-1)!.id)}"]`)
      ?.firstElementChild?.getBoundingClientRect();
    if (from && !still && ship.tagName === 'IMG' /* drawn by now */) flyIn(ship, from);
    flashDock(dock, still ? 0 : DOCKING_MS);
  }, [fleet.length]);
}

/** The ark's docks with the ships in them, over the list of ships to build. One just built flies there from its row of the list. */
function Docks({ g, c }: MapProps) {
  const { fleet } = c.state,
    list = useRef<HTMLUListElement>(null),
    slots = Math.max(c.ark.docks, fleet.length),
    sticky = slots <= MOST_IN_SIGHT;
  useRoomUnderDocks(list, sticky);
  useArrivals(list, fleet);
  return (
    <ul
      ref={list}
      id="docks"
      aria-label="Your ships"
      className={cx(
        '-mx-1 m-0 flex list-none flex-wrap gap-1.5 bg-panel p-1',
        sticky && 'sticky -top-3 z-1 phone:-top-2',
      )}
    >
      {Array.from({ length: slots }, (_, i) => {
        const s = fleet[i] && g.shipById(fleet[i].id);
        return s ? (
          <li
            key={i}
            title={fleet[i].name ?? s.name}
            className="size-11 rounded-md border border-card-hover bg-field p-0.5 phone:size-8"
          >
            <ShipPicture g={g} s={s} className="block size-full" />
          </li>
        ) : (
          <li key={i} aria-hidden="true" className="size-11 rounded-md border border-dashed border-edge phone:size-8" />
        );
      })}
    </ul>
  );
}

/** The ships the ark has blueprints of, and what each takes. */
function BuildList({ g, c }: MapProps) {
  const ships = c.state.blueprints
    .flatMap((id) => g.shipById(id) ?? [])
    .sort((a, b) => c.costOf(a.id).metal - c.costOf(b.id).metal || a.score - b.score);
  const scans = Object.keys(c.state.scans ?? {}).flatMap((id) => g.shipById(id) ?? []);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-xl phone:text-md">Build ships</h2>
        <KeyButton id="map-build-done" g={g} act={g.campaign.putAway}>
          Done
        </KeyButton>
      </div>
      {/* (Two lines high whatever it says, and the rows and buttons below as large as they get: what is under the mouse stays there as the ark runs out.) */}
      <p className="m-0 min-h-[2.8em] text-sm opacity-75 phone:text-2xs">{buildText(g, c)}</p>
      <Docks g={g} c={c} />
      <CardList className="m-0 flex-none list-none overflow-visible p-0">
        {ships.map((s) => (
          <ShipToBuild key={s.id} g={g} c={c} s={s} />
        ))}
      </CardList>
      {scans.length > 0 && <Scans g={g} c={c} scans={scans} />}
    </>
  );
}

/** One of them, with what it takes of what the ark has. */
function ShipToBuild({ g, c, s }: MapProps & { s: ShipConfig }) {
  const { metal, crew } = c.state,
    need = c.costOf(s.id),
    { aboard } = c.crewFor(s.id),
    all = c.builtOf(s.id).crew,
    isShort = aboard > 0 && aboard < all;
  return (
    <Card data-builds={s.id} data-tip-ship={s.id} data-tip-own="" className="flex items-center gap-2 px-2! py-1!">
      <ShipPicture g={g} s={s} className="size-11 phone:size-8" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">
          {s.name} <Badge title="Balance score">{scoreText(s.score)}</Badge> <Improvements c={c} id={s.id} />
        </div>
        <Detail>
          <span
            data-longest={`${need.metal} metal, ${all} of ${all} crew`}
            className="grid *:[grid-area:1/1] before:invisible before:[grid-area:1/1] before:content-[attr(data-longest)]"
          >
            <span>
              <Cost n={need.metal} have={metal} what="metal" />,{' '}
              {isShort ? (
                <span
                  className="text-gold"
                  title="It takes everyone the ark has left, and flies without a full crew until you send more"
                >
                  {aboard} of {all} crew
                </span>
              ) : (
                <Cost n={need.crew} have={crew} what="crew" />
              )}
            </span>
          </span>
        </Detail>
      </div>
      <span data-no-tip>
        <HoldButton
          g={g}
          action={`build ${s.id}`}
          aria-disabled={!c.canBuild(s.id)}
          steady
          className="px-2.5 py-1 whitespace-nowrap aria-disabled:opacity-45"
          aria-label={`Build the ${s.name} (hold)`}
        >
          Build
        </HoldButton>
      </span>
    </Card>
  );
}

const Cost = ({ n, have, what }: { n: number; have: number; what: string }) => (
  <span className={cx(n > have && 'text-error')}>
    {n} {what}
  </span>
);

/** The ships that the ark has scans of, but not enough to build them. */
const Scans = ({ g, c, scans }: MapProps & { scans: readonly ShipConfig[] }) => (
  <section id="scans">
    <ListHeading className="mb-1.5">Scans: beat {c.rules.blueprints.scans} of a kind to build it</ListHeading>
    <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
      {scans.map((s) => (
        <li
          key={s.id}
          data-tip-ship={s.id}
          title={s.name}
          className="relative cursor-help rounded-md border border-line bg-field p-0.5"
        >
          <ShipPicture g={g} s={s} className="block size-11 phone:size-8" />
          <ScanMark c={c} s={s} />
        </li>
      ))}
    </ul>
  </section>
);

const Pips = ({ level, of }: { level: number; of: number }) => (
  <span title={`Level ${level} of ${of}`} className="text-xs tracking-widest text-gold">
    <span className="sr-only">
      Level {level} of {of}
    </span>
    <span aria-hidden="true">{Array.from({ length: of }, (_, i) => (i < level ? '●' : '○')).join('')}</span>
  </span>
);

/** The mods that the player may pick one of. */
function ModChoices({ g, c, choices }: MapProps & { choices: ArkMod[] }) {
  const full = freeSlots(c) < 1;
  return (
    <section id="mod-choices" className="flex flex-col gap-1.5">
      <ListHeading>Pick one, for nothing</ListHeading>
      <CardList className="m-0 flex-none list-none overflow-visible p-0">
        {choices.map((mod) => (
          <ModChoice key={mod.id} g={g} c={c} mod={mod} />
        ))}
      </CardList>
      {full && choices.some((m) => !levelOf(c, m.id)) && (
        <Hint className="text-sm phone:text-2xs">No slot is free. Take a mod out first, if you want a new one.</Hint>
      )}
      <Button
        id="mod-skip"
        data-for={`offer ${c.state.modOffers?.length}`}
        className="self-start"
        onClick={() => g.campaign.skipMods()}
      >
        None of these, for {c.rules.arkMods.instead} metal
      </Button>
    </section>
  );
}

function ModChoice({ g, c, mod }: MapProps & { mod: ArkMod }) {
  const level = levelOf(c, mod.id),
    { good, bad } = modHints(c, mod),
    may = canPickMod(c, mod.id);
  return (
    <li>
      <Button
        type="button"
        id={`mod-pick-${mod.id}`}
        data-for={`${mod.id} ${c.state.modOffers?.length}`}
        aria-disabled={!may}
        onClick={() => g.campaign.pickMod(mod.id)}
        className="flex w-full items-start gap-2.5 rounded-md border border-line bg-field px-2.5 py-2 text-left hover:border-card-hover aria-disabled:border-dashed phone:py-1"
      >
        <Icon d={mod.icon} className="size-6 flex-none text-gold phone:size-5" />
        <span className="min-w-0">
          <b className="block">
            {mod.name}
            {mod.rare && (
              <>
                {' '}
                <Badge>Rare</Badge>
              </>
            )}
            {level > 0 && <span className="font-normal text-gold"> up to level {level + 1}</span>}
          </b>
          <Detail>{modText(c, mod, level + 1)}</Detail>
          {good.map((text) => (
            <Detail key={text} className="text-crew opacity-100!">
              {text}
            </Detail>
          ))}
          {bad.map((text) => (
            <Detail key={text} className="text-error opacity-100!">
              {text}
            </Detail>
          ))}
        </span>
      </Button>
    </li>
  );
}

/** A mod in its slot: what it does, what it would do a level up, and what that takes. */
function ModCard({ g, c, one: { mod, level } }: MapProps & { one: ModAboard }) {
  const cost = raisingCost(c, mod.id),
    off = switchedOffBy(c, mod),
    back = refundOf(c, mod.id),
    now = off.length ? '' : modNow(c, mod);
  return (
    <Card className="px-2.5! py-1.5!">
      <div className="flex items-center gap-2.5">
        <Icon
          d={mod.icon}
          className={cx(
            'size-6 flex-none phone:size-5',
            off.length || isForOnePlayer(c, mod) ? 'opacity-45' : 'text-gold',
          )}
        />
        <b className="min-w-0 flex-1">{mod.name}</b>
        {mod.rare ? <Badge>Rare</Badge> : <Pips level={level} of={mod.levels.length} />}
      </div>
      <Detail>{modText(c, mod, level)}</Detail>
      {now && <Detail className="text-gold opacity-100!">{now}</Detail>}
      {off.length > 0 && (
        <Detail className="text-error opacity-100!">Switched off by {listed(off.map((m) => m.name))}.</Detail>
      )}
      {isForOnePlayer(c, mod) && <Detail className="text-error opacity-100!">{ONE_PLAYER}</Detail>}
      {cost !== null && (
        <Detail className="mt-1">
          <b>Level {level + 1}:</b> {modText(c, mod, level + 1)}
        </Detail>
      )}
      <div className="mt-1.5 flex items-center justify-between gap-2">
        {/* (Still a button once it is as high as it goes, or the keyboard would lose its place. One with a single level never was.) */}
        {mod.levels.length > 1 && (
          <Button
            id={`mod-raise-${mod.id}`}
            data-for={`level ${level}`}
            aria-disabled={!canRaise(c, mod.id)}
            className="px-2.5 py-1 whitespace-nowrap aria-disabled:opacity-45"
            aria-label={
              cost === null
                ? `${mod.name} is at its highest level`
                : `Raise ${mod.name} to level ${level + 1}, for ${cost} metal`
            }
            onClick={() => g.campaign.raiseMod(mod.id)}
          >
            {cost === null ? 'Highest level' : `Raise: ${cost} metal`}
          </Button>
        )}
        <HoldButton
          g={g}
          action={`take out ${mod.id}`}
          id={`mod-out-${mod.id}`}
          className={cx(SMALL, 'ml-auto')}
          title={back ? `${back} metal comes back` : 'Nothing comes back'}
          aria-label={`Take out ${mod.name} (hold)${back ? `, ${back} metal comes back` : ''}`}
        >
          Take out{back > 0 && ` (+${back})`}
        </HoldButton>
      </div>
    </Card>
  );
}

/** The ark's slots: what there is to pick for them, what is in them, and what goes well together. */
function ArkList({ g, c }: MapProps) {
  const choices = modChoices(c),
    aboard = modsAboard(c),
    pairs = pairsOf(c),
    said = [g.campaign.improvedNow, news(g)].filter(Boolean).join(' ');
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-xl phone:text-md">The ark's mods</h2>
        <KeyButton id="map-ark-done" g={g} act={g.campaign.putAway}>
          {choices.length ? 'Later' : 'Done'}
        </KeyButton>
      </div>
      <p className="m-0 text-sm opacity-75 phone:text-2xs">{slotsText(c)}</p>
      {said && (
        <p id="mods-said" className="m-0 text-sm text-gold phone:text-2xs">
          {said}
        </p>
      )}
      {choices.length > 0 && <ModChoices g={g} c={c} choices={choices} />}
      <section id="mods" className="flex flex-col gap-1.5">
        <ListHeading>Aboard</ListHeading>
        <CardList className="m-0 flex-none list-none overflow-visible p-0">
          {aboard.map((one) => (
            <ModCard key={one.mod.id} g={g} c={c} one={one} />
          ))}
          {Array.from({ length: freeSlots(c) }, (_, i) => (
            <li
              key={i}
              className="rounded-md border border-dashed border-edge px-2.5 py-2 text-sm opacity-60 phone:py-1 phone:text-2xs"
            >
              Empty slot
            </li>
          ))}
        </CardList>
      </section>
      {pairs.length > 0 && (
        <section id="mod-pairs" className="flex flex-col gap-1">
          <ListHeading>Good together</ListHeading>
          {pairs.map(({ mods, text }) => (
            <Detail key={text}>
              <b className="text-crew">{listed(mods.map((m) => m.name))}:</b> {text}.
            </Detail>
          ))}
        </section>
      )}
    </>
  );
}

const Wares = ({ children }: { children: ReactNode }) => (
  <CardList className="m-0 flex-none list-none overflow-visible p-0">{children}</CardList>
);

/** On the button of something that the ark has found elsewhere since. */
const HAVE_IT = 'You have it';

/** The smugglers' market: today's deal, swaps, and the shop. What is sold stays in its place, so that nothing moves under the finger. */
function MarketPanel({ g, c }: MapProps) {
  const {
      place,
      rules: { swaps },
      stalls: { deal, shop, next, table },
    } = marketOf(c)!,
    open = onTheTable(c),
    said = news(g);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-xl phone:text-md">{place.name}</h2>
        <KeyButton id="map-market-done" g={g} act={g.campaign.putAway}>
          Done
        </KeyButton>
      </div>
      <p className="m-0 text-sm opacity-75 phone:text-2xs">{marketText(c)}</p>
      {/* (Room for two lines whether it says something or not, for the same reason.) */}
      <p id="market-said" className="m-0 min-h-[2.8em] text-sm text-gold phone:text-2xs">
        {said || (deal && "One deal a turn, friend. This is today's.")}
      </p>
      {deal && (
        <>
          <ListHeading>Today's deal</ListHeading>
          <Wares>
            <LotCard g={g} c={c} lot={deal} id="deal" />
          </Wares>
        </>
      )}
      {swaps.length > 0 && (
        <>
          <ListHeading>Swap</ListHeading>
          <Wares>
            {swaps.map((swap, i) => (
              <SwapCard key={i} g={g} c={c} swap={swap} i={i} />
            ))}
          </Wares>
        </>
      )}
      {table.length > 0 && (
        <>
          <ListHeading>Blueprints for one of yours, {newGoodsText(c, next)}</ListHeading>
          <Wares>
            {table.map(({ ship: id, swapped }) => (
              <PlansCard key={id} g={g} c={c} id={id} gone={goneWord(swapped && 'Swapped', open.includes(id))} />
            ))}
          </Wares>
        </>
      )}
      {shop.length > 0 && (
        <>
          <ListHeading>For sale, {newGoodsText(c, next)}</ListHeading>
          <Wares>
            {shop.map((lot, i) => (
              <LotCard key={i} g={g} c={c} lot={lot} id={`buy-${i}`} />
            ))}
          </Wares>
        </>
      )}
    </>
  );
}

/** What the button of a thing says once it is not to be had any more: that it was `taken`, in a word, or is of no use to the ark now. '' if it is to be had. */
const goneWord = (taken: string | false | undefined, isOpen: boolean): string => taken || (isOpen ? '' : HAVE_IT);

/** Today's deal, or something for sale. */
function LotCard({ g, c, lot, id }: MapProps & { lot: Lot; id: string }) {
  const { name, detail } = lotText(c, lot),
    { blueprint } = lot.gives,
    ship = blueprint && g.shipById(blueprint),
    deals = id === 'deal',
    price = goodsText(lot.takes) || 'Free',
    about = deals ? [detail, `for ${price}`].filter(Boolean).join(', ') : detail,
    gone = goneWord(lot.sold && 'Sold', isOfUse(c, lot));
  return (
    <Card data-tip-ship={blueprint} className={cx('flex items-center gap-2 px-2! py-1!', deals && 'border-gold!')}>
      {ship && <ShipPicture g={g} s={ship} className="size-11 flex-none phone:size-8" />}
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{name}</div>
        {about && <Detail>{about}</Detail>}
      </div>
      <span data-no-tip>
        <Button
          id={`market-${id}`}
          aria-disabled={!canBuy(c, lot)}
          className="px-2.5 py-1 aria-disabled:opacity-45"
          aria-label={gone ? `${name}: ${gone}` : `${name}, for ${price}`}
          onClick={() => {
            if (canBuy(c, lot)) g.campaign.onMap((x) => buy(x, lot));
          }}
        >
          {gone || (deals ? 'Take it' : price)}
        </Button>
      </span>
    </Card>
  );
}

/** Goods for other goods: the swap with this number. */
const SwapCard = ({
  g,
  c,
  swap: { takes, gives },
  i,
}: MapProps & { swap: CampaignMarket['swaps'][number]; i: number }) => (
  <Card className="flex items-center gap-2 px-2! py-1!">
    <div className="min-w-0 flex-1">
      <span className="font-semibold">{goodsText(gives)}</span>{' '}
      <span className="text-sm opacity-75 phone:text-2xs">for {goodsText(takes)}</span>
    </div>
    <Button
      id={`market-swap-${i}`}
      aria-disabled={!canPay(c, takes)}
      className="px-2.5 py-1 aria-disabled:opacity-45"
      aria-label={`Swap ${goodsText(takes)} for ${goodsText(gives)}`}
      onClick={() => {
        if (canPay(c, takes)) g.campaign.onMap((x) => swapGoods(x, i));
      }}
    >
      Swap
    </Button>
  </Card>
);

/** A blueprint to be had for one of the player's, and once it is picked, those to give. */
function PlansCard({ g, c, id, gone }: MapProps & { id: string; gone: string }) {
  const s = g.shipById(id)!,
    picked = id === g.campaign.wanted,
    offer = picked ? `Keep mine, and not the ${s.name}` : `Swap a blueprint for the ${s.name}`,
    label = gone ? `${s.name}: ${gone}` : offer;
  return (
    <Card data-tip-ship={id} className={cx('px-2! py-1!', picked && 'border-gold!')}>
      <div className="flex items-center gap-2">
        <ShipPicture g={g} s={s} className="size-11 flex-none phone:size-8" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{s.name}</div>
          <Detail>for a blueprint you can spare</Detail>
        </div>
        <span data-no-tip>
          <Button
            id={`market-plans-${id}`}
            aria-expanded={gone ? undefined : picked}
            aria-disabled={!!gone}
            className="px-2.5 py-1 aria-disabled:opacity-45"
            aria-label={label}
            onClick={() => {
              if (!gone) g.campaign.wantPlans(picked ? null : id);
            }}
          >
            {gone || (picked ? 'Keep mine' : 'Swap')}
          </Button>
        </span>
      </div>
      {picked && <PlansToGive g={g} c={c} wanted={id} />}
    </Card>
  );
}

/** The player's own blueprints, to give one of for the one they want. */
function PlansToGive({ g, c, wanted }: MapProps & { wanted: string }) {
  const mine = c.state.blueprints.flatMap((id) => g.shipById(id) ?? []).sort((a, b) => a.score - b.score);
  return (
    <div data-no-tip className="mt-1.5 flex flex-col gap-1.5">
      <Detail>Which one do you give? You can't build it any more, but the ships you have stay.</Detail>
      <div className="flex flex-wrap gap-1.5">
        {mine.map((m) => (
          <Button
            key={m.id}
            id={`market-give-${m.id}`}
            className={SMALL}
            onClick={() => {
              g.campaign.onMap((x) => {
                document.getElementById(`market-plans-${wanted}`)?.focus(); /* (its own button goes) */
                return swapPlans(x, wanted, m.id);
              });
            }}
          >
            {m.name} <Improvements c={c} id={m.id} />
          </Button>
        ))}
      </div>
    </div>
  );
}

const tradeText = (c: Campaign): string => {
  const { captain } = shipTrade(c)!;
  return `Which ship do you give ${captain.name}? It goes with its crew, and you get the ${c.ships.find((s) => s.id === captain.id)!.name}, captain and all.`;
};

/** The player picks a ship of the fleet to give a rival captain for theirs. */
function TradePanel({ g, c }: MapProps) {
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-xl phone:text-md">Trade ships</h2>
        <KeyButton id="map-trade-off" g={g} act={g.campaign.putAway}>
          Keep mine
        </KeyButton>
      </div>
      <p className="m-0">{tradeText(c)}</p>
      <CardList className="m-0 flex-none list-none overflow-visible p-0">
        {c.state.fleet.map((f, i) => {
          const s = c.builtAs(f),
            perks = c.perksOf(f);
          return (
            <Card key={i} data-tip-ship={f.id} data-tip-own={i} className="flex items-center gap-2 px-2! py-1!">
              <ShipPicture g={g} s={g.shipById(f.id)!} className="size-11 flex-none phone:size-8" />
              <div className="min-w-0 flex-1">
                <div className="font-semibold">
                  {f.name && (
                    <span className="text-gold" title="An ace">
                      ★{' '}
                    </span>
                  )}
                  {s.name} <Improvements c={c} id={f.id} own={perks} />
                </div>
                <Detail>
                  {f.crew} of {s.crew} crew
                </Detail>
              </div>
              <span data-no-tip>
                <Button
                  id={`trade-ship-${i}`}
                  className="px-2.5 py-1"
                  aria-label={`Give the ${dockName(c, f)}`}
                  onClick={() => g.campaign.tradeShip(f)}
                >
                  Give
                </Button>
              </span>
            </Card>
          );
        })}
      </CardList>
    </>
  );
}

/** What becomes of an ace if the ship is lost. */
function aceLossText(c: Campaign): string {
  const pods = Math.max(0, ...workingOf(c).map((m) => m.pods ?? 0));
  if (pods >= 1) return 'If the ship is lost, it gets home in its pod.';
  return pods ? 'If the ship is lost, it may get home in its pod.' : 'It is lost with the ship, so bring it home.';
}

const aceText = (c: Campaign, ship: FleetShip) => {
  const why = ship.perk
    ? `${ship.name} has won ${ship.wins} battles. Pick another perk for it.`
    : `${ship.name} is an ace. Pick a perk that is all its own.`;
  return `${why} ${aceLossText(c)}`;
};

/** A ship has won enough battles: which perk does it get? */
function AcePanel({ g, c }: MapProps) {
  const { ship, perks } = c.newAce!;
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-xl phone:text-md">★ {ship.name}</h2>
        <KeyButton id="map-ace-later" g={g} act={g.campaign.putAway}>
          Later
        </KeyButton>
      </div>
      <div className="flex items-center gap-2.5">
        <ShipPicture g={g} s={g.shipById(ship.id)!} className="size-14 flex-none phone:size-10" />
        <p className="m-0 text-sm opacity-75 phone:text-2xs">
          Your {g.shipById(ship.id)!.name}. {aceText(c, ship)}
        </p>
      </div>
      <CardList className="m-0 flex-none list-none overflow-visible p-0">
        {perks.map((one) => (
          <li key={one.id}>
            <Button
              type="button"
              id={`perk-${one.id}`}
              data-for={ship.name}
              onClick={() => g.campaign.choosePerk(one.id)}
              className="flex w-full items-center gap-2.5 rounded-md border border-line bg-field px-2.5 py-2 text-left hover:border-card-hover phone:py-1"
            >
              <Icon d={one.icon} className="size-6 text-gold phone:size-5" />
              <span className="min-w-0">
                <b className="block">{one.name}</b>
                <Detail>{one.description}</Detail>
              </span>
            </Button>
          </li>
        ))}
      </CardList>
    </>
  );
}

/** The player chooses which ship a faction shares. */
function PickPanel({ g, c }: MapProps) {
  const pick = shipPick(c)!,
    { faction, ships } = pick,
    said = news(g);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-xl phone:text-md" style={{ color: faction.color }}>
          {faction.name}
        </h2>
        <KeyButton id="map-pick-later" g={g} act={g.campaign.putAway}>
          Later
        </KeyButton>
      </div>
      {said && <p className="m-0 text-gold">{said}</p>}
      <p className="m-0 text-sm opacity-75 phone:text-2xs">{pickText(pick)}</p>
      <CardList className="m-0 flex-none list-none overflow-visible p-0">
        {ships.map((s) => (
          <li key={s.id}>
            <Button
              type="button"
              id={`pick-${s.id}`}
              data-tip-ship={s.id}
              onClick={() => g.campaign.pickShip(s.id)}
              className="flex w-full items-center gap-2.5 rounded-md border border-line bg-field px-2.5 py-2 text-left hover:border-card-hover phone:py-1"
            >
              <ShipPicture g={g} s={s} className="size-14 flex-none phone:size-10" />
              <span className="min-w-0">
                <b className="block">{s.name}</b>
                <Detail>
                  {listed([s.primary, s.secondary].flatMap((ab) => ab?.name ?? []))}. Building one takes{' '}
                  {c.costOf(s.id).metal} metal and {c.costOf(s.id).crew} crew.
                </Detail>
              </span>
            </Button>
          </li>
        ))}
      </CardList>
    </>
  );
}

/** The factions whose space the ark has come upon: how far they trust it, and what for. */
function TrustList({ c }: { c: Campaign }) {
  const known = knownFactions(c);
  if (!known.length) return null;
  return (
    <section id="trust" className="flex flex-col gap-1.5">
      <ListHeading>Who trusts you</ListHeading>
      {known.map((f) => {
        const { name, color, description } = factionCard(c, f.id);
        return (
          <div
            key={f.id}
            title={description}
            className="rounded-md border border-line bg-field px-2.5 py-1.5 phone:py-1"
          >
            <span className="flex items-baseline justify-between gap-2">
              <b style={{ color }}>{name}</b>
              <span className="text-xs whitespace-nowrap phone:text-2xs">
                <span aria-hidden="true" className="tracking-widest" style={{ color }}>
                  {SIZES.map((_, i) => (i < f.step ? '●' : '○')).join('')}
                </span>{' '}
                Trust {f.trust}
              </span>
            </span>
            <Detail>{nextShipText(c, f)}</Detail>
          </div>
        );
      })}
      <Detail>{trustText(c)}</Detail>
    </section>
  );
}

/** Over a ship's picture: how many scans of it the ark has, as long as it can't build one. */
function ScanMark({ c, s }: { c: Campaign; s: ShipConfig }) {
  const scans = c.scansOf(s.id);
  return (
    scans && (
      <span
        title="Scans: beat this many of a kind, and you can build it"
        className="absolute right-0 bottom-0 rounded-tl-sm bg-space/85 px-1 text-2xs leading-tight tabular-nums"
      >
        <span className="sr-only">Scans: {scansText(scans)}</span>
        <span aria-hidden="true">
          {scans.has}/{scans.needs}
        </span>
      </span>
    )
  );
}

/** What a blueprint has, as small pictures. */
const Improvements = ({
  c,
  id,
  own,
}: {
  c: Campaign;
  id: string;
  /** A ship's own, as an ace. */
  own?: readonly GauntletUpgrade[];
}) => (
  <span className="flex-none text-gold">
    {[
      ...(own ?? []),
      ...c.improvementsOf(id).map((one) =>
        one.graft
          ? {
              ...one,
              name: `${one.name}, a graft from the ${one.graft.from.name}`,
              description: 'In place of its own special',
            }
          : one,
      ),
    ].map((one, i) => (
      <span key={i} title={`${one.name}: ${one.description}`} className="mr-0.5 inline-block align-middle">
        <Icon d={one.icon} className="block size-3.5 phone:size-3" />
        <span className="sr-only">{one.name}</span>
      </span>
    ))}
  </span>
);

/** Why a blueprint can't take an improvement. `grafted`: it has a graft, perhaps one that a tweak hides. */
function whyNotImproved(
  ship: ShipConfig,
  one: Improvement,
  has: readonly Improvement[],
  room: number,
  grafted: boolean,
): string {
  if (room <= 0) return 'No room left';
  if (one.graft && grafted) return 'Has a graft already';
  if (has.filter((i) => i.id === one.id).length >= one.limit) return 'Has it already';
  if (one.room > room) return `Room for ${room}, and it takes ${one.room}`;
  if (!one.graft || !ship.secondary) return "Can't use it";
  return canGraft(ship, has, one)
    ? `Its ${has.find((i) => i.signature)?.name} needs its own special`
    : 'Its battery is too small for that';
}

/** The improvements there are to choose from, and the blueprints that can get the one that is picked. */
function ImproveList({ g, c }: MapProps) {
  const { choices } = c,
    picked = choices.find((one) => one.id === g.campaign.improving);
  const ships = c.state.blueprints
    .filter((id) => (!picked?.signature || picked.signature.ship === id) && picked?.graft?.from.id !== id)
    .flatMap((id) => g.shipById(id) ?? [])
    .sort((a, b) => a.score - b.score);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-xl phone:text-md">Improve a blueprint</h2>
        <KeyButton id="map-improve-later" g={g} act={g.campaign.putAway}>
          Later
        </KeyButton>
      </div>
      <p className="m-0 text-sm opacity-75 phone:text-2xs">
        Pick one of these, then the blueprint that gets it. Every ship of that kind has it from then on, those in your
        fleet too.
      </p>
      <CardList className="m-0 flex-none list-none overflow-visible p-0">
        {choices.map((one) => (
          <ImprovementChoice key={one.id} g={g} one={one} picked={one === picked} />
        ))}
      </CardList>
      {picked && (
        <div id="improve-ships">
          <CardList className="m-0 flex-none list-none overflow-visible p-0">
            {ships.map((s) => (
              <ShipToImprove key={s.id} g={g} c={c} s={s} one={picked} />
            ))}
          </CardList>
        </div>
      )}
    </>
  );
}

/** One of them. What is from a ship, a graft or its own, shows that ship. */
function ImprovementChoice({ g, one, picked }: GameProps & { one: Improvement; picked: boolean }) {
  const own = one.graft?.from ?? (one.signature && g.shipById(one.signature.ship)!);
  return (
    <li>
      <Button
        type="button"
        id={`improve-${one.id}`}
        data-tip-ship={one.graft?.from.id}
        aria-pressed={picked}
        onClick={() => g.campaign.showImprovements(one.id)}
        className={cx(
          'flex w-full items-center gap-2.5 rounded-md border bg-field px-2.5 py-2 text-left phone:py-1',
          picked ? 'border-gold' : 'border-line hover:border-card-hover',
        )}
      >
        {own ? (
          <ShipPicture g={g} s={own} className="-mx-1 size-8 phone:size-7" />
        ) : (
          <Icon d={one.icon} className="size-6 text-gold phone:size-5" />
        )}
        <span className="min-w-0">
          <b className="block">
            {one.graft && 'Graft: '}
            {one.name}
            {own && (
              <span className="font-normal text-gold">
                {' '}
                {one.graft ? 'from' : 'for'} the {own.name}
              </span>
            )}
          </b>
          <Detail>{one.description}</Detail>
        </span>
      </Button>
    </li>
  );
}

/** A blueprint that may get the improvement that is picked. */
function ShipToImprove({ g, c, s, one }: MapProps & { s: ShipConfig; one: Improvement }) {
  const may = c.canImprove(s.id, one.id),
    left = c.roomLeft(s.id);
  const placeForIt = () =>
    one.graft ? `In place of ${s.secondary?.name || 'its own special'}` : `Room for ${left} more`;
  const note = may
    ? placeForIt()
    : whyNotImproved(c.ships.find((own) => own.id === s.id)!, one, c.improvementsOf(s.id), left, c.isGrafted(s.id));
  return (
    <Card data-tip-ship={s.id} data-tip-own="" className="flex items-center gap-2 px-2! py-1!">
      <ShipPicture g={g} s={s} className="size-9 phone:size-7" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">
          {s.name} <Improvements c={c} id={s.id} />
        </div>
        <Detail>{note}</Detail>
      </div>
      <span data-no-tip>
        <Button
          disabled={!may}
          className="px-2.5 py-1 disabled:opacity-45"
          aria-label={`Give the ${s.name} ${one.name}`}
          onClick={() => g.campaign.improve(s.id)}
        >
          Give
        </Button>
      </span>
    </Card>
  );
}

// ---------------------------------------------------------------- results

/** Did ships of our own, not of those who joined in, fly into the way out? (Not if it was `held`: then it is the ships of the others that were sent off.) */
const ownShipsGotAway = (world: World | null | undefined): boolean =>
  !world?.held && !!world?.ships.some((s, i) => s.side === 0 && s.flewOff && !isGuest(world.seats[i]));

/** Whether the ship to protect is safe. Null if there was none, or it is still there but ours aren't. */
function wardSaved(world: World | null | undefined, won: boolean): boolean | null {
  if (!world?.ward) return null;
  if (won) return true;
  return wardLost(world) ? false : null;
}

function campaignResult(g: Game): Result | null {
  const c = g.campaign.run;
  if (!c) return null;
  const [winner] = g.world?.winners() ?? [],
    news = g.campaign.news,
    quest = !!news && 'won' in news,
    questLost = !!news && 'quests' in news && !!news.quests?.some((q) => q.how === 'failed');
  if (news && 'trial' in news)
    return {
      ...trialResult(news.trial === 'passed'),
      color: news.trial === 'passed' ? 'var(--color-crew)' : 'var(--color-muted)',
    };
  const went = quest || winner === 0 ? 'won' : winner || g.world?.ward ? 'lost' : 'drawn',
    good = (c.state.over ?? went) === 'won';
  const gotAway = went !== 'won' && !c.state.over && ownShipsGotAway(g.world);
  return {
    ...battleResult(
      c,
      went,
      !!g.world?.held,
      !!g.world?.convoys.length,
      questLost,
      gotAway,
      g.world?.towedBy,
      wardSaved(g.world, went === 'won'),
    ),
    color: good ? 'var(--color-crew)' : gotAway ? 'var(--color-gold)' : 'var(--color-muted)',
  };
}

/** The whole campaign once it is over, in place of who fought in its last battle: what it came to, beside the map as it was at the end. */
function Recap({ g }: GameProps) {
  const c = g.campaign.run;
  if (!c?.state.over) return <Fleets g={g} />;
  return (
    <Panel
      color="var(--color-gold)"
      id="campaign-recap"
      className="flex max-w-[calc(94*var(--vw))] items-center gap-5 px-4 py-3 phone:gap-3 phone:px-3 phone:py-1.5 narrow:flex-col"
    >
      <dl className="m-0 grid w-[400px] max-w-full grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-sm phone:w-[270px] phone:gap-x-2.5 phone:gap-y-0 phone:text-2xs">
        {recapFacts(c, g.campaign.fewestBefore).map(([what, is]) => (
          <div key={what} className="contents">
            <dt className="opacity-70">{what}</dt>
            <dd className="m-0">{is}</dd>
          </div>
        ))}
      </dl>
      <FinalMap g={g} c={c} />
    </Panel>
  );
}

function FinalMap({ g, c }: MapProps) {
  const canvas = useRef<HTMLCanvasElement>(null),
    room = useRef<HTMLDivElement>(null),
    painter = useRef<MapPainter>(null);
  useLayoutEffect(() => {
    const p = (painter.current = new MapPainter(canvas.current!)),
      box = room.current!;
    const fit = () => {
      if (box.clientWidth) p.fit({ width: box.clientWidth, height: box.clientHeight }, c.rules.map, 0);
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    return () => {
      watch.disconnect();
      p.stop();
    };
  }, [c]);
  // (Again each time, as a ship's picture may have been drawn since.)
  useEffect(() =>
    painter.current!.show({
      campaign: c,
      cursor: c.state.ark,
      wordless: true,
      game: g.config.game,
      ships: g.config.ships,
      portraits: g.portraits,
    }),
  );
  return (
    <div ref={room} className="h-[220px] w-[400px] flex-none phone:h-[130px] phone:w-[230px]">
      <canvas ref={canvas} id="final-map" role="img" aria-label="The galaxy at the end" className="m-auto block" />
    </div>
  );
}

/** What the battle brought and cost, and the way back into it for an ark that can take it back. */
const CampaignOver = ({ g }: GameProps) => (
  <>
    <p id="battle-news" className="m-0 max-w-[calc(90*var(--vw))] text-center text-gold empty:hidden">
      {news(g)}
    </p>
    {g.campaign.run?.canTakeBack && <TakeBack g={g} />}
  </>
);

// ---------------------------------------------------------------- in a battle

/**
 * Calls the ark for help in a battle that the player flies, if it has the parts for any: then what it can do, to pick from while the fight goes on.
 * And, held for a moment, opens a gate to leave the battle through.
 */
export function ArkBar({ g }: GameProps) {
  const { world, campaign } = g,
    help = campaign.mayAskArk ? g.setup?.help : undefined,
    open = !!help && campaign.help === 'asked';
  if (!world) return null;
  const left = besidePause(g, 'phone:col-start-1 phone:justify-end');
  return (
    <div
      id="ark-bar"
      role="group"
      aria-label="The ark"
      className={cx(
        'pointer-events-none absolute left-1/2 z-11 flex w-max -translate-x-1/2 flex-wrap items-center justify-center gap-2 whitespace-nowrap',
        // (Clear of the ships' boxes, or of the sound button.)
        g.touchUi
          ? 'top-26 max-w-[calc(100*var(--vw)-35rem)] phone:top-2.5 phone:grid phone:max-w-none phone:grid-cols-[1fr_56px_1fr] phone:items-start phone:gap-0'
          : 'bottom-3 max-w-[calc(100*var(--vw)-9rem)] phone:gap-1.5',
      )}
      // (A click leaves no focus on them, or Space and Enter would press them in the fight.)
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className={left}>
        {open && (
          <>
            <HelpButton g={g} world={world} help={help} kind="crate" />
            <HelpButton g={g} world={world} help={help} kind="volley" />
          </>
        )}
      </div>
      <div className={besidePause(g, 'phone:col-start-3')}>
        {open && <HelpButton g={g} world={world} help={help} kind="reserve" />}
        {open && <HelpButton g={g} world={world} help={help} kind="turncoat" />}
        {help && (
          <Button
            id="btn-ark"
            data-keep-clear
            className={cx(
              ON_ARK_BAR,
              g.touchUi &&
                'phone:order-first phone:min-w-23' /* (as wide open as shut, and in the same place: a double tap calls nothing) */,
            )}
            aria-expanded={open}
            onClick={campaign.callTheArk.run}
          >
            {open ? 'Not now' : 'Call the ark'}
            <KeyOf g={g} act={campaign.callTheArk} />
          </Button>
        )}
      </div>
      <div className={left}>
        {!open && g.campaign.mayRetreat && (
          <HoldButton g={g} action="retreat" data-keep-clear id="btn-retreat" className={ON_ARK_BAR}>
            Retreat
          </HoldButton>
        )}
      </div>
    </div>
  );
}

/** How a button of it looks. */
const ON_ARK_BAR = 'pointer-events-auto bg-space/60 px-3 py-1.5 phone:px-2.5 phone:text-sm';

/** The buttons on one side of the pause button. On a phone they are at the top edge there, clear of the ships' boxes (`besideArk` in hud-ui.tsx keeps those narrow enough): one under the other where there is no room for two. Elsewhere all in a row. */
const besidePause = (g: Game, column: string): string =>
  g.touchUi
    ? cx(
        'contents phone:row-start-1 phone:flex phone:max-w-[max(116px,calc(50*var(--vw))-220px)] phone:flex-wrap phone:gap-1.5',
        column,
      )
    : 'contents';

/** One thing that the ark can do, if it has the parts for it, and how often it still can. */
function HelpButton({ g, world, help, kind }: GameProps & { world: World; help: ArkHelp; kind: HelpKind }) {
  const { left, calls } = g.campaign;
  if (!left || !hasHelp(help, kind)) return null;
  const name = helpName(world, help, kind),
    times = callsOf(left, kind);
  return (
    <Button
      data-keep-clear
      id={`btn-help-${kind}`}
      className={cx(ON_ARK_BAR, 'phone:flex phone:max-w-full phone:px-1.5!')}
      aria-label={g.touchUi ? name : undefined}
      disabled={!hasHelp(left, kind) || !canHelp(world, kind)}
      onClick={calls[kind].run}
    >
      <span className="phone:truncate">
        {kind === 'reserve' && g.touchUi ? <ReserveInShort world={world} /> : name}
      </span>
      {times > 1 && <span className="whitespace-pre"> ×{times}</span>}
      <KeyOf g={g} act={calls[kind]} />
    </Button>
  );
}

function helpName(world: World, help: ArkHelp, kind: HelpKind): string {
  if (kind === 'crate') return help.crate.name;
  if (kind !== 'reserve') return kind === 'volley' ? 'Volley' : 'Turncoat';
  const next = nextInReserve(world);
  if (next) return `Send in ${next.name}`;
  return world.leaving !== null ? 'Reserve stays home' : 'No reserve left';
}

/** The same of the reserve by touch, where there is no room for the name of the ship, and on a phone for no more than two words. */
function ReserveInShort({ world }: { world: World }) {
  if (nextInReserve(world)) return 'Reserve';
  const stays = world.leaving !== null;
  return (
    <>
      {stays ? 'Reserve stays' : 'No reserve'}
      <span className="phone:[display:none]">{stays ? ' home' : ' left'}</span>
    </>
  );
}

/** How long there still is to last, in a battle that is won by that, or how many transports there are to stop. (`HudUpdates`, src/ui/hud.ts, keeps it up to date.) */
export function HoldClock({ g }: GameProps) {
  const text = g.clockText;
  return (
    <div
      id="hold-clock"
      data-keep-clear
      role="timer"
      hidden={!text}
      className={cx(
        'pointer-events-none absolute left-1/2 z-5 -translate-x-1/2 rounded-md border border-line bg-space/60 px-3 py-1 text-lg font-bold text-center whitespace-pre text-gold tabular-nums phone:text-sm', // (Between the ships' boxes where there is room, or else at the bottom: between the thumbs, or over the ark's buttons.)
        clockPlace(g),
      )}
    >
      {text}
    </div>
  );
}

function clockPlace(g: Game): string {
  if (!g.touchUi) return 'top-2.5 max-[899px]:top-auto max-[899px]:bottom-28';
  if (g.online?.watching) return 'bottom-12 phone:bottom-15'; // over the bar of whoever watches, two lines on the narrowest
  return g.online ? 'bottom-11' /* over the ping */ : 'bottom-3';
}

/** There is one to go on with (even if not for now). */
const goesOn = ({ campaign: { unfit, kept } }: Game): boolean => unfit || (!!kept && !kept.state.over);

export const CAMPAIGN_SCREENS: ModeScreens = {
  intro: () => CAMPAIGN_INTRO,
  columns: (g) => [<CampaignPanel key="campaign" g={g} />],
  menuNews: (g) => ({ kept: keptCampaignNews(g) }),
  go: (g) => (goesOn(g) ? 'Continue' : 'Set off'),
  notYet: (g) => g.campaign.unfit,
  quit: 'Leave the battle',
  Between: CampaignScreen,
  betweenNews: campaignNews,
  result: campaignResult,
  Score: CampaignOver,
  // (It has no running score.)
  scoreNews: (g) =>
    [
      unlockedText(g),
      g.campaign.run?.state.over &&
        recapFacts(g.campaign.run, g.campaign.fewestBefore)
          .map(([what, is]) => `${what}: ${is}.`)
          .join(' '),
    ]
      .filter(Boolean)
      .join(' '),
  Sides: Recap,
  again: (g) => (g.campaign.run?.state.over ? 'New campaign' : 'To the map'),
  back: () => 'To the menu',
};
