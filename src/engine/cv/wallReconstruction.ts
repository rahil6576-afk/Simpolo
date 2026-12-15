export interface ReconstructedSegment {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness: number;
  orientation: 'h' | 'v' | 'angled';
  isExterior: boolean;
  disconnected: boolean;
}

export interface BridgedOpening {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  widthPx: number;
  type: 'door' | 'window';
  wallId: string;
}

export interface WallReconstructionResult {
  width: number;
  height: number;
  preprocessedGray: Uint8Array;
  thresholdMask: Uint8Array;
  cleanWallMask: Uint8Array;
  envelopeMask: Uint8Array;
  neutralThinMask: Uint8Array;
  thresholdDividers: { x1: number; y1: number; x2: number; y2: number }[];
  rawSegments: { x1: number; y1: number; x2: number; y2: number }[];
  mergedWalls: ReconstructedSegment[];
  bridgedOpenings: BridgedOpening[];
  duplicatesRemoved: number;
  furnitureFragmentsFiltered: number;
}

/**
 * 1. Contrast-enhanced grayscale + chroma filtering (rejects colored wood/green/blue floor fills)
 * 2. Neutral dark-wall core thresholding + adaptive fallback
 * 3. Connected-component text/symbol filtering
 */
export function preprocessFloorPlan(
  rgba: Uint8ClampedArray,
  w: number,
  h: number
): {
  preprocessedGray: Uint8Array;
  chroma: Uint8Array;
  thresholdMask: Uint8Array;
  cleanWallMask: Uint8Array;
  envelopeBoundaryMask: Uint8Array;
  neutralThinMask: Uint8Array;
} {
  const n = w * h;
  const rawGray = new Uint8Array(n);
  const chroma = new Uint8Array(n);
  const hist = new Uint32Array(256);

  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    rawGray[i] = lum;
    chroma[i] = Math.max(r, g, b) - Math.min(r, g, b);
    hist[lum]++;
  }

  // Percentile contrast stretch (2% .. 98%)
  let cum = 0;
  let pLow = 0;
  let pHigh = 255;
  for (let i = 0; i < 256; i++) {
    cum += hist[i];
    if (cum < n * 0.02) pLow = i;
    if (cum < n * 0.98) pHigh = i;
  }
  const span = Math.max(20, pHigh - pLow);
  const preprocessedGray = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const v = ((rawGray[i] - pLow) * 255) / span;
    preprocessedGray[i] = Math.max(0, Math.min(255, Math.round(v)));
  }

  // Detect dark-blueprint polarity
  let borderDark = 0;
  for (let x = 0; x < w; x++) {
    if (preprocessedGray[x] < 128) borderDark++;
    if (preprocessedGray[(h - 1) * w + x] < 128) borderDark++;
  }
  if (borderDark > w) {
    for (let i = 0; i < n; i++) preprocessedGray[i] = 255 - preprocessedGray[i];
  }

  // Integral image for local adaptive thresholding
  const integral = new Float64Array((w + 1) * (h + 1));
  for (let y = 1; y <= h; y++) {
    let rowSum = 0;
    for (let x = 1; x <= w; x++) {
      rowSum += preprocessedGray[(y - 1) * w + (x - 1)];
      integral[y * (w + 1) + x] = integral[(y - 1) * (w + 1) + x] + rowSum;
    }
  }

  const thresholdMask = new Uint8Array(n);
  const envelopeBoundaryMask = new Uint8Array(n);
  const neutralThinMask = new Uint8Array(n);
  const radius = Math.max(8, Math.round(Math.min(w, h) * 0.015));

  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const val = preprocessedGray[idx];

      // Capture light-grey balcony railings, curved borders, sliding doors, and colored planter edges
      // against off-white paper background (lum ~240+)
      if (val < 226 || chroma[idx] > 14) {
        envelopeBoundaryMask[idx] = 1;
      }

      // Reject colored floor fills for structural wall & neutral threshold detection
      if (chroma[idx] > 24) continue;

      if (val < 175) {
        neutralThinMask[idx] = 1;
      }

      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * (w + 1) + (x1 + 1)] -
        integral[y0 * (w + 1) + (x1 + 1)] -
        integral[(y1 + 1) * (w + 1) + x0] +
        integral[y0 * (w + 1) + x0];
      const localMean = sum / area;

      // Solid dark charcoal/black architectural walls OR locally dark neutral CAD strokes
      if (val < 114 || (val < localMean - 26 && val < 138)) {
        thresholdMask[idx] = 1;
      }
    }
  }

  // Remove small isolated text characters & speckles
  const cleanWallMask = new Uint8Array(thresholdMask);
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);

  for (let i = 0; i < n; i++) {
    if (!cleanWallMask[i] || visited[i]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;
    let minX = w, maxX = 0, minY = h, maxY = 0;

    while (head < tail) {
      const curr = queue[head++];
      const cx = curr % w;
      const cy = (curr - cx) / w;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      const neighbors = [curr - 1, curr + 1, curr - w, curr + w];
      for (const nb of neighbors) {
        if (nb >= 0 && nb < n && cleanWallMask[nb] && !visited[nb]) {
          const nx = nb % w;
          if (Math.abs(nx - cx) <= 1) {
            visited[nb] = 1;
            queue[tail++] = nb;
          }
        }
      }
    }

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (tail < 16 || (Math.max(bw, bh) < 30 && tail < 180)) {
      for (let k = 0; k < tail; k++) {
        cleanWallMask[queue[k]] = 0;
      }
    }
  }

  return { preprocessedGray, chroma, thresholdMask, cleanWallMask, envelopeBoundaryMask, neutralThinMask };
}

