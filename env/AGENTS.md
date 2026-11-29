# env

> The definition of the dev environment. Payloads live in `~/.synblast`, never here.

## What's here

| Path | Role |
|---|---|
| `manifest.json` | Every pinned tool: version, per-OS asset URL, SHA-256 and where the hash came from |
| `profiles/<name>/` | One 86Box machine: `profile.json` and its `86box.cfg.tmpl` |
| `dos/` | DOS boot files: `msdos622/` (`CONFIG.SYS`, `AUTOEXEC.BAT` for C:), `freedos/` (`FDCONFIG.SYS`, `FDAUTO.BAT`, put on the scripted FreeDOS C:) and `common/` (`BOOT.BAT` and `README.TXT` for D:) |

## Rules

- Every download is pinned in `manifest.json`.
- **Pinning a tool:** download it once, hash it with SHA-256, cross-check the publisher's sums when
  they exist (`"sha256Source": "publisher"`), otherwise record our own (`"pinned"`). Commit the
  manifest.

## Pitfalls

- When a publisher re-issues an archive under the same URL, the pin fails on purpose. Do not use
  the new file: re-pin it by the procedure above.
- Open Watcom's `tar.xz` is unpacked with the host's `tar`. On Windows that is
  `%SystemRoot%\System32\tar.exe`, run by absolute path: Git Bash's GNU `tar` reads `C:\...` as
  `host:file`.
- **`slow-386sx`'s COM1 is a 16450, with no FIFO.** 86Box takes an FCR write only on a 16550
  (`serial_ns8250.c`, `case 2` of the register write), so a 16-byte burst keeps one byte and drops
  the rest. MIDITEST's link sends a byte at a time when `IIR & 0xC0` is not `0xC0`. A run that never
  sees READY while MIDITEST's header is on screen has a lost link, not a hang: debug it with
  `midi check <vm> --keep --timeout 60`.
- **Accepted limit: SysEx reaches the Sound Blaster route by polling, not by interrupt.** On every
  `sb` route (23 combinations) 86Box b11186 (`2e4196f`) copies SysEx into the DSP read buffer without
  raising the IRQ (`snd_sb_dsp.c`: `sb_dsp_input_sysex`, lines 2774 to 2797, never calls `sb_irq`;
  `sb_dsp_input_msg` does, line 2765). MIDITEST polls for it, so `midi check` reports `pass-limit`
  while all 13,591 bytes arrive in order (full run, 2026-11-29). `polled` counts every byte the main
  loop took: 1,031 (the SysEx) on most machines, up to 1,211 on `hercules-msdos`. More than the SysEx
  plus 5% of the other bytes fails the run: the interrupt is dead.
- **Accepted limit: SysEx over 1,024 bytes.** 86Box b11186 stalls MIDI input on a longer SysEx (the
  host API's buffer is 1,024 bytes; commit `09d84c6`), so the test set's long SysEx is exactly 1,024.
- A full `midi check` takes about 17 minutes; one that never sees READY waits the whole `--timeout`.
- **Machine config.** Never write `uuid` or `cpu_override` in a template (each opens a dialog). Leave the
  Vibra's MIDI input settings at their defaults. `sb15-msdos` needs `dspver = 3` for DSP 1.05.
- **86Box falls back to MIDI input 0** when the named port is missing, so `vm run` looks the index up each time.
- **Boot files.** One `MENUDEFAULT=` line per menu: `setBootDefault` refuses any other count. `C:\JEMM` comes
  first on FreeDOS's `PATH`, because FreeDOS also ships an older Jemm in its `BIN`.
- **`slow-386sx` has one disk type for both drives**, so its D: uses C:'s geometry.

## Run / test

```sh
synblast tool fetch open-watcom
synblast tool verify open-watcom
synblast env check
```

## Related

- [tools/AGENTS.md](../tools/AGENTS.md): the CLI that reads these files
- [The 86Box lab](../docs/lab/86box-lab.md): the machines, setup and the MIDI check
