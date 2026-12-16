import type {
  ArchitecturalComponent,
  CVDiagnostics,
  ColumnData,
  FloorPlanModel,
  LiftData,
  OpeningData,
  Point2D,
  RoomData,
  StaircaseData,
  WallData,
} from '../../types';
import { isOutdoorSiteCategory } from '../../types';
import { imagePxToWorldMeters } from '../../utils/coordinateTransform';
import { computeInteriorLabelPoint, computePolygonArea, computePolygonBounds, isPointInPolygon2D } from '../../utils/geometry2d';
import { deskewCanvas, estimateSkewAngleDeg } from './deskew';
import {
  formatCanonicalRoomLabel,
  groupNearbyOcrDetections,
  isCommercialUnitCode,
  isRoomKeyword,
  parseDimensionText,
  runArchitecturalOCR,
} from './ocrService';
import { classifyArchitecturalPlan } from './planClassifier';
import { cleanPolygonVertices, isValidRoomPolygon } from './polygonValidation';
import { inferCategoryFromLabel, reconstructRoomPolygons } from './roomReconstruction';
import { classifyOpenings } from './slidingDoorDetector';
import { detectStaircases } from './staircaseDetector';
import { buildArchitecturalTopology } from './topologyGraph';
import { buildWallGraph } from './wallGraph';
import { detectStructuralColumns, reconstructWallNetwork } from './wallReconstruction';

export interface CVAnalysisResult {
  plan: FloorPlanModel;
  diagnostics: CVDiagnostics;
  status: 'success' | 'partial' | 'manual_needed';
  summaryMessage: string;
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load floor plan image'));
    img.src = dataUrl;
  });
}

function grayArrayToDataUrl(arr: Uint8Array, w: number, h: number, isBinary = false): string {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const imgData = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const v = isBinary ? (arr[i] ? 20 : 250) : arr[i];
    imgData.data[i * 4] = v;
    imgData.data[i * 4 + 1] = v;
    imgData.data[i * 4 + 2] = v;
    imgData.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
  return c.toDataURL('image/png');
}

interface CubiCasaRoomPred {
  id: string;
  cubiClass: string;
  polygonPx: Point2D[];
  areaPx: number;
  centerX: number;
  centerY: number;
  confidence: number;
}

interface CubiCasaWallSeg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness: number;
  orientation: 'h' | 'v';
  confidence: number;
}

interface CubiCasaOpeningPred {
  type: 'door' | 'window';
  bbox: [number, number, number, number];
  center: [number, number];
  confidence: number;
}

interface CubiCasaInferResponse {
  rooms: CubiCasaRoomPred[];
  wallSegments: CubiCasaWallSeg[];
  openings: CubiCasaOpeningPred[];
}

async function fetchCubiCasaPredictions(canvas: HTMLCanvasElement): Promise<CubiCasaInferResponse> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const res = await fetch('http://127.0.0.1:8000/cubicasa-infer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageDataUrl: canvas.toDataURL('image/png') }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return { rooms: [], wallSegments: [], openings: [] };
    const data = await res.json();
    return {
      rooms: Array.isArray(data?.rooms) ? data.rooms : [],
      wallSegments: Array.isArray(data?.wallSegments) ? data.wallSegments : [],
      openings: Array.isArray(data?.openings) ? data.openings : [],
    };
  } catch {
    return { rooms: [], wallSegments: [], openings: [] };
  }
}

interface RapidOcrDetection {
  text: string;
  confidence: number;
  bbox: [number, number, number, number];
  center: [number, number];
}

interface VectorPdfResult {
  hasVectorGeometry: boolean;
  wallSegments: { x1: number; y1: number; x2: number; y2: number; thickness: number; orientation: 'h' | 'v' | 'diag'; confidence: number }[];
  curvedPaths?: { points: [number, number][]; confidence: number }[];
  openings: { type: 'door' | 'window'; bbox: [number, number, number, number]; center: [number, number]; confidence: number }[];
  ocrDetections: RapidOcrDetection[];
}

interface CurveInferResult {
  diagonalWalls: { x1: number; y1: number; x2: number; y2: number; thickness: number; confidence: number }[];
  curvedArcs: { points: [number, number][]; arcLength: number; confidence: number }[];
}

async function fetchCurvesAndDiagonals(canvas: HTMLCanvasElement): Promise<CurveInferResult> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const resp = await fetch('http://127.0.0.1:8000/curve-infer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageDataUrl: canvas.toDataURL('image/png') }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return { diagonalWalls: [], curvedArcs: [] };
    const data = await resp.json();
    return {
      diagonalWalls: Array.isArray(data?.diagonalWalls) ? data.diagonalWalls : [],
      curvedArcs: Array.isArray(data?.curvedArcs) ? data.curvedArcs : [],
    };
  } catch {
    return { diagonalWalls: [], curvedArcs: [] };
  }
}

async function fetchRapidOcr(imageDataUrl: string, scaleFactor: number): Promise<RapidOcrDetection[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const resp = await fetch('http://127.0.0.1:8000/ocr-infer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageDataUrl }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return [];
    const data = await resp.json();
    const raw: RapidOcrDetection[] = Array.isArray(data?.detections) ? data.detections : [];
    if (Math.abs(scaleFactor - 1) < 1e-4) return raw;
    return raw.map((d) => ({
      ...d,
      bbox: [
        d.bbox[0] * scaleFactor,
        d.bbox[1] * scaleFactor,
        d.bbox[2] * scaleFactor,
        d.bbox[3] * scaleFactor,
      ],
      center: [d.center[0] * scaleFactor, d.center[1] * scaleFactor],
    }));
  } catch {
    return [];
  }
}

