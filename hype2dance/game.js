import { FilesetResolver, PoseLandmarker } from './lib/vision_bundle.mjs';
import { armVectors, createJudge, guidance, silhouette, traceArms } from './poses.js';

const $ = id => document.getElementById(id);
const videos = [...document.querySelectorAll('.reference')];
const buttons = [...document.querySelectorAll('.track')];
const pace = $('pace');
const cameraToggle = $('camera-toggle');
const pauseButton = $('pause');
const restart = $('restart');
const stage = $('stage');
// The measured reaction delay is in real seconds at either playback speed.
const reactionSeconds = .268;
const wave = document.createElement('div');
wave.className = 'wave';
for (const height of [17, 35, 23, 62, 32, 54, 89, 73, 31, 45, 65, 26, 48, 83, 100, 66, 34, 44, 19, 35, 58, 26, 11]) {
  const bar = document.createElement('i');
  bar.style.height = height + '%';
  wave.append(bar);
}
stage.querySelector('.stage-lights').append(wave, wave.cloneNode(true));
const cards = [...document.querySelectorAll('.cue')];
for (let ahead = 2; ahead <= 5; ahead++) {
  const card = cards[1].cloneNode(true);
  card.querySelector('canvas').setAttribute('aria-label', ahead + ' moves ahead');
  $('lookahead').append(card);
  cards.push(card);
}
const camera = $('camera');
const start = $('start');
const overlay = $('overlay');
const scan = $('scan-progress');
const resume = $('resume');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const milestones = [20, 40, 60, 80, 100];
// One clear beat per two-second interval, avoiding cuts, spins and hidden hands.
// Blue Eyes has two backup dancers, so scan the center 224 of 360 pixels.
const choreography = [
  { width: 224, beats: [1, 2.5, 5, 7, 8.5, 11, 12.5, 15.5, 17, 18.5, 21, 22.5, 25] },
  { width: 360, beats: [1.5, 3.5, 5, 7, 8.5, 11, 13, 15, 17, 19.5, 21, 22.5, 24.5] }
];
const tracks = videos.map((video, index) => ({
  video, ...choreography[index], button: buttons[index], title: buttons[index].querySelector('strong').textContent, poses: []
}));

let selected = 0, order = tracks, active = 0, phase = 'READY';
let speed = 1;
let misses = 0, streak = 0, best = 0, nextResult = 0;
let detector, detectorMode, stream, audio, muted = false;
let cues = [], total = 0, hype = 0, hits = 0, decayed = 0, nextMilestone = 0;
let judge, cameraTime = -1, lastInference = -Infinity;
let currentCue, frame, cameraPending = false;
let runId = 0, playToken = 0, cameraAttempt = 0;
let completedTracks = new Set();

const clock = (seconds, round = Math.floor) => {
  const n = Math.max(0, round(seconds || 0));
  return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
};
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function dropDetector() {
  const old = detector;
  detector = detectorMode = undefined;
  try {
    old?.close();
  } catch { /* A broken detector may not close cleanly. */ }
}

async function prepareDetector(mode) {
  if (detector && detectorMode === mode) return;
  const options = mode === 'IMAGE'
    ? { runningMode: 'IMAGE', numPoses: 1, outputSegmentationMasks: true }
    : { runningMode: 'VIDEO', numPoses: 3, outputSegmentationMasks: false };
  try {
    if (!detector) {
      const files = await FilesetResolver.forVisionTasks('./lib');
      detector = await PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: './models/pose_landmarker_lite.task' },
        runningMode: 'IMAGE',
        outputSegmentationMasks: true
      });
      detectorMode = 'IMAGE';
    }
    if (detectorMode !== mode) {
      await detector.setOptions(options);
      detectorMode = mode;
    }
  } catch (error) {
    dropDetector();
    throw error;
  }
}

function changePhase(value) {
  phase = value;
  $('phase').textContent = value;
  stage.dataset.phase = value;
  const playing = value === 'LIVE' || value === 'PAUSED';
  $('live-bar').hidden = !playing;
  document.body.classList.toggle('playing', playing);
  document.body.classList.toggle('in-set', start.disabled);
  pauseButton.textContent = value === 'PAUSED' ? 'Resume' : 'Pause';
  $('exit').hidden = value !== 'PAUSED';
}

