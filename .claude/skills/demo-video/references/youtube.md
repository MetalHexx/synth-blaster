# The YouTube Studio draft

Drive Studio with Claude in Chrome (load its skill, work in a new tab): Content, then the draft's
"Edit draft". The user chooses a file to upload if there is no draft yet.

## Details

On YouTube the name is written **SynthBlaster**, without the hyphen. Links keep their real address.

| Field | What to set |
|---|---|
| Title | `SynthBlaster <kind>: <what it does> (ft. <tool>)`, 100 characters at most |
| Description | What SynthBlaster is and what the clip shows, "Done so far" bullets, "Still to come", then `Project site: https://metalhexx.github.io/synth-blaster/`. Keep it brief |
| Thumbnail | `file_upload` to the hidden file input. Never click the button: it opens a native picker |
| Playlist | `SynthBlaster` only. A new playlist defaults to Public: choose Private until the video is public |
| Tags | SynthBlaster, Sound Blaster, Sound Blaster 16, OPL3, YMF262, FM synthesis, FM synth, MIDI synth, MIDI, MPU-401, DOS, MS-DOS, retro computing, retro PC, 86Box, plus the machine and tools in the clip. A comma ends each tag |
| Video language (under "Show advanced settings") | English. Subtitles stay locked until it is set |
| Embedding | Leave it allowed, so the video can play on another site |

Every claim follows the repo: say the PC is emulated when it is, and that a feature is unreleased
while it is. If the user already edited a field, keep their words.

## Video elements

- **Subtitles:** write a timed `.srt` file and upload it: in the editor's menu, Upload file, With
  timing, then `file_upload` to the hidden file input without clicking Continue. Typing in the editor
  loses text while the preview plays. Short captions saying what is on screen suit a clip with no
  speech. Check the editor shows them, press Done, and see "English by you".
- **End screen:** needs a video of 25 seconds or longer.
- **Cards and quiz:** skip them on a short clip.
- **Shorts** need a vertical or square frame, so a landscape render does not become one.

## Looking at the video in Studio

The preview is low resolution and has no quality setting. To read details, pause the page's `video`
element (search the shadow roots), draw it on a temporary canvas over the page, take a screenshot,
then remove the canvas.

## Leave to the user

Made for kids, paid promotion, AI use, visibility and publishing. These are their declarations; a
permission check may also block an agent from answering them.

## Report

Check the header says the draft is saved. List the exact title and description, what else is set,
and what is left for the user.
