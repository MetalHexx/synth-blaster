---
name: demo-video
description: Make a SYNTH-BLASTER demo video and get its YouTube draft ready for review. Fades a screen recording in and out, ends on the project art, makes the thumbnail, then fills in the title, description, tags, playlist, captions and thumbnail in YouTube Studio without publishing. Use when asked to edit, cut, fade, polish, caption, thumbnail or upload a demo video.
---

# demo-video

A screen recording becomes a demo video and a YouTube draft the user reviews and publishes.

| Activity | Where |
|---|---|
| Render the video and the thumbnail | below |
| Fill in the draft in YouTube Studio | [references/youtube.md](references/youtube.md) |

**Always:**

- Never publish, schedule or set visibility. The user does.
- Ask the user for the recording and the art. Neither is kept in the repo.
- Write videos and images outside the repo: `synblast repo check` rejects payloads.
- Claim only what you saw or the user said. The 86Box window title names the machine on screen.
- Read the art's text for typos before it goes into a video.

## 1. Look at the recording

```sh
ffprobe -v error -show_entries stream=codec_type,width,height,r_frame_rate:format=duration -of compact <recording>
```

Look at a few frames. Black space around the windows means the capture should be reframed next time:
OBS records the whole monitor, so arrange the windows to fill it.

## 2. Render

```sh
node .claude/skills/demo-video/scripts/render.mjs --video <recording> --art <art.png> --out <video.mp4>
```

It needs `ffmpeg` and `ffprobe` on PATH. Ask before installing them.

| Part | Picture | Sound |
|---|---|---|
| Recording | Quick fade in (0.4 s), slower fade out (1 s) | Fades with the picture |
| Art, after the recording | Fades in (0.4 s), holds (2.4 s), fades out (1 s) | Silent |

- The demo opens the video and the art closes it: viewers have already seen the art in the thumbnail,
  and captions timed to the recording stay put.
- Change the timing with `--fade-in`, `--fade-out` and `--hold`, in seconds. The user likes the fade in
  faster than the fade out.
- The art needs a black background. It is fitted to the frame, never cropped.
- The script reports a quiet recording and the `--gain` that fixes it. Ask before applying it: gain
  raises the noise too.
- The script fails if the output is not 60 fps with the expected frame count.

## 3. Check it

```sh
ffmpeg -y -i <video.mp4> -vf "select='not(mod(n,60))',scale=480:270,tile=4x4:padding=8:color=gray" -frames:v 1 <sheet.png>
```

Look at the sheet (one frame a second), then give the user the file to watch and listen to. Wait for
their OK before any upload.

## 4. Thumbnail

```sh
node .claude/skills/demo-video/scripts/render.mjs --art <art.png> --thumbnail <thumbnail.png>
```

1280x720, the art centred on black.

## 5. YouTube

Follow [references/youtube.md](references/youtube.md). YouTube cannot replace the file of an upload:
a new render is a new draft, and its details, thumbnail, playlist and captions are set again.
