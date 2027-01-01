/* SYNBLAST's screens. Each draws into the back buffer from a state struct and never reads the engine itself; the caller
   flushes. SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_SCREENS_H
#define SYNBLAST_SCREENS_H

#include "editor.h"
#include "keys.h"

#define OVW_CHANNELS 16
#define OVW_VOLUME_MAX 127

typedef struct {
    unsigned char vol, pan, voices, active;   /* pan 'L' 'C' 'R'; active: the channel sounds (voices > 0) */
    unsigned char drums;                      /* the channel plays a kit: the row is marked DRUM and names the kit */
    unsigned char four, layered;              /* the program: a layer of it is four-operator; it has two layers */
    unsigned char muted;                      /* a layer of the side that plays is muted */
    unsigned char bank, number, edited;       /* the program or kit picked on it, both from 0; it differs from that */
    char name[17];
} ovw_chan_t;

/* The overview's fields of a channel, left to right: the order Tab goes through them. */
enum { OVW_FOCUS_BANK, OVW_FOCUS_PROGRAM, OVW_FOCUS_VOLUME, OVW_FOCUS_POSITION, OVW_FOCUS_COUNT };

/* A notice on the overview's row 21, about how the input was chosen. */
enum { OVW_NOTICE_NONE, OVW_NOTICE_PASSED, OVW_NOTICE_UNSAVED };

typedef struct {
    const char *version;          /* SYNBLAST_VERSION in use; "X.Y.Z" in the samples */
    int route;                    /* the input: INPUT_MPU or INPUT_SB */
    unsigned port;                /* the input's port */
    unsigned long dropped, errors;
    unsigned voices;              /* in use, 0-18 */
    int check;                    /* check mode: the hints row says so */
    int notice;                   /* OVW_NOTICE_*: PASSED says the saved MPU-401 was passed over for Sound Blaster MIDI,
                                     UNSAVED that the choice could not be saved */
    int selected, focus;          /* channel 0-15; focus OVW_FOCUS_* */
    int deep;                     /* the chip's tremolo and vibrato depth is Deep, which the hints row says */
    unsigned long piano;          /* the piano keys held on the selected channel (bit k is key k) */
    signed char octave;           /* the selected channel's own octave, which shifts the names of the held keys */
    char drum_names[STRIP_DRUMS_W + 1];   /* the held keys' drums, while the selected channel plays a kit */
    ovw_chan_t chan[OVW_CHANNELS];
} ovw_state_t;

/* The overview, in 80x25 and never in the last column. Rows: 0 the header, 1 the column heads, 2 to 17 the channels, 19
   the voices total, 21 the notice, 23 the key hints (in check mode, the mode) with the depth and the selected channel's
   drums setting, 24 the piano strip. A channel's row starts with its marker cell (the selection mark, or a space), then
   its number right-aligned in two cells, then a space; then its bank, program number, name and `*`, the layer and
   four-operator marks (a drum channel's DRUM in place of both), the activity light, its voices, volume, position and
   mute. */

/* Starts the overview for input `route` (INPUT_MPU or INPUT_SB) at `port`, in check mode or not, with channel 1 selected
   and Program focused, and `notice` (OVW_NOTICE_*) on row 21. */
void ovw_open(int route, unsigned port, int check, int notice);

/* Fills `st` from the engine, the chip's depth, ring_overruns() and parse_errors(), and from the overview's own route,
   port, mode, notice, selection and focus. */
void ovw_fill(ovw_state_t *st);

/* Non-zero when the two states would draw differently. */
int ovw_differs(const ovw_state_t *a, const ovw_state_t *b);

/* The selected channel (0-15) and the focused field (OVW_FOCUS_*), which the overview owns. Out of range, either is
   clamped. */
int ovw_selected(void);
void ovw_select(int channel);
int ovw_focus(void);
void ovw_set_focus(int focus);

