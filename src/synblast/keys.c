/* SPDX-License-Identifier: MIT */
#include <stddef.h>
#include "kbd.h"
#include "keys.h"

#define SCAN_ESC 0x01
#define SCAN_1 0x02
#define SCAN_TAB 0x0F
#define SCAN_ENTER 0x1C
#define SCAN_Y 0x15
#define SCAN_N 0x31
#define SCAN_Z 0x2C
#define SCAN_C 0x2E
#define SCAN_SPACE 0x39
#define SCAN_BREAK 0x46   /* with E0: Ctrl+Break */
#define SCAN_F1 0x3B
#define SCAN_F2 0x3C
#define SCAN_F3 0x3D
#define SCAN_F4 0x3E
#define SCAN_F5 0x3F
#define SCAN_F11 0x57
#define SCAN_F12 0x58
#define SCAN_UP 0x48
#define SCAN_PGUP 0x49
#define SCAN_LEFT 0x4B
#define SCAN_RIGHT 0x4D
#define SCAN_DOWN 0x50
#define SCAN_PGDN 0x51
#define SCAN_INS 0x52
#define SCAN_DEL 0x53

const KeyBinding key_table[] = {
    {KID_UP, K_OVERVIEW, SCAN_UP, 0},
    {KID_DOWN, K_OVERVIEW, SCAN_DOWN, 0},
    {KID_CH_PREV, K_OVERVIEW, SCAN_LEFT, MOD_CTRL},
    {KID_CH_NEXT, K_OVERVIEW, SCAN_RIGHT, MOD_CTRL},
    {KID_TAB, K_OVERVIEW, SCAN_TAB, 0},
    {KID_BTAB, K_OVERVIEW, SCAN_TAB, MOD_SHIFT},
    {KID_LEFT, K_OVERVIEW, SCAN_LEFT, 0},
    {KID_RIGHT, K_OVERVIEW, SCAN_RIGHT, 0},
    {KID_PGM_PREV, K_OVERVIEW, SCAN_PGUP, 0},
    {KID_PGM_NEXT, K_OVERVIEW, SCAN_PGDN, 0},
    {KID_BANK_PREV, K_OVERVIEW, SCAN_PGUP, MOD_CTRL},
    {KID_BANK_NEXT, K_OVERVIEW, SCAN_PGDN, MOD_CTRL},
    {KID_LIST, K_OVERVIEW, SCAN_F3, 0},
    {KID_DEPTH, K_OVERVIEW, SCAN_F4, 0},
    {KID_DRUMS, K_OVERVIEW, SCAN_F5, 0},
    {KID_OPEN, K_OVERVIEW, SCAN_ENTER, 0},
    {KID_VIEW, K_OVERVIEW, SCAN_F2, 0},
    {KID_HELP, K_OVERVIEW, SCAN_F1, 0},
    {KID_ESC, K_OVERVIEW, SCAN_ESC, 0},
    {KID_HELP, K_HELP, SCAN_F1, 0},
    {KID_ESC, K_HELP, SCAN_ESC, 0},
    {KID_LEFT, K_HELP, SCAN_LEFT, 0},
    {KID_RIGHT, K_HELP, SCAN_RIGHT, 0},
    {KID_UP, K_CHANNEL, SCAN_UP, 0},
    {KID_DOWN, K_CHANNEL, SCAN_DOWN, 0},
    {KID_LEFT, K_CHANNEL, SCAN_LEFT, 0},
    {KID_RIGHT, K_CHANNEL, SCAN_RIGHT, 0},
    {KID_OP1, K_CHANNEL, SCAN_1, MOD_ALT},
    {KID_OP2, K_CHANNEL, SCAN_1 + 1, MOD_ALT},
    {KID_OP3, K_CHANNEL, SCAN_1 + 2, MOD_ALT},
    {KID_OP4, K_CHANNEL, SCAN_1 + 3, MOD_ALT},
    {KID_TAB, K_CHANNEL, SCAN_TAB, 0},
    {KID_LAYER, K_CHANNEL, SCAN_TAB, MOD_SHIFT},
    {KID_LAYER_ADD, K_CHANNEL, SCAN_INS, MOD_SHIFT},
    {KID_LAYER_DEL, K_CHANNEL, SCAN_DEL, MOD_SHIFT},
    {KID_LAYER_MUTE, K_CHANNEL, SCAN_SPACE, MOD_SHIFT},
    {KID_CH_PREV, K_CHANNEL, SCAN_LEFT, MOD_CTRL},
    {KID_CH_NEXT, K_CHANNEL, SCAN_RIGHT, MOD_CTRL},
    {KID_PGM_PREV, K_CHANNEL, SCAN_PGUP, 0},
    {KID_PGM_NEXT, K_CHANNEL, SCAN_PGDN, 0},
    {KID_BANK_PREV, K_CHANNEL, SCAN_PGUP, MOD_CTRL},
    {KID_BANK_NEXT, K_CHANNEL, SCAN_PGDN, MOD_CTRL},
    {KID_LIST, K_CHANNEL, SCAN_F3, 0},
    {KID_DEPTH, K_CHANNEL, SCAN_F4, 0},
    {KID_DRUMS, K_CHANNEL, SCAN_F5, 0},
    {KID_OCT_UP, K_CHANNEL, SCAN_UP, MOD_CTRL},
    {KID_OCT_DOWN, K_CHANNEL, SCAN_DOWN, MOD_CTRL},
    {KID_UNDO, K_CHANNEL, SCAN_Z, MOD_CTRL},
    {KID_REDO, K_CHANNEL, SCAN_Y, MOD_CTRL},
    {KID_RANDOM, K_CHANNEL, SCAN_F12, 0},
    {KID_MUTATE, K_CHANNEL, SCAN_F11, 0},
    {KID_RANDOM_LAYER, K_CHANNEL, SCAN_F12, MOD_SHIFT},   /* Shift: 86Box takes Ctrl+F11 and Ctrl+F12 for itself */
    {KID_MUTATE_LAYER, K_CHANNEL, SCAN_F11, MOD_SHIFT},
    {KID_HELP, K_CHANNEL, SCAN_F1, 0},
    {KID_VIEW, K_CHANNEL, SCAN_F2, 0},
    {KID_ESC, K_CHANNEL, SCAN_ESC, 0},
    {KID_YES, K_PROMPT, SCAN_Y, 0},
    {KID_NO, K_PROMPT, SCAN_N, 0},
    {KID_ESC, K_PROMPT, SCAN_ESC, 0},
    {KID_PICK, K_PROMPT, SCAN_ENTER, 0},
    {KID_LEFT, K_PROMPT, SCAN_LEFT, 0},
    {KID_RIGHT, K_PROMPT, SCAN_RIGHT, 0},
    {KID_TAB, K_PROMPT, SCAN_TAB, 0},
    {KID_BTAB, K_PROMPT, SCAN_TAB, MOD_SHIFT},
    {KID_UP, K_SETUP, SCAN_UP, 0},
    {KID_DOWN, K_SETUP, SCAN_DOWN, 0},
    {KID_PICK, K_SETUP, SCAN_ENTER, 0},
    {KID_ESC, K_SETUP, SCAN_ESC, 0},
    {KID_UP, K_LIST, SCAN_UP, 0},
    {KID_DOWN, K_LIST, SCAN_DOWN, 0},
    {KID_LEFT, K_LIST, SCAN_LEFT, 0},
    {KID_RIGHT, K_LIST, SCAN_RIGHT, 0},
    {KID_PGM_PREV, K_LIST, SCAN_PGUP, 0},
    {KID_PGM_NEXT, K_LIST, SCAN_PGDN, 0},
    {KID_BANK_PREV, K_LIST, SCAN_PGUP, MOD_CTRL},
    {KID_BANK_NEXT, K_LIST, SCAN_PGDN, MOD_CTRL},
    {KID_DEPTH, K_LIST, SCAN_F4, 0},
    {KID_PICK, K_LIST, SCAN_ENTER, 0},
    {KID_ESC, K_LIST, SCAN_ESC, 0}
};

