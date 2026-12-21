"""
FastAPI adapter for CubiCasa5k-master PyTorch floor-plan inference.
Loads `hg_furukawa_original` + `model_best_val_loss_var.pkl` once and runs CPU/GPU inference.
"""
from __future__ import annotations

from pathlib import Path
import sys
from typing import Any, Dict, List, Optional, Tuple
import cv2
import numpy as np

CUBICASA_ROOT = Path(__file__).resolve().parent.parent / "CubiCasa5k-master"
WEIGHTS_PATH = CUBICASA_ROOT / "runs_cubi" / "model_best_val_loss_var.pkl"

if CUBICASA_ROOT.exists():
    sys.path.insert(0, str(CUBICASA_ROOT))

ROOM_CLASSES = [
    "Background",
    "Outdoor",
    "Wall",
    "Kitchen",
    "Living Room",
    "Bedroom",
    "Bath",
    "Hallway",
    "Railing",
    "Storage",
    "Garage",
    "Other rooms",
]

ICON_CLASSES = [
    "Empty",
    "Window",
    "Door",
    "Closet",
    "Electr. Appl.",
    "Toilet",
    "Sink",
    "Sauna bench",
    "Fire Place",
    "Bathtub",
    "Chimney",
]

_MODEL_CACHE: Optional[Tuple[Any, Any]] = None


def get_cubicasa_status() -> Dict[str, Any]:
    torch_ok = False
    cuda_ok = False
    try:
        import torch

        torch_ok = True
        cuda_ok = bool(torch.cuda.is_available())
    except ImportError:
        pass
    return {
        "repo_present": CUBICASA_ROOT.exists(),
        "weights_present": WEIGHTS_PATH.exists(),
        "weights_path": str(WEIGHTS_PATH),
        "torch_installed": torch_ok,
        "cuda_available": cuda_ok,
        "model_loaded": _MODEL_CACHE is not None,
    }


def _load_model():
    global _MODEL_CACHE
    if _MODEL_CACHE is not None:
        return _MODEL_CACHE

    import torch
    from floortrans.models.hg_furukawa_original import hg_furukawa_original

    if not WEIGHTS_PATH.exists():
        raise FileNotFoundError(f"CubiCasa weights not found at {WEIGHTS_PATH}")

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    checkpoint = torch.load(WEIGHTS_PATH, map_location=device, weights_only=False)
    model = hg_furukawa_original(n_classes=51)
    model.conv4_ = torch.nn.Conv2d(256, 44, bias=True, kernel_size=1)
    model.upsample = torch.nn.ConvTranspose2d(44, 44, kernel_size=4, stride=4)
    model.load_state_dict(checkpoint["model_state"])
    model.to(device)
    model.eval()
    _MODEL_CACHE = (model, device)
    return _MODEL_CACHE


