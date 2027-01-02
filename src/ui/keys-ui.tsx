// The Keys page of the Settings: which keys each player flies with, on a drawn keyboard and in a table. Pick a layout
// (src/settings/key-layouts.ts), or click a key and press another (Game.takeKey, src/settings/rebind.ts).

import { useEffect, useState, type ReactNode } from 'react';
import type { Game } from '../app/main.ts';
import { KEY_LAYOUTS, LETTER_NAMES, type KeyLayout, type Letters } from '../settings/key-layouts.ts';
import { keyLabel } from '../settings/key-letters.ts';
import { keyAt, sameSlot, slotName, slotOf, USE_NAMES, type KeySlot } from '../settings/rebind.ts';
import { settings } from '../settings/settings.ts';
import { SidePage } from './kit/side-page.tsx';
import { Button, cx, playerColor, SwitchButton } from './kit/ui-kit.tsx';
import type { ControlsConfig, KeyCode, PlayerKeys } from '../config/types.ts';
import { GAME_KEYS } from '../config/key-names.ts';
import { playerNumber } from '../config/players.ts';

type GameProps = { g: Game };

/** A key of the drawing: its code, its left edge, its row, and its width and height, all in widths of a letter's key. */
type DrawnKey = [code: KeyCode, x: number, y: number, width?: number, height?: number];
const row = (codes: string[], x: number, y: number): DrawnKey[] => codes.map((code, i) => [code, x + i, y]);
const letters = (text: string) => [...text].map((c) => `Key${c}`);

const MAIN: DrawnKey[] = [
  ...row(['Backquote', ...[...'1234567890'].map((d) => `Digit${d}`), 'Minus', 'Equal'], 0, 0),
  ['Backspace', 13, 0, 2],
  ['Tab', 0, 1, 1.5],
  ...row([...letters('QWERTYUIOP'), 'BracketLeft', 'BracketRight'], 1.5, 1),
  ['Backslash', 13.5, 1, 1.5],
  ['CapsLock', 0, 2, 1.75],
  ...row([...letters('ASDFGHJKL'), 'Semicolon', 'Quote'], 1.75, 2),
  ['Enter', 12.75, 2, 2.25],
  ['ShiftLeft', 0, 3, 2.25],
  ...row([...letters('ZXCVBNM'), 'Comma', 'Period', 'Slash'], 2.25, 3),
  ['ShiftRight', 12.25, 3, 2.75],
];
const LAPTOP: DrawnKey[] = [
  ['Fn', 0, 4],
  ['ControlLeft', 1, 4],
  ['AltLeft', 2, 4],
  ['MetaLeft', 3, 4, 1.25],
  ['Space', 4.25, 4, 5.5],
  ['MetaRight', 9.75, 4, 1.25],
  ['AltRight', 11, 4],
  ['ArrowLeft', 12, 4.5, 1, 0.5],
  ['ArrowUp', 13, 4, 1, 0.5],
  ['ArrowDown', 13, 4.5, 1, 0.5],
  ['ArrowRight', 14, 4.5, 1, 0.5],
];
const DESKTOP: DrawnKey[] = [
  ['ControlLeft', 0, 4, 1.25],
  ['MetaLeft', 1.25, 4, 1.25],
  ['AltLeft', 2.5, 4, 1.25],
  ['Space', 3.75, 4, 6.25],
  ['AltRight', 10, 4, 1.25],
  ['MetaRight', 11.25, 4, 1.25],
  ['ContextMenu', 12.5, 4, 1.25],
  ['ControlRight', 13.75, 4, 1.25],
  ...row(['Insert', 'Home', 'PageUp'], 15.3, 0),
  ...row(['Delete', 'End', 'PageDown'], 15.3, 1),
  ['ArrowUp', 16.3, 3],
  ...row(['ArrowLeft', 'ArrowDown', 'ArrowRight'], 15.3, 4),
];
const NUMBER_PAD: DrawnKey[] = [
  ...row(['NumLock', 'NumpadDivide', 'NumpadMultiply', 'NumpadSubtract'], 18.6, 0),
  ...row(['Numpad7', 'Numpad8', 'Numpad9'], 18.6, 1),
  ['NumpadAdd', 21.6, 1, 1, 2],
  ...row(['Numpad4', 'Numpad5', 'Numpad6'], 18.6, 2),
  ...row(['Numpad1', 'Numpad2', 'Numpad3'], 18.6, 3),
  ['NumpadEnter', 21.6, 3, 1, 2],
  ['Numpad0', 18.6, 4, 2],
  ['NumpadDecimal', 20.6, 4],
];

