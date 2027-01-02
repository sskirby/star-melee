// Plays a practice fight again from the keys that were pressed, so that its author can look into it: second by second as a
// table, or all that its pilot saw at one moment. No pilot's code runs here.

import { AIPilot } from '../../src/ai/ai.ts';
import type { Ship, SimEvent } from '../../src/sim/world/entities.ts';
import { STEPS_PER_DECISION } from '../guest-pilot.ts';
import { unpackInput } from '../../src/replay/packed-input.ts';
import { speedOf } from '../../src/sim/space/motion.ts';
import { pilotView } from '../pilot-view.ts';
import { unpackKeys } from '../../src/replay/saved-fight.ts';
import { Fight } from '../../src/sim/fight.ts';
import type { Input } from '../../src/config/types.ts';
import type { loadRoster } from '../../tools/fights.ts';
import { MAX_SECONDS, type Entrant, type Result } from '../bouts.ts';

type Roster = Awaited<ReturnType<typeof loadRoster>>;

/** A fight that was flown with `record`, and who sat in it. */
export interface Flight {
  result: Result;
  seats: readonly Entrant[];
}

/** Flies it again. `look` sees each step: the world before it, what is pressed in it, and then what happened in it. It ends the replay by answering true. */
export function replay(
  { game, ships }: Roster,
  { result, seats }: Flight,
  look: (world: Fight, inputs: Input[], after: () => SimEvent[]) => boolean | void,
): Fight {
  const config = (id: string) => ships.find((s) => s.id === id)!;
  const world = new Fight(game, [config(result.ship), config(result.otherShip ?? result.ship)], { seed: result.seed });
  // (A computer pilot flies again: it draws from the world's random numbers.)
  const pilots = seats.map((s, n) => (s.skill ? new AIPilot(world, world.ships[n], s.skill) : null)),
    keys = result.keys!.map(unpackKeys);
  for (let step = 0; step < keys[0].length && !world.over; step++) {
    const inputs = pilots.map((p, n) => p?.update() ?? unpackInput(keys[n][step]));
    let happened: SimEvent[] | undefined;
    const after = () => {
      if (!happened) {
        world.step(inputs);
        happened = world.events.splice(0);
      }
      return happened;
    };
    if (look(world, inputs, after)) break;
    after();
  }
  return world;
}

/** Rows in a table, at most: a longer stretch gets longer rows. */
const MOST_ROWS = 60;

const whole = (n: number) => String(Math.round(n)),
  tenth = (n: number) => String(Number(n.toFixed(1)));

/** The fight from `from` to `to` as a table, seen from this seat. */
export function timeline(roster: Roster, flight: Flight, seat: number, from = 0, to = MAX_SECONDS): string {
  if (from >= flight.result.seconds || from >= to)
    return `There is nothing to show from ${from} s to ${to} s: the fight lasted ${tenth(flight.result.seconds)} s.`;
  const end = Math.min(to, flight.result.seconds),
    width = Math.max(1, Math.ceil((end - from) / MOST_ROWS));
  const rows: string[] = [],
    said = new Map<string, number>();
  let next = from,
    row: string | null = null;
  const close = () => {
    if (row === null) return;
    rows.push(`${row} ${[...said].map(([what, times]) => (times > 1 ? `${what} ×${times}` : what)).join('; ')} |`);
    said.clear();
    row = null;
  };
  replay(roster, flight, (world, _inputs, after) => {
    if (world.time > end) return true;
    if (world.time + world.dt / 2 >= next) {
      close();
      row = standing(world, seat);
      next += width;
    }
    const names = new Map([
        [world.ships[seat].id, 'you'],
        [world.ships[1 - seat].id, 'enemy'],
      ]),
      name = (id: number) => names.get(id) ?? null;
    const happened = after();
    if (row !== null) noteStep(said, world, happened, name);
  });
  close();
  const ship = (who: string) => `${who} crew | energy | speed | height`;
  return [
    `One row for every ${width} s: how things stood as it began, and what happened in it. Height is how far a hull is above the body in the middle.`,
    `| time | ${ship('your')} | ${ship('enemy')} | distance | what happened |`,
    `|${'---|'.repeat(11)}`,
    ...rows,
  ].join('\n');
}

