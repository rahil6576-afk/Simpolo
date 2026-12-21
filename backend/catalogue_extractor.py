"""
Tile-Only PDF Catalogue Swatch & Specification Extractor.
Uses PyMuPDF embedded image rects + nearby text blocks (with OpenCV contour fallback
for flat/scanned pages) to extract ONLY tile swatches and their specs—ignoring
room-scene renders, logos, headers, footers, and non-tile marketing text.
"""
from __future__ import annotations

import base64
import re
from typing import Any, Dict, List, Optional, Tuple

import cv2
import fitz  # PyMuPDF
import numpy as np

NON_TILE_RE = re.compile(
    r"\b(index|table\s+of\s+contents|contents|page\s*\d+|www\.|https?://|phone|tel|fax|email|address|showroom|copyright|all\s+rights\s+reserved|application\s+view|room\s+view)\b",
    re.IGNORECASE,
)
DIM_RE = re.compile(r"(\d{3,4})\s*[xX×*]\s*(\d{3,4})\s*(?:mm)?")
SKU_RE = re.compile(r"\b([A-Z]{1,4}[-_]?\d{3,5}[A-Z]?)\b")


def _detect_finish(text: str) -> Optional[str]:
    if re.search(r"gloss|polish|high\s*gloss", text, re.I):
        return "Glossy"
    if re.search(r"satin|lappato|semi", text, re.I):
        return "Satin"
    if re.search(r"textur|rustic|anti[- ]?skid|carving", text, re.I):
        return "Textured"
    if re.search(r"matte|matt|honed", text, re.I):
        return "Matte"
    return None


def _detect_category(text: str) -> str:
    if re.search(r"marble|calacatta|statuario|carrara|marquina|onyx", text, re.I):
        return "Marble"
    if re.search(r"wood|oak|walnut|ash|plank|timber", text, re.I):
        return "Wood-Look"
    if re.search(r"travertine|slate|sandstone|limestone|granite|stone", text, re.I):
        return "Stone & Travertine"
    if re.search(r"concrete|cement|basalt|industrial", text, re.I):
        return "Concrete & Industrial"
    if re.search(r"terrazzo|designer|mosaic", text, re.I):
        return "Terrazzo & Designer"
    return "Ceramic & Porcelain"


def _detect_material(text: str) -> str:
    if re.search(r"full[- ]?body", text, re.I):
        return "Full-Body Porcelain"
    if re.search(r"gvt|pgvt|vitrified", text, re.I):
        return "Glazed Vitrified Porcelain"
    if re.search(r"porcelain", text, re.I):
        return "Porcelain"
    if re.search(r"ceramic", text, re.I):
        return "Ceramic"
    if re.search(r"granite", text, re.I):
        return "Natural Granite"
    if re.search(r"marble", text, re.I):
        return "Natural Marble"
    return ""


def _detect_dims(text: str) -> Tuple[Optional[int], Optional[int]]:
    m = DIM_RE.search(text)
    if not m:
        return None, None
    w, h = int(m.group(1)), int(m.group(2))
    if 100 <= w <= 3200 and 100 <= h <= 3200:
        return w, h
    return None, None


def _detect_sku(text: str) -> str:
    m = SKU_RE.search(text)
    return m.group(1) if m else ""


def _encode_swatch_png(img_bgr: np.ndarray) -> str:
    h, w = img_bgr.shape[:2]
    max_side = max(h, w)
    if max_side > 256:
        scale = 256.0 / max_side
        img_bgr = cv2.resize(
            img_bgr,
            (max(32, int(round(w * scale))), max(32, int(round(h * scale)))),
            interpolation=cv2.INTER_AREA,
        )
    ok, buf = cv2.imencode(".png", img_bgr)
    if not ok:
        return ""
    return "data:image/png;base64," + base64.b64encode(buf.tobytes()).decode("ascii")


def _is_valid_swatch_rect(rw: float, rh: float, page_w: float, page_h: float) -> bool:
    if rw < 34 or rh < 34:
        return False
    if rw > page_w * 0.62 or rh > page_h * 0.62:
        return False
    if (rw * rh) > (page_w * page_h * 0.32):
        return False
    aspect = rw / max(1.0, rh)
    if aspect > 4.5 or aspect < 0.22:
        return False
    return True


