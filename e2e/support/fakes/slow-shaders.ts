// A stand-in for a GPU that builds shaders in the background (KHR_parallel_shader_compile).
// The test browser's software GL builds them at once and has no such extension.
import type { Page } from '@playwright/test';

declare global {
  interface Window {
    __shaders: { building: Set<WebGLProgram>; waits: number; finish(): void };
  }
}

/**
 * From the next page load: WebGL says it has KHR_parallel_shader_compile, and every program
 * stays "building" until window.__shaders.finish(). Each question asked of a program still
 * building (which on a real GPU waits for the build) is counted in window.__shaders.waits.
 */
export async function slowShaders(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const COMPLETION_STATUS = 0x91b1;
    const building = new Set<WebGLProgram>();
    const state = { building, waits: 0, finish: () => building.clear() };
    window.__shaders = state;
    for (const Ctx of [WebGL2RenderingContext, WebGLRenderingContext]) {
      const proto = Ctx.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
      const getExtension = proto.getExtension;
      proto.getExtension = function (this: unknown, name: unknown) {
        if (name === 'KHR_parallel_shader_compile')
          return { COMPLETION_STATUS_KHR: COMPLETION_STATUS, maxShaderCompilerThreadsKHR() {} };
        return getExtension.call(this, name);
      };
      const link = proto.linkProgram;
      proto.linkProgram = function (this: unknown, p: unknown) {
        building.add(p as WebGLProgram);
        return link.call(this, p);
      };
      const getProgramParameter = proto.getProgramParameter;
      proto.getProgramParameter = function (this: unknown, p: unknown, name: unknown) {
        if (name === COMPLETION_STATUS) return !building.has(p as WebGLProgram);
        if (building.has(p as WebGLProgram)) state.waits++;
        return getProgramParameter.call(this, p, name);
      };
      // Everything else that reads a program waits for it to be built.
      for (const k of [
        'getProgramInfoLog',
        'getUniformLocation',
        'getAttribLocation',
        'getActiveUniform',
        'getActiveAttrib',
        'useProgram',
      ]) {
        const real = proto[k];
        proto[k] = function (this: unknown, p: unknown, ...rest: unknown[]) {
          if (building.has(p as WebGLProgram)) state.waits++;
          return real.call(this, p, ...rest);
        };
      }
    }
  });
}

/** Every program that is still building is ready now. */
export const finishShaders = (page: Page): Promise<void> => page.evaluate(() => window.__shaders.finish());
/** How often the page has waited for a program still building. */
export const shaderWaits = (page: Page): Promise<number> => page.evaluate(() => window.__shaders.waits);
export const shadersBuilding = (page: Page): Promise<number> => page.evaluate(() => window.__shaders.building.size);
