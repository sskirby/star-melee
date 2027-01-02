// What the screens after a fight have in common, whatever the mode: the running score, the way out, and online what has become
// of the other player.

import { Fragment, type ReactNode } from 'react';
import type { Game } from '../../app/main.ts';
import type { OnlineSession } from '../../online/online.ts';
import { TEAM_NAMES, TEAMS } from '../../sim/world/sides.ts';
import { matchesIn } from '../../match/tally.ts';
import type { Color } from '../../config/types.ts';
import { Button, cx, HoldButton, KeyButton, Note } from './ui-kit.tsx';
import { listed, counted } from '../../maths/util.ts';
import { PLAYER_2, playerNumber } from '../../config/players.ts';
import { shipNumber } from '../../sim/world/seats.ts';

type GameProps = { g: Game };

/** Online, what the other player of this fight, or either one to a spectator, calls themselves; '' if nothing, or if it is this one. */
export const othersName = (g: Game, i: number): string => (i === g.you ? '' : g.fightNames[i]);

/** Leave online play, or go back to the menu offline: what Quit means on every screen. */
export const offlineOnline = <T,>(g: Game, offline: T, online: T): T =>
  g.online && !g.online.gauntlet.alone ? online : offline;

/** Who else has the game out of sight, if anyone, as the start of a sentence. */
export function whoIsAway(g: Game): string | null {
  const o = g.online;
  if (o?.guestLost || o?.awaited) return null; // worse than that: whoIsLost
  if (o?.inMelee) return o.theirAway ? o.opponent : null; // (the host: for the others the computer flies)
  if (!o?.watching) return o?.theirAway ? o.opponent : null;
  return o.away.includes(true) ? o.nameOf(playerNumber(o.away.indexOf(true))) : null;
}

/** What to say of a guest who was lost in the middle of the match, if they are still awaited. `short`: where a phone has one line for it. */
export function whoIsLost(g: Game, short?: boolean): string | null {
  const o = g.online;
  if (o?.awaited === 'back') return `${o.opponent} is coming back...`;
  if (o?.awaited && o.noWayBack) return o.noWayBack;
  const awaited = o?.awaited ? o.opponent : null,
    who = o?.guestLost ? o.nameOf(PLAYER_2) : awaited;
  return who && `${who} lost connection${short ? '' : '. Waiting for them to come back...'}`;
}

/** Why the match stands still. `short`: see whoIsLost. */
export function waitReason(g: Game, short?: boolean): string {
  const lost = whoIsLost(g, short);
  if (lost !== null) return lost;
  const away = whoIsAway(g);
  if (away) return `${away} switched away`;
  return `Waiting for ${g.spectating ? 'the host' : whoIsAwaited(g)}...`;
}

/** Whose keys the match waits for. */
function whoIsAwaited({ online: o, mode }: Game): string | undefined {
  if (o?.melee) return listed(o.hostTicks!.unheard.map((i) => o.nameOf(i))) || 'the others';
  return o?.names[o.across] || (mode === 'melee' ? 'the host' : o?.otherIs);
}

/** Gauntlets, with the other player lost: this one flies on with a computer in their place. */
export const CarryOn = ({ g, ...props }: GameProps & { className?: string; big?: boolean }) =>
  g.online?.gauntlet.mayCarryOn ? (
    <KeyButton id="btn-carry-on" {...props} g={g} act={g.acts.carryOn}>
      Carry on with a computer wingman
    </KeyButton>
  ) : null;

/** What giving up on the other player comes to. */
export const stopWaiting = (g: Game): string => (g.coop.run ? 'End the run' : 'Stop waiting');

/** Why the player is stranded, and whether someone else can still come. */
export function strandedNote(g: Game): string {
  const reason = g.stranded?.reason ?? '';
  if (g.online?.waiting) return `${reason} ${g.lobby.roomNote}`;
  return g.stranded?.returns ? `${reason} ${g.lobby.returnNote}` : reason;
}

/** This player is ready, and the other is not. */
export const waitingForThem = (o: OnlineSession): string =>
  `Waiting for ${o.theOpponent}${o.theirAway ? ', who switched away' : ''}...`;

