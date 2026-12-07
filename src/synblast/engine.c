/* The 16-part engine: MIDI messages in, notes on the OPL3's 18 voices out.
   SPDX-License-Identifier: MIT */
#include "engine.h"
#include "../common/clock.h"
#include "fm.h"
#include "sounds.h"

#define NONE 0xFF            /* owner[] of a free voice */
#define PAIR_COUNT 6
#define SENSING_TICKS 6      /* active sensing times out after more than 6 BIOS ticks: 330 to 385 ms of silence */
#define MAX_BLOCK 7
#define FNUM_MAX 1023
#define PITCH_LIFT 72        /* semitones added so the pitch arithmetic never goes negative, down to octave -4 and a full bend */

#define REG_KSLTL  0x40
#define REG_SLRR   0x80
#define REG_FNUMLO 0xA0
#define REG_KEYBLK 0xB0
#define REG_FBCNT  0xC0

#define RELEASE_FASTEST 0x0F   /* 80h low nibble */
#define TL_ROW 1               /* index of 40h in op_bases */
#define TL_MAX 63

enum { EV_ON = 1, EV_OFF, EV_FREE, EV_CUT };
enum { ON_REUSE, ON_FREE, ON_RELEASED, ON_HELD };
enum { OFF_KEY, OFF_PEDAL, OFF_ALL_NOTES, OFF_SENSING, OFF_EDIT };
enum { CUT_STOLEN, CUT_ALL_SOUND };
enum { V_HELD = 1, V_RELEASED };
enum { R_PITCH = 1, R_LEVEL = 2, R_PAN = 4 };

/* A note, kept at its first voice. */
typedef struct {
    unsigned char state, part, note, vel, four, down, fade;
    unsigned long started, released, off_tick;
} note_t;

void (*engine_on_event)(const engine_event_t *e);

static const unsigned op_bases[5] = {0x20, REG_KSLTL, 0x60, REG_SLRR, 0xE0};
static const unsigned char lone[6] = {6, 7, 8, 15, 16, 17};
static const signed char partner[FM_VOICES] = {3, 4, 5, 0, 1, 2, -1, -1, -1, 12, 13, 14, 9, 10, 11, -1, -1, -1};
static const signed char pair_of[FM_VOICES] = {0, 1, 2, 0, 1, 2, -1, -1, -1, 3, 4, 5, 3, 4, 5, -1, -1, -1};

/* Attenuation in TL steps of 0.75 dB: round(40 * log10(127 / x) / 0.75), at most 63; att[0] = 63, att[127] = 0. */
static const unsigned char att_tab[128] = {
    63, 63, 63, 63, 63, 63, 63, 63, 63, 61, 59, 57, 55, 53, 51, 49,
    48, 47, 45, 44, 43, 42, 41, 40, 39, 38, 37, 36, 35, 34, 33, 33,
    32, 31, 31, 30, 29, 29, 28, 27, 27, 26, 26, 25, 25, 24, 24, 23,
    23, 22, 22, 21, 21, 20, 20, 19, 19, 19, 18, 18, 17, 17, 17, 16,
    16, 16, 15, 15, 14, 14, 14, 13, 13, 13, 13, 12, 12, 12, 11, 11,
    11, 10, 10, 10, 10, 9, 9, 9, 8, 8, 8, 8, 7, 7, 7, 7,
    6, 6, 6, 6, 6, 5, 5, 5, 5, 4, 4, 4, 4, 4, 3, 3,
    3, 3, 3, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 0, 0, 0
};

/* C to B of MIDI octave 4, as F-numbers inside 512-1023: round(f * 2^(20 - block) / 49716) at block 3 for
   C to F#, block 4 for G to B (A = 580 at block 4, as ReBeep's fnum_tab). */
static const unsigned fnum_tab[12] = {690, 731, 774, 820, 869, 921, 975, 517, 547, 580, 615, 651};

