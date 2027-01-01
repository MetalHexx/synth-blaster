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

int undo_init(void)
{
    undo_done();
    pool = (step_t __far *)_fmalloc(sizeof(step_t) * PARTS * 2 * UNDO_MAX);
    return pool != NULL;
}

void undo_done(void)
{
    if (pool != NULL) _ffree(pool);
    pool = NULL;
    memset(undo_next, 0, sizeof undo_next);
    memset(undo_count, 0, sizeof undo_count);
    memset(redo_count, 0, sizeof redo_count);
    memset(have_key, 0, sizeof have_key);
}

void undo_break(int part)
{
    have_key[part] = 0;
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
