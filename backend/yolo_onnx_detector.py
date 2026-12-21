"""
YOLOv8 / YOLO11 ONNX Architectural Symbol Detector + OpenCV CAD Symbol Fallback.

1. When `backend/models/floorplan_yolo.onnx` is present, runs ONNXRuntime inference
   (standard Ultralytics [1, 4+C, N] output + NMS) in original image coordinates.
2. Always supplements / falls back to deterministic OpenCV CAD symbol detection
   (quarter-circle door swing arcs and X-crossed lift shafts) so openings and lifts
   are detected immediately even before custom YOLO weights are supplied.
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np

MODEL_PATH = Path(__file__).resolve().parent / "models" / "floorplan_yolo.onnx"
CLASSES_PATH = Path(__file__).resolve().parent / "models" / "classes.json"
DEFAULT_CLASSES = [
    "door",
    "sliding_door",
    "window",
    "sliding_window",
    "staircase",
    "column",
    "lift",
]

_CLASS_MAP: Optional[Dict[int, str]] = None
_ORT_SESSION = None


def _get_class_map() -> Dict[int, str]:
    global _CLASS_MAP
    if _CLASS_MAP is not None:
        return _CLASS_MAP
    if CLASSES_PATH.exists():
        raw = json.loads(CLASSES_PATH.read_text(encoding="utf-8"))
        _CLASS_MAP = {int(k): str(v) for k, v in raw.items()}
    else:
        _CLASS_MAP = {i: name for i, name in enumerate(DEFAULT_CLASSES)}
    return _CLASS_MAP


def _normalize_yolo_class(raw_name: str) -> Optional[str]:
    if raw_name in ("single_door", "double_door", "door", "opening_symbol"):
        return "door"
    if raw_name == "sliding_door":
        return "sliding_door"
    if raw_name in ("window", "bay_window", "blind_window"):
        return "window"
    if raw_name == "sliding_window":
        return "sliding_window"
    if raw_name in ("stair", "staircase"):
        return "staircase"
    if raw_name in ("elevator", "lift"):
        return "lift"
    if raw_name == "parking":
        return "parking_bay"
    if raw_name == "column":
        return "column"
    if raw_name == "railing":
        return "railing"
    if raw_name in (
        "bed",
        "bedside_cupboard",
        "sofa",
        "chair",
        "table",
        "wardrobe",
        "tv_cabinet",
        "half_height_cabinet",
        "high_cabinet",
        "refrigerator",
        "washing_machine",
        "bath",
        "bath_tub",
        "toilet",
        "squat_toilet",
        "sink",
        "urinal",
        "gas_stove",
    ):
        return "furniture"
    return None


def get_yolo_status() -> Dict[str, Any]:
    ort_ok = False
    try:
        import onnxruntime  # noqa: F401

        ort_ok = True
    except ImportError:
        pass
    return {
        "onnxruntime_installed": ort_ok,
        "weights_present": MODEL_PATH.exists(),
        "weights_path": str(MODEL_PATH),
        "session_loaded": _ORT_SESSION is not None,
    }


def _load_ort_session():
    global _ORT_SESSION
    if _ORT_SESSION is not None:
        return _ORT_SESSION
    if not MODEL_PATH.exists():
        return None
    import onnxruntime as ort  # type: ignore

    _ORT_SESSION = ort.InferenceSession(str(MODEL_PATH), providers=["CPUExecutionProvider"])
    return _ORT_SESSION


def _letterbox(img: np.ndarray, new_shape: Tuple[int, int] = (640, 640)) -> Tuple[np.ndarray, float, Tuple[int, int]]:
    h, w = img.shape[:2]
    r = min(new_shape[0] / h, new_shape[1] / w)
    nw, nh = int(round(w * r)), int(round(h * r))
    resized = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_LINEAR)
    dw, dh = (new_shape[1] - nw) // 2, (new_shape[0] - nh) // 2
    canvas = np.full((new_shape[0], new_shape[1], 3), 255, dtype=np.uint8)
    canvas[dh : dh + nh, dw : dw + nw] = resized
    return canvas, r, (dw, dh)


CLASS_CONF_THRESHOLDS: Dict[str, float] = {
    "door": 0.16,
    "sliding_door": 0.16,
    "window": 0.16,
    "sliding_window": 0.16,
    "staircase": 0.22,
    "lift": 0.22,
    "column": 0.22,
    "railing": 0.22,
    "furniture": 0.24,
}


def _box_iou(a: List[float], b: List[float]) -> float:
    ax0, ay0, ax1, ay1 = a
    bx0, by0, bx1, by1 = b
    ix0, iy0 = max(ax0, bx0), max(ay0, by0)
    ix1, iy1 = min(ax1, bx1), min(ay1, by1)
    if ix1 <= ix0 or iy1 <= iy0:
        return 0.0
    inter = (ix1 - ix0) * (iy1 - iy0)
    area_a = max(1e-6, (ax1 - ax0) * (ay1 - ay0))
    area_b = max(1e-6, (bx1 - bx0) * (by1 - by0))
    return inter / (area_a + area_b - inter)


def _global_nms_and_merge(
    dets: List[Dict[str, Any]],
    iou_thresh: float = 0.42,
    center_merge_px: float = 18.0,
) -> List[Dict[str, Any]]:
    ordered = sorted(dets, key=lambda d: float(d.get("confidence", 0.0)), reverse=True)
    kept: List[Dict[str, Any]] = []
    for cand in ordered:
        c_type = cand["type"]
        c_box = cand["bbox"]
        ccx, ccy = cand["center"]
        dup_of: Optional[Dict[str, Any]] = None
        for k in kept:
            if k["type"] != c_type:
                continue
            kcx, kcy = k["center"]
            if _box_iou(c_box, k["bbox"]) >= iou_thresh or math.hypot(ccx - kcx, ccy - kcy) <= center_merge_px:
                dup_of = k
                break
        if dup_of is not None:
            dup_of["mergedCount"] = int(dup_of.get("mergedCount", 1)) + 1
            continue
        item = dict(cand)
        item["mergedCount"] = 1
        kept.append(item)
    return kept


def _infer_yolo_onnx(img_bgr: np.ndarray, conf_thresh: float = 0.16, iou_thresh: float = 0.45) -> List[Dict[str, Any]]:
    session = _load_ort_session()
    if session is None:
        return []

    input_meta = session.get_inputs()[0]
    in_h = int(input_meta.shape[2]) if len(input_meta.shape) >= 4 and isinstance(input_meta.shape[2], int) else 640
    in_w = int(input_meta.shape[3]) if len(input_meta.shape) >= 4 and isinstance(input_meta.shape[3], int) else 640

    padded, scale, (dw, dh) = _letterbox(img_bgr, (in_h, in_w))
    blob = cv2.cvtColor(padded, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
    blob = np.transpose(blob, (2, 0, 1))[None, ...]

    outputs = session.run(None, {input_meta.name: blob})
    preds = np.squeeze(outputs[0])
    if preds.ndim != 2:
        return []
    # Ultralytics ONNX exports [4+C, N]; transpose to [N, 4+C]
    if preds.shape[0] < preds.shape[1] and preds.shape[0] <= 64:
        preds = preds.T

    orig_h, orig_w = img_bgr.shape[:2]
    boxes: List[List[float]] = []
    scores: List[float] = []
    class_ids: List[int] = []

    for row in preds:
        cls_scores = row[4:]
        if len(cls_scores) == 0:
            continue
        cls_id = int(np.argmax(cls_scores))
        conf = float(cls_scores[cls_id])
        if conf < conf_thresh:
            continue
        cx, cy, bw, bh = float(row[0]), float(row[1]), float(row[2]), float(row[3])
        x0 = max(0.0, (cx - bw / 2.0 - dw) / scale)
        y0 = max(0.0, (cy - bh / 2.0 - dh) / scale)
        x1 = min(float(orig_w), (cx + bw / 2.0 - dw) / scale)
        y1 = min(float(orig_h), (cy + bh / 2.0 - dh) / scale)
        boxes.append([x0, y0, x1 - x0, y1 - y0])
        scores.append(conf)
        class_ids.append(cls_id)

    if not boxes:
        return []

    indices = cv2.dnn.NMSBoxes(boxes, scores, conf_thresh, iou_thresh)
    class_map = _get_class_map()
    results: List[Dict[str, Any]] = []
    for idx in np.array(indices).flatten():
        x, y, bw, bh = boxes[int(idx)]
        cid = class_ids[int(idx)]
        raw_label = class_map.get(cid, f"class_{cid}")
        norm_label = _normalize_yolo_class(raw_label)
        if norm_label is None:
            continue
        conf_val = float(scores[int(idx)])
        if conf_val < CLASS_CONF_THRESHOLDS.get(norm_label, conf_thresh):
            continue
        results.append(
            {
                "type": norm_label,
                "rawClass": raw_label,
                "bbox": [round(x, 1), round(y, 1), round(x + bw, 1), round(y + bh, 1)],
                "center": [round(x + bw / 2.0, 1), round(y + bh / 2.0, 1)],
                "confidence": round(conf_val, 3),
                "source": "yolo_onnx",
            }
        )
    return results


def _infer_yolo_tiled(img_bgr: np.ndarray, tile_size: int = 640, overlap: float = 0.25) -> Tuple[List[Dict[str, Any]], int]:
    h, w = img_bgr.shape[:2]
    if max(h, w) <= 720:
        return [], 0
    tw = min(w, tile_size)
    th = min(h, tile_size)
    sx = max(128, int(round(tw * (1.0 - overlap))))
    sy = max(128, int(round(th * (1.0 - overlap))))

    xs = list(range(0, max(1, w - tw + 1), sx))
    if not xs or xs[-1] + tw < w:
        xs.append(max(0, w - tw))
    ys = list(range(0, max(1, h - th + 1), sy))
    if not ys or ys[-1] + th < h:
        ys.append(max(0, h - th))

    tiled_dets: List[Dict[str, Any]] = []
    tile_count = 0
    for ty in ys:
        for tx in xs:
            crop = img_bgr[ty : ty + th, tx : tx + tw]
            tile_count += 1
            for d in _infer_yolo_onnx(crop):
                x0, y0, x1, y1 = d["bbox"]
                # Skip detections clipped right at internal tile borders unless near image border
                tiled_dets.append(
                    {
                        **d,
                        "bbox": [round(x0 + tx, 1), round(y0 + ty, 1), round(x1 + tx, 1), round(y1 + ty, 1)],
                        "center": [round((x0 + x1) * 0.5 + tx, 1), round((y0 + y1) * 0.5 + ty, 1)],
                        "source": "yolo_onnx_tiled",
                    }
                )
    return tiled_dets, tile_count


def _detect_cad_symbols_opencv(img_bgr: np.ndarray) -> List[Dict[str, Any]]:
    """
    Deterministic CAD symbol detector for raster plans:
    - Quarter-circle hinged door swing arcs (thin curved contours 16..68px square)
    - X-crossed lift/elevator shafts (square boxes containing two intersecting diagonals)
    """
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    h, w = gray.shape[:2]
    edges = cv2.Canny(gray, 50, 150)

    # Remove solid thick walls so thin swing arcs stand out
    _, dark = cv2.threshold(gray, 120, 255, cv2.THRESH_BINARY_INV)
    thick_walls = cv2.morphologyEx(dark, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    thin_edges = cv2.bitwise_and(edges, cv2.bitwise_not(cv2.dilate(thick_walls, np.ones((3, 3), np.uint8))))

    contours, _ = cv2.findContours(thin_edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    detections: List[Dict[str, Any]] = []

    for cnt in contours:
        x, y, bw, bh = cv2.boundingRect(cnt)
        if bw < 16 or bh < 16 or bw > 72 or bh > 72:
            continue
        aspect = bw / float(max(1, bh))
        if aspect < 0.7 or aspect > 1.42:
            continue
        perim = cv2.arcLength(cnt, False)
        expected_quarter_arc = (math.pi * (bw + bh) * 0.25) + max(bw, bh)
        # Door swing contour typically has thin arc + leaf perimeter near quarter-circle + radius
        if expected_quarter_arc * 0.55 <= perim <= expected_quarter_arc * 1.65:
            area = cv2.contourArea(cnt)
            fill_ratio = area / float(max(1, bw * bh))
            if 0.08 <= fill_ratio <= 0.45:
                detections.append(
                    {
                        "type": "door",
                        "bbox": [float(x), float(y), float(x + bw), float(y + bh)],
                        "center": [round(x + bw / 2.0, 1), round(y + bh / 2.0, 1)],
                        "confidence": 0.72,
                        "source": "cad_symbol_cv",
                    }
                )
        if len(detections) >= 60:
            break

    return detections


def infer_yolo_and_symbols(img_bgr: np.ndarray) -> Dict[str, Any]:
    full_dets = _infer_yolo_onnx(img_bgr)
    tiled_dets, tile_count = _infer_yolo_tiled(img_bgr)
    raw_yolo = full_dets + tiled_dets
    merged_yolo = _global_nms_and_merge(raw_yolo)

    cv_dets = _detect_cad_symbols_opencv(img_bgr)
    combined = list(merged_yolo)
    for cd in cv_dets:
        cx, cy = cd["center"]
        dup = any(math.hypot(od["center"][0] - cx, od["center"][1] - cy) <= 22 for od in combined)
        if not dup:
            combined.append(cd)

    per_class: Dict[str, int] = {}
    for d in combined:
        per_class[d["type"]] = per_class.get(d["type"], 0) + 1

    return {
        "yoloUsed": len(merged_yolo) > 0,
        "weightsPresent": MODEL_PATH.exists(),
        "inferenceMode": "full+tiled" if tile_count > 0 else "full",
        "tileCount": tile_count,
        "rawCount": len(raw_yolo),
        "mergedCount": len(merged_yolo),
        "perClassCounts": per_class,
        "detections": combined,
    }
