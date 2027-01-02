// The host's config editor in an online game: what it saves reaches the guest and the spectators, no match starts
// while it is open. The real Game (integration/support/bare-game.ts) hosts, with the editor's own work (src/editor/config-edits.ts) but not its page:
// that is in e2e/online/online.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { browser, meet, shipped, type Room } from '../../unit/src/online/room.ts';
import { TWEAKS_KEY, exportTweaks } from '../../src/config/tweaks.ts';
import type { FakeGame } from '../../unit/src/online/fakes/game.ts';
import type { Game } from '../../src/app/main.ts';
import type { TweakFiles } from '../../src/config/types.ts';
import { TALON, pickOf } from '../../unit/src/online/online-room.ts';
import { PLAYER_1 } from '../../src/config/players.ts';

type Hosted = Room<Game, FakeGame>;
type Talon = Record<string, unknown> & { crew: number; model: object };

const crew = (g: Game | FakeGame) => g.ship('talon_interceptor').crew;
const width = (g: Game | FakeGame) => g.config.game.arena.width;
/** The tweaks saved in this browser. */
const saved = (p: BareGame): TweakFiles => JSON.parse(p.page.localStorage.getItem(TWEAKS_KEY) ?? '{}').files ?? {};

/** This browser hosts, with these tweaks saved, and someone has joined. */
async function hosting({ host = {}, guest }: { host?: TweakFiles; guest?: TweakFiles } = {}) {
  const p = await openGame({
    tweaks: host,
    saved: Object.keys(host).length ? { [TWEAKS_KEY]: JSON.stringify(exportTweaks(host)) } : {},
  });
  return { p, r: (await meet(p.game, await browser(guest))) as Hosted };
}

/** Open the editor on the Talon's file. */
function openTalon(p: BareGame): void {
  p.game.openEditor();
  p.game.editor!.edits.select(TALON);
}
/** Write this as the file that the editor shows. */
function write(p: BareGame, change: (talon: Talon) => object): void {
  const { edits } = p.game.editor!;
  edits.edit(JSON.stringify(change(JSON.parse(edits.text)), null, 2));
}
/** A few frames on, the match is under way on both screens. */
const assertPlays = (r: Hosted) => {
  r.run(3);
  assert.deepEqual([r.host.state, r.guest.state], ['playing', 'playing']);
};

/** This browser hosts with a wider arena, the guest has a tweak of its own, and a spectator has come: both play by the host's tweaks. */
async function watchedHost() {
  const { p, r } = await hosting({
    host: { 'config/game.json': { arena: { width: 3000 } } },
    guest: { [TALON]: { crew: 1 } },
  });
  const watcher = await browser();
  r.watch(watcher);
  r.settleTo(() => width(watcher) === 3000 && width(r.guest) === 3000, "both have the host's tweaks");
  return { p, r, game: p.game, edits: p.game.editor!.edits, watcher };
}
/** The same with the editor open on a ship, by a host who had said "ready". */
async function editing() {
  const m = await watchedHost();
  m.game.online!.setReady();
  openTalon(m.p);
  m.r.settle();
  return m;
}
/** The same once the guest has said "ready", for the game as it is, and the host has saved more crew for the ship. */
async function savedShip() {
  const m = await editing();
  m.r.ready();
  write(m.p, (talon) => ({ ...talon, crew: 30 }));
  m.edits.save();
  return m;
}
/** The same with the editor closed, and the new tweaks with everyone. */
async function sent() {
  const m = await savedShip();
  m.game.closeEditor();
  m.r.settleTo(() => crew(m.r.guest) === 30 && crew(m.watcher) === 30, 'both have the new ones');
  return m;
}

test('a host with others in the room has no button to play online', async () => {
  const { p } = await watchedHost();
  assert.equal(p.shows('btn-online'), false);
});

test('opening the config editor takes back the host\'s "ready", and no match starts while it is open', async () => {
  const { r, game } = await editing();
  assert.equal(game.picks[0].ready, false);
  r.ready(); // (the guest for the game as it is, and the host by hand)
  r.run(5);
  assert.deepEqual(
    game.picks.map((x) => x.ready),
    [true, true],
  );
  assert.deepEqual([game.state, game.overlay], ['menu', 'tweaks']);
});

