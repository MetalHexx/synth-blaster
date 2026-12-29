# Release package

```sh
synblast release create                 # build, then package
synblast release create --skip-build    # package the current build/
```

Everything lands in `build/release/` (replaced on each run):

| File | What |
|---|---|
| `synth-blaster-<version>.zip` | The package, uppercase 8.3 paths, deflated |
| `synth-blaster-<version>-floppy.img` | The same files on a 1.44 MB FAT12 floppy |
| `SHA256SUMS.txt` | `<hex>  <file>` for both downloads |
| `release.json` | The version and the SHA-256 of each packaged program |
| `NOTES.md` | The changelog entry for the version (`Unreleased preview` when there is no dated entry), then a SHA-256 table |

**The package** is `SYNBLAST.EXE` from `build/`; everything under `release/` except its `AGENTS.md`
(`@VERSION@` in `README.TXT` is filled in); and a generated `CHANGES.TXT` (dated versions up to the
package version). So it holds `SYNBLAST.EXE`, `README.TXT`, `CHANGES.TXT` and `LICENSES.TXT`.

**Checks.** Every text must be ASCII, CRLF, at most 80 columns and have 8.3 names; `.EXE` files are
binary (names only). A built file that no longer matches `build.json` is refused, and so is an
`SYNBLAST.EXE` that does not say `SYNTH-BLASTER X.Y.Z`. All problems are listed at once. The floppy
must also fit, pass `checkImage` and read back identical.

**The floppy boot sector** (`tools/lib/bootsector.mjs`) hands the boot to the hard disk when left in A:.

## Versioning and publishing

```sh
synblast version show                  # version, tag, whether the changelog dates it
synblast version check                 # package.json, CHANGELOG.md and the tree agree
synblast version bump minor --preview  # major|minor|patch|X.Y.Z; --yes to write
```

### Lockstep

`package.json` is the only place the version is written. Every surface reads it, and these check it:

| Surface | Checked by |
|---|---|
| `package.json` and the dated `CHANGELOG.md` heading; no version written anywhere else in the tree | `version check`, and `--release` for the dated entry |
| `README.TXT`'s title (`@VERSION@`) and `CHANGES.TXT` | `release create`, which fails on an unfilled `@VERSION@` |
| The `SYNTH-BLASTER X.Y.Z` banner in `SYNBLAST.EXE` | `release create`, which fails on a stale EXE |
| The site's stamp, from the newest published release | `site create`, and the live site after the publish |
| The tag, `vX.Y.Z` | `release.yml`, through `version check --tag` |

`bump` moves `[Unreleased]` under `## [X.Y.Z] - <today>` and writes `package.json`; it never commits,
tags or pushes, and refuses an empty `[Unreleased]`. A version equal to the current one is the first
release, while undated. `0.0.x` versions publish as pre-releases.

Flow: bump on a branch, open a PR, squash-merge. `.github/workflows/release.yml` runs on every push to
`main` (and `workflow_dispatch` there) and does nothing with no dated entry for the version, or when
the tag and both downloads exist. Otherwise it checks, fetches Open Watcom, runs `release create` and
`fsck.fat -n` on the floppy, tags the commit (failing if the tag is on another commit) and creates
the GitHub Release, or uploads with `--clobber`. A re-run finishes a half-done release, never making
a second tag. The `pages` workflow then republishes the site. PR CI (`ci.yml`) runs `version check`
and `release create --skip-build` on every OS. The whole procedure:
[docs/lab/releasing.md](../../../../docs/lab/releasing.md). Code: `tools/lib/version.mjs` and `release.mjs`.
