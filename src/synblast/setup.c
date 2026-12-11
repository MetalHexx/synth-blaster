/* SPDX-License-Identifier: MIT */
#include <stddef.h>
#include <string.h>
#include "version.h"
#include "../common/clock.h"
#include "../common/isr.h"
#include "input.h"
#include "kbd.h"
#include "keys.h"
#include "mouse.h"
#include "setup.h"
#include "video.h"

#define SCAN_C 0x2E
#define SCAN_BREAK 0x46   /* with E0: Ctrl+Break */

#define LISTEN_TURN_TICKS 9   /* the DSP's turn in MIDI mode, and out of it (about half a second) */
#define HEARD_TICKS 9         /* how long the row of the input a note chose shows it */
#define READ_MAX 64           /* bytes taken from one input in one pass */
#define NOTHING (-3)          /* a pass chose nothing */

/* Finds a note-on in one input's byte stream. */
typedef struct {
    unsigned char status;     /* the running status, 0 for none */
    int count;                /* data bytes of the message in progress, 0 or 1 */
} detector_t;

static detector_t mpu_note;
static detector_t dsp_note;
static unsigned mpu_port;
static unsigned sb_base;
static int mpu_on;            /* mpu_start answered: the MPU-401 stays in UART mode until setup_close */
static int dsp_on;            /* dsp_open answered: the DSP is out of reset until setup_close */
static int in_midi;           /* the DSP is in MIDI read mode now */
static int turns;             /* both inputs answer: the DSP takes turns */
static unsigned long turn_at;
static int installed;
static int pointer_was_shown;

/* Hides the pointer for a row's writes and puts it back after them, only if it was showing. */
static void pointer_hide(void)
{
    pointer_was_shown = mouse_visible();
    if (pointer_was_shown) mouse_hide();
}

static void pointer_show(void)
{
    if (pointer_was_shown) mouse_show();
    pointer_was_shown = 0;
}

/* Takes one byte. Returns 1 when it completes a note-on with a velocity above 0. Real-time bytes (F8h-FFh) are ignored and
   break nothing; F0h-F7h clear the running status. */
static int detect(detector_t *d, unsigned char byte)
{
    if (byte >= 0xF8) return 0;
    if (byte >= 0x80) {
        d->status = byte >= 0xF0 ? 0 : byte;
        d->count = 0;
        return 0;
    }
    if ((d->status & 0xF0) != 0x90) return 0;
    if (d->count++ == 0) return 0;
    d->count = 0;
    return byte > 0;
}

static void midi_start(void)
{
    if (sb_midi_start(sb_base) == NULL) {
        in_midi = 1;
        memset(&dsp_note, 0, sizeof dsp_note);
    }
}

static void midi_stop(void)
{
    sb_midi_stop(sb_base);
    in_midi = 0;
}

/* Ctrl+C is the C key made while Ctrl was down, and Ctrl+Break the E0-prefixed Break key. */
static int emergency(unsigned event)
{
    if (event == SCAN_BREAK + KBD_EXT) return 1;
    return event == SCAN_C && (key_mods() & MOD_CTRL);
}

static void move_focus(setup_state_t *st, int dir)
{
    int to = st->focus + dir;

    if (to >= 0 && to < SETUP_INPUTS && st->state[to] == SETUP_OK) st->focus = to;
}

/* Takes every queued key. Returns SETUP_QUIT, the focused input when Enter took it, or NOTHING. */
static int take_keys(setup_state_t *st)
{
    unsigned event;
    int id;

    while (kbd_next(&event)) {
        if (emergency(event)) return SETUP_QUIT;
        id = key_lookup(K_SETUP, event, key_mods());
        if (id == KID_ESC) return SETUP_QUIT;
        if (id == KID_PICK) return st->focus;
        if (id == KID_UP) move_focus(st, -1);
        else if (id == KID_DOWN) move_focus(st, 1);
    }
    return NOTHING;
}

/* Reads the mouse once. Returns the available input whose row a press landed on, or NOTHING. */
static int take_mouse(const setup_state_t *st, int *was_down)
{
    int x;
    int y;
    int down = mouse_read(&x, &y) & 1;
    int row = down && !*was_down ? setup_hit(x, y) : -1;

    *was_down = down;
    return row >= 0 && st->state[row] == SETUP_OK ? row : NOTHING;
}

