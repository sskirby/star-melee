// The page of the pilot arena (arena.html): a fight between two AI models' pilots that plays as you arrive, any other two to
// pick, and the ratings. The fight itself: src/arena-player.ts.

import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ARENA_PILOTS, RATED, WATCHED, type ArenaPilot } from './arena-results.ts';
import { ArenaPlayer } from './arena-player.ts';
import { browserReadJson, DownloadError, loadConfig } from './config.ts';
import { $ } from './element.ts';
import { NoWebGLError } from './render.ts';
import type { SavedFight } from './saved-fight.ts';
import { countEvent, loadErrorReporting, reportError, reportPlayerProblem, startTelemetry } from './telemetry.ts';
import type { Config } from './types.ts';
import { Button, cx, playerColor, Slider } from './ui-kit.tsx';
import { clock } from './util.ts';

declare global {
  /** What plays the fights, for the browser tests. */
  interface Window { arenaPlayer?: ArenaPlayer }
}

const CODE = 'https://github.com/sskirby/star-melee/tree/main/pilots';
const pilot = (id: string): ArenaPilot => WATCHED.find((p) => p.id === id)!;
/** A colour for each maker, to tell their models apart in the chart. */
const MAKERS: Record<string, string> = { Anthropic: '#ff9a6b', OpenAI: '#7ee0b5', Google: '#8fb4ff' };
const colorOf = (p: ArenaPilot): string => MAKERS[p.maker ?? ''] ?? '#8a94ad';

type Pair = readonly [string, string];
/** A fight that somebody wins comes before one that nobody does, and a longer one before a shorter: the first is what a visitor sees. */
const better = (a: SavedFight, b: SavedFight) => Number(b.points !== 0.5) - Number(a.points !== 0.5) || b.seconds - a.seconds;
const between = (fights: readonly SavedFight[], pair: Pair) => fights.filter(({ seats: [a, b] }) => (a === pair[0] && b === pair[1]) || (a === pair[1] && b === pair[0]));

/** The two that the address asks for (?a=...&b=...), or the best two. */
function asked(fights: readonly SavedFight[]): Pair {
  const query = new URLSearchParams(location.search), pair = [query.get('a') ?? '', query.get('b') ?? ''] as const;
  if (between(fights, pair).length) return pair;
  const models = WATCHED.filter((p) => p.maker);
  return [models[0].id, (models.find((p) => between(fights, [models[0].id, p.id]).length) ?? models[1]).id];
}

