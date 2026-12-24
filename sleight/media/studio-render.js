// The worker and the editor share the same drawing primitives. No editing
// layer, crop margin or original EXIF metadata is carried into the export.
export function paint(ctx, image, scene) {
  const { width, height, turns, marks } = scene;
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.rotate(turns * Math.PI / 2);
  const w = turns % 2 ? height : width;
  const h = turns % 2 ? width : height;
  ctx.drawImage(image, -w / 2, -h / 2, w, h);
  ctx.restore();
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.strokeStyle = '#ff4136';
  ctx.fillStyle = '#000';
  for (const mark of marks) {
    if (!mark.points) {
      ctx.fillRect(mark.x, mark.y, mark.w, mark.h);
      continue;
    }
    ctx.lineWidth = mark.size;
    ctx.beginPath();
    ctx.moveTo(mark.points[0].x, mark.points[0].y);
    for (const p of mark.points) ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }
}
