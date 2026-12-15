import * as THREE from 'three';
import type { SurfaceAssignment, TileProduct } from '../../types';

// Deterministic PRNG so tile textures are consistent across renders
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const loadedImageCache = new Map<string, HTMLImageElement>();

export function preloadTileImage(url: string): Promise<HTMLImageElement> {
  const existing = loadedImageCache.get(url);
  if (existing && existing.complete) return Promise.resolve(existing);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      loadedImageCache.set(url, img);
      resolve(img);
    };
    img.onerror = (err) => reject(err);
    img.src = url;
  });
}

export function invalidateTileTextureCache(tileId?: string) {
  if (!tileId) {
    thumbnailCache.clear();
    textureCache.clear();
    return;
  }
  thumbnailCache.delete(tileId);
  for (const key of Array.from(textureCache.keys())) {
    if (key.startsWith(`${tileId}|`)) textureCache.delete(key);
  }
}

/**
 * Explicitly generates Sobel normal map and grayscale height/bump map
 * from an uploaded tile photograph when requested by the administrator.
 */
export async function generatePbrMapsFromImageDataUrl(imageUrl: string): Promise<{
  normalMapUrl: string;
  bumpMapUrl: string;
  suggestedRoughness: number;
}> {
  const img = await preloadTileImage(imageUrl);
  const size = 256;
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = size;
  srcCanvas.height = size;
  const sCtx = srcCanvas.getContext('2d')!;
  sCtx.drawImage(img, 0, 0, size, size);
  const srcData = sCtx.getImageData(0, 0, size, size).data;

  const gray = new Float32Array(size * size);
  let sum = 0;
  for (let i = 0; i < size * size; i++) {
    const lum =
      (0.299 * srcData[i * 4] + 0.587 * srcData[i * 4 + 1] + 0.114 * srcData[i * 4 + 2]) / 255;
    gray[i] = lum;
    sum += lum;
  }
  const mean = sum / (size * size);
  let variance = 0;
  for (let i = 0; i < size * size; i++) {
    variance += (gray[i] - mean) ** 2;
  }
  const std = Math.sqrt(variance / (size * size));
  const suggestedRoughness = Number(Math.max(0.15, Math.min(0.88, 0.32 + std * 1.9)).toFixed(2));

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;
  const bumpImg = bCtx.createImageData(size, size);

  const normCanvas = document.createElement('canvas');
  normCanvas.width = size;
  normCanvas.height = size;
  const nCtx = normCanvas.getContext('2d')!;
  const normImg = nCtx.createImageData(size, size);

  const strength = 2.4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;

      const idx = y * size + x;
      const bVal = Math.round(gray[idx] * 255);
      bumpImg.data[idx * 4] = bVal;
      bumpImg.data[idx * 4 + 1] = bVal;
      bumpImg.data[idx * 4 + 2] = bVal;
      bumpImg.data[idx * 4 + 3] = 255;

      const gx = (gray[y * size + xp] - gray[y * size + xm]) * strength;
      const gy = (gray[yp * size + x] - gray[ym * size + x]) * strength;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(gx, gy, nz);
      normImg.data[idx * 4] = Math.round((-gx * invLen * 0.5 + 0.5) * 255);
      normImg.data[idx * 4 + 1] = Math.round((-gy * invLen * 0.5 + 0.5) * 255);
      normImg.data[idx * 4 + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      normImg.data[idx * 4 + 3] = 255;
    }
  }
  bCtx.putImageData(bumpImg, 0, 0);
  nCtx.putImageData(normImg, 0, 0);

  return {
    normalMapUrl: normCanvas.toDataURL('image/png'),
    bumpMapUrl: bumpCanvas.toDataURL('image/png'),
    suggestedRoughness,
  };
}

