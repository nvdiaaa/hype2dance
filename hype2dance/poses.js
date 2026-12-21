// MediaPipe indices, listed from the viewer's left to right.
const arms = [[12, 14, 16], [11, 13, 15]];
const colors = ['#55e6ff', '#ff95dc'];
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function visible(p) {
  return p && p.visibility >= .55 && p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1;
}

// Compare shoulder-relative vectors in square pixels. Reflect the camera and
// swap anatomical sides once so the preview and the scoring use the same arms.
export function armVectors(points, aspect, mirror = false) {
  if (!points || !arms.flat().every(i => visible(points[i]))) return null;
  const joints = points.map(p => ({ x: p.x * aspect, y: p.y }));
  const width = distance(joints[11], joints[12]);
  if (width < .045 || joints[11].x <= joints[12].x) return null;
  const vectors = [];
  for (const [s, e, w] of arms) {
    const shoulder = joints[s], elbow = joints[e], wrist = joints[w];
    const upper = distance(shoulder, elbow), lower = distance(elbow, wrist);
    if (Math.min(upper, lower) < width * .14 || upper + lower > width * 4) return null;
    const direction = (a, b, length) => ({
      x: (mirror ? -1 : 1) * (b.x - a.x) / length, y: (b.y - a.y) / length
    });
    vectors.push({
      upper: direction(shoulder, elbow, upper),
      lower: direction(elbow, wrist, lower),
      reach: direction(shoulder, wrist, upper + lower)
    });
  }
  return mirror ? vectors.reverse() : vectors;
}

// Relative error of the least accurate part of the arm. 1 is the default limit.
function armError(arm, player) {
  const upper = distance(arm.upper, player.upper);
  const lower = distance(arm.lower, player.lower);
  // Unit-vector distances of 1 and .68 correspond to about 60° and 40°.
  return Math.max(upper, lower, (upper + lower) / 1.36, distance(arm.reach, player.reach) / .44);
}

const tolerance = 1.03;

export function matchesPose(target, player) {
  return Boolean(target && player && target.every((arm, i) => armError(arm, player[i]) < tolerance));
}

export function guidance(cue, player) {
  if (!player) return 'Face the camera with both elbows and wrists in view.';
  if (!cue || cue.hit) return 'Mirror the colored arms when the target lights up.';
  if (matchesPose(cue.arms, player)) return 'Arms lined up. Move into each new pose.';
  if (armError(cue.arms[0], player[0]) < tolerance) return 'Adjust your pink arm to match the target.';
  if (armError(cue.arms[1], player[1]) < tolerance) return 'Adjust your blue arm to match the target.';
  return 'Match both arms to the highlighted pose.';
}

// Require a visible arm movement and two close observations of the same cue.
// A held pose, a lost track or one noisy frame can't chain awards.
export function createJudge() {
  let history = [], previousCue, lastSeen = -Infinity;
  return (cue, player, time) => {
    // Occlusion breaks the match streak. Briefly keep the approach motion
    // so a wrist crossing the face doesn't erase the start of the move.
    if (!player) {
      previousCue = null;
      return false;
    }
    if (time - lastSeen > .5) {
      history = [];
      previousCue = null;
    }
    lastSeen = time;
    history = history.filter(sample => time - sample.time < 1.35);
    const matches = cue && !cue.hit && matchesPose(cue.arms, player);
    const hit = matches && previousCue === cue && history.some(sample =>
      time - sample.time >= .15 && player.some((arm, i) =>
        distance(arm.reach, sample.player[i].reach) > .28 ||
        distance(arm.upper, sample.player[i].upper) > .55));
    previousCue = matches ? cue : null;
    if (hit) history = [];
    history.push({ player, time });
    return hit;
  };
}

// The same colored paths mark the player's arms and the target silhouette.
export function traceArms(canvas, points, mirror = false) {
  const ctx = canvas.getContext('2d');
  const unit = canvas.height / 150;
  for (const [i, arm] of arms.entries()) {
    const joints = arm.map(index => points[index]);
    if (!joints.every(visible)) continue;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const p of joints) ctx.lineTo(p.x * canvas.width, p.y * canvas.height);
    ctx.lineWidth = unit * 3.2;
    ctx.strokeStyle = '#0d0c1acc';
    ctx.stroke();
    ctx.lineWidth = unit * 1.8;
    ctx.strokeStyle = colors[mirror ? 1 - i : i];
    ctx.stroke();
    for (const p of joints) {
      ctx.beginPath();
      ctx.arc(p.x * canvas.width, p.y * canvas.height, unit * 1.8, 0, Math.PI * 2);
      ctx.fillStyle = 'white';
      ctx.fill();
      ctx.stroke();
    }
  }
}

// Crop the model's person mask around the actual head, hands and torso.
export function silhouette(image, points, mask) {
  const cutout = document.createElement('canvas');
  cutout.width = image.width;
  cutout.height = image.height;
  const ctx = cutout.getContext('2d');
  const pixels = ctx.createImageData(image.width, image.height);
  const values = mask.getAsFloat32Array();
  for (let i = 0; i < values.length; i++) pixels.data[4 * i + 3] = (values[i] - .4) * 900;
  ctx.putImageData(pixels, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = '#aaa5c4';
  ctx.fillRect(0, 0, image.width, image.height);
  ctx.globalCompositeOperation = 'source-over';
  const head = points[0], shoulder = points[11];
  const margin = Math.max(18, Math.abs(head.y - shoulder.y) * image.height * .7);
  const hands = points.slice(11, 23).filter(visible);
  const top = Math.min(head.y, ...hands.map(p => p.y)) * image.height - margin * 1.6;
  const bottom = Math.max(points[23].y, points[24].y, ...hands.map(p => p.y)) * image.height + margin;
  const left = Math.min(...hands.map(p => p.x)) * image.width - margin;
  const right = Math.max(...hands.map(p => p.x)) * image.width + margin;
  const size = Math.max(bottom - top, right - left);
  const x = (right + left - size) / 2;
  const y = (bottom + top - size) / 2;
  const tile = document.createElement('canvas');
  tile.width = tile.height = 360;
  tile.getContext('2d').drawImage(cutout, x, y, size, size, 0, 0, 360, 360);
  traceArms(tile, points.map(p => ({
    x: (p.x * image.width - x) / size, y: (p.y * image.height - y) / size, visibility: p.visibility
  })));
  return tile;
}
