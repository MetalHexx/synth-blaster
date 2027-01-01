/* SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_ENGINE_H
#define SYNBLAST_ENGINE_H

#include "../common/parse.h"
#include "bank.h"
#include "sounds.h"

#define PARTS 16

/*
 * One event per note, whatever its layers.
 * kind: ON 1 (cause 0 reuse, 1 free, 2 released, 3 held), OFF 2 (0 key, 1 pedal, 2 all-notes-off, 3 sensing, 4 edit,
 * 5 pick),
 * FREE 3 (cause 0), CUT 4 (0 stolen, 1 all-sound-off).
 * part is 0-15 and note is the note as received.
 * voice: layer 1's first voice, which names the note. voice2: layer 2's, or NO_VOICE. shape: program_shape's bits.
 * Voices are 0-17; a four-op layer names its pair's first voice.
 */
#define NO_VOICE 0xFF
typedef struct { unsigned char kind, cause, part, note, voice, shape, voice2; } engine_event_t;

/* The layer crossfader and mutes, sent through engine_message as volume and pan are. On CC_XFADE, XFADE_CENTRE is both
   layers full; toward 0 layer 2 fades on the curve of channel volume, toward 127 layer 1, and at the end it is silent.
   64 or more on CC_MUTE1 or CC_MUTE2 mutes layer 1 or 2, less unmutes. On a one-layer program CC_XFADE and CC_MUTE2 are
   ignored and CC_MUTE1 silences the channel. */
#define CC_XFADE 80
#define CC_MUTE1 81
#define CC_MUTE2 82
#define XFADE_CENTRE 64

/* pan: 'L', 'C' or 'R'. xfade: the layer crossfader, 0-127. mute: bit k set while layer k + 1 is muted. */
typedef struct {
    unsigned char vol, expr, pan, sus, xfade, mute;
    int bend;
    unsigned char range;          /* the pitch bend's reach each way, in semitones: 0-24, set by RPN 0 */
    unsigned char bank, number;   /* the program picked last, both from 0 */
    unsigned char edited;         /* the working program differs from it */
} engine_part_t;

/* Lab only: hears every event as it happens. NULL in normal use. */
extern void (*engine_on_event)(const engine_event_t *e);

/* Parts at defaults, each on its program of the Default multi (bank_default, in the first factory bank), channel 10 at
   volume 0 and the others at 100, every voice free, every pair two-op (104h = 0). */
void engine_init(void);

/* The working program of a part: what its next notes and its sounding voices use, but for those a pick left behind. */
const program_t *engine_program(int part);

/* Puts program `number` (0-127) of `bank` on a part; a bank that doesn't exist gives F1's. Nothing at all happens when the
   part already holds that program unedited, except that `bank` is what its next program change uses.
   Otherwise, after engine_on_pick: the part's held notes, sustained ones included, are released as a key-off would (OFF,
   cause 5) and fade by the old program; every sounding note of the part is left behind; the new program is copied in;
   the mutes are cleared and the crossfader centred. Cuts nothing; no other part is touched, and volume, expression,
   position, bend, bend range and pedal stay.
   A note left behind keeps the sound it had until it ends, whatever program comes back: no edit, bend, volume,
   expression, position or note-on for its key reaches it. Only a mute or a crossfader end still silences it, and nothing
   gives a silenced voice of it its output bits back. */
void engine_pick(int part, int bank, int number);

/* The same change of program, to a program of the caller's own that came from slot `from`: undo, and the sound list's Esc.
   Nothing happens when both are what the part has. Never calls engine_on_pick. */
void engine_restore(int part, const program_t *p, slot_t from);

/* Called by engine_pick just before it replaces a program, with what the part had. NULL until the interface sets it. */
extern void (*engine_on_pick)(int part, const program_t *before, slot_t from);

/* Replaces a part's working program and makes the chip follow at once, and works out `edited` again.
   The program must be valid, as sounds.h says (1 or 2 layers, layer 2 all zero with 1, ops 2 or 4, octave -4 to +3,
   detune and interval within their limits): the engine does not check it, and whoever edits it keeps it so.
   Same shape (program_shape unchanged): every voice the part owns, held, sustained or fading, of both layers, gets every
   operator register, C0h (FB/CNT and its output bits: the part's position, or none on a muted or faded-out layer) and
   its pitch, keeping its key-on bit and its loudness (velocity, volume, expression, crossfader); a fading note's fade
   time is worked out again from the new program, still counted from its key-off.
   New shape (a layer switched between 2 and 4 ops, or a layer added or removed): the part's held notes, sustained ones
   included, are released whole as a key-off would (OFF, cause 4) and fade with the old shape; the next note takes the
   new one. Cuts nothing; no other part is touched. A note still fading in the old shape is left alone until a later edit
   makes its shape match again; that edit then rewrites it, as an edit with the shape unchanged does. Only a mute or a
   crossfader end still reaches its output bits. A note left behind by engine_pick is never rewritten.
   From two layers to one, layer 2's mute is cleared and the crossfader centred. The removed layer's voices, still fading,
   are not made audible by that or by any later controller; a muted channel silences them. */
void engine_set_program(int part, const program_t *p);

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

/* Voices of a part held or fading; a four-op layer counts 2, and both layers count. */
unsigned engine_part_voices(int part);

/* Voices in use, 0-18. */
unsigned engine_voices_used(void);

unsigned engine_held_notes(void);

/* Note-ons with velocity above 0, the feed's included. */
unsigned long engine_notes(void);

unsigned long engine_sensing_timeouts(void);

void engine_part_state(int part, engine_part_t *out);

#endif
