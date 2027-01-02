// The page of the pilot arena (arena.html): a fight between two AI models' pilots that plays as you arrive, any other two to
// pick, and the ratings. The fight itself: src/pages/shared/arena-player.ts.

import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { createRoot } from 'react-dom/client';
import { ARENA_PILOTS, RATED, WATCHED, type ArenaPilot } from '../ai/arena-results.ts';
import { ArenaPlayer } from './shared/arena-player.ts';
import { loadConfig } from '../config/config.ts';
import { DownloadError, downloadJson } from '../browser/download.ts';
import { readShipped } from '../config/shipped-config.ts';
import { $ } from '../browser/element.ts';
import { NoWebGLError } from '../telemetry/gpu-reports.ts';
import { MarkIcon } from '../ui/kit/ship-mark-ui.tsx';
import type { SavedFight, SavedFights } from '../replay/saved-fight.ts';
import * as sentry from '../telemetry/sentry.ts';
import { countEvent, reportError, reportPlayerProblem, startTelemetry } from '../telemetry/telemetry.ts';
import { sendVisit } from '../app/usage-sender.ts';
import type { Config } from '../config/types.ts';
import { Button, cx, makerColor, playerColor, Slider, SmallLogo } from '../ui/kit/ui-kit.tsx';
import { clock } from '../maths/util.ts';
import { PROTOCOL_VERSION } from '../online/protocol.ts';
import { shipNumber, type ShipNumber } from '../sim/world/seats.ts';

declare global {
  /** What plays the fights, for the browser tests. */
  interface Window {
    arenaPlayer?: ArenaPlayer;
  }
}

const CODE = 'https://github.com/sskirby/star-melee/tree/main/pilots';
const pilot = (id: string): ArenaPilot => WATCHED.find((p) => p.id === id)!;

type Pair = readonly [string, string];
/** A fight that somebody wins comes before one that nobody does, and a longer one before a shorter: the first is what a visitor sees. */
const better = (a: SavedFight, b: SavedFight) =>
  Number(b.points !== 0.5) - Number(a.points !== 0.5) || b.seconds - a.seconds;
const between = (fights: readonly SavedFight[], pair: Pair) =>
  fights.filter(({ seats: [a, b] }) => (a === pair[0] && b === pair[1]) || (a === pair[1] && b === pair[0]));

/** Whom this pilot has a fight with: `first` if it does, else the best of the others. */
const opponentOf = (fights: readonly SavedFight[], id: string, first?: string): string | undefined =>
  [...(first ? [pilot(first)] : []), ...WATCHED.filter((p) => p.maker), ...WATCHED].find(
    (p) => between(fights, [id, p.id]).length,
  )?.id;

interface PlayedIn {
  canvas: RefObject<HTMLCanvasElement | null>;
  stage: RefObject<HTMLDivElement | null>;
  config: Config;
  /** Is told why there can be no player. */
  fail: (err: unknown) => void;
}

const Header = () => (
  <header className="flex items-center justify-between py-3">
    <SmallLogo />
    <a className="text-gold underline underline-offset-4" href="./">
      Play the game
    </a>
  </header>
);

const Text = ({ children }: { children: ReactNode }) => (
  <p className="m-0 mb-3 max-w-[68ch] text-md leading-relaxed opacity-85">{children}</p>
);

