------------------------------- MODULE Match -------------------------------
(***************************************************************************)
(* How an online match ends, and how the next one starts: the session      *)
(* around the lockstep, in src/online.ts. Run it with `mise run tla`.      *)
(*                                                                         *)
(* Host H and guest G talk over two FIFO queues. Each browser runs its own *)
(* copy of each duel; the lockstep itself (tla/Lockstep.tla) is abstracted *)
(* to what matters here: a copy's world ends with the winner fixed for     *)
(* that duel (`fate`), unless the guest's copy has drifted, in which case  *)
(* it may end with any result, or not at all. A copy can only play on      *)
(* while the other side does: once the host stops, the guest reaches its   *)
(* world's end only if it falls within the ticks the host played           *)
(* (`grace`), which identical worlds always do; and the host plays on      *)
(* without the guest for a second at most.                                 *)
(*                                                                         *)
(* Covered: picking and readying (toggles in the menu, Rematch), starting  *)
(* a match, drift and resync, how a duel or match ends (the host's word),  *)
(* team battles' duel results and the Next handshake between duels, and   *)
(* the host changing its config tweaks in the editor between matches: no   *)
(* match starts while it edits or while what it saved loads (it may close  *)
(* the editor meanwhile, and the save may fail), the guest loads the       *)
(* tweaks (taking time; only the latest counts) and says hello with the    *)
(* config it now has, the host starts only once that is its own, and a     *)
(* start names its config, so a guest still loading waits for it. Also     *)
(* either player changing the hazard level in the picker: it unreadies     *)
(* both, a "ready" given at another level is not taken, the host says the  *)
(* level back after taking the guest's, the guest numbers its changes and   *)
(* ignores a level the host named before it had the latest (so changes     *)
(* that cross settle on one), and a start names its level. Switching between duel and team      *)
(* battle goes by the same messages in the same way, so the level stands   *)
(* for both here.                                                          *)
(* And a guest whose page reloads, or whose connection is lost, in the     *)
(* middle of a match (Drop): it forgets everything, the host's match       *)
(* stands still once the host notices (Hold), and the guest, back in its   *)
(* seat (Return), says hello as on its first visit, gets the host's tweaks *)
(* if it needs them, and then the match as it stands.                      *)
(* With Run, the duels are the fights of a gauntlet for two: between them  *)
(* each player settles on something, or takes that back, and the host says *)
(* when both have ("fight"). The host may have the computer fly on for a   *)
(* guest who is gone (CarryOn), who gets its ship back when it returns.    *)
(* Left out: spectators, leaving (so a guest lost for good, but from a     *)
(* gauntlet that the computer flies to its end) and pausing.               *)
(***************************************************************************)
EXTENDS Integers, Sequences, TLC

CONSTANTS
  Team,        \* a team battle (TRUE) or a duel
  Run,         \* ...or a gauntlet for two, which goes on over several fights like a team battle (so Team is TRUE too)
  Duels,       \* duels in a team battle
  Picks,       \* gauntlets: how many times there is something to pick between two fights: upgrades, and then the way on
  MaxMatches,  \* matches in the model (the first, then rematches)
  MaxToggles,  \* ready toggles in the picker, in all
  MaxDrift,    \* times the guest's world may drift, in all
  MaxTweaks,   \* times the host saves new tweaks, in all
  MaxDrops,    \* times the guest is lost in a match and comes back, in all
  MaxLevels    \* times a player changes the hazard level, in all

H == 0
G == 1
Ps == {H, G}
Other(p) == 1 - p
Winners == {"p1", "p2", "both"}
None == "none"
NoCfg == -1                                   \* acked, loading: none
NoStart == [type |-> "none", m |-> 0, cfg |-> NoCfg, lvl |-> 0]   \* waiting: none
Rounds == (1 .. MaxMatches) \X (0 .. (IF Team THEN Duels - 1 ELSE 0))
Out(p) == IF p = H THEN "HG" ELSE "GH"
In(p) == IF p = H THEN "GH" ELSE "HG"

VARIABLES st, m, k, ready, seen, nextMe, nextThem, wover, drift, drifts,
          fate, result, grace, toggles, chan, stale,
          hcfg,    \* the host's config: 0 or 1
          gcfg,    \* the config the guest plays with
          acked,   \* the config the guest last said it has (its hello), as the host knows it
          tweaks,  \* times the host saved tweaks
          mixed,   \* a match began on the guest's screen under another config than the host's
          editing, \* the host has the config editor open
          saving,  \* the host's saved tweaks are being checked and loaded
          opens,   \* times the host opened it
          loading, \* guest: the latest tweaks it is loading
          waiting, \* guest: a start that came while its tweaks were loading
          lvl,     \* each player's hazard level: 0 or 1
          levels,  \* times a player changed it
          nth,     \* the guest's changes of it: how many it made, and the latest the host has taken
          undone,  \* the guest's latest level was replaced by one the host named before it knew of it
          held,    \* guest: the host's word on how a duel match ended, while it lacks the host's last ticks
          link,    \* "up", "down" (the guest is gone, unnoticed), "kept" (its seat is, by the host) or "back" (in its seat, but without the match)
          drops,   \* times the guest was lost
          pk,      \* gauntlets: what both have settled on between two fights, as each screen has it: 1 or 2, or 0 for nothing yet
          tk,      \* ...and what both took after each fight, one pick after the other
          cover,   \* host: the computer flies for the guest
          odd      \* a "choose" or "fight" came to a guest that could do nothing with it

cfgVars == <<hcfg, gcfg, acked, tweaks, mixed, editing, saving, opens, loading, waiting>>
lvlVars == <<lvl, levels, nth, undone>>
runVars == <<pk, tk, cover, odd>>
vars == <<st, m, k, ready, seen, nextMe, nextThem, wover, drift, drifts,
          fate, result, grace, toggles, chan, stale, cfgVars, lvlVars, held, link, drops, runVars>>

Init ==
  /\ st = [p \in Ps |-> "menu"]
  /\ m = [p \in Ps |-> 0]
  /\ k = [p \in Ps |-> 0]
  /\ ready = [p \in Ps |-> FALSE]
  /\ seen = [p \in Ps |-> [r |-> FALSE, round |-> 0, cfg |-> 0, lvl |-> 0]]
  /\ nextMe = [p \in Ps |-> FALSE]
  /\ nextThem = [p \in Ps |-> FALSE]
  /\ wover = [p \in Ps |-> FALSE]
  /\ drift = FALSE
  /\ drifts = 0
  /\ fate \in [Rounds -> Winners]
  /\ result = [p \in Ps |-> [r \in Rounds |-> None]]
  /\ grace = [p \in Ps |-> FALSE]
  /\ toggles = 0
  /\ chan = [c \in {"HG", "GH"} |-> <<>>]
  /\ stale = FALSE
  /\ hcfg = 0 /\ gcfg = 0 /\ acked = 0 /\ tweaks = 0 /\ mixed = FALSE
  /\ editing = FALSE /\ saving = FALSE /\ opens = 0 /\ loading = NoCfg /\ waiting = NoStart
  /\ lvl = [p \in Ps |-> 0] /\ levels = 0 /\ nth = [p \in Ps |-> 0] /\ undone = FALSE
  /\ held = None
  /\ link = "up" /\ drops = 0
  /\ pk = [p \in Ps |-> <<0, 0>>] /\ tk = [p \in Ps |-> [r \in Rounds |-> <<>>]] /\ cover = FALSE /\ odd = FALSE

Running(p) == st[p] = "playing"
SameDuel == m[H] = m[G] /\ k[H] = k[G]
LastDuel(p) == ~Team \/ k[p] = Duels - 1
Round(p) == <<m[p], k[p]>>
(* Gauntlets: how many times both have picked something in this run, which every message on it says (OnlineSession.taken). *)
Taken(p) == k[p] * Picks + Len(tk[p][Round(p)])
Push(c, p, msg) == [c EXCEPT ![Out(p)] = Append(@, msg)]
(* The host says nothing to a guest who is gone, or back but without the match (OnlineSession.tellOther). *)
Tell(c, p, msg) == IF p = H /\ link \in {"kept", "back"} THEN c ELSE Push(c, p, msg)

(* Host, OnlineSession.maybeStart: with both players ready, and the guest on our config, start the
   next match on both screens. `c` is the queues as they stand; `sn` is the guest's pick as the host
   last took it (`cfg` and `lvl` are ghosts: the config and level the guest had when it sent it);
   `busy`: something the host saved is still loading. *)
HostMaybe(rdy, sn, c, busy) ==
  IF rdy /\ sn.r /\ acked = hcfg /\ ~editing /\ ~busy /\ m[H] < MaxMatches
  THEN /\ st' = [st EXCEPT ![H] = "playing"]
       /\ m' = [m EXCEPT ![H] = @ + 1]
       /\ k' = [k EXCEPT ![H] = 0]
       /\ ready' = [ready EXCEPT ![H] = FALSE]
       /\ seen' = [seen EXCEPT ![H] = [sn EXCEPT !.r = FALSE]]
       /\ wover' = [wover EXCEPT ![H] = FALSE]
       /\ nextMe' = [nextMe EXCEPT ![H] = FALSE]
       /\ nextThem' = [nextThem EXCEPT ![H] = FALSE]
       /\ grace' = [grace EXCEPT ![H] = FALSE]
       /\ stale' = (stale \/ sn.round # m[H] \/ sn.cfg # hcfg \/ sn.lvl # lvl[H])
       /\ chan' = Push(c, H, [type |-> "start", m |-> m[H] + 1, cfg |-> hcfg, lvl |-> lvl[H]])
  ELSE /\ ready' = [ready EXCEPT ![H] = rdy]
       /\ seen' = [seen EXCEPT ![H] = sn]
       /\ chan' = c
       /\ UNCHANGED <<st, m, k, wover, nextMe, nextThem, grace, stale>>

(* A player says ready or not: in the menu (a second press takes it back), or Rematch on the result screen (setReady). *)
SetReady(p, r) ==
  LET c == Push(chan, p, [type |-> "pick", ready |-> r, round |-> m[p], cfg |-> IF p = H THEN hcfg ELSE gcfg, lvl |-> lvl[p]]) IN
  IF p = H THEN HostMaybe(r, seen[H], c, saving) /\ UNCHANGED <<drift>>
  ELSE /\ ready' = [ready EXCEPT ![G] = r]
       /\ chan' = c
       /\ UNCHANGED <<st, m, k, seen, nextMe, nextThem, wover, grace, stale, drift>>

Toggle(p) ==
  /\ st[p] = "menu" /\ toggles < MaxToggles
  /\ toggles' = toggles + 1
  /\ SetReady(p, ~ready[p])
  /\ UNCHANGED <<drifts, fate, result, cfgVars>>

Rematch(p) ==
  /\ st[p] = "over" /\ ~ready[p] /\ m[p] < MaxMatches
  /\ SetReady(p, TRUE)
  /\ UNCHANGED <<toggles, drifts, fate, result, cfgVars>>

(* The guest's world drifts from the host's; a resync fixes it, but only while the host still steps. *)
Drift ==
  /\ Running(G) /\ ~drift /\ drifts < MaxDrift /\ ~wover[G]
  /\ drift' = TRUE /\ drifts' = drifts + 1
  /\ UNCHANGED <<st, m, k, ready, seen, nextMe, nextThem, wover, fate, result, grace, toggles, chan, stale, cfgVars>>

Resync ==
  /\ drift /\ Running(G) /\ Running(H) /\ SameDuel /\ ~wover[G]
  /\ drift' = FALSE
  /\ UNCHANGED <<st, m, k, ready, seen, nextMe, nextThem, wover, drifts, fate, result, grace, toggles, chan, stale, cfgVars>>

(* p stops stepping this duel. The other side gets only as far as the ticks p played (or a moment
   further, if p is the guest): with identical worlds that is exactly where its world ends too; a drifted guest's world
   may or may not end in time. *)
Stopping(p) ==
  grace' \in { [grace EXCEPT ![Other(p)] = b] : b \in IF drift THEN BOOLEAN ELSE {TRUE} }

(* p's own world reaches its end: while the other still steps the same duel, or within what it has. *)
WorldEnd(p) ==
  /\ UNCHANGED cfgVars
  /\ Running(p) /\ ~wover[p]
  /\ (Running(Other(p)) /\ SameDuel) \/ grace[p] \/ (p = H /\ cover)
  /\ \E w \in (IF p = G /\ drift THEN Winners ELSE {fate[Round(p)]}) :
       IF p = G THEN
         \* The guest waits for the host's word (and keeps stepping meanwhile).
         /\ wover' = [wover EXCEPT ![G] = TRUE]
         /\ UNCHANGED <<st, m, k, ready, seen, nextMe, nextThem, drift, drifts, fate, result, grace, toggles, chan, stale>>
       ELSE
         /\ result' = [result EXCEPT ![p][Round(p)] = w]
         /\ st' = [st EXCEPT ![p] = IF LastDuel(p) THEN "over" ELSE "between"]
         /\ wover' = [wover EXCEPT ![p] = TRUE]
         /\ nextMe' = [nextMe EXCEPT ![p] = FALSE]
         /\ chan' = IF p = H /\ Team THEN Tell(chan, H, [type |-> "duel", m |-> m[H], k |-> k[H], w |-> w])
                    ELSE IF p = H THEN Push(chan, H, [type |-> "over", m |-> m[H], w |-> w])
                    ELSE chan
         /\ Stopping(p)
         /\ UNCHANGED <<m, k, ready, seen, nextThem, drift, drifts, fate, toggles, stale>>

BeginDuel(p) ==
  /\ st' = [st EXCEPT ![p] = "playing"]
  /\ k' = [k EXCEPT ![p] = @ + 1]
  /\ nextMe' = [nextMe EXCEPT ![p] = FALSE]
  /\ nextThem' = [nextThem EXCEPT ![p] = FALSE]
  /\ wover' = [wover EXCEPT ![p] = FALSE]
  /\ grace' = [grace EXCEPT ![p] = FALSE]
  /\ drift' = FALSE

(* Between duels: Next, or the intermission running out (sendNextReady, maybeNextDuel). *)
NextReady(p) ==
  /\ ~Run /\ st[p] = "between" /\ ~nextMe[p]
  /\ chan' = Push(chan, p, [type |-> "next", k |-> k[p]])
  /\ IF nextThem[p] THEN BeginDuel(p)
     ELSE /\ nextMe' = [nextMe EXCEPT ![p] = TRUE]
          /\ UNCHANGED <<st, k, nextThem, wover, grace, drift>>
  /\ UNCHANGED <<m, ready, seen, drifts, fate, result, toggles, stale, cfgVars>>

(* Gauntlets: both have settled, so each gets theirs, and there is more to pick or the next fight begins (nextFight). *)
GoOn(p, picks) ==
  /\ tk' = [tk EXCEPT ![p][Round(p)] = Append(@, picks)]
  /\ IF Len(tk[p][Round(p)]) = Picks - 1 THEN BeginDuel(p)
     ELSE UNCHANGED <<st, k, nextMe, nextThem, wover, grace, drift>>

(* Gauntlets, host: with these picks and queues, it goes on if both have settled (maybeNextFight), unless we wait for the guest.
   If there is more to pick, a computer that flies for the guest settles on something again at once (coverPick). *)
HostChose(mine, theirs, c, covered) ==
  IF mine # 0 /\ theirs # 0 /\ (covered \/ link \in {"up", "down"})
  THEN /\ GoOn(H, <<mine, theirs>>)
       /\ pk' = [pk EXCEPT ![H] = <<0, IF covered /\ Len(tk[H][Round(H)]) < Picks - 1 THEN 1 ELSE 0>>]
       /\ chan' = Tell(c, H, [type |-> "fight", k |-> Taken(H), picks |-> <<mine, theirs>>])
  ELSE /\ pk' = [pk EXCEPT ![H] = <<mine, theirs>>]
       /\ chan' = c
       /\ UNCHANGED <<st, k, nextMe, nextThem, wover, grace, drift, tk>>

(* A player settles on something, on something else, or on nothing after all (OnlineSession.choose). *)
Choose(p) ==
  /\ Run /\ st[p] = "between"
  /\ \E v \in {0, 1, 2} \ {pk[p][p + 1]} :
       /\ IF pk[p][p + 1] = 0 THEN UNCHANGED toggles ELSE toggles < MaxToggles /\ toggles' = toggles + 1
       /\ LET c == Tell(chan, p, [type |-> "choose", k |-> Taken(p), pick |-> v]) IN
          IF p = H THEN HostChose(v, pk[H][2], c, cover)
          ELSE /\ pk' = [pk EXCEPT ![G][2] = v] /\ chan' = c
               /\ UNCHANGED <<st, k, nextMe, nextThem, wover, grace, drift, tk>>
  /\ UNCHANGED <<m, ready, seen, drifts, fate, result, stale, cfgVars, cover, odd>>

(* Host: play on without the guest who is gone; the computer flies its ship, and settles on something at once (carryOn). *)
CarryOn ==
  /\ Run /\ ~cover /\ link \in {"kept", "back"} /\ st[H] \in {"playing", "between"}
  /\ cover' = TRUE
  /\ IF st[H] = "between" THEN HostChose(pk[H][1], 1, chan, TRUE)
     ELSE UNCHANGED <<st, k, nextMe, nextThem, wover, grace, drift, pk, tk, chan>>
  /\ UNCHANGED <<m, ready, seen, drifts, fate, result, toggles, stale, cfgVars, odd>>

(* The fight ended, and the computer settles on something for the guest (coverPick). *)
CoverPick(p) == IF p = H /\ cover /\ ~LastDuel(H) THEN [pk EXCEPT ![H][2] = 1] ELSE pk

(* Host: Tweak config, from the picker (or the result screen, by way of the picker). Its "ready" is
   off while it edits (Game.openEditor), and maybeStart starts nothing meanwhile. *)
OpenEditor ==
  /\ st[H] \in {"menu", "over"} /\ ~editing /\ opens < MaxTweaks
  /\ editing' = TRUE /\ opens' = opens + 1
  /\ st' = [st EXCEPT ![H] = "menu"]
  /\ ready' = [ready EXCEPT ![H] = FALSE]
  /\ chan' = Push(chan, H, [type |-> "pick", ready |-> FALSE, round |-> m[H], cfg |-> hcfg, lvl |-> lvl[H]])
  /\ UNCHANGED <<m, k, seen, nextMe, nextThem, wover, drift, drifts, fate, result, grace, toggles, stale,
                 hcfg, gcfg, acked, tweaks, mixed, saving, loading, waiting>>

(* Save & apply: the tweaks are checked and loaded, which takes time; the editor may close meanwhile. *)
SaveTweaks ==
  /\ editing /\ ~saving /\ tweaks < MaxTweaks
  /\ tweaks' = tweaks + 1
  /\ saving' = TRUE
  /\ UNCHANGED <<st, m, k, ready, seen, nextMe, nextThem, wover, drift, drifts, fate, result, grace, toggles, chan, stale,
                 hcfg, gcfg, acked, mixed, editing, opens, loading, waiting>>

(* The game can't use what was saved, or can't load it: the host is told, and is not ready, as it
   expected the new rules (Game.saveFailed). *)
SaveFailed ==
  /\ saving /\ saving' = FALSE
  /\ ready' = [ready EXCEPT ![H] = FALSE]
  /\ chan' = Push(chan, H, [type |-> "pick", ready |-> FALSE, round |-> m[H], cfg |-> hcfg, lvl |-> lvl[H]])
  /\ UNCHANGED <<st, m, k, seen, nextMe, nextThem, wover, drift, drifts, fate, result, grace, toggles, stale,
                 hcfg, gcfg, acked, tweaks, mixed, editing, opens, loading, waiting>>

(* What was saved changes nothing for the game: a match both are ready for starts (ConfigEditor.onSettled). *)
SaveSame ==
  /\ saving /\ saving' = FALSE
  /\ HostMaybe(ready[H], seen[H], chan, FALSE)
  /\ UNCHANGED <<drift, drifts, fate, result, toggles, hcfg, gcfg, acked, tweaks, mixed, editing, opens, loading, waiting>>

(* They have loaded (Game.applyTweaks, OnlineSession.configChanged): nobody is ready any more, only a
   hello sent after these tweaks counts, and the guest gets them. *)
HostTweak ==
  /\ saving /\ saving' = FALSE
  /\ hcfg' = 1 - hcfg   \* two configs, so the host can also go back to the one before
  /\ acked' = NoCfg
  /\ ready' = [ready EXCEPT ![H] = FALSE]
  /\ seen' = [seen EXCEPT ![H].r = FALSE]
  /\ chan' = Push(Push(chan, H, [type |-> "tweaks", cfg |-> 1 - hcfg]), H,
                  [type |-> "pick", ready |-> FALSE, round |-> m[H], cfg |-> 1 - hcfg, lvl |-> lvl[H]])
  /\ UNCHANGED <<st, m, k, nextMe, nextThem, wover, drift, drifts, fate, result, grace, toggles, stale,
                 gcfg, tweaks, mixed, editing, opens, loading, waiting>>

(* Closing the editor: back in the picker (Game.showMenu), not ready. What it saved may still be loading. *)
CloseEditor ==
  /\ editing /\ editing' = FALSE
  /\ ready' = [ready EXCEPT ![H] = FALSE]
  /\ chan' = Push(chan, H, [type |-> "pick", ready |-> FALSE, round |-> m[H], cfg |-> hcfg, lvl |-> lvl[H]])
  /\ UNCHANGED <<st, m, k, seen, nextMe, nextThem, wover, drift, drifts, fate, result, grace, toggles, stale,
                 hcfg, gcfg, acked, tweaks, mixed, saving, opens, loading, waiting>>

(* The guest begins match `msg`: beginMatch, whatever it was doing. *)
GuestBegin(msg) ==
  /\ st' = [st EXCEPT ![G] = "playing"]
  /\ m' = [m EXCEPT ![G] = msg.m]
  /\ k' = [k EXCEPT ![G] = 0]
  /\ ready' = [ready EXCEPT ![G] = FALSE]
  /\ seen' = [seen EXCEPT ![G].r = FALSE]
  /\ wover' = [wover EXCEPT ![G] = FALSE]
  /\ nextMe' = [nextMe EXCEPT ![G] = FALSE]
  /\ nextThem' = [nextThem EXCEPT ![G] = FALSE]
  /\ grace' = [grace EXCEPT ![G] = FALSE]
  /\ drift' = FALSE
  /\ mixed' = (mixed \/ gcfg' # msg.cfg)
  /\ waiting' = NoStart
  /\ held' = None
  /\ lvl' = [lvl EXCEPT ![G] = msg.lvl]   \* the host's, for this match

(* Guest: the latest tweaks it got have loaded (useHostTweaks). It says hello with them; if they are
   what it plays with already, it only says again if it is ready. Otherwise it switches, and starts a match that waited for
   them, or goes back to the picker (unready). *)
GuestLoaded ==
  /\ loading # NoCfg
  /\ loading' = NoCfg
  /\ IF loading = gcfg
     THEN /\ chan' = Push(Push(chan, G, [type |-> "hello", cfg |-> gcfg]), G,
                             [type |-> "pick", ready |-> ready[G], round |-> m[G], cfg |-> gcfg, lvl |-> lvl[G]])
          /\ UNCHANGED <<st, m, k, ready, seen, nextMe, nextThem, wover, grace, drift, gcfg, mixed, waiting, lvl, held>>
     ELSE /\ gcfg' = loading
          /\ IF waiting.type = "start" /\ waiting.cfg = loading
             THEN /\ chan' = Push(chan, G, [type |-> "hello", cfg |-> loading])
                  /\ GuestBegin(waiting)
             ELSE /\ chan' = Push(Push(chan, G, [type |-> "hello", cfg |-> loading]), G,
                                  [type |-> "pick", ready |-> FALSE, round |-> m[G], cfg |-> loading, lvl |-> lvl[G]])
                  /\ st' = [st EXCEPT ![G] = "menu"]
                  /\ ready' = [ready EXCEPT ![G] = FALSE]
                  /\ waiting' = NoStart
                  /\ held' = None
                  /\ UNCHANGED <<m, k, seen, nextMe, nextThem, wover, grace, drift, mixed, lvl>>
  /\ UNCHANGED <<drifts, fate, result, toggles, stale, hcfg, acked, tweaks, editing, saving, opens, levels, nth, undone>>

(* A player leaves the result screen for the picker (Game.showMenu): it is not ready, and says so. The
   other may be, and still is. *)
LeaveResult(p) ==
  /\ st[p] = "over"
  /\ st' = [st EXCEPT ![p] = "menu"]
  /\ ready' = [ready EXCEPT ![p] = FALSE]
  /\ chan' = Push(chan, p, [type |-> "pick", ready |-> FALSE, round |-> m[p], cfg |-> IF p = H THEN hcfg ELSE gcfg, lvl |-> lvl[p]])
  /\ UNCHANGED <<m, k, seen, nextMe, nextThem, wover, drift, drifts, fate, result, grace, toggles, stale, cfgVars>>

(* A player changes the hazard level in the picker (MatchFlow.setArena): neither is ready any more. *)
ChangeLevel(p) ==
  /\ st[p] = "menu" /\ levels < MaxLevels
  /\ levels' = levels + 1
  /\ lvl' = [lvl EXCEPT ![p] = 1 - @]
  /\ ready' = [ready EXCEPT ![p] = FALSE]
  /\ seen' = [seen EXCEPT ![p].r = FALSE]
  /\ nth' = IF p = G THEN [nth EXCEPT ![G] = @ + 1] ELSE nth
  /\ chan' = Push(Push(chan, p, [type |-> "hazards", lvl |-> 1 - lvl[p], n |-> nth'[p]]), p,
                  [type |-> "pick", ready |-> FALSE, round |-> m[p], cfg |-> IF p = H THEN hcfg ELSE gcfg, lvl |-> 1 - lvl[p]])
  /\ UNCHANGED <<st, m, k, nextMe, nextThem, wover, drift, drifts, fate, result, grace, toggles, stale, cfgVars, held, undone>>

(* The guest shows the host's word on how its duel or match ended (duelOver, reachFinal). *)
ShowEnding(w) ==
  /\ result' = [result EXCEPT ![G][Round(G)] = w]
  /\ st' = [st EXCEPT ![G] = IF LastDuel(G) THEN "over" ELSE "between"]
  /\ nextMe' = [nextMe EXCEPT ![G] = FALSE]

(* The host's last ticks, sent again, reach a guest that lacked them, and it plays to the end. The host
   sends them only while it is on the result screen (Game.tick): back at the picker its lockstep is gone. *)
TicksArrive ==
  /\ held # None /\ st[H] = "over"
  /\ ShowEnding(held) /\ held' = None
  /\ UNCHANGED <<m, k, ready, seen, nextThem, wover, drift, drifts, fate, grace, toggles, chan, stale, cfgVars, lvlVars>>

(* The guest's page or its connection is gone in the middle of a match, with all the guest knew: its own config
   and hazard level are back. The host plays on for a moment, perhaps to the end of the duel. *)
Drop ==
  /\ link = "up" /\ drops < MaxDrops /\ st[H] \in {"playing", "between"}
  /\ link' = "down" /\ drops' = drops + 1
  /\ st' = [st EXCEPT ![G] = "menu"] /\ m' = [m EXCEPT ![G] = 0] /\ k' = [k EXCEPT ![G] = 0]
  /\ ready' = [ready EXCEPT ![G] = FALSE] /\ seen' = [seen EXCEPT ![G].r = FALSE]
  /\ nextMe' = [nextMe EXCEPT ![G] = FALSE] /\ nextThem' = [nextThem EXCEPT ![G] = FALSE]
  /\ wover' = [wover EXCEPT ![G] = FALSE] /\ drift' = FALSE /\ held' = None
  /\ \E b \in BOOLEAN : grace' = [p \in Ps |-> p = H /\ (grace[H] \/ b)]
  /\ chan' = [c \in {"HG", "GH"} |-> <<>>]
  /\ pk' = [pk EXCEPT ![G] = <<0, 0>>] /\ tk' = [tk EXCEPT ![G] = [r \in Rounds |-> <<>>]]
  /\ UNCHANGED <<cover, odd>>
  /\ gcfg' \in {0, 1} /\ loading' = NoCfg /\ waiting' = NoStart
  /\ lvl' = [lvl EXCEPT ![G] = 0] /\ nth' = [nth EXCEPT ![G] = 0]
  /\ UNCHANGED <<drifts, fate, result, toggles, stale, hcfg, acked, tweaks, mixed, editing, saving, opens, levels, undone>>

(* The host notices, and keeps the seat for the guest (OnlineSession.hold). *)
Hold ==
  /\ link = "down" /\ st[H] \in {"playing", "between"}
  /\ link' = "kept"
  /\ pk' = [pk EXCEPT ![H][2] = 0] /\ UNCHANGED <<tk, cover, odd>>
  /\ nextThem' = [nextThem EXCEPT ![H] = FALSE] /\ grace' = [grace EXCEPT ![H] = FALSE]
  /\ UNCHANGED <<st, m, k, ready, seen, nextMe, wover, drift, drifts, fate, result, toggles, chan, stale, cfgVars, lvlVars, held, drops>>

(* The guest has its seat back (OnlineSession.guestBack), and says hello, and what it has picked. *)
Return ==
  /\ link = "kept" /\ link' = "back"
  /\ acked' = NoCfg /\ nth' = [nth EXCEPT ![H] = 0]
  /\ chan' = [c \in {"HG", "GH"} |-> IF c = "HG" THEN <<>> ELSE
                <<[type |-> "hello", cfg |-> gcfg], [type |-> "pick", ready |-> FALSE, round |-> 0, cfg |-> gcfg, lvl |-> lvl[G]]>>]
  /\ UNCHANGED <<st, m, k, ready, seen, nextMe, nextThem, wover, drift, drifts, fate, result, grace, toggles, stale,
                 hcfg, gcfg, tweaks, mixed, editing, saving, opens, loading, waiting, lvl, levels, undone, held, drops, runVars>>

(* Host: the match as it stands, for a guest that is back and has our config (OnlineSession.sendGame): between two
   duels with the last one's result, and that we are ready for the next, or what both have taken since and we have settled on, if so. *)
Game(c) ==
  LET since == tk[H][Round(H)]
      c1 == Push(c, H, [type |-> "match", m |-> m[H], k |-> k[H], between |-> st[H] = "between",
                        w |-> result[H][Round(H)], cfg |-> hcfg, lvl |-> lvl[H], tk |-> [tk[H] EXCEPT ![Round(H)] = <<>>]])
      c2 == [c1 EXCEPT !["HG"] = @ \o [i \in DOMAIN since |-> [type |-> "fight", k |-> k[H] * Picks + i - 1, picks |-> since[i]]]]
  IN IF pk[H][1] # 0 THEN Push(c2, H, [type |-> "choose", k |-> Taken(H), pick |-> pk[H][1]])
     ELSE IF st[H] = "between" /\ nextMe[H] THEN Push(c1, H, [type |-> "next", k |-> k[H]]) ELSE c2

(* Someone has the seat, so messages go both ways. *)
Seated == link \in {"up", "back"}
(* The guest was lost, but the host played its match to the end before it noticed: there is none to come back to. *)
LostLate == st[H] = "over" /\ (link = "down" \/ cover) \* (or the computer has flown for it to the end, and its seat is free: fightOver)

Receive(p) ==
  /\ Seated
  /\ link' = IF p = H /\ link = "back" /\ chan["GH"] # <<>> /\ Head(chan["GH"]).type = "hello" /\ Head(chan["GH"]).cfg = hcfg THEN "up" ELSE link
  /\ chan[In(p)] # <<>>
  /\ LET msg == Head(chan[In(p)]) IN
       CASE msg.type \in {"choose", "fight"} -> UNCHANGED cover
         \* (Game: the guest has its ship back, and settles on something itself.)
         [] msg.type = "hello" /\ link = "back" /\ msg.cfg = hcfg -> cover' = FALSE /\ pk' = [pk EXCEPT ![H][2] = 0] /\ UNCHANGED <<tk, odd>>
         [] msg.type = "match" -> pk' = [pk EXCEPT ![G] = <<0, 0>>] /\ tk' = [tk EXCEPT ![G] = msg.tk] /\ UNCHANGED <<cover, odd>>
         [] OTHER -> UNCHANGED runVars
  /\ LET msg == Head(chan[In(p)])
         c1 == [chan EXCEPT ![In(p)] = Tail(@)]
     IN CASE msg.type = "pick" /\ p = H ->
               /\ IF msg.round # m[H]
                  THEN chan' = c1 /\ UNCHANGED <<st, m, k, ready, seen, wover, nextMe, nextThem, grace, stale>>
                  \* A "ready" from before the guest had our latest tweaks, or at another level, is not taken.
                  ELSE HostMaybe(ready[H], [r |-> msg.ready /\ acked = hcfg /\ msg.lvl = lvl[H], round |-> msg.round, cfg |-> msg.cfg, lvl |-> msg.lvl], c1, saving)
               /\ UNCHANGED <<drift, drifts, fate, result, toggles, cfgVars, lvlVars, held>>
          [] msg.type = "pick" /\ p = G ->
               /\ chan' = c1
               /\ seen' = [seen EXCEPT ![G] = [r |-> msg.ready, round |-> msg.round, cfg |-> msg.cfg, lvl |-> msg.lvl]]
               \* The host has moved on from the result and stops sending its last ticks again: show it without them.
               /\ IF held # None /\ msg.round = m[G]
                  THEN ShowEnding(held) /\ held' = None
                  ELSE UNCHANGED <<result, st, nextMe, held>>
               /\ UNCHANGED <<m, k, ready, nextThem, wover, drift, drifts, fate, grace, toggles, stale, cfgVars, lvlVars>>
          [] msg.type = "start" ->   \* guest: begin, under the config the start names (or wait for it to load)
               /\ chan' = c1
               \* (Out of turn, during a match, it is ignored. The host then plays alone: a deadlock.)
               /\ IF msg.cfg = gcfg /\ st[G] \in {"menu", "over"}
                  THEN UNCHANGED gcfg /\ GuestBegin(msg)
                  ELSE /\ waiting' = IF st[G] \in {"menu", "over"} THEN msg ELSE waiting
                       /\ UNCHANGED <<st, m, k, ready, seen, wover, nextMe, nextThem, grace, drift, gcfg, mixed, lvl, held>>
               /\ UNCHANGED <<drifts, fate, result, toggles, stale, hcfg, acked, tweaks, editing, saving, opens, loading, levels, nth, undone>>
          [] msg.type \in {"duel", "over"} ->  \* guest: the host's word on how the duel or match ended
               /\ chan' = c1
               /\ IF st[G] = "playing" /\ msg.m = m[G] /\ (msg.type = "over" \/ msg.k = k[G])
                  THEN \/ ShowEnding(msg.w) /\ UNCHANGED held
                       \* The ticks go on a channel of their own that loses some: the guest may lack the last ones.
                       \/ msg.type = "over" /\ held' = msg.w /\ UNCHANGED <<result, st, nextMe>>
                  ELSE UNCHANGED <<result, st, nextMe, held>>
               /\ UNCHANGED <<m, k, ready, seen, nextThem, wover, drift, drifts, fate, grace, toggles, stale, cfgVars, lvlVars>>
          [] msg.type = "next" ->
               /\ chan' = c1
               /\ IF st[p] = "between" /\ msg.k = k[p] /\ nextMe[p]
                  THEN BeginDuel(p)
                  ELSE /\ nextThem' = [nextThem EXCEPT ![p] = st[p] = "between" /\ msg.k = k[p]]
                       /\ UNCHANGED <<st, k, nextMe, wover, grace, drift>>
               /\ UNCHANGED <<m, ready, seen, drifts, fate, result, toggles, stale, cfgVars, lvlVars, held>>
          [] msg.type = "choose" ->
               \* (A guest that changes its mind as the host begins the next fight is too late.)
               /\ IF st[p] = "between" /\ msg.k = Taken(p)
                  THEN /\ IF p = H THEN HostChose(pk[H][1], msg.pick, c1, cover)
                          ELSE /\ pk' = [pk EXCEPT ![G][1] = msg.pick] /\ chan' = c1
                               /\ UNCHANGED <<st, k, nextMe, nextThem, wover, grace, drift, tk>>
                       /\ UNCHANGED odd
                  ELSE /\ odd' = (odd \/ p = G) /\ chan' = c1
                       /\ UNCHANGED <<st, k, nextMe, nextThem, wover, grace, drift, pk, tk>>
               /\ UNCHANGED <<m, ready, seen, drifts, fate, result, toggles, stale, cfgVars, lvlVars, held>>
          [] msg.type = "fight" ->   \* guest: the host's word that both have settled, and on what
               /\ chan' = c1
               /\ IF st[G] = "between" /\ msg.k = Taken(G)
                  THEN /\ GoOn(G, msg.picks)
                       /\ pk' = [pk EXCEPT ![G] = <<0, 0>>]
                       /\ UNCHANGED odd
                  ELSE odd' = TRUE /\ UNCHANGED <<st, k, nextMe, nextThem, wover, grace, drift, pk, tk>>
               /\ UNCHANGED <<m, ready, seen, drifts, fate, result, toggles, stale, cfgVars, lvlVars, held>>
          [] msg.type = "match" ->   \* a guest that is back: the match as it stands (watchMatch)
               /\ chan' = c1
               /\ st' = [st EXCEPT ![G] = IF msg.between THEN "between" ELSE "playing"]
               /\ m' = [m EXCEPT ![G] = msg.m] /\ k' = [k EXCEPT ![G] = msg.k]
               /\ ready' = [ready EXCEPT ![G] = FALSE] /\ seen' = [seen EXCEPT ![G].r = FALSE]
               /\ nextMe' = [nextMe EXCEPT ![G] = FALSE] /\ nextThem' = [nextThem EXCEPT ![G] = FALSE]
               /\ wover' = [wover EXCEPT ![G] = msg.between] /\ grace' = [grace EXCEPT ![G] = FALSE]
               /\ result' = IF msg.between THEN [result EXCEPT ![G][<<msg.m, msg.k>>] = msg.w] ELSE result
               /\ mixed' = (mixed \/ gcfg # msg.cfg)
               /\ lvl' = [lvl EXCEPT ![G] = msg.lvl]
               /\ UNCHANGED <<drift, drifts, fate, toggles, stale, hcfg, gcfg, acked, tweaks, editing, saving, opens, loading, waiting,
                              levels, nth, undone, held>>
          [] msg.type = "tweaks" ->  \* guest: starts loading them; an older load still under way is dropped
               /\ chan' = c1
               /\ loading' = IF st[G] \in {"menu", "over"} THEN msg.cfg ELSE loading
               /\ UNCHANGED <<st, m, k, ready, seen, nextMe, nextThem, wover, drift, drifts, fate, result, grace, toggles, stale,
                              hcfg, gcfg, acked, tweaks, mixed, editing, saving, opens, waiting, lvlVars, held>>
          [] msg.type = "hello" ->   \* host: the guest's config. If it isn't ours, our newer tweaks are already on their way (sendTweaks).
               \* If it is, the host says its pick again: the guest checked the last one by the config it had then.
               /\ acked' = msg.cfg
               /\ chan' = IF link = "back" THEN (IF msg.cfg = hcfg THEN Game(c1) ELSE Push(c1, H, [type |-> "tweaks", cfg |-> hcfg]))
                          ELSE IF msg.cfg = hcfg /\ st[H] \in {"menu", "over"}
                          THEN Push(c1, H, [type |-> "pick", ready |-> ready[H], round |-> m[H], cfg |-> hcfg, lvl |-> lvl[H]])
                          ELSE c1
               /\ UNCHANGED <<st, m, k, ready, seen, nextMe, nextThem, wover, drift, drifts, fate, result, grace, toggles, stale,
                              hcfg, gcfg, tweaks, mixed, editing, saving, opens, loading, waiting, lvlVars, held>>
          [] msg.type = "hazards" ->  \* the other player's level, taken in the picker or on the result screen
               \* (A guest still short of the host's last ticks shows the ending first, as for a pick.)
               /\ IF p = G /\ held # None THEN ShowEnding(held) /\ held' = None ELSE UNCHANGED <<result, st, nextMe, held>>
               \* The host notes which of the guest's changes it is, during a match too. (OnlineSession.settingCounts)
               /\ nth' = IF p = H THEN [nth EXCEPT ![H] = msg.n] ELSE nth
               /\ IF (st[p] \in {"menu", "over"} \/ (p = G /\ held # None)) /\ msg.lvl # lvl[p] /\ (p = H \/ msg.n >= nth[G])
                  THEN /\ lvl' = [lvl EXCEPT ![p] = msg.lvl]
                       /\ ready' = [ready EXCEPT ![p] = FALSE]
                       /\ seen' = [seen EXCEPT ![p].r = FALSE]
                       \* The host says it back (changed or not), then each says whether it is still ready.
                       /\ chan' = LET c2 == IF p = H THEN Push(c1, H, [type |-> "hazards", lvl |-> msg.lvl, n |-> msg.n]) ELSE c1
                                  IN Push(c2, p, [type |-> "pick", ready |-> FALSE, round |-> m[p],
                                                  cfg |-> IF p = H THEN hcfg ELSE gcfg, lvl |-> msg.lvl])
                  ELSE /\ chan' = IF p = H /\ st[H] \in {"menu", "over"} 
                                  THEN Push(Push(c1, H, [type |-> "hazards", lvl |-> lvl[H], n |-> msg.n]), H,
                                            [type |-> "pick", ready |-> ready[H], round |-> m[H], cfg |-> hcfg, lvl |-> lvl[H]])
                                  ELSE c1
                       /\ UNCHANGED <<lvl, ready, seen>>
               /\ undone' = (undone \/ (p = G /\ lvl'[G] # lvl[G] /\ msg.n < nth[G]))
               /\ UNCHANGED <<m, k, nextThem, wover, drift, drifts, fate, grace, toggles, stale, cfgVars, levels>>

(* Nothing left to do: neither side is in a match and no message is on its way. *)
Done ==
  /\ \A p \in Ps : st[p] \in {"menu", "over"}
  /\ chan["HG"] = <<>> /\ chan["GH"] = <<>>
  /\ loading = NoCfg /\ waiting = NoStart   \* (a start left waiting is a guest that never plays it)

(* What the browsers do by themselves. (A guest that is gone does nothing.) *)
Act ==
  \/ \E p \in Ps : (p = H \/ Seated) /\ (Toggle(p) \/ Rematch(p) \/ NextReady(p) \/ LeaveResult(p)) /\ UNCHANGED <<lvlVars, held, runVars>>
  \/ \E p \in Ps : (p = H \/ Seated) /\ WorldEnd(p) /\ pk' = CoverPick(p) /\ UNCHANGED <<lvlVars, held, tk, cover, odd>>
  \/ \E p \in Ps : (p = H \/ Seated) /\ Choose(p) /\ UNCHANGED <<lvlVars, held>>
  \/ CarryOn /\ UNCHANGED <<lvlVars, held>>
  \/ \E p \in Ps : (p = H \/ Seated) /\ ChangeLevel(p) /\ UNCHANGED <<held, runVars>>
  \/ (Drift \/ Resync \/ OpenEditor \/ SaveTweaks \/ SaveFailed \/ SaveSame \/ HostTweak \/ CloseEditor) /\ UNCHANGED <<lvlVars, held, runVars>>
  \/ GuestLoaded /\ UNCHANGED runVars
  \/ TicksArrive /\ UNCHANGED runVars

Next ==
  \/ ~LostLate /\ Act /\ UNCHANGED <<link, drops>>
  \/ ~LostLate /\ \E p \in Ps : Receive(p) /\ UNCHANGED drops
  \/ Drop \/ Hold \/ Return
  \/ LostLate /\ UNCHANGED vars
  \/ Done /\ UNCHANGED vars

Spec == Init /\ [][Next]_vars

(* Both screens show the same result for every duel and match. *)
ResultsAgree ==
  \A r \in Rounds : result[H][r] # None /\ result[G][r] # None => result[H][r] = result[G][r]

(* Both screens go on from each fight of a gauntlet with the same picks, and those are what each player had settled on. *)
PicksAgree ==
  \A r \in Rounds : \A i \in DOMAIN tk[H][r] \cap DOMAIN tk[G][r] : tk[H][r][i] = tk[G][r][i]
(* The guest can always do something with the host's word on them. *)
NothingOdd == ~odd

(* A match starts only on a "ready" the guest gave after the last match began, with the host's config
   and at the host's hazard level. *)
FreshReady == ~stale

(* Both screens play every match under the same config. *)
SameConfig == ~mixed
(* The guest's latest change of the level is never undone by the host's word on an earlier one. *)
LatestStands == ~undone
(* Once nothing is on its way, both pickers show the same hazard level. *)
LevelsAgree == Done => lvl[H] = lvl[G]
(* Once nothing is on its way, each screen shows the other player ready or not as they are. *)
ReadyShown == Done => \A p \in Ps : seen[p].r = ready[Other(p)]
(* Once nothing is on its way, a match both players are ready for has started, unless the host is still at its config. *)
ReadyStarts == Done => ~(ready[H] /\ seen[H].r /\ acked = hcfg /\ ~editing /\ ~saving /\ m[H] < MaxMatches)
=============================================================================
