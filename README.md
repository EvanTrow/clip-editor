# Clip Editor

Crop, trim and export recordings, such as OBS clips from an ultrawide monitor. It runs as a server you open in a browser, or as an installed Windows app. Both are the same editor.

- **Crop** to 16:9, 21:9, 4:3, 1:1, 9:16 or any shape. Off until you turn it on.
- **Trim** with the handles on the timeline, or with <kbd>I</kbd> and <kbd>O</kbd> at the playhead.
- **Audio tracks** each show their waveform. The ticked ones are mixed into a single stereo track.
- **Mixes are detected:** a track that only repeats others, such as OBS's track 1 when it carries everything, is turned off so nothing plays twice. Tick it to use it anyway.
- **Bitrate and file size** are linked: change one and the other follows.
- **Formats:** MP4, MKV, MOV, WebM and animated WebP, with H.264, H.265, H.266 or AV1.
- **Graphics cards:** NVIDIA, Intel and AMD, in that order. Whatever the card can't do runs on the CPU.

Settings are kept for next time in `settings.json`, including which tracks are off. Trim points aren't.

## Run it with Docker

```sh
docker compose up -d --build
```

Then open http://localhost:8080. That uses the CPU. For a graphics card, add its file:

```sh
# NVIDIA
docker compose -f docker-compose.yml -f docker-compose.nvidia.yml up -d --build
# Intel or AMD, on a Linux host
docker compose -f docker-compose.yml -f docker-compose.dri.yml up -d --build
```

- `/data` holds `settings.json` and the clips being worked on. Those are deleted when you close the clip, after a day without use, and when the server starts.
- Exports are downloaded by the browser, then deleted from the server.
- **There is no sign-in.** Anyone who can reach the port can use it, so keep it on your own network or behind a proxy that asks for one.
- Behind a proxy, allow request bodies of 16 MB and don't buffer `/api/events`.

| Variable    | Default | What it does                                      |
| ----------- | ------- | ------------------------------------------------- |
| `HWACCEL`   | `auto`  | `auto`, `nvidia`, `intel`, `amd` or `cpu`         |
| `HTTP_PORT` | `8080`  | The port to open                                  |
| `DATA_PATH` |         | A folder for the data, instead of a Docker volume |

## Build the Windows app

Needs Windows and Node 22.12 or newer. FFmpeg is downloaded, checked and packed in.

```sh
npm install
npm run desktop:installer
```

The installer lands in `release/`. It installs for the current user and isn't signed, so Windows warns about it the first time. Settings are in `%APPDATA%\Clip Editor`. Recordings are opened where they are: nothing is uploaded, copied or changed.

`npm run desktop` runs the app without installing it.

## Develop

Needs FFmpeg on the `PATH`, or `FFMPEG_PATH` (see [.env.example](.env.example)).

```sh
npm install
npm run dev            # http://localhost:5180
npm test
npm run typecheck
npm run lint
npm run test:exports   # every format and codec for real, on the graphics card and the CPU
npm run test:exports -- http://localhost:8080   # the same against a running server
```

| Folder            | What's in it                                           |
| ----------------- | ------------------------------------------------------ |
| `packages/shared` | Settings, format rules, size and crop maths, API types |
| `apps/server`     | The API and everything that runs FFmpeg                |
| `apps/web`        | The editor                                             |
| `apps/desktop`    | The Windows app: Electron with the server inside       |

## Good to know

- ffmpeg has no H.266 encoder for graphics cards, so it always uses the CPU and takes minutes. Few players can open H.266 yet.
- NVIDIA cards stop at 4096 pixels wide for H.264, so an uncropped 5120×1440 clip uses the CPU there. H.265 and AV1 are fine.
- MOV can't hold AV1, and WebM can only hold AV1 of these four.
- A track counts as a mix only when next to nothing is left after taking the others out of it. A voice that's in no other track keeps it on, unless it's very faint (roughly 25 dB below the rest).
- The size is an estimate. Clips of a few seconds can land 10 to 15% off.

## Licence

[MIT](LICENSE). The Windows installer and the Docker image also contain FFmpeg, which has its own licence, the GPL v3.