function Page({ config, fights }: { config: Config; fights: readonly SavedFight[] }) {
  const [pair, setPair] = useState(() => asked(fights)), [turn, setTurn] = useState(0);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const player = useRef<ArenaPlayer>(null), canvas = useRef<HTMLCanvasElement>(null), stage = useRef<HTMLDivElement>(null);
  const theirs = between(fights, pair), fight = theirs[turn % theirs.length];

  useLayoutEffect(() => {
    const p = player.current = window.arenaPlayer = new ArenaPlayer(canvas.current!, config);
    p.onChange = redraw;
    p.onFrame = () => showFrame(p, stage.current!, p.fight!.seats[0] === wanted.current[0]);
    p.start();
  }, [config]);
  // (Whoever is picked on the left is on the left, wherever they sit in the fight.)
  const wanted = useRef(pair);
  useEffect(() => {
    wanted.current = pair;
    const calm = turn === 0 && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    player.current!.show(fight, fight.seats.map((id) => pilot(id).skill), calm);
  }, [fight, pair, turn]);

  const watch = (next: Pair, scroll = false) => {
    setPair(next); setTurn(0);
    countEvent('arena-fight');
    history.replaceState(null, '', `?${new URLSearchParams({ a: next[0], b: next[1] })}`);
    if (scroll) stage.current!.scrollIntoView({ block: 'nearest' });
  };
  /** Picked for one side. Who is on the other side already changes places with it. */
  const pick = (side: 0 | 1, id: string) => {
    if (id === pair[side]) return;
    const other = pair[1 - side] === id ? pair[side] : pair[1 - side];
    watch(side === 0 ? [id, other] : [other, id]);
  };
  const { playerColors } = config.game.render, seatOf = (side: number) => (fight.seats[0] === pair[0] ? side : 1 - side);
  const colors = [0, 1].map((side) => playerColors[seatOf(side)]);
  const { current: p } = player, ship = config.ships.find((s) => s.id === fight.ship)!;
  const won = fight.points === 0.5 ? null : pilot(fight.seats[fight.points ? 0 : 1]);
  return (
    <main className="mx-auto max-w-6xl px-4 pb-16">
      <header className="flex items-center justify-between py-3">
        <span className="font-black tracking-[3px]">STAR <span className="text-[#ff7a59]">MELEE</span></span>
        <a className="text-gold underline underline-offset-4" href="./">Play the game</a>
      </header>
      <div ref={stage} id="stage" className="relative aspect-video max-h-[74vh] w-full overflow-hidden rounded-lg border border-line bg-black max-sm:aspect-4/3">
        <canvas ref={canvas} className="absolute inset-0 block" aria-label={`${pilot(pair[0]).name} against ${pilot(pair[1]).name}, both in ${ship.name}`} role="img" />
        {[0, 1].map((side) => (
          <div key={side} className={cx(`side${side}`, 'pointer-events-none absolute top-2.5 w-[42%] max-w-64 rounded-md border border-line bg-space/70 px-2 py-1.5 transition-opacity duration-500 [&.dead]:opacity-35', side ? 'right-2.5 border-r-3 border-r-(--pc) text-right' : 'left-2.5 border-l-3 border-l-(--pc)')} style={playerColor(colors[side])}>
            <div className="truncate font-bold text-(--pc)">{pilot(pair[side]).name}</div>
            <Bar kind="crew" right={side > 0} /><Bar kind="energy" right={side > 0} />
          </div>))}
        {p?.ended && <p id="outcome" className="pointer-events-none absolute inset-x-0 top-1/2 m-0 -translate-y-1/2 text-center text-3xl font-bold [text-shadow:0_2px_12px_#000]">{won ? `${won.name} wins` : 'Nobody wins'}</p>}
        <div className="absolute inset-x-0 bottom-0 flex items-center gap-3 bg-linear-to-t from-black/80 to-transparent px-3 pt-6 pb-2.5 tabular-nums">
          <Button id="play" className="min-h-10 min-w-20" onClick={() => p?.pause()}>{p?.ended ? 'Again' : p?.replay?.paused ? 'Play' : 'Pause'}</Button>
          <Slider id="timeline" aria-label="Moment of the fight" className="min-w-0 flex-1 touch-none" value={p?.replay?.position ?? 0} max={1000} step={1}
                  onChange={(at) => p?.seek(at)} onStart={(how) => { if (how === 'pointer') p?.hold(true); }} onSettle={() => p?.hold(false)} />
          <span><span id="clock">0:00</span> / {clock(p?.replay?.length ?? fight.seconds)}</span>
        </div>
      </div>
      <div className="grid gap-x-10 gap-y-8 pt-7 md:grid-cols-[3fr_2fr]">
        <section>
          <h1 className="m-0 mb-2.5 text-4xl leading-tight max-sm:text-3xl">AI models wrote these pilots</h1>
          <Text>Nobody is flying. Each ship is steered by a program that an AI model wrote, and improved over five rounds after seeing how it fought. Both fly the same ship, here {ship.name}.</Text>
          <Picker label="Watch" side={0} pair={pair} fights={fights} color={colors[0]} pick={pick} />
          <Picker label="against" side={1} pair={pair} fights={fights} color={colors[1]} pick={pick} />
          {theirs.length > 1 && <Button id="another" className="min-h-11 border-gold bg-gold font-semibold text-black" onClick={() => { setTurn(turn + 1); countEvent('arena-fight'); }}>Another fight of these two</Button>}
        </section>
        <section aria-labelledby="ratings">
          <h2 id="ratings" className="m-0 mb-2 text-xl">Ratings</h2>
          <ol className="m-0 list-none p-0">
            {ARENA_PILOTS.map((r) => <li key={r.id} className="flex justify-between border-t border-rule py-1.5 text-md"><span className={cx(!r.maker && 'opacity-65')}>{r.name}</span><b className="tabular-nums">{r.rating}</b></li>)}
          </ol>
        </section>
      </div>
      <Report watch={(id) => watch([id, pair[0] === id ? pair[1] : pair[0]], true)} />
    </main>);
}