/* round(2^(i / 384) * 32768): the F-number's growth over i/32 of a semitone. */
static const unsigned bend_tab[32] = {
    32768, 32827, 32887, 32946, 33005, 33065, 33125, 33185, 33245, 33305, 33365, 33425, 33486, 33546, 33607, 33667,
    33728, 33789, 33850, 33911, 33973, 34034, 34095, 34157, 34219, 34281, 34343, 34405, 34467, 34529, 34591, 34654
};

static engine_part_t part_state[PARTS];
static sound_t working[PARTS];
static note_t notes[FM_VOICES];
static unsigned char owner[FM_VOICES];
static unsigned free_voices;
static unsigned long seq;
static unsigned long note_count;
static unsigned long sensing_count;
static unsigned long last_byte;
static int sensing_seen;

static int elapsed(unsigned long now, unsigned long start, unsigned ticks)
{
    return now - start > ticks;
}

static void emit(int kind, int cause, int v)
{
    engine_event_t e;
    const note_t *n = &notes[v];

    if (!engine_on_event) return;
    e.kind = (unsigned char)kind;
    e.cause = (unsigned char)cause;
    e.part = n->part;
    e.note = n->note;
    e.voice = (unsigned char)v;
    e.four = n->four;
    engine_on_event(&e);
}

/* The registers of a pitch: the F-number and block for `note` semitones plus the part's bend. */
static void pitch_regs(int part, int note, unsigned char *lo, unsigned char *hi)
{
    int steps = (part_state[part].bend + 8192 + 64) / 128 - 64;   /* 1/32 semitones, -64 to 64 */
    int p = (note + working[part].octave * 12 + PITCH_LIFT) * 32 + steps;
    int semi = p / 32;
    int key = semi % 12;
    int block = semi / 12 - (key < 7 ? 8 : 7);
    unsigned long f = ((unsigned long)fnum_tab[key] * bend_tab[p % 32] + 16384UL) >> 15;

    if (f > FNUM_MAX) {
        f = (f + 1) >> 1;
        block++;
    }
    if (block > MAX_BLOCK) {
        block = MAX_BLOCK;
    } else if (block < 0) {
        f = (f + (1UL << (-block - 1))) >> -block;
        block = 0;
    }
    *lo = (unsigned char)(f & 0xFF);
    *hi = (unsigned char)(block << 2 | (int)(f >> 8));
}

/* A0h and B0h of a voice; `key` is FM_KEY_ON or 0. */
static void write_pitch(int v, const note_t *n, unsigned char key)
{
    unsigned char lo;
    unsigned char hi;

    pitch_regs(n->part, n->note, &lo, &hi);
    fm_write(fm_ch_reg(REG_FNUMLO, v), lo);
    fm_write(fm_ch_reg(REG_KEYBLK, v), (unsigned char)(hi | key));
}

static unsigned char pan_bits(int part)
{
    if (part_state[part].pan == 'L') return FM_LEFT;
    if (part_state[part].pan == 'R') return FM_RIGHT;
    return FM_CENTRE;
}

/* One voice's operator registers from a sound record. `all` writes every register, otherwise only the
   carriers' TL, with `att` added. */
static void write_ops(int v, const unsigned char *rec, int stride, unsigned carriers, unsigned att, int all)
{
    int r;
    int op;

    for (r = 0; r < 5; r++) {
        for (op = 0; op < 2; op++) {
            unsigned char val = rec[r * stride + op];

            if (r == TL_ROW && (carriers & (1u << op))) {
                unsigned tl = (val & 0x3F) + att;

                val = (unsigned char)((val & 0xC0) | (tl > TL_MAX ? TL_MAX : tl));
            } else if (!all) {
                continue;
            }
            fm_write(fm_op_reg(op_bases[r], v, op), val);
        }
    }
}

