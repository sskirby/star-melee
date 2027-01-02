// Loads and checks every JSON file under config/, with the player's tweaks if the reader puts them on top
// (tweakedReadJson, src/config/tweaks.ts), and fills in what a ship leaves out.

import { deepMerge, listed } from '../maths/util.ts';
import { ABILITY_DEFAULTS, BURST_DEFAULTS, SHIP_DEFAULTS } from './config-defaults.ts';
import {
  checkFile,
  ConfigError,
  describeProblems,
  problemText,
  solidColors,
  suggest,
  withoutTyped,
  type ConfigFileKind,
  type Problem,
} from './schema.ts';
import { FALLBACK_HULL, HULL_TYPES, isHullType } from './hull-names.ts';
import { boundKeys, isKeyName, suggestKey } from './key-names.ts';
import { canShareKey, GAME_KEYS_IN_ORDER } from './key-priority.ts';
import { ABILITY_TYPES, SLOTS } from './abilities/index.ts';
import { shotsPerUse } from './abilities/projectile.ts';
import type {
  Ability,
  BeamAbility,
  Config,
  Json,
  PowerUpKind,
  ProjectileAbility,
  ReadJson,
  ShipConfig,
  ShipList,
  FittedShip,
  ShipSignature,
} from './types.ts';
import type { CampaignConfig, CampaignGuards, CampaignPlace, CampaignStep } from './campaign-types.ts';
import {
  canComeUp,
  countsInCampaign,
  type GuardedAt,
  hasTask,
  missionAtPlace,
  missionInQuest,
  TASKS,
} from './campaign-missions.ts';
import { changedTasks, pveMissions, TEAM_MISSIONS } from './mission-rules.ts';
import type { MissionConfig, MissionTasks, TaskChanges, TugConfig } from './mission-types.ts';
import { SURPRISE } from './reserved-ids.ts';
import {
  campaignRules,
  kindsOf,
  isSolid,
  wreckOf,
  captainsOption,
  isTrial,
  speaksOfShip,
  startsOf,
  stepKinds,
} from './campaign-rules.ts';

/** A ship's JSON with every missing field filled in from the defaults. */
export function normalizeShip(raw: unknown): ShipConfig {
  const ship = deepMerge(SHIP_DEFAULTS, raw) as ShipConfig;
  for (const slot of ['primary', 'secondary'] as const) {
    const ab = ship[slot];
    if (!ab) continue;
    if (!Object.hasOwn(ABILITY_DEFAULTS, ab.type)) {
      throw new Error(
        `Ship "${ship.id}" ${slot}: unknown ability type "${ab.type}". Use one of ${ABILITY_TYPES.join(', ')}.`,
      );
    }
    ship[slot] = normalizeAbility(ab);
  }
  // Someone who gives a ship more crew means it to hold them.
  if (ship.crewMax !== undefined && ship.crewMax < ship.crew) ship.crewMax = ship.crew;
  if (!ship.id) throw new Error('Every ship needs an "id".');
  return ship;
}

function normalizeAbility(raw: Ability): Ability {
  const ab = deepMerge(ABILITY_DEFAULTS[raw.type], raw) as Ability;
  if (ab.type === 'projectile' && ab.burst) ab.burst = { ...BURST_DEFAULTS, ...(ab.burst as object) };
  return ab;
}

/**
 * Load, check and fill in every config file. `readJson` reads a path relative to the project root.
 * Throws a ConfigError if a file holds something the game can't be played with. `onHarmless` gets
 * what else is wrong, if anything: settings, keys and hulls the game doesn't know, and settings that contradict each other.
 */
export function loadConfig(readJson: ReadJson, onHarmless?: (problems: Problem[]) => void): Config {
  const problems: Problem[] = [];
  const read = <T>(kind: ConfigFileKind, path: string): T => {
    const file = readJson(path),
      { value, found } = kind === 'ship' ? checkShip(file, path) : { value: file, found: checkFile(kind, file, path) };
    problems.push(...found);
    return solidColors(kind, value as T);
  };
  const refuse = () => {
    const serious = problems.filter((p) => !p.harmless);
    if (serious.length) throw new ConfigError(describeProblems(serious), describeProblems(serious.map(withoutTyped)));
  };
  const [game, controls, index, sound, net, teams, gauntlet, campaign, missions] = [
    read<Config['game']>('game', 'config/game.json'),
    read<Config['controls']>('controls', 'config/controls.json'),
    read<ShipList>('shipList', 'config/ships/index.json'),
    read<Config['sound']>('sound', 'config/sound.json'),
    read<Config['net']>('net', 'config/net.json'),
    read<Config['teams']>('teams', 'config/teams.json'),
    read<Config['gauntlet']>('gauntlet', 'config/gauntlet.json'),
    read<Config['campaign']>('campaign', 'config/campaign.json'),
    read<Config['missions']>('missions', 'config/missions.json'),
  ];
  refuse(); // before the ship ids go into file paths
  const raw = index.ships.map((id) => read<unknown>('ship', `config/ships/${id}.json`));
  refuse();
  problems.push(...sharedIds(index.ships, raw));
  refuse();
  const config: Config = {
    game,
    controls,
    ships: raw.map(normalizeShip),
    sound: withoutNotes(sound),
    net,
    teams,
    gauntlet,
    campaign,
    missions,
  };
  problems.push(...tooManyShots(index.ships, config.ships), ...noMissionToPick(missions));
  refuse();
  problems.push(
    ...dropWrongSignatures(index.ships, config.ships),
    ...uselessKeys(controls),
    ...unknownHulls(index.ships, config.ships),
    ...contradictions(config),
  );
  if (problems.length) onHarmless?.(problems);
  return config;
}

