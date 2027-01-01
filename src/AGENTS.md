# src

> The DOS programs, `SYNBLAST.EXE` and `MIDITEST.EXE`, in C, built with the pinned Open Watcom.

## What's here

| Path | Role |
|---|---|
| `targets.json` | The build targets: `name` (8.3, uppercase), `source` (a folder in `src/`), `shared` (folders in `src/` whose `*.c` join the target: `common`), `format` (`exe`) |
| [`banks/`](banks/AGENTS.md) | The factory banks' source files and `banks.json`, which the build turns into far data in `SYNBLAST.EXE` |
| `common/` | Code both programs share: the BLASTER fields (`card`), the BIOS clock, the MIDI byte parser (`parse`), the interrupt handler (`isr`), the COM1 link to the host (`link`), CRC-32 and the BIOS screen helpers (`show`, which only `MIDITEST.EXE` draws with) |
| `synblast/` | `SYNBLAST.EXE`: `main` (startup, options, the input decision, quitting), `config` (`SYNBLAST.CFG`, the saved MIDI input beside the EXE, and the critical-error handler that keeps a disk from asking Abort, Retry, Fail), `setup` (the setup screen's loop: it polls both inputs for a note, and takes keys and the mouse), `input` (opens, listens to and closes the input, the MPU-401 or Sound Blaster MIDI, polling the DSP on the latter, and feeds MIDI to the engine), `engine` (16 parts over the OPL3's 18 voices, each with a normal side and a drum side), `fm` (the chip's registers), `sounds` (the program model, one or two layers, the rules that change it, and how long a released or ringing note lasts), `bank` (the factory banks, 128 programs each, and their drum kits), `kit` (a channel's edited copy of a kit), the interface (`video`, `roles`, `kbd`, `keys`, `mouse`, `meter`, `editor`, `undo`, `dice`, `ui`, `scr_*`: [its rules](synblast/AGENTS.md); [what it does](../docs/guide/playing.md)), `check` (the lab-only `/CHECK` mode, which reports the engine and the screen to the host over COM1 for `synblast engine check`), `keyscr` (the key script `/KEYS=` plays into the interface after the engine's report) |
| `miditest/` | `MIDITEST.EXE`: a silent lab tool that reads MIDI on the card's interrupt and shows it, or with `/CHECK` reports it to the host over COM1. It is lab-only: it goes to `D:\LAB`, never into the release package ([how to use it](../docs/lab/86box-lab.md#miditestexe)) |

## Rules

- **Build:** `synblast build run` compiles every `*.c` of a target's folder and its `shared` folders with `wcl`
  (`-zq -bt=dos -l=dos -mm -3 -os -w4`) and links one EXE into `build/`. `-3` emits 386 instructions in
  16-bit real-mode code, for the 386 floor.
- **A real-mode program with a 386 floor.** Medium model (far code, near data); no protected mode, no 32-bit code.
- **C89:** declarations at the top of a block.
- **Shared code lives in `common/`.** A file in `synblast/` or `miditest/` includes it as `"../common/<name>.h"`.
- **No floating point in the engine.** `synblast/engine.c` stays integer-only.
- **The note path keeps up with a 386SX:** `common/parse.c` and `synblast/engine.c`, `fm.c` and `sounds.c` are built
  without stack checks, `fm.c` with inline `inp` and `outp`. After changing them, run `synblast engine check slow-386sx --boot none --route mpu` ([which checks when](../AGENTS.md#which-checks-to-run)).
  A drum note copies its one 128-byte drum out of far memory; nothing on the note path, a program change or CC 83 copies a kit.
- **Each channel starts on its program of the Default multi** (`bank_default`, in the first factory bank), channel 10 on drums. The engine copies programs out of the banks into 16 working programs, which a normal channel's notes read; a drum channel's read the drum on their key. `engine_pick` changes the program or kit of the side that plays, `engine_restore` and `engine_set_program` the normal side's, `engine_restore_kit` and `engine_set_drum` the drum side's, `engine_restore_idle_mix` the mutes and crossfader of the side that does not play, and `engine_set_drums` which side plays.
- **The version comes only from `build/gen/version.h`** (`SYNBLAST_VERSION`, `SYNBLAST_VER_MAJOR/MINOR/PATCH`), generated from
  `package.json`. Use the compile-time literal (`"SYNTH-BLASTER " SYNBLAST_VERSION`), never `printf("%s", ...)`, so the
  EXE's bytes hold the version string.
- **Output names are 8.3 and uppercase.**
- **`build/gen/bankdata.h` is generated from `banks/`** and only `synblast/bank.c` includes it. Generated C is never committed.
- **Includes:** a quoted include resolves beside the including file, and the build adds only `build/gen` to the include path.

## Pitfalls

- **Never write the version, or a definition of the `SYNBLAST_VERSION` macro, in `src/`.** The version check rejects a
  `#define` of it in tracked `.c` and `.h` files, so keep docs clear of that form too.
- **Never add a source folder to the compiler's include path:** a header there could shadow a system one (`<dos.h>`).
- **An interrupt handler runs on someone else's stack** (SS is not DGROUP): its file gets `#pragma off (check_stack)`, it touches
  only globals, and it calls no library function. The build has no `-oi`, so `#pragma intrinsic(inp, outp, _disable, _enable)`
  is what keeps `inp` and `outp` inline (`common/isr.c`, `synblast/kbd.c`).
- **The COM1 link must not assume a FIFO.** `link_open` reads the IIR after enabling the FIFO
  and `send` writes one byte per empty transmitter when there is none (`common/link.c`).

## Run / test

```sh
synblast tool fetch open-watcom
synblast build run
synblast engine check     # the full matrix, about 72 minutes: see the root AGENTS.md, "Which checks to run"
```

Then run `SYNBLAST` in DOS.

## Related

- [tools/AGENTS.md](../tools/AGENTS.md): the `build` noun, `lib/watcom` and the `SYNBLAST_WATCOM` override
