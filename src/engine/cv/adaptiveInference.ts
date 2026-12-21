export interface AdaptiveCubiCasaDecision {
  shouldRun: boolean;
  reason:
    | 'vector_pdf_complete'
    | 'strong_yolo_opencv_coverage'
    | 'no_yolo_weights'
    | 'low_opening_coverage'
    | 'high_wall_fragmentation'
    | 'sparse_wall_structure';
}

export function shouldRunCubiCasaAdaptive(metrics: {
  yoloWeightsPresent: boolean;
  yoloOpeningCount: number;
  opencvOpeningCount: number;
  opencvWallCount: number;
  disconnectedWallCount: number;
  roomLabelCount: number;
  hasVectorPdf: boolean;
  vectorWallCount: number;
}): AdaptiveCubiCasaDecision {
  const totalOpenings = metrics.yoloOpeningCount + metrics.opencvOpeningCount;
  const disconnectedRatio =
    metrics.opencvWallCount > 0 ? metrics.disconnectedWallCount / metrics.opencvWallCount : 1;

  if (metrics.hasVectorPdf && metrics.vectorWallCount >= 8 && totalOpenings >= 3) {
    return { shouldRun: false, reason: 'vector_pdf_complete' };
  }
  if (!metrics.yoloWeightsPresent) {
    return { shouldRun: true, reason: 'no_yolo_weights' };
  }
  if (metrics.opencvWallCount < 8) {
    return { shouldRun: true, reason: 'sparse_wall_structure' };
  }
  if (disconnectedRatio > 0.35) {
    return { shouldRun: true, reason: 'high_wall_fragmentation' };
  }
  const minRequiredOpenings = Math.max(5, Math.round(metrics.roomLabelCount * 0.65));
  if (totalOpenings < minRequiredOpenings) {
    return { shouldRun: true, reason: 'low_opening_coverage' };
  }
  return { shouldRun: false, reason: 'strong_yolo_opencv_coverage' };
}
