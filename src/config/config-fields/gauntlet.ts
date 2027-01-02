// What each field of config/gauntlet.json is for (see game.ts for how these are used).

import type { FileDocs } from './index.ts';

export const GAUNTLET_DOCS: FileDocs = {
  about:
    'The gauntlet: one player finds a way for one ship over a map of ever stronger computer ships, missions and bosses, or two players do so side by side against pairs of ships. Crew carries over from fight to fight, and after each win each player picks a repair or an upgrade. Then the way goes on.',
  fields: {
    fights: 'The map of a run, column by column. Getting past the last one clears the gauntlet.',
    'fights[].score':
      '[min, max] balance score of the ship that comes to a fight there, with a convoy or for a wreck, or for two players of both ships. One is drawn at random from those that have not come yet in this run. If none is left in this range, the nearest score comes.',
    'fights[].skill':
      'How well the computer flies it: "easy", "normal" or "hard" (game.json ai.skillLevels). An ace flies one better. It counts for the points of a mission or a boss there too.',
    'fights[].hazards':
      'How many hazards the arena has: "low", "normal" or "high" (game.json hazardMultipliers). What is picked for duels and melees does not apply to a gauntlet.',
    'fights[].stops':
      'What there is in this column, each kind at most once, in an order drawn for each run: "ship" is a fight, "ace" one with a better pilot, "mission" one of `missions`, "boss" its `boss`, and "dock" a repair dock, which is no fight. Ways lead from each stop to some of the next column. Of the first column only the first counts. Leave it out for only a fight.',
    'fights[].boss':
      'The boss of this column, if it has one: a mission, with the same settings as those in `missions`.',
    'fights[].boss.id': 'The mission: one with a monster or the flagship (missions.json list[].id).',
    'fights[].boss.worth': 'What beating it is worth, as the balance score of a ship is in a fight (points).',
    'fights[].boss.crew':
      'What its crew is multiplied by, in place of what the mission has: `one` for one player, and `more` on top for a second.',
    'fights[].boss.power':
      'What its battery is multiplied by, and how fast that refills: with less it fires less often.',
    'fights[].boss.*.one': 'For one player.',
    'fights[].boss.*.more': 'On top for the second player.',
    crewBackPerWin: "Share of the ship's full crew that comes back after every win, whatever is picked (0 to 1).",
    towedCrew:
      "For two players: a ship that is lost while its partner's is not is towed home with this share of its full crew (0 to 1), and at least one. What every win brings (crewBackPerWin) comes on top, for a towed ship after a failed mission too. For the points of that fight, this is its crew left.",
    repair: "Share of the ship's full crew that picking the repair brings back, on top of crewBackPerWin (0 to 1).",
    choices:
      'How many choices there are after a win: the repair and upgrades drawn at random (graft comes on top). A ship with all its crew is offered an upgrade in place of the repair.',
    signature:
      "How likely each win is to have the ship's signature (`signature` in its file) among its choices, until it is picked (0 to 1). A repair has the first place, so `choices` has to be 2 or more for a damaged ship to be offered it.",
    graft:
      "How likely each win is to offer the special of the ship just beaten too, beside the other choices, to fly with in place of your own (0 to 1). Not if your battery can't hold the energy for it, or once you have a signature that changes your own special.",
    picks: 'How many times each kind of stop lets the player pick from what it offers, once it is won.',
    'picks.ship': 'A fight.',
    'picks.ace': 'An ace.',
    'picks.mission': "A mission. The ship's signature is always among the first choices, until it is picked.",
    'picks.boss': 'A boss.',
    dock: "Share of the ship's full crew that a repair dock brings back (0 to 1).",
    missions:
      'The missions that a map can have: each comes once before any comes again. Failing one brings no points and nothing to pick, but the run goes on if the ship is still there.',
    'missions[].id':
      'Which of the missions in missions.json (list[].id). It is as hard as `skill` says of its column. One that brings no enemies has the ship that would come in a fight there, or two for two players.',
    'missions[].name': 'What it is called here, if not as in missions.json.',
    'missions[].worth': 'What it is worth, as the balance score of a ship is in a fight (points).',
    'missions[].tasks':
      'The numbers that its tasks have here, in place of those in missions.json (list[].tasks). Write only what differs.',
    'missions[].tasks.tugOfWar': 'A tug of war.',
    'missions[].tasks.tugOfWar.wrecks': 'How many wrecks a side has to tow through its gate to win.',
    'missions[].tasks.convoy': 'A convoy to stop.',
    'missions[].tasks.convoy.transports': 'How many transports come.',
    'missions[].tasks.convoy.stop': 'How many of them have to be stopped. Beating the escort does it too.',
    'missions[].tasks.holdOut': 'A time to last.',
    'missions[].tasks.holdOut.seconds': 'How long it lasts.',
    'missions[].tasks.holdOut.toTheEnd': 'false: it is also won by beating all the enemies.',
    'missions[].tasks.holdOut.exit': 'true: once the time is up a gate opens, and it still has to be reached.',
    'missions[].ships':
      'How many enemies there are, in place of what the mission has: `one` for one player, and `more` on top for a second.',
    'missions[].atOnce': 'How many of them fight at the same time.',
    'missions[].rocks': 'How many times as many rocks there are.',
    'missions[].*.one': 'For one player.',
    'missions[].*.more': 'On top for the second player.',
    points:
      "What a win is worth: win × skill × (the opponent's balance score, or `worth` / your ship's) × (1 + crewLeft × the share of your crew left).",
    'points.win': 'Points for beating an easy pilot in a ship as strong as yours, before the bonus for crew.',
    'points.crewLeft': 'Bonus for a win with all your crew, as a share of its points. 0.5 is half as many again.',
    'points.skill': 'What the points are multiplied by for each skill of pilot.',
    'points.skill.easy': 'For an easy pilot.',
    'points.skill.normal': 'For a normal pilot.',
    'points.skill.hard': 'For a hard pilot.',
    upgrades: 'The upgrades a win can offer. Each lasts until the run ends.',
    'upgrades[].id': 'A name for the game to tell it by: every upgrade needs its own.',
    'upgrades[].name': 'What the player sees it called.',
    'upgrades[].icon':
      'Its picture, as an SVG path (what goes in d="...") in a square 24 wide. It is filled, and a shape inside another cuts a hole.',
    'upgrades[].description': 'What it does, for the player.',
    'upgrades[].limit': 'How many times it can be picked in one run.',
    'upgrades[].multiply': 'What it multiplies. A stat left out stays as it is. An upgrade needs this, `fit` or both.',
    'upgrades[].multiply.crew': "The ship's full crew. Those added come aboard at once.",
    'upgrades[].multiply.energy': 'The most energy the ship holds.',
    'upgrades[].multiply.regen': 'How fast energy comes back.',
    'upgrades[].multiply.thrust': 'Engine thrust.',
    'upgrades[].multiply.maxSpeed': 'Top speed.',
    'upgrades[].multiply.turnRate': 'How fast the ship turns.',
    'upgrades[].multiply.abilityCost':
      'The energy both abilities take, for a use and while held, and what a caught disc gives back. Below 1 is cheaper. A cannon that pours in the whole battery (scalesWithEnergy) still does, and does more damage for it.',
    'upgrades[].multiply.primaryCost': 'The same for the main gun alone. With abilityCost too, both count.',
    'upgrades[].multiply.primaryRange':
      'How far the main gun reaches: its beam, how long its shots fly, or how near an enemy its circling knives strike at.',
    'upgrades[].fit':
      'What it builds into the ship that changes how it plays. A ship it would do nothing for is never offered it, and picking the same one twice adds nothing, so give it a limit of 1.',
    'upgrades[].fit.swing':
      "The aim of the main gun swings from side to side in a sine wave, a step with each volley. The first goes straight. An upgrade with it isn't offered to a ship whose main gun has no aim to swing, such as knives that circle the ship.",
    'upgrades[].fit.swing.angle': 'How far to each side it swings, in degrees.',
    'upgrades[].fit.swing.shots': 'How many volleys (or beams) it takes to swing to both sides and back.',
    'upgrades[].fit.bankShot':
      "Shots and beams bounce off asteroids, the central body and singularities and turn on the enemy, if nothing but the way there is in between. Shells and bombs bounce too, rather than blow up. What goes through rocks (piercing shots and beams) still does, and a bomb with `explode.chain` still breaks them, so those bounce only off the central body and singularities. A shot that has bounced can't hurt the ship that fired it. Mines, tractor beams, and shots that open a storm or a gravity well do not.",
    'upgrades[].fit.bankShot.bounces':
      'How many times a shot can do that. A beam does it once, a held one for as long as it is held.',
    'upgrades[].fit.bankShot.damageMultiplier':
      'How much harder a shot or beam hits once it has bounced, however often. Left out, no harder.',
    'upgrades[].fit.mineLayer':
      'Using the special leaves a mine behind the ship, which hangs where it was laid until an enemy comes near or an asteroid hits it.',
    'upgrades[].fit.mineLayer.damage':
      'Crew a mine kills on each enemy ship or drone near it when it goes off. An asteroid that hit it loses as many hit points.',
    'upgrades[].fit.mineLayer.triggerRadius': 'How near an enemy sets it off, and how far it reaches.',
    'upgrades[].fit.mineLayer.lifetime': 'Seconds until it fizzles out.',
    'upgrades[].fit.mineLayer.every':
      'The least time between two mines, in seconds. A special that is held lays one this often.',
    'upgrades[].fit.hotExhaust':
      'The engine leaves a trail of fire, which burns enemy ships and drones that fly through it.',
    'upgrades[].fit.hotExhaust.damage':
      'Crew a ship in the fire loses with each burn, about three a second for as long as it stays in.',
    'upgrades[].fit.hotExhaust.radius': 'How wide the trail is, from its middle to its edge.',
    'upgrades[].fit.hotExhaust.lifetime': 'Seconds each bit of it burns.',
    'upgrades[].fit.hotExhaust.every': 'Seconds between two bits of it. Too long leaves gaps.',
    'upgrades[].fit.ram':
      "A ram on the nose: what the front of the ship hits at speed takes damage, and the ship takes none, not even from another ship's ramming. Its sides, its tail and the central body hurt as before.",
    'upgrades[].fit.ram.damage': 'Crew a rammed ship loses, or health an asteroid does, on top of the knock itself.',
    'upgrades[].fit.ram.arc':
      "How much of the ship's outline the ram covers, in degrees, half to each side of the nose.",
  },
};
