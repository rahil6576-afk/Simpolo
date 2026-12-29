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
  chroma: Uint8Array;
  thresholdMask: Uint8Array;
  cleanWallMask: Uint8Array;
  envelopeMask: Uint8Array;
  neutralThinMask: Uint8Array;
  thresholdDividers: { x1: number; y1: number; x2: number; y2: number }[];
  rawSegments: { x1: number; y1: number; x2: number; y2: number }[];
  mergedWalls: ReconstructedSegment[];
  diagonalWalls: { x1: number; y1: number; x2: number; y2: number; thickness: number }[];
  bridgedOpenings: BridgedOpening[];
  duplicatesRemoved: number;
  furnitureFragmentsFiltered: number;
  medianWallThicknessPx: number;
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

  // Detect dark-blueprint polarity ONLY if the majority of the entire drawing (>68%) is dark
  // and at least 3 of the 4 outer corners are dark (prevents false inversion when a site-plan road touches one border).
  let darkTotal = 0;
  for (let i = 0; i < n; i++) {
    if (preprocessedGray[i] < 110) darkTotal++;
  }
  const corners = [
    preprocessedGray[2 * w + 2],
    preprocessedGray[2 * w + (w - 3)],
    preprocessedGray[(h - 3) * w + 2],
    preprocessedGray[(h - 3) * w + (w - 3)],
  ];
  const darkCorners = corners.filter((c) => c < 110).length;
  if (darkTotal > n * 0.68 && darkCorners >= 3) {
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

      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * (w + 1) + (x1 + 1)] -
        integral[y0 * (w + 1) + (x1 + 1)] -
        integral[(y1 + 1) * (w + 1) + x0] +
        integral[y0 * (w + 1) + x0];
      const localMean = sum / area;

      if (val < 175 || (val < 205 && val < localMean - 8)) {
        neutralThinMask[idx] = 1;
      }

      // Solid dark charcoal/slate-grey architectural walls OR locally dark neutral CAD strokes
      if (val < 116 || (val < localMean - 26 && val < 140)) {
        thresholdMask[idx] = 1;
      }
    }
  }

  // Also capture thick (>=5px solid) medium-slate-grey architectural piers/walls (val < 148, chroma <= 24)
  // without admitting 1-4px furniture/balcony lines of similar luminance.
  const solidGrey = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (preprocessedGray[i] < 148 && chroma[i] <= 24) solidGrey[i] = 1;
  }
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      let all = true;
      for (let dy = -2; dy <= 2 && all; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (!solidGrey[(y + dy) * w + (x + dx)]) {
            all = false;
            break;
          }
        }
      }
      if (all) {
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            thresholdMask[(y + dy) * w + (x + dx)] = 1;
          }
        }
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
    const fillRatio = tail / Math.max(1, bw * bh);
    // Never delete compact solid wall piers/stubs between windows or doors (high fill ratio + >=3px thick)
    const isSolidWallStub = tail >= 28 && Math.min(bw, bh) >= 3 && fillRatio >= 0.52;
    if (!isSolidWallStub && (tail < 16 || (Math.max(bw, bh) < 30 && tail < 180))) {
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
function buildStructuralWallMask(
  cleanMask: Uint8Array,
  w: number,
  h: number,
  preprocessedGray?: Uint8Array
): Uint8Array {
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

  // Preserve 3x3 solid jet-black/charcoal architectural walls (e.g. 3-4px black walls on ~600px plans)
  // while rejecting 1px dimension lines, dashed roof/loft lines, door swing arcs, and thin furniture strokes.
  if (preprocessedGray) {
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        let allDark = true;
        for (let dy = -1; dy <= 1 && allDark; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const idx = (y + dy) * w + (x + dx);
            if (!cleanMask[idx] || preprocessedGray[idx] > 78) {
              allDark = false;
              break;
            }
          }
        }
        if (allDark) {
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              structural[(y + dy) * w + (x + dx)] = 1;
            }
          }
          solidCount++;
        }
      }
    }
  }

  // Preserve long, isolated 1D architectural partition lines (no parallel stair-tread / hatching sibling within 5..16px)
  // so 2-3px commercial partition walls survive 5x5 erosion without turning stair treads or furniture into walls.
  const minLineRun = Math.max(95, Math.round(Math.min(w, h) * 0.16));
  for (let y = 16; y < h - 16; y++) {
    let x = 0;
    while (x < w) {
      if (cleanMask[y * w + x]) {
        const sx = x;
        while (x < w && cleanMask[y * w + x]) x++;
        const runLen = x - sx;
        if (runLen >= minLineRun) {
          const midX = (sx + x) >> 1;
          let hasParallelSibling = false;
          for (let dy = 5; dy <= 16; dy++) {
            if (cleanMask[(y - dy) * w + midX] || cleanMask[(y + dy) * w + midX]) {
              hasParallelSibling = true;
              break;
            }
          }
          if (!hasParallelSibling) {
            for (let xx = sx; xx < x; xx++) {
              structural[(y - 1) * w + xx] = 1;
              structural[y * w + xx] = 1;
              structural[(y + 1) * w + xx] = 1;
            }
          }
        }
      }
      x++;
    }
  }
  for (let x = 16; x < w - 16; x++) {
    let y = 0;
    while (y < h) {
      if (cleanMask[y * w + x]) {
        const sy = y;
        while (y < h && cleanMask[y * w + x]) y++;
        const runLen = y - sy;
        if (runLen >= minLineRun) {
          const midY = (sy + y) >> 1;
          let hasParallelSibling = false;
          for (let dx = 5; dx <= 16; dx++) {
            if (cleanMask[midY * w + (x - dx)] || cleanMask[midY * w + (x + dx)]) {
              hasParallelSibling = true;
              break;
            }
          }
          if (!hasParallelSibling) {
            for (let yy = sy; yy < y; yy++) {
              structural[yy * w + (x - 1)] = 1;
              structural[yy * w + x] = 1;
              structural[yy * w + (x + 1)] = 1;
            }
          }
        }
      }
      y++;
    }
  }

  // Second pass: recover 18..(minLineRun-1)px architectural partitions (lifts, meter rooms, cafe, foyers)
  // that connect to existing structural walls at BOTH endpoints (within 4px) and have no stair-tread siblings.
  const hasStructuralNear = (cx: number, cy: number, rad = 4): boolean => {
    for (let dy = -rad; dy <= rad; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -rad; dx <= rad; dx++) {
        const nx = cx + dx;
        if (nx >= 0 && nx < w && structural[ny * w + nx]) return true;
      }
    }
    return false;
  };
  for (let y = 16; y < h - 16; y++) {
    let x = 0;
    while (x < w) {
      if (cleanMask[y * w + x]) {
        const sx = x;
        while (x < w && cleanMask[y * w + x]) x++;
        const runLen = x - sx;
        if (runLen >= 18 && runLen < minLineRun) {
          const midX = (sx + x) >> 1;
          let hasParallelSibling = false;
          for (let dy = 5; dy <= 16; dy++) {
            if (cleanMask[(y - dy) * w + midX] || cleanMask[(y + dy) * w + midX]) {
              hasParallelSibling = true;
              break;
            }
          }
          if (!hasParallelSibling && hasStructuralNear(sx, y) && hasStructuralNear(x - 1, y)) {
            for (let xx = sx; xx < x; xx++) {
              structural[(y - 1) * w + xx] = 1;
              structural[y * w + xx] = 1;
              structural[(y + 1) * w + xx] = 1;
            }
          }
        }
      }
      x++;
    }
  }
  for (let x = 16; x < w - 16; x++) {
    let y = 0;
    while (y < h) {
      if (cleanMask[y * w + x]) {
        const sy = y;
        while (y < h && cleanMask[y * w + x]) y++;
        const runLen = y - sy;
        if (runLen >= 18 && runLen < minLineRun) {
          const midY = (sy + y) >> 1;
          let hasParallelSibling = false;
          for (let dx = 5; dx <= 16; dx++) {
            if (cleanMask[midY * w + (x - dx)] || cleanMask[midY * w + (x + dx)]) {
              hasParallelSibling = true;
              break;
            }
          }
          if (!hasParallelSibling && hasStructuralNear(x, sy) && hasStructuralNear(x, y - 1)) {
            for (let yy = sy; yy < y; yy++) {
              structural[yy * w + (x - 1)] = 1;
              structural[yy * w + x] = 1;
              structural[yy * w + (x + 1)] = 1;
            }
          }
        }
      }
      y++;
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
  h: number,
  options?: {
    furnitureBoxes?: { bbox: [number, number, number, number]; rawClass?: string }[];
  }
): WallReconstructionResult {
  const { preprocessedGray, chroma, thresholdMask, cleanWallMask, envelopeBoundaryMask, neutralThinMask } = preprocessFloorPlan(rgba, w, h);

  const structuralMask = buildStructuralWallMask(cleanWallMask, w, h, preprocessedGray);

  // Suppress interior bed/sofa/table pixels from structuralMask (inset 5px so adjacent walls remain intact)
  if (options?.furnitureBoxes && options.furnitureBoxes.length > 0) {
    for (const fb of options.furnitureBoxes) {
      const [bx0, by0, bx1, by1] = fb.bbox;
      const x0 = Math.max(0, Math.round(bx0) + 5);
      const y0 = Math.max(0, Math.round(by0) + 5);
      const x1 = Math.min(w - 1, Math.round(bx1) - 5);
      const y1 = Math.min(h - 1, Math.round(by1) - 5);
      if (x1 <= x0 || y1 <= y0) continue;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          structuralMask[y * w + x] = 0;
        }
      }
    }
  }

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
            for (let dy = 1; dy <= 48 && y + dy < h; dy++) {
              if (closedH[(y + dy) * w + sx]) {
                t++;
                usedH[(y + dy) * w + sx] = 1;
              } else break;
            }
            thickSum += t;
            samples++;
          }
          const avgThick = samples > 0 ? thickSum / samples : 4;
          if (avgThick >= 3 && avgThick <= 22) {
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
            for (let dx = 1; dx <= 48 && x + dx < w; dx++) {
              if (closedV[sy * w + (x + dx)]) {
                t++;
                usedV[sy * w + (x + dx)] = 1;
              } else break;
            }
            thickSum += t;
            samples++;
          }
          const avgThick = samples > 0 ? thickSum / samples : 4;
          if (avgThick >= 3 && avgThick <= 22) {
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
    // Measure median luminance along the segment: never discard solid jet-black/charcoal walls
    // even if they are short window piers or unconnected stubs.
    let solidDarkHits = 0;
    const lumSamples = Math.max(4, Math.round(len / 4));
    for (let s = 0; s <= lumSamples; s++) {
      const t = s / lumSamples;
      const sx = Math.max(0, Math.min(w - 1, Math.round(a.x1 + (a.x2 - a.x1) * t)));
      const sy = Math.max(0, Math.min(h - 1, Math.round(a.y1 + (a.y2 - a.y1) * t)));
      if (preprocessedGray[sy * w + sx] < 78) solidDarkHits++;
    }
    const isSolidDarkWall = solidDarkHits / (lumSamples + 1) >= 0.6 && a.thickness >= 2.8;

    if (!connected && !a.isExterior && !isSolidDarkWall && len < 220 && a.thickness < 10) {
      // Check if an unanchored interior bar sits next to thin furniture/cushion lines in neutralThinMask
      let adjacentThinHits = 0;
      const samples = Math.max(6, Math.round(len / 4));
      for (let s = 1; s < samples; s++) {
        const t = s / samples;
        const sx = Math.round(a.x1 + (a.x2 - a.x1) * t);
        const sy = Math.round(a.y1 + (a.y2 - a.y1) * t);
        for (const off of [-12, -8, 8, 12]) {
          const px = a.orientation === 'h' ? sx : sx + off;
          const py = a.orientation === 'h' ? sy + off : sy;
          if (px >= 0 && px < w && py >= 0 && py < h && neutralThinMask[py * w + px]) {
            adjacentThinHits++;
            break;
          }
        }
      }
      const isParallelToWall = combined.some((other, j) => {
        if (i === j || other.orientation !== a.orientation) return false;
        const otherLen = Math.hypot(other.x2 - other.x1, other.y2 - other.y1);
        if (otherLen < len * 0.8) return false;
        if (a.orientation === 'h') {
          const overlap = Math.min(a.x2, other.x2) - Math.max(a.x1, other.x1);
          return overlap >= len * 0.45 && Math.abs(a.y1 - other.y1) <= 64;
        }
        const overlap = Math.min(a.y2, other.y2) - Math.max(a.y1, other.y1);
        return overlap >= len * 0.45 && Math.abs(a.x1 - other.x1) <= 64;
      });
      if (len < 130 || isParallelToWall || adjacentThinHits >= Math.max(3, Math.floor(samples * 0.25))) {
        furnitureFragmentsFiltered++;
        continue;
      }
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

  const hasThinFeatureInGap = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    orient: 'h' | 'v'
  ): boolean => {
    const steps = Math.max(8, Math.round(Math.hypot(x2 - x1, y2 - y1)));
    let hits = 0;
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const gx = Math.round(x1 + (x2 - x1) * t);
      const gy = Math.round(y1 + (y2 - y1) * t);
      let found = false;
      for (let d = -6; d <= 6 && !found; d++) {
        const px = orient === 'h' ? gx : gx + d;
        const py = orient === 'h' ? gy + d : gy;
        if (px >= 0 && px < w && py >= 0 && py < h && neutralThinMask[py * w + px]) {
          found = true;
        }
      }
      if (found) hits++;
    }
    return hits / Math.max(1, steps - 1) >= 0.35;
  };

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
            const isExtPair = current.isExterior || next.isExterior;
            const maxGap = isExtPair ? 220 : 85;
            if (gap >= 18 && gap <= maxGap) {
              const yMid = (current.y1 + next.y1) / 2;
              const hasFeature = hasThinFeatureInGap(current.x2, yMid, next.x1, yMid, 'h');
              // Do not merge interior half-walls/piers across large open bays (>75px with no thin door/window line)
              if (!isExtPair && gap > 75 && !hasFeature) {
                j++;
                continue;
              }
              // Only bridge wide exterior spans (>85px) when a thin glass/curtain-wall line is present
              if (isExtPair && gap > 85 && !hasFeature) {
                j++;
                continue;
              }
              bridgedOpenings.push({
                x1: current.x2,
                y1: yMid,
                x2: next.x1,
                y2: yMid,
                widthPx: gap,
                type: isExtPair ? 'window' : 'door',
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
            const isExtPair = current.isExterior || next.isExterior;
            const maxGap = isExtPair ? 220 : 85;
            if (gap >= 18 && gap <= maxGap) {
              const xMid = (current.x1 + next.x1) / 2;
              const hasFeature = hasThinFeatureInGap(xMid, current.y2, xMid, next.y1, 'v');
              if (!isExtPair && gap > 75 && !hasFeature) {
                j++;
                continue;
              }
              if (isExtPair && gap > 85 && !hasFeature) {
                j++;
                continue;
              }
              bridgedOpenings.push({
                x1: xMid,
                y1: current.y2,
                x2: xMid,
                y2: next.y1,
                widthPx: gap,
                type: isExtPair ? 'window' : 'door',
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
  const cleanMergedWalls = mergedAcrossOpenings.filter((s) => {
    const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    if (len < 12) return false;
    if (!s.isExterior && s.disconnected && len < 220 && s.thickness < 10) {
      const parallelToAnother = mergedAcrossOpenings.some((other) => {
        if (other.id === s.id || other.orientation !== s.orientation) return false;
        const otherLen = Math.hypot(other.x2 - other.x1, other.y2 - other.y1);
        if (otherLen < len * 0.8) return false;
        if (s.orientation === 'h') {
          const overlap = Math.min(s.x2, other.x2) - Math.max(s.x1, other.x1);
          return overlap >= len * 0.45 && Math.abs(s.y1 - other.y1) <= 64;
        }
        const overlap = Math.min(s.y2, other.y2) - Math.max(s.y1, other.y1);
        return overlap >= len * 0.45 && Math.abs(s.x1 - other.x1) <= 64;
      });
      if (len < 130 || parallelToAnother) {
        furnitureFragmentsFiltered++;
        return false;
      }
    }
    return true;
  });

  // Detect in-wall window glazing bands (lighter luminance + parallel thin lines inside continuous walls)
  for (const seg of cleanMergedWalls) {
    const segLen = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1);
    if (segLen < 48) continue;
    const isH = seg.orientation === 'h';
    const steps = Math.floor(segLen / 2);
    let runStart = -1;

    const flushWindowRun = (endStep: number) => {
      if (runStart < 0) return;
      const runPx = (endStep - runStart) * 2;
      if (runPx >= 24 && runPx <= 115) {
        const t0 = (runStart * 2) / segLen;
        const t1 = (endStep * 2) / segLen;
        const wx1 = seg.x1 + (seg.x2 - seg.x1) * t0;
        const wy1 = seg.y1 + (seg.y2 - seg.y1) * t0;
        const wx2 = seg.x1 + (seg.x2 - seg.x1) * t1;
        const wy2 = seg.y1 + (seg.y2 - seg.y1) * t1;
        const mcx = (wx1 + wx2) * 0.5;
        const mcy = (wy1 + wy2) * 0.5;
        const dup = bridgedOpenings.some(
          (bo) => Math.hypot((bo.x1 + bo.x2) * 0.5 - mcx, (bo.y1 + bo.y2) * 0.5 - mcy) <= 22
        );
        if (!dup) {
          bridgedOpenings.push({
            x1: wx1,
            y1: wy1,
            x2: wx2,
            y2: wy2,
            widthPx: runPx,
            type: 'window',
            wallId: seg.id,
          });
        }
      }
      runStart = -1;
    };

    for (let s = 2; s < steps - 2; s++) {
      const t = (s * 2) / segLen;
      const cx = Math.round(seg.x1 + (seg.x2 - seg.x1) * t);
      const cy = Math.round(seg.y1 + (seg.y2 - seg.y1) * t);
      let lumSum = 0;
      let lumCnt = 0;
      let thinHits = 0;
      for (let d = -4; d <= 4; d++) {
        const px = isH ? cx : cx + d;
        const py = isH ? cy + d : cy;
        if (px >= 0 && px < w && py >= 0 && py < h) {
          const idx = py * w + px;
          lumSum += preprocessedGray[idx];
          lumCnt++;
          if (neutralThinMask[idx]) thinHits++;
        }
      }
      const meanLum = lumCnt > 0 ? lumSum / lumCnt : 0;
      const isGlazingSlice = meanLum >= 145 && thinHits >= 2;
      if (isGlazingSlice) {
        if (runStart < 0) runStart = s;
      } else {
        flushWindowRun(s);
      }
    }
    flushWindowRun(steps - 2);
  }

  // Build outer architectural envelope mask from light-grey railings, curved balcony edges, and borders
  const envelopeMask = dilateDirectional(envelopeBoundaryMask, w, h, 2, 2);

  // Detect thin horizontal/vertical sliding-door & threshold lines (e.g. Balcony <-> Drawing Room)
  // that bridge between two structural walls. Must be thin (clear floor on both sides), not shaded room fills.
  const thresholdDividers: { x1: number; y1: number; x2: number; y2: number }[] = [];
  const snapToNearestWall = (px: number, py: number, tol = 28): [number, number] | null => {
    let bestDist = tol;
    let bestPt: [number, number] | null = null;
    for (const wl of cleanMergedWalls) {
      const dx = wl.x2 - wl.x1;
      const dy = wl.y2 - wl.y1;
      const lSq = dx * dx + dy * dy;
      const t = lSq < 1e-6 ? 0 : Math.max(0, Math.min(1, ((px - wl.x1) * dx + (py - wl.y1) * dy) / lSq));
      const nx = wl.x1 + t * dx;
      const ny = wl.y1 + t * dy;
      const d = Math.hypot(px - nx, py - ny);
      if (d <= bestDist) {
        bestDist = d;
        bestPt = [nx, ny];
      }
    }
    return bestPt;
  };
  const nearAnyStructuralWall = (px: number, py: number, tol = 22) => snapToNearestWall(px, py, tol) !== null;

  const minThreshRun = Math.max(40, Math.round(Math.min(w, h) * 0.06));
  for (let y = 6; y < h - 6; y += 2) {
    let x = 0;
    while (x < w) {
      if (neutralThinMask[y * w + x] && !structuralMask[y * w + x]) {
        const sx = x;
        while (x < w && (neutralThinMask[y * w + x] || (x + 1 < w && neutralThinMask[y * w + x + 1]))) x++;
        const runLen = x - sx;
        const pStart = runLen >= minThreshRun ? snapToNearestWall(sx, y) : null;
        const pEnd = runLen >= minThreshRun ? snapToNearestWall(x, y) : null;
        if (pStart && pEnd) {
          // Verify it is a thin line (clear on both sides at +/- 5px), not a solid shaded floor fill
          let clearBothSides = 0;
          let samples = 0;
          for (let px = sx + 6; px < x - 6; px += 8) {
            samples++;
            if (preprocessedGray[(y - 5) * w + px] >= 145 && preprocessedGray[(y + 5) * w + px] >= 145) {
              clearBothSides++;
            }
          }
          if (samples > 0 && clearBothSides / samples >= 0.6) {
            thresholdDividers.push({ x1: pStart[0], y1: y, x2: pEnd[0], y2: y });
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
        const pStart = runLen >= minThreshRun ? snapToNearestWall(x, sy) : null;
        const pEnd = runLen >= minThreshRun ? snapToNearestWall(x, y) : null;
        if (pStart && pEnd) {
          let clearBothSides = 0;
          let samples = 0;
          for (let py = sy + 6; py < y - 6; py += 8) {
            samples++;
            if (preprocessedGray[py * w + (x - 5)] >= 145 && preprocessedGray[py * w + (x + 5)] >= 145) {
              clearBothSides++;
            }
          }
          if (samples > 0 && clearBothSides / samples >= 0.6) {
            thresholdDividers.push({ x1: x, y1: pStart[1], x2: x, y2: pEnd[1] });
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
        let gapMiss = 0;
        while (x < w && !structuralMask[y * w + x]) {
          const a2 = (y - 4) * w + x;
          const b2 = (y + 4) * w + x;
          if (structuralMask[a2] || structuralMask[b2]) break;
          const d2 =
            Math.abs(preprocessedGray[a2] - preprocessedGray[b2]) +
            Math.abs(chroma[a2] - chroma[b2]);
          if (d2 < 22) {
            gapMiss++;
            if (gapMiss > 6) break;
          } else {
            gapMiss = 0;
          }
          x++;
        }
        const ex = x - gapMiss;
        const pStart = ex - sx >= minThreshRun ? snapToNearestWall(sx, y) : null;
        const pEnd = ex - sx >= minThreshRun ? snapToNearestWall(ex, y) : null;
        if (pStart && pEnd) {
          thresholdDividers.push({ x1: pStart[0], y1: y, x2: pEnd[0], y2: y });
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

  // Extract residual non-H/V diagonal walls (triangles, chamfers, angled bays) from structuralMask
  const residualMask = new Uint8Array(structuralMask);
  for (const s of cleanMergedWalls) {
    const pad = Math.max(6, Math.ceil(s.thickness * 0.7) + 4);
    const rx0 = Math.max(0, Math.floor(Math.min(s.x1, s.x2)) - pad);
    const rx1 = Math.min(w - 1, Math.ceil(Math.max(s.x1, s.x2)) + pad);
    const ry0 = Math.max(0, Math.floor(Math.min(s.y1, s.y2)) - pad);
    const ry1 = Math.min(h - 1, Math.ceil(Math.max(s.y1, s.y2)) + pad);
    for (let y = ry0; y <= ry1; y++) {
      for (let x = rx0; x <= rx1; x++) {
        residualMask[y * w + x] = 0;
      }
    }
  }

  const diagonalWalls: { x1: number; y1: number; x2: number; y2: number; thickness: number }[] = [];
  const resVisited = new Uint8Array(w * h);
  const resQueue = new Int32Array(w * h);
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const startIdx = y * w + x;
      if (!residualMask[startIdx] || resVisited[startIdx]) continue;
      let qHead = 0;
      let qTail = 0;
      resQueue[qTail++] = startIdx;
      resVisited[startIdx] = 1;
      const ptsX: number[] = [];
      const ptsY: number[] = [];
      let sumX = 0;
      let sumY = 0;
      while (qHead < qTail) {
        const curr = resQueue[qHead++];
        const cx = curr % w;
        const cy = (curr - cx) / w;
        ptsX.push(cx);
        ptsY.push(cy);
        sumX += cx;
        sumY += cy;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
              const nb = ny * w + nx;
              if (residualMask[nb] && !resVisited[nb]) {
                resVisited[nb] = 1;
                resQueue[qTail++] = nb;
              }
            }
          }
        }
      }
      if (ptsX.length < 40) continue;
      const meanX = sumX / ptsX.length;
      const meanY = sumY / ptsY.length;
      let sxx = 0, syy = 0, sxy = 0;
      for (let i = 0; i < ptsX.length; i++) {
        const dx = ptsX[i] - meanX;
        const dy = ptsY[i] - meanY;
        sxx += dx * dx;
        syy += dy * dy;
        sxy += dx * dy;
      }
      const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      const deg = (Math.abs(angle) * 180) / Math.PI;
      const degMod = deg > 90 ? 180 - deg : deg;
      // Only keep genuinely diagonal lines (12 deg .. 78 deg)
      if (degMod < 12 || degMod > 78) continue;

      let minT = Infinity, maxT = -Infinity, maxPerp = 0;
      for (let i = 0; i < ptsX.length; i++) {
        const dx = ptsX[i] - meanX;
        const dy = ptsY[i] - meanY;
        const proj = dx * ux + dy * uy;
        const perp = Math.abs(-dx * uy + dy * ux);
        if (proj < minT) minT = proj;
        if (proj > maxT) maxT = proj;
        if (perp > maxPerp) maxPerp = perp;
      }
      const diagLen = maxT - minT;
      if (diagLen >= 20 && maxPerp <= 7) {
        let x1 = meanX + ux * minT;
        let y1 = meanY + uy * minT;
        let x2 = meanX + ux * maxT;
        let y2 = meanY + uy * maxT;
        // Require >= 65% continuous structural pixel support along the diagonal (rejects text/furniture)
        const dSteps = Math.max(10, Math.round(diagLen / 2));
        let dHits = 0;
        for (let s = 0; s <= dSteps; s++) {
          const t = s / dSteps;
          const sx = Math.min(w - 1, Math.max(0, Math.round(x1 + (x2 - x1) * t)));
          const sy = Math.min(h - 1, Math.max(0, Math.round(y1 + (y2 - y1) * t)));
          let found = false;
          for (let oy = -2; oy <= 2 && !found; oy++) {
            for (let ox = -2; ox <= 2 && !found; ox++) {
              const px = sx + ox;
              const py = sy + oy;
              if (px >= 0 && px < w && py >= 0 && py < h && structuralMask[py * w + px]) found = true;
            }
          }
          if (found) dHits++;
        }
        if (dHits / (dSteps + 1) < 0.65) continue;
        // Snap endpoints within 12px to H/V walls so triangles close cleanly
        const snapPt = (px: number, py: number): [number, number] => {
          let bx = px, by = py, bestD = 12;
          for (const s of cleanMergedWalls) {
            const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
            const lSq = dx * dx + dy * dy || 1;
            const t = Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / lSq));
            const cx = s.x1 + dx * t, cy = s.y1 + dy * t;
            const d = Math.hypot(px - cx, py - cy);
            if (d < bestD) { bestD = d; bx = cx; by = cy; }
          }
          return [Math.round(bx), Math.round(by)];
        };
        [x1, y1] = snapPt(x1, y1);
        [x2, y2] = snapPt(x2, y2);
        const thick = Math.max(3, Math.min(10, Math.round(ptsX.length / Math.max(1, diagLen))));
        diagonalWalls.push({ x1, y1, x2, y2, thickness: thick });
      }
    }
  }

  const thicknessList = cleanMergedWalls.map((s) => s.thickness).sort((a, b) => a - b);
  const medianWallThicknessPx =
    thicknessList.length > 0 ? thicknessList[Math.floor(thicknessList.length / 2)] : 6;

  return {
    width: w,
    height: h,
    preprocessedGray,
    chroma,
    thresholdMask,
    cleanWallMask: structuralMask,
    envelopeMask,
    neutralThinMask,
    thresholdDividers,
    rawSegments: rawSegments.map(({ x1, y1, x2, y2 }) => ({ x1, y1, x2, y2 })),
    mergedWalls: cleanMergedWalls,
    diagonalWalls,
    bridgedOpenings,
    duplicatesRemoved,
    furnitureFragmentsFiltered,
    medianWallThicknessPx,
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

export interface DetectedColumnPx {
  centerX: number;
  centerY: number;
  widthPx: number;
  heightPx: number;
  confidence: number;
}

/**
 * Detects compact square/rectangular structural pillars (columns) in the binary wall mask
 * that are too short to be full wall runs (8..28px per side, high fill density >= 0.65).
 */
export function detectStructuralColumns(
  wallMask: Uint8Array,
  w: number,
  h: number
): DetectedColumnPx[] {
  const visited = new Uint8Array(w * h);
  const columns: DetectedColumnPx[] = [];
  const queue = new Int32Array(w * h);

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const start = y * w + x;
      if (!wallMask[start] || visited[start]) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      visited[start] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let count = 0;

      while (head < tail) {
        const idx = queue[head++];
        const cx = idx % w;
        const cy = (idx / w) | 0;
        count++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        if (count > 900) continue; // Large wall run, not a standalone column

        const neighbors = [idx - 1, idx + 1, idx - w, idx + w];
        for (const nIdx of neighbors) {
          if (nIdx >= 0 && nIdx < w * h && wallMask[nIdx] && !visited[nIdx]) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
      const fill = count / (bw * bh);

      if (bw >= 8 && bw <= 28 && bh >= 8 && bh <= 28 && aspect <= 1.8 && fill >= 0.65) {
        columns.push({
          centerX: (minX + maxX) / 2,
          centerY: (minY + maxY) / 2,
          widthPx: bw,
          heightPx: bh,
          confidence: Number(Math.min(0.95, 0.6 + fill * 0.35).toFixed(2)),
        });
      }
    }
  }

  return columns;
}
