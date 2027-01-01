// The page of how the game is played (tools/usage.html), for the owner, who opens it with a key. It asks the usage service for its totals once, and what is
// picked at the top only changes how they are added up (src/pages/shared/usage-figures.ts).

import { counted } from '../../maths/util.ts';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { unpacked, type PackedTotals, type Totals } from '../../../services/usage/cloudflare/totals.ts';
import { loadConfig } from '../../config/config.ts';
import { readShipped } from '../../config/shipped-config.ts';
import { browserStorage, forget, keep } from '../../browser/storage.ts';
import { PROTOCOL_VERSION } from '../../online/protocol.ts';
import * as sentry from '../../telemetry/sentry.ts';
import { reportError, startErrorReporting } from '../../telemetry/telemetry.ts';
import { $ } from '../../browser/element.ts';
import {
  EVERYTHING,
  figuresOf,
  headline,
  percent,
  versionsIn,
  type Figures,
  type OptionVerdict,
  type Picked,
  type ShipFigures,
} from '../shared/usage-figures.ts';
import { USAGE_SERVICE } from '../../telemetry/usage-rows.ts';
import { cx } from '../../ui/kit/ui-kit.tsx';

/** How many ships show until all are asked for. */
const FEW_SHIPS = 12;
const DAY_MS = 24 * 60 * 60_000;
const MARKS: Record<OptionVerdict, string> = {
  'hardly used': "before:text-usage-gold before:content-['▼_']",
  'another default': "before:text-usage-gold before:content-['▼_']",
  'earns its place': "before:text-usage-good before:content-['✓_']",
  'not sure yet': "before:text-usage-dim before:content-['…_']",
};

const round = (n: number) => String(Math.round(n));
/** Hours, or a tenth of one where that says more. */
const hours = (h: number) => (h < 10 ? h.toFixed(1) : round(h));

const Title = ({ children }: { children: ReactNode }) => (
  <h1 className="mb-2.5 text-[clamp(28px,4vw,42px)]/[1.08] font-bold text-balance">{children}</h1>
);
const Note = ({ children }: { children: ReactNode }) => (
  <p className="max-w-[68ch] text-[14px] text-usage-dim">{children}</p>
);
const Button = ({ className, ...props }: ComponentProps<'button'>) => (
  <button
    className={cx(
      'min-h-11 cursor-pointer rounded-lg border border-edge bg-btn px-4 text-md outline-offset-2 outline-focus hover:border-edge-hover focus-visible:outline-2',
      className,
    )}
    {...props}
  />
);

const Section = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
  <section id={id} className="mb-4.5 rounded-[14px] border border-line bg-usage-panel p-5.5 slim:p-4">
    <h2 className="mb-1 text-[21px]/[1.25] font-bold">{title}</h2>
    {children}
  </section>
);

/** What the marks of a chart mean. */
const Key = ({ children }: { children: ReactNode }) => (
  <div className="mt-3.5 mb-1.5 flex flex-wrap gap-x-5 gap-y-1.5 text-[14px] text-usage-dim">{children}</div>
);
/** One of its marks. `looks`: its size, shape and colour. */
const KeyMark = ({ looks, children }: { looks: string; children: ReactNode }) => (
  <span>
    <i className={cx('mr-[7px] inline-block align-middle', looks)} />
    {children}
  </span>
);