function message(title, copy, className = '') {
  overlay.hidden = !title;
  overlay.className = 'overlay ' + className;
  $('overlay-title').textContent = title;
  $('overlay-copy').textContent = copy;
  scan.hidden = className !== 'scanning';
  resume.hidden = className !== 'resume';
}

function showTrack(track, position) {
  for (const current of tracks) current.video.classList.toggle('is-visible', current === track);
  if (track.poster) stage.style.setProperty('--poster', track.poster);
  $('stage-song').textContent = track.title;
  $('song-meter').innerHTML = (position === 0 ? '01' : '02') + ' <small>/</small> 02';
  $('stage-clock').textContent = clock(track.video.currentTime / speed, Math.round) + ' / ' + clock(track.video.duration / speed, Math.round);
}

function setSpeed() {
  speed = Number(pace.querySelector(':checked').value);
  for (const { video } of tracks) {
    video.preservesPitch = true;
    video.playbackRate = speed;
  }
  $('stage').classList.toggle('slow', speed < 1);
  if (phase === 'READY') showTrack(tracks[selected], 0);
}

function select(index) {
  selected = index;
  for (const [i, { button }] of tracks.entries()) {
    button.setAttribute('aria-pressed', i === selected);
    button.querySelector('.track-order').textContent = i === selected ? 'Plays first' : 'Plays second';
    button.classList.remove('is-playing');
  }
  showTrack(tracks[selected], 0);
}

function mediaEvent(video, name) {
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = setTimeout(fail, 12000);
    function done() {
      controller.abort();
      clearTimeout(timeout);
    }
    function fail() {
      done();
      reject(new Error('Could not read one of the videos. Reload and try again.'));
    }
    video.addEventListener(name, () => { done(); resolve(); }, { signal, once: true });
    video.addEventListener('error', fail, { signal, once: true });
  });
}

function ready(video) {
  if (video.error) throw new Error('Could not load one of the MP4 files.');
  return video.readyState >= 2 ? Promise.resolve() : mediaEvent(video, 'loadeddata');
}

async function seek(video, time) {
  if (Math.abs(video.currentTime - time) < .001 && !video.seeking) return;
  const done = mediaEvent(video, 'seeked');
  video.currentTime = time;
  await done;
  if (Math.abs(video.currentTime - time) > .08) {
    throw new Error('Could not reach the requested dance frame. Reload the game and retry.');
  }
}

