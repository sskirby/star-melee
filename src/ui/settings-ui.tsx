// The Settings page (src/settings/settings.ts), opened from the menu or the pause screen, and the volume slider, which the speaker
// in the corner has too. Every change counts at once.

import { counted } from '../maths/util.ts';
import { useEffect, useState, type ReactNode } from 'react';
import type { Game } from '../app/main.ts';
import { KEY_LAYOUTS } from '../settings/key-layouts.ts';
import { PlayerNameBox } from './kit/player-name-box.tsx';
import { isRude } from '../leaderboard/rude-names.ts';
import {
  DETAILS,
  savingBattery,
  settings,
  SHIP_MARKS_SHOWN,
  type Detail,
  type Settings,
  type ShipMarks,
} from '../settings/settings.ts';
import { SidePage } from './kit/side-page.tsx';
import { missionsAreTweaked } from '../match/ruleset.ts';
import { Button, cx, Section, Slider, SwitchButton } from './kit/ui-kit.tsx';

type GameProps = { g: Game };

/** The volume, from silent to as loud as the config allows, with its percentage. */
export function VolumeSlider({ g }: GameProps) {
  const volume = g.sound.muted ? 0 : g.sound.volume;
  return (
    <span className="flex items-center gap-2">
      <Slider
        aria-label="Volume"
        className="w-32"
        value={volume}
        onChange={(v) => g.sound.setVolume(v)}
        onStart={() => g.sound.startVolume()}
        onSettle={() => g.sound.settleVolume()}
      />
      <span className="volume w-9 text-right text-xs">{Math.round(volume * 100)}%</span>
    </span>
  );
}

/** A guest plays with these files of their own, whatever the host has (OnlineSession.playWith). */
const KEPT_BY_GUESTS = ['config/sound.json', 'config/net.json'];

/** Online only the host has the editor, as the host's tweaks are everyone's. */
const mayEdit = (g: Game): boolean => g.decides;

/** Whose tweaks are in use, if any are. (No one's own are after ?notweaks.) */
const tweaksOf = (g: Game): 'host' | 'own' | null => {
  const { tweaks } = g;
  if (hasHostsTweaks(g)) return 'host';
  if (tweaks.tweaksOff || !tweaks.tweaked) return null;
  return !playsAsHost(g) || Object.keys(tweaks.files ?? {}).some((file) => KEPT_BY_GUESTS.includes(file))
    ? 'own'
    : null;
};

/** A guest whose ships and rules differ from the host's plays with the host's. */
const playsAsHost = ({ ruleset }: Game): boolean => ruleset.from === 'host';

/** ...and the host's are tweaked, in anything that an online game goes by. */
const hasHostsTweaks = (g: Game): boolean => playsAsHost(g) && missionsAreTweaked(g.ruleset);

/** Beside the speaker on every screen but a fight and the campaign's map. It closes the page too. With a wrench, in gold, while the game is tweaked. */
export const SettingsGear = ({ g }: GameProps) => {
  const key = g.acts.nameFor(g.acts.settings);
  return (
    <Button
      id="btn-settings"
      aria-label={gearName(g)}
      title={`${gearName(g)}${key ? ` (${key})` : ''}`}
      aria-pressed={g.sidePage === 'settings'}
      className={cx(
        'flex items-center bg-space/65 px-2.5 py-[5px]',
        g.sidePage === 'settings' && 'border-gold text-gold',
      )}
      onClick={g.acts.settings.run}
    >
      <span className={cx('relative', tweaksOf(g) && 'text-gold')}>
        <GearIcon className="size-5" />
        {tweaksOf(g) && <Wrench />}
      </span>
    </Button>
  );
};

/** What the gear is called: it says, too, that tweaks are played with. */
const gearName = (g: Game): string => (tweaksOf(g) ? 'Settings, tweaks are on' : 'Settings');

const GearIcon = ({ className }: { className: string }) => (
  <svg
    className={`fill-none stroke-current stroke-2 [stroke-linecap:round] ${className}`}
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="3" />
    <circle cx="12" cy="12" r="6.6" />
    <path d="M12 2.6v2.8M12 18.6v2.8M2.6 12h2.8M18.6 12h2.8M5.4 5.4l1.9 1.9M16.7 16.7l1.9 1.9M18.6 5.4l-1.9 1.9M7.3 16.7l-1.9 1.9" />
  </svg>
);

/** Over the gear's lower right, while tweaks are played with. */
const Wrench = () => (
  <svg
    className="wrench absolute -right-1.5 -bottom-1.5 size-4 fill-gold stroke-space stroke-[2.5] [paint-order:stroke]"
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <path d="M22 6.5a6 6 0 0 1-8 5.6L6 20.2a2.6 2.6 0 0 1-3.7-3.7l8.1-8A6 6 0 0 1 18 1l-3.5 3.5 1 3.5 3.5 1L22 5.5z" />
  </svg>
);

