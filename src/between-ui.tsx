// What the screens after a fight have in common, whatever the mode: the running score, the way out, and online what has become
// of the other player.

import type { ReactNode } from 'react';
import type { Game } from './main.ts';
import type { OnlineSession } from './online.ts';
import { fightRoasts } from './highlights.ts';
import { roasts } from './roast.ts';
import { settings } from './settings.ts';
import { matchesIn } from './tally.ts';
import { Button, cx, HoldButton, Note } from './ui-kit.tsx';
import { listed } from './util.ts';

type GameProps = { g: Game };

/** A button's keyboard shortcut, "(Enter)". Not on a touch screen, where there are no keys. */
export const Shortcut = ({ g, children }: GameProps & { children: ReactNode }) => (g.touchUi ? null : <small>({children})</small>);

/** Online, what the other player of this fight, or either one to a spectator, calls themselves; '' if nothing, or if it is this one. */
export const othersName = (g: Game, i: number): string => (i === g.you ? '' : g.fightNames[i]);

/** Leave online play, or go back to the menu offline: what Quit means on every screen. */
export const offlineOnline = <T,>(g: Game, offline: T, online: T): T => (g.online && !g.online.alone ? online : offline);

/** Who else has the game out of sight, if anyone, as the start of a sentence. */
export function whoIsAway(g: Game): string | null {
  const o = g.online;
  if (o?.absent || o?.awaited) return null; // worse than that: whoIsLost
  if (o?.inMelee) return o.theirAway ? o.opponent : null; // (the host: for the others the computer flies)
  if (!o?.watching) return o?.theirAway ? o.opponent : null;
  return o.away.includes(true) ? o.nameOf(o.away.indexOf(true)) : null;
}

/** What to say of a guest who was lost in the middle of the match, if they are still awaited. `short`: where a phone has one line for it. */
export function whoIsLost(g: Game, short?: boolean): string | null {
  const o = g.online;
  if (o?.awaited === 'back') return `${o.opponent} is coming back...`;
  if (o?.awaited && o.noWayBack) return o.noWayBack;
  const who = o?.absent ? o.nameOf(1) : o?.awaited ? o.opponent : null;
  return who && `${who} lost connection${short ? '' : '. Waiting for them to come back...'}`;
}

/** Why the match stands still. `short`: see whoIsLost. */
export const waitReason = (g: Game, short?: boolean): string =>
  whoIsLost(g, short) ?? (whoIsAway(g) ? `${whoIsAway(g)} switched away` : g.spectating ? 'Waiting for the host...' : g.online?.melee ? `Waiting for ${listed(g.online.lock!.unheard.map((i) => g.online!.nameOf(i))) || 'the others'}...` : `Waiting for ${g.online?.names[g.online.across] || (g.mode === 'melee' ? 'the host' : g.online?.otherIs)}...`);

/** Gauntlets, with the other player gone: this one flies on with a computer in their place. */
export const CarryOn = ({ g, ...props }: GameProps & { className?: string; big?: boolean }) => (
  g.online?.mayCarryOn ? <Button id="btn-carry-on" {...props} onClick={() => g.online?.carryOn()}>Carry on with a computer wingman {g.enterCarriesOn && <Shortcut g={g}>Enter</Shortcut>}</Button> : null);

/** What giving up on the other player comes to. */
export const stopWaiting = (g: Game): string => (g.coop.run ? 'End the run' : 'Stop waiting');

/** Why the other side is gone, and whether someone else can still come. */
export const partedNote = (g: Game): string => `${g.parted?.reason ?? ''}${g.online?.waiting ? ` ${g.lobby.roomNote}` : g.parted?.returns ? ` ${g.lobby.returnNote}` : ''}`;

/** This player is ready, and the other is not. */
export const waitingForThem = (o: OnlineSession): string => `Waiting for ${o.theOpponent}${o.theirAway ? ', who switched away' : ''}...`;

