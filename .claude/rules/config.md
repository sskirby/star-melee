---
paths:
  - "config/**"
  - "schemas/**"
  - "docs/config-reference.md"
  - "src/types.ts"
  - "src/config*.ts"
  - "src/config-fields/**"
  - "src/ship-fields.ts"
  - "src/shipped-config.ts"
  - "src/schema.ts"
  - "src/abilities/**"
  - "src/migrations.ts"
  - "src/tweaks.ts"
  - "src/audio.ts"
  - "src/synth.ts"
---

# Config fields

Every field needs a type and a description. Run `mise run docs` after changing
either: it also makes the JSON schemas in `schemas/`, which every config file is
checked against, so the type is the check. Never edit a schema by hand.

- **Numbers:** use `Positive`, `NonNegative` or `Count` (`src/types.ts`), or
  `@minimum`/`@maximum` in a comment on the field, where others break the game.
- **A [min, max]:** `Range`, `NonNegativeRange`, `PositiveRange` or `CountRange`: one the wrong way round is then pointed out.
  Two numbers of which either may be the greater: a type whose name ends in `Ends`.
- **Defaults:** only the value in `config/`, never a copy in the code: a setting that a tweak takes
  out is filled in from there (`fillIn`, `src/schema.ts`). For ships, in `src/config-defaults.ts` or the ability's file.
- **Optional:** `?` only if leaving it out means something (no solar flares), or in the items of a list.
- **Two fields that depend on each other:** `contradictions` in `src/config.ts`.

- **Ships:** type in `src/types.ts`, description in `src/ship-fields.ts`.
- **Abilities:** all in `src/abilities/<type>.ts`, with defaults and stat-card
  wording.
- **Other files:** type in `src/types.ts`, description in
  `src/config-fields/<file>.ts`. Put an optional field in the shipped JSON too:
  a test compares the descriptions with that file.

## Changing the config format

Players save config tweaks in their browser (the tweaks editor, opened from the settings), stored
as patches against the files in `config/`. If you rename, move or remove a
config field or file, add a step to the end of `MIGRATIONS` in
`src/migrations.ts` (helpers: `rename`, `move`, `transform`, `drop`,
`renameFile`; see the comment at its top) and a case for it in
`test/tweaks.test.ts`. Never edit or reorder a migration that has shipped.
Adding a new field with a default needs no migration.
