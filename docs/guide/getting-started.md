# Getting started

SYNTH-BLASTER is a program for Sound Blaster cards that runs on DOS, the command-line operating
system of early PCs. The first pre-release is a placeholder: it makes no sound. `SYNBLAST.EXE`
prints its name and version and exits, which proves that the program builds, packages and runs on a
DOS machine.

## What you need

| You need | Why |
|---|---|
| A DOS PC, or a DOS emulator (software that imitates one) | The program is a real-mode DOS program |
| A 386 or better | The program's code is built for a 386 |

## Download it

Open [Releases](https://github.com/MetalHexx/synth-blaster/releases) and take one of:

| File | What it is |
|---|---|
| `synth-blaster-X.Y.Z.zip` | The package: `SYNBLAST.EXE`, `README.TXT` and `CHANGES.TXT` |
| `synth-blaster-X.Y.Z-floppy.img` | The same files on a 1.44 MB floppy disk image (a whole disk saved as one file) |

Pre-releases are marked as such on that page. `SHA256SUMS.txt` lists the checksum of both files: to
check a download on Windows, run `certutil -hashfile <file> SHA256` and compare the result. On Linux or macOS, run
`sha256sum <file>`.

## Run it from the zip

1. Unzip the package and copy `SYNBLAST.EXE` into a folder on your DOS machine.
2. In that folder, type:

   ```
   SYNBLAST
   ```

## Run it from the floppy image

A floppy image is a file that holds a whole floppy disk. Write it to a 1.44 MB disk, or mount it as
drive A: in your emulator, or in a Gotek (a floppy emulator that reads images from a USB stick). Then type:

```
A:\SYNBLAST
```

The floppy is not a boot disk. If it is left in A: at startup, it hands the boot to the hard disk.

## What it prints

```
SYNTH-BLASTER X.Y.Z
Pre-release placeholder: the synthesizer is on its way.
```

`X.Y.Z` is the version you downloaded. Seeing that line means the program runs on your machine.

## The files

| File | What it is |
|---|---|
| `SYNBLAST.EXE` | The program |
| `README.TXT` | The manual: these steps, as a text file |
| `CHANGES.TXT` | What changed in each release |
