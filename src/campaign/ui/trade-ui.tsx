// Dealing with the factions on the campaign's map: the market, trading ships with a rival, those that a faction shares, how far each trusts you; and a new ace's perks.

import type { ReactNode } from 'react';
import { goodsText, nextShipText, pickText, trustText, lotText, marketText, newGoodsText } from '../campaign-words.ts';

import { buy, canBuy, canPay, isOfUse, marketOf, onTheTable, swapGoods, swapPlans, type Lot } from '../market.ts';
import { factionCard, knownFactions, shipPick } from '../factions.ts';
import { listed } from '../../maths/util.ts';
import { Icon } from '../../gauntlet/ui/run-parts.tsx';
import { Button, Card, CardList, cx, Detail, KeyButton, ListHeading } from '../../ui/kit/ui-kit.tsx';
import type { Campaign } from '../campaign.ts';
import type { CampaignMarket } from '../../config/campaign-types.ts';
import { type MapProps, ShipPicture, SMALL, Improvements, dockName } from './campaign-parts.tsx';
import { news, tradeText, aceText } from './campaign-news.ts';
import { newAce } from '../aces.ts';
import { builtAs, costOf, perksOfAce } from '../fleet.ts';
import { SIZES } from '../../config/campaign-rules.ts';

/** On the button of something that the ark has found elsewhere since. */
const HAVE_IT = 'You have it';

/** The smugglers' market: today's deal, swaps, and the shop. What is sold stays in its place, so that nothing moves under the finger. */
export function MarketPanel({ g, c }: MapProps) {
  const {
      place,
      rules: { swaps },
      stalls: { deal, shop, next, table },
    } = marketOf(c)!,
    open = onTheTable(c),
    said = news(g);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-xl phone:text-md">{place.name}</h2>
        <KeyButton id="map-market-done" g={g} act={g.campaign.putAway}>
          Done
        </KeyButton>
      </div>
      <p className="m-0 text-sm opacity-75 phone:text-2xs">{marketText(c)}</p>
      {/* (Room for two lines whether it says something or not, for the same reason.) */}
      <p id="market-said" className="m-0 min-h-[2.8em] text-sm text-gold phone:text-2xs">
        {said || (deal && "One deal a turn, friend. This is today's.")}
      </p>
      {deal && (
        <>
          <ListHeading>Today's deal</ListHeading>
          <Wares>
            <LotCard g={g} c={c} lot={deal} id="deal" />
          </Wares>
        </>
      )}
      {swaps.length > 0 && (
        <>
          <ListHeading>Swap</ListHeading>
          <Wares>
            {swaps.map((swap, i) => (
              <SwapCard key={i} g={g} c={c} swap={swap} i={i} />
            ))}
          </Wares>
        </>
      )}
      {table.length > 0 && (
        <>
          <ListHeading>Blueprints for one of yours, {newGoodsText(c, next)}</ListHeading>
          <Wares>
            {table.map(({ ship: id, swapped }) => (
              <PlansCard key={id} g={g} c={c} id={id} gone={goneWord(swapped && 'Swapped', open.includes(id))} />
            ))}
          </Wares>
        </>
      )}
      {shop.length > 0 && (
        <>
          <ListHeading>For sale, {newGoodsText(c, next)}</ListHeading>
          <Wares>
            {shop.map((lot, i) => (
              <LotCard key={i} g={g} c={c} lot={lot} id={`buy-${i}`} />
            ))}
          </Wares>
        </>
      )}
    </>
  );
}

const Wares = ({ children }: { children: ReactNode }) => (
  <CardList className="m-0 flex-none list-none overflow-visible p-0">{children}</CardList>
);

/** What the button of a thing says once it is not to be had any more: that it was `taken`, in a word, or is of no use to the ark now. '' if it is to be had. */
const goneWord = (taken: string | false | undefined, isOpen: boolean): string => taken || (isOpen ? '' : HAVE_IT);

/** Today's deal, or something for sale. */
function LotCard({ g, c, lot, id }: MapProps & { lot: Lot; id: string }) {
  const { name, detail } = lotText(c, lot),
    { blueprint } = lot.gives,
    ship = blueprint && g.shipById(blueprint),
    deals = id === 'deal',
    price = goodsText(lot.takes) || 'Free',
    about = deals ? [detail, `for ${price}`].filter(Boolean).join(', ') : detail,
    gone = goneWord(lot.sold && 'Sold', isOfUse(c, lot));
  return (
    <Card data-tip-ship={blueprint} className={cx('flex items-center gap-2 px-2! py-1!', deals && 'border-gold!')}>
      {ship && <ShipPicture g={g} s={ship} className="size-11 flex-none phone:size-8" />}
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{name}</div>
        {about && <Detail>{about}</Detail>}
      </div>
      <span data-no-tip>
        <Button
          id={`market-${id}`}
          aria-disabled={!canBuy(c, lot)}
          className="px-2.5 py-1 aria-disabled:opacity-45"
          aria-label={gone ? `${name}: ${gone}` : `${name}, for ${price}`}
          onClick={() => {
            if (canBuy(c, lot)) g.campaign.trade((x) => buy(x, lot));
          }}
        >
          {gone || (deals ? 'Take it' : price)}
        </Button>
      </span>
    </Card>
  );
}

