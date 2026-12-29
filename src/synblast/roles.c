/* SPDX-License-Identifier: MIT */
#include "roles.h"

/* colour, mono. The colour view is the brand's CGA palette on black: light cyan (11) and cyan (3) are the glow, light
   magenta (13) is MIDI and the crossfader's handle, white (15) and light grey (7) are text. Blue (1) is a window
   background and the crossfader's line, never text. The mono column uses black, light grey, dark grey and white, and
   light grey as the background that reverses text. */
static const unsigned char table[R_COUNT][2] = {
    {0, 0},     /* ground */
    {7, 7},     /* text */
    {15, 15},   /* value */
    {8, 8},     /* dim */
    {11, 15},   /* accent */
    {11, 15},   /* lit */
    {3, 7},     /* body */
    {13, 15},   /* midi */
    {7, 7},     /* select */
    {11, 7},    /* focus */
    {0, 0},     /* focusText */
    {1, 0},     /* window */
    {1, 7},     /* fader */
    {13, 15},   /* handle */
    {13, 7}     /* handleBg */
};

static int mono_view;

void role_set_mono(int mono)
{
    mono_view = mono != 0;
}

int role_mono(void)
{
    return mono_view;
}

int role(Role r)
{
    return table[r][mono_view];
}
