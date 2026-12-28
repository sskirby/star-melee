// Loads every JSON file under config/ and fills in what they leave out, so a mod
// only has to specify what it changes. Works in the browser (fetch) and in Node (fs).

import { speaksOfShip } from './quests.ts';
import { wreckOf } from './last-ark.ts';
import { captainsOption } from './rival.ts';
import { isTrial } from './vault.ts';
import { startsOf } from './campaign-starts.ts';
import { deepMerge } from './util.ts';
import { ABILITY_DEFAULTS, BURST_DEFAULTS, SHIP_DEFAULTS } from './config-defaults.ts';
import { checkFile, ConfigError, describeProblems, fillIn, problemText, solidColors, suggest, withoutTyped, type ConfigFileKind, type Problem } from './schema.ts';
import { FALLBACK_HULL, HULL_TYPES, isHullType } from './hulls/names.ts';
import { boundKeys, isKeyName, suggestKey } from './key-names.ts';
import { ABILITY_TYPES, SLOTS } from './abilities/index.ts';
import { shotsPerUse } from './abilities/projectile.ts';
import { isSolid } from './terrain.ts';
import { SURPRISE } from './arena-choice.ts';
import { RAID, TUG } from './gauntlet-fights.ts';
import { withChange } from './improvements.ts';
import type { Ability, Config, Json, PowerUpKind, ReadJson, ShipConfig, ShipList } from './types.ts';

/** A ship's JSON with every missing field filled in from the defaults. */
export function normalizeShip(raw: unknown): ShipConfig {
  const ship = deepMerge(SHIP_DEFAULTS, raw) as ShipConfig;
  for (const slot of ['primary', 'secondary'] as const) {
    const ab = ship[slot];
    if (!ab) continue;
    if (!Object.hasOwn(ABILITY_DEFAULTS, ab.type)) {
      throw new Error(`Ship "${ship.id}" ${slot}: unknown ability type "${ab.type}". Use one of ${ABILITY_TYPES.join(', ')}.`);
    }
    const full = deepMerge(ABILITY_DEFAULTS[ab.type], ab) as Ability;
    if (full.type === 'projectile' && full.burst) full.burst = { ...BURST_DEFAULTS, ...(full.burst as object) };
    ship[slot] = full;
  }
  // Someone who gives a ship more crew means it to hold them.
  if (ship.crewMax !== undefined && ship.crewMax < ship.crew) ship.crewMax = ship.crew;
  if (!ship.id) throw new Error('Every ship needs an "id".');
  return ship;
}

/**
 * Load, check and fill in every config file. `readJson` reads a path relative to the project root.
 * Throws a ConfigError if a file holds something the game can't be played with. `onHarmless` gets
 * what else is wrong, if anything: settings, keys and hulls the game doesn't know, and settings that contradict each other.
 */
