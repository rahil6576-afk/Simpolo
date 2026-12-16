"""
PaddleOCR + OpenCV/CubiCasa Room-Name Recognition & Polygon Association Module.

Produces the structured room schema:
{
  "id": "room_003",
  "type": "bedroom",
  "displayName": "Bedroom",
  "polygon": [[x, y], ...],
  "ocrText": "BED ROOM",
  "ocrConfidence": 0.96,
  "matchingConfidence": 0.94,
  "source": ["cubicasa", "opencv", "ocr"],
  "verified": false
}
"""
from __future__ import annotations

import math
import re
from typing import Any, Dict, List, Optional, Tuple

try:
    from paddleocr import PaddleOCR  # type: ignore
except ImportError:
    PaddleOCR = None

ROOM_PATTERNS: List[Tuple[re.Pattern[str], str, str]] = [
    (re.compile(r"MA[S5]T[E3]R.*B[E3]D", re.I), "bedroom", "Master Bedroom"),
    (re.compile(r"B[E3]D\s*R[O0]{0,2}M?|B[E3]DR[O0]{2}M", re.I), "bedroom", "Bedroom"),
    (re.compile(r"DRAW[I1]NG", re.I), "living", "Drawing Room"),
    (re.compile(r"L[I1]V[I1]NG", re.I), "living", "Living Room"),
    (re.compile(r"D[I1]N[I1]NG", re.I), "dining", "Dining Room"),
    (re.compile(r"K[I1]TCH[E3]N", re.I), "kitchen", "Kitchen"),
    (re.compile(r"T[O0][I1][L1][E3]T", re.I), "bathroom", "Toilet"),
    (re.compile(r"BATH", re.I), "bathroom", "Bathroom"),
    (re.compile(r"SH[O0]W[E3]R", re.I), "bathroom", "Shower"),
    (re.compile(r"BA[L1]C[O0]NY", re.I), "balcony", "Balcony"),
    (re.compile(r"V[E3][S5]T[I1]BU[L1][E3]", re.I), "hallway", "Vestibule"),
    (re.compile(r"F[O0]Y[E3]R", re.I), "hallway", "Foyer"),
    (re.compile(r"WA[S5]H", re.I), "other", "Wash Area"),
    (re.compile(r"P[O0U]JA", re.I), "other", "Puja Room"),
    (re.compile(r"[S5]T[O0]R[E3]", re.I), "other", "Store Room"),
    (re.compile(r"PA[S5]{2}AG[E3]|C[O0]RR[I1]D[O0]R", re.I), "hallway", "Passage"),
    (re.compile(r"UT[I1][L1][I1]TY", re.I), "other", "Utility Room"),
    (re.compile(r"L[I1]FT\s*L[O0]BBY|ELEVAT[O0]R\s*L[O0]BBY", re.I), "lift_lobby", "Lift Lobby"),
    (re.compile(r"\bL[I1]FT\b|\bELEVAT[O0]R\b", re.I), "lift", "Lift"),
    (re.compile(r"RECEPT[I1][O0]N|WA[I1]T[I1]NG", re.I), "reception", "Reception"),
    (re.compile(r"CAFETER[I1]A|CANTEEN|\bCAFE\b", re.I), "cafeteria", "Cafeteria"),
    (re.compile(r"METER\s*R[O0]{2}M|P[O0]WER\s*R[O0]{2}M|ELECTR[I1]C", re.I), "service_room", "Power / Meter Room"),
    (re.compile(r"C[O0]NFERENCE|MEET[I1]NG|[O0]FF[I1]CE|CAB[I1]N", re.I), "office", "Office"),
    (re.compile(r"C[O0]RR[I1]D[O0]R", re.I), "corridor", "Corridor"),
    (re.compile(r"[S5]ERV[I1]CE|SERVER", re.I), "service_room", "Service Room"),
    (re.compile(r"L[O0]AD[I1]NG|UNL[O0]AD[I1]NG|D[O0]CK", re.I), "loading_bay", "Loading Bay"),
    (re.compile(r"GARDEN|LAWN", re.I), "garden", "Garden"),
    (re.compile(r"LANDSCAPE", re.I), "landscape", "Landscape"),
    (re.compile(r"PARK[I1]NG", re.I), "parking_bay", "Parking Bay"),
    (re.compile(r"DR[I1]VEWAY", re.I), "driveway", "Driveway"),
    (re.compile(r"PLAZA", re.I), "plaza", "Entrance Plaza"),
    (re.compile(r"WALKWAY|PATHWAY", re.I), "walkway", "Walkway"),
    (re.compile(r"\bR[O0]AD\b", re.I), "road", "Road"),
    (re.compile(r"PAVED|C[O0]URTYARD", re.I), "outdoor_paved", "Outdoor Paved"),
]

DIM_STRIP_RE = re.compile(
    r"\d+\s*['′]\s*-?\s*\d*\s*[\"″]?\s*[xX×*]\s*\d+\s*['′].*$|"
    r"\d+(?:\.\d+)?\s*(?:SQ\.?\s*(?:FT|M|MT|MTR)|M2|FT2)\b",
    re.I,
)


def classify_room_label(raw_text: str, ocr_conf: float) -> Optional[Tuple[str, str]]:
    """Strip measurements/area text and classify valid room names with confidence threshold."""
    cleaned = DIM_STRIP_RE.sub("", raw_text).strip()
    cleaned = re.sub(r"[^A-Za-z\s./-]", "", cleaned).strip()
    if len(cleaned) < 3 or ocr_conf < 0.45:
        return None
    for pat, rtype, display in ROOM_PATTERNS:
        if pat.search(cleaned):
            return rtype, display
    return None


