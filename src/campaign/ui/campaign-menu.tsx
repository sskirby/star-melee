// The campaign's side of the menu: the arks to set off with, how hard it is, and the campaign to go on with.

import { useLayoutEffect, useRef } from 'react';
import { difficultyText, fewestTurnsText, progressText, startText } from '../campaign-words.ts';
import { hardestWin, isOpen } from '../campaign-starts.ts';
import { SKILL_NAMES, SKILLS } from '../../config/skill.ts';
import { Badge, Button, cx, HoldButton, ListHeading, Panel, SwitchButton, SwitchRow } from '../../ui/kit/ui-kit.tsx';
import type { Game } from '../../app/main.ts';
import type { CampaignStart } from '../../config/campaign-types.ts';
import { startsOf } from '../../config/campaign-rules.ts';
import { keptCampaignNews, UNFIT } from './campaign-news.ts';
import { ShipPicture, TakeBack } from './campaign-parts.tsx';

type GameProps = { g: Game };

/** In place of the players' columns: the campaign to go on with, or what a new one is like, and the way back into one that was lost with its final fight. */
export function CampaignPanel({ g }: GameProps) {
  const c = g.campaign.kept,
    on = c && !c.state.over;
  return (
    <Panel
      color="var(--color-gold)"
      id="campaign-panel"
      className={cx(
        'flex max-h-full max-w-[calc(96*var(--vw))] flex-col gap-3 self-start overflow-y-auto px-4 py-3.5 phone:mx-auto phone:gap-1.5 phone:px-3 phone:py-2',
        on || g.campaign.unfit ? 'w-[640px]' : 'w-[860px] scroll-pb-40 phone:scroll-pb-30',
      )}
    >
      <h2 className="m-0 text-lg text-gold phone:text-md">
        {on || g.campaign.unfit ? 'Your campaign' : 'A new campaign'}
      </h2>
      <CampaignPanelBody g={g} />
    </Panel>
  );
}
function CampaignPanelBody({ g }: GameProps) {
  const c = g.campaign.kept;
  if (c && !c.state.over)
    return (
      <>
        <p className="m-0">{keptCampaignNews(g)}</p>
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {c.state.fleet.map((f, i) => {
            const s = g.shipById(f.id)!;
            return (
              <li
                key={i}
                data-tip-ship={s.id}
                data-tip-own={i}
                title={f.name ? `${f.name}, ${s.name}` : s.name}
                className="cursor-help rounded-md border border-line bg-field p-1"
              >
                <ShipPicture g={g} s={s} className="block size-14 phone:size-9" />
              </li>
            );
          })}
        </ul>
        <GiveUp g={g} />
      </>
    );
  if (g.campaign.unfit)
    return (
      <>
        <p className="m-0">{UNFIT}</p>
        <GiveUp g={g} />
      </>
    );
  return (
    <>
      {c?.canTakeBack && (
        <p className="m-0 flex flex-wrap items-center gap-x-4 gap-y-1 phone:text-xs">
          The ark was lost, but its time core still works.{' '}
          <TakeBack g={g} className="phone:px-2.5 phone:py-1 phone:text-xs" />
        </p>
      )}
      <Starts g={g} />
    </>
  );
}

const GiveUp = ({ g }: GameProps) => (
  <div>
    <HoldButton g={g} action="newCampaign" id="btn-new-campaign">
      Give it up
    </HoldButton>
  </div>
);

/** The ways to set off, to pick one of. Those that are locked show only the outlines of their ships, and what to do to unlock them. */
function Starts({ g }: GameProps) {
  const {
      campaign: { from, record },
      config: { campaign: rules },
    } = g,
    all = startsOf(rules),
    backed = all.filter((s) => s.patron),
    shown = useRef(from.id);
  // What is said about the one just picked may be longer, and would then cover the bottom of its card.
  useLayoutEffect(() => {
    if (shown.current !== from.id) document.getElementById(`start-${from.id}`)?.scrollIntoView({ block: 'nearest' });
    shown.current = from.id;
  }, [from.id]);
  return (
    <>
      {/* (On a phone there is no room for both this and the way back into the last one.) */}
      <p className={cx('m-0 phone:text-xs', g.campaign.kept?.canTakeBack && 'phone:[display:none]')}>
        Every campaign has a new map, takes an hour or so, and is saved after every step.{' '}
        {all.some((s) => !isOpen(record, s)) && 'What you do in it unlocks other ways to set off.'}
      </p>
      <ul
        id="campaign-starts"
        aria-label="How to set off"
        className="m-0 grid list-none grid-cols-4 gap-2 p-0 narrow:grid-cols-2 phone:gap-1.5"
      >
        {all
          .filter((s) => !s.patron)
          .map((s) => (
            <StartCard key={s.id} g={g} s={s} />
          ))}
      </ul>
      {backed.length > 0 && (
        <>
          <ListHeading>With a faction behind you</ListHeading>
          <ul
            id="campaign-patrons"
            aria-label="With a faction behind you"
            className="m-0 grid list-none grid-cols-5 gap-2 p-0 max-[820px]:grid-cols-3 phone:grid-cols-5 narrow:grid-cols-2 phone:gap-1.5"
          >
            {backed.map((s) => (
              <StartCard key={s.id} g={g} s={s} />
            ))}
          </ul>
        </>
      )}
      <PickedStart g={g} />
    </>
  );
}