/** The ratings with how sure they are, and how they came about. `can`: whether there is a fight of this one to watch. */
function Report({
  can = () => false,
  watch = () => undefined,
}: {
  can?: (id: string) => boolean;
  watch?: (id: string) => void;
}) {
  const hard = ARENA_PILOTS.find((p) => p.skill === 'hard')!,
    models = ARENA_PILOTS.filter((p) => p.maker),
    better = models.filter((p) => p.low > hard.high).length;
  return (
    <section className="mt-12 border-t border-line pt-8">
      <h2 className="m-0 mb-2.5 text-3xl leading-tight">
        {better} of {models.length} AI models clearly outfly the game's best pilot
      </h2>
      <Text>
        Everybody fought everybody else, in ships that the models had never seen. The game's own pilot at Normal is
        rated 1000. A pilot rated 100 points higher than another wins 64% of their fights.
      </Text>
      <div id="chart" className="mt-5">
        {ARENA_PILOTS.map((p) => (
          <RatingRow key={p.id} p={p} watch={WATCHED.includes(p) && can(p.id) ? watch : undefined} />
        ))}
      </div>
      <p className="mt-3 text-sm opacity-70">
        Dot: the rating. Line: where the true one lies, 19 times in 20, as far as the luck of the fights goes. Dollars:
        what the model cost to write its pilot. {RATED.fights.toLocaleString('en')} fights on {RATED.date}
        {RATED.balance ? `, balance version ${RATED.balance} of the game` : ''}.
      </p>
      <h2 className="mt-8 mb-2 text-xl">How it works</h2>
      <Text>
        Each model got a brief and five rounds. After each round its pilot fought the game's own three pilots, and the
        model read how that went before it wrote the next version. Each has one pilot here, so another try might do
        better or worse. Claude Fable 5.2 and Google's three wrote theirs a little later than the others, from a
        slightly clearer brief, and were also told how long their program was. Gemini 4 Carbon and Gemini Helium had
        written one before with less room for their answers, which doesn't count here. The game's hard pilot has learned
        to aim better since they all practised against it.
      </Text>
      <Text>
        The programs run in a sandbox, with a limit on what they may work out. They see what a player sees, and press
        the same keys. The fights on this page were flown afterwards, to be watched, so they aren't the ones that were
        rated.
      </Text>
      <Text>
        <a className="text-gold underline underline-offset-4" href={CODE}>
          Read the pilots' code, and how to write one
        </a>
      </Text>
    </section>
  );
}

/** A pilot's line of the chart, with a button to `watch` them, if there is a fight to watch. */
const RatingRow = ({ p, watch }: { p: ArenaPilot; watch?: (id: string) => void }) => (
  <div className="grid grid-cols-[150px_minmax(0,1fr)_48px_76px] items-center gap-3.5 border-t border-rule py-1.5 max-sm:grid-cols-[118px_minmax(0,1fr)_40px]">
    <div className={cx(!p.maker && 'opacity-65')}>
      <b className="font-semibold">{p.name}</b>
      {p.maker && (
        <span className="block text-sm opacity-70">
          {p.maker}
          {p.dollars ? `, $${p.dollars.toFixed(2)}` : ''}
        </span>
      )}
    </div>
    <Estimate p={p} />
    <b className="text-right tabular-nums">{p.rating}</b>
    {watch ? (
      <Button className="min-h-10 px-2 max-sm:hidden" onClick={() => watch(p.id)}>
        Watch
      </Button>
    ) : (
      <span className="max-sm:hidden" />
    )}
  </div>
);

/** The chart goes from a little under the lowest that a rating could be to a little over the highest. */
const FROM = Math.min(...ARENA_PILOTS.map((p) => p.low)) - 20,
  WIDE = Math.max(...ARENA_PILOTS.map((p) => p.high)) + 20 - FROM;

/** A rating as a dot, on a line over what it could be. */
const Estimate = ({ p }: { p: ArenaPilot }) => (
  <div
    className="relative h-6"
    role="img"
    aria-label={`Between ${p.low} and ${p.high}`}
    title={`Between ${p.low} and ${p.high}`}
  >
    <i
      className="absolute top-2.5 h-1 rounded bg-edge"
      style={{ left: shareOfChart(p.low - FROM), width: shareOfChart(p.high - p.low) }}
    />
    <i
      className={cx('absolute top-1 size-4 -translate-x-1/2 rounded-full max-sm:top-2 max-sm:size-2', makerColor(p))}
      style={{ left: shareOfChart(p.rating - FROM) }}
    />
  </div>
);

const shareOfChart = (points: number): string => `${(100 * points) / WIDE}%`;

async function boot(): Promise<void> {
  startTelemetry(sentry, PROTOCOL_VERSION);
  sendVisit('pilot-arena');
  const root = createRoot($('#arena'));
  const fail = (err: unknown) => {
    const theirs = err instanceof NoWebGLError || err instanceof DownloadError;
    root.render(<Failed why={(err as Error).message} />);
    (theirs ? reportPlayerProblem : reportError)(err as Error, { where: 'arena' });
  };
  try {
    const config = loadConfig(readShipped),
      saved = (await downloadJson('arena-fights.json')) as SavedFights;
    const fights = saved.fights.filter((fight) => canPlay(config, fight)).sort(better);
    if (!fights.length) throw new Error('There are none.');
    root.render(<Page config={config} fights={fights} fail={fail} />);
  } catch (err) {
    fail(err);
  }
}

/** Are its pilots on this page, and is its ship in the game? */
const canPlay = ({ ships }: Config, { seats, ship }: SavedFight): boolean =>
  seats.every((id) => WATCHED.some((p) => p.id === id)) && ships.some((s) => s.id === ship);

