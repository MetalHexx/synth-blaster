/* SPDX-License-Identifier: MIT */
#include <ctype.h>
#include <malloc.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "keyscr.h"
#include "../common/clock.h"
#include "../common/link.h"
#include "../common/parse.h"
#include "check.h"
#include "engine.h"
#include "kbd.h"

#define MAX_STEPS 1024u
#define LINE_BYTES 128
#define MAX_COMBO 4          /* up to three modifiers and the key */
#define MAX_EVENTS 8         /* a CHORD's presses and releases: one combination of MAX_COMBO, or shorter ones */
#define SHOT_NAME_MAX 8
#define MAX_TICKS 65535UL

enum { STEP_TAP, STEP_CHORD, STEP_DOWN, STEP_UP, STEP_WAIT, STEP_SHOT, STEP_MIDI, STEP_AWAIT };

/* TAP: `count` events in `ev`, the modifiers then the key. CHORD: `count` events as they are sent, presses and releases.
   DOWN and UP: one event. WAIT: ev[0] is the ticks. SHOT: ev[0] is the shot's place in `names`. MIDI: `count` bytes, the
   status first. */
typedef struct {
    unsigned char kind;
    unsigned char count;
    unsigned ev[MAX_EVENTS];
} step_t;

typedef struct {
    const char *name;
    unsigned code;
} key_name_t;

static const key_name_t KEY_NAMES[] = {
    {"F1", 0x3B}, {"F2", 0x3C}, {"F3", 0x3D}, {"F4", 0x3E}, {"F5", 0x3F}, {"F6", 0x40},
    {"F7", 0x41}, {"F8", 0x42}, {"F9", 0x43}, {"F10", 0x44}, {"F11", 0x57}, {"F12", 0x58},
    {"ESC", 0x01}, {"ENTER", 0x1C}, {"TAB", 0x0F}, {"SPACE", 0x39}, {"BKSP", 0x0E},
    {"UP", 0x48 | KBD_EXT}, {"DOWN", 0x50 | KBD_EXT}, {"LEFT", 0x4B | KBD_EXT}, {"RIGHT", 0x4D | KBD_EXT},
    {"PGUP", 0x49 | KBD_EXT}, {"PGDN", 0x51 | KBD_EXT}, {"HOME", 0x47 | KBD_EXT}, {"END", 0x4F | KBD_EXT},
    {"INS", 0x52 | KBD_EXT}, {"DEL", 0x53 | KBD_EXT},
    {"CTRL", 0x1D}, {"ALT", 0x38}, {"SHIFT", 0x2A}
};

/* The letter keys' rows and the scan code of each row's first key. */
static const char *const LETTER_ROWS[] = {"QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"};
static const unsigned LETTER_FIRST[] = {0x10, 0x1E, 0x2C};

static step_t __far *steps;
static unsigned count;
static unsigned pc;               /* the step now running */
static unsigned pass;             /* TAP: the passes it has had */
static int waiting;               /* WAIT: wait_start is set */
static unsigned long wait_start;
static char names[CHECK_MAX_SHOTS][SHOT_NAME_MAX + 1];
static unsigned shots;
static char why[80];

/* Why a line is bad: `text` into `why`, and the "bad line" result. */
static int bad(const char *text)
{
    strcpy(why, text);
    return -1;
}

static int is_space(char c)
{
    return c == ' ' || c == '\t' || c == '\r' || c == '\n';
}

/* The scan code of the key called `name` (not case-sensitive), with KBD_EXT for a grey key. Returns 0 for an unknown name. */
static int key_code(const char *name, unsigned *code)
{
    unsigned i;
    unsigned row;
    const char *at;

    if (name[0] != '\0' && name[1] == '\0') {
        if (name[0] >= '1' && name[0] <= '9') {
            *code = 0x02u + (unsigned)(name[0] - '1');
            return 1;
        }
        if (name[0] == '0') {
            *code = 0x0B;
            return 1;
        }
        for (row = 0; row < 3; row++) {
            at = strchr(LETTER_ROWS[row], toupper((unsigned char)name[0]));
            if (at) {
                *code = LETTER_FIRST[row] + (unsigned)(at - LETTER_ROWS[row]);
                return 1;
            }
        }
        return 0;
    }
    for (i = 0; i < sizeof KEY_NAMES / sizeof KEY_NAMES[0]; i++) {
        if (stricmp(KEY_NAMES[i].name, name) == 0) {
            *code = KEY_NAMES[i].code;
            return 1;
        }
    }
    return 0;
}

static int unknown_key(const char *name)
{
    sprintf(why, "unknown key '%.20s'", name);
    return -1;
}

static int is_modifier(const char *name)
{
    return stricmp(name, "CTRL") == 0 || stricmp(name, "ALT") == 0 || stricmp(name, "SHIFT") == 0;
}

