/* The one table of key bindings, from ReBeep Studio's. A screen asks which binding a key event is, in its context, and the
   help overlay shows the same table's rows. SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_KEYS_H
#define SYNBLAST_KEYS_H

/* Contexts. K_GLOBAL bindings work in every context. */
#define K_GLOBAL 0
#define K_OVERVIEW 1   /* the overview: channels and their bank, program, volume and position */
#define K_HELP 2       /* the help overlay: F1 and Esc close it, as its frame says; it has no help rows of its own.
                          Left and Right turn the channel view's help from page to page and do nothing in the overview's. */
#define K_CHANNEL 3    /* the channel view: one channel's sound */
#define K_PROMPT 4     /* the quit prompt: its buttons are Quit and Stay; it has no help rows */
#define K_SETUP 5      /* the setup screen: Up and Down move between the inputs, Enter takes one, Esc quits; no help rows */
#define K_LIST 6       /* the sound list: the arrows move, Ctrl+PgUp and Ctrl+PgDn change bank, Enter keeps the program,
                          Esc cancels, back to what was there, F4 switches the depth, and in the kit list PgUp and PgDn move
                          as Up and Down; its keys are on its own last row (all but F4 and PgUp PgDn), so no help rows */

/* Binding ids. */
#define KID_UP 1          /* previous channel (overview) or row (channel view), stopping at the first */
#define KID_DOWN 2
#define KID_CH_PREV 3     /* Ctrl+Left and Ctrl+Right: previous or next channel, wrapping */
#define KID_CH_NEXT 4
#define KID_TAB 5         /* overview: the next field; channel view: next operator */
#define KID_BTAB 6        /* overview: the previous field */
#define KID_LEFT 7        /* the focused value, down or toward L */
#define KID_RIGHT 8
#define KID_HELP 9
#define KID_ESC 10        /* quits from the overview; leaves the channel view */
#define KID_OPEN 11       /* Enter: the selected channel's sound, in the channel view */
#define KID_VIEW 12       /* F2: the overview opens the channel view; the channel view goes back */
#define KID_OP1 13        /* Alt+1 to Alt+4: operator 1 to 4 */
#define KID_OP2 14
#define KID_OP3 15
#define KID_OP4 16
#define KID_OCT_UP 17     /* Ctrl+Up and Ctrl+Down: the sound's octave, or on drums the next drum */
#define KID_OCT_DOWN 18
#define KID_UNDO 19       /* Ctrl+Z and Ctrl+Y: the channel's own history */
#define KID_REDO 20
#define KID_RANDOM 21     /* F12: a random voice for each layer's shape, played on the last piano key; F11 nudges them */
#define KID_MUTATE 22
#define KID_YES 23        /* the prompt: Y quits */
#define KID_NO 24         /* the prompt: N stays */
#define KID_PICK 25       /* the prompt, the setup screen and the sound list: Enter takes the focused button, input or
                             program */
#define KID_LAYER 26      /* Shift+Tab: the other layer */
#define KID_LAYER_ADD 27  /* Shift+Ins and Shift+Del: add and remove layer 2 */
#define KID_LAYER_DEL 28
#define KID_RANDOM_LAYER 29   /* Shift+F12 and Shift+F11: as F12 and F11, for the selected layer only */
#define KID_MUTATE_LAYER 30
#define KID_LAYER_MUTE 31     /* Shift+Space: mute or unmute the selected layer; Space alone is bound to nothing */
#define KID_PGM_PREV 32       /* PgUp and PgDn: the program before or after on the selected channel, stopping at the ends */
#define KID_PGM_NEXT 33
#define KID_BANK_PREV 34      /* Ctrl+PgUp and Ctrl+PgDn: the same number in the bank before or after */
#define KID_BANK_NEXT 35
#define KID_LIST 36           /* F3: the sound list of the selected channel */
#define KID_DEPTH 37          /* F4: the chip's tremolo and vibrato depth, Shallow or Deep */
#define KID_DRUMS 38          /* F5: the channel's drums on or off */

#define KEY_PIANO_KEYS 29 /* the computer keyboard's piano: key 0 is C3 (on a drum channel the kick), key 28 E5 */

#define MOD_SHIFT 1
#define MOD_CTRL 2
#define MOD_ALT 4

typedef struct {
    unsigned char id;
    unsigned char ctx;
    unsigned char scan;   /* a scan code; the E0-prefixed twin of a key (grey arrows) matches too */
    unsigned char mods;   /* exactly these of MOD_SHIFT, MOD_CTRL, MOD_ALT must be held */
} KeyBinding;

extern const KeyBinding key_table[];
extern const int key_count;

/* One line of a help page's key table. `col` 0 is the left column, 1 the right; a column's rows run top to bottom in
   this order. A HEADING shows `keys` as its title; a KEYS row shows `keys` and `text` and documents the bindings in `ids`
   (0-terminated; one row may cover several, as "Up Down" does); an INFO row shows `keys` and `text` with no binding (the
   mouse, a blank row). */
enum { HR_HEADING, HR_KEYS, HR_INFO };

typedef struct {
    unsigned char col;
    unsigned char kind;
    const char *keys;
    const char *text;
    const unsigned char *ids;
} HelpRow;

/* The help rows of context `ctx` (K_OVERVIEW or K_CHANNEL); every binding of the context is in the ids of a KEYS row.
   The piano keys are not bindings.
   NULL with *count 0 for any other. */
const HelpRow *key_help(int ctx, int *count);

/* The piano key (0 to KEY_PIANO_KEYS - 1) a kbd event is the make or break of, or -1. Z S X D C V G B H N J M give 0 to
   11 and Q 2 W 3 E R 5 T 6 Y 7 U I 9 O 0 P give 12 to 28; an E0-prefixed key is never one. Modifiers are not looked at. */
int key_piano(unsigned event);

/* The Shift, Ctrl and Alt keys held when the event kbd_next took last was made (MOD_* bits), so call it while handling
   that event, not later. */
unsigned key_mods(void);

/* Whether a kbd event asks to leave at once: Ctrl+C (the C key made while Ctrl was down) or Ctrl+Break (the E0-prefixed
   Break key). The BIOS buffer is always empty, so neither reaches DOS as a character. Like key_mods, call it while handling
   the event. */
int key_is_break(unsigned event);

/* The id of the binding that a kbd event (a make, not a break) triggers in `ctx` or K_GLOBAL with exactly `mods` held, or
   0 when there is none. */
int key_lookup(int ctx, unsigned event, unsigned mods);

#endif
