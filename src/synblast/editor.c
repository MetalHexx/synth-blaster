/* The channel view's editor: logic only, no drawing. The channel view reads the Editor these functions change.
   SPDX-License-Identifier: MIT */
#include <string.h>

#include "editor.h"
#include "dice.h"
#include "engine.h"
#include "kbd.h"
#include "keys.h"
#include "undo.h"

#define FIRST_PARAM_NAV 4   /* the rows before the parameters in the Up/Down order: variant, octave, conn, fb */
#define NAV_ROWS (FIRST_PARAM_NAV + P_COUNT)
#define FB_MAX 7
#define WAVE_MAX 7

#define PIANO_NOTE_LOW 48    /* piano key 0 is C3, MIDI note 48 */
#define PIANO_VELOCITY 100
#define DEFAULT_KEY 12       /* C4: what Random and Mutate play until a piano key has been struck */
#define DICE_WAVMAX 7        /* the OPL3's 8 waveforms */
#define FKEY_RANDOM 1        /* F12 and F11 in dice_keys */
#define FKEY_MUTATE 2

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

void editor_open(Editor *e, int part, const program_t *p)
{
    memset(e, 0, sizeof *e);
    e->part = part;
    e->prog = *p;
    e->fk = P_AR;
    e->lastP = P_AR;
}

void editor_goto(Editor *e, int part, const program_t *p)
{
    int fk = e->fk;
    int cur = e->cur;

    editor_open(e, part, p);
    e->fk = fk;
    e->cur = cur < p->layer[0].ops ? cur : p->layer[0].ops - 1;
    e->lastP = fk < P_COUNT ? fk : P_AR;
}

void editor_focus(Editor *e, int row)
{
    undo_break(e->part);
    e->fk = row;
    if (row < P_COUNT) e->lastP = row;
}

void editor_move(Editor *e, int d)
{
    int i = nav_index(e->fk) + d;

    if (i < 0 || i >= NAV_ROWS) return;
    editor_focus(e, nav_row(i));
}

void editor_op(Editor *e, int k)
{
    undo_break(e->part);
    if (k < 0 || k >= e->prog.layer[0].ops) return;
    e->cur = k;
    if (e->fk >= P_COUNT) editor_focus(e, e->lastP);
}

/* Gives the channel `e->prog` when it is no longer `before`, recording `before` as an undo step first (a held key or a
   drag on one cell of one row and operator is one step): the sounding notes and the next ones take it at once. Returns 1
   when it changed. */
static int commit(Editor *e, const program_t *before, int row, int repeat)
{
    if (memcmp(before, &e->prog, sizeof *before) == 0) return 0;
    undo_edit(e->part, before, (unsigned)(row << 2 | e->cur), repeat);
    engine_set_program(e->part, &e->prog);
    return 1;
}

