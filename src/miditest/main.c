/*
 * MIDITEST: takes MIDI on the card's interrupt, over the MPU-401 or Sound Blaster MIDI, and
 * reports what arrived. A throwaway lab tool: silent, nothing it plays. With /CHECK it reports to
 * the host over COM1 instead of waiting for a person.
 */
#include <bios.h>
#include <ctype.h>
#include <malloc.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "version.h"
#include "../common/card.h"
#include "../common/clock.h"
#include "../common/crc32.h"
#include "../common/isr.h"
#include "../common/link.h"
#include "../common/parse.h"
#include "../common/show.h"

#define REC_SIZE      60000u
#define SHOW_BACKLOG  300u
#define COUNT_BUSY    5u
#define COUNT_QUIET   17u
#define STATUS_TICKS  1u

static const char banner[] = "MIDITEST " SYNBLAST_VERSION;

extern unsigned machine_status_word(void);
#pragma aux machine_status_word = "smsw ax" value [ax];

static struct {
    int route;
    int check;
    const char *log;
    const char *attach;
} opt = { -1, 0, NULL, NULL };

static blaster_t card;
static int route;
static unsigned io;
static unsigned char __far *record;
static unsigned rec_len;
static unsigned long total;
static unsigned long lost;
static unsigned long not_shown;
static unsigned char chunk[256];
static char body[200];
static char boot[16] = "?";

static int installed;
static int card_on;
static int listening;

static void cleanup(void)
{
    if (listening) {
        isr_mute();
        listening = 0;
    }
    if (card_on) {
        if (route == ROUTE_MPU)
            mpu_stop(io);
        else
            sb_midi_stop(io);
        card_on = 0;
    }
    if (installed) {
        isr_remove();
        installed = 0;
    }
    isr_unhook_break();
}

static void fail(int code, const char *why)
{
    cleanup();
    screen_close();
    printf("MIDITEST: %s\n", why);
    if (opt.check) {
        sprintf(body, "FAIL %s", why);
        link_line(body);
    }
    exit(code);
}

static void usage(void)
{
    puts(banner);
    puts("Shows and records the MIDI that arrives on the Sound Blaster's interrupt.");
    puts("");
    puts("MIDITEST [/MPU | /SB] [/CHECK] [/LOG=file] [/ATTACH=file] [/?]");
    puts("");
    puts("  /MPU           read the MPU-401 (the default when BLASTER has a P)");
    puts("  /SB            read Sound Blaster MIDI (the default when it has none)");
    puts("  /CHECK         talk to the host on COM1 instead of waiting for Esc");
    puts("  /LOG=file      write the first 60000 bytes received to file on exit");
    puts("  /ATTACH=file   with /CHECK, send file to the host with the report");
}

static int is_option(const char *arg, const char *name)
{
    return arg[0] == '/' && stricmp(arg + 1, name) == 0;
}

static const char *option_value(const char *arg, const char *name)
{
    size_t n = strlen(name);

    if (arg[0] == '/' && strnicmp(arg + 1, name, n) == 0 && arg[1 + n] == '=' && arg[2 + n])
        return arg + 2 + n;
    return NULL;
}

static void parse_args(int argc, char **argv)
{
    int i;

    for (i = 1; i < argc; i++) {
        const char *arg = argv[i];

        if (is_option(arg, "?")) {
            usage();
            exit(0);
        } else if (is_option(arg, "MPU") && opt.route != ROUTE_SB) {
            opt.route = ROUTE_MPU;
        } else if (is_option(arg, "SB") && opt.route != ROUTE_MPU) {
            opt.route = ROUTE_SB;
        } else if (is_option(arg, "CHECK")) {
            opt.check = 1;
        } else if (option_value(arg, "LOG")) {
            opt.log = option_value(arg, "LOG");
        } else if (option_value(arg, "ATTACH")) {
            opt.attach = option_value(arg, "ATTACH");
        } else {
            printf("MIDITEST: cannot use '%s'\n", arg);
            usage();
            exit(2);
        }
    }
}

/* The SBBOOT variable for the screen and the host: one short word, or "?". */
static void read_boot(void)
{
    const char *value = getenv("SBBOOT");
    unsigned n = 0;

    if (!value)
        return;
    while (*value && n < sizeof boot - 1) {
        boot[n++] = (char)(*value > ' ' && *value < 0x7F ? *value : '_');
        value++;
    }
    if (n)
        boot[n] = '\0';
}

