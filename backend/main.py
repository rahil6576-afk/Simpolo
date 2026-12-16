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
from fastapi import BackgroundTasks, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from cubicasa_adapter import get_cubicasa_status, infer_cubicasa_from_bgr
from ocr_room_matcher import associate_ocr_to_polygons
from wall_graph import build_wall_graph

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
    return {"status": "ok", "cubicasa": get_cubicasa_status()}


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
