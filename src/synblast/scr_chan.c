/* The channel view, from ReBeep Studio's synth screen: one grid for both variants. Four 4-OP slots of 13 cells and a rule,
   from column 23; a 2-OP slot is two of them, so operator 1 starts at column 23 in both and the bars end one cell before
   each slot's rule. The frame's right edge is column 78: the last column is never drawn.
   SPDX-License-Identifier: MIT */
#include <stdio.h>
#include <string.h>

#include "editor.h"
#include "keys.h"
#include "roles.h"
#include "screens.h"
#include "video.h"

#define WIDTH 79       /* the last of 80 columns is never drawn */
#define EDGE 78        /* the frame's right edge */
#define L0 22          /* the column of the first operator rule */
#define SLOT4 14       /* a 4-OP slot: 13 cells and a rule */
#define MIDDLE (L0 + 2 * SLOT4)   /* the middle rule, with the Connection|Feedback divider over it */
#define ROW_HEAD 5     /* the operator headers' rule; parameter rows follow it */
#define ROW_BAND 18    /* the rule that closes the table, over the waveform and envelope band */
#define ROW_END 23     /* the frame's bottom edge, under the band */
#define ROW_KEYS 24    /* the piano strip and the help control */
#define WAVE_W 20
#define ENV_X (L0 + 1)
#define ENV_W 55
#define BAND_ROWS 4
#define BAND_PIXELS (BAND_ROWS * 2)
#define KB_X 3
#define HELD_X 33      /* the held notes' names, in HELD_W cells; a message starts after them */
#define HELD_W 11
#define MSG_X 45
#define MSG_END 71     /* a message ends before the help control */
#define PIANO_LOW_OCTAVE 3   /* the octave of the piano's key 0 (C3) while the sound's own octave is 0 */
#define BAR_CELLS_FB 7

#define H_LINE "\xC4"

/* The top row's fixed columns: the channel and its arrows, the sound's name, Variant, Octave. */
#define TB_CHANNEL 1
#define TB_PREV 9
#define TB_NUMBER 11
#define TB_NEXT 14
#define TB_NAME 17
#define TB_NAME_W 16
#define TB_VARIANT 57
#define TB_OCTAVE 71

/* The Feedback panel: its title, and the bar of its value on row 3. */
#define FB_X (MIDDLE + 1)
#define FB_BAR_X (FB_X + 11)

#define HELP_X 72      /* "F1 Help" on the bottom row */

static const char *const PARAM_NAME[P_COUNT] = {
    "Attack Rate", "Decay Rate", "Sustain Level", "Release Rate", "Output Level", "Key Scale Level",
    "Frequency Multiplier", "Waveform", "Tremolo", "Vibrato", "Sustained", "Key Scale Rate"
};
static const char *const MODE_4[4] = {"FM-FM", "AM-FM", "FM-AM", "AM-AM"};
static const char *const MODE_2[2] = {"FM", "AM"};
static const char *const DESC_4[4] = {
    "One chain: 1 > 2 > 3 > 4", "1 alone, chain 2 > 3 > 4", "Two pairs: 1 > 2, 3 > 4", "1 alone, 2 > 3, 4 alone"
};
static const char *const DESC_2[2] = {"1 shapes the tone of 2", "1 and 2 side by side"};

static const char *const MULT_TEXT[16] = {
    "\xAB", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "10", "12", "12", "15", "15"
};
static const char *const WAVE_NAME[8] = {
    "Sine", "Half-sine", "Abs-sine", "Pulse-sine", "Even-sine", "Even-abs-sine", "Square", "Derived-square"
};
static const char *const KSL_TEXT[4] = {"0", "1.5", "3", "6"};

/* Each waveform's one period at WAVE_W points, as the height in pixels above the middle (-3 to 3). */
static const signed char WAVE_PIXELS[8][WAVE_W] = {
    { 0, 1, 2, 3, 3, 3, 3, 2, 1, 0, 0,-1,-2,-3,-3,-3,-3,-2,-1, 0},
    { 0, 1, 2, 3, 3, 3, 3, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0},
    { 0, 1, 2, 3, 3, 3, 3, 2, 1, 0, 0, 1, 2, 3, 3, 3, 3, 2, 1, 0},
    { 0, 1, 2, 3, 3, 0, 0, 0, 0, 0, 0, 1, 2, 3, 3, 0, 0, 0, 0, 0},
    { 1, 2, 3, 2, 1,-1,-2,-3,-2,-1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0},
    { 1, 2, 3, 2, 1, 1, 2, 3, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0},
    { 3, 3, 3, 3, 3, 3, 3, 3, 3, 3,-3,-3,-3,-3,-3,-3,-3,-3,-3,-3},
    { 3, 2, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0,-1,-1,-1,-1,-2,-3}
};

/* The layer the view draws: layer 1. */
static const Layer *layer_of(const Editor *e)
{
    return &e->prog.layer[0];
}

static int ops_of(const Editor *e)
{
    return layer_of(e)->ops == 4 ? 4 : 2;
}

