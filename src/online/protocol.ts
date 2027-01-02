// The messages two browsers send each other in online play (see net.ts for the
// connection, host-ticks.ts for the match itself, online.ts for the session around it). Long ones
// travel in parts, which net.ts joins again before anyone here sees them
// (message-parts.ts).
//
// What we send is typed exactly. What we receive is a Received: the other
// browser could send anything, so its fields are `unknown` until checked, and
// the type checker won't let unchecked values through.

import type { MeleeSides } from '../melee/melee-seating.ts';
import type { GoalChoice } from '../melee/goals.ts';
import type { MissionChoice } from '../fight-setup/missions.ts';
import type { WorldState } from '../sim/netstate.ts';
import type { DelayTuning, TweakFiles, Skill } from '../config/types.ts';
import type { DayRun } from '../leaderboard/day.ts';
import type { ArenaChoice } from '../melee/arena-choice.ts';
import type { Release } from '../browser/release.ts';
import type { MatchMode } from '../config/modes.ts';
import type { TakeoverNews } from './takeover-news.ts';
import type { Side } from '../sim/world/sides.ts';
import { HOST, PLAYER_2, type PlayerNumber } from '../config/players.ts';

/**
 * Bumped whenever the messages below or the rules of a fight change, so old and new builds refuse to play each other.
 * Say what the new version is for on a line of its own at the end of the list, whose form tools/pull-requests/bring-in-main.ts needs.
 */
