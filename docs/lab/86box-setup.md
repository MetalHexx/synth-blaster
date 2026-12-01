# Setting up the 86Box lab

The one-time walkthrough from a fresh clone to a passing `synblast midi check`. It follows
[Lab setup](setup.md); [the 86Box lab](86box-lab.md) describes the machines it makes. `media add`,
`env setup`, `env clean`, `vm snapshot` and `vm reset` take `--preview` (change nothing).

## 1. What you need

- Windows 11. Linux and macOS are untested here.
- Node 22 and a clone of the repo ([Lab setup](setup.md)).
- [loopMIDI](https://www.tobias-erichsen.de/software/loopmidi.html) with a port named `SYNBLAST`, for the MIDI check.
- Internet, for the pinned downloads.
- For the MS-DOS machines: your own three 1.44 MB MS-DOS 6.22 floppy images. The FreeDOS machine needs no disks.

## 2. Fetch the tools

```sh
synblast tool fetch
```

Fetches every pinned tool: 86Box, its ROMs, Jemm, FreeDOS, Open Watcom and DOSBox-X. It is large; each
file is checked against its pinned SHA-256.

- The pinned 86Box is a development build. Such builds may stop being downloadable.
- `~/.synblast/kept/` holds a second copy, but only on a PC that already fetched it. A new PC then needs
  the lab re-pinned: see [env/AGENTS.md](../../env/AGENTS.md).
- There is no other download source.

## 3. FreeDOS only

The quickest path: no disks, one machine.

```sh
synblast env setup
synblast vm run mirror-freedos
```

At "CMOS checksum error" press **F1**. When FreeDOS has booted, quit 86Box, then:

```sh
synblast vm snapshot mirror-freedos
synblast build run --deploy
synblast midi check mirror-freedos
```

Start loopMIDI with its `SYNBLAST` port before the check. Name the machine: without it the check wants
all eight.

## 4. MS-DOS: import the floppies

Name the images so their file names sort in disk order, for example `DISK1.IMA`, `DISK2.IMA`,
`DISK3.IMA`. The folder must hold exactly three `.ima` or `.img` files of 1,474,560 bytes.

```sh
synblast media add msdos622 <folder>
synblast vm run mirror-msdos --install
```

The images are copied into `~/.synblast/media/msdos622/` and are never run on the host.

## 5. Install MS-DOS in the machine

In the 86Box window:

1. **F1** at the CMOS message. If Setup finds no hard disk, press **Del** at boot and set the IDE drives to Auto.
2. Choose **Configure unallocated disk space**. Setup restarts and formats C:.
3. When Setup asks for disk 2 or 3, use **Media → Floppy 1 → Existing image…** and pick the path the command printed.
4. At the end use **Media → Floppy 1 → Eject**, press Enter and let it boot to `C:\>`. Quit 86Box.

Running `vm run mirror-msdos --install` again resumes with the same floppy copies.

## 6. Make the master disk

```sh
synblast env setup
```

It asks to confirm: on the rig copy (`mirror-msdos`) it replaces `CONFIG.SYS`, `AUTOEXEC.BAT` and
`JEMM`. Then C: of `mirror-msdos` becomes the lab's master disk (`seed/`, with its BIOS settings), and
every machine not yet created is made from it. If the install is unfinished it creates only the
machines that need no master disk, names what is missing and fails: finish step 5 and run it again.

## 7. First boots

Each machine needs one boot by hand to save its BIOS settings. For each, quit 86Box afterwards and run
`synblast vm snapshot <vm>`.

| Machine | Do |
|---|---|
| `mirror-freedos` | As in step 3, if not done |
| `ega-msdos`, `hercules-msdos` | `synblast vm run <vm>`, then **F1** |
| `slow-386sx` | See below |
| `sb15-msdos`, `sb20-msdos`, `sbpro2-msdos` | None |
| `mirror-msdos` | Snapshot it too, after `env setup`, not before |

`slow-386sx`:

1. `synblast vm run slow-386sx`, **F1** at the CMOS message. It then stops at `DISK BOOT FAILURE`.
2. **Action → Ctrl+Alt+Del**, then press **Del** while memory counts.
3. Set **Drive C:** to the user-defined type (the last one, 49): cylinders **260**, heads **16**,
   sectors **63**, precomp **0**, landing zone **260**. Drive D: shares this type.
4. Set **Drive A:** to **1.44M, 3½ in.**, press **F10** to save, quit 86Box and snapshot.

## 8. Check

```sh
synblast build run --deploy
synblast midi check
```

All 37 combinations take about 17 minutes ([how it works](86box-lab.md#the-automated-check)). A machine
that has not had its first boot never reports READY.

## 9. Redo and recover

| Situation | Do |
|---|---|
| Redo the master disk from `mirror-msdos`'s current C: | `synblast env setup --force` |
| D: is missing on an MS-DOS machine | Press **Del** at boot in the rig copy and set the second IDE drive to Auto; then `env setup --force`, and `vm reset <vm>` the three older-card machines |
| A machine is broken | `synblast vm reset <vm>` restores its snapshotted first boot |
| Start the lab over | `synblast env clean` keeps the master disk, the imported floppies, baselines and `kept/`. Then `tool fetch`, `env setup`, and `vm reset <vm>` for each |
| Start over including MS-DOS | `synblast env clean --all` also removes the master disk and the floppies: MS-DOS must be installed again from step 4 |