export async function loadConfig(readJson: ReadJson, onHarmless?: (problems: Problem[]) => void): Promise<Config> {
  const problems: Problem[] = [];
  /** `optional`: the file may be missing. (A broken or refused one is still an error.) */
  const read = async <T>(kind: ConfigFileKind, path: string, optional = false): Promise<T> => {
    let value: Json;
    try {
      value = await readJson(path);
    } catch (e) {
      if (!optional || e instanceof DownloadError || /not valid JSON/.test((e as Error).message)) throw e;
      value = {}; // all of it as the game shipped with it
    }
    let found = checkFile(kind, value, path);
    if (kind === 'ship') {
      // The game can do without a signature, so one that is wrong or not whole doesn't keep a player out.
      const inSignature = ({ where }: Problem) => where === `${path}: signature` || where.startsWith(`${path}: signature.`), wrong = found.filter((p) => !p.harmless && inSignature(p));
      if (wrong.length) {
        const { signature: _, ...rest } = value as ShipConfig;
        value = rest;
        // (Checked again: the check looks no further than the first hundred mistakes, which may all have been in there.)
        found = [...checkFile(kind, value, path), ...wrong.map((p) => ({ ...p, harmless: true }))];
      }
    }
    if (kind !== 'ship' && kind !== 'shipList' && found.some((p) => !p.harmless)) {
      // Something may be missing that the game shipped with: a mod needn't have every setting.
      const shipped = await import('./shipped-config.ts').catch((e: Error) => {
        // (A real mistake can be told without it.)
        if (found.every((p) => p.harmless || p.message.startsWith('is missing'))) throw new DownloadError(`Could not download what ${path} leaves out (${e.message})`);
      });
      value = fillIn(kind, value, shipped?.shippedFile(kind));
      found = checkFile(kind, value, path);
    }
    problems.push(...found);
    return solidColors(kind, value as T);
  };
  const refuse = () => {
    const serious = problems.filter((p) => !p.harmless);
    if (serious.length) throw new ConfigError(describeProblems(serious), describeProblems(serious.map(withoutTyped)));
  };
  const [game, controls, index, sound, net, teams, gauntlet, campaign, missions] = await Promise.all([
    read<Config['game']>('game', 'config/game.json'),
    read<Config['controls']>('controls', 'config/controls.json'),
    read<ShipList>('shipList', 'config/ships/index.json'),
    read<Config['sound']>('sound', 'config/sound.json', true),
    read<Config['net']>('net', 'config/net.json', true),
    read<Config['teams']>('teams', 'config/teams.json', true),
    read<Config['gauntlet']>('gauntlet', 'config/gauntlet.json', true),
    read<Config['campaign']>('campaign', 'config/campaign.json', true),
    read<Config['missions']>('missions', 'config/missions.json', true),
  ]);
  refuse(); // before the ship ids go into file paths
  const raw = await Promise.all(index.ships.map((id) => read<unknown>('ship', `config/ships/${id}.json`)));
  refuse();
  problems.push(...sharedIds(index.ships, raw));
  refuse();
  const config: Config = { game, controls, ships: raw.map(normalizeShip), sound: withoutNotes(sound), net, teams, gauntlet, campaign, missions };
  problems.push(...tooManyShots(index.ships, config.ships));
  refuse();
  config.ships.forEach((ship, i) => {
    const wrong = wrongSignature(index.ships[i], ship);
    problems.push(...wrong);
    if (wrong.length) delete ship.signature;
  });
  problems.push(...uselessKeys(controls), ...unknownHulls(index.ships, config.ships), ...contradictions(config));
  if (problems.length) onHarmless?.(problems);
  return config;
}

/** Notes (names that start with _) are never checked, so no event may play one as a sound. */
function withoutNotes(sound: Config['sound']): Config['sound'] {
  const strip = <T>(named: Record<string, T>) => Object.fromEntries(Object.entries(named).filter(([name]) => !name.startsWith('_')));
  return { ...sound, sounds: strip(sound.sounds), events: strip(sound.events) };
}

/** Every ship is looked up by the id in its file, so no two can have the same one. */
function sharedIds(files: string[], ships: unknown[]): Problem[] {
  const owner = new Map<string, string>();
  return ships.flatMap((ship, i) => {
    const { id } = ship as ShipConfig, first = owner.get(id);
    if (first === undefined) { owner.set(id, files[i]); return []; }
    return [{ where: `config/ships/${files[i]}.json: id`, message: `must be this ship's own: config/ships/${first}.json has "${id}" too`, typed: `"${id}"` }];
  });
}

/**
 * The problems that come from the tweaks, leaving out those the files have without them (`readJson`):
 * a mod's, which the player can do nothing about.
 */
export async function fromTweaks(problems: Problem[], readJson: ReadJson): Promise<Problem[]> {
  if (!problems.length) return problems;
  let without: Problem[] = [];
  await loadConfig(readJson, (found) => { without = found; }).catch(() => {}); // (tweaks may even mend a broken file)
  const known = new Set(without.map(problemText));
  return problems.filter((p) => !known.has(problemText(p)));
}

/** Keys that do nothing, as no key has that name, or that are given two things to do. */
function uselessKeys({ players, pause, mute, mode, replay, ark, settings, retreat }: Config['controls']): Problem[] {
  const keys = [
    ...players.flatMap((keys, i) => boundKeys(keys).map(([use, key]) => [`players[${i}].${use}`, key] as const)),
    ...Object.entries({ pause, mute, mode, replay, ark, settings, retreat }),
  ];
  const usedBy = new Map<string, string>();
  return keys.flatMap(([use, key]) => {
    if (key === undefined) return [];
    const problem = (message: string) => [{ where: `config/controls.json: ${use}`, message, harmless: true }];
    if (!isKeyName(key)) return problem(`is "${key}", which is not the name of a key${suggestKey(key)}`);
    const other = usedBy.get(key);
    if (other !== undefined && (use === 'ark' || use === 'retreat')) return []; // (it goes without one, and says so in the fight: whoever has given its key to something else may not even know it)
    if (other !== undefined) return problem(`is "${key}", the same key as ${other}`);
    if (key === 'Escape' && use !== 'pause') return problem('is "Escape", which always pauses too'); // (Game.pausePressed)
    usedBy.set(key, use);
    return [];
  });
}

