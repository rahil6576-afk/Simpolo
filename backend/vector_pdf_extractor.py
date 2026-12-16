"""
PyMuPDF (fitz) Vector PDF Architectural Extractor.
Extracts exact vector wall segments, door-swing arcs, parallel window tracks,
and selectable text spans in target image pixel coordinates.
"""
from __future__ import annotations

import math
from typing import Any, Dict, List

import fitz  # type: ignore


def extract_vector_pdf_elements(
    pdf_bytes: bytes,
    page_index: int = 0,
    target_width: int = 1280,
    target_height: int = 960,
) -> Dict[str, Any]:
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    if page_index < 0 or page_index >= len(doc):
        page_index = 0
    page = doc[page_index]

    rect = page.rect
    pw = max(1.0, float(rect.width))
    ph = max(1.0, float(rect.height))
    sx = target_width / pw
    sy = target_height / ph

    wall_segments: List[Dict[str, Any]] = []
    openings: List[Dict[str, Any]] = []
    curved_paths: List[Dict[str, Any]] = []
    curve_count = 0

    drawings = page.get_drawings()
    for d in drawings:
        fill = d.get("fill")
        stroke_width = float(d.get("width") or 1.0) * ((sx + sy) * 0.5)
        items = d.get("items") or []

        for item in items:
            kind = item[0]
            if kind == "l":
                p1, p2 = item[1], item[2]
                x1, y1 = float(p1.x) * sx, float(p1.y) * sy
                x2, y2 = float(p2.x) * sx, float(p2.y) * sy
                dx, dy = abs(x2 - x1), abs(y2 - y1)
                length = math.hypot(dx, dy)
                if length < 14:
                    continue
                if dy <= 2.0 and dx >= 14:
                    wall_segments.append(
                        {
                            "x1": round(min(x1, x2), 1),
                            "y1": round((y1 + y2) * 0.5, 1),
                            "x2": round(max(x1, x2), 1),
                            "y2": round((y1 + y2) * 0.5, 1),
                            "thickness": round(max(3.0, min(14.0, stroke_width)), 1),
                            "orientation": "h",
                            "confidence": 0.96,
                        }
                    )
                elif dx <= 2.0 and dy >= 14:
                    wall_segments.append(
                        {
                            "x1": round((x1 + x2) * 0.5, 1),
                            "y1": round(min(y1, y2), 1),
                            "x2": round((x1 + x2) * 0.5, 1),
                            "y2": round(max(y1, y2), 1),
                            "thickness": round(max(3.0, min(14.0, stroke_width)), 1),
                            "orientation": "v",
                            "confidence": 0.96,
                        }
                    )
                elif length >= 22:
                    # Preserve diagonal architectural walls with exact endpoints
                    wall_segments.append(
                        {
                            "x1": round(x1, 1),
                            "y1": round(y1, 1),
                            "x2": round(x2, 1),
                            "y2": round(y2, 1),
                            "thickness": round(max(3.0, min(14.0, stroke_width)), 1),
                            "orientation": "diag",
                            "confidence": 0.92,
                        }
                    )
            elif kind == "re":
                r = item[1]
                rx0, ry0 = float(r.x0) * sx, float(r.y0) * sy
                rx1, ry1 = float(r.x1) * sx, float(r.y1) * sy
                rw, rh = abs(rx1 - rx0), abs(ry1 - ry0)
                if fill is not None:
                    if rw >= 22 and 3 <= rh <= 22:
                        cy = (ry0 + ry1) * 0.5
                        wall_segments.append(
                            {
                                "x1": round(min(rx0, rx1), 1),
                                "y1": round(cy, 1),
                                "x2": round(max(rx0, rx1), 1),
                                "y2": round(cy, 1),
                                "thickness": round(rh, 1),
                                "orientation": "h",
                                "confidence": 0.98,
                            }
                        )
                    elif rh >= 22 and 3 <= rw <= 22:
                        cx = (rx0 + rx1) * 0.5
                        wall_segments.append(
                            {
                                "x1": round(cx, 1),
                                "y1": round(min(ry0, ry1), 1),
                                "x2": round(cx, 1),
                                "y2": round(max(ry0, ry1), 1),
                                "thickness": round(rw, 1),
                                "orientation": "v",
                                "confidence": 0.98,
                            }
                        )
            elif kind == "c":
                curve_count += 1
                pts = item[1:5]
                xs = [float(p.x) * sx for p in pts]
                ys = [float(p.y) * sy for p in pts]
                bx0, bx1 = min(xs), max(xs)
                by0, by1 = min(ys), max(ys)
                bw, bh = bx1 - bx0, by1 - by0
                # Quarter-circle CAD door swing arc: roughly square 14..75px
                if 14 <= bw <= 75 and 14 <= bh <= 75 and 0.65 <= (bw / max(1.0, bh)) <= 1.55:
                    openings.append(
                        {
                            "type": "door",
                            "bbox": [round(bx0, 1), round(by0, 1), round(bx1, 1), round(by1, 1)],
                            "center": [round((bx0 + bx1) * 0.5, 1), round((by0 + by1) * 0.5, 1)],
                            "confidence": 0.94,
                        }
                    )
                elif max(bw, bh) > 75:
                    # Architectural cubic Bezier curve (curved balcony/wall/garden): sample 10 points along Bezier
                    p_xy = list(zip(xs, ys))
                    p0, p1, p2, p3 = p_xy[0], p_xy[1], p_xy[2], p_xy[3]
                    sampled = []
                    for step in range(11):
                        t = step / 10.0
                        mt = 1.0 - t
                        cx = (mt**3) * p0[0] + 3 * (mt**2) * t * p1[0] + 3 * mt * (t**2) * p2[0] + (t**3) * p3[0]
                        cy = (mt**3) * p0[1] + 3 * (mt**2) * t * p1[1] + 3 * mt * (t**2) * p2[1] + (t**3) * p3[1]
                        sampled.append([round(cx, 1), round(cy, 1)])
                    curved_paths.append({"points": sampled, "confidence": 0.92})

    # Extract exact selectable text spans
    ocr_detections: List[Dict[str, Any]] = []
    text_dict = page.get_text("dict")
    for block in text_dict.get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            spans = line.get("spans", [])
            line_text = " ".join(s.get("text", "").strip() for s in spans if s.get("text", "").strip()).strip()
            if not line_text:
                continue
            bx0, by0, bx1, by1 = line["bbox"]
            x0, y0 = float(bx0) * sx, float(by0) * sy
            x1, y1 = float(bx1) * sx, float(by1) * sy
            ocr_detections.append(
                {
                    "text": line_text,
                    "confidence": 0.99,
                    "bbox": [round(x0, 1), round(y0, 1), round(x1, 1), round(y1, 1)],
                    "center": [round((x0 + x1) * 0.5, 1), round((y0 + y1) * 0.5, 1)],
                }
            )

    doc.close()
    has_vector = len(wall_segments) >= 4
    return {
        "hasVectorGeometry": has_vector,
        "wallSegments": wall_segments[:400],
        "curvedPaths": curved_paths[:80],
        "openings": openings[:150],
        "ocrDetections": ocr_detections[:400],
        "stats": {
            "drawingCount": len(drawings),
            "curveCount": curve_count,
            "vectorWalls": len(wall_segments),
            "vectorDoors": len(openings),
            "vectorTextLines": len(ocr_detections),
        },
    }
