/* SPDX-License-Identifier: MIT */
#include <stddef.h>
#include <string.h>
#include "engine.h"
#include "input.h"
#include "roles.h"
#include "screens.h"

#define SAMPLE_VERSION "X.Y.Z"
#define SAMPLE_SB_PORT 0x220
#define SAMPLE_MPU_PORT 0x330
#define SAMPLE_VOICES 13
#define SAMPLE_SELECTED 2
#define SAMPLE_DRUM_PART 9   /* channel 10, which plays a kit */
#define SAMPLE_DRUM_NAMES "Bass Drum 1  Snare 1"   /* the drums on the piano's first and third keys, 36 and 38 */
#define SAMPLE_SNARE_KEY 38
#define KEY(k) (1UL << (k))

/* The overview's channels. Channel 10 plays a kit, named here by F1's. Some sound (lit activity, voices), channels 4 and 9 are four-op, the volumes run from 0 to
   127 with every partial tip cell but one, all three positions appear, and the voices add up to SAMPLE_VOICES. Two
   programs are layered, each sounding one note: channel 1's has a four-op and a two-op layer (3 voices) and channel
   11's two two-op layers (2 voices); both have a muted layer. The programs come from the three factory banks, with
   numbers of one, two and three digits (shown from 1), and channel 3's is edited. The selected channel's sound has
   octave 0, with the piano's C4 and G4 held. */
static const struct {
    const char *name;
    unsigned char vol, pan, voices, four, layered;
    unsigned char bank, number, edited;
} chans[OVW_CHANNELS] = {
    {"Grand Piano", 100, 'C', 3, 1, 1, 0, 0, 0},   {"Electric Piano", 86, 'L', 0, 0, 0, 1, 4, 0},
    {"Organ", 127, 'R', 1, 0, 0, 0, 16, 1},        {"Strings", 64, 'C', 2, 1, 0, 2, 48, 0},
    {"Brass", 45, 'L', 0, 0, 0, 1, 61, 0},         {"Flute", 33, 'R', 1, 0, 0, 0, 73, 0},
    {"Synth Lead", 0, 'C', 0, 0, 0, 1, 80, 0},     {"Warm Pad", 21, 'L', 0, 0, 0, 1, 89, 0},
    {"Choir", 90, 'C', 2, 1, 0, 2, 52, 0},         {"DMXOPL3 Kit", 100, 'C', 2, 0, 0, 0, 0, 0},
    {"Bass", 110, 'R', 2, 0, 1, 1, 33, 0},         {"Harp", 12, 'L', 0, 0, 0, 0, 46, 0},
    {"Clavinet", 54, 'C', 0, 0, 0, 0, 7, 0},       {"Marimba", 3, 'R', 0, 0, 0, 1, 12, 0},
    {"Bells", 70, 'L', 0, 0, 0, 2, 14, 0},         {"Sweep", 120, 'C', 0, 0, 0, 0, 95, 0}
};

/* The channel view's programs, written out so that a change to the banks moves no reference. Operator values run
   AR DR SL RR OL KSL MULT WAVE TREM VIB SUS KSR. The one-layer four-op program is an edited FM-AM voice whose operator 2,
   the one in focus, is a carrier with a half multiplier; the others have x12 and x10, every KSL and both states of each
   switch. The layered program's operators in focus have the waveform whose name covers its trough (Even-sine, layer 1
   operator 1) and the longest name (Derived-square, layer 2 operator 2). */
#define SAMPLE_FOUR_PART 2
#define SAMPLE_LAYERED_PART 8
#define SAMPLE_TWO_PART 11

static const program_t four_op = {"Warm Strings", -1, 0, 1, CURVE_FULL, 0, {{4, 0, 0, {2, 3, {
    {{7, 2, 13, 4, 45, 0, 1, 0, 0, 1, 1, 0}},
    {{11, 5, 9, 6, 28, 2, 0, 5, 0, 1, 0, 1}},
    {{8, 3, 12, 5, 30, 1, 13, 7, 1, 0, 1, 0}},
    {{15, 8, 14, 12, 58, 3, 11, 3, 1, 0, 0, 1}}}}}}};

static const program_t two_op = {"Bell", 1, 0, 1, CURVE_FULL, 0, {{2, 0, 0, {1, 5, {
    {{15, 4, 5, 8, 53, 1, 6, 3, 0, 0, 0, 0}},
    {{13, 2, 11, 5, 51, 2, 1, 6, 1, 0, 0, 1}}}}}}};

static const program_t layered = {"Glass Choir", 0, 0, 2, CURVE_FULL, 0, {{4, 0, 0, {1, 5, {
    {{9, 4, 11, 5, 40, 0, 2, 4, 0, 1, 1, 0}},
    {{6, 2, 13, 4, 52, 0, 1, 0, 0, 1, 1, 0}},
    {{7, 3, 12, 5, 33, 1, 3, 1, 1, 0, 1, 0}},
    {{5, 2, 14, 4, 57, 0, 1, 2, 0, 0, 1, 1}}}}},
    {2, -12, 7, {0, 4, {
    {{12, 6, 7, 6, 36, 0, 4, 6, 0, 0, 0, 0}},
    {{4, 3, 12, 3, 50, 0, 1, 7, 0, 1, 1, 0}}}}}}};