/** What is wrong with a ship's file, and its contents. The game can do without a signature, so one that is wrong or not whole doesn't keep a player out: it is left out. */
function checkShip(value: Json, path: string): { value: Json; found: Problem[] } {
  const found = checkFile('ship', value, path);
  const inSignature = ({ where }: Problem) => where === `${path}: signature` || where.startsWith(`${path}: signature.`);
  const wrong = found.filter((p) => !p.harmless && inSignature(p));
  if (!wrong.length) return { value, found };
  const { signature: _, ...rest } = value as ShipConfig;
  // (Checked again: the check looks no further than the first hundred mistakes, which may all have been in there.)
  return {
    value: rest,
    found: [...checkFile('ship', rest, path), ...wrong.map((p) => ({ ...p, harmless: true }))],
  };
}

/** Notes (names that start with _) are never checked, so no event may play one as a sound. */
function withoutNotes(sound: Config['sound']): Config['sound'] {
  const strip = <T>(named: Record<string, T>) =>
    Object.fromEntries(Object.entries(named).filter(([name]) => !name.startsWith('_')));
  return { ...sound, sounds: strip(sound.sounds), events: strip(sound.events) };
}

/** Every ship is looked up by the id in its file, so no two can have the same one. */
function sharedIds(files: string[], ships: unknown[]): Problem[] {
  const owner = new Map<string, string>();
  return ships.flatMap((ship, i) => {
    const { id } = ship as ShipConfig,
      first = owner.get(id);
    if (first === undefined) {
      owner.set(id, files[i]);
      return [];
    }
    return [
      {
        where: `config/ships/${files[i]}.json: id`,
        message: `must be this ship's own: config/ships/${first}.json has "${id}" too`,
        typed: `"${id}"`,
      },
    ];
  });
}

/** Keys that do nothing, as no key has that name, or that are given two things to do. */
function uselessKeys(controls: Config['controls']): Problem[] {
  const keys = [
    ...controls.players.flatMap((keys, i) =>
      boundKeys(keys).map(([use, key]) => ({ use: `players[${i}].${use}`, key, game: undefined })),
    ),
    ...GAME_KEYS_IN_ORDER.map((use) => ({ use, key: controls[use], game: use })),
  ];
  const usedBy = new Map<string, (typeof keys)[number]>();
  return keys.flatMap((one) => {
    const { use, key, game } = one;
    if (key === undefined) return [];
    const problem = (message: string, typed?: string) => [
      { where: `config/controls.json: ${use}`, message, harmless: true, ...(typed && { typed }) },
    ];
    if (!isKeyName(key)) return problem(`is "${key}", which is not the name of a key${suggestKey(key)}`, `"${key}"`);
    const other = usedBy.get(key);
    if (other !== undefined && (use === 'ark' || use === 'retreat')) return []; // (it goes without one, and says so in the fight: whoever has given its key to something else may not even know it)
    if (other?.game && game && canShareKey(other.game, game)) return [];
    if (other !== undefined) return problem(`is "${key}", the same key as ${other.use}`);
    if (key === 'Escape' && use !== 'pause') return problem('is "Escape", which always pauses too'); // (ScreenKeys)
    usedBy.set(key, one);
    return [];
  });
}

/** The most shots one use of an ability may make, as many as a `Count` may be: far above any use, so that a slip can't freeze the page. */
const MOST_SHOTS = 500;

/** Abilities whose numbers of shots, each within its own limit, multiply to far too many. */
function tooManyShots(files: string[], ships: ShipConfig[]): Problem[] {
  return ships.flatMap((ship, i) =>
    SLOTS.flatMap((slot): Problem[] => {
      const ab = ship[slot];
      if (ab?.type !== 'projectile') return [];
      const shots = shotsPerUse(ab);
      return shots > MOST_SHOTS
        ? [
            {
              where: `config/ships/${files[i]}.json: ${slot}`,
              message: `makes ${shots} shots each time it is used (shards counted too), and must make at most ${MOST_SHOTS}`,
            },
          ]
        : [];
    }),
  );
}

/** Takes the signature off every ship that can't have it. Returns why. */
function dropWrongSignatures(files: string[], ships: ShipConfig[]): Problem[] {
  return ships.flatMap((ship, i) => {
    const wrong = wrongSignature(files[i], ship);
    if (wrong.length) delete ship.signature;
    return wrong;
  });
}

/** What keeps a ship from having its signature: it may be made for an ability that a tweak has changed. The game does without it then. */
function wrongSignature(file: string, ship: ShipConfig): Problem[] {
  if (!ship.signature) return [];
  const { change } = ship.signature;
  const say = (message: string): Problem[] => [
    { where: `config/ships/${file}.json: signature`, message, harmless: true },
  ];
  const other = SLOTS.find((slot) => change[slot] && change[slot].type !== ship[slot]?.type);
  if (other)
    return say(
      `is for an ability of the type "${change[other]!.type}", and the ship ${ship[other] ? `has a ${other} of the type "${ship[other].type}"` : `has no ${other}`}, so it goes without`,
    );
  const { gear: _, ...abilities } = change; // (a ship's own file has none, so the check of one knows of none)
  const wrong = newlyWrong(file, ship, withChange(ship, abilities));
  return wrong
    ? say(`doesn't go with the ship's abilities, so it goes without: ${wrong}`).map((p) => ({ ...p, typed: wrong }))
    : [];
}

/** The first thing that is wrong with a ship after a change, and wasn't before it. */
function newlyWrong(file: string, ship: ShipConfig, changed: ShipConfig): string | undefined {
  const wrongWith = (s: ShipConfig) => [...checkFile('ship', s, 'ship'), ...tooManyShots([file], [s])].map(problemText),
    before = new Set(wrongWith(ship));
  return wrongWith(changed).find((text) => !before.has(text));
}

