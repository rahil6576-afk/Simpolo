import { createWorker, PSM } from 'tesseract.js';

export interface OcrToken {
  text: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  centerX: number;
  centerY: number;
  confidence: number;
  kind: 'room' | 'dimension' | 'other';
}

export interface ParsedDimension {
  widthM: number;
  lengthM: number;
  rawText: string;
  centerX: number;
  centerY: number;
}

export interface ParsedRoomLabel {
  label: string;
  rawText: string;
  centerX: number;
  centerY: number;
  bbox?: { x0: number; y0: number; x1: number; y1: number };
  confidence: number;
}

const ROOM_KEYWORDS = [
  'DRAWING',
  'LIVING',
  'DINING',
  'BED',
  'BEDROOM',
  'MASTER',
  'KITCHEN',
  'TOILET',
  'BATH',
  'BATHROOM',
  'SHOWER',
  'BALCONY',
  'STORE',
  'WASH',
  'UTILITY',
  'FOYER',
  'P.FOYER',
  'VESTIBULE',
  'HALL',
  'STUDY',
  'PASSAGE',
  'CORRIDOR',
  'TERRACE',
  'SITOUT',
  'POOJA',
  'OFFICE',
  'RECEPTION',
  'CAFETERIA',
  'CANTEEN',
  'CONFERENCE',
  'MEETING',
  'CABIN',
  'WORKSTATION',
  'LOBBY',
  'LIFT',
  'ELEVATOR',
  'SERVICE',
  'SERVER',
  'LOADING',
  'UNLOADING',
  'WAREHOUSE',
  'GARDEN',
  'LAWN',
  'LANDSCAPE',
  'PARKING',
  'DRIVEWAY',
  'PLAZA',
  'WALKWAY',
  'PATHWAY',
  'ROAD',
  'PAVED',
  'COURTYARD',
  'METER',
  'POWER',
  'ELECTRIC',
  'ELECTRICAL',
  'CAFE',
  'SERVICES',
  'WAITING',
  'AHU',
  'SUBSTATION',
  'PANTRY',
];

function feetInchesToMeters(feetStr: string, inchStr?: string): number {
  const ft = parseFloat(feetStr) || 0;
  const inch = inchStr ? parseFloat(inchStr) || 0 : 0;
  return (ft + inch / 12) * 0.3048;
}

