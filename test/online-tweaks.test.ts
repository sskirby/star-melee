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

test('the host changes its tweaks after the others joined: the guest and spectators get them, and so does a spectator who arrives mid-match', async () => {
  const { p, r } = await hosting({ host: { 'config/game.json': { arena: { width: 3000 } } }, guest: { [TALON]: { crew: 1 } } });
  const { game } = p, { edits } = game.editor!, watcher = await browser();
  r.watch(watcher);
  await r.until(() => width(watcher) === 3000 && width(r.guest) === 3000, 'both have the host\'s tweaks');
  assert.equal(p.shows('btn-online'), false);

  // The host is ready, then opens the editor: that takes back its "ready", so no match starts while it edits,
  // even when the guest readies (for the game as it is) and the host presses ready by hand.
  game.online!.setReady();
  await openTalon(p);
  r.settle();
  assert.equal(game.picks[0].ready, false);
  r.ready();
  r.run(5);
  assert.deepEqual(game.picks.map((x) => x.ready), [true, true]);
  assert.deepEqual([game.state, game.overlay], ['menu', 'tweaks']);

  // It changes a ship and saves: applied here without reloading (that would drop the game).
  assert.equal(edits.saveName, 'Save & apply');
  write(p, (talon) => ({ ...talon, crew: 30 }));
  edits.save();
  await settled(p);
  assert.match(edits.said.text, /^Saved\. Sent to your opponent/);
  assert.deepEqual([crew(game), width(game)], [30, 3000], 'the tweaks it had are kept');
  game.editor!.close();
  assert.match(p.text('tweaks-note'), /your config tweaks \(2 files\)/);
  await r.until(() => crew(r.guest) === 30 && crew(watcher) === 30, 'both have the new ones');
  assert.deepEqual([width(r.guest), width(watcher)], [3000, 3000]);
  assert.match(r.guest.toastText!, /host changed the config/);

  // The guest's "ready" was for the old rules: the host readying doesn't start a match on it.
  assert.equal(game.picks[1].ready, false);
  game.online!.setReady();
  r.run(5);
  assert.equal(game.state, 'menu');
  // Nor does a "ready" the guest sent before it had the latest tweaks count, though it arrives after they were sent.
  await game.applyTweaks({ ...game.tweaks.files, 'config/game.json': { arena: { width: 3200 } } });
  const { ship, budget, team } = game.picks[1];
  game.online!.receive({ type: 'pick', ship, ready: true, budget, team, round: game.online!.matches, mode: game.mode, hazards: game.hazardLevel });
  assert.equal(game.picks[1].ready, false);
  await r.until(() => width(r.guest) === 3200 && width(watcher) === 3200, 'both have those too');

  // Ready again, a duel starts on all three screens under the new rules, and stays in sync.
  game.choose(0, 'talon_interceptor');
  r.guest.pick({ ship: 'talon_interceptor' });
  r.settle();
  r.ready();
  r.run(90);
  assert.deepEqual(r.all((g) => g.world!.ships.map((s) => s.cfg.crew)), [[30, 30], [30, 30], [30, 30]]);
  // Someone who arrives mid-match gets the host's latest tweaks too, and watches in step.
  const late = await browser();
  r.watch(late);
  await r.until(() => late.state === 'playing', 'they see the match');
  r.run(150); // over two fingerprint checks
  assert.deepEqual(late.world!.ships.map((s) => s.cfg.crew), [30, 30]);
  assert.ok(late.online!.lock!.tick > game.online!.lock!.tick - 30);
  assert.deepEqual([r.guest, watcher, late].map((g) => g.online!.lock!.resyncs), [0, 0, 0]);
  assert.match(p.text('net-info'), /2 watching/);
});