function unknownHulls(files: string[], ships: ShipConfig[]): Problem[] {
  return ships.flatMap(({ model: { type } }, i) =>
    isHullType(type)
      ? []
      : [
          {
            where: `config/ships/${files[i]}.json: model.type`,
            harmless: true,
            message: `is ${JSON.stringify(type.slice(0, 40))}, which is not a hull the game has, so the ship looks like a ${FALLBACK_HULL}${suggest(type, [...HULL_TYPES])}`,
          },
        ],
  );
}

const POWER_UP_MULTIPLIERS = [
  'damageMultiplier',
  'regenMultiplier',
  'thrustMultiplier',
  'maxSpeedMultiplier',
  'turnMultiplier',
] as const satisfies (keyof PowerUpKind)[];

/** Settings that are fine on their own but not together, which a schema can't say. (The two ends of a range are checked by its type: checkValue.) None stops the game. The first few are shown, in this order. */
const contradictions = (config: Config): Problem[] => [
  ...rangesBackToFront(config),
  ...oddArenaRules(config.game),
  ...uselessUpgrades(config.gauntlet),
  ...unknownMissions(config),
  ...emptyLimpets(config.ships),
  ...repeatedIds('campaign', 'places', config.campaign.places, 'which is then used for both'),
  ...repeatedIds('campaign', 'terrain', config.campaign.terrain, 'which is then used for both'),
  ...uselessBesideMarkets(config.campaign),
  ...uselessOptions(config.campaign),
  ...uselessTwists(config),
  ...oddWrecks(config.campaign),
  ...driftingBodies(config.campaign),
  ...gatesWithoutTwoEnds(config.campaign),
  ...oddArkMods(config.campaign),
  ...oddStarts(config.campaign),
  ...missingRaiders(config.campaign),
  ...repeatedImprovements(config),
  ...oddQuests(config),
  ...oddFactions(config.campaign),
  ...shortTugLine(config),
  ...oddMissions(config),
  ...oddGauntletMissions(config),
  ...unknownShips('campaign', shipsInCampaign(config.campaign), config.ships),
  ...unknownShips('missions', shipsInMissions(config.missions), config.ships),
  ...uselessAbilitySettings(config.ships),
  ...oddPowerUps(config.game),
];

/** Something wrong that doesn't stop the game. */
const harmless = (where: string, message: string): Problem => ({ where, message, harmless: true });

/** Says what is wrong with a field, by its path from whatever is being looked at. */
type Say = (field: string, message: string) => void;

/** Adds what it is told to `problems`, as something that doesn't stop the game. `at`: the file, and the path to what is being looked at. */
const sayTo =
  (problems: Problem[], at: string): Say =>
  (field, message) => {
    problems.push(harmless(`${at}${field}`, message));
  };

/** Which of the things in this `list` of a file have the id of one before them, and what comes of it (`so`). */
const repeatedIds = (file: string, list: string, things: readonly { id: string }[], so: string): Problem[] =>
  things.flatMap(({ id }, i) => {
    const first = things.findIndex((one) => one.id === id);
    return first < i
      ? [harmless(`config/${file}.json: ${list}[${i}].id`, `is the same as ${list}[${first}].id, ${so}`)]
      : [];
  });

function rangesBackToFront({ game, net, teams, campaign }: Config): Problem[] {
  const { asteroids, match, render } = game,
    { enemyWing, ambushes } = campaign;
  const pairs: [file: string, low: string, high: string, range: [number, number]][] = [
    ['game', 'asteroids.minRadius', 'asteroids.maxRadius', [asteroids.minRadius, asteroids.maxRadius]],
    ['game', 'match.gate.openSeconds', 'match.gate.waitSeconds', [match.gate.openSeconds, match.gate.waitSeconds]],
    [
      'game',
      'render.camera.minViewHeight',
      'render.camera.maxViewHeight',
      [render.camera.minViewHeight, render.camera.maxViewHeight],
    ],
    ['campaign', 'enemyWing.two', 'enemyWing.three', [enemyWing.two, enemyWing.three]],
    ['campaign', 'ambushes.warning', 'ambushes.after', [ambushes.warning, ambushes.after]],
    ['teams', 'minBudget', 'maxBudget', [teams.minBudget, teams.maxBudget]],
    ['teams', 'minBudget', 'defaultBudget', [teams.minBudget, teams.defaultBudget]],
    ['teams', 'defaultBudget', 'maxBudget', [teams.defaultBudget, teams.maxBudget]],
    ['net', 'minInputDelayMs', 'maxInputDelayMs', [net.minInputDelayMs, net.maxInputDelayMs]],
  ];
  return pairs.flatMap(([file, low, high, [from, to]]) =>
    from > to ? [harmless(`config/${file}.json: ${low}`, `(${from}) must not be more than ${high} (${to})`)] : [],
  );
}

/** Special rules of a melee that share an id, or have the one that stands for any. */
function oddArenaRules({ arenaRules }: Config['game']): Problem[] {
  const problems: Problem[] = [],
    ids = arenaRules.map((r) => r.id);
  ids.forEach((id, i) => {
    const say = sayTo(problems, `config/game.json: arenaRules[${i}].`);
    if (id === SURPRISE) say('id', `is "${SURPRISE}", which stands for any of them, so it is never the only one`);
    else if (ids.indexOf(id) < i)
      say('id', `is the same as arenaRules[${ids.indexOf(id)}].id, which is then used for both`);
  });
  return problems;
}

