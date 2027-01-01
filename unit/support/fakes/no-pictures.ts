// Import this first in a test that draws many skies and planets: their pictures (src/render/textures/texture-jobs.ts) are asked of workers that
// never answer, instead of being made here one after another, which takes seconds each. Until one comes, a plain sketch shows.
Object.assign(globalThis, {
  Worker: class {
    postMessage(): void {}
    terminate(): void {}
  },
});
