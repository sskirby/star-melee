// What each field of config/game.json is for. Shown in the config editor, and
// in docs/config-reference.md. A test fails if a field in the file has no
// description here, or if a description names a field the file doesn't have.

import type { FileDocs } from './index.ts';

/** render.quality.high and .low have the same fields. */
const quality = (level: 'high' | 'low') => ({
  [`render.quality.${level}.maxPixelRatio`]: 'The most screen pixels drawn per page pixel.',
  [`render.quality.${level}.bloom`]:
    'The glow: a few full-screen blurs every frame (strength and look in render.bloom).',
  [`render.quality.${level}.multisample`]: 'A 4x multisampled HDR buffer, for smooth edges.',
});

/** ai.skillLevels.easy and .hard have the same fields. */
const skillLevel = (level: 'easy' | 'hard') => ({
  [`ai.skillLevels.${level}.reactionTimeMultiplier`]: `ai.reactionTime is multiplied by this. Well above 1, a ship that turns fast swings past its target and wobbles.`,
  [`ai.skillLevels.${level}.aimErrorMultiplier`]: `ai.aimErrorDegrees is multiplied by this.`,
  [`ai.skillLevels.${level}.energyShare`]: `The share of the energy its battery takes in that it lets itself use, from 0 to 1. Below 1 it attacks in bursts and holds its fire in between, and meanwhile doesn\'t shield or dodge shots, though it still uses abilities that get it clear of the central body, its hazards and asteroids. It never makes up for more than half a battery, so a beam that takes the whole battery goes over the share. This weakens every ship; slower and worse aim do little to ships with homing shots or drones.`,
  [`ai.skillLevels.${level}.leadsExactly`]: `true: it aims each gun at where its shot and the target will meet, if both fly straight on (homing shots aside), and turns to a second gun that reaches the target when its main gun doesn't. false: it goes by how long a shot takes to where the target is now, which falls short of one that flies away, and fires most second guns by the aim of the first.`,
});

