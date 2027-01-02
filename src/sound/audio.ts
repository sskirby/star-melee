// Which sound plays when, how loud and from which side: the events of a fight, sounds that last or loop, the volume, muting and
// pausing. The sounds are recipes in config/sound.json, which the synthesizer plays (src/sound/synth.ts). The music: src/sound/music.ts.

import type { World, Ship, SimEvent } from '../sim/world/world.ts';
import type { Hazard, HitBy } from '../sim/world/entities.ts';
import type { Ability, Slot, SoundConfig } from '../config/types.ts';
import type { Arena } from '../sim/space/arena.ts';
import { clamp01, rampUp } from '../maths/curves.ts';
import { keep, readKept } from '../browser/storage.ts';
import { ShipWatch, type ResultCue } from '../sim/fight-cues.ts';
import { settings } from '../settings/settings.ts';
import { Music, type MusicPlace } from './music.ts';
import { recipeLength, Synth, type PlayedSound, type SoundContext } from './synth.ts';
import { clamp } from '../maths/util.ts';
import type { Recipe, SoundSettings } from '../config/sound-recipe.ts';

/** What a player does outside a fight that has a sound of its own: the names of the events in config/sound.json. */
export type ActionCue = 'built' | 'moved' | 'turnEnded' | 'bought' | 'questDone' | 'upgraded';

/** Something that is heard until it is over: what builds up to something, or jets that fire. Its event's name, where it is, and the seconds left. */
interface Lasting {
  key: string;
  event: string;
  x: number;
  left: number;
}
/** The sound of it: when that will have run its course (ctx time). */
interface LastingSound {
  gain: GainNode;
  done: number;
}

/** The simulation's events of these types. */
type EventOf<T extends SimEvent['type']> = Extract<SimEvent, { type: T }>;

const chargeKey = (ship: number, slot: Slot) => `charge:${ship}:${slot}`,
  spoolKey = (ship: number) => `spool:${ship}`;
const hazardKey = (hazard: Hazard['type'], phase: Hazard['phase']) => `${phase}:${hazard}`;
/** A flare warns, and then goes off with a bang that rings out. Jets warn, and roar for as long as they fire. */
const hazardLasts = (hazard: Hazard['type'], phase: Hazard['phase']) =>
  phase === 'warning' || (phase === 'firing' && hazard === 'jets');

/** Seconds such a sound takes to fade when it is cut short, and how near its end it counts as finished. */
const LASTING_FADE = 0.05;
const LASTING_MARGIN = 0.1;
/** What has fewer seconds left than this is not heard, unless it has only just begun. */
const LASTING_LEAST = 0.2;
/** Seconds for everything to fade out as the fight is paused. */
const PAUSE_FADE = 0.02;

interface Loop {
  sources: AudioScheduledSourceNode[];
  gain: GainNode;
  pan: StereoPannerNode;
  r: Recipe;
}

const MUTE_STORAGE_KEY = 'starMelee.muted';
const VOLUME_STORAGE_KEY = 'starMelee.volume';
/** Ship radius at which sizePitch loops play at their written pitch. */
const REFERENCE_RADIUS = 30;

