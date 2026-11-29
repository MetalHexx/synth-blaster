#ifndef MIDITEST_SHOW_H
#define MIDITEST_SHOW_H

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

/* Leaves the cursor below the last line, so the shell's prompt does not overwrite the status. */
void screen_close(void);

#endif
