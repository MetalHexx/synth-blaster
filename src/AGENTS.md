# src

> The DOS program: `SYNBLAST.EXE`, a pre-release placeholder in C, built with the pinned Open Watcom.

## What's here

| Path | Role |
|---|---|
| `targets.json` | The build targets: `name` (8.3, uppercase), `source` (a folder in `src/`), `format` (`exe`) |
| `synblast/` | `SYNBLAST.EXE`'s C files; `main.c` prints the version and a placeholder line |

## Rules

- **Build:** `synblast build run` compiles every `*.c` of a target with `wcl` (`-zq -bt=dos -l=dos -mm -3 -os -w4`) and links
  one EXE into `build/`. `-3` emits 386 instructions in 16-bit real-mode code, for the 386 floor.
- **A real-mode program with a 386 floor.** Medium model (far code, near data); no protected mode, no 32-bit code.
- **C89:** declarations at the top of a block.
- **The version comes only from `build/gen/version.h`** (`SYNBLAST_VERSION`, `SYNBLAST_VER_MAJOR/MINOR/PATCH`), generated from
  `package.json`. Use the compile-time literal (`"SYNTH-BLASTER " SYNBLAST_VERSION`), never `printf("%s", ...)`, so the
  EXE's bytes hold the version string.
- **Output names are 8.3 and uppercase.**
- **Includes:** a quoted include resolves beside the including file, and the build adds only `build/gen` to the include path.

## Pitfalls

- **Never write the version, or a definition of the `SYNBLAST_VERSION` macro, in `src/`.** The version check rejects a
  `#define` of it in tracked `.c` and `.h` files, so keep docs clear of that form too.
- **Never add a source folder to the compiler's include path:** a header there could shadow a system one (`<dos.h>`).

## Run / test

```sh
synblast tool fetch open-watcom
synblast build run
```

Then run `SYNBLAST` in DOS.

## Related

- [tools/AGENTS.md](../tools/AGENTS.md): the `build` noun, `lib/watcom` and the `SYNBLAST_WATCOM` override
