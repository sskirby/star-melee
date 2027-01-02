// What each field of config/sound.json is for (see game.ts for how these are used).
// The recipes under "sounds" are free-form and described in the README's Sound section.

import type { FileDocs } from './index.ts';

export const SOUND_DOCS: FileDocs = {
  about:
    'Sound effects, synthesized live with Web Audio (only the music is recorded). Preview every sound and the music on the sound board (the link above this file in the editor, or tools/sound-board.html). Browsers only allow audio after a key press or click, so the game is silent until then.',
  fields: {
    enabled: 'false turns all sound off.',
    masterVolume: "Overall volume, 0 to 1, with the player's own volume slider all the way up.",
    menuVolume: 'The computer demo behind the menu plays at this share of masterVolume.',
    stereoWidth: 'How far a sound pans toward the side of the screen it comes from, 0 (centred) to 1.',
    master: 'Shapes everything that plays.',
    'master.lowpass': 'Cuts frequencies above this (Hz) to tame harsh highs (0 = off).',
    'master.bassBoost': 'Boost, in dB, below 200 Hz for body (0 = off).',
    'master.compressor': 'Keeps stacked explosions from clipping.',
    'master.reverb': 'Gives every sound a tail in a big, dark space (false turns it off).',
    'master.reverb.seconds': 'How long the tail lasts.',
    'master.reverb.damping': 'How dark the tail is: frequencies above this (Hz) fade faster.',
    'master.reverb.send': 'How much of each sound goes into the reverb, 0 to 1, unless its recipe says otherwise.',
    'master.reverb.volume': 'How loud the reverb is.',
    music:
      'The music, for players who have it on (the Settings page). Each piece is downloaded when it is first heard.',
    'music.volume': 'How loud the music is next to everything else, 0 to 1.',
    'music.menu':
      'Plays on the menu: anthem, voyage or stations, the address of a sound file of your own (https://..., on a site that lets other pages read it), or false for none.',
    'music.map': "Plays on the campaign's map and between the fights of a gauntlet. See music.menu.",
    'music.fight': 'Plays in a fight, until it is decided. See music.menu.',
    bumpMaxVolumeSpeed:
      'A collision at this closing speed or faster plays the bump at full volume; slower ones are quieter.',
    hitMaxVolumeDamage: 'A shot doing this much damage plays its hit at full volume.',
    hitMinVolume: 'The volume of a hit that does no damage (0 to 1); hits in between scale up to full.',
    vary: "Each play picks a factor within ± these fractions, so rapid fire doesn't sound robotic. The default for every one-shot; a recipe's own vary replaces it, and false turns it off.",
    'vary.pitch': 'How far the pitch may vary, as a fraction.',
    'vary.filter': 'How far the filter cutoffs may vary, as a fraction.',
    'vary.volume': 'How far the volume may vary, as a fraction.',
    events:
      'Which sound (a name from sounds, or false for silence) plays when something happens. ' +
      'ability.<type> plays when a ship uses an ability, or ability.projectile.<look> for a kind of shot (ability.projectile.missile); a ship\'s ability can override it with "sound". ' +
      'Abilities whose noise comes later than the key press are covered by world events instead (beams use the beam event, charge-ups the charge event, teleport drives the spool event). ' +
      'Being struck: hit (crew lost), deflect (a shield or invulnerability took it) and impact (a shot hitting a rock, a drone or another shot) can each be split by weapon, and the most specific one listed plays: hit.<look> for a kind of shot (hit.claw), hit.beam, hit.blast (explosions) or hit.flak (flak clouds), then hit.kinetic for shots with mass or hit.energy for massless ones, then plain hit. ' +
      "Other world events: beam, charge, teleport, cloak, decloak, spool, over (a match won, or a finished one nobody at this screen flew in; over.loss when everyone at this screen lost, over.draw when nobody won and over.duel for each fight won in a gauntlet but the last play that instead if listed), refused (an ability pressed without the energy for it; only the ships flown from this screen), shieldDown (a shield ran out), lowCrew (crew fell below a quarter; only the ships flown from this screen), phase (a shot passing through a mirage field), drain, tether and snap (a grapple hooks and lets go), ram, well and collapse (a gravity well opens and closes), flak (a flak shell bursts into its cloud), explosion (or by what blew up: explosion.ship, explosion.drone, explosion.mine, explosion.shot (burnt up by a flare or a jet), explosion.blast, explosion.asteroid), bump for collisions, unlock for the blip when sound turns on, joined for someone joining your online room, hazard.flare.warning, hazard.flare.firing, hazard.jets.warning, hazard.jets.firing, gate.opening (a gate starts to open for a player's next ship), gate.arrived (the ship shoots out of it), built (the ark has built a ship, in a campaign), moved (the ark has moved on the map), turnEnded (a turn of the campaign), bought (at a market), questDone (a quest is finished) and upgraded (an improvement, a part of the ark or a gauntlet's upgrade is taken), and more. " +
      "Held states play as loops while they last: thrust while a ship's engine burns (silent while cloaked), tractor while a tractor beam or stasis web is held, channelBeam while a held beam burns, and lightWall while a light wall is laid.",
    'events.*':
      'The sound (a name from sounds, or false for silence) for this event. See events for how the names work.',
    sounds:
      "The recipes, by name: layers of oscillators or noise with filters, envelopes and effects. Every field is in the README's Sound section.",
  },
};
