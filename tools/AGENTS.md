# tools

> The `synblast` CLI: one Node entry point that drives the dev environment.

## What's here

| Path | Role |
|---|---|
| `synblast.mjs` · `commands/<noun>.mjs` | Entry point (Node 22 guard) · one file per noun (`env tool build vm disk midi test release version repo site`); `commands/index.mjs` fixes the order help lists them in |
| `lib/cli` · `lib/paths` | Spec validation, argument parsing, help, the `--json` envelope, `CliError` and `UsageError` · home layout (`~/.synblast`) and repo layout; `NameError` for unsafe folder names |
| `lib/log` · `lib/fsx` | Output (stdout, stderr, colour, tables) · atomic writes and swaps (use `fsx` to replace a file or folder you built elsewhere; `tool fetch` swaps its own staging folder) |
| `lib/manifest` · `lib/download` · `lib/zip` | The tool manifest (`resolveTool`, install records) · pinned, SHA-256-checked downloads · zip reading and safe extraction |
| `lib/run` | `runProcess` (no shell), `resolveBinary` (env override, then the tool manifest), `runTool`, `versionParts` |
| `commands/build` · `lib/watcom` | `build run` compiles each target in `src/targets.json` into `build/` (`compileExe` runs `wcl` with the DOS flags, `resolveWatcom` finds it, and `build/gen/version.h` comes from the `package.json` version) and writes `build/build.json`; `--deploy` then deploys D: to every created machine; `build clean` deletes `build/`. Exports `readPackageVersion` |
| `lib/fat` · `lib/bootsector` | FAT12 floppy and FAT16 hard-disk images in pure JS (`buildFloppy`, `buildImage`, `checkImage`, `readImage`, `to83`, `toCrlf`; `editImage` changes a hard-disk buffer in place and throws before it touches a byte) · the floppy's boot sector, carried as bytes (no assembler here; its source is in the file's header comment), code pinned at `0x3E` |
| `lib/profiles` · `lib/vmcfg` · `lib/launch` · `lib/delivery` · `lib/proc` · `commands/vm` | The machines: profile loading and validation · cfg template rendering · starting 86Box on any folder (`launch86Box`) · D: composition, image and deploy (one per machine) · pid file, lock and running checks (`assertNotRunning` before every write to a machine) · `vm list show create run snapshot reset` |
| `lib/freedos` | `buildFreedosC`: the scripted FreeDOS C: for `mirror-freedos`, built in memory from the fetched `freedos` tool's `FD14LITE.IMG` (BASE packages), `JEMMEX.EXE` and `JEMM386.EXE` from the `jemm` tool and `env/dos/freedos`; `vm create` and `vm reset` call it for a `build` profile |
| `lib/seed` · `commands/env` (`check setup clean`) | `env setup` copies ReBeep's MS-DOS disk and BIOS settings once, read-only, into `seed/`, cleans and verifies the in-memory copy, swaps it in, then creates the machines. A second run adds only a missing `nvr/` and missing machines; `--force` redoes the copy; `env clean` keeps `kept/`, `seed/` and `baselines/` unless `--all` (never `kept/`) |
| `lib/midi` · `lib/winmidi.ps1` · `lib/midiset` · `lib/guestlink` · `commands/midi` | MIDI from the PC into the lab through the loopMIDI port `SYNBLAST` (the operator installs it): `winmidi.ps1` is the Windows PowerShell 5.1 helper (winmm.dll, JSON lines, cable-speed pacing), `midi.mjs` runs it (`listPorts`, `inputIndex`, `openSender`), `midiset.mjs` is the known test set and `compareBytes`, `guestlink.mjs` is the host end of MIDITEST's `/CHECK` serial link (`openLink` on a named pipe or socket, `parseLine`, `decodeReport`) · `midi list run check`; `vm run --midi` and `env check` use it. `lib/midicheck` + `lib/bootmenu`: `midi check` runs every machine, boot choice and route on a scratch copy under `runs/` (never the machine's own files; `setBootDefault` rewrites its `MENUDEFAULT=` line), sends the test set once MIDITEST says READY, compares what arrived and writes `build/midicheck/<stamp>/report.json`; Windows only, tests use `test/fake86box.mjs` (plays the guest on the cfg's pipe) with `test/fakemidi.mjs` (`SYNBLAST_FAKE_MIDI_LOG`) |
| `commands/disk` | The D: disk of each machine: `disk deploy` (rebuilds it) · `disk show` · `disk fetch` (copies off it) · `disk add` (edits it in place with `editImage`). Refuses while the machine runs. `deployCreated` is shared with `build run --deploy` |
| `lib/version` · `lib/release` · their commands | `package.json` and `CHANGELOG.md` kept in lockstep; `version show` reports `prerelease` (`0.0.x`) for CI · `release create` packs `build/SYNBLAST.EXE` and `release/` into the zip, floppy image, `SHA256SUMS.txt`, `release.json` and `NOTES.md` in `build/release/`; it fails listing every text-rule problem and a stale EXE banner |
| `lib/site` · `siteserve` · `sitedev` · `sitecheck` · `commands/site` | The product page: `site create` copies `site/` to `build/site/` and stamps the newest published release (pre-releases included) between the release markers · `site run` serves it at `http://127.0.0.1:8087/synth-blaster/` with live reload, a font trial and a three-width preview at `/synth-blaster/__dev/preview` · `site check` lints the build |
| `lib/guard` | The payload guard behind `repo check`: extension, size, name and magic-byte rules |
| `test/` | `*.test.mjs`; shared helpers in `helpers.mjs` (`runSynblast`, `captureStreams`, temp folders) |

## Rules

- **Grammar:** `synblast <noun> <verb> [args] [options]`. Nouns are singular things. Verbs come only from: `list show status
  check setup create add remove fetch verify run snapshot reset deploy clean bump`. A new verb is added here first, in the same change.
- Every noun and verb is a **spec object** (name, summary, args, options, run). Help is rendered
  from it at every level (`synblast`, `synblast <noun>`, `synblast <noun> <verb> --help`), never by hand.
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
- Windows Node can't spawn a `.cmd` without a shell. Tests fake tools with `process.execPath` and
  the `*_PREFIX_ARGS` overrides. Never call `test run --suite tools` from a test.
- **`tar.xz` on Windows:** `tool fetch` runs `%SystemRoot%\System32\tar.exe` by absolute path. Git Bash's GNU `tar` reads `C:\...` as `host:file`.
- **Overrides:** `SYNBLAST_HOME`, `SYNBLAST_REPO_ROOT`, `SYNBLAST_MANIFEST` (absolute paths; the last points the CLI at another tool manifest), `SYNBLAST_GITHUB_API` (the GitHub API base for `site create` and `site run`, so tests use a local server; the token is sent only to the default api.github.com), and `SYNBLAST_WATCOM` (an absolute `wcl` path that wins over the fetched Open Watcom; `SYNBLAST_WATCOM_PREFIX_ARGS` is a JSON array placed before its arguments), `SYNBLAST_86BOX` (an absolute 86Box path that wins over the fetched one; `SYNBLAST_86BOX_PREFIX_ARGS` likewise) `SYNBLAST_FREEDOS_BUILDER` (an absolute path to a FreeDOS C: builder module, for tests), `SYNBLAST_MIDI_PORT` (the lab's port name, default `SYNBLAST`) and `SYNBLAST_MIDI_HELPER` (an absolute program that replaces the PowerShell helper; `_PREFIX_ARGS` likewise; tests use `test/fakemidi.mjs`).

## Run / test

```sh
node tools/synblast.mjs --help
node tools/synblast.mjs test run --suite tools
```

## Related

- [AGENTS.md](../AGENTS.md): the repo map and hard rules
