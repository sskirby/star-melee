You are reading part of a program for the first time: a space fighting game in TypeScript. We want to know where its names mislead somebody who is new to it. Change nothing, and use no web search.

Everything you need is in the folder FOLDER. Read only what is in there: nothing else on this machine, no notes, no documentation. If you were given instructions or notes about this program from elsewhere (a CLAUDE.md, for instance), say so in the first line of your answer, as that spoils the test.

1. Guess. Read functions.md, and nothing else yet. Under each function's name it lists other functions that are called there. For each of these, write down in a few words what you expect it to do, give back and change, going by its name and how it is used. Finish all your guesses before you open any other file, and don't mend them afterwards.
2. Check. Now find each of them in code/ and compare. A guess is wrong if somebody who trusted it would be surprised: the function also does something that matters, does something else, can refuse, or gives back something else. A detail left out of a short guess isn't wrong.
3. Read in full, in code/, the functions that files.txt names, and the types and comments around them. Then look through names.md. Look for:
   - one thing or idea that goes by two or more words, in the code or the comments;
   - one word that means two or more things;
   - a name that hides part of what a function does, says something untrue, or says so little that you had to open it;
   - a comment that isn't true of the code;
   - two functions that do the same job under different names.
4. One ordinary change: think of one that a player might ask for in this part of the game. Say in which file you would first have looked, going by the names, and where it really belongs.

Answer with these parts, and nothing else:
- COLD: yes, or what you had been told.
- SCORE: guesses right, guesses made.
- WRONG GUESSES: for each, the function with file and line, what you guessed, what it does, and a better name if you have one.
- WORDS: for each, the words, what they mean, and file and line of an example of each use (two at least).
- NAMES AND COMMENTS: for each, file and line, what is misleading, and a better name or wording.
- CHANGE: as above, in two lines.

Put the worst first in each part. Report only what you checked in the code, and only what would mislead somebody: no matters of taste, layout or style. Few good findings are better than many weak ones, and none is a fine answer.