def _extract_caption_near_rect(
    rect: Tuple[float, float, float, float],
    blocks: List[Tuple[float, float, float, float, str]],
) -> str:
    rx0, ry0, rx1, ry1 = rect
    rcx = (rx0 + rx1) * 0.5
    candidates: List[Tuple[float, str]] = []
    for bx0, by0, bx1, by1, txt in blocks:
        clean = " ".join(txt.split())
        if len(clean) < 3 or NON_TILE_RE.search(clean):
            continue
        bcx = (bx0 + bx1) * 0.5
        # Prefer text directly below, slightly overlapping, or immediately beside the swatch
        dx = max(0.0, max(bx0 - rx1, rx0 - bx1))
        dy_below = by0 - ry1
        dy_above = ry0 - by1
        if dy_below >= -14 and dy_below <= 110 and abs(bcx - rcx) <= max(120.0, (rx1 - rx0) * 0.9):
            candidates.append((dy_below + dx * 0.5, clean))
        elif dy_above >= -14 and dy_above <= 45 and abs(bcx - rcx) <= max(100.0, (rx1 - rx0) * 0.8):
            candidates.append((dy_above + 35.0 + dx * 0.5, clean))
        elif dx <= 90 and max(by0, ry0) < min(by1, ry1):
            candidates.append((dx + 25.0, clean))

    candidates.sort(key=lambda c: c[0])
    return " ".join(c[1] for c in candidates[:3])


