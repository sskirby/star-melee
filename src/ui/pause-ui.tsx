// The pause screen, with the ships showing through, and its menu.

import { useLayoutEffect, useState, useEffect } from 'react';
import { keyLabel } from '../settings/key-letters.ts';
import { offlineOnline, othersName, whoIsAway, whoIsLost } from './kit/between-ui.tsx';
import { playerTag } from './hud-ui.tsx';
import { practiceName } from './hud.ts';
import { fitPauseSheets, ShipSheet } from './ship-cards.tsx';
import { matchScreens } from './mode-screens.ts';
import type { Game } from '../app/main.ts';
import {
  Button,
  cx,
  Hint,
  HoldButton,
  KeyButton,
  Overlay,
  SheetBox,
  Sub,
  Title,
  useKeysTakeFocus,
} from './kit/ui-kit.tsx';
import { NetWait } from './net-wait.tsx';
import { FullScreenButton, HomeScreenHint } from './menu-ui.tsx';
import { PLAYER_2, playerNumber } from '../config/players.ts';
import { shipNumber } from '../sim/world/seats.ts';

type GameProps = { g: Game };

export function Pause({ g }: GameProps) {
  const ships = g.world?.ships ?? [];
  useRedrawOnResize(); // (the ships show through the pause screen's dimming, so players can find theirs: the holes follow the window's size)
  useLayoutEffect(() => {
    const screen = document.querySelector<HTMLElement>('#pause');
    if (screen) fitPauseSheets(screen);
  });
  return (
    <Overlay
      id="pause"
      bar={!!g.online || ships.length > 2 /* (the last sheets reach the corner of the gear) */}
      clear={g.shown ? g.renderer.shipSpots(g.shown) : []}
    >
      {/* The menu in the middle, each fighting ship's full sheet beside it on its player's side; on a narrower screen (with room for a scrollbar) the sheets go side by side below it. */}
      <div className="flex max-w-full flex-wrap items-start justify-center gap-x-6 gap-y-3.5 px-3">
        <div
          className={cx(
            'flex basis-full flex-col items-center gap-3.5 phone:gap-1.5',
            ships.length < 3 && 'xl:basis-auto',
          )}
        >
          <PauseMenu g={g} />
        </div>
        {ships.map(
          (s, i) =>
            !s.onCall && (
              <SheetBox
                key={i}
                color={g.colors[i]}
                seeThrough
                className={cx(
                  'pause-ship',
                  `p${i}`,
                  'text-left',
                  ships.length < 3 ? 'w-[300px]' : 'w-[280px]',
                  i === 0 && ships.length < 3 && 'xl:-order-1',
                )}
              >
                <div className="mb-1 text-2xs font-bold tracking-wide text-(--pc) uppercase">
                  {practiceName(g, i) || othersName(g, i) || `Player ${g.playerAt(shipNumber(i)) + 1}`}
                  {playerTag(g, shipNumber(i))}
                </div>
                <ShipSheet g={g} s={g.flownBy(shipNumber(i)) ?? s.cfg} />
              </SheetBox>
            ),
        )}
      </div>
    </Overlay>
  );
}

/** Draw this again whenever the window changes its size. */
function useRedrawOnResize(): void {
  const [, resized] = useState(0);
  useEffect(() => {
    const onResize = () => resized((n) => n + 1);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
}

/** Online: who paused the match, and why if they only looked away. */
export function pauseNote(g: Game): string {
  const o = g.online,
    by = o?.pausedBy;
  if (!o?.hostTicks || by === undefined) return '';
  const what = o.match!.wentAway[by] ? 'switched away, so the game is paused.' : 'paused the game.';
  if (o.watching)
    return o.match!.resumed
      ? `${o.nameOf(PLAYER_2)} is back. The game goes on once a player resumes it.`
      : `${o.nameOf(playerNumber(by))} ${what}`;
  if (o.theirAway) return `${o.opponent} switched away. You can go on once they are back.`;
  if (o.inMelee) return `${by === o.me ? 'You' : o.nameOf(playerNumber(by))} ${what} Any player can resume.`;
  if (o.match!.resumed)
    return `${o.isHost ? `${o.opponent} is back.` : 'You are back in the fight.'} Either of you can resume.`;
  return `${by === o.me ? 'You' : o.opponent} ${what} Either of you can resume.`;
}

/** Highlight this button of the pause screen: 0 to go on, 1 to quit. */
export function highlight(g: Game, choice: Game['pauseChoice']): void {
  if (g.pauseChoice === choice) return;
  g.pauseChoice = choice;
  g.render();
}

/** The pause screen's title and buttons. */
function PauseMenu({ g }: GameProps) {
  const { players } = g.config.controls;
  useKeysTakeFocus(g.steering.flatMap((k) => [k.thrust, k.down]));
  const quit = {
    id: 'btn-quit',
    className: 'col-start-2',
    selected: g.pauseChoice === 1,
    onFocus: () => highlight(g, 1),
    children: offlineOnline(g, matchScreens(g).quit ?? 'Quit to menu', 'Leave online game'),
  };
  return (
    <>
      {/* A stalled match says so in place of these: it comes and goes, and must not move the buttons under anyone's finger. */}
      <div className="relative">
        <div className={cx('flex flex-col items-center gap-3.5', g.netWaiting() && 'invisible')}>
          <Title>Paused</Title>
          {pauseNote(g) && <Sub>{pauseNote(g)}</Sub>}
          {g.fightRule && (
            <Sub>
              {g.fightRule.name}: {g.fightRule.text}
            </Sub>
          )}
        </div>
        {g.netWaiting() && (
          <NetWait
            g={g}
            row
            className={cx(
              'bottom-0',
              g.spectating &&
                !!(whoIsAway(g) ?? whoIsLost(g)) &&
                'xl:max-w-58' /* (a name may be long, and the ships' sheets are close there) */,
            )}
          />
        )}
      </div>
      {!g.spectating && (
        <KeyButton
          id="btn-resume"
          big
          className="disabled:opacity-50"
          disabled={g.online?.theirAway || !!g.online?.awaited /* not until they are back */}
          selected={g.pauseChoice === 0}
          onFocus={() => highlight(g, 0)}
          g={g}
          act={g.acts.resume}
        >
          Resume
        </KeyButton>
      )}
      {/* (The full-screen button goes once pressed, and must not bring Quit under the finger.) */}
      <div className={g.touchUi ? 'grid min-h-9.5 grid-cols-[1fr_auto_1fr] items-center gap-3' : 'flex gap-3'}>
        {g.current?.holdsToQuit() ? (
          <HoldButton g={g} action="leave" {...quit} />
        ) : (
          <Button {...quit} onClick={() => g.quitMatch()} />
        )}
        <FullScreenButton g={g} className="whitespace-nowrap">
          Full screen
        </FullScreenButton>
      </div>
      <HomeScreenHint g={g} />
      {!g.spectating && !g.touchUi && (
        <Hint>
          {keyNames(players.map((k) => k.thrust))} and {keyNames(players.map((k) => k.down))} choose, Enter confirms.
        </Hint>
      )}
    </>
  );
}

/** What these keys are called, one after the other. */
const keyNames = (codes: (string | undefined)[]): string =>
  codes
    .filter((c): c is string => !!c)
    .map(keyLabel)
    .join(' / ');
