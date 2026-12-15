"""
FastAPI adapter for CubiCasa5k-master PyTorch floor-plan inference.
Run this service when Python 3.8+, PyTorch, OpenCV, and `model_best_val_loss_var.pkl`
are available in `CubiCasa5k-master/runs_cubi/`.
"""
from pathlib import Path
import sys
from typing import Any, Dict

CUBICASA_ROOT = Path(__file__).resolve().parent.parent / "CubiCasa5k-master"
if CUBICASA_ROOT.exists():
    sys.path.insert(0, str(CUBICASA_ROOT))


def get_cubicasa_status() -> Dict[str, Any]:
    weights_path = CUBICASA_ROOT / "runs_cubi" / "model_best_val_loss_var.pkl"
    return {
        "repo_present": CUBICASA_ROOT.exists(),
        "weights_present": weights_path.exists(),
        "weights_path": str(weights_path),
    }