const codesOf = (keys: DrawnKey[]): Set<KeyCode> => new Set(keys.map(([code]) => code));
const ON_PAD = codesOf(NUMBER_PAD),
  ON_LAPTOP = codesOf([...MAIN, ...LAPTOP]),
  ON_DESKTOP = codesOf(DESKTOP);

/** A European keyboard has one more key, beside a shorter left Shift. */
const EUROPEAN: DrawnKey[] = [
  ...MAIN.filter(([code]) => code !== 'ShiftLeft'),
  ['ShiftLeft', 0, 3, 1.25],
  ['IntlBackslash', 1.25, 3],
];

/** The smallest keyboard that has all of these keys. (None has the F keys and such, which are in the table only.) */
export function boardFor({ players }: ControlsConfig): DrawnKey[] {
  const used = players.flatMap((keys) => Object.values(keys));
  const main = used.includes('IntlBackslash') ? EUROPEAN : MAIN;
  if (used.some((code) => ON_PAD.has(code))) return [...main, ...DESKTOP, ...NUMBER_PAD];
  return [...main, ...(used.some((code) => ON_DESKTOP.has(code) && !ON_LAPTOP.has(code)) ? DESKTOP : LAPTOP)];
}

/** What a key does, as short as it has to be on the key. */
const ON_USED: Readonly<Record<keyof PlayerKeys, string>> = {
  left: 'left',
  right: 'right',
  thrust: 'thrust',
  down: 'menu',
  primary: 'primary',
  secondary: 'special',
};

const UNIT = 44;
const px = (n: number) => n * UNIT;
/** A laptop's flat arrows, but for the one that goes up: there is no room on them for what they do, so it is below them. */
const isLow = ([, , y, , h = 1]: DrawnKey): boolean => h < 1 && y > 4;

const USES = ['left', 'right', 'thrust', 'down', 'primary', 'secondary'] as const;