/** The most shots one use of an ability may make, as many as a `Count` may be: far above any use, so that a slip can't freeze the page. */
const MOST_SHOTS = 500;

/** Abilities whose numbers of shots, each within its own limit, multiply to far too many. */
function tooManyShots(files: string[], ships: ShipConfig[]): Problem[] {
  return ships.flatMap((ship, i) => SLOTS.flatMap((slot): Problem[] => {
    const ab = ship[slot];
    if (ab?.type !== 'projectile') return [];
    const shots = shotsPerUse(ab);
    return shots > MOST_SHOTS ? [{ where: `config/ships/${files[i]}.json: ${slot}`, message: `makes ${shots} shots each time it is used (shards counted too), and must make at most ${MOST_SHOTS}` }] : [];
  }));
}

/** What keeps a ship from having its signature: it may be made for an ability that a tweak or a mod has changed. The game does without it then. */
function wrongSignature(file: string, ship: ShipConfig): Problem[] {
  if (!ship.signature) return [];
  const { change } = ship.signature;
  const say = (message: string): Problem[] => [{ where: `config/ships/${file}.json: signature`, message, harmless: true }];
  const other = SLOTS.find((slot) => change[slot] && change[slot].type !== ship[slot]?.type);
  if (other) return say(`is for an ability of the type "${change[other]!.type}", and the ship ${ship[other] ? `has a ${other} of the type "${ship[other].type}"` : `has no ${other}`}, so it goes without`);
  const { gear: _, ...abilities } = change; // (a ship's own file has none, so the check of one knows of none)
  const changed = withChange(ship, abilities), fine = (s: ShipConfig) => new Set([...checkFile('ship', s, ship.id), ...tooManyShots([ship.id], [s])].map(problemText)), before = fine(ship);
  const [wrong] = [...fine(changed)].filter((text) => !before.has(text));
  return wrong ? say(`doesn't go with the ship's abilities, so it goes without: ${wrong}`) : [];
}

function unknownHulls(files: string[], ships: ShipConfig[]): Problem[] {
  return ships.flatMap(({ model: { type } }, i) => (isHullType(type) ? [] : [{
    where: `config/ships/${files[i]}.json: model.type`, harmless: true,
    message: `is ${JSON.stringify(type.slice(0, 40))}, which is not a hull the game has, so the ship looks like a ${FALLBACK_HULL}${suggest(type, [...HULL_TYPES])}`,
  }]));
}

const POWER_UP_MULTIPLIERS = ['damageMultiplier', 'regenMultiplier', 'thrustMultiplier', 'maxSpeedMultiplier', 'turnMultiplier'] as const satisfies (keyof PowerUpKind)[];

