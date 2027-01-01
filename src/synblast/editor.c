/* The channel view's editor: logic only, no drawing. The channel view reads the Editor these functions change.
   SPDX-License-Identifier: MIT */
#include <string.h>

#include "editor.h"
#include "dice.h"
#include "engine.h"
#include "kbd.h"
#include "keys.h"
#include "undo.h"

#define FB_MAX 7
#define WAVE_MAX 7

#define PIANO_NOTE_LOW 48    /* piano key 0 is C3, MIDI note 48 */
#define KICK 36              /* General MIDI's kick: on a drum channel piano key 0, and the drum selected first */
#define PIANO_VELOCITY 100
#define DEFAULT_KEY 12       /* C4: what Random and Mutate play until a piano key has been struck */
#define DICE_WAVMAX 7        /* the OPL3's 8 waveforms */
#define FKEY_RANDOM 1        /* F12 and F11 in dice_keys */
#define FKEY_MUTATE 2
#define BY_BUTTON 0x200u     /* what else than a key's event can end a struck drum: the mouse button, */
#define BY_DICE 0x400u       /* or F11 and F12 both up */

const unsigned char P_MAX[P_COUNT] = {15, 15, 15, 15, 63, 3, 15, 7, 1, 1, 1, 1};

static int is_switch(int row)
{
    return row == P_TREM || row == P_VIB || row == P_SUS || row == P_KSR;
}

/* The rows Up and Down walk, top to bottom. */
static const unsigned char WALK[] = {
    F_XFADE, F_DETUNE, F_INTERVAL, F_VARIANT, F_CONN, F_FB,
    P_AR, P_DR, P_SL, P_RR, P_OL, P_KSL, P_MULT, P_TREM, P_VIB, P_SUS, P_KSR,
    P_WAVE, F_OCTAVE
};
#define WALK_ROWS ((int)sizeof WALK)

/* Whether the view leaves `row` out: Detune and Interval are layer 2's, the crossfader is between two layers. */
static int hidden(const Editor *e, int row)
{
    if (row == F_XFADE) return e->prog.layers < LAYERS;
    return e->layer == 0 && (row == F_DETUNE || row == F_INTERVAL);
}

/* Puts the selection right after anything that can change the program under the editor: a layer it lacks becomes layer 1,
   an operator past the end the last, and a focus on a row the view now leaves out goes to Variant. */
static void settle(Editor *e)
{
    int ops;

    if (e->layer >= e->prog.layers) e->layer = 0;
    ops = e->prog.layer[e->layer].ops;
    if (e->cur >= ops) e->cur = ops - 1;
    if (hidden(e, e->fk)) e->fk = F_VARIANT;
}

void editor_open(Editor *e, int part, const program_t *p)
{
    memset(e, 0, sizeof *e);
    e->part = part;
    e->prog = *p;
    e->fk = P_AR;
    e->lastP = P_AR;
    e->xfade = XFADE_CENTRE;
}

/* ---- The drum of a drum channel ---- */

static unsigned char chosen[PARTS];   /* the drum each channel remembers, 0 until the view first shows one */

static int has_drum(int part, int key)
{
    const kit_t *kit = engine_kit(part);

    return kit != NULL && key >= kit->low && key < kit->low + kit->count;
}

/* The drum the view of drum channel `part` shows on the kit it has now: the one it remembers while the kit has a drum
   there, else the kick, or the kit's first key. */
static int drum_key(int part)
{
    if (chosen[part] != 0 && has_drum(part, chosen[part])) return chosen[part];
    return has_drum(part, KICK) ? KICK : engine_kit(part)->low;
}

/* Loads the drum on `key`, which the kit has, and remembers it. */
static void select_drum(Editor *e, int key)
{
    undo_break(e->part);
    chosen[e->part] = (unsigned char)key;
    e->key = key;
    engine_drum(e->part, key, &e->prog);
    settle(e);
}

static int pitch_of(const program_t *p, int key)
{
    return p->fixed != 0 ? p->fixed : key;
}

void editor_goto(Editor *e, int part)
{
    int layer = e->layer;
    int fk = e->fk;
    int cur = e->cur;

    editor_open(e, part, engine_program(part));
    e->layer = layer;
    e->fk = fk;
    e->cur = cur;
    e->lastP = fk < P_COUNT ? fk : P_AR;
    editor_follow(e);
}