export function KeysPage({ g, wait }: GameProps & { wait?: ReactNode }) {
  const { keyLayout, letters: printed } = settings(),
    { controls, game } = g.config;
  return (
    <SidePage g={g} id="keys" title="Keys" closeId="btn-keys-close" wait={wait}>
      <div className="flex w-[900px] max-w-[calc(94*var(--vw))] shrink-0 flex-col gap-2">
        <div className="grid grid-cols-1 gap-x-9 gap-y-2 rounded-lg border border-line bg-panel/85 px-4 py-2 min-[860px]:grid-cols-[3fr_2fr]">
          <Choice label="Layout" hint={KEY_LAYOUTS[keyLayout].what}>
            {(Object.keys(KEY_LAYOUTS) as KeyLayout[]).map((id) => (
              <SwitchButton key={id} data-layout={id} pressed={keyLayout === id} onClick={() => g.pickKeyLayout(id)}>
                {KEY_LAYOUTS[id].name}
              </SwitchButton>
            ))}
          </Choice>
          <Choice label="Letters on your keys" hint="Only changes their names">
            {(Object.keys(LETTER_NAMES) as Letters[]).map((id) => (
              <SwitchButton key={id} pressed={printed === id} onClick={() => g.changeSetting('letters', id)}>
                {LETTER_NAMES[id]}
              </SwitchButton>
            ))}
          </Choice>
        </div>
        <Board g={g} />
        <p id="key-note" className="m-0 min-h-5 text-center text-sm font-semibold text-gold">
          {g.keyNote}
        </p>
        <div className="overflow-x-auto rounded-lg border border-line bg-panel/85 px-4 py-2">
          <table className="w-full text-center [&_td]:p-0.5 [&_th]:px-1 [&_th]:text-xs [&_th]:font-normal">
            <thead>
              <tr>
                <td></td>
                {USES.map((use) => (
                  <th key={use} scope="col" className="opacity-70">
                    {USE_NAMES[use]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {controls.players.map((_, player) => (
                <tr key={player} style={playerColor(game.render.playerColors[player])}>
                  <th scope="row" className="font-bold whitespace-nowrap text-(--pc)">
                    Player {player + 1}
                  </th>
                  {USES.map((use) => (
                    <td key={use}>
                      <KeyButton g={g} slot={{ player: playerNumber(player), use }} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-1.5 flex flex-wrap items-center justify-evenly gap-x-2.5 gap-y-1 border-t border-rule pt-1.5 [--pc:var(--color-edge)]">
            {GAME_KEYS.map((use) => (
              <span key={use} className="flex items-center gap-1.5 text-xs">
                <span className="opacity-70">{USE_NAMES[use]}</span>
                <KeyButton g={g} slot={{ use }} />
              </span>
            ))}
          </div>
        </div>
      </div>
    </SidePage>
  );
}

const Choice = ({ label, hint, children }: { label: string; hint: string; children: ReactNode }) => (
  <div role="group" aria-label={label} className="flex flex-col items-start gap-y-1">
    <div>
      <div className="text-sm font-semibold">{label}</div>
      <div className="text-xs opacity-65">{hint}</div>
    </div>
    <div className="flex flex-wrap [--pc:var(--color-gold)] [&>button]:px-3 [&>button]:py-1 [&>button]:text-xs">
      {children}
    </div>
  </div>
);

/** The players' keys on a keyboard, in their colours. They light up while pressed. */
function Board({ g }: GameProps) {
  const down = useKeysDown();
  const { controls } = g.config,
    keys = boardFor(controls);
  return (
    <svg
      id="keyboard"
      viewBox={viewBoxOf(controls, keys)}
      role="img"
      aria-label="A keyboard with each player's keys"
      className={cx(
        'block h-auto w-full shrink-0',
        g.online ? 'max-h-[max(120px,min(38vh,100vh-476px))]' : 'max-h-[max(150px,min(38vh,100vh-430px))]',
      )}
    >
      {keys.map((drawn) => (
        <Keycap key={drawn[0]} g={g} drawn={drawn} held={down.has(drawn[0])} />
      ))}
    </svg>
  );
}

/** The keys that are held down now. */
function useKeysDown(): ReadonlySet<KeyCode> {
  const [down, setDown] = useState<ReadonlySet<KeyCode>>(new Set());
  useEffect(() => {
    const hold = (e: KeyboardEvent) => setDown((was) => (was.has(e.code) ? was : new Set([...was, e.code])));
    const letGo = (e: KeyboardEvent) => setDown((was) => new Set([...was].filter((code) => code !== e.code)));
    const none = () => setDown(new Set());
    window.addEventListener('keydown', hold);
    window.addEventListener('keyup', letGo);
    window.addEventListener('blur', none);
    return () => {
      window.removeEventListener('keydown', hold);
      window.removeEventListener('keyup', letGo);
      window.removeEventListener('blur', none);
    };
  }, []);
  return down;
}

/** The drawing's frame: as wide as its keys, with room below for what a low arrow does, if one is flown with. */
function viewBoxOf(controls: ControlsConfig, keys: readonly DrawnKey[]): string {
  const width = Math.max(...keys.map(([, x, , w = 1]) => x + w)),
    below = keys.some((key) => isLow(key) && slotOf(controls, key[0])?.player !== undefined);
  return `-2 -2 ${px(width) + 4} ${px(5) + (below ? 16 : 4)}`;
}

/** One key of the drawing, with what is printed on it, and what it does if a player flies with it. */
function Keycap({ g, drawn, held }: GameProps & { drawn: DrawnKey; held: boolean }) {
  const [code, x, y, w = 1, h = 1] = drawn;
  const { controls, game } = g.config;
  const slot = slotOf(controls, code),
    flown = slot?.player !== undefined,
    waits = !!slot && sameSlot(g.rebinding, slot),
    lit = waits || (flown && held);
  const middle = px(x + w / 2),
    room = flown && h >= 1,
    below = flown && isLow(drawn);
  return (
    <g
      data-key={code}
      data-lit={lit || undefined}
      className={cx(flown && 'cursor-pointer')}
      style={flown ? playerColor(game.render.playerColors[slot.player!]) : undefined}
      onClick={flown ? () => g.askForKey(slot) : undefined}
    >
      <KeyShape drawn={drawn} className={lit ? 'fill-gold stroke-gold' : 'fill-btn stroke-line'} />
      {flown && !lit && <KeyShape drawn={drawn} className="fill-(--pc)/25 stroke-(--pc)" />}
      <text
        x={middle}
        y={px(y + h / 2) + (room ? 0 : 4)}
        textAnchor="middle"
        className={cx(lit ? 'fill-black' : 'fill-ink', flown ? 'text-md font-bold' : 'text-xs opacity-50')}
      >
        {onKey(code)}
      </text>
      {below && (
        <text x={middle} y={px(5) + 10} textAnchor="middle" fontSize="10" className="fill-ink">
          {ON_USED[slot.use as keyof PlayerKeys]}
        </text>
      )}
      {room && (
        <text
          x={middle}
          y={px(y + h / 2) + 13}
          textAnchor="middle"
          fontSize="10"
          className={lit ? 'fill-black' : 'fill-ink'}
        >
          {ON_USED[slot.use as keyof PlayerKeys]}
        </text>
      )}
    </g>
  );
}

/** The outline of a key, with a gap to the next. */
const KeyShape = ({ drawn: [, x, y, w = 1, h = 1], className }: { drawn: DrawnKey; className: string }) => (
  <rect x={px(x) + 2} y={px(y) + 2} width={px(w) - 4} height={px(h) - 4} rx="6" className={className} />
);

/** What is printed on the keys whose names are too long for them. */
const SHORT: Readonly<Record<string, string>> = {
  Backspace: '⌫',
  Tab: 'tab',
  CapsLock: 'caps',
  Enter: 'enter',
  ShiftLeft: 'shift',
  ShiftRight: 'shift',
  ControlLeft: 'ctrl',
  ControlRight: 'ctrl',
  AltLeft: 'alt',
  AltRight: 'alt',
  MetaLeft: '⌘',
  MetaRight: '⌘',
  ContextMenu: '≡',
  Fn: 'fn',
  Space: '',
  Insert: 'ins',
  Home: 'home',
  PageUp: 'pgup',
  Delete: 'del',
  End: 'end',
  PageDown: 'pgdn',
  NumLock: 'num',
  NumpadEnter: '⏎',
};
const onKey = (code: KeyCode): string => SHORT[code] ?? keyLabel(code).replace(/^pad /, '');

/** The key that a use has, to click for another. */
function KeyButton({ g, slot }: GameProps & { slot: KeySlot }) {
  const waits = sameSlot(g.rebinding, slot),
    code = keyAt(g.config.controls, slot),
    name = code === undefined ? 'none' : keyLabel(code);
  return (
    <Button
      data-slot={`${slot.player ?? 'game'}.${slot.use}`}
      aria-label={`${slotName(slot)}: ${waits ? 'press a key' : name}`}
      aria-pressed={waits}
      className="min-w-11 border-(--pc) px-2 py-1 font-bold whitespace-nowrap aria-pressed:bg-gold aria-pressed:text-black"
      onClick={() => g.askForKey(slot)}
    >
      {waits ? '…' : name}
    </Button>
  );
}