/* The `combo` of TAP or CHORD (`kind`, named `verb`): modifiers, each followed by +, then the key. */
static int parse_tap(char *combo, step_t *s, unsigned char kind, const char *verb)
{
    char *part = combo;
    char *next;
    unsigned code;

    if (*combo == '\0') {
        sprintf(why, "%s needs a key", verb);
        return -1;
    }
    s->kind = kind;
    s->count = 0;
    while (part) {
        next = strchr(part, '+');
        if (next) *next++ = '\0';
        if (*part == '\0') return bad("a key name is missing in the combination");
        if (next && !is_modifier(part)) {
            sprintf(why, "'%.20s' is not a modifier", part);
            return -1;
        }
        if (!key_code(part, &code)) return unknown_key(part);
        if (s->count == MAX_COMBO) return bad("at most 3 modifiers before the key");
        s->ev[s->count++] = code;
        part = next;
    }
    return 1;
}

/* CHORD's `combos`, joined by commas: the events of each in turn, its presses and then its releases, for one pass. */
static int parse_chord(char *combos, step_t *s)
{
    step_t one;
    char *next;
    unsigned i;

    s->kind = STEP_CHORD;
    s->count = 0;
    do {
        next = strchr(combos, ',');
        if (next) *next++ = '\0';
        if (parse_tap(combos, &one, STEP_CHORD, "CHORD") < 0) return -1;
        if (s->count + 2 * one.count > MAX_EVENTS) return bad("a CHORD has at most 8 events");
        for (i = 0; i < one.count; i++) s->ev[s->count++] = one.ev[i];
        for (i = one.count; i-- > 0;) s->ev[s->count++] = one.ev[i] | KBD_BREAK;
        combos = next;
    } while (combos);
    return 1;
}

static int hex_digit(char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    c = (char)toupper((unsigned char)c);
    return c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
}

/* MIDI's argument: a channel message in hex, with as many data bytes as its status takes. */
static int parse_midi(const char *arg, step_t *s)
{
    size_t n = strlen(arg);
    unsigned i;
    int high;
    int low;

    s->kind = STEP_MIDI;
    if (n == 4 || n == 6) {
        s->count = (unsigned char)(n / 2);
        for (i = 0; i < s->count; i++) {
            high = hex_digit(arg[2 * i]);
            low = hex_digit(arg[2 * i + 1]);
            if (high < 0 || low < 0) break;
            s->ev[i] = (unsigned)(high << 4 | low);
            if (i == 0 ? s->ev[i] < 0x80 || s->ev[i] > 0xEF : s->ev[i] > 0x7F) break;
        }
        if (i == s->count && s->count == ((s->ev[0] & 0xE0) == 0xC0 ? 2 : 3)) return 1;
    }
    return bad("MIDI takes a channel message of 2 or 3 bytes in hex");
}

static int parse_wait(const char *arg, step_t *s)
{
    const char *p;

    if (*arg == '\0') return bad("WAIT needs a number of ticks");
    for (p = arg; *p; p++) {
        if (*p < '0' || *p > '9') return bad("WAIT needs a number of ticks");
    }
    if (strlen(arg) > 5 || (unsigned long)atol(arg) > MAX_TICKS) return bad("WAIT takes 0 to 65535 ticks");
    s->kind = STEP_WAIT;
    s->count = 1;
    s->ev[0] = (unsigned)atol(arg);
    return 1;
}

static int parse_shot(char *name, step_t *s)
{
    char *p;
    unsigned i;

    if (*name == '\0') return bad("SHOT needs a name");
    for (p = name; *p; p++) {
        *p = (char)tolower((unsigned char)*p);
        if (!((*p >= 'a' && *p <= 'z') || (*p >= '0' && *p <= '9')) || p - name == SHOT_NAME_MAX) {
            return bad("a shot name is 1 to 8 of a-z and 0-9");
        }
    }
    for (i = 0; i < shots; i++) {
        if (strcmp(names[i], name) == 0) return bad("a shot name can be used once");
    }
    if (shots == CHECK_MAX_SHOTS) return bad("at most 16 shots");
    strcpy(names[shots], name);
    s->kind = STEP_SHOT;
    s->count = 1;
    s->ev[0] = shots++;
    return 1;
}

