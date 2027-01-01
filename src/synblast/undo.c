/* SPDX-License-Identifier: MIT */
#include <malloc.h>
#include <stddef.h>
#include <string.h>

#include "engine.h"
#include "undo.h"

/* `picked`: the change this step takes back or puts again was a change of program, not an edit. */
typedef struct { program_t prog; slot_t from; unsigned char picked; } step_t;   /* 131 bytes: the pool is 41,920 */

/* Channel p's steps are pool[p * 2 * UNDO_MAX ...]: its undo steps in a ring, so that a push onto a full history moves
   nothing, then its redo steps in a stack, which never holds more than the ring gave it. */
static step_t __far *pool;
static int undo_next[PARTS];    /* the ring's place for the next push */
static int undo_count[PARTS];
static int redo_count[PARTS];
static unsigned last_key[PARTS];
static int have_key[PARTS];

/* Where one of a channel's two drum histories stands: `count` steps in a ring of UNDO_MAX, the newest just before
   `next`. Both sides are rings, so that dropping the oldest steps of either moves nothing. */
typedef struct { unsigned char next, count; } ring_t;

static drum_step_t __far *drum_pool;   /* side r (0 undo, 1 redo) of channel p is drum_pool[(p * 2 + r) * UNDO_MAX ...] */
static ring_t rings[PARTS][2];
static unsigned long last_drum[PARTS];   /* the last drum edit's key and row */
static int have_drum[PARTS];

static step_t __far *undo_of(int part)
{
    return pool + part * 2 * UNDO_MAX;
}

static step_t __far *redo_of(int part)
{
    return undo_of(part) + UNDO_MAX;
}

/* A step onto the ring, over the oldest one when it is full. */
static void push(int part, const program_t *prog, slot_t from, int picked)
{
    step_t __far *s = undo_of(part) + undo_next[part];

    s->prog = *prog;
    s->from = from;
    s->picked = (unsigned char)picked;
    undo_next[part] = (undo_next[part] + 1) % UNDO_MAX;
    if (undo_count[part] < UNDO_MAX) undo_count[part]++;
}

static drum_step_t __far *ring_of(int part, int redo)
{
    return drum_pool + (part * 2 + redo) * UNDO_MAX;
}

/* The step `k` back on a side: 1 is its newest, its count the oldest. */
static drum_step_t __far *drum_at(int part, int redo, int k)
{
    return ring_of(part, redo) + (rings[part][redo].next + UNDO_MAX - k) % UNDO_MAX;
}

static int holds_kit(const drum_step_t __far *s)
{
    return s->kind == UNDO_PICK && s->kit.own != NULL;
}

/* Drops a side's oldest steps until `keep` are left, freeing the kits they own. */
static void drum_trim(int part, int redo, int keep)
{
    ring_t *r = &rings[part][redo];

    while (r->count > keep) {
        drum_step_t __far *s = drum_at(part, redo, r->count);

        if (holds_kit(s)) {
            kit_ref_t kit = s->kit;

            engine_free_kit(&kit);
        }
        r->count--;
    }
}

/* A side's place for one more step, over the oldest one when it is full. */
static drum_step_t __far *drum_push(int part, int redo)
{
    ring_t *r = &rings[part][redo];
    drum_step_t __far *s;

    drum_trim(part, redo, UNDO_MAX - 1);
    s = ring_of(part, redo) + r->next;
    r->next = (unsigned char)((r->next + 1) % UNDO_MAX);
    r->count++;
    return s;
}

/* An edited kit has just become the newest step of side `side`. The channel keeps only that one: an older one goes, with
   every step of its side beyond it, so that undo or redo stops there rather than bring back a wrong kit. */
static void drop_older_kit(int part, int side)
{
    int redo;
    int k;

    for (redo = 0; redo < 2; redo++) {
        for (k = redo == side ? 2 : 1; k <= rings[part][redo].count; k++) {
            if (holds_kit(drum_at(part, redo, k))) {
                drum_trim(part, redo, k - 1);
                return;
            }
        }
    }
}

int undo_init(void)
{
    undo_done();
    pool = (step_t __far *)_fmalloc(sizeof(step_t) * PARTS * 2 * UNDO_MAX);
    drum_pool = (drum_step_t __far *)_fmalloc(sizeof(drum_step_t) * PARTS * 2 * UNDO_MAX);
    return pool != NULL && drum_pool != NULL;
}

