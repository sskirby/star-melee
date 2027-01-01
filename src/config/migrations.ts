// Keeps players' saved config tweaks working when the config file format changes.
//
// Saved and exported tweaks are stamped with CONFIG_VERSION. When the game loads
// tweaks from an older version, it runs every migration newer than that, in
// order, then saves the result with the current version. A tweak a migration
// can't carry over is dropped and the player sees a warning saying which.
//
// When you rename, move or remove a config field (or a file), add one entry to
// the END of MIGRATIONS. That bumps CONFIG_VERSION by itself. Never edit or
// reorder an entry once it has shipped: someone's browser may still need it.
//
//   {
//     note: 'planet.colours is now planet.colors',
//     run: (m) => {
//       m.rename('config/game.json', 'planet.colours', 'planet.colors');
//       m.move('config/game.json', 'ai', 'config/ai.json', '');           // a whole section to its own file
//       m.transform('config/ships/*.json', 'turnRate', (deg) => deg / 2);  // units changed
//       m.drop('config/ships/*.json', 'energy.overcharge', 'overcharge was removed');
//       m.renameFile('config/ships/old_id.json', 'config/ships/new_id.json');
//     },
//   },
//
// Field paths are dotted ('energy.max'); '' is the whole file. File paths may use
// one '*' ('config/ships/*.json'). Steps that find nothing to change do nothing.

import { diffPatch, sameJson } from './merge-patch.ts';
import type { Json, TweakFiles } from './types.ts';
import type { PlayerKeys } from './types.ts';
import { checkKeys, checkPlayer, GAME_KEYS, type OwnKeys } from './key-names.ts';
import { fromParts } from './old-ark-parts.ts';
import { isObject } from '../maths/util.ts';

/** The recipe config/sound.json had as "flame" until it was removed. */
const FLAME_SOUND = {
  layers: [
    {
      wave: 'brown',
      duration: 0.25,
      attack: 0.02,
      volume: 0.0272,
      drive: 0.6,
      filter: { type: 'lowpass', freq: [900, 250] },
    },
    {
      wave: 'noise',
      duration: 0.01,
      volume: 0.0111,
      filter: { type: 'highpass', freq: 3000 },
      repeat: { count: 5, every: 0.035, jitter: 0.7, decay: 0.8, detune: 800 },
    },
  ],
  reverb: 0.15,
  minInterval: 0.05,
};

/** The recipe config/sound.json had as "status" until each status effect got one of its own. */
const STATUS_SOUND = {
  layers: [
    {
      wave: 'sawtooth',
      freq: [400, 60],
      duration: 0.4,
      volume: 0.112,
      ring: { freq: [40, 8], mix: 0.9 },
      filter: { type: 'lowpass', freq: [3000, 300] },
    },
  ],
  reverb: 0.2,
  minInterval: 0.15,
};

/** Whether a ship's tweak sets any ability's `sound` to this one, however deep the ability is. */
const namesSound = (v: unknown, name: string): boolean =>
  typeof v === 'object' &&
  v !== null &&
  Object.entries(v).some(([key, x]) => (key === 'sound' && x === name) || namesSound(x, name));

/** The ships there were when a tweaked ship list became the ships added to it and removed from it. */
const SHIPS_THEN = [
  'iron_swarm',
  'chrome_raider',
  'grid_lightjet',
  'mire_leech',
  'veiled_crescent',
  'kharr_raptor',
  'variable_kestrel',
  'concord_explorer',
  'starwing_brawler',
  'psion_arbiter',
  'formic_breaker',
  'talon_interceptor',
  'teardrop_probe',
  'shard_lattice',
  'paradox_box',
  'golden_improbability',
  'red_marlin',
  'torch_corvette',
  'fold_navigator',
  'singularity_frigate',
  'ravager_hulk',
  'scrap_krusha',
  'dawnstar_battleship',
  'dominion_wedge',
  'umbral_weaver',
  'wraithsong_corsair',
  'bastion_carrier',
  'tomb_scythe',
  'hex_bloom',
  'polite_disagreement',
  'stasis_warden',
  'ragnarok_ark',
  'nova_ascendant',
  'basilica_dreadnought',
  'hive_kraken',
  'zealot_lantern',
];
/** Those of them that came together, a few hours after the first tweaks could be saved. */
const THIRD_WAVE = [
  'grid_lightjet',
  'variable_kestrel',
  'psion_arbiter',
  'formic_breaker',
  'teardrop_probe',
  'golden_improbability',
  'red_marlin',
  'ravager_hulk',
  'hex_bloom',
  'polite_disagreement',
  'ragnarok_ark',
  'nova_ascendant',
];

/** What moved out of the config to the player's own settings (`Settings`, src/settings/settings.ts). */
export interface MovedSettings {
  shipGauges?: boolean;
  gravityRings?: boolean;
  wayOut?: boolean;
  jokes?: boolean;
  keyLayout?: 'custom';
  customKeys?: OwnKeys;
}
type MovedSwitch = 'shipGauges' | 'gravityRings' | 'wayOut' | 'jokes';

/** One config format change, as in the example above. */
export interface Migration {
  note: string;
  run(m: Migrator): void;
}

