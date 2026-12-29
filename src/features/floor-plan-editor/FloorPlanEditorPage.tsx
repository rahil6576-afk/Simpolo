import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  DoorOpen,
  Eraser,
  Grid,
  Hand,
  Layers,
  Maximize2,
  Minus,
  MousePointer2,
  Pencil,
  Pentagon,
  RotateCcw,
  Ruler,
  Scan,
  Trash2,
  TriangleAlert,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { StudioHeader } from '../../components/StudioHeader';
import { PipelineDebugModal } from '../debug/PipelineDebugModal';
import { validateFloorCoverage } from '../../engine/cv/floorCoverageValidation';
import { validateArchitecturalTopology } from '../../engine/understanding/topologyValidation';
import { getTileById } from '../../data/tileCatalog';
import { getTileThumbnailDataUrl } from '../../engine/materials/tileTextureEngine';
import { useAppStore } from '../../store/useAppStore';
import { isOutdoorSiteCategory, type OpeningKind, type Point2D, type RoomCategory, type RoomData, type StaircaseData, type WallData } from '../../types';
import { clientToWorldMeters } from '../../utils/coordinateTransform';
import {
  computeInteriorLabelPoint,
  computePolygonArea,
  computePolygonBounds,
  computePolygonCentroid,
} from '../../utils/geometry2d';
import { getDisplayRoomName } from '../../utils/roomNaming';
import { formatArea, formatLength, isRectangularPolygon } from '../../utils/units';
import { StudioViewport } from '../three-d-viewer/StudioViewport';

type EditorTool =
  | 'select'
  | 'pan'
  | 'draw_room'
  | 'add_wall'
  | 'measure'
  | 'add_door'
  | 'add_window'
  | 'add_sliding_door'
  | 'add_stair'
  | 'erase';

const PX_PER_METER = 44;

const PALETTE = {
  verifiedWall: '#2C9B70',
  roomBlue: '#3978D5',
  uncertainAmber: '#D69B45',
  manualPurple: '#7C3AED',
  errorRed: '#D95C58',
  openingCyan: '#06B6D4',
};

function segmentsIntersect(a1: Point2D, a2: Point2D, b1: Point2D, b2: Point2D): boolean {
  const ccw = (p1: Point2D, p2: Point2D, p3: Point2D) =>
    (p3[1] - p1[1]) * (p2[0] - p1[0]) > (p2[1] - p1[1]) * (p3[0] - p1[0]);
  return ccw(a1, b1, b2) !== ccw(a2, b1, b2) && ccw(a1, a2, b1) !== ccw(a1, a2, b2);
}

