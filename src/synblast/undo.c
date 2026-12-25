/* SPDX-License-Identifier: MIT */
#include <malloc.h>
#include <stddef.h>
#include <string.h>

#include "engine.h"
#include "undo.h"

/* Channel p's undo snapshots are pool[p * 2 * UNDO_MAX ...] and its redo snapshots the UNDO_MAX after them. */
static program_t __far *pool;
static int undo_count[PARTS];
static int redo_count[PARTS];
static unsigned last_key[PARTS];
static int have_key[PARTS];

static program_t __far *undo_of(int part)
{
    return pool + part * 2 * UNDO_MAX;
}

static program_t __far *redo_of(int part)
{
    return undo_of(part) + UNDO_MAX;
}

int undo_init(void)
{
    undo_done();
    pool = (program_t __far *)_fmalloc(sizeof(program_t) * PARTS * 2 * UNDO_MAX);
    return pool != NULL;
}

void undo_done(void)
{
    if (pool != NULL) _ffree(pool);
    pool = NULL;
    memset(undo_count, 0, sizeof undo_count);
    memset(redo_count, 0, sizeof redo_count);
    memset(have_key, 0, sizeof have_key);
}

int undo_ready(void)
{
    return pool != NULL;
}

void undo_break(int part)
{
    have_key[part] = 0;
}

void undo_edit(int part, const program_t *before, unsigned key, int repeat)
{
    int same = repeat && have_key[part] && last_key[part] == key;
    program_t __far *u;

    if (pool == NULL) return;
    last_key[part] = key;
    have_key[part] = 1;
    if (same) return;
    u = undo_of(part);
    if (undo_count[part] == UNDO_MAX) {
        _fmemmove(u, u + 1, sizeof(program_t) * (UNDO_MAX - 1));
        undo_count[part]--;
    }
    u[undo_count[part]++] = *before;
    redo_count[part] = 0;
}

int undo_undo(int part, program_t *cur)
{
    if (pool == NULL || undo_count[part] == 0) return 0;
    redo_of(part)[redo_count[part]++] = *cur;
    *cur = undo_of(part)[--undo_count[part]];
    have_key[part] = 0;
    return 1;
}

int undo_redo(int part, program_t *cur)
{
    if (pool == NULL || redo_count[part] == 0) return 0;
    undo_of(part)[undo_count[part]++] = *cur;
    *cur = redo_of(part)[--redo_count[part]];
    have_key[part] = 0;
    return 1;
}