export const MIGRATIONS: Migration[] = [
  // Version 1 is the format the editor shipped with. Add migrations below this line.
  {
    note: "roasts.minSpeed (an absolute speed) is replaced by roasts.topSpeedFraction (a share of each ship's top speed)",
    run: (m) => {
      m.drop(
        'config/game.json',
        'roasts.minSpeed',
        "the jokes about crashes now go by a share of each ship's top speed: set jokes.topSpeedFraction instead",
      );
    },
  },
  {
    note: 'abilities no longer have a cooldown: holding a key repeats at one shared rate, and energy is the limit',
    run: (m) => {
      for (const slot of ['primary', 'secondary']) {
        m.drop(
          'config/ships/*.json',
          `${slot}.cooldown`,
          'abilities have no cooldowns any more: energy cost and regeneration limit them',
        );
      }
    },
  },
  {
    note: "asteroids.count is now a [min, max] range rolled every match, and replaces variety.asteroidCount; asteroids are laid out as a belt or a shower, so the scattered layout's asteroids.orbitalFraction is gone",
    run: (m) => {
      m.transform('config/game.json', 'asteroids.count', (n) => (typeof n === 'number' ? [n, n] : n));
      // A deleted variety.asteroidCount (null in a merge patch) must not become a deleted asteroids.count.
      m.transform('config/game.json', 'variety', (v) => {
        if (isObj(v) && v.asteroidCount === null) delete v.asteroidCount;
        return v;
      });
      m.rename('config/game.json', 'variety.asteroidCount', 'asteroids.count');
      m.drop(
        'config/game.json',
        'asteroids.orbitalFraction',
        'asteroids are now laid out as a belt or a shower: set asteroids.layouts.belt.orbitalFraction instead',
      );
    },
  },
  {
    note: 'the planet is now the central body (it can be a sun or a black hole too): planet is centralBody, and fields named after it follow',
    run: (m) => {
      const game = 'config/game.json';
      m.rename(game, 'planet', 'centralBody');
      // A tweaked list replaces the whole list, so it lacks the new stars and black holes: say so.
      m.transform(game, 'variety.planetTypes', (v) => {
        m.warn(
          'Your tweaked list of planet types (now variety.centralBodyTypes) replaces the whole list, so your matches have no stars or black holes: add types with "kind": "star" or "blackHole" to it, or remove that tweak, to get them',
        );
        return v;
      });
      m.rename(game, 'variety.planetSize', 'variety.centralBodySize');
      m.rename(game, 'variety.planetTypes', 'variety.centralBodyTypes');
      m.rename(game, 'ai.planetSafetyMargin', 'ai.centralBodySafetyMargin');
      m.rename(game, 'asteroids.spawnMinDistanceFromPlanet', 'asteroids.spawnMinDistanceFromCentralBody');
      m.rename(game, 'roasts.planet', 'roasts.centralBody');
      // The roast lines' {planet} placeholder is now {body}.
      const lines = (v: Json): Json =>
        Array.isArray(v) ? v.map((l) => (typeof l === 'string' ? l.replaceAll('{planet}', '{body}') : l)) : v;
      m.transform(game, 'roasts.centralBody', lines);
      m.transform(game, 'roasts.asteroid', lines);
    },
  },
  {
    note: 'the "_doc" notes are gone from the config files (the editor describes every field itself), and so is combat.respawnInvulnerability, which did nothing',
    run: (m) => {
      const why = 'the config files no longer carry "_doc" notes: the editor describes every field itself';
      for (const file of [
        'config/game.json',
        'config/controls.json',
        'config/sound.json',
        'config/net.json',
        'config/teams.json',
        'config/ships/index.json',
      ])
        m.drop(file, '_doc', why);
      for (const section of [
        'centralBody',
        'centralBody.slingshot',
        'centralBody.solarFlares',
        'centralBody.ionJets',
        'asteroids',
        'asteroids.layouts',
        'variety',
        'collisions',
        'roasts',
        'ai',
        'render.quality',
        'hazardLevels',
      ]) {
        m.drop('config/game.json', `${section}._doc`, why);
      }
      m.drop('config/game.json', 'combat.respawnInvulnerability', 'it never did anything');
    },
  },
  {
    note: "the central body's looks (name, colours, kind...) and asteroids.color live only in variety.centralBodyTypes, a type's density is now densityMultiplier variety.centralBodySize is centralBodyRadiusMultiplier, centralBody.slingshot.radius is radiusMultiplier and hazardLevels is hazardMultipliers, and variety can no longer be switched off: one type at a size of [1, 1] gives the same body every match",
    run: (m) => {
      const game = 'config/game.json';
      // What these fields shipped as, for a player who switched variety off and left some of them alone.
      const shipped: Record<string, Json> = {
        name: 'Kirby Prime',
        colors: ['#2b6fb3', '#3f8f5a', '#c9b27a', '#e8e8f0'],
        atmosphereColor: '#6ab8ff',
        clouds: 0.75,
        rotationSpeed: 6,
        look: 'terran',
        kind: 'planet',
        asteroidColor: '#8a8178',
      };
      const looks = ['name', 'colors', 'atmosphereColor', 'clouds', 'rotationSpeed', 'seed', 'look', 'kind'];
      for (const path of m.paths(game)) {
        const patch = m.files[path];
        // Switched off, or no types left (a deleted variety or an emptied list): both gave the fixed body.
        const variety = getAt(patch, ['variety']),
          types = getAt(patch, ['variety', 'centralBodyTypes']);
        const off =
          getAt(patch, ['variety', 'enabled']) === false ||
          variety === null ||
          types === null ||
          (Array.isArray(types) && !types.length);
        takeAt(patch, ['variety', 'enabled']);
        if (off) {
          if (Array.isArray(types) && types.length)
            m.warn(
              'Your tweaked variety.centralBodyTypes list was replaced by your fixed central body, since variety was switched off',
            );
          const size = getAt(patch, ['variety', 'centralBodySize']);
          if (size !== undefined && size !== null)
            m.warn(
              'Your tweaked variety.centralBodySize (now variety.centralBodyRadiusMultiplier) was set to [1, 1], since variety was switched off',
            );
          // Keep their one fixed body: it becomes the only type, at size 1.
          const mine = (key: string, at = ['centralBody', key]): Json => getAt(patch, at) ?? shipped[key];
          const look = mine('look') as string;
          putAt(
            patch,
            ['variety', 'centralBodyTypes'],
            [
              {
                type: look,
                kind: mine('kind'),
                names: [mine('name')],
                palettes: [mine('colors')],
                atmosphereColors: [mine('atmosphereColor')],
                clouds: mine('clouds'),
                rotationSpeed: mine('rotationSpeed'),
                asteroidColors: [mine('asteroidColor', ['asteroids', 'color'])],
              },
            ],
          );
          putAt(patch, ['variety', 'centralBodySize'], [1, 1]);
          for (const key of looks) takeAt(patch, ['centralBody', key]);
          takeAt(patch, ['asteroids', 'color']);
          m.warn(
            'Variety can no longer be switched off. Your central body is now the only type in variety.centralBodyTypes, at a variety.centralBodyRadiusMultiplier of [1, 1], so every match still has it (its surface pattern and the sky are still rolled)',
          );
        }
        if (!Object.keys(patch as object).length) delete m.files[path];
      }
      // Both were always multipliers: their names say so now.
      m.rename(game, 'variety.centralBodySize', 'variety.centralBodyRadiusMultiplier');
      m.rename(game, 'centralBody.slingshot.radius', 'centralBody.slingshot.radiusMultiplier');
      m.rename(game, 'hazardLevels', 'hazardMultipliers');
      m.transform(game, 'variety.centralBodyTypes', (types) =>
        Array.isArray(types)
          ? types.map((t) => {
              if (!isObj(t) || !('density' in t)) return t;
              const { density, ...rest } = t;
              return { ...rest, densityMultiplier: density };
            })
          : types,
      );
      const why = "the central body's looks come from variety.centralBodyTypes now: tweak the types there instead";
      for (const key of looks) m.drop(game, `centralBody.${key}`, why);
      m.drop(game, 'asteroids.color', 'rock colours come from variety.centralBodyTypes[].asteroidColors now');
    },
  },
  {
    note: 'the sound "flame", which nothing played, is gone from config/sound.json (flame throwers play flameRoar)',
    run: (m) => {
      const file = 'config/sound.json';
      const patch = m.files[file];
      const sounds = isObj(patch) && isObj(patch.sounds) ? patch.sounds : {};
      // Tweaks can have pointed something at it: an event, a loop's start, or a ship ability's sound.
      const used =
        (isObj(patch) && isObj(patch.events) && Object.values(patch.events).includes('flame')) ||
        Object.values(sounds).some((r) => isObj(r) && r.start === 'flame') ||
        m.paths('config/ships/*.json').some((path) => namesSound(m.files[path], 'flame'));
      if (!used) {
        m.drop(file, 'sounds.flame', 'nothing played it: tweak sounds.flameRoar instead');
        return;
      }
      // A tweak that deleted the sound (or all of them) keeps it deleted.
      if (isObj(patch) && patch.sounds !== undefined && (!isObj(patch.sounds) || patch.sounds.flame === null)) return;
      // Otherwise it has to go on playing, so the tweaks take over the recipe as it was, with any changes of theirs.
      if (!isObj(m.files[file])) m.files[file] = {};
      const mine = m.files[file];
      if (!isObj(mine.sounds)) mine.sounds = {};
      mine.sounds.flame = { ...FLAME_SOUND, ...(isObj(sounds.flame) ? sounds.flame : {}) };
    },
  },
  {
    note: 'a tweaked ship list keeps the ships that were added and removed (and their order, if it was changed), not the whole list, so that new ships show up',
    run: (m) => {
      const file = 'config/ships/index.json';
      m.transform(file, 'ships', (ships) => {
        if (!Array.isArray(ships)) return ships;
        // A list with every ship but the third wave was saved before that came: nobody removed those.
        const unseen = SHIPS_THEN.every((id) => ships.includes(id) !== THIRD_WAVE.includes(id)) ? THIRD_WAVE : [];
        const shipped = SHIPS_THEN.filter((id) => !unseen.includes(id));
        const added = ships.filter((id) => !shipped.includes(id)),
          removed = shipped.filter((id) => !ships.includes(id));
        const same = sameJson([...shipped.filter((id) => ships.includes(id)), ...added], ships);
        return { ...(added.length && { added }), ...(removed.length && { removed }), ...(!same && { order: ships }) };
      });
      const list = m.files[file];
      if (isObj(list?.ships) && !Object.keys(list.ships).length) delete list.ships;
      if (isObj(list) && !Object.keys(list).length) delete m.files[file];
    },
  },
  {
    note: 'a setting the game needs that a tweak removes is put back as the game ships it, so one that was removed to turn something off says so now',
    run: (m) => {
      const off: [file: string, field: string, value: Json][] = [
        ['config/game.json', 'combat.friendlyFire', false],
        ['config/game.json', 'match.startOrbiting', false],
        ['config/game.json', 'asteroids.layouts', { belt: null, shower: null }],
        ['config/game.json', 'asteroids.layouts.shower.spread', 0],
        // No types: a plain planet.
        ['config/game.json', 'variety', { centralBodyTypes: [], centralBodyRadiusMultiplier: [1, 1] }],
        ['config/game.json', 'variety.centralBodyTypes', []],
        ['config/game.json', 'variety.centralBodyRadiusMultiplier', [1, 1]],
        ['config/game.json', 'render.showGravityRings', false],
        ...['high', 'low'].flatMap((level) =>
          ['bloom', 'multisample'].map((field): [string, string, Json] => [
            'config/game.json',
            `render.quality.${level}.${field}`,
            false,
          ]),
        ),
        ['config/sound.json', 'vary', false],
        ['config/sound.json', 'master', { reverb: false }],
        ['config/sound.json', 'master.reverb', false],
        ['config/sound.json', 'master.lowpass', 0],
        ['config/sound.json', 'master.bassBoost', 0],
      ];
      for (const [file, field, value] of off)
        if (getAt(m.files[file], split(field)) === null) putAt(m.files[file], split(field), structuredClone(value));
      const sound = m.files['config/sound.json'];
      if (isObj(sound) && (sound.events === null || sound.sounds === null)) {
        sound.enabled = false;
        m.warn(
          'Your tweak removed the sound events or the sounds, which now come back when removed: all sound is switched off instead (enabled in config/sound.json)',
        );
      }
    },
  },
  {
    note: 'team budgets, and the step that changes them, are whole numbers: online play rounded them on one side only',
    run: (m) => {
      for (const field of ['defaultBudget', 'meleeBudget', 'minBudget', 'maxBudget', 'budgetStep']) {
        const least = field === 'maxBudget' || field === 'budgetStep' ? 1 : 0;
        m.transform('config/teams.json', field, (v) => (typeof v === 'number' ? Math.max(least, Math.round(v)) : v));
      }
    },
  },
  {
    note: "the Concord Explorer's main gun is a beam held on (a channel), which costs drainPerSecond and does damagePerSecond",
    run: (m) => {
      const file = 'config/ships/concord_explorer.json',
        gun = getAt(m.files[file], ['primary']);
      if (!isObj(gun)) return;
      if ('type' in gun) {
        // A gun of another type is the player's own: it keeps what it had from the old beam, and gets nothing from the new one.
        const was = { energyCost: 4, damage: 2, duration: 0.12, look: 'phaser' },
          now = ['drainPerSecond', 'pullForce', 'damagePerSecond', 'trackArc'];
        m.files[file].primary = { ...was, ...Object.fromEntries(now.map((field) => [field, null])), ...gun };
        return;
      }
      const both = ['name', 'color', 'range', 'width']; // what the two types share
      for (const field of Object.keys(gun))
        if (!both.includes(field))
          m.drop(
            file,
            `primary.${field}`,
            field === 'look' || field === 'sound'
              ? 'its beam is held on now, and has the look and sound of one'
              : 'its beam is held on now: tweak primary.damagePerSecond and primary.drainPerSecond instead',
          );
    },
  },
  {
    note: 'the arcs around ships, the gravity rings, the way-out arrow and the roasts are switched on and off on the Settings page, each player for themselves',
    run: (m) => {
      const game = 'config/game.json';
      m.toSetting(game, 'render.showShipGauges', 'shipGauges');
      m.toSetting(game, 'render.showGravityRings', 'gravityRings');
      m.toSetting(game, 'render.showWayOut', 'wayOut');
      m.toSetting(game, 'roasts.enabled', 'jokes');
    },
  },
  {
    note: "the campaign's patrols go about, and raiders are a kind of place of their own",
    run: (m) =>
      m.transform('config/campaign.json', 'places', (places) => {
        if (!Array.isArray(places)) return places;
        const guards = { ships: [1, 3], score: [14, 22], skill: 'normal', hazards: 'normal' };
        return [
          ...places.map((p) => (isObj(p) && p.id === 'patrol' ? { moves: 1, ...p } : p)),
          ...(places.some((p) => isObj(p) && p.id === 'raiders')
            ? []
            : [
                {
                  id: 'raiders',
                  look: 'patrol',
                  names: ['Raiders'],
                  count: 0,
                  where: [0, 1],
                  alarm: 0,
                  moves: 1,
                  fromAfar: 'Dominion ships on their way to take back a place you hold.',
                  description:
                    'Dominion ships on their way to take back a place you hold. Beat them for their metal, and the plans of one of their ships.',
                  options: [{ name: 'Attack the raiders', guards, gives: { metal: 20, blueprints: 1 } }],
                },
              ]),
        ];
      }),
  },
  {
    note: 'the campaign has research stations, and patrols and raiders give scans of their ships in place of a blueprint',
    run: (m) =>
      m.transform('config/campaign.json', 'places', (places) => {
        if (!Array.isArray(places)) return places;
        const plans = ', and the plans of one of their ships.',
          scans = ', and for scans of their ships.';
        const onlyScans = (p: Record<string, Json>): Json => ({
          ...p,
          ...(typeof p.description === 'string' ? { description: p.description.replace(plans, scans) } : {}),
          ...(Array.isArray(p.options)
            ? {
                options: p.options.map((o) => {
                  if (!isObj(o) || !isObj(o.gives) || o.gives.blueprints !== 1) return o; // (another number is the player's own)
                  const { blueprints, ...gives } = o.gives;
                  return { ...o, gives };
                }),
              }
            : {}),
        });
        return [
          ...places.map((p) => (isObj(p) && (p.id === 'patrol' || p.id === 'raiders') ? onlyScans(p) : p)),
          ...(places.some((p) => isObj(p) && p.id === 'station')
            ? []
            : [
                {
                  id: 'station',
                  look: 'station',
                  names: ['Halden Station', 'The Lyceum', 'Far Meridian', 'Station Nine'],
                  count: 3,
                  where: [0.15, 0.9],
                  alarm: 1,
                  fromAfar: 'A research station, with ships of the Dominion all around it. What are they after?',
                  description:
                    'The Dominion wants the scientists of this station. Get them out, and they will improve one of your blueprints.',
                  options: [
                    {
                      name: 'Save the scientists',
                      guards: { ships: [1, 3], score: [14, 22], skill: 'normal', hazards: 'low' },
                      gives: { improvements: 1 },
                    },
                  ],
                },
              ]),
        ];
      }),
  },
  {
    note: "calls for help on the campaign's map lead to quests",
    run: (m) =>
      m.transform('config/campaign.json', 'places', (places) =>
        !Array.isArray(places) || places.some((p) => isObj(p) && p.id === 'call')
          ? places
          : [
              ...places,
              {
                id: 'call',
                look: 'call',
                names: ['A call for help', 'A faint call', 'A call in the dark'],
                count: 3,
                where: [0.1, 0.85],
                alarm: 0,
                fromAfar: "Somebody is calling, on a channel that the Dominion doesn't listen to.",
                description: 'Nobody is calling any more.',
                options: [{ name: 'Take it on', quest: true }],
              },
            ],
      ),
  },
  {
    note: 'the keys are picked on the Keys page of the Settings, each player for themselves',
    run: (m) => m.toOwnKeys('config/controls.json'),
  },
  {
    note: "the Dominion has two gates on the campaign's map",
    run: (m) =>
      m.transform('config/campaign.json', 'places', (places) => {
        if (!Array.isArray(places)) return places;
        const gate = (id: string, name: string, where: number[]): Json => ({
          id,
          look: 'gate',
          names: [name],
          count: 1,
          where,
          alarm: 1,
          gate: true,
          fromAfar: 'A gate of the Dominion, one of two. Its patrols go in here and come out at the other one.',
          description: 'A gate of the Dominion, one of two. Capture it, and only the ark can go through.',
          options: [
            {
              name: 'Capture the gate',
              guards: { ships: [1, 3], score: [14, 22], skill: 'normal', hazards: 'low' },
              holds: true,
            },
          ],
        });
        return [
          ...places,
          ...[gate('gate', 'Near Gate', [0.2, 0.45]), gate('far-gate', 'Far Gate', [0.7, 0.95])].filter(
            (g) => !places.some((p) => isObj(p) && isObj(g) && p.id === g.id),
          ),
        ];
      }),
  },
  {
    note: 'the campaign has old shipyards, with rare parts for the ark',
    run: (m) =>
      m.transform('config/campaign.json', 'places', (places) =>
        !Array.isArray(places) || places.some((p) => isObj(p) && p.id === 'shipyard')
          ? places
          : [
              ...places,
              {
                id: 'shipyard',
                look: 'shipyard',
                names: ['Old Anchor Yard', 'The Slipway', 'Tarrow Docks'],
                count: 2,
                where: [0.25, 0.85],
                alarm: 1,
                fromAfar: 'An old shipyard, from before the Dominion. Its ships are parked all around it.',
                description:
                  'They built arks like yours here once. Copy the plans of a rare part and be gone, or beat the guards and have one fitted.',
                options: [
                  { name: 'Copy the plans', gives: { plans: 1 } },
                  {
                    name: 'Take the yard',
                    guards: { ships: [2, 3], score: [14, 22], skill: 'normal', hazards: 'normal' },
                    gives: { refits: 1 },
                  },
                ],
              },
            ],
      ),
  },
  {
    note: 'research stations are held for a minute, and there is a quest in a meteor shower',
    run: (m) => {
      const file = 'config/campaign.json',
        was = { ships: [1, 3], score: [14, 22], skill: 'normal', hazards: 'low' };
      m.transform(file, 'places', (places) =>
        !Array.isArray(places)
          ? places
          : places.map((p) => {
              if (!isObj(p) || p.id !== 'station' || !Array.isArray(p.options)) return p;
              const held = (o: Json): boolean =>
                isObj(o) &&
                isObj(o.guards) &&
                Object.keys(o.guards).length === 4 &&
                Object.entries(was).every(([k, v]) => sameJson((o.guards as Record<string, Json>)[k], v));
              if (!p.options.some(held)) return p; // (other guards are the player's own)
              return {
                ...p,
                ...(typeof p.description === 'string'
                  ? {
                      description: p.description.replace(
                        'Get them out, and',
                        'Hold its ships off while they pack, and',
                      ),
                    }
                  : {}),
                options: p.options.map((o) =>
                  held(o)
                    ? {
                        ...(o as Record<string, Json>),
                        guards: {
                          ...was,
                          ships: [3, 3],
                          score: [14, 20],
                          holdOut: { seconds: 60, first: 0, every: 12, toTheEnd: false },
                          setting: { shower: false, asteroids: 1 },
                        },
                      }
                    : o,
                ),
              };
            }),
      );
      m.transform(file, 'quests.list', (list) =>
        !Array.isArray(list) || list.some((q) => isObj(q) && q.id === 'shower-season')
          ? list
          : [...list, SHOWER_SEASON],
      );
    },
  },
  {
    note: "the Dominion has convoys on the campaign's map",
    run: (m) =>
      m.transform('config/campaign.json', 'places', (places) =>
        !Array.isArray(places) || places.some((p) => isObj(p) && p.id === 'convoy')
          ? places
          : [
              ...places,
              {
                id: 'convoy',
                look: 'convoy',
                names: ['Prison convoy'],
                count: 1,
                where: [0.2, 0.9],
                fromAfar: 'Fat, slow ships of the Dominion, with an escort. What do they carry?',
                description:
                  'Transports full of prisoners, on their way to a camp. Shoot out their engines before they reach the far gate, and whoever is aboard is yours.',
                options: [
                  {
                    name: 'Stop the convoy',
                    guards: {
                      ships: [1, 2],
                      score: [14, 22],
                      skill: 'normal',
                      hazards: 'low',
                      convoy: { transports: 3, all: { aces: 1 } },
                    },
                    gives: { crew: 12 },
                  },
                ],
                alarm: 1,
                moves: 1,
                peaceful: true,
              },
            ],
      ),
  },
  {
    note: 'ships come out of a gate at a share of their own top speed',
    run: (m) =>
      m.drop(
        'config/game.json',
        'match.gate.speed',
        'ships now come out of a gate at a share of their own top speed: set match.gate.topSpeedFraction instead',
      ),
  },
  {
    note: "some maps of the campaign have a listening post, a refugee fleet or a beast's nest",
    run: (m) =>
      m.transform('config/campaign.json', 'places', (places) =>
        !Array.isArray(places)
          ? places
          : [...places, ...RARE_PLACES.filter((one) => !places.some((p) => isObj(p) && isObj(one) && p.id === one.id))],
      ),
  },
  {
    note: 'the campaign has a quest to hatch an egg, with Krakens after it',
    run: (m) => {
      m.transform('config/campaign.json', 'places', (places) =>
        !Array.isArray(places) || places.some((p) => isObj(p) && p.id === 'kraken') ? places : [...places, KRAKEN],
      );
      m.transform('config/campaign.json', 'quests.list', (list) =>
        !Array.isArray(list) || list.some((q) => isObj(q) && q.id === 'egg') ? list : [...list, EGG],
      );
    },
  },
  {
    note: "some maps of the campaign have a smugglers' market",
    run: (m) =>
      m.transform('config/campaign.json', 'places', (places) =>
        !Array.isArray(places) || places.some((p) => isObj(p) && p.id === 'market') ? places : [...places, MARKET],
      ),
  },
  {
    note: 'the campaign has shipyard, shield and rebel worlds, which change the battle against the flagship',
    run: (m) =>
      m.transform('config/campaign.json', 'places', (places) =>
        !Array.isArray(places)
          ? places
          : [
              ...places,
              ...FLAGSHIP_WORLDS.filter((one) => !places.some((p) => isObj(p) && isObj(one) && p.id === one.id)),
            ],
      ),
  },
  {
    note: 'some maps of the campaign have a rival captain',
    run: (m) =>
      m.transform('config/campaign.json', 'places', (places) =>
        !Array.isArray(places) || places.some((p) => isObj(p) && p.id === 'rival') ? places : [...places, RIVAL],
      ),
  },
  {
    note: 'the campaign has a quest that gives battles odd rules',
    run: (m) =>
      m.transform('config/campaign.json', 'quests.list', (list) =>
        !Array.isArray(list) || list.some((q) => isObj(q) && q.id === 'improbable-cargo')
          ? list
          : [...list, IMPROBABLE_CARGO],
      ),
  },
  {
    note: 'some maps of the campaign have a vault with a trial',
    run: (m) =>
      m.transform('config/campaign.json', 'places', (places) =>
        !Array.isArray(places) || places.some((p) => isObj(p) && p.id === 'vault') ? places : [...places, VAULT],
      ),
  },
  {
    note: 'the campaign has a tournament',
    run: (m) =>
      m.transform('config/campaign.json', 'quests.list', (list) =>
        !Array.isArray(list) || list.some((q) => isObj(q) && q.id === 'tournament') ? list : [...list, TOURNAMENT],
      ),
  },
  {
    note: 'the Mire Leech launches limpets (a summon) in place of its mines (a projectile)',
    run: (m) => {
      const file = 'config/ships/mire_leech.json',
        special = getAt(m.files[file], ['secondary']);
      if (!isObj(special)) return;
      if ('type' in special) {
        // One of another type is the player's own: it keeps what it had from the mines, and gets nothing from the limpets.
        const now = ['drone', 'count', 'maxActive', 'droneCrew', 'droneRadius', 'droneLifetime', 'turnRate', 'limpet'];
        m.files[file].secondary = {
          ...MIRE_MINES,
          ...Object.fromEntries(now.filter((field) => !(field in MIRE_MINES)).map((field) => [field, null])),
          ...special,
        };
        return;
      }
      const both = ['name', 'color', 'energyCost', 'sound']; // what the two types share
      for (const field of Object.keys(special))
        if (!both.includes(field))
          m.drop(file, `secondary.${field}`, 'it launches limpets now, not mines: tweak secondary.limpet instead');
    },
  },
  {
    note: 'the campaign has a ghost signal',
    run: (m) =>
      m.transform('config/campaign.json', 'quests.list', (list) =>
        !Array.isArray(list) || list.some((q) => isObj(q) && q.id === 'ghost-signal') ? list : [...list, GHOST_SIGNAL],
      ),
  },
  {
    note: 'the campaign has a wreck to tow away before the Dominion does, and a quest to save a ship that falls',
    run: (m) => {
      m.transform('config/campaign.json', 'places', (places) =>
        !Array.isArray(places) || places.some((p) => isObj(p) && p.id === 'tug') ? places : [...places, TUG],
      );
      m.transform('config/campaign.json', 'quests.list', (list) =>
        !Array.isArray(list) || list.some((q) => isObj(q) && q.id === 'tow-job') ? list : [...list, TOW_JOB],
      );
    },
  },
  {
    note: "the Variable Kestrel's gunpod lasts twice as long, which its Guardian mode halves (secondary.lifetimeMultiplier)",
    run: (m) => {
      const patch = m.files['config/ships/variable_kestrel.json'],
        special = getAt(patch, ['secondary']);
      if (isObj(special) && 'type' in special && special.type !== 'transform')
        special.lifetimeMultiplier = null; // (a setting it doesn't have)
      // Whoever set the gun's lifetime meant it for both modes.
      else if (special !== null && isObj(patch) && typeof getAt(patch, ['primary', 'lifetime']) === 'number')
        patch.secondary = { ...(isObj(special) ? special : {}), lifetimeMultiplier: 1 };
    },
  },
  {
    note: "the Ravager Hulk's boarders take captives in place of jamming the helm (helmMultiplier is gone), and the Variable Kestrel has a shield on both sides (sideShield.middle is gone)",
    run: (m) => {
      for (const slot of SLOTS) {
        m.drop('config/ships/*.json', `${slot}.helmMultiplier`, 'boarders no longer slow a ship down');
        m.transform('config/ships/*.json', `${slot}.sideShield`, bothSides);
      }
      m.transform('config/campaign.json', 'signatures', (list) =>
        !Array.isArray(list) ? list : list.map(newSignature),
      );
    },
  },
  {
    note: 'four ships launch their drones from their sides or back (secondary.sides)',
    run: (m) => {
      for (const id of ['ravager_hulk', 'bastion_carrier', 'mire_leech', 'hive_kraken']) {
        const special = getAt(m.files[`config/ships/${id}.json`], ['secondary']);
        // A special of another type that a player gave it has nothing to do with that: a gun would fire that way.
        if (isObj(special) && 'type' in special && special.type !== 'summon' && !('sides' in special))
          special.sides = null;
      }
    },
  },
  {
    note: "the campaign's freed planets give metal too and fewer people, and patrols and raiders more metal",
    run: (m) =>
      m.transform('config/campaign.json', 'places', (places) => (Array.isArray(places) ? places.map(newPay) : places)),
  },
  {
    note: "the campaign's meteor shower gets worse and worse (setting.storm)",
    run: (m) =>
      m.transform('config/campaign.json', 'quests.list', (list) => (Array.isArray(list) ? list.map(withStorm) : list)),
  },
  {
    note: "the campaign's quests pay more than a battle does",
    run: (m) =>
      m.transform('config/campaign.json', 'quests.list', (list) =>
        Array.isArray(list) ? list.map(withMorePay) : list,
      ),
  },
  {
    note: 'the campaign has a quest to protect a ship from rocks',
    run: (m) =>
      m.transform('config/campaign.json', 'quests.list', (list) =>
        !Array.isArray(list) || list.some((q) => isObj(q) && q.id === 'cold-start') ? list : [...list, COLD_START],
      ),
  },
  {
    note: 'each drone has a whole number of crew: a fraction made or lost crew as one docked',
    run: (m) => {
      const whole = (v: Json): Json => (typeof v === 'number' ? Math.max(1, Math.round(v)) : v),
        slots = ['primary', 'secondary'];
      for (const slot of slots) m.transform('config/ships/*.json', `${slot}.droneCrew`, whole);
      m.transform('config/campaign.json', 'signatures', (list) =>
        !Array.isArray(list)
          ? list
          : list.map((one) => {
              if (!isObj(one) || !isObj(one.change)) return one;
              return {
                ...one,
                change: Object.fromEntries(
                  Object.entries(one.change).map(([k, v]) => [
                    k,
                    slots.includes(k) && isObj(v) && 'droneCrew' in v ? { ...v, droneCrew: whole(v.droneCrew) } : v,
                  ]),
                ),
              };
            }),
      );
    },
  },
  {
    note: "the campaign's ark buys launch bays and what it can do in a battle, and its sick bay costs more",
    run: (m) =>
      m.transform('config/campaign.json', 'refits', (refits) =>
        !Array.isArray(refits)
          ? refits
          : [
              ...BATTLE_PARTS.filter((one) => !refits.some((r) => isObj(r) && isObj(one) && r.id === one.id)),
              ...refits.map((r) => (isObj(r) && r.id === 'sickbay' && r.metal === 15 ? { ...r, metal: 35 } : r)),
            ],
      ),
  },
  {
    note: "the campaign's ark can have escape pods for its aces",
    run: (m) =>
      m.transform('config/campaign.json', 'refits', (refits) =>
        !Array.isArray(refits) || refits.some((r) => isObj(r) && r.id === PODS.id) ? refits : [...refits, PODS],
      ),
  },
  {
    note: 'the campaign has relay stations, which lower the alarm, in place of one derelict and one field of wrecks',
    run: (m) =>
      m.transform('config/campaign.json', 'places', (places) =>
        !Array.isArray(places) || places.some((p) => isObj(p) && p.id === RELAY.id)
          ? places
          : [
              ...places.map((p) =>
                isObj(p) && (p.id === 'derelict' || p.id === 'wrecks') && p.count === 2 ? { ...p, count: 1 } : p,
              ),
              RELAY,
            ],
      ), // (there is no room for more places)
  },
  {
    note: "the rebels of the campaign's last battle come one at a time, and have one colour",
    run: (m) => {
      m.transform('config/game.json', 'render.rebelColors', (colors) => (Array.isArray(colors) ? colors[0] : colors));
      m.rename('config/game.json', 'render.rebelColors', 'render.rebelColor');
      m.transform('config/campaign.json', 'places', (places) =>
        !Array.isArray(places)
          ? places
          : places.map((p) => (isObj(p) && p.description === REBELS_BEFORE ? { ...p, description: REBELS_NOW } : p)),
      );
    },
  },
  {
    note: "the campaign's colonies are the homeworlds of factions, and there are three, and no nest has a faction's name",
    run: (m) =>
      m.transform('config/campaign.json', 'places', (places) =>
        !Array.isArray(places)
          ? places
          : places.map((p) =>
              isObj(p) && p.id === 'colony' && p.homeworld === undefined
                ? {
                    ...p,
                    homeworld: true,
                    ...(p.count === 2 ? { count: 3 } : {}),
                    ...(p.description === COLONY ? { description: COLONY.replace('colony', 'world') } : {}),
                  }
                : isObj(p) && p.id === 'nest' && Array.isArray(p.names)
                  ? { ...p, names: p.names.map((name) => (name === 'The Brood' ? 'The Clutch' : name)) }
                  : p,
            ),
      ),
  },
  {
    note: 'the campaign has the wreck of your last ark, after one that you lost',
    run: (m) =>
      m.transform('config/campaign.json', 'places', (places) =>
        !Array.isArray(places) ||
        places.some((p) => isObj(p) && p.id === LAST_ARK.id) ||
        !places.some((p) => isObj(p) && p.id === LAST_ARK.insteadOf)
          ? places
          : [...places, LAST_ARK],
      ),
  },
  {
    note: 'great ships are stronger in the campaign, so the beast of its nest has less extra crew',
    run: (m) =>
      m.transform('config/campaign.json', 'places', (places) =>
        !Array.isArray(places)
          ? places
          : places.map((p) => {
              if (!isObj(p) || p.id !== 'nest' || !Array.isArray(p.options)) return p;
              const options = p.options.map((o) =>
                isObj(o) && isObj(o.guards) && isObj(o.guards.multiply) && o.guards.multiply.crew === 2
                  ? { ...o, guards: { ...o.guards, multiply: { ...o.guards.multiply, crew: 1.2 } } }
                  : o,
              );
              return { ...p, options, ...(p.description === NEST_BEFORE ? { description: NEST_NOW } : {}) };
            }),
      ),
  },
  {
    note: "combat.friendlyFire is now combat.ownShotsHurt: it was only ever about a ship's own shots",
    run: (m) => m.rename('config/game.json', 'combat.friendlyFire', 'combat.ownShotsHurt'),
  },
  {
    note: "each ship's signature is in its own file (signature), not in a list in config/campaign.json",
    run: (m) => {
      const list = takeAt(m.files[CAMPAIGN], ['signatures']);
      if (isObj(m.files[CAMPAIGN]) && !Object.keys(m.files[CAMPAIGN]).length) delete m.files[CAMPAIGN];
      if (!Array.isArray(list)) return; // (a list that was removed came back as the game shipped it)
      const own = new Map<string, Json>();
      for (const one of list)
        if (isObj(one) && typeof one.ship === 'string' && !own.has(one.ship)) own.set(one.ship, one); // (the first counted)
      const files = new Set([
        ...Object.keys(SIGNATURES).map(shipFile),
        ...m.paths('config/ships/*.json').filter((path) => path !== shipFile('index')),
      ]);
      for (const file of files) {
        // The list went by the id in the ship's file, which a tweak may have changed.
        const named = file.slice('config/ships/'.length, -'.json'.length),
          tweaked = getAt(m.files[file], ['id']),
          id = typeof tweaked === 'string' ? tweaked : named;
        const shipped = Object.hasOwn(SIGNATURES, named) ? SIGNATURES[named] : undefined,
          one = own.get(id);
        own.delete(id);
        if (one) {
          const { ship: _, ...signature } = one;
          if (diffPatch(shipped, signature) !== undefined)
            putAt((m.files[file] ??= {}), ['signature'], inPlaceOf(shipped, signature));
        } else if (shipped) putAt((m.files[file] ??= {}), ['signature'], null);
      }
      // The others may be for ships that a copy of the game with its own files has. (One for no ship at all did nothing before either.)
      for (const [id, { ship: _, ...signature }] of own)
        if (/^[\w-]+$/.test(id) && id !== 'index') m.files[shipFile(id)] ??= { signature };
    },
  },
  {
    note: 'missions, the goals of two teams, convoys, wrecks to tow and ships to protect are in a file of their own, config/missions.json (campaign.json missions is its list)',
    run: (m) => {
      m.move(CAMPAIGN, 'missions', 'config/missions.json', 'list');
      for (const part of ['goals', 'convoys', 'tugs', 'wards']) m.move(CAMPAIGN, part, 'config/missions.json', part);
    },
  },
  {
    note: 'team battles are gone: a melee between two teams is in their place, and its budget is the only one',
    run: (m) => {
      const file = 'config/teams.json',
        was = 'it was for team battles, which are a melee between two teams now';
      for (const field of ['defaultBudget', 'survivorKeepsCrew', 'survivorKeepsEnergy', 'intermissionSeconds'])
        m.drop(file, field, was);
      m.rename(file, 'meleeBudget', 'defaultBudget');
    },
  },
  {
    note: 'a leech drains a set amount of energy (drainTotal), not for a set time (drainTime)',
    run: (m) => {
      type Leech = { perSecond: number; seconds: number };
      const isNumber = (v: Json): v is number => typeof v === 'number';
      /** `was`: what this ability drains where the tweak doesn't say. `leech`: whether it is one, unless the tweak makes it something else. */
      const change = (ab: Json, was: Leech, leech: boolean): Leech => {
        if (typeof ab !== 'object' || ab === null) return was;
        const own = {
          perSecond: isNumber(ab.drainPerSecond) ? ab.drainPerSecond : was.perSecond,
          seconds: isNumber(ab.drainTime) ? ab.drainTime : was.seconds,
        };
        const is = (ab.type ?? 'summon') === 'summon' && (ab.drone === undefined ? leech : ab.drone === 'leech'); // (what a held ability costs is a drainPerSecond too)
        if (isNumber(ab.drainTime) || (is && isNumber(ab.drainPerSecond))) ab.drainTotal = own.perSecond * own.seconds;
        delete ab.drainTime;
        return is ? own : was;
      };
      for (const path of m.paths('config/ships/*.json')) {
        const ship = m.files[path];
        for (const slot of ['primary', 'secondary']) {
          const leech = slot === 'secondary' && path.endsWith('/shard_lattice.json');
          const own = change(ship?.[slot], { perSecond: 4, seconds: 6 } /* (as the game shipped it) */, leech);
          change(ship?.signature?.change?.[slot], own, (ship?.[slot]?.drone ?? (leech ? 'leech' : '')) === 'leech');
        }
      }
    },
  },
  {
    note: 'the jokes about ships that flew themselves to death are called jokes, not roasts',
    run: (m) => m.rename('config/game.json', 'roasts', 'jokes'),
  },
  {
    note: "the campaign's ark has slots for mods that have levels (arkMods), in place of parts to buy (refits)",
    run: (m) => {
      const file = 'config/campaign.json';
      m.drop(file, 'refits', 'the ark has slots for mods in place of parts, in arkMods');
      if (m.files[file]) m.files[file] = withArkMods(m.files[file]);
    },
  },
  {
    note: 'each status effect has a sound of its own: the events "status.invert", "status.scramble", "status.freeze" and "status.shutdown" are in place of "status"',
    run: (m) => {
      const file = 'config/sound.json';
      const patch = isObj(m.files[file]) ? m.files[file] : {};
      const events = isObj(patch.events) ? patch.events : {},
        sounds = isObj(patch.sounds) ? patch.sounds : {};
      const tweaked = events.status !== undefined || sounds.status !== undefined;
      // What they heard for all four: their own choice of sound (none, if they removed the line), or the one there was.
      let which = events.status === undefined ? 'status' : (events.status ?? false);
      if (which === 'status' && sounds.status === null) which = false;
      // The old sound is kept if it still plays: for the four, or for anything else of theirs that names it.
      const used =
        (tweaked && which === 'status') ||
        Object.entries(events).some(([event, name]) => event !== 'status' && name === 'status') ||
        Object.values(sounds).some((r) => isObj(r) && r.start === 'status') ||
        m.paths('config/ships/*.json').some((path) => namesSound(m.files[path], 'status'));
      if (!tweaked && !used) return;
      if (tweaked) {
        delete events.status;
        for (const kind of ['invert', 'scramble', 'freeze', 'shutdown']) events[`status.${kind}`] = which;
        patch.events = events;
      }
      const deleted = sounds.status === null;
      if (deleted) delete sounds.status;
      if (used && !deleted) {
        sounds.status = { ...STATUS_SOUND, ...(isObj(sounds.status) ? sounds.status : {}) };
        patch.sounds = sounds;
      }
      if (patch.sounds && !Object.keys(patch.sounds).length) delete patch.sounds;
      m.files[file] = patch;
      if (!used && sounds.status !== undefined) m.drop(file, 'sounds.status', 'nothing plays it');
    },
  },
  {
    note: 'the campaign says fight, not battle: terrain[].fight, places[].finalFight and factions.trust.fight',
    run: (m) => {
      const file = 'config/campaign.json';
      m.rename(file, 'factions.trust.battle', 'factions.trust.fight');
      m.transform(file, 'terrain', (list) => eachRenamed(list, 'battle', 'fight'));
      m.transform(file, 'places', (list) => eachRenamed(list, 'lastBattle', 'finalFight'));
      m.transform(file, 'quests.list', withCargoWords);
    },
  },
];