/* `line` as a step: 1 for a step in `*s`, 0 for a blank or comment line, -1 for a bad line, with the reason in `why`. */
static int parse_line(char *line, step_t *s)
{
    char *comment = strchr(line, ';');
    char *verb = line;
    char *arg;
    char *end;
    unsigned code;

    if (comment) *comment = '\0';
    while (is_space(*verb)) verb++;
    end = verb + strlen(verb);
    while (end > verb && is_space(end[-1])) *--end = '\0';
    if (*verb == '\0') return 0;
    arg = verb;
    while (*arg && !is_space(*arg)) arg++;
    if (*arg) {
        *arg++ = '\0';
        while (is_space(*arg)) arg++;
    }
    if (strpbrk(arg, " \t")) return bad("a step has one argument at most");

    if (stricmp(verb, "AWAIT") == 0) {
        if (*arg) return bad("AWAIT takes no argument");
        s->kind = STEP_AWAIT;
        s->count = 0;
        return 1;
    }
    if (stricmp(verb, "TAP") == 0) return parse_tap(arg, s, STEP_TAP, "TAP");
    if (stricmp(verb, "CHORD") == 0) return parse_chord(arg, s);
    if (stricmp(verb, "WAIT") == 0) return parse_wait(arg, s);
    if (stricmp(verb, "SHOT") == 0) return parse_shot(arg, s);
    if (stricmp(verb, "MIDI") == 0) return parse_midi(arg, s);
    if (stricmp(verb, "DOWN") == 0 || stricmp(verb, "UP") == 0) {
        if (*arg == '\0') return bad("DOWN and UP need a key");
        if (!key_code(arg, &code)) return unknown_key(arg);
        s->kind = (unsigned char)(toupper((unsigned char)verb[0]) == 'D' ? STEP_DOWN : STEP_UP);
        s->count = 1;
        s->ev[0] = code;
        return 1;
    }
    sprintf(why, "unknown step '%.20s'", verb);
    return -1;
}

static void fail_exit(const char *text)
{
    link_line(text);
    exit(1);
}

void keyscr_load(const char *path)
{
    FILE *f = fopen(path, "rb");
    char line[LINE_BYTES];
    char text[120];
    step_t step;
    unsigned number = 0;
    size_t n;
    int got;

    if (!f) {
        sprintf(text, "FAIL cannot read %s", path);
        fail_exit(text);
    }
    steps = (step_t __far *)_fmalloc(MAX_STEPS * sizeof(step_t));
    if (!steps) fail_exit("FAIL not enough memory for the key script");
    while (fgets(line, sizeof line, f)) {
        number++;
        n = strlen(line);
        if (n == sizeof line - 1 && line[n - 1] != '\n') {
            got = bad("the line is too long");
        } else {
            got = parse_line(line, &step);
            if (got > 0 && count == MAX_STEPS) got = bad("too many steps (at most 1024)");
        }
        if (got < 0) {
            sprintf(text, "FAIL key script line %u: %s", number, why);
            fail_exit(text);
        }
        if (got > 0) steps[count++] = step;
    }
    fclose(f);
}

/* TAP's passes: the modifiers down, the key down, the key up, the modifiers up; with no modifier, only the middle two.
   Returns 1 on the last. */
static int tap(const step_t *s)
{
    unsigned mods = s->count - 1u;
    unsigned key = s->ev[mods];
    unsigned at = mods ? pass : pass + 1u;
    unsigned i;

    if (at == 0) {
        for (i = 0; i < mods; i++) kbd_inject(s->ev[i]);
    } else if (at == 1) {
        kbd_inject(key);
    } else if (at == 2) {
        kbd_inject(key | KBD_BREAK);
    } else {
        for (i = mods; i-- > 0;) kbd_inject(s->ev[i] | KBD_BREAK);
    }
    return at == (mods ? 3u : 2u);
}

/* CHORD: every event of the step in one pass, so all of them are queued before the interface looks at the first. */
static void chord(const step_t *s)
{
    unsigned i;

    for (i = 0; i < s->count; i++) kbd_inject(s->ev[i]);
}

/* MIDI: the step's channel message into the engine, between two passes of the interface, as the cable's arrive. */
static void midi(const step_t *s)
{
    parse_msg_t m;

    m.kind = PARSE_CHANNEL;
    m.status = (unsigned char)s->ev[0];
    m.d0 = (unsigned char)s->ev[1];
    m.d1 = (unsigned char)(s->count > 2 ? s->ev[2] : 0);
    engine_message(&m);
}

int keyscr_step(void)
{
    step_t s;
    int done = 0;

    if (pc >= count) return 1;
    s = steps[pc];
    switch (s.kind) {
    case STEP_TAP:
        done = tap(&s);
        break;
    case STEP_CHORD:
        chord(&s);
        done = 1;
        break;
    case STEP_DOWN:
        kbd_inject(s.ev[0]);
        done = 1;
        break;
    case STEP_UP:
        kbd_inject(s.ev[0] | KBD_BREAK);
        done = 1;
        break;
    case STEP_WAIT:
        if (!waiting) {
            wait_start = clock_now();
            waiting = 1;
        }
        done = s.ev[0] == 0 || clock_elapsed(wait_start, s.ev[0]);
        break;
    case STEP_SHOT:
        if (!check_shot(names[s.ev[0]])) exit(1);
        done = 1;
        break;
    case STEP_MIDI:
        midi(&s);
        done = 1;
        break;
    default:
        done = check_take_stop();
        break;
    }
    if (done) {
        pc++;
        pass = 0;
        waiting = 0;
    } else if (s.kind == STEP_TAP) {
        pass++;
    }
    return 0;
}