test('with the config editor open, nothing behind it can be reached, such as Leave; closed, everything can again', async () => {
  const { p } = await hosting();
  const reachable = () => p.all('').filter((el) => /^<(button|input)/.test(el)).length - p.all('inert=""').reduce((n, behind) => n + (behind.match(/<(button|input)\b/g) ?? []).length, 0);
  assert.equal(p.shows('btn-leave'), true);
  assert.ok(reachable() > 0);
  await openTalon(p);
  assert.equal(p.shows('btn-leave'), true);
  assert.equal(reachable(), 0);
  assert.ok(!p.html('inert=""').includes('id="announcer"'), 'what a screen reader hears of the room is still read out');
  assert.ok(!p.html('inert=""').includes('id="rotate-note"'), 'the note that lies over the editor still stops a finger');
  p.game.closeEditor();
  assert.ok(reachable() > 0);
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

test('teams that no longer fit the budget after the host\'s tweaks are drawn again, on both screens, and the battle starts', async () => {
  const { p, r } = await hosting(), { game } = p;
  game.setMode('team');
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
  test(`a team battle starts when tweaks put the most a team may cost below ${below}`, async () => {
    const tweaks = { 'config/teams.json': { maxBudget: most } }, { r } = await hosting({ host: tweaks, guest: tweaks });
    const picks = (g: Game | FakeGame) => g.picks.map(({ budget, team }) => ({ budget, team }));
    r.host.setMode('team');
    r.settle();
    assert.deepEqual(picks(r.guest), picks(r.host));
    assert.deepEqual(r.host.picks.map((x) => x.budget), [budget, budget]);
    r.ready();
    playing(r);
  });
}

test('a host that is ready for a duel stays ready while the guest loads tweaks that change the teams', async () => {
  const { p, r } = await hosting(), { game } = p, score = game.config.teams.maxBudget + 1;
  await game.applyTweaks(Object.fromEntries(game.picks.flatMap((x) => x.team).map((id) => [`config/ships/${id}.json`, { score }])));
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

test('the host\'s game ends while its tweaks load: a match it starts on its own plays on, and the next one has them', async () => {
  const { p } = await hosting(), { game } = p, before = crew(game);
  const release = await saveTalonAndClose(p, (talon) => ({ ...talon, crew: 30 }));
  const crews = () => game.world!.ships.map((s) => s.cfg.crew);
  const start = () => game.startMatch({ ships: ['talon_interceptor', 'talon_interceptor'], humans: [true, true] });
  game.leaveOnline();
  start();
  release();
  await settled(p);
  assert.equal(game.tweaks.tweaked, 1);
  p.tick(10);
  assert.equal(game.state, 'playing');
  assert.deepEqual(crews(), [before, before]);
  start(); // as a rematch does
  assert.deepEqual(crews(), [30, 30]);
  // Loaded during a match the player then quits, they apply in the picker; loaded in the picker, at once.
  await game.applyTweaks({ [TALON]: { crew: 31 } });
  assert.equal(crew(game), 30);
  game.quitMatch();
  assert.equal(crew(game), 31);
  await game.applyTweaks({ [TALON]: { crew: 32 } });
  assert.equal(crew(game), 32);
  assert.ok(game.world, 'the menu\'s demo');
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

test('edits made while an earlier save is still loading are kept, unsaved, until they are saved too', async () => {
  const { p } = await hosting(), { edits } = p.game.editor!;
  const release = await saveTalonAndClose(p, (talon) => ({ ...talon, crew: 30 }));
  p.game.openEditor();
  await new Promise((r) => setImmediate(r)); // (the editor has read this file before)
  assert.equal(edits.loading, false);
  write(p, (talon) => ({ ...talon, mass: 9.5 }));
  const { text } = edits;
  release();
  await settled(p);
  assert.match(edits.said.text, /^Saved\. Sent to your opponent/);
  assert.equal(edits.text, text);
  assert.deepEqual([...edits.drafts.keys()], [TALON]);
  assert.deepEqual(saved(p), { [TALON]: { crew: 30 } });
  edits.save();
  await settled(p);
  assert.deepEqual(saved(p), { [TALON]: { crew: 30, mass: 9.5 } });
  assert.equal(edits.drafts.size, 0);
});

test('a save that finishes once its player is in another game applies without reloading the page away from it', async () => {
  const p = await openGame(), { game } = p;
  const rejoin = async () => meet(game, await browser());
  const both = (r: Hosted, now: number) => r.until(() => crew(game) === now && crew(r.guest) === now, `both have ${now}`);
  // Saved while hosting; then the host leaves, looks into the editor offline, and hosts again.
  await rejoin();
  let release = await saveTalonAndClose(p, (talon) => ({ ...talon, crew: 30 }));
  game.leaveOnline();
  game.openEditor();
  game.editor!.close();
  let r = new Room(game, await browser());
  release();
  await both(r, 30);
  // Saved while hosting; then the host leaves, and is still in the menu.
  release = await saveTalonAndClose(p, (talon) => ({ ...talon, crew: 29 }));
  game.leaveOnline();
  release();
  await settled(p);
  assert.equal(crew(game), 29);
  // Saved offline; then the player hosts.
  release = await saveTalonAndClose(p, (talon) => ({ ...talon, crew: 31 }));
  r = new Room(game, await browser());
  release();
  await both(r, 31);
  // Saved offline; then the player starts a match on their own: it plays on, and the menu after it has them.
  game.leaveOnline();
  release = await saveTalonAndClose(p, (talon) => ({ ...talon, crew: 32 }));
  game.startMatch();
  release();
  await settled(p);
  assert.equal(game.state, 'playing');
  game.quitMatch();
  assert.equal(crew(game), 32);
  // Saved offline; then the player opens the dialog to play online.
  release = await saveTalonAndClose(p, (talon) => ({ ...talon, crew: 33 }));
  void game.lobby.open();
  release();
  await settled(p);
  assert.equal(crew(game), 33);
  assert.equal(p.shows('btn-host'), true);
  // Some settings need the page loaded afresh: with the editor closed, the game itself says so.
  await game.applyTweaks({ 'config/sound.json': { masterVolume: 0.1 } });
  assert.match(p.text('toast'), /take effect when you next load the page/);
  assert.equal((game.editor as unknown as { reloads: number }).reloads, 0);
});
