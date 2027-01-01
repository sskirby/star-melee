// The page of how the game is played (tools/usage.html), for the owner, who opens it with a key. It asks the usage service for its totals once, and what is
// picked at the top only changes how they are added up (src/pages/shared/usage-figures.ts).

import '@fontsource-variable/inter/wght.css';
import { useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { unpacked, type PackedTotals, type Totals } from '../../../services/usage/totals.ts';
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

/** How many ships show until all are asked for. */
const FEW_SHIPS = 12;
const DAY_MS = 24 * 60 * 60_000;
const MARKS: Record<OptionVerdict, string> = {
  'hardly used': 'bad',
  'another default': 'bad',
  'earns its place': 'ok',
  'not sure yet': 'wait',
};

const round = (n: number) => String(Math.round(n));
/** Hours, or a tenth of one where that says more. */
const hours = (h: number) => (h < 10 ? h.toFixed(1) : round(h));
const counted = (n: number, thing: string) => `${n} ${thing}${n === 1 ? '' : 's'}`;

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
    <label>
      {label}:
      <select value={String(value)} onChange={(e) => onPick(choices[e.target.selectedIndex][0])}>
        {choices.map(([v, name]) => (
          <option key={String(v)} value={String(v)}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

const Kpi = ({ value, children }: { value: string; children: ReactNode }) => (
  <div>
    <strong>{value}</strong>
    <span className="dim">{children}</span>
  </div>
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
    <div key={label} className="bar">
      <span>{label}</span>
      <div>
        <u style={{ width: `${(100 * value) / full}%` }} />
      </div>
      <em>
        {says ?? round(value)}
        {unit}
      </em>
    </div>
  ));
}

/** How online games went: a bar in three parts, and what the trouble was. */
function Online({ games, wentWell, playedOn, wentWrong, nobodyCame, troubles }: Figures['online']) {
  const parts = [
    ['well', 'Went well', wentWell],
    ['so-so', 'Trouble, but they played on', playedOn],
    ['wrong', 'Went wrong', wentWrong],
  ] as const;
  return (
    <section id="online">
      <h2>How online games go</h2>
      <p className="dim">
        {games ? `${counted(games, 'game')} in which somebody tried to join.` : 'There are none yet.'}
        {!!nobodyCame && ` In ${counted(nobodyCame, 'more room')} nobody got in.`}
      </p>
      {!!games && (
        <>
          <div className="share" aria-hidden="true">
            {parts.map(
              ([mark, label, n]) =>
                !!n && (
                  <div key={label} className={mark} style={{ flexGrow: n }}>
                    {n}
                  </div>
                ),
            )}
          </div>
          <div className="key">
            {parts.map(([mark, label, n]) => (
              <span key={label}>
                <i className={mark} />
                {label}: {n} ({percent(n, games)})
              </span>
            ))}
          </div>
          <table>
            <thead>
              <tr>
                <th>What the trouble was</th>
                <th className="n">Went wrong</th>
                <th className="n">Played on</th>
              </tr>
            </thead>
            <tbody>
              {troubles.map((t) => (
                <tr key={t.label}>
                  <td>{t.label}</td>
                  <td className={t.wentWrong ? 'n spoiled' : 'n'} data-l="went wrong">
                    {t.wentWrong}
                  </td>
                  <td className="n" data-l="played on">
                    {t.playedOn}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

function Ship({ ship, name }: { ship: ShipFigures; name: string }) {
  const { won, low, high, predicted, fights, visits, score, opponents, verdict } = ship,
    far = verdict === 'too strong' || verdict === 'too weak';
  const more = `${name} (score ${round(score)}, against ${round(opponents)} on average): ${counted(fights, 'fight')} from ${counted(visits, 'visit')}. Chance alone could put its wins from ${round(low)}% to ${round(high)}%. ${far ? `It is ${verdict} for its score.` : verdict === 'not sure yet' ? 'Too few to be sure.' : 'That is as its score says.'}`;
  return (
    <div
      className="row"
      tabIndex={0}
      title={more}
      aria-label={`${more} Won ${round(won)}%, predicted ${round(predicted)}%.`}
    >
      <span className={far ? 'far' : undefined}>{name}</span>
      <div className="plot">
        <div className="whisk" style={{ left: `${low}%`, width: `${high - low}%` }} />
        <div className="tick" style={{ left: `${predicted}%` }} />
        <div className="dot" style={{ left: `${won}%` }} />
      </div>
      <span>
        <b>{round(won)}%</b>, predicted {round(predicted)}%
      </span>
    </div>
  );
}

export function UsagePage({
  totals,
  nameOf,
  onSignOut,
}: {
  totals: Totals;
  nameOf: (ship: string) => string;
  onSignOut: () => void;
}) {
  const [picked, setPicked] = useState<Picked>(EVERYTHING),
    [all, setAll] = useState(false);
  const pick = (part: Partial<Picked>) => setPicked({ ...picked, ...part });
  const f = figuresOf(totals, picked),
    busiest = Math.max(1, ...f.days.map((d) => d.visits)),
    sure = f.ships.filter((s) => s.verdict !== 'not sure yet').length;
  return (
    <>
      <header>
        <div>
          <h1>{headline(f)}</h1>
          <p className="dim">
            Counted at{' '}
            {new Date(totals.counted_at).toLocaleString('en', {
              day: 'numeric',
              month: 'long',
              hour: 'numeric',
              minute: '2-digit',
            })}
            . New numbers come once an hour at most. Your own visits count like anyone's.
          </p>
        </div>
        <div className="filters">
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
      </header>
      <div className="kpis">
        <Kpi value={String(f.visits)}>visits</Kpi>
        <Kpi value={String(f.matches)}>matches</Kpi>
        <Kpi value={`${hours(f.hours)} h`}>of play</Kpi>
        <Kpi value={String(f.fightsBetweenPeople)}>one-on-one fights between people</Kpi>
      </div>

      <section id="ships">
        <h2>Ships against their scores</h2>
        <p className="dim">
          Duels between two people, by the game's own rules. The prediction goes by the scores of both ships. Those
          furthest off come first.{' '}
          {!f.ships.length
            ? 'There are none yet.'
            : !sure
              ? 'No ship has the 100 fights from 20 visits that it takes to be sure.'
              : `${sure} of ${f.ships.length} have the 100 fights from 20 visits that it takes to be sure. Those in yellow are far off.`}
        </p>
        {!!f.ships.length && (
          <>
            <div className="key">
              <span>
                <i style={{ width: 12, height: 12, borderRadius: '50%', background: 'var(--blue)' }} />
                Share of fights won
              </span>
              <span>
                <i style={{ width: 22, height: 2, background: '#35598c' }} />
                Where chance could put it (95%)
              </span>
              <span>
                <i style={{ width: 3, height: 16, borderRadius: 2, background: 'var(--gold)' }} />
                What the scores predict
              </span>
            </div>
            {f.ships.slice(0, all ? undefined : FEW_SHIPS).map((s) => (
              <Ship key={s.id} ship={s} name={nameOf(s.id)} />
            ))}
            <div className="row axis" aria-hidden="true">
              <span />
              <div className="plot">
                <span style={{ left: 0 }}>0%</span>
                <span style={{ left: '50%' }}>50%</span>
                <span style={{ left: '100%' }}>100%</span>
              </div>
              <span />
            </div>
          </>
        )}
        {f.ships.length > FEW_SHIPS && (
          <button type="button" onClick={() => setAll(!all)}>
            {all ? `Show the ${FEW_SHIPS} furthest off` : `Show all ${f.ships.length} ships`}
          </button>
        )}
      </section>

      <div className="two">
        <section id="modes">
          <h2>Where the time goes</h2>
          <p className="dim">Hours played, by mode. Each player's own time counts online.</p>
          <Bars rows={f.modes.map((m) => ({ label: m.label, value: m.hours, says: hours(m.hours) }))} unit=" h" />
        </section>
        <section id="days">
          <h2>Visits a day</h2>
          <p className="dim">The last two weeks (days in UTC), whatever the visits picked above</p>
          <div className="days">
            {f.days.map(({ day, visits }) => (
              <div key={day}>
                <b>{visits}</b>
                <u style={{ height: (118 * visits) / busiest }} />
                {new Date(day * DAY_MS).getUTCDate()}
              </div>
            ))}
          </div>
        </section>
      </div>

      <Online {...f.online} />

      <section id="options">
        <h2>Which options carry their weight</h2>
        <p className="dim">
          Of the visits that could use each option: how many changed it. Judged from 150 visits on, or 50 matches for
          another default.
        </p>
        <table>
          <thead>
            <tr>
              <th>Option</th>
              <th className="n">Visits</th>
              <th className="n">Changed it</th>
              <th>What it suggests</th>
            </tr>
          </thead>
          <tbody>
            {f.options.map((o) => (
              <tr key={o.id}>
                <td>{o.label}</td>
                <td className="n" data-l="visits">
                  {o.visits}
                </td>
                <td className="n" data-l="changed it">
                  {o.visits ? `${round(o.changed)}%` : '-'}
                </td>
                <td className={MARKS[o.verdict]}>{o.says}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="two">
        <section id="steps">
          <h2>How far visits get</h2>
          <p className="dim">Without practice. Pick "never played before" to see new players.</p>
          <Bars rows={f.steps.map((s) => ({ label: s.label, value: s.visits }))} />
        </section>
        <section id="specials">
          <h2>Specials that people leave unused</h2>
          <p className="dim">
            Share of a ship's fights in which its special was never used, for ships with 30 fights or more. Over half is
            too many.{!f.specials.length && ' There are none yet.'}
          </p>
          <Bars
            rows={f.specials.slice(0, 8).map((s) => ({ label: nameOf(s.id), value: s.unused }))}
            most={100}
            unit="%"
          />
        </section>
      </div>
      <button type="button" onClick={onSignOut}>
        Forget the key in this browser
      </button>
    </>
  );
}

/** Where this browser keeps the key that opens the totals. */
const KEY = 'starMelee.usageKey';
/** What is said when the service gives no totals, by its answer. */
const REFUSED: Record<string, string> = {
  key: 'That is not the key.',
  'too-often': 'Too many tries. Wait a minute.',
  'no-key-set': 'The service has no key yet (services/usage/README.md says how to set it).',
  'too-much-to-count': 'There are too many matches to count (services/usage/README.md, Limits).',
};

function SignIn({ says, onKey }: { says: string; onKey: (key: string) => void }) {
  const [key, setKey] = useState('');
  return (
    <form
      className="sign-in"
      onSubmit={(e) => {
        e.preventDefault();
        if (key.trim()) onKey(key.trim());
      }}
    >
      <h1>How Star Melee is played</h1>
      <label>
        Key
        <input
          type="password"
          autoComplete="current-password"
          autoFocus
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
      </label>
      {says && <p role="alert">{says}</p>}
      <button type="submit">Open</button>
    </form>
  );
}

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
    let status: number, text: string;
    try {
      const res = await fetch(`${USAGE_SERVICE}/totals`, { headers: { authorization: `Bearer ${key}` } });
      ({ status } = res);
      text = await res.text();
    } catch {
      ask('The numbers could not be loaded. Check your connection.');
      return;
    }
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

startErrorReporting(sentry, PROTOCOL_VERSION);
void showUsage($('#usage'));
