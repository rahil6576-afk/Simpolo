import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { getTileById } from '../../data/tileCatalog';
import {
  buildRoomFloorGeometry,
  buildWallGeometry,
  resolveWallOpeningIntersections,
} from '../../engine/geometry/houseGeometryBuilder';
import { getTileTextures } from '../../engine/materials/tileTextureEngine';
import { useAppStore } from '../../store/useAppStore';
import { isOutdoorSiteCategory, type OpeningData, type RoomData, type StaircaseData, type SurfaceAssignment, type WallData } from '../../types';
import { computePolygonBounds, computePolygonCentroid, getFloorPlanCenter } from '../../utils/geometry2d';

const ARCH_ROOM_COLORS: Record<string, string> = {
  living: '#E7E0D3',
  dining: '#E0D9CA',
  kitchen: '#D8DEE2',
  bedroom: '#E4DDD5',
  bathroom: '#D2DCE0',
  hallway: '#EAE6DF',
  balcony: '#DFD2BF',
  office: '#E2DFD7',
  reception: '#E7E0D5',
  cafeteria: '#E3D7C8',
  lift_lobby: '#DCD9D2',
  corridor: '#E6E3DC',
  service_room: '#CFD3D6',
  loading_bay: '#BFC4C8',
  lift: '#8D949C',
  garden: '#6E9A5C',
  landscape: '#7AA366',
  parking_bay: '#5C6168',
  driveway: '#666B73',
  plaza: '#CFC8BC',
  walkway: '#D8D2C6',
  road: '#4A4E54',
  outdoor_paved: '#C9C2B6',
  other: '#DFDCD5',
};

interface RoomFloorMeshProps {
  room: RoomData;
  index: number;
  assignment?: SurfaceAssignment;
  architecturalView: boolean;
  isSelected: boolean;
  onSelect: (surfaceId: string) => void;
}

const RoomFloorMesh: React.FC<RoomFloorMeshProps> = ({
  room,
  index,
  assignment,
  architecturalView,
  isSelected,
  onSelect,
}) => {
  const geometry = useMemo(() => buildRoomFloorGeometry(room.polygon), [room.polygon]);

  useEffect(() => {
    return () => geometry.dispose();
  }, [geometry]);

  const tile = getTileById(assignment?.tileId ?? 'carrara-bianco-600x600');
  const textures = useMemo(() => {
    const effective = assignment ?? {
      surfaceId: `${room.id}::floor`,
      tileId: tile.id,
      layout: 'straight' as const,
      rotationDeg: 0,
      groutWidthMm: tile.defaultGroutWidthMm,
      groutColor: tile.defaultGroutColor,
      finishOverride: 'default' as const,
    };
    return getTileTextures(tile, effective);
  }, [tile, assignment, room.id]);

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelect(`${room.id}::floor`);
  };

  const yOffset = 0.008 + index * 0.004;

  // Subtle highlight outline when selected
  const borderPoints = useMemo(() => {
    if (room.polygon.length < 3) return [];
    const pts = room.polygon.map(([x, z]) => new THREE.Vector3(x, 0.012 + yOffset, z));
    pts.push(pts[0].clone());
    return pts;
  }, [room.polygon, yOffset]);

  const borderLineGeo = useMemo(() => {
    if (borderPoints.length === 0) return null;
    return new THREE.BufferGeometry().setFromPoints(borderPoints);
  }, [borderPoints]);

  useEffect(() => {
    return () => borderLineGeo?.dispose();
  }, [borderLineGeo]);

  return (
    <group name={`${room.id}_group`}>
      <mesh
        name={`${room.id}_floor`}
        geometry={geometry}
        position={[0, yOffset, 0]}
        receiveShadow
        onClick={handleClick}
      >
        {architecturalView || (!assignment && (isOutdoorSiteCategory(room.category) || room.category === 'lift')) ? (
          <meshStandardMaterial
            color={isSelected ? '#D8C7AF' : ARCH_ROOM_COLORS[room.category] ?? '#E5E0D8'}
            roughness={room.category === 'lift' ? 0.45 : 0.92}
            metalness={room.category === 'lift' ? 0.35 : 0.02}
            side={THREE.DoubleSide}
            polygonOffset
            polygonOffsetFactor={-(index + 1)}
            polygonOffsetUnits={-(index + 1)}
          />
        ) : (
          <meshStandardMaterial
            map={textures.map}
            bumpMap={textures.bumpMap}
            bumpScale={0.008}
            roughness={textures.roughness}
            metalness={textures.metalness}
            side={THREE.DoubleSide}
            polygonOffset
            polygonOffsetFactor={-(index + 1)}
            polygonOffsetUnits={-(index + 1)}
          />
        )}
      </mesh>
      {(isSelected || architecturalView) && borderLineGeo && (
        <lineLoop geometry={borderLineGeo}>
          <lineBasicMaterial color={isSelected ? '#9A7B56' : '#2563EB'} linewidth={2} />
        </lineLoop>
      )}
    </group>
  );
};

