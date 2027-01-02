# Models of online play

Two [TLA+](https://lamport.azurewebsites.net/tla/tla.html) models of online
play. `mise run tla` hands them to TLC, the TLA+ model checker, which tries
every order in which things can happen in a small match and checks that
nothing goes wrong in any of them. Unit tests try one order each; this tries
all of them.

Both cover messages that take any time to arrive (each direction keeps its
order, as PeerJS's reliable data channels do; in `HostTicks` the guest's keys and the host's word
on what it played have a channel of their own, which loses some and is made up for by
sending again, so they arrive at any moment beside the others), browsers running at their own
pace, and a guest's world drifting from the host's (floating-point maths can
round differently in another browser). Neither models the game itself: a world
is either the host's or "drifted". Both begin once the browsers are connected:
joining (the joiner's `ask` and the host's answer, `welcome` or `full`) is left out.

## `HostTicks.tla`: playing a match

`HostTicks` in `src/online/host-ticks.ts`, and the host's spectator feed in `src/online/spectators.ts`.
Three browsers (host, guest, one spectator), covering:

- a hidden tab that stops playing but keeps receiving,
- either player pausing or resuming at any moment, or pausing by looking away
  (a page going out of sight asks for the pause at once, then stops playing),
- the guest's screen being ahead of what the host has told it: it may ask to go on after a pause that it only foresees, or to pause again,
- the countdown as the match begins and each time it goes on after a pause, through which the world stands still,
- the host playing on with the keys it has: the guest's may come in time or too late, whatever input delay
  the guest has set and however far its own clock has run, and what it asked for late counts with the next tick,
- the host waiting for a guest who has said nothing for too long,
- the fingerprint check that notices a drift, and the resync that copies the
  host's world over,
- a spectator joining mid-match,
- a guest whose page or connection is lost at any moment, and who comes back: the host
  pauses and starts its ticks afresh from there, and the guest's starts from the world it is sent
  (a host whose page reloads does the same, with the world that it kept),
- a gauntlet's host that plays on with the computer in the place of its only guest, who comes back to a paused match,
- a guest among others (up to four can play): the host never waits for it, leaves it behind where it would otherwise
  have to, and takes it back in without a pause. So it does with one who looks elsewhere. The connection of either may still be there, so what it sent before it was
  sent the world again may come after. The others aren't modelled, as the host deals with each guest apart.

| Property | Meaning |
| --- | --- |
| `InputsAgree` | Every browser plays the same two inputs at every tick, is paused or not after it alike, and has its world move in it or stand still |
| `LeadBound` | The guest is never ahead of the host, nor behind it by much more than the host may play alone (among other guests: than the ticks the host keeps) |
| `RequestsCount` | The last pause or resume the guest asked for is played, however late it came (among other guests: unless it came after so long a silence that nobody expects it any more, or keys that the guest sent before it was left come only once it is back, and take its place) |
| `LeftIsForgotten` | Once the host plays on without a guest, nothing it had scheduled or asked for is played any more, unless it comes only once the guest is back, on the same connection |
| `ReplayComplete` | A resync's replay always finds the inputs it needs |
| `PendingAhead` | A snapshot waiting for its tick is never passed by |
| `ResyncAnswered` | Once a copy asks for the host's world, it is on its way; a copy never waits for one that will not come |
| `NoLostTicks` | Every tick the guest has yet to hear of is still kept by the host to send again |
| no deadlock | Everyone reaches the end of the match (a stuck spectator shows up here) |

## `Match.tla`: how a match ends, and the next begins

`OnlineSession` in `src/online/online.ts` with what it has in files of their own (`match-start.ts`, `online-fight.ts`, `match-under-way.ts`, `same-game.ts`, `guest-seat.ts`, `room-reload.ts` and `hosts-picker.ts` in `src/online/`), its `OnlineGauntlet` (`src/online/online-gauntlet.ts`) and the `MatchFlow` it runs in (`src/match/match-flow.ts`, with `src/match/going-online.ts`), host and guest: readying in the picker and
for a rematch, starting a match, how it ends (including a drift too
late for a resync to fix, or a guest that lacks the host's last ticks), leaving
the result screen, and the host changing its config tweaks in the editor between matches, and either player changing the hazard level in the
picker (a "ready" given at another level counts on neither screen), and a guest who is lost in the middle of a match and comes back to it with
none of what it knew, or a host whose page reloads there, and comes back with the match but nothing it knew of the guest. The same goes for the fights of a gauntlet for two, between which each player settles on something, or
takes it back, and the host says when both have, once for each thing there is to pick (upgrades, and the way on); the host may have the computer fly on for a guest who is gone. How the ticks are played is abstracted to "a copy can only play on while the other
side does". Switching between a duel and a gauntlet works just as
the hazard level does, so the level stands for both, and for all else that is picked about the arena, which goes in one message with it. It leaves out spectators,
leaving (so a guest who never comes back, but from a gauntlet that the computer flies to its end) and pausing, and melees (`src/online/melee.ts`), in which the host alone says who has which seat and what
is played: `unit/src/online/melee.property.test.ts` tries those in random orders.

| Property | Meaning |
| --- | --- |
| `ResultsAgree` | Both screens show the same result for every fight and match |
| `FreshReady` | A match only starts on a "ready" the guest gave after the last match began, under the host's latest config and at the host's hazard level |
| `SameConfig` | Every match starts on both screens under the same config |
| `LevelsAgree` | Once nothing is on its way, both pickers show the same hazard level (and mode) |
| `LatestStands` | The guest's latest change of the hazard level (or mode) is never undone by the host's word on an earlier one |
| `TweaksArrived` | A guest whom the host takes to play by its config has no tweaks still on their way to them |
| `ReadyShown` | Once nothing is on its way, each player is shown as ready or not on the other's screen as on their own |
| `ReadyStarts` | Once nothing is on its way and the host has closed its config editor, a match both players are ready for has started |
| `PicksAgree` | Both screens go on from each fight of a gauntlet with the same picks |
| `NothingOdd` | The guest can always act on the host's word on them |
| no deadlock | Every match reaches its end on both screens (a guest left waiting shows up here) |

## Models

Each `<Module>.<name>.cfg` is one model of `<Module>.tla` to check: its sizes
and the properties above. `node tools/testing/tla.ts Match` checks the models of one
module, `node tools/testing/tla.ts Match.Duel` just one.

- `HostTicks.Players.cfg`: the two players, with keys in time and late, pauses, and a guest that drifts.
- `HostTicks.Spectator.cfg`: a spectator who joins at any moment, falls behind and drifts.
- `HostTicks.Resync.cfg`: a guest that drifts, with the shortest input history: it can play on past the snapshot it asked for.
- `HostTicks.Rejoin.cfg`: a guest that is lost and comes back, with a pause and a spectator watching.
- `HostTicks.Company.cfg`: a guest among others, whom the host plays on with: it falls behind, is left behind or lost, and comes back.
- `HostTicks.Aside.cfg`: a guest among others who looks elsewhere or falls too far behind, and is back on the same connection.
- `HostTicks.Cover.cfg`: a gauntlet for two whose guest is lost and comes back, with the host waiting or the computer flying for it.
- `Match.Duel.cfg`: duel matches and rematches, with the host changing its tweaks once.
- `Match.Levels.cfg`: duel matches and a rematch, with both players changing the hazard level twice in all.
- `Match.Rejoin.cfg`: duel matches and a rematch, with a guest that is lost and comes back, or a host whose page reloads, twice in all, and a change of the hazard level.
- `Match.Gauntlet.cfg`: a gauntlet of two fights with two picks between them, with a guest that is lost and comes back, or a host whose page reloads, and the computer flying for the guest.
- `Match.Tweaks.cfg`: one duel, with the host changing its tweaks three times, back and forth between two configs.

The sizes are small (a few ticks, two matches) so CI checks them all in a minute or two; the
bugs these models find come from orderings, which small models already have.
When you change how these messages are sent, received or acted on, change the
model to match.