static void draw_header(unsigned dsp_major, unsigned dsp_minor, int v86)
{
    char text[80];

    sprintf(text, "%s    %s", banner, opt.check ? "/CHECK: reporting on COM1" : "Esc quits");
    screen_header(0, text);
    sprintf(text, "Card: %s (T%u)  DSP %u.%02u  DMA %u/%u", blaster_type_name(card.type), card.type,
            dsp_major, dsp_minor, card.dma, card.hdma);
    screen_header(1, text);
    sprintf(text, "Route: %s %Xh  IRQ %u  Boot: %s  V86: %s", route == ROUTE_MPU ? "MPU-401" : "Sound Blaster",
            io, card.irq, boot, v86 ? "yes" : "no");
    screen_header(2, text);
    memset(text, '-', 78);
    text[78] = '\0';
    screen_header(3, text);
}

static void draw_status(void)
{
    unsigned long overruns = ring_overruns();

    sprintf(body, "Bytes %lu  Msgs %lu  SysEx %lu  Overruns %lu  Lost %lu  Errors %lu", total,
            parse_messages(), parse_sysex(), overruns, lost, parse_errors());
    if (route == ROUTE_SB)
        sprintf(body + strlen(body), "  Polled %lu", ring_polled());
    screen_status(body);
}

static void flush_not_shown(void)
{
    if (!not_shown)
        return;
    sprintf(body, "... %lu messages not shown", not_shown);
    screen_line(body);
    not_shown = 0;
}

/* Prints the message just parsed, or counts it when the screen is more than a few hundred bytes behind. */
static void show_message(unsigned backlog)
{
    if (backlog > SHOW_BACKLOG) {
        not_shown++;
        return;
    }
    flush_not_shown();
    screen_line(parse_describe());
}

static void consume(unsigned count)
{
    unsigned i;

    for (i = 0; i < count; i++) {
        total++;
        if (rec_len < REC_SIZE)
            record[rec_len++] = chunk[i];
        else
            lost++;
        if (parse_feed(chunk[i]))
            show_message(ring_pending() + (count - i - 1u));
    }
}

/* Takes everything in the ring, and on the Sound Blaster route in the DSP, into the record. */
static void drain(void)
{
    unsigned n;

    if (route == ROUTE_SB)
        dsp_poll();
    while ((n = ring_take(chunk, sizeof chunk)) != 0)
        consume(n);
}

/* 0 to keep going, 1 for Esc in hand mode, 2 for Ctrl+C or Ctrl+Break. */
static int quit_requested(void)
{
    unsigned key;

    if (isr_break_seen())
        return 2;
    while (_bios_keybrd(_KEYBRD_READY)) {
        key = _bios_keybrd(_KEYBRD_READ) & 0xFF;
        if (key == 0x03)
            return 2;
        if (key == 0x1B && !opt.check)
            return 1;
    }
    return 0;
}

static const char *base_name(const char *path)
{
    const char *p;
    const char *name = path;

    for (p = path; *p; p++) {
        if (*p == '\\' || *p == '/' || *p == ':')
            name = p + 1;
    }
    return name;
}

static void send_attachment(void)
{
    FILE *f = fopen(opt.attach, "rb");
    const char *name = base_name(opt.attach);
    char label[24];
    unsigned char bytes[64];
    size_t n;
    unsigned i;

    if (!f) {
        sprintf(body, "FAIL cannot read %s", opt.attach);
        link_line(body);
        return;
    }
    strcpy(label, "FILE ");
    for (i = 0; i < 12 && name[i]; i++)
        label[5 + i] = (char)toupper((unsigned char)name[i]);
    label[5 + i] = '\0';
    do {
        n = fread(bytes, 1, sizeof bytes, f);
        if (n)
            link_hex(label, bytes, (unsigned)n);
    } while (n == sizeof bytes);
    fclose(f);
}

