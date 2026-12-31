# release

> The package's hand-made files: the manual and others' licences. `release create` adds the built program and the changelog.

## What's here

| Path | Role |
|---|---|
| `README.TXT` | The manual. Its title carries `@VERSION@`, filled in at build |
| `LICENSES.TXT` | The licence notices of other people's work in the program (DMXOPL3, The Fat Man's banks). Copy each from its source, never from memory |

## Rules

- Text files only: 7-bit ASCII, CRLF, lines of 80 columns or fewer, 8.3 upper-case names.
  `release create` fails listing every line that breaks them.
- `@VERSION@` is the only placeholder and appears only in `README.TXT`'s title;
  `release create` refuses one anywhere else.
- `README.TXT` mirrors `docs/guide/getting-started.md`: change them together.

## Pitfalls

- Line endings: `.gitattributes` forces CRLF on `release/**/*.TXT`, but an editor can still save LF
  in the working tree. Check with `git ls-files --eol release/`.

## Run / test

```sh
git ls-files --eol release/     # every file: w/crlf
node tools/synblast.mjs release create
```

## Related

- [../AGENTS.md](../AGENTS.md): the repo map and the doc rules
- [../tools/AGENTS.md](../tools/AGENTS.md): how `release create` packages it