static int is_carrier(const Editor *e, int k)
{
    return (layer_carriers(layer_of(e)) >> k) & 1;
}

/* An operator's rim colour: the ones you hear stand out. */
static int rim_colour(const Editor *e, int k)
{
    return role(is_carrier(e, k) ? R_LIT : R_TEXT);
}

/* An operator's body colour (half steps, envelope fill). */
static int body_colour(const Editor *e, int k)
{
    return role(is_carrier(e, k) ? R_BODY : R_DIM);
}

int pill_draw(int x, int y, const char *label, int col)
{
    int len = (int)strlen(label);
    /* A mono card would invert both kinds of pill alike: a modulator's is plain there. */
    int plain = video_mono_card() && col == role(R_TEXT);

    scr_put(x, y, plain ? " " : "\xDE", col, SCR_KEEP);
    scr_put(x + 1, y, label, plain ? col : role(R_GROUND), plain ? SCR_KEEP : col);
    scr_put(x + 1 + len, y, plain ? " " : "\xDD", col, SCR_KEEP);
    return x + 2 + len;
}

/* A bar of `cells` cells in half steps: lower half blocks, the odd step in `half`, an underscore track. */
static void hbar(int x, int y, int halves, int cells, int col, int half)
{
    int i;

    for (i = 0; i < cells; i++) {
        int n = halves - 2 * i;

        if (n >= 2) scr_put(x + i, y, "\xDC", col, SCR_KEEP);
        else if (n == 1) scr_put(x + i, y, "\xDC", half, SCR_KEEP);
        else scr_put(x + i, y, "_", role(R_DIM), SCR_KEEP);
    }
}

static void pill_n(const Editor *e, int x, int y, int k)
{
    char label[2];

    label[0] = (char)('1' + k);
    label[1] = '\0';
    pill_draw(x, y, label, rim_colour(e, k));
}

/* `n` line cells, then the glyph `end` when it is not 0. */
static void rule(int x, int y, int n, char end)
{
    int i;

    for (i = 0; i < n; i++) scr_put(x + i, y, H_LINE, role(R_DIM), SCR_KEEP);
    if (end != 0) {
        char s[2];

        s[0] = end;
        s[1] = '\0';
        scr_put(x + n, y, s, role(R_DIM), SCR_KEEP);
    }
}

static void conn_out(int x, int y)
{
    scr_put(x + 16, y, H_LINE, role(R_DIM), SCR_KEEP);
    scr_put(x + 17, y, "\x10", role(R_VALUE), SCR_KEEP);
}

/* The routing graphic, up to three rows from (x, y): the current connection only. */
static void conn_draw(const Editor *e, int x, int y)
{
    int m = layer_of(e)->v.conn;

    if (ops_of(e) == 4) {
        if (m == 0) {
            pill_n(e, x, y + 1, 0); rule(x + 3, y + 1, 1, 0);
            pill_n(e, x + 4, y + 1, 1); rule(x + 7, y + 1, 1, 0);
            pill_n(e, x + 8, y + 1, 2); rule(x + 11, y + 1, 1, 0);
            pill_n(e, x + 12, y + 1, 3); rule(x + 15, y + 1, 1, 0);
            conn_out(x, y + 1);
        } else if (m == 1) {
            pill_n(e, x, y, 0); rule(x + 3, y, 12, '\xBF');
            pill_n(e, x, y + 1, 1); rule(x + 3, y + 1, 1, 0);
            pill_n(e, x + 4, y + 1, 2); rule(x + 7, y + 1, 1, 0);
            pill_n(e, x + 8, y + 1, 3); rule(x + 11, y + 1, 4, '\xC1');
            conn_out(x, y + 1);
        } else if (m == 2) {
            pill_n(e, x, y, 0); rule(x + 3, y, 1, 0);
            pill_n(e, x + 4, y, 1); rule(x + 7, y, 8, '\xBF');
            pill_n(e, x, y + 1, 2); rule(x + 3, y + 1, 1, 0);
            pill_n(e, x + 4, y + 1, 3); rule(x + 7, y + 1, 8, '\xC1');
            conn_out(x, y + 1);
        } else {
            pill_n(e, x, y, 0); rule(x + 3, y, 12, '\xBF');
            pill_n(e, x, y + 1, 1); rule(x + 3, y + 1, 1, 0);
            pill_n(e, x + 4, y + 1, 2); rule(x + 7, y + 1, 8, '\xC5');
            conn_out(x, y + 1);
            pill_n(e, x, y + 2, 3); rule(x + 3, y + 2, 12, '\xD9');
        }
    } else if (m == 0) {
        pill_n(e, x, y + 1, 0); rule(x + 3, y + 1, 1, 0);
        pill_n(e, x + 4, y + 1, 1); rule(x + 7, y + 1, 9, 0);
        conn_out(x, y + 1);
    } else {
        pill_n(e, x, y, 0); rule(x + 3, y, 12, '\xBF');
        pill_n(e, x, y + 1, 1); rule(x + 3, y + 1, 12, '\xC1');
        conn_out(x, y + 1);
    }
}

