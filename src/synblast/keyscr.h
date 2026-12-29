/* SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_KEYSCR_H
#define SYNBLAST_KEYSCR_H

/*
 * Lab only: a key script drives the interface in phase B of a /CHECK /KEYS run. A text file, one step a line (CRLF or
 * LF; `;` starts a comment; names are not case-sensitive):
 *
 *   TAP <combo>          press then release: a key, or modifiers joined by + and then a key (CTRL+Z, SHIFT+TAB, ALT+2)
 *   CHORD <combo>        the same in one pass: every event is queued before the interface looks at the first (a quick Ctrl+Z)
 *   DOWN <key>, UP <key> press or release one key
 *   WAIT <ticks>         wait at least that many BIOS ticks (0 to 65535)
 *   SHOT <name>          capture the screen as shot <name> (1 to 8 of a-z and 0-9, at most 10 shots, each name once)
 *   AWAIT                wait for the host's next S, one S a use
 *
 * Keys: F1-F12, ESC, ENTER, TAB, SPACE, BKSP, UP, DOWN, LEFT, RIGHT, PGUP, PGDN, HOME, END, INS, DEL, A-Z, 0-9 and the
 * modifiers CTRL, ALT and SHIFT, as set-1 scan codes (the grey keys with KBD_EXT).
 */

/* Reads and checks the script at `path`, at most 1,024 steps. A file that cannot be read, a line that is not a step
   or memory that runs out sends FAIL (`FAIL key script line <n>: <why>` for a line) and exits 1. */
void keyscr_load(const char *path);

/* Runs one pass of the script, from the main loop after the interface's pass: the next key event or the next part of a
   WAIT, SHOT or AWAIT. A TAP takes a pass to press (modifiers a pass ahead of the key, when it has any) and a pass to release
   (modifiers a pass behind); a CHORD takes one. An AWAIT blocks only the script. Returns 1 when no step is left to run, which the caller meets
   one pass after the last step's last pass, so that the key it sent has been seen, and 0 otherwise. */
int keyscr_step(void);

#endif