const CAMPAIGN = 'config/campaign.json';
const shipFile = (id: string): string => `config/ships/${id}.json`;
/** The merge patch that makes `was` this value. It has all of it, so that it is whole in a release that has something else there, too. */
const inPlaceOf = (was: Json, value: Json): Json =>
  !isObj(value)
    ? value
    : {
        ...(isObj(was)
          ? Object.fromEntries(
              Object.keys(was)
                .filter((key) => !(key in value))
                .map((key) => [key, null]),
            )
          : {}),
        ...Object.fromEntries(
          Object.entries(value).map(([key, v]) => [key, inPlaceOf(isObj(was) ? was[key] : undefined, v)]),
        ),
      };

export const CONFIG_VERSION = 1 + MIGRATIONS.length;

/** Is it a plain object? What it holds can be anything of JSON. */
const isObj: (v: unknown) => v is Record<string, Json> = isObject;
const split = (field: string): string[] => (field ? field.split('.') : []);

function getAt(obj: Json, keys: string[]): Json {
  let o = obj;
  for (const k of keys) {
    if (!isObj(o) || !(k in o)) return undefined;
    o = o[k];
  }
  return o;
}

/** Remove a field and any objects it leaves empty. Returns the removed value. */
function takeAt(obj: Json, keys: string[]): Json {
  if (!keys.length) return undefined;
  const [k, ...rest] = keys;
  if (!isObj(obj) || !(k in obj)) return undefined;
  if (!rest.length) {
    const v = obj[k];
    delete obj[k];
    return v;
  }
  const v = takeAt(obj[k], rest);
  if (isObj(obj[k]) && !Object.keys(obj[k]).length) delete obj[k];
  return v;
}

