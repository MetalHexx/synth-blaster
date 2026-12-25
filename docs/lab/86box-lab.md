# The 86Box lab

Eight emulated DOS machines to run `SYNBLAST.EXE` and `MIDITEST.EXE` on, and a check that sends MIDI
into each one. For contributors; players never need it.

Windows 11 is the host this was built and tried on. Linux and macOS are untested: the machines start the
same way, but the MIDI helper (`midi list`, `midi run`, `midi check`, `vm run --midi`) is Windows only.
To set it up from a fresh clone, follow [Setting up the lab](86box-setup.md).

## Where things live

| Place | Holds |
|---|---|
| `env/` (repo) | The definition: `manifest.json` (pinned tools), `profiles/<vm>/` (a `profile.json` and an `86box.cfg.tmpl` each), `dos/` (boot files) |
| `~/.synblast/` (your home) | Everything else. Override with `SYNBLAST_HOME` or `--home <path>` |

```
~/.synblast/
├─ tools/<name>/<version>/   86Box, its ROMs, Jemm, FreeDOS, Open Watcom, DOSBox-X
├─ cache/                    verified downloads
├─ kept/                     a second copy of 86Box and its ROMs (see Pinned tools)
├─ 86box/86box_global.cfg    an isolated 86Box global config
├─ media/msdos622/           your three MS-DOS 6.22 floppy images, imported by media add
├─ seed/                     the master disk (c.img) made from your install, and its BIOS settings (nvr/)
├─ vms/<vm>/                 86box.cfg, c.img, d.img, nvr/
├─ baselines/<vm>/           c.img and nvr/ saved by vm snapshot
└─ runs/                     scratch copies made by midi check and engine check
```

## The eight machines

| VM | Board and CPU | RAM | Sound card (`BLASTER`) | Video | Boot choices |
|---|---|---|---|---|---|
| `mirror-msdos` | FIC PA-2012, Pentium MMX 233 | 16 MB | Vibra 16S (`A220 I5 D1 H5 P330 T6`) | ET4000 | none, emm386, jemm |
| `mirror-freedos` | same | 16 MB | Vibra 16S | ET4000 | none, jemm |
| `ega-msdos` | same | 16 MB | Vibra 16S | IBM EGA | none, emm386, jemm |
| `hercules-msdos` | same | 16 MB | Vibra 16S | Hercules mono | none, emm386, jemm |
| `slow-386sx` | Award 386SX, 16 MHz | 4 MB | Vibra 16S | ET4000 | none, emm386, jemm |
| `sb15-msdos` | FIC PA-2012, Pentium MMX 233 | 16 MB | Sound Blaster 1.5, DSP 1.05, OPL2 (`A220 I5 D1 T1`) | ET4000 | none, emm386, jemm |
| `sb20-msdos` | same | 16 MB | Sound Blaster 2.0, OPL2 (`A220 I5 D1 T3`) | ET4000 | none, emm386, jemm |
| `sbpro2-msdos` | same | 16 MB | Sound Blaster Pro 2, OPL3 (`A220 I5 D1 T4`) | ET4000 | none, emm386, jemm |

- The two `mirror-*` machines stand in for the real rig. The Vibra 16S has two MIDI routes, `mpu` (the MPU-401 at `330h`) and `sb` (Sound Blaster MIDI); the three older cards have
  `sb` only.
- 86Box has no board of the rig's own, so the PA-2012 stands in; the 386SX's speed is indicative only. Each `profile.json` holds the card, boots, disk geometry and ROMs;
  `86box.cfg.tmpl` is rendered into `vms/<vm>/86box.cfg` on every `vm run`: edit the template, never the 86Box dialog.
- Every window is resizable. A hand run (`vm run`) opens SYNBLAST (quit it for the DOS prompt) and has a mouse: PS/2, or serial on `slow-386sx`, which has no PS/2 port. Click in
  the window to give it your mouse; `Ctrl+End` or a middle click takes it back. A check run has no mouse and runs RUN.BAT instead: it owns COM1, its waits measured without one.
- `vm list` shows the machines and their state; `vm show <vm>` one machine's profile, disks and baseline.

## Disks and the D: layout

| Drive | Size | Made by | Lifetime |
|---|---|---|---|
| **C:** | 128 MB | `env setup` (a copy of the master disk), or a script for `mirror-freedos` | Kept. `vm snapshot` saves it as the baseline |
| **D:** | 64 MB (128 MB on `slow-386sx`) | `disk deploy`, `build run --deploy` | **Rewritten on every deploy.** Keep nothing on it |

