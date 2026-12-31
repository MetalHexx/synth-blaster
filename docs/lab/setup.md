# Lab setup

From a fresh clone to a built `SYNBLAST.EXE`.

## 1. Prerequisites

| Need | Check |
|---|---|
| Node.js 22 or newer | `node --version` |
| Git | `git --version` |
| About 1 GB free | for the Open Watcom download and its unpacked files (`env check` reports the free space) |
| A `tar` that reads xz, to unpack Open Watcom | Windows: its own `System32\tar.exe`. Linux: GNU tar with `xz-utils`. macOS: its own `tar` |

```sh
git clone https://github.com/MetalHexx/synth-blaster.git
cd synth-blaster
node tools/synblast.mjs env check
```

`env check` reports the host and the fetched tools. A tool that is not fetched yet is only information.

> Tip: `npm link` once, and use `synblast …` instead of `node tools/synblast.mjs …`. Below,
> `synblast` stands for either.

## 2. Fetch the compiler and build

```sh
synblast tool fetch open-watcom   # about 150 MB, checked against its pinned SHA-256
synblast build run                # compiles build/SYNBLAST.EXE
```

- On Windows, `tool fetch` unpacks with `%SystemRoot%\System32\tar.exe`, run by absolute path: Git
  Bash's GNU `tar` reads `C:\...` as `host:file`.
- Run `SYNBLAST` in DOS, from a real PC, a floppy through a Gotek, or an emulator you mount
  `build/` in. The first run shows the setup screen: choose a MIDI input, and the overview shows its version. Esc quits.
- Something odd? `synblast tool verify` re-hashes the fetched files, and `synblast build clean`
  deletes `build/`.

## 3. The home folder

The environment lives outside the repo, in `~/.synblast`: the fetched tools and the download cache,
the lab (floppies, master disk, machines), and the songs you give the
[MIDI player](../../.claude/skills/midi-player/SKILL.md) (`env clean` leaves them). Nothing in it is ever committed.

