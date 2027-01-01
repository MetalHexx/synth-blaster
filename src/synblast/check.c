#include <malloc.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "check.h"
#include "version.h"
#include "../common/clock.h"
#include "../common/crc32.h"
#include "../common/isr.h"
#include "../common/link.h"
#include "../common/parse.h"
#include "engine.h"
#include "fm.h"
#include "input.h"
#include "meter.h"
#include "setup.h"
#include "sounds.h"
#include "ui.h"
#include "video.h"

#define RECORD_BYTES 5u
#define LOG_RECORDS  12800u
#define LOG_BYTES    (LOG_RECORDS * RECORD_BYTES)
#define COUNT_BUSY   5u
#define COUNT_QUIET  17u
#define FEED_CHUNK   256u
#define DATA_LINE    64u
#define MARK_KIND    5
#define MARK_SNAPSHOT 0
#define MARK_EDIT    1
#define SNAP_CC      102
#define EDIT_CC      103
#define DRUM_KEY_CC  104
#define DRUM_KEY     36      /* the drum a scripted edit works on until DRUM_KEY_CC names another */
#define SNAP_MAX     120u
#define SNAP_REGS    0x200u
#define SNAP_BYTES   (1u + SNAP_REGS)
#define QUIT_TAG     255
#define SHOT_NAME    8u
#define LAYER_BYTES  (10u + 4u * P_COUNT)
#define SHOT_CELLS   (VIDEO_ROWS * VIDEO_COLS)   /* in the back buffer, and again in the card's memory */
#define SHOT_ROWS    (2u * VIDEO_ROWS)
#define RUN_BYTES    3u      /* of a packed shot: a count, then the cell it counts */

extern unsigned machine_status_word(void);
#pragma aux machine_status_word = "smsw ax" value [ax];

static unsigned char __far *event_log;
/* The back buffer, then the card's screen memory, VIDEO_BYTES each, taken together: report A's, and in phase B the shot
   being packed or sent. */
static unsigned char __far *cells;
static unsigned char __far *snapshots;   /* SNAP_MAX slots of a tag byte and the registers */
static unsigned char __far *quit_snapshot;   /* one more slot, which phase B keeps */
static unsigned snap_count;
static unsigned char drum_key[PARTS];   /* the drum of each channel that a scripted edit works on */
static unsigned log_len;
static unsigned long lost;
static unsigned long count_sent;
static unsigned long count_at;
static char body[200];
static int keys_phase;      /* phase B of a key script: an S counts for an AWAIT */
static unsigned stops;      /* the S's the host has sent in phase B and the script has not used */
static unsigned shot_count;
static char shot_name[CHECK_MAX_SHOTS][SHOT_NAME + 1u];
static unsigned char __far *shot_runs[CHECK_MAX_SHOTS];    /* each shot's read-back, packed */

/* Appends one record to the event log; counted as lost when the log is full. */
static void put_record(unsigned char first, unsigned char second, unsigned char third, unsigned char fourth,
                       unsigned char fifth)
{
    unsigned char record[RECORD_BYTES];

    if (log_len + RECORD_BYTES > LOG_BYTES) {
        lost++;
        return;
    }
    record[0] = first;
    record[1] = second;
    record[2] = third;
    record[3] = fourth;
    record[4] = fifth;
    _fmemcpy(event_log + log_len, record, RECORD_BYTES);
    log_len += RECORD_BYTES;
}

/* One event as `[kind << 4 | cause, part | shape << 4, note, voice, voice2]`. */
static void record_event(const engine_event_t *e)
{
    put_record((unsigned char)((e->kind << 4) | e->cause), (unsigned char)(e->part | (e->shape << 4)), e->note,
               e->voice, e->voice2);
}

/* A MARK record: the lab's own, with no shape and no voice. */
static void put_mark(int cause, int channel, unsigned char value)
{
    put_record((unsigned char)((MARK_KIND << 4) | cause), (unsigned char)channel, value, 0, NO_VOICE);
}

/* The register copy, tagged, into the slot at `at`. */
static void save_registers(unsigned char __far *at, unsigned char tag)
{
    unsigned reg;

    at[0] = tag;
    for (reg = 0; reg < SNAP_REGS; reg++) at[1 + reg] = fm_reg(reg);
}