/* What a cell of the overview is, for the mouse. */
enum { OVW_HIT_NONE, OVW_HIT_ROW, OVW_HIT_BAR, OVW_HIT_POSITION, OVW_HIT_BANK, OVW_HIT_PROGRAM, OVW_HIT_NAME,
       OVW_HIT_DEPTH, OVW_HIT_DRUMS };

typedef struct {
    int kind;      /* OVW_HIT_* */
    int chan;      /* the channel of the row hit; 0 for OVW_HIT_DEPTH and OVW_HIT_DRUMS, which are on no row */
    int column;    /* OVW_HIT_BAR: the cell of the bar, 0 to its last */
    int value;     /* OVW_HIT_BAR: the volume it sets, 0-127; OVW_HIT_POSITION: 'L', 'C' or 'R' */
} ovw_hit_t;

/* What lies at cell (x, y): a channel's bank, its program number, its program's name, its volume bar, its position
   letters L, C and R, or anywhere else on its row; or the F4 depth hint or the F5 drums hint of the hints row. */
int ovw_hit(int x, int y, ovw_hit_t *hit);

/* The bar's cell under column `x` (clamped to the bar's ends) and the volume that sets, rounded to the nearest. */
void ovw_bar_at(int x, int *column, int *value);

/* Draws into the back buffer the rows of `st` that differ from `shown`, or every row when `shown` is NULL. Calls
   `yield` (when not NULL) after composing each row, so the caller can serve MIDI between rows. */
void ovw_draw(const ovw_state_t *st, const ovw_state_t *shown, void (*yield)(void));

/* Draws the hints row alone, in the colour dim_under leaves it: for the depth changing under the sound list. */
void ovw_draw_dimmed_hints(const ovw_state_t *st);

/* A framed window: its corners and the cells between them, inclusive. */
typedef struct { int x0, y0, x1, y1; } Win;

/* The window's body and frame (a single box in R_VALUE on R_WINDOW), `title` on its top line and `right` (NULL for none)
   at the top right. The overview's help, the quit prompt and the setup screen are drawn with it. */
void window_draw(const Win *w, const char *title, const char *right);

/* Dims what the back buffer holds to one quiet colour on black, rows 0 to 23, calling `yield` (when not NULL) after
   each row. Row 24 stays as it is. */
void dim_under(void (*yield)(void));

/* The overview's help overlay over what the back buffer holds: dims it, then draws a window of `title` with the key
   table `rows` (`count` of them) and its footer. Calls `yield` (when not NULL) between pieces. */
void help_draw(const char *title, const HelpRow *rows, int count, void (*yield)(void));

/* Is cell (x, y) inside the overview's help window? */
int help_hit(int x, int y);

/* The channel view's help overlay, a larger window: page 1 is the key table `rows`, page 2 what the controls mean. Calls
   `yield` (when not NULL) between pieces. chan_help_hit says whether cell (x, y) is inside the window. */
void chan_help_draw(int page, const HelpRow *rows, int count, void (*yield)(void));
int chan_help_hit(int x, int y);

/* The quit prompt, shown over the overview when Esc quits with edits that would be lost: dims what the back buffer holds,
   then draws a window with the question and the buttons Quit (PROMPT_QUIT) and Stay (PROMPT_STAY), the one numbered
   `focus` lit. Calls `yield` (when not NULL) between pieces. prompt_hit gives the button under cell (x, y), PROMPT_REST
   for the rest of the window and -1 outside it. */
#define PROMPT_QUIT 0
#define PROMPT_STAY 1
#define PROMPT_REST 2
void prompt_draw(int focus, void (*yield)(void));
int prompt_hit(int x, int y);

/* The overview help's title: "Help", the middle dot (CP437 FAh), "Overview". */
#define OVW_HELP_TITLE "Help \xFA" " Overview"

