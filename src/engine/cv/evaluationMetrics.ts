import type { Point2D, RoomData } from '../../types';
import { computePolygonArea, computePolygonBounds, isPointInPolygon2D } from '../../utils/geometry2d.ts';

export interface RecognitionEvaluationReport {
  referenceRoomCount: number;
  predictedRoomCount: number;
  roomDetectionRecall: number;
  meanPolygonIoU: number;
  nameAssociationAccuracy: number;
  floorCoverageRatio: number;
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
