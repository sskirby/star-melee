You are reading part of a program for the first time: a space fighting game in TypeScript. We want to know where its names mislead somebody who is new to it. Change nothing, and use no web search.

Everything you need is in the folder FOLDER. Read only what is in there: nothing else on this machine, no notes, no documentation. If you were given instructions or notes about this program from elsewhere (a CLAUDE.md, for instance), say so in the first line of your answer, as that spoils the test.

1. Guess. Read functions.md, and nothing else yet. Under each function's name it lists other functions that are called there. For each of these, write down in a few words what you expect it to do, give back and change, going by its name and how it is used. Finish all your guesses before you open any other file, and don't mend them afterwards.
2. Check. Now find each of them in code/ and compare. A guess is wrong if somebody who trusted it would be surprised: the function also does something that matters, does something else, can refuse, or gives back something else. A detail left out of a short guess isn't wrong.
3. Read in full, in code/, the functions that files.txt names, and the types and comments around them. Take them one at a time, from the first to the last, and skip none because it is short or because your guess was right. For each:
   - **The code first.** Note what it does: what it changes, when it does nothing or refuses, what it gives back, and for whom it holds.
   - **Then its name.** Does it say all of that which matters to somebody who only sees the call? One that sounds like a question or a value promises that nothing changes.
   - **Then every sentence of its comments,** also those inside it. A comment is a claim, not a help: find the line of code that makes it true. Look at every "only", "never", "always", "unless", "first" and "else", every order, number and reason. What you can't find in the code, look for where it is called.
   Hold the types, constants and fields you meet there, and the comments on them and at the top of each file, to the same.
4. Look through names.md, and back over what you read, for:
   - one thing or idea that goes by two or more words, in the code or the comments;
   - one word that means two or more things;
   - two functions that do the same job under different names.
5. One ordinary change: think of one that a player might ask for in this part of the game. Say in which file you would first have looked, going by the names, and where it really belongs.

Answer with these parts, and nothing else:
- COLD: yes, or what you had been told.
- SCORE: guesses right, guesses made.
- READ: how many functions you read line by line, of how many that files.txt names, and how many comments you held against the code.
- WRONG GUESSES: for each, the function with file and line, what you guessed, what it does, and a better name if you have one.
- WORDS: for each, the words, what they mean, and file and line of an example of each use (two at least).
- NAMES AND COMMENTS: for each, file and line, what is misleading, and a better name or wording.
- CHANGE: as above, in two lines.

Write WRONG GUESSES, WORDS and NAMES AND COMMENTS each as one numbered list, the worst first, with a number for each finding and no headings or text between them. Report only what you checked in the code, and only what would mislead somebody: no matters of taste, layout or style. Within that, report all you found, also what is small: an untrue comment always counts. None is a fine answer.
