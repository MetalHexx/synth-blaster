#include <dos.h>
#include <i86.h>
#include "show.h"

static unsigned char page;
static unsigned char cols;
static unsigned char rows;

static void bios(union REGS *r)
{
    int86(0x10, r, r);
}

static void cursor(unsigned row, unsigned col)
{
    union REGS r;

    r.h.ah = 2;
    r.h.bh = page;
    r.h.dh = (unsigned char)row;
    r.h.dl = (unsigned char)col;
    bios(&r);
}

static void put(char c)
{
    union REGS r;

    r.h.ah = 0x0E;
    r.h.al = (unsigned char)c;
    r.h.bh = page;
    r.h.bl = 7;
    bios(&r);
}

/* Scrolls rows `top` to `bottom` up by `lines`; 0 clears them. */
static void scroll(unsigned lines, unsigned top, unsigned bottom)
{
    union REGS r;

    r.h.ah = 6;
    r.h.al = (unsigned char)lines;
    r.h.bh = 7;
    r.h.ch = (unsigned char)top;
    r.h.cl = 0;
    r.h.dh = (unsigned char)bottom;
    r.h.dl = (unsigned char)(cols - 1);
    bios(&r);
}

/* Writes `text` from column 0, padded with spaces when `pad`, never into the last column. */
static void write_row(unsigned row, const char *text, int pad)
{
    unsigned col = 0;

    cursor(row, 0);
    while (*text && col < (unsigned)cols - 1u) {
        put(*text++);
        col++;
    }
    while (pad && col < (unsigned)cols - 1u) {
        put(' ');
        col++;
    }
}

void screen_open(void)
{
    union REGS r;
    unsigned char below = *(unsigned char __far *)MK_FP(0x40, 0x84);

    r.h.ah = 0x0F;
    bios(&r);
    cols = r.h.ah;
    page = r.h.bh;
    rows = (unsigned char)(below ? below + 1 : 25);
    scroll(0, 0, rows - 1u);
    cursor(0, 0);
}

void screen_header(unsigned row, const char *text)
{
    write_row(row, text, 0);
}

void screen_line(const char *text)
{
    scroll(1, HEADER_ROWS, rows - 2u);
    write_row(rows - 2u, text, 0);
}

void screen_status(const char *text)
{
    write_row(rows - 1u, text, 1);
}

void screen_row(unsigned row, const char *text)
{
    write_row(row, text, 1);
}

void screen_span(unsigned row, unsigned col, const char *text)
{
    cursor(row, col);
    while (*text && col < (unsigned)cols - 1u) {
        put(*text++);
        col++;
    }
}

void screen_text(unsigned row, char *out, unsigned max)
{
    union REGS r;
    unsigned char home_row;
    unsigned char home_col;
    unsigned col;
    unsigned len = 0;

    if (!max)
        return;
    r.h.ah = 3;
    r.h.bh = page;
    bios(&r);
    home_row = r.h.dh;
    home_col = r.h.dl;
    for (col = 0; col < cols && len + 1 < max; col++) {
        cursor(row, col);
        r.h.ah = 8;
        r.h.bh = page;
        bios(&r);
        out[len++] = r.h.al ? (char)r.h.al : ' ';
    }
    while (len && out[len - 1] == ' ')
        len--;
    out[len] = '\0';
    cursor(home_row, home_col);
}

unsigned screen_rows(void)
{
    return rows;
}

unsigned screen_cols(void)
{
    return cols;
}

void screen_close(void)
{
    if (!rows)
        return;
    cursor(rows - 1u, 0);
    put('\r');
    put('\n');
}