/* Scripted edit `k` of what channel `part` plays, its working program or, on drums, the drum on its `drum_key`: logs its
   MARK, then applies it through engine_set_program or engine_set_drum, whose OFF events follow the MARK. Edits 0-10 change
   layer 1 (7 the program's octave) and 11 puts back what the part last picked, from its bank or factory kit; 14-17 change
   layer 2 and so nothing on a one-layer sound; 18 turns Sustained on on layer 1's last operator, which is always heard. An
   unknown `k`, or a key with no drum, logs its MARK and changes nothing. */
static void scripted_edit(int part, unsigned char k)
{
    program_t copy;
    Layer *first = &copy.layer[0];
    Layer *second = &copy.layer[1];
    int two;
    int key = drum_key[part];
    engine_part_t state;

    put_mark(MARK_EDIT, part, k);
    engine_part_state(part, &state);
    if (!state.drums) copy = *engine_program(part);
    else if (!engine_drum(part, key, &copy)) return;
    two = copy.layers == 2;
    switch (k) {
    case 0: first->v.op[0].v[P_OL] = 20; break;
    case 1: first->v.op[1].v[P_AR] = 9; break;
    case 2: first->v.op[1].v[P_RR] = 3; break;
    case 3: first->v.op[0].v[P_WAVE] = 4; break;
    case 4: first->v.op[0].v[P_MULT] = 3; break;
    case 5: first->v.fb = 6; break;
    case 6: first->v.conn = 1; break;
    case 7: copy.octave = 1; break;
    case 8: layer_set_ops(first, 4); break;
    case 9: layer_set_ops(first, 2); break;
    case 10: if (first->ops == 4) first->v.op[3].v[P_OL] = 50; break;
    case 11:
        if (state.drums) copy = engine_kit(part)->drums[key - engine_kit(part)->low];
        else copy = *bank_program(state.bank, state.number);
        break;
    case 12: program_add_layer(&copy); break;
    case 13: program_remove_layer(&copy); break;
    case 14: if (two) second->detune = -7; break;
    case 15: if (two) second->interval = 7; break;
    case 16: if (two) layer_set_ops(second, 4); break;
    case 17: if (two) second->v.op[1].v[P_OL] = 40; break;
    case 18: first->v.op[first->ops - 1].v[P_SUS] = 1; break;
    default: return;
    }
    if (!state.drums) engine_set_program(part, &copy);
    else if (!engine_set_drum(part, key, &copy)) link_line("FAIL not enough memory for a drum edit");
}

/* A control change 102 stores a snapshot, a 103 applies a scripted edit and a 104 names the drum it works on, all after
   the engine, which ignores them, has seen the message. The MARK goes in the log first, so the log orders every FREE and
   every edit's events against every snapshot. */
static void on_message(const parse_msg_t *m)
{
    if (m->kind != PARSE_CHANNEL || (m->status & 0xF0) != 0xB0) return;
    if (m->d0 == SNAP_CC) {
        put_mark(MARK_SNAPSHOT, m->status & 0x0F, m->d1);
        if (snap_count < SNAP_MAX) save_registers(snapshots + snap_count++ * SNAP_BYTES, m->d1);
    } else if (m->d0 == EDIT_CC) {
        scripted_edit(m->status & 0x0F, m->d1);
    } else if (m->d0 == DRUM_KEY_CC) {
        drum_key[m->status & 0x0F] = m->d1;
    }
}

int check_open(void)
{
    link_open();
    event_log = (unsigned char __far *)_fmalloc(LOG_BYTES);
    if (!event_log) {
        link_line("FAIL not enough memory for the event log");
        return 0;
    }
    snapshots = (unsigned char __far *)_fmalloc(SNAP_MAX * SNAP_BYTES);
    quit_snapshot = (unsigned char __far *)_fmalloc(SNAP_BYTES);
    if (!snapshots || !quit_snapshot) {
        link_line("FAIL not enough memory for the register snapshots");
        return 0;
    }
    cells = (unsigned char __far *)_fmalloc(2u * VIDEO_BYTES);
    if (!cells) {
        link_line("FAIL not enough memory for the screen read-back");
        return 0;
    }
    memset(drum_key, DRUM_KEY, sizeof drum_key);
    engine_on_event = record_event;
    input_on_message = on_message;
    return 1;
}

