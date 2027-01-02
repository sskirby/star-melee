// The campaign's screens, put together: the map with what is beside it, and what the menu and the result screen ask of the mode. What is on them is in files of their own here:
// campaign-menu.tsx, map-panel.tsx, fleet-ui.tsx, ark-ui.tsx, trade-ui.tsx, campaign-result.tsx, and campaign-fight.tsx for the ark's bar over a fight.
// The rules are in src/campaign/campaign.ts, what the map says in src/campaign/campaign-words.ts, and src/match/modes/campaign.ts runs it.

import { useLayoutEffect, useRef } from 'react';
import { recapFacts, picksText, CAMPAIGN_INTRO } from '../campaign-words.ts';
import { marketOf } from '../market.ts';
import { shipTrade } from '../rival.ts';
import { shipPick } from '../factions.ts';
import type { Game } from '../../app/main.ts';
import type { ModeScreens } from '../../ui/kit/mode-ui.ts';
import { TopBar, GalaxyMap, EndTurn, ProbePanel, HexPanel } from './map-panel.tsx';
import type { MapProps } from './campaign-parts.tsx';
import { BuildList } from './fleet-ui.tsx';
import { ArkList, ImproveList } from './ark-ui.tsx';
import { AcePanel, PickPanel, MarketPanel, TradePanel } from './trade-ui.tsx';
import { CampaignPanel } from './campaign-menu.tsx';
import { keptCampaignNews, campaignNews, unlockedText } from './campaign-news.ts';
import { campaignResult, CampaignOver, Recap } from './campaign-result.tsx';
import { newAce } from '../aces.ts';
import { improvementChoices } from '../blueprints.ts';
import { probesAboard } from '../probes.ts';

type GameProps = { g: Game };

type List = NonNullable<Game['campaign']['list']> | 'improvements' | 'probe';

function CampaignScreen({ g }: GameProps) {
  const c = g.campaign.run,
    panel = usePanel(g);
  if (!c) return null;
  return (
    <div
      id="campaign"
      className="isolate absolute inset-0 flex flex-col before:fixed before:inset-0 before:-z-10 before:bg-space"
    >
      <TopBar g={g} c={c} />
      <div className="flex min-h-0 flex-1 max-[720px]:flex-col phone:flex-row!">
        <GalaxyMap g={g} c={c} />
        <aside
          id="map-side"
          className="flex w-[340px] flex-none flex-col border-line bg-panel shadow-[-1px_0_0_var(--color-line)] max-[720px]:h-1/2 max-[720px]:w-auto max-[720px]:border-t max-[720px]:border-l-0 max-[720px]:shadow-none phone:h-auto! phone:w-[270px]! phone:border-t-0! phone:border-l! phone:shadow-none phone:text-xs"
        >
          <div
            ref={panel}
            id="map-panel"
            className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3 phone:gap-2 phone:px-3 phone:py-2"
          >
            <PanelContent g={g} c={c} />
          </div>
          <EndTurn g={g} c={c} />
        </aside>
      </div>
    </div>
  );
}

/** The buttons of the map's panel that open its lists. */
const OPENERS: Record<List, string> = {
  ships: 'map-build',
  ark: 'map-ark',
  ace: 'map-ace',
  pick: 'map-pick',
  market: 'map-trade',
  rival: 'map-trade-ships',
  improvements: 'map-improve',
  probe: 'map-aim',
};

/**
 * The map's panel starts at its top for another hex or list, and not where the last one was scrolled to. Where the focus goes:
 * a button that opens or closes a list of the panel goes as it does so, and so does one that picks something from it. If it had
 * the focus, that goes to the list's first button, which closes it, or back to the button that opened it. (A mouse gives no
 * button the focus: see leaveButtonsToKeyboard.) Where that one has gone too, and for a button that goes as it is pressed, such as "Move here",
 * "Build ships" is as good: from nowhere, Enter would end the turn, and the next button in line may start a fight.
 * (A probe's panel only gives it back, to who keeps the probe by key: Space is to send it, and a second Enter is not. Not once
 * it is sent, as Space may still be down.)
 */
