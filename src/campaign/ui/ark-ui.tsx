// The campaign's ark: its mods, and the improvements to choose from.

import { ONE_PLAYER, modHints, modNow, modText, slotsText } from '../campaign-words.ts';
import {
  canPickMod,
  canRaise,
  freeSlots,
  isForOnePlayer,
  levelOf,
  modChoices,
  type ModAboard,
  modsAboard,
  pairsOf,
  raisingCost,
  refundOf,
  switchedOffBy,
} from '../ark-mods.ts';
import { listed } from '../../maths/util.ts';
import { Icon } from '../../gauntlet/ui/run-parts.tsx';
import { canGraft, type Improvement } from '../../fight-setup/improvements.ts';
import {
  Badge,
  Button,
  Card,
  CardList,
  cx,
  Detail,
  Hint,
  HoldButton,
  KeyButton,
  ListHeading,
} from '../../ui/kit/ui-kit.tsx';
import type { Game } from '../../app/main.ts';
import type { ArkMod } from '../../config/campaign-types.ts';
import type { ShipConfig } from '../../config/types.ts';
import { type MapProps, SMALL, ShipPicture, Improvements } from './campaign-parts.tsx';
import { news } from './campaign-news.ts';
import { canImprove, improvementChoices, improvementsOn, isGrafted, roomLeft } from '../blueprints.ts';

type GameProps = { g: Game };

/** The ark's slots: what there is to pick for them, what is in them, and what goes well together. */
export function ArkList({ g, c }: MapProps) {
  const choices = modChoices(c),
    aboard = modsAboard(c),
    pairs = pairsOf(c),
    said = [g.campaign.improvedNow, news(g)].filter(Boolean).join(' ');
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-xl phone:text-md">The ark's mods</h2>
        <KeyButton id="map-ark-done" g={g} act={g.campaign.putAway}>
          {choices.length ? 'Later' : 'Done'}
        </KeyButton>
      </div>
      <p className="m-0 text-sm opacity-75 phone:text-2xs">{slotsText(c)}</p>
      {said && (
        <p id="mods-said" className="m-0 text-sm text-gold phone:text-2xs">
          {said}
        </p>
      )}
      {choices.length > 0 && <ModChoices g={g} c={c} choices={choices} />}
      <section id="mods" className="flex flex-col gap-1.5">
        <ListHeading>Aboard</ListHeading>
        <CardList className="m-0 flex-none list-none overflow-visible p-0">
          {aboard.map((one) => (
            <ModCard key={one.mod.id} g={g} c={c} one={one} />
          ))}
          {Array.from({ length: freeSlots(c) }, (_, i) => (
            <li
              key={i}
              className="rounded-md border border-dashed border-edge px-2.5 py-2 text-sm opacity-60 phone:py-1 phone:text-2xs"
            >
              Empty slot
            </li>
          ))}
        </CardList>
      </section>
      {pairs.length > 0 && (
        <section id="mod-pairs" className="flex flex-col gap-1">
          <ListHeading>Good together</ListHeading>
          {pairs.map(({ mods, text }) => (
            <Detail key={text}>
              <b className="text-crew">{listed(mods.map((m) => m.name))}:</b> {text}.
            </Detail>
          ))}
        </section>
      )}
    </>
  );
}

/** The mods that the player may pick one of. */
function ModChoices({ g, c, choices }: MapProps & { choices: ArkMod[] }) {
  const full = freeSlots(c) < 1;
  return (
    <section id="mod-choices" className="flex flex-col gap-1.5">
      <ListHeading>Pick one, for nothing</ListHeading>
      <CardList className="m-0 flex-none list-none overflow-visible p-0">
        {choices.map((mod) => (
          <ModChoice key={mod.id} g={g} c={c} mod={mod} />
        ))}
      </CardList>
      {full && choices.some((m) => !levelOf(c, m.id)) && (
        <Hint className="text-sm phone:text-2xs">No slot is free. Take a mod out first, if you want a new one.</Hint>
      )}
      <Button
        id="mod-skip"
        data-for={`offer ${c.state.modOffers?.length}`}
        className="self-start"
        onClick={() => g.campaign.skipMods()}
      >
        None of these, for {c.rules.arkMods.instead} metal
      </Button>
    </section>
  );
}