| Override | Effect |
|---|---|
| `--home <path>` or `SYNBLAST_HOME` | Use another home folder |
| `SYNBLAST_WATCOM` | An absolute path to `wcl`, used instead of the fetched Open Watcom |
| `SYNBLAST_WATCOM_PREFIX_ARGS` | A JSON array of arguments placed before `wcl`'s own |
| `SYNBLAST_86BOX`, `SYNBLAST_MIDI_PORT`, `SYNBLAST_MIDI_HELPER` | The lab's 86Box, MIDI port name and MIDI helper: see the [lab page](86box-lab.md) |
| `SYNBLAST_DOSBOX` | An absolute path to DOSBox-X, used instead of the fetched one. Off Windows the [DOS test](#the-dos-test) starts only with it: the tools tests point it at a fake, and a real DOSBox-X there is unverified |
| `SYNBLAST_86BOX_PREFIX_ARGS`, `SYNBLAST_MIDI_HELPER_PREFIX_ARGS`, `SYNBLAST_DOSBOX_PREFIX_ARGS` | Like `SYNBLAST_WATCOM_PREFIX_ARGS`, for 86Box, the MIDI helper and DOSBox-X |
| `SYNBLAST_FREEDOS_BUILDER` | An absolute path to a module exporting `buildFreedosC`, used instead of `lib/freedos.mjs` (for tests) |
| `SYNBLAST_REPO_ROOT`, `SYNBLAST_MANIFEST` | Point the CLI at another repo root, or another tool manifest (absolute paths; for tests) |
| `SYNBLAST_GITHUB_API` | The GitHub API base `site create` and `site run` ask for the release (for tests) |

## 4. Everyday loop

```sh
synblast build run                       # edit src/, compile
synblast test run --suite tools          # the CLI's own tests
synblast test run --suite dos            # Windows: the build, in headless DOSBox-X
synblast release create --skip-build     # package the current build/ into build/release/
synblast site run                        # preview the product page at http://127.0.0.1:8087/synth-blaster/
```

Then run `SYNBLAST` in DOS to see the build. [Contributing](contributing.md) lists the checks to
run before a PR.

### The DOS test

Windows only. It needs DOSBox-X once, then a build:

```sh
synblast tool fetch dosbox-x             # about 45 MB, checked against its pinned SHA-256
synblast build run
synblast test run --suite dos            # about 2 minutes, no window and no sound
```

| Case | `SYNBLAST.EXE` must |
|---|---|
| `help` | Show its version for `/?`, and name `/SB`, `/MPU` and `/SETUP` |
| `engine` | Play the engine test set from a file and report what the engine's reference model expects |
| `engine-sb` | Play the same set from Sound Blaster MIDI, on a `BLASTER` with no `P` field, and report READY with `route=SB` |
| `keys-hook` | Quit when Enter (opens a channel), Left (edits it), Esc (leaves it), Esc (asks before quitting) and Y are typed on the emulated keyboard, run as `SYNBLAST /MPU` so it never stops at the setup screen, which proves its keyboard hook; it sees only that SYNBLAST quits, not the prompt |
| `hand-set` | Report the program, volume and position that typed keys set on channels 1 and 2, as the same changes by MIDI would |
| `setup-hand` | On a first run with no `P` field, show the setup screen, take Sound Blaster MIDI on Enter, save `VERSION=1` and `INPUT=SB` in `SYNBLAST.CFG` beside the program, and quit on Esc |
| `setup-saved` | Start straight into the overview from the `SYNBLAST.CFG` that `setup-hand` wrote (Enter, Esc, Esc), and leave the file byte for byte as it was |
| `setup-passed` | Pass over a saved MPU-401 on a `BLASTER` with no `P` field and play from Sound Blaster MIDI (Enter, Esc, Esc at the overview), leaving the file as it was; a run that asked would take Sound Blaster MIDI with the Enter and rewrite it |
| `setup-readonly` | Run from a read-only D: with C: the current directory, quit, and leave no `SYNBLAST.CFG` in either folder, with no DOS prompt; DOSBox-X raises no critical error, so the floppy of the lab proves the prompt |
| `refuse-opl2` | Refuse an OPL2 |
| `refuse-mpu` | Refuse `/MPU` on a `BLASTER` with no `P` field |
| `refuse-usage` | Print `cannot use` with the option that clashes, and exit with code 2, for `/SB /MPU`, either with `/SETUP`, `/SETUP` with `/FEED=` or `/KEYS=`, and `/DUMP=` with `/SB`, `/MPU` or `/SETUP` |
| `screens` | Draw each reference screen (the overview, its help, the quit prompt, the channel view and its help, the setup screen) from sample data, in colour and mono, as `tests/screens/` holds it (`--write-screens` rewrites those after a change you meant) |

Each case prints `ok:`, or `error:` with the reason and what the program and DOSBox-X said. Its
configuration, logs and DOS files stay in `build/dostest/<case>/` until the next run. No MIDI reaches
the program, so this does not replace playing it or [the lab's checks](86box-lab.md#the-engine-check).

## 5. Run it on emulated DOS machines (optional)

To hear the program rather than only build it, the lab runs `SYNBLAST.EXE` on eight 86Box machines and
checks the MIDI that reaches them. Start at [setting up the lab](86box-setup.md), which needs your own
MS-DOS 6.22 floppy images (the FreeDOS machine needs none) and, for MIDI, Windows with loopMIDI;
[the 86Box lab](86box-lab.md) describes the machines.

## Verified on

| Host | Status |
|---|---|
| Windows 11 x64 | ✔ verified: `env check`, the tools suite, the DOS test and the lab |
| Linux x64 | unverified, and the lab's MIDI helper is Windows only; CI runs the tools tests and the build on Windows, Linux and macOS |
| macOS (Apple Silicon / Intel) | unverified, and the lab's MIDI helper is Windows only; CI runs the tools tests and the build on Windows, Linux and macOS |

Tried it on Linux or macOS? A PR adding your result to this table is very welcome.

## Working with an AI agent

The repo ships skills for AI coding assistants, such as Claude Code, which picks them up from
`.claude/skills/`. Agents start at [AGENTS.md](../../AGENTS.md).

| Skill | What it does |
|---|---|
| [`synblast-dev`](../../.claude/skills/synblast-dev/SKILL.md) | Drives the dev environment through the `synblast` CLI: setup, tools, the build, tests, adding a command |
| [`update-docs`](../../.claude/skills/update-docs/SKILL.md) | Keeps the docs and `AGENTS.md` files true before each commit |
| [`release`](../../.claude/skills/release/SKILL.md) | Cuts a release: the changelog from the branch's commits, your review of the notes, the checks, the merge and the publish |
| [`update-site`](../../.claude/skills/update-site/SKILL.md) | Changes the product page with a live three-width preview, and remakes the wordmark images |
| [`demo-video`](../../.claude/skills/demo-video/SKILL.md) | Cuts a demo video from a screen recording and the project art, and fills in its YouTube draft for your review |

For this page, the [environment](../../.claude/skills/synblast-dev/references/environment.md)
reference covers the home folder and the overrides, and the
[lab](../../.claude/skills/synblast-dev/references/lab.md) reference the machines.
