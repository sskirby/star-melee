// The host's config editor in an online game: what it saves reaches the guest and the spectators, no match starts
// under rules that are about to change, and a save that takes its time goes where it should, wherever its player is by
// then. The real Game (test/bare-game.ts) hosts, with the editor's own work (src/config-edits.ts) but not its page:
// that is in e2e/online.spec.ts.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { browser, meet, Room } from './room.ts';
import { TWEAKS_KEY, exportTweaks } from '../src/tweaks.ts';
import type { FakeGame } from './fakes/game.ts';
import type { Game } from '../src/main.ts';
import type { TweakFiles } from '../src/types.ts';

const TALON = 'config/ships/talon_interceptor.json';
type Hosted = Room<Game, FakeGame>;
type Talon = Record<string, unknown> & { crew: number; model: object };

const crew = (g: Game | FakeGame) => g.ship('talon_interceptor').crew;
const width = (g: Game | FakeGame) => g.config.game.arena.width;
/** The tweaks saved in this browser. */
const saved = (p: BareGame): TweakFiles => JSON.parse(p.page.localStorage.getItem(TWEAKS_KEY) ?? '{}').files ?? {};

/** This browser hosts, with these tweaks saved, and someone has joined. */
async function hosting({ host = {}, guest }: { host?: TweakFiles; guest?: TweakFiles } = {}) {
  const p = await openGame({ tweaks: host, saved: Object.keys(host).length ? { [TWEAKS_KEY]: JSON.stringify(exportTweaks(host)) } : {} });
  return { p, r: await meet(p.game, await browser(guest)) as Hosted };
}

const { fetch } = globalThis;
let release = () => {};
afterEach(() => release()); // (a test that failed halfway must not hold up the next)

/** From now on no config file arrives, until the returned function is called. One that is given up on fails, as in a browser. */
function holdConfig(): () => void {
  const released = new Promise<void>((resolve) => { release = () => { globalThis.fetch = fetch; resolve(); }; });
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    await new Promise<void>((go, fail) => { void released.then(go); init?.signal?.addEventListener('abort', () => fail(new Error('aborted'))); });
    return fetch(path, init);
  }) as typeof fetch;
  return release;
}

/** Open the editor on the Talon's file. */
async function openTalon(p: BareGame): Promise<void> {
  p.game.openEditor();
  await p.game.editor!.edits.select(TALON);
}
/** Write this as the file that the editor shows. */
function write(p: BareGame, change: (talon: Talon) => object): void {
  const { edits } = p.game.editor!;
  edits.edit(JSON.stringify(change(JSON.parse(edits.text)), null, 2));
}
/** Open the editor, write this as the Talon's file, save, and close the editor at once. The save is done some time after the returned function is called. */
async function saveTalonAndClose(p: BareGame, change: (talon: Talon) => object): Promise<() => void> {
  await openTalon(p);
  const release = holdConfig();
  write(p, change);
  p.game.editor!.edits.save();
  p.game.editor!.close();
  assert.equal(p.game.editor!.saving, true);
  return release;
}
/** The saves are all done. */
async function settled(p: BareGame): Promise<void> {
  for (const end = Date.now() + 10_000; p.game.editor!.saving;) {
    assert.ok(Date.now() < end, 'still saving');
    await new Promise((r) => setImmediate(r));
  }
}
/** Both players ready up while the host's save is under way, and nothing starts. */
function readyMeanwhile(r: Hosted): void {
  r.settle();
  r.ready();
  r.run(5);
  assert.deepEqual([r.host.state, r.guest.state], ['menu', 'menu']);
}
const playing = (r: Hosted) => { r.run(3); assert.deepEqual([r.host.state, r.guest.state], ['playing', 'playing']); };

/** This browser hosts with a wider arena, the guest has a tweak of its own, and a spectator has come: both play by the host's tweaks. */
async function watchedHost() {
  const { p, r } = await hosting({ host: { 'config/game.json': { arena: { width: 3000 } } }, guest: { [TALON]: { crew: 1 } } });
  const watcher = await browser();
  r.watch(watcher);
  await r.until(() => width(watcher) === 3000 && width(r.guest) === 3000, 'both have the host\'s tweaks');
  return { p, r, game: p.game, edits: p.game.editor!.edits, watcher };
}
/** The same with the editor open on a ship, by a host who had said "ready". */
async function editing() {
  const m = await watchedHost();
  m.game.online!.setReady();
  await openTalon(m.p);
  m.r.settle();
  return m;
}
/** The same once the guest has said "ready", for the game as it is, and the host has saved more crew for the ship. */
async function savedShip() {
  const m = await editing();
  m.r.ready();
  write(m.p, (talon) => ({ ...talon, crew: 30 }));
  m.edits.save();
  await settled(m.p);
  return m;
}
/** The same with the editor closed, and the new tweaks with everyone. */
async function sent() {
  const m = await savedShip();
  m.game.editor!.close();
  await m.r.until(() => crew(m.r.guest) === 30 && crew(m.watcher) === 30, 'both have the new ones');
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
  assert.deepEqual(game.picks.map((x) => x.ready), [true, true]);
  assert.deepEqual([game.state, game.overlay], ['menu', 'tweaks']);
});