export class Sound {
  cfg: SoundSettings;
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  synth: Synth | null = null;
  muted = readMuted();
  /** The player's own volume, 0 to 1, on top of masterVolume. */
  volume = readVolume();
  /** The volume before the slider was taken hold of: what unmuting goes back to once it has been turned down to nothing. */
  private before = this.volume;
  /** The key now going down is the one that lets sound start. */
  private unlockingKey = false;
  /** The fight is paused, and every sound with it (see hold). */
  private paused = false;
  /** What was playing when it paused has been thrown away. */
  private dropped = false;
  /** The browser's audio is stopped, or starting again, because of a pause: to the player, sound is still on. */
  private asleep = false;
  private pauseTimer: ReturnType<typeof setTimeout> | undefined;
  /** Plays the volume blip while the fight's own audio is stopped by a pause. */
  private aside: { ctx: AudioContext; master: GainNode; synth: Synth } | null = null;
  /** One-shot sounds that may still be heard. */
  private playing = new Set<PlayedSound>();
  /** The "sound on" chime has played. */
  chimed = false;
  /** Sound name -> ctx time, for minInterval throttling. */
  lastPlayed = new Map<string, number>();
  /** `${loopName}:${shipId}` -> running loop nodes. */
  loops = new Map<string, Loop>();
  /** Looped ability sounds being held down: `${soundName}:${shipId}` -> until when (ctx time) it keeps going. */
  held = new Map<string, { name: string; ship: number; until: number }>();
  /** The sounds that were started of what lasts, for as long as it does (see `updateLasting`). */
  private lasting = new Map<string, LastingSound>();
  /** The keys of those that began since the last `update`. */
  private begun = new Set<string>();
  /** How fast the fight is shown: less than 1 in a slow-motion replay. */
  private pace = 1;
  listener: { x: number; halfWidth: number; arena?: Arena } = { x: 0, halfWidth: 1000 };
  /** The players flying from this screen: only they hear that their ship is low on crew or energy. */
  ownSeats: ReadonlySet<number> = new Set();
  watch = new ShipWatch();
  private readonly music: Music;
  /** True while the demo plays behind the menu. */
  ambient = false;
  /** Called when muted/ready changes, for the on-screen indicator. */
  onChange: (() => void) | null = null;

  constructor(cfg: SoundConfig) {
    this.cfg = cfg;
    this.music = new Music(cfg.music);
    if (!this.cfg.enabled || typeof window === 'undefined') return;
    // Browsers only allow audio after a user gesture, so create/resume lazily.
    const unlock = () => this.unlock();
    window.addEventListener('keydown', (e) => {
      if (!e.repeat) this.unlockingKey = this.status === 'locked';
      unlock();
    });
    // A touch counts as a gesture only once the finger lifts.
    for (const type of ['pointerdown', 'pointerup', 'click']) window.addEventListener(type, unlock);
  }

  unlock(): void {
    if (!this.cfg.enabled || (this.paused && this.asleep)) return;
    const AC = audioContextClass();
    if (!AC) return;
    const ctx = this.ctx ?? this.open(AC);
    // Safari can also report "interrupted" (e.g. after another tab took the audio).
    if (ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {});
  }

  private open(AC: typeof AudioContext): AudioContext {
    const ctx = new AC();
    this.ctx = ctx;
    this.connect(ctx);
    ctx.addEventListener('statechange', () => this.noticeState(ctx));
    return ctx;
  }

  /** The browser let sound start, or stopped it. */
  private noticeState(ctx: AudioContext): void {
    if (this.paused && ctx.state === 'running') {
      this.asleep = true;
      this.sleep();
    } // unlocked on the pause screen
    if (this.ready && !this.chimed) {
      this.chimed = true;
      this.sample();
    }
    this.onChange?.();
  }

  /** Make what every sound plays into, in place of what was there: the sounds, and the echo, under way in that are gone. */
  private connect(ctx: AudioContext): void {
    this.master?.disconnect();
    this.playing.clear();
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    this.synth = new Synth(ctx, this.master, this.cfg.master);
    this.applyVolume(true);
  }

  get ready(): boolean {
    return !!this.ctx && (this.ctx.state === 'running' || this.asleep);
  }

  /**
   * Stop every sound where it is while the fight is paused, and go on from there with it, so that a flare's warning
   * still ends as the flare fires. It fades out first: cut off in mid-wave, it would click.
   */
  hold(on: boolean): void {
    if (on === this.paused) return;
    this.paused = on;
    this.dropped = false;
    clearTimeout(this.pauseTimer);
    if (on) this.fallAsleep();
    else this.wakeUp();
  }

  private fallAsleep(): void {
    this.asleep = this.ready;
    this.applyVolume();
    this.pauseTimer = setTimeout(() => this.sleep(), PAUSE_FADE * 1000);
  }

  private wakeUp(): void {
    this.aside?.ctx.close().catch(() => {});
    this.aside = null;
    this.applyVolume();
    // A spectator's hidden page can catch up with a fight that has gone on, but draws nothing that would stop its engines.
    if (document.visibilityState === 'hidden') this.reset();
    if (!this.asleep || !this.ctx) return;
    const ctx = this.ctx,
      awake = () => this.awake(ctx);
    ctx.resume().then(awake, awake);
    this.pauseTimer = setTimeout(awake, 1000); // (a browser may leave the promise waiting)
  }

