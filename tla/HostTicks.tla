------------------------------ MODULE HostTicks ------------------------------
(***************************************************************************)
(* The ticks of an online match, in src/online/host-ticks.ts, with the     *)
(* host's spectator feed from src/online/online.ts, as a TLA+ model for the*)
(* TLC model checker. Run it with `mise run tla`.                          *)
(*                                                                         *)
(* Three browsers: the host H (player 1, the authority, who sets the       *)
(* pace), the guest G (player 2) and one spectator S. They talk over       *)
(* WebRTC data channels, which PeerJS opens reliable and ordered, so each  *)
(* direction is a FIFO queue; messages can sit in it for any length of     *)
(* time, and every browser runs at its own pace (a hidden tab stops        *)
(* running altogether).                                                    *)
(*                                                                         *)
(* The host plays each tick with the keys of the guest's it has, and none  *)
(* it waits for: what the guest asked for too late counts with the next    *)
(* tick. Only once it is Alone ticks past the last tick it heard the guest *)
(* was at does it wait, unless there is something of the guest's to play.  *)
(* The guest plays what the host says it played.                           *)
(*                                                                         *)
(* The guest's keys ('in') and the host's word on what it played ('ticks') *)
(* go on a channel of their own that never resends and keeps no order.     *)
(* Every frame, each sends again all that the other has not acknowledged,  *)
(* so what was lost on the way comes in a later copy. The model takes that *)
(* as given and leaves out the copies and acknowledgements                 *)
(* (unit/src/online/host-ticks.test.ts covers those): what one has reaches *)
(* the other at any later moment, a tick at a time and in order (RecvKey,  *)
(* RecvTick and HearFrom), alongside the other messages, which keep their  *)
(* own order. That holds as long as both keep sending until acknowledged,  *)
(* also once the host's match is over (Game.frame), and each HostTicks     *)
(* takes only what is stamped with its own duel's seed: the model plays    *)
(* one duel, so neither is in it.                                          *)
(*                                                                         *)
(* What is left out: the world itself. A world is "the host's world at     *)
(* this tick" or "drifted" (`bad`): floating-point maths can round         *)
(* differently on another browser, so the guest's or spectator's copy can  *)
(* silently drift at any moment (action Drift). A world's fingerprint      *)
(* matches the host's exactly when its copy has not drifted, provided both *)
(* played the same inputs, which is checked separately (InputsAgree).      *)
(* Each player's input at a tick is abstracted to what steers the          *)
(* protocol, a set with what it asks for: nothing, {"P"} (to pause) or     *)
(* {"R"} (to resume). With the host's may come "S": the countdown is over. *)
(*                                                                         *)
(* The world stands still for Count ticks as the match begins, and each    *)
(* time it goes on after a pause. Ticks go on meanwhile, as in a pause.    *)
(* The host may end that in any tick (HostTicks.sayWhoIsReady).            *)
(* Which keys make it do so is not in the model: only the host looks.      *)
(*                                                                         *)
(* The guest schedules its keys some way ahead of the tick it plays, by a  *)
(* delay that follows the lag, and by its own clock while the host's word  *)
(* is late. The model lets it schedule the next one at any moment, up to   *)
(* Ahead ticks ahead.                                                      *)
(*                                                                         *)
(* With Company there are other guests, who keep the host playing. They are *)
(* not in the model, as the host deals with each guest apart: it plays on  *)
(* however long this one is silent, and whether it is there or not. It     *)
(* stops only where it would lose ticks that this guest lacks: there it    *)
(* leaves it behind (Leave), whether its connection is lost or not. A guest*)
(* who is back (Return) goes on from the tick that the others are at,      *)
(* without a pause.                                                        *)
(*                                                                         *)
(* In a gauntlet for two the host need not wait: it may play on with the   *)
(* computer in the guest's place (CarryOn). A guest who is back then finds *)
(* the match paused, just as if the host had waited. Neither the computers *)
(* that fly the other side nor what they press is in the model: only the   *)
(* host knows of them, and their keys go the way of its own.               *)
(*                                                                         *)
(* Among others, a guest may also be left on a connection that is still    *)
(* there: it is too far behind (Leave), or looks elsewhere (LookAside).    *)
(* Once it is back its page starts afresh from the world it is sent, but   *)
(* keys that it had sent before that may come only now, and count          *)
(* (RecvEarlierKey).                                                       *)
(*                                                                         *)
(* The guest's page may reload, or its connection may be lost, at any      *)
(* moment (action Drop): what is on its way between the players is lost,   *)
(* and so is all the guest knew. Once the host notices (Hold) its match    *)
(* stands still. As the guest is back in its seat (Return), the host       *)
(* pauses the match and starts its ticks afresh from there: no key or      *)
(* acknowledgement from before counts any more. The guest gets the host's  *)
(* world and starts from the same tick.                                    *)
(*                                                                         *)
(* Names follow the code: tick, inputs (inp), own, late, theirsTo,         *)
(* lastRemoteTick (heard), myHashes (myH), hostHashes (hostH),             *)
(* awaitingSnapshot (awaiting), pendingSnapshot (pending), fed.            *)
(***************************************************************************)
EXTENDS Naturals, Sequences, TLC

CONSTANTS
  Ahead,       \* how far ahead of the tick it plays the guest may schedule its keys (MAX_DELAY_TICKS and a little)
  Alone,       \* ticks the host plays on without hearing that the guest does (ALONE_SECONDS)
  HashEvery,   \* hashEvery: ticks between fingerprint checks
  History,     \* HISTORY_TICKS: input history kept, and the "near tick" window
  FeedAhead,   \* how far ahead of its tick a spectator takes fed inputs (4 * HISTORY_TICKS)
  MaxTick,     \* ticks in the match (the model stops there)
  MaxPresses,  \* pause / resume key presses, and pages going out of sight, in all
  MaxDrift,    \* times a copy may drift, in all
  Spectating,  \* whether a spectator joins
  Count,       \* ticks counted down as the match begins, and each time it goes on after a pause (HostTicks.countdown)
  Cover,       \* whether the host may play on without its only guest, with the computer in its place (a gauntlet)
  Company,     \* whether other guests play too, who keep the host going
  Aside,       \* whether the others may play on without such a guest though its connection stays, and it comes back on that
  MaxDrops,    \* times the guest's page is lost and comes back, in all
  Drifters     \* the copies that may drift: a subset of {G, S} (fewer keeps a check quick)

H == 0
G == 1
S == 2
Nodes == {H, G, S}
Copies == {G, S}           \* the browsers that check against the host
None == "none"
TickRange == 0 .. (MaxTick + Ahead)
Chans == {"HG", "GH", "HS", "SH"}
ToHost(n) == IF n = G THEN "GH" ELSE "SH"
FromHost(n) == IF n = G THEN "HG" ELSE "HS"

VARIABLES
  node,      \* each browser's HostTicks (a record, see InitNode)
  chan,      \* the four one-way message queues
  specReady, \* host: the spectator has asked to watch (Spectator.ready)
  joined,    \* spectator: has sent 'watch'
  own,       \* guest: tick -> what it asked for with that tick's keys: "N" (nothing), "P" or "R"
  sent,      \* guest: one past the last tick whose keys it has scheduled (scheduledTo)
  earlier,   \* the keys from before the guest was last sent the world on the same connection, which may still come: own and sent, as they were
  moot,      \* the ticks for which what the guest asked for does not count, as earlier keys took its place (for RequestsCount)
  theirsTo,  \* host: the first of the guest's ticks whose keys have not come
  late,      \* host: the latest thing the guest asked for with keys that came too late, or "N"
  heard,     \* host: the tick the guest is at, as last heard (lastRemoteTick)
  begun,     \* host: the guest has begun this match
  asked,     \* the last thing the guest asked for that the host has played, for checking
  presses,   \* pause / resume presses so far
  drifts,    \* drifts so far
  link,      \* between the players: "up", "down" (the guest is gone, unnoticed), "held" (the host waits for it, or with Company plays on without it), "flown" (the computer flies for it) or "aside" (it looks elsewhere or is too far behind, and the others play on, but its connection stays)
  drops      \* times the guest was lost so far

keyVars == <<own, sent, earlier, moot>>
hostVars == <<theirsTo, late, heard, begun, asked>>
linkVars == <<link, drops>>
vars == <<node, chan, specReady, joined, keyVars, hostVars, presses, drifts, linkVars>>

Empty == [t \in TickRange |-> None]
NoInputs == [t \in TickRange |-> {None}]     \* {None}: no input here
NothingEarlier == [own |-> Empty, sent |-> 0]
NoSnap == [on |-> FALSE, n |-> 0, p |-> FALSE, goes |-> 0]
Ask(k) == IF k = "N" THEN {} ELSE {k}

InitNode(n) ==
  [ tick     |-> 0,
    paused   |-> FALSE,
    goes     |-> Count,        \* goesAt: the first tick in which the world moves again
    inp      |-> [q \in {0, 1} |-> NoInputs], \* what was played, and at the host, what the guest sent for later
    req      |-> "N",          \* request: what this player asks for with its next input
    bad      |-> FALSE,        \* this copy has drifted from the host's world
    myH      |-> Empty,        \* tick -> "ok" / "bad": own fingerprint, not yet compared
    hostH    |-> {},           \* ticks with a host fingerprint, not yet compared
    awaiting |-> FALSE,
    pending  |-> NoSnap,       \* [on, n, p, goes]: a snapshot that arrived for a tick still ahead
    started  |-> n # S,        \* spectator, or a guest who was lost: has a match (startAt)
    fed      |-> 0,
    played   |-> [t \in TickRange |-> <<>>], \* tick -> <<input 1, input 2, paused after, whether the world moved>>, for checking
    broken   |-> FALSE ]       \* a step or a resync replay found an input missing

Init ==
  /\ node = [n \in Nodes |-> InitNode(n)]
  /\ chan = [c \in Chans |-> <<>>]
  /\ specReady = FALSE
  /\ joined = FALSE
  /\ own = Empty
  /\ sent = 0
  /\ earlier = NothingEarlier
  /\ moot = {}
  /\ theirsTo = 0
  /\ late = "N"
  /\ heard = 0
  /\ begun = FALSE
  /\ asked = "N"
  /\ presses = 0
  /\ drifts = 0
  /\ link = "up"
  /\ drops = 0

(* Append a sequence of <<queue, message>> pairs to the queues. *)
Send(c, out) ==
  LET f[i \in 0 .. Len(out)] ==
        IF i = 0 THEN c ELSE [f[i - 1] EXCEPT ![out[i][1]] = Append(@, out[i][2])]
  IN f[Len(out)]

(* nearTick: within the kept input history either way. *)
Near(s, t) == t >= s.tick - History + 1 /\ t <= s.tick + History

(* The part of stepOnce every step shares, replays included. *)
BasicStep(s) ==
  LET t   == s.tick
      i0  == s.inp[0][t]
      i1  == s.inp[1][t]
      ask == IF s.paused THEN "R" ELSE "P"
      p2  == IF ask \in i0 \cup i1 THEN ~s.paused ELSE s.paused
      goes2 == IF s.paused /\ ~p2 THEN t + Count
               ELSE IF "S" \in i0 /\ ~p2 /\ t < s.goes THEN t ELSE s.goes
      old == t + 1 - History
      inp2 == IF old >= 0 THEN [q \in {0, 1} |-> [s.inp[q] EXCEPT ![old] = {None}]] ELSE s.inp
  IN [s EXCEPT !.paused = p2, !.goes = goes2, !.tick = t + 1, !.inp = inp2,
                !.played[t] = <<i0, i1, p2, ~p2 /\ t >= goes2>>,
                !.broken = @ \/ None \in i0 \cup i1]

RECURSIVE Replay(_, _)
Replay(s, now) == IF s.tick >= now THEN s ELSE Replay(BasicStep(s), now)

(* applySnapshot: take the host's world at tick n, then replay our own later ticks on top. *)
Apply(s, n, p, goes) ==
  Replay([s EXCEPT !.pending = NoSnap, !.awaiting = FALSE, !.myH = Empty, !.hostH = {},
                   !.bad = FALSE, !.tick = n, !.paused = p, !.goes = goes], s.tick)

(* compareHashes; returns the new state and the messages to send. *)
Compare(s, t, n) ==
  IF s.myH[t] # None /\ t \in s.hostH THEN
    LET same == s.myH[t] = "ok"
        s1 == [s EXCEPT !.myH = [k \in TickRange |-> IF k <= t THEN None ELSE s.myH[k]],
                        !.hostH = {k \in s.hostH : k > t}]
    IN IF ~same /\ ~s.awaiting
         THEN [s |-> [s1 EXCEPT !.awaiting = TRUE], out |-> << <<ToHost(n), [type |-> "resync"]>> >>]
         ELSE [s |-> s1, out |-> <<>>]
  ELSE [s |-> s, out |-> <<>>]

(* stepOnce, not replaying: returns the new state and the messages to send. *)
FullStep(s, n) ==
  LET t  == s.tick
      s1 == BasicStep(s)
      s2 == IF s1.pending.on /\ s1.pending.n = s1.tick
              THEN Apply(s1, s1.pending.n, s1.pending.p, s1.pending.goes) ELSE s1
      nt == s2.tick
      hashTick == nt % HashEvery = 0
      feed == IF n = H /\ specReady
                THEN << <<"HS", [type |-> "feed", t |-> t, b |-> <<s.inp[0][t], s.inp[1][t]>>]>> >>
                ELSE <<>>
  IN IF n = H THEN
       [s |-> s2,
        out |-> feed \o (IF hashTick
                           THEN << <<"HG", [type |-> "hash", t |-> nt]>> >>
                                \o (IF specReady THEN << <<"HS", [type |-> "hash", t |-> nt]>> >> ELSE <<>>)
                           ELSE <<>>)]
     ELSE IF hashTick
       THEN Compare([s2 EXCEPT !.myH[nt] = IF s2.bad THEN "bad" ELSE "ok"], nt, n)
       ELSE [s |-> s2, out |-> <<>>]

-----------------------------------------------------------------------------
(* Actions *)

(* The host decides on both inputs for its next tick (HostTicks.settle): what it asks for itself, `mine`, and what came from
   the guest, or if that asks for nothing, what it asked for late. With `start` the countdown is over. *)
Settle(mine, start) ==
  LET s == node[H]
      t == s.tick
      came == IF None \in s.inp[1][t] THEN {} ELSE s.inp[1][t]
  IN [s EXCEPT !.inp[0][t] = Ask(mine) \cup start, !.inp[1][t] = IF came = {} THEN Ask(late) ELSE came, !.req = "N"]

(* It plays that tick. While it counts down, everyone may have got ready. *)
Play(mine) == \E start \in IF node[H].paused \/ node[H].tick >= node[H].goes THEN {{}} ELSE {{}, {"S"}} :
  LET s == Settle(mine, start)
      r == FullStep(s, H)
  IN /\ node' = [node EXCEPT ![H] = r.s]
     /\ chan' = Send(chan, r.out)
     /\ late' = "N"
     /\ asked' = IF s.inp[1][s.tick] = {} THEN asked ELSE CHOOSE k \in s.inp[1][s.tick] : TRUE

(* HostTicks.advance for the host. *)
HostStep ==
  /\ node[H].tick < MaxTick
  /\ \/ Company /\ link \in {"held", "aside"}
     \/ link = "flown"
     \/ /\ begun /\ link \in {"up", "down"}
        /\ node[H].tick < heard + History - 1
        /\ Company \/ node[H].tick < heard + Alone \/ theirsTo > node[H].tick \/ late # "N"
  /\ Play(node[H].req)
  /\ UNCHANGED <<specReady, joined, keyVars, theirsTo, heard, begun, presses, drifts>>

(* A player presses pause (or resume): MatchFlow.askToPause. The guest's screen is ahead of what the host has told it
   (src/online/foresight.ts), so what it asks for goes by a pause it may only foresee: it can be either. *)
Press(p) ==
  /\ presses < MaxPresses
  /\ node[p].started /\ (link # "held" \/ (Company /\ p = H)) /\ (link = "flown" => p = H)
  /\ node[p].tick < MaxTick
  /\ \E ask \in IF p = G THEN {"P", "R"} ELSE IF node[H].paused THEN {"R"} ELSE {"P"} : node' = [node EXCEPT ![p].req = ask]
  /\ presses' = presses + 1
  /\ UNCHANGED <<chan, specReady, joined, keyVars, hostVars, drifts>>

(* The host's page goes out of sight: it plays a tick with a pause at once, as it plays no more until it is back (HostTicks.pauseNow).
   It does so with its next tick as it hears that the guest's has (HostTicks.guestLooksAway), in case the guest's own request is lost for a while. *)
HostLooksAway ==
  /\ presses < MaxPresses
  /\ node[H].tick < MaxTick /\ ~node[H].paused
  /\ Company /\ link \in {"up", "down"} => node[H].tick < heard + History - 1 \* (or it leaves the guest behind first)
  /\ Play("P")
  /\ presses' = presses + 1
  /\ UNCHANGED <<specReady, joined, keyVars, theirsTo, heard, begun, drifts>>

(* The guest's does: it asks for a pause with the next keys it has yet to send, unless the last ones did. *)
GuestLooksAway ==
  /\ presses < MaxPresses
  /\ ~Company \* (LookAside)
  /\ node[G].started /\ node[G].tick < MaxTick
  /\ sent <= node[G].tick + Ahead
  /\ IF sent > 0 /\ own[sent - 1] = "P" THEN UNCHANGED keyVars
     ELSE own' = [own EXCEPT ![sent] = "P"] /\ sent' = sent + 1 /\ UNCHANGED <<earlier, moot>>
  /\ node' = [node EXCEPT ![G].req = "N"]
  /\ presses' = presses + 1
  /\ UNCHANGED <<chan, specReady, joined, hostVars, drifts>>

(* HostTicks.scheduleNext for the guest: this moment's keys go with a tick further on. *)
Schedule ==
  /\ node[G].started /\ node[G].tick < MaxTick
  /\ sent < node[G].tick + Ahead
  /\ own' = [own EXCEPT ![sent] = node[G].req]
  /\ sent' = sent + 1 /\ UNCHANGED <<earlier, moot>>
  /\ node' = [node EXCEPT ![G].req = "N"]
  /\ UNCHANGED <<chan, specReady, joined, hostVars, presses, drifts>>

(* HostTicks.advance for the guest and the spectator: play a tick once the host has said how it went. *)
Follow(n) ==
  LET s == node[n]
      r == FullStep(s, n)
  IN /\ s.started /\ s.tick < MaxTick
     /\ None \notin s.inp[0][s.tick]
     /\ node' = [node EXCEPT ![n] = r.s]
     /\ chan' = Send(chan, r.out)
     /\ UNCHANGED <<specReady, joined, keyVars, hostVars, presses, drifts>>

(* Someone opens the invite link after the guest: they ask to watch. *)
Join ==
  /\ Spectating
  /\ ~joined
  /\ joined' = TRUE
  /\ chan' = [chan EXCEPT !["SH"] = Append(@, [type |-> "watch"])]
  /\ UNCHANGED <<node, specReady, keyVars, hostVars, presses, drifts>>

(* A guest's or spectator's world drifts from the host's (different rounding). *)
Drift(n) ==
  /\ n \in Drifters
  /\ drifts < MaxDrift
  /\ node[n].started /\ ~node[n].bad
  /\ node' = [node EXCEPT ![n].bad = TRUE]
  /\ drifts' = drifts + 1
  /\ UNCHANGED <<chan, specReady, joined, keyVars, hostVars, presses>>

(* Taking the next message off a queue: c is the queue, m the message. *)
Deliver(c, m, s2, out, sr) ==
  /\ node' = [node EXCEPT ![IF c \in {"HG"} THEN G ELSE IF c = "HS" THEN S ELSE H] = s2]
  /\ chan' = Send([chan EXCEPT ![c] = Tail(@)], out)
  /\ specReady' = sr
  /\ UNCHANGED <<joined, keyVars, hostVars, presses, drifts>>

(* Among other guests, what this one asked for more than Alone ticks ago does not count if it comes after a silence: the
   others have played on. (The model does not time the silence, so it tries both.) *)
TooOld(t) == Company /\ node[H].tick - t > Alone /\ node[H].tick > t

(* HostTicks.keysCame ('in'): the guest's keys for the next tick the host has none for (takeKeys). *)
TakeKey(k, tooOld) ==
  /\ theirsTo' = theirsTo + 1
  /\ begun' = TRUE
  /\ IF theirsTo >= node[H].tick
       THEN node' = [node EXCEPT ![H].inp[1][theirsTo] = Ask(k)] /\ UNCHANGED late
       ELSE late' = (IF k = "N" \/ tooOld THEN late ELSE k) /\ UNCHANGED node
  /\ UNCHANGED <<chan, specReady, joined, sent, heard, asked, presses, drifts>>

RecvKey ==
  \E tooOld \in {FALSE, TooOld(theirsTo)} :
     /\ link = "up" /\ node[G].started
     /\ theirsTo < sent
     /\ TakeKey(own[theirsTo], tooOld)
     /\ own' = IF tooOld THEN [own EXCEPT ![theirsTo] = "N"] ELSE own \* (as if it had not asked, for RequestsCount)
     /\ UNCHANGED <<earlier, moot>>

(* ...and those it had sent before it was sent the world, on the same connection: its new start's
   for the same tick then come to nothing, and so does what that has asked for by then if these ask for something that
   counts (moot). *)
RecvEarlierKey ==
  \E tooOld \in {FALSE, TooOld(theirsTo)} :
     /\ link = "up" /\ theirsTo < earlier.sent
     /\ TakeKey(earlier.own[theirsTo], tooOld)
     /\ moot' = moot \cup (IF earlier.own[theirsTo] = "N" \/ tooOld THEN {theirsTo} ELSE 0 .. theirsTo)
     /\ UNCHANGED <<own, earlier>>

(* ...and the tick the guest says it is at. *)
HearFrom ==
  /\ link = "up" /\ node[G].started
  /\ ~begun \/ heard < node[G].tick
  /\ begun' = TRUE
  /\ heard' = node[G].tick
  /\ UNCHANGED <<node, chan, specReady, joined, keyVars, theirsTo, late, asked, presses, drifts>>

(* HostTicks.ticksCame ('ticks'): what the host played at the next tick the guest does not know of (takeTick). *)
RecvTick ==
  LET t == node[G].fed
  IN /\ link = "up" /\ node[G].started
     /\ t < node[H].tick
     /\ theirsTo <= sent   \* (it takes no word from a host that has keys it knows nothing of)
     /\ node' = [node EXCEPT ![G].inp = [q \in {0, 1} |-> [@[q] EXCEPT ![t] = node[H].inp[q][t]]], ![G].fed = t + 1]
     /\ UNCHANGED <<chan, specReady, joined, keyVars, hostVars, presses, drifts>>

(* 'hash' at a guest or spectator. *)
RecvHash(c, n, m) ==
  LET s == node[n]
      r == Compare([s EXCEPT !.hostH = @ \cup {m.t}], m.t, n)
  IN IF Near(s, m.t) THEN Deliver(c, m, r.s, r.out, specReady)
                     ELSE Deliver(c, m, s, <<>>, specReady)

(* 'snap' at a guest or spectator: only the one it asked for. A guest waits for a snapshot from a
   tick still ahead; a spectator schedules no input of its own, so it jumps straight there, however
   far behind it has fallen. *)
RecvSnap(c, n, m) ==
  LET s == node[n]
      wanted == s.awaiting /\ ~s.pending.on
      \* Older than the input history (the keys, on a channel of their own, ran on ahead of it): ask again.
      old == m.n < s.tick - History + 1
      take == wanted /\ ~old /\ (n = S \/ m.n <= s.tick + History)
      s2 == IF ~take THEN s
            ELSE IF m.n <= s.tick \/ n = S THEN [Apply(s, m.n, m.p, m.goes) EXCEPT !.fed = IF m.n > @ THEN m.n ELSE @]
            ELSE [s EXCEPT !.pending = [on |-> TRUE, n |-> m.n, p |-> m.p, goes |-> m.goes]]
  IN Deliver(c, m, s2, IF wanted /\ old THEN << <<ToHost(n), [type |-> "resync"]>> >> ELSE <<>>, specReady)

(* 'feed' at the spectator: both players' inputs for a tick. One too far ahead to keep means this
   spectator has fallen far behind (its tab was hidden, say): it asks for the host's world instead. *)
RecvFeed(m) ==
  LET s == node[S]
      old == m.t < s.tick - History
      far == m.t + 1 > s.tick + FeedAhead
      s2 == [s EXCEPT !.inp = [q \in {0, 1} |-> [s.inp[q] EXCEPT ![m.t] = m.b[q + 1]]],
                      !.fed = IF m.t + 1 > s.fed THEN m.t + 1 ELSE s.fed]
  IN IF far /\ ~s.awaiting
       THEN Deliver("HS", m, [s EXCEPT !.awaiting = TRUE], << <<"SH", [type |-> "resync"]>> >>, specReady)
     ELSE Deliver("HS", m, IF old \/ far THEN s ELSE s2, <<>>, specReady)

(* 'match' at the spectator (OnlineSession.watchMatch, then startAt). *)
RecvMatch(m) ==
  Deliver("HS", m,
          [node[S] EXCEPT !.tick = m.n, !.fed = m.n, !.paused = m.p, !.goes = m.goes, !.started = TRUE,
                          !.bad = FALSE, !.inp = [q \in {0, 1} |-> NoInputs],
                          !.myH = Empty, !.hostH = {}, !.awaiting = FALSE, !.pending = NoSnap],
          <<>>, specReady)

(* What the guest had scheduled for tick n and later is not played (forgetKeys). *)
Forget(n) == [t \in TickRange |-> IF t >= n THEN {None} ELSE node[H].inp[1][t]]

(* The guest's page or its connection is gone. What it had played is forgotten with it: the host's
   match is the one that goes on. *)
Drop ==
  /\ link = "up" /\ drops < MaxDrops /\ node[H].tick < MaxTick
  /\ link' = "down" /\ drops' = drops + 1
  /\ node' = [node EXCEPT ![G] = [InitNode(G) EXCEPT !.started = FALSE]]
  /\ chan' = [chan EXCEPT !["HG"] = <<>>, !["GH"] = <<>>]
  /\ own' = Empty /\ sent' = 0 /\ earlier' = NothingEarlier /\ moot' = {}
  /\ UNCHANGED <<specReady, joined, hostVars, presses, drifts>>

(* The host notices (OnlineSession.waitForReturn). *)
Hold ==
  /\ link = "down" /\ node[H].tick < MaxTick
  /\ link' = "held"
  /\ IF Company THEN node' = [node EXCEPT ![H].inp[1] = Forget(node[H].tick)] /\ late' = "N" \* (HostTicks.cover)
     ELSE UNCHANGED <<node, late>>
  /\ UNCHANGED <<chan, specReady, joined, keyVars, theirsTo, heard, begun, asked, presses, drifts, drops>>

(* The others have played on for so long that the host would soon lack ticks this guest has yet to hear of: it goes on
   without it (HostTicks.cover). If its connection is still there (Aside), it is then as if it had looked elsewhere (LookAside). *)
Leave ==
  /\ Company /\ link \in {"up", "down"} /\ begun
  /\ node[H].tick >= heard + History - 1
  /\ late' = "N"
  /\ IF Aside /\ link = "up"
       THEN /\ link' = "aside"
            /\ node' = [node EXCEPT ![H].inp[1] = Forget(node[H].tick)]
            /\ UNCHANGED <<chan, keyVars>>
       ELSE /\ link' = "held"
            /\ node' = [node EXCEPT ![G] = [InitNode(G) EXCEPT !.started = FALSE], ![H].inp[1] = Forget(node[H].tick)]
            /\ chan' = [chan EXCEPT !["HG"] = <<>>, !["GH"] = <<>>]
            /\ own' = Empty /\ sent' = 0 /\ earlier' = NothingEarlier /\ moot' = {}
  /\ UNCHANGED <<specReady, joined, theirsTo, heard, begun, asked, presses, drifts, drops>>

(* The host plays on with the computer in the guest's place (OnlineGauntlet.carryOn). It pauses and asks to go on, so
   that it counts down first. (The code leaves out the pause without a countdown, where it makes no difference.) *)
CarryOn ==
  LET t == node[H].tick
      s == [node[H] EXCEPT !.inp[1] = Forget(t)]
      r == IF s.paused THEN [s |-> s, out |-> <<>>] ELSE FullStep([s EXCEPT !.inp[0][t] = {"P"}, !.inp[1][t] = {}], H)
  IN /\ Cover /\ link = "held" /\ t < MaxTick
     /\ link' = "flown" /\ late' = "N"
     /\ node' = [node EXCEPT ![H] = [r.s EXCEPT !.req = "R"]]
     /\ chan' = Send(chan, r.out)
     /\ UNCHANGED <<specReady, joined, keyVars, theirsTo, heard, begun, asked, presses, drifts, drops>>

(* The guest's page is out of sight, and says so: the others play on without it (MeleeRoom.cover). Its page goes on as
   it was once it is looked at again, until it is sent the match. *)
LookAside ==
  /\ Company /\ Aside /\ link = "up" /\ node[G].started /\ presses < MaxPresses
  /\ link' = "aside" /\ presses' = presses + 1
  /\ node' = [node EXCEPT ![H].inp[1] = Forget(node[H].tick)] /\ late' = "N"
  /\ UNCHANGED <<chan, specReady, joined, keyVars, theirsTo, heard, begun, asked, drifts, drops>>

(* The guest is back in its seat: the host pauses for it, starts its ticks afresh (HostTicks.pauseFor, startAt), and
   sends the match as it stands (OnlineSession.sendGame; MeleeRoom.giveBack among others, also to one who only looked elsewhere).
   What else was still on its way between the two, but for the keys, changes nothing then, and is left out. *)
Return ==
  LET s == node[H]
      t == s.tick
      r == IF s.paused \/ Company THEN [s |-> s, out |-> <<>>]
           ELSE FullStep([s EXCEPT !.inp[0][t] = {}, !.inp[1][t] = {"P"}], H)
      n == r.s.tick
  IN /\ link \in {"held", "flown", "aside"} /\ link' = "up"
     /\ link = "flown" => t < MaxTick   \* (a run that the computer flew to its end has nothing to come back to)
     /\ moot' = {}
     /\ earlier' = IF link = "aside" THEN [own |-> own, sent |-> sent] ELSE NothingEarlier
     /\ node' = [node EXCEPT ![H] = IF Company THEN [s EXCEPT !.inp[1] = Forget(t)] \* (HostTicks.rejoin: the others' keys still count)
                                    ELSE [r.s EXCEPT !.inp = [q \in {0, 1} |-> NoInputs], !.req = "N"],
                            ![G] = [InitNode(G) EXCEPT !.started = FALSE]]
     /\ chan' = [Send(chan, r.out) EXCEPT !["HG"] = <<[type |-> "match", n |-> n, p |-> r.s.paused, goes |-> r.s.goes]>>, !["GH"] = <<>>]
     /\ theirsTo' = n /\ heard' = n /\ late' = "N" /\ begun' = Company /\ asked' = "N"
     /\ own' = Empty /\ sent' = n
     /\ UNCHANGED <<specReady, joined, presses, drifts, drops>>

(* 'match' at the returning guest (OnlineSession.watchMatch, then HostTicks.startAt). *)
RecvBack(m) ==
  Deliver("HG", m, [InitNode(G) EXCEPT !.tick = m.n, !.fed = m.n, !.paused = m.p, !.goes = m.goes], <<>>, specReady)

Receive(c) ==
  /\ chan[c] # <<>>
  /\ c \in {"HG", "GH"} => link = "up"   \* (what the host still says to a guest who is gone goes nowhere)
  /\ LET m == Head(chan[c]) IN
       CASE c \in {"HG", "HS"} /\ m.type = "hash" -> RecvHash(c, IF c = "HG" THEN G ELSE S, m)
         [] c \in {"HG", "HS"} /\ m.type = "snap" -> RecvSnap(c, IF c = "HG" THEN G ELSE S, m)
         [] c = "GH" /\ m.type = "resync" ->
              Deliver(c, m, node[H], << <<"HG", [type |-> "snap", n |-> node[H].tick, p |-> node[H].paused, goes |-> node[H].goes]>> >>, specReady)
         \* OnlineSession.fromSpectator: 'resync' gets the world as it is now (sendWorld); 'watch' gets the running match (showGameTo).
         [] c = "SH" /\ m.type = "resync" ->
              Deliver(c, m, node[H], << <<"HS", [type |-> "snap", n |-> node[H].tick, p |-> node[H].paused, goes |-> node[H].goes]>> >>, specReady)
         [] c = "SH" /\ m.type = "watch" ->
              /\ Deliver(c, m, node[H], << <<"HS", [type |-> "match", n |-> node[H].tick, p |-> node[H].paused, goes |-> node[H].goes]>> >>, TRUE)
         [] c = "HS" /\ m.type = "feed"   -> RecvFeed(m)
         [] c = "HS" /\ m.type = "match"  -> RecvMatch(m)
         [] c = "HG" /\ m.type = "match"  -> RecvBack(m)

(* Everyone has played the whole match and every queue is empty. *)
Done ==
  /\ node[H].tick = MaxTick
  \* (A guest lost so late that the host, with the keys it had, still played to the end has no match to come back to.)
  /\ node[G].tick = MaxTick \/ link = "down" \/ (Company /\ link \in {"held", "aside"}) \/ link = "flown"
  /\ \A c \in Chans : chan[c] = <<>> \/ (link \in {"down", "flown", "aside"} /\ c \in {"HG", "GH"})
  /\ ~joined \/ node[S].tick = MaxTick

Next ==
  \/ /\ \/ HostStep \/ HostLooksAway \/ GuestLooksAway \/ Schedule
        \/ \E p \in {H, G} : Press(p)
        \/ RecvKey \/ RecvEarlierKey \/ HearFrom \/ RecvTick
        \/ \E n \in Copies : Follow(n) \/ Drift(n)
        \/ Join
        \/ \E c \in Chans : Receive(c)
     /\ UNCHANGED linkVars
  \/ Drop \/ Hold \/ CarryOn \/ Leave \/ LookAside \/ Return
  \/ Done /\ UNCHANGED vars

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* What must always hold *)

(* Every browser plays the same two inputs at every tick, is paused (or not) after it alike, and has its world move in it or not. *)
InputsAgree ==
  \A a, b \in Nodes, t \in TickRange :
    node[a].played[t] # <<>> /\ node[b].played[t] # <<>> => node[a].played[t] = node[b].played[t]

(* Both players are in the match, and neither has just been lost. *)
Together == link = "up" /\ node[G].started

(* The guest never gets ahead of the host, and the host leaves it behind by no more than it may play alone, the keys
   the guest had sent, and a tick for each thing asked for late (or as the host looked away). *)
LeadBound == Together =>
  /\ node[G].tick <= node[G].fed /\ node[G].fed <= node[H].tick
  /\ node[H].tick <= node[G].tick + (IF Company THEN History ELSE Alone + Ahead + 1 + presses)

(* Whatever the guest asked for last counts, however late it came. (Not what earlier keys of its have taken the
   place of on its return: see RecvEarlierKey.) *)
RequestsCount ==
  link = "up" /\ node[G].started /\ theirsTo = sent /\ late = "N" /\ node[H].tick >= sent =>
    \A t \in TickRange : t \notin moot /\ own[t] \in {"P", "R"} /\ (\A u \in TickRange : u > t => u \in moot \/ own[u] \in {None, "N"}) => asked = own[t]

(* While the host plays on without a guest, nothing it had scheduled or asked for is played, nor once it is back, unless it
   comes again after that (RecvEarlierKey). *)
Without == link \in {"flown", "aside"} \/ (Company /\ link = "held")
LeftIsForgotten == Company \/ Cover =>
  /\ Without => late = "N"
  /\ \A t \in TickRange : t >= node[H].tick /\ (Without \/ t >= theirsTo) => node[H].inp[1][t] = {None}

(* A resync's replay always finds the inputs it needs. *)
ReplayComplete == \A n \in Nodes : ~node[n].broken

(* A snapshot waiting for its tick is never passed by. *)
PendingAhead == \A n \in Copies : node[n].pending.on => node[n].pending.n >= node[n].tick

InFlight(c, type) == \E i \in 1 .. Len(chan[c]) : chan[c][i].type = type

(* Once a copy asks for a resync, the host's world is on its way: the request or the answer is in
   flight, or the answer is waiting for its tick. Otherwise awaitingSnapshot stays set and that copy
   never asks again, however far it drifts. *)
ResyncAnswered ==
  \A n \in Copies :
    node[n].awaiting => node[n].pending.on \/ InFlight(ToHost(n), "resync") \/ InFlight(FromHost(n), "snap")

(* Every tick the guest has yet to hear of is still kept by the host, who sends it again every frame until it is
   acknowledged. Otherwise it waits forever. (A spectator that waits forever shows up as a deadlock: it never reaches Done.) *)
NoLostTicks == Together =>
  \A t \in node[G].fed .. (node[H].tick - 1), q \in {0, 1} : None \notin node[H].inp[q][t]

TypeOK ==
  /\ \A n \in Nodes : node[n].tick \in 0 .. MaxTick
  /\ theirsTo <= sent \/ link # "up" \/ theirsTo <= earlier.sent
  /\ late \in {"N", "P", "R"}
  /\ link \in {"up", "down", "held", "flown", "aside"}
  /\ presses \in 0 .. MaxPresses /\ drifts \in 0 .. MaxDrift
=============================================================================
