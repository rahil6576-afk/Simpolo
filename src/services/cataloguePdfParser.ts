import { getDocument } from 'pdfjs-dist';
import { API_BASE_URL } from '../utils/apiBase';
import type { ExtractedCatalogueTile, TileCategory, TileFinish } from '../types';

function detectFinish(text: string): TileFinish | undefined {
  if (/gloss|polish|high\s*gloss/i.test(text)) return 'Glossy';
  if (/satin|lappato|semi/i.test(text)) return 'Satin';
  if (/textur|rustic|anti[- ]?skid|carving/i.test(text)) return 'Textured';
  if (/matte|matt|honed/i.test(text)) return 'Matte';
  return undefined;
}

function detectCategory(text: string): TileCategory {
  if (/marble|calacatta|statuario|carrara|marquina|onyx/i.test(text)) return 'Marble';
  if (/wood|oak|walnut|ash|plank|timber/i.test(text)) return 'Wood-Look';
  if (/travertine|slate|sandstone|limestone|granite|stone/i.test(text)) return 'Stone & Travertine';
  if (/concrete|cement|basalt|industrial/i.test(text)) return 'Concrete & Industrial';
  if (/terrazzo|designer|mosaic/i.test(text)) return 'Terrazzo & Designer';
  return 'Ceramic & Porcelain';
}

function detectMaterial(text: string): string {
  if (/full[- ]?body/i.test(text)) return 'Full-Body Porcelain';
  if (/gvt|pgvt|vitrified/i.test(text)) return 'Glazed Vitrified Porcelain';
  if (/porcelain/i.test(text)) return 'Porcelain';
  if (/ceramic/i.test(text)) return 'Ceramic';
  if (/granite/i.test(text)) return 'Natural Granite';
  if (/marble/i.test(text)) return 'Natural Marble';
  return '';
}

function detectDimensions(text: string): { widthMm?: number; heightMm?: number } {
  const m = text.match(/(\d{3,4})\s*[xX×*]\s*(\d{3,4})\s*(?:mm)?/);
  if (!m) return {};
  const w = parseInt(m[1], 10);
  const h = parseInt(m[2], 10);
  if (w >= 100 && w <= 3200 && h >= 100 && h <= 3200) {
    return { widthMm: w, heightMm: h };
  }
  return {};
}

function detectSku(text: string): string {
  const m = text.match(/\b([A-Z]{1,4}[-_]?\d{3,5}[A-Z]?)\b/);
  return m ? m[1] : '';
}

const NON_TILE_RE =
  /\b(index|table\s+of\s+contents|contents|page\s*\d+|www\.|https?:\/\/|phone|tel|fax|email|address|showroom|copyright|all\s+rights\s+reserved|application\s+view|room\s+view)\b/i;

export async function parseTileCataloguePdf(
  file: File,
  onProgress?: (pct: number) => void
): Promise<{
  pageCount: number;
  products: ExtractedCatalogueTile[];
}> {
  // Prefer backend PyMuPDF swatch-only extractor via multipart upload (handles large PDFs cleanly)
  try {
    onProgress?.(20);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 120000);
    const form = new FormData();
    form.append('file', file, file.name);
    const res = await fetch(`${API_BASE_URL}/catalogue-pdf-upload`, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as {
        pageCount?: number;
        products?: ExtractedCatalogueTile[];
      };
      onProgress?.(100);
      if (Array.isArray(data.products)) {
        return {
          pageCount: data.pageCount ?? 1,
          products: data.products,
        };
      }
    }
  } catch {
    // Fallback to client-side pdfjs-dist extraction
  }

  const buffer = await file.arrayBuffer();
  const pdf = await getDocument({ data: buffer }).promise;
  const pageCount = pdf.numPages;
  const maxPages = Math.min(pageCount, 15);
  const products: ExtractedCatalogueTile[] = [];
  const baseCollectionName = file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim();

  for (let p = 1; p <= maxPages; p++) {
    onProgress?.(Math.round((p / maxPages) * 100));
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale: 1.5 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d')!;
    await page.render({ canvasContext: ctx, viewport, canvas }).promise;

    const textContent = await page.getTextContent();
    const lines: { text: string; x: number; y: number }[] = [];
    for (const item of textContent.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const tx = item.transform[4] * 1.5;
      const ty = viewport.height - item.transform[5] * 1.5;
      lines.push({ text: item.str.trim(), x: tx, y: ty });
    }

    // Group text lines into spatial product clusters (rows ~90px apart)
    lines.sort((a, b) => a.y - b.y || a.x - b.x);
    const clusters: { text: string; x: number; y: number }[][] = [];
    for (const ln of lines) {
      const target = clusters.find(
        (c) => Math.abs(c[0].y - ln.y) < 75 && Math.abs(c[0].x - ln.x) < 220
      );
      if (target) target.push(ln);
      else clusters.push([ln]);
    }

    let pageCandidates = 0;
    for (const cluster of clusters) {
      const joined = cluster.map((c) => c.text).join(' ');
      if (joined.length < 4 || NON_TILE_RE.test(joined)) continue;
      const dims = detectDimensions(joined);
      const sku = detectSku(joined);
      const finish = detectFinish(joined);
      const material = detectMaterial(joined);

      // Only promote clusters that contain tile specs (dimensions, SKU, finish, or material)
      if (!dims.widthMm && !sku && !finish && !material) continue;

      const anchorX = Math.max(0, Math.round(cluster[0].x - 20));
      const anchorY = Math.max(0, Math.round(cluster[0].y - 140));
      const cropW = Math.min(180, canvas.width - anchorX);
      const cropH = Math.min(130, canvas.height - anchorY);

      let imageDataUrl: string | undefined;
      if (cropW >= 40 && cropH >= 40) {
        const swatch = document.createElement('canvas');
        swatch.width = 180;
        swatch.height = 180;
        const sCtx = swatch.getContext('2d')!;
        sCtx.drawImage(canvas, anchorX, anchorY, cropW, cropH, 0, 0, 180, 180);
        imageDataUrl = swatch.toDataURL('image/png');
      }

      const rawName = cluster[0].text.replace(/\d{3,4}\s*[xX×*]\s*\d{3,4}.*/, '').trim();
      products.push({
        tempId: `cat_${p}_${pageCandidates + 1}_${Date.now()}`,
        name: rawName.length >= 3 ? rawName : `${baseCollectionName} Tile P${p}-${pageCandidates + 1}`,
        sku,
        collectionName: baseCollectionName,
        manufacturer: '',
        category: detectCategory(joined),
        materialType: material,
        widthMm: dims.widthMm,
        heightMm: dims.heightMm,
        finish,
        pageNumber: p,
        imageDataUrl,
        verified: false,
      });
      pageCandidates++;
    }

  }

  return { pageCount, products };
}