static void send_report(void)
{
    unsigned long overruns = ring_overruns();
    unsigned at;
    unsigned n;

    sprintf(body, "RESULT bytes=%lu overrun=%lu lost=%lu errors=%lu polled=%lu", total, overruns, lost,
            parse_errors(), route == ROUTE_SB ? ring_polled() : 0UL);
    link_line(body);
    for (at = 0; at < rec_len; at += n) {
        n = rec_len - at < 64u ? rec_len - at : 64u;
        _fmemcpy(chunk, record + at, n);
        link_hex("DATA", chunk, n);
    }
    if (opt.attach)
        send_attachment();
    sprintf(body, "END crc=%08lX", crc32_far(record, rec_len));
    link_line(body);
}

static void write_log(void)
{
    FILE *f = fopen(opt.log, "wb");
    unsigned at;
    unsigned n;

    if (!f) {
        printf("MIDITEST: cannot write %s\n", opt.log);
        return;
    }
    for (at = 0; at < rec_len; at += n) {
        n = rec_len - at < sizeof chunk ? rec_len - at : (unsigned)sizeof chunk;
        _fmemcpy(chunk, record + at, n);
        fwrite(chunk, 1, n, f);
    }
    fclose(f);
}

int main(int argc, char **argv)
{
    const char *env;
    const char *problem;
    unsigned dsp_major = 0;
    unsigned dsp_minor = 0;
    int v86;
    int quit = 0;
    int stop = 0;
    unsigned long count_at;
    unsigned long status_at;
    unsigned count_sent = 0;
    unsigned shown_bytes = 0;

    parse_args(argc, argv);
    atexit(cleanup);
    if (opt.check)
        link_open();
    if (opt.attach) {
        FILE *probe = fopen(opt.attach, "rb");

        if (!probe)
            fail(1, "cannot read the /ATTACH file");
        fclose(probe);
    }
    env = getenv("BLASTER");
    if (!env)
        fail(2, "the BLASTER variable is not set");
    problem = blaster_parse(env, &card);
    if (problem)
        fail(2, problem);
    route = opt.route >= 0 ? opt.route : (card.port ? ROUTE_MPU : ROUTE_SB);
    if (route == ROUTE_MPU && !card.port)
        fail(2, "BLASTER has no P field, so there is no MPU-401 to read");
    io = route == ROUTE_MPU ? card.port : card.base;
    read_boot();
    v86 = (machine_status_word() & 1) != 0;

    record = (unsigned char __far *)_fmalloc(REC_SIZE);
    if (!record)
        fail(1, "not enough memory for the record");
    parse_reset();

    isr_hook_break();
    isr_install(route, io, card.irq);
    installed = 1;
    screen_open();

    problem = dsp_open(card.base, &dsp_major, &dsp_minor);
    if (problem)
        fail(1, problem);
    draw_header(dsp_major, dsp_minor, v86);
    card_on = 1;
    problem = route == ROUTE_MPU ? mpu_start(io) : sb_midi_start(io);
    if (problem)
        fail(1, problem);
    isr_listen();
    listening = 1;

    if (opt.check) {
        sprintf(body, "READY route=%s type=%c dsp=%u.%02u irq=%u port=%X boot=%s v86=%d ver=" SYNBLAST_VERSION,
                route == ROUTE_MPU ? "MPU" : "SB", card.type ? (char)('0' + card.type % 10) : '?', dsp_major,
                dsp_minor, card.irq, io, boot, v86);
        link_line(body);
    }
    count_at = status_at = clock_now();
    draw_status();

    while (!quit && !stop) {
        unsigned before = rec_len;

        drain();
        if (rec_len == before)
            flush_not_shown();
        if (clock_elapsed(status_at, STATUS_TICKS) && (unsigned)total != shown_bytes) {
            draw_status();
            shown_bytes = (unsigned)total;
            status_at = clock_now();
        }
        if (opt.check) {
            if ((rec_len != count_sent && clock_elapsed(count_at, COUNT_BUSY)) || clock_elapsed(count_at, COUNT_QUIET)) {
                sprintf(body, "COUNT %u", rec_len);
                link_line(body);
                count_sent = rec_len;
                count_at = clock_now();
            }
            stop = link_stop_requested();
        }
        quit = quit_requested();
    }

    isr_mute();
    listening = 0;
    drain();
    cleanup();
    drain();
    flush_not_shown();
    draw_status();
    screen_close();

    if (stop) {
        send_report();
    } else if (opt.check) {
        link_line("FAIL interrupted");
    }
    if (opt.log)
        write_log();
    return stop || !opt.check ? 0 : 1;
}