function preview(track) {
  const { video, button } = track;
  const still = document.createElement('canvas');
  still.width = 80;
  still.height = 80;
  const side = Math.min(video.videoWidth, video.videoHeight);
  still.getContext('2d').drawImage(video,
    (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side, 0, 0, 80, 80);
  track.poster = 'url(' + still.toDataURL('image/jpeg', .8) + ')';
  button.style.setProperty('--cover', track.poster);
  if (video.classList.contains('is-visible')) stage.style.setProperty('--poster', track.poster);
}

async function scanTracks(run) {
  await prepareDetector('IMAGE');
  if (run !== runId) return false;
  await Promise.all(tracks.map(track => ready(track.video)));
  if (run !== runId) return false;
  const samples = tracks.reduce((count, track) => count + track.beats.length, 0);
  const image = document.createElement('canvas');
  image.height = 640;
  const context = image.getContext('2d');
  let completed = 0;
  for (const track of order) {
    if (run !== runId) return false;
    const { width } = track;
    // Python's static server has no byte-range seeking. Scan a fully buffered
    // copy so every requested timestamp is reachable, even after a reload.
    const response = await fetch(track.video.src);
    if (run !== runId) return false;
    if (!response.ok) throw new Error('Could not read ' + track.title + '.');
    const blob = await response.blob();
    if (run !== runId) return false;
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = URL.createObjectURL(blob);
    try {
      await ready(video);
      if (run !== runId) return false;
      await scanFrames(track, video, width);
      if (run !== runId) return false;
    } finally {
      URL.revokeObjectURL(video.src);
    }
  }
  if (run !== runId) return false;
  await prepareDetector('VIDEO');
  return run === runId;

  async function scanFrames(track, video, width) {
    image.width = width;
    track.poses = [];
    for (const beat of track.beats) {
      if (run !== runId) return;
      for (const time of [beat, beat - .16, beat + .16, beat - .36, beat + .36]) {
        if (run !== runId) return;
        await seek(video, time);
        if (run !== runId) return;
        context.drawImage(video, (width - 360) / 2, 0, 360, 640);
        let result;
        try {
          result = detector.detect(image);
          const points = result.landmarks[0];
          const arms = armVectors(points, width / image.height);
          if (!arms) continue;
          const tile = silhouette(image, points, result.segmentationMasks[0]);
          track.poses.push({ time, arms, tile });
          break;
        } catch (error) {
          dropDetector();
          throw error;
        } finally {
          result?.close();
        }
      }
      if (run !== runId) return;
      scan.value = ++completed / samples;
      $('overlay-copy').textContent = track.title + ' · ' + Math.round(scan.value * 100) + '%';
      await delay(0);
    }
    if (run !== runId) return;
    if (!track.poses.length) throw new Error('No clear poses found in ' + track.title + '.');
  }
}

// Exactly one scorable target, identical to the highlighted card. Keep it
// on screen until the next window even when the player scores early.
function updateDeck(time) {
  const index = cues.findIndex(cue => time < cue.end);
  const cue = cues[index];
  if (cue !== currentCue) {
    currentCue = cue;
    for (const [i, card] of cards.entries()) {
      const move = cue && cues[index + i];
      card.hidden = !move;
      if (!move) continue;
      const canvas = card.querySelector('canvas');
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(move.tile, 0, 0);
      card.classList.toggle('new-track', move.track !== order[active]);
      card.querySelector('small').textContent = move.track.title;
    }
  }
  if (!cue) return;
  const open = phase === 'LIVE' && cue.at - time <= .75 && cue.track === order[active];
  for (let i = 0; i < cards.length && cues[index + i]; i++) {
    const seconds = Math.ceil((cues[index + i].at - time) / speed);
    const status = cards[i].querySelector('span');
    let label = 'IN ' + seconds + 's';
    if (i === 1) label = 'NEXT · ' + seconds + 's';
    if (i === 0 && open) label = cue.hit ? 'MATCHED ✓' : 'MATCH NOW';
    if (status.textContent !== label) status.textContent = label;
  }
  cards[0].classList.toggle('open', open && !cue.hit);
  cards[0].classList.toggle('matched', cue.hit);
  return open ? cue : null;
}

function updateHype(value) {
  hype = Math.min(100, Math.max(0, value));
  $('hype-value').value = hype;
  $('hype-fill').style.width = hype + '%';
  $('hype-meter').setAttribute('aria-valuenow', hype);
  document.body.classList.toggle('hot', hype >= 80);
}

function sound(notes) {
  if (muted || audio?.state !== 'running') return;
  for (const [index, note] of notes.entries()) {
    const at = audio.currentTime + index * .075;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = 'triangle';
    oscillator.frequency.value = note;
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.exponentialRampToValueAtTime(.15, at + .015);
    gain.gain.exponentialRampToValueAtTime(.0001, at + .19);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(at);
    oscillator.stop(at + .2);
  }
}

function burst(large) {
  if (reducedMotion.matches) return;
  const colors = ['#e1ff55', '#ff63c2', '#4bf8ff', 'white'];
  const count = large ? 54 : 16;
  const { clientWidth, clientHeight } = stage;
  for (let i = 0; i < count; i++) {
    const spark = document.createElement('i');
    spark.style.background = colors[i % colors.length];
    $('sparks').append(spark);
    const angle = i * Math.PI * 2 / count;
    const radius = (.55 + Math.random() * .5) * (large ? 1 : .55);
    const x = Math.cos(angle) * clientWidth * radius * .62;
    const y = Math.sin(angle) * clientHeight * radius * .65;
    spark.animate([
      { transform: 'scale(0)' },
      { opacity: 1, offset: .3 },
      { transform: 'translate(' + x + 'px,' + y + 'px) rotate(' + i * 87 + 'deg)', opacity: 0 }
    ], { duration: large ? 950 : 550, easing: 'ease-out' }).onfinish = () => spark.remove();
  }
}

function effect(hit, milestone) {
  const color = hit ? '#d9ff56' : '#ff577c';
  const gain = $('gain');
  gain.textContent = hit ? (streak > 1 ? streak + ' IN A ROW  ·  +10' : 'NICE!  +10') : 'MISS  −2';
  gain.style.color = color;
  const pop = reducedMotion.matches ? [{ opacity: 1 }, { opacity: 0 }] : [
    { opacity: 0, transform: 'scale(.65) translateY(12px)' },
    { opacity: 1, transform: 'scale(1.12) rotate(-3deg)', offset: .18 },
    { opacity: 1, transform: 'scale(1)', offset: .72 },
    { opacity: 0, transform: 'translateY(-20px)' }
  ];
  gain.animate(pop, 650);
  $('flash').style.color = color;
  $('flash').animate([{ opacity: milestone ? .95 : .55 }, { opacity: 0 }], 510);
  if (!reducedMotion.matches) {
    $('hype-value').animate([{ transform: 'scale(1.35)', color }, { transform: 'scale(1)' }], 360);
    if (milestone || !hit) stage.animate([
      { transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(5px)' },
      { transform: 'translateX(-3px)' }, { transform: 'translateX(0)' }
    ], 260);
  }
  if (!hit) return sound([220, 147]);
  burst(Boolean(milestone));
  if (milestone) {
    $('hit').textContent = milestone + ' HYPE!';
    $('hit').animate(pop, 950);
    sound([523, 659, 784, 1047]);
  } else {
    sound([660, 820 + Math.min(streak, 10) * 40]);
  }
}

function stats() {
  $('matched').textContent = hits;
  $('missed').textContent = misses;
  $('combo').textContent = streak;
}

function score(hit) {
  if (hit) {
    hits++;
    streak++;
    best = Math.max(best, streak);
  } else {
    misses++;
    streak = 0;
  }
  stats();
  updateHype(hype + (hit ? 10 : -2));
  const level = milestones[nextMilestone];
  const crossed = hit && hype >= level;
  if (crossed) nextMilestone++;
  effect(hit, crossed ? level : 0);
}

function trackCamera(now, time, cue) {
  if (!stream || !detector || now - lastInference < 55 || camera.readyState < 2 || camera.currentTime === cameraTime) return;
  cameraTime = camera.currentTime;
  lastInference = now;
  let people;
  try {
    people = detector.detectForVideo(camera, now).landmarks;
  } catch (error) {
    dropDetector();
    throw error;
  }
  const centerDistance = p => Math.abs((p[11].x + p[12].x) / 2 - .5);
  const points = people.sort((a, b) => centerDistance(a) - centerDistance(b))[0];
  const player = armVectors(points, camera.videoWidth / camera.videoHeight, true);
  const canvas = $('joints');
  canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
  if (points) traceArms(canvas, points, true);
  $('camera-state').textContent = player ? 'TRACKING' : 'FINDING ARMS';
  $('camera-hint').textContent = guidance(cue, player);
  if (judge(cue, player, time)) {
    cue.hit = true;
    score(true);
  }
}

function updateClock(track, elapsed) {
  const time = track.offset + elapsed;
  // Decay and pose windows follow the music at either speed.
  const seconds = Math.floor(time);
  if (seconds > decayed) {
    updateHype(hype - (seconds - decayed));
    decayed = seconds;
  }
  // Settle once per closed window, including the last one at the ended event.
  while (nextResult < cues.length && cues[nextResult].end <= time) {
    if (!cues[nextResult].hit) score(false);
    nextResult++;
  }
  $('stage-clock').textContent = clock(elapsed / speed, Math.round) + ' / ' + clock(track.video.duration / speed, Math.round);
  $('set-progress').style.width = (time / total) * 100 + '%';
  return time;
}

function tick(now) {
  if (phase !== 'LIVE') return;
  const track = order[active];
  const time = updateClock(track, track.video.currentTime);
  const cue = updateDeck(time);
  if (track.video.ended) {
    completeTrack(track);
    return;
  }
  if (!track.video.paused) {
    try {
      trackCamera(now, time, cue);
    } catch (error) {
      console.error(error);
      dropDetector();
      stopWithError('Pose tracking stopped. Restart the set to try again.');
      return;
    }
  }
  frame = requestAnimationFrame(tick);
}

function completeTrack(track) {
  if (track !== order[active] || completedTracks.has(track)) return;
  completedTracks.add(track);
  updateClock(track, track.video.duration);
  if (active === 0) playTrack(1);
  else finish();
}

function playTrack(index, run = runId) {
  if (run !== runId) return;
  active = index;
  const track = order[index];
  showTrack(track, index);
  currentCue = null;
  const video = track.video;
  if (video.ended || (Number.isFinite(video.duration) && video.currentTime >= video.duration - .05)) {
    completeTrack(track);
    return;
  }
  if (!stream || cameraPending || document.hidden || $('help').open) {
    pauseGame();
    return;
  }
  changePhase('LIVE');
  message('', '');
  updateDeck(track.offset + video.currentTime);
  const playback = ++playToken;
  video.play().catch(error => {
    if (run !== runId || playback !== playToken) return;
    if (phase !== 'LIVE' || track !== order[active] || error.name === 'AbortError') return;
    if (error.name === 'NotAllowedError') pauseGame();
    else stopWithError('Playback failed. Restart the set to try again.');
  });
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(tick);
}

function pauseGame() {
  playToken++;
  cancelAnimationFrame(frame);
  for (const video of videos) video.pause();
  changePhase('PAUSED');
  judge = createJudge();
  if (stream) {
    $('joints').getContext('2d').clearRect(0, 0, $('joints').width, $('joints').height);
    $('camera-state').textContent = 'PREVIEW';
    $('camera-hint').textContent = 'Resume when both wrists and elbows are in frame.';
  } else {
    $('camera-hint').textContent = 'Turn the camera back on to resume tracking.';
  }
  resume.textContent = stream ? 'Resume' : 'Turn on camera & resume';
  message('Paused', stream ? order[active].title + ' · ' + hype + ' Hype' : 'Camera off. Your place is saved.', 'resume');
}

function cameraBusy(busy) {
  cameraPending = busy;
  cameraToggle.disabled = pauseButton.disabled = restart.disabled = resume.disabled = $('exit').disabled = busy;
  if (!pace.disabled) start.disabled = busy;
  if (busy) $('camera-state').textContent = 'CONNECTING';
}

function stopTracks(mediaStream) {
  for (const track of mediaStream?.getTracks() || []) {
    track.onended = null;
    track.stop();
  }
}

function closeCamera() {
  cameraAttempt++;
  stopTracks(stream);
  stream = null;
  camera.srcObject = null;
  $('joints').hidden = true;
  $('camera-placeholder').hidden = false;
  camera.closest('.camera-panel').classList.remove('is-on');
  $('camera-state').textContent = 'OFF';
  $('camera-hint').textContent = 'Turn on the camera to check your framing, or start the set.';
  cameraToggle.setAttribute('aria-pressed', 'false');
  cameraToggle.querySelector('span').textContent = 'Camera off';
  if (cameraPending) cameraBusy(false);
}

async function openCamera() {
  if (stream) return true;
  if (cameraPending) return false;
  cameraBusy(true);
  const attempt = ++cameraAttempt;
  let opened = null;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Open the game on localhost to use your camera.');
    opened = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }
    });
    if (attempt !== cameraAttempt) {
      stopTracks(opened);
      return false;
    }
    stream = opened;
    camera.srcObject = opened;
    const videoTrack = opened.getVideoTracks()[0];
    if (!videoTrack) throw new Error('No camera video track was found.');
    videoTrack.onended = () => {
      if (stream === opened) turnCameraOff();
    };
    await camera.play();
    if (attempt !== cameraAttempt || stream !== opened) {
      stopTracks(opened);
      if (stream === opened) {
        stream = null;
        camera.srcObject = null;
      }
      return false;
    }
    cameraTime = -1;
    $('joints').width = camera.videoWidth;
    $('joints').height = camera.videoHeight;
    $('joints').hidden = false;
    $('camera-placeholder').hidden = true;
    camera.closest('.camera-panel').classList.add('is-on');
    $('camera-state').textContent = 'ON';
    $('camera-hint').textContent = 'Keep both elbows and wrists in frame.';
    cameraToggle.setAttribute('aria-pressed', 'true');
    cameraToggle.querySelector('span').textContent = 'Camera on';
    return true;
  } catch (error) {
    if (attempt === cameraAttempt) {
      closeCamera();
      const reason = error.name === 'NotAllowedError' ? 'Allow camera access in your browser and try again.' :
        error.name === 'NotFoundError' ? 'Connect a camera and try again.' : error.message;
      $('camera-hint').textContent = reason;
      if (phase === 'PAUSED') $('overlay-copy').textContent = reason;
    } else if (opened) {
      stopTracks(opened);
    }
    return false;
  } finally {
    if (attempt === cameraAttempt) cameraBusy(false);
  }
}

