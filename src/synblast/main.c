/*
 * SYNBLAST: plays the Sound Blaster's OPL3 as a 16-channel FM synthesizer, from MIDI on its MPU-401.
 */
#include <bios.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "version.h"
#include "../common/card.h"
#include "../common/isr.h"
#include "../common/link.h"
#include "../common/parse.h"
#include "../common/show.h"
#include "check.h"
#include "engine.h"
#include "fm.h"
#include "input.h"
#include "status.h"

#define QUIT_NONE        0
#define QUIT_ESC         1
#define QUIT_INTERRUPTED 2

static const char banner[] = "SYNTH-BLASTER " SYNBLAST_VERSION;

static struct {
    int check;
    const char *feed;
} opt = { 0, NULL };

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

/* A start that cannot go ahead: says why, and in /CHECK tells the host too. */
static void fail(const char *why)
{
    cleanup();
    printf("SYNBLAST: %s\n", why);
    if (opt.check) check_refuse(why);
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

static int is_option(const char *arg, const char *name)
{
    return arg[0] == '/' && stricmp(arg + 1, name) == 0;
}

static const char *option_value(const char *arg, const char *name)
{
    size_t n = strlen(name);

    if (arg[0] == '/' && strnicmp(arg + 1, name, n) == 0 && arg[1 + n] == '=' && arg[2 + n]) return arg + 2 + n;
    return NULL;
}

static void bad_option(const char *arg)
{
    printf("SYNBLAST: cannot use '%s'\n", arg);
    usage();
    exit(2);
}

static void parse_args(int argc, char **argv)
{
    int i;
    const char *feed_arg = NULL;

    for (i = 1; i < argc; i++) {
        const char *arg = argv[i];

        if (is_option(arg, "?")) {
            usage();
            exit(0);
        } else if (is_option(arg, "CHECK")) {
            opt.check = 1;
        } else if (option_value(arg, "FEED")) {
            opt.feed = option_value(arg, "FEED");
            feed_arg = arg;
        } else {
            bad_option(arg);
        }
    }
    if (opt.feed && !opt.check) bad_option(feed_arg);
}

/* QUIT_ESC for Esc, QUIT_INTERRUPTED for Ctrl+C or Ctrl+Break. In /CHECK Esc is ignored. */
static int quit_requested(void)
{
    unsigned key;

    if (isr_break_seen()) return QUIT_INTERRUPTED;
    while (_bios_keybrd(_KEYBRD_READY)) {
        key = _bios_keybrd(_KEYBRD_READ) & 0xFF;
        if (key == 0x03) return QUIT_INTERRUPTED;
        if (key == 0x1B && !opt.check) return QUIT_ESC;
    }
    return QUIT_NONE;
}

int main(int argc, char **argv)
{
    const char *env;
    const char *problem;
    char why[100];
    int chip;
    int quit = QUIT_NONE;
    int report = 0;

    parse_args(argc, argv);
    atexit(cleanup);
    if (opt.check && !check_open()) {
        printf("SYNBLAST: not enough memory for /CHECK\n");
        exit(1);
    }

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

    status_open(card.port, opt.check);
    if (opt.check) {
        if (opt.feed) check_feed(opt.feed);
        check_ready(card.port, card.irq);
    }
    while (quit == QUIT_NONE && !report) {
        input_service();
        status_update(input_service);
        if (opt.check) report = check_poll();
        quit = quit_requested();
    }

    if (report) {
        check_report();
        engine_silence();
        fm_shutdown();
        fm_on = 0;
        check_finish();
    }
    cleanup();
    if (opt.check && !report) {
        link_line("FAIL interrupted");
        return 1;
    }
    return 0;
}
