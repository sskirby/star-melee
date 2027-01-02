// What each field of config/missions.json is for (see game.ts for how these are used).

import type { FileDocs } from './index.ts';

export const MISSIONS_DOCS: FileDocs = {
  about:
    'The missions: what a fight can be about besides the last one flying. Each is here once, for every way to play. A melee has those that `playedBy` says, and the gauntlet those that it names (gauntlet.json missions), with numbers of its own for some. Then there are the convoys, wrecks and ships to protect that they have, and the fights of the campaign too.',
  fields: {
    list: "All missions. The flagship of one is the campaign's (campaign.json `flagship`).",
    'list[].id': 'A name for the game to tell it by: every mission needs its own.',
    'list[].name': 'What it is called on the menu.',
    'list[].playedBy':
      'Who can pick it for a melee: "teams" (two teams against each other, for now only "tug", "convoy" and "tow"), "pve" (everyone together, against the enemies of `levels`) or "both".',
    'list[].text': 'What to do in it, for the menu.',
    'list[].tasks':
      'What there is to do in it: one of `tugOfWar`, `towJob`, `convoy` and `holdOut`. With none it is about beating the enemies. A ship to protect (`ward`) goes with `holdOut`.',
    'list[].tasks.tugOfWar':
      'Both sides want the same wreck. The first to tow enough of them through its own gate wins.',
    'list[].tasks.tugOfWar.wrecks': 'How many wrecks a side has to tow through its gate to win.',
    'list[].tasks.tugOfWar.wreck': 'Whatever its wrecks have in place of `tugs`, such as { "mass": 60 }.',
    'list[].tasks.towJob':
      'Wrecks fall at the central body, one after the other. One side tows them out through its gate, and the other is there to stop it.',
    'list[].tasks.towJob.wrecks': 'How many wrecks fall at most.',
    'list[].tasks.towJob.burned':
      'How many of them have to burn up for the attackers to win. Once too many have been saved for that, the others have won.',
    'list[].tasks.towJob.wreck': 'Whatever its wrecks have in place of `tugs`, such as { "mass": 60 }.',
    'list[].tasks.convoy': 'One side brings a convoy through, and the other attacks it.',
    'list[].tasks.convoy.transports': 'How many transports it has.',
    'list[].tasks.convoy.stop':
      'How many of them the attackers have to stop to win. Once too many have got away for that, the others have won.',
    'list[].tasks.convoy.hp': 'How much damage a transport takes, in place of `convoys.hp`.',
    'list[].tasks.convoy.hp.one': 'With one player among the attackers.',
    'list[].tasks.convoy.hp.more': 'How much more for each other attacker.',
    'list[].tasks.convoy.transport':
      'Whatever else its transports have in place of `convoys`, such as { "speed": 150 }.',
    'list[].tasks.ward':
      'A ship to protect until the time of `holdOut` is up. In the braces: whatever it has in place of `wards`, such as { "hp": 400 }.',
    'list[].tasks.holdOut': 'Last for some time.',
    'list[].tasks.holdOut.seconds': 'How long to last, in seconds.',
    'list[].tasks.holdOut.toTheEnd':
      'true: it goes on until the time is up, even with no enemy left. Otherwise it is also won by beating them all.',
    'list[].tasks.holdOut.exit': 'true: once the time is up a gate opens, and it still has to be reached.',
    'list[].arena': 'What is special about the arena.',
    'list[].arena.body': 'What is in the middle: "planet", "star" or "blackHole". Any of them if left out.',
    'list[].arena.shower': 'The rocks fly in from outside, all one way.',
    'list[].arena.storm': 'The shower gets worse and worse.',
    'list[].arena.storm.seconds': 'It is at its worst after so many seconds.',
    'list[].arena.storm.asteroids':
      'How many times the usual number of asteroids there are then. The `rocks` of a level multiply this.',
    'list[].arena.storm.speed': 'How many times as fast they fly then.',
    'list[].arena.storm.boulders': 'Some of them are huge.',
    'list[].arena.storm.boulders.share': 'The share of them that are (0 to 1).',
    'list[].arena.storm.boulders.radius': '[min, max] radius of those.',
    'list[].foe': 'What its enemies are called, with a number after it.',
    'list[].score': '[min, max] balance score of each enemy, drawn from all ships.',
    'list[].flagship': 'true: the flagship is among the enemies.',
    'list[].monster': 'A huge ship among the enemies.',
    'list[].monster.ship': 'Which ship it is: its id.',
    'list[].monster.size': 'How many times as large and as heavy it is.',
    'list[].first':
      'When the first enemy comes, in seconds from the start (0 if left out). Does nothing without `every`.',
    'list[].every': 'Seconds from one enemy to the next. They are all there from the start if left out.',
    'list[].levels':
      'The enemies that it brings, and how hard it is: easy, normal and hard, in that order. Left out, a mode has its own enemies for it.',
    'list[].levels[].skill': 'How well computers fly the enemies: "easy", "normal" or "hard".',
    'list[].levels[].ships': 'How many enemies there are in all, besides the flagship or a monster.',
    'list[].levels[].atOnce': 'How many of them fight at the same time. When one is destroyed, the next comes in.',
    'list[].levels[].crew': 'What the crew of the flagship or the monster is multiplied by.',
    'list[].levels[].power': '...and its battery, with how fast that refills: with less it fires less often.',
    'list[].levels[].rocks': 'How many times as many rocks there are in a storm, or on their way to a ship to protect.',
    'list[].levels[].*.one': 'With one player on the team.',
    'list[].levels[].*.more': 'How much more for each other player.',
    convoys:
      "The transports of a convoy (of a mission, or of the campaign: campaign.json places[].options[].guards.mission): unarmed, they fly straight across the arena from one gate to another. Whoever shoots one's engines out has it.",
    'convoys.radius': 'How big one is.',
    'convoys.hp':
      'How much damage it takes, where a mission leaves out the `hp` of its convoy. (None of those in this file does, nor the campaign.)',
    'convoys.speed': 'How fast it flies.',
    'convoys.first': 'After how many seconds the first one comes in.',
    'convoys.every': 'How many seconds later each of the others comes.',
    'convoys.aside': 'How far from the surface of the central body they pass it, if the arena has the room.',
    'convoys.color': 'Colour of their load, their way and their gates.',
    tugs: 'A wreck to tow away (of a mission, or of the campaign: campaign.json places[].options[].guards.mission), the line and the gates. A ship that comes close to it hooks it on.',
    'tugs.radius': 'How big the wreck is.',
    'tugs.mass':
      'How heavy it is. A ship that tows it has as much more to push: the lighter the ship, the slower it speeds up.',
    'tugs.height': 'How far from the surface of the central body it drifts at the start.',
    'tugs.reach': 'How close to it a ship has to come to hook it on.',
    'tugs.line': 'How long the line is, from the edge of the ship.',
    'tugs.snaps': 'The line snaps when the ship is further away than this, as after a jump.',
    'tugs.turnMultiplier': 'How fast a ship turns while it tows, next to how it turns otherwise (0.05 to 1).',
    'tugs.gate': 'How big the gates are.',
    'tugs.fallsFrom': 'As `height`, for a wreck that falls (50 or more, or it burns up at once).',
    'tugs.drag':
      'How much of its speed a wreck that falls loses each second, while nobody tows it (0 to 1). The more, the sooner it is down.',
    'tugs.color': 'Colour of its lights and of the arrow to it.',
    wards:
      'A ship to protect until its jump drive is ready (of a mission, or of the campaign: campaign.json quests.list[].steps[].fight.guards.mission), and the rocks that are on their way to it.',
    'wards.ship': "The ship (id) that it looks like. It doesn't fly, and has no weapons.",
    'wards.radius': 'How big it is.',
    'wards.hp': 'How much damage it takes. Only rocks hurt it.',
    'wards.height': 'How far from the surface of the central body it is.',
    'wards.damagePerRadius':
      "How much damage a rock does to it, for each unit of the rock's radius. The rock breaks up.",
    'wards.rocks':
      'The rocks that are sent at it, one after another, besides those that are there anyway. None comes while there are 500 in all.',
    'wards.rocks.first': 'After how many seconds the first one comes in.',
    'wards.rocks.every': '[at the start, near the end] how many seconds there are between them.',
    'wards.rocks.away': 'How far from it they come in. The further, the longer the warning.',
    'wards.rocks.speed': '[min, max] how fast they are.',
    'wards.rocks.radius': '[min, max] how big they are.',
    'wards.rocks.boulders': 'Some of them are boulders.',
    'wards.rocks.boulders.share': 'The share of them that are: 0.1 is one in ten.',
    'wards.rocks.boulders.radius': '[min, max] how big a boulder is.',
    'wards.color': 'Colour of its ring, its bar and the arrow to it.',
  },
};
