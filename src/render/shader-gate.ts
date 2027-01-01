// Building a shader can take a slow GPU driver (Chrome on Windows, through
// ANGLE and Direct3D) a few hundred milliseconds. three.js builds one the
// first time something with a new material is drawn, in the middle of that
// frame, so the first explosion or ability effect of a fight froze the game,
// and online a host's stalled the guest too (which plays only what the host has).
//
// The ShaderGate builds the shaders of anything new before the frame is
// drawn, and keeps it out of the picture until they are ready. Where the
// browser builds shaders in the background (KHR_parallel_shader_compile,
// which Chrome has everywhere), a new effect shows a frame or a few late
// instead of the whole game stopping. Where it doesn't, building is as before.

import * as THREE from 'three';

/** The part of three.js's compiled program the gate asks about. */
interface Program {
  isReady(): boolean;
}

type Drawn = THREE.Mesh | THREE.Points | THREE.Line | THREE.Sprite;

function isDrawn(o: THREE.Object3D): o is Drawn {
  return o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.Line || o instanceof THREE.Sprite;
}

export class ShaderGate {
  private gl: THREE.WebGLRenderer;
  /** Materials whose shaders are built: never looked at again. */
  private ready = new WeakSet<THREE.Material>();
  /** What `hold` hid for this frame. */
  private hidden: THREE.Object3D[] = [];
  /** Something was left out of the last picture. */
  waiting = false;

  constructor(gl: THREE.WebGLRenderer) {
    this.gl = gl;
  }

  /**
   * Before drawing `scene` with `camera`: start building the shaders of anything
   * in view with a material not seen before, and hide whatever is still building.
   * Call `release` once the frame is drawn.
   */
  hold(scene: THREE.Scene, camera: THREE.Camera): void {
    scene.traverseVisible((o) => {
      if (!isDrawn(o) || this.buildShaders(o, scene, camera)) return;
      o.visible = false;
      this.hidden.push(o);
    });
  }

  /** Starts building the shaders of `o` that nobody has started on. True if all of them are ready. */
  private buildShaders(o: Drawn, scene: THREE.Scene, camera: THREE.Camera): boolean {
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) if (!this.makeReady(m, o, scene, camera)) return false;
    return true;
  }

  /** Starts building this material of `o`'s, if nobody has. True if `o` can be drawn with it. */
  private makeReady(m: THREE.Material, o: Drawn, scene: THREE.Scene, camera: THREE.Camera): boolean {
    // (A material disposed since, or a GPU context lost and restored, has no programs any more: look again.)
    let programs = this.programs(m);
    if (programs?.size && this.ready.has(m)) return true;
    // A material made like an earlier one (same shader code and settings) gets the programs already built.
    if (!programs?.size) {
      this.gl.compile(o, camera, scene);
      programs = this.programs(m);
    }
    // A see-through two-sided material is drawn in two passes, each with its own program.
    // (No program after compile: three.js draws nothing with it, so there is nothing to wait for.)
    if (programs && !allReady(programs)) return false;
    this.ready.add(m);
    return true;
  }

  /** Show again what `hold` hid. */
  release(): void {
    this.waiting = this.hidden.length > 0;
    for (const o of this.hidden) o.visible = true;
    this.hidden.length = 0;
  }

  /** The programs three.js has built for a material, by what they were built for. */
  private programs(m: THREE.Material): Map<string, Program> | undefined {
    return (this.gl.properties.get(m) as { programs?: Map<string, Program> }).programs;
  }
}

function allReady(programs: Map<string, Program>): boolean {
  for (const p of programs.values()) if (!p.isReady()) return false;
  return true;
}