// (Kept in one: each step of a save, with three screens to set up.)
test("a save in an online game applies without a reload, which would drop it, on top of the host's other tweaks", async () => {
  const { p, game, edits } = await editing();
  assert.equal(edits.saveName, 'Save & apply');
  write(p, (talon) => ({ ...talon, crew: 30 }));
  edits.save();
  assert.ok(edits.said.text.startsWith('Saved. Sent to your opponent'), edits.said.text);
  assert.deepEqual([crew(game), width(game)], [30, 3000]);
  game.closeEditor();
  game.openSidePage('settings');
  p.assertSays('tweaks-note', '2 files changed.');
});

test('what the host saves reaches the guest and the spectator, who are told of it', async () => {
  const { r, watcher } = await sent();
  assert.deepEqual([width(r.guest), width(watcher)], [3000, 3000]);
  assert.match(r.guest.toastText!, /host changed the config/);
});

test('a save takes back the guest\'s "ready", which was for the old rules', async () => {
  const { r, game } = await sent();
  assert.equal(game.picks[1].ready, false);
  game.online!.setReady();
  r.run(5);
  assert.equal(game.state, 'menu');
});

/** The guest's "ready", for the pick that the host has of them, arrives. */
function guestReadyArrives(game: Game): void {
  const { ship, budget, team } = game.picks[1];
  game.online!.receive(pickOf(game as unknown as FakeGame, { ship, ready: true, budget, team }));
}
/** The same once the host has saved again, and a "ready" that the guest sent before it had that has arrived. */
async function lateReady() {
  const m = await sent(),
    { game } = m;
  game.applyTweaks({ ...game.tweaks.files, 'config/game.json': { arena: { width: 3200 } } });
  guestReadyArrives(game);
  return m;
}

test('a "ready" that the guest sent before it had the latest tweaks does not count, though it arrives after them', async () => {
  const { game } = await lateReady();
  assert.equal(game.picks[1].ready, false);
});

/** A duel under the new rules. */
async function newDuel() {
  const m = await lateReady(),
    { r, game, watcher } = m;
  r.settleTo(() => width(r.guest) === 3200 && width(watcher) === 3200, 'both have those too');
  game.choose(PLAYER_1, 'talon_interceptor');
  r.guest.pick({ ship: 'talon_interceptor' });
  r.settle();
  r.ready();
  r.run(90);
  return m;
}

test('a duel then runs by the new rules on all three screens', async () => {
  const { r } = await newDuel();
  assert.deepEqual(
    r.all((g) => g.world!.ships.map((s) => s.cfg.crew)),
    [
      [30, 30],
      [30, 30],
      [30, 30],
    ],
  );
});

test("someone who arrives in the middle of it gets the host's latest tweaks too, and watches in step", async () => {
  const { p, r, game, watcher } = await newDuel(),
    late = await browser();
  r.watch(late);
  r.settleTo(() => late.state === 'playing', 'they see the match');
  r.run(150); // over two fingerprint checks
  assert.deepEqual(
    late.world!.ships.map((s) => s.cfg.crew),
    [30, 30],
  );
  assert.ok(late.online!.fight.hostTicks!.tick > game.online!.fight.hostTicks!.tick - 30);
  assert.deepEqual(
    [r.guest, watcher, late].map((g) => g.online!.fight.hostTicks!.resyncs),
    [0, 0, 0],
  );
  p.assertSays('net-info', '2 watching');
});

/** How many buttons and boxes of the page can be reached. */
const reachable = (p: BareGame) =>
  p.all('').filter((el) => /^<(button|input)/.test(el)).length -
  p.all('inert=""').reduce((n, behind) => n + (behind.match(/<(button|input)\b/g) ?? []).length, 0);
/** A host with the config editor open. */
async function hostEditing() {
  const { p } = await hosting();
  openTalon(p);
  return p;
}

test('with the config editor open, nothing behind it can be reached, such as Leave', async () => {
  const p = await hostEditing();
  assert.equal(p.shows('btn-leave'), true);
  assert.equal(reachable(p), 0);
});

test('behind the editor a screen reader still hears of the room, and the note that lies over it still stops a finger', async () => {
  const behind = (await hostEditing()).html('inert=""');
  assert.ok(!behind.includes('id="announcer"'), behind);
  assert.ok(!behind.includes('id="rotate-note"'), behind);
});

test('closing the config editor lets everything be reached again', async () => {
  const p = await hostEditing();
  p.game.closeEditor();
  assert.ok(reachable(p) > 0);
});

