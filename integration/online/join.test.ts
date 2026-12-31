// Joining a friend's room by its code: which codes are looked up.
import '../../unit/support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NetLink } from '../../src/online/net.ts';
import { OnlineLobby } from '../../src/online/online-lobby.ts';
import type { Game } from '../../src/app/main.ts';
import { NET } from '../../unit/src/online/net.set-up.ts'; // (it also has time pass only when a test says so)

/** The dialog's state alone: `asked` has the codes it goes to look up. */
function codeBox() {
  const lobby = new OnlineLobby({ config: { net: NET }, render() {}, setOverlay() {} } as unknown as Game);
  const asked: string[] = [];
  lobby.join = async (code) => { asked.push(code); };
  const submit = (typed?: string) => {
    if (typed !== undefined) lobby.setJoinCode(typed);
    lobby.submit();
  };
  return { lobby, asked, submit };
}

test('a typed code is looked up by its letters and digits, and only at the right length', () => {
  const { lobby, asked, submit } = codeBox();
  lobby.setJoinCode('ab-c d');
  assert.equal(lobby.joinCode, 'ab-c d', 'left as typed until Join');
  for (const typed of ['ab-cd', 'abcdef']) {
    submit(typed);
    assert.deepEqual([lobby.status, lobby.error], ['A room code has 5 letters and digits.', true], typed);
  }
  assert.deepEqual(asked, []);
  submit(' ab-cd e');
  assert.deepEqual([asked, lobby.joinCode], [['ABCDE'], 'ABCDE']);
});

test('a code from an invite link is looked up at any length, pasted or followed, and again on Join', () => {
  const { lobby, asked, submit } = codeBox();
  submit('https://x.io/?join=abcdefgh');
  lobby.open('ABCDEFG'); // followed: the host's codes are longer than ours
  submit();
  lobby.open('QWXYZ.'); // a full stop that came along
  submit();
  assert.deepEqual(asked, ['ABCDEFGH', 'ABCDEFG', 'ABCDEFG', 'QWXYZ.', 'QWXYZ']);
});

test('Join on a code of the wrong length drops the connection still being made', () => {
  const { lobby, submit } = codeBox();
  let closed = false;
  lobby.pending = { close: () => { closed = true; } } as unknown as NetLink;
  submit('abc');
  assert.deepEqual([closed, lobby.pending], [true, null]);
});