// 2: team battles
// 3: random ship
// 4: the host sends its config tweaks to the guest
// 5: third-wave zones and walls in snapshots
// 6: shared pause
// 7: spectators
// 8: the host's word on how a duel ends, picks name their round
// 9: the host sends new tweaks whenever it saves them, and a guest or spectator says hello again once it has loaded them; a start names its config
// 10: the planet is the central body in snapshots and config
// 11: each player's input delay follows the ping, tuned by the host's settings in the start
// 12: the hazard level (menu, start and spectators' view)
// 13: where the players' cameras look (World.sight) in snapshots, which decides when shower rocks leave
// 14: keys on a channel of their own that never resends, each message repeating what the other side has not acknowledged, stamped with its duel's seed
// 15: flak clouds (a zone's look, its one-off damage and which things it has hit) in snapshots
// 16: the joiner asks first ('ask'), and the host answers only then
// 17: secondaries repeat at a slower rate of their own
// 18: long messages come in parts (message-parts.ts)
// 19: sines and the like worked out the same on every processor (trig.ts)
// 20: fight rules fixed (shields stop beams stealing crew and energy, arcs can miss, and more)
// 21: a pick names its mode, the host says the mode back, a snapshot says who paused, and a start says how often to compare worlds
// 22: fold jumps, improbability and turned shots don't find a cloaked ship
// 23: a config is checked against its schema, more crew raises crewMax, and hazards stop at 500 asteroids
// 24: held abilities cut out on an empty battery, and knives space themselves evenly
// 25: shots and drones turned by a subverter don't count towards their new owner's limit
// 26: the camera, which shower rocks leave out of sight of, stays on a ship that died until the result
// 27: and zooms out to bring back a ship out of view
// 28: the room stays open when the guest leaves: the view tells spectators so ('waiting'), one of them can ask for the seat ('sit'), the host says whether they get it ('seat'), and a host can stop waiting for a silent guest ('stopped' in the goodbye)
// 29: a guest numbers its changes of the mode and the hazard level, and the host's name the last one it had taken ('n'); tweaks are numbered too, and a hello says which the sender has loaded ('n')
// 30: a held beam keeps the damage left over when its key is let go, and the computer pilot flies the held abilities, fold jumps and the subverter differently
// 31: snapshots no longer carry a ship's cloakBonus, which nothing read
// 32: fighters aim off for their own speed, and a launch stops at the most drones the ship may have out
// 33: a ship with a held ability in each slot runs one at a time, knives from both slots share their circle, a turned drone takes the subverter's colour, and distances and speeds are worked out the same in every browser
// 34: 21 ships have a new score, which decides the teams a player may bring
// 35: each player says when their page is out of sight ('away'), which pauses the match, a pick says whether its sender is back in the picker ('menu'), and a 'match' can be one that is over, its result following ('ended')
// 36: boarders leave a ship that blows up and fly home
// 37: the Mire Leech's mines chase, and its score is new
// 38: a guest lost in the middle of a match can come back to it: it asks for its seat with a token, a closing page says so in its goodbye ('closing'), the welcome says that a match awaits it ('back'), the host sends it the 'match', which says how many had begun ('round') and the players' budgets ('budgets'), and tells spectators that it is gone ('absent')
// 39: a setting the game needs that a host's tweaks remove is put back as the game ships it, and a hazard multiplier of 0 counts as 0.01
// 40: asteroids have about half the hit points
// 41: drones fly home round the central body, fighters hold bolts that can't reach, a volley stops at the most shots a ship may have out, and the computer pilot defends itself against mines, and no longer against beams that can't fire
// 42: a 'match' says the running score before it ('tally')
// 43: the computer pilot also defends itself against beams that sweep or aim themselves
// 44: a hello names its sender's release, and players on different ones are told to reload, though not in the middle of a match one of them comes back to: then before the next ('outdated' in the goodbye)
// 45: the computer pilot throws the Nova Ascendant's bomb only where it won't be caught in the blast, and that ship has a new score
// 46: the four light fighters have new main guns, and a ship can be part-way through a burst (salvo) in snapshots
// 47: a shot is used up when it shoots down a missile or mine, and in each step both ships move, then both switch things on, then both attack
// 48: the Talon Interceptor's bolts leave from its wingtips
// 49: power-ups, and what one is still doing for a ship, in snapshots
// 50: solar flares and ion jets burn up drones and the shots that can be shot down
// 51: a knife that breaks off keeps to the lifetime it was thrown with, and knives cost more energy
// 52: players may have names ('name')
// 53: ships' engines are stronger in the slingshot zone, power-ups circle at a speed of their own, and the Nova Ascendant has a new score
// 54: a fold jump keeps the ship's own velocity and facing, the computer pilot sets it up
// 55: power-ups move toward a ship that comes near
// 56: shots, and drones, count as moving and hitting all at once, so two that go off in the same step both do, a charged shot ends a cloak, and the computer pilot defends itself against lightning that arcs to it
// 57: a ship says which side it fights for in snapshots, apart from its player
// 58: the host sets the pace: it plays on with the keys it has and tells the guest what was played ('ticks')
// 59: what a power-up does for a ship lasts twice as long
// 60: a psychic storm flies on until its key is let go, up to twice as far
// 61: a snapshot keeps -0 apart from 0
// 62: the computer pilot holds its fire at a shield and its defences behind one, and aims its storm ahead, and the Storm Herald has a new score
// 63: a player can bring several ships, which come through gates: snapshots say which of them each ship is, and where the gates are
// 64: the computer pilot of a ship whose gun points backwards flies nose first at a distant enemy
// 65: a melee of two to four players: the host's 'view' tells each player their seat and what everyone has picked, and its 'match' starts it for all of them; any player can ask for one, or for another mode ('ask-mode')
// 66: the cameras of three ships or more, which shower rocks leave out of sight of, take the closest way round all of them
// 67: the computer pilot defends itself against the beams of every enemy in a melee, not only the nearest's, and colours lose their transparency
// 68: the computer pilot of a ship with its guns at its sides leans in at an enemy beyond their reach
// 69: the Storm Herald's lightning arcs on from anything it hits, up to 5 times, each arc half as far as the one before, and its computer pilot aims for that
// 70: whatever a chain disruptor destroys goes off with a blast of its own, its blast hurts twice as much, and the flash rifle costs less
// 71: melees between two teams, each with one fleet
// 72: the Scrap Crusher's claw comes back on its chain, and whirls what it caught round the ship, crushes it for energy or lets rocks fly (held, grip, whirl)
// 73: the Nova Ascendant's point defense fires a laser at every shot in range, for more energy, its computer pilot waits for a shot about to hit, and it has a new score
// 74: that claw is faster, and turns back as soon as it has caught something
// 75: the Ragnarok Ark's bombs burn for longer before they go off, the computer pilot defends itself against a bomb on a timer when it is about to, and that ship has a new score
// 76: and it goes round the ship as fast as it was reeled in
// 77: the Concord Explorer's beam is held on, and swings to stay on an enemy in front of it (channelAim in snapshots), and held beams can bounce off rocks and the central body (channelBounce)
// 78: snapshots say what a held beam ends on (channelOn)
// 79: the computer pilot holds a beam that the central body would stop short of its enemy, and does not defend itself against one
// 80: what each player sets for themselves (gauges, gravity rings, the way-out arrow, roasts) is no longer in the config that both sides must share
// 81: armed platforms round the central body in snapshots, though no online match has any
// 82: the Nova Ascendant's bomb goes off when an enemy comes near it, once that ship is out of its blast, and the computer pilot aims it for that
// 83: a ship can be a seat that nobody has flown from yet (onCall), though no online match has one
// 84: the Veiled Crescent's beam charges while its key is held and fires when it is let go, taking its energy bit by bit, and its glow destroys shots and drones
// 85: whether a side has lasted in a fight that is won by that (held), though no online match is
// 86: the cameras, which shower rocks leave out of sight of, swing and zoom at a limited speed
// 87: a stronger slingshot: ships that dive fall faster in the zone (slingshot.fallMultiplier) and their engines push harder there
// 88: a gauntlet for two: each player says what they have settled on between two fights ('choose'), and the host when the next begins ('fight'); a 'match' of one says what both took so far ('taken'), and a start when the run began ('at'); the computer can fly on for a guest who is gone ('covered')
// 89: shots can shoot down the Teardrop Probe's needles
// 90: the Scrap Crusher's claw grabs only ships and rocks, and destroys the shots and drones it touches
// 91: the Nova Ascendant's point defense costs more energy, and that ship has a new score
// 92: the transports of a convoy in snapshots, though no online match has any
// 93: a ship comes out of its gate at half its own top speed (match.gate.topSpeedFraction)
// 94: the Scrap Crusher's claw brings the ship power-ups again
// 95: homing shots, mines that chase and drones go for a ship's decoy, never the ship, while it has one out
// 96: mines in snapshots, and gates for an ambush
// 97: the parts and phases of a flagship in snapshots, though no online match has any
// 98: beams destroy every enemy shot and drone they touch, and only those that pierce go on through them, and the Concord Explorer has a new score
// 99: a seat for a ship that joins in later (onCall), though no online match has one
// 100: the Torch Corvette's railgun shoots twice as far, and a shot that can go all the way round the arena spares its own ship
// 101: a gate to leave the fight through stands open in snapshots
// 102: the computer pilot also pushes with a pulse that turns shots around, if it does both, and a shot made to fly faster than the top speed does
// 103: the Torch Corvette's guns fire a spiral, from the nose and the tail
// 104: the Mire Leech launches limpets in place of mines, which clamp on to a hull and slow that ship (limpets in snapshots)
// 105: a countdown before every fight and after every pause, which a start, a match and a snapshot tell of
// 106: what a hit leaves of a shot that takes several to shoot down (hitPoints), and of a ship's helm with boarders aboard (helm), in snapshots, though no online match has any
// 107: singularities are small black holes that ships, shots, beams, rocks and drones crash into
// 108: a wreck that two sides tow, and the side that has it
// 109: the Variable Kestrel's gunpod shoots twice as far in fighter mode, and a transformed mode says how long the ship's shots last (lifetimeMultiplier), as does a burst in snapshots (lifetime)
// 110: tears in spacetime (a zone's pace), what a side shield can still soak up (sideShield) and whether fighters are called back (recalled), in snapshots, though no online match has any
// 111: mines go off when they hit an asteroid
// 112: a ship's helm is no longer in snapshots; captives that a drone carries off, and a way back from a fold jump (a zone's look, and a spool's back), are, though no online match has any
// 113: drones leave by the sides of their ship or straight ahead, and set off that way, and boarders straight off the hull they let go of
// 114: the fire of a hot exhaust, which the gauntlet for two offers, burns half as long again
// 115: the Nova Ascendant's point defense also fires a laser at every asteroid in range
// 116: flak clouds last a second
// 117: the glow of the Veiled Crescent's beam takes energy for each shot and drone it destroys, and stops none that it can't pay for
// 118: a campaign's shower can get worse (Theme.storm), and new rocks keep clear of ships by how big and fast they are, though no online match has any that need it
// 119: a ship to protect (World.wards) in snapshots, though no online match has one
// 120: a Hard pilot leads its target exactly, with each gun
// 121: platforms that are nobody's round some planets
// 122: and minefields
// 123: a gauntlet's win can offer a ship's signature, and the special of the ship just beaten
// 124: the arena in place of the hazard level: hazards picked one by one, and a special rule
// 125: a melee has `sides` in place of teams or none: a third is one team against a mission, whose enemies every page draws from the seed
// 126: a melee between two teams can be a tug of war or about a convoy
// 127: the config's combat.friendlyFire is combat.ownShotsHurt, and rooms are star-melee- on the broker
// 128: a tweaked signature is in its ship's file
// 129: tweaked missions, goals, convoys, wrecks and ships to protect are in config/missions.json
// 130: a melee between two teams can be a job of towing out wrecks that fall
// 131: the central body of a melee can change after each ship lost (bodyChange, bodiesSoFar, and the presence of mines and platforms in snapshots)
// 132: in such a melee the asteroids go over from a belt to a shower or back (bendingSince, bending)
// 133: no more team battles, and a melee has a running score
// 134: the computer pilot spares platforms that are nobody's the lasers that aim themselves
// 135: a gauntlet for two has a map: 'choose' and 'fight' are about offers or a way, count both in `k`, and there can be several between two fights; a duel's result can be `failed`, and a side that has lasted can have a gate to reach
// 136: a host whose page closes says so in its goodbye too ('closing'), as it may come back with the room and the match, and a spectator who joins again says that it only wants to watch ('watch' in the ask)
// 137: the computer pilot goes for a free wreck unless a nearer person on its side is at it or on their way, and pulls with a tractor only when that pays
// 138: a gauntlet for two's Heavy plating, Stripped hull and Bank shot are different, and a shot or beam that has bounced off a rock is led and hits harder
// 139: and its Stripped hull gives more thrust and turning in place of energy
// 140: the computer pilot opens a field with a status only once an enemy in it is free of the last one, keeps no energy back for it, uses a subverter for a single shot, and webs an enemy that faces 45 degrees away; Nova Ascendant scores 21 and Polite Disagreement 24
// 141: a platform that would start inside a rock starts a little further round
// 142: a platform or a mine that has risen from a new central body is not there yet while a rock is in its place
// 143: no weapon or subverter touches a drone that has latched on, flares and jets burn limpets off a hull, and a leech is faster and stays on until it has drained a set amount of energy; Shard Lattice scores 24
// 144: a rock that hits a drone on a hull destroys it, and the ship is not hurt, and drones on a hull turn with it
// 145: the jokes in the config are called jokes, not roasts
// 146: a saved world says whether the ship that comes back has been lost
// 147: what sits on a part of a flagship that is shot off moves to what is left of the hull, and a boarder comes off the hull clear of it beside the central body too
// 148: what is all there has a presence of 1, not none, and what has risen from a new central body is there at once, whatever is in its place
// 149: the host's hello says what the reports call its room
// 150: the computer pilot rams only when it forecasts that the charge will hit
// 151: the gauntlet offers the long barrel, which makes the main gun reach further
// 152: the host gives the guest the secret of a gauntlet run that it sent to the leaderboard, and today's run can be picked for two
// 153: a saved world has wrecks (not hulks), a ship that flewOff or changedSides (not left, turned), how far a transport has travelled (not gone), and the heldProjectile of a key (not heldShot)
// 154: the computer pilot fires the main gun of a ship that savesLongShots from no further with a long barrel than without, and a ship has its rangeGained
// 155: the countdown ends early once everyone has pressed a key with each hand: the host says with the keys of a tick who is ready, and when all are
// 156: a saved world says which side nothing can hurt any more once its task is over with (World.safeSide)
// 157: the host of a melee says what everyone is to read when the computer takes over a ship, or its player is back ('away')
// 158: the way back from a teleport is a zone that looks like 'wayBack', not 'fold', whoever is lost is never called absent ('lost'), the host of a melee says for whom the computer flies with 'covered', not 'away', and a saved world has what is decided and carried (not held)
// 159: the host's tweaks to a list of ships, quests, upgrades... say what was done to each entry, by its name (NAMED_LISTS)
// 160: five ships have other ids (src/config/old-ship-ids.ts), and an ability and event called improbable are a gamble
// 161: what a gamble does is called vanish, asteroid and refill, not petunias, whale and tea
// 162: the missions of the host's config have their tasks and arena by name, and those of two teams are among them (not in goals)
// 163: the host's tweaks to config/campaign.json name the mission of a fight (`guards.mission`), not each of its tasks
export const PROTOCOL_VERSION = 163;

