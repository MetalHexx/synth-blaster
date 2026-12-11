# synblast

> `SYNBLAST.EXE`'s source. The interface (screen, keyboard, wait meter, overview, channel view) has rules of its own.

## What's here

| Path | Role |
|---|---|
| `main.c` | Options (`/SB`, `/MPU`, `/MONO`, `/CHECK`, `/FEED=`, `/KEYS=`; lab-only `/DUMP=<screen> /OUT=<file>`), startup and cleanup order, the loop |
| `video.c` `roles.c` `meter.c` | The screen layer (far back buffer and shadow, row flush, mono, soft font); the one colour table; the wait meter |
| `kbd.c` `keys.c` `mouse.c` | The INT 9 hook and its ring; the one key-binding table, with the help rows; the INT 33h mouse |
| `editor.c` `undo.c` `dice.c` | The channel view's editor (no drawing), per-channel undo, Random and Mutate |
| `ui.c` `scr_*.c` `screens.h` | The loop's interface pass; one screen each (state and drawing). `sample.c` holds the sample state `/DUMP=` draws: a new screen goes there and in `SCREENS` (`tools/lib/screens.mjs`) |

## Rules

- **Startup order:** card checks, `input_open`, `fm_init`, `engine_init`, `video_init`, `undo_init`, `dice_seed`, `kbd_init`,
  `meter_init`, `input_listen`. `cleanup()` reverses it, calling each done function (`input_close` for either input).
- **Draw from a state struct, never the engine:** a screen gains a field, not an engine read, and never draws in the last
  column. A frame composes only the rows that differ, then flushes.
- **Yield per row.** Every compose calls `ui_yield()` at least once per row (the channel view per grid and band row), and
  `video_flush` calls it between rows. A loop over a whole region without it breaks the wait budget.
- **Open, leave and move never cut a note:** no `engine_silence` or release in `editor.c` or the channel paths of `ui.c`.
  Every edit ends in `engine_set_sound`, so notes already sounding follow it.
- **Undo is keyed by the channel, never the editor.** An edit pushes the sound it replaces (`undo_edit`, before
  `engine_set_sound`); a held key or one drag is one step; every focus or operator move is an `undo_break`.
- **Hand changes go through `engine_message`,** as the piano and controllers 7 and 10 do, never into the engine's state: the
  last change wins. Held piano keys get their note-offs, on their own channel, before the view or channel changes and before
  the help or the prompt opens (`piano_release`).
- **Keys come from the one table in `keys.c`:** a new `K_OVERVIEW` or `K_CHANNEL` binding is a table row and a help row; the
  piano (`key_piano`) has PLAYING help rows. Key lists: `keys.c` and [the player guide](../../docs/guide/playing.md).
- **Quit:** Ctrl+C and Ctrl+Break leave at once, silently, in every mode; Esc in the overview asks first after an edit.
- **Interrupt files** (`kbd.c`, like `common/isr.c`): `#pragma off (check_stack)`, only globals, no library call, ports through
  `#pragma intrinsic`. `on_key` queues each key with the modifiers held then (`kbd_mods`: never ask later), then far-calls INT 9.
- **The meter owns timer channel 0** from `meter_init` to `meter_done`. `meter_begin` and `meter_end` bracket each
  `input_service`, so a wait never includes its run time. In `/CHECK`, `meter_skip()` follows anything but the main loop.
- **Roles, not colours:** colour never carries a meaning alone; focus and selection also have a symbol or reverse video.
- **Soft-font codes `C7 CA CB CC CE CF D0`-`D8` are the 15 sixteenth blocks** (`VIDEO_BLOCK`), loaded on EGA and VGA; without
  them (`video_block_lines() == 0`) draw half blocks. No screen draws those codes as text.
- **The 64 KB data group must hold:** the back buffer, shadow and undo are far (`_fmalloc`).
  What each view does: [how-it-works](../../docs/architecture/how-it-works.md).

## Pitfalls

- A CP437 glyph above `7Fh` goes in a string literal of its own (`"\xFB" "  text"`), or the next hex digit joins it.
- `video_init` loads the font first, then turns blink off and hides the cursor: an IBM EGA's font load resets both.

## Run / test

```sh
synblast build run
synblast test run --suite dos   # keys-hook, hand-set and the 14 reference screens (--write-screens rewrites them)
synblast engine check           # SCREEN rows, the screen read-back and wait, on every machine
```

By hand: Esc restores the font, cursor, blink and clock; Ctrl+C and Ctrl+Break leave at once; a held note follows an edit.

## Related

- [src/AGENTS.md](../AGENTS.md): build rules and the shared code
