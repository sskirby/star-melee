// Enough of a browser's canvas for src/render/models/models.ts to build ships, and
// src/render/explosions.ts to blow them up, under plain Node: textures are made but never hold a picture.

/** Stands in for a canvas's getContext: takes what is drawn and forgets it. */
export const pictureless = () => ({
  fillStyle: '',
  fillRect() {},
  putImageData() {},
  createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  createRadialGradient: () => ({ addColorStop() {} }),
});

class FakeCanvas {
  width = 0;
  height = 0;
  getContext = pictureless;
}

/** Stand in for `document` and `ImageData`. Call before building a ship. */
export function fakeCanvas(): void {
  Object.assign(globalThis, {
    document: { createElement: () => new FakeCanvas() },
    ImageData: class {},
  });
}
