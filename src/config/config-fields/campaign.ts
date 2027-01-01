// What each field of config/campaign.json is for (see game.ts for how these are used).

import { listed } from '../../maths/util.ts';
import { stepKinds } from '../campaign-rules.ts';
import type { FileDocs } from './index.ts';

export const CAMPAIGN_DOCS: FileDocs = {
  about:
    'The campaign: an ark ship explores a map of hexes turn by turn, takes places from the Dominion, builds a fleet with what it finds, and beats the flagship.',
  fields: {
    map: 'The map. It is drawn anew for each campaign.',
    'map.width': 'How many hexes wide it is.',
    'map.height': 'How many hexes high it is.',
    'map.spacing': 'The least number of hexes from one place to the next, where there is room.',
    'map.rare': 'How many kinds of rare places (places[].rare) it has.',
    'map.worlds':
      'How many of the kinds of places that weaken the flagship (places[].weakens and places[].finalFight) it has.',
    ark: 'What the ark can do.',
    'ark.ship': 'The ship whose hull it has, on the map.',
    'ark.moves': 'How many hexes it can go in a turn.',
    'ark.sight': 'How many hexes around it are uncovered.',
    'ark.signals': 'How many hexes away it notices that something is there, without seeing what.',
    'ark.docks':
      'How many ships the ark can build a fleet up to. A ship that joins it, or that comes back from a quest, comes along even without a dock.',
    'ark.eachTurn': 'What comes in every turn by itself, so that nobody is ever stuck.',
    'ark.eachTurn.metal': 'Metal.',
    'ark.eachTurn.crew': 'People who find their way to the ark.',
    start: 'What a campaign starts with, unless the player picks another start that they have unlocked (starts).',
    'start.name': 'What this start is called.',
    'start.description': 'What the player reads about it.',
    'start.metal': 'Metal, which builds ships.',
    'start.crew': 'People aboard the ark, who crew new ships and take the place of those lost.',
    'start.ships': 'The ships of the fleet. Their blueprints are known too, so more of them can be built.',
    starts: 'Other ways to set off, each unlocked by something that the player does in a campaign.',
    'starts[].id':
      'A name for the game to tell it by: every one needs its own. Players who have unlocked it keep it by this.',
    'starts[].name': 'What it is called.',
    'starts[].description': 'What the player reads about it.',
    'starts[].metal': 'Metal, as start.metal.',
    'starts[].crew': 'People aboard the ark, as start.crew.',
    'starts[].ships': 'The ships of the fleet, as start.ships.',
    'starts[].ace': 'The first of these ships has an ace pilot, who has a perk to choose. Not so if left out.',
    'starts[].mods':
      'The mods that the ark has from the start, at their first level: the `id` of each (arkMods.list[]).',
    'starts[].alarm': 'How high the alarm is at the start. 0 if left out.',
    'starts[].patron':
      'The faction (`id` of one of factions.list) that is behind the ark. It is always in the galaxy, its homeworld is on the map from the first turn, and its first step of trust is done, without a ship to choose. The others take more trust for each step (factions.wary). Nobody if left out. Without this faction, or without homeworlds, the start is left out.',
    'starts[].unlock': 'What the player has to do first. Open to everybody if left out.',
    'starts[].unlock.by':
      'What is counted: launch "bays", levels of the ark\'s "mods" that it didn\'t set off with, "wins" of one ship, "aces" at the same time, "quests" that were finished, or "worlds" of the Dominion that are free, or steps of "trust" of the start\'s own `patron`, each in one campaign, won or lost. Or "starts": from how many different ones a campaign was won.',
    'starts[].unlock.count': 'How many it takes.',
    'starts[].unlock.text': 'What the player reads about that, such as "Finish a quest".',
    wing: 'How many of your ships fight at the same time, before the ark has more launch bays (arkMods.list[].levels[].adds.wing). The others wait in reserve. With two players there are always at least two, and never more than three.',
    enemyWing:
      'How many ships the enemies have in a fight at a time: one near the left edge of the map, and more further to the right. The flagship always has three.',
    'enemyWing.two': 'How far across the map (0 is the left edge, 1 the right) they begin to have two.',
    'enemyWing.three': 'How far across the map they begin to have three.',
    retreat:
      'Leaving a fight, once in each: a gate opens some way off, and the ships that reach it get away. The reserve stays at home, and the ark falls back. Not in a duel with a captain (`joins`) or a trial (`lends`).',
    'retreat.away': "How far from the ark's first ship the gate is.",
    'retreat.openSeconds': 'How long it takes to open. Then it stands open until the fight is over.',
    'retreat.radius': 'How big it is.',
    countdown:
      "How many seconds are counted down before a fight that you fly begins, and before it goes on after a pause, to get your fingers to its keys (0: at once). That goes for every mode, not just the campaign. Online it is the host's that counts, for everyone. It ends early once every player has pressed a key with each hand. There is none if your crew, or only computers, fly.",
    alarm:
      'How alarmed the Dominion is. When the alarm is full, the flagship leaves home and goes after the ark, like the patrols: to where it was last seen.',
    'alarm.max': 'When it is full.',
    'alarm.eachTurn': 'How much it rises every turn.',
    difficulty: 'What a campaign on Easy or Hard changes. Normal is everything else in this file as it is.',
    'difficulty.easy': 'Easy.',
    'difficulty.easy.enemySkill':
      'How many levels better computers fly the enemies: 1 makes easy ones normal and normal ones hard, -1 the other way round. None is better than hard or worse than easy.',
    'difficulty.easy.alarmMultiplier':
      'Multiplies how much the alarm rises by itself every turn (alarm.eachTurn). What places add to it stays the same.',
    'difficulty.hard': 'Hard.',
    'difficulty.hard.enemySkill': 'As for easy.',
    'difficulty.hard.alarmMultiplier': 'As for easy.',
    patrols: "How the Dominion's ships that go about the map (places[].moves) look for the ark.",
    'patrols.sight': 'How many hexes away they see it.',
    'patrols.huntFrom':
      'With at least this much alarm they go where the ark was last seen. Before that they go their own ways. They always do once the flagship has left home.',
    raids: 'How the Dominion takes back what you hold.',
    'raids.from': 'It sends raiders with at least this much alarm.',
    'raids.every': 'How many turns there are from one raid to the next.',
    'raids.by':
      'Who comes: the `id` of one of the places, one with `moves`. There are more of them the fuller the alarm is.',
    probes:
      'Probes that the ark sends out on one of six straight ways. Each uncovers the hexes it crosses until it runs into a place, or into terrain that nobody just flies through.',
    'probes.carried': 'How many the ark has at most, and at the start.',
    'probes.every': 'How many turns it takes to build the next one, while there are fewer.',
    terrain: 'What lies between the places.',
    'terrain[].id': 'A name for the game to tell it by: every kind needs its own.',
    'terrain[].look': 'How it looks on the map: "star", "blackHole", "nebula", "belt" (of asteroids) or "storm".',
    'terrain[].name': 'What it is called.',
    'terrain[].description': 'What the player reads about it.',
    'terrain[].count': 'How many of them a map has, or how many pairs, with `leads`.',
    'terrain[].hexes': 'How many hexes each covers. It is always 1 with `blocks`, and one at each end with `leads`.',
    'terrain[].where': '[nearest, furthest] they can be, as places[].where.',
    'terrain[].blocks': 'Nobody can enter it.',
    'terrain[].leads':
      "There are two of it, and whatever enters one comes out of the other. The Dominion's ships keep away.",
    'terrain[].swing': 'The ark can go this many hexes more in a turn in which it stops beside it, once a turn.',
    'terrain[].stops': 'The ark goes no further in the turn in which it comes here.',
    'terrain[].sight': 'How many hexes around it the ark uncovers from here, if that is fewer than ark.sight.',
    'terrain[].hides':
      "The Dominion can't see the ark here, and passes it by. Raiders still have to fight it at the place they are headed for.",
    'terrain[].calms':
      'If the ark does nothing for a whole turn here, the alarm falls by this much in place of rising, and nothing comes in: neither from the ark itself (ark.eachTurn) nor from places it holds.',
    'terrain[].keepsOut': "Patrols go around it. Raiders on their way to a place don't.",
    'terrain[].drifts':
      'How many hexes it goes every turn, to the left or to the right. Nothing for what blocks or leads elsewhere. Once it is off the map it comes in on the other side.',
    'terrain[].fight':
      'What fights are like in it, and beside it if nobody can stay in it (`blocks`, `leads`). As anywhere else, if left out.',
    'terrain[].fight.body': 'What they are fought around: a "star", a "blackHole" or a "planet".',
    'terrain[].fight.asteroids': 'Multiplies how many asteroids there are.',
    'terrain[].fight.regen': 'Multiplies how fast energy comes back, for every ship.',
    'terrain[].fight.ambush':
      'Every fight for a place is an ambush (`ambushes`), unless it has platforms, mines, a convoy, a wreck to tow or a time to hold out.',
    'terrain[].fight.hazards':
      'How many hazards there are, in place of what the guards say: "low", "normal" or "high".',
    blueprints: 'How the ark learns to build ships, and builds them better.',
    'blueprints.scans': 'How many ships of a kind have to be beaten before the ark can build it: each gives one scan.',
    'blueprints.room': 'How many improvements a blueprint has room for.',
    'blueprints.choices': 'How many improvements there are to choose from each time.',
    'blueprints.signatures':
      'How many of those are the signature (`signature` in its file) of a ship that the ark can build, if there are any left to get. The others never are, except where the improvement is a rare one (`gives.rareImprovements`).',
    'blueprints.grafts': 'A graft puts the special of a ship that the ark can build on another, in place of its own.',
    'blueprints.grafts.chance':
      'How often one of the improvements to choose from is a graft: 1 is always, if the signatures leave a place for it. The rare ones never are.',
    'blueprints.grafts.room':
      "How much of a blueprint's room a graft takes: other improvements take 1. A blueprint can have one.",
    'blueprints.grafts.does':
      'What the special of each ship does, by the id of the ship. A special that is not here goes without.',
    'blueprints.grafts.does.*':
      'What the special of the ship with this id does, in a few words for the offer of a graft.',
    'blueprints.upgrades':
      "The gauntlet's upgrades that a blueprint can get: the `id` of each (gauntlet.json upgrades[]). One that isn't there is never offered.",
    'blueprints.rare':
      "What a rare improvement is one of when there are too few signatures (`signature` in a ship's file) to choose from: the `id` of each, as in `upgrades`. One that isn't in there either is never offered.",
    improvements: 'More improvements, which only the campaign has.',
    'improvements[].id': 'A name for the game to tell it by: every improvement needs its own.',
    'improvements[].name': 'What it is called.',
    'improvements[].icon': 'Its picture, as an SVG path in a square 24 wide, as in gauntlet.json upgrades[].icon.',
    'improvements[].description': 'What the player reads about it.',
    'improvements[].build': 'What it takes to build a ship is multiplied by this.',
    'improvements[].build.metal': 'The metal.',
    'improvements[].build.crew':
      'The crew. The ship still flies with all of its own, or with as large a part as the ark has people for.',
    'improvements[].room': "How much of a blueprint's room it takes: other improvements take 1.",
    arkMods:
      'The mods of the ark. Each takes one of its slots and has a few levels. Nobody sells them one by one: now and then the player picks one of a few, for the first time as the campaign begins, and metal raises their levels.',
    'arkMods.slots': 'How many mods the ark has room for.',
    'arkMods.slots.start':
      'At first. There is one more for each Dominion world that is free (a place with `weakens` or `finalFight`).',
    'arkMods.slots.most': 'With all of those worlds.',
    'arkMods.choices': 'How many there are to pick from.',
    'arkMods.instead': 'The metal for whoever takes none of them.',
    'arkMods.refund':
      "The part of what a mod's levels cost that comes back when it is taken out (0.5 is half), also for levels that were a pick.",
    'arkMods.rare':
      'When there is a rare one (arkMods.list[].rare) among those to pick from: once at most in a campaign.',
    'arkMods.rare.from':
      'Only once the ark is this far across the map: 0 is its left edge, 0.5 the middle and 1 its right edge.',
    'arkMods.rare.chance':
      'How many campaigns have one: 0.5 is half of them. In those it is there the first time that the ark finds a mod after coming so far, but for those in the wreck of the last one.',
    'arkMods.list': 'All the mods.',
    'arkMods.list[].id': 'A name for the game to tell it by: every one needs its own.',
    'arkMods.list[].name': 'What it is called.',
    'arkMods.list[].icon': 'Its picture, as improvements[].icon.',
    'arkMods.list[].levels':
      'What it does at each level, the first one first. A level says all that the mod does then: nothing is added to what the one before it did.',
    'arkMods.list[].offWith': 'It does nothing while the ark has one of these others (their `id`).',
    'arkMods.list[].rare':
      'It is only offered in some campaigns, once, and not before the ark has come far (arkMods.rare). No ark leaves it in its wreck.',
    'arkMods.list[].levels[].description': 'What the player reads about it.',
    'arkMods.list[].levels[].metal':
      'The metal it costs to raise the mod to this level. The first one costs nothing, whatever this says.',
    'arkMods.list[].levels[].adds': 'What the ark has more of, as in `ark` and `probes`.',
    'arkMods.list[].levels[].adds.moves': 'Hexes that it goes in a turn.',
    'arkMods.list[].levels[].adds.sight': 'Hexes around it that it uncovers.',
    'arkMods.list[].levels[].adds.signals': 'Hexes from which it notices that something is there.',
    'arkMods.list[].levels[].adds.docks': 'Docks.',
    'arkMods.list[].levels[].adds.probes': 'Probes that it carries.',
    'arkMods.list[].levels[].adds.metal': 'Metal that comes in every turn.',
    'arkMods.list[].levels[].adds.wing': 'Ships that fight at the same time (wing), up to three.',
    'arkMods.list[].levels[].adds.room':
      'Room in every blueprint for improvements (blueprints.room). What a blueprint has already stays in it, also without the mod.',
    'arkMods.list[].levels[].atOnce':
      'A ship of the fleet that is lost has the next one in its place at once: its gate opens without the usual wait (game.json match.gate.waitSeconds).',
    'arkMods.list[].levels[].guardSeconds':
      'For how many seconds nothing hurts a ship of the fleet that has come through a gate, in place of game.json match.gate.guardSeconds.',
    'arkMods.list[].levels[].help': 'What the ark can do in a fight when you call it (help).',
    'arkMods.list[].levels[].help.kind':
      '"crate", "volley", "reserve", the next ship of the reserve early, or "turncoat": the nearest enemy ship but the flagship fights for you from then on, until it is lost or the fight over. For the enemies it is as good as lost.',
    'arkMods.list[].levels[].help.calls': 'How often in a fight.',
    'arkMods.list[].levels[].help.damage': 'Multiplies the damage of a volley (help.volley.damage).',
    'arkMods.list[].levels[].help.forLosses':
      'The ark fires a volley by itself for each ship of the fleet that is lost, on top of those that you call for.',
    'arkMods.list[].levels[].help.energy': 'A crate fills the energy of all your ships in the fight, too.',
    'arkMods.list[].levels[].lone':
      'What it does for the ships of the fleet. It is meant for one that fights alone: `offWith` has the mods that put others beside it.',
    'arkMods.list[].levels[].lone.multiply':
      'Multiplies these stats of theirs, as in gauntlet.json upgrades[].multiply.',
    'arkMods.list[].levels[].lone.multiply.*': 'Multiplies this stat.',
    'arkMods.list[].levels[].lone.perksTwice': 'The perks of aces count twice.',
    'arkMods.list[].levels[].shipMetal': 'Multiplies the metal that building a ship takes.',
    'arkMods.list[].levels[].movesOn': 'The ark can still move in a turn in which it has done something at a place.',
    'arkMods.list[].levels[].fewerProbed':
      'How many ships fewer the enemies have in a fight at a time, but always one, on a hex that a probe has crossed.',
    'arkMods.list[].levels[].unseen':
      "The Dominion's ships see the ark from this many hexes less, but always from beside it (patrols.sight).",
    'arkMods.list[].levels[].alarm': 'Multiplies how much the alarm rises by itself every turn.',
    'arkMods.list[].levels[].surprise':
      "How much of their crew the first ships of a place that the ark attacks start with (0.5 is half), as long as the Dominion doesn't know where it is.",
    'arkMods.list[].levels[].soonerAces': 'How many wins less a ship needs to be an ace, but always one.',
    'arkMods.list[].levels[].pods':
      'How likely an ace whose ship is lost is to get home (0.5 is every other time). They keep their name, wins and perks, and take over a ship without an ace.',
    'arkMods.list[].levels[].saves': 'The part of the crew lost in a fight that comes back to the ark (0.5 is half).',
    'arkMods.list[].levels[].recruits':
      'The part of a full crew of every ship that is beaten that joins the ark (0.2 is a fifth).',
    'arkMods.list[].levels[].scrap':
      'The part of the metal it takes to build a ship that comes back when it is lost (0.5 is half).',
    'arkMods.list[].levels[].tows':
      'How likely a fight that is won is to bring home one of the ships that were beaten, with half a crew, if a dock is free (0.25 is one in four).',
    'arkMods.list[].levels[].phoenix':
      'The first ship of the fleet that is lost in a fight comes back through a gate, with this much of its crew (0.5 is half). Not in a duel.',
    'arkMods.list[].levels[].sharesPerk':
      'The first perk of the ace with the most wins counts for every ship of the fleet that it suits and that has not got it.',
    'arkMods.list[].levels[].takesBack':
      'A fight that was lost can be taken back until the turn ends, and flown again: once in this many turns.',
    'arkMods.list[].levels[].jumps': 'The ark can jump to any hex that is uncovered: once in this many turns.',
    'arkMods.pairs': 'Mods that go well together, for the player to read.',
    'arkMods.pairs[].needs': 'Which ones (their `id`), and from which level.',
    'arkMods.pairs[].needs.*': 'The level that the mod with this id has to have.',
    'arkMods.pairs[].text': 'Why.',
    platforms:
      'Armed platforms that circle a world and fight for the guards of the Dominion (places[].options[].guards.platforms). They aim for a while, along a line that all can see, and then fire a heavy beam. A fight is won without beating them.',
    'platforms.radius': 'How big one is.',
    'platforms.hp': 'How much damage it takes.',
    'platforms.height': 'How far above the surface they circle.',
    'platforms.orbitSpeed': 'Degrees a second that they go round. Below 0 is the other way.',
    'platforms.turnRate': 'Degrees a second that the gun turns to find an enemy.',
    'platforms.aimTurnRate': 'Degrees a second that it still turns while it aims.',
    'platforms.aimSeconds': 'How long it aims before it fires.',
    'platforms.restSeconds': 'How long it waits after a shot before it aims again.',
    'platforms.range':
      'How near a ship has to come before it takes aim. The beam reaches just as far, but from the muzzle.',
    'platforms.damage': 'Crew that the beam costs.',
    'platforms.width': 'How wide the beam is.',
    'platforms.color': 'Colour of the beam and the lights.',
    mines:
      "The mines of a minefield (places[].options[].guards.mines). They circle the planet, are nobody's, and blow up on any ship that comes close, or when they are shot or an asteroid hits them.",
    'mines.radius': 'How big one is.',
    'mines.hp': 'How much damage it takes before it blows up.',
    'mines.height': 'How far above the surface the belt begins.',
    'mines.width': 'How wide the belt is from there.',
    'mines.orbitSpeed': 'Degrees a second that they go round. Below 0 is the other way.',
    'mines.trigger': 'How close a ship has to come to set one off.',
    'mines.fuseSeconds': 'How long after that it blows up.',
    'mines.blast': 'How far the blast reaches. It sets off other mines, too.',
    'mines.damage': 'Crew that it costs each ship in the blast. An asteroid that hit it loses as many hit points.',
    'mines.color': 'Colour of its lights.',
    ambushes: 'How ships that lie in wait come in (places[].options[].guards.ambush, terrain[].fight.ambush).',
    'ambushes.after': 'After how many seconds they come.',
    'ambushes.warning': 'How many of those their gates are open for everyone to see before that.',
    'ambushes.away': "How far from the ark's first ship the gates are, at least.",
    help: 'What the ark can do for your ships when you call it in a fight, once it has the mods for that (arkMods.list[].levels[].help).',
    'help.crate': 'A crate that appears by your ship. Whoever touches it first has it.',
    'help.crate.name': 'What it is called.',
    'help.crate.crewShare': 'How much crew it gives, as a share of a full crew.',
    'help.crate.seconds': 'How long it stays.',
    'help.crate.color': 'Its colour.',
    'help.volley':
      'Shells that fly past your ship from behind, towards the enemy nearest to it. They pass through your own ships.',
    'help.volley.rows': 'How many rows of them.',
    'help.volley.shells': 'How many side by side in a row.',
    'help.volley.spacing': 'How far apart they are, and the rows.',
    'help.volley.behind': 'How far behind your ship the first row starts.',
    'help.volley.damage': 'Crew that one costs a ship it hits.',
    'help.volley.speed': 'How fast they fly.',
    'help.volley.seconds': 'How long they fly.',
    'help.volley.radius': 'How big one is.',
    'help.volley.color': 'Their colour.',
    aces: 'Ships of the fleet that have won fights, and get a name and a perk of their own for it.',
    'aces.wins': 'How many fights a ship has to win, and to come home from.',
    'aces.ranks': 'At how many wins an ace gets another perk, in order.',
    'aces.choices': 'How many perks there are to choose from.',
    'aces.names': 'The names that they get.',
    'aces.perks':
      "The gauntlet's upgrades that can be a perk: the `id` of each (gauntlet.json upgrades[]). One that isn't there is never offered. A perk comes on top of what the ship's blueprint has, beyond an upgrade's `limit` too.",
    quests: 'Short jobs for the ark, which calls on the map lead to (places[].options[].quest).',
    'quests.carried': 'How many the player can have at once.',
    'quests.oddities':
      'Odd rules, for fights while a quest with `odd` is on. They take turns, in an order that is different in each campaign. They go for both sides.',
    'quests.oddities[].name': 'What it is called.',
    'quests.oddities[].text': 'What the player reads about it before the fight.',
    'quests.oddities[].multiply': 'What the stats of every ship are multiplied by.',
    'quests.oddities[].multiply.*': 'Multiplies this stat.',
    'quests.oddities[].setting':
      'What is special about the arena. This counts before what the terrain or the place makes of it.',
    'quests.oddities[].setting.body': 'What is in the middle: "planet", "star" or "blackHole".',
    'quests.oddities[].setting.shower': 'The rocks fly in from outside, all one way.',
    'quests.oddities[].setting.asteroids': 'How many times as many rocks there are.',
    'quests.list': 'The quests. Each comes up once in a campaign at most.',
    'quests.list[].id': 'A name for the game to tell it by: every quest needs its own.',
    'quests.list[].name': 'What it is called.',
    'quests.list[].text':
      "What the player reads before taking it on. In all of a quest's texts and buttons (not in its name) {ship} is the ship it is about, and {place} the place that it weakens.",
    'quests.list[].ship':
      'The ship it is about: the `id` of one, "new" for any that can\'t be built yet, or "lost" for the last one the fleet has lost. Without such a ship the quest doesn\'t come up, nor if a ship named here can be built already. None, if left out.',
    'quests.list[].score': '[min, max] balance score of a "new" ship. Any, if left out.',
    'quests.list[].turns':
      'How many turns there are for it. A ship that is lent, or something to hold on to, has as long as it takes.',
    'quests.list[].hunted': 'Every patrol knows where the ark is until the quest is over.',
    'quests.list[].odd': 'Every fight has one of the `oddities` until the quest is over.',
    'quests.list[].chased':
      'Others come up near the ark as the quest is taken on and while it lasts, and go after it wherever it hides. If they beat it, or find it without a ship, the quest is over.',
    'quests.list[].chased.by': 'Who comes: the `id` of one of the places, one with `moves` and guards.',
    'quests.list[].chased.every': 'After how many turns another one comes.',
    'quests.list[].steps': `What there is to do, one after the other. Each step has one of ${listed(stepKinds.map((kind) => `\`${kind}\``))}.`,
    'quests.list[].steps[].text': 'What the player reads while this step is next.',
    'quests.list[].steps[].go': 'Go to a hex, which is marked on the map.',
    'quests.list[].steps[].go.distance': '[nearest, furthest] it is, in hexes from the ark.',
    'quests.list[].steps[].go.terrain':
      'Go to terrain of this kind (the `id` of one of `terrain`), the nearest there is. If the first step needs some, the quest comes up only where there is some at that `distance`. Any free hex, if left out.',
    'quests.list[].steps[].track':
      "Find a hex that isn't marked. Taking on the step, and each reading that the ark takes after that, tells how many hexes away it is, and the map shows where it could be.",
    'quests.list[].steps[].track.distance': '[nearest, furthest] it is, in hexes from the ark.',
    'quests.list[].steps[].give': 'Give something, where the quest is.',
    'quests.list[].steps[].give.name': 'What the player reads on its button, in front of what it takes.',
    'quests.list[].steps[].give.metal': 'How much metal.',
    'quests.list[].steps[].give.crew': 'How many of the crew aboard the ark.',
    'quests.list[].steps[].fight': 'Win a fight.',
    'quests.list[].steps[].fight.name': 'What the player reads on its button.',
    'quests.list[].steps[].fight.foe': 'What the others are called, after "The". The Dominion, if left out.',
    'quests.list[].steps[].fight.guards': 'Who has to be beaten.',
    'quests.list[].steps[].fight.guards.chance':
      'How likely it is that they are there (0 to 1). Always, if left out. With nobody there the step is done without a fight.',
    'quests.list[].steps[].fight.guards.ships':
      '[how many there are while nobody is alarmed, how many when the alarm is full].',
    'quests.list[].steps[].fight.guards.score': '[min, max] balance score of each.',
    'quests.list[].steps[].fight.guards.from':
      'The ships (ids) that they are drawn from. Those of the `dominion`, if left out.',
    'quests.list[].steps[].fight.guards.skill': 'How well computers fly them: "easy", "normal" or "hard".',
    'quests.list[].steps[].fight.guards.hazards':
      'How many hazards and rocks the fight has: "low", "normal" or "high".',
    'quests.list[].steps[].fight.guards.holdOut':
      'The fight is won by lasting for a while: the guards come in one after another, and those who are left fly off when the time is up. Beating them all wins too. An ordinary fight, if left out.',
    'quests.list[].steps[].fight.guards.holdOut.seconds': 'How long to last.',
    'quests.list[].steps[].fight.guards.holdOut.first':
      'After how many seconds the first of them comes. 0: it is there from the start.',
    'quests.list[].steps[].fight.guards.holdOut.every':
      'How many seconds later each of the others of the wing comes. The rest take the places of those that are destroyed.',
    'quests.list[].steps[].fight.guards.holdOut.toTheEnd':
      'It goes on until the time is up, even with none of them left. Otherwise beating them all wins it.',
    'quests.list[].steps[].fight.guards.ambush':
      "They lie in wait: they come in after a while, through gates on both sides of the ark's ships (`ambushes`). Not with `holdOut`, a convoy or `tug`.",
    'quests.list[].steps[].fight.guards.tug':
      'The fight is about a wreck (missions.json `tugs`): a ship hooks it on a line and tows it to a gate. Not with `holdOut` or a convoy.',
    'quests.list[].steps[].fight.guards.tug.falls':
      "The wreck comes down on the central body, and only the player is after it: beating the guards doesn't end the fight. Otherwise each side has a gate, and the wreck is whose gate it goes through. Beating the others wins too.",
    'quests.list[].steps[].fight.guards.ward':
      'There is a ship to protect (missions.json `wards`): rocks are on their way to it, and the fight is lost if it is. Needs `holdOut` with `toTheEnd`, which says how long. There may be no guards at all.',
    'quests.list[].steps[].fight.guards.setting': 'What is special about the arena.',
    'quests.list[].steps[].fight.guards.setting.shower': 'The rocks fly in from outside, all one way.',
    'quests.list[].steps[].fight.guards.setting.asteroids': 'How many times as many rocks there are.',
    'quests.list[].steps[].fight.guards.setting.powerUps': 'How many times as often power-ups come.',
    'quests.list[].steps[].fight.guards.setting.storm':
      'A shower that gets worse, evenly, from the start of the fight: more rocks, faster ones, and boulders among them. Leave it out for rocks that stay as they are.',
    'quests.list[].steps[].fight.guards.setting.storm.seconds':
      'How many seconds until it is at its worst. It stays so from then on.',
    'quests.list[].steps[].fight.guards.setting.storm.asteroids':
      'How many times as many rocks there are by then as an arena usually has, whatever else brings more of them. Destroyed ones come back sooner too. (With asteroids.respawn off in game.json, no more rocks come.)',
    'quests.list[].steps[].fight.guards.setting.storm.speed':
      'How many times as fast the rocks that arrive fly by then.',
    'quests.list[].steps[].fight.guards.setting.storm.boulders': 'Some of the rocks that arrive are boulders.',
    'quests.list[].steps[].fight.guards.setting.storm.boulders.share':
      'The share of them that are by then, from none at the start: 0.1 is one in ten.',
    'quests.list[].steps[].fight.guards.setting.storm.boulders.radius':
      'How big a boulder is: a [min, max] range of its radius.',
    'quests.list[].steps[].fight.ship': 'The ship that the quest is about is one of those to beat.',
    'quests.list[].steps[].fight.fly':
      'Who fights for the ark: only the "first" ship of the fleet, or only the "ship" that the quest is about. All of the fleet, if left out.',
    'quests.list[].steps[].fight.rounds':
      'More rounds after the first, each a fight of its own, for the same ship: it gets no new crew between them, but the player can walk away with it. Only with `fly` "first". One round, if left out.',
    'quests.list[].steps[].fight.rounds[].score': '[min, max] balance score of those to beat in this round.',
    'quests.list[].steps[].fight.rounds[].skill': 'How well computers fly them: "easy", "normal" or "hard".',
    'quests.list[].steps[].lend': 'Lend a ship for this many turns.',
    'quests.list[].steps[].hold': 'Keep something aboard for this many turns, wherever the ark goes.',
    'quests.list[].steps[].choose': 'Choose how the quest ends. This has to be the last step.',
    'quests.list[].steps[].choose[].name': 'What the player reads on its button.',
    'quests.list[].steps[].choose[].text': 'What the player reads about it.',
    'quests.list[].steps[].choose[].gives': 'What it brings, as `gives` of a quest.',
    'quests.list[].steps[].choose[].gives.*': 'See `gives` of a quest.',
    'quests.list[].gives': "What it brings after the last step, if that isn't `choose`.",
    'quests.list[].gives.*':
      "`metal`, `crew`, `blueprints` of ships that can't be built yet and `improvements` and picks of `mods` for the ark, as many as it says; with `ship` the ship that the quest is about joins the fleet; with `blueprint` that ship can be built, or another if it already can; `weakens` is how much of their crew the guards of the nearest place that can be held have in their next fight (0.5 is half); `alarm` is how much the alarm rises.",
    'quests.list[].failed': 'What the player reads if the time is up or the fight is lost.',
    dominion: 'The ships the Dominion flies.',
    sizes:
      "Middle and great ships are stronger in the campaign than anywhere else, whoever flies them, and dearer to build. Which those are, `factions.list[].ships` says, and for the Dominion's own the lists here. All others are small, and as they always are.",
    'sizes.middle': 'The middle ones.',
    'sizes.middle.metal': 'How many times as much metal one takes to build.',
    'sizes.middle.multiply':
      "What its stats are multiplied by, as in a gauntlet's upgrades (gauntlet.json upgrades[].multiply).",
    'sizes.middle.multiply.*': 'Multiplies this stat.',
    'sizes.middle.dominion': 'The ships (ids) of the Dominion that are of this size.',
    'sizes.great': 'The great ones.',
    'sizes.great.metal': 'How many times as much metal one takes to build.',
    'sizes.great.multiply':
      "What its stats are multiplied by, as in a gauntlet's upgrades (gauntlet.json upgrades[].multiply).",
    'sizes.great.multiply.*': 'Multiplies this stat.',
    'sizes.great.dominion': 'The ships (ids) of the Dominion that are of this size.',
    factions:
      'Those whose space the galaxy is. Each new map draws as many of them as it has homeworlds (places[].homeworld), and what the ark does in their space earns their trust. At three steps of it they share a ship: the player picks one of theirs of that size, and can build it from then on. The first one also joins the fleet.',
    'factions.reach':
      "How many hexes around its homeworld are a faction's space. Where that is so for two, it belongs to the nearer world, and if they are as near, to one of them.",
    'factions.apart': 'How many hexes there are between two homeworlds at least, if there is room.',
    'factions.steps': 'How much trust each step takes.',
    'factions.steps.small': 'For a small ship.',
    'factions.steps.middle': 'For a middle one.',
    'factions.steps.great': 'For a great one, which also takes that their homeworld is free.',
    'factions.trust': 'What earns trust.',
    'factions.trust.fight':
      "A fight won in their space, or their homeworld freed again. The fight of a quest, a trial or a duel doesn't count.",
    'factions.trust.quest': 'A quest done that was called for in their space.',
    'factions.trust.home': 'Their homeworld freed for the first time.',
    'factions.trust.homeLost': 'What it costs if the Dominion takes their homeworld back.',
    'factions.wary':
      'How much more trust each step takes with the other factions, if the ark set off with a patron (starts[].patron).',
    'factions.list': 'The factions. With none, homeworlds are places like any other.',
    'factions.list[].id': 'A short name of its own that saved campaigns know it by.',
    'factions.list[].name': 'What it is called, with "The".',
    'factions.list[].description': 'What the player reads about it.',
    'factions.list[].color': 'The colour of its space on the map.',
    'factions.list[].homes': 'Names for its homeworld, one of which is drawn.',
    'factions.list[].ships':
      "The ships it shares, by size. Plans that are found in its space are of its small and middle ones, as long as there are any that the ark can't build.",
    'factions.list[].ships.small': 'The small ones.',
    'factions.list[].ships.middle': 'The middle ones.',
    'factions.list[].ships.great': 'The great ones.',
    flagship: "The Dominion's flagship. Beating it wins the campaign. A mission of the melee has it too.",
    'flagship.ship': 'The ship it is a stronger copy of.',
    'flagship.moves': 'How many hexes a turn it goes once the alarm is full.',
    'flagship.name': 'What it is called in a fight.',
    'flagship.fit':
      'What makes it more than a big ship: a hull in parts, each with armour and guns of its own, and a fight in three phases. First it is behind its shield for as long as it has escorts, and only its nose gun fires. Then the shield is down, and all its guns fire. Badly damaged, it launches fighters and tries to ram.',
    'flagship.fit.size': 'How big its hull is: the nose is 1.25 times this far from the middle.',
    'flagship.fit.radius': 'How big its middle is, which is hit when no part is in the way.',
    'flagship.fit.mass': 'How heavy it is.',
    'flagship.fit.hp':
      'How much damage each part takes before it is shot off. The flagship is behind its shield in the first phase, and so are they.',
    'flagship.fit.hp.nose': 'The nose, with its gun.',
    'flagship.fit.hp.battery': 'Each of the two gun batteries on the stern corners.',
    'flagship.fit.hp.hangar': 'The hangar.',
    'flagship.fit.hp.engines': 'The engines.',
    'flagship.fit.crewPerPart': 'How much crew it loses with each part.',
    'flagship.fit.nose':
      'The nose gun. It aims for a while, along a line that all can see, and then fires a heavy beam. It is silent in the last phase.',
    'flagship.fit.nose.arc': 'How many degrees ahead of the ship it covers, both sides together.',
    'flagship.fit.nose.turnRate': 'Degrees a second that it turns to find an enemy.',
    'flagship.fit.nose.aimTurnRate': 'Degrees a second that it still turns while it aims.',
    'flagship.fit.nose.aimSeconds': 'How long it aims before it fires.',
    'flagship.fit.nose.restSeconds': 'How long it waits after a shot before it aims again.',
    'flagship.fit.nose.range': 'How far the beam reaches. It aims at nobody further off.',
    'flagship.fit.nose.damage': 'What the beam does to a ship it hits.',
    'flagship.fit.nose.width': 'How wide the beam is.',
    'flagship.fit.nose.energyCost': "What a shot takes from the flagship's energy.",
    'flagship.fit.nose.color': 'The colour of the beam and of the line it aims along.',
    'flagship.fit.battery':
      "The guns on each stern corner. They fire fans of bolts at whoever is on their side of the ship, and can't hit what is right behind it.",
    'flagship.fit.battery.every': 'Seconds between two fans.',
    'flagship.fit.battery.shots': 'How many bolts a fan has.',
    'flagship.fit.battery.spread': 'How many degrees wide a fan is.',
    'flagship.fit.battery.damage': 'What each bolt does.',
    'flagship.fit.battery.speed': 'How fast the bolts are.',
    'flagship.fit.battery.range': 'How far they fly.',
    'flagship.fit.battery.energyCost': "What a fan takes from the flagship's energy.",
    'flagship.fit.battery.color': 'The colour of the bolts.',
    'flagship.fit.hangar': 'The hangar, which launches fighters in the last phase.',
    'flagship.fit.hangar.every': 'Seconds between two launches.',
    'flagship.fit.hangar.count': 'How many fighters a launch has.',
    'flagship.fit.hangar.maxActive': 'The most that are out at the same time.',
    'flagship.fit.hangar.crew': 'How much damage a fighter takes.',
    'flagship.fit.hangar.seconds': 'How long a fighter flies.',
    'flagship.fit.hangar.speed': 'How fast a fighter is.',
    'flagship.fit.hangar.turnRate': 'Degrees a second that a fighter turns.',
    'flagship.fit.hangar.damage': "What each of a fighter's shots does.",
    'flagship.fit.hangar.fireCooldown': "Seconds between a fighter's shots.",
    'flagship.fit.hangar.color': "The colour of the fighters' shots.",
    'flagship.fit.crippled': 'What its flying is multiplied by once its engines are shot off.',
    'flagship.fit.crippled.thrust': 'Its thrust.',
    'flagship.fit.crippled.turnRate': 'How fast it turns.',
    'flagship.fit.rage': 'The last phase, in which it is desperate.',
    'flagship.fit.rage.crewShare': 'It begins with this share of the crew left (0 to 1).',
    'flagship.fit.rage.shieldSeconds': 'For how long the shield comes back as it begins.',
    'flagship.fit.rage.thrust': 'What its thrust is multiplied by, unless its engines are gone.',
    'flagship.fit.rage.maxSpeed': 'What its top speed is multiplied by, unless its engines are gone.',
    'flagship.fit.rage.ramDamage': 'What it does to a ship that it rams.',
    'flagship.multiply':
      "What the stats of its `ship` are multiplied by, on top of what the size of that one does (`sizes`), as in a gauntlet's upgrades (gauntlet.json upgrades[].multiply).",
    'flagship.multiply.*': 'Multiplies this stat of the flagship.',
    'flagship.escorts': 'The ships that fly with it.',
    'flagship.escorts.chance': 'How likely it is that they are there at all (0 to 1). Always, if left out.',
    'flagship.escorts.ships': 'How many ships: a random number between these two.',
    'flagship.escorts.score': '[min, max] balance score of each.',
    'flagship.escorts.skill': 'How well computers fly them, and the flagship: "easy", "normal" or "hard".',
    'flagship.escorts.hazards': 'How many hazards the final fight has: "low", "normal" or "high".',
    places: 'The kinds of places on the map.',
    'places[].id': 'A name for the game to tell it by: every kind needs its own.',
    'places[].look':
      'How it looks on the map: "planet", "mine", "derelict", "wrecks", "station", "call", "patrol", "convoy", "gate", "shipyard", "listeningPost", "relay", "refugees", "nest", "market", "rival", "vault" or "lastArk".',
    'places[].planet':
      'Which kind of planet it is, if it looks like one: a `type` of game.json variety.centralBodyTypes. Any, if left out.',
    'places[].names': 'Names for these places. Each is used once, until all have been.',
    'places[].fromAfar':
      'What the player reads about it until the ark has been there. What it gives is not told before that either. A general line, if left out.',
    'places[].description': 'What the player reads about it once the ark has been there.',
    'places[].count': 'How many of them a map has.',
    'places[].rare': 'Only some maps have it: a few of the rare kinds are drawn for each (map.rare).',
    'places[].insteadOf':
      "It is the wreck of the player's last ark: there only if the campaign before was lost, in the place of one of the kind with this `id`. Its own `where` does nothing, and its `count` should be 0. Only for one kind of place.",
    'places[].where':
      '[nearest, furthest] they can be, as a share of the way from where the ark starts (0) to the flagship (1).',
    'places[].options': 'What the ark can do there. Doing one of them uses up the place, or holds it.',
    'places[].options[].name': 'What the player reads on its button.',
    'places[].options[].guards': 'Who has to be beaten first. Nobody, if left out.',
    'places[].options[].guards.chance':
      'How likely it is that they are there (0 to 1), which the player is not told until they come. Always, if left out.',
    'places[].options[].guards.ships': '[how many there are near where the ark starts, how many near the flagship].',
    'places[].options[].guards.score': '[min, max] balance score of each.',
    'places[].options[].guards.from': 'The ids of the ships they are drawn from. Those of `dominion`, if left out.',
    'places[].options[].guards.multiply': 'What their stats are multiplied by. As they are, if left out.',
    'places[].options[].guards.multiply.*': 'Multiplies this stat of theirs.',
    'places[].options[].guards.duel':
      'The first ship of your fleet fights alone, without help from the ark, if there is one of them. If more have come there since, such as raiders, the whole fleet does.',
    'places[].options[].guards.joins':
      "They are no enemies, but one captain with a ship of their own, an ace by the name of the place. Whoever loses the duel joins the winner. Only with `duel` and one ship that is sure to be there, at a place that doesn't move, and without `same`, `holdOut` or `convoy`.",
    'places[].options[].guards.lends':
      "It is a trial: the player is lent a ship just like that of the guard, and loses none of their own. Whoever fails finds the place gone. Only with `duel` and one ship that is sure to be there, at a place that doesn't move, and without `holds`, `same`, `joins`, `multiply`, `platforms`, `ambush`, `holdOut` or `convoy`.",
    'places[].options[].guards.same':
      "They are the very ships that guard the option before this one: beating them for one is beating them for both. Their number, `score`, `from` and `chance` are that option's.",
    'places[].options[].guards.skill': 'How well computers fly them: "easy", "normal" or "hard".',
    'places[].options[].guards.hazards': 'How many hazards and rocks the fight has: "low", "normal" or "high".',
    'places[].options[].guards.platforms':
      'How many armed platforms circle the planet and fight on their side (`platforms`). None, if left out.',
    'places[].options[].guards.mines': 'How many mines circle the planet (`mines`). None, if left out.',
    'places[].options[].guards.holdOut':
      'The fight is won by lasting for a while: the guards come in one after another, and those who are left fly off when the time is up. Beating them all wins too. An ordinary fight, if left out.',
    'places[].options[].guards.holdOut.seconds': 'How long to last.',
    'places[].options[].guards.holdOut.first':
      'After how many seconds the first of them comes. 0: it is there from the start.',
    'places[].options[].guards.holdOut.every':
      'How many seconds later each of the others of the wing comes. The rest take the places of those that are destroyed.',
    'places[].options[].guards.holdOut.toTheEnd':
      'It goes on until the time is up, even with none of them left. Otherwise beating them all wins it.',
    'places[].options[].guards.convoy':
      "They escort transports (missions.json `convoys`) that nobody can hurt anyone with. The fight is about those: it is over once each has been stopped or has got away, and beating the escort doesn't end it. What the option `gives` is for each one that is stopped, also if no ship of the fleet is left at the end. An ordinary fight, if left out.",
    'places[].options[].guards.convoy.transports': 'How many transports.',
    'places[].options[].guards.convoy.all':
      'What there is on top for stopping them all, as in `gives`. Nothing, if left out.',
    'places[].options[].guards.convoy.all.aces': 'Ace pilots: each takes over a ship of the fleet that has none.',
    'places[].options[].guards.ambush':
      "They lie in wait: they come in after a while, through gates on both sides of the ark's ships (`ambushes`). Not with `holdOut`, a convoy or `tug`.",
    'places[].options[].guards.tug':
      'The fight is about a wreck (missions.json `tugs`): a ship hooks it on a line and tows it to a gate. Not with `holdOut` or a convoy.',
    'places[].options[].guards.tug.falls':
      'Does nothing at a place, only in a quest: there each side has a gate, and the wreck is whose gate it goes through. Beating the others wins too.',
    'places[].options[].guards.setting': 'What is special about the arena.',
    'places[].options[].guards.setting.shower': 'The rocks fly in from outside, all one way.',
    'places[].options[].guards.setting.asteroids': 'How many times as many rocks there are.',
    'places[].options[].guards.setting.powerUps': 'How many times as often power-ups come.',
    'places[].options[].gives': 'What it brings, at once.',
    'places[].options[].gives.metal': 'Metal.',
    'places[].options[].gives.crew': 'People who come aboard the ark.',
    'places[].options[].gives.blueprints':
      "Blueprints of ships that can't be built yet. Guards that were beaten give away their own first. (Scans of them come on top.)",
    'places[].options[].gives.mods': 'How often the player may pick one of a few mods for the ark (arkMods).',
    'places[].options[].gives.improvements':
      'Improvements for a blueprint. For each the player picks one of a few, and the blueprint that gets it.',
    'places[].options[].gives.rareImprovements':
      'The same, but signatures of ships that the ark can build, as far as there are any left to get, and then rare ones (blueprints.rare).',
    'places[].options[].left':
      'Something of the last ark\'s, in a place with `insteadOf`: "ace" is its best ace, with their first perk, "blueprint" the best ship that it could build and this one can\'t, and "mod" a pick of one of its mods, those of the highest level first, that this one hasn\'t. The option isn\'t there if there is none. "scrap" is there only if none of the others is, and brings what it `gives`.',
    'places[].options[].uncovers': 'Everything within this many hexes of the place is uncovered.',
    'places[].options[].calms':
      "The alarm falls by this much, but not below 0. It doesn't bring the flagship back home.",
    'places[].options[].tells': "So many of the nearest places that the player hasn't seen are uncovered.",
    'places[].options[].trades':
      'Give a ship of the fleet, whichever the player picks, for that of the captain there (`guards.joins` of another option).',
    'places[].options[].slows': 'The ark is slow for some turns after it.',
    'places[].options[].slows.moves': 'The most hexes it can go in each of them, besides what a star gives it.',
    'places[].options[].slows.turns': 'How many turns, after the one in which it is done.',
    'places[].options[].holds': 'The place is yours from then on, and brings `eachTurn`. Otherwise it is gone.',
    'places[].options[].quest':
      "Take on one of the `quests`, a different one each time. It has no guards then, and takes none of the ark's time.",
    'places[].options[].market':
      "Trade there, as often as the player likes: it is always open, takes none of the ark's time and uses nothing up. It has no guards then.",
    'places[].options[].market.swaps': 'What can be swapped, any number of times.',
    'places[].options[].market.swaps[].takes': 'What the ark gives.',
    'places[].options[].market.swaps[].takes.*': 'So much `metal` or `crew`.',
    'places[].options[].market.swaps[].gives': 'What it gets for that.',
    'places[].options[].market.swaps[].gives.*': 'So much `metal` or `crew`.',
    'places[].options[].market.table':
      "How many blueprints are on the table, each to be had for any one of the ark's. New ones come with the goods of the shop.",
    'places[].options[].market.shop': 'What it sells, one of each.',
    'places[].options[].market.shop.stock': 'How many of the `goods` it has at a time.',
    'places[].options[].market.shop.every': 'After how many turns it has new ones.',
    'places[].options[].market.shop.goods': 'What it may have.',
    'places[].options[].market.shop.goods[].takes': 'The price.',
    'places[].options[].market.shop.goods[].takes.*': 'So much `metal` or `crew`.',
    'places[].options[].market.shop.goods[].gives': 'What it is.',
    'places[].options[].market.shop.goods[].gives.*':
      "`metal`, `crew`, `probes` and picks of `mods` for the ark, as many as it says, and with `blueprint` that of a ship that can't be built yet.",
    'places[].options[].market.deals': 'What may be the deal of a turn. Each turn has one of them.',
    'places[].options[].market.deals[].takes': 'What the ark gives.',
    'places[].options[].market.deals[].takes.*': 'So much `metal` or `crew`.',
    'places[].options[].market.deals[].gives': 'What it gets for that.',
    'places[].options[].market.deals[].gives.*': "As `gives` of the shop's goods.",
    'places[].eachTurn': 'What the place brings every turn while you hold it.',
    'places[].eachTurn.metal': 'Metal.',
    'places[].eachTurn.crew': 'People who come aboard the ark.',
    'places[].alarm': 'How much the alarm rises when something is done there.',
    'places[].moves':
      "How many hexes it goes each turn, for ships that go about. It stays where it is if left out. The ark can't go past them: moving onto them starts the fight of the first of their options that has guards.",
    'places[].peaceful':
      'They look for nobody: they neither tell where the ark is nor attack it, and wait if it is in their way. The ark can still attack them.',
    'places[].gate':
      "It is one end of a gate. The Dominion's ships go in at one end and come out at the other, until you hold one of them: then only the ark does, from the end that you hold. There should be two of these.",
    'places[].homeworld':
      'It is the homeworld of a faction, which gives it its name, as long as there are factions left.',
    'places[].hears':
      "While you hold it, the map shows a signal for each of the Dominion's ships that go about, however far away they are.",
    'places[].weakens':
      "What the flagship's stats are multiplied by while you hold the place. Below 1 makes it weaker.",
    'places[].weakens.*': 'Multiplies this stat of the flagship.',
    'places[].finalFight': 'What else is different in the fight against the flagship while you hold the place.',
    'places[].finalFight.fewerEscorts': 'So many of its escorts stay away.',
    'places[].finalFight.noShield': "Its shield doesn't come back when it is badly damaged.",
    'places[].finalFight.rebels':
      'Two rebel ships fight on your side, one at a time: the second comes when the first is destroyed. Those that are destroyed are gone for good.',
    'places[].finalFight.rebels.score':
      '[min, max] balance score of each. They are two different ships of others than the Dominion, if there are as many.',
    'places[].finalFight.rebels.crew': 'The share of its full crew that each comes with (up to 1).',
    'places[].finalFight.rebels.skill': 'How well computers fly them: "easy", "normal" or "hard".',
  },
};
