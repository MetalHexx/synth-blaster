# Build, test and add a command

| Goal | Command |
|---|---|
| Build every target in `src/targets.json` into `build/` (needs Open Watcom) | `synblast build run` (`npm run build`) |
| Build, then deploy D: to every created machine | `synblast build run --deploy` |
| Delete `build/` | `synblast build clean` |
| CLI unit tests | `synblast test run --suite tools` (`npm test`) |
| The build in headless DOSBox-X (Windows only) | `synblast test run --suite dos`, after `tool fetch dosbox-x` (once, about 45 MB) and `build run` |
| List the suites | `synblast test list` |
| Package the release into `build/release/` | `synblast release create` (`--skip-build` packages the current `build/`) |
| The payload guard | `synblast repo check` (`npm run check`) |
| Check the version in every place agrees | `synblast version check` |
| Build the product page and lint it | `synblast site create --offline`, then `synblast site check` |

**The build.** `build run` compiles each target of `src/targets.json` with `wcl` and writes
`build/build.json` and `build/gen/version.h`. The compiler is the fetched Open Watcom, or the
`SYNBLAST_WATCOM` override ([environment](environment.md)). The flags and the source rules are in
[src/AGENTS.md](../../../../src/AGENTS.md).

**The tests.** The tools suite is `node --test` over `tools/test/**/*.test.mjs`. Tests build their own
fixtures in a temp folder and a temp `SYNBLAST_HOME`, fake tools with `process.execPath`, and download
from the local `test/serve.mjs`, never the network. Quote the glob when you run `node --test` by hand:
`"tools/test/**/*.test.mjs"`. Never call `test run --suite tools` from a test.

**The DOS test.** `dos` runs `build/SYNBLAST.EXE` (it does not build first), one headless DOSBox-X per
case: `help` (`/?`), `engine` (`/CHECK /FEED=` with the `feed-only` engine set, judged by
`lib/engineverify` as `engine check` is, then `/KEYS=` with the key script of `lib/keyscript` driving every view and command, judged by `verifyKeys`), `keys-hook` (AUTOTYPE types Enter, Left, Esc, Esc and Y through the emulated keyboard, which opens
a channel, edits it, leaves it, meets the quit prompt and answers it; the program must quit, which proves the INT 9 hook, though the case cannot see the prompt itself), `hand-set` (`/CHECK` with no feed, AUTOTYPE types Right, Tab and Down at the overview; the `CHAN` lines must hold the volume and position those keys set), `engine-sb` (the `engine` run without the key script, on Sound Blaster MIDI: a BLASTER with no `P` field), `refuse-opl2`, `refuse-mpu` (`/CHECK /MPU` with no `P` field) and `screens` (one run dumps each
screen of `SCREENS` in `tools/lib/screens.mjs`, colour and `/MONO`, and compares it with `tests/screens/`; a screen change you
meant is `test run --suite dos --write-screens`, then review the `.scr` diff). A failure prints the guest's
lines, `SYNBLAST.OUT` and the end of DOSBox-X's log; `build/dostest/<case>/` keeps `dosbox.conf`,
`dosbox.log`, `link.log` and `events.txt`. It sends no MIDI, so it proves nothing about MIDI input,
the MIDI interrupt or sound. Tools tests never start DOSBox-X: they set `SYNBLAST_DOSBOX` to Node, with
`test/fakedosbox.mjs` as its prefix argument.

**The loop:** edit `src/` → `synblast build run --deploy` → `synblast vm run <vm>` and run `SYNBLAST` in DOS
([lab.md](lab.md)). CI runs only the DOS test, which sends no MIDI, so that last step is yours.

**Adding a command:** follow [cli.md](cli.md). Its test checks the help and the behaviour.
