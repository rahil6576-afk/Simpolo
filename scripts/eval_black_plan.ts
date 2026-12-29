import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  formatCanonicalRoomLabel,
  groupNearbyOcrDetections,
  isRoomKeyword,
  parseDimensionText,
  type ParsedDimension,
  type ParsedRoomLabel,
  type RawOcrBox,
} from '../src/engine/cv/ocrService.ts';
import { pointInPolygon, reconstructRoomPolygons } from '../src/engine/cv/roomReconstruction.ts';
import { reconstructWallNetwork } from '../src/engine/cv/wallReconstruction.ts';
import { reasonDimensionsAndScale } from '../src/engine/understanding/dimensionReasoning.ts';
import { computePolygonArea } from '../src/utils/geometry2d.ts';

const GT_PATH = path.resolve('tests/groundTruthBlackPlan.json');
const PYTHON_EXE = path.resolve('backend/.venv/Scripts/python.exe');
const DECODER_PY = path.resolve('scripts/decode_and_overlay.py');
const STAGES_PY = path.resolve('scripts/save_plan_stages.py');
const SCRATCH_DIR = path.resolve(
  'C:/Users/RAHIL SUTARIA/.gemini/antigravity/brain/f3ebb031-0269-4a6a-9ede-beb56ca2c64b/scratch'
);
const OUT_DIR = path.resolve(
  'C:/Users/RAHIL SUTARIA/.gemini/antigravity/brain/f3ebb031-0269-4a6a-9ede-beb56ca2c64b/stages_plan2_after'
);

const saveFlag = process.argv.includes('--save');