interface InteractiveHingedDoorProps {
  pivotX: number;
  leafWidth: number;
  leafHeight: number;
  isClosed: boolean;
  onToggle: () => void;
}

const InteractiveHingedDoor: React.FC<InteractiveHingedDoorProps> = ({
  pivotX,
  leafWidth,
  leafHeight,
  isClosed,
  onToggle,
}) => {
  const pivotRef = useRef<THREE.Group>(null);
  const targetAngle = isClosed ? 0 : -1.25;

  useFrame((_, delta) => {
    if (!pivotRef.current) return;
    const step = Math.min(1, delta * 10);
    pivotRef.current.rotation.y = THREE.MathUtils.lerp(
      pivotRef.current.rotation.y,
      targetAngle,
      step
    );
  });

  return (
    <group
      ref={pivotRef}
      position={[pivotX, 0, 0]}
      rotation={[0, targetAngle, 0]}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'auto';
      }}
    >
      <mesh position={[leafWidth / 2, leafHeight / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[leafWidth, leafHeight, 0.042]} />
        <meshStandardMaterial color="#C8A988" roughness={0.55} metalness={0.04} />
      </mesh>
      <mesh position={[leafWidth - 0.09, 1.0, 0.032]} castShadow>
        <boxGeometry args={[0.11, 0.022, 0.025]} />
        <meshStandardMaterial color="#3A3A3A" roughness={0.25} metalness={0.85} />
      </mesh>
      <mesh position={[leafWidth - 0.09, 1.0, -0.032]} castShadow>
        <boxGeometry args={[0.11, 0.022, 0.025]} />
        <meshStandardMaterial color="#3A3A3A" roughness={0.25} metalness={0.85} />
      </mesh>
    </group>
  );
};

interface InteractiveSlidingDoorProps {
  opWidth: number;
  panels: number;
  panelW: number;
  panelH: number;
  isClosed: boolean;
  onToggle: () => void;
}

