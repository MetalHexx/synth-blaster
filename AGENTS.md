# AGENTS.md

> Orientation for AI agents and human contributors. Read this first; each folder's own
> `AGENTS.md` holds the detail for that folder.

## 1. Overview

What exists: `SYNBLAST.EXE`, a DOS program that plays an OPL3 Sound Blaster's FM chip from MIDI on its MPU-401 or
Sound Blaster MIDI; the dev CLI, `synblast`; its 86Box lab with the automated MIDI and engine checks; a headless
DOS test in DOSBox-X; the build with the pinned Open Watcom; and the release path, from the package to
the GitHub Release and the product page.
SynthBlaster is becoming a DOS program for an OPL2 or OPL3 Sound Blaster with MIDI input: it plays
the card's FM chip (OPL2 or OPL3) as an FM synthesizer. See the [roadmap](docs/roadmap.md). Text
people read writes **SynthBlaster**; the program's output, the repo and file names keep their spelling.

## 2. Repo map

| Folder | What it holds | Guide |
|---|---|---|
| `tools/` | The `synblast` CLI, its libraries and its unit tests | [tools/AGENTS.md](tools/AGENTS.md) |
| `src/` | The DOS program's C source, its factory banks and `targets.json` | [src/AGENTS.md](src/AGENTS.md) |
| `tests/` | The reference screens SYNBLAST draws from sample data, checked by the DOS suite | [tests/AGENTS.md](tests/AGENTS.md) |
| `env/` | The pinned tool manifest, the eight 86Box machine profiles and the DOS boot files: the definition of the dev environment | [env/AGENTS.md](env/AGENTS.md) |
| `release/` | The package's hand-made files (`README.TXT`, `LICENSES.TXT`) | [release/AGENTS.md](release/AGENTS.md) |
| `site/` | The product page: plain HTML, CSS and JS, built into `build/site/` | [site/AGENTS.md](site/AGENTS.md) |
| `docs/` | The guide, the lab docs, the roadmap and the images | [docs/AGENTS.md](docs/AGENTS.md) |
| `.github/` | The CI, release and Pages workflows, the PR template and the issue templates | [ci.yml](.github/workflows/ci.yml) |
| `.claude/skills/` | Agent skills (below) | [synblast-dev](.claude/skills/synblast-dev/SKILL.md) |
| `build/` | Build output (ignored) | — |

Skills: [`synblast-dev`](.claude/skills/synblast-dev/SKILL.md) drives the CLI: environment, tools, the build, tests,
adding a command · [`update-docs`](.claude/skills/update-docs/SKILL.md) keeps the docs true before a commit ·
[`release`](.claude/skills/release/SKILL.md) cuts a release · [`update-site`](.claude/skills/update-site/SKILL.md) edits and previews the page and remakes the
wordmark images · [`drive-synblast`](.claude/skills/drive-synblast/SKILL.md) drives SYNBLAST on a lab VM and takes its pictures ·
[`test-midi`](.claude/skills/test-midi/SKILL.md) tries MIDI by hand from a browser panel · [`midi-player`](.claude/skills/midi-player/SKILL.md)
plays song files into SynthBlaster from a browser · [`demo-video`](.claude/skills/demo-video/SKILL.md) cuts a demo video and fills in its YouTube draft.

## 3. Orient fast

```sh
node tools/synblast.mjs                # list nouns
node tools/synblast.mjs <noun> --help  # verbs for a noun
node tools/synblast.mjs env check      # is this host ready?
```

The environment lives **outside the repo**, in `~/.synblast` (override with `SYNBLAST_HOME` or
`--home`). `npm link` puts `synblast` on your PATH.

## 4. Commands

