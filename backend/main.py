"""
FastAPI Recognition Service Entrypoint.
Combines CubiCasa5k PyTorch inference, room-name association, and Wall Graph topology.
"""
from __future__ import annotations

import base64
import time
import uuid
from typing import Any, Dict, List
import cv2
import numpy as np
from fastapi import BackgroundTasks, FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from cubicasa_adapter import get_cubicasa_status, infer_cubicasa_from_bgr
from catalogue_extractor import extract_tile_catalogue_pdf
from curve_detector import detect_curves_and_diagonals
from ocr_room_matcher import associate_ocr_to_polygons
from vector_pdf_extractor import extract_vector_pdf_elements
from wall_graph import build_wall_graph
from yolo_onnx_detector import get_yolo_status, infer_yolo_and_symbols

_RAPID_OCR = None


def _get_rapid_ocr():
    global _RAPID_OCR
    if _RAPID_OCR is None:
        from rapidocr_onnxruntime import RapidOCR  # type: ignore
        _RAPID_OCR = RapidOCR()
    return _RAPID_OCR

app = FastAPI(title="TileVision Architectural Recognition Service", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def root() -> Dict[str, Any]:
    return {
        "service": "TileVision CubiCasa5k API",
        "frontendUrl": "http://localhost:5173",
        "health": "/health",
        "docs": "/docs",
    }


@app.get("/health")
def health() -> Dict[str, Any]:
    return {"status": "ok", "cubicasa": get_cubicasa_status(), "yolo": get_yolo_status()}


@app.post("/yolo-infer")
def yolo_infer(payload: Dict[str, Any]) -> Dict[str, Any]:
    data_url = payload.get("imageDataUrl", "")
    if not data_url:
        raise HTTPException(status_code=400, detail="imageDataUrl is required")
    b64 = data_url.split(",", 1)[-1]
    raw = base64.b64decode(b64)
    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Could not decode image")
    return infer_yolo_and_symbols(img)


@app.post("/cubicasa-infer")
def cubicasa_infer(payload: Dict[str, Any]) -> Dict[str, Any]:
    data_url = payload.get("imageDataUrl", "")
    if not data_url:
        raise HTTPException(status_code=400, detail="imageDataUrl is required")
    b64 = data_url.split(",", 1)[-1]
    raw = base64.b64decode(b64)
    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Could not decode image")
    return infer_cubicasa_from_bgr(img)


@app.post("/ocr-infer")
def ocr_infer(payload: Dict[str, Any]) -> Dict[str, Any]:
    data_url = payload.get("imageDataUrl", "")
    if not data_url:
        raise HTTPException(status_code=400, detail="imageDataUrl is required")
    b64 = data_url.split(",", 1)[-1]
    raw = base64.b64decode(b64)
    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Could not decode image")

    ocr = _get_rapid_ocr()
    h_img, w_img = img.shape[:2]
    detections: List[Dict[str, Any]] = []

    def _collect(crop_img: np.ndarray, ox: int, oy: int) -> None:
        res, _ = ocr(crop_img)
        for item in res or []:
            box, text, conf = item[0], str(item[1]).strip(), float(item[2])
            if not text:
                continue
            xs = [float(pt[0]) + ox for pt in box]
            ys = [float(pt[1]) + oy for pt in box]
            cx = round(sum(xs) / 4.0, 1)
            cy = round(sum(ys) / 4.0, 1)
            dup = any(
                abs(d["center"][0] - cx) <= 18
                and abs(d["center"][1] - cy) <= 18
                and d["text"].upper() == text.upper()
                for d in detections
            )
            if not dup:
                detections.append(
                    {
                        "text": text,
                        "confidence": round(conf, 3),
                        "bbox": [round(min(xs), 1), round(min(ys), 1), round(max(xs), 1), round(max(ys), 1)],
                        "center": [cx, cy],
                    }
                )

    _collect(img, 0, 0)
    # For large/dense sheets (>1400px), run 2x2 overlapping tiles so small labels stay crisp
    if max(h_img, w_img) > 1400:
        mx = int(w_img * 0.56)
        my = int(h_img * 0.56)
        ox2 = max(0, int(w_img * 0.44))
        oy2 = max(0, int(h_img * 0.44))
        _collect(img[:my, :mx], 0, 0)
        _collect(img[:my, ox2:], ox2, 0)
        _collect(img[oy2:, :mx], 0, oy2)
        _collect(img[oy2:, ox2:], ox2, oy2)

    # 90-degree rotated pass for vertical text (e.g. street names, vertical bays)
    rot_img = cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)
    rot_res, _ = ocr(rot_img)
    for item in rot_res or []:
        box, text, conf = item[0], str(item[1]).strip(), float(item[2])
        if not text or conf < 0.55:
            continue
        # Map 90-CW coords (rx, ry) back to original (x, y): x = ry, y = h_img - rx
        orig_pts = [[float(pt[1]), float(h_img) - float(pt[0])] for pt in box]
        xs = [p[0] for p in orig_pts]
        ys = [p[1] for p in orig_pts]
        cx = round(sum(xs) / 4.0, 1)
        cy = round(sum(ys) / 4.0, 1)
        dup = any(
            abs(d["center"][0] - cx) <= 22 and abs(d["center"][1] - cy) <= 22
            for d in detections
        )
        if not dup:
            detections.append(
                {
                    "text": text,
                    "confidence": round(conf, 3),
                    "bbox": [round(min(xs), 1), round(min(ys), 1), round(max(xs), 1), round(max(ys), 1)],
                    "center": [cx, cy],
                }
            )

    return {"detections": detections}