/* The channel view of the channel in an Editor, showing its selected layer: row 0 the channel, the program's bank
   and its number, each between its arrows, then its name and `*` (on drums the bank, the kit's number and the
   selected drum's key and name, each between arrows, and `*` for an edited drum), row 1 the layer tabs (a muted
   layer's reads "Muted"), with the crossfader between them while there are two layers, and the layer's Detune,
   Interval and Variant, rows 2 to 5 Connection and Feedback, rows 6 to 17 the parameter grid, rows 18 to 23 the
   waveform and the envelope of the focused operator, row 24 the piano strip, Octave (on drums Pitch) and the help
   control. It draws from the Editor alone, never the engine, and never in the last column. Drawn in parts that own
   whole rows, so one part can be drawn over a screen that was right for the old state. */
#define SD_TOP 0x01
#define SD_LAYER 0x02
#define SD_VOICE 0x04
#define SD_GRID 0x08
#define SD_BAND 0x10
#define SD_BOTTOM 0x20
#define SD_ALL 0x3F

/* The parts whose drawing reads a field that differs between the two states, by comparing the fields the drawing reads
   (not `last_make`): 0 means the screen is the same. SD_ALL when the help page differs. */
unsigned chan_parts(const Editor *before, const Editor *after);

/* Draws into the back buffer the parts of `e` that differ from `shown`, or all of them when `shown` is NULL, then the
   help over everything when `e` has it open (the help is always drawn in full). Calls `yield` (when not NULL) after
   each row of the grid and of the band, and after the other parts, so the caller can serve MIDI between them. */
void chan_draw(const Editor *e, const Editor *shown, void (*yield)(void));

/* What cell (x, y) of the channel view is, for a click: the control, the operator, the row, the bar with its extent. It
   follows the layout chan_draw uses for the selected layer. */
void chan_hit(const Editor *e, int x, int y, SynthHit *h);

/* The crossfader's line is FADER_CELLS cells. chan_fader_cell gives the cell (0 the first) the handle stands on for a
   crossfader value: the end cells only for 0 and 127, where a layer is off, the middle one only for XFADE_CENTRE, any
   other value the nearest of the cells between. chan_fader_value gives the value a cell sets; a cell past an end is that
   end's. */
#define FADER_CELLS 13
int chan_fader_cell(int xfade);
int chan_fader_value(int cell);

/* The channel view's row 24 under the sound list: the piano strip and Octave, or with a `pitch` above 0 the drum's
   Pitch, lit and unfocused, and F1 Help dimmed, F1 doing nothing there. `drums` is piano_draw's. */
void chan_list_row(unsigned long held, int octave, const char *drums, int pitch);

/* The sound list, a window over either view: the bank between two arrows, and 48 of its programs in three columns of
   LIST_ROWS, the channel's own selected. On a drum channel it holds the bank's kits, each at its slot's place, an empty
   slot blank. Over row 24 it keeps the view's piano strip lit. */
#define LIST_ROWS 16

typedef struct {
    int part;                     /* the channel, 0-15 */
    unsigned char bank, number;   /* the program or kit picked on it, both from 0: the selection */
    unsigned char first;          /* the first of the eight columns shown, 0 to 5 */
    unsigned long piano;          /* the piano keys held (bit k is key k) */
    signed char octave;           /* the octave of the channel's program, which shifts the names of the held keys */
    unsigned char channel_view;   /* the view underneath is the channel view */
    unsigned char drums;          /* the channel plays a kit: the list is of kits */
    unsigned char pitch;          /* then, over the channel view, the selected drum's pitch; else 0 */
    char drum_names[STRIP_DRUMS_W + 1];   /* on drums, the held keys' drums */
} list_state_t;

/* Starts the list on channel `part` (0-15), over the channel view or the overview: the program's column as far right as
   it goes. */
void list_open(int part, int channel_view);

/* Fills `st` from the engine and the piano. The columns scroll only when the selection would leave them. */
void list_fill(list_state_t *st);

/* Non-zero when the two states would draw differently. */
int list_differs(const list_state_t *a, const list_state_t *b);