/* The sound of the note at voice `v`: every operator register and C0h (`all`), or only its carriers' loudness. */
static void put_ops(int v, const note_t *n, int all)
{
    const sound_t *s = &working[n->part];
    unsigned char rec[22];
    unsigned carriers = sound_carriers(s);
    unsigned att = (unsigned)att_tab[n->vel] + att_tab[part_state[n->part].vol] + att_tab[part_state[n->part].expr];
    unsigned char pan = pan_bits(n->part);

    if (n->four) {
        int second = partner[v];

        sound_regs4(&s->v, rec);
        write_ops(v, rec, 4, carriers & 3, att, all);
        write_ops(second, rec + 2, 4, carriers >> 2, att, all);
        if (all) {
            fm_write(fm_ch_reg(REG_FBCNT, v), (unsigned char)(rec[20] | pan));
            fm_write(fm_ch_reg(REG_FBCNT, second), (unsigned char)(rec[21] | pan));
        }
    } else {
        sound_regs2(&s->v, rec);
        write_ops(v, rec, 2, carriers, att, all);
        if (all) fm_write(fm_ch_reg(REG_FBCNT, v), (unsigned char)(rec[10] | pan));
    }
}

/* Swaps the output bits of C0h, keeping FB and CNT. */
static void set_pan(int v, unsigned char pan)
{
    unsigned reg = fm_ch_reg(REG_FBCNT, v);

    fm_write(reg, (unsigned char)((fm_reg(reg) & 0x0F) | pan));
}

static void put_pan(int v, const note_t *n)
{
    unsigned char pan = pan_bits(n->part);

    set_pan(v, pan);
    if (n->four) set_pan(partner[v], pan);
}

static void key_off(int v)
{
    unsigned reg = fm_ch_reg(REG_KEYBLK, v);

    fm_write(reg, (unsigned char)(fm_reg(reg) & ~FM_KEY_ON));
}

/* Key off, after release rate 15 on both operators unless `rewritten`. Pass `rewritten` only for a voice that a note
   started in the same call programs again: that writes its release rate before the old one can be heard. A cut voice
   left out of the new note, such as the rest of a stolen pair, must be damped or its old release rings on. */
static void damp_voice(int v, int rewritten)
{
    int op;

    if (!rewritten) {
        for (op = 0; op < 2; op++) {
            unsigned reg = fm_op_reg(REG_SLRR, v, op);

            fm_write(reg, (unsigned char)(fm_reg(reg) | RELEASE_FASTEST));
        }
    }
    key_off(v);
}

/* `take_a` and `take_b` are the voices a note about to start rewrites, or -1. */
static void damp_note(int v, int take_a, int take_b)
{
    damp_voice(v, v == take_a || v == take_b);
    if (notes[v].four) damp_voice(partner[v], partner[v] == take_a || partner[v] == take_b);
}

static void evict(int v)
{
    free_voices += notes[v].four ? 2 : 1;
    if (notes[v].four) owner[partner[v]] = NONE;
    owner[v] = NONE;
}

static int is_free(int v)
{
    return owner[v] == NONE;
}

/* True when the note has the shape its part's sound has now. After a two/four-operator switch a fading note may not:
   it keeps the old shape, and nothing rewrites it or finds it until a switch back makes the shapes match again, when
   `engine_set_sound` rewrites it as it does any note of the part. */
static int in_shape(const note_t *n)
{
    return n->four == (working[n->part].ops == 4);
}

/* The first voice of the note (part, note), or -1. */
static int find_note(int part, int note)
{
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] == v && notes[v].part == part && notes[v].note == note && in_shape(&notes[v])) return v;
    }
    return -1;
}