def infer_cubicasa_from_bgr(img_bgr: np.ndarray) -> Dict[str, Any]:
    """Run CubiCasa5k semantic segmentation and return room/wall/icon polygons in original image coords."""
    import torch
    import torch.nn.functional as F

    model, device = _load_model()
    orig_h, orig_w = img_bgr.shape[:2]

    # Resize longest side to max 1024 and pad to multiple of 32 for hourglass network
    max_side = 1024
    scale = min(1.0, max_side / max(orig_h, orig_w))
    rw = max(64, int(round(orig_w * scale)))
    rh = max(64, int(round(orig_h * scale)))
    pad_w = ((rw + 31) // 32) * 32
    pad_h = ((rh + 31) // 32) * 32

    img_rgb = cv2.cvtColor(cv2.resize(img_bgr, (rw, rh), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGB)
    padded = np.full((pad_h, pad_w, 3), 255, dtype=np.uint8)
    padded[:rh, :rw] = img_rgb

    tensor = torch.from_numpy((padded.astype(np.float32) / 255.0) * 2.0 - 1.0).permute(2, 0, 1).unsqueeze(0).to(device)

    with torch.no_grad():
        pred = model(tensor)
        pred = F.interpolate(pred, size=(pad_h, pad_w), mode="bilinear", align_corners=False)
        pred = pred[:, :, :rh, :rw]
        # Resize segmentation back to original image coordinates
        pred = F.interpolate(pred, size=(orig_h, orig_w), mode="bilinear", align_corners=False)

    # Split: [21 heatmaps, 12 room_cls, 11 icon_cls]
    rooms_logits = pred[0, 21:33]
    icons_logits = pred[0, 33:44]
    rooms_prob = torch.softmax(rooms_logits, dim=0).cpu().numpy()
    icons_prob = torch.softmax(icons_logits, dim=0).cpu().numpy()

    room_seg = np.argmax(rooms_prob, axis=0)
    icon_seg = np.argmax(icons_prob, axis=0)

    detected_rooms: List[Dict[str, Any]] = []
    min_area = max(220, int(orig_w * orig_h * 0.0006))

    for cls_idx in range(1, len(ROOM_CLASSES)):
        cls_name = ROOM_CLASSES[cls_idx]
        if cls_name == "Wall":
            continue
        mask = (room_seg == cls_idx).astype(np.uint8) * 255
        num_labels, labels, stats, centroids = cv2.connectedComponentsWithStats(mask, connectivity=8)
        for lbl in range(1, num_labels):
            area = int(stats[lbl, cv2.CC_STAT_AREA])
            if area < min_area:
                continue
            comp_mask = (labels == lbl).astype(np.uint8) * 255
            contours, _ = cv2.findContours(comp_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            if not contours:
                continue
            cnt = max(contours, key=cv2.contourArea)
            eps = max(1.5, 0.008 * cv2.arcLength(cnt, True))
            approx = cv2.approxPolyDP(cnt, eps, True)
            poly = [[round(float(pt[0][0]), 1), round(float(pt[0][1]), 1)] for pt in approx]
            if len(poly) < 3:
                continue
            conf = float(np.mean(rooms_prob[cls_idx][labels == lbl]))
            detected_rooms.append(
                {
                    "id": f"cubi_room_{len(detected_rooms) + 1}",
                    "cubiClass": cls_name,
                    "polygonPx": poly,
                    "areaPx": area,
                    "centerX": round(float(centroids[lbl][0]), 1),
                    "centerY": round(float(centroids[lbl][1]), 1),
                    "confidence": round(conf, 3),
                }
            )

    detected_openings: List[Dict[str, Any]] = []
    for icon_idx in (1, 2):  # Window, Door
        icon_name = ICON_CLASSES[icon_idx].lower()
        mask = (icon_seg == icon_idx).astype(np.uint8) * 255
        num_labels, labels, stats, centroids = cv2.connectedComponentsWithStats(mask, connectivity=8)
        for lbl in range(1, num_labels):
            area = int(stats[lbl, cv2.CC_STAT_AREA])
            if area < 24:
                continue
            x, y, bw, bh = [int(stats[lbl, k]) for k in (cv2.CC_STAT_LEFT, cv2.CC_STAT_TOP, cv2.CC_STAT_WIDTH, cv2.CC_STAT_HEIGHT)]
            conf = float(np.mean(icons_prob[icon_idx][labels == lbl]))
            detected_openings.append(
                {
                    "type": icon_name,
                    "bbox": [x, y, x + bw, y + bh],
                    "center": [round(float(centroids[lbl][0]), 1), round(float(centroids[lbl][1]), 1)],
                    "confidence": round(conf, 3),
                }
            )

    # Extract clean horizontal & vertical structural wall segments from CubiCasa's Wall class (index 2)
    wall_prob = rooms_prob[2]
    wall_bin = ((wall_prob >= 0.35) | (room_seg == 2)).astype(np.uint8) * 255
    wall_segments: List[Dict[str, Any]] = []
    min_wall_len = max(24, int(min(orig_w, orig_h) * 0.032))

    h_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (min_wall_len, 1))
    v_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (1, min_wall_len))
    h_walls_mask = cv2.morphologyEx(wall_bin, cv2.MORPH_OPEN, h_kernel)
    v_walls_mask = cv2.morphologyEx(wall_bin, cv2.MORPH_OPEN, v_kernel)

    for orient, wmask in (("h", h_walls_mask), ("v", v_walls_mask)):
        num_w, wlabels, wstats, _ = cv2.connectedComponentsWithStats(wmask, connectivity=8)
        for lbl in range(1, num_w):
            x, y, bw, bh = [
                int(wstats[lbl, k])
                for k in (cv2.CC_STAT_LEFT, cv2.CC_STAT_TOP, cv2.CC_STAT_WIDTH, cv2.CC_STAT_HEIGHT)
            ]
            if orient == "h" and bw >= min_wall_len and bh <= 28:
                cy = round(y + bh / 2.0, 1)
                conf = float(np.mean(wall_prob[wlabels == lbl]))
                wall_segments.append(
                    {
                        "x1": float(x),
                        "y1": cy,
                        "x2": float(x + bw),
                        "y2": cy,
                        "thickness": float(max(4, min(14, bh))),
                        "orientation": "h",
                        "confidence": round(conf, 3),
                    }
                )
            elif orient == "v" and bh >= min_wall_len and bw <= 28:
                cx = round(x + bw / 2.0, 1)
                conf = float(np.mean(wall_prob[wlabels == lbl]))
                wall_segments.append(
                    {
                        "x1": cx,
                        "y1": float(y),
                        "x2": cx,
                        "y2": float(y + bh),
                        "thickness": float(max(4, min(14, bw))),
                        "orientation": "v",
                        "confidence": round(conf, 3),
                    }
                )

    return {
        "imageWidth": orig_w,
        "imageHeight": orig_h,
        "device": str(device),
        "rooms": detected_rooms,
        "openings": detected_openings,
        "wallSegments": wall_segments,
    }