const Text = ({ children }: { children: ReactNode }) => <p className="m-0 mb-3 max-w-[68ch] text-md leading-relaxed opacity-85">{children}</p>;

function Bar({ kind, right }: { kind: 'crew' | 'energy'; right: boolean }) {
  return (
    <div className={cx(kind, 'relative mt-1 h-2 overflow-hidden rounded-[3px] bg-track')} role="img" aria-label={kind}>
      <div className={cx('fill absolute inset-y-0', right ? 'right-0' : 'left-0', kind === 'crew' ? 'bg-crew' : 'bg-energy')} />
    </div>);
}

function Picker({ label, side, pair, fights, color, pick }: { label: string; side: 0 | 1; pair: Pair; fights: readonly SavedFight[]; color: string; pick: (side: 0 | 1, id: string) => void }) {
  const id = `pick-${side}`;
  return (
    <div role="group" aria-labelledby={id} className="mb-4" style={playerColor(color)}>
      <h2 id={id} className="m-0 mb-1.5 text-md">{label}</h2>
      <div className="flex flex-wrap gap-2">
        {WATCHED.map((p) => {
          // (Without a fight of these two, a pilot can't be picked.)
          const on = p.id === pair[side], none = !on && p.id !== pair[1 - side] && !between(fights, [p.id, pair[1 - side]]).length;
          return <Button key={p.id} disabled={none} aria-pressed={on} className={cx('min-h-10 px-3 disabled:opacity-40', on && 'border-(--pc) bg-(--pc)/25')} onClick={() => pick(side, p.id)}>{p.name}</Button>;
        })}
      </div>
    </div>);
}

