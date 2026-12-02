# synblast

> `SYNBLAST.EXE`'s source. The interface (screen, keyboard, wait meter, overview) has rules of its own.

## What's here

| Path | Role |
|---|---|
| `main.c` | Options (`/MONO`, `/CHECK`, `/FEED=`; lab-only `/DUMP=<screen> /OUT=<file>`, which draws a reference screen and writes its 4,000 bytes of screen memory), startup and cleanup order, the loop |
| `video.c` `video.h` | The screen layer: far back buffer and shadow, row flush, mono conversion, soft-font blocks, restore |
| `roles.c` `roles.h` | The one colour table: a role per use, each with a colour and a mono look |
| `kbd.c` `kbd.h` | The INT 9 hook: a 32-slot ring of make and break events and the key-down table |
| `meter.c` `meter.h` | The wait meter: timer channel 0 in mode 2, and the longest gap between two MIDI services |
| `keys.c` `keys.h` | The one key-binding table: bindings by context (`K_OVERVIEW`, `K_HELP`), the overview's help rows, `key_lookup`, `key_mods` |
| `mouse.c` `mouse.h` | The INT 33h mouse, used only when a driver answers: cells, the left button, the pointer's show and hide |
| `ui.c` `ui.h` | The loop's interface pass: keys, the mouse, volume and position by hand, the help, a frame when something changed, `ui_yield` |
| `screens.h` `scr_*.c` | One screen each: its state struct and its drawing (`scr_ovw.c`, the overview, with its selection, focus and hit-testing; `scr_help.c`, the help overlay; `sample.c`, the fixed sample state `/DUMP=` draws through them: a new screen is added there and to `SCREENS` in `tools/lib/screens.mjs`) |

## Rules

- **Startup:** the card checks, `fm_init`, `engine_init`, `video_init`, `kbd_init`, `meter_init`, `isr_listen`. `cleanup()` reverses it
  and calls every module's done function, so one place restores the machine.
- **Draw from a state struct, never the engine.** A frame fills `ovw_state_t`, composes the rows that differ from the last one shown,
  and flushes. A screen gains a field in its struct, not a read of the engine, and never draws in the last column.
- **The overview's layout is deliberate:** the header row holds the version, chip, MPU-401 port, Dropped and Errors; the voices total
  (a bar of 18 and `n/18`) sits on its own row under the channel table, aligned with the per-channel voice blocks. The chip is the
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
- **Keys come from the one table in `keys.c`.** A key is a binding in a context, and every `K_OVERVIEW` binding has a help row in
  its table, which the overlay draws, so a new key is a table row and a help row. The two `K_HELP` bindings (F1 and Esc close the
  window) have no rows: the window's frame says so. Modifiers match exactly.
- **Hand changes go through `engine_message`,** as MIDI's controllers 7 and 10 do (`ui.c`), never into the engine's state
  directly: the last change, hand or MIDI, wins, and the view reads it back from `engine_part_state`.
- **The mouse is polled once per pass** (cells, the left button's rising edge, a drag along the bar it began on) and only
  when a driver answers. The pointer is hidden only around a row's write (`video_set_pointer_hide`).
- **Help is the overview redrawn in full, dimmed, with the window over it,** on every change while it is open.
- **Emergency exit:** Ctrl+C (the `2Eh` make with Ctrl down) and Ctrl+Break (`isr_break_seen()` or `E0 46`) leave at once, silently,
  in every mode. Esc quits, except in `/CHECK` (and closes the help).
- **The meter owns timer channel 0** from `meter_init` to `meter_done`. In `/CHECK`, `meter_skip()` follows anything that is not the
  main loop (the feed), so `wait` is the longest gap since READY.

## Pitfalls

- A CP437 glyph above `7Fh` goes in a string literal of its own (`"\xFB" "  text"`), or the next hex digit joins it.
- `video_init` loads the font first, then turns blink off and hides the cursor: an IBM EGA's font load resets both.

## Run / test

```sh
synblast build run
synblast test run --suite dos   # keys-hook: F1 and Esc typed through DOSBox-X reach the INT 9 hook; hand-set: Right, Tab and Down set volume and position
synblast engine check           # SCREEN rows, the screen read-back and wait, on every machine
```

By hand after a change here: Esc, then the font, cursor, blink and clock are back; Ctrl+C and Ctrl+Break leave at once; with a mouse
driver, a click on a row, a volume bar and L, C or R sets that channel, and a drag along the bar follows the pointer.

## Related

- [src/AGENTS.md](../AGENTS.md): build rules and the shared code
