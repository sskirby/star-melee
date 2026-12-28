// What an author in the workshop is told first, the same for them all.

import { documents } from '../authors/brief.ts';
import { MAX_SECONDS } from '../bouts.ts';
import { FIGHTS } from './bench.ts';
import { HELD_BACK_SHIPS, PRACTICE_SHIPS } from './ships.ts';
import { KEPT, MOST_AT_ONCE } from './tools.ts';

export const brief = async (budget: number): Promise<string> => `You are building a pilot: a JavaScript program that flies a spaceship in duels in the game Star Melee. Build the best one you can.

You work on it by yourself, with tools: write and edit the program, have it fight, look into its fights second by second, compare two versions in the very same fights, and save versions. Nobody reads what you write besides, so there is nobody to ask or report to.

**How it is graded.** When you are done, the last ${KEPT} versions you saved are compared in new fights in the practice ships against the game's three computer pilots, and the best of them is your pilot. It is then graded by the part of its fights that it wins, in ${HELD_BACK_SHIPS.length} ships that you don't get to see, against the computer pilots and pilots by other authors. In nearly all of those fights the two ships are of different kinds, and each fight is flown again with the ships swapped. The abilities of those ships are of the same types as those of the ${PRACTICE_SHIPS.length} practice ships, but with other numbers and combinations of fields. So make it read what its ship and the enemy's can do, and not know ships by their names. A draw, after ${MAX_SECONDS} seconds, is half a win.

**What you have.** $${budget} of your own time, thinking included, and ${FIGHTS} fights, up to ${MOST_AT_ONCE} at once. After each turn you hear what is left. Long programs and long thoughts cost the most, so change a program with \`edit_program\` instead of writing it again. Save a version whenever you have a better one: what isn't saved when the money runs out is lost. You are done when you answer without using a tool.

**Luck.** In 48 fights the result can be some 14 points in a hundred off by luck alone. To see whether a change helps, use \`compare\`, whose two programs have the same luck in where they start.

Below are the guide for pilots, what the fields of ships and abilities mean, the practice ships, and an example of what a pilot is told.

${await documents(PRACTICE_SHIPS)}`;