/** The host is changing a ship, not saved yet, as the guest leaves. */
async function guestLeavesWhileHostEdits() {
  const { p, r } = await hosting();
  openTalon(p);
  write(p, (talon) => ({ ...talon, crew: 30 }));
  r.guest.goingOnline.leave();
  r.settle();
  return { p, r, game: p.game };
}

test('a guest who leaves does not close the editor under a host with unsaved changes', async () => {
  const { game } = await guestLeavesWhileHostEdits();
  assert.equal(game.online!.waiting, true);
  assert.deepEqual([game.overlay, game.editsUnsaved], ['tweaks', true]);
});

test('a guest who leaves does not end an import that the host is picking sides in', async () => {
  const { p, r } = await hosting({ host: { [TALON]: { crew: 30 } } }),
    { edits } = p.game.editor!;
  openTalon(p);
  await edits.import(new Blob([JSON.stringify(exportTweaks({ [TALON]: { crew: 31 } }))]));
  edits.pickAll('theirs');
  r.guest.goingOnline.leave();
  r.settle();
  assert.equal(p.game.overlay, 'tweaks');
  edits.finishImport();
  assert.equal(edits.saved[TALON].crew, 31);
});

test('the spectators hear at once of a guest who leaves a host with unsaved changes', async () => {
  const { r, watcher, p } = await editing();
  write(p, (talon) => ({ ...talon, crew: 30 }));
  r.guest.goingOnline.leave();
  r.settle();
  assert.equal(p.game.overlay, 'tweaks');
  assert.ok(watcher.toastText!.startsWith('The other player left.'), watcher.toastText!);
});

test('the online dialog that comes up as the editor closes takes no second Esc right away', async () => {
  const { p, game } = await guestLeavesWhileHostEdits();
  p.tick(60);
  game.closeEditor();
  p.press('Escape');
  assert.equal(game.overlay, 'online');
});

test('a save with nobody in the room does not say that it went to an opponent', async () => {
  const { game } = await guestLeavesWhileHostEdits();
  game.editor!.edits.save();
  assert.equal(game.editor!.edits.said.text, 'Saved. Whoever joins you plays with them.');
});

/** The host's room is gone for good, as the guest leaves and its code no longer works. */
async function roomGoneWhileHostEdits() {
  const { p, r } = await hosting();
  openTalon(p);
  write(p, (talon) => ({ ...talon, crew: 30 }));
  r.hostLink.broker = 'gone';
  r.guest.goingOnline.leave();
  r.settle();
  return { p, game: p.game };
}

test('a room that ends does not close the editor under a host with unsaved changes', async () => {
  const { game } = await roomGoneWhileHostEdits();
  assert.deepEqual([game.online, game.overlay, game.editsUnsaved], [null, 'tweaks', true]);
});

test('why the room ended is told once the editor closes', async () => {
  const { p, game } = await roomGoneWhileHostEdits();
  assert.equal(game.toastText, null);
  game.closeEditor();
  p.assertSays('toast', 'Your room code has stopped working too');
});

test('a host whose room is gone saves as anyone does who is not online: with a reload', async () => {
  const { p, game } = await roomGoneWhileHostEdits();
  assert.equal(game.editor!.edits.saveName, 'Save & reload');
  game.editor!.edits.save();
  assert.equal(reloads(p), 1);
});

test('a host whose guest left meanwhile waits for the next one once the editor closes', async () => {
  const { game } = await guestLeavesWhileHostEdits();
  game.closeEditor();
  assert.equal(game.overlay, 'online');
});

test('a guest who joins does not close the editor under a host with unsaved changes', async () => {
  const { r, game } = await guestLeavesWhileHostEdits();
  r.join(await browser());
  r.settle();
  assert.equal(game.online!.waiting, false);
  assert.deepEqual([game.overlay, game.editsUnsaved], ['tweaks', true]);
});

test("a guest has no way to change the config of the host's game", async () => {
  const p = await openGame(),
    { game } = p;
  await meet(await browser(), game);
  game.openSidePage('settings');
  assert.equal(p.shows('btn-tweaks'), false);
  game.openEditor();
  assert.notEqual(game.overlay, 'tweaks');
});

test('a spectator has no button to change the config', async () => {
  const p = await openGame(),
    { game } = p,
    r = await meet<FakeGame, FakeGame, Game>(await browser(), await browser());
  r.watch(game);
  r.settle();
  assert.equal(game.spectating, true);
  game.openSidePage('settings');
  assert.equal(p.shows('btn-tweaks'), false);
});

