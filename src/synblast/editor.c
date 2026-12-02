/* The channel view's editor: logic only, no drawing. The channel view reads the Editor these functions change.
   SPDX-License-Identifier: MIT */
#include <string.h>

#include "editor.h"
#include "engine.h"
#include "kbd.h"
#include "keys.h"

#define FIRST_PARAM_NAV 4   /* the rows before the parameters in the Up/Down order: variant, octave, conn, fb */
#define NAV_ROWS (FIRST_PARAM_NAV + P_COUNT)
#define FB_MAX 7
#define WAVE_MAX 7

const unsigned char P_MAX[P_COUNT] = {15, 15, 15, 15, 63, 3, 15, 7, 1, 1, 1, 1};

static int is_switch(int row)
{
    return row == P_TREM || row == P_VIB || row == P_SUS || row == P_KSR;
}

static int nav_index(int row)
{
    return row >= P_COUNT ? row - P_COUNT : FIRST_PARAM_NAV + row;
}

static int nav_row(int i)
{
    return i < FIRST_PARAM_NAV ? P_COUNT + i : i - FIRST_PARAM_NAV;
}

void editor_open(Editor *e, int part, const sound_t *s)
{
    memset(e, 0, sizeof *e);
    e->part = part;
    e->sound = *s;
    e->fk = P_AR;
    e->lastP = P_AR;
}

void editor_goto(Editor *e, int part, const sound_t *s)
{
    int fk = e->fk;
    int cur = e->cur;

    editor_open(e, part, s);
    e->fk = fk;
    e->cur = cur < s->ops ? cur : s->ops - 1;
    e->lastP = fk < P_COUNT ? fk : P_AR;
}

void editor_focus(Editor *e, int row)
{
    /* Undo hook: undo_break(e->part). */
    e->fk = row;
    if (row < P_COUNT) e->lastP = row;
}

void editor_move(Editor *e, int d)
{
    int i = nav_index(e->fk) + d;

    /* Undo hook: undo_break(e->part). */
    if (i < 0 || i >= NAV_ROWS) return;
    editor_focus(e, nav_row(i));
}

void editor_op(Editor *e, int k)
{
    /* Undo hook: undo_break(e->part). */
    if (k < 0 || k >= e->sound.ops) return;
    e->cur = k;
    if (e->fk >= P_COUNT) editor_focus(e, e->lastP);
}

/* Gives the channel `e->sound` when it is no longer `before`: the sounding notes and the next ones take it at once.
   Returns 1 when it changed. */
static int commit(Editor *e, const sound_t *before, int row, int repeat)
{
    if (memcmp(before, &e->sound, sizeof *before) == 0) return 0;
    /* Undo hook, ahead of the engine call: undo_edit(e->part, before, row << 2 | e->cur, repeat). */
    (void)row;
    (void)repeat;
    engine_set_sound(e->part, &e->sound);
    return 1;
}

int editor_change(Editor *e, int d, int repeat)
{
    sound_t before = e->sound;
    Voice *v = &e->sound.v;
    unsigned char *f;
    int row = e->fk;
    int nv;
    int max;

    if (row == F_VARIANT) {
        sound_set_ops(&e->sound, e->sound.ops == 4 ? 2 : 4);
        if (e->cur >= e->sound.ops) e->cur = e->sound.ops - 1;
        return commit(e, &before, row, repeat);
    }
    if (row == F_OCTAVE) {
        nv = e->sound.octave + d;
        e->sound.octave = (signed char)(nv < OCTAVE_MIN ? OCTAVE_MIN : nv > OCTAVE_MAX ? OCTAVE_MAX : nv);
        return commit(e, &before, row, repeat);
    }

    if (row == F_CONN) {
        f = &v->conn;
        max = e->sound.ops == 4 ? 3 : 1;
    } else if (row == F_FB) {
        f = &v->fb;
        max = FB_MAX;
    } else {
        f = &v->op[e->cur].v[row];
        max = row == P_WAVE ? WAVE_MAX : P_MAX[row];
    }

    if (is_switch(row)) {
        nv = d > 0 ? 1 : 0;
    } else if (row == F_CONN) {
        nv = (*f + d + max + 1) % (max + 1);
    } else {
        nv = *f + d;
        if (d > 0 && nv > max) nv = *f > max ? *f : max;
        if (nv < 0) nv = 0;
    }
    *f = (unsigned char)nv;
    return commit(e, &before, row, repeat);
}

int editor_bar(Editor *e, int k, int key, int bx, int bw, int x, int repeat)
{
    sound_t before = e->sound;
    unsigned char *f;
    int max;
    int at = x < bx ? 0 : x >= bx + bw ? bw - 1 : x - bx;
    int span = bw > 1 ? bw - 1 : 1;

    if (e->fk != key || (key != F_FB && e->cur != k)) {
        if (key != F_FB) e->cur = k;
        editor_focus(e, key);
    }
    if (key == F_FB) {
        f = &e->sound.v.fb;
        max = FB_MAX;
    } else {
        f = &e->sound.v.op[k].v[key];
        max = P_MAX[key];
    }
    *f = (unsigned char)((2L * at * max + span) / (2L * span));
    return commit(e, &before, key, repeat);
}