  /** The browser has had its time to go on with the sound of a fight that was paused. */
  private awake(ctx: AudioContext): void {
    if (this.paused || !this.asleep) return;
    this.asleep = false;
    if (this.ready) return;
    // It didn't start again: ask for a key or a tap. The fight goes on meanwhile, so what was held is out of date.
    this.reset();
    this.connect(ctx);
    this.onChange?.();
  }

  private sleep(): void {
    if (this.paused && this.asleep) this.ctx?.suspend().catch(() => {});
  }

  /** The music of where the player is, or none. Called on every frame. (Until sound can play there is nothing to fetch it for.) */
  setMusic(place: MusicPlace | null): void {
    if (!this.ctx || !this.ready) return;
    this.music.play(
      this.ctx,
      place,
      !this.muted && settings().music && this.cfg.music.volume > 0 && document.visibilityState !== 'hidden',
    );
  }

  /** Nothing is drawn while the page is hidden, so nothing else would stop an engine, a beam or the music sounding. */
  pageHidden(): void {
    if (!this.paused) {
      this.reset();
      if (this.ctx) this.music.stop(this.ctx);
      return;
    }
    this.sleep(); // at once: timers run late on a hidden page
    this.aside?.ctx.suspend().catch(() => {});
  }

  /** "off" (disabled in config), "muted", "locked" (waiting for a key press or click) or "on". */
  get status(): 'off' | 'muted' | 'locked' | 'on' {
    if (!this.cfg.enabled) return 'off';
    if (this.muted) return 'muted';
    return this.ready ? 'on' : 'locked';
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    keep(MUTE_STORAGE_KEY, this.muted ? '1' : '0');
    this.applyVolume();
    if (!this.muted) this.sample();
    this.onChange?.();
    return this.muted;
  }

  /** The mute key was pressed. If that press is what let sound start, it does only that: it would mute it again at once. */
  muteKey(): void {
    if (this.unlockingKey) this.unlockingKey = false;
    else this.toggleMute();
  }

  /** The volume slider moved (0 to 1). All the way down is muted (unmuting goes back to the volume before), and turning it up takes the mute off. */
  setVolume(volume: number): void {
    this.muted = volume <= 0;
    this.volume = this.muted ? this.before : clamp01(volume);
    this.applyVolume();
    this.onChange?.();
  }

  /** The slider was taken hold of, by a pointer or by the keyboard. */
  startVolume(): void {
    this.before = this.volume;
  }

  /** The slider was let go, or a key moved it: save where it is, and let the player hear how loud that is. */
  settleVolume(): void {
    keep(VOLUME_STORAGE_KEY, String(this.volume));
    keep(MUTE_STORAGE_KEY, this.muted ? '1' : '0');
    this.sample();
  }

  /** The blip that says sound is on, and how loud. */
  sample(): void {
    const name = this.cfg.events.unlock;
    if (!this.paused) {
      this.play(name);
      return;
    }
    const recipe = name ? this.cfg.sounds[name] : undefined,
      AC = audioContextClass();
    if (!recipe || this.muted || !this.cfg.enabled || !AC) return;
    this.aside ??= this.openAside(AC);
    const { ctx, synth } = this.aside;
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    this.applyVolume();
    synth.oneShot(recipe, ctx.currentTime, 0, {}, this.cfg.vary);
  }

  /** Audio of its own, for the blip while the fight's is stopped. */
  private openAside(AC: typeof AudioContext): NonNullable<Sound['aside']> {
    const ctx = new AC(),
      master = ctx.createGain();
    master.connect(ctx.destination);
    return { ctx, master, synth: new Synth(ctx, master, this.cfg.master) };
  }

  /** Quieter while the AI demo plays behind the menu. */
  setAmbient(on: boolean): void {
    if (this.ambient === on) return;
    this.ambient = on;
    this.applyVolume();
  }

  /** How loud everything is to be, from the config, the player's volume and the mute. */
  private loudest(): number {
    return this.muted ? 0 : this.cfg.masterVolume * loudness(this.volume);
  }

