import { calibrateDetectionConfidence, getSourcePriority } from './confidenceCalibration.ts';
import type {
  ArchitecturalDetectionKind,
  ConflictRecord,
  DetectionCandidate,
  FusedDetection,
  FusionAuditEntry,
} from './detectionRegistry.ts';

function boxIoU(a: [number, number, number, number], b: [number, number, number, number]): number {
  const ix0 = Math.max(a[0], b[0]);
  const iy0 = Math.max(a[1], b[1]);
  const ix1 = Math.min(a[2], b[2]);
  const iy1 = Math.min(a[3], b[3]);
  if (ix1 <= ix0 || iy1 <= iy0) return 0;
  const inter = (ix1 - ix0) * (iy1 - iy0);
  const areaA = Math.max(1e-6, (a[2] - a[0]) * (a[3] - a[1]));
  const areaB = Math.max(1e-6, (b[2] - b[0]) * (b[3] - b[1]));
  return inter / (areaA + areaB - inter);
}

function getSuperGroup(kind: ArchitecturalDetectionKind): 'opening' | 'vertical' | 'furniture' | 'other' {
  if (
    kind === 'door' ||
    kind === 'sliding_door' ||
    kind === 'window' ||
    kind === 'sliding_window' ||
    kind === 'open_passage'
  ) {
    return 'opening';
  }
  if (kind === 'staircase' || kind === 'lift' || kind === 'column' || kind === 'railing') {
    return 'vertical';
  }
  if (kind === 'furniture') return 'furniture';
  return 'other';
}

function scoreCandidate(c: DetectionCandidate): number {
  const specificityBonus =
    c.kind === 'sliding_door' || c.kind === 'sliding_window'
      ? c.hasTrackEvidence
        ? 0.08
        : 0.03
      : 0;
  return getSourcePriority(c.source) * 0.45 + c.rawConfidence * 0.55 + specificityBonus;
}

export interface DetectionFusionResult {
  fused: FusedDetection[];
  auditLog: FusionAuditEntry[];
}

/**
 * Deterministic, evidence-based fusion across Vector PDF, YOLO ONNX (full + tiled),
 * CubiCasa5k, OpenCV CAD symbols, and OpenCV wall-gap/glazing detectors.
 */
export function fuseArchitecturalDetections(
  candidates: DetectionCandidate[],
  options?: { mergeDistPx?: number; minIoU?: number }
): DetectionFusionResult {
  const mergeDistPx = options?.mergeDistPx ?? 26;
  const minIoU = options?.minIoU ?? 0.3;

  // Deterministic ordering by descending evidence score, then candidate id
  const ordered = [...candidates].sort((a, b) => {
    const diff = scoreCandidate(b) - scoreCandidate(a);
    return Math.abs(diff) > 1e-6 ? diff : a.id.localeCompare(b.id);
  });

  const clusters: { primary: DetectionCandidate; members: DetectionCandidate[] }[] = [];
  const auditLog: FusionAuditEntry[] = [];

  for (const cand of ordered) {
    if (cand.rawConfidence < 0.08) {
      auditLog.push({
        candidateId: cand.id,
        source: cand.source,
        kind: cand.kind,
        action: 'rejected',
        reason: `Below minimum confidence (${cand.rawConfidence.toFixed(2)} < 0.08)`,
      });
      continue;
    }

    const candGroup = getSuperGroup(cand.kind);
    let matchedCluster: { primary: DetectionCandidate; members: DetectionCandidate[] } | undefined;

    for (const cl of clusters) {
      if (getSuperGroup(cl.primary.kind) !== candGroup) continue;
      if (candGroup === 'vertical' && cl.primary.kind !== cand.kind) continue;

      const dist = Math.hypot(cl.primary.center[0] - cand.center[0], cl.primary.center[1] - cand.center[1]);
      const iou = boxIoU(cl.primary.bbox, cand.bbox);
      if (dist <= mergeDistPx || iou >= minIoU) {
        matchedCluster = cl;
        break;
      }
    }

    if (!matchedCluster) {
      clusters.push({ primary: cand, members: [cand] });
      auditLog.push({
        candidateId: cand.id,
        source: cand.source,
        kind: cand.kind,
        action: 'accepted',
        targetId: cand.id,
        reason: `New ${cand.kind} detection from ${cand.source}`,
      });
    } else {
      matchedCluster.members.push(cand);
      const isConflict = matchedCluster.primary.kind !== cand.kind;
      auditLog.push({
        candidateId: cand.id,
        source: cand.source,
        kind: cand.kind,
        action: isConflict ? 'reconciled' : 'merged',
        targetId: matchedCluster.primary.id,
        reason: isConflict
          ? `Conflict (${cand.kind} from ${cand.source} vs ${matchedCluster.primary.kind} from ${matchedCluster.primary.source})`
          : `Corroborated ${matchedCluster.primary.kind} from ${cand.source}`,
      });
    }
  }

  const fused: FusedDetection[] = clusters.map((cl) => {
    const p = cl.primary;
    const sources = Array.from(new Set(cl.members.map((m) => m.source)));
    const conflicts: ConflictRecord[] = [];
    for (const m of cl.members) {
      if (m.kind !== p.kind) {
        conflicts.push({
          otherSource: m.source,
          otherKind: m.kind,
          otherConfidence: m.rawConfidence,
          resolution: `Kept ${p.kind} (${p.source}) over ${m.kind} (${m.source})`,
        });
      }
    }
    const calibrated = calibrateDetectionConfidence(
      p,
      cl.members.map((m) => m.source)
    );
    const hasHighConfConflict = conflicts.some((c) => c.otherConfidence >= 0.65);
    const uncertain = calibrated < 0.58 || hasHighConfConflict;

    return {
      id: p.id,
      kind: p.kind,
      bbox: p.bbox,
      center: p.center,
      calibratedConfidence: calibrated,
      sources,
      conflicts,
      uncertain,
      reason:
        sources.length > 1
          ? `Fused from ${sources.join(' + ')}${conflicts.length ? ` (${conflicts.length} conflict resolved)` : ''}`
          : `Single-source (${p.source})`,
    };
  });

  return { fused, auditLog };
}