/* The feedback loop over operator 1. */
static void fb_draw(const Editor *e, int x, int y)
{
    scr_put(x, y, "\xDA\xC4\x11\xC4\xBF", role(R_DIM), SCR_KEEP);
    scr_put(x, y + 1, "\xC0", role(R_DIM), SCR_KEEP);
    pill_n(e, x + 1, y + 1, 0);
    scr_put(x + 4, y + 1, "\xD9", role(R_DIM), SCR_KEEP);
}

/* A focusable value: right-aligned in three cells, on the focus bar when focused. `fg` is the role of the text when
   it is not focused. */
static void value_text(int x, int y, const char *t, int focused, Role fg)
{
    char buf[8];

    sprintf(buf, "%3s", t);
    scr_put(x, y, buf, focused ? role(R_FOCUSTEXT) : role(fg), focused ? role(R_FOCUS) : SCR_KEEP);
    if (focused) scr_put(x + 3, y, " ", SCR_KEEP, role(R_FOCUS));
}

static void top_bar(const Editor *e)
{
    int variant_focus = e->fk == F_VARIANT;
    int octave_focus = e->fk == F_OCTAVE;
    char text[24];
    char oct[4];

    scr_put(TB_CHANNEL, 0, "Channel", role(R_TEXT), SCR_KEEP);
    scr_put(TB_PREV, 0, "\x11", role(R_ACCENT), SCR_KEEP);
    sprintf(text, "%2d", e->part + 1);
    scr_put(TB_NUMBER, 0, text, role(R_VALUE), SCR_KEEP);
    scr_put(TB_NEXT, 0, "\x10", role(R_ACCENT), SCR_KEEP);
    sprintf(text, "%-*.*s", TB_NAME_W, TB_NAME_W, e->prog.name);
    scr_put(TB_NAME, 0, text, role(R_VALUE), SCR_KEEP);

    scr_put(TB_VARIANT, 0, "Variant ", role(R_TEXT), SCR_KEEP);
    scr_put(TB_VARIANT + 8, 0, ops_of(e) == 4 ? "4-OP" : "2-OP", role(variant_focus ? R_FOCUSTEXT : R_VALUE),
            variant_focus ? role(R_FOCUS) : SCR_KEEP);

    sprintf(oct, "%d", 4 + e->prog.octave);
    scr_put(TB_OCTAVE, 0, "Octave ", role(R_TEXT), SCR_KEEP);
    scr_put(TB_OCTAVE + 7, 0, oct, role(octave_focus ? R_FOCUSTEXT : R_VALUE), octave_focus ? role(R_FOCUS) : SCR_KEEP);
}

/* The held keys' names in HELD_W cells, as the pitch heard (the sound's own octave shifts the piano's), whole names only;
   what does not fit is counted as +n. */
static void held_text(unsigned long held, int octave, char *out)
{
    static const char *const NAME[12] = {"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"};
    int left = 0;
    int key;

    out[0] = '\0';
    for (key = 0; key < KEY_PIANO_KEYS; key++) left += (int)(held >> key & 1);
    for (key = 0; key < KEY_PIANO_KEYS; key++) {
        char name[10];
        int more = left > 1 ? 2 : 0;

        if (!(held >> key & 1)) continue;
        sprintf(name, "%s%s%d", out[0] != '\0' ? " " : "", NAME[key % 12], PIANO_LOW_OCTAVE + key / 12 + octave);
        if ((int)(strlen(out) + strlen(name)) + more > HELD_W) break;
        strcat(out, name);
        left--;
    }
    if (left > 0) sprintf(out + strlen(out), "+%d", left);
}

int piano_draw(int y, unsigned long held, int octave)
{
    char names[24];
    int i;

    scr_put(1, y, "\x0E", role(R_ACCENT), SCR_KEEP);
    for (i = 0; i < KEY_PIANO_KEYS; i++) {
        int pc = i % 12;
        int lit = (int)(held >> i & 1);

        if (lit && role_mono()) {   /* a change of colour might not show there */
            scr_put(KB_X + i, y, "\x07", role(R_GROUND), role(R_MIDI));
        } else if (pc == 1 || pc == 3 || pc == 6 || pc == 8 || pc == 10) {
            scr_put(KB_X + i, y, "\xDF", role(lit ? R_MIDI : R_GROUND), role(R_TEXT));
        } else if ((pc == 4 || pc == 11) && i < KEY_PIANO_KEYS - 1) {
            scr_put(KB_X + i, y, "\xDD", role(lit ? R_MIDI : R_TEXT), role(R_GROUND));
        } else {
            scr_put(KB_X + i, y, " ", role(R_TEXT), role(lit ? R_MIDI : R_TEXT));
        }
    }
    held_text(held, octave, names);
    scr_put(HELD_X, y, names, role(R_MIDI), SCR_KEEP);
    return names[0] != '\0';
}