/* The piano's scan codes, key 0 up: Z S X D C V G B H N J M, then Q 2 W 3 E R 5 T 6 Y 7 U I 9 O 0 P. */
static const unsigned char PIANO_SCAN[KEY_PIANO_KEYS] = {
    0x2C, 0x1F, 0x2D, 0x20, 0x2E, 0x2F, 0x22, 0x30, 0x23, 0x31, 0x24, 0x32,
    0x10, 0x03, 0x11, 0x04, 0x12, 0x13, 0x06, 0x14, 0x07, 0x15, 0x08, 0x16, 0x17, 0x0A, 0x18, 0x0B, 0x19
};

const int key_count = sizeof key_table / sizeof key_table[0];

static const unsigned char IDS_UPDOWN[] = {KID_UP, KID_DOWN, 0};
static const unsigned char IDS_WRAP[] = {KID_CH_PREV, KID_CH_NEXT, 0};
static const unsigned char IDS_TAB[] = {KID_TAB, 0};
static const unsigned char IDS_BTAB[] = {KID_BTAB, 0};
static const unsigned char IDS_LEFTRIGHT[] = {KID_LEFT, KID_RIGHT, 0};
static const unsigned char IDS_HELP[] = {KID_HELP, 0};
static const unsigned char IDS_ESC[] = {KID_ESC, 0};
static const unsigned char IDS_OPEN[] = {KID_OPEN, 0};
static const unsigned char IDS_VIEW[] = {KID_VIEW, 0};
static const unsigned char IDS_OPS[] = {KID_OP1, KID_OP2, KID_OP3, KID_OP4, 0};
static const unsigned char IDS_OCT[] = {KID_OCT_UP, KID_OCT_DOWN, 0};
static const unsigned char IDS_UNDO[] = {KID_UNDO, 0};
static const unsigned char IDS_REDO[] = {KID_REDO, 0};
static const unsigned char IDS_RANDOM[] = {KID_RANDOM, 0};
static const unsigned char IDS_MUTATE[] = {KID_MUTATE, 0};
static const unsigned char IDS_DICE_LAYER[] = {KID_MUTATE_LAYER, KID_RANDOM_LAYER, 0};
static const unsigned char IDS_LAYER[] = {KID_LAYER, 0};
static const unsigned char IDS_LAYER_ADD[] = {KID_LAYER_ADD, 0};
static const unsigned char IDS_LAYER_DEL[] = {KID_LAYER_DEL, 0};
static const unsigned char IDS_LAYER_MUTE[] = {KID_LAYER_MUTE, 0};
static const unsigned char IDS_LEAVE[] = {KID_VIEW, KID_ESC, 0};
static const unsigned char IDS_PGM[] = {KID_PGM_PREV, KID_PGM_NEXT, 0};
static const unsigned char IDS_BANK[] = {KID_BANK_PREV, KID_BANK_NEXT, 0};
static const unsigned char IDS_LIST[] = {KID_LIST, 0};
static const unsigned char IDS_DEPTH[] = {KID_DEPTH, 0};
static const unsigned char IDS_DRUMS[] = {KID_DRUMS, 0};