/** Upgrades of the gauntlet that share an id, or do nothing. */
function uselessUpgrades({ upgrades }: Config['gauntlet']): Problem[] {
  const problems = repeatedIds('gauntlet', 'upgrades', upgrades, 'so the two share one limit');
  upgrades.forEach((u, i) => {
    if (!u.multiply && !Object.keys(u.fit ?? {}).length)
      problems.push(
        harmless(
          `config/gauntlet.json: upgrades[${i}]`,
          `("${u.name.slice(0, 40)}") does nothing, so it is never offered: it needs multiply or fit`,
        ),
      );
  });
  return problems;
}

/** Missions and bosses of the gauntlet, and missions of the campaign, that aren't there. */
function unknownMissions({ gauntlet, campaign, missions }: Config): Problem[] {
  const problems: Problem[] = [],
    known = missions.list.map((m) => m.id);
  const check = (where: string, id: string, file = 'gauntlet', instead = 'a plain fight comes in its place') => {
    if (!known.includes(id))
      problems.push({
        where: `config/${file}.json: ${where}.id`,
        message: `("${id.slice(0, 40)}") is not a mission, so ${instead}: one of ${known.join(', ')}`,
        typed: known.join(', '),
        harmless: true,
      });
  };
  const checkGuards = (where: string, guards?: CampaignGuards) => {
    if (guards?.mission)
      check(
        `${where}.guards.mission`,
        guards.mission.id,
        'campaign',
        'all there is to do is to beat its guards, if it has any',
      );
  };
  gauntlet.missions.forEach(({ id }, i) => check(`missions[${i}]`, id));
  campaign.places.forEach(({ options }, i) =>
    options.forEach(({ guards }, k) => checkGuards(`places[${i}].options[${k}]`, guards)),
  );
  campaign.quests.list.forEach(({ steps }, i) =>
    steps.forEach(({ fight }, k) => checkGuards(`quests.list[${i}].steps[${k}].fight`, fight?.guards)),
  );
  gauntlet.fights.forEach(({ stops, boss }, i) => {
    const say = sayTo(problems, `config/gauntlet.json: fights[${i}].`);
    if (boss) check(`fights[${i}].boss`, boss.id);
    if (stops?.includes('boss') && !boss)
      say('stops', 'has a boss, but no `boss` says which, so a ship comes in its place');
    if (stops?.includes('mission') && !gauntlet.missions.length)
      say('stops', 'has a mission, but there are no `missions`, so a ship comes in its place');
  });
  return problems;
}

/** Limpets that do nothing to the ship they are on. */
const emptyLimpets = (ships: readonly ShipConfig[]): Problem[] =>
  ships.flatMap((ship) =>
    SLOTS.flatMap((slot) => {
      const ab = ship[slot];
      return ab?.type === 'summon' && ab.drone === 'limpet' && !ab.limpet
        ? [
            harmless(
              `config/ships/${ship.id}.json: ${slot}.limpet`,
              'is missing, so its limpets do nothing: it says how much each slows a ship, and how many one can carry',
            ),
          ]
        : [];
    }),
  );

/** What problems there are with each option of the places on the map. */
function checkOptions(
  { places }: CampaignConfig,
  check: (place: CampaignPlace, k: number, say: Say) => void,
): Problem[] {
  const problems: Problem[] = [];
  places.forEach((place, i) =>
    place.options.forEach((_, k) =>
      check(place, k, sayTo(problems, `config/campaign.json: places[${i}].options[${k}].`)),
    ),
  );
  return problems;
}

/** All that an option can do besides opening a market, which is always open. */
const BESIDE_MARKET = [
  'guards',
  'gives',
  'uncovers',
  'calms',
  'tells',
  'trades',
  'slows',
  'holds',
  'quest',
] as const satisfies (keyof CampaignPlace['options'][number])[];

const uselessBesideMarkets = (campaign: CampaignConfig): Problem[] =>
  checkOptions(campaign, ({ options }, k, say) => {
    if (!options[k].market) return;
    for (const field of BESIDE_MARKET)
      if (options[k][field]) say(field, 'does nothing beside a market, which is always open');
    if (options.findIndex((o) => o.market) < k) say('market', 'does nothing, as the place has a market already');
  });

/** Captains, trades and trials (src/config/campaign-rules.ts) at places that can't have them, and what goes unused beside them. */
const uselessOptions = (campaign: CampaignConfig): Problem[] =>
  checkOptions(campaign, (place, k, say) => {
    const { guards, trades, tells, holds, gives, uncovers, calms, slows, quest, market } = place.options[k],
      duel = captainsOption(place);
    if (market) return;
    if (guards?.joins && duel !== k)
      say(
        'guards.joins',
        duel < 0
          ? 'needs a place without `moves`, `duel` and one ship ([1, 1]), and no `chance`, `same` or `mission`, or it does nothing'
          : 'does nothing, as the place has a captain already',
      );
    if ((trades || duel === k) && (tells || holds || gives || uncovers || calms || slows || quest))
      say(trades ? 'trades' : 'guards.joins', 'leaves no room for anything else that the option does');
    if (trades && (guards || duel < 0))
      say(
        'trades',
        guards ? 'does nothing with guards' : 'does nothing without a captain: a duel with `joins` among the options',
      );
    if (guards?.lends && !isTrial(place, k))
      say(
        'guards.lends',
        'needs a place without `moves`, `duel` and one ship ([1, 1]), and no `holds`, `chance`, `same`, `joins`, `multiply`, `platforms`, `ambush` or `mission`, or it does nothing',
      );
    if (tells && quest) say('tells', 'does nothing beside a quest');
  });

