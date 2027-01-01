# banks

> The factory banks of 128 programs and their drum kits: the source files as published, and `banks.json`, which lists them.

## What's here

| File | Bank | Source and commit | SHA-256 |
|---|---|---|---|
| `GENMIDI.op2` | F1 DMXOPL3 and its kit | [sneakernets/DMXOPL](https://github.com/sneakernets/DMXOPL) `50cc9336bc15644b94e76457d4d52a74af1e3f42`, `GENMIDI.op2` | `92fc03c7734c45b1ece2bfad1f79d1abbd2b27ec6b45fbfb1c5a74f5ce0138c9` |
| `fatman-2op.woplx` | F2 Fat Man 2-OP and the Fat Man Kit (F2 and F3) | [Wohlstand/libADLMIDI](https://github.com/Wohlstand/libADLMIDI) `1f257aadd6add198cb3b54f15b1482ce21b6f30c`, `fm_banks_new/` | `cc2febac5964b368c094269db3d6ae3cf36b8df3692b46d732e63f929bb1a5f2` |
| `fatman-4op.woplx` | F3 Fat Man 4-OP | the same commit and folder | `c52394265e77f509474e1ada817aa435671240d6fd75da8d5e40ccc25553557c` |
| `banks.json` | — | Each bank and kit (name, file, `response`, `level`; a bank's `kit` too), the drum names (keys 35 to 87), the 128 program names all banks share, and `default`: each channel's F1 program, from 1 | — |

`tools/lib/banks.mjs` converts them; `build run` writes the result to `build/gen/bankdata.h` for `synblast/bank.c`.

## Rules

- **The sources stay byte for byte** (a test checks the digests). `*.op2` is binary to git; the `.woplx` files are LF text.
- **Licences:** each Fat Man file opens with its own MIT notice, which stays in it. `GENMIDI.op2` is MIT, Copyright (c) 2017.
  libADLMIDI's code is GPL-3: take only its bank files, never its code.
- **`response`** answers velocity, volume and expression: `full` (SYNBLAST's curve) or `gentle` (half of it in dB, as the
  Fat Man files ask, after the Windows 9x driver). **`level`** turns a bank or kit down, 0 to 40 steps of 0.75 dB.
- **Where the levels come from:** the stored levels put the Fat Man banks about 3 to 4 dB over F1 on a typical held note,
  and the gentle curve adds 4.5 dB at velocity 100 and volume 100. The two kits are about equal as stored, so theirs is the
  curve's 4.5 dB alone. They are a starting point: the operator retunes them by ear, in `banks.json` only.
- **Register values to editor values:** `SL = 15 - sustain`, `OL = 63 - total level`, `KSL = [0, 2, 1, 3][KSL bits]`.
- **Drums** are programs with a fixed pitch, on keys that run without a gap from 35. A bank's `kit` sits in its slot 1.
- **OP2** (175 36-byte records: 128 melodic, then fixed-pitch keys 35 to 81): flags 1 = fixed pitch, 4 = two layers. A
  layer is operator 1, C0h, operator 2 and a note offset; the format's note 0 is MIDI note 12, so a layer's offset is `offset + 12` semitones.
  - `octave` is layer 1's offset over 12, rounded; layer 1's `interval` is the rest.
  - Layer 2 against that octave is `(offset - 12 * octave) * 32 + (fine >> 1) - 64` steps of 1/32 semitone: the nearest
    semitones are its `interval`, the rest its `detune`.
  - Fixed pitch ignores both offsets: `fixed` = the note byte + 12, octave and interval 0; the fine tune still detunes layer 2.
- **WOPLX:** `ST` is the register's sustain and `TL` its total level. `NOTE_OFF_1` of 12 or -12 is `octave` 1 or -1.
  `conn = CONN1 | CONN2 << 1`, `fb = FB1`. The percussion bank holds keys 35 to 87, and a drum's `DRUM_KEY` is its
  `fixed` pitch.
- **Not carried over:**
  - Fat Man files: `DEEP_VIBRATO` and `DEEP_TREMOLO` (register BDh, one setting for the whole chip, the player's choice
    with F4), `VOLUME_MODEL` (`response` stands for it), and an emulator's `DUR_K_ON` and `DUR_K_OFF` hints, drums included.
  - `FB2` (a four-operator voice has one feedback, operator 1's): only F3 120 sets it, to 7.
  - The delayed vibrato flag of F1 66.
  - The note offsets of `GENMIDI.op2`'s drums (a fixed pitch ignores them), and its own names.
  - The 4-OP file's percussion bank: checked, then dropped, so its four-operator drums stay out.

## Pitfalls

- **WOPLX lists the carrier first:** `OP0` is the first pair's carrier, `OP1` its modulator, `OP2` and `OP3` the second
  pair's. SYNBLAST's operators 1 to 4 are `OP1, OP0, OP3, OP2`. Swapped, everything still builds and plays wrong.
- The converter refuses anything it does not know. A new key or flag in a source needs a rule here and in `banks.mjs`.

## Run / test

`node --test "tools/test/banks.test.mjs"`

## Related

- [src/AGENTS.md](../AGENTS.md): the build · [synblast/AGENTS.md](../synblast/AGENTS.md): the program that holds them
