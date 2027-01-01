// Who sent something to one of our services (services/shared/sender.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { senderOf } from '../../../services/shared/sender.ts';

test('a sender is one connection, however many addresses it has', () => {
  assert.equal(senderOf('1.2.3.4'), '1.2.3.4');
  const home = senderOf('2001:db8:0:7:1:2:3:4');
  for (const same of ['2001:db8:0:7::1', '2001:DB8::7:0:0:0:9', '2001:0db8:0000:0007:ffff::'])
    assert.equal(senderOf(same), home, same);
  assert.notEqual(senderOf('2001:db8:0:8::1'), home);
  assert.notEqual(senderOf('2001:db8::1'), home);
});