/** A table, in which a row turns into a block of lines on a narrow screen. */
const Table = ({ head, children }: { head: ReactNode; children: ReactNode }) => (
  <table className="mt-3.5 w-full border-collapse text-md">
    <thead className="slim:hidden">
      <tr>{head}</tr>
    </thead>
    <tbody>{children}</tbody>
  </table>
);
const CELL = 'border-b border-usage-rule py-2.5 pr-3 align-top';
const HeadCell = ({ numbers, children }: { numbers?: boolean; children: ReactNode }) => (
  <th
    className={cx(
      CELL,
      'text-[14px] font-semibold text-usage-dim',
      numbers ? 'w-[110px] text-end tabular-nums' : 'text-start',
    )}
  >
    {children}
  </th>
);
const Row = ({ children }: { children: ReactNode }) => (
  <tr className="slim:grid slim:grid-cols-2 slim:border-b slim:border-usage-rule slim:py-2.5">{children}</tr>
);
const Cell = ({ className, ...props }: ComponentProps<'td'>) => (
  <td className={cx(CELL, 'slim:border-0 slim:px-0 slim:py-0.5', className)} {...props} />
);
/** A number. `unit`: what it counts, said after it where the table has lost its head. */
const NumberCell = ({ unit, spoiled, children }: { unit: string; spoiled?: boolean; children: ReactNode }) => (
  <Cell
    className={cx(
      "w-[110px] text-end tabular-nums slim:w-auto slim:text-start slim:after:content-['_'_attr(data-unit)]",
      spoiled ? 'font-semibold text-usage-wrong' : 'slim:text-usage-dim',
    )}
    data-unit={unit}
  >
    {children}
  </Cell>
);

const SHIP_ROW =
  'grid min-h-[30px] grid-cols-[170px_minmax(0,1fr)_190px] items-center gap-3.5 rounded-md outline-none hover:bg-usage-row focus-visible:bg-usage-row slim:grid-cols-[minmax(0,1fr)_auto] slim:gap-x-2.5 slim:gap-y-0 slim:py-1';
/** Where a row has its marks: under the words on a narrow screen. */
const PLOT = 'relative slim:col-span-full slim:row-start-2';

const isFarOff = ({ verdict }: ShipFigures): boolean => verdict === 'too strong' || verdict === 'too weak';

export function UsagePage({
  totals,
  nameOf,
  onSignOut,
}: {
  totals: Totals;
  nameOf: (ship: string) => string;
  onSignOut: () => void;
}) {
  const [picked, setPicked] = useState<Picked>(EVERYTHING);
  const pick = (part: Partial<Picked>) => setPicked({ ...picked, ...part });
  const f = figuresOf(totals, picked);
  return (
    <>
      <header className="mb-6.5 grid gap-3.5">
        <div>
          <Title>{headline(f)}</Title>
          <Note>
            Counted at {timeText(totals.counted_at)}. New numbers come once an hour at most. Your own visits count like
            anyone's.
          </Note>
        </div>
        <Picks totals={totals} picked={picked} pick={pick} />
      </header>
      <KeyFigures f={f} />

      <Ships ships={f.ships} nameOf={nameOf} />

      <Pair>
        <Section id="modes" title="Where the time goes">
          <Note>Hours played, by mode. Each player's own time counts online.</Note>
          <Bars rows={f.modes.map((m) => ({ label: m.label, value: m.hours, says: hours(m.hours) }))} unit=" h" />
        </Section>
        <Days days={f.days} />
      </Pair>

      <Online {...f.online} />

      <Options options={f.options} />

      <Pair>
        <Section id="steps" title="How far visits get">
          <Note>Without practice. Pick "never played before" to see new players.</Note>
          <Bars rows={f.steps.map((s) => ({ label: s.label, value: s.visits }))} />
        </Section>
        <Section id="specials" title="Specials that people leave unused">
          <Note>
            Share of a ship's fights in which its special was never used, for ships with 30 fights or more. Over half is
            too many.{!f.specials.length && ' There are none yet.'}
          </Note>
          <Bars
            rows={f.specials.slice(0, 8).map((s) => ({ label: nameOf(s.id), value: s.unused }))}
            most={100}
            unit="%"
          />
        </Section>
      </Pair>
      <Button type="button" className="mt-3.5" onClick={onSignOut}>
        Forget the key in this browser
      </Button>
    </>
  );
}

const timeText = (at: number): string =>
  new Date(at).toLocaleString('en', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });

