// What the keys do on the screen that is up, and which of them a button's label names (src/match/screen-keys.ts says how the two hang
// together). What only one mode does with a key is in its own file, src/match/modes/. Here is the rest, and which comes first.

import type { KeyCode } from '../config/types.ts';
import type { HeldAction } from '../match/match-flow.ts';
import { act, heldAct, keyFor, NOTHING, type Act, type KeyUse } from '../match/screen-keys.ts';
import { keyLabel } from '../settings/key-letters.ts';
import type { Game } from './main.ts';

/** The keys that the ring of a hold names. */
const NAMED_KEYS = new Map<KeyUse['key'], 'Esc' | 'Enter'>([
  ['Escape', 'Esc'],
  ['Enter', 'Enter'],
]);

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
  readonly discardEdits = heldAct('closeEditor');
  readonly cancelOnline = act(() => this.g.goingOnline.leave());
  /** Leave by the status line, outside a match (in one it has to be held). */
  readonly hangUp = act(() => this.g.goingOnline.leave());
  /** End the pause, or close the box to leave from. */
  readonly resume = act(() => this.g.resume());
  readonly pause = act(() => this.g.pauseOrWait());
  readonly leave = heldAct('leave');
  readonly stopWaiting = heldAct('stopWaiting');
  readonly carryOn = act(() => this.g.online?.gauntlet.carryOn());
  readonly waitForNext = act(() => this.g.goingOnline.waitForNext());
  readonly rejoin = act(() => this.g.goingOnline.rejoinStranded());
  readonly leaveStranded = act(() => this.g.goingOnline.leaveStranded());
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
    else if (!this.mustHoldToQuit) this.g.quitMatch(); // (or the highlight has only now come there)
  });
  private readonly holdHighlighted = heldAct('leave');

  // ---------------------------------------------------------------- pressing them

  /** Do what the keys pressed since the last frame are for. Under a dialog or a page nothing else hears of any key. */
  press(): void {
    const { dialog } = this;
    if (dialog) {
      this.do(this.take(dialog));
      this.g.keys.clearPressed();
      return;
    }
    // Taken before the highlight moves, or a player who steers with this key would only move it. (Not so for the key that mutes: that steers.)
    let use = this.take(this.screen.filter((one) => one.act !== this.mute)),
      settled = this.g.steerHighlight();
    do {
      if (!(settled && use?.onItsOwn)) this.do(use);
      settled ||= !!use?.onItsOwn;
      use = this.dialog ? undefined : this.take(this.screen); // (each may bring another screen)
    } while (use);
  }

  /** The first of these whose key was pressed, and takes the press. */
  private take(uses: readonly KeyUse[]): KeyUse | undefined {
    return this.g.keys.anyPressed ? uses.find((use) => this.pressed(use)) : undefined;
  }

  private do(use: KeyUse | undefined): void {
    if (!use || use.tooSoon) return;
    const {
      key,
      act: { run, holds },
      tap,
    } = use;
    run();
    if (!holds) return;
    const by = NAMED_KEYS.get(key) ?? 'key';
    this.g.hold = { action: holds, by, seconds: 0, tap };
  }

  private pressed({ key, act }: KeyUse): boolean {
    const { keys, config } = this.g;
    if (key === undefined) return false;
    if (key === 'Enter') return keys.consumeEnter();
    if (key === 'Escape') return [config.controls.pause, 'Escape'].filter((k) => keys.consume(k)).length > 0;
    const staysDown = act.holds || act === this.mute; // (a player may also fly with the key that mutes)
    return staysDown ? keys.consume(key) : keys.consumeForScreen(key);
  }

  // ---------------------------------------------------------------- what the labels say

  /** What the key for this is called, if it has one on the screen that is up. None by touch. */
  nameFor(act: Act | undefined): string | undefined {
    return this.named((one) => one === act);
  }

  /** The same for what has to be held. */
  nameToHold(action: HeldAction): string | undefined {
    // (On the pause screen the hint says what Enter does. Its name on the button would come and go with the highlight.)
    return this.named((one) => one.holds === action && one !== this.holdHighlighted);
  }

  private named(is: (act: Act) => boolean): string | undefined {
    if (this.g.touchUi) return undefined;
    const key = this.keyFor(is);
    return key && keyLabel(key);
  }

  private keyFor(is: (act: Act) => boolean): KeyCode | undefined {
    const { dialog, screen, g } = this;
    if (!dialog) return keyFor(g.overlay === 'over' && g.rewatch.replay ? this.underReplay : screen, is);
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
    if (g.overlay === 'tweaks')
      return [{ key: 'Escape', act: g.editsUnsaved ? this.discardEdits : this.closeEditor, noButton: !!g.editor }]; // (the button is in the editor)
    if (g.sidePage)
      return [
        { key: 'Escape', act: this.leaveSidePage },
        { key: 'Enter', act: this.leaveSidePage },
        ...this.everywhere,
      ];
    // (Of what is typed in the field for a room's code, only Esc and the function keys get here.)
    if (g.overlay === 'online')
      return [{ key: 'Escape', act: this.cancelOnline, tooSoon: g.goingOnline.dialogGrace > 0 }, ...this.everywhere];
    return null;
  }

  private get screen(): KeyUse[] {
    const { g } = this,
      { current, rewatch } = g,
      choosing = current && g.choosing && !g.goingOnline.stranded ? current : null;
    return [
      // (Before the keys of controls.json, which may be the same: the buttons of a replay and of the campaign's map name these.)
      ...(rewatch.replay ? this.inReplay : []),
      ...(choosing?.keysFirst ? choosing.choosingUses() : []),
      ...(g.goingOnline.stranded && !rewatch.replay ? this.onceStranded : []), // (in a replay, Esc goes back to the result first)
      ...(g.enterCarriesOn && !g.goingOnline.stranded && !g.waitMenu
        ? [{ key: 'Enter', act: this.carryOn, tooSoon: g.goingOnline.dialogGrace > 0 }]
        : []),
      ...this.escape,
      ...(g.isPaused || g.waitMenu ? [{ key: 'Enter', act: this.forHighlighted, noButton: true }] : []),
      ...(choosing && !choosing.keysFirst ? choosing.choosingUses() : []),
      ...(g.state === 'menu' ? this.onMenu : []),
      ...(g.state === 'over' ? this.onResult : []),
      ...(g.state === 'over' && !rewatch.replay ? this.toWatch : []),
      ...(g.state === 'playing' && current ? current.fightUses() : []),
      ...this.everywhere,
      ...(g.state === 'menu' && !g.online ? g.picked.menuUses() : []),
    ];
  }

  /** What Enter does with the highlighted button of the pause screen, or of the box to leave from. */
  private get forHighlighted(): Act {
    return this.g.pauseChoice === 1 && this.mustHoldToQuit ? this.holdHighlighted : this.pressHighlighted;
  }

  private get mustHoldToQuit(): boolean {
    return this.g.isPaused && !!this.g.current?.holdsToQuit();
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
      again = !g.online || g.online.sameAgain;
    return [
      {
        key: 'Enter',
        act: again || g.spectating ? this.start : this.toMenu,
        tooSoon: g.resultGrace > 0,
        noButton: g.spectating,
      },
      { key: 'Escape', act: this.toMenu, noButton: g.spectating },
    ];
  }

  /** What the buttons of the result say while a replay gets ready to come up over them: the same as before. */
  private get underReplay(): KeyUse[] {
    return [...this.onResult, ...this.toWatch];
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

  /** The other side is lost: Enter goes on (for a host whose room is open, to wait for someone else), Esc to the menu. */
  private get onceStranded(): KeyUse[] {
    const tooSoon = this.g.goingOnline.dialogGrace > 0;
    return [
      { key: 'Enter', act: this.goOnOnceStranded, tooSoon },
      { key: 'Escape', act: this.leaveStranded, tooSoon },
    ];
  }

  /** What Enter does once the other side is lost: carry on, wait for the next, go back to the room or leave. */
  private get goOnOnceStranded(): Act {
    const { online } = this.g,
      stranded = this.g.goingOnline.stranded;
    if (online?.gauntlet.mayCarryOn) return this.carryOn;
    if (online?.waiting) return this.waitForNext;
    return stranded?.rejoin ? this.rejoin : this.leaveStranded;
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
    const resumes = (g.isPaused && !g.spectating) || g.waitMenu;
    return { key: 'Escape', act: resumes ? this.resume : this.pause, noButton: !resumes };
  }
}