function distPointToSeg(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

async function main() {
  fs.mkdirSync(SCRATCH_DIR, { recursive: true });
  const gt = JSON.parse(fs.readFileSync(GT_PATH, 'utf-8'));

  const rgbaOut = path.join(SCRATCH_DIR, 'plan2_eval.rgba');
  const pngOut = path.join(SCRATCH_DIR, 'plan2_eval.png');
  const decodeJson = execFileSync(
    PYTHON_EXE,
    [DECODER_PY, '--mode', 'decode', '--img', gt.imagePath, '--max-dim', '1024', '--rgba-out', rgbaOut, '--png-out', pngOut],
    { encoding: 'utf-8' }
  );
  const { width: w, height: h, scaleFactor } = JSON.parse(decodeJson.trim());
  const rgbaBuf = fs.readFileSync(rgbaOut);
  const rgba = new Uint8ClampedArray(rgbaBuf.buffer, rgbaBuf.byteOffset, rgbaBuf.byteLength);

  const wallNet = reconstructWallNetwork(rgba, w, h);

  // Measure wall pixel-coverage recall & precision against ground-truth wallSpans
  const tol = 10;
  let gtSamples = 0;
  let gtHits = 0;
  for (const ws of gt.wallSpans) {
    const x1 = ws.x1 * w, y1 = ws.y1 * h, x2 = ws.x2 * w, y2 = ws.y2 * h;
    const steps = Math.max(5, Math.round(Math.hypot(x2 - x1, y2 - y1) / 8));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const sx = x1 + (x2 - x1) * t;
      const sy = y1 + (y2 - y1) * t;
      gtSamples++;
      if (wallNet.mergedWalls.some((pw) => distPointToSeg(sx, sy, pw.x1, pw.y1, pw.x2, pw.y2) <= tol)) {
        gtHits++;
      }
    }
  }
  let predSamples = 0;
  let predHits = 0;
  for (const pw of wallNet.mergedWalls) {
    const steps = Math.max(3, Math.round(Math.hypot(pw.x2 - pw.x1, pw.y2 - pw.y1) / 8));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const sx = pw.x1 + (pw.x2 - pw.x1) * t;
      const sy = pw.y1 + (pw.y2 - pw.y1) * t;
      predSamples++;
      if (gt.wallSpans.some((ws: { x1: number; y1: number; x2: number; y2: number }) => distPointToSeg(sx, sy, ws.x1 * w, ws.y1 * h, ws.x2 * w, ws.y2 * h) <= tol + 4)) {
        predHits++;
      }
    }
  }
  const wallRecall = gtSamples > 0 ? (gtHits / gtSamples) * 100 : 0;
  const wallPrecision = predSamples > 0 ? (predHits / predSamples) * 100 : 0;

  // Measure opening (door + window) recall against bridgedOpenings
  const opTol = 26;
  const matchedDoors = gt.doorCenters.filter((d: { x: number; y: number }) =>
    wallNet.bridgedOpenings.some((o) => {
      const cx = (o.x1 + o.x2) * 0.5;
      const cy = (o.y1 + o.y2) * 0.5;
      return Math.hypot(cx - d.x * w, cy - d.y * h) <= opTol;
    })
  );
  const matchedWins = gt.windowCenters.filter((wn: { x: number; y: number }) =>
    wallNet.bridgedOpenings.some((o) => {
      const cx = (o.x1 + o.x2) * 0.5;
      const cy = (o.y1 + o.y2) * 0.5;
      return Math.hypot(cx - wn.x * w, cy - wn.y * h) <= opTol;
    })
  );

  // OCR + Room Reconstruction
  const origDataUrl = `data:image/jpeg;base64,${fs.readFileSync(gt.imagePath).toString('base64')}`;
  let ocrDets: { text: string; bbox: number[]; center: number[]; confidence: number }[] = [];
  try {
    const r = await fetch('http://127.0.0.1:8000/ocr-infer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageDataUrl: origDataUrl }),
    });
    if (r.ok) {
      const j = await r.json();
      ocrDets = j.detections ?? [];
    }
  } catch {
    // ignore
  }
  const hasImperial = ocrDets.some((d) => /['′"″]/.test(d.text));
  const rawBoxes: RawOcrBox[] = [];
  const dimensions: ParsedDimension[] = [];
  for (const d of ocrDets) {
    const dim = parseDimensionText(d.text, { defaultImperial: hasImperial });
    if (dim) dimensions.push({ ...dim, rawText: d.text, centerX: d.center[0] * scaleFactor, centerY: d.center[1] * scaleFactor });
    rawBoxes.push({
      text: d.text,
      bbox: { x0: d.bbox[0] * scaleFactor, y0: d.bbox[1] * scaleFactor, x1: d.bbox[2] * scaleFactor, y1: d.bbox[3] * scaleFactor },
      cx: d.center[0] * scaleFactor,
      cy: d.center[1] * scaleFactor,
      confidence: d.confidence,
    });
  }
  const grouped = groupNearbyOcrDetections(rawBoxes);
  const roomLabels: ParsedRoomLabel[] = [];
  for (const g of grouped) {
    if (isRoomKeyword(g.text)) {
      roomLabels.push({ label: formatCanonicalRoomLabel(g.text), rawText: g.text, centerX: g.cx, centerY: g.cy, bbox: g.bbox, confidence: g.confidence });
    }
  }

  const { rooms } = reconstructRoomPolygons({
    width: w,
    height: h,
    cleanWallMask: wallNet.cleanWallMask,
    envelopeMask: wallNet.envelopeMask,
    mergedWalls: wallNet.mergedWalls,
    bridgedOpenings: wallNet.bridgedOpenings,
    roomLabels,
    dimensions,
    splitOpenZones: true,
    mergeUnlabeledSlivers: true,
  });

  const scaleRes = reasonDimensionsAndScale({
    rooms: rooms.map((rr) => ({
      roomId: rr.id,
      widthPx: rr.widthPx,
      lengthPx: rr.lengthPx,
      matchedDim: rr.matchedDim,
      isMultiZone: Boolean(rr.multipleLabelsWarning),
    })),
    fallbackPixelsPerMeter: 26,
    fallbackSource: 'fallback',
  });
  const ppm = scaleRes.pixelsPerMeter;

  console.log(`\n=== BLACK-WALL PLAN EVAL (${w}x${h}, ppm=${ppm.toFixed(2)}) ===`);
  console.log(`Walls: count=${wallNet.mergedWalls.length} | Recall=${wallRecall.toFixed(1)}% | Precision=${wallPrecision.toFixed(1)}%`);
  console.log(`Openings: count=${wallNet.bridgedOpenings.length} | Door Recall=${matchedDoors.length}/${gt.doorCenters.length} (${((matchedDoors.length / gt.doorCenters.length) * 100).toFixed(1)}%) | Window Recall=${matchedWins.length}/${gt.windowCenters.length} (${((matchedWins.length / gt.windowCenters.length) * 100).toFixed(1)}%)`);
  console.log(`Rooms: detected=${rooms.length} | expected=${gt.rooms.length}`);
  for (const gr of gt.rooms) {
    if (gr.expectedAreaSqM <= 0) continue;
    const gx = gr.normCenter[0] * w;
    const gy = gr.normCenter[1] * h;
    const match = rooms.find((r) => pointInPolygon(gx, gy, r.polygonPx));
    const areaSqM = match ? computePolygonArea(match.polygonPx.map(([x, y]) => [x / ppm, y / ppm])) : 0;
    const err = match ? (((areaSqM - gr.expectedAreaSqM) / gr.expectedAreaSqM) * 100).toFixed(1) : 'MISSED';
    console.log(`  - ${gr.name} (${gr.printedDim}): expected=${gr.expectedAreaSqM}m2 | det=${areaSqM.toFixed(2)}m2 | err=${err}% | name="${match?.matchedLabel?.label ?? 'NONE'}"`);
  }

  if (saveFlag) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const grayPath = path.join(SCRATCH_DIR, 'plan2_after_gray.bin');
    const cleanMaskPath = path.join(SCRATCH_DIR, 'plan2_after_mask.bin');
    fs.writeFileSync(grayPath, Buffer.from(wallNet.preprocessedGray));
    fs.writeFileSync(cleanMaskPath, Buffer.from(wallNet.cleanWallMask));
    const dataPath = path.join(SCRATCH_DIR, 'plan2_after_stages.json');
    fs.writeFileSync(
      dataPath,
      JSON.stringify({
        grayPath,
        cleanWallMaskPath: cleanMaskPath,
        walls: wallNet.mergedWalls,
        openings: wallNet.bridgedOpenings,
        rooms: rooms.map((r) => ({ id: r.id, name: r.matchedLabel?.label ?? 'Unlabeled', polygonPx: r.polygonPx })),
      })
    );
    execFileSync(PYTHON_EXE, [STAGES_PY, '--img', gt.imagePath, '--max-dim', '1024', '--data', dataPath, '--out-dir', OUT_DIR]);
    console.log(`Saved after-stages to ${OUT_DIR}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
