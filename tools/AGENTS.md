# tools

> The `synblast` CLI: one Node entry point that drives the dev environment.

## What's here

| Path | Role |
|---|---|
| `synblast.mjs` · `commands/<noun>.mjs` | Entry point (Node 22 guard) · one file per noun (`env tool media build vm disk midi engine test release version repo site`); `commands/index.mjs` fixes the order help lists them in |
| `lib/cli` · `lib/paths` | Spec validation, argument parsing, help, the `--json` envelope, `CliError` and `UsageError` · home layout (`~/.synblast`) and repo layout; `NameError` for unsafe folder names |
| `lib/log` · `lib/fsx` | Output (stdout, stderr, colour, tables) · atomic writes and swaps (use `fsx` to replace a file or folder you built elsewhere; `tool fetch` swaps its own staging folder) |
| `lib/manifest` · `lib/download` · `lib/zip` | The tool manifest (`resolveTool`, install records) · pinned, SHA-256-checked downloads · zip reading and safe extraction |
| `lib/run` | `runProcess` (no shell), `resolveBinary` (env override, then the tool manifest), `runTool`, `versionParts` |
| `commands/build` · `lib/buildrun` · `lib/watcom` | `build run` (`buildTargets` in `lib/buildrun`, which `midi check` and `engine check` also call) compiles each target in `src/targets.json` into `build/` (`compileExe` runs `wcl` with the DOS flags, `resolveWatcom` finds it, and `build/gen/version.h` comes from the `package.json` version) and writes `build/build.json`; `--deploy` then deploys D: to every created machine; `build clean` deletes `build/`. Exports `readPackageVersion` |
| `lib/fat` · `lib/bootsector` | FAT12 floppy and FAT16 hard-disk images in pure JS (`buildFloppy`, `buildImage`, `checkImage`, `readImage`, `to83`, `toCrlf`; `editImage` changes a hard-disk buffer in place and throws before it touches a byte) · the floppy's boot sector, carried as bytes (no assembler here; its source is in the file's header comment), code pinned at `0x3E` |
| `lib/profiles` · `lib/vmcfg` · `lib/launch` · `lib/delivery` · `lib/proc` · `lib/vmcreate` · `commands/vm` | The machines: profile loading and validation · cfg template rendering (a hand run gets the mouse; a run with `pipePath`, a check, does not) · starting 86Box on any folder (`launch86Box`) · D: composition (`BOOT.BAT`, the mouse driver, the build), image and deploy (one per machine) · `createVm`, shared by `vm create`, `vm reset` and `env setup` · pid file, lock and running checks (`assertNotRunning` before every write to a machine) · `vm list show create run snapshot reset` |
| `lib/freedos` | `buildFreedosC`: the scripted FreeDOS C: for `mirror-freedos`, built in memory from the fetched `freedos` tool's `FD14LITE.IMG` (BASE packages), `JEMMEX.EXE` and `JEMM386.EXE` from the `jemm` tool and `env/dos/freedos`; `vm create` and `vm reset` call it for a `build` profile. `readMouseDriver` reads CuteMouse's `CTMOUSE.EXE` from the same image, for D: |
| `lib/media` · `lib/labstate` · `lib/seed` · `commands/media` · `commands/env` (`check setup clean`) | `media add` checks and imports the three MS-DOS 6.22 floppies into `media/msdos622/`; `vm run mirror-msdos --install` boots them on copies in `floppy/`. `labstate` only reads: whether MS-DOS is installed on the rig copy's C:, whether a machine needs a first boot, the next step. `env setup` verifies the rig copy's C: in memory, swaps its `CONFIG.SYS`, `AUTOEXEC.BAT` and `JEMM` for the lab's, saves it as the master disk in `seed/`, then creates the machines; a second run adds only missing machines, `--force` redoes the master disk. `env clean` keeps `kept/`, `seed/`, `baselines/` and `media/` unless `--all` (never `kept/`) |
| `lib/midi` · `lib/midiset` · `lib/guestlink` · `lib/midicheck` · `lib/bootmenu` · `commands/midi` | MIDI into the lab through the loopMIDI port `SYNBLAST` (the operator installs it); the helper `winmidi.ps1` is Windows PowerShell 5.1 only. `midi check` runs each machine, boot and route on a scratch copy under `runs/` (never the machine's own files) and fails a run that polls more than the SysEx plus 5% of the other bytes; it reports a machine that needs its first boot as `not-ready`. `guestlink` reads the guest's lines: `READY`, `RESULT`, `END`, `FAIL`, `FILE`, `DATA`, `COUNT`, and for the engine check `ENGINE`, `CHAN`, `SCREEN`, `VIDEO`, `CELLS <tag>` (`decodeReport`: `video`, and `cells` by tag), `REFUSE`, `SNAP`, `REGS` (a register snapshot: `decodeReport` joins them into `snapshots`), `SOUND` (`sounds`); `splitReports` cuts a transcript with two reports (a key script's) in two |
| `lib/midiparse` · `lib/enginemodel` · `lib/engineregs` · `lib/sounds` · `lib/engineset` · `lib/engineverify` · `lib/keyscript` · `lib/enginecheck` · `commands/engine` | MIDI bytes to messages · the reference engine: the voice events SYNBLAST must report · the register model, a second implementation of what `engine.c` writes to the chip · the 16 built-in sounds as data, a mirror of `src/synblast/sounds.c`, with `setOps` and the scripted edits · the engine test set: the feed, the cable set (its CC 102 markers make SYNBLAST store its registers, its CC 103 edits change a channel's sound, its `load` part keeps every channel busy for about 5 s) and MIDITEST's tail (`feed-only` puts the cable set in the feed); `loadSet({ quiet })` is phase B's 20 s load, with no volume or position change on the channels (from 0) the key script sets by hand · the check of a SYNBLAST report against the models: the events, each register snapshot, the quit snapshot, and, given the profile's `display`, `VIDEO` and the card's screen memory against the back buffer (`monoCardCells` for a mono card). `DISPLAYS` in `lib/screens` is the one list of displays: a profile's `display` is one of its keys, and it holds what `VIDEO` must say on each · `keyscript`: the interface walk `interfaceScript()` (the script text SYNBLAST's `/KEYS=` plays after report A, and what report B must show) and `verifyKeys` (judges report B: shots, sounds, `CHAN`, counters, the quit snapshot) · `engine check`: each machine and boot on a scratch copy, SYNBLAST in `/CHECK` mode from `D:\ENV\RUN.BAT` (the feed in `D:\ENV\FEED.BIN`; for a card that plays also `/KEYS=D:\ENV\KEYS.TXT`: after report A the `load` plays under the interface walk, then report B), then MIDITEST. Both reports must keep the longest MIDI wait under `WAIT_LIMIT_US` (10 ms, in `lib/engineverify`), except on a machine in `WAIT_EXCEPTIONS` (an agreed exception: `slow-386sx`, about 15 ms, a drawing piece, with a 20 ms ceiling; its waits are still measured and printed, and its row says `accepted exception`). Each machine, boot and route of its card (`--route` narrows) plays: `/CHECK /<ROUTE>` for SYNBLAST and MIDITEST, the screen judged against that input's port, and both programs' polled bytes within `pollAllowance`. Only an OPL2 card is refused (one combination per boot); `not-ready` as in `midi check` |
| `lib/dosbox` · `lib/dostest` · `lib/screens` · `commands/test` | `test run`: the `tools` suite, or `dos` (Windows only): headless DOSBox-X on a generated `-conf` runs `build/SYNBLAST.EXE`, one emulator per case, COM1 on TCP: `/?`, the `feed-only` set judged against the model and then (`/KEYS=C:KEYS.TXT`, the walk of `lib/keyscript`: an `S` for each of its two AWAITs, report B judged by `verifyKeys`), `keys-hook` (AUTOTYPE types Enter, Left, Esc, Esc, Y: a channel opens, is edited and left, the quit prompt asks, and SYNBLAST must quit and give DOS back, which is all the case can see of the prompt; no link), `hand-set` (`/CHECK` with no feed; AUTOTYPE types `right right tab right down tab left`, and the report's `CHAN` lines must hold the volume and position they set, the same as MIDI controllers 7 and 10 would; DOSBox-X's AUTOTYPE sometimes stops typing on a loaded host, whatever program runs, so each of the two cases gets 3 tries of 40 s and its line says when it needed more than one) `engine-sb` (the same run on Sound Blaster MIDI, a BLASTER with no P field), the OPL2 and `/MPU`-with-no-P refusals, and `screens` (one run dumps every screen of `SCREENS` in `lib/screens`, colour and mono, with `/DUMP=`; each is compared with `tests/screens/`, and `--write-screens` writes the dumps as references). Run folders: `build/dostest/` |
| `commands/disk` | The D: disk of each machine: `disk deploy` (rebuilds it) · `disk show` · `disk fetch` (copies off it) · `disk add` (edits it in place with `editImage`). Refuses while the machine runs. `deployCreated` is shared with `build run --deploy` |
| `lib/version` · `lib/release` · their commands | `package.json` and `CHANGELOG.md` kept in lockstep; `version show` reports `prerelease` (`0.0.x`) for CI · `release create` packs `build/SYNBLAST.EXE` and `release/` into the zip, floppy image, `SHA256SUMS.txt`, `release.json` and `NOTES.md` in `build/release/`; it fails listing every text-rule problem and a stale EXE banner |
| `lib/site` · `siteserve` · `sitedev` · `sitecheck` · `commands/site` | The product page: `site create` copies `site/` to `build/site/` and stamps the newest published release (pre-releases included) between the release markers · `site run` serves it at `http://127.0.0.1:8087/synth-blaster/` with live reload, a font trial and a three-width preview at `/synth-blaster/__dev/preview` · `site check` lints the build |
| `lib/guard` | The payload guard behind `repo check`: extension, size, name and magic-byte rules |
| `test/` | `*.test.mjs`; shared helpers in `helpers.mjs` (`runSynblast`, `captureStreams`, temp folders) |

## Rules

- **Grammar:** `synblast <noun> <verb> [args] [options]`. Nouns are singular things. Verbs come only from: `list show status check setup create add remove fetch verify run snapshot reset deploy clean bump`. A new verb is added here first, in the same change.
- Every noun and verb is a **spec object** (name, summary, args, options, run); help at every level comes from it, never by hand.
- Global options (`--json`, `--home <path>`, `--verbose`, `-h/--help`, `--version`) go anywhere;
  a verb's own options go **after the verb**.
- `--json` prints exactly one `{ ok, data, error }` on stdout. Exit codes: `0` ok, `1` failure,
  `2` bad usage.
- Verbs that can destroy user state are `destructive`: `--preview` changes nothing, and replacing
  anything needs `--yes` or a confirm.
- Node ≥ 22 built-ins only. **No npm dependencies**, ever. Paths via `path.join`; no shell.
- **Adding a command:** add the verb's spec to its noun file, register a new noun in
  `commands/index.mjs`, and add a test that checks its help and behaviour.

## Pitfalls

- `node --test` treats arguments as globs: quote them (`"tools/test/**/*.test.mjs"`).
- Tests use a temp `SYNBLAST_HOME`, never the real `~/.synblast`, and download from the local `test/serve.mjs`, never the network.
- Windows Node can't spawn a `.cmd` without a shell: tests fake tools with `process.execPath` and `*_PREFIX_ARGS`. Never call `test run --suite tools` from a test.
- DOSBox-X quitting by itself (`-exit`) drops serial bytes still in its UART: the DOS test stops it once the report is in.
- **`tar.xz` on Windows:** `tool fetch` runs `%SystemRoot%\System32\tar.exe` by absolute path. Git Bash's GNU `tar` reads `C:\...` as `host:file`.
- **Overrides:** every `SYNBLAST_*` variable is listed in [docs/lab/setup.md](../docs/lab/setup.md#3-the-home-folder). Tests point them at fakes (`SYNBLAST_HOME`, `_86BOX`, `_DOSBOX`, `_WATCOM`, `_MIDI_HELPER`, `_FREEDOS_BUILDER`) and a local server (`_GITHUB_API`, `_MANIFEST`), never the real home or network. `test/fake86box.mjs` and `fakedosbox.mjs` play SYNBLAST's guest (shared: `fakeguest.mjs`, which also reads the key script's grammar and plays report B) for the engine check and the DOS suite.

## Run / test

```sh
node tools/synblast.mjs --help
node tools/synblast.mjs test run --suite tools
```

## Related

- [AGENTS.md](../AGENTS.md): the repo map and hard rules