function turnCameraOff() {
  closeCamera();
  if (phase === 'LIVE' || phase === 'PAUSED') pauseGame();
}

async function togglePause() {
  if (cameraPending || $('help').open) return;
  if (phase === 'LIVE') pauseGame();
  else if (phase === 'PAUSED') {
    const run = runId;
    if (await openCamera() && run === runId && phase === 'PAUSED') playTrack(active);
  }
}

function resetControls(label) {
  pace.disabled = start.disabled = false;
  document.body.classList.remove('in-set');
  start.firstChild.textContent = label + ' ';
  for (const track of tracks) track.button.disabled = false;
  $('queue-hint').textContent = 'Choose your opening track.';
}

function stopWithError(text) {
  runId++;
  playToken++;
  cancelAnimationFrame(frame);
  cues = [];
  updateDeck(0);
  for (const video of videos) {
    video.pause();
    video.volume = 1;
  }
  closeCamera();
  resetControls('Try again');
  changePhase('TRY AGAIN');
  message('Set interrupted', text);
}

function finish() {
  runId++;
  playToken++;
  cancelAnimationFrame(frame);
  closeCamera();
  resetControls('Play again');
  const win = hype >= 80;
  changePhase(win ? 'SET COMPLETE' : 'TRY AGAIN');
  message(win ? 'YOU WIN!' : 'SET COMPLETE',
    hype + ' Hype · ' + hits + ' hits · ' + misses + ' misses · Best streak ' + best);
  updateDeck(total + 2);
  for (const video of videos) video.currentTime = 0;
  if (win) burst(true);
  sound(win ? [523, 659, 784, 1047, 1319] : [392, 330, 262]);
}