// (Kept in one: each step of a save, with three screens to set up.)
test('a save in an online game applies without a reload, which would drop it, on top of the host\'s other tweaks', async () => {
  const { p, game, edits } = await editing();
  assert.equal(edits.saveName, 'Save & apply');
  write(p, (talon) => ({ ...talon, crew: 30 }));
  edits.save();
  await settled(p);
  assert.ok(edits.said.text.startsWith('Saved. Sent to your opponent'), edits.said.text);
  assert.deepEqual([crew(game), width(game)], [30, 3000]);
  game.editor!.close();
  p.assertSays('tweaks-note', 'your config tweaks (2 files)');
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

/** The same once the host has saved again, and a "ready" that the guest sent before it had that has arrived. */
async function lateReady() {
  const m = await sent(), { game } = m;
  await game.applyTweaks({ ...game.tweaks.files, 'config/game.json': { arena: { width: 3200 } } });
  const { ship, budget, team } = game.picks[1];
  game.online!.receive({ type: 'pick', ship, ready: true, budget, team, round: game.online!.matches, mode: game.mode, arena: game.arena });
  return m;
}

test('a "ready" that the guest sent before it had the latest tweaks does not count, though it arrives after them', async () => {
  const { game } = await lateReady();
  assert.equal(game.picks[1].ready, false);
});

/** A duel under the new rules. */
async function newDuel() {
  const m = await lateReady(), { r, game, watcher } = m;
  await r.until(() => width(r.guest) === 3200 && width(watcher) === 3200, 'both have those too');
  game.choose(0, 'talon_interceptor');
  r.guest.pick({ ship: 'talon_interceptor' });
  r.settle();
  r.ready();
  r.run(90);
  return m;
}

test('a duel then runs by the new rules on all three screens', async () => {
  const { r } = await newDuel();
  assert.deepEqual(r.all((g) => g.world!.ships.map((s) => s.cfg.crew)), [[30, 30], [30, 30], [30, 30]]);
});

test('someone who arrives in the middle of it gets the host\'s latest tweaks too, and watches in step', async () => {
  const { p, r, game, watcher } = await newDuel(), late = await browser();
  r.watch(late);
  await r.until(() => late.state === 'playing', 'they see the match');
  r.run(150); // over two fingerprint checks
  assert.deepEqual(late.world!.ships.map((s) => s.cfg.crew), [30, 30]);
  assert.ok(late.online!.lock!.tick > game.online!.lock!.tick - 30);
  assert.deepEqual([r.guest, watcher, late].map((g) => g.online!.lock!.resyncs), [0, 0, 0]);
  p.assertSays('net-info', '2 watching');
});

/** How many buttons and boxes of the page can be reached. */
const reachable = (p: BareGame) => p.all('').filter((el) => /^<(button|input)/.test(el)).length - p.all('inert=""').reduce((n, behind) => n + (behind.match(/<(button|input)\b/g) ?? []).length, 0);
/** A host with the config editor open. */
async function hostEditing() {
  const { p } = await hosting();
  await openTalon(p);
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

test('only the host can change the config online', async () => {
  const p = await openGame(), { game } = p;
  assert.equal(p.shows('btn-tweaks'), true);
  const r = await meet(await browser(), game);
  assert.equal(p.shows('btn-tweaks'), false);
  game.openEditor();
  assert.notEqual(game.overlay, 'tweaks');
  game.leaveOnline();
  r.host.leaveOnline();
  const both = await meet<FakeGame, FakeGame, Game>(await browser(), await browser());
  both.watch(game);
  both.settle();
  assert.equal(game.spectating, true);
  assert.equal(p.shows('btn-tweaks'), false);
});

test('teams that no longer fit the budget after the host\'s tweaks are drawn again, on both screens, and the melee starts', async () => {
  const { p, r } = await hosting(), { game } = p;
  game.setMode('melee');
  r.settle();
  const teams = (g: Game | FakeGame) => g.picks.map((pick) => pick.team);
  assert.deepEqual(teams(r.guest), teams(game));
  // Every ship in both teams costs more than a whole budget.
  const before = teams(game).flat(), score = game.config.teams.maxBudget + 1;
  await game.applyTweaks(Object.fromEntries(before.map((id) => [`config/ships/${id}.json`, { score }])));
  await r.until(() => r.guest.online!.configHash === game.online!.configHash, 'the guest has them');
  r.settle();
  for (const team of teams(game)) assert.deepEqual(team.filter((id) => before.includes(id)), [], 'nobody keeps a ship they can\'t afford');
  assert.deepEqual(teams(r.guest), teams(game));
  r.ready();
  playing(r);
});

for (const [most, budget, below] of [[60, 60, 'the usual budget'], [15, 20, 'the least']] as const) {
  test(`a melee starts when tweaks put the most a team may cost below ${below}`, async () => {
    const tweaks = { 'config/teams.json': { maxBudget: most } }, { r } = await hosting({ host: tweaks, guest: tweaks });
    const picks = (g: Game | FakeGame) => g.picks.map(({ budget, team }) => ({ budget, team }));
    r.host.setMode('melee');
    r.settle();
    assert.deepEqual(picks(r.guest), picks(r.host));
    assert.deepEqual(r.host.picks.map((x) => x.budget), [budget, budget]);
    r.ready();
    playing(r);
  });
}

test('a host that is ready for a duel stays ready while the guest loads tweaks that change the teams', async () => {
  const { p, r } = await hosting(), { game } = p, score = game.config.teams.maxBudget + 1;
  game.setMode('melee');
  const teams = game.picks.flatMap((x) => x.team);
  game.setMode('duel');
  r.settle();
  await game.applyTweaks(Object.fromEntries(teams.map((id) => [`config/ships/${id}.json`, { score }])));
  game.online!.setReady();
  await r.until(() => r.guest.online!.configHash === game.online!.configHash, 'the guest has them');
  r.settle();
  r.guest.online!.setReady();
  playing(r);
});

test('the host saves tweaks and closes the editor before they have loaded: no match starts until they apply', async () => {
  const { p, r } = await hosting(), { game } = p;
  const release = await saveTalonAndClose(p, (talon) => ({ ...talon, crew: 30 }));
  readyMeanwhile(r);
  assert.match(p.text('menu'), /Loading your saved tweaks/, 'why nothing starts');
  assert.match(p.text('announcer'), /Loading your saved tweaks/);
  release();
  await r.until(() => crew(game) === 30 && crew(r.guest) === 30 && !game.editor!.saving, 'both have them');
  assert.doesNotMatch(p.text('menu'), /Loading your saved tweaks/);
  // Both players ready up again, for the new rules, with a demo still flying behind the host's picker.
  r.run(5);
  assert.deepEqual([game.state, !!game.world, game.picks[0].ready], ['menu', true, false]);
  r.ready();
  playing(r);
});

test('every way of saving holds back an online match until it is done, and so does each of several saves at once', async () => {
  const { p, r } = await hosting(), { game } = p, { edits } = game.editor!;
  const ways: [name: string, crew: number, save: () => void][] = [
    ['save', 30, () => { write(p, (talon) => ({ ...talon, crew: 30 })); edits.save(); }],
    ['import', 31, () => edits.import(new Blob([JSON.stringify(exportTweaks({ [TALON]: { crew: 31 } }))]))],
    ['reset', crew(game), () => edits.reset()],
  ];
  for (const [name, now, save] of ways) {
    await openTalon(p);
    const release = holdConfig();
    save();
    game.editor!.close();
    readyMeanwhile(r);
    release();
    await r.until(() => crew(game) === now && crew(r.guest) === now && !game.editor!.saving, name);
  }
  // Two saves at once: the first to finish doesn't let a match start under the second.
  const done: (() => void)[] = [];
  const saves = [0, 1].map(() => edits.whileSaving(() => new Promise<void>((resolve) => { done.push(resolve); })));
  readyMeanwhile(r);
  await r.until(() => done.length === 1, 'the first is under way');
  done[0]();
  await saves[0];
  r.run(3);
  assert.equal(game.state, 'menu');
  await r.until(() => done.length === 2, 'the second is under way');
  done[1]();
  await saves[1];
  playing(r);
});

for (const [what, reason] of [['refuses', /model\.color must be a color/], ['can\'t load', /no answer/]] as const) {
  test(`the host closes the editor on tweaks the game ${what}: it is told, and the match waits until it is ready again`, async (t) => {
    const { p, r } = await hosting(), { game } = p, refused = what === 'refuses';
    const late: AbortController[] = []; // (a stalled download is given up on after a while)
    t.mock.method(AbortSignal, 'timeout', () => { const c = new AbortController(); late.push(c); return c.signal; });
    const release = await saveTalonAndClose(p, (talon) => ({ ...talon, crew: 30, ...(refused && { model: { ...talon.model, color: '#not-a-color' } }) }));
    readyMeanwhile(r);
    if (refused) release();
    else {
      await new Promise((done) => setImmediate(done)); // (the last of the files is asked for)
      for (const c of late) c.abort();
    }
    await settled(p);
    release();
    assert.match(p.text('toast'), /Your tweaks were not applied/);
    assert.match(p.text('toast'), reason);
    r.run(5);
    assert.equal(game.state, 'menu');
    assert.deepEqual(game.picks.map((x) => x.ready), [false, true]);
    game.online!.setReady();
    playing(r);
  });
}

test('both players ready while a save that changes nothing for the game loads: the match starts then', async () => {
  const { p, r } = await hosting(), release = await saveTalonAndClose(p, (talon) => talon);
  readyMeanwhile(r);
  release();
  await settled(p);
  playing(r);
});

const talons = (game: Game) => game.startMatch({ ships: ['talon_interceptor', 'talon_interceptor'], humans: [true, true] });
const crews = (game: Game) => game.world!.ships.map((s) => s.cfg.crew);
/** A host who saved, left, and started a match on their own before the save was done, which it is now. `before`: the crew until then. */
async function savedDuringOwnMatch() {
  const { p } = await hosting(), { game } = p, before = crew(game);
  const release = await saveTalonAndClose(p, (talon) => ({ ...talon, crew: 30 }));
  game.leaveOnline();
  talons(game);
  release();
  await settled(p);
  return { p, game, before };
}

test('a match that the host starts on their own while tweaks load plays on as it was', async () => {
  const { p, game, before } = await savedDuringOwnMatch();
  assert.equal(game.tweaks.tweaked, 1);
  p.tick(10);
  assert.equal(game.state, 'playing');
  assert.deepEqual(crews(game), [before, before]);
});

test('the next match has the tweaks that loaded during the last one', async () => {
  const { game } = await savedDuringOwnMatch();
  talons(game); // as a rematch does
  assert.deepEqual(crews(game), [30, 30]);
});

test('tweaks that load during a match that the player then quits apply in the picker', async () => {
  const { game } = await savedDuringOwnMatch();
  talons(game);
  await game.applyTweaks({ [TALON]: { crew: 31 } });
  assert.equal(crew(game), 30);
  game.quitMatch();
  assert.equal(crew(game), 31);
});

test('tweaks that load in the picker apply at once, with the menu\'s demo still flying', async () => {
  const { game } = await savedDuringOwnMatch();
  game.quitMatch();
  await game.applyTweaks({ [TALON]: { crew: 32 } });
  assert.equal(crew(game), 32);
  assert.ok(game.world);
});

test('a host that joins another game while its tweaks load plays with that host\'s config, and has its own tweaks back after', async () => {
  const { p, r } = await hosting(), { game } = p;
  const release = await saveTalonAndClose(p, (talon) => ({ ...talon, crew: 30 }));
  game.leaveOnline();
  r.settle();
  // Now it is a guest. That takes the config files too, so let them through and hold back only the applying of the save.
  let go = () => {};
  const { edits } = game.editor!, { apply } = edits;
  edits.apply = async (files) => { await new Promise<void>((resolve) => { go = resolve; }); return apply(files); };
  release();
  await meet(await browser({ [TALON]: { crew: 7 } }), game);
  assert.equal(crew(game), 7);
  go();
  await settled(p);
  assert.equal(game.ownConfig.ships.find((s) => s.id === 'talon_interceptor')!.crew, 30);
  assert.equal(crew(game), 7);
  game.leaveOnline();
  assert.equal(crew(game), 30);
});

test('tweaks reset while an earlier save is still loading stay reset', async () => {
  const { p, r } = await hosting(), { game } = p, { edits } = game.editor!, before = crew(game);
  const release = await saveTalonAndClose(p, (talon) => ({ ...talon, crew: 30 }));
  game.openEditor();
  edits.reset();
  release();
  await settled(p);
  assert.equal(crew(game), before);
  assert.deepEqual(saved(p), {});
  await r.until(() => r.guest.online!.configHash === game.online!.configHash, 'the guest has them');
  assert.equal(crew(r.guest), before);
  assert.equal(JSON.parse(edits.text).crew, before);
});

/** A host who saved, then edited the file again before that save was done, which it is now. `text`: what they had written. */
async function editedDuringSave() {
  const { p } = await hosting(), { edits } = p.game.editor!;
  const release = await saveTalonAndClose(p, (talon) => ({ ...talon, crew: 30 }));
  p.game.openEditor();
  await new Promise((r) => setImmediate(r)); // (the editor has read this file before)
  assert.equal(edits.loading, false);
  write(p, (talon) => ({ ...talon, mass: 9.5 }));
  const { text } = edits;
  release();
  await settled(p);
  return { p, edits, text };
}

test('edits made while an earlier save is still loading stay in the editor, unsaved', async () => {
  const { p, edits, text } = await editedDuringSave();
  assert.ok(edits.said.text.startsWith('Saved. Sent to your opponent'), edits.said.text);
  assert.equal(edits.text, text);
  assert.deepEqual([...edits.drafts.keys()], [TALON]);
  assert.deepEqual(saved(p), { [TALON]: { crew: 30 } });
});

test('edits made during a save are saved by the next one, with what that one saved', async () => {
  const { p, edits } = await editedDuringSave();
  edits.save();
  await settled(p);
  assert.deepEqual(saved(p), { [TALON]: { crew: 30, mass: 9.5 } });
  assert.equal(edits.drafts.size, 0);
});

/** How often the editor has had the page loaded afresh, which would take its player out of the game. */
const reloads = (p: BareGame) => (p.game.editor as unknown as { reloads: number }).reloads;
/** The save is on both screens. */
const onBoth = (r: Hosted, now: number) => r.until(() => crew(r.host) === now && crew(r.guest) === now, `both have ${now}`);
/** A save by a player who is not online, not done until `release` is called. */
async function savingOffline(more: number) {
  const p = await openGame(), release = await saveTalonAndClose(p, (talon) => ({ ...talon, crew: more }));
  return { p, game: p.game, release };
}
/** The same by a host, who then leaves. */
async function savingAsHostWhoLeaves(more: number) {
  const p = await openGame();
  await meet(p.game, await browser());
  const release = await saveTalonAndClose(p, (talon) => ({ ...talon, crew: more }));
  p.game.leaveOnline();
  return { p, game: p.game, release };
}

test('a save that finishes once its host has left, looked into the editor and hosts again, reaches the new guest without a reload', async () => {
  const { p, game, release } = await savingAsHostWhoLeaves(30);
  game.openEditor();
  game.editor!.close();
  const r = new Room(game, await browser());
  release();
  await onBoth(r, 30);
  assert.equal(reloads(p), 0);
});

test('a save that finishes once its host has left applies in the menu, without a reload', async () => {
  const { p, game, release } = await savingAsHostWhoLeaves(29);
  release();
  await settled(p);
  assert.equal(crew(game), 29);
  assert.equal(reloads(p), 0);
});

test('a save made offline that finishes once its player hosts reaches the guest, without a reload', async () => {
  const { p, game, release } = await savingOffline(31), r = new Room(game, await browser());
  release();
  await onBoth(r, 31);
  assert.equal(reloads(p), 0);
});

test('a save that finishes during a match of its player\'s own leaves it be, and applies in the menu after it', async () => {
  const { p, game, release } = await savingOffline(32);
  game.startMatch();
  release();
  await settled(p);
  assert.equal(game.state, 'playing');
  game.quitMatch();
  assert.equal(crew(game), 32);
  assert.equal(reloads(p), 0);
});

test('a save that finishes with the Play online dialog open applies and leaves the dialog up', async () => {
  const { p, game, release } = await savingOffline(33);
  void game.lobby.open();
  release();
  await settled(p);
  assert.equal(crew(game), 33);
  assert.equal(p.shows('btn-host'), true);
  assert.equal(reloads(p), 0);
});

// Some settings need the page loaded afresh.
test('with the editor closed, the game itself says that a tweak takes effect on the next load, and does not reload', async () => {
  const p = await openGame();
  await p.game.applyTweaks({ 'config/sound.json': { masterVolume: 0.1 } });
  p.assertSays('toast', 'take effect when you next load the page');
  assert.equal(reloads(p), 0);
});
