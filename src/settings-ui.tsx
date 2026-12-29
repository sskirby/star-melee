// The Settings page (src/settings.ts), opened from the menu or the pause screen, and the volume slider, which the speaker
// in the corner has too. Every change counts at once.

import { useEffect, useState, type ReactNode } from 'react';
import type { Game } from './main.ts';
import { KEY_LAYOUTS } from './key-layouts.ts';
import { keyLabel } from './key-letters.ts';
import { PlayerNameBox } from './player-name-box.tsx';
import { isRude } from './rude-names.ts';
import { DETAILS, savingBattery, settings, type Detail, type Settings } from './settings.ts';
import { SidePage } from './side-page.tsx';
import { Button, cx, Section, Slider, SwitchButton } from './ui-kit.tsx';

type GameProps = { g: Game };

/** The volume, from silent to as loud as the config allows, with its percentage. */
export function VolumeSlider({ g }: GameProps) {
  const volume = g.sound.muted ? 0 : g.sound.volume;
  return (
    <span className="flex items-center gap-2">
      <Slider aria-label="Volume" className="w-32" value={volume} onChange={(v) => g.sound.setVolume(v)} onStart={() => g.sound.startVolume()} onSettle={() => g.sound.settleVolume()} />
      <span className="volume w-9 text-right text-xs">{Math.round(volume * 100)}%</span>
    </span>);
}

const GearIcon = ({ className }: { className: string }) => (
  <svg className={`fill-none stroke-current stroke-2 [stroke-linecap:round] ${className}`} viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="3" /><circle cx="12" cy="12" r="6.6" />
    <path d="M12 2.6v2.8M12 18.6v2.8M2.6 12h2.8M18.6 12h2.8M5.4 5.4l1.9 1.9M16.7 16.7l1.9 1.9M18.6 5.4l-1.9 1.9M7.3 16.7l-1.9 1.9" />
  </svg>);

/** Beside the speaker on every screen but a fight. It closes the page too. */
export const SettingsGear = ({ g }: GameProps) => (
  <Button id="btn-settings" aria-label="Settings" title={g.settingsKey && !g.touchUi ? `Settings (${keyLabel(g.settingsKey)})` : 'Settings'} aria-pressed={g.sidePage === 'settings'} className={cx('flex items-center bg-space/65 px-2.5 py-[5px]', g.sidePage === 'settings' && 'border-gold text-gold')} onClick={() => g.toggleSettings()}><GearIcon className="size-5" /></Button>);

/** Low enough on a phone for all of it to fit. */
const LOW = 'phone:py-1 phone:[&>h2]:mb-0 phone:[&>h2]:text-sm';

/** One setting: its name, a word on it, and what sets it, which goes below where there is no room beside. */
const Row = ({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) => (
  <div role="group" aria-label={label} className="flex min-h-10 flex-wrap items-center gap-x-4 phone:min-h-8 phone:gap-x-2">
    <div className="min-w-20 flex-1">
      <div className="text-sm font-semibold">{label}</div>
      {hint && <div className="text-xs opacity-65 phone:text-2xs">{hint}</div>}
    </div>
    <div className="ml-auto flex shrink-0 [--pc:var(--color-gold)] [&>button]:px-3 [&>button]:py-1 [&>button]:text-xs">{children}</div>
  </div>);

/** The settings that are on or off. */
type Switch = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

const OnOff = ({ g, of, label, hint }: GameProps & { of: Switch; label: string; hint?: ReactNode }) => (
  <Row label={label} hint={hint}>
    {[true, false].map((on) => <SwitchButton key={String(on)} pressed={settings()[of] === on} onClick={() => g.changeSetting(of, on)}>{on ? 'On' : 'Off'}</SwitchButton>)}
  </Row>);

/** The frames drawn a second, if the player wants to see them: over a fight, and beside the switch for it. HudUpdates (src/hud.ts) writes it. */
export const FrameRate = ({ className }: { className: string }) => settings().frameRate
  && <div id="fps" data-keep-clear className={cx('pointer-events-none font-mono text-md font-bold text-gold [text-shadow:0_0_4px_var(--color-black)]', className)}></div>;

const DETAIL_NAMES: Readonly<Record<Detail, string>> = { auto: 'Auto', high: 'High', low: 'Low', battery: 'Save battery' };

export function SettingsPage({ g, wait }: GameProps & { wait?: ReactNode }) {
  // Whether the camera shakes follows the system's own setting until the player says otherwise.
  const [, redraw] = useState(0);
  useEffect(() => {
    const lessMotion = window.matchMedia('(prefers-reduced-motion: reduce)'), changed = () => redraw((n) => n + 1);
    lessMotion.addEventListener('change', changed);
    return () => lessMotion.removeEventListener('change', changed);
  }, []);
  const { batterySaver } = g.config.game.render, silent = g.sound.status === 'off'; // (the config has no sound at all)
  return (
    <SidePage g={g} id="settings" title="Settings" closeId="btn-settings-close" wait={wait}>
      <div className="grid w-[900px] max-w-[96vw] shrink-0 grid-cols-1 gap-3 min-[640px]:grid-cols-2 phone:gap-2">
        <div className="flex flex-col gap-2.5 phone:gap-2">
          <Section title="You" className={cx(LOW, silent && 'flex-1')}><Row label="Your name" hint={isRude(g.myName) ? <span role="status" className="name-refused text-gold">Can't go on the leaderboard</span> : 'For online play and the leaderboard'}><PlayerNameBox g={g} id="settings-name" className="w-40 py-1" /></Row>
            {!g.touchOnly && <Row label="Keys" hint={KEY_LAYOUTS[settings().keyLayout].name}><Button id="btn-keys" onClick={() => g.openSidePage('keys')}>Change keys</Button></Row>}
          </Section>
          {!silent && <Section title="Sound" className={cx(LOW, 'flex-1')}><Row label="Volume"><VolumeSlider g={g} /></Row></Section>}
        </div>
        <Section title="Picture" className={LOW}>
          <OnOff g={g} of="cameraShake" label="Camera shake" hint="When something blows up" />
          <Row label="Detail" hint={savingBattery() ? `${batterySaver.maxFramesPerSecond} fps, less sharp` : 'Low for slow devices'}>
            {DETAILS.map((d) => <SwitchButton key={d} pressed={settings().detail === d} onClick={() => g.changeSetting('detail', d)}>{DETAIL_NAMES[d]}</SwitchButton>)}
          </Row>
          <OnOff g={g} of="frameRate" label="Show frame rate" hint={settings().frameRate ? <FrameRate className="" /> : 'In a fight'} />
        </Section>
        <Section title="In a fight" className={cx(LOW, 'min-[640px]:col-span-2')}>
          <div className="grid grid-cols-1 gap-x-9 min-[640px]:grid-cols-2 phone:min-[800px]:grid-cols-3 phone:gap-x-4 phone:text-sm/4">
            <OnOff g={g} of="shipGauges" label="Crew and energy around ships" />
            <OnOff g={g} of="shipMarks" label="Ship markers" hint="A symbol to call a ship by" />
            <OnOff g={g} of="gravityRings" label="Rings showing gravity" />
            <OnOff g={g} of="wayOut" label="Arrow out of deep gravity" />
            <OnOff g={g} of="roasts" label="Jokes" />
            <OnOff g={g} of="highlights" label="Highlights afterwards" />
          </div>
        </Section>
      </div>
      <p className="m-0 shrink-0 text-xs opacity-65">Saved in this browser. Online, every player has their own.</p>
    </SidePage>);
}
