// The campaign's map with its top bar, and the panel of the hex under the cursor: what is there, the way there, its quests, and sending a probe.

import { Fragment, useEffect, useLayoutEffect, useRef, type MouseEvent, type RefObject } from 'react';
import { clickOf, isAgain, type Click } from '../../browser/double-clicks.ts';
import { keyLabel } from '../../settings/key-letters.ts';
import { hexAt, MapPainter, placeOf, type MapSize } from './campaign-map.ts';
import {
  alarmSteps,
  alarmText,
  atOnceText,
  enteredText,
  hexInfo,
  inSentence,
  oddText,
  signalText,
  PROBE_TEXT,
  turnsText,
  placesWithFact,
  type HexInfo,
} from '../campaign-words.ts';
import { modChoices } from '../ark-mods.ts';
import { shipPick } from '../factions.ts';
import type { Hex } from '../../maths/hex.ts';
import { cardOf, lookAt, questText, roundsOf, stepOf } from '../quests.ts';
import {
  Button,
  cx,
  Detail,
  Hint,
  HoldButton,
  KeyButton,
  KeyOf,
  ListHeading,
  SwitchButton,
  SwitchRow,
  useKeysTakeFocus,
} from '../../ui/kit/ui-kit.tsx';
import type { Campaign } from '../campaign.ts';
import type { Game } from '../../app/main.ts';
import type { KeyCode } from '../../config/types.ts';
import { type MapProps, ShipPicture, ScanMark } from './campaign-parts.tsx';
import { news } from './campaign-news.ts';
import { TrustList } from './trade-ui.tsx';
import { FleetList } from './fleet-ui.tsx';
import { newAce } from '../aces.ts';
import { canMove, moveArk } from '../ark-moves.ts';
import { improvementChoices } from '../blueprints.ts';
import { canProbe, probesAboard } from '../probes.ts';
import { type MapAction, actionsAt, END_TURN, hasWorkLeft, mayEndTurn, whyNot } from '../map-actions.ts';
import { type QuestState, questsOf } from '../quest-state.ts';

type GameProps = { g: Game };

export function TopBar({ g, c }: MapProps) {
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

export function GalaxyMap({ g, c }: MapProps) {
  const canvas = useRef<HTMLCanvasElement>(null),
    room = useRef<HTMLDivElement>(null),
    painter = useRef<MapPainter>(null),
    size = useRef<MapSize>(null),
    clicked = useRef<Click & { left: number; top: number }>(null);
  const { cursor } = g.campaign;
  /** Keep a hex in view on a map that is larger than its room. */
  const reveal = (h: typeof cursor, { inTheMiddle = false }: { inTheMiddle?: boolean } = {}) => {
    if (room.current && size.current) scrollToHex(room.current, size.current, h, inTheMiddle);
  };
  useLayoutEffect(() => {
    const p = (painter.current = new MapPainter(canvas.current!)),
      box = room.current!;
    const fit = () => {
      size.current = p.fit({ width: box.clientWidth, height: box.clientHeight }, c.rules.map);
      reveal(c.state.ark, { inTheMiddle: true });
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
          if (!g.campaign.probing && canMove(c, g.campaign.cursor))
            g.campaign.onMap((x) => moveArk(x, g.campaign.cursor));
        }}
      />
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

/** Under the map's panel, where it stays however long that is, also while there is no turn to end: a fight waits, or a list is open. */
export function EndTurn({ g, c }: MapProps) {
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

/** What is known of the hex under the cursor, what can be done, and the fleet. */
export function HexPanel({ g, c }: MapProps) {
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

/** The keys that move over the map: player 1's, or the arrows or player 2's for a direction where that is Space, which has other work here. */
const mapKeys = ({ steering: [one, ...rest] }: Game): KeyCode[] =>
  (['left', 'right', 'thrust', 'down'] as const)
    .map((k) => [one, ...[...rest].reverse()].map((keys) => keys[k]).find((key) => key && key !== 'Space'))
    .filter((k) => k !== undefined);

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
    { fight } = c.state,
    ace = newAce(c);
  return (
    <>
      {ace && (
        <Button id="map-ace" className="self-start border-gold! text-gold" onClick={() => g.campaign.showList('ace')}>
          Choose a perk for {ace.ship.name}
        </Button>
      )}
      {pick && (
        <Button id="map-pick" className="self-start border-gold! text-gold" onClick={() => g.campaign.showList('pick')}>
          Choose a ship from {inSentence(pick.faction.name)}
        </Button>
      )}
      {modChoices(c).length > 0 && !fight && (
        <Button id="map-mod" className="self-start border-gold! text-gold" onClick={() => g.campaign.showList('ark')}>
          Pick a mod for the ark
        </Button>
      )}
      {improvementChoices(c).length > 0 && !fight && (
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
  const { fight } = c.state;
  return (
    <div className="flex flex-wrap gap-2 phone:gap-1.5">
      {actionsAt(c, g.campaign.cursor).map((a, i) => (
        <ActionButton key={a.id} g={g} a={a} first={!i} />
      ))}
      {canProbe(c) && (
        <Button
          id="map-aim"
          title="A probe flies straight and uncovers every hex it crosses"
          onClick={() => g.campaign.aimProbe(true)}
        >
          Send a probe <small>({probesAboard(c).left} left)</small>
        </Button>
      )}
      {!fight && (
        <Button id="map-build" onClick={() => g.campaign.showList('ships')}>
          Build ships
        </Button>
      )}
      {!fight && c.rules.arkMods.list.length > 0 && (
        <Button id="map-ark" onClick={() => g.campaign.showList('ark')}>
          Improve the ark
        </Button>
      )}
    </div>
  );
}

/** Who flies the fights to come: one player, two at this keyboard, or the ark's crew. */
const WhoFlies = ({ g }: GameProps) => (
  <SwitchRow id="who-flies" label="Fights">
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
export function ProbePanel({ g, c }: MapProps) {
  const { left, extra = 0 } = probesAboard(c),
    carried = c.ark.probes,
    { every } = c.rules.probes;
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
        {actionsAt(c, g.campaign.cursor, { probing: true }).map((a, i) => (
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
  const left = (q.lent?.back ?? q.keepUntil ?? q.until) - c.state.turn,
    lent = q.lent && g.shipById(q.lent.id)!.name,
    isUrgent = !lent && q.keepUntil === undefined && left < 2,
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