/** What a fight with guards can be about besides beating them, where that does nothing. */
const uselessTwists = (config: Config): Problem[] =>
  checkOptions(config.campaign, ({ options }, k, say) => {
    const { guards, givesForAll } = options[k],
      mission = missionAtPlace(campaignRules(config), guards);
    if (givesForAll && !mission?.tasks.convoy) say('givesForAll', 'does nothing without a convoy to stop');
    if (!guards) return;
    checkGuardsMission(config, guards, 'place', (field, message) => say(`guards.${field}`, message));
    if (guards.ambush && hasTask(mission))
      say('guards.ambush', 'does nothing with mission: a fight has one twist at a time');
    if (guards.same && !options[k - 1]?.guards)
      say('guards.same', 'does nothing, as there is no option with guards before it');
  });

/** The wreck that comes in the place of another (`insteadOf`), and what only an option of it can have. */
function oddWrecks(campaign: CampaignConfig): Problem[] {
  const problems: Problem[] = [];
  campaign.places.forEach((p, i) => {
    const say = sayTo(problems, `config/campaign.json: places[${i}].`);
    if (p.insteadOf !== undefined) {
      if (campaign.places.findIndex((o) => o.insteadOf !== undefined) < i)
        say('insteadOf', 'does nothing, as another place has it already');
      else if (!wreckOf(campaign))
        say(
          'insteadOf',
          `is "${p.insteadOf}", which is not a place that every map has and that is no homeworld, so this one never comes`,
        );
      if (p.count) say('count', 'does nothing beside insteadOf, as there is one wreck at most');
    }
    p.options.forEach((o, k) => {
      if (o.left && p.insteadOf === undefined)
        say(`options[${k}].left`, 'does nothing at a place without insteadOf, so the option is never there');
    });
  });
  return problems;
}

const driftingBodies = ({ terrain }: CampaignConfig): Problem[] =>
  terrain.flatMap((t, i) =>
    t.drifts && isSolid(t)
      ? [
          harmless(
            `config/campaign.json: terrain[${i}].drifts`,
            'does nothing with blocks or leads: only what the ark can be in drifts',
          ),
        ]
      : [],
  );

function gatesWithoutTwoEnds({ places }: CampaignConfig): Problem[] {
  const gates = places.filter((p) => p.gate).reduce((sum, p) => sum + p.count, 0);
  return gates && gates !== 2
    ? [harmless('config/campaign.json: places', `have ${gates} with \`gate\`, and a gate has two ends`)]
    : [];
}

/** What is wrong with this id of a mod of the ark, in this field, if there is no such mod. */
const unknownMod = ({ arkMods }: CampaignConfig, id: string, field: string): Problem[] =>
  arkMods.list.some((m) => m.id === id)
    ? []
    : [harmless(`config/campaign.json: ${field}`, `is "${id}", which is not the id of one of arkMods.list`)];

/** Mods of the ark that share an id, or name one that isn't there. */
function oddArkMods(campaign: CampaignConfig): Problem[] {
  const { list, pairs } = campaign.arkMods;
  return [
    ...repeatedIds('campaign', 'arkMods.list', list, 'which is then the only one of them'),
    ...list.flatMap(({ offWith = [] }, i) =>
      offWith.flatMap((id, k) => unknownMod(campaign, id, `arkMods.list[${i}].offWith[${k}]`)),
    ),
    ...pairs.flatMap(({ needs }, i) =>
      Object.keys(needs).flatMap((id) => unknownMod(campaign, id, `arkMods.pairs[${i}].needs`)),
    ),
  ];
}

function oddStarts(campaign: CampaignConfig): Problem[] {
  const problems: Problem[] = [],
    factions = campaign.factions.list;
  const startIds = startsOf({ ...campaign, starts: [] })
    .concat(campaign.starts)
    .map((s) => s.id);
  campaign.starts.forEach(({ id, mods = [], ships, ace, patron, unlock }, i) => {
    const say = sayTo(problems, `config/campaign.json: starts[${i}].`);
    if (startIds.indexOf(id) <= i) say('id', `is "${id}", which another start has, so this one is left out`);
    mods.forEach((mod, k) => problems.push(...unknownMod(campaign, mod, `starts[${i}].mods[${k}]`)));
    if (ace && !ships.length) say('ace', 'needs a ship in ships');
    if (patron !== undefined && factions.length && !factions.some((f) => f.id === patron))
      say('patron', `is "${patron}", which is not the id of one of factions.list, so this start is left out`);
    if (unlock?.by === 'trust' && patron === undefined)
      say('unlock.by', 'is "trust", which needs a patron to say whose');
  });
  return problems;
}

/** Can ships from this kind of place go after the ark: does it move, with guards? */
const sendsRaiders = (place: CampaignPlace | undefined): boolean =>
  !!place?.moves && place.options.some((o) => o.guards);

const missingRaiders = ({ raids: { by }, places }: CampaignConfig): Problem[] =>
  sendsRaiders(places.find((p) => p.id === by))
    ? []
    : [
        harmless(
          'config/campaign.json: raids.by',
          `is "${by}", which is not a place with moves and guards, so no raiders come`,
        ),
      ];

/** Improvements of the campaign's own that have the id of another, or of an upgrade of the gauntlet that blueprints take. */
function repeatedImprovements({ campaign, gauntlet }: Config): Problem[] {
  const { improvements, blueprints } = campaign;
  return improvements.flatMap(({ id }, i) => {
    const isUpgrade = blueprints.upgrades.includes(id) && gauntlet.upgrades.some((u) => u.id === id);
    return isUpgrade || improvements.findIndex((one) => one.id === id) < i
      ? [
          harmless(
            `config/campaign.json: improvements[${i}].id`,
            `is "${id}", which another improvement has, and that one is then used for both`,
          ),
        ]
      : [];
  });
}

