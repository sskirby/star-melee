// Which small pictures are drawn, and in what order (src/render/models/portraits.ts). Those of places: portraits.places.test.ts.

import '../../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Portraits, type Model } from '../../../../src/render/models/portraits.ts';

test('a picture that is waited for no longer is not drawn', () => {
  const built: string[] = [],
    gl = { getContext: () => ({ isContextLost: () => false }) } as unknown as THREE.WebGLRenderer,
    portraits = new Portraits(
      () => ({ gl, scene: { environment: null }, prepare() {} }),
      () => {},
    );
  const model = (name: string) => (): Model => {
    built.push(name);
    return { obj: new THREE.Group(), free() {} };
  };
  portraits.get('ship', model('ship'));
  portraits.get('drone', model('drone'));
  portraits.waitOnlyFor(['drone']);
  portraits.work();
  assert.deepEqual(built, ['drone']);
});