/* The bottom row: the piano strip with what is held, the message, and the help control. */
static void bottom_bar(const Editor *e)
{
    int y = ROW_KEYS;
    int msg_x = piano_draw(y, e->piano, e->prog.octave) ? MSG_X : HELD_X;
    char msg[sizeof e->msg];

    strncpy(msg, e->msg, MSG_END - msg_x);
    msg[MSG_END - msg_x] = '\0';
    scr_put(msg_x, y, msg, role(R_VALUE), SCR_KEEP);
    scr_put(HELP_X, y, "F1", role(R_ACCENT), SCR_KEEP);
    scr_put(HELP_X + 3, y, "Help", role(R_TEXT), SCR_KEEP);
}

/* Connection and Feedback, two titled panels on one rule. */
static void voice_block(const Editor *e)
{
    const Voice *v = &layer_of(e)->v;
    int conn_focus = e->fk == F_CONN;
    int fb_focus = e->fk == F_FB;
    const char *mode = ops_of(e) == 4 ? MODE_4[v->conn & 3] : MODE_2[v->conn & 1];
    char fb[4];

    scr_fill(0, 1, WIDTH, 1, H_LINE[0], role(R_DIM), SCR_KEEP);
    scr_put(1, 1, " Connection ", role(conn_focus ? R_ACCENT : R_TEXT), SCR_KEEP);
    conn_draw(e, 2, 2);
    scr_put(25, 2, mode, role(conn_focus ? R_FOCUSTEXT : R_VALUE), conn_focus ? role(R_FOCUS) : SCR_KEEP);
    if (conn_focus) scr_put(25 + (int)strlen(mode), 2, " ", SCR_KEEP, role(R_FOCUS));
    scr_put(25, 3, ops_of(e) == 4 ? DESC_4[v->conn & 3] : DESC_2[v->conn & 1], role(R_TEXT), SCR_KEEP);

    scr_put(FB_X, 1, " Feedback ", role(fb_focus ? R_ACCENT : R_TEXT), SCR_KEEP);
    fb_draw(e, FB_X + 1, 2);
    sprintf(fb, "%2d", v->fb);
    scr_put(FB_X + 8, 3, fb, role(fb_focus ? R_FOCUSTEXT : R_VALUE), fb_focus ? role(R_FOCUS) : SCR_KEEP);
    if (fb_focus) scr_put(FB_X + 10, 3, " ", SCR_KEEP, role(R_FOCUS));
    hbar(FB_BAR_X, 3, v->fb * 2, BAR_CELLS_FB, role(R_TEXT), role(R_DIM));
}

/* The waveform name, cut to `width`; only Derived-square is shortened to fit. */
static void wave_name(int v, int width, char *out)
{
    const char *n = WAVE_NAME[v & 7];

    if ((int)strlen(n) <= width) strcpy(out, n);
    else if (v == 7) strcpy(out, "Derived-sqr");
    else {
        memcpy(out, n, (unsigned)width);
        out[width] = '\0';
    }
}

/* One parameter of operator `k` in its slot. `z` is how many 4-OP slots the operator's slot spans (1 at 4-OP, 2 at
   2-OP): the cell is 13 or 27 wide and the bar 8 or 22 cells, ending one cell before the slot's rule; text stays put. */
static void cell(const Editor *e, int k, int key, int cx, int y, int z)
{
    const Op *op = &layer_of(e)->v.op[k];
    int v = op->v[key];
    int focused = e->fk == key && e->cur == k;
    int col = rim_colour(e, k);
    int half = body_colour(e, k);
    int width = SLOT4 * z - 1;
    int bar_w = width - 5;
    char buf[32];
    int vmax = P_MAX[key];

    if (key == P_WAVE) {
        int len;

        wave_name(v, width, buf);
        len = (int)strlen(buf);
        scr_put(cx, y, buf, role(focused ? R_FOCUSTEXT : R_VALUE), focused ? role(R_FOCUS) : SCR_KEEP);
        if (focused && len < width) scr_put(cx + len, y, " ", SCR_KEEP, role(R_FOCUS));
    } else if (key == P_TREM || key == P_VIB || key == P_SUS || key == P_KSR) {
        value_text(cx, y, v ? "On" : "Off", focused, v ? R_VALUE : R_DIM);
        scr_put(cx + 4, y, v ? "\xFE" : "\xF9", v ? col : role(R_DIM), SCR_KEEP);
    } else {
        if (key == P_KSL) strcpy(buf, KSL_TEXT[v & 3]);
        else if (key == P_MULT) sprintf(buf, "x%s", MULT_TEXT[v & 15]);
        else sprintf(buf, "%d", v);
        value_text(cx, y, buf, focused, R_VALUE);
        hbar(cx + 4, y, (int)((4L * bar_w * v + vmax) / (2L * vmax)), bar_w, col, half);
    }
}