function oddQuests(config: Config): Problem[] {
  const problems: Problem[] = [],
    { campaign, ships } = config,
    { list, oddities } = campaign.quests;
  list.forEach((card, i) => {
    const { id, ship, steps, chased, odd } = card,
      say = sayTo(problems, `config/campaign.json: quests.list[${i}].`);
    const first = list.findIndex((q) => q.id === id);
    if (first < i) say('id', `is the same as quests.list[${first}].id, which is then used for both`);
    if (ship !== undefined && ship !== 'new' && ship !== 'lost' && !ships.some((s) => s.id === ship))
      say('ship', `is "${ship}", which is not a ship in the ship list, so the quest never comes up`);
    if (ship === undefined && speaksOfShip(card))
      say('ship', 'is missing, but the quest speaks of one, so it never comes up');
    if (odd && !oddities.length) say('odd', 'does nothing without quests.oddities');
    if (chased) checkChasers(campaign, chased.by, say);
    steps.forEach((step, n) => {
      checkStep(config, step, (field, message) => say(`steps[${n}]${field}`, message));
      if (step.choose && n < steps.length - 1)
        say(`steps[${n}].choose`, 'ends the quest, so the steps after it are never played');
    });
  });
  return problems;
}

/** The kind of place (id) whose ships go after the ark in a quest. */
function checkChasers({ places }: CampaignConfig, by: string, say: Say): void {
  const chasers = places.find((p) => p.id === by);
  if (chasers?.peaceful) say('chased.by', `is "${by}", which is peaceful, so it never attacks the ark`);
  if (!sendsRaiders(chasers))
    say('chased.by', `is "${by}", which is not a place with moves and guards, so nobody comes`);
}

/** One step of a quest: where it leads, what there is to do, and the fight. */
function checkStep(config: Config, step: CampaignStep, say: Say): void {
  const { terrain } = step.go ?? {},
    lies = config.campaign.terrain.find((t) => t.id === terrain);
  if (terrain !== undefined && !lies)
    say('.go.terrain', `is "${terrain}", which is not in terrain, so the quest never comes up`);
  if (lies?.blocks) say('.go.terrain', `is "${terrain}", which the ark can't enter`);
  if (lies?.drifts) say('.go.terrain', `is "${terrain}", which drifts away from where the map marks it`);
  if (kindsOf(step).length !== 1) say('', `needs one of ${listed(stepKinds)}, so the quest never comes up`);
  if (step.fight) checkQuestFight(config, step.fight, say);
}

function checkQuestFight(config: Config, fight: NonNullable<CampaignStep['fight']>, say: Say): void {
  const { rounds, fly, guards } = fight,
    mission = missionInQuest(campaignRules(config), guards);
  if (rounds && fly !== 'first') say('.fight.rounds', 'needs fly to be "first", so the quest never comes up');
  checkGuardsMission(config, guards, 'quest', (field, message) => say(`.fight.guards.${field}`, message));
  if (!guards.ships[1] && !fight.ship && !mission?.tasks.ward)
    say('.fight.guards.ships', 'brings nobody, and there is no ship to protect, so the quest is won without a fight');
  if (guards.ambush && hasTask(mission))
    say('.fight.guards.ambush', 'does nothing with mission: a fight has one twist at a time');
}

/** The mission that guards name: whether it is for such a fight, with what it has here. */
function checkGuardsMission(config: Config, { mission: named }: CampaignGuards, at: GuardedAt, say: Say): void {
  const mission = named && config.missions.list.find((m) => m.id === named.id);
  if (!mission) return; // (unknownMissions says so)
  const tasks = TASKS.filter((task) => mission.tasks[task]);
  for (const task of tasks)
    if (!canComeUp(task, at)) say('mission.id', `is "${named.id}", whose ${task} a fight like this can't have`);
  if (!tasks.length) say('mission.id', `is "${named.id}", which has no task, so the fight only has its arena`);
  for (const field of ['first', 'every'] as const)
    if (named[field] !== undefined && !mission.tasks.holdOut)
      say(`mission.${field}`, `does nothing, as "${named.id}" has no time to hold out`);
  for (const [task, numbers] of Object.entries(named.tasks ?? {}))
    for (const number of Object.keys(numbers as object))
      if (!countsInCampaign(`tasks.${task}.${number}`))
        say(`mission.tasks.${task}.${number}`, 'does nothing in a campaign');
  checkChanges(config, mission, named.tasks, (field, message) => {
    if (countsInCampaign(field)) say(`mission.${field}`, message);
  });
}

/** Factions that share an id, and steps to their trust in the wrong order. */
function oddFactions({ factions: { list, steps } }: CampaignConfig): Problem[] {
  const problems = repeatedIds('campaign', 'factions.list', list, 'which is then the only one of them'),
    say = sayTo(problems, 'config/campaign.json: factions.steps.');
  for (const [low, high] of [
    ['small', 'middle'],
    ['middle', 'great'],
  ] as const)
    if (steps[low] > steps[high])
      say(high, `(${steps[high]}) is less than factions.steps.${low} (${steps[low]}), which comes first all the same`);
  return problems;
}

function shortTugLine({ missions: { tugs }, ships }: Config): Problem[] {
  const problems: Problem[] = [];
  checkTugLine(tugs, ships, sayTo(problems, 'config/missions.json: tugs.'));
  return problems;
}

/** Say so if the line to such a wreck snaps as soon as a ship pulls. */
function checkTugLine({ line, radius, reach, snaps }: TugConfig, ships: readonly ShipConfig[], say: Say): void {
  const farthest = Math.max(line, radius + reach) + Math.max(0, ...ships.map((s) => s.radius));
  if (snaps <= farthest)
    say(
      'snaps',
      `(${snaps}) must be more than ${farthest}, for this line, reach and radius and the biggest ship, or the line snaps as soon as it pulls`,
    );
}

/** A melee with PvE picked always has a mission, so there has to be one. */
const noMissionToPick = (missions: Config['missions']): Problem[] =>
  pveMissions(missions).length
    ? []
    : [
        {
          where: 'config/missions.json: list',
          message: 'needs at least one mission with `levels`, `foe` and `score` that is played by "pve" or "both"',
        },
      ];