const InteractiveSlidingDoor: React.FC<InteractiveSlidingDoorProps> = ({
  opWidth,
  panels,
  panelW,
  panelH,
  isClosed,
  onToggle,
}) => {
  const leafRefs = useRef<(THREE.Group | null)[]>([]);
  const fixedX = -opWidth / 2 + panelW / 2 + 0.04;
  const closedRightX = opWidth / 2 - panelW / 2 - 0.04;

  useFrame((_, delta) => {
    const step = Math.min(1, delta * 10);
    for (let idx = 0; idx < panels; idx++) {
      const grp = leafRefs.current[idx];
      if (!grp || idx === 0) continue;
      const targetX = isClosed ? closedRightX : fixedX + 0.06;
      grp.position.x = THREE.MathUtils.lerp(grp.position.x, targetX, step);
    }
  });

  return (
    <group
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'auto';
      }}
    >
      {Array.from({ length: panels }, (_, idx) => {
        const initialX = idx === 0 ? fixedX : isClosed ? closedRightX : fixedX + 0.06;
        const zTrack = idx % 2 === 0 ? -0.022 : 0.022;
        return (
          <group
            key={idx}
            ref={(el) => {
              leafRefs.current[idx] = el;
            }}
            position={[initialX, panelH / 2 + 0.02, zTrack]}
          >
            <mesh>
              <boxGeometry args={[panelW - 0.06, panelH - 0.06, 0.015]} />
              <meshPhysicalMaterial color="#CBE2EE" transparent opacity={0.36} roughness={0.06} metalness={0.12} />
            </mesh>
            <mesh position={[-panelW / 2 + 0.02, 0, 0]}>
              <boxGeometry args={[0.035, panelH, 0.03]} />
              <meshStandardMaterial color="#2C2E30" roughness={0.4} />
            </mesh>
            <mesh position={[panelW / 2 - 0.02, 0, 0]}>
              <boxGeometry args={[0.035, panelH, 0.03]} />
              <meshStandardMaterial color="#2C2E30" roughness={0.4} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
};

interface InteractiveWindowProps {
  opWidth: number;
  opHeight: number;
  wallThickness: number;
  isOpen: boolean;
  onToggle: () => void;
}

const InteractiveWindow: React.FC<InteractiveWindowProps> = ({
  opWidth,
  opHeight,
  wallThickness,
  isOpen,
  onToggle,
}) => {
  const sashRef = useRef<THREE.Group>(null);
  const paneW = (opWidth - 0.08) / 2 + 0.02;
  const paneH = opHeight - 0.08;
  const leftX = -opWidth / 2 + paneW / 2 + 0.04;
  const closedRightX = opWidth / 2 - paneW / 2 - 0.04;

  useFrame((_, delta) => {
    if (!sashRef.current) return;
    const targetX = isOpen ? leftX + 0.05 : closedRightX;
    sashRef.current.position.x = THREE.MathUtils.lerp(
      sashRef.current.position.x,
      targetX,
      Math.min(1, delta * 10)
    );
  });

  return (
    <group
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'auto';
      }}
    >
      {/* Fixed Left Glass Pane */}
      <group position={[leftX, 0, -0.014]}>
        <mesh>
          <boxGeometry args={[paneW, paneH, 0.014]} />
          <meshPhysicalMaterial
            color="#CBE2EE"
            transparent
            opacity={0.35}
            roughness={0.06}
            metalness={0.12}
          />
        </mesh>
      </group>

      {/* Sliding Right Glass Pane */}
      <group ref={sashRef} position={[isOpen ? leftX + 0.05 : closedRightX, 0, 0.014]}>
        <mesh>
          <boxGeometry args={[paneW, paneH, 0.014]} />
          <meshPhysicalMaterial
            color="#CBE2EE"
            transparent
            opacity={0.42}
            roughness={0.06}
            metalness={0.12}
          />
        </mesh>
        <mesh position={[-paneW / 2 + 0.015, 0, 0]}>
          <boxGeometry args={[0.025, paneH, 0.024]} />
          <meshStandardMaterial color="#2C2E30" roughness={0.4} />
        </mesh>
        <mesh position={[paneW / 2 - 0.015, 0, 0]}>
          <boxGeometry args={[0.025, paneH, 0.024]} />
          <meshStandardMaterial color="#2C2E30" roughness={0.4} />
        </mesh>
      </group>

      {/* Left & Right Frame */}
      <mesh position={[-opWidth / 2 + 0.02, 0, 0]}>
        <boxGeometry args={[0.04, opHeight, wallThickness + 0.02]} />
        <meshStandardMaterial color="#2C2E30" roughness={0.4} metalness={0.3} />
      </mesh>
      <mesh position={[opWidth / 2 - 0.02, 0, 0]}>
        <boxGeometry args={[0.04, opHeight, wallThickness + 0.02]} />
        <meshStandardMaterial color="#2C2E30" roughness={0.4} metalness={0.3} />
      </mesh>
      {/* Sill */}
      <mesh position={[0, -opHeight / 2 + 0.02, 0]}>
        <boxGeometry args={[opWidth + 0.04, 0.04, wallThickness + 0.04]} />
        <meshStandardMaterial color="#2C2E30" roughness={0.45} />
      </mesh>
      {/* Top frame */}
      <mesh position={[0, opHeight / 2 - 0.02, 0]}>
        <boxGeometry args={[opWidth, 0.04, wallThickness + 0.02]} />
        <meshStandardMaterial color="#2C2E30" roughness={0.45} />
      </mesh>
    </group>
  );
};

interface WallMeshProps {
  wall: WallData;
  openings: OpeningData[];
  assignment?: SurfaceAssignment;
  isSelected: boolean;
  onSelect: (surfaceId: string) => void;
  closedDoorIds: string[];
  onToggleDoor: (openingId: string) => void;
  openWindowIds: string[];
  onToggleWindow: (openingId: string) => void;
}

const WallMesh: React.FC<WallMeshProps> = ({
  wall,
  openings,
  assignment,
  isSelected,
  onSelect,
  closedDoorIds,
  onToggleDoor,
  openWindowIds,
  onToggleWindow,
}) => {
  const { geometry, angleRad } = useMemo(
    () => buildWallGeometry(wall, openings),
    [wall, openings]
  );

  useEffect(() => {
    return () => geometry.dispose();
  }, [geometry]);

  const tile = assignment ? getTileById(assignment.tileId) : null;
  const textures = useMemo(() => {
    if (!tile || !assignment) return null;
    return getTileTextures(tile, assignment);
  }, [tile, assignment]);

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelect(`wall::${wall.id}`);
  };

  return (
    <group
      name={`wall_${wall.id}_group`}
      position={[wall.start[0], 0, wall.start[1]]}
      rotation={[0, -angleRad, 0]}
    >
      <mesh
        name={`wall_${wall.id}`}
        geometry={geometry}
        castShadow
        receiveShadow
        onClick={handleClick}
      >
        {textures ? (
          <meshStandardMaterial
            key={`wall-mat-${tile?.id}-${assignment?.layout}-${assignment?.rotationDeg}-${assignment?.groutWidthMm}-${assignment?.groutColor}-${assignment?.finishOverride}`}
            map={textures.map}
            roughness={textures.roughness}
            metalness={textures.metalness}
            color="#FFFFFF"
          />
        ) : wall.isRailing ? (
          <meshPhysicalMaterial
            key="wall-railing"
            color="#B8D0DC"
            transparent
            opacity={0.45}
            roughness={0.12}
            metalness={0.2}
          />
        ) : (
          <meshStandardMaterial
            key="wall-plain"
            color={isSelected ? '#E2EAF4' : wall.type === 'exterior' ? '#F5F5F3' : '#FAF9F6'}
            roughness={0.82}
            metalness={0.02}
          />
        )}
      </mesh>

      {/* Architectural Door & Window Frames */}
      {openings.map((op) => {
        if (op.type === 'door') {
          const leafWidth = Math.max(0.4, op.width - 0.1);
          const leafHeight = Math.max(1.6, op.height - 0.05);
          return (
            <group key={op.id} position={[op.offsetMeters, 0, 0]}>
              {/* Left jamb */}
              <mesh position={[-op.width / 2 + 0.025, op.height / 2, 0]} castShadow>
                <boxGeometry args={[0.05, op.height, wall.thickness + 0.025]} />
                <meshStandardMaterial color="#4D3B2B" roughness={0.6} />
              </mesh>
              {/* Right jamb */}
              <mesh position={[op.width / 2 - 0.025, op.height / 2, 0]} castShadow>
                <boxGeometry args={[0.05, op.height, wall.thickness + 0.025]} />
                <meshStandardMaterial color="#4D3B2B" roughness={0.6} />
              </mesh>
              {/* Header */}
              <mesh position={[0, op.height - 0.025, 0]} castShadow>
                <boxGeometry args={[op.width, 0.05, wall.thickness + 0.025]} />
                <meshStandardMaterial color="#4D3B2B" roughness={0.6} />
              </mesh>
              {/* Threshold */}
              <mesh position={[0, 0.008, 0]} receiveShadow>
                <boxGeometry args={[op.width, 0.016, wall.thickness + 0.01]} />
                <meshStandardMaterial color="#8A7968" roughness={0.5} />
              </mesh>
              <InteractiveHingedDoor
                pivotX={-op.width / 2 + 0.05}
                leafWidth={leafWidth}
                leafHeight={leafHeight}
                isClosed={closedDoorIds.includes(op.id)}
                onToggle={() => onToggleDoor(op.id)}
              />
            </group>
          );
        }

        if (op.type === 'sliding_door') {
          const panels = op.panelCount ?? 2;
          const panelW = op.width / panels + 0.04;
          const panelH = op.height - 0.06;
          return (
            <group key={op.id} position={[op.offsetMeters, 0, 0]}>
              {/* Top & Side Track Frame */}
              <mesh position={[-op.width / 2 + 0.02, op.height / 2, 0]} castShadow>
                <boxGeometry args={[0.04, op.height, wall.thickness + 0.02]} />
                <meshStandardMaterial color="#2C2E30" roughness={0.4} metalness={0.35} />
              </mesh>
              <mesh position={[op.width / 2 - 0.02, op.height / 2, 0]} castShadow>
                <boxGeometry args={[0.04, op.height, wall.thickness + 0.02]} />
                <meshStandardMaterial color="#2C2E30" roughness={0.4} metalness={0.35} />
              </mesh>
              <mesh position={[0, op.height - 0.025, 0]} castShadow>
                <boxGeometry args={[op.width, 0.05, wall.thickness + 0.02]} />
                <meshStandardMaterial color="#2C2E30" roughness={0.4} metalness={0.35} />
              </mesh>
              <InteractiveSlidingDoor
                opWidth={op.width}
                panels={panels}
                panelW={panelW}
                panelH={panelH}
                isClosed={closedDoorIds.includes(op.id)}
                onToggle={() => onToggleDoor(op.id)}
              />
            </group>
          );
        }

        if (op.type === 'open_passage') {
          return (
            <group key={op.id} position={[op.offsetMeters, 0, 0]}>
              <mesh position={[-op.width / 2 + 0.02, op.height / 2, 0]} castShadow>
                <boxGeometry args={[0.04, op.height, wall.thickness + 0.015]} />
                <meshStandardMaterial color="#EAE7E1" roughness={0.75} />
              </mesh>
              <mesh position={[op.width / 2 - 0.02, op.height / 2, 0]} castShadow>
                <boxGeometry args={[0.04, op.height, wall.thickness + 0.015]} />
                <meshStandardMaterial color="#EAE7E1" roughness={0.75} />
              </mesh>
              <mesh position={[0, op.height - 0.02, 0]} castShadow>
                <boxGeometry args={[op.width, 0.04, wall.thickness + 0.015]} />
                <meshStandardMaterial color="#EAE7E1" roughness={0.75} />
              </mesh>
            </group>
          );
        }

        // Interactive Sliding Window Frame + Glass Panes (click to open/close)
        return (
          <group key={op.id} position={[op.offsetMeters, op.sillHeight + op.height / 2, 0]}>
            <InteractiveWindow
              opWidth={op.width}
              opHeight={op.height}
              wallThickness={wall.thickness}
              isOpen={openWindowIds.includes(op.id)}
              onToggle={() => onToggleWindow(op.id)}
            />
          </group>
        );
      })}
    </group>
  );
};

