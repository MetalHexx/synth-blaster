# synblast

> `SYNBLAST.EXE`'s source. The interface (screen, keyboard, wait meter, setup, overview, channel view) has rules of its own.

## What's here

| Path | Role |
|---|---|
| `main.c` | Options (`/SB`, `/MPU`, `/SETUP`, `/MONO`, `/CHECK`, `/FEED=`, `/KEYS=`; lab-only `/DUMP=<screen|dice|kits> /OUT=<file>`), the input decision, startup and cleanup order, the loop |
| `config.c` `setup.c` | `SYNBLAST.CFG` and the quiet disk-error handler; the setup screen's loop (its listening, keys and mouse) |
| `bank.c` `kit.c` | The factory banks and drum kits as far data (from `build/gen/bankdata.h`): copy a program out (`_fmemcpy`, assignment), compare with `_fmemcmp`, keep no near pointer to one. A channel's edited copy of a kit (`_fmalloc`, about 6.8 KB), and `/DUMP=kits` |
| `video.c` `roles.c` `meter.c` | The screen layer (far back buffer and shadow, row flush, mono, soft font); the one colour table; the wait meter |
| `kbd.c` `keys.c` `mouse.c` | The INT 9 hook and its ring; the one key-binding table, with the help rows; the INT 33h mouse |
| `editor.c` `undo.c` `dice.c` `dicedump.c` | The channel view's editor (no drawing; of the program, or on drums of the selected drum, whose selected layer and operator `settle` keeps on what it has), undo (one history for each side of a channel), Random and Mutate (neither may put a key out of tune: a heard operator's multiplier is rolled from 1/2, 1, 2, 4 and 8 and never nudged), and `/DUMP=dice` |
| `ui.c` `scr_*.c` `screens.h` | The loop's interface pass; one screen each (state and drawing; `scr_midi.c` is the setup screen, `scr_list.c` the sound list). `sample.c` holds the sample state `/DUMP=` draws: a new screen goes there and in `SCREENS` (`tools/lib/screens.mjs`) |

## Rules

- **Startup order:** card checks, `config_quiet_errors`, the input decision, `parse_reset`, `isr_hook_break`, `video_init`,
  `kbd_init`, `mouse_init`, the setup screen (when asked), `input_open`, `config_write`, `fm_init`, `engine_init`, `undo_init`,
  `dice_seed`, `meter_init`, `ui_open`, `input_listen`. `cleanup()` reverses it (`input_close` and `setup_close` are safe unopened).
- **`SYNBLAST.CFG` is beside the EXE** (never the current folder), written once its input has opened; `/SB`, `/MPU` and `/CHECK` never read it. A missing
  or damaged file, or `/SETUP`, asks; a saved MPU-401 that fails is passed over, the file left alone. A failed save is a row-21 notice, never a DOS prompt.
- **The setup screen polls, never listens** (its IRQ stays masked); with both inputs the DSP takes turns in MIDI mode, as in the
  emulator a DSP in MIDI mode keeps the MPU-401 from receiving. It closes before `input_open`.
- **Draw from a state struct, never the engine** (a screen gains a field), and never in the last column; a frame composes only the rows that differ. Every
  compose calls `ui_yield()` at least once per row, and `video_flush` between rows: a region loop without it breaks the wait budget.