function putAt(obj: Json, keys: string[], value: Json): void {
  let o = obj;
  keys.slice(0, -1).forEach((k) => {
    if (!isObj(o[k])) o[k] = {};
    o = o[k];
  });
  o[keys.at(-1)!] = value;
}

function matcher(pattern: string): (path: string) => boolean {
  const [a, b] = pattern.split('*');
  return b === undefined
    ? (p: string) => p === pattern
    : (p: string) => p.length >= a.length + b.length && p.startsWith(a) && p.endsWith(b);
}

/** The helper a migration's run() gets. It edits `files` (path -> merge patch) in place. */
export class Migrator {
  files: TweakFiles;
  warn: (message: string) => void;
  /** What moved out of the config to the player's own settings. */
  settings: MovedSettings = {};

  constructor(files: TweakFiles, warn: (message: string) => void) {
    this.files = files;
    this.warn = warn;
  }

  paths(pattern: string): string[] {
    return Object.keys(this.files).filter(matcher(pattern));
  }

  /** Move a field from one place to another (in this file, or another with move()). */
  rename(pattern: string, from: string, to: string): void {
    for (const path of this.paths(pattern)) this.moveOne(path, from, path, to);
  }

  /** Move a field to another file. A '*' in toFile is filled with what it matched in fromPattern. */
  move(fromPattern: string, from: string, toFile: string, to: string): void {
    const [a, b] = fromPattern.split('*');
    for (const path of this.paths(fromPattern)) {
      const star = b === undefined ? '' : path.slice(a.length, path.length - b.length);
      this.moveOne(path, from, toFile.replace('*', star), to);
    }
  }

