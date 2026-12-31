// The How to play screen, opened from the menu or the pause screen: what a new player needs to know before the first fight.
// It says how the shipped config plays, apart from the keys and the power-ups, which are the ones in use. The README's
// opening and Controls sections say the same at more length: keep the two in step.

import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { GOAL_KINDS, goalIntro } from './goals.ts';
import { keyLabel } from './key-letters.ts';
import { hasHazard, MINIATURE, type MiniatureHazard } from './miniature.ts';
import { PowerUpIcon } from './power-up-ui.tsx';
import { powerUpEffect } from './power-up-words.ts';
import { SidePage } from './side-page.tsx';
import { cx, Key, playerColor, Section, SwitchButton } from './ui-kit.tsx';
import type { Game } from './main.ts';

const POINTS = 'Stronger opponents, a weaker ship and more crew left earn more points.';
/** What the gauntlet (src/gauntlet.ts) is about, over so many stops, on the menu: two lines. */
export const gauntletIntro = (fights: number): string =>
  `${fights === 1 ? 'One computer ship.' : `Cross a map of ${fights} ever harder stops. Crew carries over, and each win makes you stronger.`} ${POINTS}`;
/** How a run of it goes, at more length. */
const gauntletHelp = (fights: number): string =>
  (fights === 1 ? 'One computer ship. ' : `Find your way over a map of ${fights} ever harder stops: ships, aces, missions, bosses and a dock. Crew carries over, and each win brings a repair, a lasting upgrade or the special of the ship you beat. `) + POINTS;

/** How it goes for two (src/coop.ts), over so many stops. */
export const coopHelp = (fights: number): string =>
  `Two players side by side ${fights === 1 ? 'against a pair of computer ships' : `over a map of ${fights} ever harder stops. Each has their own crew and upgrades`}. ` +
  'A ship that is lost is towed home if its partner wins. With both lost, the run is over.';

/** How the daily run differs (src/day.ts). */
export const DAILY_HELP = 'Everyone flies the same ship today, over the same map, against the same opponents and with the same upgrades to pick from. Fly it as often as you like: your best run counts.';

/** What the campaign is about, on the menu, where it has the room of the other modes' words: two lines. */
export const CAMPAIGN_INTRO = 'Lead an ark ship through a galaxy that the Dominion holds, turn by turn. Build a fleet from the ships you beat, and destroy the flagship before it comes for you. How to play tells you more.';
/** What a new player can't read off the campaign's own screens (src/campaign.ts): what wins and loses it, and what lasts from one battle to the next. */
const CAMPAIGN_HELP: { title: string; rules: ReactNode[] }[] = [
  { title: 'Winning', rules: [
    <>Destroy the Dominion's flagship. Attack it when you are ready, or it comes for you once the <b>alarm</b> is full.</>,
    'The alarm rises every turn, and more for most places you take, so choose what is worth it.',
    'Freeing some planets makes the flagship weaker.',
  ] },
  { title: 'Your fleet', rules: [
    'Beat two ships of a kind, and you can build your own.',
    'Crew lost in battle stays lost until you send more from the ark.',
    'A destroyed ship is lost. Build another to replace it.',
  ] },
  { title: 'Battles', rules: [
    'You fly the first ship of your fleet. The next comes in when it is lost.',
    <><b>Launch bays</b> let two, then three fight side by side. Far from your start, the Dominion does so too.</>,
    'Lose a battle or retreat, and the campaign goes on. You lose it only if the flagship, once it hunts you, beats your last ship or finds you with none.',
  ] },
];

/** One subject: a heading and a few short sentences. */
const Topic = ({ title, className, children }: { title: string; className?: string; children: ReactNode }) => (
  <Section title={title} className={cx('phone:py-2 [&_p]:m-0 [&_p+p]:mt-1.5', className)}>{children}</Section>);

/** What a hazard does, beside a small fight in which one catches a ship. */
const Hazard = ({ g, of, children }: { g: Game; of: MiniatureHazard; children: ReactNode }) => (
  <div className="flex items-center gap-2.5" data-hazard={of}>
    {hasHazard(g.config, of) && <HazardPicture g={g} of={of} />}
    <p className="min-w-0 flex-1">{children}</p>
  </div>);

function HazardPicture({ g, of }: { g: Game; of: MiniatureHazard }) {
  const canvas = useRef<HTMLCanvasElement>(null), { config } = g;
  useEffect(() => g.addMiniature(canvas.current!, of), [g, config, of]);
  return <canvas ref={canvas} aria-hidden="true" style={MINIATURE} className="flex-none rounded-md border border-line bg-space" />;
}

