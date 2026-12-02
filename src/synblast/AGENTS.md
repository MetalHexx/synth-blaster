# synblast

> `SYNBLAST.EXE`'s source. The interface (screen, keyboard, wait meter, overview, channel view) has rules of its own.

## What's here

| Path | Role |
|---|---|
| `main.c` | Options (`/MONO`, `/CHECK`, `/FEED=`, `/KEYS=`; lab-only `/DUMP=<screen> /OUT=<file>`, which draws a reference screen and writes its 4,000 bytes of screen memory), startup and cleanup order, the loop |
| `video.c` `video.h` | The screen layer: far back buffer and shadow, row flush, mono conversion, soft-font blocks, restore |
| `roles.c` `roles.h` | The one colour table: a role per use, each with a colour and a mono look |
| `kbd.c` `kbd.h` | The INT 9 hook: a 32-slot ring of make and break events and the key-down table; `kbd_inject` puts an event in them (lab only) |
| `meter.c` `meter.h` | The wait meter: timer channel 0 in mode 2, and the longest gap between two MIDI services |
| `keys.c` `keys.h` | The one key-binding table: bindings by context (`K_OVERVIEW`, `K_CHANNEL`, `K_HELP`, `K_PROMPT`), the help rows of the first two, `key_lookup`, `key_mods`, `key_piano` (the piano's scan map) |
| `mouse.c` `mouse.h` | The INT 33h mouse, used only when a driver answers: cells, the left button, the pointer's show and hide |
| `editor.c` `editor.h` | The channel view's editor, no drawing: one `sound_t` copy of a channel, the focused row and operator, the keys' and the mouse's edits; every edit is an undo step and ends in `engine_set_sound`. Also the piano (the computer keyboard's notes, through `engine_message`) and Random and Mutate |
| `undo.c` `undo.h` | Undo and redo: 16 per-channel histories of 10 `sound_t` snapshots each way, in one far block |
| `dice.c` `dice.h` | The dice, ported from ReBeep Studio unchanged in its tuning: `dice_roll` a random voice for a shape, `dice_mutate` a nudge of one, a seeded xorshift32 |
| `ui.c` `ui.h` | The loop's interface pass: the overview and the channel view and the moves between them, keys, the mouse, volume and position by hand, the help, the quit prompt, a frame when something changed, `ui_yield` |
| `screens.h` `scr_*.c` | One screen each: its state and its drawing (`scr_ovw.c`, the overview, with its selection, focus and hit-testing; `scr_chan.c`, the channel view, drawn in parts from an `Editor`, with its hit-testing; `scr_help.c`, the two help overlays; `sample.c`, the fixed sample state `/DUMP=` draws through them: a new screen is added there and to `SCREENS` in `tools/lib/screens.mjs`) |

## Rules

- **Startup:** the card checks, `fm_init`, `engine_init`, `video_init`, `undo_init`, `dice_seed` (from the BIOS tick), `kbd_init`, `meter_init`, `isr_listen`. `cleanup()` reverses it
  and calls every module's done function, so one place restores the machine.
- **Draw from a state struct, never the engine.** A frame fills `ovw_state_t` (the channel view reads its `Editor`), composes the rows that differ from the last one shown,
  and flushes. A screen gains a field in its struct, not a read of the engine, and never draws in the last column.
- **The channel view is one `Editor` per open channel,** loaded from `engine_sound(part)` when the channel opens or when a channel move lands
  on it, and every edit ends in `engine_set_sound`, so notes already sounding follow it. Opening, leaving and moving between channels
  never release or cut a note: nothing in `editor.c` or the view's paths in `ui.c` calls `engine_silence` or a release. A move keeps only the
  focused row and operator. The view draws in parts (`SD_TOP`, `SD_VOICE`, `SD_GRID`, `SD_BAND`, `SD_BOTTOM`) and calls `ui_yield()` at
  least once per grid row and per band row; `chan_parts` lists a field the drawing reads, and the envelope (`env_levels`, integers only)
  is redrawn only when the focused operator's envelope values, the operator or the connection change. Its frame ends in column 78.
- **Undo is one history per channel, keyed by the channel and never by the editor,** so it survives moving away and back. An edit
  pushes the sound it replaces (`undo_edit`, ahead of `engine_set_sound`); a held key or a drag along one cell's bar is one step
  (`repeat` with the same key); every focus or operator move is an `undo_break`. Ctrl+Z and Ctrl+Y restore through
  `engine_set_sound`, so the chip follows. `undo_init` returns 0 without memory and the program then runs without undo: both keys
  say "Undo is unavailable: not enough memory".
- **The quit prompt** shows when Esc quits from the overview and any channel's `engine_sound` differs from `sounds[part]` (the
  whole `sound_t`). Y quits; N, Esc and Enter on Stay stay; Left, Right and Tab move between the buttons, Stay first; a click on a
  button picks it. Ctrl+C and Ctrl+Break never ask, and `/CHECK` Esc does nothing until a key script's phase B.
- **The piano plays only through `engine_message`** (`{ PARSE_CHANNEL, 0x90 | part, 48 + key, 100 }`, and `0x80 | part` on the
  break), on the channel on screen or the overview's selected one. `ui.c` passes every key event to `piano_event` first. The held
  keys get their note-offs, on the channel they started on, before the view or the channel changes and before the help or the prompt
  opens (`piano_release`); the piano is off while either is open, so Y and N reach the prompt. A piano note and a MIDI note on the
  same channel and key are one engine note: the piano's release releases it. F12 and F11 (Random, Mutate) are one undo step each
  and play the last piano key until both are up; they do nothing in the overview.
