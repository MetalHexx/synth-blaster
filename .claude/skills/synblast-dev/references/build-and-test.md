# Build, test and add a command

| Goal | Command |
|---|---|
| Build every target in `src/targets.json` into `build/` (needs Open Watcom) | `synblast build run` (`npm run build`) |
| Build, then deploy D: to every created machine | `synblast build run --deploy` |
| Delete `build/` | `synblast build clean` |
| CLI unit tests | `synblast test run --suite tools` (`npm test`) |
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

**The loop:** edit `src/` → `synblast build run --deploy` → `synblast vm run <vm>` and run `SYNBLAST` in DOS
([lab.md](lab.md)). CI cannot run DOS, so that last step is yours.

**Adding a command:** follow [cli.md](cli.md). Its test checks the help and the behaviour.