void check_refuse(const char *message)
{
    sprintf(body, "REFUSE %s", message);
    link_line(body);
}

void check_feed(const char *path)
{
    FILE *f = fopen(path, "rb");
    unsigned char chunk[FEED_CHUNK];
    size_t n;

    if (!f) {
        sprintf(body, "FAIL cannot read %s", path);
        link_line(body);
        exit(1);
    }
    while ((n = fread(chunk, 1, sizeof chunk, f)) != 0) {
        input_bytes(chunk, (unsigned)n, 0);
        input_service();
    }
    fclose(f);
}

/* The SBBOOT variable as one short printable word, or "?". */
static void read_boot(char *boot, unsigned size)
{
    const char *value = getenv("SBBOOT");
    unsigned n = 0;

    strcpy(boot, "?");
    if (!value) return;
    while (*value && n < size - 1u) {
        boot[n++] = (char)(*value > ' ' && *value < 0x7F ? *value : '_');
        value++;
    }
    if (n) boot[n] = '\0';
}

void check_ready(int route, unsigned port, unsigned irq)
{
    char boot[16];

    read_boot(boot, sizeof boot);
    sprintf(body, "READY prog=SYNBLAST route=%s chip=3 irq=%u port=%X boot=%s v86=%d ver=" SYNBLAST_VERSION,
            route == INPUT_SB ? "SB" : "MPU", irq, port, boot, (machine_status_word() & 1) != 0);
    link_line(body);
    count_sent = 0;
    count_at = clock_now();
}

void check_setup_ready(const setup_state_t *st)
{
    char boot[16];

    read_boot(boot, sizeof boot);
    sprintf(body, "SETUP prog=SYNBLAST mpu=%X mpuok=%d sb=%X sbok=%d boot=%s v86=%d ver=" SYNBLAST_VERSION, st->port[0],
            st->state[0] == SETUP_OK, st->port[1], st->state[1] == SETUP_OK, boot, (machine_status_word() & 1) != 0);
    link_line(body);
}

void check_setup_chose(int route, int by, int saved)
{
    sprintf(body, "CHOSE route=%s by=%s saved=%d", route == INPUT_SB ? "SB" : "MPU",
            by == SETUP_BY_NOTE ? "note" : (by == SETUP_BY_MOUSE ? "mouse" : "key"), saved != 0);
    link_line(body);
}

int check_poll(void)
{
    unsigned long bytes = input_cable_bytes();
    int stop;

    if ((bytes != count_sent && clock_elapsed(count_at, COUNT_BUSY)) || clock_elapsed(count_at, COUNT_QUIET)) {
        sprintf(body, "COUNT %lu", bytes);
        link_line(body);
        meter_skip();   /* the polled UART holds the program for about 1.7 ms: a lab cost, not the player's */
        count_sent = bytes;
        count_at = clock_now();
    }
    stop = link_stop_requested();
    if (keys_phase) {
        if (stop) stops++;
        return 0;
    }
    return stop;
}

/* Voices whose B0h copy has the key-on bit. */
static unsigned keyed_on(void)
{
    unsigned count = 0;
    int v;

    for (v = 0; v < FM_VOICES; v++) {
        if (fm_reg(fm_ch_reg(0xB0, v)) & FM_KEY_ON) count++;
    }
    return count;
}

/* Bit p set when part p's program has `bit` of program_shape. */
static unsigned shape_mask(unsigned bit)
{
    unsigned mask = 0;
    unsigned p;

    for (p = 0; p < PARTS; p++) {
        if (program_shape(engine_program((int)p)) & bit) mask |= 1u << p;
    }
    return mask;
}

/* `label` and the VIDEO_BYTES at `from`, as 64-byte lines. */
static void send_cells(const char *label, const unsigned char __far *from)
{
    unsigned char chunk[DATA_LINE];
    unsigned at;
    unsigned n;

    for (at = 0; at < VIDEO_BYTES; at += n) {
        n = VIDEO_BYTES - at < DATA_LINE ? VIDEO_BYTES - at : DATA_LINE;
        _fmemcpy(chunk, from + at, n);
        link_hex(label, chunk, n);
    }
}

