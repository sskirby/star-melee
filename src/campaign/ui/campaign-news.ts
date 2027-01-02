// What a screen reader hears on the campaign's screens, as the menu, the map and its panel change. Some of it is on the screen too.

import {
  atOnceText,
  goodsText,
  HEADED,
  hexInfo,
  ODD,
  SIGNAL,
  outcomeText,
  modsNews,
  pickText,
  PROBE_TEXT,
  probeWayText,
  shipsLeft,
  marketNews,
} from '../campaign-words.ts';
import { SKILL_NAMES } from '../../config/skill.ts';
import { marketOf } from '../market.ts';
import { shipTrade } from '../rival.ts';
import { shipPick, type ShipPick } from '../factions.ts';
import { listed, counted } from '../../maths/util.ts';
import { sameHex } from '../../maths/hex.ts';
import type { Improvement } from '../../fight-setup/improvements.ts';
import type { Campaign, FleetShip } from '../campaign.ts';
import type { Game } from '../../app/main.ts';
import { newAce } from '../aces.ts';
import { improvementChoices } from '../blueprints.ts';
import { builtAs } from '../fleet.ts';
import { whyNot } from '../map-actions.ts';

export const UNFIT =
  "There is a campaign under way that doesn't fit the ships and rules in use now. It stays kept: if your tweaks have changed since, put them back as they were to go on with it. If not, the game itself has changed.";

/** How the campaign that is kept stands, for a screen reader too. */
export function keptCampaignNews(g: Game): string {
  const c = g.campaign.kept;
  if (g.campaign.unfit) return UNFIT;
  if (!c || c.state.over) return 'No campaign is under way.';
  const { turn, places, metal, crew, alarm, difficulty } = c.state,
    ships = shipsLeft(c),
    ours = places.filter((p) => p.ours).length;
  return `${difficulty ? `On ${SKILL_NAMES[difficulty]}. ` : ''}Turn ${turn}. ${counted(ships, 'ship')}, ${Math.floor(metal)} metal, ${Math.floor(crew)} crew, ${counted(ours, 'place')} held. Alarm ${Math.floor(alarm)} of ${c.rules.alarm.max}.`;
}

/** What a screen reader hears as the map changes: what is up in the map's panel. */
export function campaignNews(g: Game): string {
  const c = g.campaign.run;
  if (!c) return '';
  if (g.campaign.list === 'ace' && newAce(c)) return aceNews(g, c);
  const pick = g.campaign.list === 'pick' && shipPick(c);
  if (pick) return pickNews(g, pick);
  if (g.campaign.list === 'ships') return `Build ships. ${buildText(g, c)}`;
  if (g.campaign.list === 'ark') return [g.campaign.improvedNow, news(g), modsNews(c)].filter(Boolean).join(' ');
  if (g.campaign.list === 'market' && marketOf(c)) return [news(g), marketNews(c)].filter(Boolean).join(' ');
  if (g.campaign.list === 'rival' && shipTrade(c))
    return `${tradeText(c)} Your ships: ${listed(c.state.fleet.map((f) => builtAs(c, f).name))}.`;
  if (g.campaign.improving !== null) return improveNews(g, c);
  if (g.campaign.probing) return probeNews(g, c);
  return hexNews(g, c);
}

/** What a screen reader hears of a new ace, and of the perks to pick from. */
function aceNews(g: Game, c: Campaign): string {
  const { ship, perks } = newAce(c)!;
  return [g.campaign.improvedNow, news(g), aceText(c, ship), ...perks.map((one) => `${one.name}: ${one.description}.`)]
    .filter(Boolean)
    .join(' ');
}

/** What a screen reader hears of the ships that a faction shares. */
const pickNews = (g: Game, pick: ShipPick): string =>
  [news(g), `${pick.faction.name}: choose a ship. ${pickText(pick)}`, ...pick.ships.map((s) => `${s.name}.`)]
    .filter(Boolean)
    .join(' ');

const improveNews = (g: Game, c: Campaign): string =>
  [
    g.campaign.improvedNow,
    news(g),
    'Improve a blueprint.',
    ...improvementChoices(c).map((one) => improvementNews(g, one)),
  ]
    .filter(Boolean)
    .join(' ');