  moveOne(fromFile: string, from: string, toFile: string, to: string): void {
    const src = this.files[fromFile];
    const value = from ? takeAt(src, split(from)) : src;
    if (value === undefined) return;
    if (!from || (isObj(src) && !Object.keys(src).length)) delete this.files[fromFile];
    if (!to) {
      this.files[toFile] = value;
      return;
    }
    if (!isObj(this.files[toFile])) this.files[toFile] = {};
    putAt(this.files[toFile], split(to), value);
  }

  /** Change a tweaked value, e.g. for new units. fn gets the old value and returns the new one. */
  transform(pattern: string, field: string, fn: (value: Json) => Json): void {
    for (const path of this.paths(pattern)) {
      const keys = split(field);
      const v = keys.length ? getAt(this.files[path], keys) : this.files[path];
      if (v === undefined || v === null) continue;
      if (keys.length) putAt(this.files[path], keys, fn(v));
      else this.files[path] = fn(v);
    }
  }

  /** Throw away a tweak that has nowhere to go, and tell the player why. */
  drop(pattern: string, field: string, why: string): void {
    for (const path of this.paths(pattern)) {
      const keys = split(field);
      const v = keys.length ? takeAt(this.files[path], keys) : this.files[path];
      if (v === undefined) continue;
      if (!keys.length || !Object.keys(this.files[path]).length) delete this.files[path];
      this.warn(`Dropped your tweak to ${field ? `${field} in ` : ''}${path}: ${why}.`);
    }
  }

  /** Move a switch to the player's own settings (src/settings/settings.ts). One that was removed was as the game ships it. */
  toSetting(path: string, field: string, name: MovedSwitch): void {
    const v = takeAt(this.files[path], split(field));
    if (typeof v === 'boolean') this.settings[name] = v;
    if (isObj(this.files[path]) && !Object.keys(this.files[path]).length) delete this.files[path];
  }

  /** Move the keys to the player's own (src/settings/key-layouts.ts), in use as a layout of their own. */
  toOwnKeys(path: string): void {
    const saved = this.files[path],
      own = checkKeys({ ...saved, players: undefined }),
      given: Json[] = Array.isArray(saved?.players) ? saved.players : [];
    if (saved === undefined) return;
    delete this.files[path];
    const checked = given.map(checkPlayer);
    if (GAME_KEYS.some((use) => saved?.[use] !== undefined && own?.[use] === undefined) || checked.includes(null))
      this.warn(
        "Some of the keys in your tweaks don't exist, so you have the usual ones there. Pick others under Settings, Change keys.",
      );
    if (!own && !checked.some((p) => p)) return;
    // Who isn't in the tweak played with the keys of the time, which don't meet the other ones in it.
    const players = Array.from({ length: Math.max(2, given.length) }, (_, i) => checked[i] ?? KEYS_BEFORE[i]).filter(
      (p) => p,
    );
    Object.assign(this.settings, { keyLayout: 'custom', customKeys: { ...own, players } });
  }

  renameFile(from: string, to: string): void {
    if (!(from in this.files)) return;
    this.files[to] = this.files[from];
    delete this.files[from];
  }
}

/** A tweaked list, in which this field of each entry has another name. */
const eachRenamed = (list: Json, from: string, to: string): Json =>
  Array.isArray(list)
    ? list.map((one) => {
        if (!isObj(one) || !(from in one)) return one;
        const { [from]: value, ...others } = one;
        return { ...others, [to]: value };
      })
    : list;

/** What the improbable cargo's first step says, as it came with migration 28 and since. Words of the player's own stay. */
const CARGO_WORDS = [
  'Keep the cargo aboard for 3 turns. Every battle has an odd rule until then, and every patrol is after the ark.',
  'Keep the cargo aboard for 3 turns. Every fight has an odd rule until then, and every patrol is after the ark.',
];
function withCargoWords(quests: Json): Json {
  if (!Array.isArray(quests)) return quests;
  const [then, now] = CARGO_WORDS,
    reworded = (step: Json) => (isObj(step) && step.text === then ? { ...step, text: now } : step);
  return quests.map((q) => (isObj(q) && Array.isArray(q.steps) ? { ...q, steps: q.steps.map(reworded) } : q));
}

/** A quest of the campaign, as it first came. */
const SHOWER_SEASON: Json = {
  id: 'shower-season',
  name: 'Shower season',
  turns: 6,
  text: '"We came down in the middle of a meteor shower. We can\'t get out alone, and nothing that flies wants to come in."',
  steps: [
    { text: 'Find the stranded crew, where the meteors come from.', go: { distance: [2, 4] } },
    {
      text: 'Keep a ship alive in the shower for 60 seconds, until everyone is aboard. Somebody else has heard the call too.',
      fight: {
        name: 'Fly into the shower',
        guards: {
          ships: [1, 2],
          score: [14, 20],
          skill: 'normal',
          hazards: 'normal',
          holdOut: { seconds: 60, first: 20, every: 15, toTheEnd: true },
          setting: { shower: true, asteroids: 2 },
        },
      },
    },
  ],
  gives: { crew: 30 },
  failed: 'Nobody answers from the shower any more.',
};

/** For migration 38: the quest in a shower gets the storm, unless the player had changed that battle's arena. (Power-ups came to it later.) */
function withStorm(quest: Json): Json {
  if (!isObj(quest) || quest.id !== 'shower-season' || !Array.isArray(quest.steps)) return quest;
  const steps = quest.steps.map((step) => {
    if (!isObj(step) || !isObj(step.fight) || !isObj(step.fight.guards)) return step;
    const { fight } = step,
      { guards } = step.fight,
      { setting } = guards;
    if (
      !isObj(setting) ||
      setting.shower !== true ||
      setting.asteroids !== 2 ||
      Object.keys(setting).some((k) => !['shower', 'asteroids', 'powerUps'].includes(k))
    )
      return step;
    return {
      ...step,
      fight: {
        ...fight,
        guards: {
          ...guards,
          setting: {
            ...setting,
            storm: { seconds: 45, asteroids: 8, speed: 2.2, boulders: { share: 0.1, radius: [50, 75] } },
          },
        },
      },
    };
  });
  return { ...quest, steps };
}

/** What the quests paid until then and what they pay since, at their end, or for each way to end them in turn. */
const QUEST_PAY: Record<string, [before: Record<string, Json>, since: Record<string, Json>][]> = {
  'last-duel': [
    [{ ship: true }, { ship: true, metal: 30 }],
    [{ blueprint: true }, { blueprint: true, metal: 30 }],
  ],
  'borrowed-wings': [[{ ship: true }, { ship: true, metal: 25 }]],
  lifeboat: [
    [{ crew: 30 }, { crew: 40, metal: 40 }],
    [
      { crew: 5, improvements: 1 },
      { crew: 5, metal: 40, improvements: 1 },
    ],
  ],
  'trojan-freighter': [[{ weakens: 0.5 }, { weakens: 0.5, metal: 60 }]],
  'smugglers-run': [
    [{ metal: 45 }, { metal: 80 }],
    [
      { blueprints: 1, alarm: 2 },
      { blueprints: 2, alarm: 2 },
    ],
  ],
  'old-friends': [[{ ship: true }, { ship: true, metal: 35 }]],
  'shower-season': [[{ crew: 30 }, { crew: 30, metal: 45 }]],
  egg: [[{ ship: true }, { ship: true, metal: 45 }]],
  'improbable-cargo': [[{ blueprint: true }, { blueprint: true, metal: 45 }]],
  tournament: [[{ refits: 1 }, { refits: 1, metal: 30 }]],
  'ghost-signal': [[{ rareImprovements: 1 }, { rareImprovements: 1, metal: 50 }]],
  'tow-job': [[{ ship: true }, { ship: true, metal: 35 }]],
};

const PLANS_TEXT = "Plans of a ship you can't build yet. The buyer won't be quiet about it: the alarm rises.";

/** A quest with its new pay, except where the player has set another. */
function withMorePay(quest: Json): Json {
  if (!isObj(quest) || typeof quest.id !== 'string' || !Object.hasOwn(QUEST_PAY, quest.id)) return quest;
  const pays = QUEST_PAY[quest.id];
  const paid = (one: Json, i: number): Json => {
    if (!isObj(one)) return one;
    const { gives, text } = one,
      [before, since] = pays[i] ?? [];
    if (
      !isObj(gives) ||
      !before ||
      Object.keys(before).length !== Object.keys(gives).length ||
      Object.entries(before).some(([what, n]) => gives[what] !== n)
    )
      return one;
    if (since.blueprints === 2 && text !== PLANS_TEXT) return one; // (one plan is what their own text speaks of)
    return {
      ...one,
      gives: { ...since },
      ...(since.blueprints === 2 ? { text: PLANS_TEXT.replace('a ship', 'ships') } : {}),
    };
  };
  const { steps } = quest;
  return {
    ...(paid(quest, 0) as Record<string, Json>),
    ...(Array.isArray(steps)
      ? { steps: steps.map((s) => (isObj(s) && Array.isArray(s.choose) ? { ...s, choose: s.choose.map(paid) } : s)) }
      : {}),
  };
}

