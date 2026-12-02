/* SPDX-License-Identifier: MIT */
#include <stddef.h>
#include "kbd.h"
#include "keys.h"

#define SCAN_ESC 0x01
#define SCAN_TAB 0x0F
#define SCAN_CTRL 0x1D
#define SCAN_LSHIFT 0x2A
#define SCAN_RSHIFT 0x36
#define SCAN_ALT 0x38
#define SCAN_F1 0x3B
#define SCAN_UP 0x48
#define SCAN_LEFT 0x4B
#define SCAN_RIGHT 0x4D
#define SCAN_DOWN 0x50

const KeyBinding key_table[] = {
    {KID_UP, K_OVERVIEW, SCAN_UP, 0},
    {KID_DOWN, K_OVERVIEW, SCAN_DOWN, 0},
    {KID_CH_PREV, K_OVERVIEW, SCAN_LEFT, MOD_CTRL},
    {KID_CH_NEXT, K_OVERVIEW, SCAN_RIGHT, MOD_CTRL},
    {KID_TAB, K_OVERVIEW, SCAN_TAB, 0},
    {KID_BTAB, K_OVERVIEW, SCAN_TAB, MOD_SHIFT},
    {KID_LEFT, K_OVERVIEW, SCAN_LEFT, 0},
    {KID_RIGHT, K_OVERVIEW, SCAN_RIGHT, 0},
    {KID_HELP, K_OVERVIEW, SCAN_F1, 0},
    {KID_ESC, K_OVERVIEW, SCAN_ESC, 0},
    {KID_HELP, K_HELP, SCAN_F1, 0},
    {KID_ESC, K_HELP, SCAN_ESC, 0}
};

const int key_count = sizeof key_table / sizeof key_table[0];

static const unsigned char IDS_UPDOWN[] = {KID_UP, KID_DOWN, 0};
static const unsigned char IDS_WRAP[] = {KID_CH_PREV, KID_CH_NEXT, 0};
static const unsigned char IDS_TAB[] = {KID_TAB, 0};
static const unsigned char IDS_BTAB[] = {KID_BTAB, 0};
static const unsigned char IDS_LEFTRIGHT[] = {KID_LEFT, KID_RIGHT, 0};
static const unsigned char IDS_HELP[] = {KID_HELP, 0};
static const unsigned char IDS_ESC[] = {KID_ESC, 0};

/* The right column's text starts 16 cells in, after the longest key text, "Ctrl+Left Right". */
static const HelpRow HELP_OVERVIEW[] = {
    {0, HR_HEADING, "CHANNELS", "", 0},
    {0, HR_KEYS, "Up Down", "previous / next", IDS_UPDOWN},
    {0, HR_KEYS, "Ctrl+Left Right", "same, wrapping", IDS_WRAP},
    {0, HR_INFO, "Mouse", "click a row", 0},
    {0, HR_INFO, "", "", 0},
    {0, HR_HEADING, "PROGRAM", "", 0},
    {0, HR_KEYS, "F1", "this help", IDS_HELP},
    {0, HR_KEYS, "Esc", "quit", IDS_ESC},
    {1, HR_HEADING, "VALUES", "", 0},
    {1, HR_KEYS, "Tab", "Volume / Position", IDS_TAB},
    {1, HR_KEYS, "Shift+Tab", "Volume / Position", IDS_BTAB},
    {1, HR_KEYS, "Left Right", "less / more", IDS_LEFTRIGHT},
    {1, HR_INFO, "Mouse", "click or drag a bar", 0},
    {1, HR_INFO, "", "click L, C or R", 0}
};

static const HelpRow HELP_HELP[] = {
    {0, HR_KEYS, "F1", "close", IDS_HELP},
    {0, HR_KEYS, "Esc", "close", IDS_ESC}
};

const HelpRow *key_help(int ctx, int *count)
{
    if (ctx == K_OVERVIEW) {
        *count = sizeof HELP_OVERVIEW / sizeof HELP_OVERVIEW[0];
        return HELP_OVERVIEW;
    }
    if (ctx == K_HELP) {
        *count = sizeof HELP_HELP / sizeof HELP_HELP[0];
        return HELP_HELP;
    }
    *count = 0;
    return NULL;
}

unsigned key_mods(void)
{
    unsigned mods = 0;

    if (kbd_down(SCAN_LSHIFT) || kbd_down(SCAN_RSHIFT)) mods |= MOD_SHIFT;
    if (kbd_down(SCAN_CTRL) || kbd_down(SCAN_CTRL | KBD_EXT)) mods |= MOD_CTRL;
    if (kbd_down(SCAN_ALT) || kbd_down(SCAN_ALT | KBD_EXT)) mods |= MOD_ALT;
    return mods;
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