/** One way to set off, with what unlocks it, or did. */
function StartCard({ g, s }: GameProps & { s: CampaignStart }) {
  const {
      campaign: { from, record, freshStarts },
      config: { campaign: rules },
    } = g,
    open = isOpen(record, s),
    progress = open ? '' : progressText(rules, record, s),
    picked = s.id === from.id,
    won = hardestWin(record, s.id);
  return (
    <li className="flex">
      <Button
        id={`start-${s.id}`}
        aria-pressed={open ? picked : undefined}
        disabled={!open}
        onClick={() => g.campaign.pickStart(s.id)}
        className={cx(
          'flex w-full flex-col items-center gap-1 rounded-md border bg-field px-1.5 py-2 text-center disabled:opacity-100 phone:gap-0.5 phone:py-1',
          picked ? 'border-gold' : 'border-line enabled:hover:border-card-hover',
        )}
      >
        <span className="flex h-12 items-center justify-center phone:h-8">
          {s.ships.slice(0, 4).map((id, i) => {
            const ship = g.shipById(id);
            return (
              ship && (
                <ShipPicture
                  key={i}
                  g={g}
                  s={ship}
                  className={cx('block size-12 phone:size-8', !open && '[filter:brightness(0)_invert(0.28)]')}
                />
              )
            );
          })}
        </span>
        <span className={cx('font-bold', picked && 'text-gold')}>
          {s.name}
          {freshStarts.includes(s.id) && (
            <>
              {' '}
              <Badge>New</Badge>
            </>
          )}
        </span>
        {/* (A phone has no room for the mark as well as for what unlocked it.) */}
        {s.unlock && (
          <span className={cx('text-xs leading-tight opacity-75', won && 'phone:[display:none]')}>
            {open ? (
              <>
                <span aria-hidden="true" className="text-energy">
                  ✓{' '}
                </span>
                <span className="sr-only">Unlocked. </span>
              </>
            ) : (
              <span className="sr-only">Locked. </span>
            )}
            {s.unlock.text}
          </span>
        )}
        {won && <Badge className="whitespace-nowrap text-energy">Won on {SKILL_NAMES[won]}</Badge>}
        {progress && <span className="text-xs leading-tight text-energy">{progress}</span>}
      </Button>
    </li>
  );
}

/** What is picked, and how hard it is to be. In view all the time, also while the list above it scrolls under it. */
function PickedStart({ g }: GameProps) {
  const { from } = g.campaign,
    { campaign: rules, ships } = g.config;
  return (
    <div
      id="campaign-start"
      className="sticky -bottom-3.5 flex items-center gap-4 rounded-md border border-line bg-panel px-3 py-2.5 phone:-bottom-2 phone:gap-2.5 phone:py-1.5"
    >
      <StartShips g={g} className="phone:[display:none] max-[900px]:[display:none]" size="block size-16" />
      <div className="flex min-w-0 flex-1 flex-col gap-1 phone:gap-0 phone:text-xs">
        <span className="flex items-center gap-2">
          <b className="text-gold">{from.name}</b>
          {/* (A phone or a small window has no room for them on the left.) */}
          <StartShips g={g} className="-my-1 [display:none] phone:block max-[900px]:block" size="block size-6" />
        </span>
        <span>{from.description}</span>
        <span className="opacity-75">{startText(rules, ships, from)}</span>
      </div>
      <DifficultySwitch g={g} />
    </div>
  );
}

/** The first ships of the start that is picked. */
const StartShips = ({ g, className, size }: GameProps & { className: string; size: string }) =>
  g.campaign.from.ships.slice(0, 4).map((id, i) => {
    const ship = g.shipById(id);
    return (
      ship && (
        <span key={i} data-tip-ship={id} className={cx('flex-none cursor-help', className)}>
          <ShipPicture g={g} s={ship} className={size} />
        </span>
      )
    );
  });

function DifficultySwitch({ g }: GameProps) {
  const { from, record, difficulty } = g.campaign,
    { campaign: rules } = g.config;
  return (
    <div
      id="campaign-difficulty"
      className="flex w-50 flex-none flex-col gap-1 self-start text-center phone:w-auto phone:gap-0.5"
    >
      <SwitchRow label="Difficulty" className="flex-col gap-1! phone:[&>span]:[display:none]">
        {SKILLS.map((skill) => (
          <SwitchButton
            key={skill}
            className="px-2.5 phone:px-1.5"
            pressed={skill === difficulty}
            onClick={() => g.campaign.pickDifficulty(skill)}
          >
            {SKILL_NAMES[skill]}
          </SwitchButton>
        ))}
      </SwitchRow>
      {/* (Always as high, so that the buttons stay where they are.) */}
      <span className="min-h-[2lh] text-xs opacity-75 phone:min-h-[1lh] phone:text-2xs">
        <span className="phone:[display:none]">{difficultyText(rules, difficulty)} </span>
        {fewestTurnsText(record, from.id, difficulty)}
      </span>
    </div>
  );
}
