// The screens of a team battle (src/modes/team-battle.ts): between two duels, and how it ended.

import { isLong, leaveHintNote, offlineOnline, othersName, PartedButtons, Roasts, TallyLine, tallyNews, waitingForThem, whoIsLost } from './between-ui.tsx';
import type { Game } from './main.ts';
import { headline, type ModeScreens, type Result } from './mode-ui.ts';
import { OwnTeam, PlayerColumn, playersNews, TEAM_TAP_HINT } from './picker-ui.tsx';
import { Button, cx, HoldButton, Note, Overlay, Panel, Sub, Title } from './ui-kit.tsx';

type GameProps = { g: Game };

function teamResult(g: Game): Result | null {
  const tm = g.teamBattle.match;
  const w = tm?.winner;
  if (!tm || w == null) return null;
  if (w < 0) return { title: 'Both teams destroyed', sub: 'The last two ships took each other out.' };
  const title = w === g.you ? 'Your team wins!' : g.you === null || othersName(g, w) ? `${g.playerName(w)}'s team wins!` : 'Your team lost';
  const left = tm.teams[w].filter((e) => !e.lost);
  const lead = left[0], more = left.length - 1, n = tm.duels.length;
  const sub = `${g.ship(lead.id).name}${lead.crew != null ? ` with ${lead.crew} crew` : ''}${more ? ` and ${more} more ship${more === 1 ? '' : 's'}` : ''} left, after ${n} duel${n === 1 ? '' : 's'}.`;
  return { title, color: g.colors[w], sub };
}

/** How the last duel of a team battle ended. */
function betweenResult(g: Game): Result | null {
  const duel = g.teamBattle.match?.duels.at(-1);
  if (!duel) return null;
  const names = duel.ships.map((id) => g.ship(id).name), w = duel.winner;
  if (w < 0) return { title: 'Both ships destroyed', sub: `${names[0]} and ${names[1]} are gone.` };
  const repaired = g.config.teams.survivorKeepsCrew === false ? ' and is repaired' : '';
  return { title: `${g.playerName(w)} won the duel`, color: g.colors[w], sub: `${names[w]} survives with ${duel.crew[w]} crew${repaired}. ${names[1 - w]} is lost.` };
}

/** Between duels: what the next one waits for, if not just the countdown. */
function betweenNote(g: Game): string {
  const o = g.online;
  if (!o) return !g.countdownPaused ? '' : g.touchUi ? 'Countdown paused.' : 'Countdown paused. Tap Esc to go on.';
  const lost = whoIsLost(g);
  if (lost) return lost;
  if (o.watching) return 'Waiting for the players...';
  if (o.next?.me) return waitingForThem(o);
  if (o.next?.them) return `${o.opponent} is ready.`;
  return o.theirAway ? `${o.opponent} switched away.` : '';
}

/** The ships of the next duel of a team battle. */
export const nextShips = (g: Game): string[] => g.teamBattle.match?.nextDuel().map(({ id }) => g.ship(id).name) ?? [];

/** Between two duels of a team battle: how the last one ended and who fights next. */
function Between({ g }: GameProps) {
  const tm = g.teamBattle.match, o = g.online, r = betweenResult(g);
  if (!tm || !r) return null;
  const next = nextShips(g);
  const left = g.countdownPaused ? 'paused' : `${Math.max(0, Math.ceil(g.betweenTimer))}s`;
  return (
    <Overlay id="between" bar={!!g.online}>
      <Title small={isLong(r.title)} color={r.color}>{r.title}</Title>
      <Sub>{r.sub}</Sub>
      <Roasts g={g} />
      {/* Above the teams: below them, a phone's Next battle button would cover it. */}
      {!g.parted && <p className="m-0 text-lg">Next: <b style={{ color: g.colors[0] }}>{next[0]}</b> vs <b style={{ color: g.colors[1] }}>{next[1]}</b></p>}
      <Teams g={g} />
      {!g.parted && <Note>{betweenNote(g)}{o?.absence === 'gone' && ` ${o.givesUpIn}`}
        {leaveHintNote(g) && ` ${leaveHintNote(g)}`}</Note>}
      {/* Always in view: on a phone, big teams are taller than the screen, and a paused countdown waits for this. */}
      {!o?.watching && !g.parted && <Button id="btn-next" big className="sticky bottom-0 z-1" onClick={() => g.nextDuelPressed()}>Next battle {g.touchUi
        ? !o?.next?.me && <small>({left})</small>
        : <small>(Enter{o?.next?.me ? '' : `, ${left}`})</small>}</Button>}
      {o?.mayStopWaiting && <HoldButton g={g} action="stopWaiting" hotkey="Esc" id="btn-stop-waiting">Stop waiting</HoldButton>}
      {g.parted ? <PartedButtons g={g} why />
        : <HoldButton g={g} action="leave" hotkey={o?.mayStopWaiting ? undefined : 'Esc' /* (which stops the wait) */} id="btn-between-quit">{offlineOnline(g, 'Quit to menu', 'Leave online game')}</HoldButton>}
    </Overlay>);
}

/** Whose team p is. */
const teamName = (g: Game, p: number): string => (p === g.you ? 'Your team' : othersName(g, p) ? `${othersName(g, p)}'s team`
  : g.you === null ? `Player ${p + 1}` : g.online ? 'Their team' : 'The computer\'s team');

/** Both teams as two lists: lost ships struck out, the ship in the fight highlighted with its crew. */
function Teams({ g }: GameProps) {
  const tm = g.teamBattle.match;
  if (!tm) return null;
  return (
    <div className="teams flex gap-[18px]">
      {tm.teams.map((team, p) => (
        <Panel key={p} color={g.colors[p]} className="side min-w-[230px] px-3 py-2">
          <h3 className="m-0 mb-1.5 text-md wrap-anywhere text-(--pc)">{teamName(g, p)} · {tm.remaining(p)} left</h3>
          <ol className="m-0 list-decimal pl-5 text-sm leading-[1.6]">
            {team.map((e, i) => {
              const s = g.ship(e.id);
              return (
                <li key={i} data-tip-ship={s.id}
                    className={cx('cursor-help', e.lost ? 'lost line-through opacity-40' : i === tm.next[p] && 'font-bold text-(--pc)')}>
                  {s.name}{!e.lost && e.crew != null && <> <span className="text-xs font-normal opacity-70">{e.crew}/{s.crewMax ?? s.crew} crew</span></>}
                </li>);
            })}
          </ol>
        </Panel>))}
    </div>);
}

export const TEAM_SCREENS: ModeScreens = {
  intro: () => 'Each player gets a random team of ships whose balance scores fit their budget. Keep the ships you like, and New team redraws the rest. The winner of each duel stays in, with the crew it has left, and faces the other team\'s next ship.',
  Columns: ({ g }) => g.picks.map((_, i) => <PlayerColumn key={i} g={g} i={i} list={<OwnTeam g={g} i={i} />} />),
  menuNews: playersNews,
  tapHint: () => TEAM_TAP_HINT,
  Between,
  betweenNews: (g) => headline(betweenResult(g)),
  betweenNote,
  result: teamResult,
  Score: TallyLine,
  scoreNews: tallyNews,
  Sides: Teams,
  again: () => 'Rematch with the same teams',
  back: () => 'Change teams',
  lastFight: 'the last duel',
};