function normalizeOcrDigits(raw: string): string {
  return raw
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/(\d)\s*[lI]\s*(['′])/g, '$11$2')
    .replace(/\b[lI](?=\d*['′])/g, '1')
    .replace(/\bO(?=\d*['′])/g, '0')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses architectural dimension strings such as:
 * - 12' x 18'6"
 * - 12'-0" X 11'-6"
 * - 11'6" x 11'
 * - 3.6m x 4.2m
 */
export function parseDimensionText(text: string): { widthM: number; lengthM: number } | null {
  const clean = normalizeOcrDigits(text);

  // Feet-inches pattern: 12'6" x 11'3" or 12' x 18'6" or 12'-6" x 11'-0"
  const ftRegex =
    /(\d{1,2})\s*['′]\s*-?\s*(\d{1,2})?\s*["″]?\s*[xX×*]\s*(\d{1,2})\s*['′]\s*-?\s*(\d{1,2})?\s*["″]?/;
  const ftMatch = clean.match(ftRegex);
  if (ftMatch) {
    const w = feetInchesToMeters(ftMatch[1], ftMatch[2]);
    const l = feetInchesToMeters(ftMatch[3], ftMatch[4]);
    if (w > 0.6 && l > 0.6 && w < 30 && l < 30) {
      return { widthM: Number(w.toFixed(2)), lengthM: Number(l.toFixed(2)) };
    }
  }

  // Metric pattern: 3.6m x 4.2m or 3.6 x 4.2
  const mRegex = /(\d+(?:\.\d+)?)\s*m?\s*[xX×*]\s*(\d+(?:\.\d+)?)\s*m?/;
  const mMatch = clean.match(mRegex);
  if (mMatch) {
    let w = parseFloat(mMatch[1]);
    let l = parseFloat(mMatch[2]);
    if (w > 100 && l > 100) {
      w /= 1000;
      l /= 1000;
    }
    if (w > 0.6 && l > 0.6 && w < 30 && l < 30) {
      return { widthM: Number(w.toFixed(2)), lengthM: Number(l.toFixed(2)) };
    }
  }

  return null;
}

const FUZZY_ROOM_PATTERNS: { re: RegExp; canonical: string }[] = [
  { re: /DRAW[I1]NG/, canonical: 'Drawing Room' },
  { re: /L[I1]V[I1]NG/, canonical: 'Living Room' },
  { re: /D[I1]N[I1]NG/, canonical: 'Dining Room' },
  { re: /MA[S5]T[E3]R.*B[E3]D/, canonical: 'Master Bedroom' },
  { re: /B[E3]D\s*R[O0]{0,2}M?|B[E3]DR[O0]{2}M/, canonical: 'Bedroom' },
  { re: /K[I1]TCH[E3]N/, canonical: 'Kitchen' },
  { re: /T[O0][I1][L1][E3]T/, canonical: 'Toilet' },
  { re: /SH[O0]W[E3]R/, canonical: 'Shower' },
  { re: /BATH/, canonical: 'Bathroom' },
  { re: /BA[L1]C[O0]NY/, canonical: 'Balcony' },
  { re: /F[O0]Y[E3]R/, canonical: 'Foyer' },
  { re: /V[E3][S5]T[I1]BU[L1][E3]/, canonical: 'Vestibule' },
  { re: /WA[S5]H/, canonical: 'Wash Area' },
  { re: /[S5]T[O0]R[E3]/, canonical: 'Store' },
  { re: /UT[I1][L1][I1]TY/, canonical: 'Utility' },
  { re: /T[E3]RRAC[E3]/, canonical: 'Terrace' },
  { re: /[S5][I1]T[O0]UT/, canonical: 'Sitout' },
  { re: /[S5]TUDY/, canonical: 'Study' },
  { re: /P[O0]{2}JA/, canonical: 'Pooja Room' },
  { re: /PA[S5]{2}AG[E3]|C[O0]RR[I1]D[O0]R/, canonical: 'Corridor' },
  { re: /L[I1]FT\s*L[O0]BBY|ELEVAT[O0]R\s*L[O0]BBY/, canonical: 'Lift Lobby' },
  { re: /\bL[I1]FT\b|\bELEVAT[O0]R\b/, canonical: 'Lift' },
  { re: /RECEPT[I1][O0]N|WA[I1]T[I1]NG/, canonical: 'Reception' },
  { re: /CAFETER[I1]A|CANTEEN|\bCAFE\b/, canonical: 'Cafeteria' },
  { re: /METER\s*R[O0]{2}M|\bMETER\b/, canonical: 'Meter Room' },
  { re: /P[O0]WER\s*R[O0]{2}M|ELECTR[I1]C|[S5]UB[S5]TAT[I1][O0]N|\bAHU\b/, canonical: 'Power Room' },
  { re: /[S5]PACE\s*F[O0]R\s*[S5]ERV[I1]CE[S5]|[S5]ERV[I1]CE[S5]/, canonical: 'Service Room' },
  { re: /C[O0]NFERENCE|MEET[I1]NG/, canonical: 'Conference Room' },
  { re: /[O0]FF[I1]CE|CAB[I1]N|W[O0]RKSTAT[I1][O0]N/, canonical: 'Office' },
  { re: /L[O0]BBY/, canonical: 'Lift Lobby' },
  { re: /SERV[I1]CE|SERVER\s*R[O0]{2}M/, canonical: 'Service Room' },
  { re: /L[O0]AD[I1]NG|UNL[O0]AD[I1]NG|D[O0]CK/, canonical: 'Loading Bay' },
  { re: /GARDEN|LAWN/, canonical: 'Garden' },
  { re: /LANDSCAPE/, canonical: 'Landscape' },
  { re: /PARK[I1]NG/, canonical: 'Parking Bay' },
  { re: /DR[I1]VEWAY/, canonical: 'Driveway' },
  { re: /PLAZA/, canonical: 'Entrance Plaza' },
  { re: /WALKWAY|PATHWAY/, canonical: 'Walkway' },
  { re: /\bR[O0]AD\b/, canonical: 'Road' },
  { re: /PAVED|C[O0]URTYARD/, canonical: 'Outdoor Paved' },
  { re: /HA[L1]{2}/, canonical: 'Hall' },
];

export function isRoomKeyword(text: string): boolean {
  const upper = text.toUpperCase().replace(/[^A-Z0-9.\s]/g, '').trim();
  if (upper.length < 3) return false;
  return ROOM_KEYWORDS.some((kw) => upper.includes(kw)) || FUZZY_ROOM_PATTERNS.some((p) => p.re.test(upper));
}

function formatCanonicalRoomLabel(raw: string): string {
  const upper = raw.toUpperCase().replace(/\s+/g, ' ').trim();
  for (const { re, canonical } of FUZZY_ROOM_PATTERNS) {
    if (re.test(upper)) return canonical;
  }
  return raw
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function buildOcrEnhancedCanvas(
  sourceCanvas: HTMLCanvasElement,
  wallMask?: Uint8Array
): { ocrCanvas: HTMLCanvasElement; scale: number } {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const scale = w < 1800 ? 2 : 1;

  // Upscale 2x first so anti-aliased small blueprint text stays smooth before contrast stretch
  const ocrCanvas = document.createElement('canvas');
  ocrCanvas.width = w * scale;
  ocrCanvas.height = h * scale;
  const oCtx = ocrCanvas.getContext('2d')!;
  oCtx.imageSmoothingEnabled = true;
  oCtx.drawImage(sourceCanvas, 0, 0, ocrCanvas.width, ocrCanvas.height);

  const imgData = oCtx.getImageData(0, 0, ocrCanvas.width, ocrCanvas.height);
  const d = imgData.data;
  const ow = ocrCanvas.width;
  const oh = ocrCanvas.height;

  const lumGrid = new Float32Array(ow * oh);
  for (let y = 0; y < oh; y++) {
    const sy = Math.min(h - 1, Math.floor(y / scale));
    for (let x = 0; x < ow; x++) {
      const sx = Math.min(w - 1, Math.floor(x / scale));
      const p = y * ow + x;
      const idx = p * 4;
      if (wallMask && wallMask[sy * w + sx]) {
        lumGrid[p] = 255;
      } else {
        lumGrid[p] = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
      }
    }
  }

  // 2D integral image for fast local adaptive thresholding (handles shaded balconies, wood grain, blue toilets)
  const stride = ow + 1;
  const integral = new Float64Array((ow + 1) * (oh + 1));
  for (let y = 1; y <= oh; y++) {
    let rowSum = 0;
    for (let x = 1; x <= ow; x++) {
      rowSum += lumGrid[(y - 1) * ow + (x - 1)];
      integral[y * stride + x] = integral[(y - 1) * stride + x] + rowSum;
    }
  }

  const radius = 16;
  for (let y = 0; y < oh; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(oh - 1, y + radius);
    for (let x = 0; x < ow; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(ow - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * stride + (x1 + 1)] -
        integral[y0 * stride + (x1 + 1)] -
        integral[(y1 + 1) * stride + x0] +
        integral[y0 * stride + x0];
      const localMean = sum / area;
      const lum = lumGrid[y * ow + x];
      const val = lum < localMean - 16 ? 0 : 255;
      const idx = (y * ow + x) * 4;
      d[idx] = val;
      d[idx + 1] = val;
      d[idx + 2] = val;
    }
  }
  oCtx.putImageData(imgData, 0, 0);
  return { ocrCanvas, scale };
}

export async function runArchitecturalOCR(
  canvas: HTMLCanvasElement,
  pdfTextHints: string[] = [],
  wallMask?: Uint8Array
): Promise<{
  tokens: OcrToken[];
  roomLabels: ParsedRoomLabel[];
  dimensions: ParsedDimension[];
}> {
  const tokens: OcrToken[] = [];
  const roomLabels: ParsedRoomLabel[] = [];
  const dimensions: ParsedDimension[] = [];

  try {
    const { ocrCanvas, scale } = buildOcrEnhancedCanvas(canvas, wallMask);
    const worker = await createWorker('eng', 1, {
      logger: () => { },
    });
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SPARSE_TEXT,
    });

    const timeoutPromise = new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), 18000)
    );
    const result = await Promise.race([
      worker.recognize(ocrCanvas, {}, { blocks: true }),
      timeoutPromise,
    ]);
    await worker.terminate();

    const rawCandidateLines: {
      text: string;
      bbox: { x0: number; y0: number; x1: number; y1: number };
      cx: number;
      cy: number;
      confidence: number;
    }[] = [];

    if (result && result.data && Array.isArray(result.data.blocks)) {
      for (const block of result.data.blocks) {
        for (const para of block.paragraphs ?? []) {
          for (const line of para.lines ?? []) {
            const lineText = (line.text ?? '').trim();
            if (!lineText) continue;
            const rawBbox = line.bbox ?? { x0: 0, y0: 0, x1: 0, y1: 0 };
            const bbox = {
              x0: rawBbox.x0 / scale,
              y0: rawBbox.y0 / scale,
              x1: rawBbox.x1 / scale,
              y1: rawBbox.y1 / scale,
            };
            const cx = (bbox.x0 + bbox.x1) / 2;
            const cy = (bbox.y0 + bbox.y1) / 2;
            const rawConf = typeof line.confidence === 'number' ? line.confidence : 0;
            const confidence = Number(Math.max(0, Math.min(1, rawConf / 100)).toFixed(2));

            const dim = parseDimensionText(lineText);
            if (dim) {
              tokens.push({ text: lineText, bbox, centerX: cx, centerY: cy, confidence, kind: 'dimension' });
              dimensions.push({ ...dim, rawText: lineText, centerX: cx, centerY: cy });
            }

            // Strip dimensions, measurements, and area annotations from room-name candidates
            const stripped = lineText
              .replace(/\d+\s*['′]\s*-?\s*\d*\s*["″]?\s*[xX×*]\s*\d+\s*['′].*$/i, '')
              .replace(/\d+(?:\.\d+)?\s*(?:SQ\.?\s*(?:FT|M|MT|MTR)|M2|FT2)\b/gi, '')
              .replace(/\d+\s*['′].*$/, '')
              .replace(/[^A-Za-z0-9.\s/-]/g, '')
              .trim();

            if (stripped.length >= 3 && !/^\d+(?:\.\d+)?$/.test(stripped)) {
              rawCandidateLines.push({ text: stripped, bbox, cx, cy, confidence });
            } else if (!dim) {
              tokens.push({ text: lineText, bbox, centerX: cx, centerY: cy, confidence, kind: 'other' });
            }
          }
        }
      }
    }

    // Group vertically adjacent text lines (e.g., "DRAWING" + "ROOM", "WASH" + "AREA")
    const usedLineIdx = new Set<number>();
    for (let i = 0; i < rawCandidateLines.length; i++) {
      if (usedLineIdx.has(i)) continue;
      const a = rawCandidateLines[i];
      let combinedText = a.text;
      let combinedRaw = a.text;
      let bbox = { ...a.bbox };
      let confSum = a.confidence;
      let confCount = 1;

      for (let j = i + 1; j < rawCandidateLines.length; j++) {
        if (usedLineIdx.has(j)) continue;
        const b = rawCandidateLines[j];
        const dx = Math.abs(a.cx - b.cx);
        const dy = b.bbox.y0 - a.bbox.y1;
        if (dx <= 45 && dy >= -6 && dy <= 24) {
          const merged = `${combinedText} ${b.text}`.trim();
          if (isRoomKeyword(merged) && !isRoomKeyword(b.text)) {
            usedLineIdx.add(j);
            combinedText = merged;
            combinedRaw = `${combinedRaw} / ${b.text}`;
            bbox = {
              x0: Math.min(bbox.x0, b.bbox.x0),
              y0: Math.min(bbox.y0, b.bbox.y0),
              x1: Math.max(bbox.x1, b.bbox.x1),
              y1: Math.max(bbox.y1, b.bbox.y1),
            };
            confSum += b.confidence;
            confCount++;
            break;
          }
        }
      }

      const avgConf = Number((confSum / confCount).toFixed(2));
      const cx = (bbox.x0 + bbox.x1) / 2;
      const cy = (bbox.y0 + bbox.y1) / 2;
      const exactMatch = ROOM_KEYWORDS.some((kw) => combinedText.toUpperCase().includes(kw));
      const fuzzyMatch = !exactMatch && isRoomKeyword(combinedText);

      // Use fuzzy matching only when OCR confidence meets threshold (>= 0.45)
      if (exactMatch || (fuzzyMatch && avgConf >= 0.45)) {
        const formatted = formatCanonicalRoomLabel(combinedText);
        tokens.push({ text: formatted, bbox, centerX: cx, centerY: cy, confidence: avgConf, kind: 'room' });
        roomLabels.push({
          label: formatted,
          rawText: combinedRaw,
          centerX: cx,
          centerY: cy,
          bbox,
          confidence: avgConf,
        });
      } else {
        tokens.push({ text: combinedText, bbox, centerX: cx, centerY: cy, confidence: avgConf, kind: 'other' });
      }
    }
  } catch (err) {
    console.warn('Architectural OCR fallback triggered:', err);
  }

  for (const hint of pdfTextHints) {
    if (isRoomKeyword(hint) && !roomLabels.some((r) => r.label.toUpperCase() === hint.toUpperCase())) {
      roomLabels.push({ label: formatCanonicalRoomLabel(hint), rawText: hint, centerX: -1, centerY: -1, confidence: 0.95 });
    }
  }

  return { tokens, roomLabels, dimensions };
}
