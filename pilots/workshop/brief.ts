// What an author in the workshop is told first, the same for them all.

import { documents } from '../authors/brief.ts';
import { MAX_SECONDS } from '../bouts.ts';
import { CHECK_SHIPS, HELD_BACK_SHIPS, PRACTICE_SHIPS } from './ships.ts';
import { CHECKS, FIGHTS, MOST_ANSWERS } from './terms.ts';
import { KEPT, MOST_AT_ONCE } from './tools.ts';

export const brief = async (
  budget: number,
): Promise<string> => `You are building a pilot: a JavaScript program that flies a spaceship in duels in the game Star Melee. Build the best one you can.

You work on it by yourself, with tools: write and edit the program, have it fight, look into its fights second by second, compare two versions in the very same fights, and save versions. Nobody reads what you write besides, so there is nobody to ask or report to.

**How it is graded.** When you are done, the last ${KEPT} versions you saved, the program as it then stands among them, are compared in new fights, half of them in the practice ships and half in the ${CHECK_SHIPS.length} ships for checks, against the game's three computer pilots and the two rivals, who count for three quarters, and the best of them is your pilot. It is then graded by the part of its fights that it wins, in ${HELD_BACK_SHIPS.length} ships that you don't get to see, against the computer pilots and nine pilots by other AI models, which are harder to beat than most computer pilots and count three times as much together. You can't practise against those nine, but against two others like them, \`rival_1\` and \`rival_2\`. So a pilot that only beats the computer pilots does badly. In nearly all of those fights the two ships are of different kinds, and each fight is flown again with the ships swapped. The abilities of those ships are of the same types as those of the ${PRACTICE_SHIPS.length} practice ships, but with other numbers and combinations of fields. So make it read what its ship and the enemy's can do, and not know ships by their names. Settings that are tuned to the practice ships tend to lose in others: with \`check\`, which you have ${CHECKS} times, you see how a program does in ${CHECK_SHIPS.length} more ships that you aren't told of. Use it after big steps, not small ones, whose effect it can't tell from luck. If the pilot got clearly worse there, go back. A draw, after ${MAX_SECONDS} seconds, is half a win.

**What you have.** $${budget} to pay for all you write and read, ${FIGHTS} fights, up to ${MOST_AT_ONCE} at once, and ${MOST_ANSWERS} answers. After each answer you hear what is left. (The work also ends if all that was said in it comes to some 800,000 tokens, which few get to.) It is there to be used: nothing is gained by leaving some, and a first version that works is where the work begins. Go on finding out why the pilot loses, and mending that, until most of it is gone. Long programs and long thoughts cost the most, so change a program with \`edit_program\` instead of writing it again. Save a version whenever you have a better one. To end the work, answer without using a tool.

**Luck.** In 120 fights the result can be some 9 points in a hundred off by luck alone. To see whether a change helps, use \`compare\`, whose two programs have the same luck in where they start. A small change needs hundreds of fights to show, and you have them.

Below are the guide for pilots, what the fields of ships and abilities mean, the practice ships, and an example of what a pilot is told.

${await documents(PRACTICE_SHIPS)}`;