function clearRound() {
  runId++;
  playToken++;
  cancelAnimationFrame(frame);
  for (const video of videos) {
    video.pause();
    video.currentTime = 0;
    video.volume = 1;
  }
  for (const animation of stage.getAnimations({ subtree: true })) animation.cancel();
  $('sparks').replaceChildren();
  cues = [];
  active = decayed = hits = misses = streak = best = nextMilestone = nextResult = 0;
  completedTracks = new Set();
  judge = createJudge();
  lastInference = -Infinity;
  stats();
  updateHype(0);
  updateDeck(0);
  $('set-progress').style.width = '0%';
  select(selected);
}

async function begin() {
  if (cameraPending) return;
  clearRound();
  const run = runId;
  setSpeed();
  pace.disabled = start.disabled = true;
  for (const track of tracks) track.button.disabled = true;
  start.firstChild.textContent = 'Preparing set ';
  order = [tracks[selected], tracks[1 - selected]];
  changePhase('SCANNING');
  scan.value = 0;
  message('Preparing set', 'Allow access to your camera to play.', 'scanning');
  if (matchMedia('(max-width: 660px)').matches) $('stage').scrollIntoView({ block: 'nearest' });

  // Prime both audio tracks inside the start gesture.
  const warmed = Promise.all(videos.map(async video => {
    if (run !== runId) return;
    video.volume = 0;
    try { await video.play(); } catch { /* Retry when the countdown finishes. */ }
    if (run !== runId) return;
    video.pause();
    video.volume = 1;
  }));

  try {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (Audio) {
      audio ||= new Audio();
      audio.resume().catch(() => {});
    }
    if (!await openCamera()) {
      if (run !== runId) return;
      stopWithError($('camera-hint').textContent);
      return;
    }
    if (run !== runId) return;
    await warmed;
    if (run !== runId) return;
    if (!tracks.every(track => track.poses.length)) {
      message('Scanning moves', 'Loading the pose model…', 'scanning');
      await scanTracks(run);
      if (run !== runId) return;
    } else {
      await prepareDetector('VIDEO');
      if (run !== runId) return;
    }
    await Promise.all(videos.map(video => seek(video, 0)));
    if (run !== runId) return;
    total = 0;
    for (const track of order) {
      track.offset = total;
      total += track.video.duration;
      for (const cue of track.poses) {
        const at = track.offset + cue.time + reactionSeconds * speed;
        cues.push({ ...cue, at, track, hit: false });
      }
    }
    for (const [i, cue] of cues.entries()) {
      const next = cues[i + 1];
      const boundary = next ? (cue.at + next.at) / 2 : total;
      cue.end = Math.min(cue.at + 1.1, boundary, cue.track.offset + cue.track.video.duration);
    }
    updateDeck(0);
    changePhase('GET READY');
    const preview = now => {
      if (run !== runId || phase !== 'GET READY') return;
      const beforeStart = (now - countdownEnd) / 1000 * speed;
      updateDeck(beforeStart);
      try {
        trackCamera(now, beforeStart, null);
      } catch {
        if (run !== runId) return;
        dropDetector();
        stopWithError('Camera tracking stopped. Please try again.');
        return;
      }
      if (run !== runId || phase !== 'GET READY') return;
      frame = requestAnimationFrame(preview);
    };
    const countdownEnd = performance.now() + 3000;
    frame = requestAnimationFrame(preview);
    for (let number = 3; number > 0; number--) {
      if (run !== runId || phase !== 'GET READY') return;
      message(String(number), 'Mirror the dancer', 'countdown');
      sound([440]);
      await delay(1000);
      if (run !== runId || phase !== 'GET READY') return;
    }
    playTrack(0, run);
  } catch (error) {
    if (run !== runId) return;
    for (const track of tracks) track.poses = [];
    const reason = /activeTexture|webgl/i.test(error.message) ? 'Enable graphics acceleration and reload for pose tracking.' :
      error.message || 'Check that the pose model and both videos can load.';
    stopWithError(reason);
  }
}

