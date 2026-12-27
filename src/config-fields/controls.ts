// What each field of config/controls.json is for (see game.ts for how these are used).

import type { FileDocs } from './index.ts';

const KEY = 'Key codes are KeyboardEvent.code values, like "KeyW", "ArrowUp" or "Period" (https://developer.mozilla.org/docs/Web/API/UI_Events/Keyboard_event_code_values).';

export const CONTROLS_DOCS: FileDocs = {
  about: `The keyboard keys a player has until they pick others on the Settings page's Keys page. ${KEY}`,
  fields: {
    players: 'Each player\'s keys, Player 1 first. Online, either set flies your ship.',
    'players[].thrust': 'Fire the engine. In the menu: pick the previous ship (in a team battle, go up to the ship before, and from the first to your budget).',
    'players[].down': 'Only used in the menu: pick the next ship (in a team battle, go down to the next ship). Optional: right also picks the next ship.',
    'players[].left': 'Turn left (counter-clockwise). In the menu: pick the previous ship (in a team battle, draw a new team, or lower your budget when you are on it).',
    'players[].right': 'Turn right (clockwise). In the menu: pick the next ship (in a team battle, draw a new team, or raise your budget when you are on it).',
    'players[].primary': 'Use the ship\'s first ability. In the menu, in a team battle: keep a ship when a new team is drawn, or let go of it (not with Enter, which starts the match).',
    'players[].secondary': 'Use the ship\'s second (special) ability. In the menu: switch the player between human and computer, or in the gauntlet between today\'s run and picking a ship.',
    pause: `Pause and resume the match (online, for both players); after a match, back to the menu. Between duels of a team battle, a tap pauses the countdown (not online) and holding it for a second quits the battle (online: leaves the game). Also closes the config editor and the online dialog. ${KEY}`,
    mute: `Turn sound off and on. ${KEY}`,
    mode: `In the menu: switch between a single duel and a team battle. ${KEY}`,
    replay: `On the result screen: watch the end of the fight again. ${KEY}`,
    ark: `In a battle of the campaign: call the ark for help, and then 1, 2 or 3 for which (4, 5 or 6 if one of those has another use). ${KEY}`,
    retreat: `In a battle of the campaign: held for a second, a gate opens some way off for your ships to leave it through (campaign.json \`retreat\`). ${KEY}`,
    settings: `On every screen but a fight: open the Settings page, and close it again. ${KEY}`,
  },
};