/** Low enough for all of it to fit in the lowest window of a computer, and all but the tweaks and the way to the models and sounds on a phone. */
const LOW = 'low:py-1 low:[&>h2]:mb-0 phone:[&>h2]:text-sm';

interface RowProps {
  label: string;
  hint?: ReactNode;
  /** It shares its line with another, where there is room for both. */
  shares?: boolean;
}
/** One setting: its name, a word on it, and what sets it, which goes below where there is no room beside. */
const Row = ({ label, hint, shares, children }: RowProps & { children: ReactNode }) => (
  <div
    role="group"
    aria-label={label}
    className={cx(
      'flex min-h-10 low:min-h-9 flex-wrap items-center gap-x-4 phone:min-h-8 phone:gap-x-2',
      shares && 'flex-auto',
    )}
  >
    <div className={cx('flex-1', !shares && 'min-w-20')}>
      <div className="text-sm font-semibold">{label}</div>
      {hint && <div className="text-xs opacity-65 phone:text-2xs">{hint}</div>}
    </div>
    <div className="ml-auto flex shrink-0 [--pc:var(--color-gold)] [&>button]:px-3 [&>button]:py-1 [&>button]:text-xs">
      {children}
    </div>
  </div>
);

/** The frames drawn a second, if the player wants to see them: over a fight, and beside the switch for it. HudUpdates (src/ui/hud.ts) writes it. */
export const FrameRate = ({ className }: { className: string }) =>
  settings().frameRate && (
    <div
      id="fps"
      data-keep-clear
      className={cx(
        'pointer-events-none font-mono text-md font-bold text-gold [text-shadow:0_0_4px_var(--color-black)]',
        className,
      )}
    ></div>
  );

const DETAIL_NAMES: Readonly<Record<Detail, string>> = {
  auto: 'Auto',
  high: 'High',
  low: 'Low',
  battery: 'Save battery',
};

const MARKS_NAMES: Readonly<Record<ShipMarks, string>> = { auto: 'Auto', on: 'On', off: 'Off' };

export function SettingsPage({ g, wait }: GameProps & { wait?: ReactNode }) {
  useRedrawWithMotion(); // (whether the camera shakes follows the system's own setting until the player says otherwise)
  const { batterySaver } = g.config.game.render,
    silent = g.sound.status === 'off'; // (the config has no sound at all)
  return (
    <SidePage g={g} id="settings" title="Settings" closeId="btn-settings-close" wait={wait}>
      <div className="grid w-[900px] max-w-[calc(96*var(--vw))] shrink-0 grid-cols-1 gap-3 min-[640px]:grid-cols-2 phone:gap-2">
        <div className="flex flex-col gap-2.5 phone:gap-2">
          <Section title="You" className={cx(LOW, silent && 'flex-1')}>
            <Row
              label="Your name"
              hint={
                isRude(g.myName) ? (
                  <span role="status" className="name-refused text-gold">
                    Can't go on the leaderboard
                  </span>
                ) : (
                  'For online play and the leaderboard'
                )
              }
            >
              <PlayerNameBox g={g} id="settings-name" className="w-40 py-1" />
            </Row>
            {!g.touchOnly && (
              <Row label="Keys" hint={KEY_LAYOUTS[settings().keyLayout].name}>
                <Button id="btn-keys" onClick={() => g.openSidePage('keys')}>
                  Change keys
                </Button>
              </Row>
            )}
          </Section>
          {!silent && (
            <Section title="Sound" className={cx(LOW, 'flex-1')}>
              <div className="flex flex-wrap gap-x-5 phone:gap-x-3">
                <Row label="Volume" shares>
                  <VolumeSlider g={g} />
                </Row>
                <OnOff g={g} of="music" label="Music" shares />
              </div>
            </Section>
          )}
        </div>
        <Section title="Picture" className={LOW}>
          <OnOff g={g} of="cameraShake" label="Camera shake" hint="When something blows up" />
          <Row
            label="Detail"
            hint={savingBattery() ? `${batterySaver.maxFramesPerSecond} fps, less sharp` : 'Low for slow devices'}
          >
            {DETAILS.map((d) => (
              <SwitchButton key={d} pressed={settings().detail === d} onClick={() => g.changeSetting('detail', d)}>
                {DETAIL_NAMES[d]}
              </SwitchButton>
            ))}
          </Row>
          <OnOff
            g={g}
            of="frameRate"
            label="Show frame rate"
            hint={settings().frameRate ? <FrameRate className="" /> : 'In a fight'}
          />
        </Section>
        <Section title="In a fight" className={cx(LOW, 'min-[640px]:col-span-2')}>
          <div className="grid grid-cols-1 gap-x-9 min-[640px]:grid-cols-2 phone:min-[800px]:grid-cols-3 phone:gap-x-4 phone:text-sm/4">
            <OnOff g={g} of="shipGauges" label="Crew and energy around ships" />
            <Row label="Ship markers" hint="Auto: with others">
              {SHIP_MARKS_SHOWN.map((when) => (
                <SwitchButton
                  key={when}
                  pressed={settings().shipMarks === when}
                  onClick={() => g.changeSetting('shipMarks', when)}
                >
                  {MARKS_NAMES[when]}
                </SwitchButton>
              ))}
            </Row>
            <OnOff g={g} of="gravityRings" label="Rings showing gravity" />
            <OnOff g={g} of="wayOut" label="Arrow out of deep gravity" />
            <OnOff g={g} of="jokes" label="Jokes" />
            <OnOff g={g} of="highlights" label="Highlights afterwards" />
          </div>
        </Section>
      </div>
      <p className="m-0 shrink-0 text-xs opacity-65">
        Saved in this browser. Online, every player has their own.
        {g.overlay !== 'menu' && tweaksOf(g) && (
          <span id="tweaks-on" className="text-gold">
            {' '}
            {tweaksOnNote(g)}
          </span>
        )}
      </p>
      <div className="flex w-[900px] max-w-[calc(96*var(--vw))] shrink-0 gap-3 empty:[display:none] phone:gap-2">
        <Tweaks g={g} />
        <ModelsAndSounds g={g} />
      </div>
    </SidePage>
  );
}