/** What the screen is split into (Game.howTab), and what its two tabs say. */
const TABS: Record<Game['howTab'], string> = { basics: 'Basics', modes: 'Modes' };

/** `wait`: over a pause online, why the match stands still, in place of the title and always in view. */
export function HowToPlay({ g, wait }: { g: Game; wait?: ReactNode }) {
  const show = (tab: Game['howTab']) => {
    g.howTab = tab;
    document.querySelector('#how-to-play')?.scrollTo(0, 0);
    g.render();
  };
  return (
    <SidePage g={g} id="how-to-play" title="How to play" closeId="btn-how-close" wait={wait} steady
              beside={
                <div id="how-tabs" role="group" aria-label="Part of How to play" className="flex w-56 shrink-0 [--pc:var(--color-gold)] phone:w-44">
                  {(Object.keys(TABS) as Game['howTab'][]).map((tab) => <SwitchButton key={tab} data-tab={tab} pressed={g.howTab === tab} onClick={() => show(tab)}>{TABS[tab]}</SwitchButton>)}
                </div>}>
      {g.howTab === 'basics' ? <Basics g={g} /> : <Modes g={g} />}
    </SidePage>);
}

/** No cell of either is left empty, in two columns or four. */
const Grid = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div className={cx('grid w-[1310px] max-w-[calc(96*var(--vw))] shrink-0 grid-cols-1 gap-3 min-[560px]:grid-cols-2 min-[900px]:grid-cols-4 phone:gap-2', className)}>{children}</div>);

/** In four columns the power-ups fill the last one from top to bottom. */
const Basics = ({ g }: { g: Game }) => (
  <Grid>
    <Topic title="Goal" className="min-[900px]:col-span-2"><p>Take the other ship's crew down to zero, and it explodes. Crew doesn't grow back. Alone? Try the <b>Gauntlet</b> or <b>Campaign</b>. To learn a ship, make Player 2 a <b>Target</b>.</p></Topic>
    <Topic title="Energy"><p>Both of your ship's abilities use energy. It refills by itself, faster on some ships.</p></Topic>
    <Topic title="Flying" className="min-[560px]:col-span-2">
      {g.touchUi ? <TouchHelp /> : <KeysHelp g={g} />}
      <p>Let go of thrust and you keep drifting. To stop, turn round and thrust the other way.</p>
      <p>Fly off one edge of the arena and you come back on the opposite one.</p>
    </Topic>
    <Topic title="Gravity">
      <p>The planet in the middle pulls in ships, asteroids and solid shots. Crashing into it costs crew: the faster, the more. In too deep to climb straight out? An arrow by your ship shows which way to thrust.</p>
    </Topic>
    <Topic title="Hazards" className="min-[560px]:col-span-2 min-[560px]:max-[900px]:order-1">
      <div className="grid gap-x-4 gap-y-2 min-[560px]:grid-cols-2">
        <Hazard g={g} of="flare"><b>Stars</b> throw flares that shut ships down.</Hazard>
        <Hazard g={g} of="jets"><b>Black holes</b> fire jets that fling ships away.</Hazard>
      </div>
      <p className="mt-1.5!">Marked first, both burn up missiles, mines and drones. <b>Platforms</b> fire inside their ring, <b>mines</b> go off near ships. On the menu, press <b>Melee</b> again to pick how many there are, or exactly which, and special rules.</p>
    </Topic>
    <Topic title="Slingshot"><p>Inside the dashed ring around the planet, you fall faster and your engine can push you past your top speed. Dive in, thrust, and shoot out the other side.</p></Topic>
    <PowerUps g={g} />
  </Grid>);

