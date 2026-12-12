/* SYNBLAST.CFG, the saved choice of MIDI input, and the critical-error handler that keeps a disk from asking about it.
   SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_CONFIG_H
#define SYNBLAST_CONFIG_H

#define CONFIG_NONE (-1)

/* The input saved beside the program (`exe` is argv[0]): INPUT_MPU, INPUT_SB, or CONFIG_NONE for a file that is
   missing, unreadable or damaged, or holds no input that makes sense. Never stops the start. */
int config_read(const char *exe);

/* Saves `route`. 1 when the whole file was written, 0 when not (a write-protected disk, a full one, a read-only file). */
int config_write(const char *exe, int route);

/* Installs the critical-error handler (_harderr) that fails a disk call instead of asking Abort, Retry, Fail?. Once, before
   any file access. DOS puts INT 24h back from the PSP at exit, so there is nothing to undo. */
void config_quiet_errors(void);

#endif