/** Goods for other goods: the swap with this number. */
const SwapCard = ({
  g,
  c,
  swap: { takes, gives },
  i,
}: MapProps & { swap: CampaignMarket['swaps'][number]; i: number }) => (
  <Card className="flex items-center gap-2 px-2! py-1!">
    <div className="min-w-0 flex-1">
      <span className="font-semibold">{goodsText(gives)}</span>{' '}
      <span className="text-sm opacity-75 phone:text-2xs">for {goodsText(takes)}</span>
    </div>
    <Button
      id={`market-swap-${i}`}
      aria-disabled={!canPay(c, takes)}
      className="px-2.5 py-1 aria-disabled:opacity-45"
      aria-label={`Swap ${goodsText(takes)} for ${goodsText(gives)}`}
      onClick={() => {
        if (canPay(c, takes)) g.campaign.trade((x) => swapGoods(x, i));
      }}
    >
      Swap
    </Button>
  </Card>
);

/** A blueprint to be had for one of the player's, and once it is picked, those to give. */
function PlansCard({ g, c, id, gone }: MapProps & { id: string; gone: string }) {
  const s = g.shipById(id)!,
    picked = id === g.campaign.wanted,
    offer = picked ? `Keep mine, and not the ${s.name}` : `Swap a blueprint for the ${s.name}`,
    label = gone ? `${s.name}: ${gone}` : offer;
  return (
    <Card data-tip-ship={id} className={cx('px-2! py-1!', picked && 'border-gold!')}>
      <div className="flex items-center gap-2">
        <ShipPicture g={g} s={s} className="size-11 flex-none phone:size-8" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{s.name}</div>
          <Detail>for a blueprint you can spare</Detail>
        </div>
        <span data-no-tip>
          <Button
            id={`market-plans-${id}`}
            aria-expanded={gone ? undefined : picked}
            aria-disabled={!!gone}
            className="px-2.5 py-1 aria-disabled:opacity-45"
            aria-label={label}
            onClick={() => {
              if (!gone) g.campaign.wantPlans(picked ? null : id);
            }}
          >
            {gone || (picked ? 'Keep mine' : 'Swap')}
          </Button>
        </span>
      </div>
      {picked && <PlansToGive g={g} c={c} wanted={id} />}
    </Card>
  );
}

/** The player's own blueprints, to give one of for the one they want. */
function PlansToGive({ g, c, wanted }: MapProps & { wanted: string }) {
  const mine = c.state.blueprints.flatMap((id) => g.shipById(id) ?? []).sort((a, b) => a.score - b.score);
  return (
    <div data-no-tip className="mt-1.5 flex flex-col gap-1.5">
      <Detail>Which one do you give? You can't build it any more, but the ships you have stay.</Detail>
      <div className="flex flex-wrap gap-1.5">
        {mine.map((m) => (
          <Button
            key={m.id}
            id={`market-give-${m.id}`}
            className={SMALL}
            onClick={() => {
              g.campaign.trade((x) => {
                document.getElementById(`market-plans-${wanted}`)?.focus(); /* (its own button goes) */
                return swapPlans(x, wanted, m.id);
              });
            }}
          >
            {m.name} <Improvements c={c} id={m.id} />
          </Button>
        ))}
      </div>
    </div>
  );
}

/** The player picks a ship of the fleet to give a rival captain for theirs. */
export function TradePanel({ g, c }: MapProps) {
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-xl phone:text-md">Trade ships</h2>
        <KeyButton id="map-trade-off" g={g} act={g.campaign.putAway}>
          Keep mine
        </KeyButton>
      </div>
      <p className="m-0">{tradeText(c)}</p>
      <CardList className="m-0 flex-none list-none overflow-visible p-0">
        {c.state.fleet.map((f, i) => {
          const s = builtAs(c, f),
            perks = perksOfAce(c, f);
          return (
            <Card key={i} data-tip-ship={f.id} data-tip-own={i} className="flex items-center gap-2 px-2! py-1!">
              <ShipPicture g={g} s={g.shipById(f.id)!} className="size-11 flex-none phone:size-8" />
              <div className="min-w-0 flex-1">
                <div className="font-semibold">
                  {f.name && (
                    <span className="text-gold" title="An ace">
                      ★{' '}
                    </span>
                  )}
                  {s.name} <Improvements c={c} id={f.id} own={perks} />
                </div>
                <Detail>
                  {f.crew} of {s.crew} crew
                </Detail>
              </div>
              <span data-no-tip>
                <Button
                  id={`trade-ship-${i}`}
                  className="px-2.5 py-1"
                  aria-label={`Give the ${dockName(c, f)}`}
                  onClick={() => g.campaign.tradeShip(f)}
                >
                  Give
                </Button>
              </span>
            </Card>
          );
        })}
      </CardList>
    </>
  );
}

