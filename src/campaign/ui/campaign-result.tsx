// The result screen of a campaign's fight, and of the whole campaign.

import { useEffect, useLayoutEffect, useRef } from 'react';
import { MapPainter } from './campaign-map.ts';
import { recapFacts } from '../campaign-words.ts';
import { crewLossText, fightHeadline, overHeadline, type QuestResult, trialHeadline, wasWon } from '../fight-words.ts';
import type { FightResult } from '../fight-result.ts';
import { Panel } from '../../ui/kit/ui-kit.tsx';
import type { Game } from '../../app/main.ts';
import { Fleets } from '../../melee/ui/melee-ui.tsx';
import type { Result } from '../../ui/kit/mode-ui.ts';
import { news } from './campaign-news.ts';
import { type MapProps, TakeBack } from './campaign-parts.tsx';

type GameProps = { g: Game };

export function campaignResult(g: Game): Result | null {
  const c = g.campaign.run;
  if (!c) return null;
  const { news } = g.campaign,
    { over } = c.state;
  if (news && 'trial' in news) {
    const passed = news.trial === 'passed';
    return { ...trialHeadline(passed), color: passed ? WON_COLOR : LOST_COLOR };
  }
  if (over) return { ...overHeadline(over), color: over === 'won' ? WON_COLOR : LOST_COLOR };
  const { fightResult } = g.campaign;
  if (!g.world || !fightResult) return null;
  const quest = questResultIn(news);
  return { ...fightHeadline(c, fightResult, quest), color: fightColor(fightResult, quest) };
}

/** What the news of a fight says that it did for a quest. */
function questResultIn(news: Game['campaign']['news']): QuestResult {
  if (!news || 'caught' in news) return undefined;
  if (news.won) return 'won';
  return news.quests?.some((q) => q.how === 'failed') ? 'failed' : undefined;
}

const WON_COLOR = 'var(--color-crew)',
  GOT_AWAY_COLOR = 'var(--color-gold)',
  LOST_COLOR = 'var(--color-muted)';
function fightColor(result: FightResult, quest: QuestResult): string {
  if (wasWon(result, quest)) return WON_COLOR;
  return result.gotAway ? GOT_AWAY_COLOR : LOST_COLOR;
}

/** The whole campaign once it is over, in place of who fought in its final fight: what it came to, beside the map as it was at the end. */
export function Recap({ g }: GameProps) {
  const c = g.campaign.run;
  if (!c?.state.over)
    return <Fleets g={g} homeNotes={g.campaign.crewLosses.map((loss) => loss && crewLossText(loss))} />;
  return (
    <Panel
      color="var(--color-gold)"
      id="campaign-recap"
      className="flex max-w-[calc(94*var(--vw))] items-center gap-5 px-4 py-3 phone:gap-3 phone:px-3 phone:py-1.5 narrow:flex-col"
    >
      <dl className="m-0 grid w-[400px] max-w-full grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-sm phone:w-[270px] phone:gap-x-2.5 phone:gap-y-0 phone:text-2xs">
        {recapFacts(c, g.campaign.fewestBefore).map(([what, is]) => (
          <div key={what} className="contents">
            <dt className="opacity-70">{what}</dt>
            <dd className="m-0">{is}</dd>
          </div>
        ))}
      </dl>
      <FinalMap g={g} c={c} />
    </Panel>
  );
}

function FinalMap({ g, c }: MapProps) {
  const canvas = useRef<HTMLCanvasElement>(null),
    room = useRef<HTMLDivElement>(null),
    painter = useRef<MapPainter>(null);
  useLayoutEffect(() => {
    const p = (painter.current = new MapPainter(canvas.current!)),
      box = room.current!;
    const fit = () => {
      if (box.clientWidth) p.fit({ width: box.clientWidth, height: box.clientHeight }, c.rules.map, 0);
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    return () => {
      watch.disconnect();
      p.stop();
    };
  }, [c]);
  // (Again each time, as a ship's picture may have been drawn since.)
  useEffect(() =>
    painter.current!.show({
      campaign: c,
      cursor: c.state.ark,
      wordless: true,
      game: g.config.game,
      ships: g.config.ships,
      portraits: g.portraits,
    }),
  );
  return (
    <div ref={room} className="h-[220px] w-[400px] flex-none phone:h-[130px] phone:w-[230px]">
      <canvas ref={canvas} id="final-map" role="img" aria-label="The galaxy at the end" className="m-auto block" />
    </div>
  );
}

/** What the fight brought and cost, and the way back into it for an ark that can take it back. */
export const CampaignOver = ({ g }: GameProps) => (
  <>
    <p id="fight-news" className="m-0 max-w-[calc(90*var(--vw))] text-center text-gold empty:hidden">
      {news(g)}
    </p>
    {g.campaign.run?.canTakeBack && <TakeBack g={g} />}
  </>
);
