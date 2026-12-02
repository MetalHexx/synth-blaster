/* SYNBLAST's 80x25 text screen, from ReBeep Studio's. Everything is drawn in colour into a back buffer of char/attribute
   words; a flush copies to the card only the cells that differ from what the card shows, a row at a time: as they are to
   B800:0000 or, on a mono card, converted to B000:0000. SPDX-License-Identifier: MIT */
#ifndef SYNBLAST_VIDEO_H
#define SYNBLAST_VIDEO_H

#define VIDEO_COLS 80
#define VIDEO_ROWS 25
#define VIDEO_BYTES (VIDEO_ROWS * VIDEO_COLS * 2)   /* the screen as character, attribute pairs */

/* Sets 80x25 colour text unless the mode is 2 (BW80), 3 or 7 (a mono card: MDA, Hercules, or an EGA or VGA set up for a
   mono monitor), loads the blocks, turns blink off (bit 7 of an attribute then selects a bright background), hides the
   cursor and blanks the back buffer, the shadow and the screen. The two buffers are far, 4,000 bytes each: returns 0,
   having touched nothing, when there is no memory. `force_mono` is /MONO. video_restore() undoes it, clears the
   screen, and does nothing when the screen is not open. Safe to call again. */
int video_init(int force_mono);
void video_restore(void);

/* 1 when the mono view applies: a mono card, BIOS mode 2, a mono analog monitor the VGA BIOS reports, or /MONO. Valid
   after video_init. The role table's mono column is for it. */
int video_mono(void);

/* VIDEO_BLOCK[k - 1] fills the bottom k scanlines. C0h-DFh copy the 8th pixel column into the 9th on VGA, so the blocks
   join. video_init loads them into the font over line-drawing codes no screen uses, on an EGA or VGA, and video_restore
   puts the ROM font back. */
extern const unsigned char VIDEO_BLOCK[15];   /* C7 CA CB CC CE CF D0 D1 D2 D3 D4 D5 D6 D7 D8 */

/* The scanlines a cell has while the blocks are loaded and read back from the font (16 VGA, 14 EGA); 0 when they are
   not: draw half blocks. A BIOS that ignores the load never shows its line-drawing glyphs under the reserved codes. */
int video_block_lines(void);

/* Lab only. Sets the drawing path whatever the font holds: 16 for the blocks, 14, or 0 for half blocks. The reference
   screens draw with 16 so that they do not depend on the machine's font. */
void video_set_block_lines(int lines);

/* The BIOS video mode now (INT 10h AH=0Fh), and whether the card is a mono one (mode 7). */
int video_mode(void);
int video_mono_card(void);

/* Back-buffer drawing. Coordinates are 0-based; anything off the screen is clipped. Each call (these and the scr_* ones
   below) clips once and writes its run straight into the buffer: draw a rectangle or a string in one call, not a cell at
   a time. */
void video_put(int x, int y, unsigned char ch, unsigned char attr);
void video_fill(int x, int y, int w, int h, unsigned char ch, unsigned char attr);
void video_text(int x, int y, const char *s, unsigned char attr);

/* Copies one row of the back buffer to the screen, only the cells that differ from the shadow of what the card shows;
   on a mono card, converts each to normal, bright and inverted. A row with nothing to write costs only the compare. */
void video_flush_row(unsigned row);

/* Every row through video_flush_row, with `yield` (NULL for none) called after each one. */
void video_flush(void (*yield)(void));

/* The mouse pointer is hidden only around a row's writes: `hide` is called before a row's first cell is written and
   `show` after its last, for a row that has one to write, never across a frame. NULL for neither. */
void video_set_pointer_hide(void (*hide)(void), void (*show)(void));

/* Row `row` as the card's memory holds it: 80 cells, each byte outside 20h-7Eh as '.', trailing spaces dropped, into
   `out` (at most `max` - 1 characters). */
void video_row_text(unsigned row, char *out, unsigned max);

/* Lab only. Copies the back buffer and what the card's screen memory holds, VIDEO_BYTES each, as character, attribute
   pairs and in one go (the pointer hidden around it), so that the two are the same moment of the screen. */
void video_capture(unsigned char __far *back_bytes, unsigned char __far *card_bytes);

/* Lab only. Writes the card's screen memory, VIDEO_BYTES, to the file `path`. Returns 0 when it cannot. */
int video_dump(const char *path);

/* The screen layer the program draws through. Text is CP437 bytes, so a C literal writes a glyph above 7Fh as a hex
   escape in a literal of its own ("\xFB" "  text"). A colour of SCR_KEEP leaves that part of the cell as it is. */
#define SCR_KEEP (-1)
#define SCR_SINGLE 0
#define SCR_DOUBLE 1

/* Writes the bytes of `cp437` along row `y` from `x`; clipped to the screen. */
void scr_put(int x, int y, const char *cp437, int fg, int bg);

/* Fills a rectangle with the glyph `ch`. */
void scr_fill(int x, int y, int w, int h, char ch, int fg, int bg);

/* Sets colours only, glyphs untouched. */
void scr_paint(int x, int y, int w, int h, int fg, int bg);

/* The outline of a rectangle (the corners included), single or double line; the inside is untouched. */
void scr_box(int x, int y, int w, int h, int style, int fg, int bg);

/* The back buffer's cell as attribute << 8 | character, or 0 off the screen. */
unsigned scr_cell(int x, int y);

#endif