/* The slot at `at` as SNAP and 8 REGS lines. */
static void send_snapshot(const unsigned char __far *at)
{
    unsigned char chunk[DATA_LINE];
    unsigned offset;

    sprintf(body, "SNAP tag=%u", at[0]);
    link_line(body);
    for (offset = 0; offset < SNAP_REGS; offset += DATA_LINE) {
        _fmemcpy(chunk, at + 1 + offset, DATA_LINE);
        link_hex("REGS", chunk, DATA_LINE);
    }
}

/* The 58-byte record of layer `k` of `p`: octave, fixed, layers, curve, trim, ops, detune, interval, conn, fb, then
   each operator's values in P_* order. */
static void layer_record(const program_t *p, int k, unsigned char *out)
{
    const Layer *l = &p->layer[k];
    unsigned op;

    out[0] = (unsigned char)p->octave;
    out[1] = p->fixed;
    out[2] = p->layers;
    out[3] = p->curve;
    out[4] = p->trim;
    out[5] = l->ops;
    out[6] = (unsigned char)l->detune;
    out[7] = (unsigned char)l->interval;
    out[8] = l->v.conn;
    out[9] = l->v.fb;
    for (op = 0; op < 4; op++) memcpy(out + 10 + op * P_COUNT, l->v.op[op].v, P_COUNT);
}

/* DRUM <ch>.<key>.<layer> for each layer of each edited drum, of every channel. */
static void send_drums(void)
{
    unsigned char record[LAYER_BYTES];
    char label[24];
    program_t drum;
    int p;
    int key;
    int layer;

    for (p = 0; p < PARTS; p++) {
        for (key = 0; key < 128; key++) {
            if (!engine_drum_edited(p, key) || !engine_drum(p, key, &drum)) continue;
            for (layer = 0; layer < drum.layers; layer++) {
                layer_record(&drum, layer, record);
                sprintf(label, "DRUM %d.%d.%d", p + 1, key, layer + 1);
                link_hex(label, record, LAYER_BYTES);
            }
        }
    }
}

/* RESULT, ENGINE, a CHAN for each part and the edited drums, as they are now. */
static void send_counters(void)
{
    engine_part_t state;
    int p;

    sprintf(body, "RESULT bytes=%lu overrun=%lu lost=%lu errors=%lu polled=%lu", input_cable_bytes(), ring_overruns(), lost,
            parse_errors(), ring_polled());
    link_line(body);
    sprintf(body, "ENGINE notes=%lu voices=%u held=%u keyon=%u sensing=%lu feed=%lu four=%u four2=%u layered=%u wait=%lu",
            engine_notes(), engine_voices_used(), engine_held_notes(), keyed_on(), engine_sensing_timeouts(),
            input_feed_bytes(), shape_mask(SHAPE_FOUR), shape_mask(SHAPE_FOUR << 1), shape_mask(SHAPE_LAYERED),
            meter_max_us());
    link_line(body);
    for (p = 0; p < PARTS; p++) {
        engine_part_state(p, &state);
        sprintf(body, "CHAN ch=%d vol=%u expr=%u pan=%c bend=%d range=%u sus=%u xfade=%u mute=%u bank=%u pgm=%u edited=%u"
                " drums=%u unsaved=%u", p + 1, state.vol, state.expr, state.pan, state.bend, state.range, state.sus,
                state.xfade, state.mute, state.bank, state.number, state.edited, state.drums, state.unsaved);
        link_line(body);
    }
    send_drums();
}

void check_report(void)
{
    unsigned char chunk[DATA_LINE];
    char text[81];
    unsigned at;
    unsigned n;
    unsigned row;
    unsigned slot;

    /* Taken first: the last frame has been flushed and nothing draws after it. */
    video_capture(cells, cells + VIDEO_BYTES);
    send_counters();
    for (row = 0; row < VIDEO_ROWS; row++) {
        video_row_text(row, text, sizeof text);
        sprintf(body, "SCREEN %s", text);
        link_line(body);
    }
    sprintf(body, "VIDEO mode=%d mono=%d card=%d blocks=%d", video_mode(), video_mono() != 0, video_mono_card() != 0,
            video_block_lines());
    link_line(body);
    send_cells("CELLS back", cells);
    send_cells("CELLS card", cells + VIDEO_BYTES);
    for (at = 0; at < log_len; at += n) {
        n = log_len - at < DATA_LINE ? log_len - at : DATA_LINE;
        _fmemcpy(chunk, event_log + at, n);
        link_hex("DATA", chunk, n);
    }
    for (slot = 0; slot < snap_count; slot++) send_snapshot(snapshots + slot * SNAP_BYTES);
}

