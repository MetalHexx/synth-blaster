# env

> The definition of the dev environment. Payloads live in `~/.synblast`, never here.

## What's here

| Path | Role |
|---|---|
| `manifest.json` | Every pinned tool: version, per-OS asset URL, SHA-256 and where the hash came from |
| `profiles/<name>/` | One 86Box machine: `profile.json` (its `card`: `fm` `opl2` or `opl3`, `routes` `mpu` and/or `sb`; its `display`: `vga`, `ega` or `mono`, which the engine check's screen read-back expects; its `boots`) and its `86box.cfg.tmpl` |
| `dos/` | DOS boot files: `msdos622/` (`CONFIG.SYS`, `AUTOEXEC.BAT` for C:), `freedos/` (`FDCONFIG.SYS`, `FDAUTO.BAT`, put on the scripted FreeDOS C:) and `common/` (`BOOT.BAT`, which on a hand run loads the mouse driver and starts SYNBLAST, and `README.TXT` for D:) |

## Rules

- Every download is pinned in `manifest.json`.
- **Pinning a tool:** download it once, hash it with SHA-256, cross-check the publisher's sums when they
  exist (`"sha256Source": "publisher"`), else record our own (`"pinned"`), and commit the manifest.
- **`card.fm` and `card.routes`** set what `engine check` expects: [the engine check](../docs/lab/86box-lab.md#the-engine-check).
- **DOSBox-X** runs only `test run --suite dos`, on a configuration `lib/dosbox` generates, so it has no profile here. Only its Windows x64 pin has been run.

## Pitfalls

- When a publisher re-issues an archive under the same URL, the pin fails on purpose. Do not use
  the new file: re-pin it by the procedure above.
- **`slow-386sx`'s COM1 is a 16450, with no FIFO.** 86Box takes an FCR write only on a 16550
  (`serial_ns8250.c`, `case 2` of the register write), so a 16-byte burst keeps one byte and drops
  the rest. MIDITEST's link sends a byte at a time when `IIR & 0xC0` is not `0xC0`. A run that never
  sees READY while MIDITEST's header is on screen has a lost link, not a hang: debug it with
  `midi check <vm> --keep --timeout 60`.
- **Accepted limit: SysEx reaches the Sound Blaster route by polling, not by interrupt.** On every
  `sb` route (23 combinations) 86Box b11186 (`2e4196f`) copies SysEx into the DSP read buffer without
  raising the IRQ (`snd_sb_dsp.c`: `sb_dsp_input_sysex`, lines 2774 to 2797, never calls `sb_irq`;
  `sb_dsp_input_msg` does, line 2765). MIDITEST polls for it, so `midi check` reports `pass-limit`
  while all 13,591 bytes arrive in order. `polled` counts every byte the main loop took: 1,031 (the
  SysEx) on most machines; `hercules-msdos` polls some other bytes too, under 2% of them. More than
  the SysEx plus 5% of the other bytes fails the run: the interrupt is not proved.
- **Accepted limit: SysEx over 1,024 bytes.** Windows hands 86Box a longer one in 1,024-byte pieces,
  and a later piece waits for room the card never offers. Measured on `mirror-msdos`: 2,048 bytes
  stalled both routes after 1,024; on `mpu`, 1,040 arrived whole and 1,100 lost 44.
- **Machine config.** Never write `uuid` or `cpu_override` in a template (each opens a dialog). Leave the
  Vibra's MIDI input settings at their defaults. `sb15-msdos` needs `dspver = 3` for DSP 1.05.
- **86Box falls back to MIDI input 0** when the named port is missing, so `vm run` looks the index up each time.
- **Boot files.** One `MENUDEFAULT=` line per menu: `setBootDefault` refuses any other count. `C:\JEMM` comes
  first on FreeDOS's `PATH`, because FreeDOS also ships an older Jemm in its `BIN`.
- **The mouse is two halves, and only a hand run has it.** The template's `mouse_type` (`ps2`; `msserial` on `awardsx`, which has
  no PS/2 port) and `D:\ENV\CTMOUSE.EXE`, read from the `freedos` tool's image at each deploy. A check run (`pipePath`) renders
  `none` and its `RUN.BAT` stops `BOOT.BAT` loading the driver: the check owns COM1, and its waits were measured without one.

## Run / test

```sh
synblast tool fetch open-watcom
synblast tool verify open-watcom
synblast env check
```

## Related

- [tools/AGENTS.md](../tools/AGENTS.md): the CLI that reads these files
- [The 86Box lab](../docs/lab/86box-lab.md): the machines, setup and the MIDI check