/**
 * 5x5 morphological opening (erode 2px, dilate 2px) removes 1-4px furniture outlines,
 * bed/wardrobe borders, and shadows while preserving 5-16px solid structural walls.
 * Falls back to 3x3 opening + double-line wall band detection for thin B&W CAD plans.
 */
function buildStructuralWallMask(cleanMask: Uint8Array, w: number, h: number): Uint8Array {
  const n = w * h;
  const eroded5 = new Uint8Array(n);

  // 5x5 Erosion (radius 2)
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      let all = true;
      for (let dy = -2; dy <= 2 && all; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (!cleanMask[(y + dy) * w + (x + dx)]) {
            all = false;
            break;
          }
        }
      }
      if (all) eroded5[y * w + x] = 1;
    }
  }

  const structural = new Uint8Array(n);
  let solidCount = 0;
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      if (eroded5[y * w + x]) {
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            structural[(y + dy) * w + (x + dx)] = 1;
          }
        }
        solidCount++;
      }
    }
  }

  // Fallback for thin-line B&W CAD plans (< 0.5% solid 5x5 core pixels)
  if (solidCount < n * 0.005) {
    const eroded3 = new Uint8Array(n);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        if (cleanMask[idx] && cleanMask[idx - 1] && cleanMask[idx + 1] && cleanMask[idx - w] && cleanMask[idx + w]) {
          eroded3[idx] = 1;
        }
      }
    }
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        if (eroded3[idx]) {
          structural[idx] = 1;
          structural[idx - 1] = 1;
          structural[idx + 1] = 1;
          structural[idx - w] = 1;
          structural[idx + w] = 1;
          solidCount++;
        }
      }
    }
  }

  // Only if still < 0.8% (hollow double-line CAD plan), fill parallel double lines
  if (solidCount < n * 0.008) {
    for (let y = 4; y < h - 20; y++) {
      for (let x = 2; x < w - 2; x++) {
        if (cleanMask[y * w + x] && !cleanMask[(y + 1) * w + x]) {
          for (let gap = 5; gap <= 16; gap++) {
            if (cleanMask[(y + gap) * w + x]) {
              if (
                cleanMask[y * w + x + 3] &&
                cleanMask[(y + gap) * w + x + 3] &&
                cleanMask[y * w + x - 3] &&
                cleanMask[(y + gap) * w + x - 3]
              ) {
                for (let yy = y; yy <= y + gap; yy++) structural[yy * w + x] = 1;
              }
              break;
            }
          }
        }
      }
    }

    for (let x = 4; x < w - 20; x++) {
      for (let y = 2; y < h - 2; y++) {
        if (cleanMask[y * w + x] && !cleanMask[y * w + (x + 1)]) {
          for (let gap = 5; gap <= 16; gap++) {
            if (cleanMask[y * w + (x + gap)]) {
              if (
                cleanMask[(y + 3) * w + x] &&
                cleanMask[(y + 3) * w + (x + gap)] &&
                cleanMask[(y - 3) * w + x] &&
                cleanMask[(y - 3) * w + (x + gap)]
              ) {
                for (let xx = x; xx <= x + gap; xx++) structural[y * w + xx] = 1;
              }
              break;
            }
          }
        }
      }
    }
  }

  return structural;
}

