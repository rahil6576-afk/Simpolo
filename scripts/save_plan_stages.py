import argparse
import json
import os
import cv2
import numpy as np


def save_stages(img_path: str, max_dim: int, data_path: str, out_dir: str) -> None:
    os.makedirs(out_dir, exist_ok=True)
    img = cv2.imread(img_path, cv2.IMREAD_COLOR)
    if img is None:
        raise RuntimeError(f"Cannot read {img_path}")
    orig_h, orig_w = img.shape[:2]
    scale = min(1.0, max_dim / max(orig_w, orig_h))
    w = max(128, round(orig_w * scale))
    h = max(128, round(orig_h * scale))
    base = cv2.resize(img, (w, h), interpolation=cv2.INTER_AREA if scale < 1.0 else cv2.INTER_LINEAR)

    with open(data_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    # 1. Preprocessed gray
    if "grayPath" in data and os.path.exists(data["grayPath"]):
        gray = np.fromfile(data["grayPath"], dtype=np.uint8).reshape((h, w))
        cv2.imwrite(os.path.join(out_dir, "stage_1_preprocessed.png"), gray)

    # 2. Raw wall mask (cleanWallMask)
    if "cleanWallMaskPath" in data and os.path.exists(data["cleanWallMaskPath"]):
        mask = np.fromfile(data["cleanWallMaskPath"], dtype=np.uint8).reshape((h, w)) * 255
        cv2.imwrite(os.path.join(out_dir, "stage_2_raw_wall_mask.png"), mask)

    # 3. Structural mask (if saved)
    if "structuralMaskPath" in data and os.path.exists(data["structuralMaskPath"]):
        smask = np.fromfile(data["structuralMaskPath"], dtype=np.uint8).reshape((h, w)) * 255
        cv2.imwrite(os.path.join(out_dir, "stage_3_structural_mask.png"), smask)

    # 4. Vectorised walls
    ov_walls = base.copy()
    for wl in data.get("walls", []):
        x1, y1, x2, y2 = int(round(wl["x1"])), int(round(wl["y1"])), int(round(wl["x2"])), int(round(wl["y2"]))
        color = (0, 180, 0) if not wl.get("disconnected") else (0, 0, 220)
        cv2.line(ov_walls, (x1, y1), (x2, y2), color, 3)
    cv2.putText(ov_walls, f"Vectorised Walls: {len(data.get('walls', []))}", (12, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 130, 0), 2)
    cv2.imwrite(os.path.join(out_dir, "stage_4_vectorized_walls.png"), ov_walls)

    # 5. Openings
    ov_ops = ov_walls.copy()
    for op in data.get("openings", []):
        x1, y1, x2, y2 = int(round(op["x1"])), int(round(op["y1"])), int(round(op["x2"])), int(round(op["y2"]))
        c = (255, 140, 0) if op.get("type") == "window" else (220, 0, 220)
        cv2.line(ov_ops, (x1, y1), (x2, y2), c, 4)
    cv2.putText(ov_ops, f"Openings: {len(data.get('openings', []))}", (12, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (180, 0, 180), 2)
    cv2.imwrite(os.path.join(out_dir, "stage_5_openings.png"), ov_ops)

    # 6. Rooms
    ov_rooms = base.copy()
    for rm in data.get("rooms", []):
        pts = np.array([[int(round(p[0])), int(round(p[1]))] for p in rm.get("polygonPx", [])], dtype=np.int32)
        if len(pts) >= 3:
            cv2.polylines(ov_rooms, [pts], True, (220, 100, 0), 2)
            cx = int(np.mean(pts[:, 0]))
            cy = int(np.mean(pts[:, 1]))
            cv2.putText(ov_rooms, f"{rm.get('name', '?')[:14]}", (cx - 25, cy), cv2.FONT_HERSHEY_SIMPLEX, 0.38, (180, 50, 0), 1)
    cv2.putText(ov_rooms, f"Rooms: {len(data.get('rooms', []))}", (12, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (200, 60, 0), 2)
    cv2.imwrite(os.path.join(out_dir, "stage_6_rooms.png"), ov_rooms)

    print(json.dumps({
        "saved": sorted(os.listdir(out_dir)),
        "width": w,
        "height": h,
        "origWidth": orig_w,
        "origHeight": orig_h,
    }))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--img", required=True)
    p.add_argument("--max-dim", type=int, default=1024)
    p.add_argument("--data", required=True)
    p.add_argument("--out-dir", required=True)
    args = p.parse_args()
    save_stages(args.img, args.max_dim, args.data, args.out_dir)