/** Missions with settings that don't go together, or that leave something out. */
function oddMissions(config: Config): Problem[] {
  const problems: Problem[] = [],
    { list } = config.missions;
  list.forEach((mission, i) => {
    const say = sayTo(problems, `config/missions.json: list[${i}].`),
      same = list.findIndex((m) => m.id === mission.id);
    if (same < i) say('id', `is the same as list[${same}].id, which is then used for both`);
    oddTasks(mission.tasks, say);
    oddOwnNumbers(config, mission.tasks, say);
    oddForTeams(mission, say);
    oddEnemies(mission, say);
  });
  return problems;
}

/** What the gauntlet has in place of a mission's own, where that does nothing or doesn't go together. */
function oddGauntletMissions(config: Config): Problem[] {
  const problems: Problem[] = [];
  config.gauntlet.missions.forEach(({ id, tasks, ships, atOnce, crew, power, rocks }, i) => {
    const mission = config.missions.list.find((m) => m.id === id);
    if (!mission) return; // (unknownMissions says so)
    const say = sayTo(problems, `config/gauntlet.json: missions[${i}].`);
    for (const [field, is] of Object.entries({ ships, atOnce, crew, power, rocks }))
      if (is && !mission.levels) say(field, `does nothing, as "${id}" has no \`levels\``);
    if (mission.levels && ships?.one === 0 && isOverAtOnce({ ...mission, tasks: changedTasks(mission.tasks, tasks) }))
      say('ships', NOBODY_COMES);
    checkChanges(config, mission, tasks, say);
  });
  return problems;
}

/** What a mode has in place of the numbers of a mission's tasks, where that does nothing or doesn't go together. (What is wrong with the mission itself is said there.) */
function checkChanges(config: Config, { id, tasks }: MissionConfig, changes: TaskChanges = {}, say: Say): void {
  for (const task of Object.keys(changes))
    if (!task.startsWith('_') && !Object.hasOwn(tasks, task))
      say(`tasks.${task}`, `does nothing, as "${id}" has no such task`);
  const here = problemsOf(config, changedTasks(tasks, changes)),
    everywhere = problemsOf(config, tasks).map(({ message }) => message);
  for (const { field, message } of here) if (!everywhere.includes(message)) say(field, message);
}

/** What is wrong with these tasks, whoever has them. */
function problemsOf(config: Config, tasks: MissionTasks): { field: string; message: string }[] {
  const problems: { field: string; message: string }[] = [],
    say: Say = (field, message) => problems.push({ field, message });
  oddTasks(tasks, say);
  oddOwnNumbers(config, tasks, say);
  return problems;
}

/** What tasks have in place of `tugs`, `convoys` and `wards`, if it can't be. */
function oddOwnNumbers({ missions: { tugs }, ships }: Config, tasks: MissionTasks, say: Say): void {
  for (const task of ['tugOfWar', 'towJob'] as const) {
    const wreck = tasks[task]?.wreck;
    if (wreck && Object.keys(wreck).length)
      checkTugLine({ ...tugs, ...wreck }, ships, (field, message) => say(`tasks.${task}.wreck.${field}`, message));
  }
  const { ward } = tasks;
  if (ward?.ship !== undefined && !ships.some((s) => s.id === ward.ship)) say('tasks.ward.ship', notAShip(ward.ship));
}

/** A mission for two teams that they can't pick, or that nothing tells them about. */
function oddForTeams({ id, playedBy, tasks }: MissionConfig, say: Say): void {
  if (playedBy === 'pve') return;
  if (!TEAM_MISSIONS.some((one) => one === id))
    say('playedBy', `is "${playedBy}", but for now two teams can only pick ${TEAM_MISSIONS.join(', ')}`);
  const { ward, holdOut, tugOfWar, towJob, convoy } = tasks;
  if (ward) say('tasks.ward', 'is not for two teams: nothing tells them about it');
  else if (holdOut && !(tugOfWar || towJob || convoy))
    say('tasks.holdOut', 'is not for two teams: nothing tells them about it');
}

/** Tasks that a fight can't have together, and numbers that only one side can reach. */
function oddTasks({ tugOfWar, towJob, convoy, ward, holdOut }: MissionTasks, say: Say): void {
  const [first, ...others] = Object.entries({ tugOfWar, towJob, convoy, holdOut }).flatMap(([id, is]) =>
    is ? [id] : [],
  );
  for (const other of others) say(`tasks.${other}`, `does nothing with ${first}: a fight has one task at a time`);
  if (ward && !holdOut?.toTheEnd)
    say('tasks.ward', 'needs holdOut with toTheEnd, or it is never said when the ship is safe');
  if (towJob && towJob.burned > towJob.wrecks)
    say(
      'tasks.towJob.burned',
      `(${towJob.burned}) is more than tasks.towJob.wrecks (${towJob.wrecks}), so all of them have to burn up`,
    );
  if (convoy && convoy.stop > convoy.transports)
    say(
      'tasks.convoy.stop',
      `(${convoy.stop}) is more than tasks.convoy.transports (${convoy.transports}), so the attackers have to stop them all`,
    );
}

/** Enemies that never come, or not when it says. */
function oddEnemies(mission: MissionConfig, say: Say): void {
  const { playedBy, levels, foe, score, first, every, flagship, monster } = mission;
  if (levels && !(foe && score)) say('levels', 'need `foe` and `score`, or no enemies come');
  if (playedBy !== 'teams' && !levels)
    say(
      'playedBy',
      `is "${playedBy}", but it has no \`levels\`, so there are no enemies and it can't be picked for that`,
    );
  if (first !== undefined && every === undefined) say('first', 'does nothing without every');
  if (flagship && monster) say('monster', 'does nothing beside flagship: a mission has one huge ship');
  if (levels?.some((l) => !l.ships.one) && isOverAtOnce(mission)) say('levels', NOBODY_COMES);
}

