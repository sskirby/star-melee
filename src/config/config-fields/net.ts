// What each field of config/net.json is for (see game.ts for how these are used).

import type { FileDocs } from './index.ts';

export const NET_DOCS: FileDocs = {
  about:
    'Online play: two browsers, peer to peer over WebRTC. Only key presses cross the network, and both run the same simulation. The host plays on time with the keys it has, and never waits for a late one. Each press takes effect a moment later (the input delay).',
  fields: {
    peerjs:
      'Options for new Peer() (PeerJS). Empty uses the free PeerJS cloud broker and its STUN/TURN servers. Set host, port, path and secure to use your own PeerServer, and config.iceServers for your own STUN/TURN servers.',
    'peerjs.*': 'An option for new Peer() (PeerJS): host, port, path, secure, or config (with iceServers).',
    roomPrefix:
      'Put before the room code to make the broker id, keeping this game apart from other PeerJS apps. Both players need the same one.',
    roomCodeLength: 'How many characters a room code has.',
    roomCodeAlphabet:
      'The characters a room code is made of (by default only letters, as phones hide the digits behind another key, and neither vowels nor Y, so that no code spells a word). Use only capital letters and digits: a typed code loses anything else.',
    inputDelayMs:
      "How long after a key press it takes effect, at the start of a match before the ping is known (and always, for both players, with adaptiveDelay off). Higher hides more lag but feels softer; if the guest's ping is more than this, less some 30 ms, its keys come too late and count when they reach the host.",
    adaptiveDelay:
      "The guest's delay follows the lag: just enough for its keys to reach the host in time, going by the slowest second but one of the last delayWindowSeconds. It grows at once and shrinks smoothly. The host's own is minInputDelayMs. Online, the host's settings for this and the four below apply to both players.",
    minInputDelayMs:
      "The least the guest's adaptive delay goes down to, and what the host's keys wait, so that it has less of an edge.",
    maxInputDelayMs:
      "The most the adaptive delay goes up to. With a longer round trip than this, the guest's keys count when they reach the host.",
    delayMarginMs:
      "Added to the round trip for the guest's delay as a match starts, for the frames messages wait to be sent and read, and for jitter. (After that it is measured.)",
    delayWindowSeconds: 'How far back, in seconds, the slowest round trip or second counts.',
    hashCheckSeconds:
      "How often the two sides compare a fingerprint of the world. If they disagree, the host's world is copied to the guest. The host's setting counts for everyone in the match.",
    waitingNoticeSeconds:
      'Show "Waiting for opponent...", and silence the ships, after the game has stalled this long.',
    connectTimeoutSeconds: 'Give up connecting after this long.',
    pingSeconds: 'How often to measure the round trip (shown with the online status, and setting the delay).',
    awaySeconds:
      'A player whose tab or app is hidden, such as on a phone gone to sleep, is waited for this long after the last word from them, where others are given up on after half of connectTimeoutSeconds.',
    rejoinSeconds:
      "When the other player's page reloads or their connection is lost in the middle of a match, the host keeps the match and their seat for this long, and a player who lost touch goes on trying to get back in for as long. So does everyone when the host's page closes, as it may only be reloading. 0 ends the match at once. (A player who had switched away is given awaySeconds, if that is longer.)",
    maxSpectators: 'How many people can watch a game. Each one costs the host a little upload.',
  },
};
