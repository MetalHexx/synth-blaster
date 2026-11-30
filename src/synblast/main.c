/*
 * SYNBLAST: plays the Sound Blaster's OPL3 as a 16-channel FM synthesizer, from MIDI on its MPU-401.
 */
#include <bios.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "version.h"
#include "../common/card.h"
#include "../common/clock.h"
#include "../common/isr.h"
#include "../common/parse.h"
#include "../common/show.h"
#include "engine.h"
#include "fm.h"
#include "input.h"

#define COUNTS_TICKS 1u

static const char banner[] = "SYNTH-BLASTER " SYNBLAST_VERSION;

static blaster_t card;
static int hooked;
static int installed;
static int fm_on;
static int mpu_on;
static int screen_on;

static void cleanup(void)
{
    isr_mute();
    if (fm_on) {
        engine_silence();
        fm_shutdown();
        fm_on = 0;
    }
    if (mpu_on) {
        mpu_stop(card.port);
        mpu_on = 0;
    }
    if (installed) {
        isr_remove();
        installed = 0;
    }
    if (hooked) {
        isr_unhook_break();
        hooked = 0;
    }
    if (screen_on) {
        screen_close();
        screen_on = 0;
    }
}

static void fail(const char *why)
{
    cleanup();
    printf("SYNBLAST: %s\n", why);
    exit(1);
}

static void usage(void)
{
    puts(banner);
    puts("Plays the Sound Blaster's OPL3 as a 16-channel FM synthesizer, from MIDI on its MPU-401.");
    puts("");
    puts("SYNBLAST [/?]");
    puts("");
    puts("Esc quits.");
}

static void parse_args(int argc, char **argv)
{
    int i;

    for (i = 1; i < argc; i++) {
        if (argv[i][0] == '/' && strcmp(argv[i] + 1, "?") == 0) {
            usage();
            exit(0);
        }
        printf("SYNBLAST: cannot use '%s'\n", argv[i]);
        usage();
        exit(2);
    }
}

static void draw_header(void)
{
    char text[80];

    sprintf(text, "%s  OPL3  MPU-401 at %Xh", banner, card.port);
    screen_row(0, text);
    screen_row(4, "Esc quits");
}

static void draw_counts(void)
{
    char text[80];

    sprintf(text, "Messages %lu  Dropped %lu  Errors %lu", input_messages(), ring_overruns(), parse_errors());
    screen_row(2, text);
}

/* 1 for Esc, Ctrl+C or Ctrl+Break. */
static int quit_requested(void)
{
    unsigned key;

    if (isr_break_seen()) return 1;
    while (_bios_keybrd(_KEYBRD_READY)) {
        key = _bios_keybrd(_KEYBRD_READ) & 0xFF;
        if (key == 0x1B || key == 0x03) return 1;
    }
    return 0;
}

int main(int argc, char **argv)
{
    const char *env;
    const char *problem;
    char why[100];
    int chip;
    unsigned long counts_at;

    parse_args(argc, argv);
    atexit(cleanup);

    env = getenv("BLASTER");
    if (!env) fail("the BLASTER variable is not set");
    problem = blaster_parse(env, &card);
    if (problem) fail(problem);
    chip = fm_detect();
    if (chip == 0) fail("no FM chip answers at 388h");
    if (chip == 2) fail("the FM chip is an OPL2: SYNTH-BLASTER needs an OPL3 for now");
    if (card.port == 0)
        fail("BLASTER has no P field, so there is no MPU-401: SYNTH-BLASTER needs an MPU-401 for now");

    parse_reset();
    isr_hook_break();
    hooked = 1;
    isr_install(ROUTE_MPU, card.port, card.irq);
    installed = 1;
    problem = mpu_start(card.port);
    if (problem) {
        sprintf(why, "the MPU-401 at %Xh does not answer: SYNTH-BLASTER needs an MPU-401 for now", card.port);
        fail(why);
    }
    mpu_on = 1;
    fm_init();
    engine_init();
    fm_on = 1;
    screen_open();
    screen_on = 1;
    isr_listen();

    draw_header();
    draw_counts();
    counts_at = clock_now();
    while (!quit_requested()) {
        input_service();
        if (clock_elapsed(counts_at, COUNTS_TICKS)) {
            draw_counts();
            counts_at = clock_now();
        }
    }
    cleanup();
    return 0;
}
