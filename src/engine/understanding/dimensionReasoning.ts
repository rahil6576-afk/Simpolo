import type { ParsedDimension, ScaleIndicator } from '../cv/ocrService.ts';

export interface DimensionScaleCandidate {
  roomId: string;
  widthPx: number;
  lengthPx: number;
  matchedDim?: ParsedDimension;
  isMultiZone?: boolean;
}

export interface ScaleReasoningResult {
  pixelsPerMeter: number;
  scaleSource: string;
  scaleConfidence: number;
  inlierRoomCount: number;
  outlierRoomIds: string[];
  detectedScaleIndicators: ScaleIndicator[];
}

export interface RoomDimensionConsistency {
  consistent: boolean;
  discrepancyMessage?: string;
  discrepancyRatio: number;
}

function median(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Computes a robust drawing scale (`pixelsPerMeter`) from:
 * 1. Explicit user calibration line (highest priority),
 * 2. Aspect-ratio-filtered + MAD-outlier-rejected OCR room dimensions,
 * 3. Fallback building-span estimate.
 */
export function reasonDimensionsAndScale(options: {
  rooms: DimensionScaleCandidate[];
  scaleIndicators?: ScaleIndicator[];
  calibrationLinePx?: { start: [number, number]; end: [number, number] } | null;
  knownWallMeters?: number;
  scaleFactor?: number;
  fallbackPixelsPerMeter: number;
  fallbackSource: string;
}): ScaleReasoningResult {
  const {
    rooms,
    scaleIndicators = [],
    calibrationLinePx,
    knownWallMeters = 0,
    scaleFactor = 1,
    fallbackPixelsPerMeter,
    fallbackSource,
  } = options;

  if (calibrationLinePx && knownWallMeters > 0.1) {
    const dx = (calibrationLinePx.end[0] - calibrationLinePx.start[0]) * scaleFactor;
    const dy = (calibrationLinePx.end[1] - calibrationLinePx.start[1]) * scaleFactor;
    const pxLen = Math.hypot(dx, dy);
    if (pxLen > 8) {
      return {
        pixelsPerMeter: pxLen / knownWallMeters,
        scaleSource: `Calibrated from user wall line (${knownWallMeters} m)`,
        scaleConfidence: 0.99,
        inlierRoomCount: 0,
        outlierRoomIds: [],
        detectedScaleIndicators: scaleIndicators,
      };
    }
  }

  interface Sample {
    roomId: string;
    ppm: number;
  }

  const samples: Sample[] = [];
  for (const r of rooms) {
    if (!r.matchedDim || r.isMultiZone) continue;
    const ocrMax = Math.max(r.matchedDim.widthM, r.matchedDim.lengthM);
    const ocrMin = Math.min(r.matchedDim.widthM, r.matchedDim.lengthM);
    const pxMax = Math.max(r.widthPx, r.lengthPx);
    const pxMin = Math.min(r.widthPx, r.lengthPx);
    if (ocrMax <= 0.8 || ocrMin <= 0.8 || pxMax <= 10 || pxMin <= 10) continue;

    // Aspect-ratio sanity check: reject mismatched sub-room OCR tags before scale estimation
    const ocrAspect = ocrMax / ocrMin;
    const pxAspect = pxMax / pxMin;
    const aspectErr = Math.abs(ocrAspect - pxAspect) / Math.max(ocrAspect, pxAspect);
    if (aspectErr > 0.45) continue;

    samples.push({ roomId: r.roomId, ppm: pxMax / ocrMax });
    samples.push({ roomId: r.roomId, ppm: pxMin / ocrMin });
  }

  if (samples.length === 0) {
    return {
      pixelsPerMeter: fallbackPixelsPerMeter,
      scaleSource: fallbackSource,
      scaleConfidence: 0.45,
      inlierRoomCount: 0,
      outlierRoomIds: [],
      detectedScaleIndicators: scaleIndicators,
    };
  }

  const sortedAll = [...samples].map((s) => s.ppm).sort((a, b) => a - b);
  const med = median(sortedAll);

  // Median Absolute Deviation (MAD) outlier filtering when >= 4 samples exist
  const deviations = sortedAll.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
  const mad = median(deviations);
  const tolerance = Math.max(med * 0.22, mad * 2.5);

  const inliers =
    samples.length >= 4
      ? samples.filter((s) => Math.abs(s.ppm - med) <= tolerance)
      : samples;
  const active = inliers.length > 0 ? inliers : samples;

  const outlierRoomIds = Array.from(
    new Set(samples.filter((s) => !active.includes(s)).map((s) => s.roomId))
  );

  const activeSorted = active.map((s) => s.ppm).sort((a, b) => a - b);
  const finalPpm = median(activeSorted);
  const inlierRoomCount = new Set(active.map((s) => s.roomId)).size;
  const scaleConfidence = Number(
    Math.min(0.96, 0.65 + Math.min(4, inlierRoomCount) * 0.075).toFixed(2)
  );

  const scaleHint =
    scaleIndicators.length > 0 ? ` [${scaleIndicators[0].rawText}]` : '';

  return {
    pixelsPerMeter: finalPpm,
    scaleSource: `Auto-calibrated from ${inlierRoomCount} OCR room dimension(s)${scaleHint}`,
    scaleConfidence,
    inlierRoomCount,
    outlierRoomIds,
    detectedScaleIndicators: scaleIndicators,
  };
}

/**
 * Validates whether a reconstructed room polygon matches its OCR dimension label.
 * Never distorts polygon geometry; only reports discrepancies for user review.
 */
export function validateRoomDimensionConsistency(
  calcWidthM: number,
  calcLengthM: number,
  ocrDim: { widthM: number; lengthM: number; rawText: string } | undefined,
  isMultiZone = false
): RoomDimensionConsistency {
  if (!ocrDim) {
    return { consistent: true, discrepancyRatio: 0 };
  }

  const calcSorted = [calcWidthM, calcLengthM].sort((a, b) => a - b);
  const ocrSorted = [ocrDim.widthM, ocrDim.lengthM].sort((a, b) => a - b);

  // In multi-zone open-plan spaces, a single sub-zone's OCR dimension is expected
  // to be smaller than or equal to the combined open-plan bounding box.
  if (isMultiZone) {
    const fitsInside =
      ocrSorted[0] <= calcSorted[0] * 1.18 && ocrSorted[1] <= calcSorted[1] * 1.18;
    if (fitsInside) {
      return { consistent: true, discrepancyRatio: 0 };
    }
  }

  const errW = Math.abs(calcSorted[0] - ocrSorted[0]) / Math.max(0.5, ocrSorted[0]);
  const errL = Math.abs(calcSorted[1] - ocrSorted[1]) / Math.max(0.5, ocrSorted[1]);
  const maxErr = Math.max(errW, errL);

  if (maxErr > 0.18) {
    return {
      consistent: false,
      discrepancyRatio: Number(maxErr.toFixed(2)),
      discrepancyMessage: `OCR "${ocrDim.rawText}" (${ocrSorted[0]}m×${ocrSorted[1]}m) differs from polygon (${calcSorted[0]}m×${calcSorted[1]}m)`,
    };
  }

  return { consistent: true, discrepancyRatio: Number(maxErr.toFixed(2)) };
}