/** What to do once the player is stranded: a host's room is open for someone else. `why`: say first that the other side is lost, and how. */
export function StrandedButtons({ g, why }: GameProps & { why?: boolean }) {
  const open = !!g.online?.waiting,
    run = !!g.online?.gauntlet.mayCarryOn;
  return (
    // Always in view, as on a phone big teams are taller than the screen (so it can stand over their lists).
    <div
      className={cx('sticky bottom-0 z-1 flex flex-col items-center gap-2', why && 'rounded-md bg-space/85 px-3 py-2')}
    >
      {why && <Note className="text-center">{strandedNote(g)}</Note>}
      <div className="flex flex-wrap items-center justify-center gap-3">
        <CarryOn g={g} big />
        {open && (
          <KeyButton id="btn-wait-next" big g={g} act={g.acts.waitForNext}>
            Wait for someone else
          </KeyButton>
        )}
        {g.stranded?.rejoin && (
          <KeyButton id="btn-stranded-rejoin" big g={g} act={g.acts.rejoin}>
            Join again
          </KeyButton>
        )}
        {g.stranded?.reload && (
          <Button id="btn-stranded-reload" big onClick={() => location.reload()}>
            Reload
          </Button>
        )}
        <KeyButton
          id="btn-stranded-menu"
          big={!open && !run && !g.stranded?.reload && !g.stranded?.rejoin}
          g={g}
          act={g.acts.leaveStranded}
        >
          {run ? 'End the run' : 'Back to menu'}
        </KeyButton>
      </div>
    </div>
  );
}

/** Between two fights of a gauntlet online: who is missed. */
export function runNote(g: Game): string {
  const lost = whoIsLost(g),
    away = whoIsAway(g);
  if (lost !== null) return lost;
  if (away) return `${away} switched away.`;
  return g.spectating ? 'Waiting for the players...' : '';
}

/** Between two fights of a gauntlet: the way out of it, and online what has become of the other player. `first`: a button before that. */
export function LeaveRun({ g, first }: GameProps & { first?: ReactNode }) {
  const o = g.online;
  if (g.stranded) return <StrandedButtons g={g} why />;
  return (
    <>
      {o && <Note>{runNote(g)}</Note>}
      <CarryOn g={g} big />
      {o?.mayStopWaiting && (
        <HoldButton g={g} action="stopWaiting" id="btn-stop-waiting">
          {stopWaiting(g)}
        </HoldButton>
      )}
      <div className="flex flex-wrap items-center justify-center gap-3">
        {first}
        <HoldButton g={g} action="leave" id="btn-between-quit">
          {offlineOnline(g, 'End the run', 'Leave online game')}
        </HoldButton>
      </div>
    </>
  );
}

/** A headline with a long name in it is smaller on a phone, or it would push the buttons off the screen. */
export const isLong = (title: string): boolean => title.length > 20;

/** How many matches were drawn, as the end of a running score. */
const drawsNote = (draws: number): string => (draws ? `, ${counted(draws, 'draw')}` : '');

/** Who has a place in the running score, as its result screen calls them, and in which colour. */
function contenders(g: Game): { name: string; color: Color }[] {
  if (g.world?.teamed)
    return TEAM_NAMES.map((name, side) => ({ name, color: g.config.game.render.teamColors[TEAMS[side]][0] }));
  return g.tally.wins.map((_, i) => ({ name: g.playerName(shipNumber(i)), color: g.colors[i] }));
}

/** The running score of the match on the result screen, if there is one: someone else may have taken a seat since the last. */
const hasTally = (g: Game): boolean => matchesIn(g.tally) > 0 && !!g.current?.contenders();

/** The running score over rematches, for a screen reader. */
export const tallyNews = (g: Game): string =>
  hasTally(g)
    ? `Score: ${contenders(g)
        .map(({ name }, i) => `${name} ${g.tally.wins[i]}`)
        .join(', ')}${drawsNote(g.tally.draws)}.`
    : '';

/** The running score over rematches. Nothing if there is none. */
export function TallyLine({ g }: GameProps) {
  if (!hasTally(g)) return null;
  const { wins, draws } = g.tally,
    all = contenders(g),
    name = (i: number) => <bdi style={{ color: all[i].color }}>{all[i].name}</bdi>; // (a name in a script that runs the other way must not swap the numbers)
  return (
    <p id="tally" className="m-0 text-center text-lg tabular-nums">
      {wins.length === 2 ? (
        <>
          {name(0)}{' '}
          <b>
            {wins[0]} – {wins[1]}
          </b>{' '}
          {name(1)}
        </>
      ) : (
        wins.map((n, i) => (
          <Fragment key={i}>
            {i > 0 && ' · '}
            <span className="inline-block">
              {name(i)} <b>{n}</b>
            </span>
          </Fragment>
        ))
      )}
      <span className="opacity-60">{drawsNote(draws)}</span>
    </p>
  );
}