void check_begin_keys(void)
{
    engine_on_event = NULL;
    input_on_message = NULL;
    _ffree(event_log);
    event_log = NULL;
    log_len = 0;
    _ffree(snapshots);
    snapshots = NULL;
    snap_count = 0;
    keys_phase = 1;
}

int check_take_stop(void)
{
    if (stops == 0) return 0;
    stops--;
    return 1;
}

/* Turns row `row` of the card's half of `cells` into its difference from the back buffer's, or back again. A colour
   card differs nowhere, so its half of a shot packs to one run a row. */
static void flip_card_row(unsigned row)
{
    unsigned __far *back = (unsigned __far *)cells + row * VIDEO_COLS;
    unsigned col;

    for (col = 0; col < VIDEO_COLS; col++) back[SHOT_CELLS + col] ^= back[col];
}

/* Packs `cells` into runs at `to`, or only counts them when `to` is NULL, serving MIDI after each row as a draw does.
   Returns the bytes. */
static unsigned pack_shot(unsigned char __far *to)
{
    const unsigned __far *from = (const unsigned __far *)cells;
    unsigned bytes = 0;
    unsigned row;
    unsigned col;
    unsigned run;

    for (row = 0; row < SHOT_ROWS; row++, from += VIDEO_COLS) {
        for (col = 0; col < VIDEO_COLS; col += run, bytes += RUN_BYTES) {
            for (run = 1; col + run < VIDEO_COLS && from[col + run] == from[col]; run++) {}
            if (to) {
                to[bytes] = (unsigned char)run;
                *(unsigned __far *)(to + bytes + 1) = from[col];
            }
        }
        ui_yield();
    }
    return bytes;
}

/* The runs at `from` back into `cells`. */
static void unpack_shot(const unsigned char __far *from)
{
    unsigned __far *to = (unsigned __far *)cells;
    unsigned at = 0;
    unsigned run;

    while (at < 2u * SHOT_CELLS) {
        for (run = from[0]; run; run--) to[at++] = *(const unsigned __far *)(from + 1);
        from += RUN_BYTES;
    }
}

int check_shot(const char *name)
{
    unsigned char __far *at;
    unsigned row;

    video_capture(cells, cells + VIDEO_BYTES);
    for (row = 0; row < VIDEO_ROWS; row++) {
        flip_card_row(row);
        ui_yield();
    }
    at = (unsigned char __far *)_fmalloc(pack_shot(NULL));
    if (!at) {
        sprintf(body, "FAIL not enough memory for shot %s", name);
        link_line(body);
        return 0;
    }
    pack_shot(at);
    strcpy(shot_name[shot_count], name);
    shot_runs[shot_count++] = at;
    return 1;
}

void check_report_keys(void)
{
    unsigned char record[LAYER_BYTES];
    char label[24];
    unsigned k;
    unsigned row;
    int p;
    int layer;

    send_counters();
    for (p = 0; p < PARTS; p++) {
        const program_t *program = engine_program(p);

        for (layer = 0; layer < program->layers; layer++) {
            layer_record(program, layer, record);
            sprintf(label, "PROGRAM %d.%d", p + 1, layer + 1);
            link_hex(label, record, LAYER_BYTES);
        }
    }
    for (k = 0; k < shot_count; k++) {
        unpack_shot(shot_runs[k]);
        for (row = 0; row < VIDEO_ROWS; row++) flip_card_row(row);
        sprintf(label, "CELLS %s.back", shot_name[k]);
        send_cells(label, cells);
        sprintf(label, "CELLS %s.card", shot_name[k]);
        send_cells(label, cells + VIDEO_BYTES);
    }
}

void check_end(void)
{
    sprintf(body, "END crc=%08lX", crc32_far(event_log, log_len));
    link_line(body);
}

void check_finish(void)
{
    save_registers(quit_snapshot, QUIT_TAG);
    send_snapshot(quit_snapshot);
    check_end();
}
