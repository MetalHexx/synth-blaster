/* SPDX-License-Identifier: MIT */
#include <stddef.h>
#include <string.h>
#include "roles.h"
#include "screens.h"

#define SAMPLE_VERSION "X.Y.Z"
#define SAMPLE_PORT 0x330
#define SAMPLE_VOICES 11
#define SAMPLE_SELECTED 2

/* The overview's channels. Some sound (lit activity, voices), channels 4 and 9 are four-op, the volumes run from 0 to
   127 with every partial tip cell but one, all three positions appear, and the voices add up to SAMPLE_VOICES. */
static const struct {
    const char *name;
    unsigned char vol, pan, voices, four;
} chans[OVW_CHANNELS] = {
    {"Grand Piano", 100, 'C', 3, 0}, {"Electric Piano", 86, 'L', 0, 0}, {"Organ", 127, 'R', 1, 0},
    {"Strings", 64, 'C', 2, 1},      {"Brass", 45, 'L', 0, 0},          {"Flute", 33, 'R', 1, 0},
    {"Synth Lead", 0, 'C', 0, 0},    {"Warm Pad", 21, 'L', 0, 0},       {"Choir", 90, 'C', 2, 1},
    {"Drums", 77, 'C', 0, 0},        {"Bass", 110, 'R', 2, 0},          {"Harp", 12, 'L', 0, 0},
    {"Clavinet", 54, 'C', 0, 0},     {"Marimba", 3, 'R', 0, 0},         {"Bells", 70, 'L', 0, 0},
    {"Sweep", 120, 'C', 0, 0}
};

static const char *const screens[] = {"overview", "overview-help"};

/* The overview as `ovw_draw` takes it: channel 3 selected with Volume focused, 11 of 18 voices in use. */
static void sample_state(ovw_state_t *st)
{
    int i;

    memset(st, 0, sizeof *st);
    st->version = SAMPLE_VERSION;
    st->port = SAMPLE_PORT;
    st->voices = SAMPLE_VOICES;
    st->selected = SAMPLE_SELECTED;
    for (i = 0; i < OVW_CHANNELS; i++) {
        ovw_chan_t *c = &st->chan[i];

        c->vol = chans[i].vol;
        c->pan = chans[i].pan;
        c->voices = chans[i].voices;
        c->active = chans[i].voices > 0;
        c->four = chans[i].four;
        strcpy(c->name, chans[i].name);
    }
}

int sample_known(const char *screen)
{
    int i;

    for (i = 0; i < (int)(sizeof screens / sizeof screens[0]); i++) {
        if (stricmp(screen, screens[i]) == 0) return 1;
    }
    return 0;
}

int sample_draw(const char *screen)
{
    ovw_state_t st;
    const HelpRow *rows;
    int count;

    if (!sample_known(screen)) return 0;
    sample_state(&st);
    ovw_draw(&st, NULL, NULL);
    if (stricmp(screen, "overview-help") == 0) {
        rows = key_help(K_OVERVIEW, &count);
        help_draw(OVW_HELP_TITLE, rows, count, NULL);
    }
    return 1;
}