/* The waveform's one period at WAVE_W points and BAND_PIXELS heights, as the colour `rim` of each pixel set, -1 for none. */
static void wave_grid(signed char g[BAND_PIXELS][WAVE_W], int wave, int rim)
{
    int ys[WAVE_W];
    int i;
    int r;

    memset(g, 0xFF, BAND_PIXELS * WAVE_W);
    for (i = 0; i < WAVE_W; i++) ys[i] = BAND_PIXELS / 2 - WAVE_PIXELS[wave & 7][i];
    for (i = 0; i < WAVE_W; i++) {
        int yv = ys[i];

        g[yv][i] = (signed char)rim;
        if (i > 0) {
            int p = ys[i - 1];
            int lo = p < yv ? p : yv;
            int hi = p < yv ? yv : p;

            for (r = lo + 1; r < hi; r++) g[r][i] = (signed char)rim;
        }
    }
}

/* Band row `r` of the waveform: two pixels a cell, the top as the foreground of a half block and the bottom as its
   background. */
static void wave_row(signed char g[BAND_PIXELS][WAVE_W], int x, int y, int r)
{
    int i;

    for (i = 0; i < WAVE_W; i++) {
        int t = g[2 * r][i];
        int b = g[2 * r + 1][i];

        if (t < 0 && b < 0) scr_put(x + i, y, " ", role(R_TEXT), role(R_GROUND));
        else if (t == b) scr_put(x + i, y, " ", t, t);
        else if (t < 0) scr_put(x + i, y, "\xDC", b, role(R_GROUND));
        else scr_put(x + i, y, "\xDF", t, b < 0 ? role(R_GROUND) : b);
    }
}

/* floor((k * n + d) / (2 * d)) for n <= d < 2^31 and k < 2^8, without a product past 32 bits: the quotient comes a bit of
   k at a time (Horner), keeping the remainder under 2d. */
static unsigned long round_scaled(unsigned k, unsigned long n, unsigned long d)
{
    unsigned long m = 2 * d;
    unsigned long q = 0;
    unsigned long r = 0;
    int bit;

    for (bit = 7; bit >= 0; bit--) {
        q *= 2;
        r *= 2;
        if (r >= m) {
            r -= m;
            q++;
        }
        if ((k >> bit) & 1) {
            r += n;
            if (r >= m) {
                r -= m;
                q++;
            }
        }
    }
    r += d;
    if (r >= m) q++;
    return q;
}

/* The envelope's height at each of ENV_W points on a fixed time scale, 0 to `scale` (4 * the scanlines of a cell - 1: 63
   on a VGA, 55 on an EGA, 7 for half blocks). The shape is the attack curve, then the decay to the sustain level, the hold
   (Sustained), then the release. Every quantity is a whole number over a small common denominator, so the rounding is
   exact:
     peak       = (OL + 1) / 64, at least 0.1;   sustain fraction = (SL + 1) / 16
     time       = 28 * (2 * point + 1) over 110 of a second step;   attack time = 99 * (15 - AR) over the same
     decay time = (16 - DR) * (15 - SL) / 16;    release time = 16 - RR (0 is never; DR 0 never decays)
   The heights are scale * peak * level, rounded half up. */
static void env_levels(const Op *op, int scale, unsigned char *out)
{
    int ar = op->v[P_AR];
    int dr = op->v[P_DR];
    int sl = op->v[P_SL];
    int rr = op->v[P_RR];
    int ol = op->v[P_OL];
    int sus = op->v[P_SUS];
    int floor_peak = ol + 1 <= 6;
    unsigned long pm = floor_peak ? 1UL : (unsigned long)(ol + 1);
    unsigned long pd = floor_peak ? 10UL : 64UL;
    long df = dr == 0 ? 16L : 16L - dr;
    int i;

    for (i = 0; i < ENV_W; i++) {
        long t = 28L * (2 * i + 1);
        long a = 0;
        long b = 1;

        if (ar != 0) {
            long att = 99L * (15 - ar);

            if (t < att) {
                a = t * (2 * att - t);
                b = att * att;
            } else {
                long x = t - att;

                if (sl < 15 && (dr == 0 || 16 * x < 110 * df * (15 - sl))) {
                    if (dr == 0) {
                        a = 1;
                        b = 1;
                    } else {
                        b = 110 * df;
                        a = b - x;
                    }
                } else {
                    long past = 8 * x - 55 * df * (sl < 15 ? 15 - sl : 0) - 7040L * sus;

                    if (past < 0 || rr == 0) {
                        a = sl + 1;
                        b = 16;
                    } else {
                        b = 880L * (16 - rr);
                        a = 55L * (sl + 1) * (16 - rr) - past;
                        if (a < 0) a = 0;
                    }
                }
            }
        }
        out[i] = (unsigned char)round_scaled(2 * scale, pm * (unsigned long)a, pd * (unsigned long)b);
    }
}

/* Which of the half-block envelope's pixel classes pixel `p` (0 at the top) of point `i` is: 0 clear, 1 body, 2 rim. */
static int half_class(const unsigned char *hs, int i, int p)
{
    int n = hs[i];
    int low = i > 0 ? hs[i - 1] : 0;
    int next = i < ENV_W - 1 ? hs[i + 1] : n;
    int h = BAND_PIXELS - 1 - p;

    if (next < low) low = next;
    return n == 0 ? 0 : h >= n ? 0 : (h == n - 1 || h > low) ? 2 : 1;
}