/** Tweaks that make each of these ships cost more than a whole budget. */
const pricedOut = (game: Game, ids: string[]): TweakFiles => {
  const score = game.config.teams.maxBudget + 1;
  return Object.fromEntries(ids.map((id) => [`config/ships/${id}.json`, { score }]));
};
/** The guest has the tweaks that the host has just applied. */
function guestGetsTweaks(r: Hosted): void {
  r.settleTo(() => r.guest.online!.sameGame.fingerprint === r.host.online!.sameGame.fingerprint, 'the guest has them');
  r.settle();
}

test("teams that no longer fit the budget after the host's tweaks are drawn again, on both screens, and the melee starts", async () => {
  const { p, r } = await hosting(),
    { game } = p;
  game.setMode('melee');
  r.settle();
  const teams = (g: Game | FakeGame) => g.picks.map((pick) => pick.team);
  assert.deepEqual(teams(r.guest), teams(game));
  const before = teams(game).flat();
  game.applyTweaks(pricedOut(game, before));
  guestGetsTweaks(r);
  for (const team of teams(game))
    assert.deepEqual(
      team.filter((id) => before.includes(id)),
      [],
      "nobody keeps a ship they can't afford",
    );
  assert.deepEqual(teams(r.guest), teams(game));
  r.ready();
  assertPlays(r);
});

for (const [most, budget, below] of [
  [60, 60, 'the usual budget'],
  [15, 20, 'the least'],
] as const) {
  test(`a melee starts when tweaks put the most a team may cost below ${below}`, async () => {
    const tweaks = { 'config/teams.json': { maxBudget: most } },
      { r } = await hosting({ host: tweaks, guest: tweaks });
    const picks = (g: Game | FakeGame) => g.picks.map(({ budget, team }) => ({ budget, team }));
    r.host.setMode('melee');
    r.settle();
    assert.deepEqual(picks(r.guest), picks(r.host));
    assert.deepEqual(
      r.host.picks.map((x) => x.budget),
      [budget, budget],
    );
    r.ready();
    assertPlays(r);
  });
}

test('a host that is ready for a duel stays ready when its tweaks change the teams', async () => {
  const { p, r } = await hosting(),
    { game } = p;
  game.setMode('melee');
  const teams = game.picks.flatMap((x) => x.team);
  game.setMode('duel');
  r.settle();
  game.applyTweaks(pricedOut(game, teams));
  game.online!.setReady();
  guestGetsTweaks(r);
  r.guest.online!.setReady();
  assertPlays(r);
});

/** The file that a player gets by exporting these tweaks. */
const tweaksFile = (files: TweakFiles) => new Blob([JSON.stringify(exportTweaks(files))]);

test('an import whose file has been read only after the host closed the editor changes nothing, as a match may be on', async () => {
  const { p, r } = await hosting(),
    { game } = p,
    before = crew(game);
  openTalon(p);
  const imported = game.editor!.edits.import(tweaksFile({ [TALON]: { crew: 31 } }));
  game.closeEditor();
  r.settle();
  r.ready();
  assertPlays(r);
  await imported;
  assertPlays(r);
  assert.equal(crew(game), before);
  assert.deepEqual(saved(p), {});
});

test('what the host imports reaches the guest, without a reload', async () => {
  const { p, r } = await hosting();
  openTalon(p);
  await p.game.editor!.edits.import(tweaksFile({ [TALON]: { crew: 31 } }));
  onBoth(r, 31);
  assert.equal(reloads(p), 0);
});

test('a reset by the host reaches the guest, without a reload', async () => {
  const { p, r } = await hosting({ host: { [TALON]: { crew: 30 } } });
  onBoth(r, 30);
  openTalon(p);
  p.game.editor!.edits.reset();
  onBoth(r, shipped.ships.find((s) => s.id === 'talon_interceptor')!.crew);
  assert.equal(reloads(p), 0);
});

test('tweaks that the game refuses are not saved or sent, and the editor says why', async () => {
  const { p, r } = await hosting(),
    { game } = p,
    { edits } = game.editor!,
    { fingerprint } = game.online!.sameGame;
  openTalon(p);
  write(p, (talon) => ({ ...talon, crew: 30, model: { ...talon.model, color: '#not-a-color' } }));
  edits.save();
  r.settle();
  assert.ok(edits.said.text.includes('model.color must be a color'), edits.said.text);
  assert.deepEqual(saved(p), {});
  assert.deepEqual(
    [game.online!.sameGame.fingerprint, r.guest.online!.sameGame.fingerprint],
    [fingerprint, fingerprint],
  );
});

