---
paths:
  - "config/**"
  - "schemas/**"
  - "docs/config-reference.md"
  - "src/config/**"
  - "src/editor/config-*.ts"
---

# Config fields

Every field needs a type and a description. Run `mise run docs` after changing
either: it also makes the JSON schemas in `schemas/`, which every config file is
checked against, so the type is the check. Never edit a schema by hand.

- **Numbers:** use `Positive`, `NonNegative` or `Count` (`src/config/types.ts`), or
  `@minimum`/`@maximum` in a comment on the field, where others break the game.
- **A [min, max]:** `Range`, `NonNegativeRange`, `PositiveRange` or `CountRange`: one the wrong way round is then pointed out.
  Two numbers of which either may be the greater: a type whose name ends in `Ends`.
- **Defaults:** only the value in `config/`, never a copy in the code: a setting that a tweak takes
  out is filled in from there (`fillIn`, `src/config/schema.ts`). For ships, in `src/config/config-defaults.ts` or the ability's file.
- **Optional:** `?` only if leaving it out means something (no solar flares), or in the items of a list.
- **Two fields that depend on each other:** `contradictions` in `src/config/config.ts`.

- **Ships:** type in `src/config/types.ts`, description in `src/config/ship-fields.ts`.
- **Abilities:** all in `src/config/abilities/<type>.ts`, with defaults and stat-card
  wording.
- **Other files:** type in `src/config/types.ts`, or for the campaign and missions in `campaign-types.ts` and `mission-types.ts` there, description in
  `src/config/config-fields/<file>.ts`. Put an optional field in the shipped JSON too:
  a test compares the descriptions with that file.

## Changing the config format

Players save config tweaks in their browser (the tweaks editor, opened from the settings), stored
as patches against the files in `config/`. If you rename, move or remove a
config field or file, add a step to the end of `MIGRATIONS` in
`src/config/migrations.ts` (helpers: `rename`, `move`, `transform`, `drop`, `remove`,
`renameFile`; see the comment at its top) and a case for it in
`unit/src/config/tweaks.<subject>.test.ts`. Never edit or reorder a migration that has shipped.
Adding a new field with a default needs no migration.

Lists that grow as the game does (ships, quests, ark mods, places, upgrades...) are in `NAMED_LISTS` (`src/config/list-tweaks.ts`), so that players
who changed such a list still get what is added to it. Add any new list whose entries have a name
(`unit/src/config/list-tweaks.test.ts` finds most of them, but not one of a new config file: add that to its `FILES`).
Renaming an entry needs a migration, as tweaks go by its name.
