# Releasing

How a version of SynthBlaster gets from a branch to a GitHub Release. The maintainer runs it, in
this order, on the release branch: the checks run on the final files.

## 1. The release steps

1. Branch from `main`.
2. Write the changelog: rewrite `## [Unreleased]` in [CHANGELOG.md](../../CHANGELOG.md) from the
   branch's commits, in the player-facing shape its rules set (the `release` skill's
   [changelog rules](../../.claude/skills/release/references/changelog.md)).
3. `synblast version bump <major|minor|patch|X.Y.Z>`. It moves `[Unreleased]` under the new version,
   dated today, and sets `package.json`. `--preview` shows the change first. An exact `X.Y.Z` equal to
   the current version is the first release, allowed while it has no dated entry. Then retake the
   changelog's pictures and the overview (`overview.png`, and `overview.webp` on the site: the README
   and the page show it, and its header carries the version) on the bumped build, and check their alt
   text ([drive-synblast](../../.claude/skills/drive-synblast/SKILL.md)).
4. Commit, push, and open the release PR as a draft.

`0.0.x` versions publish as GitHub pre-releases: `version show` reports `prerelease`, and the release
workflow marks the release as one. The first version past `0.0.x` publishes as a plain release.

## 2. The automatic checks

The checks CI and the release workflow run:

1. `synblast env check`
2. `synblast version check`, and `synblast version check --release` once the entry is dated
3. `synblast test run --suite tools`
4. `synblast tool fetch open-watcom`, then `synblast build run`
5. `synblast release create`, so the floppy carries the final `CHANGES.TXT`
6. `synblast site create --offline`, then `synblast site check`
7. `synblast repo check --strict`

Linux also runs `fsck.fat -n` on the floppy image in CI, and Windows runs the headless DOS test:
`synblast tool fetch dosbox-x`, then `synblast test run --suite dos`.

CI has no lab. Run these on the release branch's build too, one machine at a time
([the 86Box lab](86box-lab.md)):

| Check | About | Proves |
|---|---|---|
| `synblast midi check` | 17 min | MIDI reaches every machine, card and boot choice, and the program runs on each |
| `synblast engine check` | 50 min | The engine plays as designed on every input each OPL3 card has (MPU-401 and Sound Blaster MIDI), the setup screen picks an input from a note and fails its save quietly on a write-protected floppy, and the OPL2 cards are refused |

## 3. The checks done by a person

These gate the merge. A failed check means a fix on the branch, then section 2 again, never a merge.

- [ ] Run `SYNBLAST.EXE` from `build/release/synth-blaster-<v>.zip` on a DOS machine, the real rig or any
  emulator: its first run shows the setup screen, and after a choice the overview shows the version.
- [ ] Run it from `build/release/synth-blaster-<v>-floppy.img` as `A:\SYNBLAST`, through the Gotek or
  mounted in an emulator, with the same setup screen and overview. Left in A: at startup, the floppy
  hands the boot to the hard disk.
- [ ] On `mirror-msdos` and `slow-386sx`, play it from a MIDI keyboard and from a DAW: every note
  sounds (channel 10 starts at volume 0), and none sticks.
- [ ] The hand test, on your own PC and card, from a copy with no `SYNBLAST.CFG`: the first run
  asks; playing a key on the Sound Blaster MIDI input picks it; the next run starts straight in; `SYNBLAST /SETUP`
  asks again; notes, bends and the sustain pedal play. SYNBLAST finds the card's OPL3 and no note is
  wrong or missing: either would point to the write delays in `src/synblast/fm.c`, which no emulator proves.
- [ ] Quit with <kbd>Esc</kbd>, <kbd>Ctrl</kbd>+<kbd>C</kbd> and <kbd>Ctrl</kbd>+<kbd>Break</kbd>: each leaves
  a usable prompt, and a second run starts.
- [ ] Read `README.TXT` from the package: its title carries the version, and its steps match
  [getting started](../guide/getting-started.md).
- [ ] Preview the site with `synblast site run` at three widths (desktop, tablet and phone, side by side
  at `/synth-blaster/__dev/preview`): look for broken layout, and play the video.

## 4. After the merge

1. Mark the PR ready and squash-merge it.
2. On `main`, `.github/workflows/release.yml` checks the version, runs `release create`, checks the
   floppy with `fsck.fat -n`, tags `vX.Y.Z` and publishes the GitHub Release with the zip, the floppy
   and `SHA256SUMS.txt`. A re-run finishes a half-done release and never makes a second tag.
3. The workflow rebuilds the downloads on GitHub's Linux runner rather than copying the candidate.
   When the published `SHA256SUMS.txt` matches the local `build/release/SHA256SUMS.txt`, they are the
   bytes you tested. Either way, download the zip or the floppy and run `SYNBLAST`: its first run shows
   the setup screen, and after a choice the overview shows the new version. A failure is fixed in a patch release.
4. Publishing also republishes the product page: the `pages` workflow runs after `release` completes
   on `main` and stamps the new version into it. Open the live site,
   `https://metalhexx.github.io/synth-blaster/`, and confirm it shows the new version and its
   download links.

## Working with an AI agent

The repo ships skills for AI coding assistants, such as Claude Code, which picks them up from
`.claude/skills/`. Agents start at [AGENTS.md](../../AGENTS.md).

For this page, ask the agent to use the [`release`](../../.claude/skills/release/SKILL.md) skill. It
follows the steps above, and asks you to review the release notes before anything merges.
