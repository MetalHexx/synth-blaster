# tests

> The reference screens: what SYNBLAST draws from fixed sample data, checked in and compared by the DOS suite.

## What's here

| Path | Role |
|---|---|
| `screens/<screen>.<view>.scr` | One screen's 80x25 cells in one view: its glyphs, then each cell's foreground and background. `vga` is the colour roles, `mono` the role table's mono column (`/MONO`). The screens: the overview (with the passed-over notice, muted layers, a layered channel with and without a four-operator layer, each channel's bank and program, a drum channel, an edited one and Program focused), the same with the drum channel selected and drums held, its help, the quit prompt (with the unsaved notice), the channel view of a one-layer two- and four-operator program, of each layer of a two-layer one, with its crossfader focused and of a drum channel's layered drum, its two help pages, the sound list over the overview and over the channel view, the kit list over the overview, and the setup screen with both inputs available and with a note heard |

## Rules

- **A screen change edits its reference in the same change.** Run `synblast test run --suite dos --write-screens`, then review the `.scr` diff in the PR: it is the change's picture.
- **The list of screens is `SCREENS` in `tools/lib/screens.mjs`,** and `src/synblast/sample.c` draws each by name. A listed screen with no `.scr` fails, and so does a `.scr` no entry lists. Only `--write-screens` makes a missing one.
- **Format:** UTF-8, LF, 80 lines. Line 1 `# SynthBlaster reference screen: <screen>, <view>`, line 2 `# <the sample state in words>`, then `glyphs`, `fg` and `bg`, each with 25 rows of 80 cells (CP437 as Unicode; hex digits for colours).
- **Two cells match** when the glyph and the background are equal, and the foreground too unless the glyph is a space. A failure names the first five cells as `row,col: expected ... got ...`.
- **Each of the overview's two notices has a reference:** the overview and its help carry the passed-over one (Sound Blaster MIDI at 220h; the help's window covers it), and the quit prompt, drawn over the overview, the unsaved one (`sample.c`). That is on purpose. Both are drawn from sample data only: no DOS case reads row 21 of a live run, so `setup-readonly` proves just that no prompt appeared and no file was written.
- **The sample never reads the engine and never shows a real version** (it shows `X.Y.Z`), so a version bump changes no reference.

## Pitfalls

- A `.scr` must stay LF (`.gitattributes` does that): a CR fails the parse.
- The dump draws with the 16-line block path whatever the machine's font, so a reference is the same on any host that runs DOSBox-X.

## Run / test

```sh
synblast build run
synblast test run --suite dos                  # compares every screen with its reference
synblast test run --suite dos --write-screens  # an intended change: rewrite the references, then review the diff
```

## Related

- [tools/AGENTS.md](../tools/AGENTS.md): the compare and the DOS suite · [src/synblast/AGENTS.md](../src/synblast/AGENTS.md): the screens