  applyVolume(instant = false): void {
    if (this.aside) this.aside.master.gain.value = this.level();
    if (!this.master || !this.ctx) return;
    const v = this.paused ? 0 : this.level();
    const g = this.master.gain,
      fade = this.paused ? PAUSE_FADE / 4 : 0.05;
    this.music.setLevel(this.ctx, this.paused ? 0 : this.loudest() * this.cfg.music.volume, fade);
    g.cancelScheduledValues(this.ctx.currentTime);
    if (instant) g.value = v;
    else g.setTargetAtTime(v, this.ctx.currentTime, fade);
  }

  /** The same for all but the music, which the demo behind the menu doesn't make any quieter. */
  private level(): number {
    return this.loudest() * (this.ambient ? this.cfg.menuVolume : 1);
  }

  /** Another fight starts, with these players flying from this screen. */
  newFight(ownSeats: ReadonlySet<number>): void {
    this.reset();
    // Left from the pause screen, the last fight's sounds must not go on in this one.
    // (Once a pause: a replay's timeline comes here on every frame of a drag, and making the echo again takes too long for that.)
    if (this.paused && this.ctx && !this.dropped) {
      this.connect(this.ctx);
      this.dropped = true;
    }
    this.watch.reset();
    this.ownSeats = ownSeats;
  }

  /** Stop every running loop, and the sound of whatever lasts (new match, menu, hidden page, a stalled online match). */
  reset(): void {
    this.held.clear();
    this.begun.clear();
    for (const key of [...this.lasting.keys()]) this.stopLasting(key);
    for (const key of [...this.loops.keys()]) this.stopLoop(key, { atOnce: true });
  }

  // ---------------------------------------------------------------- game hooks

  /** One simulation event (see World.emit). */
  onEvent(ev: SimEvent, world: World): void {
    if (!this.ready) return;
    this.noteWhatBegins(ev); // (while muted as well: it may be heard before it ends)
    if (this.muted) return;
    const ev2sound = this.cfg.events;
    switch (ev.type) {
      case 'ability':
        this.hearAbility(ev, world);
        return;
      case 'over':
        return; // the game says when, and how it ended for the players here: see `result`
      case 'refused':
        this.hearRefusal(ev, world);
        return;
      case 'charge':
      case 'spool':
        return; // these last: see `updateLasting`
      case 'explosion':
        this.hearExplosion(ev);
        return;
      case 'bump':
        this.hearBump(ev);
        return;
      case 'status':
        this.play(ev2sound[`status.${ev.kind}`], ev.x); // by the effect it puts on a ship ("status.freeze"...)
        return;
      case 'beam':
        this.hearBeam(ev, world);
        return;
      case 'hazard': {
        // "hazard.flare.firing"... (What lasts: see `updateLasting`.)
        if (!hazardLasts(ev.hazard, ev.phase))
          this.play(ev2sound[`hazard.${ev.hazard}.${ev.phase}`], ev.x, { time: ev.time });
        return;
      }
      case 'gate':
        this.play(ev2sound['gate.arrived'], ev.x);
        return;
      case 'fizzle':
        if (!ev.spent) this.play(ev2sound.fizzle, ev.x);
        return;
      case 'powerUp':
        this.play(ev2sound[`powerUp.${ev.phase}`], ev.x);
        return;
      case 'hit':
      case 'impact':
      case 'deflect':
        this.hearStrike(ev, world);
        return;
      default:
        this.hearByItsName(ev, world);
    }
  }

  /** What builds up to something, or lasts, begins: see `updateLasting`. */
  private noteWhatBegins(ev: SimEvent): void {
    if (ev.type === 'charge') this.begin(chargeKey(ev.id, ev.slot));
    if (ev.type === 'spool') this.begin(spoolKey(ev.id));
    if (ev.type === 'hazard' && hazardLasts(ev.hazard, ev.phase)) this.begin(hazardKey(ev.hazard, ev.phase));
  }

  /** A ship uses an ability. */
  private hearAbility(ev: EventOf<'ability'>, world: World): void {
    const ship = shipOf(world, ev.id);
    const ab = ship?.cfg[ev.slot];
    if (!ab) return;
    const name = this.abilitySound(ab);
    const r = name ? this.cfg.sounds[name] : undefined;
    // A looped sound for an ability (a flamethrower's roar) runs while the trigger keeps firing.
    if (r?.loop && this.ctx) this.holdLoop(name as string, ship!, r.holdFor ?? 0.3);
    else this.play(name, ship!.x);
  }

