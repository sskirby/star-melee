// Playing online: the dialog to host or join a game, its room code, and what the corner says of the connection.

import { useLayoutEffect, useRef, useState } from 'react';
import { isFunctionKey } from '../settings/input.ts';
import { nameBoxInUse, PlayerNameBox } from './kit/player-name-box.tsx';
import type { Game } from '../app/main.ts';
import { Button, cx, Float, HoldButton, KeyButton, Overlay, Sub, TextInput, Title } from './kit/ui-kit.tsx';
import { connectionText, netInfoText, pingText, roomText } from '../online/net-info.ts';
import { watchersNote } from './watching-ui.tsx';

type GameProps = { g: Game };

/** Host a game or join one by its room code. The first button takes the focus, for the keyboard (unless an invite link is being followed, or the dialog came up by itself). */
export function Online({ g }: GameProps) {
  const u = g.lobby;
  // A phone's keyboard covers the lower half or more of the screen, and the page can't count on being moved out of
  // its way. So while the code is typed the dialog scrolls the box to the top (the spacer at its end gives the room).
  const [typing, setTyping] = useState(false);
  // A box that goes (hosting went through while it had the focus) says no blur.
  if (typing && u.code) setTyping(false);
  const reopening = u.again && u.pending; // (our room from before a reload)
  return (
    <Overlay id="online" dense>
      <Title small>Play online</Title>
      <label className="flex shrink-0 items-center gap-2">
        Your name <PlayerNameBox g={g} id="lobby-name" className="w-[190px]" placeholder="Optional" />
      </label>
      {u.code ? <RoomCode g={g} /> : !reopening && <HostOrJoin g={g} typing={typing} setTyping={setTyping} />}
      <p
        id="online-status"
        className={cx(
          'm-0 min-h-5 max-w-[520px] shrink-0 text-center select-text phone:max-w-[600px] phone:text-xs',
          u.error ? 'text-error' : 'opacity-85',
        )}
      >
        {u.status}
      </p>
      {watchersNote(g) && (
        <p id="room-watchers" className="m-0 opacity-80 phone:text-xs">
          {watchersNote(g)}
        </p>
      )}
      <KeyButton id="btn-online-cancel" g={g} act={g.acts.cancelOnline}>
        Cancel
      </KeyButton>
      {typing && <div className="h-full shrink-0" />}
    </Overlay>
  );
}

/** The code of the room that is open, and the link to it. */
const RoomCode = ({ g }: GameProps) => (
  <div className="flex flex-col items-center gap-1.5 phone:gap-0.5">
    <Sub>Your room code</Sub>
    <div
      id="room-code"
      className="text-5xl font-black tracking-[12px] text-gold select-all phone:text-4xl phone:leading-none [text-shadow:0_0_16px_var(--color-code-glow)]"
    >
      {g.lobby.code}
    </div>
    <Sub>Send your friend the code, or this link:</Sub>
    <div className="flex gap-1.5">
      <TextInput id="invite-link" className="w-[340px] text-xs" readOnly value={g.lobby.link} />
      <Button
        id="btn-copy-link"
        autoFocus={
          g.goingOnline.dialogGrace <= 0 /* one that comes up unasked would get an Enter meant for the match */ &&
          !nameBoxInUse()
        }
        onClick={() => void copyLink(g.lobby)}
      >
        Copy
      </Button>
      {'share' in navigator && (
        <Button id="btn-share-link" onClick={() => void shareLink(g.lobby)}>
          Share
        </Button>
      )}
    </div>
  </div>
);

/** Copy the link to the room, or where the browser won't, select it for the player to copy. */
async function copyLink(lobby: Game['lobby']): Promise<void> {
  try {
    await navigator.clipboard.writeText(lobby.link);
    lobby.setStatus('Link copied.');
  } catch {
    document.querySelector<HTMLInputElement>('#invite-link')?.select();
  }
}

async function shareLink(lobby: Game['lobby']): Promise<void> {
  const { status } = lobby;
  try {
    await navigator.share({ title: 'Star Melee', text: 'Fight me in Star Melee!', url: lobby.link });
  } catch (err) {
    const closed =
      err instanceof DOMException &&
      (err.name === 'AbortError' || err.name === 'InvalidStateError') /* it is up already */;
    if (!closed && lobby.status === status /* or there is worse news */)
      lobby.setStatus('Could not share the link. Copy it instead.', { isError: true });
  }
}

interface TypingProps extends GameProps {
  /** Whether a room code is being typed on a phone. */
  typing: boolean;
  setTyping: (typing: boolean) => void;
}

/** The ways into a room: one of our own (or ours from before, by a reload), or a friend's by its code. */
function HostOrJoin({ g, typing, setTyping }: TypingProps) {
  const u = g.lobby;
  return (
    <div className="flex flex-col items-center gap-2.5">
      {u.roomToReopen ? (
        <Button
          key="reload"
          id="btn-lobby-reload"
          big
          autoFocus={g.goingOnline.dialogGrace <= 0}
          onClick={() => location.reload()}
        >
          Reload
        </Button>
      ) : (
        !u.back?.reload && (
          <Button key="host" id="btn-host" big autoFocus={!u.joinCode} onClick={() => u.host()}>
            Host a game
          </Button>
        )
      )}
      <p className="m-0 mt-1.5 opacity-70">
        {u.back?.reload ? 'Or join with another code' : "or join a friend's game"}
      </p>
      <JoinForm g={g} typing={typing} setTyping={setTyping} />
    </div>
  );
}