/** The wreck to tow away, and the quest to save a ship that falls, as they came. */
const TUG: Json = {
  id: 'tug',
  look: 'derelict',
  names: ['The Iron Whale', 'Old Leviathan'],
  count: 1,
  where: [0.15, 0.85],
  fromAfar: 'A dead giant, with ships of the Dominion all around it. Who gets to keep it?',
  description:
    'Too big to take apart out here. Hook it on a line and tow it through your gate, before they tow it through theirs.',
  options: [
    {
      name: 'Tow it away',
      guards: { ships: [2, 2], score: [14, 20], skill: 'normal', hazards: 'low', tug: { falls: false } },
      gives: { metal: 40, blueprints: 1 },
    },
  ],
  alarm: 1,
};
const TOW_JOB: Json = {
  id: 'tow-job',
  name: 'Tow job',
  ship: 'new',
  score: [18, 26],
  turns: 6,
  text: '"Our engines are dead, and we are coming down. We are all in the lifeboats. Get the {ship} out of there, and you can have it."',
  steps: [
    { text: 'Find the {ship} before it falls.', go: { distance: [2, 4] } },
    {
      text: 'Fly close to it to hook it on a line, and tow it through your gate before it burns up. Somebody would rather see it fall.',
      fight: {
        name: 'Throw it a line',
        guards: { ships: [1, 1], score: [14, 20], skill: 'normal', hazards: 'low', tug: { falls: true } },
      },
    },
  ],
  gives: { ship: true },
  failed: 'The {ship} is gone.',
};

/** The vault, as it first came. */
const VAULT: Json = {
  id: 'vault',
  look: 'vault',
  names: ['Quiet Vault', 'Sealed Vault', 'Patient Vault'],
  count: 1,
  where: [0.3, 0.9],
  alarm: 0,
  rare: true,
  fromAfar:
    'A door in a rock as old as the stars, and light behind it. In front of it hangs a ship that nobody has built for a thousand years.',
  description:
    '"Show us that you can fly, and not only what you fly." Whoever built this is long gone. The door opens for one trial, and then never again.',
  options: [
    {
      name: 'Take the trial',
      guards: {
        ships: [1, 1],
        score: [0, 100],
        from: [
          'concord_explorer',
          'golden_improbability',
          'psion_arbiter',
          'singularity_frigate',
          'polite_disagreement',
          'umbral_weaver',
          'hex_bloom',
          'dawnstar_battleship',
        ],
        skill: 'normal',
        hazards: 'low',
        duel: true,
        lends: true,
      },
      gives: { rareImprovements: 1 },
    },
  ],
};

/** The rival captain, as they first came. */
const RIVAL: Json = {
  id: 'rival',
  look: 'rival',
  names: ['Magpie', 'Two Suns', 'Old Vinegar'],
  count: 1,
  where: [0.2, 0.8],
  alarm: 0,
  rare: true,
  fromAfar: "One ship, engines cold and lamps on. It isn't the Dominion's, and somebody aboard is looking at you too.",
  description: '"Another fool out here!" This captain has time for one thing, and then flies on.',
  options: [
    { name: 'Talk', tells: 3 },
    { name: 'Trade ships', trades: true },
    {
      name: 'Duel',
      guards: {
        ships: [1, 1],
        score: [18, 22],
        from: [
          'starwing_brawler',
          'variable_kestrel',
          'nova_ascendant',
          'kharr_raptor',
          'torch_corvette',
          'paradox_box',
          'scrap_krusha',
        ],
        multiply: { crew: 0.75 },
        skill: 'normal',
        hazards: 'low',
        duel: true,
        joins: true,
      },
    },
  ],
};

/** The smugglers' market, as it first came. */
const MARKET: Json = {
  id: 'market',
  look: 'market',
  names: ['The Back Room', 'No Questions'],
  count: 1,
  where: [0.15, 0.7],
  fromAfar: 'Old freighters tied together, under lamps of every color. Somebody waves you in.',
  description:
    "Smugglers, and they are always open. Trading takes none of the ark's time, and nobody asks where you got it.",
  alarm: 0,
  rare: true,
  options: [
    {
      name: 'Trade',
      market: {
        swaps: [
          { takes: { metal: 15 }, gives: { crew: 10 } },
          { takes: { crew: 15 }, gives: { metal: 10 } },
        ],
        table: 2,
        shop: {
          stock: 4,
          every: 5,
          goods: [
            { takes: { metal: 35 }, gives: { blueprint: true } },
            { takes: { metal: 35 }, gives: { blueprint: true } },
            { takes: { metal: 60 }, gives: { refit: true } },
            { takes: { metal: 25 }, gives: { crew: 20 } },
            { takes: { metal: 10 }, gives: { probes: 1 } },
          ],
        },
        deals: [
          { takes: { metal: 20, crew: 15 }, gives: { blueprint: true } },
          { takes: { crew: 45 }, gives: { blueprint: true } },
          { takes: { metal: 40, crew: 10 }, gives: { refit: true } },
          { takes: { metal: 10 }, gives: { crew: 15 } },
          { takes: { metal: 30 }, gives: { crew: 15 } },
          { takes: { crew: 20 }, gives: { metal: 25 } },
          { takes: { crew: 30 }, gives: { metal: 15 } },
          { takes: { metal: 5 }, gives: { probes: 1 } },
        ],
      },
    },
  ],
};

/** The campaign's first rare places, as they first came. */
const RARE_PLACES: Json[] = [
  {
    id: 'listening-post',
    look: 'listeningPost',
    names: ['The Big Ear', 'Whisper Rock'],
    count: 1,
    where: [0.25, 0.75],
    fromAfar: 'A dish on a rock, and one ship of the Dominion that watches over it. What do they listen to?',
    description: 'From here the Dominion hears half the galaxy. Beat whoever is on duty, and you do.',
    alarm: 1,
    rare: true,
    hears: true,
    options: [
      {
        name: 'Take the post',
        guards: { ships: [1, 1], score: [14, 20], skill: 'normal', hazards: 'low', duel: true },
        uncovers: 3,
        holds: true,
      },
    ],
  },
  {
    id: 'refugees',
    look: 'refugees',
    names: ['The Long Column', 'Lantern Fleet'],
    count: 1,
    where: [0.2, 0.8],
    fromAfar: 'Ships of every kind, close together, with all their lights on. Who are they?',
    description:
      "Whole families, in whatever would fly. Many would crew your ships, but their old engines can't keep up with the ark. Or ask them for the way they came, and wish them luck.",
    alarm: 0,
    rare: true,
    options: [
      { name: 'Take them in', gives: { crew: 40 }, slows: { moves: 1, turns: 3 } },
      { name: 'Wish them luck', uncovers: 3 },
    ],
  },
  {
    id: 'nest',
    look: 'nest',
    names: ['The Brood', 'Mother of Spores'],
    count: 1,
    where: [0.35, 0.95],
    fromAfar: "Something huge is asleep there, among things that glow. Or it isn't asleep.",
    description:
      'A beast as old as the stars around it guards its eggs here, and it is twice as hard to kill as others of its kind. Between them lie the wrecks of all who came before you.',
    alarm: 0,
    rare: true,
    options: [
      {
        name: 'Fight it for the wrecks',
        guards: {
          ships: [1, 1],
          score: [0, 100],
          from: ['hive_kraken'],
          multiply: { crew: 2 },
          skill: 'normal',
          hazards: 'low',
        },
        gives: { metal: 50 },
      },
      {
        name: 'Fight it for an egg',
        guards: {
          ships: [1, 1],
          score: [0, 100],
          from: ['hive_kraken'],
          multiply: { crew: 2 },
          skill: 'normal',
          hazards: 'low',
          same: true,
        },
        gives: { blueprints: 1 },
      },
    ],
  },
];

/** The other worlds that weaken the campaign's flagship, as they first came. */
const FLAGSHIP_WORLDS: Json[] = [
  {
    id: 'shipyard-world',
    look: 'planet',
    planet: 'terran',
    names: ['Forge', 'Drydock', 'Anvil'],
    count: 1,
    where: [0.4, 0.8],
    fromAfar: 'A world that the Dominion holds. What its people could do for you, you will learn there.',
    description:
      "A shipyard world of the Dominion. Free it, and two of the flagship's escorts never leave their docks.",
    options: [
      {
        name: 'Free the planet',
        guards: { ships: [2, 3], score: [14, 24], skill: 'normal', hazards: 'normal', platforms: 2 },
        gives: { crew: 15 },
        holds: true,
      },
    ],
    eachTurn: { crew: 8 },
    alarm: 2,
    lastBattle: { fewerEscorts: 2 },
  },
  {
    id: 'shield-world',
    look: 'planet',
    planet: 'ice',
    names: ['Aegis', 'Glasswall', 'Palisade'],
    count: 1,
    where: [0.4, 0.8],
    fromAfar: 'A world that the Dominion holds. What its people could do for you, you will learn there.',
    description: "The flagship's shield is made here. Free this world, and once the shield is down it stays down.",
    options: [
      {
        name: 'Free the planet',
        guards: { ships: [2, 3], score: [14, 24], skill: 'normal', hazards: 'normal', platforms: 2 },
        gives: { crew: 15 },
        holds: true,
      },
    ],
    eachTurn: { crew: 8 },
    alarm: 2,
    lastBattle: { noShield: true },
  },
  {
    id: 'rebel-world',
    look: 'planet',
    planet: 'water',
    names: ['Ember', 'Defiance', 'Last Stand'],
    count: 1,
    where: [0.4, 0.8],
    fromAfar: 'A world that the Dominion holds. What its people could do for you, you will learn there.',
    description: 'This world never gave in. Free it, and three rebel ships fight on your side against the flagship.',
    options: [
      {
        name: 'Free the planet',
        guards: { ships: [2, 3], score: [14, 24], skill: 'normal', hazards: 'normal', platforms: 2 },
        gives: { crew: 15 },
        holds: true,
      },
    ],
    eachTurn: { crew: 8 },
    alarm: 2,
    lastBattle: { rebels: { score: [14, 22], skill: 'normal', crew: 0.5 } },
  },
];

/** The quest with the egg as it first came, and those who are after it. */
const EGG: Json = {
  id: 'egg',
  name: 'The egg',
  ship: 'hive_kraken',
  turns: 5,
  chased: { by: 'kraken', every: 2 },
  text: '"We found this egg in our hold. It hums. They say it only hatches in a black hole, and that every Kraken around can smell it. Please, take it."',
  steps: [
    {
      text: 'Take the egg into a black hole. Every Kraken on the way wants it back.',
      go: { terrain: 'black-hole', distance: [3, 8] },
    },
  ],
  gives: { ship: true },
  failed: 'The egg is lost.',
};
const KRAKEN: Json = {
  id: 'kraken',
  look: 'patrol',
  names: ['Old Kraken', 'Hungry Kraken', 'Angry Kraken'],
  count: 0,
  where: [0, 1],
  fromAfar: 'A Hive Kraken. It smells the egg, wherever the ark hides.',
  description: 'A Hive Kraken. It smells the egg, wherever the ark hides.',
  options: [
    {
      name: 'Fight it off',
      guards: { from: ['hive_kraken'], ships: [1, 1], score: [0, 99], skill: 'normal', hazards: 'low' },
    },
  ],
  alarm: 0,
  moves: 2,
};

const IMPROBABLE_CARGO: Json = {
  id: 'improbable-cargo',
  name: 'Improbable cargo',
  ship: 'golden_improbability',
  turns: 3,
  hunted: true,
  odd: true,
  text: '"It\'s the heart of a {ship}, and it\'s leaking. Keep it aboard until it settles down. Odd things may happen. The Dominion will come for it, too."',
  steps: [
    {
      text: 'Keep the cargo aboard for 3 turns. Every battle has an odd rule until then, and every patrol is after the ark.',
      hold: 3,
    },
  ],
  gives: { blueprint: true },
  failed: 'The cargo has turned into a bowl of flowers.',
};

/** The quest of migration 30. */
const TOURNAMENT: Json = {
  id: 'tournament',
  name: 'The tournament',
  turns: 5,
  text: '"One ship, three duels, and nobody touches a wrench in between. Pay at the door. The prize? Nobody builds those any more."',
  steps: [
    {
      text: 'Pay to enter. The first ship of your fleet will fly.',
      give: { name: 'Enter the tournament', metal: 15, crew: 0 },
    },
    {
      text: 'Three duels with one ship, without repairs in between. After each you can walk away with it.',
      fight: {
        name: 'Fly the duel',
        foe: 'Challenger',
        fly: 'first',
        guards: {
          ships: [1, 1],
          score: [18, 19],
          skill: 'easy',
          hazards: 'low',
          from: [
            'variable_kestrel',
            'starwing_brawler',
            'nova_ascendant',
            'kharr_raptor',
            'paradox_box',
            'torch_corvette',
            'red_marlin',
            'scrap_krusha',
            'polite_disagreement',
            'teardrop_probe',
            'singularity_frigate',
            'wraithsong_corsair',
          ],
        },
        rounds: [
          { score: [21, 22], skill: 'easy' },
          { score: [23, 24], skill: 'easy' },
        ],
      },
    },
  ],
  gives: { refits: 1 },
  failed: 'You are out. The crowd is already looking at the next ship.',
};