  /** Have a looped sound go on for a ship, for this many seconds more (see `keepHeldLoops`). */
  private holdLoop(name: string, ship: Ship, seconds: number): void {
    this.held.set(`${name}:${ship.id}`, { name, ship: ship.id, until: this.ctx!.currentTime + seconds });
  }

  /** A pilot can't pay for an ability: only those flying from this screen hear that. */
  private hearRefusal(ev: EventOf<'refused'>, world: World): void {
    for (const s of world.ships)
      if (s.id === ev.id && this.ownSeats.has(s.player)) this.play(this.cfg.events.refused, s.x);
  }

  /** By what blew up ("explosion.ship", "explosion.asteroid"...), else plain "explosion". */
  private hearExplosion(ev: EventOf<'explosion'>): void {
    const map = this.cfg.events,
      key = `explosion.${ev.what}`;
    this.play(key in map ? map[key] : map.explosion, ev.x);
  }

  /** Louder the harder things hit; rock-on-rock clacks are quieter still. */
  private hearBump(ev: EventOf<'bump'>): void {
    const k = rampUp(ev.speed ?? 0, this.cfg.bumpMaxVolumeSpeed) * (ev.asteroids ? 0.4 : 1);
    if (k > 0.05) this.play(this.cfg.events.bump, ev.x, { intensity: k });
  }

  /** The beam's own sound if its ability has one, else the plain one. (Sweeping beams emit an event every step; per-sound minInterval keeps that sane.) */
  private hearBeam(ev: EventOf<'beam'>, world: World): void {
    const ship = shipOf(world, ev.owner);
    const ab = ship && [ship.cfg.primary, ship.cfg.secondary].find((a) => a?.type === 'beam' && a.color === ev.color);
    if (ab && ab.sound !== undefined) this.play(ab.sound, ev.x);
    else this.play(this.cfg.events.beam, ev.x);
  }

  /** A weapon strikes, or is turned away: by weapon, "hit.<look>", then "hit.kinetic" / "hit.energy", then plain "hit". */
  private hearStrike(ev: EventOf<'hit' | 'impact' | 'deflect'>, world: World): void {
    let x: number | undefined = ev.x;
    if (x === undefined && ev.type !== 'impact') x = shipOf(world, ev.id)?.x;
    this.play(this.weaponSound(ev.type, ev.by), x, { intensity: this.strikeLoudness(ev) });
  }

  /** A shot's hit is louder the more damage it does. Anything else, a beam's too, is at full volume. */
  private strikeLoudness(ev: EventOf<'hit' | 'impact' | 'deflect'>): number {
    const shot = ev.type === 'hit' && ev.by && ev.by.look !== 'beam';
    return shot && this.cfg.hitMaxVolumeDamage > 0
      ? Math.min(1, this.cfg.hitMinVolume + ((1 - this.cfg.hitMinVolume) * ev.amount) / this.cfg.hitMaxVolumeDamage)
      : 1;
  }

  /** Any other event: the sound of its own name, where it happened, or else where its ship is. */
  private hearByItsName(ev: SimEvent, world: World): void {
    const e = ev as Partial<{ x: number; id: number; time: number }>;
    let x = e.x;
    if (x === undefined && e.id !== undefined) x = shipOf(world, e.id)?.x;
    this.play(this.cfg.events[ev.type], x, e);
  }

  /** A fight or a whole match ended: "over.draw", "over.loss" or "over.duel" if events lists it, else plain "over". */
  result(cue: ResultCue): void {
    const map = this.cfg.events;
    this.play(cue in map ? map[cue] : map.over);
  }

  /** Online, someone has joined this player's room. It plays in a hidden tab too, which is where the host often waits. */
  joined(): void {
    this.play(this.cfg.events.joined);
  }

  /** The player has done this on a campaign's map, or between two fights. (A ship that is built flies into its dock meanwhile: `Docks` in campaign-ui.tsx.) */
  acted(cue: ActionCue): void {
    this.play(this.cfg.events[cue]);
  }