/** One improvement to choose, with which ships can have it if not all. */
function improvementNews(g: Game, one: Improvement): string {
  return `${one.name}${ofWhichShip(g, one)}: ${one.description}.`;
}

function ofWhichShip(g: Game, { signature, graft }: Improvement): string {
  if (signature) return `, only for the ${g.shipById(signature.ship)!.name}`;
  return graft ? `, a graft from the ${graft.from.name}` : '';
}

const probeNews = (g: Game, c: Campaign): string =>
  ['Send a probe.', PROBE_TEXT, probeWayText(c, g.campaign.cursor)].filter(Boolean).join(' ');

/** What a screen reader hears of the hex under the cursor, and of what came of the last step. */
function hexNews(g: Game, c: Campaign): string {
  const { title, text, facts, ships, atOnce, quest } = hexInfo(c, g.campaign.cursor, (id) => g.shipById(id));
  return [
    g.campaign.improvedNow,
    `Turn ${c.state.turn}.`,
    news(g),
    `${title}${sameHex(g.campaign.cursor, c.state.ark) ? ', where the ark is' : ''}. ${text}`,
    ...facts
      .filter(([what]) => quest || what === HEADED || what === ODD || what === SIGNAL)
      .map(([what, that]) => `${what}${what === HEADED ? '' : ':'} ${that.replace(/\.$/, '')}.`),
    ships.length > 0 && `Ships: ${ships.map((s) => s.name).join(', ')}.`,
    atOnce && `${Object.values(atOnceText(atOnce, ships.length)).filter(Boolean).join(', ')}.`,
    whyNot(c, g.campaign.cursor),
  ]
    .filter(Boolean)
    .join(' ');
}

export const unlockedText = ({ campaign: { unlockedNow } }: Game): string =>
  unlockedNow.length
    ? `You unlocked ${unlockedNow.length > 1 ? 'new starts' : 'a new start'} for your next campaigns: ${listed(unlockedNow.map((s) => s.name))}.`
    : '';
/** What came of the last thing the player did. (Once the campaign is over, only what is of use in the next one.) */
export const news = (g: Game): string =>
  [
    !g.campaign.run?.state.over &&
      g.campaign.news &&
      outcomeText(g.campaign.news, (id) => g.shipById(id), g.config.campaign.quests.list),
    !g.campaign.run?.state.over && g.campaign.alarmedNow,
    g.campaign.leaves && 'What is left of your ark will be on your next map. Look for the wreck.',
    unlockedText(g),
  ]
    .filter(Boolean)
    .join(' ');

/** How many docks are free (which the row of docks shows too), or that an ace who waited has the ship just built, in no more lines than that. */
export const buildText = (g: Game, { ark: { docks }, state: { fleet, metal, crew } }: Campaign) => {
  const { boardedNow } = g.campaign,
    boarded = boardedNow && outcomeText(boardedNow, (id) => g.shipById(id), []);
  return `${boarded || (fleet.length >= docks ? 'All docks are taken.' : `${docks - fleet.length} of ${docks} docks are free.`)} You have ${goodsText({ metal, crew }) || 'nothing left'}.`;
};

export const tradeText = (c: Campaign): string => {
  const { captain } = shipTrade(c)!;
  return `Which ship do you give ${captain.name}? It goes with its crew, and you get the ${c.ships.find((s) => s.id === captain.id)!.name}, captain and all.`;
};

export const aceText = (c: Campaign, ship: FleetShip) => {
  const why = ship.perk
    ? `${ship.name} has won ${ship.wins} fights. Pick another perk for it.`
    : `${ship.name} is an ace. Pick a perk that is all its own.`;
  return `${why} ${aceLossText(c)}`;
};

/** What becomes of an ace if the ship is lost. */
function aceLossText(c: Campaign): string {
  const { pods } = c.powers;
  if (pods >= 1) return 'If the ship is lost, it gets home in its pod.';
  return pods ? 'If the ship is lost, it may get home in its pod.' : 'It is lost with the ship, so bring it home.';
}
