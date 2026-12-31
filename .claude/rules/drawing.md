---
paths:
  - "src/fx/**"
  - "src/views/**"
  - "src/hulls/**"
  - "src/hull-names.ts"
  - "src/render.ts"
  - "src/between-steps.ts"
  - "src/dispose.ts"
  - "src/explosions.ts"
  - "src/framing.ts"
  - "src/hull-merge.ts"
  - "src/miniature.ts"
  - "src/models.ts"
  - "src/particle-pool.ts"
  - "src/place-models.ts"
  - "src/plating.ts"
  - "src/platform-model.ts"
  - "src/portraits.ts"
  - "src/props.ts"
  - "src/rocks.ts"
  - "src/shader-gate.ts"
  - "src/textures.ts"
  - "src/theme.ts"
---

# Drawing (three.js)

What the owner wants of the look: nothing on a ship looks like a shield unless it stops shots; a hit lights a hull only for a moment, as
anything longer looks like a lasting effect (only a held beam keeps it lit); the camera moves alike in every kind of fight; the ring at the start is only for ships that people fly.

- A frame shows the world between its last two steps (`src/between-steps.ts`): places and `angle`s are taken care
  of. Add any other number that moves a drawn thing a little every step to `JUMPED` there, or it stutters on a 144 Hz screen.
- Free meshes with `freeTree` and a lone material with `freeMaterial`
  (`src/dispose.ts`), never `material.dispose()`, which can throw away a compiled
  shader the next match needs. Mark any shape or material that several things
  share with `markShared`.
- A hull's still parts are joined into one mesh per material, so another part is
  nearly free and another material costs a draw call. Wrap whatever its `update`
  moves, scales or hides in `k.moving(...)`, and any material it changes in
  `k.live(...)`.
- Draw many small short-lived things as one batch with a `ParticlePool`
  (`src/particle-pool.ts`), and flat clouds that a shader draws, of which there can be dozens, as a
  `CloudBatch` (`src/fx/clouds.ts`): a mesh for each is a draw call for each.
- Give anything new a true bounding shape, not `frustumCulled = false`: the arena
  is drawn once per wraparound copy in view, and each copy would pay for it.
- Don't warm up shaders by hand. `src/shader-gate.ts` does it for whatever
  `drawScenes` draws. The composer's passes are outside it, and are built on
  the menu's first frames: add a new pass there, not mid-match.
