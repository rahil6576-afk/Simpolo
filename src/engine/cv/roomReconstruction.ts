import type { Point2D, RoomCategory, SpaceType } from '../../types';
import type { ParsedDimension, ParsedRoomLabel } from './ocrService';
import type { BridgedOpening, ReconstructedSegment } from './wallReconstruction';

export interface RawRoomPolygon {
  id: string;
  spaceType: SpaceType;
  polygonPx: Point2D[];
  areaPx: number;
  widthPx: number;
  lengthPx: number;
  centerX: number;
  centerY: number;
  wallIds: string[];
  uncertain: boolean;
  confidence: number;
  matchedLabel?: ParsedRoomLabel;
  matchingConfidence?: number;
  zones?: { id: string; label: ParsedRoomLabel; confidence: number; matchedDim?: ParsedDimension }[];
  multipleLabelsWarning?: boolean;
  matchedDim?: ParsedDimension;
  zoneDims?: ParsedDimension[];
}

function drawThickLineOnGrid(
  grid: Uint8Array,
  w: number,
  h: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  halfThick: number
) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1)));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const cx = Math.round(x1 + t * (x2 - x1));
    const cy = Math.round(y1 + t * (y2 - y1));
    for (let dy = -halfThick; dy <= halfThick; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -halfThick; dx <= halfThick; dx++) {
        const nx = cx + dx;
        if (nx >= 0 && nx < w) grid[ny * w + nx] = 1;
      }
    }
  }
}

/**
 * Moore-Neighbor contour tracing on a labeled component grid.
 */
function traceComponentContour(
  labelMap: Int32Array,
  w: number,
  h: number,
  targetLabel: number,
  startX: number,
  startY: number
): Point2D[] {
  const dx = [-1, -1, 0, 1, 1, 1, 0, -1];
  const dy = [0, -1, -1, -1, 0, 1, 1, 1];

  const contour: Point2D[] = [[startX, startY]];
  let cx = startX;
  let cy = startY;
  let backDir = 0;

  const maxSteps = w * h;
  for (let step = 0; step < maxSteps; step++) {
    let found = false;
    for (let k = 0; k < 8; k++) {
      const dir = (backDir + k) % 8;
      const nx = cx + dx[dir];
      const ny = cy + dy[dir];
      if (nx >= 0 && nx < w && ny >= 0 && ny < h && labelMap[ny * w + nx] === targetLabel) {
        if (nx === startX && ny === startY && contour.length > 3) {
          return contour;
        }
        contour.push([nx, ny]);
        cx = nx;
        cy = ny;
        backDir = (dir + 5) % 8;
        found = true;
        break;
      }
    }
    if (!found) break;
  }
  return contour;
}