`slow-386sx`'s BIOS has one user-defined disk type, shared by both drives, so its D: uses C:'s geometry.
```
D:\README.TXT
D:\ENV\BOOT.BAT    run by AUTOEXEC on every boot: sets BLASTER and the PATH; with no RUN.BAT, loads the mouse and starts SYNBLAST
D:\ENV\CTMOUSE.EXE the mouse driver: CuteMouse (GPL-2), read from the FreeDOS image at each deploy
D:\ENV\RUN.BAT     written only by midi check and engine check
D:\ENV\FEED.BIN    written only by engine check: the bytes SYNBLAST replays before READY
D:\ENV\KEYS.TXT    written only by engine check, for a card that plays: the key script
D:\SYNBLAST\       SYNBLAST.EXE
D:\LAB\            MIDITEST.EXE and anything else the build makes
```

D: is written by the CLI's own FAT16 writer, straight from `build/`. To move files while the machine is stopped:

| Goal | Command |
|---|---|
| Rebuild D: on every machine, or one | `synblast disk deploy [vm]` (`build run --deploy` builds first) |
| See what D: holds, including what DOS wrote | `synblast disk show <vm> [path]` |
| Copy a file or folder off D: | `synblast disk fetch <vm> <path> [--out <dir>]` (default `build/disk/<vm>/`) |
| Put a host file on D: | `synblast disk add <vm> <file> [--to <dir>]` (an 8.3 name) |

## Boot choices

Each machine boots to a menu of the choices its profile lists. The default is **none** (no memory manager), chosen after 5 seconds, so an unattended boot is the plainest one.
`emm386` loads MS-DOS `HIMEM.SYS` and `EMM386.EXE NOEMS` (MS-DOS machines only), `jemm` `C:\JEMM\JEMMEX.EXE NOEMS`.

`AUTOEXEC.BAT` (MS-DOS) or `FDAUTO.BAT` (FreeDOS) turns the choice into `SBBOOT=NONE`, `EMM386` or `JEMM`; MIDITEST shows it as `Boot:`. FreeDOS's `CONFIG` is the menu number, not
the block name.

## MIDI input

MIDI reaches a machine through one virtual cable.

