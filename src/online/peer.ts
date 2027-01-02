// A peer: somebody at the other end of a connection, as this page knows them. The host has one for the guest and one
// for each spectator, and a guest or spectator has one for the host. Somebody who comes back is a new one.

import { CONFIG_VERSION } from '../config/migrations.ts';
import { fingerprintOf, type Ruleset } from '../match/ruleset.ts';
import { FloodGuard } from './flood.ts';
import type { Channel } from './net.ts';
import type { Came, Received } from './protocol.ts';

/** A silence this long is no mere hiccup: say when we give up on the other side, and let the host do so at once. */
export const SILENT_SECONDS = 2;

export class Peer {
  readonly ch: Channel;
  /** performance.now() when they came... */
  readonly came = performance.now();
  /** ...and when something last came from them. */
  heard = performance.now();
  /** The release that they named in their hello. */
  release: unknown;
  /** The fingerprintOf that they last said they play by, '' while we don't know. */
  private playingBy = '';
  /** The tweaks that they were last sent: the fingerprintOf they lead to, and how often we have sent them any. */
  private lastTweaks = { config: '', n: 0 };
  private readonly flood = new FloodGuard();

  constructor(ch: Channel) {
    this.ch = ch;
  }

  /** Something has come from them. */
  heardNow(): void {
    this.heard = performance.now();
  }

  /** Count this message against what they may send. False if it is more than any game would. */
  countMessage({ type }: Received): boolean {
    return this.flood.allows(type, performance.now());
  }

  /** Milliseconds since something last came from them. */
  get silence(): number {
    return performance.now() - this.heard;
  }

  /** Nothing has come from them for longer than a hiccup. */
  get isSilent(): boolean {
    return this.silence >= SILENT_SECONDS * 1000;
  }

  /** They say which copy of the game they have, and what they play by. */
  helloCame({ release, config, n }: Came<'hello'>): void {
    this.release = release;
    // (A hello from before our latest tweaks reached them names what they are about to leave, though we may be back on it.)
    this.playingBy = typeof config === 'string' && n === this.lastTweaks.n ? config : '';
  }

  /** They have said that they play by this, or by what comes to the same. */
  playsBy(ruleset: Ruleset): boolean {
    return this.playingBy === fingerprintOf(ruleset);
  }

  /**
   * Host: send them our tweaks, unless it was these that we sent last, and wait to hear that they play by them: until then we don't know.
   * (They can be big, so a page that keeps asking must not make us queue them again and again.)
   */
  sendNewTweaks(ruleset: Ruleset): void {
    const config = fingerprintOf(ruleset);
    if (this.lastTweaks.config === config) return;
    this.playingBy = '';
    this.lastTweaks = { config, n: this.lastTweaks.n + 1 };
    this.ch.send({ type: 'tweaks', files: ruleset.files, configVersion: CONFIG_VERSION, ...this.lastTweaks });
  }
}

/** Somebody who watches, as the host knows them, or a player of a melee who was not the first to come. */
export class Spectator extends Peer {
  /** They play by our rules (after loading our tweaks, if needed), so they get the game. */
  ready = false;
}