function dilateDirectional(mask: Uint8Array, w: number, h: number, rx: number, ry: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      for (let dy = -ry; dy <= ry; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -rx; dx <= rx; dx++) {
          const nx = x + dx;
          if (nx >= 0 && nx < w) out[ny * w + nx] = 1;
        }
      }
    }
  }
  return out;
}

export function reconstructWallNetwork(
  rgba: Uint8ClampedArray,
  w: number,
  h: number
): WallReconstructionResult {
  const { preprocessedGray, chroma, thresholdMask, cleanWallMask, envelopeBoundaryMask, neutralThinMask } = preprocessFloorPlan(rgba, w, h);

  const structuralMask = buildStructuralWallMask(cleanWallMask, w, h);

  const closedH = dilateDirectional(structuralMask, w, h, 2, 0);
  const closedV = dilateDirectional(structuralMask, w, h, 0, 2);

  const rawSegments: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    thickness: number;
    orientation: 'h' | 'v';
  }[] = [];

  const minRun = Math.max(24, Math.round(Math.min(w, h) * 0.032));

  const usedH = new Uint8Array(w * h);
  for (let y = 2; y < h - 2; y++) {
    let x = 0;
    while (x < w) {
      if (closedH[y * w + x] && !usedH[y * w + x]) {
        const startX = x;
        while (x < w && closedH[y * w + x]) {
          usedH[y * w + x] = 1;
          x++;
        }
        if (x - startX >= minRun) {
          let thickSum = 0;
          let samples = 0;
          for (let sx = startX + 2; sx < x - 2; sx += 4) {
            let t = 1;
            for (let dy = 1; dy <= 20 && y + dy < h; dy++) {
              if (closedH[(y + dy) * w + sx]) {
                t++;
                usedH[(y + dy) * w + sx] = 1;
              } else break;
            }
            thickSum += t;
            samples++;
          }
          const avgThick = samples > 0 ? thickSum / samples : 4;
          if (avgThick >= 3 && avgThick <= 24) {
            rawSegments.push({
              x1: startX,
              y1: y + avgThick / 2,
              x2: x,
              y2: y + avgThick / 2,
              thickness: avgThick,
              orientation: 'h',
            });
          }
        }
      }
      x++;
    }
  }

  const usedV = new Uint8Array(w * h);
  for (let x = 2; x < w - 2; x++) {
    let y = 0;
    while (y < h) {
      if (closedV[y * w + x] && !usedV[y * w + x]) {
        const startY = y;
        while (y < h && closedV[y * w + x]) {
          usedV[y * w + x] = 1;
          y++;
        }
        if (y - startY >= minRun) {
          let thickSum = 0;
          let samples = 0;
          for (let sy = startY + 2; sy < y - 2; sy += 4) {
            let t = 1;
            for (let dx = 1; dx <= 20 && x + dx < w; dx++) {
              if (closedV[sy * w + (x + dx)]) {
                t++;
                usedV[sy * w + (x + dx)] = 1;
              } else break;
            }
            thickSum += t;
            samples++;
          }
          const avgThick = samples > 0 ? thickSum / samples : 4;
          if (avgThick >= 3 && avgThick <= 24) {
            rawSegments.push({
              x1: x + avgThick / 2,
              y1: startY,
              x2: x + avgThick / 2,
              y2: y,
              thickness: avgThick,
              orientation: 'v',
            });
          }
        }
      }
      y++;
    }
  }

  const mergedH = merge1DSegments(
    rawSegments.filter((s) => s.orientation === 'h'),
    'h',
    16,
    18
  );
  const mergedV = merge1DSegments(
    rawSegments.filter((s) => s.orientation === 'v'),
    'v',
    16,
    18
  );

  const duplicatesRemoved = Math.max(0, rawSegments.length - (mergedH.length + mergedV.length));

  const snapDist = 26;
  const snapOrthogonalIntersections = (hList: ReconstructedSegment[], vList: ReconstructedSegment[]) => {
    for (const hSeg of hList) {
      for (const vSeg of vList) {
        const ix = vSeg.x1;
        const iy = hSeg.y1;
        if (
          ix >= hSeg.x1 - snapDist &&
          ix <= hSeg.x2 + snapDist &&
          iy >= vSeg.y1 - snapDist &&
          iy <= vSeg.y2 + snapDist
        ) {
          if (Math.abs(hSeg.x1 - ix) <= snapDist) hSeg.x1 = ix;
          if (Math.abs(hSeg.x2 - ix) <= snapDist) hSeg.x2 = ix;
          if (Math.abs(vSeg.y1 - iy) <= snapDist) vSeg.y1 = iy;
          if (Math.abs(vSeg.y2 - iy) <= snapDist) vSeg.y2 = iy;
        }
      }
    }
  };
  snapOrthogonalIntersections(mergedH, mergedV);

  const combined = [...mergedH, ...mergedV];
  const allMerged: ReconstructedSegment[] = [];
  let furnitureFragmentsFiltered = 0;

  for (let i = 0; i < combined.length; i++) {
    const a = combined[i];
    let connected = false;
    for (let j = 0; j < combined.length; j++) {
      if (i === j) continue;
      if (segmentsNear(a, combined[j], 18)) {
        connected = true;
        break;
      }
    }
    const len = Math.hypot(a.x2 - a.x1, a.y2 - a.y1);
    if (!connected && len < 80) {
      furnitureFragmentsFiltered++;
      continue;
    }
    a.disconnected = !connected;
    allMerged.push(a);
  }

  let minX = w, maxX = 0, minY = h, maxY = 0;
  for (const s of allMerged) {
    minX = Math.min(minX, s.x1, s.x2);
    maxX = Math.max(maxX, s.x1, s.x2);
    minY = Math.min(minY, s.y1, s.y2);
    maxY = Math.max(maxY, s.y1, s.y2);
  }
  const margin = 18;
  for (const s of allMerged) {
    if (
      (s.orientation === 'h' && (Math.abs(s.y1 - minY) < margin || Math.abs(s.y1 - maxY) < margin)) ||
      (s.orientation === 'v' && (Math.abs(s.x1 - minX) < margin || Math.abs(s.x1 - maxX) < margin))
    ) {
      s.isExterior = true;
    }
  }

  const bridgedOpenings: BridgedOpening[] = [];
  const mergedAcrossOpenings: ReconstructedSegment[] = [];
  const consumedIds = new Set<string>();

  const bridgeAndMergeOpenings = (segs: ReconstructedSegment[], orient: 'h' | 'v') => {
    const sorted = [...segs].sort((u, v) => (orient === 'h' ? u.x1 - v.x1 : u.y1 - v.y1));
    let i = 0;
    while (i < sorted.length) {
      let current = { ...sorted[i] };
      let j = i + 1;
      while (j < sorted.length) {
        const next = sorted[j];
        if (orient === 'h') {
          if (Math.abs(current.y1 - next.y1) <= 10) {
            const gap = next.x1 - current.x2;
            if (gap >= 18 && gap <= 85) {
              const yMid = (current.y1 + next.y1) / 2;
              bridgedOpenings.push({
                x1: current.x2,
                y1: yMid,
                x2: next.x1,
                y2: yMid,
                widthPx: gap,
                type: current.isExterior || next.isExterior ? 'window' : 'door',
                wallId: current.id,
              });
              current = {
                ...current,
                x2: Math.max(current.x2, next.x2),
                y1: yMid,
                y2: yMid,
                isExterior: current.isExterior || next.isExterior,
                disconnected: false,
              };
              consumedIds.add(next.id);
              j++;
              continue;
            }
          }
        } else {
          if (Math.abs(current.x1 - next.x1) <= 10) {
            const gap = next.y1 - current.y2;
            if (gap >= 18 && gap <= 85) {
              const xMid = (current.x1 + next.x1) / 2;
              bridgedOpenings.push({
                x1: xMid,
                y1: current.y2,
                x2: xMid,
                y2: next.y1,
                widthPx: gap,
                type: current.isExterior || next.isExterior ? 'window' : 'door',
                wallId: current.id,
              });
              current = {
                ...current,
                y2: Math.max(current.y2, next.y2),
                x1: xMid,
                x2: xMid,
                isExterior: current.isExterior || next.isExterior,
                disconnected: false,
              };
              consumedIds.add(next.id);
              j++;
              continue;
            }
          }
        }
        j++;
      }
      if (!consumedIds.has(current.id)) {
        mergedAcrossOpenings.push(current);
      }
      i++;
    }
  };

  bridgeAndMergeOpenings(
    allMerged.filter((s) => s.orientation === 'h'),
    'h'
  );
  bridgeAndMergeOpenings(
    allMerged.filter((s) => s.orientation === 'v'),
    'v'
  );

  // Re-snap corners after merging across openings so all T-junctions & L-corners meet cleanly
  snapOrthogonalIntersections(
    mergedAcrossOpenings.filter((s) => s.orientation === 'h'),
    mergedAcrossOpenings.filter((s) => s.orientation === 'v')
  );
  const cleanMergedWalls = mergedAcrossOpenings.filter(
    (s) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1) >= 12
  );

  // Build outer architectural envelope mask from light-grey railings, curved balcony edges, and borders
  const envelopeMask = dilateDirectional(envelopeBoundaryMask, w, h, 2, 2);

  // Detect thin horizontal/vertical sliding-door & threshold lines (e.g. Balcony <-> Drawing Room)
  // that bridge between two structural walls. Must be thin (clear floor on both sides), not shaded room fills.
  const thresholdDividers: { x1: number; y1: number; x2: number; y2: number }[] = [];
  const nearAnyStructuralWall = (px: number, py: number, tol = 20) =>
    cleanMergedWalls.some((wl) => {
      const dx = wl.x2 - wl.x1;
      const dy = wl.y2 - wl.y1;
      const lSq = dx * dx + dy * dy;
      const t = lSq < 1e-6 ? 0 : Math.max(0, Math.min(1, ((px - wl.x1) * dx + (py - wl.y1) * dy) / lSq));
      return Math.hypot(px - (wl.x1 + t * dx), py - (wl.y1 + t * dy)) <= tol;
    });

  const minThreshRun = Math.max(40, Math.round(Math.min(w, h) * 0.06));
  for (let y = 6; y < h - 6; y += 2) {
    let x = 0;
    while (x < w) {
      if (neutralThinMask[y * w + x] && !structuralMask[y * w + x]) {
        const sx = x;
        while (x < w && (neutralThinMask[y * w + x] || (x + 1 < w && neutralThinMask[y * w + x + 1]))) x++;
        const runLen = x - sx;
        if (runLen >= minThreshRun && nearAnyStructuralWall(sx, y) && nearAnyStructuralWall(x, y)) {
          // Verify it is a thin line (clear on both sides at +/- 5px), not a solid shaded floor fill
          let clearBothSides = 0;
          let samples = 0;
          for (let px = sx + 6; px < x - 6; px += 8) {
            samples++;
            if (!neutralThinMask[(y - 5) * w + px] && !neutralThinMask[(y + 5) * w + px]) {
              clearBothSides++;
            }
          }
          if (samples > 0 && clearBothSides / samples >= 0.6) {
            thresholdDividers.push({ x1: sx, y1: y, x2: x, y2: y });
          }
        }
      }
      x++;
    }
  }
  for (let x = 6; x < w - 6; x += 2) {
    let y = 0;
    while (y < h) {
      if (neutralThinMask[y * w + x] && !structuralMask[y * w + x]) {
        const sy = y;
        while (y < h && (neutralThinMask[y * w + x] || (y + 1 < h && neutralThinMask[(y + 1) * w + x]))) y++;
        const runLen = y - sy;
        if (runLen >= minThreshRun && nearAnyStructuralWall(x, sy) && nearAnyStructuralWall(x, y)) {
          let clearBothSides = 0;
          let samples = 0;
          for (let py = sy + 6; py < y - 6; py += 8) {
            samples++;
            if (!neutralThinMask[py * w + (x - 5)] && !neutralThinMask[py * w + (x + 5)]) {
              clearBothSides++;
            }
          }
          if (samples > 0 && clearBothSides / samples >= 0.6) {
            thresholdDividers.push({ x1: x, y1: sy, x2: x, y2: y });
          }
        }
      }
      y++;
    }
  }

  // Also detect strong floor-finish transitions (e.g., wood-plank Balcony <-> off-white Drawing Room,
  // or shaded Wash Area <-> white exterior) bridging between two structural walls
  for (let y = 8; y < h - 8; y += 3) {
    let x = 0;
    while (x < w) {
      const aIdx = (y - 4) * w + x;
      const bIdx = (y + 4) * w + x;
      const diff =
        Math.abs(preprocessedGray[aIdx] - preprocessedGray[bIdx]) +
        Math.abs(chroma[aIdx] - chroma[bIdx]);
      if (
        diff >= 26 &&
        !structuralMask[y * w + x] &&
        !structuralMask[aIdx] &&
        !structuralMask[bIdx] &&
        preprocessedGray[aIdx] >= 130 &&
        preprocessedGray[bIdx] >= 130
      ) {
        const sx = x;
        while (x < w && !structuralMask[y * w + x]) {
          const a2 = (y - 4) * w + x;
          const b2 = (y + 4) * w + x;
          if (structuralMask[a2] || structuralMask[b2]) break;
          const d2 =
            Math.abs(preprocessedGray[a2] - preprocessedGray[b2]) +
            Math.abs(chroma[a2] - chroma[b2]);
          if (d2 < 22) break;
          x++;
        }
        if (x - sx >= minThreshRun && nearAnyStructuralWall(sx, y) && nearAnyStructuralWall(x, y)) {
          thresholdDividers.push({ x1: sx, y1: y, x2: x, y2: y });
        }
      }
      x++;
    }
  }
  for (let x = 8; x < w - 8; x += 3) {
    let y = 0;
    while (y < h) {
      const aIdx = y * w + (x - 4);
      const bIdx = y * w + (x + 4);
      const diff =
        Math.abs(preprocessedGray[aIdx] - preprocessedGray[bIdx]) +
        Math.abs(chroma[aIdx] - chroma[bIdx]);
      if (
        diff >= 26 &&
        !structuralMask[y * w + x] &&
        !structuralMask[aIdx] &&
        !structuralMask[bIdx] &&
        preprocessedGray[aIdx] >= 130 &&
        preprocessedGray[bIdx] >= 130
      ) {
        const sy = y;
        while (y < h && !structuralMask[y * w + x]) {
          const a2 = y * w + (x - 4);
          const b2 = y * w + (x + 4);
          if (structuralMask[a2] || structuralMask[b2]) break;
          const d2 =
            Math.abs(preprocessedGray[a2] - preprocessedGray[b2]) +
            Math.abs(chroma[a2] - chroma[b2]);
          if (d2 < 22) break;
          y++;
        }
        if (y - sy >= minThreshRun && nearAnyStructuralWall(x, sy) && nearAnyStructuralWall(x, y)) {
          thresholdDividers.push({ x1: x, y1: sy, x2: x, y2: y });
        }
      }
      y++;
    }
  }

  return {
    width: w,
    height: h,
    preprocessedGray,
    thresholdMask,
    cleanWallMask: structuralMask,
    envelopeMask,
    neutralThinMask,
    thresholdDividers,
    rawSegments: rawSegments.map(({ x1, y1, x2, y2 }) => ({ x1, y1, x2, y2 })),
    mergedWalls: cleanMergedWalls,
    bridgedOpenings,
    duplicatesRemoved,
    furnitureFragmentsFiltered,
  };
}