  /** The sound for being struck by a weapon: the most specific of "<type>.<look>", "<type>.kinetic|energy", "<type>" in events. */
  weaponSound(type: string, by?: HitBy): string | false | null | undefined {
    const map = this.cfg.events;
    if (by)
      for (const key of [`${type}.${by.look}`, `${type}.${by.kinetic ? 'kinetic' : 'energy'}`])
        if (key in map) return map[key];
    return map[type];
  }

  /** Sound for using an ability: its own "sound" field, else events "ability.<type>.<look>" or "ability.<type>". */
  abilitySound(ab: Ability): string | false | null {
    if (ab.type === 'beam') return null; // the beam event itself makes the sound
    if (ab.sound !== undefined) return ab.sound;
    const map = this.cfg.events;
    const byLook = ab.type === 'projectile' && ab.look ? map[`ability.${ab.type}.${ab.look}`] : undefined;
    return byLook ?? map[`ability.${ab.type}`] ?? null;
  }

  /** Per-frame: continuous sounds (engines, tractor beams), shields that ran out, low crew, what lasts (see `updateLasting`), and the stereo listener. `told`: see ShipWatch.look. `pace`: how fast the fight is shown. */
  update(
    world: World | null | undefined,
    view?: { x: number; width?: number },
    told?: readonly Ship[],
    pace = 1,
  ): void {
    if (!world) return;
    const cues = this.watch.look(world.ships, told); // even while nothing can be heard, or old news would sound once it can
    if (!this.ready) return;
    this.letGo();
    if (view) this.listenFrom(view, world.arena);
    this.playCues(cues);
    const want = new Set<string>();
    this.keepShipLoops(world, want);
    this.keepHeldLoops(world, want);
    for (const key of [...this.loops.keys()]) if (!want.has(key)) this.stopLoop(key);
    this.updateLasting(world, pace);
  }

  /** Hear the fight from where the screen shows it. */
  private listenFrom(view: { x: number; width?: number }, arena: Arena): void {
    const width = view.width || arena.width; // a window of no size has no width
    this.listener = { x: view.x, halfWidth: Math.max(200, width / 2), arena };
  }

  /** A shield that ran out is heard by all; crew getting low, only by the ship's own player. */
  private playCues(cues: ReturnType<ShipWatch['look']>): void {
    for (const { cue, ship } of cues)
      if (cue !== 'lowCrew' || this.ownSeats.has(ship.player)) this.play(this.cfg.events[cue], ship.x);
  }

  /** Keep the engines and held beams of the ships running, and add their keys to `want`. */
  private keepShipLoops(world: World, want: Set<string>): void {
    for (const s of world.ships) {
      if (!s.alive) continue;
      const hidden = s.cloak > 0; // cloaked ships run silent
      if (s.thrusting && !hidden) want.add(this.loop('thrust', s));
      if (s.channel) want.add(this.loop(channelEvent(s.channel), s));
    }
  }

  /** Keep the looped sounds of abilities running while they are held (see `holdLoop`), and add their keys to `want`. */
  private keepHeldLoops(world: World, want: Set<string>): void {
    const now = this.ctx?.currentTime ?? 0;
    for (const [key, h] of this.held) {
      const ship = shipOf(world, h.ship);
      if (!ship?.alive || now > h.until) {
        this.held.delete(key);
        continue;
      }
      want.add(this.loopSound(h.name, ship));
    }
  }

  /**
   * Sounds that build up to something, and last until it comes, and those of jets, which last while they fire. That is
   * watched, rather than told of by an event, so that one that was cut short, by a stall online say, is heard again for the
   * time it has left. It falls silent if what it announces comes early, or not at all, or if the jets are gone early with
   * their black hole, and plays out otherwise.
   */
  private updateLasting(world: World, pace: number): void {
    const now = this.ctx!.currentTime,
      lasts = [...whatLasts(world)];
    // Slow motion goes on or off: what is under way would end too early or too late.
    if (pace !== this.pace) for (const [key, b] of this.lasting) if (now < b.done) this.stopLasting(key);
    this.pace = pace;
    for (const key of [...this.lasting.keys()]) if (!lasts.some((c) => c.key === key)) this.stopLasting(key);
    for (const { key, event, x, left } of lasts) {
      const time = left / pace;
      if (this.lasting.has(key) || (time < LASTING_LEAST && !this.begun.has(key))) continue;
      const played = this.play(this.cfg.events[event], x, { time });
      if (played) this.lasting.set(key, { gain: played.gain, done: now + time - LASTING_MARGIN });
    }
    this.begun.clear();
  }