/** What to do once the other side is gone: a host's room is open for someone else. `why`: say first that they are gone, and how. */
export function PartedButtons({ g, why }: GameProps & { why?: boolean }) {
  const open = !!g.online?.waiting, run = !!g.online?.mayCarryOn; // (then Enter does that)
  return (
    // Always in view, as on a phone big teams are taller than the screen (so it can stand over their lists).
    <div className={cx('sticky bottom-0 z-1 flex flex-col items-center gap-2', why && 'rounded-md bg-space/85 px-3 py-2')}>
      {why && <Note className="text-center">{partedNote(g)}</Note>}
      <div className="flex flex-wrap items-center justify-center gap-3">
        <CarryOn g={g} big />
        {open && <Button id="btn-wait-next" big onClick={() => g.waitForNext()}>Wait for someone else <Shortcut g={g}>Enter</Shortcut></Button>}
        {g.parted?.rejoin && <Button id="btn-parted-rejoin" big onClick={() => g.rejoinParted()}>Join again {!run && <Shortcut g={g}>Enter</Shortcut>}</Button>}
        {g.parted?.reload && <Button id="btn-parted-reload" big onClick={() => location.reload()}>Reload</Button>}
        <Button id="btn-parted-menu" big={!open && !run && !g.parted?.reload && !g.parted?.rejoin} onClick={() => g.leaveParted()}>{run ? 'End the run' : 'Back to menu'} <Shortcut g={g}>{open || run || g.parted?.rejoin ? 'Esc' : 'Enter'}</Shortcut></Button>
      </div>
    </div>);
}

/** Between two fights of a gauntlet online: who is missed. */
export const runNote = (g: Game): string => whoIsLost(g) ?? (whoIsAway(g) ? `${whoIsAway(g)} switched away.` : g.spectating ? 'Waiting for the players...' : '');

/** Between duels online: that Esc, just tapped, has to be held. */
export const leaveHintNote = (g: Game): string => (g.online && g.leaveHint && !g.parted && !g.online.mayStopWaiting ? 'Hold Esc to leave.' : '');

/** Between two fights of a gauntlet: the way out of it, and online what has become of the other player. */
export function LeaveRun({ g }: GameProps) {
  const o = g.online;
  if (g.parted) return <PartedButtons g={g} why />;
  return (
    <>
      {o && <Note>{[runNote(g), leaveHintNote(g)].filter(Boolean).join(' ')}</Note>}
      <CarryOn g={g} big />
      {o?.mayStopWaiting && <HoldButton g={g} action="stopWaiting" hotkey="Esc" id="btn-stop-waiting">{stopWaiting(g)}</HoldButton>}
      <HoldButton g={g} action="leave" hotkey={o?.mayStopWaiting ? undefined : 'Esc'} id="btn-between-quit">{offlineOnline(g, 'End the run', 'Leave online game')}</HoldButton>
    </>);
}

/** A headline with a long name in it is smaller on a phone, or it would push the buttons off the screen. */
export const isLong = (title: string): boolean => title.length > 20;

/** How many matches were drawn, as the end of a running score. */
const drawsNote = (draws: number): string => (!draws ? '' : `, ${draws} draw${draws === 1 ? '' : 's'}`);

/** The running score over rematches, for a screen reader. */
export const tallyNews = (g: Game): string => (matchesIn(g.tally) && !g.fightCrowd
  ? `Score: ${g.playerName(0)} ${g.tally.wins[0]}, ${g.playerName(1)} ${g.tally.wins[1]}${drawsNote(g.tally.draws)}.` : '');

/** The running score over rematches. Nothing if there is none: someone else has taken the seat across. */
export function TallyLine({ g }: GameProps) {
  const { tally } = g;
  if (!matchesIn(tally) || g.fightCrowd /* it is of duels and team battles */) return null;
  const side = (i: number) => <bdi style={{ color: g.colors[i] }}>{g.playerName(i)}</bdi>; // (a name in a script that runs the other way must not swap the numbers)
  return (
    <p id="tally" className="m-0 text-lg tabular-nums">
      {side(0)} <b>{tally.wins[0]} – {tally.wins[1]}</b> {side(1)}<span className="opacity-60">{drawsNote(tally.draws)}</span>
    </p>);
}

/** The most jokes on one screen: the last ones. */
const MOST_ROASTS = 3;

/** A joke about each ship that crashed itself to death: of the whole fight on its result, or of the ships that are there as it ends (src/roast.ts). */
export function roastLines(g: Game): string[] {
  if (!g.world || !settings().roasts) return [];
  const lines = g.overlay === 'over' && g.recording ? fightRoasts(g.recording.log.losses, g.recording.world, g.config.game) : roasts(g.world, g.config.game.roasts);
  return lines.slice(-MOST_ROASTS);
}
export function Roasts({ g }: GameProps) {
  return <>{roastLines(g).map((line, i) => <Note key={i} className="roast max-w-[560px] text-center italic">{line}</Note>)}</>;
}