def point_in_polygon(px: float, py: float, poly: List[Tuple[float, float]]) -> bool:
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if (yi > py) != (yj > py) and px < (xj - xi) * (py - yi) / (yj - yi + 1e-12) + xi:
            inside = not inside
        j = i
    return inside


def run_paddle_ocr_on_image(image_path: str) -> List[Dict[str, Any]]:
    """Run PaddleOCR in original image coordinates, returning text boxes and confidences."""
    if PaddleOCR is None:
        raise RuntimeError("PaddleOCR is not installed. Run: pip install paddleocr paddlepaddle")
    ocr = PaddleOCR(use_angle_cls=True, lang="en", show_log=False)
    raw = ocr.ocr(image_path, cls=True)
    detections: List[Dict[str, Any]] = []
    for page in raw or []:
        for item in page or []:
            box, (text, conf) = item[0], item[1]
            xs = [pt[0] for pt in box]
            ys = [pt[1] for pt in box]
            detections.append(
                {
                    "text": text,
                    "confidence": round(float(conf), 2),
                    "bbox": [min(xs), min(ys), max(xs), max(ys)],
                    "center": [sum(xs) / 4.0, sum(ys) / 4.0],
                }
            )
    return detections


def associate_ocr_to_polygons(
    polygons: List[Dict[str, Any]],
    ocr_detections: List[Dict[str, Any]],
    max_proximity_px: float = 75.0,
) -> Dict[str, Any]:
    """Associate OCR room labels to OpenCV/CubiCasa polygons without inventing fake walls."""
    candidates: List[Dict[str, Any]] = []
    for det in ocr_detections:
        cls = classify_room_label(det["text"], det["confidence"])
        if cls:
            candidates.append({**det, "type": cls[0], "displayName": cls[1]})

    matched_indices = set()
    results: List[Dict[str, Any]] = []

    for room in polygons:
        poly = [(float(p[0]), float(p[1])) for p in room.get("polygon", [])]
        if len(poly) < 3:
            continue
        cx = sum(p[0] for p in poly) / len(poly)
        cy = sum(p[1] for p in poly) / len(poly)

        inside = []
        for idx, cand in enumerate(candidates):
            px, py = cand["center"]
            if point_in_polygon(px, py, poly):
                inside.append((idx, cand))
                matched_indices.add(idx)

        if len(inside) == 1:
            _, cand = inside[0]
            results.append(
                {
                    "id": room["id"],
                    "type": cand["type"],
                    "displayName": cand["displayName"],
                    "polygon": room["polygon"],
                    "ocrText": cand["text"],
                    "ocrConfidence": cand["confidence"],
                    "matchingConfidence": 0.94,
                    "source": list(set(room.get("source", ["opencv"]) + ["ocr"])),
                    "verified": False,
                }
            )
        elif len(inside) > 1:
            zones = [
                {
                    "id": f"{room['id']}_zone_{zi + 1}",
                    "type": c["type"],
                    "displayName": c["displayName"],
                    "ocrText": c["text"],
                    "confidence": c["confidence"],
                }
                for zi, (_, c) in enumerate(inside)
            ]
            results.append(
                {
                    "id": room["id"],
                    "type": inside[0][1]["type"],
                    "displayName": " & ".join(z["displayName"] for z in zones),
                    "polygon": room["polygon"],
                    "ocrText": " + ".join(z["ocrText"] for z in zones),
                    "ocrConfidence": round(sum(z["confidence"] for z in zones) / len(zones), 2),
                    "matchingConfidence": 0.9,
                    "zones": zones,
                    "multipleLabelsWarning": True,
                    "source": list(set(room.get("source", ["opencv"]) + ["ocr"])),
                    "verified": False,
                }
            )
        else:
            # Bounded proximity check (<= max_proximity_px)
            best_idx = -1
            best_d = max_proximity_px
            for idx, cand in enumerate(candidates):
                if idx in matched_indices:
                    continue
                d = math.hypot(cx - cand["center"][0], cy - cand["center"][1])
                if d < best_d:
                    best_d = d
                    best_idx = idx

            if best_idx != -1:
                matched_indices.add(best_idx)
                cand = candidates[best_idx]
                match_conf = round(max(0.48, 0.82 - best_d / 180.0), 2)
                results.append(
                    {
                        "id": room["id"],
                        "type": cand["type"],
                        "displayName": cand["displayName"],
                        "polygon": room["polygon"],
                        "ocrText": cand["text"],
                        "ocrConfidence": cand["confidence"],
                        "matchingConfidence": match_conf,
                        "source": list(set(room.get("source", ["opencv"]) + ["ocr"])),
                        "verified": False,
                    }
                )
            else:
                results.append(
                    {
                        "id": room["id"],
                        "type": "other",
                        "displayName": room.get("displayName", "Unlabeled Space"),
                        "polygon": room["polygon"],
                        "ocrText": None,
                        "ocrConfidence": None,
                        "matchingConfidence": 0.0,
                        "source": room.get("source", ["opencv"]),
                        "verified": False,
                    }
                )

    unmatched = [c for idx, c in enumerate(candidates) if idx not in matched_indices]
    return {"rooms": results, "unmatchedLabels": unmatched}