/** The start of a row of the table: the time, how both ships stand and how far apart. */
function standing(world: Fight, seat: number): string {
  const me = world.ships[seat],
    enemy = world.ships[1 - seat],
    { arena } = world;
  const ship = (s: Ship) =>
    s.alive
      ? `${tenth(s.crew)} | ${whole(s.energy)} | ${whole(speedOf(s))} | ${whole(arena.distance(s, world.centralBody) - world.centralBody.r - s.r)}`
      : 'gone | | |';
  return `| ${tenth(world.time)} | ${ship(me)} | ${ship(enemy)} | ${me.alive && enemy.alive ? whole(arena.distance(me, enemy)) : ''} |`;
}

/** Add what happened in a step to what is said of its row, with how often. */
function noteStep(
  said: Map<string, number>,
  world: Fight,
  happened: readonly SimEvent[],
  name: (id: number) => string | null,
): void {
  // (A held ability is no event.)
  for (const s of world.ships.slice(0, 2))
    if (s.channel) said.set(`${name(s.id)} held ${s.channel === s.cfg.primary ? 'primary' : 'secondary'} (channel)`, 1);
  for (const e of happened) {
    const words = inWords(e, name);
    if (words) said.set(words, (said.get(words) ?? 0) + 1);
  }
}

/** What happened to or was done by a ship, in a few words, or null if that is of no interest. */
function inWords(e: SimEvent, name: (id: number) => string | null): string | null {
  const who = 'id' in e && e.id !== undefined ? name(e.id) : null;
  if (!who) return null;
  switch (e.type) {
    case 'ability':
      return `${who} used ${e.slot} (${e.ability})`;
    case 'refused':
      return `${who} pressed ${e.slot} without the energy`;
    case 'hit':
      return `${who} ${e.by ? `hit by ${e.by.look}` : 'hurt by no weapon'} for ${Number(e.amount.toFixed(1))}`;
    case 'status':
      return `${who}: ${e.kind}`;
    case 'powerUp':
      return `${who} took a power-up`;
    case 'explosion':
      return e.what === 'ship' ? `${who} blew up` : null;
    case 'charge':
    case 'spool':
      return `${who} charges`;
    case 'teleport':
      return `${who} jumped`;
    case 'transform':
      return `${who} changed to mode ${e.mode}`;
    case 'cloak':
    case 'decloak':
    case 'deflect':
    case 'ram':
    case 'board':
    case 'drain':
    case 'heal':
    case 'phase':
    case 'tether':
    case 'snap':
      return `${who}: ${e.type}`;
    default:
      return null;
  }
}

/** All that the pilot in this seat was told at its last decision up to `time`, and what both ships then pressed. */
export function moment(roster: Roster, flight: Flight, seat: number, time: number): string {
  let step = 0,
    view: unknown = null,
    at = 0,
    pressed: string[] = [];
  replay(roster, flight, (world, inputs) => {
    if (step++ % STEPS_PER_DECISION) return false;
    // (One whose ship is lost isn't asked any more.)
    if (view && (world.time > time + world.dt / 2 || !world.ships[seat].alive)) return true;
    view = pilotView(world, seat);
    at = world.time;
    pressed = [keysOf(inputs[seat]), keysOf(inputs[1 - seat])];
    return false;
  });
  return `At ${at.toFixed(2)} s you pressed ${pressed[0]}, and the enemy ${pressed[1]}. (Left turns counter-clockwise.) Your pilot's \`view\` just then:\n\n${JSON.stringify(view)}`;
}

const keysOf = (i: Input) =>
  (['left', 'right', 'thrust', 'primary', 'secondary'] as const).filter((k) => i[k]).join(' + ') || 'nothing';