/** One of the two players, by number. */
export const isPlayer = (v: unknown): v is PlayerNumber => v === HOST || v === PLAYER_2;

/** HostTicks, during a match (host-ticks.ts). */
export type HostTicksMessage =
  /** Guest: its packed inputs `b` for ticks t, t+1... of the duel with seed `w`; `at` is the tick it is at, `ack` the first it lacks the host's word on. */
  | { type: 'in'; w: number; t: number; b: number[]; at: number; ack: number }
  /** Host: what it played: every player's packed inputs for ticks t, t+1..., tick by tick [p1, p2, p1, p2...]; `ack` is the first tick it lacks this guest's keys for, and `came` the tick it was about to play when the latest of them came. */
  | { type: 'ticks'; w: number; t: number; b: number[]; ack: number; came: number }
  /** Host: the world's fingerprint at tick t. */
  | { type: 'hash'; t: number; h: number }
  /** Guest: our worlds differ, send me yours. */
  | { type: 'resync' }
  /** Host: the world at tick n, whether the match is paused, who paused or resumed it last (HostTicks.pausedBy), and from which tick on it moves (HostTicks.goesAt). */
  | { type: 'snap'; n: number; s: WorldState; p: boolean; by: number; goes: number }
  /** Host to spectators: every player's packed inputs for ticks t, t+1..., tick by tick [p1, p2, p1, p2...]. */
  | { type: 'feed'; t: number; b: number[] };

