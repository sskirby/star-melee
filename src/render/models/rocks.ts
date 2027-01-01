// Asteroids as three.js shapes and materials. The rocks themselves are modelled
// in src/render/textures/rockgen.ts and made once, in the texture workers: every asteroid is
// one of them with a colour, a stretch and a turn of its own, so a new one (a
// rock splitting in the middle of a fight) costs next to nothing.

import * as THREE from 'three';
import {
  ballNormals,
  pickRock,
  ROCK_BRIGHTEST,
  ROCK_H,
  ROCK_W,
  ROCKS,
  rockSphere,
  type RockPixels,
} from '../textures/rockgen.ts';
import { markShared } from '../dispose.ts';
import { runJob } from '../textures/texture-jobs.ts';
import type { SolidMesh } from '../views/view.ts';
import { reportSurvived } from '../../telemetry/telemetry.ts';

/** Asteroids at least this big (arena units) are drawn with the fine mesh; the rest with a quarter of the triangles. */
const FINE_RADIUS = 20;

export interface Rock {
  fine: THREE.BufferGeometry;
  coarse: THREE.BufferGeometry;
  /** For small pieces. */
  chunk: THREE.BufferGeometry;
  map: THREE.DataTexture;
  normal: THREE.DataTexture;
  finish: THREE.DataTexture;
  heat: THREE.DataTexture;
}
let rocks: Rock[] | null = null;

/** Start making every rock now (in the workers), so they're ready by the first match, and hand their pictures to the GPU as they arrive, not in the middle of a fight. Until a rock is ready, it is a plain grey ball. */
export function prepareRocks(gl?: THREE.WebGLRenderer): Rock[] {
  if (rocks) return rocks;
  const ball = plainBall();
  rocks = ROCKS.map((spec) => {
    const { rock, position } = greyRock(ball);
    runJob({ kind: 'rock', rock: spec }).then(
      (px) => giveShape(rock, position, px, gl),
      (err) => reportSurvived(`Could not make the ${spec.kind} rock`, err, 'picture-failed'),
    );
    return rock;
  });
  return rocks;
}

/** What every rock is until its own shape and pictures arrive, and the parts of it that they all share. */
function plainBall() {
  const ball = rockSphere(),
    balls = ballNormals();
  const flat = (value: number) => new Uint8ClampedArray(ROCK_W * ROCK_H * 4).fill(value);
  const grey = flat(150),
    dull = flat(255),
    cold = flat(0);
  for (let i = 2; i < dull.length; i += 4) dull[i] = 0; // no metal
  return {
    position: ball.position,
    uv: new THREE.BufferAttribute(ball.uv, 2),
    fine: new THREE.Uint16BufferAttribute(ball.fine, 1),
    coarse: new THREE.Uint16BufferAttribute(ball.coarse, 1),
    chunk: new THREE.Uint16BufferAttribute(ball.chunk, 1),
    // (The pictures say which way the surface faces. The shader only wants something here.)
    facing: new THREE.BufferAttribute(ball.position, 3),
    pixels: { map: grey, normal: balls, finish: dull, heat: cold },
  };
}

/** A rock that is a plain grey ball so far, and the corners of its own that its shapes have. */
function greyRock(ball: ReturnType<typeof plainBall>): { rock: Rock; position: THREE.BufferAttribute } {
  const position = new THREE.BufferAttribute(ball.position.slice(), 3);
  const shape = (index: THREE.BufferAttribute) => {
    const g = markShared(new THREE.BufferGeometry());
    g.setIndex(index)
      .setAttribute('position', position)
      .setAttribute('normal', ball.facing)
      .setAttribute('uv', ball.uv);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
    return g;
  };
  const rock: Rock = {
    fine: shape(ball.fine),
    coarse: shape(ball.coarse),
    chunk: shape(ball.chunk),
    map: picture(ball.pixels.map, THREE.SRGBColorSpace),
    normal: picture(ball.pixels.normal),
    finish: picture(ball.pixels.finish),
    heat: picture(ball.pixels.heat, THREE.SRGBColorSpace),
  };
  return { rock, position };
}

function picture(pixels: Uint8ClampedArray, colorSpace: THREE.ColorSpace = THREE.NoColorSpace): THREE.DataTexture {
  const t = new THREE.DataTexture(pixels as Uint8ClampedArray<ArrayBuffer>, ROCK_W, ROCK_H);
  t.colorSpace = colorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Turns a grey ball into the rock that was made for it, and hands its pictures to the GPU. */
function giveShape(rock: Rock, position: THREE.BufferAttribute, px: RockPixels, gl?: THREE.WebGLRenderer): void {
  position.array.set(px.position);
  position.needsUpdate = true;
  rock.fine.computeBoundingSphere();
  for (const g of [rock.coarse, rock.chunk]) g.boundingSphere!.copy(rock.fine.boundingSphere!);
  for (const layer of ['map', 'normal', 'finish', 'heat'] as const) {
    rock[layer].image.data = px[layer];
    rock[layer].needsUpdate = true;
    gl?.initTexture(rock[layer]);
  }
}

/** A rock of radius 1, to be scaled to `radius`: number `which` of ROCKS (see pickRock), in this colour. Its cracks glow with `emissiveIntensity`, 0 to begin with. */
export function buildRock(which: number, color: THREE.ColorRepresentation, radius: number): SolidMesh {
  const rock = prepareRocks()[which];
  return new THREE.Mesh(
    radius >= FINE_RADIUS ? rock.fine : rock.coarse,
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(color).multiplyScalar(ROCK_BRIGHTEST),
      map: rock.map,
      normalMap: rock.normal,
      normalMapType: THREE.ObjectSpaceNormalMap,
      roughnessMap: rock.finish,
      metalnessMap: rock.finish,
      aoMap: rock.finish,
      roughness: 1,
      metalness: 1,
      emissiveMap: rock.heat,
      emissive: '#ffffff',
      emissiveIntensity: 0,
    }),
  );
}

/** A batch of up to `max` small splinters of rock, each with a place and a colour of its own. */
export function buildChunks(max: number): THREE.InstancedMesh {
  const rock = prepareRocks()[pickRock(0, 'shard')];
  // Broken faces, lit as they are turned. (three.js forgets how each copy is turned if a normal map in the rock's own space lights it.)
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffffff').multiplyScalar(ROCK_BRIGHTEST),
    map: rock.map,
    roughness: 0.9,
    metalness: 0,
    flatShading: true,
  });
  const batch = new THREE.InstancedMesh(rock.chunk, material, max);
  batch.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
  return batch;
}