/* Reads what each input holds. Returns the input a note chose, or NOTHING. */
static int hear(void)
{
    int i;
    int byte;

    if (mpu_on) {
        for (i = 0; i < READ_MAX && (byte = mpu_read(mpu_port)) >= 0; i++) {
            if (detect(&mpu_note, (unsigned char)byte)) return INPUT_MPU;
        }
    }
    if (in_midi) {
        for (i = 0; i < READ_MAX && (byte = sb_midi_read(sb_base)) >= 0; i++) {
            if (detect(&dsp_note, (unsigned char)byte)) return INPUT_SB;
        }
    }
    return NOTHING;
}

/* One pass: keys, Ctrl+Break, the mouse, the inputs, then the DSP's turn. Returns SETUP_QUIT, the input chosen (with *by
   how), or NOTHING. */
static int pass(setup_state_t *st, int *by, int *was_down)
{
    int pick = take_keys(st);

    if (pick != NOTHING) {
        *by = SETUP_BY_KEY;
        return pick;
    }
    if (isr_break_seen()) return SETUP_QUIT;
    if (st->mouse) {
        pick = take_mouse(st, was_down);
        if (pick != NOTHING) {
            *by = SETUP_BY_MOUSE;
            return pick;
        }
    }
    pick = hear();
    if (pick != NOTHING) {
        *by = SETUP_BY_NOTE;
        return pick;
    }
    if (turns && clock_elapsed(turn_at, LISTEN_TURN_TICKS)) {
        if (in_midi) midi_stop();
        else midi_start();
        turn_at = clock_now();
    }
    return NOTHING;
}

void setup_close(void)
{
    if (mpu_on) {
        mpu_stop(mpu_port);
        mpu_on = 0;
    }
    if (dsp_on) {
        sb_midi_stop(sb_base);
        dsp_on = 0;
        in_midi = 0;
    }
    if (installed) {
        isr_remove();
        installed = 0;
    }
}

int setup_run(const blaster_t *card, int mouse, int check, int *by, void (*listening)(const setup_state_t *st))
{
    setup_state_t st;
    setup_state_t shown;
    unsigned major;
    unsigned minor;
    unsigned long heard_at;
    int pick;
    int was_down = 0;
    int x;
    int y;

    memset(&st, 0, sizeof st);
    st.version = SYNBLAST_VERSION;
    st.port[0] = card->port;
    st.port[1] = card->base;
    st.heard = -1;
    st.mouse = mouse;
    st.check = check;
    mpu_port = card->port;
    sb_base = card->base;
    *by = SETUP_BY_KEY;

    isr_install(INPUT_SB, card->base, card->irq);
    installed = 1;
    if (!card->port) st.state[0] = SETUP_NO_PORT;
    else if (mpu_start(card->port) == NULL) mpu_on = 1;
    else st.state[0] = SETUP_SILENT;
    if (dsp_open(card->base, &major, &minor) == NULL) dsp_on = 1;
    else st.state[1] = SETUP_SILENT;
    if (!mpu_on && !dsp_on) {
        setup_close();
        return SETUP_NONE;
    }
    st.focus = mpu_on ? INPUT_MPU : INPUT_SB;

    memset(&mpu_note, 0, sizeof mpu_note);
    turns = mpu_on && dsp_on;
    if (dsp_on) midi_start();
    turn_at = clock_now();
    if (mouse) {
        was_down = mouse_read(&x, &y) & 1;
        video_set_pointer_hide(pointer_hide, pointer_show);
        mouse_show();
    }
    setup_draw(&st, NULL, NULL);
    video_flush(NULL);
    shown = st;
    if (listening) listening(&st);

    while ((pick = pass(&st, by, &was_down)) == NOTHING) {
        if (st.focus != shown.focus) {
            setup_draw(&st, &shown, NULL);
            video_flush(NULL);
            shown = st;
        }
    }
    if (pick >= 0 && *by == SETUP_BY_NOTE) {
        st.focus = st.heard = pick;
        setup_draw(&st, &shown, NULL);
        video_flush(NULL);
        heard_at = clock_now();
        while (!clock_elapsed(heard_at, HEARD_TICKS)) {
        }
    }
    if (mouse) {
        mouse_hide();
        video_set_pointer_hide(NULL, NULL);
    }
    setup_close();
    return pick;
}