/** A ship has won enough fights: which perk does it get? */
export function AcePanel({ g, c }: MapProps) {
  const { ship, perks } = newAce(c)!;
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-xl phone:text-md">★ {ship.name}</h2>
        <KeyButton id="map-ace-later" g={g} act={g.campaign.putAway}>
          Later
        </KeyButton>
      </div>
      <div className="flex items-center gap-2.5">
        <ShipPicture g={g} s={g.shipById(ship.id)!} className="size-14 flex-none phone:size-10" />
        <p className="m-0 text-sm opacity-75 phone:text-2xs">
          Your {g.shipById(ship.id)!.name}. {aceText(c, ship)}
        </p>
      </div>
      <CardList className="m-0 flex-none list-none overflow-visible p-0">
        {perks.map((one) => (
          <li key={one.id}>
            <Button
              type="button"
              id={`perk-${one.id}`}
              data-for={ship.name}
              onClick={() => g.campaign.choosePerk(one.id)}
              className="flex w-full items-center gap-2.5 rounded-md border border-line bg-field px-2.5 py-2 text-left hover:border-card-hover phone:py-1"
            >
              <Icon d={one.icon} className="size-6 text-gold phone:size-5" />
              <span className="min-w-0">
                <b className="block">{one.name}</b>
                <Detail>{one.description}</Detail>
              </span>
            </Button>
          </li>
        ))}
      </CardList>
    </>
  );
}

/** The player chooses which ship a faction shares. */
export function PickPanel({ g, c }: MapProps) {
  const pick = shipPick(c)!,
    { faction, ships } = pick,
    said = news(g);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-xl phone:text-md" style={{ color: faction.color }}>
          {faction.name}
        </h2>
        <KeyButton id="map-pick-later" g={g} act={g.campaign.putAway}>
          Later
        </KeyButton>
      </div>
      {said && <p className="m-0 text-gold">{said}</p>}
      <p className="m-0 text-sm opacity-75 phone:text-2xs">{pickText(pick)}</p>
      <CardList className="m-0 flex-none list-none overflow-visible p-0">
        {ships.map((s) => (
          <li key={s.id}>
            <Button
              type="button"
              id={`pick-${s.id}`}
              data-tip-ship={s.id}
              onClick={() => g.campaign.pickShip(s.id)}
              className="flex w-full items-center gap-2.5 rounded-md border border-line bg-field px-2.5 py-2 text-left hover:border-card-hover phone:py-1"
            >
              <ShipPicture g={g} s={s} className="size-14 flex-none phone:size-10" />
              <span className="min-w-0">
                <b className="block">{s.name}</b>
                <Detail>
                  {listed([s.primary, s.secondary].flatMap((ab) => ab?.name ?? []))}. Building one takes{' '}
                  {costOf(c, s.id).metal} metal and {costOf(c, s.id).crew} crew.
                </Detail>
              </span>
            </Button>
          </li>
        ))}
      </CardList>
    </>
  );
}

/** The factions whose space the ark has come upon: how far they trust it, and what for. */
export function TrustList({ c }: { c: Campaign }) {
  const known = knownFactions(c);
  if (!known.length) return null;
  return (
    <section id="trust" className="flex flex-col gap-1.5">
      <ListHeading>Who trusts you</ListHeading>
      {known.map((f) => {
        const { name, color, description } = factionCard(c, f.id);
        return (
          <div
            key={f.id}
            title={description}
            className="rounded-md border border-line bg-field px-2.5 py-1.5 phone:py-1"
          >
            <span className="flex items-baseline justify-between gap-2">
              <b style={{ color }}>{name}</b>
              <span className="text-xs whitespace-nowrap phone:text-2xs">
                <span aria-hidden="true" className="tracking-widest" style={{ color }}>
                  {SIZES.map((_, i) => (i < f.step ? '●' : '○')).join('')}
                </span>{' '}
                Trust {f.trust}
              </span>
            </span>
            <Detail>{nextShipText(c, f)}</Detail>
          </div>
        );
      })}
      <Detail>{trustText(c)}</Detail>
    </section>
  );
}