const StaircaseMesh: React.FC<{ stair: StaircaseData }> = ({ stair }) => {
  const b = useMemo(() => computePolygonBounds(stair.polygon), [stair.polygon]);
  const steps = Math.max(4, stair.stepCount);
  const stepDepth = b.length / steps;
  const riser = stair.totalRise / steps;
  const cx = b.minX + b.width / 2;
  const cz = b.minY + b.length / 2;
  const rotRad = -((stair.directionDeg || 0) * Math.PI) / 180;

  return (
    <group name={`staircase_${stair.id}`} position={[cx, 0, cz]} rotation={[0, rotRad, 0]}>
      {Array.from({ length: steps }, (_, i) => {
        const y = (i + 0.5) * riser;
        const z = -b.length / 2 + (i + 0.5) * stepDepth;
        return (
          <mesh key={i} position={[0, y / 2, z]} castShadow receiveShadow>
            <boxGeometry args={[Math.max(0.6, b.width - 0.06), y, stepDepth * 0.98]} />
            <meshStandardMaterial color={i % 2 === 0 ? '#DDD5C7' : '#D5CCB9'} roughness={0.7} />
          </mesh>
        );
      })}
      {/* Left & Right Stringers */}
      <mesh position={[-b.width / 2 + 0.03, stair.totalRise / 2, 0]} castShadow>
        <boxGeometry args={[0.05, stair.totalRise * 0.15, b.length]} />
        <meshStandardMaterial color="#3A3835" roughness={0.5} />
      </mesh>
      <mesh position={[b.width / 2 - 0.03, stair.totalRise / 2, 0]} castShadow>
        <boxGeometry args={[0.05, stair.totalRise * 0.15, b.length]} />
        <meshStandardMaterial color="#3A3835" roughness={0.5} />
      </mesh>
    </group>
  );
};