/* A free voice for a two-op note, or a free pair's first voice for a four-op one; -1 when none. */
static int pick_free(int four)
{
    int i;
    int v;

    if (free_voices < (four ? 2u : 1u)) return -1;
    if (four) {
        for (i = 0; i < PAIR_COUNT; i++) {
            v = fm_pair_first[i];
            if (is_free(v) && is_free(partner[v])) return v;
        }
        return -1;
    }
    for (i = 0; i < 6; i++) {
        if (is_free(lone[i])) return lone[i];
    }
    for (v = 0; v < FM_VOICES; v++) {
        if (partner[v] >= 0 && is_free(v) && !is_free(partner[v])) return v;
    }
    for (v = 0; v < FM_VOICES; v++) {
        if (is_free(v)) return v;
    }
    return -1;
}

/* The note a two-op note takes: the longest released, else the longest started. */
static int pick_note_victim(int *cause)
{
    int released = -1;
    int held = -1;
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] != v) continue;
        if (notes[v].state == V_RELEASED) {
            if (released < 0 || notes[v].released < notes[released].released) released = v;
        } else if (held < 0 || notes[v].started < notes[held].started) {
            held = v;
        }
    }
    if (released >= 0) {
        *cause = ON_RELEASED;
        return released;
    }
    *cause = ON_HELD;
    return held;
}

/* The pair a four-op note takes: of the pairs with no held note and a released one, the latest release
   longest ago; else the pair whose newest held note started longest ago. Returns its first voice. */
static int pick_pair_victim(int *cause)
{
    int quiet = -1;
    int busy = -1;
    unsigned long quiet_at = 0;
    unsigned long busy_at = 0;
    int i;

    for (i = 0; i < PAIR_COUNT; i++) {
        int first = fm_pair_first[i];
        unsigned long latest_release = 0;
        unsigned long latest_start = 0;
        int has_held = 0;
        int has_released = 0;
        int k;

        for (k = 0; k < 2; k++) {
            int v = k ? partner[first] : first;
            const note_t *n;

            if (is_free(v) || (k && owner[v] == first)) continue;
            n = &notes[owner[v]];
            if (n->state == V_HELD) {
                has_held = 1;
                if (n->started > latest_start) latest_start = n->started;
            } else {
                has_released = 1;
                if (n->released > latest_release) latest_release = n->released;
            }
        }
        if (has_held) {
            if (busy < 0 || latest_start < busy_at) {
                busy = first;
                busy_at = latest_start;
            }
        } else if (has_released) {
            if (quiet < 0 || latest_release < quiet_at) {
                quiet = first;
                quiet_at = latest_release;
            }
        }
    }
    if (quiet >= 0) {
        *cause = ON_RELEASED;
        return quiet;
    }
    *cause = ON_HELD;
    return busy;
}

static void cut_note(int v, int cause, int take_a, int take_b)
{
    damp_note(v, take_a, take_b);
    emit(EV_CUT, cause, v);
    evict(v);
}

/* Cuts whatever note holds voice `v`, if any. */
static void cut_voice(int v, int take_a, int take_b)
{
    if (!is_free(v)) cut_note(owner[v], CUT_STOLEN, take_a, take_b);
}

static void release_note(int v, int cause)
{
    note_t *n = &notes[v];

    n->state = V_RELEASED;
    n->down = 0;
    n->released = ++seq;
    n->off_tick = clock_now();
    n->fade = (unsigned char)sound_fade_ticks(&working[n->part]);
    key_off(v);
    emit(EV_OFF, cause, v);
}

/* Starts a note on voice `v`, which is free or has just been cut. */
static void start_note(int part, int note, int vel, int v, int cause)
{
    note_t *n = &notes[v];
    int four = working[part].ops == 4;

    n->state = V_HELD;
    n->part = (unsigned char)part;
    n->note = (unsigned char)note;
    n->vel = (unsigned char)vel;
    n->four = (unsigned char)four;
    n->down = 1;
    n->started = ++seq;
    n->released = 0;
    owner[v] = (unsigned char)v;
    if (four) owner[partner[v]] = (unsigned char)v;
    free_voices -= four ? 2 : 1;
    if (pair_of[v] >= 0) fm_set_pair(pair_of[v], four);
    put_ops(v, n, 1);
    write_pitch(v, n, FM_KEY_ON);
    emit(EV_ON, cause, v);
}