function merge1DSegments(
  segs: { x1: number; y1: number; x2: number; y2: number; thickness: number }[],
  orient: 'h' | 'v',
  lateralTol: number,
  gapTol: number
): ReconstructedSegment[] {
  if (segs.length === 0) return [];
  const sorted = [...segs].sort((a, b) =>
    orient === 'h' ? a.y1 - b.y1 || a.x1 - b.x1 : a.x1 - b.x1 || a.y1 - b.y1
  );

  const groups: typeof segs[] = [];
  for (const s of sorted) {
    const lat = orient === 'h' ? s.y1 : s.x1;
    const lastGroup = groups[groups.length - 1];
    if (lastGroup) {
      const grpLat =
        lastGroup.reduce((acc, g) => acc + (orient === 'h' ? g.y1 : g.x1), 0) / lastGroup.length;
      if (Math.abs(lat - grpLat) <= lateralTol) {
        lastGroup.push(s);
        continue;
      }
    }
    groups.push([s]);
  }

  const result: ReconstructedSegment[] = [];
  let counter = 1;

  for (const grp of groups) {
    const avgLat =
      grp.reduce((acc, g) => acc + (orient === 'h' ? g.y1 : g.x1), 0) / grp.length;
    const avgThick = Math.max(
      4,
      Math.min(12, grp.reduce((acc, g) => acc + g.thickness, 0) / grp.length)
    );

    const intervals = grp
      .map((g) => ({
        a: orient === 'h' ? Math.min(g.x1, g.x2) : Math.min(g.y1, g.y2),
        b: orient === 'h' ? Math.max(g.x1, g.x2) : Math.max(g.y1, g.y2),
      }))
      .sort((u, v) => u.a - v.a);

    const mergedIntervals: { a: number; b: number }[] = [];
    for (const iv of intervals) {
      const prev = mergedIntervals[mergedIntervals.length - 1];
      if (prev && iv.a <= prev.b + gapTol) {
        prev.b = Math.max(prev.b, iv.b);
      } else {
        mergedIntervals.push({ ...iv });
      }
    }

    for (const iv of mergedIntervals) {
      if (iv.b - iv.a < 24) continue;
      result.push({
        id: `wall_${orient}_${counter++}`,
        x1: orient === 'h' ? iv.a : avgLat,
        y1: orient === 'h' ? avgLat : iv.a,
        x2: orient === 'h' ? iv.b : avgLat,
        y2: orient === 'h' ? avgLat : iv.b,
        thickness: avgThick,
        orientation: orient,
        isExterior: false,
        disconnected: false,
      });
    }
  }

  return result;
}

function segmentsNear(a: ReconstructedSegment, b: ReconstructedSegment, tol: number): boolean {
  const ptsA: [number, number][] = [
    [a.x1, a.y1],
    [a.x2, a.y2],
  ];
  for (const [px, py] of ptsA) {
    const dx = b.x2 - b.x1;
    const dy = b.y2 - b.y1;
    const lenSq = dx * dx + dy * dy;
    const t =
      lenSq < 1e-6 ? 0 : Math.max(0, Math.min(1, ((px - b.x1) * dx + (py - b.y1) * dy) / lenSq));
    const dist = Math.hypot(px - (b.x1 + t * dx), py - (b.y1 + t * dy));
    if (dist <= tol) return true;
  }
  return false;
}
