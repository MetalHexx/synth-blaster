# Contributing

Thanks for helping. Here is what you need to know.

## Before you start

- **Talk over a feature before you build it.** Open a
  [feature idea](https://github.com/MetalHexx/synth-blaster/issues/new?template=feature-idea.yml) to
  discuss it with the maintainer, [@MetalHexx](https://github.com/MetalHexx), so it fits the
  [roadmap](../roadmap.md). Bug fixes need no ask.
  <!-- Bigger ideas are good to raise on [Discord](https://discord.gg/4wkPZnCfz) first. -->
- **Found a bug?** File a
  [bug report](https://github.com/MetalHexx/synth-blaster/issues/new?template=bug-report.yml).

## Set up

[Lab setup](setup.md) takes a fresh clone to a built `SYNBLAST.EXE`. Below, `synblast` stands for
`node tools/synblast.mjs`.

## Workflow

1. Fork, then branch from `main`.
2. Make the change. For anything in `src/`, run `synblast build run`, then run `SYNBLAST` in DOS.
3. Run the checks for what you changed:

   | Changed | Run |
   |---|---|
   | Anything | `synblast repo check` |
   | Anything | `synblast version check` |
   | `tools/` | `synblast test run --suite tools` |
   | `src/` | `synblast build run`, [`synblast test run --suite dos`](setup.md#the-dos-test) (Windows), then `SYNBLAST` in DOS |
   | `site/` | `synblast site create --offline`, then `synblast site check` |
   | Docs | The rules and budgets in the root [AGENTS.md](../../AGENTS.md#10-writing-docs) |

   CI runs the tools suite, `version check`, the build, a package dry run, the site check and the
   payload guard on Windows, Linux and macOS, and on Windows the [DOS test](setup.md#the-dos-test).
   That test sends no MIDI and plays no sound, so running `SYNBLAST` is yours to do before you push.
4. Open a pull request against `main`, as a draft until it's ready, and fill in the template: what
   you ran, and what the program printed in DOS. PRs are squash-merged.

Releases are the maintainer's: [releasing](releasing.md).

## Commits

[Conventional Commits](https://www.conventionalcommits.org): `feat`, `fix`, `docs`, `test`,
`refactor`, `chore` or `ci`, scoped by area (`tools`, `src`, `release`, `env`, `docs`, `site`, `ci`).
For example:

```
feat(tools): add test list
fix(release): fill the version in README.TXT
```

Never write `Co-Authored-By` or any other agent-harness attribution trailer on a commit or PR
description. The one exception is the `Rad-Orc:` trailer the project's pipeline writes.

## Rules that keep the repo safe to publish

- **No payloads.** No DOS disk images, ROMs, emulator binaries, disk images or archives.
  `synblast repo check` scans the tree, the index and your commits, and CI runs it too.
- **Zero npm dependencies.** The tooling is Node 22+ built-ins only.
- **Ask before adding a dependency.** A new library, tool or download needs the maintainer's OK
  first, and the PR says why: what it does, why the code can't do without it, and what else was
  tried.
- **Attribution.** A third-party file keeps its licence beside it and a credit where it is used,
  as the site's font does.
- **Cross-platform.** Use `path.join`, no shell-specific commands. CI runs on Windows, Linux and
  macOS.
- **Pin every download.** Add it to `env/manifest.json` with its SHA-256.

## Docs

- **A change to a command** updates its `--help` (generated from the spec), plus any doc or skill
  reference that mentions it, in the same PR.
- **Each folder's `AGENTS.md`** must stay true. The rules and budgets for every doc are in the root
  [AGENTS.md](../../AGENTS.md#10-writing-docs). Working with an AI agent? Its `update-docs` skill
  ([SKILL.md](../../.claude/skills/update-docs/SKILL.md)) applies them to your change.
- **Every user-visible change** adds a player-facing line under `## [Unreleased]` in
  [CHANGELOG.md](../../CHANGELOG.md), in the same PR.

## Report your host

The environment is verified on Windows. If you run it on Linux or macOS, add your result to the
**Verified on** table in [setup.md](setup.md), even if something broke. Say what broke.

## Working with an AI agent

The repo ships skills for AI coding assistants, such as Claude Code, which picks them up from
`.claude/skills/`. Agents start at [AGENTS.md](../../AGENTS.md).

| Skill | What it does |
|---|---|
| [`synblast-dev`](../../.claude/skills/synblast-dev/SKILL.md) | Drives the dev environment through the `synblast` CLI: setup, tools, the build, tests, adding a command |
| [`update-docs`](../../.claude/skills/update-docs/SKILL.md) | Keeps the docs and `AGENTS.md` files true before each commit |
| [`release`](../../.claude/skills/release/SKILL.md) | Cuts a release: the changelog from the branch's commits, your review of the notes, the checks, the merge and the publish |
| [`update-site`](../../.claude/skills/update-site/SKILL.md) | Changes the product page with a live three-width preview, and remakes the wordmark images |
| [`drive-synblast`](../../.claude/skills/drive-synblast/SKILL.md) | Drives SYNBLAST on a lab VM with real keys and MIDI notes, and takes its raw screenshots for the README and changelog |
| [`test-midi`](../../.claude/skills/test-midi/SKILL.md) | A browser panel that sends MIDI controllers and notes to a lab VM, to try them by hand |

Ask the agent to run `update-docs` before you commit; it applies the doc rules above to your change.