/* The note (part, note) already owns voice `v`: sound it again. */
static void retrigger(int v, int vel)
{
    note_t *n = &notes[v];

    n->state = V_HELD;
    n->down = 1;
    n->vel = (unsigned char)vel;
    n->started = ++seq;
    put_ops(v, n, 0);
    write_pitch(v, n, 0);
    write_pitch(v, n, FM_KEY_ON);
    emit(EV_ON, ON_REUSE, v);
}

static void steal(int part, int note, int vel, int four)
{
    int cause;
    int v;

    if (four) {
        v = pick_pair_victim(&cause);
        cut_voice(v, v, partner[v]);
        cut_voice(partner[v], v, partner[v]);
    } else {
        v = pick_note_victim(&cause);
        cut_note(v, CUT_STOLEN, v, -1);
    }
    start_note(part, note, vel, v, cause);
}

static void note_on(int part, int note, int vel)
{
    int four = working[part].ops == 4;
    int v = find_note(part, note);

    note_count++;
    if (v >= 0) {
        retrigger(v, vel);
        return;
    }
    v = pick_free(four);
    if (v >= 0) start_note(part, note, vel, v, ON_FREE);
    else steal(part, note, vel, four);
}

static void note_off(int part, int note)
{
    int v = find_note(part, note);

    if (v < 0 || notes[v].state != V_HELD) return;
    if (part_state[part].sus) notes[v].down = 0;
    else release_note(v, OFF_KEY);
}

/* Rewrites what `what` names for every voice of the part, fading ones included but not those in the old shape. */
static void refresh_part(int part, unsigned what)
{
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] != v || notes[v].part != part || !in_shape(&notes[v])) continue;
        if (what & R_PITCH) write_pitch(v, &notes[v], (unsigned char)(fm_reg(fm_ch_reg(REG_KEYBLK, v)) & FM_KEY_ON));
        if (what & R_LEVEL) put_ops(v, &notes[v], 0);
        if (what & R_PAN) put_pan(v, &notes[v]);
    }
}

static void release_sustained(int part)
{
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] == v && notes[v].part == part && notes[v].state == V_HELD && !notes[v].down)
            release_note(v, OFF_PEDAL);
    }
}

static void all_notes_off(int part)
{
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] != v || notes[v].part != part || notes[v].state != V_HELD) continue;
        notes[v].down = 0;
        if (!part_state[part].sus) release_note(v, OFF_ALL_NOTES);
    }
}

static void all_sound_off(int part)
{
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] == v && notes[v].part == part) cut_note(v, CUT_ALL_SOUND, -1, -1);
    }
}

static void controller(int part, int number, int value)
{
    engine_part_t *p = &part_state[part];

    switch (number) {
    case 7:
        p->vol = (unsigned char)value;
        refresh_part(part, R_LEVEL);
        break;
    case 10:
        p->pan = (unsigned char)(value < 32 ? 'L' : value < 96 ? 'C' : 'R');
        refresh_part(part, R_PAN);
        break;
    case 11:
        p->expr = (unsigned char)value;
        refresh_part(part, R_LEVEL);
        break;
    case 64:
        p->sus = (unsigned char)(value >= 64);
        if (!p->sus) release_sustained(part);
        break;
    case 120:
        all_sound_off(part);
        break;
    case 121:
        p->bend = 0;
        p->expr = 127;
        p->sus = 0;
        release_sustained(part);
        refresh_part(part, R_PITCH | R_LEVEL);
        break;
    case 123:
        all_notes_off(part);
        break;
    default:
        break;
    }
}

