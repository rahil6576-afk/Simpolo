"""
Planar Wall Graph Builder for Python Recognition Service.
Represents wall intersections/endpoints as nodes and wall segments + attached openings as edges.
"""
from __future__ import annotations

import math
from typing import Any, Dict, List, Tuple


def build_wall_graph(
    walls: List[Dict[str, Any]],
    openings: List[Dict[str, Any]],
    snap_tol_m: float = 0.22,
) -> Dict[str, Any]:
    nodes: List[Dict[str, Any]] = []
    wall_node_pairs: Dict[str, Tuple[str, str]] = {}

    def get_or_create_node(pt: Tuple[float, float], wall_id: str) -> str:
        for node in nodes:
            nx, ny = node["position"]
            if math.hypot(nx - pt[0], ny - pt[1]) <= snap_tol_m:
                if wall_id not in node["connectedWallIds"]:
                    node["connectedWallIds"].append(wall_id)
                    node["degree"] = len(node["connectedWallIds"])
                return node["id"]
        nid = f"wn_{len(nodes) + 1}"
        nodes.append(
            {
                "id": nid,
                "position": [round(float(pt[0]), 2), round(float(pt[1]), 2)],
                "connectedWallIds": [wall_id],
                "degree": 1,
            }
        )
        return nid

    for w in walls:
        s_id = get_or_create_node(tuple(w["start"]), w["id"])
        e_id = get_or_create_node(tuple(w["end"]), w["id"])
        wall_node_pairs[w["id"]] = (s_id, e_id)

    edges: List[Dict[str, Any]] = []
    for idx, w in enumerate(walls):
        s_id, e_id = wall_node_pairs[w["id"]]
        dx = w["end"][0] - w["start"][0]
        dy = w["end"][1] - w["start"][1]
        edges.append(
            {
                "id": f"we_{idx + 1}",
                "wallId": w["id"],
                "startNodeId": s_id,
                "endNodeId": e_id,
                "lengthMeters": round(math.hypot(dx, dy), 2),
                "openingIds": [o["id"] for o in openings if o.get("wallId") == w["id"]],
            }
        )

    return {"nodes": nodes, "edges": edges}