/** One player's choice in the picker, as the host shows it to spectators. */
export interface PickView {
  ship: string;
  ready: boolean;
  /** Melees: what their team may cost, and its ships... */
  budget?: number;
  team?: string[];
  /** ...a person's seat or a computer's, and how well that one flies... */
  human?: boolean;
  skill?: Skill;
  /** ...what they call themselves ('' if nothing), and whether their page is out of sight. */
  name?: string;
  away?: boolean;
  /** ...and between two teams, which one they are in. */
  side?: Side;
}

/** Melees between two teams: one's ships, as the host shows them, and the places of those that stay when it draws others. */
export interface FleetView {
  budget: number;
  team: string[];
  kept: number[];
}

/** Melees: who flies a ship. The computer flies for a person who is lost, too. */
export interface PilotInfo {
  name: string;
  human: boolean;
  skill: Skill;
}

/** The session around matches (online.ts). */
export type SessionMessage =
  /** First thing each side says: protocol version, release (left out where it may be another) and a hash of its game and ship config. The host's also what the reports call its room. A guest or spectator says it again after loading the host's tweaks, with the number `n` they came with (0: none so far). */
  | { type: 'hello'; v: number; release?: Release; config: string; n: number; room?: string }
  /** Host: its config tweaks, for a guest or spectator whose config differs, and to everyone whenever it saves new ones. `n` counts the times it sent any on this connection. */
  | { type: 'tweaks'; files: TweakFiles; configVersion: number; config: string; n: number }
  | { type: 'ping'; ts: number }
  | { type: 'pong'; ts: number }
  /** A player's choice in the picker; `round` is how many matches the sender had begun, so a pick sent before a start is not taken as readiness for the next match, and `mode` and `arena` those its sender saw, so a "ready" that crossed a change of either is not taken either. `menu`: the sender is in the picker, not on the result screen. In a melee also what their team may cost and its ships, and `n`, a count of its sender's picks; in one between two teams these are the team's, and `terms` what they saw of both. */
  | {
      type: 'pick';
      ship: string;
      ready: boolean;
      round: number;
      mode: MatchMode;
      arena: ArenaChoice;
      menu: boolean;
      budget?: number;
      team?: string[];
      n?: number;
      terms?: string;
    }
  /** Host: both are ready, start this match, under the config with this hash (a guest with another config ignores it). */
  | ({ type: 'start'; config: string } & StartInfo)
  /**
   * Either player: the menu switched between two modes that are for two. `n` is how often the guest has switched it, as
   * far as the sender knows: the guest ignores a switch the host made before it had the guest's latest, which
   * replaces it on both screens. So two that cross settle on one. The host says the guest's back after taking it.
   */
  | { type: 'mode'; mode: MatchMode; n: number }
  /**
   * A player asks for a melee, perhaps with certain `sides`, or in one for another mode. That changes who has which seat, so only the host does it: it
   * answers with its 'view', and with 'mode' to whoever plays on with it for two. In a melee also for another `mission` for the one team, or another `goal` for two.
   */
  | { type: 'ask-mode'; mode: MatchMode; sides?: MeleeSides; mission?: MissionChoice; goal?: GoalChoice }
  /** A player in a melee between two teams asks the host for other ships for theirs, to keep the ship in place `at` (`on`) or let go of it, or to change sides. `team` is what they saw: another one has been drawn since if it isn't that. */
  | { type: 'ask-fleet'; what: 'draw' | 'keep' | 'switch'; team: string[]; at?: number; on?: boolean }
  /** Either player: the menu's arena (its hazards or its special rule) changed. `n` as for the mode, counted apart. */
  | { type: 'arena'; arena: ArenaChoice; n: number }
  /** Host, gauntlets: how fight k ended. */
  | { type: 'duel'; k: number; crew: number[]; failed?: true }
  /** Host, other matches: the match ended at tick n, and this is the world then, so every screen shows the same result. */
  | { type: 'over'; n: number; s: WorldState }
  /** Gauntlets, between two fights: what player `who` has settled on, an offer or a way, or null as long as they haven't. `k`: how many times in this run both have picked something. Each player says so of themselves; the host tells the spectators of both. */
  | { type: 'choose'; who: PlayerNumber; k: number; pick: number | null }
  /** Host, gauntlets: both had settled, on these, so it goes on: to the next thing to pick, or to the next fight. `k` as in 'choose'. Only the host says so, and whatever the guest changes its mind to meanwhile comes too late. */
  | { type: 'fight'; k: number; picks: [number, number] }
  /** Host, gauntlets: it has sent the finished run to the shared leaderboard, under both names. With the run's secret the guest can rename or delete it there too. */
  | { type: 'sent'; secret: string }
  /** Player `who`'s page went out of sight (another tab or app, a sleeping phone), or is back. Each player says so of themselves; the host tells the spectators of both. In the middle of a melee the host tells everyone for whom the computer flies, with the `news` that there is of it, if any. */
  | { type: 'away'; who: PlayerNumber; away: boolean }
  /** The host of a melee to everyone: the computer flies for player `who` from now on, or no longer. `news`: what there is to read of it. */
  | { type: 'covered'; who: PlayerNumber; covered: boolean; news?: TakeoverNews }
  /** Player `who`'s name ('' if none), on connecting and when it changes. Each player says so of themselves; the host tells the spectators both. */
  | { type: 'name'; who: PlayerNumber; name: string }
  /**
   * Leaving. `stopped`: a host whose guest went silent mid-match won't wait for them any longer; the room stays open.
   * `closing`: a guest whose page closes, or who lost touch, mid-match: it may be back in a moment (a reload), so the host keeps its seat.
   * Or a host whose page closes: if it is back in a moment, so are the room and the match, and the others try to join again until then.
   * `outdated`: ready for another match, but the two run different releases, so someone has to reload first.
   * To a spectator: the host has to reload, and opens the room again then.
   */
  | { type: 'bye'; stopped?: boolean; closing?: boolean; outdated?: boolean }
  /** A host turning away someone when there is no room left, not even to watch. */
  | { type: 'full' }
  /**
   * Joiner, first thing on a new connection: do I play or watch? The host answers it ('welcome' or 'full'). Taken by
   * NetLink, never passed on, so not in TYPES (and an older host drops it as unknown). The host
   * says nothing to a page that never asks (one from before version 16). `token`: a secret of the joiner's
   * browser. Whoever got the seat with it gets that seat back with it, if they are lost in the middle of a match.
   * `watch`: a spectator who was lost, and doesn't want the seat, even if it is free.
   */
  | { type: 'ask'; token?: string; watch?: boolean }
  /**
   * Host, first thing on a new connection, once the joiner asks: are you the other player, or a spectator?
   * `back`: the player lost from the match under way, which the host sends next.
   */
  | { type: 'welcome'; role: 'play' | 'watch'; back?: boolean }
  /** Host: how many spectators are watching. */
  | { type: 'watchers'; n: number }
  /** Spectator: the other player left, and I want to play in their place. */
  | { type: 'sit' }
  /** Host to a spectator who asked for the seat, or who came to play but knocked before it was free: it is yours, so join again, or (`free` false) someone else was first. */
  | { type: 'seat'; free: boolean }
  /** Spectator: my config matches the host's now, start showing me the game. */
  | { type: 'watch' }
  /**
   * Host to spectators: the picker as it stands, whether the host is in it (not on the result screen), and whether the other player left and the host waits for someone to take their seat.
   * In a melee every player gets it too: `you` is the seat of whoever it is sent to (-1: none, they watch), and `round` how many matches had begun, for their picks. `heard` is the `n` of the last pick that had come from them. `fleets`: it is between two teams, with these ships, or with a `mission` for one team, and its ships. `goal`: what the two fight about.
   */
  | {
      type: 'view';
      mode: MatchMode;
      arena: ArenaChoice;
      menu: boolean;
      waiting: boolean;
      picks: PickView[];
      you?: PlayerNumber;
      round?: number;
      heard?: number;
      fleets?: FleetView[];
      mission?: MissionChoice;
      goal?: GoalChoice;
    }
  /**
   * Host to spectators: a match is running. `start` is what
   * the guest got, `duels` how a gauntlet's fights ended so far, and `s` the world
   * at tick `n` (left out at tick 0, when it is freshly built from the seed);
   * `p`, `by` and `goes` as in 'snap'. `ended`: that fight is over, for someone who came after it: its result ('duel' or 'over') is next.
   * In a melee every player gets it, as it starts, and again when they have lost touch with it and are back: `you` is their seat.
   * Also to a guest who was lost and is back: both players go on from tick `n` (HostTicks.startAt), `round` is how many matches had begun, for its picks.
   * `taken`: in a gauntlet, what both players took before the fight it is at, each time there was something to pick.
   * `tally` is the running score before this match (packTally), which whoever comes late has not counted, nor any but the host in a melee.
   */
  | {
      type: 'match';
      start: StartInfo;
      duels: { crew: number[]; failed?: true }[];
      n: number;
      s?: WorldState;
      p: boolean;
      by: number;
      goes: number;
      ended: boolean;
      round: number;
      tally: number[];
      you?: PlayerNumber;
      taken?: [number, number][];
    }
  /** Host to spectators: the guest was lost in the middle of the match, which waits for them, or is back. `covered`: it goes on without them, with the computer flying their ship. */
  | { type: 'lost'; lost: boolean; covered: boolean };

