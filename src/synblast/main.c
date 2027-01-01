/*
 * SYNBLAST: plays the Sound Blaster's OPL3 as a 16-channel FM synthesizer, from MIDI on its MPU-401 or Sound Blaster MIDI.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "version.h"
#include "../common/card.h"
#include "../common/clock.h"
#include "../common/isr.h"
#include "../common/link.h"
#include "../common/parse.h"
#include "check.h"
#include "config.h"
#include "dice.h"
#include "dicedump.h"
#include "engine.h"
#include "fm.h"
#include "input.h"
#include "kbd.h"
#include "keyscr.h"
#include "kit.h"
#include "meter.h"
#include "mouse.h"
#include "roles.h"
#include "screens.h"
#include "setup.h"
#include "ui.h"
#include "undo.h"
#include "video.h"

#define EXIT_WRITE 3    /* /DUMP could not write its file */
#define EXIT_SCREEN 4   /* /DUMP of a screen this program does not draw; the screen check relies on it */

static const char banner[] = "SYNTH-BLASTER " SYNBLAST_VERSION;

static struct {
    int check;
    int mono;
    int route;
    int setup;
    const char *feed;
    const char *keys;
    const char *dump;
    const char *out;
} opt = { 0, 0, -1, 0, NULL, NULL, NULL, NULL };

static blaster_t card;
static int hooked;
static int fm_on;

/* Where this run's input comes from. */
static struct {
    int route;   /* the input to open, or -1 when the setup screen chooses it */
    int saved;   /* it came from SYNBLAST.CFG, so an MPU-401 that fails is passed over */
    int save;    /* write the choice to SYNBLAST.CFG once its input has opened */
} plan;

/* Undoes startup in reverse, and only what was done: each module's done function is safe when it never started. */
static void cleanup(void)
{
    isr_mute();
    if (fm_on) {
        engine_silence();
        fm_shutdown();
        fm_on = 0;
    }
    input_close();
    ui_close();
    setup_close();
    if (hooked) {
        isr_unhook_break();
        hooked = 0;
    }
    undo_done();
    kbd_done();
    meter_done();
    mouse_done();
    video_restore();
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
    puts("Plays the Sound Blaster's OPL3 as a 16-channel FM synthesizer, from MIDI on its MPU-401 or Sound Blaster MIDI.");
    puts("");
    puts("SYNBLAST [/SB | /MPU | /SETUP] [/MONO] [/?]");
    puts("");
    puts("/SB    Play from Sound Blaster MIDI, for this run.");
    puts("/MPU   Play from the MPU-401, for this run.");
    puts("/SETUP Ask which MIDI input to use, and remember it.");
    puts("/MONO  Show the screen as a monochrome display does, whatever the display.");
    puts("F1 shows the keys.");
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
    const char *keys_arg = NULL;
    const char *dump_arg = NULL;
    const char *out_arg = NULL;
    const char *route_arg = NULL;
    const char *setup_arg = NULL;

    for (i = 1; i < argc; i++) {
        const char *arg = argv[i];

        if (is_option(arg, "?")) {
            usage();
            exit(0);
        } else if (is_option(arg, "CHECK")) {
            opt.check = 1;
        } else if (is_option(arg, "SB") || is_option(arg, "MPU")) {
            int route = is_option(arg, "SB") ? INPUT_SB : INPUT_MPU;

            if (opt.route >= 0 && opt.route != route) bad_option(arg);
            opt.route = route;
            route_arg = arg;
        } else if (is_option(arg, "SETUP")) {
            opt.setup = 1;
            setup_arg = arg;
        } else if (is_option(arg, "MONO")) {
            opt.mono = 1;
        } else if (option_value(arg, "FEED")) {
            opt.feed = option_value(arg, "FEED");
            feed_arg = arg;
        } else if (option_value(arg, "KEYS")) {
            opt.keys = option_value(arg, "KEYS");
            keys_arg = arg;
        } else if (option_value(arg, "DUMP")) {
            opt.dump = option_value(arg, "DUMP");
            dump_arg = arg;
        } else if (option_value(arg, "OUT")) {
            opt.out = option_value(arg, "OUT");
            out_arg = arg;
        } else {
            bad_option(arg);
        }
    }
    if (opt.feed && !opt.check) bad_option(feed_arg);
    if (opt.keys && !opt.check) bad_option(keys_arg);
    if (opt.dump && opt.check) bad_option(dump_arg);
    if (opt.dump && route_arg) bad_option(route_arg);
    if (opt.dump && setup_arg) bad_option(setup_arg);
    if (opt.setup && route_arg) bad_option(route_arg);
    if (opt.setup && opt.check && feed_arg) bad_option(feed_arg);
    if (opt.setup && opt.check && keys_arg) bad_option(keys_arg);
    if (opt.dump && !opt.out) bad_option(dump_arg);
    if (opt.out && !opt.dump) bad_option(out_arg);
}

/* The input decision. /SB, /MPU and /CHECK never read SYNBLAST.CFG and never save to it, except /CHECK /SETUP, which asks and
   saves. /SETUP always asks, and saves the answer. Otherwise the saved input is used, and with none the setup screen asks
   and saves. A /CHECK with no /SB or /MPU opens the MPU-401 when BLASTER has a P field, else Sound Blaster MIDI. */