1. Install [loopMIDI](https://www.tobias-erichsen.de/software/loopmidi.html) and add a port named `SYNBLAST` (`--port <name>` or `SYNBLAST_MIDI_PORT` for another name).
2. `synblast midi list` shows the PC's inputs and outputs; an **INDEX** is the `midi_input` 86Box takes. It moves when a device is plugged in, so `vm run` looks it up each time.
3. `synblast vm run <vm>` gives 86Box the `SYNBLAST` port (no such port: it warns and starts with no MIDI input). `--midi "<input name>"` picks another input and refuses a missing
   one.
4. To play by hand, start a machine with your keyboard's own input, such as an Arturia: `synblast vm run mirror-msdos --midi "<the name midi list shows>"`. To play a known test set
   instead, run `synblast midi run [--part short|sysex-short|sysex-long|burst|all] [--burst <s>]` while MIDITEST is running.

## `MIDITEST.EXE`

A silent lab tool, built beside `SYNBLAST.EXE` and deployed to `D:\LAB`. It is never in the release.

```
MIDITEST [/MPU | /SB] [/CHECK] [/LOG=file] [/ATTACH=file] [/?]
```

| Option | Does |
|---|---|
| `/MPU` · `/SB` | Read the MPU-401 · read Sound Blaster MIDI. Default: `/MPU` when `BLASTER` has a `P`, else `/SB` |
| `/CHECK` | Talk to the host over COM1 instead of waiting for Esc (the automated check uses it) |
| `/LOG=file` | Write the first 60,000 bytes received to `file` on exit. Later bytes are not saved and count as `Lost` |
| `/ATTACH=file` | With `/CHECK`, send `file` to the host with the report |

The screen shows a header (version, card and DSP, route and IRQ, `Boot:`, whether V86 mode is on), one line per MIDI message, and a status line of byte, message, SysEx, overrun,
lost and error counts and `Polled`, the bytes no interrupt took. On real cards `sb` can show some with a working interrupt. **Esc** quits.

## The automated check

```sh
synblast midi check [vm] [--boot none|emm386|jemm] [--route mpu|sb] [--skip-build] [--keep]
                    [--burst <s>] [--timeout <s>] [--port <name>]
```

For each machine, boot choice and route (37 combinations), it:

1. Copies the machine to `runs/` and boots that copy, never the machine's own files.
2. Runs `SYNBLAST /?` (its banner, into `SYNBLAST.OUT`), then `MIDITEST /CHECK` on the route, through `D:\ENV\RUN.BAT`.
3. Waits for MIDITEST to say READY, then sends the test set through the lab port: short messages on
   three channels, a short and a 1,024-byte SysEx, and a nonstop note burst (4 s of cable time by default).
4. Compares what MIDITEST reports with what was sent, byte for byte and in order.

A combination **passes** when the report is complete, its CRC matches, every byte arrives in order with no overrun, lost byte or error, and `SYNBLAST.EXE` printed its banner.
`pass-limit` is a pass where MIDITEST's main loop polled bytes the card raised no interrupt for (the SysEx; see [accepted limits](#accepted-limits)). A run that polls more than the
SysEx plus 5% of the other bytes fails, because the interrupt would not be proved. It exits 1 if any combination fails.

The report is `build/midicheck/<stamp>/report.json`, with a log per combination. A full run takes about 17 minutes (about 25 s per combination); one that never sees READY waits the
whole `--timeout` (240 s by default). Use `--keep` to keep a run folder for a failure.

## The engine check

```sh
synblast engine check [vm] [--boot none|emm386|jemm] [--route mpu|sb] [--skip-build] [--keep] [--timeout <s>] [--port <name>]
```

For each machine, boot choice and MIDI route (37 combinations), it copies the machine to `runs/`, then boots it with `SYNBLAST.EXE /CHECK /<route>` and runs
`MIDITEST /CHECK /<route>` after it through `D:\ENV\RUN.BAT`. What SYNBLAST must do follows the card:

| Card | Combinations | SYNBLAST must |
|---|---|---|
| OPL3, `mpu` and `sb`: the Vibra 16S machines (`mirror-msdos`, `mirror-freedos`, `ega-msdos`, `hercules-msdos`, `slow-386sx`) | 28 | play the engine test set on each input |
| OPL3, `sb` only (`sbpro2-msdos`) | 3 | play it on Sound Blaster MIDI |
| OPL2 (`sb15-msdos`, `sb20-msdos`), on its first route | 6 | refuse, with a reason that says it needs an OPL3 |

To play, SYNBLAST replays the feed, `D:\ENV\FEED.BIN`, and reports READY. The host then sends the cable set through the lab port: notes on all 16 channels, voice stealing, sustain,
controllers, register snapshots, scripted edits, layered notes, a load (every channel busy for about 5 s, the pool near its 18 voices and stealing), a SysEx and active sensing.
SYNBLAST reports its voice events, controllers and screen over COM1 (report A), and they must match the reference model. It also reads back the screen: the BIOS mode, the soft-font
block lines the card gave (16 on VGA, 14 on the EGA, none on Hercules) and the back buffer beside the card's screen memory, which must be the same (on a mono card, as converted).
Then MIDITEST receives a short tail, byte for byte. On either route, SYNBLAST's and MIDITEST's polled bytes stay within the SysEx plus 5% of the rest (`pollAllowance`). A refusal
passes when SYNBLAST sends `REFUSE` with the expected reason, `SYNBLAST.OUT` holds it, and the tail arrives the same way. `/CHECK`, `/FEED=<file>` and `/KEYS=<file>` are lab-only
options, not in `/?`; `/CHECK` ignores Esc.

**The event log.** Each event is 5 bytes: kind and cause; channel and shape (bit 0 layer 1 four-op, bit 1 layer 2 four-op, bit 2 layered); note; layer 1's voice; layer 2's voice
(`FFh` for none). A `MARK`, the lab's own record, has the snapshot tag or edit number as its note. An `.events.txt` shows a layered note with both, as `v6+9 2op+4op`.

**The `layers` part** gives channel 7 a second layer and plays layered notes against one-layer and four-op ones: a layer added under held and sustained notes, a full pool, a
one-layer note cutting a layered one, a four-op note cutting two, a layered note taking two, layer 2's edits, controllers and the pedal, four-op layers, and the layer removed. A
run fails unless its log holds a layered `ON` for each reason (reuse, free, released, held), a layered note cut, and a layered `ON` that cut two or more.

**The setup check.** The `sb` combination of each OPL3 machine (17 of the 37) first runs `A:\SYNBLAST.EXE /CHECK /SETUP` from a write-protected floppy (`SETUP.IMG`, read-only on
the host, holding the built `SYNBLAST.EXE`); its output goes to `SYNBLAST.OUT`, which the engine run then appends to. The host checks the `SETUP` line against the card (`mpuok=1`
only with an MPU-401, `sbok=1`), then plays MIDI clock, active sensing, a velocity-0 note-on and a note-off for about 1.5 s: none may choose an input. Then it plays a note-on and
note-off every 250 ms, and the screen must answer `CHOSE` within 15 s: by a note, on an input it offered, with `saved=0`. A write-protected floppy must fail the save quietly; a
prompt would hold the run until it timed out. A Vibra 16S may choose `MPU` or `SB`, the Pro 2 `SB`: the screen takes turns between the inputs, so the first to hear a note varies.
Those notes land before the engine run opens its input, outside its counts.

**Phase B.** With `/KEYS=<file>` (`D:\ENV\KEYS.TXT` here) SYNBLAST keeps running after report A, MIDI still serviced, and plays a key script into the live interface: a step a line,
`;` a comment; `TAP <combo>`, `CHORD <combo>` (a `TAP` in one pass, so every key event is queued before the interface looks), `DOWN` or `UP <key>`, `WAIT <ticks>`, `SHOT <name>`
(the screen's cells) and `AWAIT`, which waits for the host's `S`. The host's `S` after report A releases the first `AWAIT` and `loadSet()` starts at once: about 20 s of notes,
controllers and pressure on all 16 channels (no volume or position on the channels the script sets by hand), so the channel view redraws under load. When every load byte is counted
a second `S` releases the last `AWAIT`, the interface quits and `verifyKeys` judges report B. The DOS suite plays it without the load.

**The walk** is `interfaceScript()` in `tools/lib/keyscript.mjs`: channel 1's envelopes, undo and redo; Random and Mutate; a Variant switch; the help; on channel 7 a layer added,
detuned, moved by an interval and made four-op, then layer 1's waveform and the octave; on channel 8 a layer added under a held key, removed and brought back by undo; a position
and a volume set in the overview; and the quit prompt. Report B's `PROGRAM` lines (one a layer) and screen shots are judged.

**The wait limit.** Both reports carry `wait`, the longest time SYNBLAST was away from MIDI between two MIDI services since READY (report B's is never below report A's), and it
must be under 10 ms (`WAIT_LIMIT_US`, `tools/lib/engineverify.mjs`). A machine that misses it gets smaller drawing pieces (more `ui_yield()` calls, smaller rows in the envelope,
the grid and the overview's bars), never a higher limit. Longest wait, report B, in microseconds (report A's are 115 to 135 on the Pentium machines): `mirror-msdos` 1,404 to 1,449;
`mirror-freedos` 1,357 to 1,368; `ega-msdos` 3,989 to 4,017; `hercules-msdos` 321 to 407; `sbpro2-msdos` 1,348 to 1,367.

**Agreed exception: `slow-386sx`.** The meter marks the start and the end of every MIDI service, so a wait is only time SYNBLAST spent away from MIDI. On the 386SX it reads
6,052 to 6,765 us in report A and 15,668 to 17,130 us in report B (none, emm386 and jemm, each route), so a drawing piece of the interface walk is slower than the limit there. The
operator accepted the exception earlier (by hand: 7 channels at 999 bpm, random programs, stayed responsive; CC storms not tried). `WAIT_EXCEPTIONS` (`engineverify.mjs`) names it
with a 20 ms ceiling, over which it fails; the row reads `accepted exception to the 10000 us wait limit` and the closing line counts it. Every other machine keeps the limit.

The cable set carries lab-only markers too, control changes the engine ignores. A 102 with a number `n` makes `/CHECK` store the chip's register copy as snapshot `n` (32 at most),
which the host compares with a register model: each layer's voices must hold its operator registers, pitch, stereo bits and, for a four-op layer, the pair bit `104h` (the second
voice's pitch is not compared: the engine writes the first only, so the second keeps what an earlier note left); a free voice its key bit alone. SYNBLAST then silences the chip and
sends a last snapshot (tag 255): every key off, every level at its floor. A 103 with a number `k` logs a MARK and applies scripted edit `k` (0-17, `SCRIPTED_EDITS` in
`tools/lib/sounds.mjs`) to that channel's working program: 0-10 change layer 1 (7 the octave), 11 puts the built-in back, 12 adds layer 2, 13 removes it, and 14-17 change layer 2
(nothing on a one-layer program). The engine rewrites its voices, or on a change of shape releases its held notes (OFF edit).

The feed carries what the lab cable cannot send: running status, real-time bytes inside a message, malformed fragments and a 4,096-byte SysEx. The cable sends whole messages
(`midiOutShortMsg` in `winmidi.ps1`), and its SysEx is limited as in [accepted limits](#accepted-limits).

A full run takes about 50 minutes on the lab host (about 88 s per combination that plays, about 95 s with the setup check, 120 s on `slow-386sx`, 19 s per refusal). A machine that
still needs its first boot is `not-ready`: it is not run, counts as a failure, and the check exits 1. A combination that never sees READY waits the whole `--timeout` (300 s by
default). The report is `build/enginecheck/<stamp>/report.json`, with a `.log` per combination and an `.events.txt` of the decoded events when a report came. `--keep` keeps each
run folder under `runs/`.

## Snapshot, reset and clean

| Command | Does |
|---|---|
| `synblast vm snapshot <vm>` | Saves C: and the BIOS settings as the machine's baseline: take it after the first boot, which is what fills the BIOS settings |
| `synblast vm reset <vm>` | Restores the baseline, or with none rebuilds C: from the master disk. A machine's BIOS settings start empty unless the master disk has them, so it then needs a first boot again |
| `synblast vm create <vm> [--force]` | Makes a machine from the master disk; `--force` replaces its C: and `nvr/` |
| `synblast env clean [--all]` | Deletes `tools/`, `cache/`, `vms/`, `runs/` and `86box/`; keeps `kept/`, `seed/`, `baselines/` and `media/`. `--all` also deletes `seed/`, `baselines/` and `media/`, never `kept/` |

All of them refuse while a machine runs, and take `--preview` (change nothing) and `--yes`.

## Pinned tools

`env/manifest.json` pins each download by version, URL and SHA-256. The lab uses a **development build of 86Box**
(b11186) because release 6.0 does not deliver SysEx over Sound Blaster MIDI or pace MIDI input at cable speed. Such builds
are not kept on the build server forever, so 86Box and its ROM set are copied to `~/.synblast/kept/` and used from there
when the download is gone. Re-pin by the procedure in [env/AGENTS.md](../../env/AGENTS.md).

## Accepted limits

Known and accepted; the detail is in [env/AGENTS.md](../../env/AGENTS.md#pitfalls).

- SysEx reaches the Sound Blaster route by polling, not by interrupt, so those runs report `pass-limit`. The polled count is 1,031 bytes (all the SysEx) on most machines;
  `hercules-msdos` also polls some other bytes. Nothing is lost.
- SysEx over 1,024 bytes does not reliably arrive: 86Box b11186 jams its MIDI input or drops bytes. The test set's long SysEx is 1,024 bytes, and nothing longer is checked.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "CMOS checksum error" at boot | Press F1, then `vm snapshot` after the first good boot |
| A machine has empty BIOS settings (`env setup` names it as needing a first boot) | Do its first boot and snapshot it: [first boots](86box-setup.md#7-first-boots) |
| `not-ready` in an `engine check` or `midi check` report | The machine has had no first boot: [first boots](86box-setup.md#7-first-boots). The check does not run it and counts it as a failure |
| No MIDI reaches the machine | Check that loopMIDI is running with a port named `SYNBLAST`, then that `midi list` shows its INDEX and `vm run` printed the same one. If the named port is missing 86Box quietly uses input 0, so `vm run` warns and starts with none instead |
| An 86Box dialog opens at start | A config key is wrong: the templates must never carry `uuid` or `cpu_override` |
| No mouse in DOS, and a deploy warned `the mouse driver is left out` | Fetch what the warning names (`synblast tool fetch freedos`), then deploy again |
| `... is running` | Close that machine's 86Box window, then retry |
| `midi check` never sees READY | The host listens on a named pipe (`\\.\pipe\synblast-<id>`) and 86Box connects to it as COM1. A dialog, a hung boot or a lost link all look the same: run one combination with `--keep --timeout 60` and watch the window |
