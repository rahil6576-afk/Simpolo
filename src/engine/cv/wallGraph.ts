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

  // Track which nodes lie on a wall interior (T or X junction)
  const interiorHostIdsByNode = new Map<string, number>();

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
        interiorHostIdsByNode.set(node.id, (interiorHostIdsByNode.get(node.id) ?? 0) + 1);
      }
    }
  }

  // Register X-junctions where two walls cross in their interiors
  for (let i = 0; i < walls.length; i++) {
    const a = walls[i];
    const ax = a.end[0] - a.start[0];
    const ay = a.end[1] - a.start[1];
    for (let j = i + 1; j < walls.length; j++) {
      const b = walls[j];
      const bx = b.end[0] - b.start[0];
      const by = b.end[1] - b.start[1];
      const denom = ax * by - ay * bx;
      if (Math.abs(denom) < 1e-5) continue;
      const t = ((b.start[0] - a.start[0]) * by - (b.start[1] - a.start[1]) * bx) / denom;
      const u = ((b.start[0] - a.start[0]) * ay - (b.start[1] - a.start[1]) * ax) / denom;
      if (t > 0.06 && t < 0.94 && u > 0.06 && u < 0.94) {
        const ix = Number((a.start[0] + t * ax).toFixed(2));
        const iy = Number((a.start[1] + t * ay).toFixed(2));
        const existing = nodes.find((n) => Math.hypot(n.position[0] - ix, n.position[1] - iy) <= snapTolMeters);
        if (existing) {
          if (!existing.connectedWallIds.includes(a.id)) existing.connectedWallIds.push(a.id);
          if (!existing.connectedWallIds.includes(b.id)) existing.connectedWallIds.push(b.id);
          existing.degree = existing.connectedWallIds.length;
          existing.junctionType = 'X';
        } else {
          nodes.push({
            id: `wn_${nodes.length + 1}`,
            position: [ix, iy],
            connectedWallIds: [a.id, b.id],
            degree: 4, // 2 crossing walls = 4 incident half-edges
            junctionType: 'X',
          });
        }
      }
    }
  }

  let lCount = 0;
  let tCount = 0;
  let xCount = 0;
  let freeCount = 0;
  for (const node of nodes) {
    if (!node.junctionType) {
      const interiorHosts = interiorHostIdsByNode.get(node.id) ?? 0;
      if (node.degree <= 1) {
        node.junctionType = 'free';
      } else if (interiorHosts >= 1 || node.degree === 3) {
        node.junctionType = 'T';
      } else if (node.degree >= 4) {
        node.junctionType = 'X';
      } else {
        node.junctionType = 'L';
      }
    }
    if (node.junctionType === 'L') lCount++;
    else if (node.junctionType === 'T') tCount++;
    else if (node.junctionType === 'X') xCount++;
    else freeCount++;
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

  return {
    nodes,
    edges,
    junctionStats: { lCount, tCount, xCount, freeCount },
  };
}