function douglasPeuckerPx(points: Point2D[], epsilon: number): Point2D[] {
  if (points.length <= 2) return points;
  let maxDist = 0;
  let index = 0;
  const [x1, y1] = points[0];
  const [x2, y2] = points[points.length - 1];
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;

  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i];
    const dist =
      lenSq < 1e-8
        ? Math.hypot(px - x1, py - y1)
        : Math.hypot(
          px - (x1 + Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq)) * dx),
          py - (y1 + Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq)) * dy)
        );
    if (dist > maxDist) {
      maxDist = dist;
      index = i;
    }
  }

  if (maxDist > epsilon) {
    const left = douglasPeuckerPx(points.slice(0, index + 1), epsilon);
    const right = douglasPeuckerPx(points.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [points[0], points[points.length - 1]];
}

function snapOrthogonalEdges(poly: Point2D[]): Point2D[] {
  if (poly.length < 3) return poly;
  const out = poly.map(([x, y]) => [x, y] as Point2D);
  for (let i = 0; i < out.length; i++) {
    const curr = out[i];
    const next = out[(i + 1) % out.length];
    const dx = next[0] - curr[0];
    const dy = next[1] - curr[1];
    if (Math.abs(dx) < 7 && Math.abs(dy) > 12) {
      const avgX = Math.round((curr[0] + next[0]) / 2);
      curr[0] = avgX;
      next[0] = avgX;
    } else if (Math.abs(dy) < 7 && Math.abs(dx) > 12) {
      const avgY = Math.round((curr[1] + next[1]) / 2);
      curr[1] = avgY;
      next[1] = avgY;
    }
  }
  return out;
}

export function pointInPolygon(px: number, py: number, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function inferCategoryFromLabel(label: string, areaSqM: number, spaceType?: SpaceType): RoomCategory {
  const u = label.toUpperCase();
  if (u.includes('LIFT LOBBY') || u.includes('ELEVATOR LOBBY')) return 'lift_lobby';
  if (/\bLIFT\b|\bELEVATOR\b/.test(u)) return 'lift';
  if (u.includes('RECEPTION') || u.includes('WAITING')) return 'reception';
  if (u.includes('CAFETERIA') || u.includes('CANTEEN') || /\bCAFE\b/.test(u)) return 'cafeteria';
  if (u.includes('OFFICE') || u.includes('CONFERENCE') || u.includes('MEETING') || u.includes('CABIN') || u.includes('WORKSTATION')) {
    return 'office';
  }
  if (u.includes('CORRIDOR')) return 'corridor';
  if (u.includes('METER') || u.includes('POWER') || u.includes('ELECTRIC') || u.includes('SERVICE') || u.includes('SERVER') || u.includes('AHU')) {
    return 'service_room';
  }
  if (u.includes('LOADING') || u.includes('UNLOADING') || u.includes('DOCK')) return 'loading_bay';
  if (u.includes('GARDEN') || u.includes('LAWN')) return 'garden';
  if (u.includes('LANDSCAPE')) return 'landscape';
  if (u.includes('PARKING')) return 'parking_bay';
  if (u.includes('DRIVEWAY')) return 'driveway';
  if (u.includes('PLAZA')) return 'plaza';
  if (u.includes('WALKWAY') || u.includes('PATHWAY')) return 'walkway';
  if (/\bROAD\b/.test(u)) return 'road';
  if (u.includes('PAVED') || u.includes('COURTYARD')) return 'outdoor_paved';
  if (u.includes('BALCONY') || u.includes('TERRACE') || u.includes('SITOUT')) return 'balcony';
  if (u.includes('DRAWING') || u.includes('LIVING') || u.includes('HALL')) return 'living';
  if (u.includes('DINING')) return 'dining';
  if (u.includes('KITCHEN')) return 'kitchen';
  if (u.includes('BED') || u.includes('MASTER')) return 'bedroom';
  if (u.includes('TOILET') || u.includes('BATH') || u.includes('SHOWER') || u.includes('WC')) {
    return 'bathroom';
  }
  if (u.includes('FOYER') || u.includes('VESTIBULE') || u.includes('PASSAGE')) {
    return 'hallway';
  }
  if (spaceType === 'open') return 'balcony';
  if (areaSqM < 5.5) return 'bathroom';
  if (areaSqM < 11) return 'kitchen';
  return 'other';
}

export function reconstructRoomPolygons(options: {
  width: number;
  height: number;
  mergedWalls: ReconstructedSegment[];
  bridgedOpenings: BridgedOpening[];
  cleanWallMask: Uint8Array;
  envelopeMask?: Uint8Array;
  preprocessedGray?: Uint8Array;
  chroma?: Uint8Array;
  thresholdDividers?: { x1: number; y1: number; x2: number; y2: number }[];
  diagonalWalls?: { x1: number; y1: number; x2: number; y2: number }[];
  curvedPolylines?: Point2D[][];
  roomLabels: ParsedRoomLabel[];
  dimensions: ParsedDimension[];
}): { rooms: RawRoomPolygon[]; candidateCount: number; unmatchedLabels: ParsedRoomLabel[] } {
  const {
    width: w,
    height: h,
    mergedWalls,
    bridgedOpenings,
    envelopeMask,
    preprocessedGray,
    chroma,
    thresholdDividers,
    diagonalWalls,
    curvedPolylines,
    roomLabels,
    dimensions,
  } = options;
  const n = w * h;

  // Build watertight closure grid from clean reconstructed walls + bridged openings + diagonals + curves
  // Use halfThick = 1 (3px) so floor polygons extend right under the wall thickness with zero gaps
  const closureGrid = new Uint8Array(n);
  for (const wall of mergedWalls) {
    drawThickLineOnGrid(closureGrid, w, h, wall.x1, wall.y1, wall.x2, wall.y2, 1);
  }
  for (const op of bridgedOpenings) {
    drawThickLineOnGrid(closureGrid, w, h, op.x1, op.y1, op.x2, op.y2, 1);
  }
  if (thresholdDividers) {
    for (const td of thresholdDividers) {
      drawThickLineOnGrid(closureGrid, w, h, td.x1, td.y1, td.x2, td.y2, 1);
    }
  }
  if (diagonalWalls) {
    for (const dw of diagonalWalls) {
      drawThickLineOnGrid(closureGrid, w, h, dw.x1, dw.y1, dw.x2, dw.y2, 1);
    }
  }
  if (curvedPolylines) {
    for (const cp of curvedPolylines) {
      for (let i = 0; i < cp.length - 1; i++) {
        drawThickLineOnGrid(closureGrid, w, h, cp[i][0], cp[i][1], cp[i + 1][0], cp[i + 1][1], 1);
      }
    }
  }

  // Bridge wider collinear openings ONLY along exterior perimeter walls (sliding balcony doors / facade openings)
  // Do NOT bridge >85px gaps between interior half-walls or structural piers so open-plan halls stay unified.
  const hWalls = mergedWalls.filter((s) => s.orientation === 'h');
  const vWalls = mergedWalls.filter((s) => s.orientation === 'v');
  for (let i = 0; i < hWalls.length; i++) {
    for (let j = i + 1; j < hWalls.length; j++) {
      const a = hWalls[i];
      const b = hWalls[j];
      if (!a.isExterior || !b.isExterior) continue;
      if (Math.abs(a.y1 - b.y1) > 12) continue;
      const gap = Math.max(b.x1 - a.x2, a.x1 - b.x2);
      if (gap > 85 && gap <= 240) {
        const xStart = a.x2 < b.x1 ? a.x2 : b.x2;
        const xEnd = a.x2 < b.x1 ? b.x1 : a.x1;
        drawThickLineOnGrid(closureGrid, w, h, xStart, (a.y1 + b.y1) / 2, xEnd, (a.y1 + b.y1) / 2, 1);
      }
    }
  }
  for (let i = 0; i < vWalls.length; i++) {
    for (let j = i + 1; j < vWalls.length; j++) {
      const a = vWalls[i];
      const b = vWalls[j];
      if (!a.isExterior || !b.isExterior) continue;
      if (Math.abs(a.x1 - b.x1) > 12) continue;
      const gap = Math.max(b.y1 - a.y2, a.y1 - b.y2);
      if (gap > 85 && gap <= 240) {
        const yStart = a.y2 < b.y1 ? a.y2 : b.y2;
        const yEnd = a.y2 < b.y1 ? b.y1 : a.y1;
        drawThickLineOnGrid(closureGrid, w, h, (a.x1 + b.x1) / 2, yStart, (a.x1 + b.x1) / 2, yEnd, 1);
      }
    }
  }

  // Close open exterior corners (e.g., balconies / foyers) by connecting nearby orthogonal endpoints
  const endpoints: { x: number; y: number; wallId: string }[] = [];
  for (const wl of mergedWalls) {
    endpoints.push({ x: wl.x1, y: wl.y1, wallId: wl.id });
    endpoints.push({ x: wl.x2, y: wl.y2, wallId: wl.id });
  }
  for (let i = 0; i < endpoints.length; i++) {
    const p1 = endpoints[i];
    // Check if p1 already touches another wall (H/V or diagonal)
    let touches = false;
    for (const wl of mergedWalls) {
      if (wl.id === p1.wallId) continue;
      const dx = wl.x2 - wl.x1;
      const dy = wl.y2 - wl.y1;
      const lenSq = dx * dx + dy * dy;
      const t = lenSq < 1e-6 ? 0 : Math.max(0, Math.min(1, ((p1.x - wl.x1) * dx + (p1.y - wl.y1) * dy) / lenSq));
      if (Math.hypot(p1.x - (wl.x1 + t * dx), p1.y - (wl.y1 + t * dy)) < 14) {
        touches = true;
        break;
      }
    }
    if (!touches && diagonalWalls) {
      for (const dw of diagonalWalls) {
        const dx = dw.x2 - dw.x1;
        const dy = dw.y2 - dw.y1;
        const lenSq = dx * dx + dy * dy;
        const t = lenSq < 1e-6 ? 0 : Math.max(0, Math.min(1, ((p1.x - dw.x1) * dx + (p1.y - dw.y1) * dy) / lenSq));
        if (Math.hypot(p1.x - (dw.x1 + t * dx), p1.y - (dw.y1 + t * dy)) < 16) {
          touches = true;
          break;
        }
      }
    }
    if (touches) continue;
    // First check for a nearby perpendicular T-junction wall within 72px (closes doorways on toilets/bedrooms)
    let bestProj: [number, number] | null = null;
    let bestProjD = 72;
    for (const wl of mergedWalls) {
      if (wl.id === p1.wallId) continue;
      const dx = wl.x2 - wl.x1;
      const dy = wl.y2 - wl.y1;
      const lenSq = dx * dx + dy * dy;
      const t = lenSq < 1e-6 ? 0 : Math.max(0, Math.min(1, ((p1.x - wl.x1) * dx + (p1.y - wl.y1) * dy) / lenSq));
      const qx = wl.x1 + t * dx;
      const qy = wl.y1 + t * dy;
      const d = Math.hypot(p1.x - qx, p1.y - qy);
      if (d < bestProjD) {
        bestProjD = d;
        bestProj = [qx, qy];
      }
    }
    if (bestProj) {
      drawThickLineOnGrid(closureGrid, w, h, p1.x, p1.y, bestProj[0], bestProj[1], 1);
      continue;
    }

    // Otherwise connect open endpoint to nearest collinear/aligned other endpoint within 185px
    let bestJ = -1;
    let bestD = 185;
    for (let j = 0; j < endpoints.length; j++) {
      if (i === j || endpoints[j].wallId === p1.wallId) continue;
      const dx = Math.abs(p1.x - endpoints[j].x);
      const dy = Math.abs(p1.y - endpoints[j].y);
      // Only bridge long gaps (> 75px) if axis-aligned (sliding balcony door / archway)
      const d = Math.hypot(dx, dy);
      if (d > 75 && Math.min(dx, dy) > 14) continue;
      if (d < bestD) {
        bestD = d;
        bestJ = j;
      }
    }
    if (bestJ !== -1) {
      drawThickLineOnGrid(closureGrid, w, h, p1.x, p1.y, endpoints[bestJ].x, endpoints[bestJ].y, 1);
    }
  }

  const labelMap = new Int32Array(n);
  const queue = new Int32Array(n);

  const flood = (startIdx: number, lbl: number) => {
    let head = 0;
    let tail = 0;
    queue[tail++] = startIdx;
    labelMap[startIdx] = lbl;
    let minX = w, maxX = 0, minY = h, maxY = 0;
    let firstX = startIdx % w;
    let firstY = (startIdx - firstX) / w;

    while (head < tail) {
      const curr = queue[head++];
      const cx = curr % w;
      const cy = (curr - cx) / w;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      if (cy < firstY || (cy === firstY && cx < firstX)) {
        firstX = cx;
        firstY = cy;
      }

      if (cx > 0) {
        const nb = curr - 1;
        if (!closureGrid[nb] && labelMap[nb] === 0) { labelMap[nb] = lbl; queue[tail++] = nb; }
      }
      if (cx < w - 1) {
        const nb = curr + 1;
        if (!closureGrid[nb] && labelMap[nb] === 0) { labelMap[nb] = lbl; queue[tail++] = nb; }
      }
      if (cy > 0) {
        const nb = curr - w;
        if (!closureGrid[nb] && labelMap[nb] === 0) { labelMap[nb] = lbl; queue[tail++] = nb; }
      }
      if (cy < h - 1) {
        const nb = curr + w;
        if (!closureGrid[nb] && labelMap[nb] === 0) { labelMap[nb] = lbl; queue[tail++] = nb; }
      }
    }

    return { count: tail, minX, maxX, minY, maxY, firstX, firstY };
  };

  for (let x = 0; x < w; x++) {
    if (!closureGrid[x] && labelMap[x] === 0) flood(x, -1);
    const b = (h - 1) * w + x;
    if (!closureGrid[b] && labelMap[b] === 0) flood(b, -1);
  }
  for (let y = 0; y < h; y++) {
    const l = y * w;
    if (!closureGrid[l] && labelMap[l] === 0) flood(l, -1);
    const r = y * w + (w - 1);
    if (!closureGrid[r] && labelMap[r] === 0) flood(r, -1);
  }

  const minRoomAreaPx = Math.max(180, Math.round(w * h * 0.00035));
  const maxRoomAreaPx = w * h * 0.65;
  const rooms: RawRoomPolygon[] = [];
  let candidateCount = 0;
  let nextLabel = 1;

  for (let y = 4; y < h - 4; y += 2) {
    for (let x = 4; x < w - 4; x += 2) {
      const idx = y * w + x;
      if (!closureGrid[idx] && labelMap[idx] === 0) {
        const lbl = nextLabel++;
        const comp = flood(idx, lbl);
        if (comp.count < minRoomAreaPx || comp.count > maxRoomAreaPx) continue;
        candidateCount++;

        const bw = comp.maxX - comp.minX + 1;
        const bh = comp.maxY - comp.minY + 1;
        if (bw < 10 || bh < 10) continue;

        const rawContour = traceComponentContour(labelMap, w, h, lbl, comp.firstX, comp.firstY);
        const simplifiedDp = douglasPeuckerPx(rawContour, 1.8);
        const snapped = snapOrthogonalEdges(simplifiedDp);
        const hasSelfX = (poly: Point2D[]) => {
          for (let i = 0; i < poly.length; i++) {
            const a1 = poly[i];
            const a2 = poly[(i + 1) % poly.length];
            for (let j = i + 2; j < poly.length; j++) {
              if (i === 0 && j === poly.length - 1) continue;
              const b1 = poly[j];
              const b2 = poly[(j + 1) % poly.length];
              const ccw = (p1: Point2D, p2: Point2D, p3: Point2D) =>
                (p3[1] - p1[1]) * (p2[0] - p1[0]) > (p2[1] - p1[1]) * (p3[0] - p1[0]);
              if (ccw(a1, b1, b2) !== ccw(a2, b1, b2) && ccw(a1, a2, b1) !== ccw(a1, a2, b2)) {
                return true;
              }
            }
          }
          return false;
        };
        const simplified = snapped.length >= 3 && !hasSelfX(snapped) ? snapped : simplifiedDp;
        if (simplified.length < 3) continue;

        const cx = (comp.minX + comp.maxX) / 2;
        const cy = (comp.minY + comp.maxY) / 2;

        const nearWallIds = mergedWalls
          .filter((wl) => {
            const wMinX = Math.min(wl.x1, wl.x2);
            const wMaxX = Math.max(wl.x1, wl.x2);
            const wMinY = Math.min(wl.y1, wl.y2);
            const wMaxY = Math.max(wl.y1, wl.y2);
            return (
              wMaxX >= comp.minX - 22 &&
              wMinX <= comp.maxX + 22 &&
              wMaxY >= comp.minY - 22 &&
              wMinY <= comp.maxY + 22
            );
          })
          .map((wl) => wl.id);

        const fillRatio = comp.count / (bw * bh);
        const uncertain = nearWallIds.length < 2 || fillRatio < 0.28;
        const confidence = Number(
          Math.min(0.96, Math.max(0.45, 0.58 + fillRatio * 0.22 + Math.min(4, nearWallIds.length) * 0.05)).toFixed(2)
        );

        rooms.push({
          id: `room_${rooms.length + 1}`,
          spaceType: 'enclosed',
          polygonPx: simplified,
          areaPx: comp.count,
          widthPx: bw,
          lengthPx: bh,
          centerX: cx,
          centerY: cy,
          wallIds: nearWallIds,
          uncertain,
          confidence,
        });
      }
    }
  }

  // PASS 2: Open & Partially Enclosed Architectural Spaces (Balconies, Foyers, Vestibules, Wash)
  // Step 2a: Flood-fill the true exterior from image borders using envelopeMask (captures thin railings,
  // curved balcony edges, and colored wood-plank balcony fills).
  // Step 2b: Anything INSIDE the building silhouette that is NOT an enclosed room and NOT a structural wall
  // is extracted as an open architectural space!
  if (envelopeMask) {
    // Dilate structural walls by 2px so wall thickness is covered without swallowing narrow interior strips
    const wallHalo = new Uint8Array(n);
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        if (!closureGrid[y * w + x]) continue;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            wallHalo[(y + dy) * w + (x + dx)] = 1;
          }
        }
      }
    }

    // Compute tight building bounding box from real structural walls (padded by 16px for thin
    // exterior doors/windows/curved railings) so outer dimension lines, title text, and sheet
    // borders never trap the exterior flood-fill or create floor polygons outside the building.
    let bMinX = w, bMaxX = 0, bMinY = h, bMaxY = 0;
    for (const wl of mergedWalls) {
      bMinX = Math.min(bMinX, wl.x1, wl.x2);
      bMaxX = Math.max(bMaxX, wl.x1, wl.x2);
      bMinY = Math.min(bMinY, wl.y1, wl.y2);
      bMaxY = Math.max(bMaxY, wl.y1, wl.y2);
    }
    const pad = 16;
    const hasBounds = bMaxX > bMinX && bMaxY > bMinY;
    const cropX0 = hasBounds ? Math.max(0, Math.floor(bMinX - pad)) : 0;
    const cropX1 = hasBounds ? Math.min(w - 1, Math.ceil(bMaxX + pad)) : w - 1;
    const cropY0 = hasBounds ? Math.max(0, Math.floor(bMinY - pad)) : 0;
    const cropY1 = hasBounds ? Math.min(h - 1, Math.ceil(bMaxY + pad)) : h - 1;

    const silhouetteBlock = new Uint8Array(n);
    for (let y = cropY0; y <= cropY1; y++) {
      for (let x = cropX0; x <= cropX1; x++) {
        const i = y * w + x;
        if (wallHalo[i] || envelopeMask[i] || labelMap[i] > 0) silhouetteBlock[i] = 1;
      }
    }
    // Bridge 1-2px hairline gaps in curved balcony railings so exterior floodExt doesn't leak in
    const closedSilhouette = new Uint8Array(silhouetteBlock);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        if (silhouetteBlock[idx]) {
          closedSilhouette[idx - 1] = 1;
          closedSilhouette[idx + 1] = 1;
          closedSilhouette[idx - w] = 1;
          closedSilhouette[idx + w] = 1;
        }
      }
    }
    for (let i = 0; i < n; i++) silhouetteBlock[i] = closedSilhouette[i];
    if (diagonalWalls) {
      for (const dw of diagonalWalls) {
        drawThickLineOnGrid(silhouetteBlock, w, h, dw.x1, dw.y1, dw.x2, dw.y2, 1);
      }
    }
    if (curvedPolylines) {
      for (const cp of curvedPolylines) {
        for (let i = 0; i < cp.length - 1; i++) {
          drawThickLineOnGrid(silhouetteBlock, w, h, cp[i][0], cp[i][1], cp[i + 1][0], cp[i + 1][1], 1);
        }
      }
    }
    const openLabels = new Int32Array(n);
    const floodExt = (startIdx: number) => {
      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      openLabels[startIdx] = -1;
      while (head < tail) {
        const curr = queue[head++];
        const cx = curr % w;
        const cy = (curr - cx) / w;
        if (cx > 0 && !silhouetteBlock[curr - 1] && openLabels[curr - 1] === 0) { openLabels[curr - 1] = -1; queue[tail++] = curr - 1; }
        if (cx < w - 1 && !silhouetteBlock[curr + 1] && openLabels[curr + 1] === 0) { openLabels[curr + 1] = -1; queue[tail++] = curr + 1; }
        if (cy > 0 && !silhouetteBlock[curr - w] && openLabels[curr - w] === 0) { openLabels[curr - w] = -1; queue[tail++] = curr - w; }
        if (cy < h - 1 && !silhouetteBlock[curr + w] && openLabels[curr + w] === 0) { openLabels[curr + w] = -1; queue[tail++] = curr + w; }
      }
    };

    for (let x = 0; x < w; x++) {
      if (!silhouetteBlock[x] && openLabels[x] === 0) floodExt(x);
      const b = (h - 1) * w + x;
      if (!silhouetteBlock[b] && openLabels[b] === 0) floodExt(b);
    }
    for (let y = 0; y < h; y++) {
      const l = y * w;
      if (!silhouetteBlock[l] && openLabels[l] === 0) floodExt(l);
      const r = y * w + (w - 1);
      if (!silhouetteBlock[r] && openLabels[r] === 0) floodExt(r);
    }

    // Peel 2px of outer envelope boundary into -1 so thin railings/halos never bridge open spaces
    for (let pass = 0; pass < 2; pass++) {
      const toMark: number[] = [];
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const idx = y * w + x;
          if (openLabels[idx] === 0 && silhouetteBlock[idx]) {
            if (
              openLabels[idx - 1] === -1 ||
              openLabels[idx + 1] === -1 ||
              openLabels[idx - w] === -1 ||
              openLabels[idx + w] === -1
            ) {
              toMark.push(idx);
            }
          }
        }
      }
      for (const idx of toMark) openLabels[idx] = -1;
    }

    // Now every pixel with openLabels[i] === 0 && labelMap[i] <= 0 && !wallHalo[i]
    // is an interior open space (works for both white-interior and brown-wood-filled balconies!)
    const isOpenCandidate = (idx: number) =>
      openLabels[idx] === 0 && labelMap[idx] <= 0 && !wallHalo[idx];

    const floodOpenComp = (startIdx: number, lbl: number) => {
      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      openLabels[startIdx] = lbl;
      let minX = w, maxX = 0, minY = h, maxY = 0;
      let firstX = startIdx % w;
      let firstY = (startIdx - firstX) / w;
      while (head < tail) {
        const curr = queue[head++];
        const cx = curr % w;
        const cy = (curr - cx) / w;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        if (cy < firstY || (cy === firstY && cx < firstX)) {
          firstX = cx;
          firstY = cy;
        }
        if (cx > 0 && isOpenCandidate(curr - 1)) { openLabels[curr - 1] = lbl; queue[tail++] = curr - 1; }
        if (cx < w - 1 && isOpenCandidate(curr + 1)) { openLabels[curr + 1] = lbl; queue[tail++] = curr + 1; }
        if (cy > 0 && isOpenCandidate(curr - w)) { openLabels[curr - w] = lbl; queue[tail++] = curr - w; }
        if (cy < h - 1 && isOpenCandidate(curr + w)) { openLabels[curr + w] = lbl; queue[tail++] = curr + w; }
      }
      return { count: tail, minX, maxX, minY, maxY, firstX, firstY };
    };

    const minOpenPx = Math.max(220, Math.round(w * h * 0.0005));
    let nextOpenLbl = 1;
    for (let y = 6; y < h - 6; y += 3) {
      for (let x = 6; x < w - 6; x += 3) {
        const idx = y * w + x;
        if (isOpenCandidate(idx)) {
          const lbl = nextOpenLbl++;
          const comp = floodOpenComp(idx, lbl);
          if (comp.count < minOpenPx || comp.count > maxRoomAreaPx) continue;
          const bw = comp.maxX - comp.minX + 1;
          const bh = comp.maxY - comp.minY + 1;
          if (bw < 18 || bh < 18) continue;
          // Reject thin 1-2px perimeter ribbons around outer walls
          if (comp.count / (bw * bh) < 0.16) continue;

          // Must border at least 1 structural wall to be part of the building
          const nearWallIds = mergedWalls
            .filter((wl) => {
              const wMinX = Math.min(wl.x1, wl.x2);
              const wMaxX = Math.max(wl.x1, wl.x2);
              const wMinY = Math.min(wl.y1, wl.y2);
              const wMaxY = Math.max(wl.y1, wl.y2);
              return (
                wMaxX >= comp.minX - 24 &&
                wMinX <= comp.maxX + 24 &&
                wMaxY >= comp.minY - 24 &&
                wMinY <= comp.maxY + 24
              );
            })
            .map((wl) => wl.id);
          if (nearWallIds.length === 0) continue;

          // Prune thin <=3px exterior slivers/tails (e.g. narrow paper strips under adjacent walls)
          // while preserving the main open balcony body and its curved corners.
          const erodedComp = new Uint8Array(n);
          for (let cy = Math.max(1, comp.minY); cy <= Math.min(h - 2, comp.maxY); cy++) {
            for (let cx = Math.max(1, comp.minX); cx <= Math.min(w - 2, comp.maxX); cx++) {
              const cIdx = cy * w + cx;
              if (
                openLabels[cIdx] === lbl &&
                openLabels[cIdx - 1] === lbl &&
                openLabels[cIdx + 1] === lbl &&
                openLabels[cIdx - w] === lbl &&
                openLabels[cIdx + w] === lbl &&
                openLabels[cIdx - w - 1] === lbl &&
                openLabels[cIdx - w + 1] === lbl &&
                openLabels[cIdx + w - 1] === lbl &&
                openLabels[cIdx + w + 1] === lbl
              ) {
                erodedComp[cIdx] = 1;
              }
            }
          }
          // Dilate eroded core back by 1px inside original component so rounded corners stay crisp
          let coreFirstX = comp.firstX;
          let coreFirstY = comp.firstY;
          let coreCount = 0;
          let cMinX = w, cMaxX = 0, cMinY = h, cMaxY = 0;
          for (let cy = comp.minY; cy <= comp.maxY; cy++) {
            for (let cx = comp.minX; cx <= comp.maxX; cx++) {
              const cIdx = cy * w + cx;
              if (openLabels[cIdx] !== lbl) continue;
              const nearCore =
                erodedComp[cIdx] ||
                (cx > 0 && erodedComp[cIdx - 1]) ||
                (cx < w - 1 && erodedComp[cIdx + 1]) ||
                (cy > 0 && erodedComp[cIdx - w]) ||
                (cy < h - 1 && erodedComp[cIdx + w]);
              if (!nearCore) {
                openLabels[cIdx] = -1;
              } else {
                coreCount++;
                if (cx < cMinX) cMinX = cx;
                if (cx > cMaxX) cMaxX = cx;
                if (cy < cMinY) cMinY = cy;
                if (cy > cMaxY) cMaxY = cy;
                if (coreCount === 1 || cy < coreFirstY || (cy === coreFirstY && cx < coreFirstX)) {
                  coreFirstX = cx;
                  coreFirstY = cy;
                }
              }
            }
          }
          if (coreCount < minOpenPx) continue;

          const rawContour = traceComponentContour(openLabels, w, h, lbl, coreFirstX, coreFirstY);
          const curvedPoly = douglasPeuckerPx(rawContour, 1.4);
          if (curvedPoly.length < 3) continue;

          const cleanBW = cMaxX - cMinX + 1;
          const cleanBH = cMaxY - cMinY + 1;
          const polyCx = curvedPoly.reduce((s, p) => s + p[0], 0) / curvedPoly.length;
          const polyCy = curvedPoly.reduce((s, p) => s + p[1], 0) / curvedPoly.length;
          // Classify as 'enclosed' only if it's a large interior living/dining zone (> 5% of image)
          const isLargeInterior = coreCount > w * h * 0.05;
          rooms.push({
            id: isLargeInterior ? `room_${rooms.length + 1}` : `space_open_${rooms.length + 1}`,
            spaceType: isLargeInterior ? 'enclosed' : 'open',
            polygonPx: curvedPoly,
            areaPx: coreCount,
            widthPx: cleanBW,
            lengthPx: cleanBH,
            centerX: Number(polyCx.toFixed(1)),
            centerY: Number(polyCy.toFixed(1)),
            wallIds: nearWallIds,
            uncertain: false,
            confidence: 0.85,
          });
        }
      }
    }
  }

  // Match OCR Room Labels to polygons using containment + bbox overlap + bounded proximity (<=75px)
  const matchedLabelIndices = new Set<number>();
  const labelCounts = new Map<string, number>();

  const bboxOverlapRatio = (lbl: ParsedRoomLabel, r: RawRoomPolygon): number => {
    if (!lbl.bbox) return pointInPolygon(lbl.centerX, lbl.centerY, r.polygonPx) ? 1 : 0;
    const samplePts: [number, number][] = [
      [lbl.centerX, lbl.centerY],
      [lbl.bbox.x0, lbl.bbox.y0],
      [lbl.bbox.x1, lbl.bbox.y0],
      [lbl.bbox.x1, lbl.bbox.y1],
      [lbl.bbox.x0, lbl.bbox.y1],
    ];
    let inside = 0;
    for (const [px, py] of samplePts) {
      if (pointInPolygon(px, py, r.polygonPx)) inside++;
    }
    return inside / samplePts.length;
  };

  // Pass A: Direct polygon containment (collects all labels inside each room, supporting multi-zone open-plan rooms)
  for (const r of rooms) {
    const insideLabels: { idx: number; lbl: ParsedRoomLabel; overlap: number; matchConf: number }[] = [];
    for (let li = 0; li < roomLabels.length; li++) {
      const lbl = roomLabels[li];
      if (lbl.centerX < 0) continue;
      const inPoly = pointInPolygon(lbl.centerX, lbl.centerY, r.polygonPx);
      const overlap = bboxOverlapRatio(lbl, r);
      if (inPoly || overlap >= 0.5) {
        const d = Math.hypot(r.centerX - lbl.centerX, r.centerY - lbl.centerY);
        const normD = Math.min(1, d / Math.max(40, Math.hypot(r.widthPx, r.lengthPx) * 0.6));
        const matchConf = Number(Math.min(0.98, Math.max(0.72, 0.82 + overlap * 0.14 - normD * 0.08)).toFixed(2));
        insideLabels.push({ idx: li, lbl, overlap, matchConf });
      }
    }

    if (insideLabels.length === 1) {
      const item = insideLabels[0];
      matchedLabelIndices.add(item.idx);
      const base = item.lbl.label.trim();
      const count = (labelCounts.get(base.toUpperCase()) ?? 0) + 1;
      labelCounts.set(base.toUpperCase(), count);
      r.matchedLabel = {
        ...item.lbl,
        label: count > 1 ? `${base} ${count}` : base,
      };
      r.matchingConfidence = item.matchConf;
    } else if (insideLabels.length > 1) {
      // Combined / open-plan region containing multiple named zones (e.g., Drawing Room + Dining)
      insideLabels.forEach((it) => matchedLabelIndices.add(it.idx));
      const uniqueZones: { id: string; label: ParsedRoomLabel; confidence: number }[] = [];
      const seenNames = new Set<string>();
      for (const it of insideLabels) {
        const key = it.lbl.label.trim().toUpperCase();
        if (seenNames.has(key)) continue;
        seenNames.add(key);
        uniqueZones.push({
          id: `${r.id}_zone_${uniqueZones.length + 1}`,
          label: it.lbl,
          confidence: it.matchConf,
        });
      }
      r.zones = uniqueZones;
      r.multipleLabelsWarning = uniqueZones.length > 1;
      const combinedName = uniqueZones.map((z) => z.label.label.trim()).join(' & ');
      const avgMatch = Number(
        (uniqueZones.reduce((s, z) => s + z.confidence, 0) / uniqueZones.length).toFixed(2)
      );
      r.matchedLabel = {
        ...uniqueZones[0].label,
        label: combinedName,
        rawText: uniqueZones.map((z) => z.label.rawText).join(' + '),
      };
      r.matchingConfidence = avgMatch;
    }
  }

  const doesLineCrossWall = (x1: number, y1: number, x2: number, y2: number): boolean => {
    const steps = Math.max(6, Math.round(Math.hypot(x2 - x1, y2 - y1) / 3));
    let wallHits = 0;
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const px = Math.round(x1 + (x2 - x1) * t);
      const py = Math.round(y1 + (y2 - y1) * t);
      if (px >= 0 && px < w && py >= 0 && py < h && options.cleanWallMask[py * w + px]) {
        wallHits++;
      }
    }
    return wallHits >= 2;
  };

  // Pass B: Bounded proximity fallback (<=75px) for remaining unlabeled rooms,
  // strictly rejecting matches that cross a solid structural wall.
  for (let li = 0; li < roomLabels.length; li++) {
    if (matchedLabelIndices.has(li)) continue;
    const lbl = roomLabels[li];
    if (lbl.centerX < 0) continue;
    let target: RawRoomPolygon | undefined;
    let bestDist = 75;
    for (const r of rooms) {
      if (r.matchedLabel) continue;
      if (/BALCONY|TERRACE|WASH/i.test(lbl.label) && r.spaceType === 'enclosed') continue;
      const d = Math.hypot(r.centerX - lbl.centerX, r.centerY - lbl.centerY);
      if (d < bestDist && !doesLineCrossWall(lbl.centerX, lbl.centerY, r.centerX, r.centerY)) {
        bestDist = d;
        target = r;
      }
    }
    if (target) {
      matchedLabelIndices.add(li);
      const base = lbl.label.trim();
      const count = (labelCounts.get(base.toUpperCase()) ?? 0) + 1;
      labelCounts.set(base.toUpperCase(), count);
      target.matchedLabel = {
        ...lbl,
        label: count > 1 ? `${base} ${count}` : base,
      };
      target.matchingConfidence = Number(Math.max(0.48, 0.82 - bestDist / 180).toFixed(2));
    }
  }

  // OCR-guided fallback for any open space (e.g. Balcony) whose outer railing was too faint to enclose
  for (let li = 0; li < roomLabels.length; li++) {
    if (matchedLabelIndices.has(li)) continue;
    const lbl = roomLabels[li];
    if (lbl.centerX < 0) continue;
    if (!/BALCONY|TERRACE|FOYER|VESTIBULE|WASH/i.test(lbl.label)) continue;
    const alreadyCovered = rooms.some((r) => pointInPolygon(lbl.centerX, lbl.centerY, r.polygonPx));
    if (alreadyCovered) continue;

    // Anchor to nearest structural wall and build a proportional open-space polygon around the label
    let nearestWall: ReconstructedSegment | null = null;
    let bestD = 140;
    for (const wl of mergedWalls) {
      const dx = wl.x2 - wl.x1;
      const dy = wl.y2 - wl.y1;
      const lSq = dx * dx + dy * dy;
      const t = lSq < 1e-6 ? 0 : Math.max(0, Math.min(1, ((lbl.centerX - wl.x1) * dx + (lbl.centerY - wl.y1) * dy) / lSq));
      const d = Math.hypot(lbl.centerX - (wl.x1 + t * dx), lbl.centerY - (wl.y1 + t * dy));
      if (d < bestD) {
        bestD = d;
        nearestWall = wl;
      }
    }
    if (nearestWall) {
      matchedLabelIndices.add(li);
      let polyPx: Point2D[] | null = null;
      let areaPx = 0;
      let widthPx = 0;
      let lengthPx = 0;

      // Try local floor-vs-white-paper flood fill around the label so curved balconies & wash areas
      // keep their true curved outline even if envelopeMask had a gap.
      if (preprocessedGray && chroma) {
        let winMinX = Math.max(2, Math.round(lbl.centerX - 150));
        let winMaxX = Math.min(w - 3, Math.round(lbl.centerX + 150));
        let winMinY = Math.max(2, Math.round(lbl.centerY - 160));
        let winMaxY = Math.min(h - 3, Math.round(lbl.centerY + 160));
        let clampedLeft = false, clampedRight = false, clampedTop = false, clampedBot = false;
        if (nearestWall.orientation === 'v') {
          const wx = (nearestWall.x1 + nearestWall.x2) * 0.5;
          if (lbl.centerX >= wx) { winMinX = Math.max(winMinX, Math.round(wx + 2)); clampedLeft = true; }
          else { winMaxX = Math.min(winMaxX, Math.round(wx - 2)); clampedRight = true; }
        } else {
          const wy = (nearestWall.y1 + nearestWall.y2) * 0.5;
          if (lbl.centerY >= wy) { winMinY = Math.max(winMinY, Math.round(wy + 2)); clampedTop = true; }
          else { winMaxY = Math.min(winMaxY, Math.round(wy - 2)); clampedBot = true; }
        }
        const isBalcFloor = (idx: number) =>
          !closureGrid[idx] &&
          !(envelopeMask && envelopeMask[idx]) &&
          (preprocessedGray[idx] < 222 || chroma[idx] > 10);

        // Find seed near label center
        let seedIdx = -1;
        for (let r = 0; r <= 14 && seedIdx < 0; r += 2) {
          for (let dy = -r; dy <= r && seedIdx < 0; dy += 2) {
            for (let dx = -r; dx <= r && seedIdx < 0; dx += 2) {
              const sx = Math.round(lbl.centerX + dx);
              const sy = Math.round(lbl.centerY + dy);
              if (sx >= winMinX && sx <= winMaxX && sy >= winMinY && sy <= winMaxY) {
                const idx = sy * w + sx;
                if (isBalcFloor(idx)) seedIdx = idx;
              }
            }
          }
        }

        if (seedIdx >= 0) {
          const localMask = new Int32Array(n);
          const lq = new Int32Array(n);
          let lh = 0, lt = 0;
          lq[lt++] = seedIdx;
          localMask[seedIdx] = 1;
          let bMinX = w, bMaxX = 0, bMinY = h, bMaxY = 0;
          let fX = seedIdx % w, fY = (seedIdx - fX) / w;
          while (lh < lt) {
            const curr = lq[lh++];
            const cx = curr % w;
            const cy = (curr - cx) / w;
            if (cx < bMinX) bMinX = cx;
            if (cx > bMaxX) bMaxX = cx;
            if (cy < bMinY) bMinY = cy;
            if (cy > bMaxY) bMaxY = cy;
            if (cy < fY || (cy === fY && cx < fX)) { fX = cx; fY = cy; }
            if (cx > winMinX && localMask[curr - 1] === 0 && isBalcFloor(curr - 1)) { localMask[curr - 1] = 1; lq[lt++] = curr - 1; }
            if (cx < winMaxX && localMask[curr + 1] === 0 && isBalcFloor(curr + 1)) { localMask[curr + 1] = 1; lq[lt++] = curr + 1; }
            if (cy > winMinY && localMask[curr - w] === 0 && isBalcFloor(curr - w)) { localMask[curr - w] = 1; lq[lt++] = curr - w; }
            if (cy < winMaxY && localMask[curr + w] === 0 && isBalcFloor(curr + w)) { localMask[curr + w] = 1; lq[lt++] = curr + w; }
          }
          const leaked =
            (!clampedLeft && bMinX <= winMinX + 1) ||
            (!clampedRight && bMaxX >= winMaxX - 1) ||
            (!clampedTop && bMinY <= winMinY + 1) ||
            (!clampedBot && bMaxY >= winMaxY - 1);
          if (!leaked && lt >= 350 && bMaxX - bMinX >= 18 && bMaxY - bMinY >= 18) {
            const rawC = traceComponentContour(localMask, w, h, 1, fX, fY);
            const simp = douglasPeuckerPx(rawC, 1.4);
            if (simp.length >= 3) {
              polyPx = simp;
              areaPx = lt;
              widthPx = bMaxX - bMinX + 1;
              lengthPx = bMaxY - bMinY + 1;
            }
          }
        }
      }

      if (!polyPx) {
        const halfW = 72;
        const halfH = 44;
        let x0 = Math.max(4, Math.round(lbl.centerX - halfW));
        let x1 = Math.min(w - 4, Math.round(lbl.centerX + halfW));
        let y0 = Math.max(4, Math.round(lbl.centerY - halfH));
        let y1 = Math.min(h - 4, Math.round(lbl.centerY + halfH));
        if (nearestWall.orientation === 'v') {
          const wx = (nearestWall.x1 + nearestWall.x2) * 0.5;
          if (lbl.centerX >= wx) x0 = Math.max(x0, Math.round(wx + 2));
          else x1 = Math.min(x1, Math.round(wx - 2));
        } else {
          const wy = (nearestWall.y1 + nearestWall.y2) * 0.5;
          if (lbl.centerY >= wy) y0 = Math.max(y0, Math.round(wy + 2));
          else y1 = Math.min(y1, Math.round(wy - 2));
        }
        if (x1 - x0 < 16) x1 = Math.min(w - 4, x0 + 60);
        if (y1 - y0 < 16) y1 = Math.min(h - 4, y0 + 60);
        polyPx = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
        areaPx = (x1 - x0) * (y1 - y0);
        widthPx = x1 - x0;
        lengthPx = y1 - y0;
      }

      const base = lbl.label.trim();
      const count = (labelCounts.get(base.toUpperCase()) ?? 0) + 1;
      labelCounts.set(base.toUpperCase(), count);
      rooms.push({
        id: `space_open_${rooms.length + 1}`,
        spaceType: 'open',
        polygonPx: polyPx,
        areaPx,
        widthPx,
        lengthPx,
        centerX: lbl.centerX,
        centerY: lbl.centerY,
        wallIds: [nearestWall.id],
        uncertain: polyPx.length <= 4,
        confidence: polyPx.length > 4 ? 0.86 : 0.72,
        matchedLabel: {
          ...lbl,
          label: count > 1 ? `${base} ${count}` : base,
        },
        matchingConfidence: polyPx.length > 4 ? 0.86 : 0.72,
      });
    }
  }

  const unmatchedLabels = roomLabels.filter((_, li) => !matchedLabelIndices.has(li));

  // Match OCR Dimensions to polygons (preserving multiple dimensions in multi-zone open-plan rooms)
  const usedDimIndices = new Set<number>();
  for (let di = 0; di < dimensions.length; di++) {
    const dim = dimensions[di];
    const target = rooms.find((r) => pointInPolygon(dim.centerX, dim.centerY, r.polygonPx));
    if (target) {
      usedDimIndices.add(di);
      if (!target.matchedDim) {
        target.matchedDim = dim;
      }
      if (!target.zoneDims) target.zoneDims = [];
      target.zoneDims.push(dim);
    }
  }

  for (let di = 0; di < dimensions.length; di++) {
    if (usedDimIndices.has(di)) continue;
    const dim = dimensions[di];
    let target: RawRoomPolygon | undefined;
    let bestDist = 130;
    for (const r of rooms) {
      if (r.matchedDim) continue;
      const d = Math.hypot(r.centerX - dim.centerX, r.centerY - dim.centerY);
      if (d < bestDist) {
        bestDist = d;
        target = r;
      }
    }
    if (target) {
      target.matchedDim = dim;
      target.zoneDims = [dim];
    }
  }

  // Associate each dimension in multi-zone rooms with its closest functional zone
  for (const r of rooms) {
    if (!r.zones || r.zones.length === 0 || !r.zoneDims || r.zoneDims.length === 0) continue;
    for (const dim of r.zoneDims) {
      let bestZone = r.zones[0];
      let bestDist = Infinity;
      for (const z of r.zones) {
        if (z.matchedDim) continue;
        const d = Math.hypot(z.label.centerX - dim.centerX, z.label.centerY - dim.centerY);
        if (d < bestDist) {
          bestDist = d;
          bestZone = z;
        }
      }
      if (!bestZone.matchedDim) {
        bestZone.matchedDim = dim;
      }
    }
  }

  return { rooms, candidateCount, unmatchedLabels };
}