- **Open, leave and move never cut a note:** no `engine_silence` or release in `editor.c` or the channel paths of `ui.c`. Every edit ends in `engine_set_program`, or on drums `engine_set_drum`; only `engine_pick`, `engine_restore`, `engine_restore_kit` and `engine_set_drums` change what a channel plays, leaving its sounding notes behind (never rewritten, only silenced). A kit with no edited drum is handed over as `own` NULL; the receiver of `engine_on_kit` frees the rest (`engine_free_kit`). The interface picks only when the bank or number changes: a pick of the slot a channel is on puts the factory program back over its edits.
- **Undo is keyed by the channel, never the editor, and each side has its own history.** An edit pushes the program it replaces (`undo_edit`, before
  `engine_set_program`); a held key or one drag is one step; every focus, operator or layer move is an `undo_break`. A step carries its bank and number; a pick is a step of its own (`undo_pick`; `engine_on_pick` on the MIDI path), marked as one so that its undo and redo end in `engine_restore` even in the same slot, and the open view follows a pick, a kit or a switch before the next key and draw (`editor_follow`): `Editor.slot` and `edited` are for drawing, so read the slot from `engine_normal_slot` (`engine_part_state` gives the side that plays, on drums the kit's slot). The drum side's steps are a drum (`undo_drum`, only once `engine_set_drum` returns 1: a push clears redo and may free a kit) or a kit changed away from (`undo_kit`; `engine_on_kit` on the MIDI path): a kit moves and is never copied, whoever holds it frees it or passes it on, and a history keeps one edited kit, the newest. Step it with `undo_drum_take`, apply, and `undo_drum_put` what was replaced. While the sound list is open its channel records and follows nothing: Enter records one step from the normal program, or the kit, found (none for the same unedited kit), Esc none and puts it back (a kit list that never moved touches nothing), and a switch of that channel (`engine_on_switch`) closes the list as Enter does, before it happens.
- **Hand changes go through `engine_message`** (the piano, from key 36 on a drum channel; controllers 7, 10 and 80-83), never engine state: the last one wins.
  `piano_release` ends held piano keys (each on the channel and note it started) and a struck drum before a view or channel change, F5, the help or prompt. Only the computer keyboard, Ctrl+Up and Ctrl+Down and the drum's arrows select a drum, never MIDI; a drum a step or the dice strikes is held by its number, as piano keys stop at 36 to 64.
- **Keys come from the one table in `keys.c`:** a new `K_OVERVIEW` or `K_CHANNEL` binding is a table row and a help row; the
  piano (`key_piano`) has PLAYING help rows. The sound list (`K_LIST`) is no overlay: the piano plays, and every mouse button is its own. Key lists: `keys.c` and [the player guide](../../docs/guide/playing.md).
- **Quit:** Ctrl+C and Ctrl+Break leave at once, silently, in every mode; Esc in the overview asks first after an edit. **Interrupt files** (`kbd.c`) follow [the handler rules](../AGENTS.md): `on_key` queues each key with its modifiers (`kbd_mods`), then far-calls INT 9.
- **The meter owns timer channel 0** from `meter_init` to `meter_done`. `meter_begin` and `meter_end` bracket each
  `input_service`, so a wait never includes its run time. In `/CHECK`, `meter_skip()` follows anything but the main loop.
- **Roles, not colours:** colour never carries a meaning alone; focus and selection also have a symbol or reverse video.
- **Soft-font codes `C7 CA CB CC CE CF D0`-`D8` are the 15 sixteenth blocks** (`VIDEO_BLOCK`), loaded on EGA and VGA; without
  them (`video_block_lines() == 0`) draw half blocks. No screen draws those codes as text.
- **The 64 KB data group must hold:** the back buffer, shadow, undo and banks are far. `DGROUP` is 8090h in
  `build/SYNBLAST.MAP`. Undo costs 41,920 bytes of far memory for programs (131 a step) and 43,520 for drums (136 a step).

## Pitfalls

- A CP437 glyph above `7Fh` goes in a string literal of its own (`"\xFB" "  text"`), or the next hex digit joins it.
- `video_init` loads the font first, then turns blink off and hides the cursor: an IBM EGA's font load resets both.

## Run / test

```sh
synblast build run
synblast test run --suite dos   # keys-hook, hand-set, the setup-* and refuse-usage cases and the 34 reference screens (--write-screens rewrites them)
synblast engine check           # SCREEN rows, read-back and wait, every machine: see the root AGENTS.md, "Which checks to run"
# By hand: Esc restores font, cursor, blink and clock; Ctrl+C and Ctrl+Break leave at once; a held note follows an edit.
```

## Related

- [src/AGENTS.md](../AGENTS.md): build rules and the shared code · [how-it-works](../../docs/architecture/how-it-works.md): each view
