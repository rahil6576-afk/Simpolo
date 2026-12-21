"""
OpenCV Curve-Aware & Diagonal Architectural Boundary Detector.
Extracts:
1. Diagonal structural walls (HoughLinesP non-orthogonal segments >= 36px with wall support).
2. Curved architectural railings / bay boundaries / curved gardens (smooth contours >= 60px,
   filtering out small quarter-circle door swing arcs and furniture noise).
"""
from __future__ import annotations

import math
from typing import Any, Dict, List

import cv2
import numpy as np


def detect_curves_and_diagonals(img_bgr: np.ndarray) -> Dict[str, Any]:
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    h, w = gray.shape[:2]

    # 1. Diagonal structural walls (continuous neutral dark strokes >= 48px, angled 18..72 deg)
    _, dark_mask = cv2.threshold(gray, 130, 255, cv2.THRESH_BINARY_INV)
    lines = cv2.HoughLinesP(
        dark_mask,
        rho=1,
        theta=np.pi / 180.0,
        threshold=45,
        minLineLength=max(48, int(min(w, h) * 0.075)),
        maxLineGap=4,
    )
    diagonal_walls: List[Dict[str, Any]] = []
    if lines is not None:
        for line in np.asarray(lines).reshape(-1, 4):
            x1, y1, x2, y2 = [float(v) for v in line]
            ang = abs(math.degrees(math.atan2(y2 - y1, x2 - x1))) % 180.0
            # Only genuinely diagonal angles (18..72 or 108..162 deg) so text runs (~10 deg) are rejected
            if (18.0 <= ang <= 72.0) or (108.0 <= ang <= 162.0):
                # Require >= 72% continuous dark-ink support along the segment (rejects spaced letters like BALCONY)
                seg_len = max(1.0, math.hypot(x2 - x1, y2 - y1))
                steps = max(12, int(seg_len / 2))
                hits = 0
                for s in range(steps + 1):
                    t = s / steps
                    px = min(w - 1, max(0, int(round(x1 + (x2 - x1) * t))))
                    py = min(h - 1, max(0, int(round(y1 + (y2 - y1) * t))))
                    if np.any(dark_mask[max(0, py - 1) : min(h, py + 2), max(0, px - 1) : min(w, px + 2)] > 0):
                        hits += 1
                if hits / (steps + 1) < 0.72:
                    continue
                # Check midpoint thickness isn't a giant dark road (>22px wide)
                mx, my = int((x1 + x2) / 2), int((y1 + y2) / 2)
                nx, ny = -(y2 - y1), (x2 - x1)
                nlen = max(1.0, math.hypot(nx, ny))
                ux, uy = nx / nlen, ny / nlen
                thick = 0
                for d in range(-18, 19):
                    sx = min(w - 1, max(0, int(round(mx + ux * d))))
                    sy = min(h - 1, max(0, int(round(my + uy * d))))
                    if dark_mask[sy, sx] > 0:
                        thick += 1
                if 3 <= thick <= 22:
                    diagonal_walls.append(
                        {
                            "x1": round(x1, 1),
                            "y1": round(y1, 1),
                            "x2": round(x2, 1),
                            "y2": round(y2, 1),
                            "thickness": float(max(4, min(14, thick))),
                            "orientation": "diag",
                            "confidence": 0.82,
                        }
                    )

    # 2. Curved architectural arcs/railings (light-grey curved balcony/terrace edges >= 65px)
    edges = cv2.Canny(gray, 35, 110)
    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    curved_arcs: List[Dict[str, Any]] = []
    for cnt in contours:
        perim = cv2.arcLength(cnt, False)
        if perim < 65 or perim > max(w, h) * 2.5:
            continue
        x, y, bw, bh = cv2.boundingRect(cnt)
        # Skip small square door-swing arcs (<=72px) and pure H/V straight lines
        if bw <= 72 and bh <= 72:
            continue
        approx = cv2.approxPolyDP(cnt, 2.5, False)
        if len(approx) < 5:
            continue
        # Measure curvature: ratio of polyline length to chord length > 1.06 indicates curved arc
        pts = [[round(float(pt[0][0]), 1), round(float(pt[0][1]), 1)] for pt in approx]
        chord = math.hypot(pts[-1][0] - pts[0][0], pts[-1][1] - pts[0][1])
        if chord > 20 and perim / max(1.0, chord) >= 1.06:
            curved_arcs.append(
                {
                    "points": pts[:40],
                    "arcLength": round(float(perim), 1),
                    "confidence": 0.78,
                }
            )
        if len(curved_arcs) >= 24:
            break

    return {
        "diagonalWalls": diagonal_walls[:40],
        "curvedArcs": curved_arcs,
    }