| Task | Command |
|---|---|
| Check the host and the fetched tools | `synblast env check` |
| Make the lab's master disk from your MS-DOS install, and the machines ([setup](docs/lab/86box-setup.md)) | `synblast env setup` (`--force`) · `synblast env clean` (`--all`; both take `--preview`) |
| Import your three MS-DOS 6.22 floppies | `synblast media add msdos622 <folder>` |
| Install MS-DOS on the rig copy | `synblast vm run mirror-msdos --install` |
| The eight machines: list, create, run, snapshot, reset | `synblast vm <list\|show\|create\|run\|snapshot\|reset>` (`vm run --midi`) |
| Each machine's D: disk: rebuild, show, copy off, copy on | `synblast disk <deploy\|show\|fetch\|add>` |
| The PC's MIDI ports, a test set by hand, the automated check | `synblast midi <list\|run\|check>` ([a full check is slow](docs/lab/86box-lab.md#the-automated-check)) |
| The engine check: SYNBLAST's engine on each machine and boot | `synblast engine check [vm]` (`--boot`, `--skip-build`, `--keep`, `--timeout <s>`, `--port <name>`; [a full check is slow](docs/lab/86box-lab.md#the-engine-check)) |
| List the pinned tools | `synblast tool list` |
| Fetch the pinned Open Watcom | `synblast tool fetch open-watcom` |
| Fetch the pinned DOSBox-X, for the DOS test | `synblast tool fetch dosbox-x` |
| Re-check a fetched tool's files | `synblast tool verify` |
| Compile `build/SYNBLAST.EXE` and `MIDITEST.EXE` | `synblast build run` (`npm run build`; `--deploy` then rebuilds every machine's D:) |
| Delete `build/` | `synblast build clean` |
| Package the release into `build/release/` | `synblast release create` (`--skip-build` packages the current `build/`) |
| Show the version and its changelog state | `synblast version show` |
| Check the version in every place agrees | `synblast version check` (`--release`, `--tag vX.Y.Z`) |
| Date `[Unreleased]` as a new version | `synblast version bump <major\|minor\|patch\|X.Y.Z>` |
| Unit tests | `synblast test run --suite tools` (`npm test`) |
| DOS test: the built `SYNBLAST.EXE` in headless DOSBox-X (Windows only) | `synblast test run --suite dos` (after `build run`) |
| List the test suites | `synblast test list` |
| Preview the product page at `http://127.0.0.1:8087/synth-blaster/` | `synblast site run` (`npm run site`; `--port <n>`, `--offline`) |
| Build the product page into `build/site/` | `synblast site create` (`--offline` skips the release stamp) |
| Check the built page | `synblast site check` |
| Payload guard | `synblast repo check` (`npm run check`) |

## 5. Architecture

The dev loop: edit `src/`, run `synblast build run --deploy`, then run `SYNBLAST` on a lab machine
(`synblast vm run <vm>`; see [the lab](docs/lab/86box-lab.md)), or in DOS. The release path:

```mermaid
flowchart LR
  src["src/"] --> build["synblast build run"] --> pkg["synblast release create"]
  pkg --> rel["release.yml"] --> gh["GitHub Release"]
  rel --> pages["pages.yml"] --> site["product page"]
```

`release.yml` runs on `main`, tags the version and publishes the package; `pages.yml` runs after it and
stamps the newest release into the page built from `site/`. [src/AGENTS.md](src/AGENTS.md) holds the
build rules and [tools/AGENTS.md](tools/AGENTS.md) covers how the CLI is put together.

## 6. Hard rules

- **The CPU and mode boundary.** A real-mode DOS program built with Open Watcom, with a 386 as its
  floor.
- **Pinned compilers.** The program builds with the pinned compilers, never whatever is on the host.
- **No payloads.** Never commit DOS images, ROMs, emulator binaries, disk images or archives.
  `synblast repo check` enforces this, and CI runs it.
- **DOS text files are CRLF.** `.BAT`, `.SYS` and `release/*.TXT` (see `.gitattributes`).
- **Names on the DOS side are 8.3 and uppercase.**
- **Zero npm dependencies.** Tooling is Node ≥ 22 built-ins only.
- **Ask before adding a dependency.** Never install or add a library, tool, download or other
  external dependency without asking the operator first.
- **Cross-platform.** Windows, Linux and macOS. Use `path.join` and no shell.
- **Pin every download** in `env/manifest.json` with its SHA-256.

## 7. Testing

- `synblast test run --suite tools` runs the CLI's `node --test` suites in `tools/test/`.
- `synblast test run --suite dos` checks `SYNBLAST.EXE`'s help, its engine fed from a file and then driven through every view and command by a key script, Esc and the program, volume and position keys typed through DOSBox-X's keyboard, both refusals and every screen against `tests/screens/` (`--write-screens` rewrites them), in DOSBox-X. It sends no MIDI and plays no sound.
- Tests build their own fixtures in a temp folder; no binary fixtures are committed.
- CI runs on every PR as `tools (windows-latest)`, `tools (ubuntu-latest)` and `tools (macos-latest)`, the three checks the `main` ruleset requires. Each runs `env check`, `version check`, the tools suite, `tool fetch open-watcom`, `build run`, `release create --skip-build`, `site create --offline` with `site check`, and `repo check --strict`. Ubuntu also runs `fsck.fat` on the floppy image; Windows also runs `tool fetch dosbox-x` and the `dos` suite.

### Which checks to run

> [!IMPORTANT]
> **Planners and subagents: the full lab matrix runs ONCE, at final review. Not per task, not per phase.**
>
> **Why:** it takes 72 minutes or more, and its combinations replay the same MIDI set under different boots and
> routes. Rerunning it at each step adds hours for little new coverage. The one run at the end still checks everything.

| When | Run |
|---|---|
| While coding | Only the test files in play: `node --test tools/test/<file>.test.mjs` |
| Task done | The tools suite. If `src/` changed, also `build run` and the DOS suite. If the note path, MIDI service or drawing changed, also one lab combination: `engine check slow-386sx --boot none --route mpu` |
| Task review or fix | Only what the change or finding touches |
| Phase review | The tools and DOS suites, then `engine check` on `slow-386sx` (`--boot none --route mpu`), `mirror-msdos` (`--boot emm386 --route sb`) and `mirror-msdos` (`--boot jemm --route mpu`). If drawing changed, one combination each on `ega-msdos` and `hercules-msdos` too |
| Final review | The full matrix, once: `engine check` on every free machine. After a fix, rerun only what failed |

**Planners:** write these checks, and no more, into handoffs and exit criteria. **Subagents:** run your row. Run the tools and DOS suites one after the other: run together, the DOS suite can time out.

## 8. Commits & PRs

- Conventional Commits, scoped by area (`tools`, `src`, `release`, `env`, `docs`, `site`, `ci`),
  for example `feat(tools): add test list`.
- **Never** write `Co-Authored-By` or any other agent attribution trailer on a commit or PR. The one exception is the `Rad-Orc:` trailer that the project's pipeline writes on its commits.
- PRs target `main`, open as drafts, and are squash-merged. The ruleset allows squash only.
- `AGENTS.md`, docs and [CHANGELOG.md](CHANGELOG.md) change in the same PR as the code.

## 9. Security

- Downloads are verified against their pinned SHA-256 before use. Extraction rejects any path that
  escapes the target folder.
- No secrets, tokens or personal paths in the repo.

## 10. Writing docs

Each doc has one job. When two docs need the same fact, one owns it and the others link to it.

| Doc | Job |
|---|---|
| `README.md` | The front door: a short undated vision, a status line, what the current release is, what you need, how to get it, and the docs index |
| `docs/guide/` | The guide, for a DOS user with no dev tools: getting started and using it |
| `docs/architecture/` | How it works, for the curious |
| `docs/roadmap.md` | Where SynthBlaster is headed: now, next, and how to help |
| `docs/lab/` | For contributors: setup, the 86Box lab, contributing and releasing |
| `CHANGELOG.md` | Changes players notice |
| Folder `AGENTS.md` | That folder's rules and pitfalls |
| CLI help | The source of truth for commands and options (`synblast <noun> <verb> --help`) |

**Budgets.** Hold altitude and length. Over budget means compress, link out, or, only for a subfolder
with its own invariants, split into a nested `AGENTS.md`. Never raise a budget.

| Doc | Altitude | Budget |
|---|---|---|
| Folder `AGENTS.md` | Intent, invariants, pitfalls, how to run. Never a code walkthrough | ≤ 60 lines |
| Root `AGENTS.md` | Map, commands, hard rules, doc rules | ≤ 200 lines |
| `README.md` | Front door | ≤ 150 lines |
| `docs/**/*.md` | One level per page: guide, architecture or lab ([docs/AGENTS.md](docs/AGENTS.md) says who reads each and how to write for them) | ≤ 250 lines per page |
| Skill `SKILL.md` · skill reference | Routing and procedure; points to `AGENTS.md` | ≤ 100 · ≤ 60 lines |
| `CHANGELOG.md` | Players and features, never the code | One or two lines per bullet |

**Rules:**

- Every tracked, hand-written top-level folder has an `AGENTS.md`, linked from the map in section 2.
  `.claude/`, `.github/` and `build/` are exempt.
- Every folder `AGENTS.md` uses the template below, in that order.
- Scannable and high signal: tables, short bullets, commands you can copy.
- Write only what the code can't tell you: intent, invariants, pitfalls, how to run.
- Link, don't copy. Commands, options and paths match the code.
- Rewrite in place, and delete lines that stopped being true. Never append "Update:" or dated notes;
  history lives in git and `CHANGELOG.md`.
- Plans and ideas live only in `docs/roadmap.md`. The README, the root `AGENTS.md` overview and
  `release/README.TXT` may each carry one short undated sentence on what SynthBlaster is
  becoming, plus a status line; the first two link the roadmap. Saying what the current release
  is, such as "an early release", is a fact, not a plan, and any page may state it. No
  other doc carries a roadmap or status. No private paths, no references to planning documents, no
  agent attribution.
- A nested `AGENTS.md` is allowed only for a subfolder with its own invariants, and its parent
  links to it.

**`CHANGELOG.md`** follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/): high level and
player-facing, under `## [Unreleased]` until a release is cut.

**Template:** `# <folder>`, a `>` one-line purpose, then `## What's here` (a Path and Role table), `## Rules` (what
must stay true), `## Pitfalls` (mistakes that did or will bite), `## Run / test` (folder commands only) and
`## Related` (links).
