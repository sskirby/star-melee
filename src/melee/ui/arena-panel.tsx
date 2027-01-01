// What a duel or a melee has among its options about the arena (how many hazards there are, and a special rule), and the two panels that open
// over the menu from there: the special rules, and, behind Custom, each hazard on its own beside a little map of what is picked. (Online everyone sees the
// same, and may look even if they may not change it.) What the choices do: src/melee/arena-choice.ts, src/sim/world/custom-hazards.ts.

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { FULL_TURN } from '../../maths/angles.ts';
import { isCustom } from '../arena-choice.ts';
import {
  counts,
  CUSTOM_CHOICES,
  CUSTOM_KEYS,
  type CustomHazards,
  type CustomKey,
} from '../../sim/world/custom-hazards.ts';
import { HAZARD_LEVELS } from '../../sim/world/hazard-level.ts';
import { Button, cx, Overlay, SwitchButton, SwitchRow } from '../../ui/kit/ui-kit.tsx';
import type { Game } from '../../app/main.ts';
import { SURPRISE } from '../../config/reserved-ids.ts';

type GameProps = { g: Game };

/** What the Hazards switch does (src/sim/world/hazard-level.ts). */
const HAZARDS_HELP =
  'High brings more asteroids, stars, black holes, platforms, mines, flares, jets and bigger planets. Low brings less.';

const capital = (word: string): string => word[0].toUpperCase() + word.slice(1);

/** What the special rule that is picked is called, if there is one. */
const ruleName = (g: Game): string | undefined =>
  g.arena.rule === SURPRISE ? 'Surprise me' : g.config.game.arenaRules.find((r) => r.id === g.arena.rule)?.name;

/** What is out of the ordinary about the arena that is picked, in one word, or ''. */
export const arenaWord = (g: Game): string =>
  ruleName(g)
    ? 'Special'
    : g.arena.changing && g.mayChangeBody
      ? 'Changing'
      : g.arena.hazards === 'normal'
        ? ''
        : isCustom(g.arena.hazards)
          ? 'Custom'
          : capital(g.arena.hazards);

/** Among the options of a mode whose arena can be picked: how many hazards there are, or exactly which, and a button for the panel with the special rules. (Whoever may not change them may look at them.) */
export function ArenaOptions({ g }: GameProps) {
  const { arena, maySetArena: may } = g,
    custom = isCustom(arena.hazards),
    changes = !!arena.changing && g.mayChangeBody,
    rule = ruleName(g);
  return (
    <>
      <SwitchRow id="hazard-level" label="Hazards" title={HAZARDS_HELP}>
        {HAZARD_LEVELS.map((level) => (
          <SwitchButton
            key={level}
            data-level={level}
            pressed={arena.hazards === level}
            disabled={!may}
            onClick={() => g.setArena({ hazards: level })}
          >
            {capital(level)}
          </SwitchButton>
        ))}
        <SwitchButton
          id="btn-custom-hazards"
          data-level="custom"
          pressed={custom}
          disabled={!may && !custom}
          onClick={() => {
            if (!custom) g.setArena({ hazards: g.customHazards });
            g.openSidePage('customHazards');
          }}
        >
          Custom ›
        </SwitchButton>
      </SwitchRow>
      <SwitchRow label="Rules">
        <Button
          id="btn-arena"
          title="A special rule for every ship"
          aria-haspopup="dialog"
          onClick={() => g.openSidePage('arena')}
          className="flex-1"
        >
          <span className={cx((rule || changes) && 'font-semibold text-gold')}>
            {rule ?? 'Standard'}
            {changes && ', changing centre'}
          </span>{' '}
          <span aria-hidden="true">›</span>
        </Button>
      </SwitchRow>
    </>
  );
}

