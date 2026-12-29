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
import { API_BASE_URL } from '../../utils/apiBase';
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
import { classifyHalfWallsAndRailings, fitCurvedWallChains } from './architecturalFeatures';
import {
  reasonDimensionsAndScale,
  validateRoomDimensionConsistency,
} from '../understanding/dimensionReasoning';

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
    const res = await fetch(`${API_BASE_URL}/cubicasa-infer`, {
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
    const resp = await fetch(`${API_BASE_URL}/curve-infer`, {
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
    const resp = await fetch(`${API_BASE_URL}/ocr-infer`, {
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
    const resp = await fetch(`${API_BASE_URL}/vector-pdf`, {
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
  rawClass?: string;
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

import { shouldRunCubiCasaAdaptive } from './adaptiveInference';
import { fuseArchitecturalDetections } from '../understanding/detectionFusion';
import type { ArchitecturalDetectionKind, DetectionCandidate, DetectionSource } from '../understanding/detectionRegistry';

async function fetchYoloAndSymbols(
  canvas: HTMLCanvasElement,
  img?: HTMLImageElement,
  skewDeg = 0
): Promise<YoloInferResponse> {
  try {
    let sendCanvas = canvas;
    let coordScale = 1;
    if (img && Math.abs(skewDeg) < 1.0 && Math.max(img.width, img.height) > Math.max(canvas.width, canvas.height)) {
      const yoloScale = Math.min(1, 2048 / Math.max(img.width, img.height));
      const yw = Math.max(canvas.width, Math.round(img.width * yoloScale));
      const yh = Math.max(canvas.height, Math.round(img.height * yoloScale));
      const hc = document.createElement('canvas');
      hc.width = yw;
      hc.height = yh;
      const hctx = hc.getContext('2d');
      if (hctx) {
        hctx.drawImage(img, 0, 0, yw, yh);
        sendCanvas = hc;
        coordScale = canvas.width / yw;
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const resp = await fetch(`${API_BASE_URL}/yolo-infer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageDataUrl: sendCanvas.toDataURL('image/png') }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return { yoloUsed: false, weightsPresent: false, detections: [] };
    const data = await resp.json();
    const rawDets = Array.isArray(data?.detections) ? data.detections : [];
    const scaledDets =
      coordScale === 1
        ? rawDets
        : rawDets.map((d: YoloInferResponse['detections'][number]) => ({
          ...d,
          bbox: [
            d.bbox[0] * coordScale,
            d.bbox[1] * coordScale,
            d.bbox[2] * coordScale,
            d.bbox[3] * coordScale,
          ] as [number, number, number, number],
          center: [d.center[0] * coordScale, d.center[1] * coordScale] as [number, number],
        }));
    return {
      yoloUsed: Boolean(data?.yoloUsed),
      weightsPresent: Boolean(data?.weightsPresent),
      detections: scaledDets,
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

  // 1. Run YOLO ONNX + CAD Symbols, RapidOCR, Curves, and Vector PDF in parallel first
  // so detected furniture (beds/sofas/tables) can be suppressed during wall reconstruction.
  const [rapidOcrDets, yoloResp, curveRes, vectorPdf] = await Promise.all([
    fetchRapidOcr(options.dataUrl, scaleFactor),
    fetchYoloAndSymbols(canvas, img, skewAngle),
    fetchCurvesAndDiagonals(canvas),
    fetchVectorPdf(options.rawPdfBuffer, options.pdfPageIndex ?? 0, w, h),
  ]);

  const furnitureBoxes = yoloResp.detections
    .filter((d) => d.type === 'furniture' && d.confidence >= 0.25)
    .map((d) => ({ bbox: d.bbox }));

  // 2. Preprocessing + Furniture-Aware Wall Network Reconstruction
  const wallNet = reconstructWallNetwork(rgba, w, h, { furnitureBoxes });

  // 3. Architectural OCR (Tesseract + RapidOCR + Vector PDF)
  const ocr = await runArchitecturalOCR(canvas, options.textHints ?? [], wallNet.cleanWallMask);

  // Adaptive CubiCasa5k selection based on opening coverage, wall fragmentation, and vector PDF evidence
  const yoloOpenings = yoloResp.detections.filter(
    (d) => d.type === 'door' || d.type === 'sliding_door' || d.type === 'window' || d.type === 'sliding_window'
  );
  const disconnectedCount = wallNet.mergedWalls.filter((wl) => wl.disconnected).length;
  const cubiDecision = shouldRunCubiCasaAdaptive({
    yoloWeightsPresent: yoloResp.weightsPresent,
    yoloOpeningCount: yoloOpenings.length,
    opencvOpeningCount: wallNet.bridgedOpenings.length,
    opencvWallCount: wallNet.mergedWalls.length,
    disconnectedWallCount: disconnectedCount,
    roomLabelCount: ocr.roomLabels.length,
    hasVectorPdf: Boolean(vectorPdf?.hasVectorGeometry),
    vectorWallCount: vectorPdf?.wallSegments.length ?? 0,
  });

  const cubiRes = cubiDecision.shouldRun
    ? await fetchCubiCasaPredictions(canvas)
    : { rooms: [], openings: [], wallSegments: [] };

  // Track disagreements & recover missed openings between CubiCasa and YOLO without duplicates
  const yoloCubiDisagreements: { x: number; y: number; yoloType: string; cubiType: string }[] = [];
  let cubiRecoveredOpenings = 0;
  for (const co of cubiRes.openings) {
    const [cx, cy] = co.center;
    const nearYolo = yoloOpenings.find((yd) => Math.hypot(yd.center[0] - cx, yd.center[1] - cy) <= 28);
    if (nearYolo) {
      const yBase = nearYolo.type === 'window' || nearYolo.type === 'sliding_window' ? 'window' : 'door';
      if (yBase !== co.type) {
        yoloCubiDisagreements.push({ x: cx, y: cy, yoloType: nearYolo.type, cubiType: co.type });
      }
    } else {
      cubiRecoveredOpenings++;
    }
  }

  // Fuse YOLO ONNX / CAD symbol opening detections (skipping duplicates against CubiCasa)
  for (const yd of yoloOpenings) {
    const yType = yd.type === 'window' || yd.type === 'sliding_window' ? 'window' : 'door';
    const dupCubi = cubiRes.openings.find(
      (co) => Math.hypot(co.center[0] - yd.center[0], co.center[1] - yd.center[1]) <= 24
    );
    if (dupCubi) {
      if (yd.confidence >= dupCubi.confidence) {
        dupCubi.type = yType;
        dupCubi.confidence = Math.max(dupCubi.confidence, yd.confidence);
      }
    } else {
      cubiRes.openings.push({
        type: yType,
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
    return hits / (steps + 1) >= 0.45;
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

  // Build unified DetectionCandidate list across CubiCasa, YOLO ONNX, CAD Symbols, Vector PDF, and OpenCV gaps
  const openingCandidates: DetectionCandidate[] = [];
  cubiRes.openings.forEach((co, idx) => {
    if (co.type !== 'door' && co.type !== 'window') return;
    if (co.type === 'door' && co.confidence < 0.42) return;
    if (co.type === 'window' && co.confidence < 0.3) return;
    openingCandidates.push({
      id: `cubi_op_${idx + 1}`,
      kind: co.type,
      bbox: co.bbox,
      center: co.center,
      rawConfidence: co.confidence,
      source: 'cubicasa',
    });
  });

  yoloOpenings.forEach((yd, idx) => {
    const src: DetectionSource =
      yd.source === 'cad_symbol_cv'
        ? 'cad_symbol_cv'
        : yd.source === 'yolo_onnx_tiled'
          ? 'yolo_onnx_tiled'
          : 'yolo_onnx';
    openingCandidates.push({
      id: `yolo_op_${idx + 1}`,
      kind: yd.type as ArchitecturalDetectionKind,
      bbox: yd.bbox,
      center: yd.center,
      rawConfidence: yd.confidence,
      source: src,
      rawClass: yd.rawClass,
    });
  });

  (vectorPdf?.openings ?? []).forEach((vo, idx) => {
    openingCandidates.push({
      id: `vec_op_${idx + 1}`,
      kind: vo.type === 'window' ? 'window' : 'door',
      bbox: vo.bbox,
      center: vo.center,
      rawConfidence: vo.confidence,
      source: 'vector_pdf',
    });
  });

  const { fused: fusedOpenings } = fuseArchitecturalDetections(openingCandidates);

  // Attach fused openings onto nearest structural wall if not already bridged by OpenCV gap analysis
  for (const fo of fusedOpenings) {
    const [cx, cy] = fo.center;
    const alreadyBridged = wallNet.bridgedOpenings.some(
      (bo) => Math.hypot((bo.x1 + bo.x2) / 2 - cx, (bo.y1 + bo.y2) / 2 - cy) <= 26
    );
    if (alreadyBridged) continue;
    const [bx0, by0, bx1, by1] = fo.bbox;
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
      const opType =
        fo.kind === 'window' || fo.kind === 'sliding_window' ? ('window' as const) : ('door' as const);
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

  const allDiagWalls: { x1: number; y1: number; x2: number; y2: number; thickness: number }[] = [
    ...wallNet.diagonalWalls,
  ];
  for (const dw of [
    ...curveRes.diagonalWalls,
    ...(vectorPdf?.wallSegments.filter((vw) => vw.orientation === 'diag') ?? []),
  ]) {
    // Reject any diagonal candidate that cuts right across a printed OCR room/dimension label
    const cutsTextLabel = [...ocr.roomLabels, ...ocr.dimensions].some((lbl) => {
      if (lbl.centerX < 0 || lbl.centerY < 0) return false;
      const dx = dw.x2 - dw.x1;
      const dy = dw.y2 - dw.y1;
      const lSq = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((lbl.centerX - dw.x1) * dx + (lbl.centerY - dw.y1) * dy) / lSq));
      return Math.hypot(lbl.centerX - (dw.x1 + dx * t), lbl.centerY - (dw.y1 + dy * t)) <= 12;
    });
    if (cutsTextLabel) continue;
    const dup = allDiagWalls.some(
      (ow) =>
        (Math.hypot(ow.x1 - dw.x1, ow.y1 - dw.y1) <= 12 && Math.hypot(ow.x2 - dw.x2, ow.y2 - dw.y2) <= 12) ||
        (Math.hypot(ow.x1 - dw.x2, ow.y1 - dw.y2) <= 12 && Math.hypot(ow.x2 - dw.x1, ow.y2 - dw.y1) <= 12)
    );
    if (!dup) allDiagWalls.push(dw);
  }
  const allCurvedPolylines: Point2D[][] = [
    ...(curveRes.curvedArcs ?? []).map((c) => c.points),
    ...(vectorPdf?.curvedPaths ?? []).map((c) => c.points),
  ];

  // 4. Planar Room & Open-Space Polygon Reconstruction
  const { rooms: rawRooms, candidateCount, unmatchedLabels } = reconstructRoomPolygons({
    width: w,
    height: h,
    mergedWalls: wallNet.mergedWalls,
    bridgedOpenings: wallNet.bridgedOpenings,
    cleanWallMask: wallNet.cleanWallMask,
    envelopeMask: wallNet.envelopeMask,
    preprocessedGray: wallNet.preprocessedGray,
    chroma: wallNet.chroma,
    thresholdDividers: wallNet.thresholdDividers,
    diagonalWalls: allDiagWalls,
    curvedPolylines: allCurvedPolylines,
    roomLabels: ocr.roomLabels,
    dimensions: ocr.dimensions,
  });

  // 5. Scale Calibration (User calibration line -> Robust OCR dimension reasoning -> Fallback)
  let fallbackPixelsPerMeter = 42;
  const fallbackSource = 'Estimated from building span (mark a known wall for exact scale)';

  if (wallNet.mergedWalls.length > 0) {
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
    fallbackPixelsPerMeter = spanPx / assumedSpanMeters;
  }

  const scaleReasoning = reasonDimensionsAndScale({
    rooms: rawRooms.map((rr) => ({
      roomId: rr.id,
      widthPx: rr.widthPx,
      lengthPx: rr.lengthPx,
      matchedDim: rr.matchedDim,
      isMultiZone: Boolean(rr.multipleLabelsWarning),
    })),
    calibrationLinePx: options.calibrationLinePx,
    knownWallMeters: options.knownWallMeters,
    scaleFactor,
    fallbackPixelsPerMeter,
    fallbackSource,
  });
  const pixelsPerMeter = scaleReasoning.pixelsPerMeter;
  const inferredScaleSource = scaleReasoning.scaleSource;

  // 6. Convert Rooms, Walls, and Openings into Canonical Image-Origin World Meters
  // (Preserving exact image origin [0, 0] so 2D overlays align 1:1 with the uploaded blueprint)
  const canonicalTransform = {
    imageWidthPx: w,
    imageHeightPx: h,
    pixelsPerMeter,
    rotationDeg: 0,
  };

  const openingWallIds = new Set(wallNet.bridgedOpenings.map((o) => o.wallId));
  const walls: WallData[] = wallNet.mergedWalls
    .filter((wl) => {
      if (!wl.disconnected || wl.isExterior || openingWallIds.has(wl.id)) return true;
      const lenM = Math.hypot(wl.x2 - wl.x1, wl.y2 - wl.y1) / pixelsPerMeter;
      return lenM >= 1.25;
    })
    .map((wl) => ({
      id: wl.id,
      start: imagePxToWorldMeters(wl.x1, wl.y1, canonicalTransform),
      end: imagePxToWorldMeters(wl.x2, wl.y2, canonicalTransform),
      thickness: Number(Math.max(0.1, Math.min(0.32, wl.thickness / pixelsPerMeter)).toFixed(2)),
      height: options.ceilingHeight,
      type: wl.isExterior ? 'exterior' : 'interior',
      source: 'auto',
      disconnected: wl.disconnected,
    }));

  // Fuse diagonal architectural walls from Residual PCA + OpenCV Hough + Vector PDF (must connect to wall network)
  allDiagWalls.slice(0, 24).forEach((dw, idx) => {
    const start = imagePxToWorldMeters(dw.x1, dw.y1, canonicalTransform);
    const end = imagePxToWorldMeters(dw.x2, dw.y2, canonicalTransform);
    if (Math.hypot(end[0] - start[0], end[1] - start[1]) < 0.55) return;
    const connectsToWall = walls.some((w) =>
      [w.start, w.end].some(
        (ep) => Math.hypot(ep[0] - start[0], ep[1] - start[1]) < 0.45 || Math.hypot(ep[0] - end[0], ep[1] - end[1]) < 0.45
      )
    );
    if (!connectsToWall) return;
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
    // Prevent unclosed 4-corner open-space blobs (e.g., Wash Area) from swallowing adjacent exterior white setbacks,
    // while preserving multi-vertex curved balcony outlines (polyM.length > 6).
    if (
      rr.spaceType === 'open' &&
      polyM.length <= 6 &&
      rr.matchedDim &&
      rr.matchedLabel &&
      rr.matchedLabel.centerX >= 0
    ) {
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

    const dimCheck = validateRoomDimensionConsistency(
      widthM,
      lengthM,
      rr.matchedDim,
      Boolean(rr.multipleLabelsWarning)
    );
    const dimensionDiscrepancy = dimCheck.discrepancyMessage;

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
        ocrDimensions: z.matchedDim
          ? {
            widthM: z.matchedDim.widthM,
            lengthM: z.matchedDim.lengthM,
            rawText: z.matchedDim.rawText,
          }
          : undefined,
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

  // Detect staircases ONLY on multi-floor plans or when OCR explicitly detects STAIR / UP / DN markers
  const hasStairMarker = ocr.roomLabels.some((l) => /STAIR|STAIRCASE|\bUP\b|\bDN\b/i.test(l.label));
  const staircases: StaircaseData[] =
    options.floors > 1 || hasStairMarker
      ? detectStaircases({
        neutralThinMask: wallNet.neutralThinMask,
        structuralMask: wallNet.cleanWallMask,
        preprocessedGray: wallNet.preprocessedGray,
        w,
        h,
        pixelsPerMeter,
        ceilingHeight: options.ceilingHeight,
        floors: options.floors,
        roomLabels: ocr.roomLabels,
      })
      : [];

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

  const { walls: curvedFittedWalls, curvedWallCount } = fitCurvedWallChains(walls);
  const {
    walls: finalWalls,
    halfWallCount,
    railingCount,
  } = classifyHalfWallsAndRailings(curvedFittedWalls, topology.rooms);

  const featureNote =
    curvedWallCount || halfWallCount || railingCount
      ? ` Features: ${curvedWallCount} curved, ${halfWallCount} half-wall(s), ${railingCount} railing(s).`
      : '';
  const cubiNote = cubiDecision.shouldRun
    ? ` CubiCasa (${cubiDecision.reason}): +${cubiRecoveredOpenings} opening(s), ${yoloCubiDisagreements.length} disagreement(s).`
    : '';
  let status: CVAnalysisResult['status'] = 'success';
  let summaryMessage = `Reconstructed ${topology.rooms.length} space(s), ${finalWalls.length} wall(s), ${classifiedOpenings.length} opening(s), and ${staircases.length} staircase(s) in ${processingMs}ms. ${inferredScaleSource}.${featureNote}${cubiNote}`;

  if (topology.rooms.length === 0 && finalWalls.length === 0) {
    status = 'manual_needed';
    summaryMessage =
      'Automatic detection could not isolate enclosed rooms from this drawing. Use Draw Room or Add Wall to trace over the plan.';
  } else if (topology.rooms.length === 0) {
    status = 'partial';
    summaryMessage = `Reconstructed ${finalWalls.length} connected wall(s), but room boundaries remain open. Bridge gaps with Add Wall or use Draw Room.`;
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
      walls: finalWalls,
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
