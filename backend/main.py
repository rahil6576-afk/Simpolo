"""
FastAPI Recognition Service Entrypoint.
Combines CubiCasa5k status, PaddleOCR room-name association, and Wall Graph topology.
"""
from __future__ import annotations

from typing import Any, Dict, List

try:
    from fastapi import FastAPI
except ImportError:  # pragma: no cover
    FastAPI = None  # type: ignore

from cubicasa_adapter import get_cubicasa_status
from ocr_room_matcher import associate_ocr_to_polygons, run_paddle_ocr_on_image
from wall_graph import build_wall_graph


def create_app() -> Any:
    if FastAPI is None:
        raise RuntimeError("FastAPI is not installed. Run: pip install fastapi uvicorn")

    app = FastAPI(title="TileVision Architectural Recognition Service", version="1.0.0")

    @app.get("/health")
    def health() -> Dict[str, Any]:
        return {"status": "ok", "cubicasa": get_cubicasa_status()}

    @app.post("/analyze-associations")
    def analyze_associations(payload: Dict[str, Any]) -> Dict[str, Any]:
        image_path = payload.get("imagePath")
        polygons: List[Dict[str, Any]] = payload.get("polygons", [])
        walls: List[Dict[str, Any]] = payload.get("walls", [])
        openings: List[Dict[str, Any]] = payload.get("openings", [])

        ocr_detections = run_paddle_ocr_on_image(image_path) if image_path else payload.get("ocrDetections", [])
        matched = associate_ocr_to_polygons(polygons, ocr_detections)
        graph = build_wall_graph(walls, openings)
        return {
            "rooms": matched["rooms"],
            "unmatchedLabels": matched["unmatchedLabels"],
            "wallGraph": graph,
        }

    return app