/* Band row `r` of the envelope in half blocks, today's: a lit rim over a solid body, two pixels a cell (a half block with
   the rim as foreground and the body as background), one column a point. The top pixel row stays clear. */
static void env_row_halves(const unsigned char *hs, int x, int y, int r, int rim, int body)
{
    int paint[3];
    int i;

    paint[0] = -1;
    paint[1] = body;
    paint[2] = rim;
    for (i = 0; i < ENV_W; i++) {
        int ct = paint[half_class(hs, i, 2 * r)];
        int cb = paint[half_class(hs, i, 2 * r + 1)];

        if (ct < 0 && cb < 0) scr_put(x + i, y, r == BAND_ROWS - 1 && hs[i] == 0 ? "_" : " ", role(R_DIM), role(R_GROUND));
        else if (ct == cb) scr_put(x + i, y, " ", ct, ct);
        else if (ct < 0) scr_put(x + i, y, "\xDC", cb, role(R_GROUND));
        else scr_put(x + i, y, "\xDF", ct, cb < 0 ? role(R_GROUND) : cb);
    }
}

/* Band row `r` of the envelope in the font's partial blocks: a solid body, `lines` scanlines a cell, one column a point,
   4 * lines heights. Each cell holds the scanlines of its height that fall in it, from the bottom of the band up; no rim,
   the top scanline stays clear. */
static void env_row_blocks(const unsigned char *hs, int x, int y, int r, int body, int lines)
{
    int i;

    for (i = 0; i < ENV_W; i++) {
        int n = hs[i];
        int f = n - (BAND_ROWS - 1 - r) * lines;
        char glyph[2];

        if (f > lines) f = lines;
        glyph[1] = '\0';
        if (f <= 0) scr_put(x + i, y, r == BAND_ROWS - 1 && n == 0 ? "_" : " ", role(R_DIM), role(R_GROUND));
        else if (f == lines) scr_put(x + i, y, " ", body, body);
        else {
            glyph[0] = (char)VIDEO_BLOCK[f - 1];
            scr_put(x + i, y, glyph, body, role(R_GROUND));
        }
    }
}

/* The background of rows y0 to y1. */
static void ground(int y0, int y1)
{
    scr_fill(0, y0, WIDTH, y1 - y0 + 1, ' ', role(R_TEXT), role(R_GROUND));
}

/* The frame's left and right edges on rows y0 to y1. */
static void edges(int y0, int y1)
{
    scr_fill(0, y0, 1, y1 - y0 + 1, '\xB3', role(R_DIM), SCR_KEEP);
    scr_fill(EDGE, y0, 1, y1 - y0 + 1, '\xB3', role(R_DIM), SCR_KEEP);
}

/* The colour of operator rule `j`: the selected operator's two rules are lit. */
static int rule_colour(const Editor *e, int j)
{
    return role(j == e->cur || j == e->cur + 1 ? R_LIT : R_DIM);
}

static void step(void (*yield)(void))
{
    if (yield) yield();
}

static void part_top(const Editor *e, void (*yield)(void))
{
    ground(0, 0);
    top_bar(e);
    step(yield);
}

/* Rows 1 to 4: Connection and Feedback, the frame's top edge and the Connection|Feedback divider. */
static void part_voice(const Editor *e, void (*yield)(void))
{
    int frame = role(R_DIM);

    ground(1, ROW_HEAD - 1);
    voice_block(e);
    scr_put(0, 1, "\xDA", frame, SCR_KEEP);
    scr_put(MIDDLE, 1, "\xC2", frame, SCR_KEEP);
    scr_put(EDGE, 1, "\xBF", frame, SCR_KEEP);
    edges(2, ROW_HEAD - 1);
    scr_fill(MIDDLE, 2, 1, ROW_HEAD - 2, '\xB3', frame, SCR_KEEP);
    step(yield);
}

/* Row ROW_HEAD: the rule over the table, its title, the operator rules' tops and the operator headers. */
static void grid_head(const Editor *e)
{
    int n = ops_of(e);
    int slot = SLOT4 * (4 / n);
    int frame = role(R_DIM);
    int j;
    int k;

    ground(ROW_HEAD, ROW_HEAD);
    scr_fill(0, ROW_HEAD, WIDTH, 1, H_LINE[0], frame, SCR_KEEP);
    scr_put(1, ROW_HEAD, " Parameters ", role(R_TEXT), SCR_KEEP);
    scr_put(0, ROW_HEAD, "\xC3", frame, SCR_KEEP);
    for (j = 0; j <= n; j++) {
        int x = L0 + j * slot;

        scr_put(x, ROW_HEAD, x == EDGE ? "\xB4" : x == MIDDLE ? "\xC5" : "\xC2", rule_colour(e, j), SCR_KEEP);
    }
    for (k = 0; k < n; k++) {
        int cx = L0 + k * slot + 1;

        pill_n(e, cx, ROW_HEAD, k);
        scr_put(cx + 4, ROW_HEAD, is_carrier(e, k) ? "CARRIER" : "MODULATOR",
                role(k == e->cur ? R_VALUE : is_carrier(e, k) ? R_LIT : R_TEXT), SCR_KEEP);
    }
}