function hasSelfIntersection(poly: Point2D[]): boolean {
  if (poly.length < 4) return false;
  for (let i = 0; i < poly.length; i++) {
    const a1 = poly[i];
    const a2 = poly[(i + 1) % poly.length];
    for (let j = i + 2; j < poly.length; j++) {
      if (i === 0 && j === poly.length - 1) continue;
      const b1 = poly[j];
      const b2 = poly[(j + 1) % poly.length];
      if (segmentsIntersect(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

function sampleQuadraticBezier(p0: Point2D, ctrl: Point2D, p2: Point2D, segments = 10): Point2D[] {
  const pts: Point2D[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const mt = 1 - t;
    const x = mt * mt * p0[0] + 2 * mt * t * ctrl[0] + t * t * p2[0];
    const z = mt * mt * p0[1] + 2 * mt * t * ctrl[1] + t * t * p2[1];
    pts.push([Number(x.toFixed(3)), Number(z.toFixed(3))]);
  }
  return pts;
}

function getCurveGroupId(wall: WallData): string | null {
  if (wall.curveGroupId) return wall.curveGroupId;
  const legacy = wall.id.match(/^(wall_curve_\d+)_\d+$/);
  return legacy ? legacy[1] : null;
}

export const FloorPlanEditorPage: React.FC<{
  analysisStatus?: 'success' | 'partial' | 'manual_needed';
  analysisSummary?: string;
}> = ({ analysisSummary }) => {
  const floorPlan = useAppStore((s) => s.floorPlan);
  const cvDiagnostics = useAppStore((s) => s.cvDiagnostics);
  const uploadedFile = useAppStore((s) => s.uploadedFile);
  const displayUnit = useAppStore((s) => s.displayUnit);
  const surfaceAssignments = useAppStore((s) => s.surfaceAssignments);
  const setPage = useAppStore((s) => s.setPage);
  const updateRoom = useAppStore((s) => s.updateRoom);
  const addRoom = useAppStore((s) => s.addRoom);
  const deleteRoom = useAppStore((s) => s.deleteRoom);
  const addWall = useAppStore((s) => s.addWall);
  const addWalls = useAppStore((s) => s.addWalls);
  const updateWalls = useAppStore((s) => s.updateWalls);
  const deleteWall = useAppStore((s) => s.deleteWall);
  const deleteWalls = useAppStore((s) => s.deleteWalls);
  const addOpening = useAppStore((s) => s.addOpening);
  const updateOpening = useAppStore((s) => s.updateOpening);
  const deleteOpening = useAppStore((s) => s.deleteOpening);
  const addStaircase = useAppStore((s) => s.addStaircase);
  const updateStaircase = useAppStore((s) => s.updateStaircase);
  const deleteStaircase = useAppStore((s) => s.deleteStaircase);
  const mergeRooms = useAppStore((s) => s.mergeRooms);
  const splitRoom = useAppStore((s) => s.splitRoom);
  const setFloorPlan = useAppStore((s) => s.setFloorPlan);
  const undoFloorPlan = useAppStore((s) => s.undoFloorPlan);
  const redoFloorPlan = useAppStore((s) => s.redoFloorPlan);
  const pushFloorPlanHistory = useAppStore((s) => s.pushFloorPlanHistory);
  const canUndoFloorPlan = useAppStore((s) => s.floorPlanHistoryPast.length > 0);
  const setArchitecturalView = useAppStore((s) => s.setArchitecturalView);
  const setCameraMode = useAppStore((s) => s.setCameraMode);

  const [tool, setTool] = useState<EditorTool>('select');
  const [selectedRoomId, setSelectedRoomId] = useState<string>(floorPlan.rooms[0]?.id ?? '');
  const [selectedWallId, setSelectedWallId] = useState<string>('');
  const [selectedOpeningId, setSelectedOpeningId] = useState<string>('');
  const [selectedStairId, setSelectedStairId] = useState<string>('');
  const [editingRoomNameId, setEditingRoomNameId] = useState<string | null>(null);
  const [editingRoomNameDraft, setEditingRoomNameDraft] = useState<string>('');
  const [mergeTargetId, setMergeTargetId] = useState<string>('');
  const [autoWallsForRoom, setAutoWallsForRoom] = useState<boolean>(true);
  const [wallTypeToAdd, setWallTypeToAdd] = useState<'exterior' | 'interior' | 'half' | 'glass'>('interior');
  const [polygonError, setPolygonError] = useState<string>('');
  const [chainCurveMode, setChainCurveMode] = useState<boolean>(true);
  const [activeCurveGroupId, setActiveCurveGroupId] = useState<string | null>(null);

  // Layer Visibility
  const [showGrid, setShowGrid] = useState(true);
  const [showOriginalPlan, setShowOriginalPlan] = useState(true);
  const [underlayOpacity, setUnderlayOpacity] = useState(0.5);
  const [showWallsLayer, setShowWallsLayer] = useState(true);
  const [showRoomsLayer, setShowRoomsLayer] = useState(true);
  const [showOpenSpacesLayer, setShowOpenSpacesLayer] = useState(true);
  const [showOpeningsLayer, setShowOpeningsLayer] = useState(true);
  const [showLabelsLayer, setShowLabelsLayer] = useState(true);
  const [showDimensionsLayer, setShowDimensionsLayer] = useState(true);
  const [showUncertainLayer, setShowUncertainLayer] = useState(true);
  const [layersPopoverOpen, setLayersPopoverOpen] = useState(false);

  // Zoom & Pan
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panLastClient = useRef({ x: 0, y: 0 });
  const workspaceRef = useRef<HTMLDivElement>(null);

  // Collapsible Inspector Sections
  const [openSecInfo, setOpenSecInfo] = useState(true);
  const [openSecGeo, setOpenSecGeo] = useState(false);
  const [openSecMat, setOpenSecMat] = useState(true);

  // Dimension edit confirmation state
  const [dimEditW, setDimEditW] = useState<string>('');
  const [dimEditL, setDimEditL] = useState<string>('');

  // Modals
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [pipelineDebugOpen, setPipelineDebugOpen] = useState(false);
  const [diagTab, setDiagTab] = useState<'images' | 'vectors' | 'ocr'>('images');
  const [geoPreviewOpen, setGeoPreviewOpen] = useState(false);
  const previewGroupRef = useRef<import('three').Group | null>(null);

  // Drawing States
  const svgRef = useRef<SVGSVGElement>(null);
  const [dragVertex, setDragVertex] = useState<{ roomId: string; vertexIdx: number } | null>(null);
  const [polyPoints, setPolyPoints] = useState<Point2D[]>([]);
  const [polyCurveCtrl, setPolyCurveCtrl] = useState<Point2D | null>(null);
  const [roomEdgeMode, setRoomEdgeMode] = useState<'straight' | 'curved'>('straight');
  const [hoverPt, setHoverPt] = useState<Point2D | null>(null);
  const [wallDrawStart, setWallDrawStart] = useState<Point2D | null>(null);
  const [wallDrawEnd, setWallDrawEnd] = useState<Point2D | null>(null);
  const [wallDrawMode, setWallDrawMode] = useState<'straight' | 'curved'>('straight');
  const [measurePts, setMeasurePts] = useState<{ a: Point2D; b: Point2D | null } | null>(null);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          redoFloorPlan();
        } else if (polyCurveCtrl) {
          setPolyCurveCtrl(null);
        } else if (polyPoints.length > 0) {
          setPolyPoints((pts) => pts.slice(0, -1));
        } else if (wallDrawEnd) {
          setWallDrawEnd(null);
        } else if (wallDrawStart) {
          setWallDrawStart(null);
        } else {
          undoFloorPlan();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && k === 'y') {
        e.preventDefault();
        redoFloorPlan();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (k === 'escape') {
        setWallDrawStart(null);
        setWallDrawEnd(null);
        setActiveCurveGroupId(null);
        setPolyCurveCtrl(null);
        setPolyPoints([]);
        setPolygonError('');
        setMeasurePts(null);
      } else if (k === 'v') setTool('select');
      else if (k === 'h') setTool('pan');
      else if (k === 'r') { setTool('draw_room'); setPolyPoints([]); setPolyCurveCtrl(null); setPolygonError(''); }
      else if (k === 'w') { setTool('add_wall'); setWallDrawStart(null); setWallDrawEnd(null); setActiveCurveGroupId(null); }
      else if (k === 'g') { setTool('add_wall'); setWallTypeToAdd('glass'); setWallDrawStart(null); setWallDrawEnd(null); setActiveCurveGroupId(null); }
      else if (k === 'c') {
        if (tool === 'draw_room') {
          setRoomEdgeMode((m) => (m === 'straight' ? 'curved' : 'straight'));
          setPolyCurveCtrl(null);
        } else {
          setTool('add_wall');
          setWallDrawMode((m) => (m === 'straight' ? 'curved' : 'straight'));
          setWallDrawStart(null);
          setWallDrawEnd(null);
          setActiveCurveGroupId(null);
        }
      }
      else if (k === 'm') { setTool('measure'); setMeasurePts(null); }
      else if (k === 'd') setTool('add_door');
      else if (k === 'n') setTool('add_window');
      else if (k === 'l') setTool('add_sliding_door');
      else if (k === 's') setTool('add_stair');
      else if (k === 'e') setTool('erase');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tool, polyCurveCtrl, polyPoints.length, wallDrawEnd, wallDrawStart, undoFloorPlan, redoFloorPlan]);

  const viewBounds = useMemo(() => {
    const imgW = floorPlan.sourceImageWidth ?? floorPlan.originalImageWidth;
    const imgH = floorPlan.sourceImageHeight ?? floorPlan.originalImageHeight;
    if (imgW && imgH && floorPlan.pixelsPerMeter) {
      return {
        widthM: imgW / floorPlan.pixelsPerMeter,
        heightM: imgH / floorPlan.pixelsPerMeter,
      };
    }
    const pts: Point2D[] = [
      ...floorPlan.rooms.flatMap((r) => r.polygon),
      ...floorPlan.walls.flatMap((w) => [w.start, w.end]),
    ];
    if (pts.length === 0) return { widthM: 16, heightM: 12 };
    const b = computePolygonBounds(pts);
    return {
      widthM: Math.max(16, Math.ceil(b.maxX + 3)),
      heightM: Math.max(12, Math.ceil(b.maxY + 3)),
    };
  }, [floorPlan]);

  const snapToArchitecture = (raw: Point2D, disableEndpointSnap = false): Point2D => {
    const exactPt: Point2D = [Math.round(raw[0] * 100) / 100, Math.round(raw[1] * 100) / 100];
    if (disableEndpointSnap) return exactPt;

    const snapTol = 0.1;
    let best: Point2D = exactPt;
    let bestDist = snapTol;

    for (const w of floorPlan.walls) {
      for (const ep of [w.start, w.end]) {
        const d = Math.hypot(raw[0] - ep[0], raw[1] - ep[1]);
        if (d < bestDist) {
          bestDist = d;
          best = ep;
        }
      }
    }
    return best;
  };

  const toMeters = (clientX: number, clientY: number, disableEndpointSnap = false): Point2D => {
    const svg = svgRef.current;
    if (!svg) return [0, 0];
    const ctm = svg.getScreenCTM();
    if (ctm) {
      const svgPt = svg.createSVGPoint();
      svgPt.x = clientX;
      svgPt.y = clientY;
      const local = svgPt.matrixTransform(ctm.inverse());
      const raw: Point2D = [Math.max(0, local.x / PX_PER_METER), Math.max(0, local.y / PX_PER_METER)];
      return snapToArchitecture(raw, disableEndpointSnap);
    }
    const rect = svg.getBoundingClientRect();
    const raw = clientToWorldMeters({
      clientX,
      clientY,
      rect,
      viewBoxWidth: viewBounds.widthM * PX_PER_METER,
      viewBoxHeight: viewBounds.heightM * PX_PER_METER,
      svgPxPerMeter: PX_PER_METER,
      panZoom: { zoom, panX: pan.x, panY: pan.y },
    });
    return snapToArchitecture(raw, disableEndpointSnap);
  };

  const finalizePolygonRoom = (pts: Point2D[]) => {
    const cleaned: Point2D[] = [];
    for (const p of pts) {
      const prev = cleaned[cleaned.length - 1];
      if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) >= 0.02) {
        cleaned.push(p);
      }
    }
    if (
      cleaned.length > 2 &&
      Math.hypot(cleaned[0][0] - cleaned[cleaned.length - 1][0], cleaned[0][1] - cleaned[cleaned.length - 1][1]) < 0.02
    ) {
      cleaned.pop();
    }
    if (cleaned.length < 3) {
      setPolygonError('Need at least 3 distinct corners to close polygon.');
      return;
    }
    if (hasSelfIntersection(cleaned)) {
      setPolygonError('Cannot close: polygon edges cross each other. Undo the last point and retry.');
      return;
    }
    const area = Number(computePolygonArea(cleaned).toFixed(2));
    if (area < 0.15) {
      setPolygonError('Polygon area is too small (< 0.15 m²).');
      return;
    }
    setPolygonError('');
    const bounds = computePolygonBounds(cleaned);
    const newId = `room_manual_${Date.now()}`;
    const newRoom: RoomData = {
      id: newId,
      name: `Room ${floorPlan.rooms.length + 1}`,
      category: 'other',
      spaceType: 'enclosed',
      polygon: cleaned,
      width: Number(bounds.width.toFixed(2)),
      length: Number(bounds.length.toFixed(2)),
      areaSqM: area,
      wallIds: [],
      doorIds: [],
      windowIds: [],
      confidence: 1,
      source: 'manual',
    };
    addRoom(newRoom);
    setSelectedRoomId(newId);

    if (autoWallsForRoom) {
      const newWalls: WallData[] = [];
      const ts = Date.now();
      for (let i = 0; i < cleaned.length; i++) {
        const s = cleaned[i];
        const e = cleaned[(i + 1) % cleaned.length];
        if (Math.hypot(e[0] - s[0], e[1] - s[1]) >= 0.1) {
          newWalls.push({
            id: `wall_manual_${ts}_${i}`,
            start: s,
            end: e,
            thickness: 0.14,
            height: floorPlan.ceilingHeight,
            type: 'interior',
            source: 'manual',
          });
        }
      }
      if (newWalls.length > 0) addWalls(newWalls);
    }
    setPolyPoints([]);
    setPolyCurveCtrl(null);
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((z) => Math.max(0.5, Math.min(3.5, Number((z * factor).toFixed(2)))));
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (tool === 'pan' || e.button === 1) {
      setIsPanning(true);
      panLastClient.current = { x: e.clientX, y: e.clientY };
      return;
    }

    const pt = toMeters(e.clientX, e.clientY, e.shiftKey);

    if (tool === 'measure') {
      if (!measurePts || measurePts.b !== null) {
        setMeasurePts({ a: pt, b: null });
      } else {
        setMeasurePts({ a: measurePts.a, b: pt });
      }
      return;
    }

    if (tool === 'draw_room') {
      if (polyPoints.length >= 3) {
        const dStart = Math.hypot(pt[0] - polyPoints[0][0], pt[1] - polyPoints[0][1]);
        if (dStart <= 0.35) {
          if (polyCurveCtrl) {
            const arc = sampleQuadraticBezier(polyPoints[polyPoints.length - 1], polyCurveCtrl, polyPoints[0], 8);
            finalizePolygonRoom([...polyPoints, ...arc.slice(1, -1)]);
            setPolyCurveCtrl(null);
          } else {
            finalizePolygonRoom(polyPoints);
          }
          return;
        }
      }
      if (roomEdgeMode === 'curved' && polyPoints.length >= 1) {
        if (!polyCurveCtrl) {
          setPolyCurveCtrl(pt);
        } else {
          const arc = sampleQuadraticBezier(polyPoints[polyPoints.length - 1], polyCurveCtrl, pt, 8);
          setPolyPoints([...polyPoints, ...arc.slice(1)]);
          setPolyCurveCtrl(null);
        }
      } else {
        setPolyPoints([...polyPoints, pt]);
      }
    } else if (tool === 'add_wall') {
      const targetHeight =
        wallTypeToAdd === 'glass' ? 1.05 : wallTypeToAdd === 'half' ? 1.1 : floorPlan.ceilingHeight;
      const targetThickness =
        wallTypeToAdd === 'glass' ? 0.06 : wallTypeToAdd === 'exterior' ? 0.22 : 0.14;
      const targetType: 'exterior' | 'interior' = wallTypeToAdd === 'exterior' || wallTypeToAdd === 'glass' ? 'exterior' : 'interior';
      const targetRailing = wallTypeToAdd === 'glass';

      if (wallDrawMode === 'straight') {
        if (!wallDrawStart) {
          setWallDrawStart(pt);
          setWallDrawEnd(null);
        } else {
          const len = Math.hypot(pt[0] - wallDrawStart[0], pt[1] - wallDrawStart[1]);
          if (len >= 0.25) {
            const newWall: WallData = {
              id: `wall_manual_${Date.now()}`,
              start: wallDrawStart,
              end: pt,
              thickness: targetThickness,
              height: targetHeight,
              type: targetType,
              isRailing: targetRailing,
              source: 'manual',
            };
            addWall(newWall);
            setSelectedWallId(newWall.id);
          }
          setWallDrawStart(null);
          setWallDrawEnd(null);
        }
      } else {
        if (!wallDrawStart) {
          setWallDrawStart(pt);
          setWallDrawEnd(null);
          setActiveCurveGroupId(`curve_${Date.now()}`);
        } else if (!wallDrawEnd) {
          if (Math.hypot(pt[0] - wallDrawStart[0], pt[1] - wallDrawStart[1]) >= 0.25) {
            setWallDrawEnd(pt);
          }
        } else {
          const chordLen = Math.hypot(wallDrawEnd[0] - wallDrawStart[0], wallDrawEnd[1] - wallDrawStart[1]);
          const segCount = Math.max(4, Math.min(14, Math.round(chordLen / 0.08)));
          const arcPts = sampleQuadraticBezier(wallDrawStart, pt, wallDrawEnd, segCount);
          const ts = Date.now();
          const groupId = activeCurveGroupId ?? `curve_${ts}`;
          const segWalls: WallData[] = [];
          for (let i = 0; i < arcPts.length - 1; i++) {
            const sPt = arcPts[i];
            const ePt = arcPts[i + 1];
            if (Math.hypot(ePt[0] - sPt[0], ePt[1] - sPt[1]) < 0.02) continue;
            segWalls.push({
              id: `wall_curve_${ts}_${i}`,
              start: sPt,
              end: ePt,
              thickness: targetThickness,
              height: targetHeight,
              type: targetType,
              isRailing: targetRailing,
              curveGroupId: groupId,
              source: 'manual',
            });
          }
          if (segWalls.length > 0) {
            addWalls(segWalls);
            setSelectedWallId(segWalls[0].id);
          }
          if (chainCurveMode) {
            // Continue chaining multiple curved arcs seamlessly from the end of this curve
            setWallDrawStart(wallDrawEnd);
            setWallDrawEnd(null);
            setActiveCurveGroupId(groupId);
          } else {
            setWallDrawStart(null);
            setWallDrawEnd(null);
            setActiveCurveGroupId(null);
          }
        }
      }
    } else if (tool === 'add_stair') {
      const wM = 1.1;
      const lM = 3.0;
      const steps = 14;
      const newStair: StaircaseData = {
        id: `stair_manual_${Date.now()}`,
        configuration: 'straight',
        polygon: [
          [Number((pt[0] - wM / 2).toFixed(2)), Number((pt[1] - lM / 2).toFixed(2))],
          [Number((pt[0] + wM / 2).toFixed(2)), Number((pt[1] - lM / 2).toFixed(2))],
          [Number((pt[0] + wM / 2).toFixed(2)), Number((pt[1] + lM / 2).toFixed(2))],
          [Number((pt[0] - wM / 2).toFixed(2)), Number((pt[1] + lM / 2).toFixed(2))],
        ],
        width: wM,
        length: lM,
        stepCount: steps,
        treadDepth: Number((lM / steps).toFixed(3)),
        riserHeight: Number((floorPlan.ceilingHeight / steps).toFixed(3)),
        totalRise: floorPlan.ceilingHeight,
        directionDeg: 90,
        hasLanding: false,
        confidence: 1,
        source: 'manual',
      };
      addStaircase(newStair);
      setSelectedStairId(newStair.id);
      setSelectedRoomId('');
      setSelectedWallId('');
      setSelectedOpeningId('');
      setTool('select');
    } else if (tool === 'select') {
      setSelectedRoomId('');
      setSelectedWallId('');
      setSelectedOpeningId('');
      setSelectedStairId('');
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (isPanning) {
      const svg = svgRef.current;
      if (svg) {
        const rect = svg.getBoundingClientRect();
        const dx = ((e.clientX - panLastClient.current.x) / Math.max(1, rect.width)) * ((viewBounds.widthM * PX_PER_METER) / zoom);
        const dy = ((e.clientY - panLastClient.current.y) / Math.max(1, rect.height)) * ((viewBounds.heightM * PX_PER_METER) / zoom);
        setPan((p) => ({ x: p.x - dx, y: p.y - dy }));
      }
      panLastClient.current = { x: e.clientX, y: e.clientY };
      return;
    }

    const pt = toMeters(e.clientX, e.clientY);
    setHoverPt(pt);
    if (dragVertex) {
      updateRoom(
        dragVertex.roomId,
        (room) => {
          const nextPoly = room.polygon.map((p, idx) => (idx === dragVertex.vertexIdx ? pt : p));
          return { ...room, polygon: nextPoly, source: 'edited', uncertain: false };
        },
        false
      );
    }
  };

  const handleSvgPointerUp = () => {
    setIsPanning(false);
    if (dragVertex) setDragVertex(null);
  };

  const handleWallClick = (e: React.MouseEvent, wall: WallData) => {
    e.stopPropagation();
    if (tool === 'erase') {
      const grpId = getCurveGroupId(wall);
      if (grpId) {
        const groupIds = floorPlan.walls
          .filter((w) => getCurveGroupId(w) === grpId)
          .map((w) => w.id);
        deleteWalls(groupIds);
        if (groupIds.includes(selectedWallId)) setSelectedWallId('');
      } else {
        deleteWall(wall.id);
        if (selectedWallId === wall.id) setSelectedWallId('');
      }
      return;
    }
    if (tool === 'add_door' || tool === 'add_window' || tool === 'add_sliding_door') {
      const pt = toMeters(e.clientX, e.clientY);
      const dx = wall.end[0] - wall.start[0];
      const dz = wall.end[1] - wall.start[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.7) return;
      const t = Math.max(
        0.15,
        Math.min(0.85, ((pt[0] - wall.start[0]) * dx + (pt[1] - wall.start[1]) * dz) / (len * len))
      );
      const isSlider = tool === 'add_sliding_door';
      const isWin = tool === 'add_window';
      addOpening({
        id: `op_${Date.now()}`,
        type: isSlider ? 'sliding_door' : isWin ? 'window' : 'door',
        wallId: wall.id,
        offsetMeters: Number((t * len).toFixed(2)),
        width: isSlider ? 1.8 : isWin ? 1.5 : 0.95,
        height: isSlider ? 2.15 : isWin ? 1.3 : 2.1,
        sillHeight: isWin ? 0.9 : 0,
        panelCount: isSlider ? 2 : undefined,
        slidingDirection: isSlider ? 'center' : undefined,
        source: 'manual',
      });
      return;
    }
    if (tool === 'select') {
      setSelectedWallId(wall.id);
      setSelectedRoomId('');
    }
  };

  const selectedRoom = floorPlan.rooms.find((r) => r.id === selectedRoomId);
  const selectedWall = floorPlan.walls.find((w) => w.id === selectedWallId);
  const selectedCurveGroupId = selectedWall ? getCurveGroupId(selectedWall) : null;
  const selectedCurveGroupWalls = selectedCurveGroupId
    ? floorPlan.walls.filter((w) => getCurveGroupId(w) === selectedCurveGroupId)
    : selectedWall
    ? [selectedWall]
    : [];
  const selectedCurveTotalLen = selectedCurveGroupWalls.reduce(
    (sum, w) => sum + Math.hypot(w.end[0] - w.start[0], w.end[1] - w.start[1]),
    0
  );
  const selectedOpening = floorPlan.openings.find((o) => o.id === selectedOpeningId);
  const selectedStair = (floorPlan.staircases ?? []).find((st) => st.id === selectedStairId);

  // Sync dimension edit inputs when selected room changes
  useEffect(() => {
    if (selectedRoom) {
      setDimEditW(selectedRoom.width.toFixed(2));
      setDimEditL(selectedRoom.length.toFixed(2));
    }
  }, [selectedRoom?.id, selectedRoom?.width, selectedRoom?.length]);

  const applyDimensionEdit = () => {
    if (!selectedRoom) return;
    const newW = parseFloat(dimEditW);
    const newL = parseFloat(dimEditL);
    if (!Number.isFinite(newW) || !Number.isFinite(newL) || newW < 0.5 || newL < 0.5) return;
    const b = computePolygonBounds(selectedRoom.polygon);
    const sx = newW / Math.max(0.1, b.width);
    const sz = newL / Math.max(0.1, b.length);
    updateRoom(selectedRoom.id, (r) => ({
      ...r,
      polygon: r.polygon.map(([px, pz]) => [
        Number((b.minX + (px - b.minX) * sx).toFixed(2)),
        Number((b.minY + (pz - b.minY) * sz).toFixed(2)),
      ]),
      source: 'edited',
      uncertain: false,
      dimensionDiscrepancy: undefined,
    }));
  };

  const focusRoomOnCanvas = (room: RoomData) => {
    setSelectedRoomId(room.id);
    setSelectedWallId('');
    const [cx, cz] = computePolygonCentroid(room.polygon);
    const vbW = (viewBounds.widthM * PX_PER_METER) / zoom;
    const vbH = (viewBounds.heightM * PX_PER_METER) / zoom;
    setPan({
      x: Math.max(0, cx * PX_PER_METER - vbW / 2),
      y: Math.max(0, cz * PX_PER_METER - vbH / 2),
    });
  };

  const livePolyPreview = useMemo(() => {
    if (polyPoints.length === 0) return null;
    let pts = polyPoints;
    if (hoverPt) {
      if (polyCurveCtrl) {
        const arc = sampleQuadraticBezier(polyPoints[polyPoints.length - 1], polyCurveCtrl, hoverPt, 8);
        pts = [...polyPoints, ...arc.slice(1)];
      } else {
        pts = [...polyPoints, hoverPt];
      }
    }
    const invalid = hasSelfIntersection(pts);
    const area = pts.length >= 3 ? computePolygonArea(pts) : 0;
    return { pts, invalid, area };
  }, [polyPoints, polyCurveCtrl, hoverPt]);

  // Validation metrics
  const verifiedRoomsCount = floorPlan.rooms.filter((r) => !r.uncertain && !hasSelfIntersection(r.polygon)).length;
  const uncertainRooms = floorPlan.rooms.filter((r) => r.uncertain || Boolean(r.dimensionDiscrepancy));
  const disconnectedWalls = floorPlan.walls.filter((w) => w.disconnected);
  const totalAreaSqM = floorPlan.rooms.reduce((s, r) => s + r.areaSqM, 0);
  const coverageReport = useMemo(() => validateFloorCoverage(floorPlan), [floorPlan]);
  const topologyIssues = useMemo(
    () =>
      validateArchitecturalTopology({
        walls: floorPlan.walls,
        rooms: floorPlan.rooms,
        openings: floorPlan.openings,
      }),
    [floorPlan.walls, floorPlan.rooms, floorPlan.openings]
  );

  const selectedRoomTile = selectedRoom
    ? getTileById(surfaceAssignments[`${selectedRoom.id}::floor`]?.tileId ?? 'carrara-bianco-600x600')
    : null;

  const toolItems: { id: EditorTool; label: string; shortcut: string; icon: React.ReactNode }[] = [
    { id: 'select', label: 'Select & Adjust', shortcut: 'V', icon: <MousePointer2 className="w-4 h-4" /> },
    { id: 'pan', label: 'Pan Canvas', shortcut: 'H', icon: <Hand className="w-4 h-4" /> },
    { id: 'draw_room', label: 'Draw Room', shortcut: 'R', icon: <Pentagon className="w-4 h-4" /> },
    { id: 'add_wall', label: 'Add Wall', shortcut: 'W', icon: <Minus className="w-4 h-4" /> },
    { id: 'measure', label: 'Measure', shortcut: 'M', icon: <Ruler className="w-4 h-4" /> },
    { id: 'add_door', label: 'Place Door', shortcut: 'D', icon: <DoorOpen className="w-4 h-4" /> },
    {
      id: 'add_window',
      label: 'Place Window',
      shortcut: 'N',
      icon: (
        <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="4" width="18" height="16" rx="1" />
          <line x1="12" y1="4" x2="12" y2="20" />
          <line x1="3" y1="12" x2="21" y2="12" />
        </svg>
      ),
    },
    {
      id: 'add_sliding_door',
      label: 'Place Slider',
      shortcut: 'L',
      icon: (
        <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="4" width="18" height="16" rx="1" />
          <line x1="12" y1="4" x2="12" y2="20" />
          <polyline points="8 9 5 12 8 15" />
          <polyline points="16 9 19 12 16 15" />
        </svg>
      ),
    },
    {
      id: 'add_stair',
      label: 'Add Stairs',
      shortcut: 'S',
      icon: (
        <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
          <polyline points="4 19 9 19 9 15 14 15 14 11 19 11 19 6" />
        </svg>
      ),
    },
    { id: 'erase', label: 'Erase', shortcut: 'E', icon: <Eraser className="w-4 h-4" /> },
  ];

  return (
    <div ref={workspaceRef} className="h-screen w-screen flex flex-col bg-[#F4F3EE] text-[#202A2A] overflow-hidden">
      <StudioHeader
        stage="analysis"
        saveStatus="Draft Verified"
        extraActions={
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setPipelineDebugOpen(true)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#E3E5E0] text-xs text-[#78827D] hover:text-[#202A2A] hover:bg-[#F4F3EE] transition-colors cursor-pointer"
              title="4-Stage Pipeline Debugger (Original / Walls / Rooms / 3D)"
            >
              <Layers className="w-3.5 h-3.5 text-[#202B30]" />
              <span className="hidden lg:inline">Pipeline Debug</span>
            </button>
            {cvDiagnostics && (
              <button
                onClick={() => setDiagnosticsOpen(true)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#E3E5E0] text-xs text-[#78827D] hover:text-[#202A2A] hover:bg-[#F4F3EE] transition-colors cursor-pointer"
                title="CV Diagnostics"
              >
                <Activity className="w-3.5 h-3.5 text-[#D69B45]" />
                <span className="hidden lg:inline">Diagnostics</span>
              </button>
            )}
            <button
              onClick={() => {
                setArchitecturalView(true);
                setCameraMode('topdown');
                setGeoPreviewOpen(true);
              }}
              disabled={floorPlan.rooms.length === 0}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#3978D5]/40 bg-[#3978D5]/8 text-[#3978D5] text-xs font-medium hover:bg-[#3978D5]/15 disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Box className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Preview 3D</span>
            </button>
          </div>
        }
        primaryAction={
          <button
            onClick={() => {
              setArchitecturalView(false);
              if (floorPlan.rooms.length > 0) setPage('generating');
            }}
            disabled={floorPlan.rooms.length === 0}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#202B30] text-white text-xs font-medium hover:bg-[#2C3A40] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <span>Generate 3D</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        }
      />

      {/* Main 3-Pane Studio Workspace */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Compact Icon-Rail Tool Panel */}
        <aside className="w-13 shrink-0 border-r border-[#E3E5E0] bg-white py-2.5 flex flex-col items-center gap-1 relative z-20">
          {toolItems.map((item) => {
            const active = tool === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setTool(item.id);
                  setPolyPoints([]);
                  setWallDrawStart(null);
                  setMeasurePts(null);
                }}
                title={`${item.label} (${item.shortcut})`}
                className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#202B30] text-white shadow-xs'
                    : 'text-[#78827D] hover:text-[#202A2A] hover:bg-[#F4F3EE]'
                }`}
              >
                {item.icon}
              </button>
            );
          })}

          <div className="w-6 h-px bg-[#E3E5E0] my-1.5" />

          <button
            onClick={() => {
              setTool('add_wall');
              setWallTypeToAdd((t) => (t === 'glass' ? 'interior' : 'glass'));
              setWallDrawStart(null);
              setWallDrawEnd(null);
            }}
            title="Draw Glass Slab / Railing (G) — works with Straight & Curved"
            className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              tool === 'add_wall' && wallTypeToAdd === 'glass'
                ? 'bg-[#0EA5E9] text-white shadow-xs'
                : 'text-[#78827D] hover:text-[#202A2A] hover:bg-[#F4F3EE]'
            }`}
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.9">
              <rect x="4" y="6" width="16" height="12" rx="1.5" />
              <line x1="7" y1="15" x2="11" y2="9" strokeLinecap="round" />
              <line x1="12" y1="15" x2="16" y2="9" strokeLinecap="round" />
            </svg>
          </button>

          <button
            onClick={() => {
              if (tool === 'draw_room') {
                setRoomEdgeMode((m) => (m === 'straight' ? 'curved' : 'straight'));
                setPolyCurveCtrl(null);
              } else {
                setTool('add_wall');
                setWallDrawMode((m) => (m === 'straight' ? 'curved' : 'straight'));
                setWallDrawStart(null);
                setWallDrawEnd(null);
              }
            }}
            title="Toggle Curved Wall / Curved Space Edge (C)"
            className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              (tool === 'add_wall' && wallDrawMode === 'curved') ||
              (tool === 'draw_room' && roomEdgeMode === 'curved')
                ? 'bg-[#7C3AED] text-white shadow-xs'
                : 'text-[#78827D] hover:text-[#202A2A] hover:bg-[#F4F3EE]'
            }`}
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M4 18 Q 12 4 20 18" strokeLinecap="round" />
              <circle cx="4" cy="18" r="1.5" fill="currentColor" />
              <circle cx="20" cy="18" r="1.5" fill="currentColor" />
            </svg>
          </button>

          <button
            onClick={() => {
              if (polyCurveCtrl) setPolyCurveCtrl(null);
              else if (polyPoints.length > 0) setPolyPoints((pts) => pts.slice(0, -1));
              else if (wallDrawEnd) setWallDrawEnd(null);
              else if (wallDrawStart) setWallDrawStart(null);
              else undoFloorPlan();
            }}
            disabled={!canUndoFloorPlan && polyPoints.length === 0 && !polyCurveCtrl && !wallDrawStart && !wallDrawEnd}
            title="Undo (Ctrl+Z)"
            className="w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer text-[#78827D] hover:text-[#202A2A] hover:bg-[#F4F3EE] disabled:opacity-35 disabled:cursor-not-allowed"
          >
            <Undo2 className="w-4 h-4" />
          </button>

          <button
            onClick={() => setShowGrid(!showGrid)}
            title="Toggle Architectural Grid"
            className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              showGrid
                ? 'bg-[#F4F3EE] text-[#202A2A]'
                : 'text-[#78827D] hover:text-[#202A2A] hover:bg-[#F4F3EE]'
            }`}
          >
            <Grid className="w-4 h-4" />
          </button>

          <button
            onClick={() => setLayersPopoverOpen(!layersPopoverOpen)}
            title="Overlay Layers & Opacity"
            className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              layersPopoverOpen
                ? 'bg-[#3978D5]/12 text-[#3978D5]'
                : 'text-[#78827D] hover:text-[#202A2A] hover:bg-[#F4F3EE]'
            }`}
          >
            <Layers className="w-4 h-4" />
          </button>

          {/* Floating Layers Popover */}
          {layersPopoverOpen && (
            <div className="absolute left-14 bottom-3 w-56 bg-white border border-[#E3E5E0] rounded-xl shadow-lg p-3.5 space-y-2.5 z-30">
              <div className="flex items-center justify-between text-xs font-medium text-[#202A2A] border-b border-[#E3E5E0] pb-2">
                <span>Blueprint Overlays</span>
                <button onClick={() => setLayersPopoverOpen(false)} className="text-[#78827D] cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              {[
                { label: 'Original Blueprint', val: showOriginalPlan, set: setShowOriginalPlan },
                { label: 'Verified Walls', val: showWallsLayer, set: setShowWallsLayer },
                { label: 'Enclosed Rooms', val: showRoomsLayer, set: setShowRoomsLayer },
                { label: 'Open Spaces', val: showOpenSpacesLayer, set: setShowOpenSpacesLayer },
                { label: 'Doors & Windows', val: showOpeningsLayer, set: setShowOpeningsLayer },
                { label: 'Room Labels', val: showLabelsLayer, set: setShowLabelsLayer },
                { label: 'Dimensions', val: showDimensionsLayer, set: setShowDimensionsLayer },
                { label: 'Uncertain Bounds', val: showUncertainLayer, set: setShowUncertainLayer },
              ].map((lyr) => (
                <label key={lyr.label} className="flex items-center justify-between text-xs cursor-pointer">
                  <span className="text-[#202A2A]">{lyr.label}</span>
                  <input
                    type="checkbox"
                    checked={lyr.val}
                    onChange={(e) => lyr.set(e.target.checked)}
                    className="accent-[#202B30]"
                  />
                </label>
              ))}
              {uploadedFile && showOriginalPlan && (
                <div className="pt-1 border-t border-[#E3E5E0]">
                  <div className="flex justify-between text-[11px] text-[#78827D] mb-1">
                    <span>Blueprint Opacity</span>
                    <span className="font-mono-tech">{Math.round(underlayOpacity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.05}
                    max={0.95}
                    step={0.05}
                    value={underlayOpacity}
                    onChange={(e) => setUnderlayOpacity(Number(e.target.value))}
                    className="w-full accent-[#202B30]"
                  />
                </div>
              )}
            </div>
          )}
        </aside>

        {/* Center Hero Blueprint Canvas */}
        <main className="flex-1 relative bg-[#F4F3EE] overflow-hidden flex flex-col">
          {/* Subtle Top Floating Tool Context / Summary Strip */}
          {(analysisSummary || tool === 'add_wall' || tool === 'draw_room') && (
            <div className="px-4 py-1.5 bg-white/85 backdrop-blur-xs border-b border-[#E3E5E0] text-[11px] text-[#78827D] flex items-center justify-between gap-2">
              <span className="truncate">
                {tool === 'add_wall'
                  ? wallDrawMode === 'curved'
                    ? 'Curved Wall: Click Start, End, then Curve Bend (chains next curve — Esc or Finish Curve to stop)'
                    : 'Wall: Click Start and End (Hold Shift for no snap)'
                  : tool === 'draw_room'
                    ? polygonError
                      ? polygonError
                      : roomEdgeMode === 'curved'
                        ? 'Curved Space Edge: Click Curve Control Point, then Next Corner'
                        : 'Draw Space: Click corners, click first point to close'
                    : analysisSummary}
              </span>
              {tool === 'add_wall' && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[#202A2A]">Wall Type:</span>
                  {(['interior', 'exterior', 'half', 'glass'] as const).map((t) => (
                    <button
                      key={t}
                      onClick={() => setWallTypeToAdd(t)}
                      className={`px-2 py-0.5 rounded text-[10px] capitalize border cursor-pointer ${
                        wallTypeToAdd === t
                          ? t === 'glass'
                            ? 'bg-[#0EA5E9] text-white border-[#0EA5E9]'
                            : t === 'half'
                            ? 'bg-[#D69B45] text-white border-[#D69B45]'
                            : 'bg-[#202B30] text-white border-[#202B30]'
                          : 'bg-white text-[#78827D] border-[#E3E5E0]'
                      }`}
                    >
                      {t === 'glass' ? 'Glass Slab' : t === 'half' ? 'Half Wall' : t}
                    </button>
                  ))}
                  <span className="text-[#D4D6D0]">|</span>
                  {(['straight', 'curved'] as const).map((m) => (
                    <button
                      key={m}
                      onClick={() => {
                        setWallDrawMode(m);
                        setWallDrawStart(null);
                        setWallDrawEnd(null);
                        setActiveCurveGroupId(null);
                      }}
                      className={`px-2 py-0.5 rounded text-[10px] capitalize border cursor-pointer ${
                        wallDrawMode === m
                          ? 'bg-[#7C3AED] text-white border-[#7C3AED]'
                          : 'bg-white text-[#78827D] border-[#E3E5E0]'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                  {wallDrawMode === 'curved' && (
                    <>
                      <label className="flex items-center gap-1 cursor-pointer text-[#202A2A] ml-1">
                        <input
                          type="checkbox"
                          checked={chainCurveMode}
                          onChange={(e) => setChainCurveMode(e.target.checked)}
                          className="accent-[#7C3AED]"
                        />
                        <span>Multi-curve</span>
                      </label>
                      {wallDrawStart && (
                        <button
                          type="button"
                          onClick={() => {
                            setWallDrawStart(null);
                            setWallDrawEnd(null);
                            setActiveCurveGroupId(null);
                          }}
                          className="px-2 py-0.5 rounded text-[10px] bg-[#202B30] text-white cursor-pointer"
                        >
                          Finish Curve
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
              {tool === 'draw_room' && (
                <div className="flex items-center gap-2 shrink-0">
                  {(['straight', 'curved'] as const).map((m) => (
                    <button
                      key={m}
                      onClick={() => {
                        setRoomEdgeMode(m);
                        setPolyCurveCtrl(null);
                        setPolygonError('');
                      }}
                      className={`px-2 py-0.5 rounded text-[10px] capitalize border cursor-pointer ${
                        roomEdgeMode === m
                          ? 'bg-[#7C3AED] text-white border-[#7C3AED]'
                          : 'bg-white text-[#78827D] border-[#E3E5E0]'
                      }`}
                    >
                      {m === 'curved' ? 'Curved Edge' : 'Straight'}
                    </button>
                  ))}
                  <label className="flex items-center gap-1 cursor-pointer text-[#202A2A]">
                    <input
                      type="checkbox"
                      checked={autoWallsForRoom}
                      onChange={(e) => setAutoWallsForRoom(e.target.checked)}
                      className="accent-[#7C3AED]"
                    />
                    <span>Auto-walls</span>
                  </label>
                  {polyPoints.length >= 2 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        let ptsToClose = polyPoints;
                        if (polyCurveCtrl && polyPoints.length >= 2) {
                          const arc = sampleQuadraticBezier(polyPoints[polyPoints.length - 1], polyCurveCtrl, polyPoints[0], 8);
                          ptsToClose = [...polyPoints, ...arc.slice(1, -1)];
                        }
                        setPolyCurveCtrl(null);
                        finalizePolygonRoom(ptsToClose);
                      }}
                      className="px-2.5 py-0.5 rounded bg-[#7C3AED] text-white text-[10px] font-medium cursor-pointer"
                    >
                      Close Polygon
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Maximum-Area Blueprint SVG Viewport */}
          <div className="flex-1 p-3 flex items-center justify-center overflow-hidden relative">
            <div className="w-full h-full bg-white border border-[#E3E5E0] rounded-xl shadow-xs overflow-hidden flex items-center justify-center">
              <svg
                ref={svgRef}
                viewBox={`${pan.x} ${pan.y} ${(viewBounds.widthM * PX_PER_METER) / zoom} ${(viewBounds.heightM * PX_PER_METER) / zoom}`}
                className={`w-full h-full select-none ${
                  tool === 'pan' || isPanning ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'
                }`}
                onWheel={handleWheel}
                onPointerDown={handleSvgPointerDown}
                onPointerMove={handleSvgPointerMove}
                onPointerUp={handleSvgPointerUp}
              >
                <defs>
                  <pattern
                    id="studioGrid"
                    width={PX_PER_METER}
                    height={PX_PER_METER}
                    patternUnits="userSpaceOnUse"
                  >
                    <path
                      d={`M ${PX_PER_METER} 0 L 0 0 0 ${PX_PER_METER}`}
                      fill="none"
                      stroke="#ECEEE9"
                      strokeWidth="0.75"
                    />
                  </pattern>
                </defs>

                {showGrid && <rect width="100%" height="100%" fill="url(#studioGrid)" />}

                {/* Original Blueprint Underlay (1:1 Canonical Space) */}
                {uploadedFile && showOriginalPlan && (
                  <image
                    href={uploadedFile.dataUrl}
                    x={0}
                    y={0}
                    width={viewBounds.widthM * PX_PER_METER}
                    height={viewBounds.heightM * PX_PER_METER}
                    opacity={underlayOpacity}
                    preserveAspectRatio="none"
                  />
                )}

                {/* Room & Open-Space Polygons */}
                {floorPlan.rooms.map((room) => {
                  const isOpenSpace = room.spaceType === 'open';
                  if (isOpenSpace && !showOpenSpacesLayer) return null;
                  if (!isOpenSpace && !showRoomsLayer) return null;
                  if (room.uncertain && !showUncertainLayer) return null;

                  const isSel = room.id === selectedRoomId;
                  const invalid = hasSelfIntersection(room.polygon);
                  const strokeColor = invalid
                    ? PALETTE.errorRed
                    : room.source !== 'auto'
                    ? PALETTE.manualPurple
                    : room.uncertain
                    ? PALETTE.uncertainAmber
                    : PALETTE.roomBlue;

                  const fillColor = invalid
                    ? 'rgba(217,92,88,0.14)'
                    : room.source !== 'auto'
                    ? 'rgba(124,58,237,0.10)'
                    : room.uncertain
                    ? 'rgba(214,155,69,0.12)'
                    : isSel
                    ? 'rgba(57,120,213,0.14)'
                    : 'rgba(57,120,213,0.05)';

                  const ptsStr = room.polygon
                    .map(([x, z]) => `${x * PX_PER_METER},${z * PX_PER_METER}`)
                    .join(' ');
                  const [cx, cz] = room.labelPosition ?? computeInteriorLabelPoint(room.polygon);
                  const isRect = isRectangularPolygon(room.polygon);
                  const b = computePolygonBounds(room.polygon);
                  const displayName = getDisplayRoomName(room, floorPlan.rooms);
                  const roomWPx = b.width * PX_PER_METER;
                  const roomHPx = b.length * PX_PER_METER;
                  const labelFontSize = Math.max(
                    6.5,
                    Math.min(11, (roomWPx * 0.72) / Math.max(4, displayName.length * 0.56))
                  );
                  const showAreaSubLabel = roomHPx >= 28 && roomWPx >= 38;

                  return (
                    <g
                      key={room.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (tool === 'erase') {
                          deleteRoom(room.id);
                          if (selectedRoomId === room.id) setSelectedRoomId('');
                          return;
                        }
                        if (tool !== 'select') return;
                        setSelectedRoomId(room.id);
                        setSelectedWallId('');
                      }}
                      className="cursor-pointer"
                    >
                      <polygon
                        points={ptsStr}
                        fill={fillColor}
                        stroke={strokeColor}
                        strokeWidth={isSel ? 2.2 : 1.2}
                        strokeDasharray={room.uncertain || isOpenSpace ? '5 3' : undefined}
                      />

                      {/* Clean Inside-Polygon Room Label */}
                      {showLabelsLayer && (room.areaSqM >= 1.4 || isSel) && (
                        <g className="pointer-events-none">
                          <text
                            x={cx * PX_PER_METER}
                            y={showAreaSubLabel ? cz * PX_PER_METER - 3 : cz * PX_PER_METER + 3}
                            textAnchor="middle"
                            fontSize={labelFontSize}
                            className="font-medium fill-[#202A2A]"
                          >
                            {displayName}
                          </text>
                          {showAreaSubLabel && (
                            <text
                              x={cx * PX_PER_METER}
                              y={cz * PX_PER_METER + 10}
                              textAnchor="middle"
                              fontSize={Math.max(6, labelFontSize - 1)}
                              className="fill-[#78827D] font-mono-tech"
                            >
                              {formatArea(room.areaSqM, displayUnit)}
                            </text>
                          )}
                        </g>
                      )}

                      {/* Architectural CAD Dimension Annotations (Extension Lines + Ticks + Measurement) */}
                      {showDimensionsLayer && isSel && (
                        <g className="pointer-events-none">
                          {/* Top Horizontal Dimension Line */}
                          {(() => {
                            const x1 = b.minX * PX_PER_METER;
                            const x2 = b.maxX * PX_PER_METER;
                            const yEdge = b.minY * PX_PER_METER;
                            const yDim = yEdge - 18;
                            const midX = (x1 + x2) / 2;
                            return (
                              <g>
                                <line x1={x1} y1={yEdge - 4} x2={x1} y2={yDim - 4} stroke="#202B30" strokeWidth={0.8} />
                                <line x1={x2} y1={yEdge - 4} x2={x2} y2={yDim - 4} stroke="#202B30" strokeWidth={0.8} />
                                <line x1={x1} y1={yDim} x2={x2} y2={yDim} stroke="#202B30" strokeWidth={1} />
                                {/* 45° Architectural Ticks */}
                                <line x1={x1 - 3} y1={yDim + 3} x2={x1 + 3} y2={yDim - 3} stroke="#202B30" strokeWidth={1.3} />
                                <line x1={x2 - 3} y1={yDim + 3} x2={x2 + 3} y2={yDim - 3} stroke="#202B30" strokeWidth={1.3} />
                                <rect x={midX - 24} y={yDim - 13} width={48} height={13} rx={3} fill="#FFFFFF" stroke="#E3E5E0" strokeWidth={0.6} />
                                <text x={midX} y={yDim - 3.5} textAnchor="middle" className="text-[9px] font-mono-tech fill-[#202A2A]">
                                  {formatLength(room.width, displayUnit)}
                                </text>
                              </g>
                            );
                          })()}

                          {/* Left Vertical Dimension Line */}
                          {(() => {
                            const y1 = b.minY * PX_PER_METER;
                            const y2 = b.maxY * PX_PER_METER;
                            const xEdge = b.minX * PX_PER_METER;
                            const xDim = xEdge - 18;
                            const midY = (y1 + y2) / 2;
                            return (
                              <g>
                                <line x1={xEdge - 4} y1={y1} x2={xDim - 4} y2={y1} stroke="#202B30" strokeWidth={0.8} />
                                <line x1={xEdge - 4} y1={y2} x2={xDim - 4} y2={y2} stroke="#202B30" strokeWidth={0.8} />
                                <line x1={xDim} y1={y1} x2={xDim} y2={y2} stroke="#202B30" strokeWidth={1} />
                                <line x1={xDim - 3} y1={y1 + 3} x2={xDim + 3} y2={y1 - 3} stroke="#202B30" strokeWidth={1.3} />
                                <line x1={xDim - 3} y1={y2 + 3} x2={xDim + 3} y2={y2 - 3} stroke="#202B30" strokeWidth={1.3} />
                                <g transform={`translate(${xDim - 6}, ${midY}) rotate(-90)`}>
                                  <rect x={-24} y={-9} width={48} height={13} rx={3} fill="#FFFFFF" stroke="#E3E5E0" strokeWidth={0.6} />
                                  <text x={0} y={0.5} textAnchor="middle" className="text-[9px] font-mono-tech fill-[#202A2A]">
                                    {formatLength(room.length, displayUnit)}
                                  </text>
                                </g>
                              </g>
                            );
                          })()}

                          {/* Irregular shape indicator */}
                          {!isRect && (
                            <text
                              x={cx * PX_PER_METER}
                              y={cz * PX_PER_METER + 21}
                              textAnchor="middle"
                              className="text-[8.5px] fill-[#D69B45] font-medium"
                            >
                              Polygon ({room.polygon.length} pts)
                            </text>
                          )}
                        </g>
                      )}

                      {/* Draggable Vertex Handles */}
                      {isSel &&
                        tool === 'select' &&
                        room.polygon.map(([vx, vz], idx) => (
                          <circle
                            key={idx}
                            cx={vx * PX_PER_METER}
                            cy={vz * PX_PER_METER}
                            r={5}
                            fill="#FFFFFF"
                            stroke={strokeColor}
                            strokeWidth={2}
                            className="cursor-move"
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              pushFloorPlanHistory();
                              setDragVertex({ roomId: room.id, vertexIdx: idx });
                            }}
                          />
                        ))}
                    </g>
                  );
                })}

                {/* Reconstructed Walls (Restrained Muted Emerald) */}
                {showWallsLayer &&
                  floorPlan.walls.map((wall) => {
                    const wallGrp = getCurveGroupId(wall);
                    const isSel =
                      wall.id === selectedWallId ||
                      Boolean(selectedCurveGroupId && wallGrp === selectedCurveGroupId);
                    const isHalf = !wall.isRailing && wall.height < floorPlan.ceilingHeight * 0.7;
                    const wallColor = wall.isRailing
                      ? '#0EA5E9'
                      : isHalf
                      ? '#D69B45'
                      : wall.disconnected
                      ? PALETTE.errorRed
                      : wall.source !== 'auto'
                      ? PALETTE.manualPurple
                      : PALETTE.verifiedWall;

                    return (
                      <line
                        key={wall.id}
                        x1={wall.start[0] * PX_PER_METER}
                        y1={wall.start[1] * PX_PER_METER}
                        x2={wall.end[0] * PX_PER_METER}
                        y2={wall.end[1] * PX_PER_METER}
                        stroke={isSel ? '#202B30' : wallColor}
                        strokeWidth={Math.max(3, Math.min(7, wall.thickness * PX_PER_METER * 0.75))}
                        strokeDasharray={isHalf ? '6 3' : undefined}
                        strokeLinecap="square"
                        className="cursor-pointer opacity-80 hover:opacity-100"
                        onClick={(e) => handleWallClick(e, wall)}
                      />
                    );
                  })}

                {/* Doors & Windows (Architectural Symbols) */}
                {showOpeningsLayer &&
                  floorPlan.openings.map((op) => {
                    const wall = floorPlan.walls.find((w) => w.id === op.wallId);
                    if (!wall) return null;
                    const dx = wall.end[0] - wall.start[0];
                    const dz = wall.end[1] - wall.start[1];
                    const len = Math.hypot(dx, dz) || 1;
                    const ux = dx / len;
                    const uz = dz / len;
                    const cx = (wall.start[0] + ux * op.offsetMeters) * PX_PER_METER;
                    const cy = (wall.start[1] + uz * op.offsetMeters) * PX_PER_METER;
                    const angleDeg = (Math.atan2(dz, dx) * 180) / Math.PI;
                    const wPx = op.width * PX_PER_METER;

                    return (
                      <g
                        key={op.id}
                        transform={`translate(${cx}, ${cy}) rotate(${angleDeg})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (tool === 'erase') {
                            deleteOpening(op.id);
                            return;
                          }
                          setSelectedOpeningId(op.id);
                          setSelectedRoomId('');
                          setSelectedWallId('');
                        }}
                        className="cursor-pointer"
                      >
                        {op.type === 'sliding_door' || op.type === 'sliding_window' ? (
                          <>
                            <rect
                              x={-wPx / 2}
                              y={-4}
                              width={wPx}
                              height={8}
                              fill={selectedOpeningId === op.id ? '#E0F2FE' : '#FFFFFF'}
                              stroke={PALETTE.openingCyan}
                              strokeWidth={1.6}
                            />
                            <line x1={-wPx / 2 + 2} y1={-1.5} x2={wPx * 0.1} y2={-1.5} stroke="#202B30" strokeWidth={1.5} />
                            <line x1={-wPx * 0.1} y1={1.5} x2={wPx / 2 - 2} y2={1.5} stroke="#202B30" strokeWidth={1.5} />
                          </>
                        ) : op.type === 'open_passage' ? (
                          <line x1={-wPx / 2} y1={0} x2={wPx / 2} y2={0} stroke={PALETTE.openingCyan} strokeWidth={2} strokeDasharray="4 3" />
                        ) : op.type === 'door' ? (
                          <>
                            <line x1={-wPx / 2} y1={0} x2={-wPx / 2} y2={-wPx * 0.75} stroke={PALETTE.openingCyan} strokeWidth={1.6} />
                            <path
                              d={`M ${-wPx / 2} ${-wPx * 0.75} A ${wPx * 0.75} ${wPx * 0.75} 0 0 1 ${wPx / 2} 0`}
                              fill="none"
                              stroke={PALETTE.openingCyan}
                              strokeWidth={1}
                              strokeDasharray="3 2"
                            />
                          </>
                        ) : (
                          <>
                            <rect x={-wPx / 2} y={-3} width={wPx} height={6} fill="#FFFFFF" stroke={PALETTE.openingCyan} strokeWidth={1.5} />
                            <line x1={-wPx / 2} y1={0} x2={wPx / 2} y2={0} stroke={PALETTE.openingCyan} strokeWidth={1} />
                          </>
                        )}
                      </g>
                    );
                  })}

                {/* Staircases */}
              {(floorPlan.staircases ?? []).map((st) => {
                const bSt = computePolygonBounds(st.polygon);
                const xPx = bSt.minX * PX_PER_METER;
                const yPx = bSt.minY * PX_PER_METER;
                const wPx = bSt.width * PX_PER_METER;
                const hPx = bSt.length * PX_PER_METER;
                const cxPx = xPx + wPx / 2;
                const cyPx = yPx + hPx / 2;
                const isStSelected = selectedStairId === st.id;
                const bbPad = 4;
                const corners: [number, number][] = [
                  [xPx - bbPad, yPx - bbPad],
                  [xPx + wPx + bbPad, yPx - bbPad],
                  [xPx + wPx + bbPad, yPx + hPx + bbPad],
                  [xPx - bbPad, yPx + hPx + bbPad],
                ];
                return (
                  <g
                    key={st.id}
                    transform={`rotate(${st.directionDeg || 0}, ${cxPx}, ${cyPx})`}
                    onPointerDown={(e) => {
                      if (tool === 'select' || tool === 'add_stair' || tool === 'erase') {
                        e.stopPropagation();
                      }
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (tool === 'erase') {
                        deleteStaircase(st.id);
                        if (selectedStairId === st.id) setSelectedStairId('');
                      } else {
                        setTool('select');
                        setSelectedStairId(st.id);
                        setSelectedRoomId('');
                        setSelectedWallId('');
                        setSelectedOpeningId('');
                      }
                    }}
                    className="cursor-pointer"
                  >
                    <rect
                      x={xPx}
                      y={yPx}
                      width={wPx}
                      height={hPx}
                      fill={isStSelected ? 'rgba(57,120,213,0.18)' : 'rgba(214,155,69,0.14)'}
                      stroke={isStSelected ? '#3978D5' : '#D69B45'}
                      strokeWidth={isStSelected ? 2 : 1.5}
                    />
                    {Array.from({ length: Math.min(20, st.stepCount) }, (_, idx) => {
                      const ty = yPx + (idx / st.stepCount) * hPx;
                      return (
                        <line
                          key={idx}
                          x1={xPx}
                          y1={ty}
                          x2={xPx + wPx}
                          y2={ty}
                          stroke="#D69B45"
                          strokeWidth={0.9}
                        />
                      );
                    })}
                    {/* Bounding box around staircase */}
                    <rect
                      x={xPx - bbPad}
                      y={yPx - bbPad}
                      width={wPx + bbPad * 2}
                      height={hPx + bbPad * 2}
                      fill="none"
                      stroke={isStSelected ? '#2563EB' : '#B45309'}
                      strokeWidth={isStSelected ? 1.8 : 1.2}
                      strokeDasharray={isStSelected ? '6 3' : '4 3'}
                      pointerEvents="none"
                    />
                    {corners.map(([hx, hy], ci) => (
                      <rect
                        key={ci}
                        x={hx - (isStSelected ? 4 : 2.5)}
                        y={hy - (isStSelected ? 4 : 2.5)}
                        width={isStSelected ? 8 : 5}
                        height={isStSelected ? 8 : 5}
                        rx={1}
                        fill="#FFFFFF"
                        stroke={isStSelected ? '#2563EB' : '#B45309'}
                        strokeWidth={1.5}
                        pointerEvents="none"
                      />
                    ))}
                    <text
                      x={cxPx}
                      y={yPx - bbPad - 6}
                      textAnchor="middle"
                      className="text-[9px] font-mono-tech fill-[#2563EB] pointer-events-none"
                    >
                      {formatLength(bSt.width, displayUnit)} × {formatLength(bSt.length, displayUnit)}
                    </text>
                    <text
                      x={xPx + wPx / 2}
                      y={yPx + hPx / 2}
                      textAnchor="middle"
                      className="text-[9px] font-medium fill-[#8B5E1A] pointer-events-none"
                    >
                      STAIRS ({st.stepCount})
                    </text>
                  </g>
                );
              })}

              {/* Measure Tool Line */}
                {tool === 'measure' && measurePts && (hoverPt || measurePts.b) && (
                  <g className="pointer-events-none">
                    {(() => {
                      const p2 = measurePts.b ?? hoverPt!;
                      const dist = Math.hypot(p2[0] - measurePts.a[0], p2[1] - measurePts.a[1]);
                      const mx = ((measurePts.a[0] + p2[0]) / 2) * PX_PER_METER;
                      const my = ((measurePts.a[1] + p2[1]) / 2) * PX_PER_METER;
                      return (
                        <>
                          <line
                            x1={measurePts.a[0] * PX_PER_METER}
                            y1={measurePts.a[1] * PX_PER_METER}
                            x2={p2[0] * PX_PER_METER}
                            y2={p2[1] * PX_PER_METER}
                            stroke="#202B30"
                            strokeWidth={1.6}
                            strokeDasharray="4 2"
                          />
                          <rect x={mx - 28} y={my - 18} width={56} height={15} rx={4} fill="#202B30" />
                          <text x={mx} y={my - 7.5} textAnchor="middle" className="text-[9.5px] font-mono-tech fill-white">
                            {formatLength(dist, displayUnit)}
                          </text>
                        </>
                      );
                    })()}
                  </g>
                )}

                {/* Live Draw Room Preview */}
                {tool === 'draw_room' && livePolyPreview && (
                  <g className="pointer-events-none">
                    <polygon
                      points={livePolyPreview.pts.map(([x, z]) => `${x * PX_PER_METER},${z * PX_PER_METER}`).join(' ')}
                      fill={livePolyPreview.invalid ? 'rgba(217,92,88,0.16)' : 'rgba(124,58,237,0.14)'}
                      stroke={livePolyPreview.invalid ? PALETTE.errorRed : PALETTE.manualPurple}
                      strokeWidth={1.8}
                      strokeDasharray="5 3"
                    />
                    {polyPoints.map(([x, z], idx) => (
                      <circle
                        key={idx}
                        cx={x * PX_PER_METER}
                        cy={z * PX_PER_METER}
                        r={idx === 0 ? 6 : 3.5}
                        fill={idx === 0 ? PALETTE.manualPurple : '#FFFFFF'}
                        stroke={PALETTE.manualPurple}
                        strokeWidth={1.8}
                      />
                    ))}
                    {polyCurveCtrl && (
                      <circle
                        cx={polyCurveCtrl[0] * PX_PER_METER}
                        cy={polyCurveCtrl[1] * PX_PER_METER}
                        r={4.5}
                        fill="#F59E0B"
                        stroke="#FFFFFF"
                        strokeWidth={1.5}
                      />
                    )}
                    {hoverPt && livePolyPreview.area > 0 && (
                      <text
                        x={hoverPt[0] * PX_PER_METER + 10}
                        y={hoverPt[1] * PX_PER_METER - 10}
                        className="text-[10.5px] font-mono-tech font-medium fill-[#7C3AED]"
                      >
                        {livePolyPreview.invalid ? 'Self-intersecting!' : formatArea(livePolyPreview.area, displayUnit)}
                      </text>
                    )}
                  </g>
                )}

                {/* Live Add Wall Preview */}
                {tool === 'add_wall' && wallDrawStart && hoverPt && (
                  wallDrawMode === 'curved' && wallDrawEnd ? (
                    <g className="pointer-events-none">
                      <path
                        d={`M ${wallDrawStart[0] * PX_PER_METER} ${wallDrawStart[1] * PX_PER_METER} Q ${hoverPt[0] * PX_PER_METER} ${hoverPt[1] * PX_PER_METER} ${wallDrawEnd[0] * PX_PER_METER} ${wallDrawEnd[1] * PX_PER_METER}`}
                        fill="none"
                        stroke={PALETTE.manualPurple}
                        strokeWidth={5}
                        strokeDasharray="4 3"
                      />
                      <circle cx={wallDrawStart[0] * PX_PER_METER} cy={wallDrawStart[1] * PX_PER_METER} r={4} fill={PALETTE.manualPurple} />
                      <circle cx={wallDrawEnd[0] * PX_PER_METER} cy={wallDrawEnd[1] * PX_PER_METER} r={4} fill={PALETTE.manualPurple} />
                      <circle cx={hoverPt[0] * PX_PER_METER} cy={hoverPt[1] * PX_PER_METER} r={4.5} fill="#F59E0B" />
                    </g>
                  ) : (
                    <g className="pointer-events-none">
                      <line
                        x1={wallDrawStart[0] * PX_PER_METER}
                        y1={wallDrawStart[1] * PX_PER_METER}
                        x2={hoverPt[0] * PX_PER_METER}
                        y2={hoverPt[1] * PX_PER_METER}
                        stroke={PALETTE.manualPurple}
                        strokeWidth={5}
                        strokeDasharray="4 3"
                      />
                      <circle cx={wallDrawStart[0] * PX_PER_METER} cy={wallDrawStart[1] * PX_PER_METER} r={4} fill={PALETTE.manualPurple} />
                    </g>
                  )
                )}
              </svg>
            </div>

            {/* Bottom-Center Floating Zoom/Fit Controls */}
            <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1 bg-white/95 backdrop-blur-md border border-[#E3E5E0] rounded-full px-2.5 py-1 shadow-sm text-xs">
              <button
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))))}
                className="p-1.5 hover:bg-[#F4F3EE] rounded-full text-[#202A2A] cursor-pointer"
                title="Zoom Out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono-tech text-[11px] w-11 text-center text-[#202A2A]">
                {Math.round(zoom * 100)}%
              </span>
              <button
                onClick={() => setZoom((z) => Math.min(3.5, Number((z + 0.2).toFixed(2))))}
                className="p-1.5 hover:bg-[#F4F3EE] rounded-full text-[#202A2A] cursor-pointer"
                title="Zoom In"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <div className="w-px h-3.5 bg-[#E3E5E0] mx-0.5" />
              <button
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                className="p-1.5 hover:bg-[#F4F3EE] rounded-full text-[#78827D] hover:text-[#202A2A] cursor-pointer"
                title="Fit to Screen / Reset View"
              >
                <Scan className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                className="p-1.5 hover:bg-[#F4F3EE] rounded-full text-[#78827D] hover:text-[#202A2A] cursor-pointer"
                title="Reset View"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => {
                  if (!document.fullscreenElement) {
                    workspaceRef.current?.requestFullscreen?.().catch(() => {});
                  } else {
                    document.exitFullscreen?.().catch(() => {});
                  }
                }}
                className="p-1.5 hover:bg-[#F4F3EE] rounded-full text-[#78827D] hover:text-[#202A2A] cursor-pointer"
                title="Toggle Fullscreen"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </main>

        {/* Right Contextual Properties Inspector + Room Navigator */}
        <aside className="w-80 shrink-0 border-l border-[#E3E5E0] bg-white flex flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto divide-y divide-[#E3E5E0]">
            {/* Contextual Selection: None -> Project Overview */}
            {!selectedRoom && !selectedWall && (
              <div className="p-4 space-y-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#78827D]">
                  Project Overview
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2.5 rounded-lg bg-[#F4F3EE] border border-[#E3E5E0]">
                    <div className="text-[10px] text-[#78827D]">Detected Spaces</div>
                    <div className="font-mono-tech font-medium text-sm mt-0.5">{floorPlan.rooms.length}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#F4F3EE] border border-[#E3E5E0]">
                    <div className="text-[10px] text-[#78827D]">Verified Walls</div>
                    <div className="font-mono-tech font-medium text-sm mt-0.5">{floorPlan.walls.length}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#F4F3EE] border border-[#E3E5E0]">
                    <div className="text-[10px] text-[#78827D]">Total Floor Area</div>
                    <div className="font-mono-tech font-medium text-sm mt-0.5">{formatArea(totalAreaSqM, displayUnit)}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#F4F3EE] border border-[#E3E5E0]">
                    <div className="text-[10px] text-[#78827D]">Ceiling Height</div>
                    <div className="font-mono-tech font-medium text-sm mt-0.5">{formatLength(floorPlan.ceilingHeight, displayUnit)}</div>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-[#78827D] mb-1">Adjust Ceiling Height (m)</label>
                  <input
                    type="number"
                    step={0.1}
                    min={2.2}
                    max={6.0}
                    value={floorPlan.ceilingHeight}
                    onChange={(e) => {
                      const h = Math.max(2.2, Math.min(6, Number(e.target.value) || 3.0));
                      setFloorPlan({
                        ...floorPlan,
                        ceilingHeight: h,
                        walls: floorPlan.walls.map((w) => ({ ...w, height: h })),
                      });
                    }}
                    className="w-full px-2.5 py-1.5 text-xs border border-[#E3E5E0] rounded-md bg-[#F4F3EE]"
                  />
                </div>
              </div>
            )}

            {/* Selected Room Inspector (Collapsible Sections) */}
            {selectedRoom && (
              <div>
                {/* Section 1: Room Information */}
                <div className="p-3.5">
                  <button
                    onClick={() => setOpenSecInfo(!openSecInfo)}
                    className="w-full flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#78827D] cursor-pointer"
                  >
                    <span>Room Information</span>
                    {openSecInfo ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                  </button>

                  {openSecInfo && (
                    <div className="mt-3 space-y-2.5">
                      {selectedRoom.dimensionDiscrepancy && (
                        <div className="p-2 rounded-md bg-[#D69B45]/10 border border-[#D69B45]/30 text-[11px] text-[#8B5E1A]">
                          {selectedRoom.dimensionDiscrepancy}
                        </div>
                      )}

                      {selectedRoom.multipleLabelsWarning && selectedRoom.zones && selectedRoom.zones.length > 1 && (
                        <div className="p-2 rounded-md bg-[#3978D5]/8 border border-[#3978D5]/25 text-[11px] text-[#202A2A]">
                          <div className="font-medium text-[#3978D5] mb-1">
                            Open-Plan Multi-Zone Space ({selectedRoom.zones.length} labels)
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {selectedRoom.zones.map((z) => (
                              <span
                                key={z.id}
                                className="px-1.5 py-0.5 rounded bg-white border border-[#E3E5E0] text-[10px]"
                              >
                                {z.name} ({Math.round(z.confidence * 100)}%)
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="p-2 rounded-md bg-[#F4F3EE] border border-[#E3E5E0] text-[10.5px] space-y-1">
                        <div className="flex items-center justify-between text-[#78827D]">
                          <span>Geometry / OCR / Match</span>
                          <span className="font-mono-tech text-[#202A2A]">
                            {Math.round(selectedRoom.confidence * 100)}%
                            {selectedRoom.ocrConfidence !== undefined
                              ? ` · ${Math.round(selectedRoom.ocrConfidence * 100)}%`
                              : ' · —'}
                            {selectedRoom.matchingConfidence !== undefined
                              ? ` · ${Math.round(selectedRoom.matchingConfidence * 100)}%`
                              : ' · —'}
                          </span>
                        </div>
                        {selectedRoom.ocrText && (
                          <div className="text-[#78827D] truncate">
                            OCR Text: <span className="text-[#202A2A] font-medium">{selectedRoom.ocrText}</span>
                          </div>
                        )}
                        <div className="flex items-center gap-1.5 pt-1">
                          <button
                            onClick={() =>
                              updateRoom(selectedRoom.id, (r) => ({
                                ...r,
                                verified: true,
                                uncertain: false,
                                source: r.source === 'auto' ? 'edited' : r.source,
                              }))
                            }
                            className="flex-1 py-1 px-2 rounded bg-[#2C9B70]/12 text-[#2C9B70] hover:bg-[#2C9B70]/20 font-medium cursor-pointer"
                          >
                            Verify Name
                          </button>
                          <button
                            onClick={() =>
                              updateRoom(selectedRoom.id, (r) => ({
                                ...r,
                                verified: false,
                                uncertain: true,
                                ocrText: undefined,
                                matchingConfidence: undefined,
                              }))
                            }
                            className="flex-1 py-1 px-2 rounded bg-[#D95C58]/10 text-[#D95C58] hover:bg-[#D95C58]/18 font-medium cursor-pointer"
                          >
                            Incorrect Match
                          </button>
                        </div>
                      </div>

                      {cvDiagnostics?.unmatchedRoomLabels && cvDiagnostics.unmatchedRoomLabels.length > 0 && (
                        <div className="p-2 rounded-md bg-[#F4F3EE] border border-[#E3E5E0] text-[10.5px]">
                          <div className="text-[#78827D] mb-1">Assign Unmatched OCR Label:</div>
                          <div className="flex flex-wrap gap-1">
                            {cvDiagnostics.unmatchedRoomLabels.map((ul, uIdx) => (
                              <button
                                key={`${ul.label}_${uIdx}`}
                                onClick={() =>
                                  updateRoom(selectedRoom.id, (r) => ({
                                    ...r,
                                    name: ul.label,
                                    ocrLabel: ul.rawText,
                                    ocrText: ul.rawText,
                                    ocrConfidence: ul.confidence,
                                    matchingConfidence: 1.0,
                                    verified: true,
                                    uncertain: false,
                                    source: r.source === 'auto' ? 'edited' : r.source,
                                  }))
                                }
                                className="px-1.5 py-0.5 rounded bg-white border border-[#E3E5E0] hover:border-[#3978D5] text-[#202A2A] cursor-pointer"
                              >
                                + {ul.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <div>
                        <label className="block text-[11px] text-[#78827D] mb-1">Room Name</label>
                        <input
                          type="text"
                          value={selectedRoom.name}
                          onChange={(e) =>
                            updateRoom(selectedRoom.id, (r) => ({
                              ...r,
                              name: e.target.value,
                              source: r.source === 'auto' ? 'edited' : r.source,
                            }))
                          }
                          className="w-full px-2.5 py-1.5 text-xs border border-[#E3E5E0] rounded-md bg-[#F4F3EE] focus:bg-white focus:border-[#3978D5] focus:outline-none"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] text-[#78827D] mb-1">Category</label>
                          <select
                            value={selectedRoom.category}
                            onChange={(e) => {
                              const nextCat = e.target.value as RoomCategory;
                              updateRoom(selectedRoom.id, (r) => ({
                                ...r,
                                category: nextCat,
                                spaceType: isOutdoorSiteCategory(nextCat)
                                  ? 'outdoor_site'
                                  : r.spaceType === 'outdoor_site'
                                    ? 'enclosed'
                                    : r.spaceType,
                                source: r.source === 'auto' ? 'edited' : r.source,
                              }));
                            }}
                            className="w-full px-2 py-1.5 text-xs border border-[#E3E5E0] rounded-md bg-[#F4F3EE]"
                          >
                            <optgroup label="Residential">
                              <option value="living">Drawing / Living</option>
                              <option value="dining">Dining</option>
                              <option value="kitchen">Kitchen</option>
                              <option value="bedroom">Bedroom</option>
                              <option value="bathroom">Toilet / Shower</option>
                              <option value="hallway">Foyer / Vestibule</option>
                              <option value="balcony">Balcony / Terrace</option>
                            </optgroup>
                            <optgroup label="Commercial & Circulation">
                              <option value="office">Office / Conference</option>
                              <option value="reception">Reception</option>
                              <option value="cafeteria">Cafeteria / Canteen</option>
                              <option value="lift_lobby">Lift Lobby</option>
                              <option value="corridor">Corridor</option>
                              <option value="lift">Lift / Elevator Shaft</option>
                              <option value="service_room">Service / Server Room</option>
                              <option value="loading_bay">Loading / Unloading Bay</option>
                            </optgroup>
                            <optgroup label="Outdoor & Site">
                              <option value="garden">Garden / Lawn</option>
                              <option value="landscape">Landscape Area</option>
                              <option value="parking_bay">Parking Bay</option>
                              <option value="driveway">Driveway</option>
                              <option value="plaza">Entrance Plaza</option>
                              <option value="walkway">Pedestrian Walkway</option>
                              <option value="road">Road</option>
                              <option value="outdoor_paved">Outdoor Paved</option>
                              <option value="other">Wash / Store / Other</option>
                            </optgroup>
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] text-[#78827D] mb-1">Status</label>
                          <div className="px-2 py-1.5 text-xs rounded-md border border-[#E3E5E0] bg-[#F4F3EE] font-medium flex items-center justify-between gap-1.5">
                            {selectedRoom.uncertain || selectedRoom.dimensionDiscrepancy ? (
                              <>
                                <span className="text-[#D69B45]">Review</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateRoom(selectedRoom.id, (r) => ({
                                      ...r,
                                      uncertain: false,
                                      verified: true,
                                      verificationStatus: 'verified',
                                      dimensionDiscrepancy: undefined,
                                    }))
                                  }
                                  className="px-1.5 py-0.5 text-[10px] rounded bg-[#2C9B70] text-white hover:bg-[#23825D] cursor-pointer"
                                  title="Confirm this space boundary and clear review flag"
                                >
                                  Verify
                                </button>
                              </>
                            ) : selectedRoom.source === 'auto' ? (
                              <span className="text-[#2C9B70]">Verified</span>
                            ) : (
                              <span className="text-[#7C3AED]">Corrected</span>
                            )}
                          </div>
                        </div>
                      </div>
                      {selectedRoom.dimensionDiscrepancy && (
                        <div className="px-2.5 py-1.5 rounded-md bg-amber-50 border border-amber-200 text-[11px] text-amber-800">
                          {selectedRoom.dimensionDiscrepancy}
                        </div>
                      )}

                      {/* Dimension Editing (Requires Confirmation) */}
                      <div className="pt-1">
                        <div className="flex items-center justify-between text-[11px] text-[#78827D] mb-1">
                          <span>
                            {isRectangularPolygon(selectedRoom.polygon)
                              ? 'Dimensions (W × L in m)'
                              : 'Bounding Span (W × L in m)'}
                          </span>
                          <span className="font-mono-tech text-[#202A2A]">
                            {formatArea(selectedRoom.areaSqM, displayUnit)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            step={0.05}
                            value={dimEditW}
                            onChange={(e) => setDimEditW(e.target.value)}
                            className="w-full px-2 py-1 text-xs font-mono-tech border border-[#E3E5E0] rounded-md bg-[#F4F3EE]"
                          />
                          <span className="text-xs text-[#78827D]">×</span>
                          <input
                            type="number"
                            step={0.05}
                            value={dimEditL}
                            onChange={(e) => setDimEditL(e.target.value)}
                            className="w-full px-2 py-1 text-xs font-mono-tech border border-[#E3E5E0] rounded-md bg-[#F4F3EE]"
                          />
                          <button
                            onClick={applyDimensionEdit}
                            className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#202B30] text-white hover:bg-[#2C9B70] transition-colors cursor-pointer shrink-0"
                          >
                            Apply
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Section 2: Geometry */}
                <div className="p-3.5">
                  <button
                    onClick={() => setOpenSecGeo(!openSecGeo)}
                    className="w-full flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#78827D] cursor-pointer"
                  >
                    <span>Geometry</span>
                    {openSecGeo ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                  </button>
                  {openSecGeo && (
                    <div className="mt-2.5 space-y-2 text-xs">
                      <div className="flex justify-between text-[#78827D]">
                        <span>Boundary Points</span>
                        <span className="font-mono-tech text-[#202A2A]">{selectedRoom.polygon.length}</span>
                      </div>
                      <div className="flex justify-between text-[#78827D]">
                        <span>Associated Walls</span>
                        <span className="font-mono-tech text-[#202A2A]">{selectedRoom.wallIds.length}</span>
                      </div>
                      <div className="flex justify-between text-[#78827D]">
                        <span>Adjacent Spaces</span>
                        <span className="font-mono-tech text-[#202A2A]">
                          {selectedRoom.adjacentRoomIds?.length ?? 0}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 pt-1">
                        <button
                          onClick={() => splitRoom(selectedRoom.id, 'x')}
                          className="py-1 text-[11px] rounded border border-[#E3E5E0] hover:bg-[#F4F3EE] cursor-pointer"
                        >
                          Split Vertical
                        </button>
                        <button
                          onClick={() => splitRoom(selectedRoom.id, 'z')}
                          className="py-1 text-[11px] rounded border border-[#E3E5E0] hover:bg-[#F4F3EE] cursor-pointer"
                        >
                          Split Horizontal
                        </button>
                      </div>
                      {floorPlan.rooms.length > 1 && (
                        <div className="flex items-center gap-1 pt-1">
                          <select
                            value={mergeTargetId}
                            onChange={(e) => setMergeTargetId(e.target.value)}
                            className="flex-1 px-2 py-1 text-[11px] border border-[#E3E5E0] rounded bg-[#F4F3EE]"
                          >
                            <option value="">Merge with...</option>
                            {floorPlan.rooms
                              .filter((r) => r.id !== selectedRoom.id)
                              .map((r) => (
                                <option key={r.id} value={r.id}>
                                  {r.name}
                                </option>
                              ))}
                          </select>
                          <button
                            onClick={() => {
                              if (mergeTargetId) {
                                mergeRooms(selectedRoom.id, mergeTargetId);
                                setMergeTargetId('');
                              }
                            }}
                            disabled={!mergeTargetId}
                            className="px-2 py-1 text-[11px] rounded bg-[#202B30] text-white disabled:opacity-40 cursor-pointer"
                          >
                            Merge
                          </button>
                        </div>
                      )}
                      <button
                        onClick={() => deleteRoom(selectedRoom.id)}
                        className="w-full mt-1 flex items-center justify-center gap-1.5 py-1.5 text-xs text-[#D95C58] bg-[#D95C58]/8 hover:bg-[#D95C58]/15 rounded-md border border-[#D95C58]/25 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove Space</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Section 3: Material */}
                <div className="p-3.5">
                  <button
                    onClick={() => setOpenSecMat(!openSecMat)}
                    className="w-full flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#78827D] cursor-pointer"
                  >
                    <span>Assigned Material</span>
                    {openSecMat ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                  </button>
                  {openSecMat && selectedRoomTile && (
                    <div className="mt-2.5 flex items-center gap-2.5 p-2 rounded-lg bg-[#F4F3EE] border border-[#E3E5E0]">
                      <img
                        src={getTileThumbnailDataUrl(selectedRoomTile)}
                        alt={selectedRoomTile.name}
                        className="w-10 h-10 rounded object-cover border border-[#E3E5E0]"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#202A2A] truncate">{selectedRoomTile.name}</div>
                        <div className="text-[10px] text-[#78827D] font-mono-tech">
                          {selectedRoomTile.widthMm}×{selectedRoomTile.heightMm}mm · {selectedRoomTile.finish}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Selected Wall Inspector */}
            {selectedWall && (
              <div className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#78827D]">
                    {selectedCurveGroupWalls.length > 1
                      ? `Curved Wall (${selectedCurveGroupWalls.length} segs)`
                      : selectedWall.isSuspectedHalfWall
                      ? 'Wall (Suspected Half)'
                      : 'Selected Wall'}
                  </span>
                  <span className="text-xs font-mono-tech text-[#202A2A]">
                    {formatLength(selectedCurveTotalLen, displayUnit)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['exterior', 'interior'] as const).map((t) => (
                    <button
                      key={t}
                      onClick={() => {
                        const targetIds = selectedCurveGroupWalls.map((w) => w.id);
                        updateWalls(targetIds, (w) => ({
                          ...w,
                          type: t,
                          thickness: t === 'exterior' ? 0.22 : 0.14,
                          source: 'edited',
                        }));
                      }}
                      className={`py-1.5 text-xs rounded-md border capitalize cursor-pointer ${
                        selectedWall.type === t
                          ? 'bg-[#202B30] text-white border-[#202B30]'
                          : 'bg-[#F4F3EE] text-[#78827D] border-[#E3E5E0]'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-[#78827D]">
                    <span>Wall Height</span>
                    <span className="font-mono-tech text-[#202A2A]">{selectedWall.height.toFixed(2)} m</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        updateWalls(
                          selectedCurveGroupWalls.map((w) => w.id),
                          (w) => ({ ...w, height: floorPlan.ceilingHeight, source: 'edited' })
                        )
                      }
                      className={`py-1 text-xs rounded-md border cursor-pointer ${
                        selectedWall.height >= floorPlan.ceilingHeight * 0.7
                          ? 'bg-[#202B30] text-white border-[#202B30]'
                          : 'bg-[#F4F3EE] text-[#78827D] border-[#E3E5E0]'
                      }`}
                    >
                      Full ({floorPlan.ceilingHeight.toFixed(1)}m)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateWalls(
                          selectedCurveGroupWalls.map((w) => w.id),
                          (w) => ({ ...w, height: 1.1, isRailing: false, source: 'edited' })
                        )
                      }
                      className={`py-1 text-xs rounded-md border cursor-pointer ${
                        !selectedWall.isRailing && selectedWall.height < floorPlan.ceilingHeight * 0.7
                          ? 'bg-[#D69B45] text-white border-[#D69B45]'
                          : 'bg-[#F4F3EE] text-[#78827D] border-[#E3E5E0]'
                      }`}
                    >
                      Half (1.1m)
                    </button>
                  </div>
                  <input
                    type="range"
                    min={0.3}
                    max={Math.max(4, floorPlan.ceilingHeight)}
                    step={0.1}
                    value={selectedWall.height}
                    onChange={(e) => {
                      const nextH = parseFloat(e.target.value);
                      if (!Number.isFinite(nextH)) return;
                      updateWalls(
                        selectedCurveGroupWalls.map((w) => w.id),
                        (w) => ({ ...w, height: nextH, source: 'edited' })
                      );
                    }}
                    className="w-full accent-[#202B30]"
                  />
                </div>
                {selectedCurveGroupWalls.length > 1 ? (
                  <div className="space-y-1.5">
                    <button
                      onClick={() => {
                        deleteWalls(selectedCurveGroupWalls.map((w) => w.id));
                        setSelectedWallId('');
                      }}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 text-xs text-[#D95C58] bg-[#D95C58]/10 hover:bg-[#D95C58]/20 rounded-md border border-[#D95C58]/30 font-medium cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete Whole Curve ({selectedCurveGroupWalls.length})</span>
                    </button>
                    <button
                      onClick={() => {
                        deleteWall(selectedWall.id);
                        setSelectedWallId('');
                      }}
                      className="w-full py-1 text-[11px] text-[#78827D] hover:text-[#D95C58] rounded-md border border-[#E3E5E0] cursor-pointer"
                    >
                      Delete Single Segment Only
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => {
                      deleteWall(selectedWall.id);
                      setSelectedWallId('');
                    }}
                    className="w-full flex items-center justify-center gap-1.5 py-1.5 text-xs text-[#D95C58] bg-[#D95C58]/8 hover:bg-[#D95C58]/15 rounded-md border border-[#D95C58]/25 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Wall</span>
                  </button>
                )}
              </div>
            )}

            {/* Selected Opening Inspector (Reclassify Hinged / Sliding Door / Sliding Window / Open Passage) */}
            {selectedOpening && (
              <div className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#78827D]">
                    Selected Opening
                  </span>
                  <span className="text-xs font-mono-tech text-[#202A2A]">
                    {formatLength(selectedOpening.width, displayUnit)}
                  </span>
                </div>
                <div>
                  <label className="block text-[11px] text-[#78827D] mb-1">Opening Classification</label>
                  <select
                    value={selectedOpening.type}
                    onChange={(e) =>
                      updateOpening(selectedOpening.id, (o) => ({
                        ...o,
                        type: e.target.value as OpeningKind,
                        sillHeight:
                          e.target.value === 'window' || e.target.value === 'sliding_window' ? 0.9 : 0,
                        height:
                          e.target.value === 'window' || e.target.value === 'sliding_window' ? 1.3 : 2.15,
                        panelCount:
                          e.target.value === 'sliding_door' || e.target.value === 'sliding_window' ? 2 : undefined,
                        source: 'edited',
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-[#E3E5E0] rounded-md bg-[#F4F3EE]"
                  >
                    <option value="door">Hinged Door</option>
                    <option value="sliding_door">Sliding Door (Glass)</option>
                    <option value="open_passage">Open Passage / Archway</option>
                    <option value="window">Standard Window</option>
                    <option value="sliding_window">Sliding Window</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#78827D] mb-1">Width (meters)</label>
                  <input
                    type="number"
                    step={0.1}
                    min={0.5}
                    max={6}
                    value={selectedOpening.width}
                    onChange={(e) =>
                      updateOpening(selectedOpening.id, (o) => ({
                        ...o,
                        width: Math.max(0.5, Math.min(6, Number(e.target.value) || 0.95)),
                        source: 'edited',
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono-tech border border-[#E3E5E0] rounded-md bg-[#F4F3EE]"
                  />
                </div>
                <button
                  onClick={() => {
                    deleteOpening(selectedOpening.id);
                    setSelectedOpeningId('');
                  }}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 text-xs text-[#D95C58] bg-[#D95C58]/8 hover:bg-[#D95C58]/15 rounded-md border border-[#D95C58]/25 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Opening</span>
                </button>
              </div>
            )}

            {selectedStair && (
              <div className="p-4 space-y-3 border-t border-[#E3E5E0]">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#78827D]">
                    Selected Staircase
                  </span>
                  <span className="text-xs font-mono-tech text-[#202A2A]">
                    {selectedStair.directionDeg}° · {selectedStair.stepCount} steps
                  </span>
                </div>
                <div>
                  <label className="block text-[11px] text-[#78827D] mb-1">Rotate Staircase</label>
                  <div className="grid grid-cols-3 gap-1.5 mb-2">
                    {[-45, 45, 90].map((delta) => (
                      <button
                        key={delta}
                        type="button"
                        onClick={() =>
                          updateStaircase(selectedStair.id, (st) => ({
                            ...st,
                            directionDeg: ((st.directionDeg + delta) % 360 + 360) % 360,
                            source: 'edited',
                          }))
                        }
                        className="px-2 py-1 text-xs rounded border border-[#E3E5E0] bg-[#F4F3EE] hover:bg-white cursor-pointer font-mono-tech"
                      >
                        {delta > 0 ? `+${delta}°` : `${delta}°`}
                      </button>
                    ))}
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={359}
                    step={15}
                    value={selectedStair.directionDeg}
                    onChange={(e) =>
                      updateStaircase(selectedStair.id, (st) => ({
                        ...st,
                        directionDeg: ((Number(e.target.value) || 0) % 360 + 360) % 360,
                        source: 'edited',
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono-tech border border-[#E3E5E0] rounded-md bg-[#F4F3EE]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-[#78827D] mb-1">Width (m)</label>
                    <input
                      type="number"
                      min={0.6}
                      max={6}
                      step={0.1}
                      value={selectedStair.width}
                      onChange={(e) => {
                        const nextW = Math.max(0.6, Math.min(6, Number(e.target.value) || 1.1));
                        updateStaircase(selectedStair.id, (st) => {
                          const b = computePolygonBounds(st.polygon);
                          const cx = b.minX + b.width / 2;
                          const cz = b.minY + b.length / 2;
                          return {
                            ...st,
                            width: Number(nextW.toFixed(2)),
                            polygon: [
                              [Number((cx - nextW / 2).toFixed(2)), Number((cz - st.length / 2).toFixed(2))],
                              [Number((cx + nextW / 2).toFixed(2)), Number((cz - st.length / 2).toFixed(2))],
                              [Number((cx + nextW / 2).toFixed(2)), Number((cz + st.length / 2).toFixed(2))],
                              [Number((cx - nextW / 2).toFixed(2)), Number((cz + st.length / 2).toFixed(2))],
                            ],
                            source: 'edited',
                          };
                        });
                      }}
                      className="w-full px-2 py-1.5 text-xs font-mono-tech border border-[#E3E5E0] rounded-md bg-[#F4F3EE]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#78827D] mb-1">Length (m)</label>
                    <input
                      type="number"
                      min={1.0}
                      max={15}
                      step={0.2}
                      value={selectedStair.length}
                      onChange={(e) => {
                        const nextL = Math.max(1.0, Math.min(15, Number(e.target.value) || 3.0));
                        updateStaircase(selectedStair.id, (st) => {
                          const b = computePolygonBounds(st.polygon);
                          const cx = b.minX + b.width / 2;
                          const cz = b.minY + b.length / 2;
                          return {
                            ...st,
                            length: Number(nextL.toFixed(2)),
                            treadDepth: Number((nextL / Math.max(4, st.stepCount)).toFixed(3)),
                            polygon: [
                              [Number((cx - st.width / 2).toFixed(2)), Number((cz - nextL / 2).toFixed(2))],
                              [Number((cx + st.width / 2).toFixed(2)), Number((cz - nextL / 2).toFixed(2))],
                              [Number((cx + st.width / 2).toFixed(2)), Number((cz + nextL / 2).toFixed(2))],
                              [Number((cx - st.width / 2).toFixed(2)), Number((cz + nextL / 2).toFixed(2))],
                            ],
                            source: 'edited',
                          };
                        });
                      }}
                      className="w-full px-2 py-1.5 text-xs font-mono-tech border border-[#E3E5E0] rounded-md bg-[#F4F3EE]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-[#78827D] mb-1">Steps</label>
                  <input
                    type="number"
                    min={4}
                    max={30}
                    step={1}
                    value={selectedStair.stepCount}
                    onChange={(e) => {
                      const nextSteps = Math.max(4, Math.min(30, Math.round(Number(e.target.value) || 12)));
                      updateStaircase(selectedStair.id, (st) => ({
                        ...st,
                        stepCount: nextSteps,
                        treadDepth: Number((st.length / nextSteps).toFixed(3)),
                        riserHeight: Number((st.totalRise / nextSteps).toFixed(3)),
                        source: 'edited',
                      }));
                    }}
                    className="w-full px-2.5 py-1.5 text-xs font-mono-tech border border-[#E3E5E0] rounded-md bg-[#F4F3EE]"
                  />
                </div>
                <button
                  onClick={() => {
                    deleteStaircase(selectedStair.id);
                    setSelectedStairId('');
                  }}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 text-xs text-[#D95C58] bg-[#D95C58]/8 hover:bg-[#D95C58]/15 rounded-md border border-[#D95C58]/25 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Staircase</span>
                </button>
              </div>
            )}

            {/* Synchronized Room Navigator */}
            <div className="p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#78827D]">
                  Spaces ({floorPlan.rooms.length})
                </span>
                <button
                  onClick={() => setTool('draw_room')}
                  className="text-[11px] font-medium text-[#3978D5] hover:underline cursor-pointer"
                >
                  + Draw Space
                </button>
              </div>

              <div className="space-y-1.5">
                {floorPlan.rooms.map((room) => {
                  const active = selectedRoomId === room.id;
                  const isEditingName = editingRoomNameId === room.id;
                  const statusDot = room.uncertain
                    ? PALETTE.uncertainAmber
                    : room.source !== 'auto'
                    ? PALETTE.manualPurple
                    : PALETTE.verifiedWall;
                  const commitRename = () => {
                    const trimmed = editingRoomNameDraft.trim();
                    if (trimmed && trimmed !== room.name) {
                      updateRoom(room.id, (r) => ({
                        ...r,
                        name: trimmed,
                        source: r.source === 'auto' ? 'edited' : r.source,
                      }));
                    }
                    setEditingRoomNameId(null);
                  };
                  return (
                    <div
                      key={room.id}
                      onClick={() => focusRoomOnCanvas(room)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !isEditingName) focusRoomOnCanvas(room);
                      }}
                      className={`group w-full text-left px-2.5 py-2 rounded-lg border transition-all cursor-pointer ${
                        active
                          ? 'border-[#3978D5] bg-[#3978D5]/6'
                          : 'border-[#E3E5E0] bg-white hover:bg-[#F4F3EE]/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[#202A2A] flex items-center gap-1.5 min-w-0 flex-1">
                          <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: statusDot }} />
                          {isEditingName ? (
                            <input
                              type="text"
                              autoFocus
                              value={editingRoomNameDraft}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => setEditingRoomNameDraft(e.target.value)}
                              onBlur={commitRename}
                              onKeyDown={(e) => {
                                e.stopPropagation();
                                if (e.key === 'Enter') commitRename();
                                if (e.key === 'Escape') setEditingRoomNameId(null);
                              }}
                              className="w-full px-1.5 py-0.5 text-xs bg-white border border-[#3978D5] rounded text-[#202A2A] focus:outline-none"
                            />
                          ) : (
                            <span
                              className="truncate"
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                setEditingRoomNameId(room.id);
                                setEditingRoomNameDraft(room.name);
                              }}
                              title="Double-click or click pencil to rename"
                            >
                              {room.name}
                            </span>
                          )}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          {isEditingName ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                commitRename();
                              }}
                              className="p-0.5 rounded text-[#2C9B70] hover:bg-[#2C9B70]/10 cursor-pointer"
                              title="Save name"
                            >
                              <Check className="w-3 h-3" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingRoomNameId(room.id);
                                setEditingRoomNameDraft(room.name);
                              }}
                              className="p-0.5 rounded text-[#78827D] opacity-60 group-hover:opacity-100 hover:text-[#202A2A] hover:bg-black/5 cursor-pointer"
                              title="Rename space"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                          )}
                          <span className="text-[11px] font-mono-tech text-[#78827D]">
                            {formatArea(room.areaSqM, displayUnit)}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between mt-1 text-[10px] text-[#78827D]">
                        <span className="capitalize">{room.category}</span>
                        <span>{room.spaceType === 'open' ? 'Open Space' : 'Enclosed'}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* Compact Bottom Geometry Validation Status Bar */}
      <footer className="h-8 shrink-0 border-t border-[#E3E5E0] bg-white px-4 flex items-center justify-between text-[11px] text-[#78827D]">
        <div className="flex items-center gap-4">
          <span>
            Spaces: <strong className="font-mono-tech text-[#202A2A]">{floorPlan.rooms.length}</strong>
          </span>
          <span>
            Verified: <strong className="font-mono-tech text-[#2C9B70]">{verifiedRoomsCount}</strong>
          </span>
          <span>
            Walls: <strong className="font-mono-tech text-[#202A2A]">{floorPlan.walls.length}</strong>
          </span>
          <span>
            Openings: <strong className="font-mono-tech text-[#202A2A]">{floorPlan.openings.length}</strong>
          </span>
        </div>

        <div className="flex items-center gap-3">
          {uncertainRooms.length > 0 && (
            <button
              onClick={() => focusRoomOnCanvas(uncertainRooms[0])}
              className="flex items-center gap-1 text-[#D69B45] hover:underline cursor-pointer"
              title="Click to focus uncertain region"
            >
              <TriangleAlert className="w-3.5 h-3.5" />
              <span>{uncertainRooms.length} uncertain boundary</span>
            </button>
          )}
          {disconnectedWalls.length > 0 && (
            <button
              onClick={() => {
                setSelectedWallId(disconnectedWalls[0].id);
                setSelectedRoomId('');
              }}
              className="flex items-center gap-1 text-[#D95C58] hover:underline cursor-pointer"
              title="Click to inspect disconnected wall"
            >
              <span>{disconnectedWalls.length} disconnected wall</span>
            </button>
          )}
          {topologyIssues.filter((iss) => iss.category !== 'disconnected_wall').length > 0 && (
            <button
              onClick={() => {
                const first = topologyIssues.find((iss) => iss.category !== 'disconnected_wall');
                if (!first) return;
                const r = floorPlan.rooms.find((rm) => rm.id === first.objectId);
                if (r) {
                  focusRoomOnCanvas(r);
                  return;
                }
                const w = floorPlan.walls.find((wl) => wl.id === first.objectId);
                if (w) {
                  setSelectedWallId(w.id);
                  setSelectedRoomId('');
                }
              }}
              className="flex items-center gap-1 text-[#D95C58] hover:underline cursor-pointer"
              title={topologyIssues[0]?.evidence ?? 'Inspect topology issue'}
            >
              <span>
                {topologyIssues.filter((iss) => iss.category !== 'disconnected_wall').length} topology issue
              </span>
            </button>
          )}
          {uncertainRooms.length === 0 && disconnectedWalls.length === 0 && topologyIssues.length === 0 && (
            <span className="text-[#2C9B70]">Geometry validated</span>
          )}
        </div>
      </footer>

      {/* Internal CV Diagnostics Modal */}
      {diagnosticsOpen && cvDiagnostics && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-[#E3E5E0] rounded-xl max-w-5xl w-full max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E3E5E0] flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#202A2A]">
                  Internal CV & Geometry Diagnostics
                </h2>
                <p className="text-xs text-[#78827D]">
                  {cvDiagnostics.metrics.inferredScaleSource} · {cvDiagnostics.normalizedWidth}×
                  {cvDiagnostics.normalizedHeight}px
                </p>
              </div>
              <button
                onClick={() => setDiagnosticsOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[#F4F3EE] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-8 gap-2 px-5 py-3 bg-[#F4F3EE] border-b border-[#E3E5E0] text-xs">
              <div>
                <div className="text-[10px] text-[#78827D]">Raw Fragments</div>
                <div className="font-mono-tech font-medium">{cvDiagnostics.metrics.rawFragmentCount}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#78827D]">Valid Walls</div>
                <div className="font-mono-tech font-medium text-[#2C9B70]">{cvDiagnostics.metrics.mergedWallCount}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#78827D]">Duplicates</div>
                <div className="font-mono-tech font-medium">{cvDiagnostics.metrics.duplicatesRemoved}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#78827D]">Furniture Filtered</div>
                <div className="font-mono-tech font-medium">{cvDiagnostics.metrics.furnitureFragmentsFiltered}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#78827D]">Valid Rooms</div>
                <div className="font-mono-tech font-medium text-[#3978D5]">{cvDiagnostics.metrics.validRoomCount}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#78827D]">Invalid Filtered</div>
                <div className="font-mono-tech font-medium text-[#D95C58]">{cvDiagnostics.metrics.invalidPolygonCount}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#78827D]">Openings</div>
                <div className="font-mono-tech font-medium">{cvDiagnostics.metrics.detectedOpeningCount}</div>
              </div>
              <div>
                <div className="text-[10px] text-[#78827D]">Time</div>
                <div className="font-mono-tech font-medium">{cvDiagnostics.metrics.processingMs} ms</div>
              </div>
            </div>

            <div className="px-5 pt-2 flex gap-2 border-b border-[#E3E5E0]">
              {[
                { id: 'images' as const, label: 'Preprocessing & Thresholding' },
                { id: 'vectors' as const, label: 'Raw vs Merged Wall Network' },
                { id: 'ocr' as const, label: `OCR Tokens (${cvDiagnostics.ocrTokens.length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  onClick={() => setDiagTab(t.id)}
                  className={`px-3 py-2 text-xs font-medium border-b-2 cursor-pointer ${
                    diagTab === t.id ? 'border-[#202B30] text-[#202A2A]' : 'border-transparent text-[#78827D]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-auto p-5">
              {diagTab === 'images' && (
                <div className="grid md:grid-cols-3 gap-4">
                  <div className="border border-[#E3E5E0] rounded-lg p-2">
                    <div className="text-xs font-medium mb-2">1. Normalized Original</div>
                    <img src={cvDiagnostics.originalDataUrl} alt="Original" className="w-full rounded" />
                  </div>
                  <div className="border border-[#E3E5E0] rounded-lg p-2">
                    <div className="text-xs font-medium mb-2">2. Contrast-Stretched Gray</div>
                    <img src={cvDiagnostics.preprocessedDataUrl} alt="Preprocessed" className="w-full rounded" />
                  </div>
                  <div className="border border-[#E3E5E0] rounded-lg p-2">
                    <div className="text-xs font-medium mb-2">3. Structural Wall Mask</div>
                    <img src={cvDiagnostics.thresholdDataUrl} alt="Threshold" className="w-full rounded" />
                  </div>
                </div>
              )}

              {diagTab === 'vectors' && (
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="border border-[#E3E5E0] rounded-lg p-2">
                    <div className="text-xs font-medium mb-2">
                      Raw Wall Fragments ({cvDiagnostics.rawSegments.length})
                    </div>
                    <svg
                      viewBox={`0 0 ${cvDiagnostics.normalizedWidth} ${cvDiagnostics.normalizedHeight}`}
                      className="w-full bg-[#F4F3EE] rounded border border-[#E3E5E0]"
                    >
                      {cvDiagnostics.rawSegments.map((s, i) => (
                        <line key={i} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke="#3978D5" strokeWidth={2} />
                      ))}
                    </svg>
                  </div>
                  <div className="border border-[#E3E5E0] rounded-lg p-2">
                    <div className="text-xs font-medium mb-2">
                      Merged Connected Wall Network ({cvDiagnostics.mergedSegments.length})
                    </div>
                    <svg
                      viewBox={`0 0 ${cvDiagnostics.normalizedWidth} ${cvDiagnostics.normalizedHeight}`}
                      className="w-full bg-[#F4F3EE] rounded border border-[#E3E5E0]"
                    >
                      {cvDiagnostics.mergedSegments.map((s, i) => (
                        <line
                          key={i}
                          x1={s.x1}
                          y1={s.y1}
                          x2={s.x2}
                          y2={s.y2}
                          stroke="#2C9B70"
                          strokeWidth={Math.max(3, s.thickness)}
                        />
                      ))}
                    </svg>
                  </div>
                </div>
              )}

              {diagTab === 'ocr' && (
                <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-2 text-xs">
                  {cvDiagnostics.ocrTokens.map((tok, idx) => (
                    <div key={idx} className="p-2 rounded-md border border-[#E3E5E0] flex items-center justify-between">
                      <span className="font-mono-tech truncate">{tok.text}</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full uppercase bg-[#F4F3EE] text-[#78827D]">
                        {tok.kind}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2D-to-3D Architectural Geometry Preview Modal */}
      {geoPreviewOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-[#E3E5E0] rounded-xl max-w-5xl w-full h-[86vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="px-5 py-3 border-b border-[#E3E5E0] flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#202A2A]">
                  3D Architectural Geometry Preview
                </h2>
                <p className="text-xs text-[#78827D]">
                  Verify room floor polygons, walls, and openings before entering the Tile Studio
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setGeoPreviewOpen(false);
                    setArchitecturalView(false);
                    setCameraMode('dollhouse');
                    setPage('generating');
                  }}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#202B30] text-white text-xs font-medium hover:bg-[#2C3A40] cursor-pointer"
                >
                  <span>Proceed to Tile Studio</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => {
                    setGeoPreviewOpen(false);
                    setArchitecturalView(false);
                  }}
                  className="p-1.5 rounded-md hover:bg-[#F4F3EE] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="px-5 py-2 bg-[#F4F3EE] border-b border-[#E3E5E0] flex flex-wrap items-center justify-between gap-4 text-xs text-[#78827D]">
              <div className="flex flex-wrap gap-5">
                <span>
                  Floor Meshes: <strong className="font-mono-tech text-[#3978D5]">{coverageReport.validFloorMeshes}</strong>
                </span>
                <span>
                  Merged Walls: <strong className="font-mono-tech text-[#2C9B70]">{floorPlan.walls.length}</strong>
                </span>
                <span>
                  Openings: <strong className="font-mono-tech text-[#202A2A]">{floorPlan.openings.length}</strong>
                </span>
                <span>
                  Covered Floor: <strong className="font-mono-tech text-[#202A2A]">{formatArea(coverageReport.totalCoveredAreaSqM, displayUnit)}</strong>
                  {' '}({Math.round(coverageReport.coverageRatio * 100)}% of footprint)
                </span>
              </div>
              <span className={coverageReport.passed ? 'text-[#2C9B70] font-medium' : 'text-[#D69B45] font-medium'}>
                {coverageReport.passed ? '✓ Coverage Validated' : `${coverageReport.warnings.length} warning(s)`}
              </span>
            </div>

            <div className="flex-1 relative">
              <StudioViewport houseGroupRef={previewGroupRef} />
            </div>
          </div>
        </div>
      )}

      <PipelineDebugModal
        open={pipelineDebugOpen}
        onClose={() => setPipelineDebugOpen(false)}
        floorPlan={floorPlan}
        surfaceAssignments={surfaceAssignments}
        cvDiagnostics={cvDiagnostics}
      />
    </div>
  );
};
