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
import { reconstructRoomPolygons } from '../src/engine/cv/roomReconstruction.ts';
import { reconstructWallNetwork } from '../src/engine/cv/wallReconstruction.ts';

const IMG_PATH =
  'C:/Users/RAHIL SUTARIA/.gemini/antigravity/brain/f3ebb031-0269-4a6a-9ede-beb56ca2c64b/.user_uploaded/media_1797847265217_fce0feff.jpg';
const PYTHON_EXE = path.resolve('backend/.venv/Scripts/python.exe');
const DECODER_PY = path.resolve('scripts/decode_and_overlay.py');
const STAGES_PY = path.resolve('scripts/save_plan_stages.py');
const SCRATCH_DIR = path.resolve(
  'C:/Users/RAHIL SUTARIA/.gemini/antigravity/brain/f3ebb031-0269-4a6a-9ede-beb56ca2c64b/scratch'
);
const OUT_DIR = path.resolve(
  'C:/Users/RAHIL SUTARIA/.gemini/antigravity/brain/f3ebb031-0269-4a6a-9ede-beb56ca2c64b/stages_plan2'
);

async function main() {
  fs.mkdirSync(SCRATCH_DIR, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const rgbaOut = path.join(SCRATCH_DIR, 'plan2.rgba');
  const pngOut = path.join(SCRATCH_DIR, 'plan2.png');
  const decodeJson = execFileSync(
    PYTHON_EXE,
    [DECODER_PY, '--mode', 'decode', '--img', IMG_PATH, '--max-dim', '1024', '--rgba-out', rgbaOut, '--png-out', pngOut],
    { encoding: 'utf-8' }
  );
  const { width: w, height: h, origWidth, origHeight, scaleFactor } = JSON.parse(decodeJson.trim());
  console.log(`Decoded plan2: orig=${origWidth}x${origHeight}, working=${w}x${h}, scale=${scaleFactor.toFixed(3)}`);

  const rgbaBuf = fs.readFileSync(rgbaOut);
  const rgba = new Uint8ClampedArray(rgbaBuf.buffer, rgbaBuf.byteOffset, rgbaBuf.byteLength);
  const wallNet = reconstructWallNetwork(rgba, w, h);

  // Save raw masks for inspection
  const grayPath = path.join(SCRATCH_DIR, 'plan2_gray.bin');
  const cleanWallMaskPath = path.join(SCRATCH_DIR, 'plan2_clean_mask.bin');
  const structuralMaskPath = path.join(SCRATCH_DIR, 'plan2_struct_mask.bin');
  fs.writeFileSync(grayPath, Buffer.from(wallNet.preprocessedGray));
  fs.writeFileSync(cleanWallMaskPath, Buffer.from(wallNet.cleanWallMask));
  if (wallNet.structuralMask) {
    fs.writeFileSync(structuralMaskPath, Buffer.from(wallNet.structuralMask));
  }

  let cleanOnes = 0;
  for (let i = 0; i < wallNet.cleanWallMask.length; i++) cleanOnes += wallNet.cleanWallMask[i];
  console.log(`cleanWallMask solid pixels: ${cleanOnes} (${((cleanOnes / (w * h)) * 100).toFixed(2)}%)`);
  console.log(`OpenCV mergedWalls: ${wallNet.mergedWalls.length} (disconnected: ${wallNet.mergedWalls.filter((wl) => wl.disconnected).length})`);
  console.log(`OpenCV bridgedOpenings: ${wallNet.bridgedOpenings.length}`);
  console.log(`medianWallThicknessPx: ${wallNet.medianWallThicknessPx}`);

  // Run OCR
  const origDataUrl = `data:image/jpeg;base64,${fs.readFileSync(IMG_PATH).toString('base64')}`;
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
  } catch (e) {
    console.log('OCR error:', e);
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
  console.log(`OCR: raw=${ocrDets.length}, roomLabels=${roomLabels.length}, dimensions=${dimensions.length}`);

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
  console.log(`Reconstructed rooms: ${rooms.length}`);
  for (const r of rooms) {
    console.log(`  - ${r.id}: ${r.matchedLabel?.label ?? 'Unlabeled'} (${r.spaceType}, areaPx=${Math.round(r.areaPx)})`);
  }

  const dataPath = path.join(SCRATCH_DIR, 'plan2_stages.json');
  fs.writeFileSync(
    dataPath,
    JSON.stringify({
      grayPath,
      cleanWallMaskPath,
      structuralMaskPath: wallNet.structuralMask ? structuralMaskPath : undefined,
      walls: wallNet.mergedWalls,
      openings: wallNet.bridgedOpenings,
      rooms: rooms.map((r) => ({ id: r.id, name: r.matchedLabel?.label ?? 'Unlabeled', polygonPx: r.polygonPx })),
    })
  );

  const stageOut = execFileSync(
    PYTHON_EXE,
    [STAGES_PY, '--img', IMG_PATH, '--max-dim', '1024', '--data', dataPath, '--out-dir', OUT_DIR],
    { encoding: 'utf-8' }
  );
  console.log('Stages saved:', stageOut.trim());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
