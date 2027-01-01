/* SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_UI_H
#define SYNBLAST_UI_H

/* Why the program is leaving. */
#define QUIT_NONE        0
#define QUIT_ESC         1
#define QUIT_INTERRUPTED 2

/* Starts the interface for input `route` (INPUT_MPU or INPUT_SB) at `port`, in check mode or not, with the mouse when
   `mouse` (mouse_init found a driver) and its pointer showing, and `notice` (OVW_NOTICE_*, screens.h) on the overview's
   notice row. The screen layer, the keyboard and the meter are open by now. From here on every change of program or kit
   the engine picks is an undo step (engine_on_pick, engine_on_kit), but for those of the channel the sound list is open
   on, and a switch of that channel's drums closes the list (engine_on_switch). */
void ui_open(int route, unsigned port, int check, int mouse, int notice);

/* Frees what the interface holds: the kit the sound list keeps for Esc, when SYNBLAST quits with the list open. Safe when
   ui_open never ran. */
void ui_close(void);

/* Lab only. In check mode Esc at the overview quits (after the prompt, when a sound was edited) only while `allowed` is
   set; it is not set from ui_open. Outside check mode it makes no difference. */
void ui_allow_quit(int allowed);

/* One MIDI service: what the program does between pieces of drawing, so that no piece holds MIDI for long. Every
   piece of drawing calls it. */
void ui_yield(void);

/* One pass of the interface, from the loop. Drains the key events and reads the mouse once, then draws the view or the
   sound list over it if what it shows has changed: at once after a key or the mouse, and for a change that MIDI makes at
   most once per BIOS tick, so the rate does not grow with the load. Keys and the mouse set volume, position and drums and
   pick programs and kits (from the fields, by key or in the sound list) through the engine, as MIDI does. Returns QUIT_NONE, QUIT_ESC
   (Esc, except in check mode unless ui_allow_quit) or QUIT_INTERRUPTED (Ctrl+C or Ctrl+Break, at once, in any mode). */
int ui_pass(void);

#endif