/** What the host sends to start a match. */
export interface StartInfo {
  seed: number;
  mode: MatchMode;
  ships: string[];
  teams: string[][] | null;
  /** Its hazards and its special rule. */
  arena: ArenaChoice;
  /** The input delay the guest starts with... */
  delayTicks: number;
  /** ...and the host's settings it tunes it by after that, so that it plays with no shorter one than the host allows. */
  tune: DelayTuning;
  /** Ticks between world comparisons: the host's, or they would only meet where both compare. */
  hashEvery: number;
  /** Ticks counted down as each fight begins, and as it goes on after a pause: the host's. */
  countdown: number;
  /** Melees: who flies each ship. */
  pilots?: PilotInfo[];
  /** Melees between two teams: which one each is in. Then `teams` are the ships of the two. */
  sides?: Side[];
  /** Melees with a mission: which one. Everyone is on one team then, and `teams` are its ships alone. Every screen draws the same enemies from the seed. */
  mission?: MissionChoice;
  /** Melees between two teams: what they fight about (to be the last one flying, if left out). */
  goal?: GoalChoice;
  /** Gauntlets: when the run began, by the host's clock (Date.now()): which one it is in either player's list of best runs. */
  at?: number;
  /** ...and what everyone flies today, if it is that. `seed` then only tells this try from others. */
  daily?: DayRun;
}