export const GAME_DOCS: FileDocs = {
  about:
    'The rules of the fight and how the arena looks. Units: distance in arena units, time in seconds, angles in degrees.',
  fields: {
    physics: "The simulation's step and its gravity.",
    'physics.timestep':
      'Seconds of game time per simulation step (0.008333 is 120 steps a second). Smaller is more precise and costs more.',
    'physics.gravitationalConstant':
      "Gravity's strength: the central body's pull is this times its mass, over the distance squared.",
    'physics.gravitySoftening':
      'Softens gravity close to the centre: the pull is worked out as if the distance were √(distance² + this²), so nothing gets an endless kick passing through the middle.',
    'physics.absoluteMaxSpeed':
      'Nothing moves faster than this, whatever gravity, thrust or the slingshot zone do, but for a claw on its chain and a shot whose own `speed` is higher, which goes no faster than that.',

    arena: "The arena's size. It wraps around: fly off one edge and you come back on the opposite one.",
    'arena.width': 'Arena width.',
    'arena.height': 'Arena height.',

    centralBody:
      'The planet, star or black hole in the middle: where it sits, how hard it pulls and hits, and the hazards a star or black hole throws. Each match rolls its type, look and size from variety (see there); radius and mass here are for a size of 1.',
    'centralBody.radius': 'Its radius (variety multiplies it by centralBodyRadiusMultiplier).',
    'centralBody.mass':
      "Its mass, which sets how hard it pulls (variety scales it with the size and the type's densityMultiplier).",
    'centralBody.x': 'Where its centre is, across.',
    'centralBody.y': 'Where its centre is, up.',
    'centralBody.restitution':
      'How bouncy it is when a ship hits it (or the black hole of a singularity): 0 = dead stop, 1 = no speed lost.',
    'centralBody.damagePerSpeed': 'Crew a ship loses per unit of speed it hits the central body, or a singularity, at.',
    'centralBody.minDamage':
      'The least crew a ship loses when it hits the central body, or a singularity, hard enough to hurt.',
    'centralBody.slingshot':
      'The dashed ring around the central body: inside it, a ship falls faster, and its engine is stronger and may push it past its own top speed, so a dive and a burn at the bottom flings it out.',
    'centralBody.slingshot.radiusMultiplier':
      "The zone's size, in central-body radii (1 or less = off; the ring is drawn for anything above 0).",
    'centralBody.slingshot.maxSpeedMultiplier':
      "How far past its top speed thrust may push a ship at the surface. It falls in a straight line to 1x (no boost) at the zone's edge, so the closer you dive, the faster you leave.",
    'centralBody.slingshot.thrustMultiplier':
      "How much stronger a ship's engine is at the surface, falling to 1x at the zone's edge in the same way. A dive is over in a second or two, so without this few ships get near the speed that maxSpeedMultiplier allows.",
    'centralBody.slingshot.fallMultiplier':
      'How much harder the central body pulls a ship that falls straight at it anywhere in the zone. The more sideways the ship moves, the less of this there is, and there is none on the way out, so a dive keeps the speed it gains. A ship that circles, even unevenly, gets none either (1 = plain gravity).',
    'centralBody.solarFlares':
      "What a star throws at ships. After a calm spell, a flare builds on the star's surface where everyone can see it, then erupts outward and disables any ship it catches. A shield or invulnerability keeps it out. It also burns up every drone it catches, on a hull or not, and every missile, mine or bomb that can be shot down (shootable).",
    'centralBody.solarFlares.interval': 'Seconds of calm between one flare and the next warning: [min, max].',
    'centralBody.solarFlares.warning':
      'Seconds a flare builds, as a growing glow and a faint wedge showing where it will go, before it erupts. The wedge fills outward as the time runs out.',
    'centralBody.solarFlares.spreadDegrees': "How wide the flare's wedge is, edge to edge.",
    'centralBody.solarFlares.reach':
      "How far from the star's centre the flare's front travels (never past the arena's nearer edges).",
    'centralBody.solarFlares.speed': 'How fast the front rolls outward, units per second.',
    'centralBody.solarFlares.thickness':
      'How deep the front is: a ship, a drone or a shot that can be shot down inside this band behind it is caught.',
    'centralBody.solarFlares.disableSeconds': 'Seconds a caught ship is disabled: no steering, thrust or weapons.',
    'centralBody.solarFlares.color': "The flare's colour (#hex).",
    'centralBody.ionJets':
      'What a black hole throws at ships: jets both ways along a slowly turning axis that push anything that falls in gravity (ships, asteroids, kinetic shots) outward. They also burn up every drone they touch, on a hull or not, and every missile, mine or bomb that can be shot down (shootable).',
    'centralBody.ionJets.interval': 'Seconds of calm between one burst and the next warning: [min, max].',
    'centralBody.ionJets.warning':
      'Seconds the jets glow along their axis, between faint bands showing where they will go, before they fire. The bands fill outward as the time runs out.',
    'centralBody.ionJets.duration': 'Seconds the jets fire.',
    'centralBody.ionJets.width': 'How wide each jet is.',
    'centralBody.ionJets.reach': "How far from the centre each jet reaches (never past the arena's nearer edges).",
    'centralBody.ionJets.push':
      'Push at the base of a jet, units per second per second. It falls in a straight line to nothing at the far end.',
    'centralBody.ionJets.precessionDegreesPerSecond': "How fast the jets' axis turns, degrees per second.",
    'centralBody.ionJets.color': "The jets' colour (#hex).",
    'centralBody.defensePlatforms':
      "Armed platforms that circle some planets and are nobody's. When a ship comes within range, the platform draws a line at it for a while, and then fires a heavy beam down it. Shots, beams and blasts wear it down. Stars, black holes, the campaign (which has platforms of its own) and the practice range have none.",
    'centralBody.defensePlatforms.perPlanet':
      "How many a planet has on average, times the hazard level's multiplier: 0.5 is one round every second planet, 1.5 is one or two round each.",
    'centralBody.defensePlatforms.radius': 'How big one is.',
    'centralBody.defensePlatforms.hp': 'How much damage it takes.',
    'centralBody.defensePlatforms.height': 'How far above the surface they circle.',
    'centralBody.defensePlatforms.orbitSpeed': 'Degrees a second that they go round. Below 0 is the other way.',
    'centralBody.defensePlatforms.turnRate': 'Degrees a second that the gun turns to find a ship.',
    'centralBody.defensePlatforms.aimTurnRate':
      'Degrees a second that it still turns while it aims. The lower, the easier it is to fly out of the line.',
    'centralBody.defensePlatforms.aimSeconds': 'How long it aims before it fires.',
    'centralBody.defensePlatforms.restSeconds':
      'How long it waits after a shot before it aims again. At the start of a match it waits as long; if a planet has several, only the last one does, and the others start earlier, one by one.',
    'centralBody.defensePlatforms.range':
      'How near a ship has to come before it takes aim, drawn as a ring. The beam reaches just as far, but from the muzzle, so a little past the ring.',
    'centralBody.defensePlatforms.damage': 'Crew that the beam costs.',
    'centralBody.defensePlatforms.width': 'How wide the beam is.',
    'centralBody.defensePlatforms.color': 'Colour of the beam, the lights and the ring (#hex).',
    'centralBody.minefield':
      "A belt of mines that circles some planets and is nobody's. A mine blows up on any ship that comes close, and when it is shot or an asteroid hits it. Stars, black holes, the campaign (which has minefields of its own) and the practice range have none.",
    'centralBody.minefield.share':
      "Which part of the planets have one, times the hazard level's multiplier: 0.3 is three in ten, 1 is all of them.",
    'centralBody.minefield.count': 'How many mines there are in it. None is laid where a ship starts.',
    'centralBody.minefield.radius': 'How big one is.',
    'centralBody.minefield.hp': 'How much damage it takes before it blows up.',
    'centralBody.minefield.height': 'How far above the surface the belt begins.',
    'centralBody.minefield.width': 'How wide the belt is from there.',
    'centralBody.minefield.orbitSpeed': 'Degrees a second that they go round. Below 0 is the other way.',
    'centralBody.minefield.trigger': 'How close a ship has to come to set one off, drawn as a ring.',
    'centralBody.minefield.fuseSeconds': 'How long after that it blows up.',
    'centralBody.minefield.blast': 'How far the blast reaches. It sets off other mines, too.',
    'centralBody.minefield.damage':
      'Crew that it costs each ship in the blast. An asteroid that hit it loses as many hit points.',
    'centralBody.minefield.color': 'Colour of its lights (#hex).',
    'centralBody.change':
      'How the central body turns into another in a melee whose Rules panel says it changes whenever a ship is lost.',
    'centralBody.change.delaySeconds': 'How long after the loss it starts.',
    'centralBody.change.seconds':
      "How long it takes. Its size and its pull go from the old one's to the new one's meanwhile, and it hurts no ship that touches it.",

    asteroids: 'The rocks: how many, how big, how tough, and how they are laid out.',
    'asteroids.count':
      'How many rocks a match starts with: a [min, max] range rolled per match ([n, n] for exactly n).',
    'asteroids.minRadius': 'Smallest rock radius.',
    'asteroids.maxRadius': 'Largest rock radius.',
    'asteroids.density':
      "A rock's mass is this times its radius squared: heavier rocks shove ships harder and hurt more.",
    'asteroids.hpPerRadius':
      "A rock's hit points per unit of radius, before healthMultiplier, so big rocks take more shooting.",
    'asteroids.healthMultiplier':
      "Multiplies every rock's hit points: 0.5 halves them, 2 doubles them. The result is rounded up to a whole number, and is at least 1.",
    'asteroids.splitMinRadius': 'A destroyed rock at least this big breaks into fragments.',
    'asteroids.fragments': 'How many smaller rocks a big one breaks into (0 = none).',
    'asteroids.respawnDelay': 'Seconds before a destroyed rock comes back (with respawn on).',
    'asteroids.spawnMinDistanceFromCentralBody':
      "A shower's rocks start the match at least this far from the central body.",
    'asteroids.respawn': 'Whether destroyed rocks come back, respawnDelay seconds later.',
    'asteroids.layout': 'How they are laid out: belt, shower, or "random" to roll one of layouts per match by weight.',
    'asteroids.bend':
      'How they go over from a belt to a shower, or back, when the central body changes into one whose asteroids are laid out the other way.',
    'asteroids.bend.acceleration':
      'How hard a rock is steered at most (units per second, each second). Higher is quicker, and harder to dodge.',
    'asteroids.bend.waveSpeed':
      'How fast the change spreads out from the central body: a rock is steered once it has got there.',
    'asteroids.layouts': 'The settings of each layout.',
    'asteroids.layouts.belt':
      "A ring round the central body, all orbiting the same way. Its reach stays 100 inside the arena's nearer edges and outside the biggest central body's slingshot ring; an arena with no room for one gets a shower. A ship whose start position the belt would cover starts just inside or outside it instead.",
    'asteroids.layouts.belt.weight': 'How often "random" picks the belt, against the other layouts\' weights.',
    'asteroids.layouts.belt.radius':
      "Distance of the ring's middle from the central body's centre: a [min, max] range rolled per match.",
    'asteroids.layouts.belt.width': 'How wide the ring is.',
    'asteroids.layouts.belt.orbitalFraction':
      "Each rock's speed as a share of a circular orbit's there: [min, max]. Under 1 drifts inward, over 1 outward.",
    'asteroids.layouts.shower':
      'Rocks crossing the arena, all heading roughly the same way until the central body bends their course (the slower they are, the more). Rocks wrap round the edges like everything else; once one has, it shrinks away where no player can see it and a new one grows in at the upwind edge, out of sight where it can; shot rocks come back there too, following respawn and respawnDelay.',
    'asteroids.layouts.shower.weight': 'How often "random" picks the shower, against the other layouts\' weights.',
    'asteroids.layouts.shower.speed': 'How fast the rocks fly: a [min, max] range.',
    'asteroids.layouts.shower.spread':
      "How far, in degrees, each rock's course may stray from the shower's heading, either way.",

    variety:
      'Every match rolls a new look from its seed (online, both players get the same one): a central body type, its size and gravity, the asteroid colours and the sky. For the same kind, size and pull every match, leave one type in centralBodyTypes (or give the others weight 0) and set centralBodyRadiusMultiplier to [1, 1]; give that type one name and one palette for the same look too.',
    'variety.centralBodyRadiusMultiplier': "The central body's radius multiplier: a [min, max] range.",
    'variety.massExponent':
      "mass = centralBody.mass x radius multiplier ^ massExponent x the type's densityMultiplier. 3 keeps the same density at every size, so bigger bodies pull harder.",
    'variety.nebulaPalettes':
      "How many of render.nebulaPalettes each match's sky mixes, picked at random: up to 3, as a sky has three parts to colour (0 = 3 neighbours in the list).",
    'variety.centralBodyTypes': 'The kinds of central body a match can roll. One is picked per match by weight.',
    'variety.centralBodyTypes[].type': "The type's name (and its look, when it has no look of its own).",
    'variety.centralBodyTypes[].kind':
      'planet (the default), star or blackHole. Stars fire centralBody.solarFlares, black holes centralBody.ionJets, and both are drawn their own way.',
    'variety.centralBodyTypes[].densityMultiplier':
      'Multiplies the mass (and so the density) at the same size: a denser body pulls harder without being bigger (default 1). The computer pilot keeps further from it too.',
    'variety.centralBodyTypes[].look':
      "Which texture generator draws a planet: terran, water, ice, magma or gas (default: the type's name).",
    'variety.centralBodyTypes[].weight': "How often this type comes up, against the others' weights (default 1).",
    'variety.centralBodyTypes[].names': "Names to pick from, for the jokes ({body}) (default: the type's name).",
    'variety.centralBodyTypes[].palettes':
      "Colour sets, one picked per match: [low, mid, high, accent] for a planet, and for a gas giant three more: [great spot, warm belts, cool belts] (default: a red spot, and belts of high and low), [deep, mid, bright, sunspot] for a star, and a black hole's accretion disc [hot, warm, cool, photon ring] (default: greys).",
    'variety.centralBodyTypes[].atmosphereColors':
      'Glow colours (#hex): the one at the same position as the picked palette is used (wrapping round; default white).',
    'variety.centralBodyTypes[].cloudColor': 'Cloud colour (#hex, default white).',
    'variety.centralBodyTypes[].clouds': 'How cloudy, 0 to 1 (default 0.75).',
    'variety.centralBodyTypes[].land': 'Shifts the coastline of terran and water planets: higher is more land.',
    'variety.centralBodyTypes[].iceCaps':
      'Where polar ice starts on terran and water planets, as the sine of the latitude (1 = none).',
    'variety.centralBodyTypes[].glow': "How brightly a magma planet's lava glows.",
    'variety.centralBodyTypes[].rings':
      'How likely a planet is to have rings, 0 to 1 (default 0; looks only: ships and shots pass over them).',
    'variety.centralBodyTypes[].rotationSpeed': 'How fast it spins, degrees per second (default 6; looks only).',
    'variety.centralBodyTypes[].asteroidColors': 'Rock colours to pick one from per match (#hex, default grey).',

    powerUps:
      'Something to fight over: every so often one power-up drifts in on an orbit close to the central body, about as far from one ship as from the other, and the first ship to touch it has it.',
    'powerUps.enabled': 'false turns them off.',
    'powerUps.firstInterval': 'Seconds from the start of a duel until the first one starts to arrive: [min, max].',
    'powerUps.interval':
      'Seconds from when the last one was taken or left until the next starts to arrive: [min, max].',
    'powerUps.arrivalSeconds': 'Seconds it takes to arrive. Everyone can see it, and nobody can take it yet.',
    'powerUps.lifetime': 'Seconds it then stays before it is gone.',
    'powerUps.radius': 'Its size: a ship takes it by touching it.',
    'powerUps.orbitRadii':
      "How far from the central body's centre it orbits, in central-body radii: [min, max]. The nearer, the more dangerous to fetch.",
    'powerUps.orbitSpeedMultiplier':
      'How fast it circles, next to anything else in orbit there: 1 is as fast as gravity asks, 0.5 half as fast. The slower, the easier to catch.',
    'powerUps.pullRange':
      'How near a ship has to come, from hull to power-up, for the power-up to move toward it. If both ships are that near, it goes to the nearer. 0: it never does.',
    'powerUps.pullSpeed':
      'How fast it then moves toward the ship: this much as they touch, less the further off, down to nothing at pullRange.',
    'powerUps.kinds': 'The kinds of power-up. One is picked at random each time.',
    'powerUps.kinds[].name': 'Shown under the energy bar of a ship it is still working for.',
    'powerUps.kinds[].weight': 'How often it comes up, next to the others. 0: never.',
    'powerUps.kinds[].color': 'Its colour (#hex).',
    'powerUps.kinds[].crewShare':
      "Crew it gives, as a share of the ship's full crew: 0.25 = a quarter (at least 1, and never past crewMax).",
    'powerUps.kinds[].energyShare': 'Energy it gives, as a share of a full battery: 1 fills it.',
    'powerUps.kinds[].shieldSeconds': 'Seconds of shield it gives, which stops all damage.',
    'powerUps.kinds[].seconds': 'How long the multipliers last.',
    'powerUps.kinds[].regenMultiplier': 'Meanwhile the battery fills this many times as fast.',
    'powerUps.kinds[].thrustMultiplier': "Meanwhile multiplies the ship's thrust.",
    'powerUps.kinds[].maxSpeedMultiplier': 'Meanwhile multiplies its top speed (under thrust).',
    'powerUps.kinds[].turnMultiplier': 'Meanwhile multiplies its turn rate.',
    'powerUps.kinds[].damageMultiplier': 'Meanwhile multiplies the damage of its shots and beams (not of its drones).',

    hazardMultipliers:
      "The Hazards switch among the options of a duel or a melee on the menu (online, both players share one): each level's multiplier m on the arena's hazards for a match. Stars' and black holes' weights (variety.centralBodyTypes) and the asteroid count are multiplied by m; solar flares and ion jets come m times as often (their calm spell shrinks or grows to fit; the warning and the flare or jets themselves last as long as ever); a planet has m times as many defense platforms on average, and m times as many planets have a minefield; asteroids.respawnDelay is divided by m; and how far variety.centralBodyRadiusMultiplier reaches past 1x is multiplied by the square root of m (gravity grows with the cube of the size). At 1 a match is the config as written.",
    'hazardMultipliers.low': 'The multiplier for low hazards.',
    'hazardMultipliers.normal': 'The multiplier for normal hazards (1: the config as written).',
    'hazardMultipliers.high': 'The multiplier for high hazards.',
    customHazards:
      'What the words mean when each hazard is picked on its own (Custom, among the options of a duel or a melee on the menu). Whatever is left at Any, Maybe or Normal is as the rest of this file has it.',
    'customHazards.asteroidMultipliers':
      'How many times as many asteroids there are, which also come back that many times as fast.',
    'customHazards.asteroidMultipliers.few': 'For Few.',
    'customHazards.asteroidMultipliers.many': 'For Many.',
    'customHazards.asteroidMultipliers.packed': 'For Packed.',
    'customHazards.flareMultipliers': 'How many times as often solar flares and ion jets come.',
    'customHazards.flareMultipliers.rare': 'For Rare.',
    'customHazards.flareMultipliers.often': 'For Often.',
    'customHazards.powerUpMultiplier': 'How many times as soon the next power-up comes, for Many.',
    arenaRules:
      'The special rules behind Rules, among the options of a duel or a melee on the menu. The one that is picked goes for every ship. "Surprise me" draws one of them for each fight.',
    'arenaRules[].id': 'What saved choices and online games call it. "surprise" is taken.',
    'arenaRules[].name': 'What it is called.',
    'arenaRules[].text': 'What it does, in a few words.',
    'arenaRules[].multiply': 'What the stats of every ship are multiplied by.',
    'arenaRules[].multiply.*': 'Multiplies this stat.',

    collisions: 'Bumps between ships, asteroids and drones.',
    'collisions.restitution': 'How bouncy: 0 = dead stop, 1 = no speed lost.',
    'collisions.damagePerSpeed':
      'Ship against ship: crew lost = closing speed (how fast the two come together, along the line between their centres) x this, at least 1.',
    'collisions.minDamageSpeed': 'Nothing is hurt when the closing speed is under this.',
    'collisions.asteroidDamagePerImpulse':
      'Ship against asteroid: crew lost (and rock hit points lost) = closing speed x reduced mass x this, where reduced mass = shipMass x rockMass / (shipMass + rockMass), so light ships and small rocks hurt less. Rounded, so a knock worth under half a crew does nothing.',

    jokes:
      'A joke told in the highlights of a fight about a ship that flew itself to death into the central body, a singularity or an asteroid. One line is picked at random per crashed ship; {ship}, {body} and {speed} are filled in.',
    'jokes.topSpeedFraction':
      "Only a crash at this share of the ship's own top speed (maxSpeed) or faster gets a joke, counting only the speed straight into what it hit: 0.5 = half.",
    'jokes.centralBody':
      'Lines for crashing into the central body, or into a singularity: {body} is then "the singularity".',
    'jokes.asteroid': 'Lines for crashing into an asteroid.',

    highlights:
      'The best moments of a fight, played again before its result: crashes that get a joke, kills from far away, ships that took each other out, one that destroyed several enemies, one that never got to hit back, a narrow win, and the last blow.',
    'highlights.most': 'How many moments are played at most. 0 = none, for everyone.',
    'highlights.secondsBefore': 'How many seconds before a ship is lost each one starts.',
    'highlights.secondsAfter': 'How many seconds after it each one ends. Its line is up for that long.',
    'highlights.tradeSeconds':
      'Two ships that destroyed each other no more than this many seconds apart are a double loss.',
    'highlights.streak': 'How many enemies a ship has to destroy for the last of them to be a highlight.',
    'highlights.closeCrewShare':
      'A win by a last ship with this share of its crew left, or less, is a narrow one: 0.15 = 15%.',
    'highlights.snipeDistance':
      'A ship destroyed by an enemy this far away, or further, in arena units, is a long shot.',
    'highlights.mismatch':
      'When a loss is one-sided: the ship took much from its enemies and gave next to nothing back.',
    'highlights.mismatch.takenShare':
      'How much of its full crew the ship has to have lost to enemies at least: 0.8 = 80%.',
    'highlights.mismatch.dealtShare': 'How much of that it may have cost its enemies at most: 0.1 = 10%.',
    'highlights.lines':
      'What is said of each kind of moment. One line is picked at random. (Crashes have those of `jokes`.)',
    'highlights.lines.trade': 'Lines for two ships that took each other out: {ship} and {other}.',
    'highlights.lines.streak': 'Lines for a ship that destroyed several enemies: {ship} and {count}.',
    'highlights.lines.close': 'Lines for a narrow win: {ship} won with {crew} crew left.',
    'highlights.lines.snipe': 'Lines for a long shot: {killer} destroyed {ship} from {distance} km away.',
    'highlights.lines.mismatch':
      'Lines for a one-sided loss: {ship} lost {taken} crew to its enemies, {killer} struck the last blow, and it cost them {dealt}.',
    'highlights.lines.final': 'Lines for the last blow of a fight: {ship} was lost to it.',

    combat: 'Rules every ship fights by.',
    'combat.ownShotsHurt':
      "Whether a ship's own shots can hit it (once they are projectileArmTime old). A blast that hurts its owner (explode.hurtsOwner) does so either way.",
    'combat.projectileArmTime':
      "Seconds before a shot can hit the ship that fired it. A bomb's proximity trigger arms after this too, and mines after twice this.",
    'combat.repeatsPerSecond':
      'The most times a second a ship can use its primary ability, held down or tapped, the same for every ship. Energy is the only other limit: there are no per-ability cooldowns.',
    'combat.secondaryRepeatsPerSecond':
      'The same for the secondary ability. Keep it low: a press that lasts longer than one turn of it uses the ability twice. A transformation flips once per press, at up to repeatsPerSecond.',
    'combat.heldRestartSeconds':
      "An ability that works while its key is held (tractor beam, stasis web, held beam, light wall) cuts out when the battery is empty. With the key still down, it comes back once the battery holds this many seconds of its drain, or is full. Pressing the key again brings it back at once, for as long as the energy lasts. The ship's other ability uses the same battery, so holding a gun down too can keep it from ever charging that far. At 0 it flickers on every bit of regen.",

    match: 'How a match starts and ends.',
    'match.startPositions':
      'Where each player starts: one { x, y, angle } per player. With more players than places, two start in the same one.',
    'match.startPositions[].x': 'Start position, across.',
    'match.startPositions[].y': 'Start position, up.',
    'match.startPositions[].angle': 'Which way the ship faces at the start, in degrees (0 = right, counter-clockwise).',
    'match.teamStartPositions':
      'Where the players start in a melee of two teams: each team has a side of the central body.',
    'match.teamStartPositions.blue': "The blue team's places, one per player, as in startPositions.",
    'match.teamStartPositions.blue[].x': 'Start position, across.',
    'match.teamStartPositions.blue[].y': 'Start position, up.',
    'match.teamStartPositions.blue[].angle':
      'Which way the ship faces at the start, in degrees (0 = right, counter-clockwise).',
    'match.teamStartPositions.orange': "The orange team's places, one per player, as in startPositions.",
    'match.teamStartPositions.orange[].x': 'Start position, across.',
    'match.teamStartPositions.orange[].y': 'Start position, up.',
    'match.teamStartPositions.orange[].angle':
      'Which way the ship faces at the start, in degrees (0 = right, counter-clockwise).',
    'match.startOrbiting':
      'Ships start on a circular orbit round the central body (counter-clockwise), so nobody falls straight in.',
    'match.endDelay': 'Seconds the match keeps running after the loss that decides it, before the result shows.',
    'match.replaySeconds':
      'How long before that loss "Watch replay" on the result screen starts, in seconds. Its timeline goes back to the rest of the fight.',
    'match.gate':
      "How a player's next ship comes into a fight that goes on, when each player brings several: a gate opens somewhere clear, away from the other ships, and the ship shoots out of it towards the nearest enemy in sight.",
    'match.gate.waitSeconds': 'Seconds from losing a ship until the next one comes.',
    'match.gate.openSeconds': 'How many of those the gate is open for everyone to see before the ship comes through.',
    'match.gate.topSpeedFraction':
      'How fast the ship comes out of the gate, as a share of its own top speed (maxSpeed): 0.5 = half.',
    'match.gate.guardSeconds': "Seconds the new ship can't be hurt, unless it uses an ability first.",

    ai: 'The computer pilot.',
    'ai.aimErrorDegrees': 'How far off its aim wanders, re-rolled every reactionTime seconds.',
    'ai.reactionTime': 'Seconds between its decisions: how often it re-plans and re-rolls its aim error.',
    'ai.centralBodySafetyMargin':
      "How much room beyond the central body's surface it wants, multiplied by its type's densityMultiplier, so it keeps further from a star or black hole that pulls harder.",
    'ai.lookAheadTime':
      'How many seconds ahead it looks for a crash into the central body if it flew straight on. It looks for gravity pulling it in as well, further ahead for ships that turn slowly; that is not a setting.',
    'ai.superweaponCharge': 'How full the battery must be (0 to 1) before it fires a beam that drains the battery.',
    'ai.minimumAimToleranceDegrees':
      'How far off its aim is always allowed to be when it fires, per kind of weapon. A big or close target already allows more, and homing shots, all-round bursts and sweeping beams have their own rules. Raise a number and it fires more loosely at small or distant targets; lower it and it holds fire until it is lined up.',
    'ai.minimumAimToleranceDegrees.shot': 'A plain shot, before any spread is added.',
    'ai.minimumAimToleranceDegrees.chargedShot': 'Letting go of a held charge.',
    'ai.minimumAimToleranceDegrees.beam': 'A straight beam.',
    'ai.minimumAimToleranceDegrees.burn': 'A held close-range burn.',
    'ai.minimumAimToleranceDegrees.dive': 'A damaging blink.',
    'ai.skillLevels':
      'The Skill switch on the menu, one for each computer player: what Easy and Hard do to the settings above. Normal is those settings as they are.',
    'ai.skillLevels.easy': 'The easy pilot: it thinks less often, aims worse and spares its energy.',
    'ai.skillLevels.hard': 'The hard pilot: it thinks more often, aims better and leads its target exactly.',
    ...skillLevel('easy'),
    ...skillLevel('hard'),

    render: 'How the arena is drawn: camera, sky, glow and effects. Looks only, but for `camera`.',
    'render.cameraFov': "The camera's field of view, in degrees (smaller is flatter, more like a map).",
    'render.starCount': 'Background stars.',
    'render.playerColors':
      "Each player's colour (#hex): their ring, their panel, their name, the lights of their drones, the exhaust of homing shots that have one, and the ring round shots with the look `mine`.",
    'render.teamColors':
      "The colours of the players in a melee of two teams, used wherever playerColors are in other fights. The orange team's rings are diamonds, too.",
    'render.teamColors.blue': "The blue team's colours, one per player.",
    'render.teamColors.orange': "The orange team's colours, one per player.",
    'render.rebelColor': "The colour of the rebels who join in the campaign's last battle.",
    'render.showPlayerRings':
      "The coloured ring under each ship that shows whose it is. In a campaign battle that you fly, your own ship has a bright one besides, and the others' are dimmed.",
    'render.startHighlightSeconds':
      "At the start of each duel the player ring starts wide and closes in onto the ship, trailing fading copies of itself, so players can find their ships: how many seconds that takes (0 turns it off). Only ships that people fly have it, not the computer's. In a campaign battle it plays during the countdown. Needs showPlayerRings.",
    'render.camera':
      'How the camera follows the fight. In a meteor shower, rocks that have crossed the arena leave where no camera sees them, so this can change those fights.',
    'render.camera.minViewHeight': 'The camera never zooms in closer than this much arena showing, top to bottom.',
    'render.camera.maxViewHeight':
      "With more than two ships in a fight, a player's camera never zooms out further than this much arena showing, top to bottom: it then stays with their own ship, and arrows point to the others.",
    'render.camera.margin': 'Room kept round the ships at the edge of the view.',
    'render.camera.followSpeed': 'How quickly the camera catches up with the ships (higher is snappier).',
    'render.camera.swingSpeed':
      'How fast the camera may move past the ships when they are suddenly to another side of one another, such as across the edge of the arena, in arena units a second. Lower is calmer.',
    'render.camera.zoomSpeed':
      'How fast the camera may zoom, in or out: at 0.25 the view grows by about a quarter in a second. It zooms out faster only when a ship would be lost from view.',
    'render.bloom': 'The glow round bright things.',
    'render.bloom.strength': 'How strong the glow is (0 = none).',
    'render.bloom.radius': 'How far the glow spreads.',
    'render.bloom.threshold': 'How bright something must be to glow (0 to 1).',
    'render.quality':
      'How the arena is drawn on desktops and laptops (high) and on phones and tablets (low), whose GPUs are much slower. Each player can pick either on the Settings page, whatever the device.',
    'render.quality.high': 'Settings for desktops and laptops.',
    'render.quality.low': 'Settings for phones and tablets (touch screens).',
    ...quality('high'),
    ...quality('low'),
    'render.batterySaver':
      'How the arena is drawn for a player who picks Save battery as the Detail on the Settings page, on top of render.quality.low.',
    'render.batterySaver.maxFramesPerSecond':
      'The most pictures drawn a second, or up to a tenth more if that suits the screen. The fight itself, and the keys, go as fast as ever.',
    'render.batterySaver.maxPixelRatio': 'The most screen pixels drawn per page pixel, if render.quality allows more.',
    'render.galaxyCount': 'Galaxies in the sky.',
    'render.distantGalaxyCount': 'Small, faint, far-off galaxies in the sky.',
    'render.nebulaPalettes':
      'Colour sets for the nebula clouds, each [darkest .. brightest] (#hex). variety.nebulaPalettes of them are picked per match: the first colours the main nebula, the second the gas nearest its stars, the third a fainter cloud across the sky.',
    'render.explosion': 'How a ship explodes.',
    'render.explosion.maxPieces': 'The biggest parts of the ship that fly off.',
    'render.explosion.extraShards': 'Extra jagged hull fragments.',
    'render.explosion.debrisSpeed':
      "Outward speed of the pieces, a [min, max] range, added to the ship's own velocity.",
    'render.explosion.debrisSpin': 'How fast the pieces tumble, a [min, max] range in radians per second.',
    'render.explosion.debrisLife': 'Seconds before a piece burns out, a [min, max] range.',
    'render.explosion.fireballPuffs': 'Puffs of flame in the fireball.',
    'render.explosion.secondaryBlasts': 'Smaller blasts that follow the first one.',
    'render.explosion.sparks': 'Sparks thrown out.',
    'render.explosion.smoke': 'Whether burning pieces trail smoke.',
  },
};
