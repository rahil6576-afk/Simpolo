import type { Point2D, StaircaseData } from '../../types';
import type { ParsedRoomLabel } from './ocrService';

interface ThinRun {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  pos: number;
  len: number;
}

/**
 * Detects staircase tread clusters (5+ parallel evenly-spaced thin lines)
 * and OCR STAIR/UP/DN markers, returning genuine multi-step StaircaseData.
 */
export function detectStaircases(options: {
  neutralThinMask: Uint8Array;
  structuralMask: Uint8Array;
  preprocessedGray?: Uint8Array;
  w: number;
  h: number;
  pixelsPerMeter: number;
  ceilingHeight: number;
  floors?: number;
  roomLabels: ParsedRoomLabel[];
}): StaircaseData[] {
  const {
    neutralThinMask,
    structuralMask,
    preprocessedGray,
    w,
    h,
    pixelsPerMeter,
    ceilingHeight,
    floors = 1,
    roomLabels,
  } = options;
  const staircases: StaircaseData[] = [];

  const hasStairOcr = roomLabels.some((l) => /STAIR|STAIRCASE/i.test(l.label));
  const maxTreadLum = 165;

  const minLen = Math.max(16, Math.round(0.65 * pixelsPerMeter));
  const maxLen = Math.round(1.9 * pixelsPerMeter);

  // Collect horizontal thin non-structural runs (potential stair treads)
  const hRuns: ThinRun[] = [];
  for (let y = 4; y < h - 4; y += 2) {
    let x = 0;
    while (x < w) {
      const isDarkEnough = !preprocessedGray || preprocessedGray[y * w + x] <= maxTreadLum;
      if (neutralThinMask[y * w + x] && !structuralMask[y * w + x] && isDarkEnough) {
        const sx = x;
        while (x < w && neutralThinMask[y * w + x] && !structuralMask[y * w + x]) x++;
        const len = x - sx;
        if (len >= minLen && len <= maxLen) {
          hRuns.push({ x1: sx, y1: y, x2: x, y2: y, pos: y, len });
        }
      }
      x++;
    }
  }

  // Group horizontally aligned runs with consistent tread spacing (5..20px)
  const used = new Uint8Array(hRuns.length);
  for (let i = 0; i < hRuns.length; i++) {
    if (used[i]) continue;
    const base = hRuns[i];
    const cluster: ThinRun[] = [base];
    used[i] = 1;

    for (let j = i + 1; j < hRuns.length; j++) {
      if (used[j]) continue;
      const cand = hRuns[j];
      const last = cluster[cluster.length - 1];
      const gapY = cand.pos - last.pos;
      if (gapY < 4 || gapY > 22) continue;
      const overlapX = Math.min(last.x2, cand.x2) - Math.max(last.x1, cand.x1);
      if (overlapX >= Math.min(last.len, cand.len) * 0.7 && Math.abs(last.len - cand.len) <= 12) {
        cluster.push(cand);
        used[j] = 1;
      }
    }

    if (cluster.length >= 5 && cluster.length <= 22) {
      // Check spacing regularity and strict length uniformity (rejects broken floor grain)
      const gaps: number[] = [];
      for (let k = 1; k < cluster.length; k++) {
        gaps.push(cluster[k].pos - cluster[k - 1].pos);
      }
      const meanGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      const variance = gaps.reduce((a, g) => a + (g - meanGap) ** 2, 0) / gaps.length;
      const lenSpread = Math.max(...cluster.map((c) => c.len)) - Math.min(...cluster.map((c) => c.len));
      const minClusterCount = floors > 1 || hasStairOcr ? 5 : 6;
      const maxStdDev = floors > 1 || hasStairOcr ? 2.5 : 1.6;
      const maxLenSpread = floors > 1 || hasStairOcr ? 6 : 4;
      if (cluster.length >= minClusterCount && Math.sqrt(variance) <= maxStdDev && lenSpread <= maxLenSpread) {
        const minX = Math.min(...cluster.map((c) => c.x1)) / pixelsPerMeter;
        const maxX = Math.max(...cluster.map((c) => c.x2)) / pixelsPerMeter;
        const minY = cluster[0].y1 / pixelsPerMeter;
        const maxY = cluster[cluster.length - 1].y1 / pixelsPerMeter;
        const widthM = Number((maxX - minX).toFixed(2));
        const lengthM = Number(Math.max(1.2, maxY - minY).toFixed(2));
        const stepCount = cluster.length + 1;
        const polygon: Point2D[] = [
          [Number(minX.toFixed(2)), Number(minY.toFixed(2))],
          [Number(maxX.toFixed(2)), Number(minY.toFixed(2))],
          [Number(maxX.toFixed(2)), Number(maxY.toFixed(2))],
          [Number(minX.toFixed(2)), Number(maxY.toFixed(2))],
        ];

        staircases.push({
          id: `stair_${staircases.length + 1}`,
          configuration: 'straight',
          polygon,
          width: widthM,
          length: lengthM,
          stepCount,
          treadDepth: Number((lengthM / stepCount).toFixed(3)),
          riserHeight: Number((ceilingHeight / stepCount).toFixed(3)),
          totalRise: ceilingHeight,
          directionDeg: 90,
          hasLanding: false,
          confidence: 0.84,
          source: 'auto',
          uncertain: true,
        });
      }
    }
  }

  // OCR fallback if a STAIR label exists with no detected tread cluster
  for (const lbl of roomLabels) {
    if (lbl.centerX < 0) continue;
    if (!/STAIR/i.test(lbl.label)) continue;
    const cxM = lbl.centerX / pixelsPerMeter;
    const czM = lbl.centerY / pixelsPerMeter;
    const already = staircases.some(
      (st) =>
        cxM >= st.polygon[0][0] - 0.5 &&
        cxM <= st.polygon[1][0] + 0.5 &&
        czM >= st.polygon[0][1] - 0.5 &&
        czM <= st.polygon[2][1] + 0.5
    );
    if (!already) {
      const stepCount = 14;
      const wM = 1.1;
      const lM = 3.2;
      staircases.push({
        id: `stair_${staircases.length + 1}`,
        configuration: 'straight',
        polygon: [
          [Number((cxM - wM / 2).toFixed(2)), Number((czM - lM / 2).toFixed(2))],
          [Number((cxM + wM / 2).toFixed(2)), Number((czM - lM / 2).toFixed(2))],
          [Number((cxM + wM / 2).toFixed(2)), Number((czM + lM / 2).toFixed(2))],
          [Number((cxM - wM / 2).toFixed(2)), Number((czM + lM / 2).toFixed(2))],
        ],
        width: wM,
        length: lM,
        stepCount,
        treadDepth: Number((lM / stepCount).toFixed(3)),
        riserHeight: Number((ceilingHeight / stepCount).toFixed(3)),
        totalRise: ceilingHeight,
        directionDeg: 90,
        hasLanding: false,
        confidence: 0.65,
        source: 'auto',
        uncertain: true,
      });
    }
  }

  return staircases;
}
