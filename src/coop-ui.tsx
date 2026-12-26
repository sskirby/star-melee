// The screens of a gauntlet for two: the menu's switch for it, what both pick between two fights, and how a run ended.
// The rules are in src/coop.ts, and MatchFlow (src/match-flow.ts) runs it. What it shares with a run for one is in gauntlet-ui.tsx.

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { builtIn, crewLine, Icon, nameTimes, offerText, Upgrades, useFreshPress, wonSub, wonTitle } from './gauntlet-ui.tsx';
import { coopHelp } from './how-to-play.tsx';
import { keyLabel } from './key-letters.ts';
import { SKILL_NAMES } from './skill.ts';
import { Button, cx, Hint, Overlay, Panel, SwitchButton, SwitchRow, Title, useKeysTakeFocus } from './ui-kit.tsx';
import type { CoopRun } from './coop.ts';
import type { Game } from './main.ts';
import type { PlayerKeys } from './types.ts';
import type { Result } from './ui.tsx';

type GameProps = { g: Game };

const PLAYERS = [0, 1] as const;

/** One player or two. It stands where the other modes have their hazards, so that nothing moves. */
export const PlayersSwitch = ({ g }: GameProps) => (
  <SwitchRow id="players-switch" label="Players" title={coopHelp(g.config.gauntlet.fights.length)} className="phone:gap-2 [&_button]:min-w-16">
    {[false, true].map((two) => <SwitchButton key={String(two)} pressed={g.coop.together === two} onClick={() => g.coop.setTogether(two)}>{two ? 'Two' : 'One'}</SwitchButton>)}
    {!g.touchUi && <span className="ml-2.5 self-center text-xs whitespace-nowrap opacity-60 max-[1436px]:[display:none]">{keyLabel(g.config.controls.players[1].secondary)} switches</span>}
  </SwitchRow>);

/** What the keys of player i do here: up and down, as the offers are under one another, or left and right for a player without a key for down. */
const KeysOf = ({ keys: { thrust, down, left, right, primary } }: { keys: PlayerKeys }) => {
  const [before, after] = down ? [thrust, down] : [left, right];
  return <><b>{keyLabel(before)}</b> and <b>{keyLabel(after)}</b>, then <b>{keyLabel(primary)}</b></>;
};

/** What to call player i: online they may have a name. */
const nameOf = (g: Game, i: number): string => g.fightNames[i] || `Player ${i + 1}`;
const lostLine = (g: Game, i: number): string => `${nameOf(g, i)} was lost in this fight and has been towed home.`;
const pilots = ({ fight: { skill } }: CoopRun): string => `${SKILL_NAMES[skill]} pilots`;

/** The screen between fights in words, for a screen reader. */
export function coopNews(g: Game): string {
  const { run } = g.coop;
  if (!run) return '';
  const each = PLAYERS.map((i) => {
    const own = run.runs[i], built = builtIn(own), offers = run.offers(i).map((o) => offerText(own, o)).map(({ name, what }) => `${name}: ${what}.`);
    return `${nameOf(g, i)}: ${run.towed[i] ? `${lostLine(g, i)} ` : ''}${crewLine(own)}${built ? ` Upgrades: ${built.picked.map(([u, times]) => nameTimes(u.name, times)).join(', ')}. In all: ${built.effects}.` : ''}${mayChoose(g, i) ? ` Pick one: ${offers.join(' ')}` : ''}`;
  });
  return `${wonTitle(run)}. ${wonSub(run.gained, run.points)}. ${each.join(' ')} Next: ${run.fight.ships.map((s) => s.name).join(' and ')}, ${pilots(run)}.`;
}

/** Who has picked, and what. */
export function pickedNews(g: Game): string {
  const { run } = g.coop;
  return run ? PLAYERS.flatMap((i) => (run.picked[i] === null ? [] : [`${nameOf(g, i)} picked ${offerText(run.runs[i], run.offers(i)[run.picked[i]]).name}.`])).join(' ') : '';
}

/** Whether the offers of player i are this browser's to pick from. */
const mayChoose = (g: Game, i: number): boolean => !g.parted && (!g.online || i === g.online.me);