  /** Something that lasts begins: its sound starts at the next `update`, taking over from that of the one before (a quick second press). */
  private begin(key: string): void {
    this.stopLasting(key);
    this.begun.add(key);
  }

  private stopLasting(key: string): void {
    const b = this.lasting.get(key);
    if (!b) return;
    this.lasting.delete(key);
    if (this.ctx && this.ctx.currentTime < b.done)
      b.gain.gain.setTargetAtTime(0, this.ctx.currentTime, LASTING_FADE / 3);
  }

  // ---------------------------------------------------------------- playing

  pan(x: number | null | undefined): number {
    if (x === undefined || x === null) return 0;
    const { x: lx, halfWidth, arena } = this.listener;
    const dx = arena ? arena.shortX(x - lx) : x - lx; // the short way across the wraparound edge
    const p = (dx / halfWidth) * this.cfg.stereoWidth;
    return clamp(p, -1, 1);
  }

  /**
   * Play a named recipe. `x` (arena units) places it in stereo; `ev` lets a
   * recipe use event fields, e.g. "duration": "time" for charge-up sounds.
   * Returns what is playing, or null if nothing is.
   */
  play(name: string | false | null | undefined, x?: number, ev: SoundContext = {}): PlayedSound | null {
    if (!name || !this.ctx || !this.synth || !this.ready || this.muted) return null;
    const recipe = this.cfg.sounds[name];
    if (!recipe) {
      warnOnce(`Unknown sound "${name}" (add it to config/sound.json "sounds")`);
      return null;
    }
    const now = this.ctx.currentTime;
    if (recipe.minInterval && now - (this.lastPlayed.get(name) ?? -1) < recipe.minInterval) return null;
    this.lastPlayed.set(name, now);
    const played = this.synth.oneShot(recipe, now, recipe.positional === false ? 0 : this.pan(x), ev, this.cfg.vary);
    this.playing.add(played);
    return played;
  }

  /** Disconnect the one-shot sounds that have ended, by the audio's own clock, which stands still in a pause. */
  private letGo(): void {
    for (const p of this.playing) {
      if (this.ctx!.currentTime < p.end + 0.2) continue;
      p.out.disconnect();
      this.playing.delete(p);
    }
  }

  /** Start (or keep) a looped sound for a ship; returns its key. */
  loop(name: string, ship: Ship): string {
    return this.loopSound(this.cfg.events[name] || '', ship, `${name}:${ship.id}`);
  }

  /** Start (or keep) a looped recipe by its sound name for a ship; returns its key. */
  loopSound(sound: string, ship: Ship, key = `${sound}:${ship.id}`): string {
    const r = this.cfg.sounds[sound];
    const ctx = this.ctx;
    if (!r || !ctx || !this.synth) return key;
    let l = this.loops.get(key);
    const now = ctx.currentTime;
    if (!l) {
      const { node, sources, pan } = this.synth.startLoop(r, now, sizePitch(r, ship));
      l = { sources, gain: node, pan, r };
      this.loops.set(key, l);
      if (r.start) this.play(r.start, ship.x);
    }
    // Loops are keyed per ship so both players' engines can be heard at once.
    l.gain.gain.setTargetAtTime(1, now, (r.fade ?? 0.08) / 3);
    l.pan.pan.setTargetAtTime(this.pan(ship.x), now, 0.05);
    return key;
  }

  stopLoop(key: string, { atOnce = false }: { atOnce?: boolean } = {}): void {
    const l = this.loops.get(key);
    if (!l || !this.ctx) return;
    this.loops.delete(key);
    const now = this.ctx.currentTime;
    const fade = atOnce ? 0.01 : (l.r.fade ?? 0.08);
    l.gain.gain.cancelScheduledValues(now);
    l.gain.gain.setTargetAtTime(0, now, fade / 3);
    for (const s of l.sources) s.stop(now + fade + 0.05);
    setTimeout(() => l.pan.disconnect(), (fade + 0.2) * 1000);
  }

