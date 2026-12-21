import type { DetectionCandidate, DetectionSource } from './detectionRegistry';

const SOURCE_PRIOR: Record<DetectionSource, number> = {
  vector_pdf: 0.94,
  yolo_onnx: 0.78,
  yolo_onnx_tiled: 0.76,
  cubicasa: 0.72,
  cad_symbol_cv: 0.7,
  opencv_glazing: 0.68,
  opencv_gap: 0.64,
};

/**
 * Computes a calibrated confidence score from source reliability, raw model score,
 * independent multi-source corroboration, and geometric wall alignment.
 */
export function calibrateDetectionConfidence(
  primary: DetectionCandidate,
  corroboratingSources: DetectionSource[]
): number {
  const prior = SOURCE_PRIOR[primary.source] ?? 0.65;
  const base = prior * 0.45 + Math.max(0.05, Math.min(1, primary.rawConfidence)) * 0.55;
  const uniqueSources = new Set([primary.source, ...corroboratingSources]);
  const multiSourceBonus = Math.min(0.18, (uniqueSources.size - 1) * 0.08);
  const geometryBonus = primary.wallAligned ? 0.04 : 0;
  return Number(Math.max(0.1, Math.min(0.99, base + multiSourceBonus + geometryBonus)).toFixed(3));
}

export function getSourcePriority(source: DetectionSource): number {
  return SOURCE_PRIOR[source] ?? 0.5;
}
