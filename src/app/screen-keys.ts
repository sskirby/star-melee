// What the keys do on the screen that is up, and which of them a button's label names (src/match/screen-keys.ts says how the two hang
// together). What only one mode does with a key is in its own file, src/match/modes/. Here is the rest, and which comes first.

import type { KeyCode } from '../config/types.ts';
import type { HeldAction } from '../match/match-flow.ts';
import { act, heldAct, keyFor, NOTHING, type Act, type KeyUse } from '../match/screen-keys.ts';
import { keyLabel } from '../settings/key-letters.ts';
import type { Game } from './main.ts';

export class ScreenKeys {
  private readonly g: Game;

  constructor(g: Game) {
    this.g = g;
  }

  // ---------------------------------------------------------------- what the buttons of all modes do, and the keys

  /** Start the match, or the next one, or say that you are ready for it. */
  readonly start = act(() => this.g.startMatch());
  readonly toMenu = act(() => this.g.showMenu());
  readonly leaveSidePage = act(() => this.g.leaveSidePage());
  readonly closeEditor = act(() => this.g.closeEditor());
  readonly cancelOnline = act(() => this.g.leaveOnline());
  /** Leave by the status line, outside a match (in one it has to be held). */
  readonly hangUp = act(() => this.g.leaveOnline());
  /** End the pause, or close the box to leave from. */
  readonly resume = act(() => this.g.resume());
  readonly pause = act(() => this.g.pauseOrWait());
  readonly leave = heldAct('leave');
  readonly stopWaiting = heldAct('stopWaiting');
  readonly carryOn = act(() => this.g.online?.gauntlet.carryOn());
  readonly waitForNext = act(() => this.g.waitForNext());
  readonly rejoin = act(() => this.g.rejoinParted());
  readonly leaveParted = act(() => this.g.leaveParted());
  readonly watchReplay = act(() => this.g.rewatch.watch());
  readonly watchHighlights = act(() => this.g.rewatch.watchHighlights());
  readonly skipHighlights = act(() => this.g.rewatch.skip());
  readonly pauseReplay = act(() => this.g.rewatch.pause());
  readonly slowReplay = act(() => this.g.rewatch.slow());
  readonly endReplay = act(() => this.g.rewatch.end());
  readonly mute = act(() => this.g.sound.muteKey());
  readonly settings = act(() => this.g.toggleSettings());

  private readonly closeOptions = act(() => this.g.showOptions(false));
  private readonly nextMode = act(() => this.g.setMode(this.g.nextMode));
  private readonly pressHighlighted = act(() => {
    if (this.g.pauseChoice === 0) this.g.resume();
    else this.g.quitMatch();
  });

  // ---------------------------------------------------------------- pressing them

  /** Do what the keys pressed since the last frame are for. Under a dialog or a page nothing else hears of any key. */
  press(): void {
    if (!this.g.keys.anyPressed) return;
    const { dialog } = this;
    if (dialog) {
      this.pressOne(dialog);
      this.g.keys.clearPressed();
    } else while (!this.dialog && this.pressOne(this.screen)); // (each may bring another screen)
  }

  /** Returns whether any of these was pressed. */
  private pressOne(uses: readonly KeyUse[]): boolean {
    const pressed = uses.find((use) => this.pressed(use));
    if (pressed && !pressed.tooSoon) this.do(pressed);
    return !!pressed;
  }

  private do({ key, act: { run, holds }, tap }: KeyUse): void {
    run();
    if (!holds) return;
    const by = key === 'Escape' ? 'Esc' : key === 'Enter' ? 'Enter' : 'key';
    this.g.hold = { action: holds, by, seconds: 0, tap };
  }

  private pressed({ key, act: { holds } }: KeyUse): boolean {
    const { keys, config } = this.g;
    if (key === undefined) return false;
    if (key === 'Enter') return keys.consumeEnter();
    if (key === 'Escape') return keys.consume(config.controls.pause) || keys.consume('Escape');
    return holds ? keys.consume(key) /* (it has to stay down) */ : keys.consumeForScreen(key);
  }

  // ---------------------------------------------------------------- what the labels say

  /** What the key for this is called, if it has one on the screen that is up. None by touch. */
  nameFor(act: Act | undefined): string | undefined {
    return this.named((one) => one === act);
  }

  /** The same for what has to be held. */
  nameToHold(action: HeldAction): string | undefined {
    return this.named(({ holds }) => holds === action);
  }

  private named(is: (act: Act) => boolean): string | undefined {
    if (this.g.touchUi) return undefined;
    const key = this.keyFor(is);
    return key && keyLabel(key);
  }

  private keyFor(is: (act: Act) => boolean): KeyCode | undefined {
    const { dialog, screen, g } = this;
    if (!dialog) return keyFor(screen, is);
    // (The menu stays in view under a box that lies over it, and its buttons stay as they are.)
    return keyFor(dialog, is) ?? (g.overMenu ? keyFor(screen, is) : undefined);
  }

  // ---------------------------------------------------------------- which key does what, where

  /** What the keys do now, the first use of each key before any other. */
  get now(): readonly KeyUse[] {
    return this.dialog ?? this.screen;
  }

