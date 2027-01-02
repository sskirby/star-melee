// A duel, one ship against one, and the practice range, which is a duel against a target that only drifts.

import { boundKeys } from '../../config/key-names.ts';
import { stepPick } from '../picks.ts';
import { playerIds, type ShipNumber, shipOf } from '../../sim/world/seats.ts';
import type { World } from '../../sim/world/world.ts';
import { shipAfter, swapShip } from '../../sim/gates/gates.ts';
import { shipUnder } from '../../melee/arena-choice.ts';
import { reportedShip } from '../../telemetry/telemetry.ts';
import type { ShipConfig } from '../../config/types.ts';
import { act, type KeyUse } from '../screen-keys.ts';
import { GameMode, type ModeId } from './mode.ts';
import { RANDOM_SHIP } from '../../config/reserved-ids.ts';
import { PLAYER_1, playerNumber } from '../../config/players.ts';

export class DuelMode extends GameMode {
  readonly id: ModeId = 'duel';

  start(seed?: number): void {
    const { game } = this;
    game.enter(this);
    game.beginScore();
    game.trackMatch();
    game.newWorld(
      game.resolveShips().map((id, i) => game.seatFor(playerNumber(i), { ship: game.ship(id) })),
      seed,
    );
    game.beginPlaying();
  }

  override contenders(): string[] | null {
    return playerIds(this.game.picks);
  }

  /** Online the host draws for Random, so nobody else knows what it will be. */
  shipsToStart(): ShipConfig[] {
    const { game } = this;
    return game.picks.flatMap((p, i) =>
      p.ship !== RANDOM_SHIP || game.decides ? [game.ship(game.upcoming(playerNumber(i)))] : [],
    );
  }

  override startInfo(): Record<string, string> {
    return { ships: this.game.picks.map((p) => reportedShip(p.ship)).join(' vs ') };
  }
}

/** Player 1 against a target. It never ends: whoever is lost comes back. */
export class PracticeMode extends DuelMode {
  override readonly id = 'practice';

  override start(seed?: number): void {
    const { game } = this;
    game.enter(this);
    game.trackMatch();
    game.newWorld(
      game.resolveShips().map((id, i) => ({ ship: game.ship(id), human: !i })),
      seed,
      { practice: true },
    );
    game.beginPlaying();
  }

  /** The ship before (-1) or after (1) the one that player 1 flies, in the order of their list. */
  shipBeside(dir: 1 | -1): ShipConfig {
    const { game } = this,
      ids = game.duelChoices({ ...game.picks[0], filter: '' }).filter((id) => id !== RANDOM_SHIP);
    return game.ship(stepPick(ids, game.flownBy(shipOf(PLAYER_1))!.id, dir));
  }

  /** Those that a key brings in at once. */
  override shipsBeside(): ShipConfig[] {
    return [this.shipBeside(1), this.shipBeside(-1)];
  }

  /** For someone who has just lost theirs, the one to come. */
  override flown(world: World, i: ShipNumber): ShipConfig | undefined {
    const s = world.ships[i];
    return s && !s.alive ? shipAfter(world, s) : s?.cfg;
  }

  /** Fly that ship from here on. It is player 1's pick on the menu then too. */
  stepShip(dir: 1 | -1): void {
    const { game } = this;
    if (!this.on || game.state !== 'playing') return;
    const next = this.shipBeside(dir);
    game.picks[0].ship = next.id;
    swapShip(game.world!, shipOf(PLAYER_1), shipUnder(game.fightRule, next));
    game.rememberChoices();
    game.render();
  }

  /** The keys for the ship before and the next one: none for one that player 1 flies with, or that does something else. */
  get stepKeys(): { before?: string; next?: string } {
    const {
        pause,
        mute,
        mode,
        settings: settingsKey,
        players: [one],
      } = this.game.config.controls,
      taken = [pause, mute, mode, settingsKey, ...boundKeys(one).map(([, key]) => key)];
    const free = (key: string) => (taken.includes(key) ? undefined : key);
    return { before: free('KeyB'), next: free('KeyN') };
  }

  readonly shipBefore = act(() => this.stepShip(-1));
  readonly shipNext = act(() => this.stepShip(1));

  override fightUses(): KeyUse[] {
    const { before, next } = this.stepKeys;
    return [
      { key: next, act: this.shipNext },
      { key: before, act: this.shipBefore },
    ];
  }

  override startInfo(): Record<string, string> {
    return {};
  } // (its ships change)
}