interface HouseSceneProps {
  houseGroupRef: React.RefObject<THREE.Group | null>;
}

export const HouseScene: React.FC<HouseSceneProps> = ({ houseGroupRef }) => {
  const floorPlan = useAppStore((s) => s.floorPlan);
  const surfaceAssignments = useAppStore((s) => s.surfaceAssignments);
  const selectedSurfaceId = useAppStore((s) => s.selectedSurfaceId);
  const selectSurface = useAppStore((s) => s.selectSurface);
  const showCeiling = useAppStore((s) => s.showCeiling);
  const showWalls = useAppStore((s) => s.showWalls);
  const showGrid = useAppStore((s) => s.showGrid);
  const wallFilterMode = useAppStore((s) => s.wallFilterMode);
  const selectedRoomId = useAppStore((s) => s.selectedRoomId);
  const architecturalView = useAppStore((s) => s.architecturalView);
  const hiddenWallIds = useAppStore((s) => s.hiddenWallIds);
  const closedDoorIds = useAppStore((s) => s.closedDoorIds);
  const toggleDoorOpen = useAppStore((s) => s.toggleDoorOpen);
  const openWindowIds = useAppStore((s) => s.openWindowIds);
  const toggleWindowOpen = useAppStore((s) => s.toggleWindowOpen);
  const selectedRoom = floorPlan.rooms.find((r) => r.id === selectedRoomId);

  const ceilingGeometries = useMemo(() => {
    return floorPlan.rooms.map((r) => ({
      id: r.id,
      geom: buildRoomFloorGeometry(r.polygon),
    }));
  }, [floorPlan.rooms]);

  const visibleWalls = useMemo(
    () =>
      floorPlan.walls.filter((w) => {
        if (hiddenWallIds.includes(w.id)) return false;
        if (wallFilterMode === 'hide_exterior' && w.type === 'exterior') return false;
        if (
          wallFilterMode === 'selected_room' &&
          selectedRoom &&
          selectedRoom.wallIds.length > 0 &&
          !selectedRoom.wallIds.includes(w.id)
        ) {
          return false;
        }
        return true;
      }),
    [floorPlan.walls, hiddenWallIds, wallFilterMode, selectedRoom]
  );

  const { walls: resolvedWalls, openingsByWall } = useMemo(
    () => resolveWallOpeningIntersections(visibleWalls, floorPlan.openings),
    [visibleWalls, floorPlan.openings]
  );

  useEffect(() => {
    return () => {
      ceilingGeometries.forEach((c) => c.geom.dispose());
    };
  }, [ceilingGeometries]);

  const groundRef = useRef<THREE.Mesh>(null);
  const { groundCenter, groundSize, gridSize } = useMemo(() => {
    const pts = [
      ...floorPlan.rooms.flatMap((r) => r.polygon),
      ...floorPlan.walls.flatMap((w) => [w.start, w.end]),
    ];
    const bounds = computePolygonBounds(pts);
    const span = Math.max(12, bounds.width, bounds.length);
    const [cx, cz] = getFloorPlanCenter(floorPlan.rooms, floorPlan.walls);
    const gSize = Math.max(80, Math.ceil((span * 2.5) / 10) * 10);
    return {
      groundCenter: [cx, cz] as [number, number],
      groundSize: Math.max(240, span * 5),
      gridSize: gSize,
    };
  }, [floorPlan.rooms, floorPlan.walls]);

  return (
    <group>
      {/* Subtle architectural plinth / studio ground */}
      <mesh
        ref={groundRef}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[groundCenter[0], -0.04, groundCenter[1]]}
        receiveShadow
      >
        <planeGeometry args={[groundSize, groundSize]} />
        <meshStandardMaterial color="#F4F3EE" roughness={0.95} metalness={0} />
      </mesh>

      {showGrid && (
        <gridHelper
          args={[gridSize, Math.min(120, gridSize), '#D8DBD4', '#E8EAE4']}
          position={[groundCenter[0], -0.035, groundCenter[1]]}
        />
      )}

      {/* Exportable 3D House Group */}
      <group ref={houseGroupRef} name="tilevision_house">
        {/* Individual Room Floors */}
        {floorPlan.rooms.map((room, idx) => (
          <RoomFloorMesh
            key={room.id}
            room={room}
            index={idx}
            assignment={surfaceAssignments[`${room.id}::floor`]}
            architecturalView={architecturalView}
            isSelected={selectedSurfaceId === `${room.id}::floor`}
            onSelect={selectSurface}
          />
        ))}

        {/* Individual Walls with Door & Window Cutouts */}
        {showWalls &&
          resolvedWalls.map((wall) => {
            const baseWallId = wall.id.replace(/_(a|b)$/, '');
            return (
              <WallMesh
                key={wall.id}
                wall={wall}
                openings={openingsByWall.get(wall.id) ?? []}
                assignment={architecturalView ? undefined : surfaceAssignments[`wall::${baseWallId}`]}
                isSelected={selectedSurfaceId === `wall::${baseWallId}`}
                onSelect={() => selectSurface(`wall::${baseWallId}`)}
                closedDoorIds={closedDoorIds}
                onToggleDoor={toggleDoorOpen}
                openWindowIds={openWindowIds}
                onToggleWindow={toggleWindowOpen}
              />
            );
          })}

        {/* Staircases */}
        {(floorPlan.staircases ?? []).map((st) => (
          <StaircaseMesh key={st.id} stair={st} />
        ))}

        {/* Structural Columns */}
        {(floorPlan.columns ?? []).map((col) => (
          <mesh
            key={col.id}
            name={col.id}
            position={[col.center[0], floorPlan.ceilingHeight / 2, col.center[1]]}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[col.widthMeters, floorPlan.ceilingHeight, col.depthMeters]} />
            <meshStandardMaterial color="#D6D3CC" roughness={0.8} metalness={0.05} />
          </mesh>
        ))}

        {/* Lift Shafts / Cabins */}
        {(floorPlan.lifts ?? []).map((lift) => (
          <mesh
            key={lift.id}
            name={lift.id}
            position={[lift.center[0], Math.min(2.4, floorPlan.ceilingHeight) / 2, lift.center[1]]}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[Math.max(0.9, lift.widthMeters * 0.72), Math.min(2.4, floorPlan.ceilingHeight), Math.max(0.9, lift.lengthMeters * 0.72)]} />
            <meshStandardMaterial color="#6D747C" roughness={0.45} metalness={0.35} />
          </mesh>
        ))}

        {/* Optional Ceilings */}
        {showCeiling &&
          ceilingGeometries.map(({ id, geom }) => (
            <mesh
              key={`ceiling_${id}`}
              name={`${id}_ceiling`}
              geometry={geom}
              position={[0, floorPlan.ceilingHeight, 0]}
              rotation={[Math.PI, 0, 0]}
            >
              <meshStandardMaterial color="#FAF8F4" roughness={0.9} side={THREE.DoubleSide} />
            </mesh>
          ))}
      </group>

      {/* Subtle room center indicator */}
      {floorPlan.rooms.map((room) => {
        const [cx, cz] = computePolygonCentroid(room.polygon);
        const isRoomSelected = selectedSurfaceId === `${room.id}::floor`;
        if (!isRoomSelected) return null;
        return (
          <mesh key={`marker_${room.id}`} position={[cx, 0.02, cz]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.14, 0.2, 32]} />
            <meshBasicMaterial color="#9A7B56" transparent opacity={0.85} />
          </mesh>
        );
      })}
    </group>
  );
};