void engine_init(void)
{
    int i;

    for (i = 0; i < PARTS; i++) {
        part_state[i].vol = 100;
        part_state[i].expr = 127;
        part_state[i].pan = 'C';
        part_state[i].sus = 0;
        part_state[i].bend = 0;
        working[i] = sounds[i];
    }
    for (i = 0; i < FM_VOICES; i++) owner[i] = NONE;
    free_voices = FM_VOICES;
    for (i = 0; i < PAIR_COUNT; i++) fm_set_pair(i, 0);
    seq = 0;
    note_count = 0;
    sensing_count = 0;
    sensing_seen = 0;
    last_byte = clock_now();
}

const sound_t *engine_sound(int part)
{
    return &working[part];
}

void engine_set_sound(int part, const sound_t *s)
{
    int v;

    if (working[part].ops != s->ops) {   /* released before the swap: each fades by the old sound */
        for (v = 0; v < FM_VOICES; v++) {
            if (owner[v] == v && notes[v].part == part && notes[v].state == V_HELD) release_note(v, OFF_EDIT);
        }
    }
    working[part] = *s;
    /* After a switch the notes just released are out of shape and skipped; a note that has faded since an earlier switch
       and matches again is brought to the new sound, or a note-on for its key would find it with the old one. */
    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] != v || notes[v].part != part || !in_shape(&notes[v])) continue;
        put_ops(v, &notes[v], 1);
        write_pitch(v, &notes[v], (unsigned char)(fm_reg(fm_ch_reg(REG_KEYBLK, v)) & FM_KEY_ON));
        if (notes[v].state == V_RELEASED) notes[v].fade = (unsigned char)sound_fade_ticks(&working[part]);
    }
}

void engine_message(const parse_msg_t *m)
{
    int part;

    if (m->kind == PARSE_REALTIME) {
        if (m->status == 0xFE) sensing_seen = 1;
        return;
    }
    if (m->kind != PARSE_CHANNEL) return;
    part = m->status & 0x0F;
    switch (m->status & 0xF0) {
    case 0x80:
        note_off(part, m->d0);
        break;
    case 0x90:
        if (m->d1) note_on(part, m->d0, m->d1);
        else note_off(part, m->d0);
        break;
    case 0xB0:
        controller(part, m->d0, m->d1);
        break;
    case 0xE0:
        part_state[part].bend = ((m->d1 << 7) | m->d0) - 8192;
        refresh_part(part, R_PITCH);
        break;
    default:
        break;
    }
}

void engine_bytes_seen(unsigned long now)
{
    last_byte = now;
}

void engine_poll(unsigned long now)
{
    int v;
    int p;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] == v && notes[v].state == V_RELEASED && elapsed(now, notes[v].off_tick, notes[v].fade)) {
            emit(EV_FREE, 0, v);
            evict(v);
        }
    }
    if (!sensing_seen || !elapsed(now, last_byte, SENSING_TICKS)) return;
    sensing_seen = 0;
    sensing_count++;
    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] == v && notes[v].state == V_HELD) release_note(v, OFF_SENSING);
    }
    for (p = 0; p < PARTS; p++) part_state[p].sus = 0;
}

void engine_silence(void)
{
    int v;

    for (v = 0; v < FM_VOICES; v++) damp_voice(v, 0);
}

unsigned engine_part_notes(int part)
{
    unsigned count = 0;
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] == v && notes[v].part == part && notes[v].state == V_HELD) count++;
    }
    return count;
}

unsigned engine_part_voices(int part)
{
    unsigned count = 0;
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (!is_free(v) && notes[owner[v]].part == part) count++;
    }
    return count;
}

unsigned engine_voices_used(void)
{
    unsigned count = 0;
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (!is_free(v)) count++;
    }
    return count;
}

unsigned engine_held_notes(void)
{
    unsigned count = 0;
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (owner[v] == v && notes[v].state == V_HELD) count++;
    }
    return count;
}

unsigned long engine_notes(void)
{
    return note_count;
}

unsigned long engine_sensing_timeouts(void)
{
    return sensing_count;
}

void engine_part_state(int part, engine_part_t *out)
{
    *out = part_state[part];
}