/** A box over the menu with its title and Done, which has the focus. */
function PanelBox({ g, id, title, children }: GameProps & { id: string; title: string; children: ReactNode }) {
  const done = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    done.current?.focus({ preventScroll: true });
  }, []);
  return (
    <Overlay id={id} dim="dark" dense>
      <section
        role="dialog"
        aria-label={title}
        className="w-[900px] max-w-[calc(96*var(--vw))] shrink-0 rounded-xl border border-t-4 border-line border-t-gold bg-sheet/96 px-5.5 py-4 shadow-[0_8px_30px_rgb(0_0_0/0.6)] phone:px-3 phone:py-1.5"
      >
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 phone:mb-1.5 phone:gap-x-3">
          <h2 className="m-0 text-2xl phone:text-lg">{title}</h2>
          <div className="ml-auto flex items-center gap-4 phone:gap-3">
            <Button id="btn-arena-done" ref={done} className="phone:py-1" onClick={() => g.openSidePage(null)}>
              Done
            </Button>
          </div>
        </div>
        {children}
      </section>
    </Overlay>
  );
}

export function ArenaPanel({ g }: GameProps) {
  const { arena, maySetArena: may } = g,
    known = ruleName(g) !== undefined;
  const rules = [
    { id: null, name: 'Standard', text: 'The usual rules.' },
    ...g.config.game.arenaRules,
    { id: SURPRISE, name: 'Surprise me', text: 'One of these for every fight, rematches too.' },
  ];
  return (
    <PanelBox g={g} id="arena" title="Special rules">
      <div className="mb-3 flex items-center justify-between gap-x-4 phone:mb-1.5 phone:gap-x-3">
        <p className="m-0 text-sm opacity-70 phone:text-xs">
          For every ship in the fight.
          {g.mode === 'melee' && !g.mayChangeBody && ' The centre can only change when the last one flying wins.'}
        </p>
        {g.mode === 'melee' && (
          <SwitchRow
            id="body-changes"
            label="Centre"
            className={cx('shrink-0 phone:[&_button]:py-1', !g.mayChangeBody && 'opacity-40')}
          >
            {[false, true].map((changing) => (
              <SwitchButton
                key={String(changing)}
                data-changing={changing}
                pressed={(!!arena.changing && g.mayChangeBody) === changing}
                disabled={!may || !g.mayChangeBody}
                onClick={() => g.setArena({ changing })}
              >
                {changing ? 'Changes after a loss' : 'Stays'}
              </SwitchButton>
            ))}
          </SwitchRow>
        )}
      </div>
      <div
        id="arena-rules"
        role="group"
        aria-label="Special rule"
        className="grid grid-cols-2 gap-3 min-[640px]:grid-cols-3 phone:gap-2"
      >
        {rules.map(({ id, name, text }) => {
          const on = id === null ? !known : arena.rule === id;
          return (
            <Button
              key={id}
              data-rule={id ?? 'standard'}
              aria-pressed={on}
              disabled={!may}
              onClick={() => g.setArena({ rule: id })}
              className={cx(
                'flex min-h-20 flex-col gap-0.5 px-3.5 py-2.5 text-left phone:min-h-15 phone:px-2.5 phone:py-1.5',
                on && 'border-gold shadow-[inset_4px_0_0_var(--color-gold)]',
              )}
            >
              <b className={cx('font-semibold phone:text-sm', on && 'text-gold')}>{name}</b>
              <span className="text-sm opacity-75 phone:text-2xs">{text}</span>
            </Button>
          );
        })}
      </div>
    </PanelBox>
  );
}

/** What the rows are called, and their choices where the word itself won't do. */
const ROWS: Readonly<Record<CustomKey, string>> = {
  centre: 'Centre',
  size: 'Size',
  layout: 'Asteroids',
  asteroids: 'How many',
  minefield: 'Minefield',
  platforms: 'Platforms',
  flares: 'Flares, jets',
  powerUps: 'Power-ups',
};
const CHOICES: Readonly<Record<string, string>> = { blackHole: 'Black hole', one: '1', two: '2' };