@app.post("/curve-infer")
def curve_infer(payload: Dict[str, Any]) -> Dict[str, Any]:
    data_url = payload.get("imageDataUrl", "")
    if not data_url:
        raise HTTPException(status_code=400, detail="imageDataUrl is required")
    b64 = data_url.split(",", 1)[-1]
    raw = base64.b64decode(b64)
    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Could not decode image")
    return detect_curves_and_diagonals(img)


@app.post("/vector-pdf")
def vector_pdf(payload: Dict[str, Any]) -> Dict[str, Any]:
    pdf_b64 = payload.get("pdfBase64", "")
    if not pdf_b64:
        raise HTTPException(status_code=400, detail="pdfBase64 is required")
    page_index = int(payload.get("pageIndex", 0))
    target_width = int(payload.get("targetWidth", 1280))
    target_height = int(payload.get("targetHeight", 960))
    raw_pdf = base64.b64decode(pdf_b64.split(",", 1)[-1])
    return extract_vector_pdf_elements(raw_pdf, page_index, target_width, target_height)


@app.post("/catalogue-pdf")
def catalogue_pdf(payload: Dict[str, Any]) -> Dict[str, Any]:
    pdf_b64 = payload.get("pdfBase64", "")
    file_name = str(payload.get("fileName", "catalogue.pdf"))
    if not pdf_b64:
        raise HTTPException(status_code=400, detail="pdfBase64 is required")
    raw_pdf = base64.b64decode(pdf_b64.split(",", 1)[-1])
    return extract_tile_catalogue_pdf(raw_pdf, file_name=file_name, ocr_fn=_get_rapid_ocr())


@app.post("/catalogue-pdf-upload")
async def catalogue_pdf_upload(file: UploadFile = File(...)) -> Dict[str, Any]:
    raw_pdf = await file.read()
    if not raw_pdf:
        raise HTTPException(status_code=400, detail="Empty PDF file")
    return extract_tile_catalogue_pdf(raw_pdf, file_name=file.filename or "catalogue.pdf", ocr_fn=_get_rapid_ocr())


@app.post("/analyze-associations")
def analyze_associations(payload: Dict[str, Any]) -> Dict[str, Any]:
    polygons: List[Dict[str, Any]] = payload.get("polygons", [])
    walls: List[Dict[str, Any]] = payload.get("walls", [])
    openings: List[Dict[str, Any]] = payload.get("openings", [])
    ocr_detections: List[Dict[str, Any]] = payload.get("ocrDetections", [])

    matched = associate_ocr_to_polygons(polygons, ocr_detections)
    graph = build_wall_graph(walls, openings)
    return {
        "rooms": matched["rooms"],
        "unmatchedLabels": matched["unmatchedLabels"],
        "wallGraph": graph,
    }


JOBS: Dict[str, Dict[str, Any]] = {}


def _run_cubicasa_job(job_id: str, img_bgr: np.ndarray) -> None:
    JOBS[job_id]["status"] = "running"
    JOBS[job_id]["startedAt"] = time.time()
    try:
        result = infer_cubicasa_from_bgr(img_bgr)
        JOBS[job_id]["status"] = "completed"
        JOBS[job_id]["result"] = result
    except Exception as exc:  # pragma: no cover
        JOBS[job_id]["status"] = "failed"
        JOBS[job_id]["error"] = str(exc)
    finally:
        JOBS[job_id]["finishedAt"] = time.time()


@app.post("/jobs/cubicasa")
def enqueue_cubicasa_job(payload: Dict[str, Any], background_tasks: BackgroundTasks) -> Dict[str, Any]:
    data_url = payload.get("imageDataUrl", "")
    if not data_url:
        raise HTTPException(status_code=400, detail="imageDataUrl is required")
    b64 = data_url.split(",", 1)[-1]
    raw = base64.b64decode(b64)
    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Could not decode image")

    job_id = str(uuid.uuid4())
    JOBS[job_id] = {"jobId": job_id, "status": "queued", "createdAt": time.time()}
    background_tasks.add_task(_run_cubicasa_job, job_id, img)
    return {"jobId": job_id, "status": "queued"}


@app.get("/jobs/{job_id}")
def get_job_status(job_id: str) -> Dict[str, Any]:
    job = JOBS.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job
