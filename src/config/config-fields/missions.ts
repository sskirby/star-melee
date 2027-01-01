// What each field of config/missions.json is for (see game.ts for how these are used).

import type { FileDocs } from './index.ts';

export const MISSIONS_DOCS: FileDocs = {
  about:
    "What a fight can be about besides the last one flying: the missions of a melee with PvE picked, the goals of one between two teams, and the convoys, wrecks and ships to protect that those have. The campaign's battles have the same convoys, wrecks and ships to protect.",
  fields: {
    list: "The missions of a melee with PvE picked, where everyone is on one team. The flagship is the campaign's (campaign.json `flagship`).",
    'list[].id': 'A name for the game to tell it by: every mission needs its own.',
    'list[].kind':
      'What it is about: "flagship" (take the flagship apart), "monster" (beat one huge ship), "protect" (keep rocks off a ship), "holdOut" (last for some time, while enemies keep coming) or "storm" (the same, in a meteor shower).',
    'list[].name': 'What it is called on the menu.',
    'list[].text': 'What to do in it, for the menu.',
    'list[].foe': 'What its enemies are called, with a number after it.',
    'list[].score': '[min, max] balance score of each enemy, drawn from all ships.',
    'list[].monster': 'The huge ship of a "monster" mission.',
    'list[].monster.ship': 'Which ship it is: its id.',
    'list[].monster.size': 'How many times as large and as heavy it is.',
    'list[].seconds': 'How long to last, in seconds ("holdOut", "storm" and "protect").',
    'list[].first':
      'When the first enemy comes, in seconds from the start (0 if left out). Does nothing without `every`.',
    'list[].every': 'Seconds from one enemy to the next. They are all there from the start if left out.',
    'list[].storm': 'How the shower of a "storm" gets worse.',
    'list[].storm.seconds': 'It is at its worst after so many seconds.',
    'list[].storm.asteroids':
      'How many times the usual number of asteroids there are then. The `rocks` of a level multiply this.',
    'list[].storm.speed': 'How many times as fast they fly then.',
    'list[].storm.boulders': 'Some of them are huge.',
    'list[].storm.boulders.share': 'The share of them that are (0 to 1).',
    'list[].storm.boulders.radius': '[min, max] radius of those.',
    'list[].levels': 'How hard it is: easy, normal and hard, in that order.',
    'list[].levels[].skill': 'How well computers fly the enemies: "easy", "normal" or "hard".',
    'list[].levels[].ships': 'How many enemies there are in all, besides the flagship or a monster.',
    'list[].levels[].atOnce': 'How many of them fight at the same time. When one is destroyed, the next comes in.',
    'list[].levels[].crew': 'What the crew of the flagship or the monster is multiplied by.',
    'list[].levels[].power': '...and its battery, with how fast that refills: with less it fires less often.',
    'list[].levels[].rocks': 'How many times as many rocks there are ("storm" and "protect").',
    'list[].levels[].*.one': 'With one player on the team.',
    'list[].levels[].*.more': 'How much more for each other player.',
    goals: 'What a melee between two teams can be about, besides the last team flying.',
    'goals.tug': 'A tug of war.',
    'goals.tug.wrecks': 'How many wrecks a team has to tow through its gate to win.',
    'goals.tow':
      'Wrecks fall at the central body, one after the other. One team tows them out through its gate, and the other is there to stop it.',
    'goals.tow.wrecks': 'How many wrecks fall at most.',
    'goals.tow.burned':
      'How many of them have to burn up for the attackers to win. Once too many have been saved for that, the others have won.',
    'goals.convoy': 'One team brings a convoy through, and the other attacks it.',
    'goals.convoy.transports': 'How many transports it has.',
    'goals.convoy.stop':
      'How many of them the attackers have to stop to win. Once too many have got away for that, the others have won.',
    'goals.convoy.hp': 'How much damage a transport takes, in place of `convoys.hp`.',
    'goals.convoy.hp.one': 'With one player among the attackers.',
    'goals.convoy.hp.more': 'How much more for each other attacker.',
    convoys:
      "The transports of a convoy (of a goal, or of the campaign: campaign.json places[].options[].guards.convoy): unarmed, they fly straight across the arena from one gate to another. Whoever shoots one's engines out has it.",
    'convoys.radius': 'How big one is.',
    'convoys.hp': 'How much damage it takes.',
    'convoys.speed': 'How fast it flies.',
    'convoys.first': 'After how many seconds the first one comes in.',
    'convoys.every': 'How many seconds later each of the others comes.',
    'convoys.aside': 'How far from the surface of the central body they pass it, if the arena has the room.',
    'convoys.color': 'Colour of their load, their way and their gates.',
    tugs: 'A wreck to tow away (of a goal, or of the campaign: campaign.json places[].options[].guards.tug), the line and the gates. A ship that comes close to it hooks it on.',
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
      'A ship to protect until its jump drive is ready (of a mission, or of the campaign: campaign.json quests.list[].steps[].fight.guards.ward), and the rocks that are on their way to it.',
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