async function fetchVectorPdf(
  rawPdfBuffer: ArrayBuffer | undefined,
  pageIndex: number,
  w: number,
  h: number
): Promise<VectorPdfResult | null> {
  if (!rawPdfBuffer) return null;
  try {
    const bytes = new Uint8Array(rawPdfBuffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    const pdfBase64 = btoa(binary);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const resp = await fetch('http://127.0.0.1:8000/vector-pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pdfBase64, pageIndex, targetWidth: w, targetHeight: h }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

interface YoloSymbolDetection {
  type: string;
  bbox: [number, number, number, number];
  center: [number, number];
  confidence: number;
  source: string;
}

interface YoloInferResponse {
  yoloUsed: boolean;
  weightsPresent: boolean;
  detections: YoloSymbolDetection[];
}

async function fetchYoloAndSymbols(canvas: HTMLCanvasElement): Promise<YoloInferResponse> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const resp = await fetch('http://127.0.0.1:8000/yolo-infer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageDataUrl: canvas.toDataURL('image/png') }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return { yoloUsed: false, weightsPresent: false, detections: [] };
    const data = await resp.json();
    return {
      yoloUsed: Boolean(data?.yoloUsed),
      weightsPresent: Boolean(data?.weightsPresent),
      detections: Array.isArray(data?.detections) ? data.detections : [],
    };
  } catch {
    return { yoloUsed: false, weightsPresent: false, detections: [] };
  }
}

export async function analyzeFloorPlanImage(options: {
  dataUrl: string;
  planName: string;
  ceilingHeight: number;
  floors: number;
  knownWallMeters: number;
  calibrationLinePx: { start: [number, number]; end: [number, number] } | null;
  textHints?: string[];
  rawPdfBuffer?: ArrayBuffer;
  pdfPageIndex?: number;
}): Promise<CVAnalysisResult> {
  const t0 = performance.now();
  const img = await loadImage(options.dataUrl);

  // Normalize resolution to max 1024px so thin grey architectural lines remain crisp
  const maxDim = 1024;
  const scaleFactor = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(128, Math.round(img.width * scaleFactor));
  const h = Math.max(128, Math.round(img.height * scaleFactor));

  let canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, w, h);

  let rgba = ctx.getImageData(0, 0, w, h).data;
  const skewAngle = estimateSkewAngleDeg(rgba, w, h);
  if (Math.abs(skewAngle) >= 1.0) {
    canvas = deskewCanvas(canvas, skewAngle);
    rgba = canvas.getContext('2d')!.getImageData(0, 0, w, h).data;
  }

  // 1 & 2. Preprocessing + Wall Network Reconstruction
  const wallNet = reconstructWallNetwork(rgba, w, h);

  // 3. Architectural OCR (Tesseract + Full-Res Tiled RapidOCR ONNX) + YOLO ONNX + Curves + Vector PDF (parallel).
  // Automatically switches off CubiCasa5k when YOLO ONNX weights are present; falls back to CubiCasa only if YOLO weights are absent.
  const [ocr, rapidOcrDets, yoloResp, curveRes, vectorPdf] = await Promise.all([
    runArchitecturalOCR(canvas, options.textHints ?? [], wallNet.cleanWallMask),
    fetchRapidOcr(options.dataUrl, scaleFactor),
    fetchYoloAndSymbols(canvas),
    fetchCurvesAndDiagonals(canvas),
    fetchVectorPdf(options.rawPdfBuffer, options.pdfPageIndex ?? 0, w, h),
  ]);

  // Run CubiCasa5k only if YOLO ONNX + CAD symbols found fewer than 2 openings (e.g. colored/shaded residential plans)
  const cubiOpeningCount = yoloResp.detections.filter(
    (d) => d.type === 'door' || d.type === 'sliding_door' || d.type === 'window' || d.type === 'sliding_window'
  ).length;
  const cubiRes =
    yoloResp.weightsPresent && cubiOpeningCount >= 2
      ? { rooms: [], openings: [], wallSegments: [] }
      : await fetchCubiCasaPredictions(canvas);

  // Fuse YOLO ONNX / CAD symbol opening detections
  for (const yd of yoloResp.detections) {
    if (yd.type === 'door' || yd.type === 'sliding_door' || yd.type === 'window' || yd.type === 'sliding_window') {
      cubiRes.openings.push({
        type: yd.type === 'window' || yd.type === 'sliding_window' ? 'window' : 'door',
        bbox: yd.bbox,
        center: yd.center,
        confidence: yd.confidence,
      });
    }
  }

  // Merge high-accuracy RapidOCR (PaddleOCR ONNX) & Vector PDF text detections into ocr.roomLabels / ocr.dimensions
  const groupedExtraOcr = groupNearbyOcrDetections([
    ...rapidOcrDets,
    ...(vectorPdf?.ocrDetections ?? []),
  ]);
  for (const det of groupedExtraOcr) {
    if (!det.text || det.confidence < 0.45) continue;
    const cx = det.center[0];
    const cy = det.center[1];
    const dim = parseDimensionText(det.text);
    if (dim) {
      const dupDim = ocr.dimensions.some((d) => Math.hypot(d.centerX - cx, d.centerY - cy) <= 28);
      if (!dupDim) {
        ocr.dimensions.push({ ...dim, rawText: det.text, centerX: cx, centerY: cy });
      }
    }
    if (isRoomKeyword(det.text) || isCommercialUnitCode(det.text)) {
      const cleanLabel = formatCanonicalRoomLabel(det.text);
      const dupLbl = ocr.roomLabels.some(
        (l) => l.label === cleanLabel && Math.hypot(l.centerX - cx, l.centerY - cy) <= 32
      );
      if (!dupLbl) {
        ocr.roomLabels.push({
          label: cleanLabel,
          rawText: det.text,
          centerX: cx,
          centerY: cy,
          bbox: { x0: det.bbox[0], y0: det.bbox[1], x1: det.bbox[2], y1: det.bbox[3] },
          confidence: det.confidence,
        });
      }
    }
  }

  // Fuse Vector PDF openings & orthogonal walls when available
  if (vectorPdf?.hasVectorGeometry) {
    for (const vo of vectorPdf.openings) {
      cubiRes.openings.push(vo);
    }
    for (const vw of vectorPdf.wallSegments) {
      if (vw.orientation === 'diag') continue;
      const dup = wallNet.mergedWalls.some((ow) => {
        if (ow.orientation !== vw.orientation) return false;
        return vw.orientation === 'h'
          ? Math.abs(ow.y1 - vw.y1) <= 10 && Math.min(ow.x2, vw.x2) - Math.max(ow.x1, vw.x1) >= 14
          : Math.abs(ow.x1 - vw.x1) <= 10 && Math.min(ow.y2, vw.y2) - Math.max(ow.y1, vw.y1) >= 14;
      });
      if (!dup) {
        wallNet.mergedWalls.push({
          id: `vec_wall_${wallNet.mergedWalls.length + 1}`,
          x1: vw.x1,
          y1: vw.y1,
          x2: vw.x2,
          y2: vw.y2,
          thickness: vw.thickness,
          orientation: vw.orientation,
          isExterior: false,
          disconnected: false,
        });
      }
    }
  }

  const cubiRooms = cubiRes.rooms;

  // Fuse CubiCasa neural wall segments not already covered by OpenCV walls,
  // rejecting only long hallucinated CubiCasa walls (>110px) that span across empty bays/glass with <20% solid support.
  const hasSolidMaskSupport = (cw: { x1: number; y1: number; x2: number; y2: number; orientation: 'h' | 'v' }) => {
    const len = Math.hypot(cw.x2 - cw.x1, cw.y2 - cw.y1);
    if (len <= 110) return true;
    const steps = Math.max(8, Math.round(len / 3));
    let hits = 0;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = Math.round(cw.x1 + (cw.x2 - cw.x1) * t);
      const py = Math.round(cw.y1 + (cw.y2 - cw.y1) * t);
      let found = false;
      for (let d = -4; d <= 4 && !found; d++) {
        const sx = cw.orientation === 'h' ? px : px + d;
        const sy = cw.orientation === 'h' ? py + d : py;
        if (sx >= 0 && sx < w && sy >= 0 && sy < h && wallNet.cleanWallMask[sy * w + sx]) {
          found = true;
        }
      }
      if (found) hits++;
    }
    return hits / (steps + 1) >= 0.2;
  };

  let cubiWallIdx = 1;
  for (const cw of cubiRes.wallSegments) {
    if (cw.confidence < 0.45) continue;
    if (!hasSolidMaskSupport(cw)) continue;
    const isDup = wallNet.mergedWalls.some((ow) => {
      if (ow.orientation !== cw.orientation) return false;
      if (cw.orientation === 'h') {
        return (
          Math.abs(ow.y1 - cw.y1) <= 14 &&
          Math.min(ow.x2, cw.x2) - Math.max(ow.x1, cw.x1) >= 16
        );
      }
      return (
        Math.abs(ow.x1 - cw.x1) <= 14 &&
        Math.min(ow.y2, cw.y2) - Math.max(ow.y1, cw.y1) >= 16
      );
    });
    if (!isDup) {
      wallNet.mergedWalls.push({
        id: `cubi_wall_${cubiWallIdx++}`,
        x1: cw.x1,
        y1: cw.y1,
        x2: cw.x2,
        y2: cw.y2,
        thickness: cw.thickness,
        orientation: cw.orientation,
        isExterior: false,
        disconnected: false,
      });
    }
  }

  // Fuse CubiCasa detected doors & windows onto nearest structural wall if not already bridged
  for (const co of cubiRes.openings) {
    const isWindow = co.type === 'window';
    const isDoor = co.type === 'door';
    if (!isDoor && !isWindow) continue;
    if (isDoor && co.confidence < 0.42) continue;
    if (isWindow && co.confidence < 0.3) continue;
    const [cx, cy] = co.center;
    const alreadyBridged = wallNet.bridgedOpenings.some(
      (bo) => Math.hypot((bo.x1 + bo.x2) / 2 - cx, (bo.y1 + bo.y2) / 2 - cy) <= 28
    );
    if (alreadyBridged) continue;
    const [bx0, by0, bx1, by1] = co.bbox;
    const bw = Math.max(18, bx1 - bx0);
    const bh = Math.max(18, by1 - by0);
    const nearest = wallNet.mergedWalls.find((wl) => {
      const dx = wl.x2 - wl.x1;
      const dy = wl.y2 - wl.y1;
      const lSq = dx * dx + dy * dy;
      const t = lSq < 1e-6 ? 0 : Math.max(0, Math.min(1, ((cx - wl.x1) * dx + (cy - wl.y1) * dy) / lSq));
      return Math.hypot(cx - (wl.x1 + t * dx), cy - (wl.y1 + t * dy)) <= 24;
    });
    if (nearest) {
      const opType = isWindow ? ('window' as const) : ('door' as const);
      if (nearest.orientation === 'h') {
        wallNet.bridgedOpenings.push({
          x1: cx - bw / 2,
          y1: nearest.y1,
          x2: cx + bw / 2,
          y2: nearest.y1,
          widthPx: bw,
          type: opType,
          wallId: nearest.id,
        });
      } else {
        wallNet.bridgedOpenings.push({
          x1: nearest.x1,
          y1: cy - bh / 2,
          x2: nearest.x1,
          y2: cy + bh / 2,
          widthPx: bh,
          type: opType,
          wallId: nearest.id,
        });
      }
    }
  }

  // 4. Planar Room & Open-Space Polygon Reconstruction
  const { rooms: rawRooms, candidateCount, unmatchedLabels } = reconstructRoomPolygons({
    width: w,
    height: h,
    mergedWalls: wallNet.mergedWalls,
    bridgedOpenings: wallNet.bridgedOpenings,
    cleanWallMask: wallNet.cleanWallMask,
    envelopeMask: wallNet.envelopeMask,
    thresholdDividers: wallNet.thresholdDividers,
    roomLabels: ocr.roomLabels,
    dimensions: ocr.dimensions,
  });

  // 5. Scale Calibration (User calibration line -> OCR dimension inference -> Fallback)
  let pixelsPerMeter = 42;
  let inferredScaleSource = 'Estimated from building span (mark a known wall for exact scale)';

  if (options.calibrationLinePx) {
    const dx = (options.calibrationLinePx.end[0] - options.calibrationLinePx.start[0]) * scaleFactor;
    const dy = (options.calibrationLinePx.end[1] - options.calibrationLinePx.start[1]) * scaleFactor;
    const pxLen = Math.hypot(dx, dy);
    if (pxLen > 8 && options.knownWallMeters > 0.1) {
      pixelsPerMeter = pxLen / options.knownWallMeters;
      inferredScaleSource = `Calibrated from user wall line (${options.knownWallMeters} m)`;
    }
  } else {
    // Try automatic scale inference from OCR-matched rooms
    const scaleEstimates: number[] = [];
    for (const rr of rawRooms) {
      if (!rr.matchedDim) continue;
      const ocrMax = Math.max(rr.matchedDim.widthM, rr.matchedDim.lengthM);
      const ocrMin = Math.min(rr.matchedDim.widthM, rr.matchedDim.lengthM);
      const pxMax = Math.max(rr.widthPx, rr.lengthPx);
      const pxMin = Math.min(rr.widthPx, rr.lengthPx);
      if (ocrMax > 1 && ocrMin > 1) {
        scaleEstimates.push(pxMax / ocrMax, pxMin / ocrMin);
      }
    }
    if (scaleEstimates.length >= 1) {
      scaleEstimates.sort((a, b) => a - b);
      pixelsPerMeter = scaleEstimates[Math.floor(scaleEstimates.length / 2)];
      inferredScaleSource = `Auto-calibrated from ${Math.ceil(scaleEstimates.length / 2)} OCR room dimension(s)`;
    } else if (wallNet.mergedWalls.length > 0) {
      let minX = w,
        maxX = 0;
      wallNet.mergedWalls.forEach((wl) => {
        minX = Math.min(minX, wl.x1, wl.x2);
        maxX = Math.max(maxX, wl.x1, wl.x2);
      });
      const spanPx = Math.max(120, maxX - minX);
      const preClass = classifyArchitecturalPlan(ocr.roomLabels, []);
      const isCommercialOrSite =
        preClass.primaryCategory === 'commercial' ||
        preClass.primaryCategory === 'office' ||
        preClass.primaryCategory === 'industrial' ||
        preClass.primaryCategory === 'site_landscape' ||
        preClass.primaryCategory === 'mixed_use';
      const assumedSpanMeters = isCommercialOrSite ? 45 : Math.max(10, options.knownWallMeters * 2.8);
      pixelsPerMeter = spanPx / assumedSpanMeters;
    }
  }

  // 6. Convert Rooms, Walls, and Openings into Canonical Image-Origin World Meters
  // (Preserving exact image origin [0, 0] so 2D overlays align 1:1 with the uploaded blueprint)
  const canonicalTransform = {
    imageWidthPx: w,
    imageHeightPx: h,
    pixelsPerMeter,
    rotationDeg: 0,
  };

  const walls: WallData[] = wallNet.mergedWalls.map((wl) => ({
    id: wl.id,
    start: imagePxToWorldMeters(wl.x1, wl.y1, canonicalTransform),
    end: imagePxToWorldMeters(wl.x2, wl.y2, canonicalTransform),
    thickness: Number(Math.max(0.1, Math.min(0.32, wl.thickness / pixelsPerMeter)).toFixed(2)),
    height: options.ceilingHeight,
    type: wl.isExterior ? 'exterior' : 'interior',
    source: 'auto',
    disconnected: wl.disconnected,
  }));

  // Fuse diagonal architectural walls from OpenCV Hough + Vector PDF
  const diagSources = [
    ...curveRes.diagonalWalls,
    ...(vectorPdf?.wallSegments.filter((vw) => vw.orientation === 'diag') ?? []),
  ];
  diagSources.slice(0, 24).forEach((dw, idx) => {
    const start = imagePxToWorldMeters(dw.x1, dw.y1, canonicalTransform);
    const end = imagePxToWorldMeters(dw.x2, dw.y2, canonicalTransform);
    if (Math.hypot(end[0] - start[0], end[1] - start[1]) < 0.8) return;
    walls.push({
      id: `diag_wall_${idx + 1}`,
      start,
      end,
      thickness: Number(Math.max(0.12, Math.min(0.32, dw.thickness / pixelsPerMeter)).toFixed(2)),
      height: options.ceilingHeight,
      type: 'exterior',
      source: 'auto',
    });
  });

  // Fuse sampled Bezier curves from Vector PDFs as curved railing/boundary segments
  (vectorPdf?.curvedPaths ?? []).slice(0, 20).forEach((cp, cIdx) => {
    for (let i = 0; i < cp.points.length - 1; i++) {
      const sPt = imagePxToWorldMeters(cp.points[i][0], cp.points[i][1], canonicalTransform);
      const ePt = imagePxToWorldMeters(cp.points[i + 1][0], cp.points[i + 1][1], canonicalTransform);
      if (Math.hypot(ePt[0] - sPt[0], ePt[1] - sPt[1]) < 0.15) continue;
      walls.push({
        id: `vec_curve_${cIdx}_${i}`,
        start: sPt,
        end: ePt,
        thickness: 0.08,
        height: 1.05,
        type: 'exterior',
        source: 'auto',
        isRailing: true,
      });
    }
  });

  const openings: OpeningData[] = wallNet.bridgedOpenings.map((op, idx) => {
    const parentWall = wallNet.mergedWalls.find((wl) => wl.id === op.wallId);
    const offsetPx = parentWall
      ? Math.hypot((op.x1 + op.x2) / 2 - parentWall.x1, (op.y1 + op.y2) / 2 - parentWall.y1)
      : op.widthPx / 2;
    return {
      id: `op_auto_${idx + 1}`,
      type: op.type,
      wallId: op.wallId,
      offsetMeters: Number((offsetPx / pixelsPerMeter).toFixed(2)),
      width: Number(Math.max(0.7, Math.min(2.2, op.widthPx / pixelsPerMeter)).toFixed(2)),
      height: op.type === 'door' ? 2.1 : 1.3,
      sillHeight: op.type === 'door' ? 0 : 0.9,
      source: 'auto',
    };
  });

  const rooms: RoomData[] = [];
  let invalidPolygonCount = 0;
  for (let i = 0; i < rawRooms.length; i++) {
    const rr = rawRooms[i];
    let polyM: Point2D[] = cleanPolygonVertices(
      rr.polygonPx.map(([px, py]) => [
        Number((px / pixelsPerMeter).toFixed(2)),
        Number((py / pixelsPerMeter).toFixed(2)),
      ])
    );
    let validation = isValidRoomPolygon(polyM);
    if (!validation.valid) {
      // Fallback to clean bounding rectangle from the detected region instead of dropping the room floor
      const bFallback = computePolygonBounds(polyM);
      if (bFallback.width >= 0.5 && bFallback.length >= 0.5) {
        polyM = [
          [Number(bFallback.minX.toFixed(2)), Number(bFallback.minY.toFixed(2))],
          [Number(bFallback.maxX.toFixed(2)), Number(bFallback.minY.toFixed(2))],
          [Number(bFallback.maxX.toFixed(2)), Number(bFallback.maxY.toFixed(2))],
          [Number(bFallback.minX.toFixed(2)), Number(bFallback.maxY.toFixed(2))],
        ];
        validation = isValidRoomPolygon(polyM);
      }
      if (!validation.valid) {
        invalidPolygonCount++;
        continue;
      }
    }
    // Prevent unclosed open spaces (e.g., Wash Area) from swallowing adjacent exterior white setbacks
    if (rr.spaceType === 'open' && rr.matchedDim && rr.matchedLabel && rr.matchedLabel.centerX >= 0) {
      const bOpen = computePolygonBounds(polyM);
      const lblX = rr.matchedLabel.centerX / pixelsPerMeter;
      const lblY = rr.matchedLabel.centerY / pixelsPerMeter;
      // Pick orientation of matchedDim that best fits the open space's aspect
      const sameOrient = bOpen.width >= bOpen.length;
      const targetW = sameOrient
        ? Math.max(rr.matchedDim.widthM, rr.matchedDim.lengthM)
        : Math.min(rr.matchedDim.widthM, rr.matchedDim.lengthM);
      const targetL = sameOrient
        ? Math.min(rr.matchedDim.widthM, rr.matchedDim.lengthM)
        : Math.max(rr.matchedDim.widthM, rr.matchedDim.lengthM);
      if (bOpen.width > targetW * 1.45 || bOpen.length > targetL * 1.45) {
        const clampedW = Math.min(bOpen.width, targetW);
        const clampedL = Math.min(bOpen.length, targetL);
        const anchorLeft = Math.abs(lblX - bOpen.minX) <= Math.abs(bOpen.maxX - lblX);
        const anchorTop = Math.abs(lblY - bOpen.minY) <= Math.abs(bOpen.maxY - lblY);
        const minX = anchorLeft ? bOpen.minX : bOpen.maxX - clampedW;
        const maxX = minX + clampedW;
        const minY = anchorTop ? bOpen.minY : bOpen.maxY - clampedL;
        const maxY = minY + clampedL;
        polyM = [
          [Number(minX.toFixed(2)), Number(minY.toFixed(2))],
          [Number(maxX.toFixed(2)), Number(minY.toFixed(2))],
          [Number(maxX.toFixed(2)), Number(maxY.toFixed(2))],
          [Number(minX.toFixed(2)), Number(maxY.toFixed(2))],
        ];
      }
    }

    const areaSqM = Number(computePolygonArea(polyM).toFixed(2));

    const bounds = computePolygonBounds(polyM);
    const widthM = Number(bounds.width.toFixed(2));
    const lengthM = Number(bounds.length.toFixed(2));

    const matchedLabel = rr.matchedLabel?.label?.trim();
    const cubiMatch = cubiRooms.find(
      (cr) =>
        cr.cubiClass !== 'Other rooms' &&
        isPointInPolygon2D(cr.centerX / pixelsPerMeter, cr.centerY / pixelsPerMeter, polyM)
    );
    let labelText = matchedLabel ?? '';
    let isAmbiguous = false;
    if (!labelText && cubiMatch && cubiMatch.confidence >= 0.65) {
      labelText = cubiMatch.cubiClass === 'Outdoor' ? 'Balcony / Outdoor' : cubiMatch.cubiClass;
      isAmbiguous = true;
    } else if (!labelText) {
      isAmbiguous = true;
      if (rr.spaceType === 'open') {
        const openCount = rooms.filter((r) => r.spaceType === 'open' && !r.ocrLabel).length + 1;
        labelText = `Open Space ${openCount}`;
      } else {
        const unlabeledCount = rooms.filter((r) => r.spaceType !== 'open' && !r.ocrLabel).length + 1;
        labelText = `Unlabeled Space ${unlabeledCount}`;
      }
    }
    const category =
      matchedLabel || (cubiMatch && cubiMatch.confidence >= 0.65)
        ? inferCategoryFromLabel(labelText, areaSqM, rr.spaceType)
        : 'other';

    let dimensionDiscrepancy: string | undefined;
    if (rr.matchedDim) {
      const calcSorted = [widthM, lengthM].sort((a, b) => a - b);
      const ocrSorted = [rr.matchedDim.widthM, rr.matchedDim.lengthM].sort((a, b) => a - b);
      const errW = Math.abs(calcSorted[0] - ocrSorted[0]) / Math.max(0.5, ocrSorted[0]);
      const errL = Math.abs(calcSorted[1] - ocrSorted[1]) / Math.max(0.5, ocrSorted[1]);
      if (errW > 0.18 || errL > 0.18) {
        dimensionDiscrepancy = `OCR "${rr.matchedDim.rawText}" (${ocrSorted[0]}m×${ocrSorted[1]}m) differs from polygon (${calcSorted[0]}m×${calcSorted[1]}m)`;
      }
    }

    rooms.push({
      id: `room_${rooms.length + 1}`,
      name: labelText,
      category,
      spaceType: rr.spaceType,
      polygon: polyM,
      labelPosition: computeInteriorLabelPoint(polyM),
      width: widthM,
      length: lengthM,
      areaSqM,
      wallIds: rr.wallIds,
      doorIds: [],
      windowIds: [],
      confidence: rr.confidence,
      ocrText: rr.matchedLabel?.rawText,
      ocrConfidence: rr.matchedLabel?.confidence,
      matchingConfidence: rr.matchingConfidence,
      detectionSource: [
        ...(cubiRooms.length > 0 ? (['cubicasa'] as const) : []),
        'opencv' as const,
        ...(rr.matchedLabel ? (['ocr'] as const) : []),
      ],
      verified: false,
      verificationStatus: !validation.valid
        ? 'needs_correction'
        : rr.uncertain || isAmbiguous || Boolean(dimensionDiscrepancy) || Boolean(rr.multipleLabelsWarning)
          ? 'review_required'
          : 'verified',
      zones: rr.zones?.map((z) => ({
        id: z.id,
        name: z.label.label,
        category: inferCategoryFromLabel(z.label.label, areaSqM, rr.spaceType),
        ocrText: z.label.rawText,
        position: [
          Number((z.label.centerX / pixelsPerMeter).toFixed(2)),
          Number((z.label.centerY / pixelsPerMeter).toFixed(2)),
        ],
        confidence: z.confidence,
      })),
      multipleLabelsWarning: rr.multipleLabelsWarning,
      source: 'auto',
      uncertain: rr.uncertain || isAmbiguous || Boolean(dimensionDiscrepancy),
      ocrLabel: rr.matchedLabel?.rawText,
      ocrDimensions: rr.matchedDim
        ? {
          widthM: rr.matchedDim.widthM,
          lengthM: rr.matchedDim.lengthM,
          rawText: rr.matchedDim.rawText,
        }
        : undefined,
      dimensionDiscrepancy,
    });
  }

  // Generate low 1.05m architectural balcony railings along outer edges of open spaces
  // where no full-height structural wall exists
  for (const r of rooms) {
    if (r.spaceType !== 'open' || r.polygon.length < 3) continue;
    for (let i = 0; i < r.polygon.length; i++) {
      const p1 = r.polygon[i];
      const p2 = r.polygon[(i + 1) % r.polygon.length];
      const segLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      if (segLen < 0.35) continue;
      const mx = (p1[0] + p2[0]) / 2;
      const mz = (p1[1] + p2[1]) / 2;
      const nearFullWall = walls.some((wl) => {
        if (wl.isRailing) return false;
        const dx = wl.end[0] - wl.start[0];
        const dz = wl.end[1] - wl.start[1];
        const lSq = dx * dx + dz * dz;
        const t = lSq < 1e-6 ? 0 : Math.max(0, Math.min(1, ((mx - wl.start[0]) * dx + (mz - wl.start[1]) * dz) / lSq));
        return Math.hypot(mx - (wl.start[0] + t * dx), mz - (wl.start[1] + t * dz)) < 0.45;
      });
      if (!nearFullWall) {
        walls.push({
          id: `railing_${r.id}_${i}`,
          start: p1,
          end: p2,
          thickness: 0.08,
          height: 1.05,
          type: 'exterior',
          source: 'auto',
          isRailing: true,
        });
      }
    }
  }

  // Classify openings (hinged door, sliding door, sliding window, window, open passage)
  const classifiedOpenings = classifyOpenings({
    openings,
    walls,
    rooms,
    neutralThinMask: wallNet.neutralThinMask,
    width: w,
    height: h,
    pixelsPerMeter,
  });

  // Classify architectural plan (residential / commercial / office / industrial / site_landscape / mixed_use)
  const planClassification = classifyArchitecturalPlan(
    ocr.roomLabels,
    rooms.map((r) => r.category)
  );

  // Tag outdoor/site spaces and indoor circulation spaces accurately so outdoor sites are never treated as indoor rooms or balconies
  for (const r of rooms) {
    if (isOutdoorSiteCategory(r.category)) {
      r.spaceType = 'outdoor_site';
    } else if (
      r.spaceType !== 'open' &&
      (r.category === 'corridor' || r.category === 'hallway' || r.category === 'lift_lobby')
    ) {
      r.spaceType = 'circulation';
    }
  }

  // Extract lifts from rooms classified as 'lift'
  const lifts: LiftData[] = rooms
    .filter((r) => r.category === 'lift')
    .map((r, idx) => {
      const bounds = computePolygonBounds(r.polygon);
      return {
        id: `lift_${idx + 1}`,
        label: r.name || `Lift ${idx + 1}`,
        polygon: r.polygon,
        center: computeInteriorLabelPoint(r.polygon),
        widthMeters: Number(bounds.width.toFixed(2)),
        lengthMeters: Number(bounds.length.toFixed(2)),
        associatedRoomIds: r.adjacentRoomIds ?? [],
        confidence: r.confidence,
        source: 'auto',
      };
    });

  // Extract structural columns when commercial/site/mixed-use or general pillars are present
  const detectedCols = detectStructuralColumns(wallNet.cleanWallMask, w, h);
  const columns: ColumnData[] = detectedCols.slice(0, 64).map((col, idx) => {
    const [cx, cz] = imagePxToWorldMeters(col.centerX, col.centerY, {
      imageWidthPx: w,
      imageHeightPx: h,
      pixelsPerMeter,
      rotationDeg: 0,
    });
    return {
      id: `col_${idx + 1}`,
      center: [Number(cx.toFixed(2)), Number(cz.toFixed(2))],
      widthMeters: Number(Math.max(0.2, col.widthPx / pixelsPerMeter).toFixed(2)),
      depthMeters: Number(Math.max(0.2, col.heightPx / pixelsPerMeter).toFixed(2)),
      shape: 'rectangular',
      confidence: col.confidence,
      source: 'auto',
    };
  });

  // Detect staircases from parallel evenly-spaced tread lines + OCR markers
  const staircases: StaircaseData[] = detectStaircases({
    neutralThinMask: wallNet.neutralThinMask,
    structuralMask: wallNet.cleanWallMask,
    preprocessedGray: wallNet.preprocessedGray,
    w,
    h,
    pixelsPerMeter,
    ceilingHeight: options.ceilingHeight,
    floors: options.floors,
    roomLabels: ocr.roomLabels,
  });

  // Build explicit Architectural Topology Graph & Planar Wall Graph
  const topology = buildArchitecturalTopology({
    rooms,
    openings: classifiedOpenings,
    staircases,
  });
  const wallGraph = buildWallGraph(walls, classifiedOpenings);

  // Build Architectural Component Layer (doors, windows, balcony railings, exterior boundaries)
  const components: ArchitecturalComponent[] = [
    ...classifiedOpenings.map((op) => {
      const parent = walls.find((wl) => wl.id === op.wallId);
      const pos: Point2D = parent
        ? [
          Number(
            (
              parent.start[0] +
              ((parent.end[0] - parent.start[0]) * op.offsetMeters) /
              Math.max(0.1, Math.hypot(parent.end[0] - parent.start[0], parent.end[1] - parent.start[1]))
            ).toFixed(2)
          ),
          Number(
            (
              parent.start[1] +
              ((parent.end[1] - parent.start[1]) * op.offsetMeters) /
              Math.max(0.1, Math.hypot(parent.end[0] - parent.start[0], parent.end[1] - parent.start[1]))
            ).toFixed(2)
          ),
        ]
        : [0, 0];
      return {
        id: `comp_${op.id}`,
        type: (op.type === 'sliding_door' || op.type === 'open_passage' ? 'door' : op.type === 'sliding_window' ? 'window' : op.type) as ArchitecturalComponent['type'],
        position: pos,
        width: op.width,
        length: op.height,
        orientationDeg: parent
          ? Math.round((Math.atan2(parent.end[1] - parent.start[1], parent.end[0] - parent.start[0]) * 180) / Math.PI)
          : 0,
        associatedRoomIds: op.connectedRoomIds ?? topology.rooms.filter((r) => r.wallIds.includes(op.wallId)).map((r) => r.id),
        confidence: 0.85,
      };
    }),
    ...topology.rooms
      .filter((r) => r.spaceType === 'open')
      .map((r) => ({
        id: `comp_railing_${r.id}`,
        type: 'balcony_railing' as const,
        position: r.polygon[0] ?? ([0, 0] as Point2D),
        width: r.width,
        length: r.length,
        orientationDeg: 0,
        associatedRoomIds: [r.id],
        confidence: r.confidence,
      })),
    ...columns.map((c) => ({
      id: `comp_${c.id}`,
      type: 'column' as const,
      position: c.center,
      width: c.widthMeters,
      length: c.depthMeters,
      orientationDeg: 0,
      associatedRoomIds: [],
      confidence: c.confidence,
    })),
  ];

  const processingMs = Math.round(performance.now() - t0);
  const uncertainCount = topology.rooms.filter((r) => r.uncertain).length;

  const diagnostics: CVDiagnostics = {
    normalizedWidth: w,
    normalizedHeight: h,
    originalDataUrl: canvas.toDataURL('image/png'),
    preprocessedDataUrl: grayArrayToDataUrl(wallNet.preprocessedGray, w, h, false),
    thresholdDataUrl: grayArrayToDataUrl(wallNet.cleanWallMask, w, h, true),
    rawSegments: wallNet.rawSegments,
    mergedSegments: wallNet.mergedWalls.map(({ x1, y1, x2, y2, thickness }) => ({
      x1,
      y1,
      x2,
      y2,
      thickness,
    })),
    ocrTokens: ocr.tokens.map(({ text, bbox, confidence, kind }) => ({
      text,
      bbox,
      confidence,
      kind,
    })),
    unmatchedRoomLabels: unmatchedLabels.map(({ label, rawText, centerX, centerY, confidence }) => ({
      label,
      rawText,
      centerX,
      centerY,
      confidence,
    })),
    metrics: {
      rawFragmentCount: wallNet.rawSegments.length,
      mergedWallCount: walls.length,
      duplicatesRemoved: wallNet.duplicatesRemoved,
      furnitureFragmentsFiltered: wallNet.furnitureFragmentsFiltered,
      roomCandidateCount: candidateCount,
      validRoomCount: topology.rooms.length,
      invalidPolygonCount,
      uncertainRegionCount: uncertainCount,
      detectedOpeningCount: classifiedOpenings.length,
      processingMs,
      inferredScaleSource,
    },
  };

  let status: CVAnalysisResult['status'] = 'success';
  let summaryMessage = `Reconstructed ${topology.rooms.length} space(s), ${walls.length} wall(s), ${classifiedOpenings.length} opening(s), and ${staircases.length} staircase(s) in ${processingMs}ms. ${inferredScaleSource}.`;

  if (topology.rooms.length === 0 && walls.length === 0) {
    status = 'manual_needed';
    summaryMessage =
      'Automatic detection could not isolate enclosed rooms from this drawing. Use Draw Room or Add Wall to trace over the plan.';
  } else if (topology.rooms.length === 0) {
    status = 'partial';
    summaryMessage = `Reconstructed ${walls.length} connected wall(s), but room boundaries remain open. Bridge gaps with Add Wall or use Draw Room.`;
  }

  return {
    plan: {
      id: `plan-${Date.now()}`,
      name: options.planName.replace(/\.[^.]+$/, ''),
      ceilingHeight: options.ceilingHeight,
      floors: options.floors,
      unitSystem: 'meters',
      planCategories: planClassification.categories,
      rooms: topology.rooms,
      walls,
      openings: classifiedOpenings,
      staircases,
      lifts,
      columns,
      topologyEdges: topology.edges,
      wallGraph,
      components,
      deskewAngleDeg: skewAngle,
      pixelsPerMeter,
      sourceImageWidth: w,
      sourceImageHeight: h,
      originalImageWidth: img.width,
      originalImageHeight: img.height,
    },
    diagnostics,
    status,
    summaryMessage,
  };
}
