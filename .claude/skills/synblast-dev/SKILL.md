---
name: synblast-dev
description: "Work in the SYNTH-BLASTER repo's dev environment through the synblast CLI (tools/synblast.mjs). Use to check the host, see, fetch or verify the pinned tools (Open Watcom), build SYNBLAST.EXE, run and snapshot the lab's 86Box machines, send MIDI to them, run the tests, package the release, preview or check the product page, or add a command to the CLI."
---

# synblast-dev

A thin router. **[AGENTS.md](../../../AGENTS.md) is the source of truth** for the repo map,
commands and hard rules. Read it first, then the one reference that matches the task.

| Activity | Reference |
|---|---|
| Check the host, fetch or verify the tools, the home folder and the overrides | [references/environment.md](references/environment.md) |
| Build `SYNBLAST.EXE`, run the tests, package the release | [references/build-and-test.md](references/build-and-test.md) |
| Set up and run the 86Box lab: machines, D: disks, MIDI input, the automated MIDI check | [references/lab.md](references/lab.md) |
| Add or change a CLI noun, verb or option, and the full list of them | [references/cli.md](references/cli.md) |
| Drive SYNBLAST on a lab VM with real keys, hold MIDI notes, take raw screenshots, retake the interface pictures | The [drive-synblast skill](../drive-synblast/SKILL.md) |
| Try a MIDI controller by hand: send CCs and notes from a browser panel, keyboard passed through | The [test-midi skill](../test-midi/SKILL.md) |
| Preview the product page (`synblast site run`), build or check it | [site/AGENTS.md](../../../site/AGENTS.md) and the [update-site skill](../update-site/SKILL.md) |
| Cut a release, or build the release package: zip, floppy image, checksums, notes | The [release skill](../release/SKILL.md) |
| Update docs | The [update-docs skill](../update-docs/SKILL.md) |

**Always:**

- Start with `synblast env check`, and read `synblast <noun> <verb> --help` before guessing a flag.
- Use `--json` when you need to read a result, and read the `data` block.
- Use `--preview` before a `version bump`, and confirm with the user before running it for real.
- Never run a download that is not pinned in `env/manifest.json`, and never commit anything from
  `~/.synblast`.
- Ask the user before any large download: `tool fetch open-watcom` is about 150 MB.

**Adding an activity:** write one new file in `references/` and add one row to the table above.
