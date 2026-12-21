import type { OpeningData, Point2D, RoomData, WallData } from '../../types';
import { computePolygonArea, computePolygonBounds, isPointInPolygon2D } from '../../utils/geometry2d.ts';

export interface RecognitionEvaluationReport {
  referenceRoomCount: number;
  predictedRoomCount: number;
  roomDetectionRecall: number;
  meanPolygonIoU: number;
  nameAssociationAccuracy: number;
  floorCoverageRatio: number;
}

export interface WallOpeningEvaluationReport {
  wallPrecision: number;
  wallRecall: number;
  openingPrecision: number;
  openingRecall: number;
}

export interface FullArchitecturalBenchmarkReport extends RecognitionEvaluationReport, WallOpeningEvaluationReport {
  scenarioName: string;
  elapsedMs: number;
}

/**
 * Computes approximate Intersection-over-Union (IoU) between two 2D polygons
 * using uniform grid sampling inside their combined bounding box.
 */
export function computePolygonIoU(polyA: Point2D[], polyB: Point2D[], samples = 24): number {
  if (polyA.length < 3 || polyB.length < 3) return 0;
  const bA = computePolygonBounds(polyA);
  const bB = computePolygonBounds(polyB);
  const minX = Math.min(bA.minX, bB.minX);
  const maxX = Math.max(bA.maxX, bB.maxX);
  const minY = Math.min(bA.minY, bB.minY);
  const maxY = Math.max(bA.maxY, bB.maxY);

  // Fast disjoint check
  if (bA.maxX < bB.minX || bB.maxX < bA.minX || bA.maxY < bB.minY || bB.maxY < bA.minY) {
    return 0;
  }

  let inter = 0;
  let union = 0;
  for (let iy = 0; iy < samples; iy++) {
    const y = minY + ((iy + 0.5) / samples) * (maxY - minY);
    for (let ix = 0; ix < samples; ix++) {
      const x = minX + ((ix + 0.5) / samples) * (maxX - minX);
      const inA = isPointInPolygon2D(x, y, polyA);
      const inB = isPointInPolygon2D(x, y, polyB);
      if (inA && inB) inter++;
      if (inA || inB) union++;
    }
  }
  return union === 0 ? 0 : Number((inter / union).toFixed(3));
}

export function evaluateRecognitionQuality(
  predicted: RoomData[],
  reference: { name: string; polygon: Point2D[] }[]
): RecognitionEvaluationReport {
  if (reference.length === 0) {
    return {
      referenceRoomCount: 0,
      predictedRoomCount: predicted.length,
      roomDetectionRecall: 1,
      meanPolygonIoU: 1,
      nameAssociationAccuracy: 1,
      floorCoverageRatio: 1,
    };
  }

  let matchedRooms = 0;
  let iouSum = 0;
  let nameMatches = 0;
  let refTotalArea = 0;
  let predTotalArea = 0;

  for (const p of predicted) {
    predTotalArea += computePolygonArea(p.polygon);
  }

  for (const ref of reference) {
    refTotalArea += computePolygonArea(ref.polygon);
    let bestIoU = 0;
    let bestPred: RoomData | null = null;
    for (const p of predicted) {
      const iou = computePolygonIoU(p.polygon, ref.polygon);
      if (iou > bestIoU) {
        bestIoU = iou;
        bestPred = p;
      }
    }
    if (bestIoU >= 0.35 && bestPred) {
      matchedRooms++;
      iouSum += bestIoU;
      const refNorm = ref.name.toLowerCase().replace(/\s+/g, '');
      const predNorm = bestPred.name.toLowerCase().replace(/\s+/g, '');
      if (predNorm.includes(refNorm) || refNorm.includes(predNorm)) {
        nameMatches++;
      }
    }
  }

  return {
    referenceRoomCount: reference.length,
    predictedRoomCount: predicted.length,
    roomDetectionRecall: Number((matchedRooms / reference.length).toFixed(3)),
    meanPolygonIoU: matchedRooms > 0 ? Number((iouSum / matchedRooms).toFixed(3)) : 0,
    nameAssociationAccuracy: matchedRooms > 0 ? Number((nameMatches / matchedRooms).toFixed(3)) : 0,
    floorCoverageRatio:
      refTotalArea > 0 ? Number(Math.min(1.5, predTotalArea / refTotalArea).toFixed(3)) : 0,
  };
}