function ModChoice({ g, c, mod }: MapProps & { mod: ArkMod }) {
  const level = levelOf(c, mod.id),
    { good, bad } = modHints(c, mod),
    may = canPickMod(c, mod.id);
  return (
    <li>
      <Button
        type="button"
        id={`mod-pick-${mod.id}`}
        data-for={`${mod.id} ${c.state.modOffers?.length}`}
        aria-disabled={!may}
        onClick={() => g.campaign.pickMod(mod.id)}
        className="flex w-full items-start gap-2.5 rounded-md border border-line bg-field px-2.5 py-2 text-left hover:border-card-hover aria-disabled:border-dashed phone:py-1"
      >
        <Icon d={mod.icon} className="size-6 flex-none text-gold phone:size-5" />
        <span className="min-w-0">
          <b className="block">
            {mod.name}
            {mod.rare && (
              <>
                {' '}
                <Badge>Rare</Badge>
              </>
            )}
            {level > 0 && <span className="font-normal text-gold"> up to level {level + 1}</span>}
          </b>
          <Detail>{modText(c, mod, level + 1)}</Detail>
          {good.map((text) => (
            <Detail key={text} className="text-crew opacity-100!">
              {text}
            </Detail>
          ))}
          {bad.map((text) => (
            <Detail key={text} className="text-error opacity-100!">
              {text}
            </Detail>
          ))}
        </span>
      </Button>
    </li>
  );
}

/** A mod in its slot: what it does, what it would do a level up, and what that takes. */
function ModCard({ g, c, one: { mod, level } }: MapProps & { one: ModAboard }) {
  const cost = raisingCost(c, mod.id),
    off = switchedOffBy(c, mod),
    back = refundOf(c, mod.id),
    now = off.length ? '' : modNow(c, mod);
  return (
    <Card className="px-2.5! py-1.5!">
      <div className="flex items-center gap-2.5">
        <Icon
          d={mod.icon}
          className={cx(
            'size-6 flex-none phone:size-5',
            off.length || isForOnePlayer(c, mod) ? 'opacity-45' : 'text-gold',
          )}
        />
        <b className="min-w-0 flex-1">{mod.name}</b>
        {mod.rare ? <Badge>Rare</Badge> : <Pips level={level} of={mod.levels.length} />}
      </div>
      <Detail>{modText(c, mod, level)}</Detail>
      {now && <Detail className="text-gold opacity-100!">{now}</Detail>}
      {off.length > 0 && (
        <Detail className="text-error opacity-100!">Switched off by {listed(off.map((m) => m.name))}.</Detail>
      )}
      {isForOnePlayer(c, mod) && <Detail className="text-error opacity-100!">{ONE_PLAYER}</Detail>}
      {cost !== null && (
        <Detail className="mt-1">
          <b>Level {level + 1}:</b> {modText(c, mod, level + 1)}
        </Detail>
      )}
      <div className="mt-1.5 flex items-center justify-between gap-2">
        {/* (Still a button once it is as high as it goes, or the keyboard would lose its place. One with a single level never was.) */}
        {mod.levels.length > 1 && (
          <Button
            id={`mod-raise-${mod.id}`}
            data-for={`level ${level}`}
            aria-disabled={!canRaise(c, mod.id)}
            className="px-2.5 py-1 whitespace-nowrap aria-disabled:opacity-45"
            aria-label={
              cost === null
                ? `${mod.name} is at its highest level`
                : `Raise ${mod.name} to level ${level + 1}, for ${cost} metal`
            }
            onClick={() => g.campaign.raiseMod(mod.id)}
          >
            {cost === null ? 'Highest level' : `Raise: ${cost} metal`}
          </Button>
        )}
        <HoldButton
          g={g}
          action={`take out ${mod.id}`}
          id={`mod-out-${mod.id}`}
          className={cx(SMALL, 'ml-auto')}
          title={back ? `${back} metal comes back` : 'Nothing comes back'}
          aria-label={`Take out ${mod.name} (hold)${back ? `, ${back} metal comes back` : ''}`}
        >
          Take out{back > 0 && ` (+${back})`}
        </HoldButton>
      </div>
    </Card>
  );
}

const Pips = ({ level, of }: { level: number; of: number }) => (
  <span title={`Level ${level} of ${of}`} className="text-xs tracking-widest text-gold">
    <span className="sr-only">
      Level {level} of {of}
    </span>
    <span aria-hidden="true">{Array.from({ length: of }, (_, i) => (i < level ? '●' : '○')).join('')}</span>
  </span>
);

