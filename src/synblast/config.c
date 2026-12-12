/* SPDX-License-Identifier: MIT */
#include <ctype.h>
#include <dos.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "config.h"
#include "input.h"

#define CONFIG_FILE "SYNBLAST.CFG"
#define MAX_LINES 50
#define MAX_LINE 80        /* characters, not counting the line end */

/* The handler runs on DOS's stack, so it has no stack check, calls nothing and touches nothing. */
#pragma off (check_stack)
#pragma off (unreferenced)
static int __far quiet(unsigned deverr, unsigned errcode, unsigned __far *devhdr)
{
    return _HARDERR_FAIL;
}
#pragma on (unreferenced)
#pragma on (check_stack)

void config_quiet_errors(void)
{
    _harderr(quiet);
}

/* The file's path: the folder of `exe` (its last '\', '/' or ':' and what comes before), else the current directory.
   Returns 0 when it would not fit in _MAX_PATH. */
static int config_path(const char *exe, char *path)
{
    size_t folder = 0;
    size_t i;

    if (exe) {
        for (i = 0; exe[i]; i++) {
            if (exe[i] == '\\' || exe[i] == '/' || exe[i] == ':') folder = i + 1;
        }
    }
    if (folder + sizeof CONFIG_FILE > _MAX_PATH) return 0;
    if (folder) memcpy(path, exe, folder);
    strcpy(path + folder, CONFIG_FILE);
    return 1;
}

/* `text` without the blanks at either end, in place. */
static char *trim(char *text)
{
    size_t n;

    while (isspace((unsigned char)*text)) text++;
    n = strlen(text);
    while (n > 0 && isspace((unsigned char)text[n - 1])) text[--n] = '\0';
    return text;
}

/* Is `value` a whole number of at least 1? */
static int version_ok(const char *value)
{
    char *end;

    if (!isdigit((unsigned char)*value)) return 0;
    return strtoul(value, &end, 10) >= 1 && *end == '\0';
}

int config_read(const char *exe)
{
    char path[_MAX_PATH];
    char line[MAX_LINE + 2];
    int version = 0;
    int input = CONFIG_NONE;
    int lines;
    FILE *f;

    if (!config_path(exe, path)) return CONFIG_NONE;
    f = fopen(path, "r");
    if (!f) return CONFIG_NONE;
    for (lines = 0; lines < MAX_LINES && fgets(line, sizeof line, f); lines++) {
        size_t n = strlen(line);
        char *name;
        char *value;

        if (n > 0 && line[n - 1] == '\n') {
            line[n - 1] = '\0';
        } else if (n == sizeof line - 1) {
            int c;

            while ((c = getc(f)) != '\n' && c != EOF) {
            }
            continue;
        }
        name = trim(line);
        if (*name == '\0' || *name == ';') continue;
        value = strchr(name, '=');
        if (!value) continue;
        *value++ = '\0';
        name = trim(name);
        value = trim(value);
        if (stricmp(name, "VERSION") == 0) version = version_ok(value);
        else if (stricmp(name, "INPUT") == 0) input = stricmp(value, "MPU") == 0 ? INPUT_MPU : (stricmp(value, "SB") == 0 ? INPUT_SB : CONFIG_NONE);
    }
    fclose(f);
    return version ? input : CONFIG_NONE;
}

int config_write(const char *exe, int route)
{
    char path[_MAX_PATH];
    FILE *f;
    int ok;

    if (!config_path(exe, path)) return 0;
    f = fopen(path, "w");
    if (!f) return 0;
    ok = fputs("; SYNTH-BLASTER settings. SYNBLAST /SETUP chooses the MIDI input again.\n", f) >= 0;
    ok = ok && fputs("VERSION=1\n", f) >= 0;
    ok = ok && fputs(route == INPUT_SB ? "INPUT=SB\n" : "INPUT=MPU\n", f) >= 0;
    return fclose(f) == 0 && ok;
}