/* A drum of two layers: a snare, its own note D2. */
static const program_t snare = {"Snare 1", 0, 38, 2, CURVE_GENTLE, 6, {{2, 0, 0, {0, 7, {
    {{15, 12, 15, 5, 63, 0, 0, 2, 0, 0, 0, 0}},
    {{15, 10, 14, 7, 63, 0, 0, 0, 0, 0, 0, 0}}}}},
    {2, 3, 12, {1, 0, {
    {{15, 8, 11, 9, 48, 0, 2, 6, 0, 0, 0, 0}},
    {{15, 9, 13, 8, 55, 1, 1, 0, 0, 0, 0, 0}}}}}}};

static const char *const screens[] = {"overview", "overview-help", "quit-prompt", "channel-4op", "channel-2op",
                                        "channel-layer1", "channel-layer2", "channel-fader", "channel-help",
                                        "channel-help-2", "setup", "setup-heard", "sound-list", "sound-list-channel",
                                        "overview-drums", "kit-list", "channel-drum"};

/* The overview as `ovw_draw` takes it: Sound Blaster MIDI, with the passed-over notice, channel 3 selected with Program
   focused, 11 of 18 voices in use. */
static void sample_state(ovw_state_t *st)
{
    int i;

    memset(st, 0, sizeof *st);
    st->version = SAMPLE_VERSION;
    st->route = INPUT_SB;
    st->port = SAMPLE_SB_PORT;
    st->notice = OVW_NOTICE_PASSED;
    st->voices = SAMPLE_VOICES;
    st->selected = SAMPLE_SELECTED;
    st->focus = OVW_FOCUS_PROGRAM;
    st->piano = KEY(12) | KEY(19);
    for (i = 0; i < OVW_CHANNELS; i++) {
        ovw_chan_t *c = &st->chan[i];

        c->vol = chans[i].vol;
        c->pan = chans[i].pan;
        c->voices = chans[i].voices;
        c->active = chans[i].voices > 0;
        c->drums = i == SAMPLE_DRUM_PART;
        c->four = chans[i].four;
        c->layered = chans[i].layered;
        c->muted = i == 0 || i == 10;
        c->bank = chans[i].bank;
        c->number = chans[i].number;
        c->edited = chans[i].edited;
        strcpy(c->name, chans[i].name);
    }
}

/* The same overview with channel 10 selected, the piano's first and third keys held on it. */
static void sample_drums(ovw_state_t *st)
{
    st->selected = SAMPLE_DRUM_PART;
    st->piano = KEY(0) | KEY(2);
    strcpy(st->drum_names, SAMPLE_DRUM_NAMES);
}

int sample_known(const char *screen)
{
    int i;

    for (i = 0; i < (int)(sizeof screens / sizeof screens[0]); i++) {
        if (stricmp(screen, screens[i]) == 0) return 1;
    }
    return 0;
}

/* Where the channel view's program came from, and whether it is edited: the caller's part of an Editor. */
static void sample_slot(Editor *e, int bank, int number, int edited)
{
    e->slot.bank = (unsigned char)bank;
    e->slot.number = (unsigned char)number;
    e->edited = edited;
}

/* The channel view as chan_draw takes it: the layered snare on key 38 of channel 10's kit (F1, edited) with Pitch
   focused and the piano's first and third keys held (channel-drum); the four-op program on channel 3 (F3 49, edited)
   with the focus on operator 2's Attack Rate and the piano's C4 and G4 held; the two-op one on channel 12 (F2 15,
   edited) with the focus on Connection and the piano's C, E and G held; the layered one (F1 92) on channel 9, on
   layer 1 with Waveform focused, layer 2 muted and the crossfader one step short of the layer 1 end, which its
   handle must not reach (channel-layer1), on layer 2 with Detune focused and operator 2 selected (channel-layer2),
   or on a muted layer 1 with the crossfader focused one step past the centre, its handle off the middle cell
   (channel-fader); or the four-op one with the help's first or second page over it. */
