// The model gallery (tools/model-gallery.html, which says what its address can ask for): every model in the game. Each kind has a page with all of it, and
// each model one of its own, with the others of its kind along the bottom and the way to the models that it has to do with.

import { useEffect, useRef, useState, type ComponentProps, type MouseEvent } from 'react';
import { createRoot } from 'react-dom/client';
import * as sentry from '../../telemetry/sentry.ts';
import { reportPlayerProblem, startErrorReporting } from '../../telemetry/telemetry.ts';
import { openGpu } from '../../telemetry/gpu-reports.ts';
import { PROTOCOL_VERSION } from '../../online/protocol.ts';
import { $ } from '../../browser/element.ts';
import { cx } from '../../ui/kit/ui-kit.tsx';
import { pageConfig } from '../shared/page-config.ts';
import { catalogue, findModel, type Model } from './model-catalogue.ts';
import { addressOf, neighbour, opensTab, placeAt, type Place } from './model-places.ts';
import { ModelStage } from './model-stage.ts';

const { config, tweaked, problem } = pageConfig(location.search);
const KINDS = catalogue(config);
const NOTE = problem ?? (tweaked ? 'With your saved config tweaks.' : '');
/** How fast the turntable turns, in radians a second. */
const SPIN = Number(new URLSearchParams(location.search).get('spin') ?? 0.4);

const BUTTON =
  'cursor-pointer rounded-md border px-2.5 py-1.5 whitespace-nowrap no-underline outline-offset-2 outline-focus focus-visible:outline-2 low:px-2 low:py-1 low:text-xs';
const Chip = ({ on, className, ...props }: ComponentProps<'button'> & { on: boolean }) => (
  <button
    aria-pressed={on}
    className={cx(
      BUTTON,
      on ? 'border-accent-edge bg-accent text-white' : 'border-edge bg-btn text-ink hover:border-edge-hover',
      className,
    )}
    {...props}
  />
);

/** A link within the gallery: it goes there without loading the page again, but can be opened in a tab of its own. */
type GoLinkProps = ComponentProps<'a'> & { to: Place; go: (to: Place) => void };
const GoLink = ({ to, go, ...props }: GoLinkProps) => (
  <a
    href={addressOf(to, location.search)}
    onClick={(e: MouseEvent) => {
      if (opensTab(e)) return;
      e.preventDefault();
      go(to);
    }}
    {...props}
  />
);

/** Keep what is picked in view, in a row that scrolls sideways. */
function useInView(picked: string) {
  const row = useRef<HTMLElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: it is for when another is picked
  useEffect(() => {
    const on = row.current?.querySelector<HTMLElement>('[aria-current]');
    if (on) row.current!.scrollLeft = on.offsetLeft - (row.current!.clientWidth - on.offsetWidth) / 2;
  }, [picked]);
  return row;
}

/** What the page is, the kinds of models, and the way back. */
function Head({ at, go }: { at: Place; go: (to: Place) => void }) {
  const tabs = useInView(at.kind.id);
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-b border-rule px-3.5 py-2.5 low:flex-nowrap low:gap-x-2 low:px-2 low:py-1.5">
      <h1 className="mr-auto text-xl font-bold low:[display:none] broad:mr-0">
        Star <span className="text-logo">Melee</span> <span className="font-normal">model gallery</span>
      </h1>
      <nav
        ref={tabs}
        id="kinds"
        aria-label="Kinds of models"
        className="relative order-last flex w-full gap-1.5 overflow-x-auto p-0.5 [scrollbar-width:none] low:order-none low:w-auto low:min-w-0 low:flex-1 broad:order-none broad:w-auto broad:flex-1"
      >
        {KINDS.map((kind) => (
          <GoLink
            key={kind.id}
            to={{ ...at, kind, model: undefined }}
            go={go}
            aria-current={kind === at.kind || undefined}
            className={cx(
              BUTTON,
              kind === at.kind
                ? 'border-accent-edge bg-accent text-white'
                : 'border-edge bg-btn text-ink hover:border-edge-hover',
            )}
          >
            {kind.name}
            <span className="ml-1.5 text-gallery-dim max-[1150px]:[display:none]">{kind.models.length}</span>
          </GoLink>
        ))}
      </nav>
      <a href="../" className={cx(BUTTON, 'border-edge bg-btn text-ink hover:border-edge-hover')}>
        ←<span className="low:[display:none]"> Back to the game</span>
        <span className="[display:none] low:inline"> Game</span>
      </a>
    </header>
  );
}

