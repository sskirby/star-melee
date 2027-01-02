// The screens of a duel and of the practice range (src/match/modes/duel.ts).

import { flyerInWords, othersName } from '../../match/flyers.ts';
import { TallyLine, tallyNews } from '../../ui/kit/between-ui.tsx';
import type { Game } from '../../app/main.ts';
import type { ModeScreens, Result } from '../../ui/kit/mode-ui.ts';
import { pickedShips, PlayerColumn, playersNews, SHIP_TAP_HINT } from '../../ui/kit/picker-ui.tsx';
import { MeleeOptions, pickedSides } from './melee-ui.tsx';
import { Button, cx, KeyButton, KeyOf } from '../../ui/kit/ui-kit.tsx';
import type { ShipNumber } from '../../sim/world/seats.ts';
import { playerNumber } from '../../config/players.ts';

type GameProps = { g: Game };

function duelResult(g: Game): Result | null {
  const { world, resultFacts } = g,
    w = world?.winners()[0];
  if (!world || world.winner === null || !resultFacts) return null;
  if (w === undefined) return { title: 'Mutual destruction', sub: 'Nobody made it home.' };
  return {
    title: winnersTitle(g, w),
    color: g.colors[w],
    sub: `${world.ships[w].cfg.name} with ${resultFacts.crewLeft[w]} crew left`,
  };
}

/** Player w won. */
function winnersTitle(g: Game, w: ShipNumber): string {
  if (w === g.you) return 'You win!';
  return g.you === null || othersName(g, w) ? `${flyerInWords(g, w)} wins!` : 'You lose';
}

/** On the practice range: fly another ship, in the order of the menu's list. By touch it is under the pause button, away from both thumbs. */
export const PracticeBar = ({ g }: GameProps) => {
  const { shipBefore, shipNext } = g.practice,
    look = 'bg-space/60 px-3 py-1.5';
  return (
    <div
      id="practice-bar"
      data-keep-clear
      role="group"
      aria-label="Ship"
      className={cx(
        'absolute left-1/2 z-11 flex -translate-x-1/2 items-center gap-2',
        g.touchUi
          ? 'top-26 phone:top-16' /* under the panels, with a power-up's line, which are small on a phone */
          : 'bottom-3',
      )}
      // (A click leaves no focus on them, or Space and Enter would press them in the fight.)
      onMouseDown={(e) => e.preventDefault()}
    >
      <KeyButton id="btn-ship-before" className={look} aria-label="Previous ship" g={g} act={shipBefore}>
        ‹{!g.touchUi && ' Previous ship'}
      </KeyButton>
      {g.touchUi && (
        <span className="text-xs opacity-80" aria-hidden="true">
          Ship
        </span>
      )}
      <Button id="btn-ship-next" className={look} aria-label="Next ship" onClick={shipNext.run}>
        {!g.touchUi && 'Next ship'}
        <KeyOf g={g} act={shipNext} /> ›
      </Button>
    </div>
  );
};

export const DUEL_SCREENS: ModeScreens = {
  intro: () => 'One ship each, one fight. Each player picks a ship; the number on each ship is its balance score.',
  Options: MeleeOptions,
  picked: pickedSides,
  columns: (g) => g.picks.map((_, i) => <PlayerColumn key={i} g={g} i={playerNumber(i)} />),
  menuNews: playersNews,
  cards: pickedShips,
  tapHint: () => SHIP_TAP_HINT,
  result: duelResult,
  Score: TallyLine,
  scoreNews: tallyNews,
  again: () => 'Rematch',
  back: () => 'Change ships',
};

export const PRACTICE_SCREENS: ModeScreens = {
  ...DUEL_SCREENS,
  intro: () => 'Try out a ship on a target that never shoots back. A new one comes for each that you destroy.',
  result: () => null, // (it never ends)
};