export type NetMessage = HostTicksMessage | SessionMessage;

/** A message as it arrives: a known type, every other field unchecked. */
export type Received = NetMessage extends infer M
  ? M extends NetMessage
    ? { type: M['type'] } & { [K in Exclude<keyof M, 'type'>]?: unknown }
    : never
  : never;
/** A message of this type, as it arrives. */
export type Came<T extends Received['type']> = Extract<Received, { type: T }>;

// Every type above, or it is a type error: one missing here would be dropped without a word. ('ask' is
// left out on purpose: NetLink takes it before this is asked.)
const TYPES = new Set<string>(
  Object.keys({
    in: 1,
    ticks: 1,
    hash: 1,
    resync: 1,
    snap: 1,
    hello: 1,
    tweaks: 1,
    ping: 1,
    pong: 1,
    pick: 1,
    start: 1,
    mode: 1,
    'ask-mode': 1,
    'ask-fleet': 1,
    arena: 1,
    duel: 1,
    bye: 1,
    full: 1,
    feed: 1,
    welcome: 1,
    watchers: 1,
    watch: 1,
    view: 1,
    match: 1,
    over: 1,
    sit: 1,
    seat: 1,
    away: 1,
    covered: 1,
    lost: 1,
    name: 1,
    choose: 1,
    fight: 1,
    sent: 1,
  } satisfies Record<Exclude<NetMessage['type'], 'ask'>, 1>),
);

/** Is this data from the other browser a message we know? */
export function isReceived(data: unknown): data is Received {
  return (
    typeof data === 'object' &&
    data !== null &&
    !Array.isArray(data) &&
    TYPES.has((data as { type?: unknown }).type as string)
  );
}