/* The right column's text starts 16 cells in, after the longest key text, "Ctrl+Left Right". */
static const HelpRow HELP_OVERVIEW[] = {
    {0, HR_HEADING, "CHANNELS", "", 0},
    {0, HR_KEYS, "Up Down", "previous / next", IDS_UPDOWN},
    {0, HR_KEYS, "Ctrl+Left Right", "same, wrapping", IDS_WRAP},
    {0, HR_KEYS, "Enter", "edit program or kit", IDS_OPEN},
    {0, HR_KEYS, "F2", "same", IDS_VIEW},
    {0, HR_KEYS, "F5", "drums on / off", IDS_DRUMS},
    {0, HR_INFO, "Mouse", "click a row", 0},
    {0, HR_INFO, "", "double-click: edit", 0},
    {0, HR_INFO, "", "click a name: list", 0},
    {0, HR_INFO, "", "", 0},
    {0, HR_HEADING, "GENERAL", "", 0},
    {0, HR_KEYS, "F1", "this help", IDS_HELP},
    {0, HR_KEYS, "F4", "depth: shallow/deep", IDS_DEPTH},
    {0, HR_KEYS, "Esc", "quit", IDS_ESC},
    {1, HR_HEADING, "VALUES", "", 0},
    {1, HR_KEYS, "Tab", "next field", IDS_TAB},
    {1, HR_KEYS, "Shift+Tab", "previous field", IDS_BTAB},
    {1, HR_KEYS, "Left Right", "less / more", IDS_LEFTRIGHT},
    {1, HR_KEYS, "PgUp PgDn", "program/kit down/up", IDS_PGM},
    {1, HR_KEYS, "Ctrl+PgUp PgDn", "bank down / up", IDS_BANK},
    {1, HR_KEYS, "F3", "sound list", IDS_LIST},
    {1, HR_INFO, "Mouse", "click or drag a bar", 0},
    {1, HR_INFO, "", "click L, C or R", 0},
    {1, HR_INFO, "", "", 0},
    {1, HR_HEADING, "PLAYING", "", 0},
    {1, HR_INFO, "Z to M, Q to P", "white keys", 0},
    {1, HR_INFO, "Black keys", "S D G H J, digits", 0},
    {1, HR_INFO, "On drums", "drums; Z is the kick", 0}
};