function Page({
  config,
  fights,
  fail,
}: {
  config: Config;
  fights: readonly SavedFight[];
  fail: (err: unknown) => void;
}) {
  const [pair, setPair] = useState(() => asked(fights)),
    [turn, setTurn] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null),
    stage = useRef<HTMLDivElement>(null);
  const theirs = between(fights, pair),
    fight = theirs[turn % theirs.length];
  const player = useArenaPlayer({ canvas, stage, config, fail }, { fight, pair, calmly: turn === 0 });

  const watch = (next: Pair, { scroll = false }: { scroll?: boolean } = {}) => {
    setPair(next);
    setTurn(0);
    countEvent('arena-fight');
    putInAddress(next);
    if (scroll) stage.current!.scrollIntoView({ block: 'nearest' });
  };
  const pick = (side: 0 | 1, id: string) => {
    if (id !== pair[side]) watch(pairWith(pair, side, id));
  };
  const { playerColors } = config.game.render,
    seatOf = (side: number) => shipNumber(fight.seats[0] === pair[0] ? side : 1 - side);
  const colors = [0, 1].map((side) => playerColors[seatOf(side)]);
  const ship = config.ships.find((s) => s.id === fight.ship)!;
  return (
    <main className="mx-auto max-w-6xl px-4 pb-16">
      <Header />
      <Stage
        player={player}
        fight={fight}
        pair={pair}
        ship={ship.name}
        seatOf={seatOf}
        colors={colors}
        refs={{ canvas, stage }}
      />
      <div className="grid gap-x-10 gap-y-8 pt-7 md:grid-cols-[3fr_2fr]">
        <section>
          <h1 className="m-0 mb-2.5 text-4xl leading-tight max-sm:text-3xl">AI models wrote these pilots</h1>
          <WhoFlies pair={pair} ship={ship.name} />
          <Picker label="Watch" side={0} pair={pair} fights={fights} color={colors[0]} pick={pick} />
          <Picker label="against" side={1} pair={pair} fights={fights} color={colors[1]} pick={pick} />
          {theirs.length > 1 && (
            <Button
              id="another"
              className="min-h-11 border-gold bg-gold font-semibold text-black"
              onClick={() => {
                setTurn(turn + 1);
                countEvent('arena-fight');
              }}
            >
              Another fight of these two
            </Button>
          )}
        </section>
        <Ratings />
      </div>
      <Report
        can={(id) => !!opponentOf(fights, id)}
        watch={(id) => watch([id, opponentOf(fights, id, pair[0] === id ? pair[1] : pair[0])!], { scroll: true })}
      />
    </main>
  );
}

/** The two that the address asks for (?a=...&b=...), or the best two who have a fight. */
function asked(fights: readonly SavedFight[]): Pair {
  const query = new URLSearchParams(location.search),
    pair = [query.get('a') ?? '', query.get('b') ?? ''] as const;
  if (between(fights, pair).length) return pair;
  const best = WATCHED.find((p) => p.maker && opponentOf(fights, p.id))!;
  return [best.id, opponentOf(fights, best.id)!];
}

/** What plays the fights on the page. It shows this `fight` of a `pair`: `calmly`, with its first picture standing still for whoever wants little to move. */
function useArenaPlayer(
  { canvas, stage, config, fail }: PlayedIn,
  { fight, pair, calmly }: { fight: SavedFight; pair: Pair; calmly: boolean },
): ArenaPlayer | null {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const player = useRef<ArenaPlayer>(null);
  useLayoutEffect(() => {
    let p: ArenaPlayer;
    try {
      p = new ArenaPlayer(canvas.current!, config);
    } catch (err) {
      fail(err);
      return;
    } // (no WebGL. What an effect throws, nobody else catches.)
    player.current = window.arenaPlayer = p;
    p.onChange = redraw;
    p.onFrame = () => showFrame(p, stage.current!, p.fight!.seats[0] === wanted.current[0]);
    p.start();
  }, [config, fail]);
  // (Whoever is picked on the left is on the left, wherever they sit in the fight.)
  const wanted = useRef(pair);
  useEffect(() => {
    wanted.current = pair;
    const calm = calmly && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    player.current?.show(
      fight,
      fight.seats.map((id) => pilot(id).skill),
      calm,
    );
  }, [fight, pair, calmly]);
  return player.current;
}

