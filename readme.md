Ofc you know i didnt write all that myself

here is human readme section

I love dance arcades but they are expensive so I built one for home using computer vision model from google

I used pose landmark lite because it is the smallest and I want the project to be accessible and perform decent in real time

While it is no match for arcade machines its pretty good and people at the event did seem to enjoy it including myself

I thought of this idea on the spot since I wanted to make something fun, happy with what I could get done in under 4 hours

Incase you are wondering what I used, deepseek 1214 with opencode for most of coding since I dont know much about javascript

I am actually gonna develop this further this is actually a banger game maybe implement competitive ranked modes






# HYPE2DANCE

**A two-song webcam dance arcade. No installs, no build step, no internet required.**

Copy the dancer's arm poses on screen, rack up Hype, and finish both songs with at least **80 Hype** to win. Everything runs locally in your browser using the webcam and a bundled pose-tracking model.

---

## Play it right now

You only need **Python 3** and a modern browser such as **Chrome** or **Brave**.

1. Open a terminal in this folder.
2. Start the tiny local server:

   ```bash
   python3 -m http.server 8000 --bind 127.0.0.1
   ```

3. Open [http://localhost:8000/](http://localhost:8000/) in Chrome or Brave.
4. Pick your opening song and speed, click **Start set**, and allow camera access when the browser asks.
5. Wait for the short scan/countdown, then start dancing.

Keep the terminal running while you play. Opening `index.html` directly as a file will not work because browsers require `localhost` (or HTTPS) for webcam access.

**Tip:** The **HYPE2DANCE** logo/title in the top-left is a link back to the homepage, so you can click it any time to refresh and start fresh.

---

## How to play

- **Choose your opening song:** *Blue Eyes* or *Gajkadaman* — the other song automatically plays second.
- **Choose a speed:**
  - **Slow run (0.65×)** — about 80 seconds for the full set, with more real time to react.
  - **Normal (1×)** — about 52 seconds for the full set, faster and tighter.
- **Watch the pose cards:** The big card on the left shows the current target. The next move is on the right, with up to four more below it.
- **Make your move:** When the target lights up and says **MATCH NOW**, copy its arm pose and briefly hold it. Line up your elbows and wrists with the cyan and pink arms.
- **Finish both songs:** 13 target moments per song, 26 outcomes in a full set. Hype carries over from song one into song two.

The camera feed is mirrored on screen so moving left/right feels natural. Stand centered with both elbows and wrists visible and good lighting on your face and arms.

### Controls

| Control | What it does |
| --- | --- |
| **Pause / Resume** or **Space** | Freezes or resumes the songs, clock, and scoring. |
| **Restart** | Resets Hype, stats, and both songs to the beginning of the set. Already-scanned poses are reused. |
| **Camera on / off** | Turns the webcam on or off. Turning it off during play releases the camera and pauses the set. |
| **Back to song selection** | Appears on the pause screen. Ends the set and returns to song choice. |
| **Sound on / off** | Mutes or unmutes the songs and game sounds. |
| **How to play** | Opens the quick instructions and pauses a live set. |
| **Logo / title** | Reloads the homepage for a fresh start. |

### Scoring

| Event | Hype change |
| --- | --- |
| Hit a move | **+10** |
| Miss a move window | **−2** (charged once) |
| Song time passing | **−1 per second of song time** |
| Start of set | **0** |

- Hype is always clamped between **0 and 100**.
- A hit needs two close matching observations with recent arm movement — holding a pose from the previous move does not count.
- Milestone effects fire once each at **20, 40, 60, 80, and 100 Hype**.
- **Win:** finish both songs with **80 Hype or more**.
- Pause freezes both the score and the media clock.

Scoring uses a measured reaction adjustment of 268 ms in real time. The target window opens 0.75 seconds before and closes up to 1.1 seconds after the adjusted cue, with all windows measured in song time and capped before the next move. Slow run stretches those windows in real seconds.

---

## If something goes wrong

- **The browser blocked the camera.** Allow camera access for `localhost` in the browser's site settings, then click **Try again** or resume.
- **The page says FINDING ARMS.** Check that both shoulders, elbows, and wrists are in frame, step back, and improve lighting.
- **Nothing loads or the scan fails.** Make sure you opened the game through the local server at `http://localhost:8000/`, not by double-clicking `index.html`. Check that the two MP4 files, `lib/`, and `models/` are still in this folder.
- **Graphics acceleration warning.** Use a browser with hardware acceleration enabled (Chrome or Brave recommended).
- **Playback paused on its own.** Switching tabs or opening **How to play** pauses the game. Return to the tab and click **Resume**.
- **Wrong song or speed?** Open the pause screen and choose **Back to song selection**, or click the HYPE2DANCE logo to reload.

---

## For judges and technical reviewers

### What this is

A complete, dependency-free static web demo with real-time motion tracking:

- **Front end:** Plain HTML, CSS, and ES modules — no framework, bundler, or server-side code.
- **Pose tracking:** Bundled MediaPipe **Pose Landmarker (lite)** model and WebAssembly runtime in `lib/` and `models/`.
- **Media:** Two bundled MP4 dance clips supply both the reference visuals and the soundtrack.
- **Privacy:** Webcam frames and pose inference stay in the browser. Nothing is recorded or uploaded.

### How it works

1. **Pose extraction:** On the first run in a tab, `scanTracks()` buffers each video into a Blob and seeks to 13 scheduled beats per song (checking nearby timestamps as fallbacks). It extracts shoulder-relative arm vectors and a cropped, tinted silhouette for each usable beat.
2. **Matching:** `poses.js` mirrors the camera input, normalizes arm vectors relative to shoulder width, and compares them with a 1.03 tolerance. A hit requires two matching observations at least 0.15 song-seconds apart plus visible recent arm movement, so held or noisy poses cannot chain points.
3. **Cue timing:** Cues are built in unrounded song seconds from the opening track through the second track. The active card opens near the target and closes before the next move. Slow run applies a 0.65× media playback rate; both speeds share the same 268 ms reaction adjustment in real time.
4. **Scoring:** Hype starts at 0 and is clamped to 0–100. Hits add 10, missed windows subtract 2 once, and song time drains 1 per elapsed second. Hype carries across the track handoff; reaching 80+ after song two wins.
5. **State and recovery:** A run identity guards async work across restarts and retries; playback promises are token-guarded; camera streams are attempt-owned and released on unplug, finish, exit, or page unload; pose inference failures drop and rebuild the detector; and already-ended tracks are handled safely at the song boundary.

### Reliability and polish

- **Boundary-safe handoff:** Pausing, turning the camera off, or backgrounding near the end of either song still advances/completes exactly once.
- **Clock:** The stage clock reflects actual media position and uses consistent rounded times; pause freezes it.
- **Camera cleanup:** Denied permission, unplugged cameras, stale ended events, and restarts cannot leave a camera light on or controls disabled.
- **Selection page:** Shows just the two songs and their play order — no inconsistent duration labels.
- **Accessibility:** Keyboard-operable controls with visible focus, Space to pause/resume, a help dialog, and reduced-motion support that suppresses bursts/shake animations.
- **Local state only:** Pose scans stay in memory for the tab and are reused by Restart and subsequent sets until the page reloads.

### Verification notes

The demo has been checked with `node --check game.js` and `node --check poses.js`, and exercised in Brave with both simulated canvas-backed camera feeds and automated browser checks at slow and normal speeds. Checks covered all 26 outcomes, scoring and milestones, pause/resume, camera off/on, restart, help, exit, boundary handoff/finish, camera unplug and permission denial, detector-error retry, and clock display. Follow up with a physical-camera rehearsal on the presentation laptop for lighting and framing.

### Project files

| File | Purpose |
| --- | --- |
| `index.html` | Page structure, controls, stage, and help dialog |
| `game.js` | Game loop, playback, camera, scanning, scoring, and UI state |
| `poses.js` | Arm vectors, matching/judge logic, guidance, and silhouettes |
| `style.css` | Layout, responsive styling, and reduced-motion rules |
| `blue eyes.mp4`, `gajkadaman.mp4` | Bundled reference videos and soundtracks |
| `lib/`, `models/` | Bundled MediaPipe runtime and lite pose model |