/** Player i's side of it: their ship, what is built into it, and what there is to pick from. */
function PlayerOffers({ g, run, i, press }: GameProps & { run: CoopRun; i: number; press: ReturnType<typeof useFreshPress> }) {
  const own = run.runs[i], picked = run.picked[i], mine = mayChoose(g, i), choice = mine ? g.coop.choice[i] : -1, offers = useRef<HTMLDivElement>(null), before = useRef(choice);
  // (Online only your own keys, on either side of the keyboard, do anything here.)
  const keys = g.config.controls.players[g.online ? 0 : i];
  // In a small window, what the keys move to may be out of sight.
  useLayoutEffect(() => {
    if (before.current !== choice) offers.current?.children[choice]?.scrollIntoView({ block: 'nearest' });
    before.current = choice;
  }, [choice]);
  return (
    <Panel color={g.colors[i]} data-player={i} className="flex min-w-0 flex-1 flex-col gap-2 px-3.5 py-3 max-[700px]:px-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="m-0 min-w-0 truncate text-lg text-(--pc)">{nameOf(g, i)}{g.online && g.you === i && ' (you)'}</h2>
        <span className={cx('state text-sm', picked === null ? 'opacity-75' : 'font-bold text-crew')}>{picked !== null ? 'Ready' : !mine ? 'Choosing' : !g.touchUi && <KeysOf keys={keys} />}</span>
      </div>
      <p className="m-0 text-sm">{crewLine(own)}</p>
      {run.towed[i] && <p className="towed m-0 text-sm text-gold">{lostLine(g, i)}</p>}
      <Upgrades run={own} label={`${nameOf(g, i)}'s upgrades`} />
      <div ref={offers} className="offers mt-auto flex flex-col gap-2 pt-1">
        {run.offers(i).map((offer, k) => {
          const { name, what, icon } = offerText(own, offer), chosen = picked === k;
          return (
            <Button key={k} data-offer={`${i}.${k}`} aria-pressed={chosen} disabled={!mine} selected={choice === k} {...press(() => g.coop.choose(i, k))}
                    className={cx('flex scroll-my-3 flex-col items-start gap-0.5 px-3 py-2 text-left short:py-1', chosen && 'border-crew bg-white/10', picked !== null && !chosen && 'opacity-50', !mine && 'pointer-events-none')}>
              <span className="flex items-center gap-2 text-md font-bold">{icon && <Icon d={icon} className="size-4.5 text-gold" />}{name}</span>
              <span className="text-sm opacity-80">{what}</span>
            </Button>);
        })}
      </div>
    </Panel>);
}

/** A fight is won: each player picks what their ship gets before the next. */
export function CoopBetween({ g, roasts, leave }: GameProps & { roasts: ReactNode; leave: ReactNode }) {
  const run = g.coop.run, { players } = g.config.controls, plays = !g.spectating && !g.parted;
  useKeysTakeFocus(players.flatMap((k) => [k.left, k.right, k.thrust, k.down, k.primary]));
  const press = useFreshPress(g);
  if (!run) return null;
  const [a, b] = run.fight.ships;
  return (
    <Overlay id="gauntlet-between" bar={!!g.online && !g.parted} dense>
      <Title small color={g.colors[0]}>{wonTitle(run)}</Title>
      <p className="gained m-0 text-lg text-gold tabular-nums phone:text-md">{wonSub(run.gained, run.points)}</p>
      {roasts}
      <div className="flex w-[900px] max-w-[96vw] shrink-0 items-stretch gap-4 max-[700px]:gap-2">
        {PLAYERS.map((i) => <PlayerOffers key={i} g={g} run={run} i={i} press={press} />)}
      </div>
      <p className="next m-0 text-center text-md">Next: <b className="cursor-help" data-tip-ship={a.id} style={{ color: g.colors[2] }}>{a.name}</b> and <b className="cursor-help" data-tip-ship={b.id} style={{ color: g.colors[3] }}>{b.name}</b>, {pilots(run)}</p>
      {plays && <Hint>The next fight starts when {!g.online ? 'both' : g.online.covered ? 'you' : 'you both'} have picked.{(g.online ? run.picked[g.online.me] !== null : run.picked.some((p) => p !== null)) && ' Pick the same again to change your mind.'}</Hint>}
      {leave}
    </Overlay>);
}

/** How a run for two ended. */
export function coopResult(g: Game): Result | null {
  const run = g.coop.run;
  if (!run?.over) return null;
  const { ships, skill, number } = run.fight;
  if (run.cleared) {
    const each = run.runs.map(({ base, crew }, i) => `${base.name} (${run.towed[i] ? 'towed home' : `${crew} crew left`})`);
    return { title: 'Gauntlet cleared!', color: g.colors[0], sub: `${each.join(' and ')} beat ${run.length === 1 ? 'the only pair that came' : `all ${run.length} pairs`}` };
  }
  const where = `fight ${number} of ${run.length}`;
  return { title: 'Run over', color: g.colors[2], sub: g.world?.winner === -1 ? `All four ships were lost in ${where}` : `${ships.map((s) => s.name).join(' and ')} (${SKILL_NAMES[skill]}) won ${where}` };
}