test('a save that changes nothing for the game leaves the guest ready', async () => {
  const { p, r } = await hosting(),
    { game } = p;
  openTalon(p);
  r.settle();
  r.guest.online!.setReady();
  r.settle();
  write(p, (talon) => talon);
  game.editor!.edits.save();
  assert.equal(game.picks[1].ready, true);
  game.closeEditor();
  game.online!.setReady();
  assertPlays(r);
});

/** How often the editor has had the page loaded afresh, which would take its player out of the game. */
const reloads = (p: BareGame) => (p.game.editor as unknown as { reloads: number }).reloads;
/** This is what both screens play with. */
const onBoth = (r: Hosted, now: number) =>
  r.settleTo(() => crew(r.host) === now && crew(r.guest) === now, `both have ${now}`);

test('the host is told that a tweak to the sound takes effect on the next load', async () => {
  const { p } = await hosting();
  openTalon(p);
  assert.ok(
    p.game
      .applyTweaks({ 'config/sound.json': { masterVolume: 0.1 } })
      .endsWith('take effect when you next load the page.'),
  );
  assert.equal(reloads(p), 0);
});

test('the host is told that a tweak to the connection takes effect on the next load', async () => {
  const { p } = await hosting();
  assert.ok(
    p.game
      .applyTweaks({ 'config/net.json': { pingSeconds: shipped.net.pingSeconds / 2 } })
      .endsWith('take effect when you next load the page.'),
  );
});

test('a host in a gauntlet is told that its tweaks went to its partner', async () => {
  const { p, r } = await hosting();
  p.game.setMode('gauntlet');
  r.settle();
  assert.equal(p.game.applyTweaks({ [TALON]: { crew: 30 } }), 'Sent to your partner and anyone watching.');
});

test("the editor's list has the new name of a ship that the host has renamed", async () => {
  const { p } = await hosting();
  openTalon(p);
  write(p, (talon) => ({ ...talon, name: 'Falcon' }));
  p.game.editor!.edits.save();
  assert.equal(p.game.editor!.edits.fileList().find((f) => f.path === TALON)?.label, 'Falcon');
});

test('fights under what the host has saved count as tweaked, also once it has left the room', async () => {
  const { p } = await hosting(),
    { game } = p;
  assert.equal(game.fightTweaked, 'no');
  game.applyTweaks({ [TALON]: { crew: 30 } });
  assert.equal(game.fightTweaked, 'yes');
  game.goingOnline.leave();
  assert.equal(game.fightTweaked, 'yes');
});

test('a host who came without its tweaks plays with what it saves, and the settings say so', async () => {
  const { p } = await hosting(),
    { game } = p;
  game.tweaks = { files: {}, tweaked: 0, tweaksOff: true, saved: 2 }; // as after ?notweaks
  game.openSidePage('settings');
  p.assertSays('tweaks-note', 'Yours are off for this visit.');
  game.applyTweaks({ [TALON]: { crew: 30 } });
  game.render();
  p.assertSays('tweaks-note', '1 file changed.');
});

test('a host who has left the room saves with a reload, as anyone on their own', async () => {
  const { p } = await hosting(),
    { game } = p;
  openTalon(p);
  game.closeEditor();
  game.goingOnline.leave();
  openTalon(p);
  write(p, (talon) => ({ ...talon, crew: 30 }));
  game.editor!.edits.save();
  assert.equal(game.editor!.edits.said.text, 'Saved. Reloading...');
  assert.equal(reloads(p), 1);
});

test('a ship that the host has copied and saved is picked for the host on both screens', async () => {
  const { p, r } = await hosting();
  openTalon(p);
  p.game.editor!.edits.copyShip('mine');
  p.game.editor!.edits.save();
  r.settle();
  assert.deepEqual([p.game.picks[0].ship, r.guest.picks[0].ship], ['mine', 'mine']);
});

test('a ship that the host has copied and given another id is picked by that id', async () => {
  const { p } = await hosting();
  openTalon(p);
  p.game.editor!.edits.copyShip('mine');
  write(p, (talon) => ({ ...talon, id: 'other' }));
  p.game.editor!.edits.save();
  assert.equal(p.game.picks[0].ship, 'other');
});