function usePanel(g: Game) {
  const panel = useRef<HTMLDivElement>(null),
    list = openList(g),
    was = useRef(list),
    forProbe = useRef<number>(null);
  const had = panel.current?.contains(document.activeElement) ? document.activeElement : null; // (before this is drawn)
  const c = g.campaign.run,
    showing = c && `${list} ${g.campaign.cursor.row} ${g.campaign.cursor.col}`,
    ark = c?.state.ark;
  const picks = c && picksText(c);
  const shown = useRef({ showing, ark });
  useLayoutEffect(() => {
    panel.current?.scrollTo(0, 0);
  }, [showing, picks]); // (before the focus moves, which scrolls to where it goes)
  useLayoutEffect(() => {
    const closed = list ? null : was.current;
    was.current = list;
    const elsewhere = shown.current.showing !== showing && shown.current.ark === ark; // (a hole in space or a star in the way takes the ark to another hex than the one it was sent to, and the panel with it)
    shown.current = { showing, ark };
    const gone = !!had && !had.isConnected;
    if (list === 'probe') {
      if (gone) forProbe.current = probesAboard(c!).left;
      return;
    }
    const back =
      !!c &&
      forProbe.current === probesAboard(c).left &&
      document.activeElement === document.body &&
      !document.documentElement.dataset.pointer;
    forProbe.current = null;
    // (Another hex has buttons of its own: whoever goes there by the map's keys goes on with those.)
    if (!(gone || back) || (!list && !closed && elsewhere)) return;
    const to = list
      ? panel.current?.querySelector('button')
      : ((closed && document.getElementById(OPENERS[closed])) ?? document.getElementById(OPENERS.ships));
    to?.focus();
  });
  return panel;
}

/** What is open in the map's panel. Null if it shows a hex. */
function openList({ campaign: { list, improving, probing } }: Game): List | null {
  if (list) return list;
  if (improving !== null) return 'improvements';
  return probing ? 'probe' : null;
}

/** The list that is open in the map's panel, as long as there is something in it, or else the hex under the cursor. */
function PanelContent({ g, c }: MapProps) {
  const { list, improving, probing } = g.campaign;
  if (list === 'ships') return <BuildList g={g} c={c} />;
  if (list === 'ark') return <ArkList g={g} c={c} />;
  if (list === 'ace' && newAce(c)) return <AcePanel g={g} c={c} />;
  if (list === 'pick' && shipPick(c)) return <PickPanel g={g} c={c} />;
  if (list === 'market' && marketOf(c)) return <MarketPanel g={g} c={c} />;
  if (list === 'rival' && shipTrade(c)) return <TradePanel g={g} c={c} />;
  if (improving !== null && improvementChoices(c).length > 0) return <ImproveList g={g} c={c} />;
  return probing ? <ProbePanel g={g} c={c} /> : <HexPanel g={g} c={c} />;
}

/** There is one to go on with (even if not for now). */
const goesOn = ({ campaign: { unfit, kept } }: Game): boolean => unfit || (!!kept && !kept.state.over);

export const CAMPAIGN_SCREENS: ModeScreens = {
  intro: () => CAMPAIGN_INTRO,
  columns: (g) => [<CampaignPanel key="campaign" g={g} />],
  menuNews: (g) => ({ kept: keptCampaignNews(g) }),
  go: (g) => (goesOn(g) ? 'Continue' : 'Set off'),
  notYet: (g) => g.campaign.unfit,
  quit: 'Leave the fight',
  Between: CampaignScreen,
  betweenNews: campaignNews,
  result: campaignResult,
  Score: CampaignOver,
  // (It has no running score.)
  scoreNews: (g) =>
    [
      unlockedText(g),
      g.campaign.run?.state.over &&
        recapFacts(g.campaign.run, g.campaign.fewestBefore)
          .map(([what, is]) => `${what}: ${is}.`)
          .join(' '),
    ]
      .filter(Boolean)
      .join(' '),
  Sides: Recap,
  again: (g) => (g.campaign.run?.state.over ? 'New campaign' : 'To the map'),
  back: () => 'To the menu',
};