- **The overview's layout is deliberate:** the header row holds the version, chip, MPU-401 port, Dropped and Errors; the voices total
  (a bar of 18 and `n/18`) sits on its own row under the channel table, aligned with the per-channel voice blocks. Row 24 is the piano strip, as in the channel view. The chip is the
  literal `OPL3` because startup refuses any other; a `chip` field joins `ovw_state_t` when an OPL2 can run.
- **Drawing never holds MIDI for more than one small piece.** Every compose calls `ui_yield()` at least once per row, and
  `video_flush` calls it between rows. A loop over a whole region without it breaks the wait budget, however small each flush.
- **A frame runs when something it shows changed:** MIDI changes at most once per BIOS tick; keys and the mouse at once, after
  every queued key is drained and the mouse read once.
- **The 64 KB data group must hold:** the back buffer and the shadow are far (`_fmalloc`, 4,000 bytes each).
- **Roles, not colours.** Light cyan and cyan are the glow, light magenta (`R_MIDI`) only MIDI coming in, white and light grey text,
  blue a window background and never text. Mono is black, light grey, dark grey and white, with reverse for focus. Colour never
  carries a meaning alone: the selection, the focused field and the activity light also have a symbol or reverse video.
- **Soft-font codes `C7 CA CB CC CE CF D0`-`D8` are the 15 sixteenth blocks** (`VIDEO_BLOCK`), loaded on EGA and VGA and read back
  from plane 2; without them (`video_block_lines() == 0`) draw half blocks. No screen draws those codes as text.
- **Mono:** `video_mono()` (a mono card, the monitor's DCC, `/MONO`) picks the role table's mono column; a mono card (mode 7) also
  has each cell converted to normal, bright or inverse and written to `B000:`.
- **Interrupt files** (`kbd.c`, like `common/isr.c`): `#pragma off (check_stack)`, only globals, no library call, ports through
  `#pragma intrinsic`. `on_key` calls the old INT 9 handler by far call (the BIOS does the EOI, the shift flags and INT 1Bh), then
  empties the BIOS buffer: no key reaches DOS.
- **Keys come from the one table in `keys.c`.** A key is a binding in a context, and every `K_OVERVIEW` and `K_CHANNEL` binding has a
  help row in its table, which the overlay draws, so a new key is a table row and a help row. The `K_HELP` bindings (F1 and Esc close
  the window, Left and Right turn the channel help's page) have no rows: the window's frame says so; the `K_PROMPT` ones are Y, N, Esc, Enter, Left, Right, Tab and Shift+Tab, and the prompt's footer names only Y and N or Esc, so the others are in the user guide alone. The piano's keys are not bindings (`key_piano`). Modifiers match exactly. Enter
  and F2 open the selected channel; in the channel view F2 and Esc go back, Ctrl+Left and Ctrl+Right move to the previous or next
  channel, and PgUp, PgDn, Ctrl+PgUp, Ctrl+PgDn and Ctrl+S are unbound (reserved).
- **Hand changes go through `engine_message`,** as MIDI's controllers 7 and 10 do (`ui.c`), never into the engine's state
  directly: the last change, hand or MIDI, wins, and the view reads it back from `engine_part_state`.
- **The mouse is polled once per pass** (cells, the left button's rising edge, a drag along the bar it began on, a double-click on an
  overview row) and only when a driver answers. The pointer is hidden only around a row's write (`video_set_pointer_hide`).
- **Help is the view redrawn in full, dimmed, with the window over it,** on every change while it is open. The overview's help is one
  page; the channel view's has two (the key table, then what the controls mean).
- **Emergency exit:** Ctrl+C (the `2Eh` make with Ctrl down) and Ctrl+Break (`isr_break_seen()` or `E0 46`) leave at once, silently,
  in every mode. Esc quits from the overview (after the quit prompt when a sound was edited), except in `/CHECK` before a key script's phase B (and closes the help); in the channel view it goes back to the overview.
- **The meter owns timer channel 0** from `meter_init` to `meter_done`. In `/CHECK`, `meter_skip()` follows anything that is not the
  main loop (the feed), so `wait` is the longest gap since READY.

## Pitfalls

- A CP437 glyph above `7Fh` goes in a string literal of its own (`"\xFB" "  text"`), or the next hex digit joins it.
- `video_init` loads the font first, then turns blink off and hides the cursor: an IBM EGA's font load resets both.

## Run / test

```sh
synblast build run
synblast test run --suite dos   # keys-hook: Enter (opens a channel), Left (edits it: Attack Rate 15 becomes 14), Esc (leaves it), Esc (the quit prompt) and Y typed through DOSBox-X reach the INT 9 hook and quit (the case sees only that SYNBLAST quits, not the prompt, which the quit-prompt reference screen covers); hand-set: Right, Tab and Down set volume and position
synblast engine check           # SCREEN rows, the screen read-back and wait, on every machine
```

By hand after a change here: Esc, then the font, cursor, blink and clock are back; Ctrl+C and Ctrl+Break leave at once; with a mouse
driver, a click on a row, a volume bar and L, C or R sets that channel, and a drag along the bar follows the pointer.
With a MIDI note held on a channel, Enter opens it, and a change to any value is heard on that note at once; Esc, F2 and Ctrl+Left or
Right leave the note sounding.

## Related

- [src/AGENTS.md](../AGENTS.md): build rules and the shared code
