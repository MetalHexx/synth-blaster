/* SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_UI_H
#define SYNBLAST_UI_H

/* Why the program is leaving. */
#define QUIT_NONE        0
#define QUIT_ESC         1
#define QUIT_INTERRUPTED 2

/* Starts the interface for the MPU-401 at `port`, in check mode or not. The screen layer, the keyboard and the meter
   are open by now. */
void ui_open(unsigned port, int check);

/* One MIDI service: what the program does between pieces of drawing, so that no piece holds MIDI for long. Every
   piece of drawing calls it. */
void ui_yield(void);

/* One pass of the interface, from the loop. Drains the key events, then draws the overview if what it shows has
   changed: a change that MIDI makes, at most once per BIOS tick, so the rate does not grow with the load. Returns
   QUIT_NONE, QUIT_ESC (Esc, except in check mode) or QUIT_INTERRUPTED (Ctrl+C or Ctrl+Break, at once, in any mode). */
int ui_pass(void);

#endif