/** The ratings with how sure they are, and how they came about. */
function Report({ watch }: { watch: (id: string) => void }) {
  const hard = ARENA_PILOTS.find((p) => p.skill === 'hard')!, models = ARENA_PILOTS.filter((p) => p.maker), better = models.filter((p) => p.low > hard.high).length;
  const from = Math.min(...ARENA_PILOTS.map((p) => p.low)) - 20, wide = Math.max(...ARENA_PILOTS.map((p) => p.high)) + 20 - from, at = (rating: number) => `${(100 * (rating - from)) / wide}%`;
  return (
    <section className="mt-12 border-t border-line pt-8">
      <h2 className="m-0 mb-2.5 text-3xl leading-tight">{better} of {models.length} AI models clearly outfly the game's best pilot</h2>
      <Text>Everybody fought everybody else, in ships that the models had never seen. The game's own pilot at Normal is rated 1000. A pilot rated 100 points higher than another wins 64% of their fights.</Text>
      <div id="chart" className="mt-5">
        {ARENA_PILOTS.map((p) => (
          <div key={p.id} className="grid grid-cols-[150px_minmax(0,1fr)_48px_76px] items-center gap-3.5 border-t border-rule py-1.5 max-sm:grid-cols-[118px_minmax(0,1fr)_40px]">
            <div className={cx(!p.maker && 'opacity-65')}><b className="font-semibold">{p.name}</b>{p.maker && <span className="block text-sm opacity-70">{p.maker}{p.dollars ? `, $${p.dollars.toFixed(2)}` : ''}</span>}</div>
            <div className="relative h-6" role="img" aria-label={`Between ${p.low} and ${p.high}`} title={`Between ${p.low} and ${p.high}`}>
              <i className="absolute top-2.5 h-1 rounded bg-edge" style={{ left: at(p.low), width: `${(100 * (p.high - p.low)) / wide}%` }} />
              <i className="absolute top-1 size-4 -translate-x-1/2 rounded-full" style={{ left: at(p.rating), background: colorOf(p) }} />
            </div>
            <b className="text-right tabular-nums">{p.rating}</b>
            {WATCHED.includes(p) ? <Button className="min-h-10 px-2 max-sm:hidden" onClick={() => watch(p.id)}>Watch</Button> : <span className="max-sm:hidden" />}
          </div>))}
      </div>
      <p className="mt-3 text-sm opacity-70">Dot: the rating. Line: where the true one lies, 19 times in 20, as far as the luck of the fights goes. Dollars: what the model cost to write its pilot. {RATED.fights.toLocaleString('en')} fights on {RATED.date}{RATED.balance ? `, balance version ${RATED.balance} of the game` : ''}.</p>
      <h2 className="mt-8 mb-2 text-xl">How it works</h2>
      <Text>Each model got the same brief and five rounds. After each round its pilot fought the game's own three pilots, and the model read how that went before it wrote the next version. Each wrote one pilot, so another try might do better or worse.</Text>
      <Text>The programs run in a sandbox, with a limit on what they may work out. They see what a player sees, and press the same keys. The fights on this page are flown anew for each version of the game, so they aren't the ones that were rated.</Text>
      <Text><a className="text-gold underline underline-offset-4" href={CODE}>Read the pilots' code, and how to write one</a></Text>
    </section>);
}

/** What changes every frame, straight into the page. */
function showFrame({ replay }: ArenaPlayer, stage: HTMLElement, inOrder: boolean): void {
  if (!replay) return;
  const { ships } = replay.world, part = (sel: string) => stage.querySelector<HTMLElement>(sel)!;
  for (const side of [0, 1]) {
    const s = ships[inOrder ? side : 1 - side];
    part(`.side${side} .crew .fill`).style.width = `${(100 * s.crew) / s.cfg.crew}%`;
    part(`.side${side} .energy .fill`).style.width = `${(100 * s.energy) / s.cfg.energy.max}%`;
    part(`.side${side}`).classList.toggle('dead', !s.alive);
  }
  const timeline = stage.querySelector<HTMLInputElement>('#timeline')!, at = clock(replay.position * replay.length);
  timeline.value = String(Math.round(replay.position * Number(timeline.max)));
  timeline.ariaValueText = `${at} of ${clock(replay.length)}`;
  part('#clock').textContent = at;
}

async function boot(): Promise<void> {
  startTelemetry();
  const root = createRoot($('#arena'));
  try {
    const [config, fights] = await Promise.all([loadConfig(browserReadJson), browserReadJson('arena-fights.json') as Promise<unknown> as Promise<SavedFight[]>]);
    root.render(<Page config={config} fights={fights.filter(({ seats }) => seats.every((id) => WATCHED.some((p) => p.id === id))).sort(better)} />);
  } catch (err) {
    const theirs = err instanceof NoWebGLError || err instanceof DownloadError;
    root.render(<Failed why={(err as Error).message} />);
    (theirs ? reportPlayerProblem : reportError)(err as Error, { where: 'arena' });
  }
  void loadErrorReporting();
}

/** The fights can't be shown, but the ratings can. */
const Failed = ({ why }: { why: string }) => (
  <main className="mx-auto max-w-6xl px-4 pb-16">
    <h1 className="mt-10 mb-2.5 text-4xl">AI models wrote these pilots</h1>
    <Text>The fights can't be shown. {why}</Text>
    <Report watch={() => {}} />
  </main>);

void boot();
