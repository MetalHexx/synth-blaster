/* The setup screen's loop: it listens on both MIDI inputs and lets the player choose by hand. SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_SETUP_H
#define SYNBLAST_SETUP_H

#include "../common/card.h"
#include "screens.h"

#define SETUP_QUIT (-1)   /* Esc, Ctrl+C or Ctrl+Break: nothing chosen, nothing saved */
#define SETUP_NONE (-2)   /* neither input answers */

/* How an input was chosen. */
enum { SETUP_BY_NOTE, SETUP_BY_KEY, SETUP_BY_MOUSE };

/* Runs the setup screen on `card` (the screen, keyboard and mouse are open) until an input is chosen or the player
   quits. Returns INPUT_MPU, INPUT_SB, SETUP_QUIT or SETUP_NONE, with *by how it was chosen. `listening`, NULL normally,
   is called once, when the screen is drawn and listening has begun (/CHECK /SETUP sends its SETUP line from it).
   Closes its listening before it returns.

   Listening is by polling only: the handler goes in with the IRQ masked and stays masked. The MPU-401, when `card` has a
   P field that answers, stays in UART mode. Sound Blaster MIDI, when the DSP answers, is in MIDI read mode; when both
   answer, the DSP takes turns of about half a second in MIDI mode and out of it, so that either input hears a note
   whatever the card does with the other. A note-on with a velocity above 0 chooses its input (SETUP_BY_NOTE), whose row
   then shows it for about half a second. Up and Down move the focus, Enter chooses it (SETUP_BY_KEY), and a click on a
   row chooses that input (SETUP_BY_MOUSE) when `mouse` (a driver answered). */
int setup_run(const blaster_t *card, int mouse, int check, int *by, void (*listening)(const setup_state_t *st));

/* Closes the listening if it is open: cleanup's call. Safe when it is not, and to call again. */
void setup_close(void);

#endif