void editor_follow(Editor *e)
{
    engine_part_t cur;

    engine_part_state(e->part, &cur);
    e->drums = cur.drums;
    if (e->drums) {
        select_drum(e, drum_key(e->part));
    } else {
        e->prog = *engine_program(e->part);
        settle(e);
    }
}

void editor_select_drum(Editor *e, int key)
{
    if (e->drums && has_drum(e->part, key)) select_drum(e, key);
}

int editor_pitch(const Editor *e)
{
    return pitch_of(&e->prog, e->key);
}

int editor_drum_pitch(int part)
{
    program_t drum;
    int key = drum_key(part);

    engine_drum(part, key, &drum);
    return pitch_of(&drum, key);
}

void editor_focus(Editor *e, int row)
{
    undo_break(e->part);
    e->fk = row;
    if (row < P_COUNT) e->lastP = row;
}

void editor_move(Editor *e, int d)
{
    int i = 0;

    while (i < WALK_ROWS - 1 && WALK[i] != e->fk) i++;
    do {
        i += d;
        if (i < 0 || i >= WALK_ROWS) return;
    } while (hidden(e, WALK[i]));
    editor_focus(e, WALK[i]);
}

void editor_op(Editor *e, int k)
{
    undo_break(e->part);
    if (k < 0 || k >= e->prog.layer[e->layer].ops) return;
    e->cur = k;
    if (e->fk >= P_COUNT) editor_focus(e, e->lastP);
}

void editor_layer(Editor *e, int layer)
{
    if (layer < 0 || layer >= e->prog.layers) return;
    undo_break(e->part);
    e->layer = layer;
    settle(e);
}

/* The slot the channel's program came from, its normal side's even while it plays drums, from the engine: the Editor's
   own is for drawing and can be behind. */
static slot_t slot_of(int part)
{
    slot_t slot;

    engine_normal_slot(part, &slot);
    return slot;
}

/* Gives the channel `e->prog` when it is no longer `before`, recording `before` as an undo step (a held key or a
   drag on one cell of one row, layer and operator is one step): the sounding notes and the next ones take it at
   once. A drum the engine has no memory to edit is put back as `before`, and records nothing. Returns 1 when it
   changed. */
static int commit(Editor *e, const program_t *before, int row, int repeat)
{
    unsigned what = (unsigned)(row << 3 | e->layer << 2 | e->cur);

    if (memcmp(before, &e->prog, sizeof *before) == 0) return 0;
    if (!e->drums) {
        undo_edit(e->part, before, slot_of(e->part), what, repeat);
        engine_set_program(e->part, &e->prog);
    } else if (engine_set_drum(e->part, e->key, &e->prog)) {
        undo_drum(e->part, e->key, before, what, repeat);   /* only now: a push clears redo and may free a kit */
    } else {
        e->prog = *before;
        e->no_memory = 1;
        return 0;
    }
    return 1;
}

/* commit for an edit that is always its own undo step. */
static int commit_step(Editor *e, const program_t *before)
{
    int changed;

    undo_break(e->part);
    changed = commit(e, before, e->fk, 0);
    undo_break(e->part);
    return changed;
}

void editor_add_layer(Editor *e)
{
    program_t before = e->prog;

    if (e->prog.layers == LAYERS) return;
    program_add_layer(&e->prog);
    if (commit_step(e, &before)) e->layer = 1;
}

void editor_remove_layer(Editor *e)
{
    program_t before = e->prog;

    if (e->layer != 1) return;
    program_remove_layer(&e->prog);
    if (commit_step(e, &before)) settle(e);
}

static signed char clamped(int v, int min, int max)
{
    return (signed char)(v < min ? min : v > max ? max : v);
}