  /**
   * Render one sound offline, as the speakers would get it at full volume
   * (for the sound board and the tests). Loops play for `seconds`.
   */
  async render(
    name: string,
    { seconds, time, intensity }: { seconds?: number; time?: number; intensity?: number } = {},
  ): Promise<AudioBuffer> {
    const r = this.cfg.sounds[name];
    if (!r) throw new Error(`Unknown sound "${name}"`);
    const rate = 44100;
    const tail = this.cfg.master.reverb ? this.cfg.master.reverb.seconds : 0.2;
    const len = r.loop ? (seconds ?? 1.5) : recipeLength(r, time) + tail;
    const ctx = new OfflineAudioContext(2, Math.ceil((len + 0.1) * rate), rate);
    const synth = new Synth(ctx, ctx.destination, this.cfg.master);
    if (r.loop) playLoopOnce(synth, r, len);
    else synth.oneShot(r, 0, 0, { time, intensity }, this.cfg.vary);
    return ctx.startRendering();
  }
}

const shipOf = (world: World, id: number): Ship | undefined => world.ships.find((s) => s.id === id);

/** Shots that charge, teleports that spool up, flares and jets that give warning, jets that fire, and gates that open. */
function* whatLasts(world: World): Generator<Lasting> {
  for (const { alive, id, x, charging, holdCharge, spool } of world.ships) {
    if (!alive) continue;
    if (charging) yield { key: chargeKey(id, charging.slot), event: 'charge', x, left: charging.t };
    if (holdCharge)
      yield {
        key: chargeKey(id, holdCharge.slot),
        event: 'charge',
        x,
        left: holdCharge.ab.holdCharge!.maxTime - holdCharge.t,
      };
    if (spool) yield { key: spoolKey(id), event: 'spool', x, left: spool.t };
  }
  for (const h of world.hazards)
    if (hazardLasts(h.type, h.phase))
      yield { key: hazardKey(h.type, h.phase), event: `hazard.${h.type}.${h.phase}`, x: h.x, left: h.t };
  // (Those that go back to closed do so in silence: all of them once the fight is decided, or one whose side is leaving.)
  if (world.endTimer === null)
    for (const g of world.gates)
      if (g.t > 0 && (g.exit || world.sides[g.player] !== world.leaving))
        yield { key: `gate:${g.player}`, event: 'gate.opening', x: g.x, left: g.t };
}

/** The event whose sound runs for as long as this is held. */
function channelEvent(channel: NonNullable<Ship['channel']>): string {
  if (channel.trail) return 'lightWall';
  return channel.damagePerSecond > 0 ? 'channelBeam' : 'tractor';
}

/** The pitch of a ship's loop: lower for a bigger ship, if the recipe goes by size. */
function sizePitch(r: Recipe, ship: Ship): number {
  return r.sizePitch ? (REFERENCE_RADIUS / Math.max(4, ship.cfg.radius || REFERENCE_RADIUS)) ** r.sizePitch : 1;
}

/** A looped recipe from the start, faded in, and out again by `len` seconds. */
function playLoopOnce(synth: Synth, r: Recipe, len: number): void {
  const { node, sources } = synth.startLoop(r, 0, 1);
  const fade = r.fade ?? 0.08;
  node.gain.setTargetAtTime(1, 0, fade / 3);
  node.gain.setTargetAtTime(0, len - fade, fade / 3);
  for (const s of sources) s.stop(len);
}

function audioContextClass(): typeof AudioContext | undefined {
  return window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
}

const readMuted = (): boolean => readKept(MUTE_STORAGE_KEY) === '1';

function readVolume(): number {
  const saved = readKept(VOLUME_STORAGE_KEY),
    v = saved ? Number(saved) : NaN;
  return Number.isFinite(v) ? clamp01(v) : 1;
}

/** How much to scale the sound for a slider at `volume` (0 to 1). Squared, as ears hear it: halfway sounds about half as loud. */
const loudness = (volume: number): number => volume * volume;

const warned = new Set<string>();
function warnOnce(msg: string): void {
  if (warned.has(msg)) return;
  warned.add(msg);
  console.warn(msg);
}