/* Parameter row `key`: its name and every operator's cell, between one rule per operator and the right edge. */
static void grid_row(const Editor *e, int key)
{
    int n = ops_of(e);
    int z = 4 / n;
    int slot = SLOT4 * z;
    int y = ROW_HEAD + 1 + key;
    int focused = e->fk == key;
    int j;
    int k;

    ground(y, y);
    edges(y, y);
    for (j = 0; j <= n; j++) scr_put(L0 + j * slot, y, "\xB3", rule_colour(e, j), SCR_KEEP);
    if (focused) scr_put(1, y, "\x10", role(R_ACCENT), SCR_KEEP);
    scr_put(2, y, PARAM_NAME[key], role(focused ? R_VALUE : R_TEXT), SCR_KEEP);
    for (k = 0; k < n; k++) cell(e, k, key, L0 + k * slot + 1, y, z);
}

/* Rows ROW_HEAD to ROW_BAND - 1, a row at a time. */
static void part_grid(const Editor *e, void (*yield)(void))
{
    int key;

    grid_head(e);
    step(yield);
    for (key = 0; key < P_COUNT; key++) {
        grid_row(e, key);
        step(yield);
    }
}

/* Rows ROW_BAND to ROW_END: the rule that closes the table (with the operator rules' ends), the selected operator's
   waveform (under the names) and envelope (under the operators), and the frame's bottom edge. The Waveform|Envelope
   divider is column L0. */
static void part_band(const Editor *e, void (*yield)(void))
{
    static signed char wave[BAND_PIXELS][WAVE_W];
    unsigned char hs[ENV_W];
    int n = ops_of(e);
    int slot = SLOT4 * (4 / n);
    int frame = role(R_DIM);
    int rim = rim_colour(e, e->cur);
    int body = body_colour(e, e->cur);
    int lines = video_block_lines();
    int j;
    int r;

    wave_grid(wave, layer_of(e)->v.op[e->cur].v[P_WAVE], rim);
    env_levels(&layer_of(e)->v.op[e->cur], lines != 0 ? BAND_ROWS * lines - 1 : BAND_PIXELS - 1, hs);

    ground(ROW_BAND, ROW_BAND);
    scr_fill(0, ROW_BAND, WIDTH, 1, H_LINE[0], frame, SCR_KEEP);
    scr_put(0, ROW_BAND, "\xC3", frame, SCR_KEEP);
    scr_put(EDGE, ROW_BAND, "\xB4", frame, SCR_KEEP);
    for (j = 0; j <= n; j++) {
        int x = L0 + j * slot;

        scr_put(x, ROW_BAND, x == EDGE ? "\xB4" : x == L0 ? "\xC5" : "\xC1", rule_colour(e, j), SCR_KEEP);
    }
    scr_put(1, ROW_BAND, " Waveform ", role(R_TEXT), SCR_KEEP);
    scr_put(ENV_X, ROW_BAND, " Envelope ", role(R_TEXT), SCR_KEEP);
    step(yield);

    for (r = 0; r < BAND_ROWS; r++) {
        int y = ROW_BAND + 1 + r;

        ground(y, y);
        edges(y, y);
        scr_put(L0, y, "\xB3", frame, SCR_KEEP);
        wave_row(wave, 2, y, r);
        if (lines != 0) env_row_blocks(hs, ENV_X, y, r, body, lines);
        else env_row_halves(hs, ENV_X, y, r, rim, body);
        step(yield);
    }

    ground(ROW_END, ROW_END);
    scr_fill(0, ROW_END, WIDTH, 1, H_LINE[0], frame, SCR_KEEP);
    scr_put(0, ROW_END, "\xC0", frame, SCR_KEEP);
    scr_put(L0, ROW_END, "\xC1", frame, SCR_KEEP);
    scr_put(EDGE, ROW_END, "\xD9", frame, SCR_KEEP);
    step(yield);
}

static void part_bottom(const Editor *e, void (*yield)(void))
{
    ground(ROW_KEYS, ROW_KEYS);
    bottom_bar(e);
    step(yield);
}

/* The parameters the band reads: the waveform and the envelope's six. */
static const unsigned char BAND_KEYS[] = {P_AR, P_DR, P_SL, P_RR, P_OL, P_WAVE, P_SUS};

/* The parameter row in focus, or -1 when the focus is on another row. */
static int param_focus(const Editor *e)
{
    return e->fk < P_COUNT ? e->fk : -1;
}