for (const [index, track] of tracks.entries()) {
  track.button.addEventListener('click', () => {
    if (start.disabled) return;
    changePhase('READY');
    message('', '');
    updateHype(0);
    $('set-progress').style.width = '0%';
    $('queue-hint').textContent = 'Choose your opening track.';
    select(index);
  });
  track.video.addEventListener('loadeddata', () => {
    preview(track);
    if (phase === 'READY' && selected === index) showTrack(track, 0);
  }, { once: true });
  if (track.video.readyState >= 2) preview(track);
  track.video.addEventListener('ended', () => {
    if (phase !== 'LIVE' || track !== order[active] || !track.video.ended) return;
    completeTrack(track);
  });
}
cameraToggle.addEventListener('click', async () => {
  if (stream) turnCameraOff();
  else {
    const run = runId;
    if (await openCamera() && run === runId && phase === 'PAUSED') pauseGame();
  }
});
pauseButton.addEventListener('click', togglePause);
resume.addEventListener('click', togglePause);
restart.addEventListener('click', begin);
$('exit').addEventListener('click', () => {
  clearRound();
  closeCamera();
  resetControls('Start set');
  changePhase('READY');
  message('', '');
  for (const video of videos) video.currentTime = 0;
});
document.addEventListener('keydown', event => {
  if (event.code !== 'Space' || event.repeat || $('help').open) return;
  if (phase !== 'LIVE' && phase !== 'PAUSED') return;
  if (event.target.closest('button:focus-visible') && event.target !== pauseButton && event.target !== resume) return;
  event.preventDefault();
  togglePause();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && phase === 'LIVE') pauseGame();
});
pace.addEventListener('change', setSpeed);
start.addEventListener('click', begin);

$('music').addEventListener('click', () => {
  muted = !muted;
  for (const video of videos) video.muted = muted;
  $('music').setAttribute('aria-pressed', !muted);
  $('music').querySelector('span').textContent = muted ? 'Sound off' : 'Sound on';
});
$('help-open').addEventListener('click', () => {
  if (phase === 'LIVE') pauseGame();
  $('help').showModal();
});
window.addEventListener('pagehide', closeCamera);
setSpeed();
select(0);