/** What the Mire Leech's special was until it launched limpets, but for its colour, which they have too. */
const MIRE_MINES: Json = {
  name: 'Spore Mine',
  energyCost: 8,
  speed: 0,
  inheritVelocity: true,
  inheritFraction: 0.8,
  muzzles: [{ x: -36, y: 0 }],
  damage: 6,
  lifetime: 0,
  radius: 7,
  mass: 2.4,
  gravity: true,
  drift: { acceleration: 200, maxSpeed: 150 },
  look: 'mine',
  shootable: true,
  triggerRadius: 80,
  maxActive: 5,
};

const SLOTS = ['primary', 'secondary'] as const;
/** What migration 35 makes of a shield on one side: one on each, that together go as far round. */
const bothSides = (shield: Json): Json => {
  if (!isObj(shield) || !('middle' in shield)) return shield;
  const shipped = typeof shield.arc !== 'number' || (shield.middle === 60 && shield.arc === 180); // (as the game had it)
  return { soaks: shield.soaks, arc: shipped ? 120 : Math.min(180, Math.max(1, shield.arc / 2)) };
};
/** What two signatures were called until migration 35, and what they are now. */
const RENAMED: Record<string, { from: { name: string; description: string }; name: string; description: string }> = {
  ravager_hulk: {
    from: { name: 'Jammed helm', description: 'A ship with boarders aboard turns and speeds up half as fast' },
    name: 'Kidnappers',
    description:
      'Boarders carry off the crew they take, who join yours when the drones dock. Those on a drone that is shot down are lost',
  },
  variable_kestrel: {
    from: {
      name: 'Guardian shield',
      description:
        'A shield on its front and left in Guardian mode soaks up 3 damage, and is whole again after each change',
    },
    name: 'Guardian shield',
    description:
      'Shields on its left and right in Guardian mode soak up 3 damage, and are whole again after each change',
  },
};
/** A signature as migration 35 leaves it: a player's own settings stay. */
function newSignature(one: Json): Json {
  if (!isObj(one) || !isObj(one.change)) return one;
  const change = { ...one.change },
    jammed = SLOTS.filter((slot) => isObj(change[slot]) && 'helmMultiplier' in change[slot]),
    sided = SLOTS.filter((slot) => isObj(getAt(change, [slot, 'sideShield'])) && 'middle' in change[slot].sideShield);
  if (!jammed.length && !sided.length) return one;
  for (const slot of jammed) {
    const { helmMultiplier: _, ...rest } = change[slot];
    change[slot] = one.ship === 'ravager_hulk' ? { ...rest, captives: true } : rest;
  }
  for (const slot of sided) change[slot] = { ...change[slot], sideShield: bothSides(change[slot].sideShield) };
  const words = RENAMED[one.ship];
  const out: Record<string, Json> = { ...one, change };
  for (const key of ['name', 'description'] as const) if (words && one[key] === words.from[key]) out[key] = words[key];
  return out;
}

/** For migration 37: what a place gives from then on, unless the player had changed that. (The people were doubled once, without a migration.) */
function newPay(place: Json): Json {
  if (!isObj(place)) return place;
  const only = (goods: Json | undefined, what: string, ...amounts: Json[]) =>
    isObj(goods) && Object.keys(goods).length === 1 && amounts.includes(goods[what]);
  const { id, eachTurn, options } = place;
  if (WORLDS.includes(id) && only(eachTurn, 'crew', 4, 8)) return { ...place, eachTurn: { metal: 2, crew: 3 } };
  if (id === 'colony' && only(eachTurn, 'crew', 5, 10)) return { ...place, eachTurn: { metal: 2, crew: 4 } };
  if ((id !== 'patrol' && id !== 'raiders') || !Array.isArray(options)) return place;
  return {
    ...place,
    options: options.map((o) => (isObj(o) && only(o.gives, 'metal', 20) ? { ...o, gives: { metal: 30 } } : o)),
  };
}
const WORLDS: readonly Json[] = ['barracks', 'reactor', 'shipyard-world', 'shield-world', 'rebel-world'];

/** The quest of migration 32. */
const GHOST_SIGNAL: Json = {
  id: 'ghost-signal',
  name: 'Ghost signal',
  turns: 8,
  text: '"There it is again. One voice, very old, counting down and never getting there. It comes from nowhere on our charts. Can you find it?"',
  steps: [
    {
      text: "Find the hex that the signal comes from, and go there. A reading tells how many hexes away it is, and takes the ark's work for a turn. It comes from where all your readings agree.",
      track: { distance: [5, 8] },
    },
  ],
  gives: { rareImprovements: 1 },
  failed: 'The voice has got to zero.',
};

/** The quest of migration 40. */
const COLD_START: Json = {
  id: 'cold-start',
  name: 'Cold start',
  turns: 6,
  text: '"Our jump drive takes a minute to power up, and we can\'t move until it has. Now there are rocks on their way to us. Can you keep them off?"',
  steps: [
    { text: 'Find the ship that is stuck.', go: { distance: [2, 4] } },
    {
      text: 'Keep the rocks off the ship for 60 seconds, until its jump drive is ready. Shoot them, or knock them off their course. The paths of those that will hit it are marked, and how many seconds they take.',
      fight: {
        name: 'Keep the rocks off',
        guards: {
          ships: [0, 0],
          score: [14, 20],
          skill: 'normal',
          hazards: 'low',
          holdOut: { seconds: 60, first: 0, every: 0, toTheEnd: true },
          ward: true,
          ambush: false,
          setting: { shower: true, asteroids: 1, powerUps: 1 },
        },
      },
    },
  ],
  gives: { metal: 60 },
  failed: 'The ship never got to jump.',
};

/** For migration 47: the wreck of the last ark, as it came. */
const LAST_ARK: { [key: string]: Json } = {
  id: 'last-ark',
  look: 'lastArk',
  names: ['Your last ark'],
  count: 0,
  where: [0, 0.9],
  insteadOf: 'wrecks',
  fromAfar: 'The wreck of an ark, with your own markings on it. Somebody else has found it too.',
  description: 'The ark that you lost. Drive the scavengers off, and save one thing before it breaks up.',
  options: [
    {
      name: 'Wake the ace',
      guards: {
        ships: [1, 2],
        score: [15, 22],
        from: ['scrap_krusha', 'ravager_hulk', 'chrome_raider', 'torch_corvette'],
        skill: 'normal',
        hazards: 'low',
      },
      left: 'ace',
    },
    {
      name: 'Save the plans',
      guards: { same: true, ships: [1, 2], score: [15, 22], skill: 'normal', hazards: 'low' },
      left: 'blueprint',
    },
    {
      name: 'Take out the rare part',
      guards: { same: true, ships: [1, 2], score: [15, 22], skill: 'normal', hazards: 'low' },
      left: 'part',
    },
    {
      name: 'Strip it for metal',
      guards: { same: true, ships: [1, 2], score: [15, 22], skill: 'normal', hazards: 'low' },
      left: 'scrap',
      gives: { metal: 30 },
    },
  ],
  alarm: 0,
};

/** For migration 54: what the shipyards and the wreck of the last ark said when the ark had parts, and what they say since. */
const YARD_WORDS = [
  [
    'Copy the plans of a rare part and be gone, or beat the guards and have one fitted.',
    'Take a mod for the ark and be gone, or beat the guards and take what is in the stores too.',
  ],
  ['Copy the plans', 'Take a mod'],
  ['Take out the rare part', 'Take out one of its mods'],
];
/** For the same: what the market asked for a part of the ark, and what it asks for a mod. A price of the player's own stays. */
const MOD_PRICES: { was: Json; now: Json }[] = [
  { was: { metal: 60 }, now: { metal: 40 } },
  { was: { metal: 40, crew: 10 }, now: { metal: 25, crew: 10 } },
];
const DOMINION_WORLDS = ['barracks', 'reactor', 'shipyard-world', 'shield-world', 'rebel-world'];
/** The same tweak with picks of a mod wherever it had a part of the ark, or the plans of one: in what places, quests and markets give, and in the starts. A Dominion world has one to pick, too. */
function withArkMods(v: Json, inside = ''): Json {
  if (Array.isArray(v)) return v.map((one) => withArkMods(one, inside));
  if (!isObj(v))
    return typeof v === 'string' && ['name', 'description'].includes(inside)
      ? YARD_WORDS.reduce(
          (text, [was, now]) => (inside === 'description' || text === was ? text.replace(was, now) : text),
          v,
        )
      : v;
  const { refits, refit, plans, ...rest } = v,
    out: { [key: string]: Json } = Object.fromEntries(Object.entries(rest).map(([k, one]) => [k, withArkMods(one, k)]));
  const count = (n: Json | undefined) => (typeof n === 'number' ? n : n === true ? 1 : 0),
    picks = count(refits) + count(refit) + count(plans);
  if (['gives', 'all'].includes(inside) && picks) out.mods = picks;
  if (isObj(out.gives) && isObj(v.gives) && v.gives.refit)
    out.takes = MOD_PRICES.find(({ was }) => sameJson(was, v.takes))?.now ?? out.takes;
  if (inside === 'options' && v.name === 'Take the yard' && sameJson(v.gives, { refits: 1 }))
    out.gives = { mods: 1, metal: 25 };
  if (inside === 'starts' && Array.isArray(refits))
    out.mods = fromParts(refits.filter((id) => typeof id === 'string')).map((m) => m.id);
  if (inside === 'options' && out.left === 'part') out.left = 'mod';
  if (inside === 'unlock' && out.by === 'parts') out.by = 'mods';
  if (inside === 'places' && DOMINION_WORLDS.includes(String(out.id)) && Array.isArray(out.options))
    out.options = out.options.map((o) =>
      isObj(o) && o.holds === true && isObj(o.gives) && o.gives.mods === undefined
        ? { ...o, gives: { ...o.gives, mods: 1 } }
        : o,
    );
  return out;
}

/** For migration 45: what was said of the rebels' world, and what is since. */
const REBELS_BEFORE =
    'This world never gave in. Free it, and three rebel ships fight on your side against the flagship.',
  REBELS_NOW =
    'This world never gave in. Free it, and two rebel ships fight on your side against the flagship, one after the other.';

/** For migration 46: what the player read about a colony. */
const COLONY = 'A colony that the Dominion holds down. Its people will join your crews.';

/** For migration 44: relay stations, as they came. */
const RELAY: { [key: string]: Json } = {
  id: 'relay',
  look: 'relay',
  names: ['Red Whisper', 'Long Voice', 'Night Caller', 'Tall Tale', 'Loud Mast'],
  count: 2,
  where: [0.2, 0.85],
  fromAfar: 'A mast on a platform, with red lights that never stop blinking. Who is it talking to?',
  description:
    "A relay station: every report about you goes through here. Knock it out, and the alarm falls. It won't bring back a flagship that has left home.",
  options: [
    { name: 'Knock it out', guards: { ships: [1, 2], score: [14, 20], skill: 'normal', hazards: 'low' }, calms: 3 },
  ],
  alarm: 0,
};

/** For migration 43: escape pods, as they came. */
const PODS = {
  id: 'pods',
  name: 'Escape pods',
  icon: 'M12 1.500c3 2 4.500 5 4.500 9.500v5h-9v-5c0-4.500 1.500-7.500 4.500-9.500zM12 7a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM8 17.500h2.500V22H8zM13.500 17.500H16V22h-2.500z',
  description: 'An ace whose ship is lost has an even chance to get home, and takes over another',
  metal: 20,
  pods: 0.5,
};

