// What a frame goes through on its way to the screen: the sky and the arena are drawn into a buffer, the glow is
// worked out from it, and both are put on the screen together.
//
// The buffer is smoothed on computers: it holds 4 samples a pixel, which have to be mixed into a plain picture (a
// resolve) before anything can read it. On a large screen that costs more than all that is drawn, and three.js does
// it after every scene, so here a frame does it once, after the last.

import * as THREE from 'three';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

/** The buffer a frame is drawn into. */
export function frameBuffer(smooth: boolean): THREE.WebGLRenderTarget {
  // (Nothing reads how far away things are, so the depths need no resolve.)
  return new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    samples: smooth ? 4 : 0,
    resolveDepthBuffer: false,
  });
}

/**
 * Draw while `buffer` is not to be resolved. three.js resolves a buffer that says it has samples, after each scene. What is
 * drawn still goes to all of them, as they were bound before: whoever binds the buffer again in here gets the plain picture.
 */
function unresolved(buffer: THREE.WebGLRenderTarget, draw: () => void): void {
  const { samples } = buffer;
  buffer.samples = 0;
  try {
    draw();
  } finally {
    buffer.samples = samples;
  }
}

/** Draw all of these over each other into `buffer`, which is bound, and resolve it once, after the last. */
export function drawTogether(buffer: THREE.WebGLRenderTarget, toDraw: (() => void)[]): void {
  unresolved(buffer, () => {
    for (const draw of toDraw.slice(0, -1)) draw();
  });
  toDraw.at(-1)?.();
}

/** Empties the buffer and has the scenes drawn into it. */
export class ScenesPass extends Pass {
  private draw: (buffer: THREE.WebGLRenderTarget) => void;

  constructor(draw: (buffer: THREE.WebGLRenderTarget) => void) {
    super();
    this.draw = draw;
    this.needsSwap = false;
  }

  override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    renderer.setRenderTarget(readBuffer);
    renderer.clear();
    this.draw(readBuffer);
  }
}

/** Works out the glow around what is bright. It leaves the frame as it is: FinishPass adds the glow. */
export class GlowPass extends UnrealBloomPass {
  constructor(strength: number, radius: number, threshold: number) {
    super(new THREE.Vector2(1, 1), strength, radius, threshold);
    this.blendMaterial.visible = false; // (its last step, which would add the glow to all the samples of the buffer)
  }

  get glow(): THREE.Texture {
    return this.renderTargetsHorizontal[0].texture;
  }

  override render(...args: Parameters<UnrealBloomPass['render']>): void {
    unresolved(args[2], () => super.render(...args));
  }
}

const FRAME = 'gl_FragColor = texture2D( tDiffuse, vUv );';

/** Puts the frame on the screen, in the screen's colours, with the glow if there is any. */
export class FinishPass extends OutputPass {
  constructor(glow?: THREE.Texture) {
    super();
    this.needsSwap = false; // (or the composer would draw every second frame into another buffer, as large as the first)
    if (!glow) return;
    const { material } = this;
    material.uniforms.glow = { value: glow };
    material.fragmentShader = material.fragmentShader
      .replace('void main()', 'uniform sampler2D glow;\nvoid main()')
      .replace(FRAME, `${FRAME}\ngl_FragColor.rgb += texture2D( glow, vUv ).rgb;`);
  }
}
