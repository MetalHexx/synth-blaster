/* SYNBLAST's one colour table. A screen asks for a role, never for a colour; each role has an index for the colour view
   and one for the mono view. SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_ROLES_H
#define SYNBLAST_ROLES_H

typedef enum {
    R_GROUND,      /* the screen's black */
    R_TEXT,        /* quiet text and labels */
    R_VALUE,       /* values and names */
    R_DIM,         /* what is idle or empty */
    R_ACCENT,      /* the title and accents */
    R_LIT,         /* lit values and bars */
    R_BODY,        /* secondary glow: the voice blocks, the 4-OP mark */
    R_MIDI,        /* MIDI coming in, and nothing else: activity lights and keys being played */
    R_SELECT,      /* the background of the selected row's reverse video */
    R_FOCUS,       /* the background of the focused field */
    R_FOCUSTEXT,   /* text on R_SELECT and R_FOCUS */
    R_WINDOW,      /* a pop-up window's background: blue */
    R_FADER,       /* the layer crossfader's line: blue */
    R_HANDLE,      /* its handle: the light magenta of R_MIDI */
    R_HANDLEBG,    /* the focused handle's background, the handle in reverse video */
    R_COUNT
} Role;

/* The view: mono on a monochrome display or with /MONO (main sets it from video_mono). */
void role_set_mono(int mono);
int role_mono(void);

/* The colour index (0-15) of `r` for the current view. */
int role(Role r);

#endif
