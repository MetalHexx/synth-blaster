/* The keyboard, from ReBeep Studio's. An INT 09h handler tracks make and break codes, calls the old handler for the
   BIOS's own work, then empties the BIOS buffer: no key reaches DOS or INT 16h. SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_KBD_H
#define SYNBLAST_KBD_H

/* An event is a scan code (bits 0-6) with KBD_BREAK for a release and KBD_EXT for an E0-prefixed key (the grey arrows,
   Ins, Del, Home, End, PgUp, PgDn, right Ctrl and Alt). */
#define KBD_CODE 0x007F
#define KBD_BREAK 0x0080
#define KBD_EXT 0x0100

/* Hooks INT 09h and empties the BIOS buffer of keys typed while the program loaded. kbd_done puts the vector back; it
   does nothing when the hook is not in. Safe to call again. */
void kbd_init(void);
void kbd_done(void);

/* The modifier keys held as an event was made, either side of each. */
#define KBD_SHIFT 0x01
#define KBD_CTRL 0x02
#define KBD_ALT 0x04

/* Takes the oldest event off the queue. Returns 0 when it is empty. The queue holds 31 events; when it is full the
   newest are dropped. Each event keeps the modifiers held when it was made, which kbd_mods gives. */
int kbd_next(unsigned *event);

/* The KBD_SHIFT, KBD_CTRL and KBD_ALT bits held when the event kbd_next took last was made, not now: a whole shortcut
   (Ctrl down, Z down, Z up, Ctrl up) can be queued before the loop looks, and its Z still has Ctrl. */
unsigned kbd_mods(void);

/* Lab only: puts one event (as kbd_next returns it) into the queue and the key-down table, as the handler does for a
   key typed. Interrupts are off meanwhile. A full queue drops the event, as the handler does. */
void kbd_inject(unsigned event);

#endif
