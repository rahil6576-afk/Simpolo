import argparse
import json
import os
import cv2
import numpy as np


def decode_image(img_path: str, max_dim: int, rgba_out: str, png_out: str) -> None:
    img = cv2.imread(img_path, cv2.IMREAD_COLOR)
    if img is None:
        raise RuntimeError(f"Failed to read image: {img_path}")
    orig_h, orig_w = img.shape[:2]
    scale = min(1.0, max_dim / max(orig_w, orig_h))
    w = max(128, round(orig_w * scale))
    h = max(128, round(orig_h * scale))
    resized = cv2.resize(img, (w, h), interpolation=cv2.INTER_AREA if scale < 1.0 else cv2.INTER_LINEAR)
    rgba = cv2.cvtColor(resized, cv2.COLOR_BGR2RGBA)
    with open(rgba_out, "wb") as f:
        f.write(rgba.tobytes())
    ok, buf = cv2.imencode(".png", resized)
    if not ok:
        raise RuntimeError("Failed to encode resized PNG")
    with open(png_out, "wb") as f:
        f.write(buf.tobytes())
    print(json.dumps({
        "width": w,
        "height": h,
        "origWidth": orig_w,
        "origHeight": orig_h,
        "scaleFactor": scale,
    }))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["decode", "overlays"], required=True)
    parser.add_argument("--img", required=True)
    parser.add_argument("--max-dim", type=int, default=1024)
    parser.add_argument("--rgba-out")
    parser.add_argument("--png-out")
    parser.add_argument("--data")
    parser.add_argument("--out-dir")
    args = parser.parse_args()
    if args.mode == "decode":
        decode_image(args.img, args.max_dim, args.rgba_out, args.png_out)