int editor_change(Editor *e, int d, int repeat)
{
    program_t before = e->prog;
    Layer *l = &e->prog.layer[0];
    Voice *v = &l->v;
    unsigned char *f;
    int row = e->fk;
    int nv;
    int max;

    if (row == F_VARIANT) {
        layer_set_ops(l, l->ops == 4 ? 2 : 4);
        if (e->cur >= l->ops) e->cur = l->ops - 1;
        return commit(e, &before, row, repeat);
    }
    if (row == F_OCTAVE) {
        nv = e->prog.octave + d;
        e->prog.octave = (signed char)(nv < OCTAVE_MIN ? OCTAVE_MIN : nv > OCTAVE_MAX ? OCTAVE_MAX : nv);
        return commit(e, &before, row, repeat);
    }

    if (row == F_CONN) {
        f = &v->conn;
        max = l->ops == 4 ? 3 : 1;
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
    program_t before = e->prog;
    Voice *v = &e->prog.layer[0].v;
    unsigned char *f;
    int max;
    int at = x < bx ? 0 : x >= bx + bw ? bw - 1 : x - bx;
    int span = bw > 1 ? bw - 1 : 1;

    if (e->fk != key || (key != F_FB && e->cur != k)) {
        if (key != F_FB) e->cur = k;
        editor_focus(e, key);
    }
    if (key == F_FB) {
        f = &v->fb;
        max = FB_MAX;
    } else {
        f = &v->op[k].v[key];
        max = P_MAX[key];
    }
    *f = (unsigned char)((2L * at * max + span) / (2L * span));
    return commit(e, &before, key, repeat);
}

/* Ctrl+Up and Ctrl+Down: the sound's own octave by one, as an edit like the Octave row's Left and Right. */
static void octave_step(Editor *e, int d, int repeat)
{
    program_t before = e->prog;
    int nv = e->prog.octave + d;

    e->prog.octave = (signed char)(nv < OCTAVE_MIN ? OCTAVE_MIN : nv > OCTAVE_MAX ? OCTAVE_MAX : nv);
    commit(e, &before, F_OCTAVE, repeat);
}

/* ---- The piano ---- */

static unsigned long held;      /* bit k: piano key k is down */
static int held_part;           /* the channel the held keys started on: every note-off goes there */
static int last_key = DEFAULT_KEY;   /* the piano key last struck, 0 to 28: what Random and Mutate play */
static int audition;            /* the piano key plus 1 that Random or Mutate holds until their keys are up, 0 for none */
static int dice_keys;           /* F12 (FKEY_RANDOM) and F11 (FKEY_MUTATE) down, as the event stream said */
static unsigned piano_last;     /* the last make event with no break since: a repeat of it is typematic */

static void note(int on, int part, int key)
{
    parse_msg_t m;

    m.kind = PARSE_CHANNEL;
    m.status = (unsigned char)((on ? 0x90 : 0x80) | part);
    m.d0 = (unsigned char)(PIANO_NOTE_LOW + key);
    m.d1 = on ? PIANO_VELOCITY : 0;
    engine_message(&m);
}

unsigned long piano_held(void)
{
    return held;
}

void piano_down(int part, int key)
{
    if (key < 0 || key >= KEY_PIANO_KEYS || (held >> key & 1)) return;
    last_key = key;
    held |= 1UL << key;
    held_part = part;
    note(1, part, key);
}

void piano_up(int key)
{
    if (key < 0 || key >= KEY_PIANO_KEYS || !(held >> key & 1)) return;
    if (audition == key + 1) audition = 0;
    held &= ~(1UL << key);
    note(0, held_part, key);
}

void piano_release(void)
{
    int key;

    for (key = 0; key < KEY_PIANO_KEYS; key++) piano_up(key);
}

/* Which of Random's and Mutate's keys an event is, whatever modifiers are held: FKEY_RANDOM, FKEY_MUTATE or 0. */
static int dice_key(unsigned event)
{
    int id = (event & KBD_EXT) ? 0 : key_lookup(K_CHANNEL, event & ~KBD_BREAK, 0);

    return id == KID_RANDOM ? FKEY_RANDOM : id == KID_MUTATE ? FKEY_MUTATE : 0;
}

/* Releases the note Random or Mutate started, if it is still held. */
static void audition_end(void)
{
    int key = audition - 1;

    audition = 0;
    piano_up(key);
}

int piano_event(int part, int playing, unsigned event)
{
    int key = key_piano(event);
    int dice = dice_key(event);
    int repeat;

    if (event & KBD_BREAK) {
        if ((event & ~KBD_BREAK) == piano_last) piano_last = 0;
        piano_up(key);
        if (dice != 0) {
            dice_keys &= ~dice;
            if (dice_keys == 0) audition_end();
        }
        return 0;
    }
    repeat = event == piano_last;
    piano_last = event;
    dice_keys |= dice;
    if (key < 0 || !playing || (key_mods() & (MOD_CTRL | MOD_ALT))) return 0;
    if (!repeat) piano_down(part, key);
    return 1;
}

/* ---- Messages and history ---- */

static void editor_msg(Editor *e, const char *text)
{
    strncpy(e->msg, text, sizeof e->msg - 1);
    e->msg[sizeof e->msg - 1] = '\0';
}

/* Ctrl+Z and Ctrl+Y: swaps the working program with the channel's previous or next snapshot, and the chip follows. */
static void history_step(Editor *e, int redo)
{
    if (!undo_ready()) {
        editor_msg(e, "Undo is unavailable: not enough memory");
    } else if (redo ? undo_redo(e->part, &e->prog) : undo_undo(e->part, &e->prog)) {
        if (e->cur >= e->prog.layer[0].ops) e->cur = e->prog.layer[0].ops - 1;
        engine_set_program(e->part, &e->prog);
        editor_msg(e, redo ? "Redo" : "Undo");
    } else {
        editor_msg(e, redo ? "Nothing to redo" : "Nothing to undo");
    }
}

void editor_undo(Editor *e)
{
    history_step(e, 0);
}

void editor_redo(Editor *e)
{
    history_step(e, 1);
}

int editor_dice(Editor *e, int mutate)
{
    program_t before = e->prog;
    Layer *l = &e->prog.layer[0];
    int key = last_key;
    int changed;

    undo_break(e->part);
    if (mutate) dice_mutate(&l->v, l->ops, DICE_WAVMAX);
    else dice_roll(&l->v, l->ops, DICE_WAVMAX);
    changed = commit(e, &before, e->fk, 0);
    undo_break(e->part);
    if (undo_ready()) editor_msg(e, mutate ? "Mutated. Ctrl+Z to go back" : "Random. Ctrl+Z to go back");
    else editor_msg(e, mutate ? "Mutated" : "Random");
    if (held >> key & 1) {
        note(0, held_part, key);
        note(1, held_part, key);
    } else {
        piano_down(e->part, key);
        audition = key + 1;
    }
    return changed;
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
    int ops = e->prog.layer[0].ops;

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
    if ((id == KID_RANDOM || id == KID_MUTATE) && repeat) return EA_NONE;
    e->msg[0] = '\0';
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
    case KID_UNDO: editor_undo(e); break;
    case KID_REDO: editor_redo(e); break;
    case KID_RANDOM: editor_dice(e, 0); break;
    case KID_MUTATE: editor_dice(e, 1); break;
    case KID_HELP: editor_help(e, 1); break;
    case KID_VIEW: case KID_ESC: return EA_OVERVIEW;
    default: break;
    }
    return EA_NONE;
}

/* A second click on the focused Octave or Waveform: the next value, wrapping to the first after the top. */
static void click_step(Editor *e)
{
    program_t before = e->prog;
    int row = e->fk;

    if (row == F_OCTAVE) {
        e->prog.octave = (signed char)(e->prog.octave >= OCTAVE_MAX ? OCTAVE_MIN : e->prog.octave + 1);
    } else {
        unsigned char *f = &e->prog.layer[0].v.op[e->cur].v[P_WAVE];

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
        if (was && is_switch(h->key)) editor_change(e, e->prog.layer[0].v.op[h->k].v[h->key] ? -1 : 1, 0);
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
    if (page != 0) piano_release();
    e->help = page;
}