static void decide_input(const char *exe)
{
    int saved;

    plan.route = -1;
    plan.saved = 0;
    plan.save = 0;
    if (opt.check) {
        if (opt.setup) plan.save = 1;
        else plan.route = opt.route >= 0 ? opt.route : (card.port ? INPUT_MPU : INPUT_SB);
    } else if (opt.route >= 0) {
        plan.route = opt.route;
    } else {
        saved = opt.setup ? CONFIG_NONE : config_read(exe);
        if (saved == CONFIG_NONE) {
            plan.save = 1;
        } else {
            plan.route = saved;
            plan.saved = 1;
        }
    }
}

/* Opens input `route`. A saved MPU-401 that fails (no P field now, or no answer) is passed over for Sound Blaster MIDI, and
   the overview says so; any other failure is a refusal. Returns the overview's notice. */
static int open_input(int route)
{
    const char *problem = input_open(route, &card);
    int notice = OVW_NOTICE_NONE;

    if (problem && plan.saved && route == INPUT_MPU) {
        notice = OVW_NOTICE_PASSED;
        problem = input_open(INPUT_SB, &card);
    }
    if (problem) fail(problem);
    return notice;
}

/* Lab only: /DUMP=dice writes the dice's rolls and mutations to the file, /DUMP=kits each drum's ring; any other name
   draws that reference screen from its sample data and writes the card's 4,000 bytes of screen memory. Checks no card and
   hooks nothing. */
static int run_dump(void)
{
    int written;

    if (stricmp(opt.dump, "dice") == 0 || stricmp(opt.dump, "kits") == 0) {
        if (stricmp(opt.dump, "dice") == 0 ? dice_dump(opt.out) : kit_dump(opt.out)) return 0;
        printf("SYNBLAST: cannot write '%s'\n", opt.out);
        return EXIT_WRITE;
    }
    if (!sample_known(opt.dump)) {
        printf("SYNBLAST: no screen '%s'\n", opt.dump);
        return EXIT_SCREEN;
    }
    if (!video_init(opt.mono)) fail("not enough memory for the screen");
    video_set_block_lines(16);
    role_set_mono(opt.mono);
    sample_draw(opt.dump);
    video_flush(NULL);
    written = video_dump(opt.out);
    video_restore();
    if (!written) {
        printf("SYNBLAST: cannot write '%s'\n", opt.out);
        return EXIT_WRITE;
    }
    return 0;
}

/* Phase B of a /KEYS run, after report A: the key script drives the live interface, with MIDI still serviced, until the
   interface quits. Returns why it quit. A script that runs out first ends the run. */
static int run_keys(void)
{
    int quit = QUIT_NONE;

    check_begin_keys();
    ui_allow_quit(1);
    meter_skip();
    while (quit == QUIT_NONE) {
        meter_begin();
        input_service();
        meter_end();
        quit = ui_pass();
        check_poll();
        if (quit == QUIT_NONE && keyscr_step()) {
            link_line("FAIL the key script ended without quitting");
            exit(1);
        }
    }
    return quit;
}

int main(int argc, char **argv)
{
    const char *env;
    const char *problem;
    int chip;
    int quit = QUIT_NONE;
    int report = 0;
    int mouse;
    int route;
    int by = SETUP_BY_KEY;
    int saved = 0;
    int notice;

    parse_args(argc, argv);
    atexit(cleanup);
    if (opt.dump) return run_dump();
    if (opt.check && !check_open()) {
        printf("SYNBLAST: not enough memory for /CHECK\n");
        exit(1);
    }
    if (opt.keys) keyscr_load(opt.keys);

    env = getenv("BLASTER");
    if (!env) fail("the BLASTER variable is not set");
    problem = blaster_parse(env, &card);
    if (problem) fail(problem);
    chip = fm_detect();
    if (chip == 0) fail("no FM chip answers at 388h");
    if (chip == 2) fail("the FM chip is an OPL2: SYNTH-BLASTER needs an OPL3 for now");

    config_quiet_errors();
    decide_input(argv[0]);

    parse_reset();
    isr_hook_break();
    hooked = 1;
    if (!video_init(opt.mono)) fail("not enough memory for the screen");
    role_set_mono(video_mono());
    kbd_init();
    mouse = mouse_init();

    route = plan.route;
    if (route < 0) {
        route = setup_run(&card, mouse, opt.check, &by, opt.check ? check_setup_ready : NULL);
        if (route == SETUP_QUIT) {
            cleanup();
            if (opt.check) {
                link_line("FAIL interrupted");
                return 1;
            }
            return 0;
        }
        if (route == SETUP_NONE) fail(input_silent(INPUT_SB, card.base));
    }
    notice = open_input(route);
    if (plan.save) {
        saved = config_write(argv[0], input_route());
        if (!saved) notice = OVW_NOTICE_UNSAVED;
    }
    if (opt.check && opt.setup) {
        check_setup_chose(input_route(), by, saved);
        cleanup();
        return 0;
    }

    fm_init();
    engine_init();
    fm_on = 1;
    undo_init();   /* when it cannot, the program runs without undo */
    dice_seed(clock_now());
    meter_init();

    ui_open(input_route(), input_port(), opt.check, mouse, notice);
    input_listen();
    if (opt.check) {
        if (opt.feed) check_feed(opt.feed);
        check_ready(input_route(), input_port(), card.irq);
    }
    meter_skip();
    while (quit == QUIT_NONE && !report) {
        meter_begin();
        input_service();
        meter_end();
        quit = ui_pass();
        if (opt.check) report = check_poll();
    }

    if (report) {
        check_report();
        if (opt.keys) {
            check_end();
            report = run_keys() == QUIT_ESC;
            if (report) check_report_keys();
        }
    }
    if (report) {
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
