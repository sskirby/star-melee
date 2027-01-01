// What the browser and its graphics card can do wrong, for the reports (src/telemetry/telemetry.ts): no WebGL at all, shaders that don't
// compile, and a card that drops the page (after a crash or an update of its driver, or on a phone short of memory).

import * as THREE from 'three';
import { leaveTrail, reportError, reportPlayerProblem } from './telemetry.ts';

/** A page that has been looked at for this long since the card dropped it, and still has no picture, won't get one. */
const GIVE_UP_MS = 10_000;
/** How much of what the driver says goes into a report. */
const MOST_WORDS = 600;
/** The most shaders reported in a visit: where one fails, many do. */
const MOST_SHADERS = 3;

/** The browser can't draw 3D graphics, whatever the config says. */
export class NoWebGLError extends Error {}

/** A WebGL context, whose failing shaders are reported. Throws a NoWebGLError if the browser has none to give. */
export function openGpu(options: THREE.WebGLRendererParameters): THREE.WebGLRenderer {
  try {
    return reportShaders(new THREE.WebGLRenderer(options));
  } catch (cause) {
    throw new NoWebGLError(
      "This browser can't show 3D graphics (WebGL 2), which the game needs. Turn on hardware acceleration in the browser's settings and restart it, or try another browser.",
      { cause },
    );
  }
}

type Gl = WebGLRenderingContext | WebGL2RenderingContext;

/** The graphics card's name. (Without the extension, most browsers only say "WebKit WebGL".) */
function nameOf(gl: Gl): string {
  const more = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(more?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)).slice(0, 200);
}

/** What the driver says of this shader if it doesn't compile: which it is, its words and the first line of code that they are about. */
function faultOf(gl: Gl, shader: WebGLShader): string | null {
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return null;
  const code = gl.getShaderSource(shader) ?? '',
    says = gl.getShaderInfoLog(shader)?.trim() || 'The driver does not say why.';
  const name = ['SHADER_TYPE', 'SHADER_NAME']
    .map((what) => new RegExp(`#define ${what} (.*)`).exec(code)?.[1])
    .filter(Boolean)
    .join(' '); // (three.js writes them there)
  const line = Number(/ERROR: \d+:(\d+)/.exec(says)?.[1]);
  return `${name}: ${says.slice(0, MOST_WORDS)}${line ? `\nLine ${line}: ${code.split('\n')[line - 1]?.trim()}` : ''}`;
}

const reported = new Set<string>();
/** Have this renderer report the shaders that don't compile: what they are for is missing in the picture. */
export function reportShaders(renderer: THREE.WebGLRenderer): THREE.WebGLRenderer {
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    if (gl.isContextLost()) return; // (then none compiles, and all are built again)
    const fault =
      [vertex, fragment]
        .map((s) => faultOf(gl, s))
        .filter(Boolean)
        .join('\n') || `Not linked: ${gl.getProgramInfoLog(program)?.trim().slice(0, MOST_WORDS)}`;
    const what = `A shader does not compile. ${fault}`;
    console.error(what);
    if (reported.has(what) || reported.size >= MOST_SHADERS) return;
    reported.add(what);
    reportError(new Error(what), { gpu: nameOf(gl) }, 'shader-failed');
  };
  return renderer;
}

/** Watches whether the graphics card drops the picture on `canvas`, and whether it comes back. */
export class GpuWatch {
  private readonly canvas: HTMLCanvasElement;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private isLost: boolean;

  /** `isLost`: the card has dropped it already, while an earlier renderer had it. */
  constructor(canvas: HTMLCanvasElement, isLost: boolean) {
    this.canvas = canvas;
    this.isLost = isLost;
    canvas.addEventListener('webglcontextlost', this.lost);
    canvas.addEventListener('webglcontextrestored', this.restored);
    document.addEventListener('visibilitychange', this.wait);
    this.wait();
  }

  stop(): void {
    clearTimeout(this.timer);
    this.canvas.removeEventListener('webglcontextlost', this.lost);
    this.canvas.removeEventListener('webglcontextrestored', this.restored);
    document.removeEventListener('visibilitychange', this.wait);
  }

  private readonly lost = (): void => {
    this.isLost = true;
    reportPlayerProblem(new Error('The graphics card dropped the page'), { hidden: document.hidden ? 'yes' : 'no' });
    leaveTrail('graphics card dropped the page');
    this.wait();
  };

  private readonly restored = (): void => {
    this.isLost = false;
    leaveTrail('graphics card is back');
    this.wait();
  };

  /** Give the picture its time to come back, from now on. (A hidden page may have to do without.) */
  private readonly wait = (): void => {
    clearTimeout(this.timer);
    if (!this.isLost || document.hidden) return;
    this.timer = setTimeout(
      () =>
        reportError(
          new Error('The graphics card dropped the page, and the picture did not come back'),
          {},
          'picture-lost',
        ),
      GIVE_UP_MS,
    );
  };
}