/** For migration 42: launch bays and the ark's help in a battle, as they came. */
const BATTLE_PARTS: readonly Json[] = [
  {
    id: 'bay-2',
    name: 'Second launch bay',
    icon: 'M7 4l5 15-5-3.500-5 3.500zM17 4l5 15-5-3.500-5 3.500z',
    description: 'Two ships of the fleet fight at the same time',
    metal: 30,
    adds: { wing: 1 },
  },
  {
    id: 'bay-3',
    name: 'Third launch bay',
    icon: 'M12 1l4 11-4-2.500-4 2.500zM5.500 10l4 12-4-2.500-4 2.500zM18.500 10l4 12-4-2.500-4 2.500z',
    description: 'Three ships of the fleet fight at the same time',
    metal: 40,
    after: ['bay-2'],
    adds: { wing: 1 },
  },
  {
    id: 'crates',
    name: 'Repair crates',
    icon: 'M3 3h18v2.500H3zM3 18.500h18V21H3zM3 5.500h2.500v13H3zM18.500 5.500H21v13h-2.500zM10.750 8h2.500v8h-2.500zM8 10.750h8v2.500H8z',
    description: 'Call the ark in a battle, and it sends a crate that brings back half a crew',
    metal: 10,
    help: 'crate',
  },
  {
    id: 'guns',
    name: 'Main guns',
    icon: 'M2 4h11l6 2-6 2H2zM6 11h11l6 2-6 2H6zM2 18h11l6 2-6 2H2z',
    description: 'Call the ark in a battle, and it fires a volley right across the arena',
    metal: 10,
    help: 'volley',
  },
  {
    id: 'scramble',
    name: 'Scramble',
    icon: 'M12 1a11 11 0 1 0 0 22 11 11 0 0 0 0-22zM12 3.500a8.500 8.500 0 1 1 0 17 8.500 8.500 0 0 1 0-17zM12 6l4.500 11-4.500-2.500-4.500 2.500z',
    description: 'Call the ark in a battle, and the next ship of the reserve comes in early',
    metal: 10,
    help: 'reserve',
  },
  {
    id: 'standby',
    name: 'Battle stations',
    icon: 'M3 4h18v12h-9l-5 5v-5H3zM7 8.500h10v-1.500H7zM7 12.500h7V11H7z',
    description: 'The ark can be called twice in a battle, not once',
    metal: 20,
    after: ['crates', 'guns', 'scramble'],
    adds: { calls: 1 },
  },
];

/** For migration 50: the signatures as config/campaign.json had them, by ship. */
export const SIGNATURES: Record<string, Json> = {
  chrome_raider: {
    name: 'Proximity fuses',
    description: 'Blast Shells go off as they pass an enemy',
    change: { primary: { type: 'projectile', explode: { proximity: 30 } } },
  },
  grid_lightjet: {
    name: 'Lasting light',
    description: 'Light Walls stand twice as long',
    change: { secondary: { type: 'channel', trail: { duration: 8 } } },
  },
  mire_leech: {
    name: 'Deep roots',
    description: 'The Siphon Tendril steals two crew',
    change: { primary: { type: 'beam', crewStolen: 2 } },
  },
  veiled_crescent: {
    name: 'Neutron shock',
    description: 'The Neutron Lance shuts down what it hits for a second',
    change: { primary: { type: 'beam', status: { kind: 'shutdown', duration: 1 } } },
  },
  concord_explorer: {
    name: 'Reflector',
    description: 'The Deflector Pulse turns enemy shots and drones back at them',
    change: { secondary: { type: 'area', subvert: true, destroysEnergyProjectiles: false, look: 'deflector' } },
  },
  psion_arbiter: {
    name: 'Wide storm',
    description: 'The Psionic Storm is half as wide again',
    change: { secondary: { type: 'projectile', zone: { radius: 225 } } },
  },
  formic_breaker: {
    name: 'Cold chain',
    description: "The Flash Rifle's frost leaps on to two more targets",
    change: { primary: { type: 'beam', chain: { jumps: 2, range: 220 } } },
  },
  teardrop_probe: {
    name: 'Long dive',
    description: 'The Strong-Interaction Dive goes half as far again',
    change: { secondary: { type: 'blink', distance: 540 } },
  },
  shard_lattice: {
    name: 'Finer facets',
    description: 'Burst Crystals break into twelve shards',
    change: { primary: { type: 'projectile', burst: { count: 12 } } },
  },
  paradox_box: {
    name: 'Out of time',
    description: 'Nothing can hurt it for 1.5 seconds after a Rewind',
    change: { secondary: { type: 'rewind', invulnerableTime: 1.5 } },
  },
  red_marlin: {
    name: 'Hot plasma',
    description: "The Plasma Cannon's shots fly half as fast again",
    change: { primary: { type: 'projectile', speed: 1050 } },
  },
  torch_corvette: {
    name: 'Tungsten core',
    description: 'The Keel Railgun shoots through everything in its way but the central body',
    change: { secondary: { type: 'projectile', pierces: true } },
  },
  singularity_frigate: {
    name: 'Hand on the trigger',
    description: 'The Singularity flies on while the key is held, and opens when it is let go',
    change: { secondary: { type: 'projectile', burstOnRelease: true, lifetime: 2 } },
  },
  scrap_krusha: {
    name: 'Bigga klaw',
    description: 'The Grabba Klaw is twice as big',
    change: { secondary: { type: 'projectile', radius: 14 } },
  },
  dawnstar_battleship: {
    name: 'Fast capacitors',
    description: 'The Wave Cannon charges in 0.9 seconds',
    change: { secondary: { type: 'beam', chargeTime: 0.9 } },
  },
  dominion_wedge: {
    name: 'Clamps',
    description: 'The Tractor Beam also slows what it holds',
    change: { secondary: { type: 'channel', drag: 1 } },
  },
  umbral_weaver: {
    name: 'Quick slice',
    description: 'The Slicing Beam sweeps twice as fast',
    change: { primary: { type: 'beam', sweepTime: 0.25 } },
  },
  wraithsong_corsair: {
    name: 'Hall of mirrors',
    description: 'The Holo-field makes four in five shots and beams miss',
    change: { secondary: { type: 'buff', evadeChance: 0.8 } },
  },
  tomb_scythe: {
    name: 'Hungry flayer',
    description: 'The Gauss Flayer drains twice the energy',
    change: { primary: { type: 'beam', energyDrain: 4 } },
  },
  stasis_warden: {
    name: 'Long web',
    description: 'The Stasis Webifier reaches twice as far',
    change: { secondary: { type: 'channel', range: 900 } },
  },
  nova_ascendant: {
    name: 'Shaped blast',
    description: "The Nova Bomb doesn't hurt its own ship",
    change: { secondary: { type: 'projectile', explode: { hurtsOwner: false } } },
  },
  basilica_dreadnought: {
    name: 'Prow guns',
    description: 'The Macrocannon Broadside fires ahead too',
    change: { primary: { type: 'projectile', sides: [90, -90, 0] } },
  },
  talon_interceptor: {
    name: 'Rock drill',
    description: 'Seeker Torpedoes fly through asteroids',
    change: { secondary: { type: 'projectile', piercesRocks: true } },
  },
  zealot_lantern: {
    name: 'Thick plasma',
    description: 'Plasma Torpedoes take two hits to shoot down',
    change: { primary: { type: 'projectile', hitPoints: 2 } },
  },
  golden_improbability: {
    name: 'Crossed wires',
    description: "The Point-of-View Gun swaps the enemy's two abilities as well",
    change: { primary: { type: 'beam', status: { kind: 'scramble' } } },
  },
  kharr_raptor: {
    name: 'Deep cloak',
    description: 'Beams go through it while it is cloaked',
    change: { secondary: { type: 'cloak', beamsPass: true } },
  },
  ravager_hulk: {
    name: 'Kidnappers',
    description:
      'Boarders carry off the crew they take, who join yours when the drones dock. Those on a drone that is shot down are lost',
    change: { secondary: { type: 'summon', captives: true } },
  },
  iron_swarm: {
    name: 'Kamikaze',
    description: 'A ship that it dies ramming takes 8 more damage',
    change: { secondary: { type: 'buff', kamikaze: 8 } },
  },
  variable_kestrel: {
    name: 'Guardian shield',
    description:
      'Shields on its left and right in Guardian mode soak up 3 damage, and are whole again after each change',
    change: { secondary: { type: 'transform', sideShield: { soaks: 3, arc: 120 } } },
  },
  starwing_brawler: {
    name: 'Tears',
    description:
      'Each pivot leaves a tear in spacetime that slows enemy ships, shots and drones. Three can be open at once',
    change: {
      secondary: { type: 'maneuver', tear: { radius: 110, duration: 8, most: 3, pace: 0.35, color: '#a98bff' } },
    },
  },
  bastion_carrier: {
    name: 'Fighter screen',
    description:
      'With no more fighters to launch, the button calls them back to shoot down missiles and drones, and sends them out again',
    change: { secondary: { type: 'summon', recall: true } },
  },
  ragnarok_ark: {
    name: 'Flak charge',
    description:
      'With no enemy in range, the Transporter Charge goes off beside the Ark and clears shots and drones away',
    change: { secondary: { type: 'projectile', flakAtHome: 130 } },
  },
  fold_navigator: {
    name: 'Round trip',
    description: 'Press again within three seconds of a fold to go back to where you came from, for no energy',
    change: { secondary: { type: 'teleport', wayBack: 3 } },
  },
  polite_disagreement: {
    name: 'Last word',
    description: 'Setting off the Effector sends every circling knife at the enemy at once, however far away',
    change: { secondary: { type: 'area', throwsKnives: true } },
  },
  hive_kraken: {
    name: 'Rock eater',
    description: 'It eats the asteroids it runs into nose first, and gets crew back for each',
    change: { gear: { maw: { crew: 1, arc: 120 } } },
  },
  hex_bloom: {
    name: 'Seeker pods',
    description: 'Caustic Missiles leave the ship toward the nearest enemy, whichever way it points',
    change: { primary: { type: 'projectile', aimsItself: true } },
  },
};

/** The keys both players had until they could pick them. */
const KEYS_BEFORE: readonly PlayerKeys[] = [
  { thrust: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', primary: 'KeyF', secondary: 'KeyG' },
  {
    thrust: 'ArrowUp',
    down: 'ArrowDown',
    left: 'ArrowLeft',
    right: 'ArrowRight',
    primary: 'Period',
    secondary: 'Slash',
  },
];

const NEST_BEFORE =
  'A beast as old as the stars around it guards its eggs here, and it is twice as hard to kill as others of its kind. Between them lie the wrecks of all who came before you.';
const NEST_NOW =
  'A beast as old as the stars around it guards its eggs here, and it is harder to kill than others of its kind. Between them lie the wrecks of all who came before you.';

export interface MigrateResult {
  files: TweakFiles;
  version: number;
  warnings: string[];
  changed: boolean;
  /** What the tweaks said about things that are the player's own settings now. */
  settings: MovedSettings;
  /** Made by a newer build than this one. */
  newer?: boolean;
}

/** Bring tweaks saved at `version` up to the current format. */
export function migrateTweaks(
  files: TweakFiles | null | undefined,
  version = 1,
  migrations = MIGRATIONS,
): MigrateResult {
  const current = 1 + migrations.length;
  const warnings: string[] = [];
  if (!Number.isInteger(version) || version < 1) version = 1;
  if (version > current) {
    return {
      files: {},
      version: current,
      warnings: [
        'Your saved config tweaks come from a newer version of the game, so they are off. Reload once the game updates.',
      ],
      changed: false,
      settings: {},
      newer: true,
    };
  }
  const out = structuredClone(files ?? {});
  let settings: MovedSettings = {};
  for (let v = version; v < current; v++) {
    const step = migrations[v - 1];
    try {
      const m = new Migrator(out, (w) => warnings.push(w));
      step.run(m);
      settings = { ...settings, ...m.settings };
    } catch (e) {
      // A migration that can't cope with what it found: drop everything rather than load a half-converted mess.
      return {
        files: {},
        version: current,
        warnings: [
          `Your config tweaks couldn't be updated to the new config format (${step.note}: ${(e as Error).message}), so they were removed.`,
        ],
        changed: true,
        settings: {},
      };
    }
  }
  return { files: out, version: current, warnings, changed: version !== current, settings };
}