/* Ctrl+Up and Ctrl+Down: the sound's own octave by one, as an edit like the Octave row's Left and Right. */
static void octave_step(Editor *e, int d, int repeat)
{
    sound_t before = e->sound;
    int nv = e->sound.octave + d;

    e->sound.octave = (signed char)(nv < OCTAVE_MIN ? OCTAVE_MIN : nv > OCTAVE_MAX ? OCTAVE_MAX : nv);
    commit(e, &before, F_OCTAVE, repeat);
}

/* A key while the help is open: F1 or Esc closes it, Left and Right flip the page. */
static void help_key(Editor *e, int id)
{
    switch (id) {
    case KID_HELP: case KID_ESC: e->help = 0; break;
    case KID_LEFT: case KID_RIGHT: e->help = 3 - e->help; break;
    default: break;
    }
}

int editor_event(Editor *e, unsigned event)
{
    int repeat;
    int id;
    int ops = e->sound.ops;

    if (event & KBD_BREAK) {
        if ((event & ~KBD_BREAK) == e->last_make) e->last_make = 0;
        return EA_NONE;
    }
    repeat = event == e->last_make;
    e->last_make = event;

    id = key_lookup(e->help ? K_HELP : K_CHANNEL, event, key_mods());
    if (e->help) {
        help_key(e, id);
        return EA_NONE;
    }
    switch (id) {
    case KID_UP: editor_move(e, -1); break;
    case KID_DOWN: editor_move(e, 1); break;
    case KID_LEFT: editor_change(e, -1, repeat); break;
    case KID_RIGHT: editor_change(e, 1, repeat); break;
    case KID_OP1: case KID_OP2: case KID_OP3: case KID_OP4: editor_op(e, id - KID_OP1); break;
    case KID_TAB: editor_op(e, (e->cur + 1) % ops); break;
    case KID_BTAB: editor_op(e, (e->cur + ops - 1) % ops); break;
    case KID_CH_PREV: return EA_PREV;
    case KID_CH_NEXT: return EA_NEXT;
    case KID_OCT_UP: octave_step(e, 1, repeat); break;
    case KID_OCT_DOWN: octave_step(e, -1, repeat); break;
    case KID_HELP: editor_help(e, 1); break;
    case KID_VIEW: case KID_ESC: return EA_OVERVIEW;
    default: break;
    }
    return EA_NONE;
}

/* A second click on the focused Octave or Waveform: the next value, wrapping to the first after the top. */
static void click_step(Editor *e)
{
    sound_t before = e->sound;
    int row = e->fk;

    if (row == F_OCTAVE) {
        e->sound.octave = (signed char)(e->sound.octave >= OCTAVE_MAX ? OCTAVE_MIN : e->sound.octave + 1);
    } else {
        unsigned char *f = &e->sound.v.op[e->cur].v[P_WAVE];

        *f = (unsigned char)(*f >= WAVE_MAX ? 0 : *f + 1);
    }
    commit(e, &before, row, 0);
}

int editor_press(Editor *e, const SynthHit *h, int x)
{
    switch (h->kind) {
    case SH_PREV: return EA_PREV;
    case SH_NEXT: return EA_NEXT;
    case SH_HELP: editor_help(e, 1); break;
    case SH_VARIANT:
        if (e->fk == F_VARIANT) editor_change(e, 1, 0);
        editor_focus(e, F_VARIANT);
        break;
    case SH_OCTAVE: {
        int was = e->fk == F_OCTAVE;

        editor_focus(e, F_OCTAVE);
        if (was) click_step(e);
        break;
    }
    case SH_CONN:
        editor_focus(e, F_CONN);
        break;
    case SH_CONN_CYCLE:
        editor_focus(e, F_CONN);
        editor_change(e, 1, 0);
        break;
    case SH_FB: editor_focus(e, F_FB); break;
    case SH_ROW: editor_focus(e, h->key); break;
    case SH_CELL: {
        int was = e->fk == h->key && e->cur == h->k;

        e->cur = h->k;
        editor_focus(e, h->key);
        if (was && is_switch(h->key)) editor_change(e, e->sound.v.op[h->k].v[h->key] ? -1 : 1, 0);
        else if (was && h->key == P_WAVE) click_step(e);
        break;
    }
    case SH_BAR: editor_bar(e, h->k, h->key, h->bx, h->bw, x, 0); break;
    case SH_OPHEAD: editor_op(e, h->k); break;
    default: break;
    }
    return EA_NONE;
}

void editor_help(Editor *e, int page)
{
    e->help = page;
}
