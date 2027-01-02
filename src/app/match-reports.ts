// What the reports say of a match and of the game: what goes on, for an error's; how smoothly a match is drawn, and how it is counted; and what the usage
// service is told of the page. `Game` (src/app/main.ts) says when. How they are sent: src/telemetry/telemetry.ts and usage-sender.ts.

import { ownFiles, tweakedFields } from '../config/tweaks.ts';
import { isAgainstComputer } from '../config/modes.ts';
import { changedSettings, savingBattery } from '../settings/settings.ts';
import {
  countEvent,
  leaveTrail,
  MatchStats,
  NetStats,
  reportedShip,
  reportMatch,
  type GameNow,
} from '../telemetry/telemetry.ts';
import { writeFight } from '../replay/fight-report.ts';
import { isCustom } from '../melee/arena-choice.ts';
import type { FromPage } from '../match/match-usage.ts';
import type { Release } from '../browser/release.ts';
import type { Game } from './main.ts';

/** What goes on, for the reports of errors. */
export function nowIn(g: Game): GameNow {
  const { online, world, matchStats, matchId } = g,
    fight = world !== g.demo,
    differs = online?.fight.differsIn(g.recording);
  return {
    tags: {
      mode: g.mode,
      state: g.state,
      screen: g.sidePage ?? g.overlay ?? 'none',
      online: online ? online.role : 'no',
      tweaked: g.fightTweaked,
      ...(matchId && { match: matchId }),
    },
    details: {
      ...matchStats?.info,
      ...(fight && g.current?.reportInfo()),
      frames_played: g.played,
      last_frame_ms: Math.round(g.frameMs * 10) / 10,
      // (On the menu computers fight in the background, and on the campaign's map until there has been a fight.)
      ...(world && {
        [fight ? 'fight_seconds' : 'background_seconds']: Math.round(world.time * 100) / 100,
        [fight ? 'in_fight' : 'in_background']: world.ships
          .map((s) => `${reportedShip(s.cfg.id)}${s.alive ? '' : ' (destroyed)'}`)
          .join(', '),
      }),
      ...(g.rewatch.replay && { watching: 'a replay' }),
      ...(online && {
        paused: online.fight.hostTicks?.paused ? 'yes' : 'no',
        other_release: online.sameGame.mixed
          ? String((online.sameGame.mixed as Partial<Release>).id).slice(0, 40)
          : 'the same',
      }),
      ...(differs && {
        differs_after_steps: differs.step,
        our_fingerprint: differs.ours,
        host_fingerprint: differs.hosts,
      }),
    },
    ...(g.recording && {
      fight: () =>
        g.fightTweaked === 'yes'
          ? { without: 'its rules are tweaked' }
          : writeFight(g.recording!, g.config.ships, differs),
    }),
  };
}

/** For a match that starts, here or online. What is measured is how smoothly it draws, and online how the connection does. */
export function countAndStartMeasuring(g: Game): void {
  const mode = g.current!,
    who = whoPlays(g, mode.people()),
    quality = drawnAs(g);
  countEvent(`match/${countedAs(g)}/${who}`);
  if (!isAgainstComputer(g.mode)) countArena(g);
  g.matchStats = new MatchStats(
    {
      mode: g.mode,
      players: who,
      quality,
      tweaked: g.fightTweaked,
      ...(isAgainstComputer(g.mode)
        ? {}
        : {
            hazards: isCustom(g.arena.hazards) ? 'custom' : g.arena.hazards,
            rule: g.reportedRule(g.arena.rule),
          }),
      ...mode.startInfo(),
    },
    who === 'online' ? new NetStats() : undefined,
  );
}

/** Who plays the match that starts, for the reports. `humans`: how many people fly in it here. */
function whoPlays(g: Game, humans: number): string {
  if (g.practice.on) return 'practice';
  if (g.online) return g.online.watching ? 'watching' : 'online';
  return ['ai-vs-ai', 'vs-ai', 'two-players'][humans];
}

/** What kind of match it is, for the count of them. */
function countedAs(g: Game): string {
  const { mode, seating } = g;
  if (seating.inMission) return `${mode}-pve`;
  if (seating.hasGoal) return `${mode}-${seating.goal.kind}`;
  return seating.inTeams ? `${mode}-teams` : mode;
}

/** Count what is unusual about the arena that is picked. */
function countArena(g: Game): void {
  if (isCustom(g.arena.hazards)) countEvent('arena/custom');
  const rule = g.reportedRule(g.arena.rule);
  if (rule !== 'none') countEvent(`arena/rule/${rule}`);
  if (g.arena.changing && g.mayChangeBody) countEvent('arena/changing');
}

/** For the match that is over, if one is measured. */
export function reportAndStopMeasuring(g: Game, how: 'finished' | 'quit'): void {
  if (g.matchStats) {
    reportMatch(g.matchStats, how);
    leaveTrail(`match ${how}`);
  }
  g.matchStats = null;
}

/** What only the page knows of how a match is played, for the usage service. */
export function usageFromPage(g: Game): FromPage {
  const { volume, muted } = g.sound,
    files = g.online && !g.online.isHost ? ownFiles(g.tweaks.files) : g.tweaks.files;
  return {
    changed_settings_json: {
      ...changedSettings(),
      ...(volume !== 1 && { volume: Math.round(volume * 100) / 100 }),
      ...(muted && { muted }),
    },
    tweaked_field_names_json: tweakedFields(files, g.readJson),
  };
}

/** How finely the game is drawn, for the reports. */
export function drawnAs(g: Game): string {
  if (savingBattery()) return 'saving battery';
  return g.renderer.lowPower ? 'low' : 'high';
}