/** What a model is, and the models that it has to do with. */
function About({ at, model, go }: { at: Place; model: Model; go: (to: Place) => void }) {
  return (
    <>
      <div className="pointer-events-none absolute top-3 left-4 low:top-1.5 low:left-2.5">
        <h2 id="model-name" aria-live="polite" className="text-3xl font-semibold low:text-lg">
          {model.name}
        </h2>
        {model.sub && <p className="text-gallery-dim low:text-xs">{model.sub}</p>}
      </div>
      <dl id="ties" className="absolute top-3.5 right-4 max-w-[46%] low:top-1.5 low:right-2.5 low:text-xs">
        {model.ties.map(({ label, text, to }) => (
          <div key={label} className="flex justify-end gap-3 border-b border-rule py-1.5 low:py-0.5">
            <dt className="mr-auto text-gallery-dim">{label}</dt>
            <dd className="flex flex-col items-end">
              {text}
              {to.map((id) => {
                const found = findModel(KINDS, id);
                return (
                  found && (
                    <GoLink
                      key={id}
                      to={{ ...at, ...found }}
                      go={go}
                      className="text-gold underline-offset-3 outline-focus hover:underline focus-visible:outline-2"
                    >
                      {found.model.name} →
                    </GoLink>
                  )
                );
              })}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/** The other models of the kind, along the bottom. */
function Strip({ at, model, go, stage }: { at: Place; model: Model; go: (to: Place) => void; stage?: ModelStage }) {
  const row = useInView(model.id);
  useEffect(() => {
    const strip = row.current!;
    const sideways = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      e.preventDefault();
      strip.scrollLeft += e.deltaY;
    };
    strip.addEventListener('wheel', sideways, { passive: false }); // (React's own listener may not stop the page)
    return () => strip.removeEventListener('wheel', sideways);
  }, [row]);
  return (
    <nav
      ref={row}
      id="strip"
      aria-label={`All ${at.kind.name.toLowerCase()}`}
      className="relative flex gap-2 overflow-x-auto border-t border-rule px-3.5 py-2.5 low:gap-1 low:px-2 low:py-1"
    >
      {at.kind.models.map((m) => {
        const picture = stage?.picture(m);
        return (
          <GoLink
            key={m.id}
            to={{ ...at, model: m }}
            go={go}
            aria-current={m === model || undefined}
            className={cx(
              'flex w-26 shrink-0 flex-col items-center rounded-lg border px-1 pb-1.5 text-center text-xs/tight text-ink no-underline -outline-offset-2 outline-focus first:ml-auto last:mr-auto focus-visible:outline-2 low:w-14 low:p-0.5',
              m === model ? 'border-gold' : 'border-rule hover:border-edge-hover',
            )}
          >
            <span className="flex size-22 items-center justify-center low:size-12">
              {picture && <img src={picture} alt="" className="size-full" />}
            </span>
            {/* (Its name isn't in an aria-label: Sentry takes those down, and a player may have given it.) */}
            <span className="low:sr-only">
              {m.name} {m.sub?.startsWith('variation') && <span className="block text-gallery-dim">{m.sub}</span>}
            </span>
          </GoLink>
        );
      })}
    </nav>
  );
}

/** What can be chosen of how these models are seen. */
const waysOf = ({ kind, model }: Place) => ({
  above: (model ? [model] : kind.models).some((m) => m.stands === 'lying'),
  wear: kind.id === 'asteroids',
});

/** How the models are seen. */
function Ways({ at, go }: { at: Place; go: (to: Place) => void }) {
  const { above, wear } = waysOf(at);
  return (
    <div className="absolute bottom-2.5 left-3.5 flex gap-1.5 low:bottom-1 low:left-2">
      {above && (
        <Chip on={at.fromAbove} onClick={() => go({ ...at, fromAbove: !at.fromAbove })}>
          From above
        </Chip>
      )}
      {wear && (
        <Chip on={at.worn} onClick={() => go({ ...at, worn: !at.worn })}>
          Shot to pieces
        </Chip>
      )}
    </div>
  );
}

/** What draws, or why nothing can. */
function gpuOrWhyNot(): ReturnType<typeof openGpu> | string {
  try {
    return openGpu({ antialias: true });
  } catch (err) {
    reportPlayerProblem(err as Error, { where: 'webgl' });
    return (err as Error).message;
  }
}

function Gallery() {
  const [at, setAt] = useState(() => placeAt(KINDS, location.search));
  const [stage, setStage] = useState<ModelStage>();
  const [trouble, setTrouble] = useState('');
  const [, redraw] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef(at.model);
  const go = (to: Place, as: 'pushState' | 'replaceState' = 'pushState') => {
    const address = addressOf(to, location.search),
      same = address === addressOf(at, location.search); // (or Back would lead to what is shown already)
    history[same ? 'replaceState' : as](null, '', address);
    setAt(to);
  };
  const open = (to: Place) => go(to);
  /** What a click or a key does now. */
  const now = useRef({ at, go });
  now.current = { at, go };

  useEffect(() => {
    const gl = gpuOrWhyNot();
    if (typeof gl === 'string') setTrouble(gl);
    else
      setStage(
        new ModelStage(gl, box.current!, {
          spin: SPIN,
          picked: (model) => now.current.go({ ...now.current.at, model }),
          address: (model) => addressOf({ ...now.current.at, model }, location.search),
          pictured: () => redraw((n) => n + 1),
        }),
      );
    const back = () => setAt(placeAt(KINDS, location.search));
    const press = (e: KeyboardEvent) => {
      const { at, go } = now.current;
      if (!at.model || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return; // (Alt or Cmd with an arrow is the browser's Back)
      if (e.key === 'Escape') go({ ...at, model: undefined });
      const step = ({ ArrowLeft: -1, ArrowRight: 1 } as Record<string, number>)[e.key];
      if (!step) return;
      e.preventDefault();
      go({ ...at, model: neighbour(at.kind, at.model, step) }, 'replaceState'); // (or Back would have to go through all of them)
    };
    addEventListener('popstate', back);
    addEventListener('keydown', press);
  }, []);

  useEffect(() => {
    stage?.set(at);
    // What had the keyboard's focus may be gone, or another model: it goes to the one that is shown, or to the one that was left.
    const { model } = at,
      left = shown.current;
    shown.current = model;
    const focus = document.activeElement;
    if (left === model || (focus !== document.body && !focus?.closest('#strip'))) return;
    if (model) document.querySelector<HTMLElement>('#strip [aria-current]')?.focus({ preventScroll: true });
    else if (left) stage?.focus(left);
  }, [stage, at]);

  return (
    <div className="flex h-full flex-col">
      <Head at={at} go={open} />
      <main className="relative min-h-0 flex-1">
        {/* (The stage adds the picture and the names to this by itself.) */}
        <div
          ref={box}
          id="stage"
          className={cx('absolute inset-0 overflow-hidden', !at.model && waysOf(at).above && 'bottom-12 low:bottom-8')}
        />
        {trouble && (
          <p id="trouble" className="absolute inset-x-4 top-1/3 text-center text-gold">
            {trouble}
          </p>
        )}
        {at.model && <About at={at} model={at.model} go={open} />}
        {at.model && (
          <div className="absolute right-4 bottom-2.5 flex items-center gap-1.5 low:right-2 low:bottom-1.5">
            <GoLink
              id="all"
              to={{ ...at, model: undefined }}
              go={open}
              className={cx(BUTTON, 'border-edge bg-btn text-ink hover:border-edge-hover')}
            >
              All {at.kind.name.toLowerCase()}
            </GoLink>
          </div>
        )}
        <Ways at={at} go={(to) => go(to, 'replaceState')} />
      </main>
      {at.model && <Strip at={at} model={at.model} go={open} stage={stage} />}
      {NOTE && (
        <p id="note" className="px-3.5 py-1 text-xs text-gallery-dim">
          {NOTE}
        </p>
      )}
    </div>
  );
}

startErrorReporting(sentry, PROTOCOL_VERSION);
createRoot($('#gallery')).render(<Gallery />);