void undo_done(void)
{
    int part;

    if (pool != NULL) _ffree(pool);
    pool = NULL;
    if (drum_pool != NULL) {
        for (part = 0; part < PARTS; part++) {
            drum_trim(part, 0, 0);
            drum_trim(part, 1, 0);
        }
        _ffree(drum_pool);
    }
    drum_pool = NULL;
    memset(undo_next, 0, sizeof undo_next);
    memset(undo_count, 0, sizeof undo_count);
    memset(redo_count, 0, sizeof redo_count);
    memset(have_key, 0, sizeof have_key);
    memset(rings, 0, sizeof rings);
    memset(have_drum, 0, sizeof have_drum);
}

void undo_break(int part)
{
    have_key[part] = 0;
    have_drum[part] = 0;
}

void undo_edit(int part, const program_t *before, slot_t from, unsigned key, int repeat)
{
    int same = repeat && have_key[part] && last_key[part] == key;

    if (pool == NULL) return;
    last_key[part] = key;
    have_key[part] = 1;
    if (same) return;
    push(part, before, from, 0);
    redo_count[part] = 0;
}

void undo_pick(int part, const program_t *before, slot_t from)
{
    if (pool == NULL) return;
    have_key[part] = 0;
    push(part, before, from, 1);
    redo_count[part] = 0;
}

int undo_undo(int part, program_t *cur, slot_t *from)
{
    step_t __far *s;
    step_t __far *back;

    if (pool == NULL || undo_count[part] == 0) return 0;
    undo_next[part] = (undo_next[part] + UNDO_MAX - 1) % UNDO_MAX;
    undo_count[part]--;
    s = undo_of(part) + undo_next[part];
    back = redo_of(part) + redo_count[part]++;
    back->prog = *cur;
    back->from = *from;
    back->picked = s->picked;
    *cur = s->prog;
    *from = s->from;
    have_key[part] = 0;
    return s->picked ? UNDO_PICK : UNDO_EDIT;
}

int undo_redo(int part, program_t *cur, slot_t *from)
{
    step_t __far *s;

    if (pool == NULL || redo_count[part] == 0) return 0;
    s = redo_of(part) + --redo_count[part];
    push(part, cur, *from, s->picked);
    *cur = s->prog;
    *from = s->from;
    have_key[part] = 0;
    return s->picked ? UNDO_PICK : UNDO_EDIT;
}

void undo_drum(int part, int key, const program_t *before, unsigned row, int repeat)
{
    unsigned long what = (unsigned long)key << 16 | row;
    int same = repeat && have_drum[part] && last_drum[part] == what;
    drum_step_t __far *s;

    if (drum_pool == NULL) return;
    last_drum[part] = what;
    have_drum[part] = 1;
    if (same) return;
    drum_trim(part, 1, 0);
    s = drum_push(part, 0);
    s->kind = UNDO_EDIT;
    s->key = (unsigned char)key;
    s->prog = *before;
    s->kit.own = NULL;
}

void undo_kit(int part, kit_ref_t before)
{
    drum_step_t __far *s;

    if (drum_pool == NULL) {
        engine_free_kit(&before);
        return;
    }
    have_drum[part] = 0;
    drum_trim(part, 1, 0);
    s = drum_push(part, 0);
    s->kind = UNDO_PICK;
    s->key = 0;
    s->kit = before;
    if (before.own != NULL) drop_older_kit(part, 0);
}

int undo_drum_take(int part, int redo, drum_step_t *s)
{
    ring_t *r = &rings[part][redo];

    if (drum_pool == NULL || r->count == 0) return 0;
    *s = *drum_at(part, redo, 1);
    r->next = (unsigned char)((r->next + UNDO_MAX - 1) % UNDO_MAX);
    r->count--;
    have_drum[part] = 0;
    return s->kind;
}

void undo_drum_put(int part, int onto_redo, const drum_step_t *s)
{
    if (drum_pool == NULL) return;   /* nothing was taken: a take without the block gives no step */
    *drum_push(part, onto_redo) = *s;
    if (holds_kit(s)) drop_older_kit(part, onto_redo);
}