export function CustomHazardsPanel({ g }: GameProps) {
  const { arena, maySetArena: may } = g,
    hazards = isCustom(arena.hazards) ? arena.hazards : g.customHazards;
  return (
    <PanelBox g={g} id="custom-hazards" title="Custom hazards">
      <div className="grid grid-cols-1 gap-4 min-[600px]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] phone:gap-3">
        <ArenaMap hazards={hazards} />
        <div className="flex flex-col gap-2 phone:gap-[3px]">
          {CUSTOM_KEYS.map((key) => (
            <SwitchRow
              key={key}
              data-hazard={key}
              label={ROWS[key]}
              className={cx(
                '[&>span]:w-24 [&>span]:shrink-0 phone:[&_button]:px-1 phone:[&_button]:py-[3px] phone:[&_button]:text-xs phone:[&>span]:w-18 phone:[&>span]:text-xs',
                !counts(key, hazards) && 'opacity-40',
              )}
            >
              {CUSTOM_CHOICES[key].map((choice) => (
                <SwitchButton
                  key={choice}
                  data-choice={choice}
                  pressed={hazards[key] === choice}
                  disabled={!may || !counts(key, hazards)}
                  onClick={() => g.setArena({ hazards: { ...hazards, [key]: choice } })}
                >
                  {CHOICES[choice] ?? capital(choice)}
                </SwitchButton>
              ))}
            </SwitchRow>
          ))}
        </div>
      </div>
    </PanelBox>
  );
}

// ---------------------------------------------------------------- the map

const MID = { x: 100, y: 100 };
const spot = (turn: number, out: number) => ({
  x: MID.x + Math.cos(turn * FULL_TURN) * out,
  y: MID.y + Math.sin(turn * FULL_TURN) * out,
});
/** Far from even, but the same every time. */
const uneven = (n: number, of: number): number => (n * 0.618034 * of) % of;

const SIZES = { any: 22, small: 16, medium: 22, large: 29 } as const;
const ROCKS = { none: 0, few: 8, normal: 16, many: 32, packed: 48 } as const;
const WEDGES = { off: 0, rare: 1, normal: 2, often: 3 } as const;
const DROPS = { off: 0, normal: 1, many: 3 } as const;
/** What is left to chance is drawn this faint. */
const MAYBE = 0.35;