/** What changes every frame, straight into the page. */
function showFrame({ replay }: ArenaPlayer, stage: HTMLElement, inOrder: boolean): void {
  if (!replay) return;
  const { ships } = replay.world,
    part = (sel: string) => stage.querySelector<HTMLElement>(sel)!;
  for (const side of [0, 1]) {
    const s = ships[inOrder ? side : 1 - side];
    part(`.side${side} .crew .fill`).style.width = `${(100 * s.crew) / s.cfg.crew}%`;
    part(`.side${side} .energy .fill`).style.width = `${(100 * s.energy) / s.cfg.energy.max}%`;
    part(`.side${side}`).classList.toggle('dead', !s.alive);
  }
  const timeline = stage.querySelector<HTMLInputElement>('#timeline')!,
    at = clock(replay.position * replay.length);
  timeline.value = String(Math.round(replay.position * Number(timeline.max)));
  timeline.ariaValueText = `${at} of ${clock(replay.length)}`;
  part('#clock').textContent = at;
}

/** ...and have it ask for these two, without loading the page again. */
function putInAddress([a, b]: Pair): void {
  const address = new URL(location.href);
  address.searchParams.set('a', a);
  address.searchParams.set('b', b);
  history.replaceState(null, '', address);
}

/** The pair once this one is picked for a side. Who is on the other side already changes places with it. */
function pairWith(pair: Pair, side: 0 | 1, id: string): Pair {
  const other = pair[1 - side] === id ? pair[side] : pair[1 - side];
  return side === 0 ? [id, other] : [other, id];
}

/** The arena with the fight in it, and its pilots and buttons round it. */
const Stage = ({
  player,
  fight,
  pair,
  ship,
  seatOf,
  colors,
  refs,
}: {
  player: ArenaPlayer | null;
  fight: SavedFight;
  pair: Pair;
  ship: string;
  seatOf: (side: number) => ShipNumber;
  colors: string[];
  refs: Pick<PlayedIn, 'canvas' | 'stage'>;
}) => (
  // (On an upright phone the names and buttons are above and below the arena: over it, they would hide the ships.)
  <div
    ref={refs.stage}
    id="stage"
    className="relative w-full overflow-hidden rounded-lg border border-line bg-black max-sm:flex max-sm:flex-wrap sm:aspect-video sm:max-h-[74vh]"
  >
    <div className="relative w-full max-sm:order-1 max-sm:aspect-4/3 max-sm:max-h-[60vh] sm:absolute sm:inset-0">
      <canvas
        ref={refs.canvas}
        className="absolute inset-0 block"
        aria-label={`${pilot(pair[0]).name} against ${pilot(pair[1]).name}, both in ${ship}`}
        role="img"
      />
      {player?.ended && (
        <p
          id="outcome"
          className="pointer-events-none absolute inset-x-0 top-1/2 m-0 -translate-y-1/2 text-center text-3xl font-bold [text-shadow:0_2px_12px_var(--color-black)]"
        >
          {outcome(player.winner, fight)}
        </p>
      )}
    </div>
    {[0, 1].map((side) => (
      <PilotCard key={side} id={pair[side]} side={side} seat={seatOf(side)} color={colors[side]} />
    ))}
    <Controls player={player} fight={fight} />
  </div>
);

/** (A fight may be cut short because the game's rules have changed since it was saved: src/replay/saved-fight.ts.) */
function outcome(winner: ArenaPlayer['winner'], fight: SavedFight): string {
  if (winner === 'unknown') return 'The recording ends here';
  return winner === 'nobody' ? 'Nobody wins' : `${pilot(fight.seats[winner]).name} wins`;
}

/** Over the arena, the name of a pilot and how their ship does. `seat`: theirs in the fight. */
const PilotCard = ({ id, side, seat, color }: { id: string; side: number; seat: ShipNumber; color: string }) => (
  <div
    className={cx(
      `side${side}`,
      'pointer-events-none border-line px-2 py-1.5 transition-opacity duration-500 max-sm:w-1/2 sm:absolute sm:top-2.5 sm:w-[42%] sm:max-w-64 sm:rounded-md sm:border sm:bg-space/70 [&.dead]:opacity-35',
      side
        ? 'right-2.5 border-r-3 border-r-(--pc) text-right sm:border-r-3'
        : 'left-2.5 border-l-3 border-l-(--pc) sm:border-l-3',
    )}
    style={playerColor(color)}
  >
    <div className="truncate font-bold text-(--pc)">
      <MarkIcon player={seat} severalFly={false} />
      {pilot(id).name}
    </div>
    <Bar kind="crew" right={side > 0} />
    <Bar kind="energy" right={side > 0} />
  </div>
);

