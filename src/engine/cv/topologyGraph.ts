import type { OpeningData, RoomData, StaircaseData, TopologyEdge } from '../../types';

/**
 * Builds an explicit architectural topology graph connecting spaces through
 * doors, sliding doors, open passages, and staircases.
 */
export function buildArchitecturalTopology(options: {
  rooms: RoomData[];
  openings: OpeningData[];
  staircases: StaircaseData[];
}): { rooms: RoomData[]; edges: TopologyEdge[] } {
  const { rooms, openings, staircases } = options;
  const edges: TopologyEdge[] = [];
  const adjMap = new Map<string, Set<string>>();
  rooms.forEach((r) => adjMap.set(r.id, new Set()));

  for (const op of openings) {
    if (op.type === 'window' || op.type === 'sliding_window') continue;
    const connected = op.connectedRoomIds ?? [];
    if (connected.length >= 2) {
      for (let i = 0; i < connected.length; i++) {
        for (let j = i + 1; j < connected.length; j++) {
          const a = connected[i];
          const b = connected[j];
          adjMap.get(a)?.add(b);
          adjMap.get(b)?.add(a);
          edges.push({
            id: `edge_${op.id}_${i}_${j}`,
            fromRoomId: a,
            toRoomId: b,
            viaOpeningId: op.id,
            kind:
              op.type === 'sliding_door'
                ? 'sliding_door'
                : op.type === 'open_passage'
                ? 'open_passage'
                : 'door',
          });
        }
      }
    }
  }

  // Link staircases to nearest room
  for (const st of staircases) {
    const scx = st.polygon.reduce((s, p) => s + p[0], 0) / Math.max(1, st.polygon.length);
    const scz = st.polygon.reduce((s, p) => s + p[1], 0) / Math.max(1, st.polygon.length);
    let bestRoomId: string | null = null;
    let bestDist = 4.0;
    for (const r of rooms) {
      const rcx = r.polygon.reduce((s, p) => s + p[0], 0) / Math.max(1, r.polygon.length);
      const rcz = r.polygon.reduce((s, p) => s + p[1], 0) / Math.max(1, r.polygon.length);
      const d = Math.hypot(scx - rcx, scz - rcz);
      if (d < bestDist) {
        bestDist = d;
        bestRoomId = r.id;
      }
    }
    if (bestRoomId) {
      edges.push({
        id: `edge_${st.id}`,
        fromRoomId: bestRoomId,
        toRoomId: 'upper_floor',
        viaStaircaseId: st.id,
        kind: 'staircase',
      });
    }
  }

  const updatedRooms = rooms.map((r) => ({
    ...r,
    adjacentRoomIds: Array.from(adjMap.get(r.id) ?? []),
  }));

  return { rooms: updatedRooms, edges };
}
