import type {
  OpeningData,
  Point2D,
  WallData,
  WallGraph,
  WallGraphEdge,
  WallGraphNode,
} from '../../types';

/**
 * Builds a planar Wall Graph where wall intersections/endpoints are nodes
 * and wall segments (with attached openings) are edges.
 */
export function buildWallGraph(
  walls: WallData[],
  openings: OpeningData[],
  snapTolMeters = 0.22
): WallGraph {
  const nodes: WallGraphNode[] = [];
  const wallNodePairs = new Map<string, { startNodeId: string; endNodeId: string }>();

  const getOrCreateNode = (pt: Point2D, wallId: string): string => {
    for (const node of nodes) {
      if (Math.hypot(node.position[0] - pt[0], node.position[1] - pt[1]) <= snapTolMeters) {
        if (!node.connectedWallIds.includes(wallId)) {
          node.connectedWallIds.push(wallId);
          node.degree = node.connectedWallIds.length;
        }
        return node.id;
      }
    }
    const id = `wn_${nodes.length + 1}`;
    nodes.push({
      id,
      position: [Number(pt[0].toFixed(2)), Number(pt[1].toFixed(2))],
      connectedWallIds: [wallId],
      degree: 1,
    });
    return id;
  };

  // Register endpoints first
  for (const w of walls) {
    const startNodeId = getOrCreateNode(w.start, w.id);
    const endNodeId = getOrCreateNode(w.end, w.id);
    wallNodePairs.set(w.id, { startNodeId, endNodeId });
  }

  // Register T-junctions where a node lies along another wall's interior
  for (const node of nodes) {
    for (const w of walls) {
      if (node.connectedWallIds.includes(w.id)) continue;
      const dx = w.end[0] - w.start[0];
      const dy = w.end[1] - w.start[1];
      const lSq = dx * dx + dy * dy;
      if (lSq < 1e-6) continue;
      const t = ((node.position[0] - w.start[0]) * dx + (node.position[1] - w.start[1]) * dy) / lSq;
      if (t <= 0.05 || t >= 0.95) continue;
      const projX = w.start[0] + t * dx;
      const projY = w.start[1] + t * dy;
      if (Math.hypot(node.position[0] - projX, node.position[1] - projY) <= snapTolMeters) {
        node.connectedWallIds.push(w.id);
        node.degree = node.connectedWallIds.length;
      }
    }
  }

  const edges: WallGraphEdge[] = walls.map((w, idx) => {
    const pair = wallNodePairs.get(w.id)!;
    const len = Number(Math.hypot(w.end[0] - w.start[0], w.end[1] - w.start[1]).toFixed(2));
    const attachedOpenings = openings.filter((o) => o.wallId === w.id).map((o) => o.id);
    return {
      id: `we_${idx + 1}`,
      wallId: w.id,
      startNodeId: pair.startNodeId,
      endNodeId: pair.endNodeId,
      lengthMeters: len,
      openingIds: attachedOpenings,
    };
  });

  return { nodes, edges };
}
