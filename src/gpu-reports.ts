// What the graphics card or its driver does wrong, for the reports (src/telemetry.ts): shaders that don't compile, and a
// card that drops the page (after a crash or an update of its driver, or on a phone short of memory).

import type * as THREE from 'three';
import { leaveTrail, reportError, reportPlayerProblem } from './telemetry.ts';

/** A page that is seen and still has no picture this long after the card dropped it won't get one. */
const GIVE_UP_MS = 10_000;
/** How much of what the driver says goes into a report. */
const MOST_WORDS = 600;
/** The most shaders reported in a visit: where one fails, many do. */
const MOST_SHADERS = 3;

const nameOf = (gl: WebGLRenderingContext | WebGL2RenderingContext): string => String(gl.getParameter(gl.RENDERER)).slice(0, 200);

const reported = new Set<string>();
/** Have this renderer report the shaders that don't compile: what they are for is missing in the picture. */
export function reportShaders(renderer: THREE.WebGLRenderer): THREE.WebGLRenderer {
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    if (gl.isContextLost()) return; // (then none compiles, and all are built again)
    const said = [vertex, fragment].map((s) => gl.getShaderInfoLog(s)).concat(gl.getProgramInfoLog(program)).map((s) => s?.trim()).filter(Boolean).join('\n').slice(0, MOST_WORDS) || 'The driver does not say why.';
    console.error(`A shader does not compile: ${said}`);
    if (reported.has(said) || reported.size >= MOST_SHADERS) return;
    reported.add(said);
    reportError(new Error(`A shader does not compile: ${said}`), { gpu: nameOf(gl) }, 'shader-failed');
  };
  return renderer;
}

/** Watches whether the graphics card drops the picture on `canvas`, and whether it comes back. */
export class GpuWatch {
  private readonly canvas: HTMLCanvasElement;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    canvas.addEventListener('webglcontextlost', this.lost);
    canvas.addEventListener('webglcontextrestored', this.restored);
  }

  stop(): void {
    clearTimeout(this.timer);
    this.canvas.removeEventListener('webglcontextlost', this.lost);
    this.canvas.removeEventListener('webglcontextrestored', this.restored);
  }

  private readonly lost = (): void => {
    reportPlayerProblem(new Error('The graphics card dropped the page'), { hidden: document.hidden ? 'yes' : 'no' });
    leaveTrail('graphics card dropped the page');
    this.wait();
  };

  private readonly restored = (): void => {
    clearTimeout(this.timer);
    leaveTrail('graphics card is back');
  };

  private wait(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (document.hidden) this.wait(); // (browsers may leave a hidden page without)
      else reportError(new Error('The graphics card dropped the page, and the picture did not come back'), {}, 'picture-lost');
    }, GIVE_UP_MS);
  }
}