function drawTileSurfacePattern(
  ctx: CanvasRenderingContext2D,
  bumpCtx: CanvasRenderingContext2D,
  size: number,
  tile: TileProduct
) {
  if (tile.originalImageUrl) {
    const img = loadedImageCache.get(tile.originalImageUrl);
    if (img && img.complete && img.naturalWidth > 0) {
      if (tile.textureConfig?.seamlessMode) {
        // 2x2 mirrored tile blend for seamless edge continuity
        const half = size / 2;
        ctx.save();
        ctx.drawImage(img, 0, 0, half, half);
        ctx.translate(size, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(img, 0, 0, half, half);
        ctx.restore();

        ctx.save();
        ctx.translate(0, size);
        ctx.scale(1, -1);
        ctx.drawImage(img, 0, 0, half, half);
        ctx.translate(size, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(img, 0, 0, half, half);
        ctx.restore();
      } else {
        ctx.drawImage(img, 0, 0, size, size);
      }

      if (tile.textureConfig?.bumpMapUrl) {
        const bImg = loadedImageCache.get(tile.textureConfig.bumpMapUrl);
        if (bImg && bImg.complete) {
          bumpCtx.drawImage(bImg, 0, 0, size, size);
          return;
        }
      }
      bumpCtx.fillStyle = '#c8c8c8';
      bumpCtx.fillRect(0, 0, size, size);
      return;
    } else {
      void preloadTileImage(tile.originalImageUrl).then(() => {
        invalidateTileTextureCache(tile.id);
      });
    }
  }

  const rand = mulberry32(hashString(tile.id));
  const { base, vein, secondary, accent } = tile.palette;

  // Base fill
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);

  bumpCtx.fillStyle = '#c8c8c8';
  bumpCtx.fillRect(0, 0, size, size);

  const kind = tile.patternKind;

  if (
    kind === 'white_marble' ||
    kind === 'calacatta_gold' ||
    kind === 'statuario_vein' ||
    kind === 'beige_marble' ||
    kind === 'nero_marquina' ||
    kind === 'onyx_ivory'
  ) {
    // Subtle clouding
    for (let i = 0; i < 14; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = size * (0.18 + rand() * 0.35);
      const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, secondary + '44');
      grad.addColorStop(1, 'transparent');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }

    // Organic marble veins
    const veinCount = kind === 'statuario_vein' ? 6 : 8;
    for (let v = 0; v < veinCount; v++) {
      ctx.save();
      ctx.beginPath();
      let x = rand() * size;
      let y = 0;
      ctx.moveTo(x, y);
      const steps = 16;
      for (let s = 1; s <= steps; s++) {
        y = (s / steps) * size;
        x += (rand() - 0.45) * (size * 0.14);
        ctx.lineTo(x, y);
      }
      ctx.strokeStyle = vein;
      ctx.globalAlpha = kind === 'nero_marquina' ? 0.72 : 0.48;
      ctx.lineWidth = 1.2 + rand() * (kind === 'calacatta_gold' ? 4.5 : 3.0);
      ctx.stroke();

      if (accent && rand() > 0.4) {
        ctx.strokeStyle = accent;
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = 1.0;
        ctx.stroke();
      }
      ctx.restore();
    }
  } else if (kind === 'travertine' || kind === 'limestone' || kind === 'sandstone') {
    // Sedimentary strata bands
    for (let i = 0; i < 42; i++) {
      const y = rand() * size;
      const h = 2 + rand() * 14;
      ctx.fillStyle = i % 2 === 0 ? secondary : vein;
      ctx.globalAlpha = 0.12 + rand() * 0.18;
      ctx.fillRect(0, y, size, h);
    }
    ctx.globalAlpha = 1;
    // Mineral flecks
    for (let i = 0; i < 320; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 0.8 + rand() * 2.2;
      ctx.fillStyle = rand() > 0.5 ? vein : secondary;
      ctx.globalAlpha = 0.25;
      ctx.fillRect(x, y, r * 2, r);
      bumpCtx.fillStyle = '#9e9e9e';
      bumpCtx.fillRect(x, y, r * 2, r);
    }
    ctx.globalAlpha = 1;
  } else if (
    kind === 'grey_concrete' ||
    kind === 'charcoal_concrete' ||
    kind === 'basalt_dark' ||
    kind === 'slate'
  ) {
    // Troweled mineral variation
    for (let i = 0; i < 26; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = size * (0.1 + rand() * 0.25);
      const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, (i % 2 === 0 ? secondary : vein) + '35');
      grad.addColorStop(1, 'transparent');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    for (let i = 0; i < 650; i++) {
      const x = rand() * size;
      const y = rand() * size;
      ctx.fillStyle = rand() > 0.5 ? vein : secondary;
      ctx.globalAlpha = 0.22;
      ctx.fillRect(x, y, 1.5, 1.5);
      bumpCtx.fillStyle = rand() > 0.5 ? '#b4b4b4' : '#dcdcdc';
      bumpCtx.fillRect(x, y, 2, 2);
    }
    ctx.globalAlpha = 1;
  } else if (kind === 'dark_granite') {
    for (let i = 0; i < 1100; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 1 + rand() * 2.5;
      ctx.fillStyle =
        rand() > 0.88 && accent ? accent : rand() > 0.5 ? vein : secondary;
      ctx.globalAlpha = 0.35 + rand() * 0.45;
      ctx.fillRect(x, y, r, r);
    }
    ctx.globalAlpha = 1;
  } else if (kind === 'terrazzo_light' || kind === 'terrazzo_warm') {
    const chipColors = [vein, secondary, accent ?? vein, '#ffffff'];
    for (let i = 0; i < 240; i++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const rad = 3 + rand() * 11;
      const sides = 4 + Math.floor(rand() * 3);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rand() * Math.PI * 2);
      ctx.beginPath();
      for (let s = 0; s < sides; s++) {
        const ang = (s / sides) * Math.PI * 2;
        const rr = rad * (0.6 + rand() * 0.5);
        const px = Math.cos(ang) * rr;
        const py = Math.sin(ang) * rr;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = chipColors[Math.floor(rand() * chipColors.length)];
      ctx.globalAlpha = 0.78;
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  } else if (kind === 'wood_oak' || kind === 'wood_walnut' || kind === 'wood_ash') {
    // Longitudinal wood grain
    for (let i = 0; i < 90; i++) {
      const x = (i / 90) * size + (rand() - 0.5) * 4;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      for (let y = 0; y <= size; y += 32) {
        const wave = Math.sin(y * 0.02 + i * 0.4) * 3;
        ctx.lineTo(x + wave, y);
      }
      ctx.strokeStyle = i % 3 === 0 ? vein : secondary;
      ctx.globalAlpha = 0.22 + rand() * 0.22;
      ctx.lineWidth = 1 + rand() * 2.5;
      ctx.stroke();

      bumpCtx.beginPath();
      bumpCtx.moveTo(x, 0);
      bumpCtx.lineTo(x, size);
      bumpCtx.strokeStyle = '#a8a8a8';
      bumpCtx.lineWidth = 1;
      bumpCtx.stroke();
    }
    // Subtle wood knot
    const kx = size * (0.25 + rand() * 0.5);
    const ky = size * (0.25 + rand() * 0.5);
    for (let r = 4; r <= 18; r += 4) {
      ctx.beginPath();
      ctx.ellipse(kx, ky, r * 0.45, r * 1.6, 0, 0, Math.PI * 2);
      ctx.strokeStyle = vein;
      ctx.globalAlpha = 0.22;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  } else {
    // Ceramic / porcelain subtle glaze
    for (let i = 0; i < 18; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = size * (0.15 + rand() * 0.3);
      const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, secondary + '28');
      grad.addColorStop(1, 'transparent');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
  }
}

function drawGroutBorders(
  ctx: CanvasRenderingContext2D,
  bumpCtx: CanvasRenderingContext2D,
  size: number,
  groutColor: string,
  groutPxX: number,
  groutPxY: number
) {
  ctx.fillStyle = groutColor;
  // Left & right edges (split half-grout so seamless tiling sums to full grout)
  const gx = Math.max(1, groutPxX * 0.5);
  const gy = Math.max(1, groutPxY * 0.5);

  ctx.fillRect(0, 0, gx, size);
  ctx.fillRect(size - gx, 0, gx, size);
  ctx.fillRect(0, 0, size, gy);
  ctx.fillRect(0, size - gy, size, gy);

  // Recessed grout in bump map
  bumpCtx.fillStyle = '#383838';
  bumpCtx.fillRect(0, 0, gx, size);
  bumpCtx.fillRect(size - gx, 0, gx, size);
  bumpCtx.fillRect(0, 0, size, gy);
  bumpCtx.fillRect(0, size - gy, size, gy);
}

const thumbnailCache = new Map<string, string>();

export function getTileThumbnailDataUrl(tile: TileProduct): string {
  const cached = thumbnailCache.get(tile.id);
  if (cached) return cached;

  const size = 192;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d');

  if (ctx && bumpCtx) {
    drawTileSurfacePattern(ctx, bumpCtx, size, tile);
    // Subtle bevel border for thumbnail clarity
    ctx.strokeStyle = tile.defaultGroutColor;
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, size - 3, size - 3);
  }

  const url = canvas.toDataURL('image/png');
  thumbnailCache.set(tile.id, url);
  return url;
}

export interface GeneratedTileTextures {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  repeatX: number;
  repeatY: number;
  rotationRad: number;
  roughness: number;
  metalness: number;
}

const textureCache = new Map<string, GeneratedTileTextures>();

/**
 * Generates physically-scaled Three.js CanvasTextures for a given tile and surface settings.
 * Assumes target mesh UVs are in WORLD METERS (1 UV unit = 1 meter).
 */
export function getTileTextures(
  tile: TileProduct,
  assignment: Pick<
    SurfaceAssignment,
    | 'layout'
    | 'rotationDeg'
    | 'groutWidthMm'
    | 'groutColor'
    | 'finishOverride'
    | 'tileSpacingMm'
    | 'patternOffsetRatio'
    | 'offsetX'
    | 'offsetY'
  >
): GeneratedTileTextures {
  const spacingMm = assignment.tileSpacingMm ?? assignment.groutWidthMm;
  const patOffset = assignment.patternOffsetRatio ?? (assignment.layout === 'brick' ? 0.5 : assignment.layout === 'running_bond' ? 0.33 : 0);
  const offX = assignment.offsetX ?? tile.textureConfig?.offsetX ?? 0;
  const offY = assignment.offsetY ?? tile.textureConfig?.offsetY ?? 0;
  const cfgRot = tile.textureConfig?.rotationDeg ?? 0;
  const cfgRepX = tile.textureConfig?.repeatX ?? 1;
  const cfgRepY = tile.textureConfig?.repeatY ?? 1;
  const seamless = Boolean(tile.textureConfig?.seamlessMode);

  const key = `${tile.id}|${tile.originalImageUrl ?? ''}|${seamless}|${cfgRepX}|${cfgRepY}|${cfgRot}|${assignment.layout}|${assignment.rotationDeg}|${spacingMm}|${assignment.groutColor}|${assignment.finishOverride}|${patOffset}|${offX}|${offY}`;
  const existing = textureCache.get(key);
  if (existing) return existing;

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d')!;

  const tileWM = Math.max(0.1, tile.widthMm / 1000);
  const tileHM = Math.max(0.1, tile.heightMm / 1000);

  let repeatX = (1 / tileWM) * cfgRepX;
  let repeatY = (1 / tileHM) * cfgRepY;

  const src = document.createElement('canvas');
  src.width = 256;
  src.height = 256;
  const srcBump = document.createElement('canvas');
  srcBump.width = 256;
  srcBump.height = 256;
  drawTileSurfacePattern(src.getContext('2d')!, srcBump.getContext('2d')!, 256, tile);

  if (assignment.layout === 'herringbone') {
    const unitM = Math.max(tileWM, tileHM);
    repeatX = (1 / unitM) * cfgRepX;
    repeatY = (1 / unitM) * cfgRepY;

    ctx.fillStyle = assignment.groutColor;
    ctx.fillRect(0, 0, size, size);
    bumpCtx.fillStyle = '#383838';
    bumpCtx.fillRect(0, 0, size, size);

    const gPx = Math.max(2, (spacingMm / (unitM * 1000)) * size);
    const half = size / 2;
    const quarter = size / 4;
    const rects = [
      { x: 0, y: 0, w: half - gPx, h: quarter - gPx },
      { x: 0, y: quarter, w: half - gPx, h: quarter - gPx },
      { x: half, y: 0, w: quarter - gPx, h: half - gPx },
      { x: half + quarter, y: 0, w: quarter - gPx, h: half - gPx },
      { x: 0, y: half, w: quarter - gPx, h: half - gPx },
      { x: quarter, y: half, w: quarter - gPx, h: half - gPx },
      { x: half, y: half, w: half - gPx, h: quarter - gPx },
      { x: half, y: half + quarter, w: half - gPx, h: quarter - gPx },
    ];
    rects.forEach((r) => {
      ctx.drawImage(src, r.x + gPx * 0.5, r.y + gPx * 0.5, r.w, r.h);
      bumpCtx.drawImage(srcBump, r.x + gPx * 0.5, r.y + gPx * 0.5, r.w, r.h);
    });
  } else if (assignment.layout === 'basketweave') {
    const unitM = Math.max(tileWM, tileHM) * 2;
    repeatX = (1 / unitM) * cfgRepX;
    repeatY = (1 / unitM) * cfgRepY;

    ctx.fillStyle = assignment.groutColor;
    ctx.fillRect(0, 0, size, size);
    bumpCtx.fillStyle = '#383838';
    bumpCtx.fillRect(0, 0, size, size);

    const gPx = Math.max(2, (spacingMm / (unitM * 1000)) * size);
    const cell = size / 2;
    const sub = cell / 2;
    // Top-left & bottom-right: 2 vertical; Top-right & bottom-left: 2 horizontal
    const cells = [
      { x: 0, y: 0, w: sub - gPx, h: cell - gPx },
      { x: sub, y: 0, w: sub - gPx, h: cell - gPx },
      { x: cell, y: 0, w: cell - gPx, h: sub - gPx },
      { x: cell, y: sub, w: cell - gPx, h: sub - gPx },
      { x: 0, y: cell, w: cell - gPx, h: sub - gPx },
      { x: 0, y: cell + sub, w: cell - gPx, h: sub - gPx },
      { x: cell, y: cell, w: sub - gPx, h: cell - gPx },
      { x: cell + sub, y: cell, w: sub - gPx, h: cell - gPx },
    ];
    cells.forEach((r) => {
      ctx.drawImage(src, r.x + gPx * 0.5, r.y + gPx * 0.5, r.w, r.h);
      bumpCtx.drawImage(srcBump, r.x + gPx * 0.5, r.y + gPx * 0.5, r.w, r.h);
    });
  } else if (
    assignment.layout === 'brick' ||
    assignment.layout === 'running_bond' ||
    assignment.layout === 'custom_offset'
  ) {
    // 2-row staggered tile sheet so repeatY is halved (2 rows per texture)
    repeatY = (1 / (tileHM * 2)) * cfgRepY;
    ctx.fillStyle = assignment.groutColor;
    ctx.fillRect(0, 0, size, size);
    bumpCtx.fillStyle = '#383838';
    bumpCtx.fillRect(0, 0, size, size);

    const gPxX = Math.max(2, (spacingMm / tile.widthMm) * size);
    const gPxY = Math.max(2, (spacingMm / (tile.heightMm * 2)) * size);
    const rowH = size / 2 - gPxY;
    const tileW = size - gPxX;
    const shift = Math.round(patOffset * size);

    // Row 0
    ctx.drawImage(src, gPxX * 0.5, gPxY * 0.5, tileW, rowH);
    bumpCtx.drawImage(srcBump, gPxX * 0.5, gPxY * 0.5, tileW, rowH);

    // Row 1 (wrapped horizontally by shift)
    for (const sx of [shift - size, shift, shift + size]) {
      ctx.drawImage(src, sx + gPxX * 0.5, size / 2 + gPxY * 0.5, tileW, rowH);
      bumpCtx.drawImage(srcBump, sx + gPxX * 0.5, size / 2 + gPxY * 0.5, tileW, rowH);
    }
  } else {
    drawTileSurfacePattern(ctx, bumpCtx, size, tile);
    const groutPxX = (spacingMm / tile.widthMm) * size;
    const groutPxY = (spacingMm / tile.heightMm) * size;
    drawGroutBorders(ctx, bumpCtx, size, assignment.groutColor, groutPxX, groutPxY);
  }

  const effectiveDeg =
    assignment.rotationDeg + cfgRot + (assignment.layout === 'diagonal' ? 45 : 0);
  const rotationRad = (effectiveDeg * Math.PI) / 180;

  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  map.repeat.set(repeatX, repeatY);
  map.offset.set(offX, offY);
  map.rotation = rotationRad;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 4;
  bumpMap.repeat.set(repeatX, repeatY);
  bumpMap.offset.set(offX, offY);
  bumpMap.rotation = rotationRad;
  bumpMap.needsUpdate = true;

  const effectiveFinish =
    assignment.finishOverride === 'default' ? tile.finish : assignment.finishOverride;

  let roughness = tile.textureConfig?.roughness ?? 0.55;
  let metalness = 0.04;
  if (assignment.finishOverride !== 'default' || tile.textureConfig?.roughness === undefined) {
    if (effectiveFinish === 'Glossy') {
      roughness = 0.14;
      metalness = 0.08;
    } else if (effectiveFinish === 'Satin') {
      roughness = 0.35;
      metalness = 0.05;
    } else if (effectiveFinish === 'Matte') {
      roughness = 0.72;
      metalness = 0.02;
    } else if (effectiveFinish === 'Textured') {
      roughness = 0.85;
      metalness = 0.02;
    }
  }

  const result: GeneratedTileTextures = {
    map,
    bumpMap,
    repeatX,
    repeatY,
    rotationRad,
    roughness,
    metalness,
  };
  textureCache.set(key, result);
  return result;
}