/** Settings that are fine on their own but not together, which a schema can't say. (The two ends of a range are checked by its type: checkValue.) None stops the game. */
function contradictions({ game, net, teams, gauntlet, campaign, missions, ships }: Config): Problem[] {
  const { asteroids, centralBody, powerUps, variety } = game;
  const { list } = campaign.quests;
  const pairs: [file: string, low: string, high: string, range: [number, number]][] = [
    ['config/game.json', 'asteroids.minRadius', 'asteroids.maxRadius', [asteroids.minRadius, asteroids.maxRadius]],
    ['config/game.json', 'match.gate.openSeconds', 'match.gate.waitSeconds', [game.match.gate.openSeconds, game.match.gate.waitSeconds]],
    ['config/game.json', 'render.camera.minViewHeight', 'render.camera.maxViewHeight', [game.render.camera.minViewHeight, game.render.camera.maxViewHeight]],
    ['config/campaign.json', 'enemyWing.two', 'enemyWing.three', [campaign.enemyWing.two, campaign.enemyWing.three]],
    ['config/campaign.json', 'ambushes.warning', 'ambushes.after', [campaign.ambushes.warning, campaign.ambushes.after]],
    ['config/teams.json', 'minBudget', 'maxBudget', [teams.minBudget, teams.maxBudget]],
    ['config/teams.json', 'minBudget', 'defaultBudget', [teams.minBudget, teams.defaultBudget]],
    ['config/teams.json', 'defaultBudget', 'maxBudget', [teams.defaultBudget, teams.maxBudget]],
    ['config/teams.json', 'minBudget', 'meleeBudget', [teams.minBudget, teams.meleeBudget]],
    ['config/teams.json', 'meleeBudget', 'maxBudget', [teams.meleeBudget, teams.maxBudget]],
    ['config/net.json', 'minInputDelayMs', 'maxInputDelayMs', [net.minInputDelayMs, net.maxInputDelayMs]],
  ];
  const problems: Problem[] = pairs.flatMap(([file, low, high, range]) => (range[0] > range[1]
    ? [{ where: `${file}: ${low}`, message: `(${range[0]}) must not be more than ${high} (${range[1]})`, harmless: true }] : []));
  const rules = game.arenaRules.map((r) => r.id);
  rules.forEach((id, i) => {
    const say = (message: string) => problems.push({ where: `config/game.json: arenaRules[${i}].id`, message, harmless: true });
    if (id === SURPRISE) say(`is "${SURPRISE}", which stands for any of them, so it is never the only one`);
    else if (rules.indexOf(id) < i) say(`is the same as arenaRules[${rules.indexOf(id)}].id, which is then used for both`);
  });
  const ids = gauntlet.upgrades.map((u) => u.id);
  problems.push(...ids.flatMap((id, i): Problem[] => (ids.indexOf(id) < i
    ? [{ where: `config/gauntlet.json: upgrades[${i}].id`, message: `is the same as upgrades[${ids.indexOf(id)}].id, so the two share one limit`, harmless: true }] : [])));
  gauntlet.upgrades.forEach((u, i) => {
    if (u.multiply || Object.keys(u.fit ?? {}).length) return;
    problems.push({ where: `config/gauntlet.json: upgrades[${i}]`, message: `("${u.name.slice(0, 40)}") does nothing, so it is never offered: it needs multiply or fit`, harmless: true });
  });
  const known = [RAID, TUG, ...missions.list.map((m) => m.id)];
  const unknown = (where: string, id: string) => { if (!known.includes(id)) problems.push({ where: `config/gauntlet.json: ${where}.id`, message: `("${id.slice(0, 40)}") is not a mission, so a plain fight comes in its place: one of ${known.join(', ')}`, harmless: true }); };
  gauntlet.missions.forEach(({ id }, i) => unknown(`missions[${i}]`, id));
  gauntlet.fights.forEach(({ stops, boss }, i) => {
    if (boss) unknown(`fights[${i}].boss`, boss.id);
    const say = (message: string) => problems.push({ where: `config/gauntlet.json: fights[${i}].stops`, message, harmless: true });
    if (stops?.includes('boss') && !boss) say('has a boss, but no `boss` says which, so a ship comes in its place');
    if (stops?.includes('mission') && !gauntlet.missions.length) say('has a mission, but there are no `missions`, so a ship comes in its place');
  });
  for (const { id, ...ship } of ships) for (const slot of SLOTS) {
    const ab = ship[slot];
    if (ab?.type === 'summon' && ab.drone === 'limpet' && !ab.limpet) problems.push({ where: `config/ships/${id}.json: ${slot}.limpet`, message: 'is missing, so its limpets do nothing: it says how much each slows a ship, and how many one can carry', harmless: true });
  }
  const kinds = campaign.places.map((p) => p.id);
  problems.push(...kinds.flatMap((id, i): Problem[] => (kinds.indexOf(id) < i
    ? [{ where: `config/campaign.json: places[${i}].id`, message: `is the same as places[${kinds.indexOf(id)}].id, which is then used for both`, harmless: true }] : [])));
  const lies = campaign.terrain.map((t) => t.id), gates = campaign.places.filter((p) => p.gate).reduce((sum, p) => sum + p.count, 0);
  problems.push(...lies.flatMap((id, i): Problem[] => (lies.indexOf(id) < i
    ? [{ where: `config/campaign.json: terrain[${i}].id`, message: `is the same as terrain[${lies.indexOf(id)}].id, which is then used for both`, harmless: true }] : [])));
  campaign.places.forEach((p, i) => p.options.forEach((option, k) => {
    if (!option.market) return;
    const say = (field: string, message: string) => problems.push({ where: `config/campaign.json: places[${i}].options[${k}].${field}`, message, harmless: true });
    for (const field of ['guards', 'gives', 'uncovers', 'calms', 'tells', 'trades', 'slows', 'holds', 'quest'] as const) if (option[field]) say(field, 'does nothing beside a market, which is always open');
    if (p.options.findIndex((o) => o.market) < k) say('market', 'does nothing, as the place has a market already');
  }));
  campaign.places.forEach((p, i) => {
    const say = (k: number, field: string, message: string) => problems.push({ where: `config/campaign.json: places[${i}].options[${k}].${field}`, message, harmless: true });
    const duel = captainsOption(p);
    p.options.forEach(({ guards, trades, tells, holds, gives, uncovers, calms, slows, quest, market }, k) => {
      if (market) return;
      if (guards?.joins && duel !== k) say(k, 'guards.joins', duel < 0 ? 'needs a place without `moves`, `duel` and one ship ([1, 1]), and no `chance`, `same`, `holdOut`, `tug` or `convoy`, or it does nothing' : 'does nothing, as the place has a captain already');
      if ((trades || duel === k) && (tells || holds || gives || uncovers || calms || slows || quest)) say(k, trades ? 'trades' : 'guards.joins', 'leaves no room for anything else that the option does');
      if (trades && (guards || duel < 0)) say(k, 'trades', guards ? 'does nothing with guards' : 'does nothing without a captain: a duel with `joins` among the options');
      if (guards?.lends && !isTrial(p, k)) say(k, 'guards.lends', 'needs a place without `moves`, `duel` and one ship ([1, 1]), and no `holds`, `chance`, `same`, `joins`, `multiply`, `platforms`, `ambush`, `holdOut`, `tug` or `convoy`, or it does nothing');
      if (tells && quest) say(k, 'tells', 'does nothing beside a quest');
    });
  });
  campaign.places.forEach((p, i) => p.options.forEach(({ guards }, k) => {
    if (guards?.convoy && guards.holdOut) problems.push({ where: `config/campaign.json: places[${i}].options[${k}].guards.holdOut`, message: 'does nothing with a convoy, which is what the battle is about', harmless: true });
    if (guards?.ward) problems.push({ where: `config/campaign.json: places[${i}].options[${k}].guards.ward`, message: 'does nothing at a place, only in a quest', harmless: true });
    if (guards?.tug?.falls) problems.push({ where: `config/campaign.json: places[${i}].options[${k}].guards.tug.falls`, message: 'does nothing at a place, only in a quest', harmless: true });
    if (guards?.tug && (guards.convoy || guards.holdOut)) problems.push({ where: `config/campaign.json: places[${i}].options[${k}].guards.tug`, message: `does nothing with ${guards.convoy ? 'a convoy' : 'holdOut'}: a battle has one twist at a time`, harmless: true });
    if (guards?.ambush && (guards.convoy || guards.holdOut || guards.tug)) problems.push({ where: `config/campaign.json: places[${i}].options[${k}].guards.ambush`, message: `does nothing with ${guards.convoy ? 'a convoy' : guards.holdOut ? 'holdOut' : 'tug'}: a battle has one twist at a time`, harmless: true });
    if (guards?.same && !p.options[k - 1]?.guards) problems.push({ where: `config/campaign.json: places[${i}].options[${k}].guards.same`, message: 'does nothing, as there is no option with guards before it', harmless: true });
  }));
  campaign.places.forEach((p, i) => {
    const say = (field: string, message: string) => problems.push({ where: `config/campaign.json: places[${i}].${field}`, message, harmless: true });
    if (p.insteadOf !== undefined) {
      if (campaign.places.findIndex((o) => o.insteadOf !== undefined) < i) say('insteadOf', 'does nothing, as another place has it already');
      else if (!wreckOf(campaign)) say('insteadOf', `is "${p.insteadOf}", which is not a place that every map has and that is no homeworld, so this one never comes`);
      if (p.count) say('count', 'does nothing beside insteadOf, as there is one wreck at most');
    }
    p.options.forEach((o, k) => { if (o.left && p.insteadOf === undefined) say(`options[${k}].left`, 'does nothing at a place without insteadOf, so the option is never there'); });
  });
  campaign.terrain.forEach((t, i) => {
    if (t.drifts && isSolid(t)) problems.push({ where: `config/campaign.json: terrain[${i}].drifts`, message: 'does nothing with blocks or leads: only what the ark can be in drifts', harmless: true });
  });
  if (gates && gates !== 2) problems.push({ where: 'config/campaign.json: places', message: `have ${gates} with \`gate\`, and a gate has two ends`, harmless: true });
  const refits = campaign.refits.map((r) => r.id);
  problems.push(...refits.flatMap((id, i): Problem[] => (refits.indexOf(id) < i
    ? [{ where: `config/campaign.json: refits[${i}].id`, message: `is the same as refits[${refits.indexOf(id)}].id, which is then the only one of them`, harmless: true }] : [])));
  campaign.refits.forEach(({ after = [] }, i) => after.forEach((id, k) => {
    if (!refits.includes(id)) problems.push({ where: `config/campaign.json: refits[${i}].after[${k}]`, message: `is "${id}", which is not the id of one of the refits`, harmless: true });
  }));
  const startIds = startsOf({ ...campaign, starts: [] }).concat(campaign.starts).map((s) => s.id);
  campaign.starts.forEach(({ id, refits: has = [], ships: fleet, ace, patron, unlock }, i) => {
    const say = (field: string, message: string) => problems.push({ where: `config/campaign.json: starts[${i}].${field}`, message, harmless: true });
    if (startIds.indexOf(id) <= i) say('id', `is "${id}", which another start has, so this one is left out`);
    has.forEach((part, k) => { if (!refits.includes(part)) say(`refits[${k}]`, `is "${part}", which is not the id of one of the refits`); });
    if (ace && !fleet.length) say('ace', 'needs a ship in ships');
    if (patron !== undefined && campaign.factions.list.length && !campaign.factions.list.some((f) => f.id === patron)) say('patron', `is "${patron}", which is not the id of one of factions.list, so this start is left out`);
    if (unlock?.by === 'trust' && patron === undefined) say('unlock.by', 'is "trust", which needs a patron to say whose');
  });
  const { by } = campaign.raids, raiders = campaign.places.find((p) => p.id === by);
  if (!raiders?.moves || !raiders.options.some((o) => o.guards)) problems.push({ where: 'config/campaign.json: raids.by', message: `is "${by}", which is not a place with moves and guards, so no raiders come`, harmless: true });
  campaign.improvements.forEach(({ id }, i) => {
    if ((campaign.blueprints.upgrades.includes(id) && ids.includes(id)) || campaign.improvements.findIndex((one) => one.id === id) < i) problems.push({ where: `config/campaign.json: improvements[${i}].id`, message: `is "${id}", which another improvement has, and that one is then used for both`, harmless: true });
  });
  list.forEach((card, i) => {
    const { id, ship, steps, chased } = card;
    const say = (where: string, message: string) => problems.push({ where: `config/campaign.json: quests.list[${i}].${where}`, message, harmless: true });
    const first = list.findIndex((q) => q.id === id);
    if (first < i) say('id', `is the same as quests.list[${first}].id, which is then used for both`);
    if (ship !== undefined && ship !== 'new' && ship !== 'lost' && !ships.some((s) => s.id === ship)) say('ship', `is "${ship}", which is not a ship in the ship list, so the quest never comes up`);
    if (ship === undefined && speaksOfShip(card)) say('ship', 'is missing, but the quest speaks of one, so it never comes up');
    if (card.odd && !campaign.quests.oddities.length) say('odd', 'does nothing without quests.oddities');
    const chasers = campaign.places.find((p) => p.id === chased?.by);
    if (chasers?.peaceful) say('chased.by', `is "${chased!.by}", which is peaceful, so it never attacks the ark`);
    if (chased && (!chasers?.moves || !chasers.options.some((o) => o.guards))) say('chased.by', `is "${chased.by}", which is not a place with moves and guards, so nobody comes`);
    steps.forEach((step, n) => {
      const { terrain } = step.go ?? {}, lies = campaign.terrain.find((t) => t.id === terrain);
      if (terrain !== undefined && !lies) say(`steps[${n}].go.terrain`, `is "${terrain}", which is not in terrain, so the quest never comes up`);
      if (lies?.blocks) say(`steps[${n}].go.terrain`, `is "${terrain}", which the ark can't enter`);
      if (lies?.drifts) say(`steps[${n}].go.terrain`, `is "${terrain}", which drifts away from where the map marks it`);
      if ([step.go, step.track, step.give, step.fight, step.lend, step.hold, step.choose].filter(Boolean).length !== 1) say(`steps[${n}]`, 'needs one of go, track, give, fight, lend, hold and choose, so the quest never comes up');
      if (step.fight?.rounds && step.fight.fly !== 'first') say(`steps[${n}].fight.rounds`, 'needs fly to be "first", so the quest never comes up');
      const { holdOut, tug, ambush, ward } = step.fight?.guards ?? {};
      if (ward && !holdOut?.toTheEnd) say(`steps[${n}].fight.guards.ward`, 'needs holdOut with toTheEnd, or there is no ship to protect');
      for (const [field, one, by] of [['tug', tug, holdOut && 'holdOut'], ['ambush', ambush, holdOut ? 'holdOut' : tug && 'tug']] as const) if (one && by) say(`steps[${n}].fight.guards.${field}`, `does nothing with ${by}: a battle has one twist at a time`);
      if (step.choose && n < steps.length - 1) say(`steps[${n}].choose`, 'ends the quest, so the steps after it are never played');
    });
  });
  const { ark, start, starts, dominion, sizes, flagship, factions } = campaign, { tugs, wards, goals, list: jobs } = missions;
  factions.list.forEach(({ id }, i, all) => {
    const first = all.findIndex((f) => f.id === id);
    if (first < i) problems.push({ where: `config/campaign.json: factions.list[${i}].id`, message: `is the same as factions.list[${first}].id, which is then the only one of them`, harmless: true });
  });
  for (const [low, high] of [['small', 'middle'], ['middle', 'great']] as const) if (factions.steps[low] > factions.steps[high]) problems.push({ where: `config/campaign.json: factions.steps.${high}`, message: `(${factions.steps[high]}) is less than factions.steps.${low} (${factions.steps[low]}), which comes first all the same`, harmless: true });
  const farthest = Math.max(tugs.line, tugs.radius + tugs.reach) + Math.max(0, ...ships.map((s) => s.radius));
  if (tugs.snaps <= farthest) problems.push({ where: 'config/missions.json: tugs.snaps', message: `(${tugs.snaps}) must be more than ${farthest}, for this line, reach and radius and the biggest ship, or the line snaps as soon as it pulls`, harmless: true });
  const named = [...start.ships.map((id, i) => [`start.ships[${i}]`, id]), ...starts.flatMap((s, i) => s.ships.map((id, k) => [`starts[${i}].ships[${k}]`, id])), ...dominion.map((id, i) => [`dominion[${i}]`, id]), ...Object.entries(sizes).flatMap(([size, { dominion: theirs }]) => theirs.map((id, i) => [`sizes.${size}.dominion[${i}]`, id])), ['ark.ship', ark.ship], ...factions.list.flatMap(({ ships: theirs }, i) => Object.entries(theirs).flatMap(([size, all]) => all.map((id, n) => [`factions.list[${i}].ships.${size}[${n}]`, id]))), ['flagship.ship', flagship.ship],
    ...flagship.escorts.from?.map((id, n) => [`flagship.escorts.from[${n}]`, id]) ?? [],
    ...campaign.places.flatMap(({ options }, i) => options.flatMap(({ guards }, k) => guards?.from?.map((id, n) => [`places[${i}].options[${k}].guards.from[${n}]`, id]) ?? [])),
    ...list.flatMap(({ steps }, i) => steps.flatMap(({ fight }, k) => fight?.guards.from?.map((id, n) => [`quests.list[${i}].steps[${k}].fight.guards.from[${n}]`, id]) ?? []))];
  const borrowed = [['wards.ship', wards.ship]];
  const { convoy: { transports, stop }, tow } = goals;
  if (tow.burned > tow.wrecks) problems.push({ where: 'config/missions.json: goals.tow.burned', message: `(${tow.burned}) is more than goals.tow.wrecks (${tow.wrecks}), so all of them have to burn up`, harmless: true });
  if (stop > transports) problems.push({ where: 'config/missions.json: goals.convoy.stop', message: `(${stop}) is more than goals.convoy.transports (${transports}), so the attackers have to stop them all`, harmless: true });
  const jobIds = jobs.map((m) => m.id);
  jobs.forEach(({ id, kind, monster, seconds, first, every, storm }, i) => {
    const say = (field: string, message: string) => problems.push({ where: `config/missions.json: list[${i}].${field}`, message, harmless: true });
    if (jobIds.indexOf(id) < i) say('id', `is the same as list[${jobIds.indexOf(id)}].id, which is then used for both`);
    if (kind === 'monster' && !monster) say('monster', 'is missing, so there is none to beat');
    if (['holdOut', 'storm', 'protect'].includes(kind) && !seconds) say('seconds', 'is missing, so the mission is over at once');
    if (kind === 'storm' && !storm) say('storm', 'is missing, so the shower never gets worse');
    if (first !== undefined && every === undefined) say('first', 'does nothing without every');
    if (monster) borrowed.push([`list[${i}].monster.ship`, monster.ship]);
  });
  for (const [file, all] of [['campaign', named], ['missions', borrowed]] as const) for (const [where, id] of all) {
    if (!ships.some((s) => s.id === id)) problems.push({ where: `config/${file}.json: ${where}`, message: `is "${id}", which is not a ship in the ship list`, harmless: true });
  }
  for (const { id, primary, secondary } of ships) for (const [slot, ab] of Object.entries({ primary, secondary })) {
    for (const field of ['everyShot', 'everyAsteroid'] as const) if (ab?.type === 'beam' && ab[field] && !ab.autoAim) problems.push({ where: `config/ships/${id}.json: ${slot}.${field}`, message: 'does nothing without autoAim', harmless: true });
    if (ab?.type === 'beam' && ab.glowRadius > 0 && !ab.chargeTime && !ab.firesOnRelease) problems.push({ where: `config/ships/${id}.json: ${slot}.glowRadius`, message: 'does nothing without chargeTime', harmless: true });
    if (ab?.type === 'beam' && ab.glowCost > 0 && !ab.glowRadius) problems.push({ where: `config/ships/${id}.json: ${slot}.glowCost`, message: 'does nothing without glowRadius', harmless: true });
    if (ab?.type === 'channel' && ab.trackArc > 0 && !(ab.damagePerSecond > 0 && !ab.trail)) problems.push({ where: `config/ships/${id}.json: ${slot}.trackArc`, message: 'does nothing without damagePerSecond, or with a trail', harmless: true });
    if (ab?.type === 'projectile' && ab.explode?.proximity) {
      const { proximity, radius } = ab.explode, where = `config/ships/${id}.json: ${slot}.explode.proximity`;
      if (ab.fuse) problems.push({ where, message: 'does nothing with a fuse', harmless: true });
      if (proximity > radius) problems.push({ where, message: `(${proximity}) must not be more than explode.radius (${radius}); the rest does nothing`, harmless: true });
    }
  }
  // A power-up that touches the central body is gone. The smallest body has its orbit nearest.
  const nearest = powerUps.orbitRadii[0], smallest = centralBody.radius * (variety.centralBodyRadiusMultiplier?.[0] ?? 1);
  if (powerUps.enabled && (nearest - 1) * smallest <= powerUps.radius) {
    problems.push({ where: 'config/game.json: powerUps.orbitRadii[0]', message: `(${nearest}) is so near the central body that a power-up can touch it, and is gone as it arrives`, harmless: true });
  }
  powerUps.kinds.forEach((k, i) => {
    if (k.seconds || k.shieldSeconds || !POWER_UP_MULTIPLIERS.some((key) => k[key] !== undefined)) return;
    problems.push({ where: `config/game.json: powerUps.kinds[${i}]`, message: `("${k.name.slice(0, 40)}") has multipliers that do nothing: they need seconds, how long they last`, harmless: true });
  });
  return problems;
}