function wallsMatch(a: WallData, b: WallData, tolM = 0.35): boolean {
  const fwd =
    Math.hypot(a.start[0] - b.start[0], a.start[1] - b.start[1]) <= tolM &&
    Math.hypot(a.end[0] - b.end[0], a.end[1] - b.end[1]) <= tolM;
  const rev =
    Math.hypot(a.start[0] - b.end[0], a.start[1] - b.end[1]) <= tolM &&
    Math.hypot(a.end[0] - b.start[0], a.end[1] - b.start[1]) <= tolM;
  return fwd || rev;
}

function openingCenter(op: OpeningData, walls: WallData[]): Point2D | null {
  const w = walls.find((wl) => wl.id === op.wallId);
  if (!w) return null;
  const dx = w.end[0] - w.start[0];
  const dz = w.end[1] - w.start[1];
  const len = Math.max(0.05, Math.hypot(dx, dz));
  return [w.start[0] + (dx / len) * op.offsetMeters, w.start[1] + (dz / len) * op.offsetMeters];
}

export function evaluateWallAndOpeningMetrics(options: {
  predictedWalls: WallData[];
  referenceWalls: WallData[];
  predictedOpenings: OpeningData[];
  referenceOpenings: OpeningData[];
  wallTolM?: number;
  openingTolM?: number;
}): WallOpeningEvaluationReport {
  const {
    predictedWalls,
    referenceWalls,
    predictedOpenings,
    referenceOpenings,
    wallTolM = 0.35,
    openingTolM = 0.5,
  } = options;

  let matchedRefWalls = 0;
  for (const rw of referenceWalls) {
    if (predictedWalls.some((pw) => wallsMatch(pw, rw, wallTolM))) matchedRefWalls++;
  }
  let matchedPredWalls = 0;
  for (const pw of predictedWalls) {
    if (referenceWalls.some((rw) => wallsMatch(pw, rw, wallTolM))) matchedPredWalls++;
  }

  let matchedRefOps = 0;
  for (const ro of referenceOpenings) {
    const rc = openingCenter(ro, referenceWalls);
    if (!rc) continue;
    const hit = predictedOpenings.some((po) => {
      const pc = openingCenter(po, predictedWalls);
      return pc ? Math.hypot(pc[0] - rc[0], pc[1] - rc[1]) <= openingTolM : false;
    });
    if (hit) matchedRefOps++;
  }

  let matchedPredOps = 0;
  for (const po of predictedOpenings) {
    const pc = openingCenter(po, predictedWalls);
    if (!pc) continue;
    const hit = referenceOpenings.some((ro) => {
      const rc = openingCenter(ro, referenceWalls);
      return rc ? Math.hypot(pc[0] - rc[0], pc[1] - rc[1]) <= openingTolM : false;
    });
    if (hit) matchedPredOps++;
  }

  return {
    wallPrecision: predictedWalls.length > 0 ? Number((matchedPredWalls / predictedWalls.length).toFixed(3)) : 1,
    wallRecall: referenceWalls.length > 0 ? Number((matchedRefWalls / referenceWalls.length).toFixed(3)) : 1,
    openingPrecision: predictedOpenings.length > 0 ? Number((matchedPredOps / predictedOpenings.length).toFixed(3)) : 1,
    openingRecall: referenceOpenings.length > 0 ? Number((matchedRefOps / referenceOpenings.length).toFixed(3)) : 1,
  };
}

export function runFullArchitecturalBenchmark(options: {
  scenarioName: string;
  elapsedMs: number;
  predictedRooms: RoomData[];
  referenceRooms: { name: string; polygon: Point2D[] }[];
  predictedWalls: WallData[];
  referenceWalls: WallData[];
  predictedOpenings: OpeningData[];
  referenceOpenings: OpeningData[];
}): FullArchitecturalBenchmarkReport {
  const roomMetrics = evaluateRecognitionQuality(options.predictedRooms, options.referenceRooms);
  const wallOpMetrics = evaluateWallAndOpeningMetrics({
    predictedWalls: options.predictedWalls,
    referenceWalls: options.referenceWalls,
    predictedOpenings: options.predictedOpenings,
    referenceOpenings: options.referenceOpenings,
  });
  return {
    scenarioName: options.scenarioName,
    elapsedMs: Number(options.elapsedMs.toFixed(2)),
    ...roomMetrics,
    ...wallOpMetrics,
  };
}
