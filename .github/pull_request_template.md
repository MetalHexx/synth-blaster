## What and why

<!-- What changed, and why. -->

## How it was tested

<!-- Commands run, and what SYNBLAST printed in DOS. -->

## Checklist

- [ ] A new feature was talked over first, in a Feature idea issue, or this PR adds no feature
- [ ] No new library, tool or download, or "What and why" says why it's needed and the maintainer agreed
- [ ] No payloads: no DOS images, ROMs, disk images or archives (`synblast repo check` passes)
- [ ] No `Co-Authored-By` or other agent-harness attribution trailer in any commit or in this description (the pipeline's `Rad-Orc:` trailer is fine)
- [ ] Docs checked with the `update-docs` skill: `AGENTS.md`, docs and skill references match the change
- [ ] `CHANGELOG.md` has a line under `## [Unreleased]` following the changelog rules in `.claude/skills/release/references/changelog.md`, or this change is not user-visible
- [ ] `synblast test run --suite tools` passes