  /** A dialog or a page has the keyboard to itself. */
  private get dialog(): KeyUse[] | null {
    const { g } = this;
    if (g.overlay === 'tweaks') return [{ key: 'Escape', act: this.closeEditor, noButton: !!g.editor }]; // (the editor itself is no part of the UI)
    if (g.sidePage)
      return [
        { key: 'Escape', act: this.leaveSidePage },
        { key: 'Enter', act: this.leaveSidePage },
        ...this.everywhere,
      ];
    // (Of what is typed in the field for a room's code, only Esc and the function keys get here.)
    if (g.overlay === 'online')
      return [{ key: 'Escape', act: this.cancelOnline, tooSoon: g.dialogGrace > 0 }, ...this.everywhere];
    return null;
  }

  private get screen(): KeyUse[] {
    const { g } = this,
      { current, rewatch } = g,
      choosing = current && g.choosing && !g.parted ? current : null;
    return [
      // (Before the keys of controls.json, which may be the same: the buttons of a replay and of the campaign's map name these.)
      ...(rewatch.replay ? this.inReplay : []),
      ...(choosing?.keysFirst ? choosing.choosingUses() : []),
      ...(g.parted && !rewatch.replay ? this.onceParted : []), // (in a replay, Esc goes back to the result first)
      ...(g.enterCarriesOn && !g.parted && !g.waitMenu
        ? [{ key: 'Enter', act: this.carryOn, tooSoon: g.dialogGrace > 0 }]
        : []),
      ...this.escape,
      ...(this.paused || g.waitMenu ? [{ key: 'Enter', act: this.pressHighlighted, noButton: true }] : []),
      ...(choosing && !choosing.keysFirst ? choosing.choosingUses() : []),
      ...(g.state === 'menu' ? this.onMenu : []),
      ...(g.state === 'over' ? this.onResult : []),
      ...(g.state === 'playing' && current ? current.fightUses() : []),
      ...this.everywhere,
      ...(g.state === 'menu' && !g.online ? g.picked.menuUses() : []),
    ];
  }

  private get paused(): boolean {
    return this.g.state === 'paused' || this.g.onlinePaused;
  }

  private get everywhere(): KeyUse[] {
    const { g } = this;
    return [
      { key: g.config.controls.mute, act: this.mute, noButton: true },
      { key: g.settingsKey, act: this.settings, noButton: true },
    ];
  }

  private get onMenu(): KeyUse[] {
    const { g } = this;
    return [
      { key: 'Enter', act: this.start, noButton: g.spectating },
      { key: g.modeKey, act: this.nextMode, noButton: true },
    ];
  }

  private get onResult(): KeyUse[] {
    const { g } = this,
      again = !g.online || g.online.sameAgain,
      watched = g.rewatch.replay ? [] : this.toWatch;
    return [
      {
        key: 'Enter',
        act: again || g.spectating ? this.start : this.toMenu,
        tooSoon: g.resultGrace > 0,
        noButton: g.spectating,
      },
      { key: 'Escape', act: this.toMenu, noButton: g.spectating },
      ...watched,
    ];
  }

  private get toWatch(): KeyUse[] {
    const { replayKey, highlightsKey, rewatch } = this.g;
    return [
      ...(rewatch.possible ? [{ key: replayKey, act: this.watchReplay }] : []),
      ...(rewatch.hasHighlights ? [{ key: highlightsKey, act: this.watchHighlights }] : []),
    ];
  }

  private get inReplay(): KeyUse[] {
    const { overlay, rewatch } = this.g,
      shown = overlay === 'replay'; // (not still getting ready)
    return [
      { key: 'Space', act: shown ? this.pauseReplay : NOTHING, noButton: !shown },
      { key: 'KeyH', act: shown ? this.slowReplay : NOTHING, noButton: !shown },
      {
        key: 'Enter',
        act: rewatch.reel ? this.skipHighlights : NOTHING /* not a rematch, from here */,
        noButton: !rewatch.reel,
      },
    ];
  }

  /** The other side is gone: Enter goes on (for a host whose room is open, to wait for someone else), Esc to the menu. */
  private get onceParted(): KeyUse[] {
    const { online, parted, dialogGrace } = this.g,
      tooSoon = dialogGrace > 0;
    const goOn = online?.gauntlet.mayCarryOn
      ? this.carryOn
      : online?.waiting
        ? this.waitForNext
        : parted?.rejoin
          ? this.rejoin
          : this.leaveParted;
    return [
      { key: 'Enter', act: goOn, tooSoon },
      { key: 'Escape', act: this.leaveParted, tooSoon },
    ];
  }

  /** Esc, where neither a replay's end nor the other side's leaving comes first. */
  private get escape(): KeyUse[] {
    const { g } = this,
      { rewatch, state } = g,
      key = 'Escape';
    if (g.optionsOpen) return [{ key, act: this.closeOptions, noButton: true }];
    const inFight = this.escapeInFight;
    if (g.online?.mayStopWaiting) return [{ key, act: this.stopWaiting, tap: inFight?.act }];
    if (inFight) return [inFight];
    if (rewatch.reel) return [{ key, act: this.skipHighlights }];
    if (rewatch.replay) return [{ key, act: this.endReplay, noButton: g.overlay !== 'replay' }];
    if (state === 'between') return [{ key, act: this.leave }];
    return [];
  }

  private get escapeInFight(): KeyUse | null {
    const { g } = this;
    if (g.state !== 'playing' && g.state !== 'paused') return null;
    const resumes = (this.paused && !g.spectating) || g.waitMenu;
    return { key: 'Escape', act: resumes ? this.resume : this.pause, noButton: !resumes };
  }
}
