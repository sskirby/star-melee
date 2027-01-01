// What the models cost (pilots/authors/contestants.ts).
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { astra, helium, opus } from '../authors.ts';
import { CONTESTANTS, costOf, mostItCosts, mostParts } from '../../../pilots/authors/contestants.ts';

test('a price counts what is read again, and a long request', () => {
  assert.ok(
    Math.abs(
      costOf(opus, { read: 1000, stored: 2000, cached: 10_000, written: 500 }) - (4000 + 16_000 + 2000 + 10_000) / 1e6,
    ) < 1e-12,
  );
  const haiku = CONTESTANTS.find((c) => c.long)!;
  assert.ok(Math.abs(costOf(haiku, { read: 0, cached: 100_000, written: 0 }) - 0.001) < 1e-12);
  assert.ok(Math.abs(costOf(haiku, { read: 200_000, written: 1000 }) - (100_000 + 2500) / 1e6) < 1e-12);
});

test('the most that a question can cost has room for all it reads, and for the dearest that OpenRouter may pick', () => {
  assert.ok(mostItCosts(opus, 'x'.repeat(2e6)) >= costOf(opus, { read: 0, stored: 1e6, written: 128_000 }));
  assert.ok(mostItCosts(astra, []) >= costOf(astra, { read: 0, written: 128_000 }) * 1.1 - 1e-9);
  // Google's models read it all again to go on.
  for (const c of CONTESTANTS) assert.equal(mostParts(c), c.model.startsWith('google/') ? 2 : 1);
  assert.ok(
    mostItCosts(helium, 'x'.repeat(2e5)) >=
      (costOf(helium, { read: 100_000, written: 65_536 }) +
        costOf(helium, { read: 165_536, written: 128_000 - 65_536 })) *
        1.1,
  );
});
