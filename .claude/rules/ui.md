---
paths:
  - "src/**/*.tsx"
  - "src/**/ui/**"
  - "src/ui/**"
  - "src/pages/**"
  - "src/editor/**"
  - "src/app/main.ts"
  - "src/app/rewatch.ts"
  - "src/app/screen-keys.ts"
  - "src/match/screen-keys.ts"
  - "src/match/modes/**"
  - "src/settings/touch.ts"
  - "src/gauntlet/gauntlet-words.ts"
---

# UI code

Menus and overlays are React components in `src/ui/`, put together in `ui.tsx` there, the HUD's frame in `src/ui/hud-ui.tsx`, the menu's columns in `src/ui/kit/picker-ui.tsx`, the ships' stat sheets in `src/ui/ship-cards.tsx`, and what one mode has of its own in the `ui/` of its directory. `src/pages/index.ts` starts the page. `Game`
in `src/app/main.ts` (with `MatchFlow`, which it extends) owns the state and calls `this.render()` after changing
anything visible; the UI reads `game` and calls its methods. Don't write to the
DOM from `main.ts`, except the tab's title. What changes every frame, `src/ui/hud.ts` writes there: the
HUD bars, the dimming of its ability labels and the touch controls, the pointers at the edges. The config editor (`editor.ts`) is still plain DOM, around a CodeMirror text box
(`config-text.ts`); what it drafts, checks and saves is in `config-edits.ts`, which needs no page. The page fetches it all when the
editor is first opened: import nothing of it at the start.

A button that a key presses too is a `KeyButton` with the `Act` that it does, or a `HoldButton`, and never has the key's name in its words: the
label adds that by itself, from what the keys do on the screen that is up. What they do is said once, in a list of `KeyUse`s: `ScreenKeys` (`src/app/screen-keys.ts`), or
for what only one mode has, `choosingUses`, `fightUses` and `menuUses` in its file in `src/match/modes/`. So a new key goes there, with an `Act` of its own, and its button takes that. A key
whose button is missing fails the integration tests, whichever of them opens that screen; if it has none on purpose, its `KeyUse` says `noButton`.

They are styled with Tailwind utility classes in the markup (Tailwind 4 through
its Vite plugin). Shared pieces (`Overlay`, `Title`, `Button`, `Panel`, `Card`,
`Badge`...) live in `src/ui/kit/ui-kit.tsx` and own their classes: use them, and add
one there when a look repeats, rather than copying class lists between screens. The colours, font sizes and animations are in
`src/pages/shared/theme.css` and the base element styles in `styles.css` beside it: use those names (`text-gold`,
`border-line`, `bg-panel/85`...) rather than new hex values; `mise run lint` finds those in class names. Plain class names
next to the utilities (`ship-card`, `sel`, `lost`, `p0`...) are hooks for the
tests and `src/ui/hud.ts`; keep them. The config editor keeps ordinary CSS in
`styles.css`, since it builds its DOM from HTML strings.

The pages in `src/pages/tools/` are styled the same way, with the same theme, but have a style sheet of their own, `tools.css`, which also holds the colours that only
they use. (So the kit's components are not for them, only its `cx`.) No page has a `<style>` block or a class that Tailwind doesn't make, but for those hooks.

On an iPhone with a notch, held sideways, the page reaches the edges of the glass, and `#ui` leaves out the strip at each side that the phone wants kept clear. So give
widths there with `var(--vw)` (a hundredth of what is left: `max-w-[calc(96*var(--vw))]`), not `vw`. What is `fixed` goes by the whole glass: add `var(--notch-left)` (or `-right`) to
its place at a side. What is placed in window coordinates (spots of ships) is in something `fixed inset-0`.

## What the owner wants of every screen

- A control sits in the same place on computers and phones. Boxes keep their size, so that nothing jumps.
- What a ship's card in the picker says is never cut short, and every picker uses the same card (`ShipCard`). Where there is
  little room it is only the first line (name and score, and the role where it fits), as in the melee.
- The menu says what a mode is in a line or two (`intro`). Longer help goes in How to play.
- Something new that throws away what a player has (a run, a campaign, a fight under way) is held for about a second (`HoldButton`), with no dialog
  to confirm it and no way round the hold.
- A passing notice that all went well ("All your runs are sent.") goes away by itself.
- During a fight there is no list of ships, and by touch a player can thrust and turn at once. The pause menu has no
  volume slider of its own, as the speaker in the corner has one.
- In the campaign no popup covers the ships in the dock.