/* Both columns' text starts 16 cells in, so a description is at most 20 cells. */
static const HelpRow HELP_CHANNEL[] = {
    {0, HR_HEADING, "MOVING AND EDITING", "", 0},
    {0, HR_KEYS, "Up Down", "previous / next row", IDS_UPDOWN},
    {0, HR_KEYS, "Left Right", "value down / up", IDS_LEFTRIGHT},
    {0, HR_KEYS, "Alt+1 to 4", "operator 1 to 4", IDS_OPS},
    {0, HR_KEYS, "Tab", "next operator", IDS_TAB},
    {0, HR_KEYS, "PgUp PgDn", "program/kit down/up", IDS_PGM},
    {0, HR_KEYS, "Ctrl+PgUp PgDn", "bank down / up", IDS_BANK},
    {0, HR_KEYS, "F3", "sound list", IDS_LIST},
    {0, HR_INFO, "Mouse", "click to focus, set", 0},
    {0, HR_INFO, "", "click a name: list", 0},
    {0, HR_INFO, "", "", 0},
    {0, HR_HEADING, "CHANNELS", "", 0},
    {0, HR_KEYS, "Ctrl+Left Right", "previous / next", IDS_WRAP},
    {0, HR_KEYS, "F5", "drums on / off", IDS_DRUMS},
    {0, HR_INFO, "Mouse", "click top row \x11 \x10", 0},
    {0, HR_INFO, "", "", 0},
    {0, HR_HEADING, "PLAYING", "", 0},
    {0, HR_INFO, "Z to M, Q to P", "white keys", 0},
    {0, HR_INFO, "Black keys", "S D G H J, digits", 0},
    {0, HR_INFO, "On drums", "drums; Z is the kick", 0},
    {1, HR_HEADING, "PROGRAM", "", 0},
    {1, HR_KEYS, "Ctrl+Up Down", "octave, or drum", IDS_OCT},
    {1, HR_KEYS, "Ctrl+Z", "undo", IDS_UNDO},
    {1, HR_KEYS, "Ctrl+Y", "redo", IDS_REDO},
    {1, HR_KEYS, "F12", "random program", IDS_RANDOM},
    {1, HR_KEYS, "F11", "nudge the program", IDS_MUTATE},
    {1, HR_KEYS, "Shift+F11 F12", "this layer only", IDS_DICE_LAYER},
    {1, HR_INFO, "", "", 0},
    {1, HR_HEADING, "LAYERS", "", 0},
    {1, HR_KEYS, "Shift+Tab", "other layer", IDS_LAYER},
    {1, HR_KEYS, "Shift+Ins", "add layer 2", IDS_LAYER_ADD},
    {1, HR_KEYS, "Shift+Del", "remove layer 2", IDS_LAYER_DEL},
    {1, HR_KEYS, "Shift+Space", "mute this layer", IDS_LAYER_MUTE},
    {1, HR_INFO, "Mouse", "click a tab or x", 0},
    {1, HR_INFO, "Right-click tab", "mute that layer", 0},
    {1, HR_INFO, "", "", 0},
    {1, HR_HEADING, "GENERAL", "", 0},
    {1, HR_KEYS, "F2 or Esc", "back to the overview", IDS_LEAVE},
    {1, HR_KEYS, "F1", "this help", IDS_HELP},
    {1, HR_KEYS, "F4", "depth: shallow/deep", IDS_DEPTH}
};

const HelpRow *key_help(int ctx, int *count)
{
    if (ctx == K_OVERVIEW) {
        *count = sizeof HELP_OVERVIEW / sizeof HELP_OVERVIEW[0];
        return HELP_OVERVIEW;
    }
    if (ctx == K_CHANNEL) {
        *count = sizeof HELP_CHANNEL / sizeof HELP_CHANNEL[0];
        return HELP_CHANNEL;
    }
    *count = 0;
    return NULL;
}

unsigned key_mods(void)
{
    unsigned held = kbd_mods();
    unsigned mods = 0;

    if (held & KBD_SHIFT) mods |= MOD_SHIFT;
    if (held & KBD_CTRL) mods |= MOD_CTRL;
    if (held & KBD_ALT) mods |= MOD_ALT;
    return mods;
}

int key_is_break(unsigned event)
{
    if (event == SCAN_BREAK + KBD_EXT) return 1;
    return event == SCAN_C && (key_mods() & MOD_CTRL);
}

int key_piano(unsigned event)
{
    int i;

    if (event & KBD_EXT) return -1;
    for (i = 0; i < KEY_PIANO_KEYS; i++) {
        if (PIANO_SCAN[i] == (event & KBD_CODE)) return i;
    }
    return -1;
}

int key_lookup(int ctx, unsigned event, unsigned mods)
{
    int i;

    if (event & KBD_BREAK) return 0;
    for (i = 0; i < key_count; i++) {
        const KeyBinding *b = &key_table[i];

        if ((b->ctx == ctx || b->ctx == K_GLOBAL) && b->scan == (event & KBD_CODE) && b->mods == mods) return b->id;
    }
    return 0;
}
