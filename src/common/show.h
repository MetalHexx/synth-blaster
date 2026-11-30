#ifndef COMMON_SHOW_H
#define COMMON_SHOW_H

#define HEADER_ROWS 4

/*
 * The screen, drawn through BIOS INT 10h so EGA, VGA and Hercules all work: a header, a window of
 * message lines that scrolls, and a status line on the last row.
 */
void screen_open(void);

/* Writes `text` on header row 0 to HEADER_ROWS - 1. */
void screen_header(unsigned row, const char *text);

/* Adds a line at the bottom of the message window, scrolling it up. */
void screen_line(const char *text);

/* Rewrites the status line. */
void screen_status(const char *text);

/* Writes `text` on `row` from column 0, padded with spaces, never into the last column. */
void screen_row(unsigned row, const char *text);

/* Writes `text` at `row`, `col` with no padding, never into the last column. */
void screen_span(unsigned row, unsigned col, const char *text);

/* Reads `row` back into `out` (at most `max` - 1 characters) with trailing spaces dropped. */
void screen_text(unsigned row, char *out, unsigned max);

/* The screen size; known after screen_open. */
unsigned screen_rows(void);
unsigned screen_cols(void);

/* Leaves the cursor below the last line, so the shell's prompt does not overwrite the status. */
void screen_close(void);

#endif