unsigned chan_parts(const Editor *before, const Editor *after)
{
    const Voice *a = &layer_of(before)->v;
    const Voice *b = &layer_of(after)->v;
    unsigned parts = 0;
    int n = ops_of(after);
    unsigned i;

    if (ops_of(before) != n || before->help != after->help) return SD_ALL;

    if (before->part != after->part || strcmp(before->prog.name, after->prog.name) != 0 ||
        before->prog.octave != after->prog.octave || (before->fk == F_VARIANT) != (after->fk == F_VARIANT) ||
        (before->fk == F_OCTAVE) != (after->fk == F_OCTAVE)) {
        parts |= SD_TOP;
    }

    if (a->conn != b->conn || a->fb != b->fb || (before->fk == F_CONN) != (after->fk == F_CONN) ||
        (before->fk == F_FB) != (after->fk == F_FB)) {
        parts |= SD_VOICE;
    }

    if (before->cur != after->cur || a->conn != b->conn || param_focus(before) != param_focus(after) ||
        memcmp(a->op, b->op, (unsigned)n * sizeof(Op)) != 0) {
        parts |= SD_GRID;
    }

    if (before->cur != after->cur || a->conn != b->conn) {
        parts |= SD_BAND;
    } else {
        for (i = 0; i < sizeof BAND_KEYS && !(parts & SD_BAND); i++) {
            if (a->op[after->cur].v[BAND_KEYS[i]] != b->op[after->cur].v[BAND_KEYS[i]]) parts |= SD_BAND;
        }
    }
    if (before->piano != after->piano || before->prog.octave != after->prog.octave ||
        strcmp(before->msg, after->msg) != 0) {
        parts |= SD_BOTTOM;
    }
    return parts;
}

void chan_draw(const Editor *e, const Editor *shown, void (*yield)(void))
{
    unsigned parts = shown ? chan_parts(shown, e) : SD_ALL;
    const HelpRow *rows;
    int count;

    if (e->help) parts = SD_ALL;
    if (parts & SD_TOP) part_top(e, yield);
    if (parts & SD_VOICE) part_voice(e, yield);
    if (parts & SD_GRID) part_grid(e, yield);
    if (parts & SD_BAND) part_band(e, yield);
    if (parts & SD_BOTTOM) part_bottom(e, yield);
    if (e->help) {
        rows = key_help(K_CHANNEL, &count);
        chan_help_draw(e->help, rows, count, yield);
    }
}

static int has_bar(int key)
{
    return key != P_WAVE && key != P_TREM && key != P_VIB && key != P_SUS && key != P_KSR;
}

static void hit_set(SynthHit *h, int kind, int k, int key, int bx, int bw)
{
    h->kind = kind;
    h->k = k;
    h->key = key;
    h->bx = bx;
    h->bw = bw;
}

void chan_hit(const Editor *e, int x, int y, SynthHit *h)
{
    int n = ops_of(e);
    int slot = SLOT4 * (4 / n);
    int k;

    hit_set(h, SH_NONE, 0, 0, 0, 0);
    if (y == 0) {
        if (x == TB_PREV) hit_set(h, SH_PREV, 0, 0, 0, 0);
        else if (x == TB_NEXT) hit_set(h, SH_NEXT, 0, 0, 0, 0);
        else if (x >= TB_VARIANT && x < TB_VARIANT + 12) hit_set(h, SH_VARIANT, 0, 0, 0, 0);
        else if (x >= TB_OCTAVE && x < TB_OCTAVE + 8) hit_set(h, SH_OCTAVE, 0, 0, 0, 0);
    } else if (y == ROW_KEYS) {
        if (x >= HELP_X && x <= EDGE) hit_set(h, SH_HELP, 0, 0, 0, 0);
    } else if (y >= 1 && y < ROW_HEAD) {
        if (x >= 1 && x < MIDDLE) {
            hit_set(h, x >= 2 && x <= 19 && y >= 2 ? SH_CONN_CYCLE : SH_CONN, 0, 0, 0, 0);
        } else if (x > MIDDLE && x < EDGE) {
            if (y == 3 && x >= FB_BAR_X && x < FB_BAR_X + BAR_CELLS_FB) hit_set(h, SH_BAR, 0, F_FB, FB_BAR_X, BAR_CELLS_FB);
            else hit_set(h, SH_FB, 0, 0, 0, 0);
        }
    } else if (y == ROW_HEAD) {
        for (k = 0; k < n; k++) {
            int cx = L0 + k * slot + 1;

            if (x >= cx && x < cx + slot - 1) hit_set(h, SH_OPHEAD, k, 0, 0, 0);
        }
    } else if (y > ROW_HEAD && y < ROW_BAND) {
        int key = y - ROW_HEAD - 1;

        if (x >= 1 && x < L0) {
            hit_set(h, SH_ROW, 0, key, 0, 0);
            return;
        }
        for (k = 0; k < n; k++) {
            int cx = L0 + k * slot + 1;
            int bar_w = slot - 1 - 5;

            if (x < cx || x >= cx + slot - 1) continue;
            if (has_bar(key) && x >= cx + 4 && x < cx + 4 + bar_w) hit_set(h, SH_BAR, k, key, cx + 4, bar_w);
            else hit_set(h, SH_CELL, k, key, 0, 0);
        }
    } else if (y > ROW_BAND && y < ROW_END && x >= 2 && x < 2 + WAVE_W) {
        hit_set(h, SH_ROW, 0, P_WAVE, 0, 0);
    }
}
