import { bounds, clamp, moveCrop } from './studio-model.js';
import { paint } from './studio-render.js';

function guides(ctx, { x, y, w, h }, canvas, active) {
  ctx.fillStyle = '#090b129e';
  ctx.beginPath();
  ctx.rect(0, 0, canvas.width, canvas.height);
  ctx.rect(x, y, w, h);
  ctx.fill('evenodd');
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#fff';
  ctx.strokeRect(x, y, w, h);
  if (!active) return;
  ctx.fillStyle = '#ffffff66';
  for (const fraction of [1 / 3, 2 / 3]) {
    ctx.fillRect(x + w * fraction, y, 1, h);
    ctx.fillRect(x, y + h * fraction, w, 1);
  }
  ctx.fillStyle = '#fff';
  for (const left of [x, x + w]) {
    for (const top of [y, y + h]) ctx.fillRect(left - 7, top - 7, 14, 14);
  }
}

function hitTest({ x, y }, { crop, width, height }, tolerance) {
  const left = crop.x, right = left + crop.w, top = crop.y, bottom = top + crop.h;
  if (x < left - tolerance || x > right + tolerance ||
      y < top - tolerance || y > bottom + tolerance) return 'new';
  const edge = (n, a, b, low, high) => {
    const d = Math.abs(n - a), e = Math.abs(n - b);
    if (Math.min(d, e) > tolerance) return '';
    return d < e ? low : high;
  };
  const handle = edge(y, top, bottom, 'n', 's') + edge(x, left, right, 'w', 'e');
  return handle || (crop.w === width && crop.h === height ? 'new' : 'move');
}

export function withCrop(scene, crop) {
  const unchangedSize = scene.crop.w === crop.w && scene.crop.h === crop.h;
  const output = unchangedSize ? scene.output : { w: crop.w, h: crop.h };
  return { ...scene, crop, output };
}

export function bindCanvas(ui, image, read, commit) {
  const { canvas, stage, tools, hint } = ui;
  const ctx = canvas.getContext('2d');
  let mode = 'crop', drag = null, frame = 0;

  function draw() {
    frame = 0;
    const scene = drag?.draft || read();
    const { width, height, crop } = scene;
    const scale = Math.min(Math.max(1, stage.clientWidth - 16) / width,
      Math.max(1, stage.clientHeight - 16) / height);
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    const sx = canvas.width / width, sy = canvas.height / height;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.scale(sx, sy);
    paint(ctx, image, scene);
    ctx.restore();
    guides(ctx, { x: crop.x * sx, y: crop.y * sy, w: crop.w * sx, h: crop.h * sy },
      canvas, mode === 'crop');
  }
  function refresh() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  const observer = new ResizeObserver(refresh);
  observer.observe(stage);
  function select(tool) {
    mode = tool;
    for (const [key, button] of Object.entries(tools)) {
      button.setAttribute('aria-pressed', String(key === mode));
    }
    hint.textContent = {
      crop: 'Drag a crop, its edges or its center. Arrow keys move it. Alt + arrows resize.',
      cover: 'Drag a solid black box over private details. The exported copy replaces those pixels.',
      draw: 'Draw on the image. Undo removes the last stroke.'
    }[tool];
    refresh();
  }
  for (const key of Object.keys(tools)) tools[key].onclick = () => select(key);
  select(mode);

  function point(event, scene) {
    const box = canvas.getBoundingClientRect();
    return {
      x: clamp((event.clientX - box.left) / box.width, 0, 1) * scene.width,
      y: clamp((event.clientY - box.top) / box.height, 0, 1) * scene.height
    };
  }
  const part = (p, scene) => mode === 'crop'
    ? hitTest(p, scene, 9 * scene.width / canvas.clientWidth) : mode;
  canvas.onpointerdown = event => {
    if (event.button !== 0 || drag) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    const scene = read();
    const start = point(event, scene);
    drag = { id: event.pointerId, start, scene, part: part(start, scene), points: [start] };
  };
  canvas.onpointermove = event => {
    const scene = read();
    const end = point(event, scene);
    if (!drag) {
      const handle = part(end, scene);
      canvas.style.cursor = handle === 'move' ? 'move'
        : /^[nsew]{1,2}$/.test(handle) ? handle + '-resize' : 'crosshair';
      return;
    }
    if (drag.id !== event.pointerId || scene !== drag.scene) return;
    const { start, points } = drag;
    if (drag.part === 'draw') {
      if (points.length < 4096) points.push(end);
      const size = Math.max(1, 3 * scene.width / canvas.clientWidth);
      drag.draft = { ...scene, marks: [...scene.marks, { points, size }] };
    } else if (drag.part === 'cover') {
      drag.draft = { ...scene, marks: [...scene.marks, bounds(start, end, scene)] };
    } else {
      drag.draft = withCrop(scene, moveCrop(scene, drag.part, start, end));
    }
    refresh();
  };
  canvas.onpointerup = event => {
    if (drag?.id !== event.pointerId) return;
    // Include the final release coordinate even on short or fast drags.
    if (drag.draft) canvas.onpointermove(event);
    const { draft, scene } = drag;
    drag = null;
    if (draft && scene === read()) commit(draft);
    refresh();
  };
  canvas.onlostpointercapture = () => { drag = null; refresh(); };
  canvas.onkeydown = event => {
    const delta = event.shiftKey ? 10 : 1;
    const step = {
      ArrowUp: [0, -delta], ArrowDown: [0, delta], ArrowRight: [delta, 0], ArrowLeft: [-delta, 0]
    }[event.key];
    if (!step || mode !== 'crop') return;
    event.preventDefault();
    const scene = read();
    const crop = moveCrop(scene, event.altKey ? 'se' : 'move',
      { x: 0, y: 0 }, { x: step[0], y: step[1] });
    commit(withCrop(scene, crop));
  };
  return {
    refresh, dispose() { observer.disconnect(); cancelAnimationFrame(frame); }
  };
}