/** What the figures are of: all visits, or some. */
const Picks = ({ totals, picked, pick }: { totals: Totals; picked: Picked; pick: (part: Partial<Picked>) => void }) => (
  <div className="flex flex-wrap gap-2">
    <Pick
      label="Visits"
      value={picked.days}
      onPick={(days) => pick({ days })}
      choices={[
        [Infinity, 'from the start'],
        [90, 'last 90 days'],
        [30, 'last 30 days'],
        [7, 'last 7 days'],
      ]}
    />
    <Pick
      label="Balance version"
      value={picked.balance}
      onPick={(balance) => pick({ balance })}
      choices={[['all', 'all'], ...versionsIn(totals).map((v) => [v, String(v)] as const)]}
    />
    <Pick
      label="Players"
      value={picked.players}
      onPick={(players) => pick({ players })}
      choices={[
        ['all', 'everyone'],
        ['new', 'never played before'],
        ['back', 'played before'],
      ]}
    />
    <Pick
      label="Device"
      value={picked.device}
      onPick={(device) => pick({ device })}
      choices={[
        ['all', 'all'],
        ['touch', 'with a touch screen'],
        ['computer', 'without a touch screen'],
      ]}
    />
  </div>
);

function Pick<T extends string | number>({
  label,
  value,
  choices,
  onPick,
}: {
  label: string;
  value: T;
  choices: readonly (readonly [T, string])[];
  onPick: (v: T) => void;
}) {
  return (
    <label className="flex items-center gap-1.5 rounded-lg border border-edge bg-btn pl-3 text-[14px] outline-offset-2 outline-focus focus-within:outline-2">
      {label}:
      <select
        className="min-h-[42px] cursor-pointer rounded-lg bg-btn pr-2.5 pl-1 font-semibold outline-none"
        value={String(value)}
        onChange={(e) => onPick(choices[e.target.selectedIndex][0])}
      >
        {choices.map(([v, name]) => (
          <option key={String(v)} value={String(v)}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

const KeyFigures = ({ f }: { f: Figures }) => (
  <div className="kpis mb-7.5 grid grid-cols-4 border-y border-line slim:grid-cols-2">
    <Kpi value={String(f.visits)}>visits</Kpi>
    <Kpi value={String(f.matches)}>matches</Kpi>
    <Kpi value={`${hours(f.hours)} h`}>of play</Kpi>
    <Kpi value={String(f.fightsBetweenPeople)}>one-on-one fights between people</Kpi>
  </div>
);

const Kpi = ({ value, children }: { value: string; children: ReactNode }) => (
  <div className="py-3.5 pr-4">
    <strong className="block text-[30px]/[1.1]">{value}</strong>
    <span className="text-[14px] text-usage-dim">{children}</span>
  </div>
);

/** How each ship does against what its score predicts, at first only the few that are furthest off. */
function Ships({ ships, nameOf }: { ships: readonly ShipFigures[]; nameOf: (ship: string) => string }) {
  const [all, setAll] = useState(false);
  return (
    <Section id="ships" title="Ships against their scores">
      <Note>
        Duels between two people, by the game's own rules. The prediction goes by the scores of both ships. Those
        furthest off come first. {surenessNote(ships)}
      </Note>
      {!!ships.length && (
        <>
          <Key>
            <KeyMark looks="size-3 rounded-full bg-energy">Share of fights won</KeyMark>
            <KeyMark looks="h-0.5 w-5.5 bg-usage-range">Where chance could put it (95%)</KeyMark>
            <KeyMark looks="h-4 w-[3px] rounded-[2px] bg-usage-gold">What the scores predict</KeyMark>
          </Key>
          {ships.slice(0, all ? undefined : FEW_SHIPS).map((s) => (
            <Ship key={s.id} ship={s} name={nameOf(s.id)} />
          ))}
          <ShipAxis />
        </>
      )}
      {ships.length > FEW_SHIPS && (
        <Button type="button" className="mt-3.5" onClick={() => setAll(!all)}>
          {all ? `Show the ${FEW_SHIPS} furthest off` : `Show all ${ships.length} ships`}
        </Button>
      )}
    </Section>
  );
}

/** How many of the ships had enough fights to judge them by. */
function surenessNote(ships: readonly ShipFigures[]): string {
  if (!ships.length) return 'There are none yet.';
  const sure = ships.filter((s) => s.verdict !== 'not sure yet').length;
  return sure
    ? `${sure} of ${ships.length} have the 100 fights from 20 visits that it takes to be sure. Those in yellow are far off.`
    : 'No ship has the 100 fights from 20 visits that it takes to be sure.';
}

function Ship({ ship, name }: { ship: ShipFigures; name: string }) {
  const { won, low, high, predicted } = ship,
    far = isFarOff(ship);
  const more = aboutShip(ship, name);
  return (
    <div
      className={cx('row', SHIP_ROW)}
      tabIndex={0}
      title={more}
      aria-label={`${more} Won ${round(won)}%, predicted ${round(predicted)}%.`}
    >
      <span className={far ? 'text-usage-gold' : undefined}>{name}</span>
      <div
        className={cx(
          PLOT,
          'h-[30px] [background:linear-gradient(var(--color-usage-half),var(--color-usage-half))_50%/1px_100%_no-repeat]',
        )}
      >
        <div className="absolute top-3.5 h-0.5 bg-usage-range" style={{ left: `${low}%`, width: `${high - low}%` }} />
        <div
          className="absolute top-1.5 -ml-[1.5px] h-4.5 w-[3px] rounded-[2px] bg-usage-gold"
          style={{ left: `${predicted}%` }}
        />
        <div
          className="absolute top-[9px] -ml-1.5 size-3 rounded-full bg-energy ring-2 ring-usage-panel"
          style={{ left: `${won}%` }}
        />
      </div>
      <span className="text-[14px] text-usage-dim tabular-nums">
        <b className="text-ink">{round(won)}%</b>, predicted {round(predicted)}%
      </span>
    </div>
  );
}

/** All that is known of how a ship does, in sentences. */
function aboutShip(ship: ShipFigures, name: string): string {
  const { low, high, fights, visits, score, opponents } = ship;
  return `${name} (score ${round(score)}, against ${round(opponents)} on average): ${counted(fights, 'fight')} from ${counted(visits, 'visit')}. Chance alone could put its wins from ${round(low)}% to ${round(high)}%. ${judgementOf(ship)}`;
}

function judgementOf(ship: ShipFigures): string {
  if (isFarOff(ship)) return `It is ${ship.verdict} for its score.`;
  return ship.verdict === 'not sure yet' ? 'Too few to be sure.' : 'That is as its score says.';
}

/** The scale under the ships. */
const ShipAxis = () => (
  <div className={cx('axis', SHIP_ROW)} aria-hidden="true">
    <span className="slim:hidden" />
    <div className={cx(PLOT, 'h-5 text-sm text-usage-dim')}>
      <span className="absolute left-0">0%</span>
      <span className="absolute left-1/2 -translate-x-1/2">50%</span>
      <span className="absolute left-full -translate-x-full">100%</span>
    </div>
    <span className="slim:hidden" />
  </div>
);

/** Two sections side by side, where there is room. */
const Pair = ({ children }: { children: ReactNode }) => (
  <div className="grid grid-cols-2 gap-4.5 slim:grid-cols-1 slim:gap-0">{children}</div>
);

function Bars({
  rows,
  most,
  unit = '',
}: {
  rows: readonly { label: string; value: number; says?: string }[];
  most?: number;
  unit?: string;
}) {
  const full = (most ?? Math.max(...rows.map((r) => r.value))) || 1;
  return rows.map(({ label, value, says }) => (
    <div
      key={label}
      className="mt-2.5 grid grid-cols-[150px_minmax(0,1fr)_76px] items-center gap-3 text-md slim:grid-cols-[112px_minmax(0,1fr)_62px]"
    >
      <span>{label}</span>
      <div>
        <u className="block h-4 rounded-r-sm bg-energy" style={{ width: `${(100 * value) / full}%` }} />
      </div>
      <em className="text-right tabular-nums not-italic">
        {says ?? round(value)}
        {unit}
      </em>
    </div>
  ));
}

/** A bar for each of the last days. */
function Days({ days }: Pick<Figures, 'days'>) {
  const busiest = Math.max(1, ...days.map((d) => d.visits));
  return (
    <Section id="days" title="Visits a day">
      <Note>The last two weeks (days in UTC), whatever the visits picked above</Note>
      <div className="mt-4 flex h-[170px] items-end gap-1.5 slim:gap-[3px]">
        {days.map(({ day, visits }) => (
          <div key={day} className="flex-1 text-center text-sm text-usage-dim">
            <b className="font-semibold text-ink">{visits}</b>
            <u
              className="mx-auto mt-0.5 mb-[5px] block max-w-[34px] rounded-t-sm bg-energy"
              style={{ height: (118 * visits) / busiest }}
            />
            {new Date(day * DAY_MS).getUTCDate()}
          </div>
        ))}
      </div>
    </Section>
  );
}

/** How online games went: a bar in three parts, and what the trouble was. */
function Online({ games, wentWell, playedOn, wentWrong, nobodyCame, troubles }: Figures['online']) {
  const parts = [
    ['bg-energy', 'Went well', wentWell],
    ['bg-usage-gold', 'Trouble, but they played on', playedOn],
    ['bg-usage-wrong', 'Went wrong', wentWrong],
  ] as const;
  return (
    <Section id="online" title="How online games go">
      <Note>
        {games ? `${counted(games, 'game')} in which somebody tried to join.` : 'There are none yet.'}
        {!!nobodyCame && ` In ${counted(nobodyCame, 'more room')} nobody got in.`}
      </Note>
      {!!games && (
        <>
          <div className="mt-4 flex gap-0.5 overflow-hidden rounded-md" aria-hidden="true">
            {parts.map(
              ([color, label, n]) =>
                !!n && (
                  <div
                    key={label}
                    className={cx('basis-7 text-center text-md/[34px] font-bold text-field', color)}
                    style={{ flexGrow: n }}
                  >
                    {n}
                  </div>
                ),
            )}
          </div>
          <Key>
            {parts.map(([color, label, n]) => (
              <KeyMark key={label} looks={cx('size-3 rounded-[3px]', color)}>
                {label}: {n} ({percent(n, games)})
              </KeyMark>
            ))}
          </Key>
          <Table
            head={
              <>
                <HeadCell>What the trouble was</HeadCell>
                <HeadCell numbers>Went wrong</HeadCell>
                <HeadCell numbers>Played on</HeadCell>
              </>
            }
          >
            {troubles.map((t) => (
              <Row key={t.label}>
                <Cell className="slim:col-span-full">{t.label}</Cell>
                <NumberCell unit="went wrong" spoiled={!!t.wentWrong}>
                  {t.wentWrong}
                </NumberCell>
                <NumberCell unit="played on">{t.playedOn}</NumberCell>
              </Row>
            ))}
          </Table>
        </>
      )}
    </Section>
  );
}

const Options = ({ options }: Pick<Figures, 'options'>) => (
  <Section id="options" title="Which options carry their weight">
    <Note>
      Of the visits that could use each option: how many changed it. Judged from 150 visits on, or 50 matches for
      another default.
    </Note>
    <Table
      head={
        <>
          <HeadCell>Option</HeadCell>
          <HeadCell numbers>Visits</HeadCell>
          <HeadCell numbers>Changed it</HeadCell>
          <HeadCell>What it suggests</HeadCell>
        </>
      }
    >
      {options.map((o) => (
        <Row key={o.id}>
          <Cell className="slim:col-span-full">{o.label}</Cell>
          <NumberCell unit="visits">{o.visits}</NumberCell>
          <NumberCell unit="changed it">{o.visits ? `${round(o.changed)}%` : '-'}</NumberCell>
          <Cell className={cx('w-[390px] slim:col-span-full slim:w-auto', MARKS[o.verdict])}>{o.says}</Cell>
        </Row>
      ))}
    </Table>
  </Section>
);

/** Where this browser keeps the key that opens the totals. */
const KEY = 'starMelee.usageKey';
/** What is said when the service gives no totals, by its answer. */
const REFUSED: Record<string, string> = {
  key: 'That is not the key.',
  'too-often': 'Too many tries. Wait a minute.',
  'no-key-set': 'The service has no key yet (services/usage/README.md says how to set it).',
  'too-much-to-count': 'There are too many matches to count (services/usage/README.md, Limits).',
};

/** Get the totals and show them in this element, or ask for the key first. This browser remembers one that fits. */
async function showUsage(main: HTMLElement): Promise<void> {
  const root = createRoot(main),
    { ships } = loadConfig(readShipped),
    nameOf = (id: string) => ships.find((s) => s.id === id)?.name ?? id;
  const ask = (says = '') => root.render(<SignIn key={says} says={says} onKey={(key) => void open(key)} />);
  const open = async (key: string) => {
    root.render(<p>Loading...</p>);
    if (!/^[\x20-\x7e]+$/.test(key)) {
      ask(REFUSED.key);
      return;
    } // (fetch would throw)
    const answer = await askForTotals(key);
    if (!answer) {
      ask('The numbers could not be loaded. Check your connection.');
      return;
    }
    const { status, text } = answer;
    try {
      const said = JSON.parse(text) as PackedTotals & { error?: string };
      if (status === 401) forget(KEY);
      if (status !== 200) {
        ask(REFUSED[said.error ?? ''] ?? `The service answered ${status}. Try again later.`);
        return;
      }
      const totals = unpacked(said);
      keep(KEY, key);
      root.render(
        <UsagePage
          totals={totals}
          nameOf={nameOf}
          onSignOut={() => {
            forget(KEY);
            ask();
          }}
        />,
      );
    } catch (cause) {
      ask("The service's answer makes no sense. Reload the page.");
      if (status < 500) reportError(new Error("The usage page can't read the totals", { cause }));
    }
  };
  const known = browserStorage()?.getItem(KEY);
  if (known) await open(known);
  else ask();
}

function SignIn({ says, onKey }: { says: string; onKey: (key: string) => void }) {
  const [key, setKey] = useState('');
  return (
    <form
      className="mx-auto mt-[12vh] grid max-w-[360px] gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (key.trim()) onKey(key.trim());
      }}
    >
      <Title>How Star Melee is played</Title>
      <label className="grid gap-1.5">
        Key
        <input
          className="min-h-11 rounded-lg border border-edge bg-btn px-3 outline-offset-2 outline-focus focus-visible:outline-2"
          type="password"
          autoComplete="current-password"
          autoFocus
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
      </label>
      {says && <p role="alert">{says}</p>}
      <Button type="submit">Open</Button>
    </form>
  );
}

/** The usage service's answer to this key, or null if there is none. */
async function askForTotals(key: string): Promise<{ status: number; text: string } | null> {
  try {
    const res = await fetch(`${USAGE_SERVICE}/totals`, { headers: { authorization: `Bearer ${key}` } });
    return { status: res.status, text: await res.text() };
  } catch {
    return null;
  }
}

startErrorReporting(sentry, PROTOCOL_VERSION);
void showUsage($('#usage'));
