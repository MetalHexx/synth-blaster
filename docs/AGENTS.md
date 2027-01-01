# docs

> Docs for people, in three levels: the DOS user's guide, how it works, and the lab for contributors.

## What's here

| Path | Level | Role |
|---|---|---|
| `guide/getting-started.md` | Guide | What you need, downloading it, running it from the zip or the floppy image, choosing the MIDI input, the screen in brief. `release/README.TXT` mirrors it |
| `guide/programs.md` | Guide | The three banks, picking a program on screen and from a DAW, all 128 names, the Default multi, whose sounds they are |
| `guide/drums.md` | Guide | The two kits and every drum's key, drums on any channel, picking a kit, how drums play, editing and keeping a drum |
| `guide/playing.md` | Guide | The overview and the channel view, every key, layers, the piano, undo, the mouse, the MIDI messages it answers, `/MONO`, the limits |
| `architecture/how-it-works.md` | Architecture | The path of a note, the voices and stealing, banks and picking, working programs, drum kits, loudness, the layer crossfader and mutes, drawing and its measured waits, quitting, where it has run |
| `lab/setup.md` | Lab | Clone to a built `SYNBLAST.EXE`, the home folder, the Verified-on table |
| `lab/86box-setup.md` | Lab | The one-time lab setup, from a fresh clone to a passing MIDI check: floppies, MS-DOS install, first boots, redo and recover |
| `lab/86box-lab.md` | Lab | The eight 86Box machines: disks, boot choices, MIDI input, `MIDITEST.EXE`, the automated MIDI check |
| `lab/contributing.md` | Lab | Workflow and checks, commits, PR and payload rules |
| `lab/releasing.md` | Lab | The release procedure and the checks by a person. The `release` skill cites its sections by number |
| `roadmap.md` | — | Where SynthBlaster is headed, and how to help. The only page with plans |
| `images/` | — | `synth-blaster-logo.png`, the README's mascot, and `synthblaster-art.webp`, the art it and the site's mascot are made from. `interface/`: SYNBLAST's overview, the setup screen, the sound list, 2-OP, 4-OP, layered and drum channel views and a GIF of random voices, 4:3, for the README, the guide and the changelog; retake them after the version bump ([drive-synblast](../.claude/skills/drive-synblast/SKILL.md)) |

## Rules

**Who reads these docs, and how we write for them.**
- **Guide:** a DOS user who is a little technical, as every DOS user was, with no dev tools. Teach what
  they would not know: whole examples, what each step should show, how to undo.
- **Architecture:** the curious. Technical and exact: the design and its measured cost.
- **Lab:** contributors. Commands, the `synblast` CLI, the build.
- **The voice:** concise and high signal. Steps first; tables and code blocks over prose; no filler;
  link, never repeat. Never paper over what a newcomer can't know: show the real command, not "turn
  that feature off". Complete but lean: a cold reader needs nothing else, and reads nothing extra. Each page at one level.

**Guide pages:**
- Explain each term on first use, in a few words: DOS, an emulator, a floppy image.
- Every step is a command to copy, then what you should see.
- No `synblast` CLI, Node or repo; architecture only as "want to know why?". Verified facts only.

**Everywhere:** the name is written **SynthBlaster**; SYNBLAST's own output, quoted, reads
`SYNTH-BLASTER`. Style and budgets are in the root [AGENTS.md](../AGENTS.md) "Writing docs". A new
page gets a row here, and a line in its level's group of the [README](../README.md)'s index.

## Pitfalls

- `guide/getting-started.md` and `release/README.TXT` hold the same steps and file list. Change both.
- No version number in a doc: `synblast version check` rejects one. Write `X.Y.Z`.
- Host-specific lab steps (Windows, Linux, macOS) drift fastest. Mark anything not verified.
- A release link goes to `/releases`, never GitHub's latest-release link: that one skips pre-releases.

## Run / test

```sh
synblast version check
```

## Related

- [../README.md](../README.md) · [../AGENTS.md](../AGENTS.md)