/** Draw this again as the system begins or ends to ask for less motion. */
function useRedrawWithMotion(): void {
  const [, redraw] = useState(0);
  useEffect(() => {
    const lessMotion = window.matchMedia('(prefers-reduced-motion: reduce)'),
      changed = () => redraw((n) => n + 1);
    lessMotion.addEventListener('change', changed);
    return () => lessMotion.removeEventListener('change', changed);
  }, []);
}

/** The settings that are on or off. */
type Switch = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

const OnOff = ({ g, of, ...row }: GameProps & RowProps & { of: Switch }) => (
  <Row {...row}>
    {[true, false].map((on) => (
      <SwitchButton key={String(on)} pressed={settings()[of] === on} onClick={() => g.changeSetting(of, on)}>
        {on ? 'On' : 'Off'}
      </SwitchButton>
    ))}
  </Row>
);

/** That tweaks are on, and where to change them, for who can't do that here. */
function tweaksOnNote(g: Game): string {
  if (tweaksOf(g) === 'host') return "The host's tweaks are on.";
  return mayEdit(g) ? 'Your tweaks are on: change them from the main menu.' : 'Your tweaks are on.';
}

/**
 * The way to the tweaks editor, which alone changes them: they are no settings (CLAUDE.md, "Where new code goes"). Only over the menu, as the editor would end a fight.
 * A phone has no room for the editor: it is only there for who has tweaks already, as their way back out.
 */
function Tweaks({ g }: GameProps) {
  const note = tweaksNote(g),
    may = mayEdit(g);
  if (g.overlay !== 'menu' || (!note && !may)) return null;
  return (
    <Section title="Tweaks" className={cx(LOW, 'flex-1', !note && 'phone:[display:none]')}>
      <Row
        label={may ? 'Change the ships and the rules' : 'Ships and rules'}
        hint={
          <>
            {note && (
              <span id="tweaks-note" className="text-gold">
                {note}
              </span>
            )}
            {may && " Online, everyone plays with the host's."}
          </>
        }
      >
        {may && (
          <Button id="btn-tweaks" onClick={() => g.openEditor()}>
            Open the tweaks editor
          </Button>
        )}
      </Row>
    </Section>
  );
}

/** What the Settings say of the tweaks there are, '' if there are none. */
function tweaksNote(g: Game): string {
  const { tweaked = 0, tweaksOff, saved } = g.tweaks;
  if (hasHostsTweaks(g)) return "You are playing with the host's tweaks.";
  if (!saved && !tweaked) return '';
  if (playsAsHost(g)) return "The ships and rules are the host's, not your own.";
  return tweaksOff ? 'Yours are off for this visit.' : `${counted(tweaked, 'file')} changed.`;
}

/** The ways to the pages with every model and every sound in the game. Only over the menu and not online, as they leave the game. */
const ModelsAndSounds = ({ g }: GameProps) =>
  g.overlay === 'menu' && !g.online ? (
    <Section title="Models and sounds" className={cx(LOW, 'flex-1')}>
      <Row label="See and hear what is in the game" hint="Every ship, planet, sound and piece of music">
        <span className="flex gap-2">
          <PageLink id="gallery-link" href="tools/model-gallery.html">
            Model gallery
          </PageLink>
          <PageLink id="sound-board-link" href="tools/sound-board.html">
            Sound board
          </PageLink>
        </span>
      </Row>
    </Section>
  ) : null;

/** A link that looks like the buttons of the other rows. */
const PageLink = ({ id, href, children }: { id: string; href: string; children: ReactNode }) => (
  <a
    id={id}
    href={href}
    className="rounded-md border border-edge bg-btn px-3 py-1 text-xs whitespace-nowrap text-ink no-underline hover:border-edge-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
  >
    {children}
  </a>
);