/* With `shown` NULL, dims the view the back buffer holds and draws the window and row 24; else only what differs from
   `shown`, the view left as it is. Calls `yield` (when not NULL) after each row. */
void list_draw(const list_state_t *st, const list_state_t *shown, void (*yield)(void));

/* What a cell of the list is, for the mouse. LIST_HIT_LEFT and LIST_HIT_RIGHT are the arrows beside the columns, while
   there are programs that way; LIST_HIT_CANCEL is the key row's "Esc Cancel". */
enum { LIST_HIT_NONE, LIST_HIT_PROGRAM, LIST_HIT_BANK_PREV, LIST_HIT_BANK_NEXT, LIST_HIT_LEFT, LIST_HIT_RIGHT,
       LIST_HIT_CANCEL };

/* What lies at cell (x, y) of the list as `st` shows it; for LIST_HIT_PROGRAM, `*number` is the program or the kit's slot
   (0-127). An empty kit slot is LIST_HIT_NONE. */
int list_hit(const list_state_t *st, int x, int y, int *number);

/* The piano strip on row y of the back buffer, from column 1 to the held notes' names: 29 keys, those in bit order
   of `held` lit (a bullet on a mono view, so that colour is not what shows it), and from column 33 what the held
   keys play. With `drums` NULL that is their names, as the pitch heard with a sound of octave `octave` (-4 to +3);
   else `drums`, a drum channel's names as piano_drum_names writes them, or a notice of at most STRIP_DRUMS_W cells.
   Writes only those cells; the caller clears the row. */
void piano_draw(int y, unsigned long held, int octave, const char *drums);

/* What the strip names on drum channel `part` for the keys `held` has down: the drum on the note each started, whole
   names, two spaces apart, then +n for those that don't fit. A note with no drum is not named. Reads the engine, so it is
   for filling a state, never for drawing. */
void piano_drum_names(int part, unsigned long held, char out[STRIP_DRUMS_W + 1]);

/* A pill: an operator's number `label` on the colour `col` between half blocks, at (x, y). Returns the column after it. */
int pill_draw(int x, int y, const char *label, int col);

/* The setup screen, which asks which MIDI input to use: a window over a black screen with a row for each input, 0 the
   MPU-401 and 1 Sound Blaster MIDI (the same numbers as INPUT_MPU and INPUT_SB). Never draws in the last column. */
#define SETUP_INPUTS 2
enum { SETUP_OK, SETUP_NO_PORT, SETUP_SILENT };

typedef struct {
    const char *version;               /* SYNBLAST_VERSION; "X.Y.Z" in the samples */
    unsigned port[SETUP_INPUTS];       /* the P port (0 when none) and the A base */
    unsigned char state[SETUP_INPUTS]; /* SETUP_OK, SETUP_NO_PORT (the MPU-401 with no P) or SETUP_SILENT (does not answer) */
    int focus;                         /* the focused input: always an available one */
    int heard;                         /* the input a note chose, or -1 */
    int mouse;                         /* a driver answered: the hints say a click chooses */
    int check;                         /* /CHECK /SETUP: the hints say it reports on COM1 */
} setup_state_t;

/* Draws into the back buffer the parts of `st` that differ from `shown`, or all of it when `shown` is NULL. Calls `yield`
   (when not NULL) after each piece. */
void setup_draw(const setup_state_t *st, const setup_state_t *shown, void (*yield)(void));

/* The input row under cell (x, y), or -1. */
int setup_hit(int x, int y);

/* Lab only (/DUMP): the reference screens, drawn from fixed sample data. Each fills a state struct and calls the same
   drawing the running program does; none reads the engine. The version shows as "X.Y.Z". */

/* Is `screen` one sample_draw knows? Names compare without regard to case. */
int sample_known(const char *screen);

/* Draws `screen` into the back buffer, every row, and returns 1; returns 0 and draws nothing for an unknown name. The
   caller flushes. */
int sample_draw(const char *screen);

#endif