/** The ways to play that have rules of their own. In four columns the melee and the gauntlet stand side by side, over the scores and the campaign. */
function Modes({ g }: { g: Game }) {
  const { gauntlet, teams, missions } = g.config;
  return (
    // (Set tighter, as these are the longest words: they fit a tablet without scrolling.)
    <Grid className="leading-tight">
      <Topic title="Melee" className="min-[560px]:col-span-2">
        <p><b>Sides</b> says who fights: a duel of one ship each, or up to four players with several, free for all, in two teams or together against a mission (PvE). When one of those is lost, the next comes in through a gate. The last with ships left wins; a mission has its own goal.</p>
        <p>Two teams can fight for something else instead:</p>
        <ul className="m-0 list-disc pl-4">{GOAL_KINDS.filter((kind) => kind !== 'last').map((kind) => <li key={kind}>{goalIntro(missions, { kind, attackers: g.seating.goal.attackers })}</li>)}</ul>
      </Topic>
      <Topic title="Scores and budgets" className="min-[560px]:col-span-2 min-[900px]:order-1 min-[900px]:col-span-1">
        <p>The number on a ship is its <b>balance score</b>: the stronger the ship, the higher.</p>
        <p>In a melee your ships are drawn by chance, with scores that add up to no more than your <b>budget</b>: {teams.defaultBudget} a player to start with, in two teams for each player of the larger one. <b>+</b> and <b>−</b> change it. <b>Keep</b> the ships you like, and <b>New</b> redraws the rest. A smaller one is a handicap.</p>
      </Topic>
      <Topic title="Gauntlet" className="min-[560px]:col-span-2">
        <p>{gauntletHelp(gauntlet.fights.length)}</p>
        <p><b>Today's run</b>: {DAILY_HELP}</p>
      </Topic>
      <Topic title="Campaign" className="min-[560px]:col-span-2 min-[900px]:order-1 min-[900px]:col-span-3">
        <div className="grid gap-x-6 gap-y-2 min-[560px]:grid-cols-3">
          {CAMPAIGN_HELP.map(({ title, rules }) => (
            <div key={title}>
              <h3 className="m-0 mb-1 text-sm font-semibold text-gold">{title}</h3>
              <ul className="m-0 list-disc space-y-1 pl-4">{rules.map((rule, i) => <li key={i}>{rule}</li>)}</ul>
            </div>))}
        </div>
      </Topic>
    </Grid>);
}

/** Every power-up there can be: its picture, and exactly what it does. */
function PowerUps({ g }: { g: Game }) {
  const { enabled, kinds } = g.config.game.powerUps, some = enabled ? kinds.filter((k) => k.weight > 0) : [];
  return (
    <Topic title="Power-ups" className="order-2 min-[560px]:col-span-2 min-[900px]:order-none min-[900px]:col-span-1 min-[900px]:col-start-4 min-[900px]:row-span-3 min-[900px]:row-start-1">
      {some.length === 0 ? <p>The game's settings have them turned off.</p> : <>
        <p>Now and then one drifts in close to the planet. It moves to a ship that comes near, and the first to touch it has it.</p>
        <ul className="m-0 mt-2.5 grid list-none gap-x-4 gap-y-2.5 p-0 min-[560px]:grid-cols-2 min-[900px]:grid-cols-1 phone:mt-2 phone:gap-y-2">
          {some.map((what, i) => (
            <li key={i} className="flex items-start gap-2.5">
              <PowerUpIcon what={what} className="size-9 flex-none" />
              <div className="min-w-0 wrap-anywhere"><b style={{ color: what.color }}>{what.name}</b><br />{powerUpEffect(what)}</div>
            </li>))}
        </ul>
      </>}
    </Topic>);
}

/** What each player's keys do in a fight. Online a player flies with either set. */
function KeysHelp({ g }: { g: Game }) {
  const { players, pause } = g.config.controls;
  // (A team's colours are for those who are there: without a player 2 theirs is the usual one, unless player 1 has that.)
  const [first, second] = g.config.game.render.playerColors, colors = g.seating.inTeams && !g.seating.crowd[1]?.human ? [g.colors[0], g.colors[0] === second ? first : second] : g.colors;
  return (
    <>
      <table className="mb-1.5 w-full text-left [&_td]:pr-2 [&_td]:wrap-anywhere [&_th]:pr-2 [&_th]:font-normal">
        <thead className="text-xs opacity-70"><tr><th></th><th>Turn</th><th>Thrust</th><th>Primary</th><th>Special</th></tr></thead>
        <tbody>
          {players.map((k, i) => (
            <tr key={i} className="font-bold" style={playerColor(colors[i])}>
              <th className="text-(--pc)">Player {i + 1}</th><td><Key code={k.left} /> / <Key code={k.right} /></td><td><Key code={k.thrust} /></td><td><Key code={k.primary} /></td><td><Key code={k.secondary} /></td>
            </tr>))}
        </tbody>
      </table>
      <p>{g.online && 'Online, use either set. '}Most abilities repeat while held. {pause && pause !== 'Escape' ? `Esc or ${keyLabel(pause)}` : 'Esc'} pauses.</p>
    </>);
}

const TouchHelp = () => (
  <p>Touch the lower left of the screen and drag: your ship turns to where you point, and thrusts when you push past the inner ring. The two buttons on the right are your ship's abilities. The II button at the top pauses.</p>);
