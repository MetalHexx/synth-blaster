/* The mouse through the INT 33h driver, from ReBeep Studio's, used only when a driver answers. Cells are pixels / 8.
   SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_MOUSE_H
#define SYNBLAST_MOUSE_H

/* Looks for a driver (a non-null INT 33h vector that is not a bare IRET, then function 0). Returns 1 when one answers.
   The cursor starts hidden. Every other call here does nothing without a driver. */
int mouse_init(void);

/* Shows or hides the cursor. Calls do not nest: it is either shown or hidden. */
void mouse_show(void);
void mouse_hide(void);
int mouse_visible(void);

/* Hides the cursor for a row's writes and puts it back after them, only if it was showing: the hooks `video_set_pointer_hide`
   takes. */
void mouse_pause(void);
void mouse_resume(void);

/* Reads the position in cells (0-79, 0-24) into *x and *y and returns the buttons: bit 0 left, bit 1 right, bit 2 middle. */
int mouse_read(int *x, int *y);

/* Hides the cursor; call before leaving the program. Safe when no driver answered, and to call again. */
void mouse_done(void);

#endif
