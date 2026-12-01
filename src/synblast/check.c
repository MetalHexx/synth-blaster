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
#include "../common/show.h"
#include "engine.h"
#include "fm.h"
#include "input.h"
#include "sounds.h"

#define RECORD_BYTES 4u
#define LOG_RECORDS  16000u
#define LOG_BYTES    (LOG_RECORDS * RECORD_BYTES)
#define COUNT_BUSY   5u
#define COUNT_QUIET  17u
#define FEED_CHUNK   256u
#define DATA_LINE    64u

extern unsigned machine_status_word(void);
#pragma aux machine_status_word = "smsw ax" value [ax];

static unsigned char __far *event_log;
static unsigned log_len;
static unsigned long lost;
static unsigned long count_sent;
static unsigned long count_at;
static char body[200];

/* One event as `[kind << 4 | cause, part | four << 7, note, voice]`; counted as lost when the log is full. */
static void record_event(const engine_event_t *e)
{
    unsigned char record[RECORD_BYTES];

    if (log_len + RECORD_BYTES > LOG_BYTES) {
        lost++;
        return;
    }
    record[0] = (unsigned char)((e->kind << 4) | e->cause);
    record[1] = (unsigned char)(e->part | (e->four ? 0x80 : 0));
    record[2] = e->note;
    record[3] = e->voice;
    _fmemcpy(event_log + log_len, record, RECORD_BYTES);
    log_len += RECORD_BYTES;
}

int check_open(void)
{
    link_open();
    event_log = (unsigned char __far *)_fmalloc(LOG_BYTES);
    if (!event_log) {
        link_line("FAIL not enough memory for the event log");
        return 0;
    }
    engine_on_event = record_event;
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

void check_ready(unsigned port, unsigned irq)
{
    char boot[16];

    read_boot(boot, sizeof boot);
    sprintf(body, "READY prog=SYNBLAST route=MPU chip=3 irq=%u port=%X boot=%s v86=%d ver=" SYNBLAST_VERSION, irq, port,
            boot, (machine_status_word() & 1) != 0);
    link_line(body);
    count_sent = 0;
    count_at = clock_now();
}

int check_poll(void)
{
    unsigned long bytes = input_cable_bytes();

    if ((bytes != count_sent && clock_elapsed(count_at, COUNT_BUSY)) || clock_elapsed(count_at, COUNT_QUIET)) {
        sprintf(body, "COUNT %lu", bytes);
        link_line(body);
        count_sent = bytes;
        count_at = clock_now();
    }
    return link_stop_requested();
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

/* Bit p set when part p's sound is four-operator. */
static unsigned four_op_mask(void)
{
    unsigned mask = 0;
    unsigned p;

    for (p = 0; p < PARTS; p++) {
        if (sounds[p].ops == 4) mask |= 1u << p;
    }
    return mask;
}

void check_report(void)
{
    engine_part_t state;
    unsigned char chunk[DATA_LINE];
    char text[81];
    unsigned at;
    unsigned n;
    unsigned row;
    int p;

    sprintf(body, "RESULT bytes=%lu overrun=%lu lost=%lu errors=%lu polled=0", input_cable_bytes(), ring_overruns(), lost,
            parse_errors());
    link_line(body);
    sprintf(body, "ENGINE notes=%lu voices=%u held=%u keyon=%u sensing=%lu feed=%lu four=%u", engine_notes(),
            engine_voices_used(), engine_held_notes(), keyed_on(), engine_sensing_timeouts(), input_feed_bytes(),
            four_op_mask());
    link_line(body);
    for (p = 0; p < PARTS; p++) {
        engine_part_state(p, &state);
        sprintf(body, "CHAN ch=%d vol=%u expr=%u pan=%c bend=%d sus=%u", p + 1, state.vol, state.expr, state.pan,
                state.bend, state.sus);
        link_line(body);
    }
    for (row = 0; row < screen_rows(); row++) {
        screen_text(row, text, sizeof text);
        sprintf(body, "SCREEN %s", text);
        link_line(body);
    }
    for (at = 0; at < log_len; at += n) {
        n = log_len - at < DATA_LINE ? log_len - at : DATA_LINE;
        _fmemcpy(chunk, event_log + at, n);
        link_hex("DATA", chunk, n);
    }
    sprintf(body, "END crc=%08lX", crc32_far(event_log, log_len));
    link_line(body);
}
