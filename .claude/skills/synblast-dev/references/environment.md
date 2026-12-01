# Environment: the host, the tools and the home folder

The environment home is `~/.synblast` (override with `SYNBLAST_HOME` or `--home`). It holds the
fetched tools, the download cache and the 86Box lab (`media/`, `seed/`, `vms/`, `baselines/`, `runs/`; see
[lab.md](lab.md)), never anything committed.

| Goal | Command |
|---|---|
| Is the host ready? | `synblast env check` |
| What is pinned, and is it fetched? | `synblast tool list` |
| Fetch the C compiler (Open Watcom, about 150 MB, unpacked with the host `tar`) | `synblast tool fetch open-watcom` |
| Fetch DOSBox-X, for the DOS test on Windows (about 45 MB) | `synblast tool fetch dosbox-x` |
| Re-download a tool | `synblast tool fetch open-watcom --force` |
| Re-hash the fetched files | `synblast tool verify` |

On Windows the unpack runs `%SystemRoot%\System32\tar.exe` by absolute path: Git Bash's GNU `tar`
reads `C:\...` as `host:file`.

## Overrides

| Variable | Effect |
|---|---|
| `SYNBLAST_HOME` | The home folder (`--home` wins) |
| `SYNBLAST_REPO_ROOT` | Another repo root (absolute path) |
| `SYNBLAST_MANIFEST` | Another tool manifest (absolute path) |
| `SYNBLAST_WATCOM` | An absolute path to `wcl`; wins over the fetched Open Watcom |
| `SYNBLAST_WATCOM_PREFIX_ARGS` | A JSON array placed before `wcl`'s arguments |
| `SYNBLAST_GITHUB_API` | The GitHub API base for `site create` and `site run` |
| `SYNBLAST_86BOX` · `_PREFIX_ARGS` | An absolute 86Box path that wins over the fetched one; arguments before it |
| `SYNBLAST_MIDI_HELPER` · `_PREFIX_ARGS` | An absolute program that replaces the PowerShell MIDI helper; arguments before it |
| `SYNBLAST_MIDI_PORT` | The lab's MIDI port name (default `SYNBLAST`) |
| `SYNBLAST_DOSBOX` · `_PREFIX_ARGS` | An absolute DOSBox-X path that wins over the fetched one (off Windows the DOS test starts only with it); arguments before it |

A download is pinned in `env/manifest.json` with its SHA-256; pinning one is described in
[env/AGENTS.md](../../../../env/AGENTS.md).