def extract_tile_catalogue_pdf(
    pdf_bytes: bytes,
    file_name: str = "catalogue.pdf",
    ocr_fn: Any = None,
) -> Dict[str, Any]:
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    page_count = len(doc)
    max_pages = min(page_count, 20)
    collection = re.sub(r"\.pdf$", "", file_name, flags=re.I)
    collection = re.sub(r"[_-]+", " ", collection).strip() or "Imported Catalogue"

    products: List[Dict[str, Any]] = []

    for p_idx in range(max_pages):
        page = doc[p_idx]
        page_w = float(page.rect.width)
        page_h = float(page.rect.height)

        # Render page once at 2x scale for crisp swatch cropping
        mat = fitz.Matrix(2.0, 2.0)
        pix = page.get_pixmap(matrix=mat, alpha=False)
        page_img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
        page_bgr = cv2.cvtColor(page_img, cv2.COLOR_RGB2BGR)

        raw_blocks = page.get_text("blocks")
        text_blocks: List[Tuple[float, float, float, float, str]] = [
            (float(b[0]), float(b[1]), float(b[2]), float(b[3]), str(b[4]))
            for b in raw_blocks
            if len(b) >= 5 and str(b[4]).strip()
        ]

        # 1. Collect embedded image rects on the page (real tile swatches, rejecting hero room photos)
        swatch_rects: List[Tuple[float, float, float, float]] = []
        seen_rects: List[Tuple[float, float, float, float]] = []
        for img_info in page.get_images(full=True):
            xref = img_info[0]
            for r in page.get_image_rects(xref):
                rw, rh = float(r.width), float(r.height)
                if not _is_valid_swatch_rect(rw, rh, page_w, page_h):
                    continue
                cand = (float(r.x0), float(r.y0), float(r.x1), float(r.y1))
                dup = any(
                    abs(s[0] - cand[0]) < 8 and abs(s[1] - cand[1]) < 8 and abs(s[2] - cand[2]) < 8
                    for s in seen_rects
                )
                if not dup:
                    seen_rects.append(cand)
                    swatch_rects.append(cand)

        # 2. Fallback: OpenCV rectangular swatch contour detection if no embedded images found
        if not swatch_rects:
            gray = cv2.cvtColor(page_bgr, cv2.COLOR_BGR2GRAY)
            edges = cv2.Canny(gray, 40, 120)
            edges = cv2.dilate(edges, np.ones((3, 3), np.uint8), iterations=1)
            contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            for cnt in contours:
                x, y, bw, bh = cv2.boundingRect(cnt)
                rw, rh = bw / 2.0, bh / 2.0
                if not _is_valid_swatch_rect(rw, rh, page_w, page_h):
                    continue
                roi = page_bgr[y : y + bh, x : x + bw]
                if float(np.std(roi)) < 8.0:
                    continue
                swatch_rects.append((x / 2.0, y / 2.0, (x + bw) / 2.0, (y + bh) / 2.0))

        swatch_rects.sort(key=lambda r: (round(r[1] / 30.0), r[0]))

        # Detect if multiple swatches form a uniform grid on this page (strong tile-swatch signal)
        size_groups: Dict[Tuple[int, int], int] = {}
        for rx0, ry0, rx1, ry1 in swatch_rects:
            key = (int(round((rx1 - rx0) / 14.0)), int(round((ry1 - ry0) / 14.0)))
            size_groups[key] = size_groups.get(key, 0) + 1

        page_idx = 0
        for rx0, ry0, rx1, ry1 in swatch_rects:
            caption = _extract_caption_near_rect((rx0, ry0, rx1, ry1), text_blocks)
            if not caption and ocr_fn is not None:
                # Outlined-text PDF: OCR the caption band directly below the swatch
                cx0 = max(0, int(round((rx0 - 15) * 2.0)))
                cx1 = min(pix.width, int(round((rx1 + 15) * 2.0)))
                cy0 = max(0, int(round(ry1 * 2.0)))
                cy1 = min(pix.height, int(round((ry1 + 75) * 2.0)))
                if cx1 - cx0 >= 40 and cy1 - cy0 >= 16:
                    try:
                        res, _ = ocr_fn(page_bgr[cy0:cy1, cx0:cx1])
                        if res:
                            caption = " ".join(str(item[1]).strip() for item in res if len(item) >= 2)
                    except Exception:
                        pass

            if caption and NON_TILE_RE.search(caption):
                continue

            w_mm, h_mm = _detect_dims(caption)
            sku = _detect_sku(caption)
            finish = _detect_finish(caption)
            material = _detect_material(caption)

            has_specs = bool(w_mm or sku or finish or material)
            grid_key = (int(round((rx1 - rx0) / 14.0)), int(round((ry1 - ry0) / 14.0)))
            in_swatch_grid = size_groups.get(grid_key, 0) >= 2

            # Strictly require tile specs OR membership in a multi-tile swatch grid
            if not has_specs and not in_swatch_grid:
                continue
            if caption and not has_specs and len(caption.split()) > 8:
                continue

            px0 = max(0, int(round(rx0 * 2.0)))
            py0 = max(0, int(round(ry0 * 2.0)))
            px1 = min(pix.width, int(round(rx1 * 2.0)))
            py1 = min(pix.height, int(round(ry1 * 2.0)))
            if px1 - px0 < 30 or py1 - py0 < 30:
                continue

            swatch_crop = page_bgr[py0:py1, px0:px1]
            # Reject nearly-blank white crops
            if float(np.mean(swatch_crop)) > 248.0 and float(np.std(swatch_crop)) < 6.0:
                continue

            img_url = _encode_swatch_png(swatch_crop)
            raw_name = DIM_RE.sub("", caption).strip()
            raw_name = re.sub(r"\s{2,}", " ", raw_name)[:60].strip(" -|,")
            page_idx += 1

            products.append(
                {
                    "tempId": f"cat_{p_idx + 1}_{page_idx}",
                    "name": raw_name if len(raw_name) >= 3 else f"{collection} Tile P{p_idx + 1}-{page_idx}",
                    "sku": sku,
                    "collectionName": collection,
                    "manufacturer": "",
                    "category": _detect_category(caption),
                    "materialType": material,
                    "widthMm": w_mm,
                    "heightMm": h_mm,
                    "finish": finish,
                    "pageNumber": p_idx + 1,
                    "imageDataUrl": img_url,
                    "verified": False,
                }
            )

    return {"pageCount": page_count, "products": products}