function JoinForm({ g, typing, setTyping }: TypingProps) {
  const u = g.lobby;
  const box = useRef<HTMLInputElement>(null),
    down = useRef<ReturnType<typeof setTimeout>>(undefined);
  useLayoutEffect(() => {
    if (typing) box.current?.scrollIntoView({ block: 'start' });
  }, [typing]);
  return (
    <form
      id="online-join"
      tabIndex={-1}
      className="flex gap-2 outline-none"
      onSubmit={(e) => {
        e.preventDefault();
        if (typing) e.currentTarget.focus(); /* a phone's keyboard goes, which would cover what comes of it */
        u.submit();
      }}
      // Whoever types on after that has a keyboard of their own: it goes in the box, and presses none of the game's keys.
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || !types(e)) return;
        e.stopPropagation();
        if (!e.repeat) box.current?.focus(); // (a return key still held would send the code over and over)
      }}
    >
      <TextInput
        id="join-code"
        ref={box}
        data-typing={typing || undefined}
        className="w-[150px] scroll-mt-2 text-center tracking-[3px] uppercase"
        placeholder="Room code"
        autoComplete="off"
        spellCheck="false"
        value={u.joinCode}
        onChange={(e) => u.setJoinCode(e.target.value)}
        onFocus={() => {
          clearTimeout(down.current);
          setTyping(window.matchMedia('(pointer: coarse)').matches);
        }}
        // Not at once: a tap on Join or Cancel takes the focus first, and its button must not move from under the finger.
        onBlur={() => {
          down.current = setTimeout(() => setTyping(false), 300);
        }}
        onKeyDown={(e) => {
          if (e.code !== 'Escape' && !isFunctionKey(e.code))
            e.stopPropagation(); /* typing a code must not press the game's keys; Esc still cancels */
        }}
      />
      <Button type="submit">Join</Button>
    </form>
  );
}

/** Is this a key that would put something in a text box? */
const types = ({ key, code }: { key: string; code: string }): boolean =>
  !['Tab', 'Escape', 'Shift', 'Control', 'Alt', 'Meta'].includes(key) && !isFunctionKey(code);

/** The way out of the room. While a fight is on, or between two, it has to be held, as there is no way back into the match. */
const LeaveButton = ({ g, className }: GameProps & { className: string }) => (
  <HoldButton
    g={g}
    action="hangUp"
    atOnce={g.state === 'playing' || g.state === 'between' ? undefined : g.acts.hangUp}
    id="btn-leave"
    className={className}
  >
    Leave
  </HoldButton>
);

/** The online status on the menu, in the place of the button to play online and as high. Always as wide, so that the tabs stay where they are as the ping changes. */
export const MenuNetInfo = ({ g }: GameProps) =>
  !g.online || g.online.closed ? null : (
    <div
      id="net-info"
      className="flex h-10.5 short:h-9 w-58 shrink-0 items-center gap-2 rounded-md border border-line bg-space/65 pr-1.5 pl-2.5 phone:h-8.5 phone:w-54 phone:gap-1.5 phone:pr-1 phone:pl-2"
    >
      <div className="min-w-0 flex-1 text-xs leading-tight whitespace-nowrap select-text phone:text-2xs phone:leading-tight">
        <div className="truncate">{roomText(g.online)}</div>{' '}
        <div className="min-h-[1lh] truncate tabular-nums opacity-75">{connectionText(g.online)}</div>
      </div>
      <LeaveButton g={g} className="shrink-0 px-2 py-0.5 text-xs" />
    </div>
  );

/**
 * The online status line, on every screen but the menu. While you fly by touch it is only the ping: a stray thumb on Leave would end the match for
 * both players, and the pause screen has that button. So has the screen between two fights, which comes up under the thumbs.
 */
export function NetInfo({ g, flying }: GameProps & { flying: boolean }) {
  if (!g.online) return null;
  const { rtt } = g.online;
  if (flying)
    return rtt == null ? null : (
      <Float id="net-info" at="bottom" className="border-line bg-space/65 px-2.5 py-1 text-xs">
        {pingText(rtt)}
      </Float>
    );
  return (
    // One line if it fits between the screen's edge and the buttons in the corner, so that they and Leave never overlap.
    <Float
      id="net-info"
      at="bottom"
      className="flex w-max max-w-[calc(100*var(--vw)-22rem)] max-[620px]:max-w-[calc(100*var(--vw)-15rem)] items-center gap-2 border-line bg-space/65 py-1 pr-1.5 pl-2.5 text-xs"
    >
      <span className="select-text">{netInfoText(g.online)}</span>{' '}
      {!(g.touchUi && g.overlay === 'gauntlet' && !g.spectating) && (
        <LeaveButton g={g} className="px-2 py-0.5 text-xs" />
      )}
    </Float>
  );
}