static void sample_channel(Editor *e, const char *screen)
{
    if (stricmp(screen, "channel-drum") == 0) {
        editor_open(e, SAMPLE_DRUM_PART, &snare);
        e->drums = 1;
        e->key = SAMPLE_SNARE_KEY;
        sample_slot(e, 0, 0, 1);
        editor_focus(e, F_OCTAVE);
        e->piano = KEY(0) | KEY(2);
        strcpy(e->drum_names, SAMPLE_DRUM_NAMES);
        return;
    }
    if (stricmp(screen, "channel-2op") == 0) {
        editor_open(e, SAMPLE_TWO_PART, &two_op);
        sample_slot(e, 1, 14, 1);
        editor_focus(e, F_CONN);
        e->piano = KEY(0) | KEY(4) | KEY(7);
        return;
    }
    if (strnicmp(screen, "channel-layer", 13) == 0) {
        editor_open(e, SAMPLE_LAYERED_PART, &layered);
        sample_slot(e, 0, 91, 0);
        if (stricmp(screen, "channel-layer2") == 0) {
            editor_layer(e, 1);
            editor_op(e, 1);
            editor_focus(e, F_DETUNE);
        } else {
            editor_focus(e, P_WAVE);
            e->mute = 2;
            e->xfade = 1;
        }
        return;
    }
    if (stricmp(screen, "channel-fader") == 0) {
        editor_open(e, SAMPLE_LAYERED_PART, &layered);
        sample_slot(e, 0, 91, 0);
        editor_focus(e, F_XFADE);
        e->mute = 1;
        e->xfade = XFADE_CENTRE + 1;
        return;
    }
    editor_open(e, SAMPLE_FOUR_PART, &four_op);
    sample_slot(e, 2, 48, 1);
    editor_op(e, 1);
    e->piano = KEY(12) | KEY(19);
    if (stricmp(screen, "channel-help") == 0) editor_help(e, 1);
    if (stricmp(screen, "channel-help-2") == 0) editor_help(e, 2);
}

/* The setup screen as `setup_draw` takes it: both inputs available with the MPU-401 focused and nothing heard, or (setup-heard)
   the MPU-401 with no P field and Sound Blaster MIDI focused and heard. */
static void sample_setup(setup_state_t *st, const char *screen)
{
    memset(st, 0, sizeof *st);
    st->version = SAMPLE_VERSION;
    st->port[INPUT_MPU] = SAMPLE_MPU_PORT;
    st->port[INPUT_SB] = SAMPLE_SB_PORT;
    st->heard = -1;
    if (stricmp(screen, "setup-heard") == 0) {
        st->port[INPUT_MPU] = 0;
        st->state[INPUT_MPU] = SETUP_NO_PORT;
        st->focus = INPUT_SB;
        st->heard = INPUT_SB;
    }
}

/* The sound list on channel 3 as list_draw takes it, the piano's C4 and G4 held: over the overview, program 57 of bank F1,
   in the middle of the columns and of the bank; or over the channel view, program 128 of bank F3, the last. */
static void sample_list(list_state_t *st, int channel_view)
{
    memset(st, 0, sizeof *st);
    st->part = SAMPLE_SELECTED;
    st->bank = channel_view ? 2 : 0;
    st->number = channel_view ? 127 : 56;
    st->first = channel_view ? 5 : 1;
    st->piano = KEY(12) | KEY(19);
    st->channel_view = (unsigned char)channel_view;
}

/* The kit list on channel 10 as list_draw takes it, over the overview: bank F1, its kit in slot 1, and the two drums
   held. */
static void sample_kits(list_state_t *st)
{
    memset(st, 0, sizeof *st);
    st->part = SAMPLE_DRUM_PART;
    st->piano = KEY(0) | KEY(2);
    st->drums = 1;
    strcpy(st->drum_names, SAMPLE_DRUM_NAMES);
}

int sample_draw(const char *screen)
{
    ovw_state_t st;
    setup_state_t setup;
    list_state_t list;
    Editor e;
    const HelpRow *rows;
    int count;

    if (!sample_known(screen)) return 0;
    if (stricmp(screen, "sound-list-channel") == 0) {
        sample_channel(&e, "channel-4op");
        chan_draw(&e, NULL, NULL);
        sample_list(&list, 1);
        list_draw(&list, NULL, NULL);
        return 1;
    }
    if (strnicmp(screen, "setup", 5) == 0) {
        sample_setup(&setup, screen);
        setup_draw(&setup, NULL, NULL);
        return 1;
    }
    if (strnicmp(screen, "channel-", 8) == 0) {
        sample_channel(&e, screen);
        chan_draw(&e, NULL, NULL);
        return 1;
    }
    sample_state(&st);
    if (stricmp(screen, "quit-prompt") == 0) st.notice = OVW_NOTICE_UNSAVED;
    if (stricmp(screen, "overview-drums") == 0 || stricmp(screen, "kit-list") == 0) sample_drums(&st);
    ovw_draw(&st, NULL, NULL);
    if (stricmp(screen, "overview-help") == 0) {
        rows = key_help(K_OVERVIEW, &count);
        help_draw(OVW_HELP_TITLE, rows, count, NULL);
    } else if (stricmp(screen, "quit-prompt") == 0) {
        prompt_draw(PROMPT_STAY, NULL);
    } else if (stricmp(screen, "sound-list") == 0) {
        sample_list(&list, 0);
        list_draw(&list, NULL, NULL);
    } else if (stricmp(screen, "kit-list") == 0) {
        sample_kits(&list);
        list_draw(&list, NULL, NULL);
    }
    return 1;
}