function Bar({ kind, right }: { kind: 'crew' | 'energy'; right: boolean }) {
  return (
    <div className={cx(kind, 'relative mt-1 h-2 overflow-hidden rounded-[3px] bg-track')} role="img" aria-label={kind}>
      <div
        className={cx(
          'fill absolute inset-y-0',
          right ? 'right-0' : 'left-0',
          kind === 'crew' ? 'bg-crew' : 'bg-energy',
        )}
      />
    </div>
  );
}

/** Under the arena: pause, where the fight is, and how long it takes. */
const Controls = ({ player, fight }: { player: ArenaPlayer | null; fight: SavedFight }) => (
  <div className="flex items-center gap-3 px-3 py-2.5 tabular-nums max-sm:order-2 max-sm:w-full sm:absolute sm:inset-x-0 sm:bottom-0 sm:bg-linear-to-t sm:from-black/80 sm:to-transparent sm:pt-6">
    <Button id="play" className="min-h-10 min-w-20" onClick={() => player?.pause()}>
      {playLabel(player)}
    </Button>
    <Slider
      id="timeline"
      aria-label="Moment of the fight"
      className="min-w-0 flex-1 touch-none"
      value={player?.replay?.position ?? 0}
      max={Math.max(1, Math.round(fight.seconds * 10))}
      step={1}
      onChange={(at) => player?.seek(at)}
      onStart={(how) => {
        if (how === 'pointer') player?.hold(true);
      }}
      onSettle={() => player?.hold(false)}
    />
    <span>
      <span id="clock">0:00</span> / {clock(player?.replay?.length ?? fight.seconds)}
    </span>
  </div>
);

/** What the button does next. */
function playLabel(player: ArenaPlayer | null): string {
  if (player?.ended) return 'Again';
  return player?.replay?.paused ? 'Play' : 'Pause';
}

/** What a visitor sees here: who steers these ships. */
function WhoFlies({ pair, ship }: { pair: Pair; ship: string }) {
  const models = pair.map(pilot).filter((p) => p.maker);
  return (
    <Text>
      Nobody is flying.{' '}
      {models.length > 1
        ? 'Each ship is steered by a program that an AI model wrote,'
        : `${models[0].name}'s ship is steered by a program that the model wrote,`}{' '}
      and improved over five rounds after seeing how it fought.
      {models.length < 2 && " The other has the best of the game's own computer pilots."} Both fly the same ship, here{' '}
      {ship}.
    </Text>
  );
}

function Picker({
  label,
  side,
  pair,
  fights,
  color,
  pick,
}: {
  label: string;
  side: 0 | 1;
  pair: Pair;
  fights: readonly SavedFight[];
  color: string;
  pick: (side: 0 | 1, id: string) => void;
}) {
  const id = `pick-${side}`;
  return (
    <div role="group" aria-labelledby={id} className="mb-4" style={playerColor(color)}>
      <h2 id={id} className="m-0 mb-1.5 text-md">
        {label}
      </h2>
      <div className="flex flex-wrap gap-2">
        {WATCHED.map((p) => {
          // (Without a fight of these two, a pilot can't be picked.)
          const on = p.id === pair[side],
            none = !on && p.id !== pair[1 - side] && !between(fights, [p.id, pair[1 - side]]).length;
          return (
            <Button
              key={p.id}
              disabled={none}
              aria-pressed={on}
              className={cx('min-h-10 px-3 disabled:opacity-40', on && 'border-(--pc) bg-(--pc)/25')}
              onClick={() => pick(side, p.id)}
            >
              {p.name}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

const Ratings = () => (
  <section aria-labelledby="ratings">
    <h2 id="ratings" className="m-0 mb-2 text-xl">
      Ratings
    </h2>
    <ol className="m-0 list-none p-0">
      {ARENA_PILOTS.map((r) => (
        <li key={r.id} className="flex justify-between border-t border-rule py-1.5 text-md">
          <span className={cx(!r.maker && 'opacity-65')}>{r.name}</span>
          <b className="tabular-nums">{r.rating}</b>
        </li>
      ))}
    </ol>
  </section>
);

/** The fights can't be shown, but the ratings can. */
const Failed = ({ why }: { why: string }) => (
  <main className="mx-auto max-w-6xl px-4 pb-16">
    <Header />
    <h1 className="mt-6 mb-2.5 text-4xl">AI models wrote these pilots</h1>
    <Text>The fights can't be shown. {why}</Text>
    <Button onClick={() => location.reload()}>Reload</Button>
    <Report />
  </main>
);

void boot();