/** The improvements there are to choose from, and the blueprints that can get the one that is picked. */
export function ImproveList({ g, c }: MapProps) {
  const choices = improvementChoices(c),
    picked = choices.find((one) => one.id === g.campaign.improving);
  const ships = c.state.blueprints
    .filter((id) => (!picked?.signature || picked.signature.ship === id) && picked?.graft?.from.id !== id)
    .flatMap((id) => g.shipById(id) ?? [])
    .sort((a, b) => a.score - b.score);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-xl phone:text-md">Improve a blueprint</h2>
        <KeyButton id="map-improve-later" g={g} act={g.campaign.putAway}>
          Later
        </KeyButton>
      </div>
      <p className="m-0 text-sm opacity-75 phone:text-2xs">
        Pick one of these, then the blueprint that gets it. Every ship of that kind has it from then on, those in your
        fleet too.
      </p>
      <CardList className="m-0 flex-none list-none overflow-visible p-0">
        {choices.map((one) => (
          <ImprovementChoice key={one.id} g={g} one={one} picked={one === picked} />
        ))}
      </CardList>
      {picked && (
        <div id="improve-ships">
          <CardList className="m-0 flex-none list-none overflow-visible p-0">
            {ships.map((s) => (
              <ShipToImprove key={s.id} g={g} c={c} s={s} one={picked} />
            ))}
          </CardList>
        </div>
      )}
    </>
  );
}

/** One of them. What is from a ship, a graft or its own, shows that ship. */
function ImprovementChoice({ g, one, picked }: GameProps & { one: Improvement; picked: boolean }) {
  const own = one.graft?.from ?? (one.signature && g.shipById(one.signature.ship)!);
  return (
    <li>
      <Button
        type="button"
        id={`improve-${one.id}`}
        data-tip-ship={one.graft?.from.id}
        aria-pressed={picked}
        onClick={() => g.campaign.showImprovements(one.id)}
        className={cx(
          'flex w-full items-center gap-2.5 rounded-md border bg-field px-2.5 py-2 text-left phone:py-1',
          picked ? 'border-gold' : 'border-line hover:border-card-hover',
        )}
      >
        {own ? (
          <ShipPicture g={g} s={own} className="-mx-1 size-8 phone:size-7" />
        ) : (
          <Icon d={one.icon} className="size-6 text-gold phone:size-5" />
        )}
        <span className="min-w-0">
          <b className="block">
            {one.graft && 'Graft: '}
            {one.name}
            {own && (
              <span className="font-normal text-gold">
                {' '}
                {one.graft ? 'from' : 'for'} the {own.name}
              </span>
            )}
          </b>
          <Detail>{one.description}</Detail>
        </span>
      </Button>
    </li>
  );
}

/** A blueprint that may get the improvement that is picked. */
function ShipToImprove({ g, c, s, one }: MapProps & { s: ShipConfig; one: Improvement }) {
  const may = canImprove(c, s.id, one.id),
    left = roomLeft(c, s.id);
  const placeForIt = () =>
    one.graft ? `In place of ${s.secondary?.name || 'its own special'}` : `Room for ${left} more`;
  const note = may
    ? placeForIt()
    : whyNotImproved(c.ships.find((own) => own.id === s.id)!, one, improvementsOn(c, s.id), left, isGrafted(c, s.id));
  return (
    <Card data-tip-ship={s.id} data-tip-own="" className="flex items-center gap-2 px-2! py-1!">
      <ShipPicture g={g} s={s} className="size-9 phone:size-7" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">
          {s.name} <Improvements c={c} id={s.id} />
        </div>
        <Detail>{note}</Detail>
      </div>
      <span data-no-tip>
        <Button
          disabled={!may}
          className="px-2.5 py-1 disabled:opacity-45"
          aria-label={`Give the ${s.name} ${one.name}`}
          onClick={() => g.campaign.improve(s.id)}
        >
          Give
        </Button>
      </span>
    </Card>
  );
}

/** Why a blueprint can't take an improvement. `grafted`: it has a graft, perhaps one that a tweak hides. */
function whyNotImproved(
  ship: ShipConfig,
  one: Improvement,
  has: readonly Improvement[],
  room: number,
  grafted: boolean,
): string {
  if (room <= 0) return 'No room left';
  if (one.graft && grafted) return 'Has a graft already';
  if (has.filter((i) => i.id === one.id).length >= one.limit) return 'Has it already';
  if (one.room > room) return `Room for ${room}, and it takes ${one.room}`;
  if (!one.graft || !ship.secondary) return "Can't use it";
  return canGraft(ship, has, one)
    ? `Its ${has.find((i) => i.signature)?.name} needs its own special`
    : 'Its battery is too small for that';
}
