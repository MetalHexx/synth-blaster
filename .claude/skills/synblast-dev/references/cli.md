# The CLI: every noun and verb

The grammar rules live in [tools/AGENTS.md](../../../../tools/AGENTS.md); help is generated from each
spec, so `synblast <noun> <verb> --help` is the source of truth for options.

| Noun | Verbs | What they do |
|---|---|---|
| `env` | `check` · `setup` · `clean` | Check the host (Node, the manifest, the home folder, free space) and the fetched tools' checksums · turn the MS-DOS installed on `mirror-msdos` into the master disk and create the machines · delete the lab's tools, machines and caches (`--preview`, `--yes`) |
| `tool` | `list` · `fetch [name]` · `verify [name]` | List the pinned tools · download, check and extract them (`--force` re-downloads) · re-hash fetched files |
| `media` | `add <kind> <folder>` | Import the three MS-DOS 6.22 floppy images (`msdos622`; `--preview`, `--yes`) |
| `build` | `run` · `clean` | Build every target in `src/targets.json` into `build/` (`--deploy` then deploys D:) · delete `build/` |
| `vm` | `list` · `show` · `create` · `run` · `snapshot` · `reset` | The 86Box machines: state · profile and disks · make from the master disk · start (`--midi`, `--install`) · save and restore the baseline |
| `disk` | `deploy` · `show` · `fetch` · `add` | Each machine's D: disk: rebuild · list · copy off · copy on |
| `midi` | `list` · `run` · `check` | The PC's MIDI ports · send the test set · run every machine, boot and route and compare the MIDI that arrives |
| `release` | `create` | Build and package the zip, floppy image, `SHA256SUMS.txt` and `NOTES.md` into `build/release/` (`--skip-build`) |
| `version` | `show` · `check` · `bump <target>` | Show the version and its changelog state · check every place agrees (`--release`, `--tag`) · date `[Unreleased]` (`--preview`, `--yes`) |
| `repo` | `check` | The payload guard (`--range`, `--strict`) |
| `site` | `run` · `create` · `check` | Preview the page (`--port`, `--offline`) · build it into `build/site/` (`--offline`) · lint the build |
| `test` | `list` · `run` | List the suites · run one (`--suite tools`, or `dos` on Windows) |

Global options go anywhere: `--json`, `--home <path>`, `--verbose`, `-h/--help`, `--version`.

## Changing the CLI

1. Pick the noun's file in `tools/commands/`. Use a verb from the fixed vocabulary in `tools/AGENTS.md`.
2. Add the verb's spec object: name, summary, args, options, run. A new noun is registered in
   `tools/commands/index.mjs`, which also fixes the order help lists nouns in.
3. Add a test in `tools/test/` that checks the help output and the behaviour.
4. Run `synblast test run --suite tools`.
5. Update the docs, the root `AGENTS.md` commands table and this page if the activity is new.

A new test suite is a `runSuite` branch and a `--suite` choice in `commands/test.mjs`, and a row in `test list`.