/** A sketch of the arena, not to scale: what is picked, and faintly what may be there. */
function ArenaMap({ hazards: h }: { hazards: CustomHazards }) {
  const r = SIZES[h.size],
    anyBody = h.centre === 'any',
    planet = counts('minefield', h),
    rocks = Array.from({ length: ROCKS[h.asteroids] }, (_, i) => i);
  const flares = h.centre === 'star' ? WEDGES[h.flares] : 0,
    jets = h.centre === 'blackHole' && h.flares !== 'off';
  const platforms = planet && h.platforms !== 'none' ? (h.platforms === 'one' ? 1 : 2) : 0;
  return (
    <div className="flex min-h-40 flex-col rounded-lg border border-line bg-space phone:min-h-0 max-[599px]:[display:none]">
      {/* (Placed so that the rows beside it say how high it is.) */}
      <div className="relative flex-1">
        <svg
          viewBox="0 0 200 200"
          className="absolute inset-0 size-full"
          role="img"
          aria-label="A sketch of this arena"
        >
          <defs>
            <radialGradient id="map-planet" cx=".35" cy=".3">
              <stop offset="0" className="[stop-color:var(--color-energy)]" />
              <stop offset="1" className="[stop-color:var(--color-accent)]" />
            </radialGradient>
            <radialGradient id="map-star">
              <stop offset="0" className="[stop-color:var(--color-white)]" />
              <stop offset=".6" className="[stop-color:var(--color-gold)]" />
              <stop offset="1" className="[stop-color:var(--color-ember)]" />
            </radialGradient>
          </defs>
          <g className="rocks fill-rock stroke-rock" strokeWidth="0" opacity={h.layout === 'any' ? MAYBE : 1}>
            {rocks.map((i) => {
              if (h.layout !== 'shower') {
                const { x, y } = spot(i / rocks.length, 72 + uneven(i, 14));
                return <circle key={i} cx={x} cy={y} r={2 + (i % 3)} />;
              }
              const x = 12 + uneven(i, 176),
                y = 10 + uneven(i * 7 + 3, 180);
              return (
                <g key={i}>
                  <path d={`M${x} ${y}l-9 -5`} strokeWidth="1" opacity=".6" />
                  <circle cx={x} cy={y} r={2 + (i % 3)} />
                </g>
              );
            })}
          </g>
          {Array.from({ length: flares }, (_, i) => {
            const a = spot(i / 3 + 0.05, 62),
              b = spot(i / 3 + 0.17, 62);
            return (
              <path
                key={i}
                className="flare fill-ember"
                d={`M${MID.x} ${MID.y}L${a.x} ${a.y}A62 62 0 0 1 ${b.x} ${b.y}Z`}
                opacity=".5"
              />
            );
          })}
          {jets && (
            <path
              className="jets fill-jet"
              d="M96 100L88 20h24L104 100L112 180h-24z"
              opacity={{ off: 0, rare: 0.3, normal: 0.5, often: 0.85 }[h.flares]}
              transform="rotate(25 100 100)"
            />
          )}
          {planet && h.minefield !== 'off' && (
            <g className="mines fill-ember" opacity={h.minefield === 'on' && !anyBody ? 1 : MAYBE}>
              {Array.from({ length: 10 }, (_, i) => {
                const { x, y } = spot(i / 10, r + 15);
                return <circle key={i} cx={x} cy={y} r="2.2" />;
              })}
            </g>
          )}
          {h.centre === 'blackHole' ? (
            <g>
              <circle cx="100" cy="100" r={r + 5} className="fill-none stroke-jet" strokeWidth="3" opacity=".7" />
              <circle cx="100" cy="100" r={r} className="fill-black" />
            </g>
          ) : (
            <circle
              cx="100"
              cy="100"
              r={r}
              fill={anyBody ? 'none' : h.centre === 'star' ? 'url(#map-star)' : 'url(#map-planet)'}
              className={anyBody || h.size === 'any' ? 'stroke-ink' : undefined}
              strokeDasharray="3 4"
              opacity={anyBody ? 0.7 : 1}
            />
          )}
          {anyBody && (
            <text x="100" y="107" textAnchor="middle" fontSize="20" className="fill-ink" opacity=".7">
              ?
            </text>
          )}
          {Array.from({ length: platforms }, (_, i) => {
            const { x, y } = spot(i / 2 + 0.64, r + 26);
            return (
              <rect
                key={i}
                className="platform fill-gold"
                x={x - 6}
                y={y - 3}
                width="12"
                height="6"
                transform={`rotate(${40 + i * 180} ${x} ${y})`}
                opacity={h.platforms === 'maybe' || anyBody ? MAYBE : 1}
              />
            );
          })}
          {Array.from({ length: DROPS[h.powerUps] }, (_, i) => {
            const { x, y } = spot(i / 3 + 0.3, r + 34);
            return (
              <rect
                key={i}
                className="drop fill-crew"
                x={x - 3.5}
                y={y - 3.5}
                width="7"
                height="7"
                transform={`rotate(45 ${x} ${y})`}
              />
            );
          })}
          <path d="M12 60l14 6-14 6 4-6z" className="fill-energy" />
          <path d="M188 128l-14 6 14 6-4-6z" className="fill-muted" />
        </svg>
      </div>
      <p className="m-0 px-2 pb-1.5 text-center text-xs opacity-60 phone:pb-0.5 phone:text-2xs">
        Faint: only in some fights
      </p>
    </div>
  );
}