const NOBODY_COMES = 'has no ships for one player, whose fight is then over at once';

/** Is a fight of this mission over at once if no ordinary enemies come? */
const isOverAtOnce = ({ flagship, monster, tasks }: MissionConfig): boolean =>
  !flagship && !monster && !tasks.ward && !tasks.holdOut?.toTheEnd;

/** A ship that a config file names, and where. */
type NamedShip = [where: string, id: string];

function shipsInCampaign(campaign: CampaignConfig): NamedShip[] {
  const { ark, start, starts, dominion, sizes, flagship, factions, places, quests } = campaign;
  return [
    ...namedIn('start.ships', start.ships),
    ...starts.flatMap((s, i) => namedIn(`starts[${i}].ships`, s.ships)),
    ...namedIn('dominion', dominion),
    ...Object.entries(sizes).flatMap(([size, theirs]) => namedIn(`sizes.${size}.dominion`, theirs.dominion)),
    ['ark.ship', ark.ship],
    ...factions.list.flatMap(({ ships }, i) =>
      Object.entries(ships).flatMap(([size, ids]) => namedIn(`factions.list[${i}].ships.${size}`, ids)),
    ),
    ['flagship.ship', flagship.ship],
    ...namedIn('flagship.escorts.from', flagship.escorts.from),
    ...places.flatMap(({ options }, i) =>
      options.flatMap(({ guards }, k) => namedIn(`places[${i}].options[${k}].guards.from`, guards?.from)),
    ),
    ...quests.list.flatMap(({ steps }, i) =>
      steps.flatMap(({ fight }, k) => namedIn(`quests.list[${i}].steps[${k}].fight.guards.from`, fight?.guards.from)),
    ),
  ];
}

/** A whole list of them. */
const namedIn = (list: string, ids: readonly string[] = []): NamedShip[] => ids.map((id, i) => [`${list}[${i}]`, id]);

const shipsInMissions = ({ wards, list }: Config['missions']): NamedShip[] => [
  ['wards.ship', wards.ship],
  ...list.flatMap(({ monster }, i): NamedShip[] => (monster ? [[`list[${i}].monster.ship`, monster.ship]] : [])),
];

const notAShip = (id: string): string => `is "${id}", which is not a ship in the ship list`;

function unknownShips(file: string, named: readonly NamedShip[], ships: readonly ShipConfig[]): Problem[] {
  return named
    .filter(([, id]) => !ships.some((s) => s.id === id))
    .map(([where, id]) => harmless(`config/${file}.json: ${where}`, notAShip(id)));
}

/** Settings of abilities that do nothing without another, or with it. */
function uselessAbilitySettings(ships: readonly ShipConfig[]): Problem[] {
  const problems: Problem[] = [];
  for (const { id, ...ship } of ships)
    for (const slot of SLOTS) {
      const ab = ship[slot],
        say = sayTo(problems, `config/ships/${id}.json: ${slot}.`);
      if (ab?.type === 'beam') checkBeam(ab, say);
      if (ab?.type === 'channel' && ab.trackArc > 0 && !(ab.damagePerSecond > 0 && !ab.trail))
        say('trackArc', 'does nothing without damagePerSecond, or with a trail');
      if (ab?.type === 'projectile') checkTrigger(ab, say);
    }
  return problems;
}

function checkBeam(ab: BeamAbility, say: Say): void {
  for (const field of ['everyShot', 'everyAsteroid'] as const)
    if (ab[field] && !ab.autoAim) say(field, 'does nothing without autoAim');
  if (ab.glowRadius > 0 && !ab.chargeTime && !ab.firesOnRelease) say('glowRadius', 'does nothing without chargeTime');
  if (ab.glowCost > 0 && !ab.glowRadius) say('glowCost', 'does nothing without glowRadius');
}

/** The distance that sets off a bomb. */
function checkTrigger({ explode, fuse }: ProjectileAbility, say: Say): void {
  if (!explode?.proximity) return;
  const { proximity, radius } = explode;
  if (fuse) say('explode.proximity', 'does nothing with a fuse');
  if (proximity > radius)
    say('explode.proximity', `(${proximity}) must not be more than explode.radius (${radius}); the rest does nothing`);
}

/** Power-ups that are gone as they arrive, or do nothing. */
function oddPowerUps({ powerUps, centralBody, variety }: Config['game']): Problem[] {
  const problems: Problem[] = [],
    say = sayTo(problems, 'config/game.json: powerUps.');
  // One that touches the central body is gone. The smallest body has its orbit nearest.
  const nearest = powerUps.orbitRadii[0],
    smallest = centralBody.radius * (variety.centralBodyRadiusMultiplier?.[0] ?? 1);
  if (powerUps.enabled && (nearest - 1) * smallest <= powerUps.radius)
    say(
      'orbitRadii[0]',
      `(${nearest}) is so near the central body that a power-up can touch it, and is gone as it arrives`,
    );
  powerUps.kinds.forEach((k, i) => {
    if (!k.seconds && !k.shieldSeconds && POWER_UP_MULTIPLIERS.some((key) => k[key] !== undefined))
      say(
        `kinds[${i}]`,
        `("${k.name.slice(0, 40)}") has multipliers that do nothing: they need seconds, how long they last`,
      );
  });
  return problems;
}

/** The ship with these changes to its abilities. */
export const withChange = (ship: ShipConfig, change: ShipSignature['change']): FittedShip =>
  deepMerge<FittedShip>(ship, change);