/** A file did not arrive, which says nothing about whether the game has it: the connection dropped, or the server is in trouble. */
export class DownloadError extends Error {}

/** How long to wait before each new try at a file that did not arrive, in milliseconds. */
const RETRY_WAITS = [500, 1500];

async function fetchJson(path: string, signal?: AbortSignal): Promise<Json> {
  for (const wait of RETRY_WAITS) {
    try {
      return await fetchOnce(path, signal);
    } catch (e) {
      if (signal?.aborted || !(e instanceof DownloadError)) throw e;
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  return fetchOnce(path, signal);
}

async function fetchOnce(path: string, signal?: AbortSignal): Promise<Json> {
  try {
    const res = await fetch(path, { cache: 'no-cache', signal });
    if (res.status >= 500 || res.status === 408 || res.status === 429) throw new Error(String(res.status)); // the server is too busy, or broken
    if (!res.ok) throw new MissingError(`Could not load ${path} (${res.status})`);
    return await res.json();
  } catch (e) {
    if (signal?.aborted || e instanceof MissingError) throw e;
    if (e instanceof SyntaxError) throw new Error(`${path} is not valid JSON: ${e.message}`);
    throw new DownloadError(`Could not download ${path} (${(e as Error).message})`);
  }
}

/** The server answered that it has no such file, or won't give it. */
class MissingError extends Error {}

export const browserReadJson: ReadJson = (path) => fetchJson(path);

/** Like browserReadJson, but gives up on a file that has not come after `seconds`, for loads that others wait for. */
export const readJsonWithin = (seconds: number): ReadJson => async (path) => {
  const signal = AbortSignal.timeout(seconds * 1000);
  try {
    return await fetchJson(path, signal);
  } catch (e) {
    throw signal.aborted ? new DownloadError(`Could not load ${path}: no answer for ${seconds} seconds`) : e;
  }
};
