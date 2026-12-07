# Changelog rules

`CHANGELOG.md` is for players. Each release's entry becomes the GitHub release notes (`NOTES.md`)
and part of the package's `CHANGES.TXT`, so every release must read the same, whoever writes it.

## Shape

- `## [Unreleased]` stays on top. A release is `## [X.Y.Z] - YYYY-MM-DD`, dated by
  `synblast version bump`.
- `###` sections in this order, only those with lines: Added, Changed, Fixed, Removed, Known issues.
- One bullet per thing a player notices, opening with it in bold.
- Each bullet ends with a link to the doc that covers it, as a full
  `https://github.com/MetalHexx/synth-blaster/blob/main/<path>#<heading>` URL. Relative links break in the
  release notes. `CHANGES.TXT` keeps only the link text.
- Pictures: one HTML block under the version heading, before the first `###`, each tag on one line, with full
  `raw.githubusercontent.com/.../main/docs/images/...` URLs. `CHANGES.TXT` leaves them out. The overview shows
  the version: retake it after the bump ([drive-synblast](../../drive-synblast/SKILL.md)).

## Altitude

- High level and concise: one or two lines on what it does for the player.
- Say what the player gets or saw, never how the code does it: "**The program** now prints its
  version", not "refactored the banner code". A fix says what went wrong for them: "**The floppy
  image** no longer hangs the boot".
- Several commits for one feature make one bullet. Commits a player can't notice (tests, CI,
  refactors, dev tooling) stay out. A known issue says what to do about it.

## Text

- ASCII, apart from curly quotes and dashes, which `CHANGES.TXT` turns into ASCII. Anything else
  stops `synblast release create`.
- Commands in backticks, as the player types them: `A:\SYNBLAST`.

## Check the links

Each `blob/main/<path>#<heading>` must name a file on the branch and a heading in it; it resolves
on GitHub once the branch merges. Turn the heading into GitHub's anchor (lower case, punctuation
dropped, spaces to hyphens) and compare.

## Example

```markdown
### Added

- **A floppy image** of the package, for a Gotek or an emulator
  ([getting started](https://github.com/MetalHexx/synth-blaster/blob/main/docs/guide/getting-started.md#run-it-from-the-floppy-image)).
```

## Discord announcement

The release notes cut down for a chat, drafted after the publish for the user to post, never posted.

- A bold first line, `**SynthBlaster X.Y.Z is out**`, then one sentence on what SynthBlaster is.
- Three to five short bullets: the highlights a player cares about, in plain words, with no doc
  links and no options unless one is the news.
- One line for what could stop someone: the requirements, or a known issue that bites. For a
  pre-release, say so.
- Last, the link for details: `https://github.com/MetalHexx/synth-blaster/releases/tag/vX.Y.Z`.
