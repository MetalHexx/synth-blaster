/* SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_ENGINE_H
#define SYNBLAST_ENGINE_H

#include "../common/parse.h"

#define PARTS 16

/*
 * kind: ON 1 (cause 0 reuse, 1 free, 2 released, 3 held), OFF 2 (0 key, 1 pedal, 2 all-notes-off, 3 sensing),
 * FREE 3 (cause 0), CUT 4 (0 stolen, 1 all-sound-off).
 * part is 0-15 and note is the note as received. voice is 0-17; a four-op note names its pair's first voice.
 */
typedef struct { unsigned char kind, cause, part, note, voice, four; } engine_event_t;

typedef struct { unsigned char vol, expr, pan, sus; int bend; } engine_part_t;   /* pan: 'L', 'C' or 'R' */

/* Lab only: hears every event as it happens. NULL in normal use. */
extern void (*engine_on_event)(const engine_event_t *e);

/* Parts at defaults, every voice free, every pair two-op (104h = 0). */
void engine_init(void);

/* A completed message from the parser. */
void engine_message(const parse_msg_t *m);

/* Input bytes arrived, cable or feed: restarts the sensing timer. */
void engine_bytes_seen(unsigned long now);

/* Ends the fades whose time has come, then the sensing timeout. The only place FREE and sensing OFF happen. Once
   active sensing has been seen, 330 to 385 ms without a byte releases the held notes: a sender may leave 300 ms. */
void engine_poll(unsigned long now);

/* Every voice damped and keyed off at once, for quitting. */
void engine_silence(void);

/* Held notes of a part, sustained ones included. */
unsigned engine_part_notes(int part);

/* Voices of a part held or fading; a four-op note counts 2. */
unsigned engine_part_voices(int part);

/* Voices in use, 0-18. */
unsigned engine_voices_used(void);

unsigned engine_held_notes(void);

/* Note-ons with velocity above 0, the feed's included. */
unsigned long engine_notes(void);

unsigned long engine_sensing_timeouts(void);

void engine_part_state(int part, engine_part_t *out);

#endif