int editor_change(Editor *e, int d, int repeat)
{
    program_t before = e->prog;
    Layer *l = &e->prog.layer[e->layer];
    Voice *v = &l->v;
    unsigned char *f;
    int row = e->fk;
    int nv;
    int max;

    if (row == F_XFADE) return 0;   /* not a value of the program: editor_event asks the caller to move it */
    if (row == F_VARIANT) {
        int cur = e->cur;

        layer_set_ops(l, l->ops == 4 ? 2 : 4);
        if (e->cur >= l->ops) e->cur = l->ops - 1;
        if (commit(e, &before, row, repeat)) return 1;
        e->cur = cur;
        return 0;
    }
    if (row == F_OCTAVE) {
        if (e->drums) e->prog.fixed = (unsigned char)clamped(editor_pitch(e) + d, PITCH_MIN, PITCH_MAX);
        else e->prog.octave = clamped(e->prog.octave + d, OCTAVE_MIN, OCTAVE_MAX);
        return commit(e, &before, row, repeat);
    }
    if (row == F_DETUNE) {
        l->detune = clamped(l->detune + d, DETUNE_MIN, DETUNE_MAX);
        return commit(e, &before, row, repeat);
    }
    if (row == F_INTERVAL) {
        l->interval = clamped(l->interval + d, INTERVAL_MIN, INTERVAL_MAX);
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
    Layer *l = &e->prog.layer[e->layer];
    Voice *v = &l->v;
    unsigned char *f;
    int max;
    int at = x < bx ? 0 : x >= bx + bw ? bw - 1 : x - bx;
    int span = bw > 1 ? bw - 1 : 1;

    if (key != F_FB && k >= l->ops) return 0;   /* a drag that outlived a change of shape */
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

/* Ctrl+Up and Ctrl+Down: the program's own octave by one, as an edit like the Octave row's Left and Right. */
static void octave_step(Editor *e, int d, int repeat)
{
    program_t before = e->prog;

    e->prog.octave = clamped(e->prog.octave + d, OCTAVE_MIN, OCTAVE_MAX);
    commit(e, &before, F_OCTAVE, repeat);
}

/* ---- The piano ---- */

static unsigned long held;      /* bit k: piano key k is down */
static int held_part;           /* the channel the held keys started on: every note-off goes there */
static unsigned char held_note[KEY_PIANO_KEYS];   /* the MIDI note each held key started */
static int last_key = DEFAULT_KEY;   /* the piano key last struck, 0 to 28: what Random and Mutate play */
static int audition;            /* the piano key plus 1 that Random or Mutate holds until their keys are up, 0 for none */
static int dice_keys;           /* F12 (FKEY_RANDOM) and F11 (FKEY_MUTATE) down, as the event stream said */
static unsigned piano_last;     /* the last make event with no break since: a repeat of it is typematic */
/* A drum struck by its number, not as a piano key, which reaches only keys 36 to 64: by a step of the selected drum
   or by the dice. */
static int struck = -1;         /* its key, or -1 for none */
static int struck_part;
static unsigned struck_by;      /* what ends it: the make event of the key that stepped, BY_BUTTON or BY_DICE */

static void note(int on, int part, int number)
{
    parse_msg_t m;

    m.kind = PARSE_CHANNEL;
    m.status = (unsigned char)((on ? 0x90 : 0x80) | part);
    m.d0 = (unsigned char)number;
    m.d1 = on ? PIANO_VELOCITY : 0;
    engine_message(&m);
}

/* The MIDI note piano key 0 plays on channel `part` as it is now. */
static int piano_low(int part)
{
    engine_part_t cur;

    engine_part_state(part, &cur);
    return cur.drums ? KICK : PIANO_NOTE_LOW;
}

unsigned long piano_held(void)
{
    return held;
}

int piano_note(int key)
{
    return held_note[key];
}

void piano_down(int part, int key)
{
    if (key < 0 || key >= KEY_PIANO_KEYS || (held >> key & 1)) return;
    last_key = key;
    held |= 1UL << key;
    held_part = part;
    held_note[key] = (unsigned char)(piano_low(part) + key);
    note(1, part, held_note[key]);
}

void piano_up(int key)
{
    if (key < 0 || key >= KEY_PIANO_KEYS || !(held >> key & 1)) return;
    if (audition == key + 1) audition = 0;
    held &= ~(1UL << key);
    note(0, held_part, held_note[key]);
}

static void struck_end(void)
{
    if (struck >= 0) note(0, struck_part, struck);
    struck = -1;
}

/* Strikes the drum on `key` and holds it until `by`, ending the one struck before. */
static void strike(int part, int key, unsigned by)
{
    struck_end();
    note(1, part, key);
    struck = key;
    struck_part = part;
    struck_by = by;
}

void editor_button_up(void)
{
    if (struck_by == BY_BUTTON) struck_end();
}

void piano_release(void)
{
    int key;

    for (key = 0; key < KEY_PIANO_KEYS; key++) piano_up(key);
    struck_end();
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
        if ((event & ~KBD_BREAK) == struck_by) struck_end();
        if (dice != 0) {
            dice_keys &= ~dice;
            if (dice_keys == 0) {
                audition_end();
                if (struck_by == BY_DICE) struck_end();
            }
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

/* The next drum `d` (-1 or 1) from the selected one, selected and struck until `by`; nothing past the kit's ends. */
static void drum_step(Editor *e, int d, unsigned by)
{
    int key = e->key + d;

    if (!has_drum(e->part, key)) return;
    select_drum(e, key);
    strike(e->part, key, by);
}

/* ---- History and the dice ---- */

/* history_step on a drum channel. The step goes to the other side holding what it replaced; one for a drum the engine
   has no memory to edit goes back where it was. */
static void drum_history_step(Editor *e, int redo)
{
    static drum_step_t step;   /* static: a drum and its copy are a lot for the stack */
    static program_t was;

    if (undo_drum_take(e->part, redo, &step) == 0) return;
    if (step.kind == UNDO_PICK) {
        engine_restore_kit(e->part, &step.kit);
        undo_drum_put(e->part, !redo, &step);
        editor_follow(e);
        return;
    }
    engine_drum(e->part, step.key, &was);
    if (!engine_set_drum(e->part, step.key, &step.prog)) {
        undo_drum_put(e->part, redo, &step);
        e->no_memory = 1;
        return;
    }
    step.prog = was;
    undo_drum_put(e->part, !redo, &step);
    select_drum(e, step.key);
}

/* Ctrl+Z and Ctrl+Y: swaps the working program and its slot with the channel's previous or next step, and the chip
   follows. Stepping over a change of program, to the same slot or another, is one itself and releases the channel's
   held notes; stepping over an edit releases them only when it changes the program's shape. */
static void history_step(Editor *e, int redo)
{
    slot_t slot;
    int step;

    if (e->drums) {
        drum_history_step(e, redo);
        return;
    }
    slot = slot_of(e->part);
    step = redo ? undo_redo(e->part, &e->prog, &slot) : undo_undo(e->part, &e->prog, &slot);
    if (step == 0) return;
    settle(e);
    if (step == UNDO_PICK) engine_restore(e->part, &e->prog, slot);
    else engine_set_program(e->part, &e->prog);
}

void editor_undo(Editor *e)
{
    history_step(e, 0);
}

void editor_redo(Editor *e)
{
    history_step(e, 1);
}

/* The dice's note on the piano: the key last struck, struck again while it is held, else held for the dice. */
static void dice_piano(int part)
{
    int key = last_key;

    if (held >> key & 1) {
        note(0, held_part, held_note[key]);
        note(1, held_part, held_note[key]);
    } else {
        piano_down(part, key);
        audition = key + 1;
    }
}

/* The dice's note on drums: the selected drum. While a piano key holds it, it is struck again and stays the piano's. */
static void dice_drum(const Editor *e)
{
    int key;

    for (key = 0; key < KEY_PIANO_KEYS; key++) {
        if ((held >> key & 1) && held_part == e->part && held_note[key] == e->key) {
            note(0, e->part, e->key);
            note(1, e->part, e->key);
            return;
        }
    }
    strike(e->part, e->key, BY_DICE);
}

int editor_dice(Editor *e, int mutate, int selected_only)
{
    program_t before = e->prog;
    int changed;
    int i;

    for (i = 0; i < e->prog.layers; i++) {
        Layer *l = &e->prog.layer[i];

        if (selected_only && i != e->layer) continue;
        if (mutate) dice_mutate(&l->v, l->ops, DICE_WAVMAX);
        else dice_roll(&l->v, l->ops, DICE_WAVMAX);
    }
    changed = commit_step(e, &before);
    if (!e->drums) dice_piano(e->part);
    else if (!e->no_memory) dice_drum(e);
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
    int ops = e->prog.layer[e->layer].ops;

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
    if ((id == KID_RANDOM || id == KID_MUTATE || id == KID_RANDOM_LAYER || id == KID_MUTATE_LAYER ||
         id == KID_LAYER_MUTE) && repeat) {
        return EA_NONE;
    }
    switch (id) {
    case KID_UP: editor_move(e, -1); break;
    case KID_DOWN: editor_move(e, 1); break;
    case KID_LEFT:
        if (e->fk == F_XFADE) return EA_FADE_LEFT;
        editor_change(e, -1, repeat);
        break;
    case KID_RIGHT:
        if (e->fk == F_XFADE) return EA_FADE_RIGHT;
        editor_change(e, 1, repeat);
        break;
    case KID_LAYER_MUTE: return EA_MUTE;
    case KID_OP1: case KID_OP2: case KID_OP3: case KID_OP4: editor_op(e, id - KID_OP1); break;
    case KID_TAB: editor_op(e, (e->cur + 1) % ops); break;
    case KID_LAYER: editor_layer(e, !e->layer); break;
    case KID_LAYER_ADD: editor_add_layer(e); break;
    case KID_LAYER_DEL: editor_remove_layer(e); break;
    case KID_CH_PREV: return EA_PREV;
    case KID_CH_NEXT: return EA_NEXT;
    case KID_PGM_PREV: return EA_PGM_PREV;
    case KID_PGM_NEXT: return EA_PGM_NEXT;
    case KID_BANK_PREV: return EA_BANK_PREV;
    case KID_BANK_NEXT: return EA_BANK_NEXT;
    case KID_LIST: return EA_LIST;
    case KID_DEPTH: return EA_DEPTH;
    case KID_DRUMS: return EA_DRUMS;
    case KID_OCT_UP:
    case KID_OCT_DOWN:
        if (e->drums) drum_step(e, id == KID_OCT_UP ? 1 : -1, event);
        else octave_step(e, id == KID_OCT_UP ? 1 : -1, repeat);
        break;
    case KID_UNDO: editor_undo(e); break;
    case KID_REDO: editor_redo(e); break;
    case KID_RANDOM: editor_dice(e, 0, 0); break;
    case KID_MUTATE: editor_dice(e, 1, 0); break;
    case KID_RANDOM_LAYER: editor_dice(e, 0, 1); break;
    case KID_MUTATE_LAYER: editor_dice(e, 1, 1); break;
    case KID_HELP: editor_help(e, 1); break;
    case KID_VIEW: case KID_ESC: return EA_OVERVIEW;
    default: break;
    }
    return EA_NONE;
}

/* The value a second click steps to: one up, or `min` from `max`. */
static int wrapped(int v, int min, int max)
{
    return v >= max ? min : v + 1;
}

/* A second click on the focused Detune, Interval, Variant, Octave, Pitch or Waveform. */
static void click_step(Editor *e)
{
    program_t before = e->prog;
    Layer *l = &e->prog.layer[e->layer];
    unsigned char *wave = &l->v.op[e->cur].v[P_WAVE];

    switch (e->fk) {
    case F_VARIANT: editor_change(e, 1, 0); return;
    case F_DETUNE: l->detune = (signed char)wrapped(l->detune, DETUNE_MIN, DETUNE_MAX); break;
    case F_INTERVAL: l->interval = (signed char)wrapped(l->interval, INTERVAL_MIN, INTERVAL_MAX); break;
    case F_OCTAVE:
        if (e->drums) e->prog.fixed = (unsigned char)wrapped(editor_pitch(e), PITCH_MIN, PITCH_MAX);
        else e->prog.octave = (signed char)wrapped(e->prog.octave, OCTAVE_MIN, OCTAVE_MAX);
        break;
    case P_WAVE: *wave = (unsigned char)wrapped(*wave, 0, WAVE_MAX); break;
    default: return;
    }
    commit(e, &before, e->fk, 0);
}

int editor_press(Editor *e, const SynthHit *h, int x)
{
    switch (h->kind) {
    case SH_PREV: return EA_PREV;
    case SH_NEXT: return EA_NEXT;
    case SH_NAME: return EA_LIST;
    case SH_BANK_PREV: return EA_BANK_PREV;
    case SH_BANK_NEXT: return EA_BANK_NEXT;
    case SH_PGM_PREV: return EA_PGM_PREV;
    case SH_PGM_NEXT: return EA_PGM_NEXT;
    case SH_DRUM_PREV: drum_step(e, -1, BY_BUTTON); break;
    case SH_DRUM_NEXT: drum_step(e, 1, BY_BUTTON); break;
    case SH_HELP: editor_help(e, 1); break;
    case SH_LAYER: editor_layer(e, h->k); break;
    case SH_ADD: editor_add_layer(e); break;
    case SH_REMOVE: editor_remove_layer(e); break;
    case SH_FIELD: {
        int was = e->fk == h->key;

        editor_focus(e, h->key);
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
    case SH_FADER: editor_focus(e, F_XFADE); break;
    case SH_ROW: editor_focus(e, h->key); break;
    case SH_CELL: {
        int was = e->fk == h->key && e->cur == h->k;

        e->cur = h->k;
        editor_focus(e, h->key);
        if (was && is_switch(h->key)) editor_change(e, e->prog.layer[e->layer].v.op[h->k].v[h->key] ? -1 : 1, 0);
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
