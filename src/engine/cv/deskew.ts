/**
 * Estimates small blueprint rotation/skew (-6° to +6°) using horizontal projection variance.
 * Returns 0 if the drawing is already axis-aligned (< 1.0°).
 */
export function estimateSkewAngleDeg(rgba: Uint8ClampedArray, w: number, h: number): number {
  const step = Math.max(1, Math.floor(Math.max(w, h) / 220));
  const sw = Math.floor(w / step);
  const sh = Math.floor(h / step);
  const dark = new Uint8Array(sw * sh);

  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const idx = ((y * step) * w + x * step) * 4;
      const lum = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      if (lum < 150) dark[y * sw + x] = 1;
    }
  }

  let bestAngle = 0;
  let bestScore = -1;
  const cx = sw / 2;
  const cy = sh / 2;

  for (let deg = -6; deg <= 6; deg += 0.5) {
    const rad = (deg * Math.PI) / 180;
    const sin = Math.sin(rad);
    const cos = Math.cos(rad);
    const rowProj = new Int32Array(sh);

    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        if (!dark[y * sw + x]) continue;
        const ry = Math.round(-(x - cx) * sin + (y - cy) * cos + cy);
        if (ry >= 0 && ry < sh) rowProj[ry]++;
      }
    }

    let variance = 0;
    for (let y = 0; y < sh; y++) {
      variance += rowProj[y] * rowProj[y];
    }
    if (variance > bestScore) {
      bestScore = variance;
      bestAngle = deg;
    }
  }

  return Math.abs(bestAngle) >= 1.0 ? bestAngle : 0;
}

export function deskewCanvas(
  sourceCanvas: HTMLCanvasElement,
  angleDeg: number
): HTMLCanvasElement {
  if (Math.abs(angleDeg) < 1.0) return sourceCanvas;
  const out = document.createElement('canvas');
  out.width = sourceCanvas.width;
  out.height = sourceCanvas.height;
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((-angleDeg * Math.PI) / 180);
  ctx.drawImage(sourceCanvas, -out.width / 2, -out.height / 2);
  return out;
}
