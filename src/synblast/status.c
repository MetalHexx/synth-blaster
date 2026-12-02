#include <stdio.h>
#include <string.h>
#include "status.h"
#include "version.h"
#include "../common/clock.h"
#include "../common/isr.h"
#include "../common/parse.h"
#include "../common/show.h"
#include "engine.h"
#include "fm.h"
#include "sounds.h"

#define STATUS_ROWS 20
#define VOICES_ROW  (STATUS_ROWS - 2)
#define MAX_WIDTH   79       /* the last of 80 columns stays empty, as screen_row leaves it */

static const char banner[] = "SYNTH-BLASTER " SYNBLAST_VERSION;

static char shadow[STATUS_ROWS][MAX_WIDTH + 1];
static unsigned width;
static unsigned mpu_port;
static int check_mode;
static unsigned long drawn_at;

/* Row `row` as the screen shows it: padded with spaces to `width`, so a shorter text erases a longer one. */
static void compose(unsigned row, char *out)
{
    const sound_t *sound;
    unsigned part;
    unsigned len;

    if (row == 0) {
        sprintf(out, "%s  OPL3  MPU-401 at %Xh", banner, mpu_port);
    } else if (row == 1) {
        sprintf(out, "CH  %-23s%5s  %6s", "SOUND", "NOTES", "VOICES");
    } else if (row < VOICES_ROW) {
        part = row - 2;
        sound = engine_sound((int)part);
        sprintf(out, "%2u  %-16s %-3s   %5u  %6u", part + 1, sound->name, sound->ops == 4 ? "4op" : "",
                engine_part_notes((int)part), engine_part_voices((int)part));
    } else if (row == VOICES_ROW) {
        sprintf(out, "Voices %u/%u   Dropped %lu   Errors %lu", engine_voices_used(), FM_VOICES, ring_overruns(),
                parse_errors());
    } else {
        strcpy(out, check_mode ? "/CHECK: reporting on COM1" : "Esc quits");
    }
    len = (unsigned)strlen(out);
    if (len > width) len = width;
    memset(out + len, ' ', width - len);
    out[width] = '\0';
}

void status_open(unsigned port, int check)
{
    char text[MAX_WIDTH + 1];
    unsigned row;

    mpu_port = port;
    check_mode = check;
    width = screen_cols() - 1u;
    if (width > MAX_WIDTH) width = MAX_WIDTH;
    for (row = 0; row < STATUS_ROWS; row++) {
        compose(row, text);
        screen_row(row, text);
        memcpy(shadow[row], text, width + 1u);
    }
    drawn_at = clock_now();
}

void status_update(void (*service)(void))
{
    char text[MAX_WIDTH + 1];
    unsigned long now = clock_now();
    unsigned row;
    unsigned first;
    unsigned last;
    char after;

    if (now == drawn_at) return;
    drawn_at = now;
    for (row = 0; row < STATUS_ROWS; row++) {
        compose(row, text);
        for (first = 0; first < width && text[first] == shadow[row][first]; first++) {}
        if (first < width) {
            for (last = width - 1u; text[last] == shadow[row][last]; last--) {}
            after = text[last + 1u];
            text[last + 1u] = '\0';
            screen_span(row, first, text + first);
            text[last + 1u] = after;
            memcpy(shadow[row], text, width + 1u);
        }
        if (service) service();
    }
}
