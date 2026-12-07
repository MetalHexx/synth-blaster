# The 86Box lab

The pages for people are [setup](../../../../docs/lab/86box-setup.md) and [the lab](../../../../docs/lab/86box-lab.md); the profile and
config rules are in [env/AGENTS.md](../../../../env/AGENTS.md). Read `--help` before a flag.

| Goal | Command |
|---|---|
| Fetch 86Box, its ROMs, Jemm, FreeDOS (ask first: large) | `synblast tool fetch` |
| Import your MS-DOS 6.22 floppies · install on the rig copy | `synblast media add msdos622 <folder>` · `vm run mirror-msdos --install` |
| Make the master disk and the machines from that install | `synblast env setup --preview`, then `env setup` |
| List the machines · show one | `synblast vm list` · `vm show <vm>` |
| Build and put it on every D: | `synblast build run --deploy` (or `disk deploy [vm]`) |
| Start a machine: it boots into SYNBLAST (quit it for DOS) on any machine whose D: is deployed | `synblast vm run <vm>` (`--midi "<input>"`) |
| Save or restore C: | `synblast vm snapshot <vm>` · `vm reset <vm>` (`--preview`, `--yes`) |
| Look at D: · copy off · copy on | `disk show <vm> [path]` · `disk fetch <vm> <path>` · `disk add <vm> <file> [--to <dir>]` |
| Ports · send the test set | `synblast midi list` · `midi run [--part <p>] [--burst <s>]` |
| The automated MIDI check | `synblast midi check [vm] [--boot <b>] [--route <r>] [--skip-build] [--keep]` |
| Clean the lab | `synblast env clean [--all] --preview` first |

**The check.** It runs every machine, boot and route combination on scratch copies and writes
`build/midicheck/<stamp>/report.json`. A full run is slow
([how slow](../../../../docs/lab/86box-lab.md#the-automated-check)): use one `[vm]`, `--boot` and
`--route` while iterating. Windows only, with loopMIDI's `SYNBLAST` port.

**Rules for an agent:**

- Ask before `env setup --force`, `env setup` on a rig copy with an install, `media add` over imported floppies, `env clean --all`, `vm create --force` or any large download.
- Never edit the 86Box settings dialog or a machine's `86box.cfg`: edit the profile's template.
- A machine that runs refuses writes. Never kill 86Box by name; close its window, or stop the PID you started.
- Linux and macOS are untested here.
