import { create } from 'zustand';
import { DEMO_APARTMENT, DEMO_DEFAULT_ASSIGNMENTS } from '../data/demoApartment';
import { getTileById } from '../data/tileCatalog';
import {
  loadTileStudioState,
  saveCatalogueDocuments,
  saveCustomTiles,
  saveTileCollections,
} from '../services/tileStudioStorage';
import {
  isOutdoorSiteCategory,
  type AppPage,
  type CameraMode,
  type CVDiagnostics,
  type FloorPlanModel,
  type OpeningData,
  type RoomData,
  type SavedDesign,
  type StaircaseData,
  type SurfaceAssignment,
  type TileCatalogueDocument,
  type TileCollection,
  type TileLayoutMode,
  type TileProduct,
  type WallData,
} from '../types';
import type { DisplayUnit } from '../utils/units';
import { recomputeRoomMetrics } from '../utils/geometry2d';

const STORAGE_DESIGNS_KEY = 'tilevision_saved_designs_v1';
const STORAGE_ACTIVE_PLAN_KEY = 'tilevision_active_plan_v1';

export interface UploadedPlanFile {
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string; // image data URL for preview & CV
  isPdf: boolean;
  pdfPageCount: number;
  selectedPdfPage: number;
  rawPdfBuffer?: ArrayBuffer;
}

export interface CalibrationSettings {
  ceilingHeight: number;
  floors: number;
  knownWallMeters: number;
  calibrationLinePx: { start: [number, number]; end: [number, number] } | null;
}

function loadSavedDesigns(): SavedDesign[] {
  try {
    const raw = localStorage.getItem(STORAGE_DESIGNS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistActivePlan(plan: FloorPlanModel) {
  try {
    localStorage.setItem(STORAGE_ACTIVE_PLAN_KEY, JSON.stringify(plan));
  } catch {
    // Ignore quota errors
  }
}

function persistSavedDesigns(designs: SavedDesign[]) {
  try {
    localStorage.setItem(STORAGE_DESIGNS_KEY, JSON.stringify(designs));
  } catch {
    // Ignore quota errors in prototype
  }
}

interface AppState {
  currentPage: AppPage;
  uploadedFile: UploadedPlanFile | null;
  calibration: CalibrationSettings;
  floorPlan: FloorPlanModel;
  floorPlanHistoryPast: FloorPlanModel[];
  floorPlanHistoryFuture: FloorPlanModel[];
  cvDiagnostics: CVDiagnostics | null;
  isDemoMode: boolean;

  selectedRoomId: string;
  selectedSurfaceId: string; // e.g. "living_room::floor" or "wall::w_ext_top_left"

  surfaceAssignments: Record<string, SurfaceAssignment>;
  historyPast: Record<string, SurfaceAssignment>[];
  historyFuture: Record<string, SurfaceAssignment>[];

  savedDesigns: SavedDesign[];

  cameraMode: CameraMode;
  cameraTargetRoomId: string | null;
  isTouring: boolean;
  showCeiling: boolean;
  showWalls: boolean;
  showGrid: boolean;
  showFurniture: boolean;
  displayUnit: DisplayUnit;
  cameraFitCounter: number;
  wallFilterMode: 'all' | 'hide_exterior' | 'selected_room';
  architecturalView: boolean;
  hiddenWallIds: string[];

  wastagePercent: number;
  installationCostPerSqFt: number;

  // Navigation
  setPage: (page: AppPage) => void;
  enterDemoMode: () => void;

  // Upload & Calibration
  setUploadedFile: (file: UploadedPlanFile | null) => void;
  updateCalibration: (partial: Partial<CalibrationSettings>) => void;

  // Floor Plan Editing (2D Analysis & Correction)
  setFloorPlan: (plan: FloorPlanModel, isDemo?: boolean) => void;
  setCvDiagnostics: (diag: CVDiagnostics | null) => void;
  updateRoom: (roomId: string, updater: (room: RoomData) => RoomData, recordHistory?: boolean) => void;
  pushFloorPlanHistory: () => void;
  undoFloorPlan: () => void;
  redoFloorPlan: () => void;
  addRoom: (room: RoomData) => void;
  deleteRoom: (roomId: string) => void;
  addWall: (wall: WallData) => void;
  addWalls: (walls: WallData[]) => void;
  updateWall: (wallId: string, updater: (wall: WallData) => WallData) => void;
  updateWalls: (wallIds: string[], updater: (wall: WallData) => WallData) => void;
  deleteWall: (wallId: string) => void;
  deleteWalls: (wallIds: string[]) => void;
  addOpening: (opening: OpeningData) => void;
  updateOpening: (openingId: string, updater: (op: OpeningData) => OpeningData) => void;
  deleteOpening: (openingId: string) => void;
  addStaircase: (stair: StaircaseData) => void;
  updateStaircase: (stairId: string, updater: (st: StaircaseData) => StaircaseData) => void;
  deleteStaircase: (stairId: string) => void;
  mergeRooms: (roomIdA: string, roomIdB: string) => void;
  splitRoom: (roomId: string, axis: 'x' | 'z') => void;

  // Selection & Camera
  selectRoom: (roomId: string, alsoJumpCamera?: boolean) => void;
  selectSurface: (surfaceId: string) => void;
  clearCameraTarget: () => void;
  setCameraMode: (mode: CameraMode) => void;
  setIsTouring: (touring: boolean) => void;
  setShowCeiling: (show: boolean) => void;
  setShowWalls: (show: boolean) => void;
  setShowGrid: (show: boolean) => void;
  setShowFurniture: (show: boolean) => void;
  setDisplayUnit: (unit: DisplayUnit) => void;
  triggerCameraFit: () => void;
  setWallFilterMode: (mode: 'all' | 'hide_exterior' | 'selected_room') => void;
  setArchitecturalView: (enabled: boolean) => void;
  toggleHideWall: (wallId: string) => void;
  resetHiddenWalls: () => void;
  closedDoorIds: string[];
  toggleDoorOpen: (openingId: string) => void;
  openWindowIds: string[];
  toggleWindowOpen: (openingId: string) => void;
  renameProject: (projectName: string, imageName?: string) => void;

  // Tile Material Engine Actions
  applyTileToSelectedSurface: (tileId: string) => void;
  applyTileToAllFloors: (tileId: string) => void;
  updateSelectedSurfaceSettings: (
    partial: Partial<
      Pick<
        SurfaceAssignment,
        | 'layout'
        | 'rotationDeg'
        | 'groutWidthMm'
        | 'groutColor'
        | 'finishOverride'
        | 'tileSpacingMm'
        | 'patternOffsetRatio'
        | 'offsetX'
        | 'offsetY'
      >
    >
  ) => void;
  resetSelectedSurface: () => void;
  undo: () => void;
  redo: () => void;

  // Tile Studio State & Actions
  customTiles: TileProduct[];
  tileCollections: TileCollection[];
  tileCatalogues: TileCatalogueDocument[];
  tileStudioHydrated: boolean;
  hydrateTileStudio: () => Promise<void>;
  addCustomTile: (tile: TileProduct) => void;
  addCustomTilesBulk: (tiles: TileProduct[]) => void;
  updateCustomTile: (tileId: string, updater: (t: TileProduct) => TileProduct) => void;
  deleteCustomTile: (tileId: string) => void;
  createCollection: (col: TileCollection) => void;
  updateCollection: (colId: string, updater: (c: TileCollection) => TileCollection) => void;
  deleteCollection: (colId: string) => void;
  addCatalogueDocument: (doc: TileCatalogueDocument) => void;

  // Design Comparison & Persistence
  saveCurrentDesign: (name: string, imageName?: string) => SavedDesign;
  duplicateDesign: (designId: string) => void;
  renameDesign: (designId: string, name: string, imageName?: string) => void;
  restoreDesign: (designId: string) => void;
  deleteDesign: (designId: string) => void;

  // Pricing Settings
  setWastagePercent: (pct: number) => void;
  setInstallationCostPerSqFt: (cost: number) => void;
}

export const STUDIO_TAB_SNAPSHOT_KEY = 'tilevision_studio_tab_snapshot';

function loadInitialStudioTabSnapshot(): {
  isTab: boolean;
  floorPlan?: FloorPlanModel;
  surfaceAssignments?: Record<string, SurfaceAssignment>;
  selectedRoomId?: string;
  selectedSurfaceId?: string;
  isDemoMode?: boolean;
} {
  if (typeof window === 'undefined') return { isTab: false };
  const params = new URLSearchParams(window.location.search);
  if (params.get('studioTab') !== '1') return { isTab: false };
  try {
    const raw = localStorage.getItem(STUDIO_TAB_SNAPSHOT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.floorPlan?.rooms?.length > 0) {
        return { isTab: true, ...parsed };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { isTab: true };
}

const initialTabSnap = loadInitialStudioTabSnapshot();

export const useAppStore = create<AppState>((set, get) => ({
  currentPage: initialTabSnap.isTab ? 'studio' : 'landing',
  uploadedFile: null,
  calibration: {
    ceilingHeight: 3.0,
    floors: 1,
    knownWallMeters: 5.0,
    calibrationLinePx: null,
  },
  floorPlan: initialTabSnap.floorPlan ?? DEMO_APARTMENT,
  cvDiagnostics: null,
  isDemoMode: initialTabSnap.isDemoMode ?? true,

  selectedRoomId: initialTabSnap.selectedRoomId ?? DEMO_APARTMENT.rooms[0].id,
  selectedSurfaceId:
    initialTabSnap.selectedSurfaceId ?? `${DEMO_APARTMENT.rooms[0].id}::floor`,

  surfaceAssignments: initialTabSnap.surfaceAssignments ?? { ...DEMO_DEFAULT_ASSIGNMENTS },
  historyPast: [],
  historyFuture: [],
  floorPlanHistoryPast: [],
  floorPlanHistoryFuture: [],

  savedDesigns: loadSavedDesigns(),

  cameraMode: 'dollhouse',
  cameraTargetRoomId: null,
  isTouring: false,
  showCeiling: false,
  showWalls: true,
  showGrid: true,
  showFurniture: true,
  displayUnit: 'm',
  cameraFitCounter: 0,
  wallFilterMode: 'all',
  architecturalView: false,
  hiddenWallIds: [],
  closedDoorIds: [],
  openWindowIds: [],

  wastagePercent: 10,
  installationCostPerSqFt: 35,

  customTiles: [],
  tileCollections: [],
  tileCatalogues: [],
  tileStudioHydrated: false,

  setPage: (page) => set({ currentPage: page }),

  enterDemoMode: () => {
    set({
      floorPlan: DEMO_APARTMENT,
      isDemoMode: true,
      selectedRoomId: DEMO_APARTMENT.rooms[0].id,
      selectedSurfaceId: `${DEMO_APARTMENT.rooms[0].id}::floor`,
      surfaceAssignments: { ...DEMO_DEFAULT_ASSIGNMENTS },
      historyPast: [],
      historyFuture: [],
      floorPlanHistoryPast: [],
      floorPlanHistoryFuture: [],
      cameraMode: 'dollhouse',
      showCeiling: false,
      showWalls: true,
      hiddenWallIds: [],
      currentPage: 'studio',
    });
  },

  setUploadedFile: (file) => set({ uploadedFile: file }),

  updateCalibration: (partial) =>
    set((state) => ({
      calibration: { ...state.calibration, ...partial },
    })),

  setCvDiagnostics: (diag) => set({ cvDiagnostics: diag }),

  setFloorPlan: (plan, isDemo = false) => {
    const firstRoom = plan.rooms[0];
    const defaultAssignments: Record<string, SurfaceAssignment> = {};
    plan.rooms.forEach((r, idx) => {
      // Never auto-apply indoor floor tiles to outdoor site spaces (gardens, roads, parking) or lifts
      if (isOutdoorSiteCategory(r.category) || r.category === 'lift') {
        return;
      }
      const tileId =
        idx % 3 === 0
          ? 'calacatta-oro-600x1200'
          : idx % 3 === 1
            ? 'nordic-oak-plank-200x1200'
            : 'architectural-concrete-600x600';
      const tile = getTileById(tileId);
      defaultAssignments[`${r.id}::floor`] = {
        surfaceId: `${r.id}::floor`,
        tileId,
        layout: 'straight',
        rotationDeg: 0,
        groutWidthMm: tile.defaultGroutWidthMm,
        groutColor: tile.defaultGroutColor,
        finishOverride: 'default',
      };
    });

    try {
      localStorage.setItem(STORAGE_ACTIVE_PLAN_KEY, JSON.stringify(plan));
    } catch {
      // ignore
    }

    set({
      floorPlan: plan,
      isDemoMode: isDemo,
      selectedRoomId: firstRoom ? firstRoom.id : '',
      selectedSurfaceId: firstRoom ? `${firstRoom.id}::floor` : '',
      surfaceAssignments: defaultAssignments,
      historyPast: [],
      historyFuture: [],
      floorPlanHistoryPast: [],
      floorPlanHistoryFuture: [],
      hiddenWallIds: [],
    });
  },

  pushFloorPlanHistory: () =>
    set((state) => ({
      floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
      floorPlanHistoryFuture: [],
    })),

  undoFloorPlan: () =>
    set((state) => {
      if (state.floorPlanHistoryPast.length === 0) return state;
      const previous = state.floorPlanHistoryPast[state.floorPlanHistoryPast.length - 1];
      persistActivePlan(previous);
      const hasSelectedRoom = previous.rooms.some((r) => r.id === state.selectedRoomId);
      const nextRoomId = hasSelectedRoom ? state.selectedRoomId : previous.rooms[0]?.id ?? '';
      return {
        floorPlan: previous,
        floorPlanHistoryPast: state.floorPlanHistoryPast.slice(0, -1),
        floorPlanHistoryFuture: [state.floorPlan, ...state.floorPlanHistoryFuture.slice(0, 39)],
        selectedRoomId: nextRoomId,
        selectedSurfaceId: nextRoomId ? `${nextRoomId}::floor` : '',
      };
    }),

  redoFloorPlan: () =>
    set((state) => {
      if (state.floorPlanHistoryFuture.length === 0) return state;
      const next = state.floorPlanHistoryFuture[0];
      persistActivePlan(next);
      const hasSelectedRoom = next.rooms.some((r) => r.id === state.selectedRoomId);
      const nextRoomId = hasSelectedRoom ? state.selectedRoomId : next.rooms[0]?.id ?? '';
      return {
        floorPlan: next,
        floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
        floorPlanHistoryFuture: state.floorPlanHistoryFuture.slice(1),
        selectedRoomId: nextRoomId,
        selectedSurfaceId: nextRoomId ? `${nextRoomId}::floor` : '',
      };
    }),

  updateRoom: (roomId, updater, recordHistory = true) =>
    set((state) => {
      const nextPlan = {
        ...state.floorPlan,
        rooms: state.floorPlan.rooms.map((r) =>
          r.id === roomId ? recomputeRoomMetrics(updater(r)) : r
        ),
      };
      persistActivePlan(nextPlan);
      return {
        floorPlan: nextPlan,
        ...(recordHistory
          ? {
              floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
              floorPlanHistoryFuture: [],
            }
          : {}),
      };
    }),

  addRoom: (room) =>
    set((state) => {
      const computed = recomputeRoomMetrics(room);
      const skipTile = isOutdoorSiteCategory(computed.category) || computed.category === 'lift';
      const tile = getTileById('carrara-bianco-600x600');
      const nextPlan = {
        ...state.floorPlan,
        rooms: [...state.floorPlan.rooms, computed],
      };
      persistActivePlan(nextPlan);
      return {
        floorPlan: nextPlan,
        floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
        floorPlanHistoryFuture: [],
        selectedRoomId: computed.id,
        selectedSurfaceId: `${computed.id}::floor`,
        surfaceAssignments: skipTile
          ? state.surfaceAssignments
          : {
              ...state.surfaceAssignments,
              [`${computed.id}::floor`]: {
                surfaceId: `${computed.id}::floor`,
                tileId: tile.id,
                layout: 'straight',
                rotationDeg: 0,
                groutWidthMm: tile.defaultGroutWidthMm,
                groutColor: tile.defaultGroutColor,
                finishOverride: 'default',
              },
            },
      };
    }),

  deleteRoom: (roomId) =>
    set((state) => {
      const remaining = state.floorPlan.rooms.filter((r) => r.id !== roomId);
      const nextSelected = remaining[0]?.id ?? '';
      const nextPlan = { ...state.floorPlan, rooms: remaining };
      persistActivePlan(nextPlan);
      return {
        floorPlan: nextPlan,
        floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
        floorPlanHistoryFuture: [],
        selectedRoomId:
          state.selectedRoomId === roomId ? nextSelected : state.selectedRoomId,
        selectedSurfaceId:
          state.selectedRoomId === roomId && nextSelected
            ? `${nextSelected}::floor`
            : state.selectedSurfaceId,
      };
    }),

  addWall: (wall) =>
    set((state) => {
      const nextPlan = {
        ...state.floorPlan,
        walls: [...state.floorPlan.walls, wall],
      };
      persistActivePlan(nextPlan);
      return {
        floorPlan: nextPlan,
        floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
        floorPlanHistoryFuture: [],
      };
    }),

  addWalls: (walls) =>
    set((state) => {
      if (walls.length === 0) return state;
      const nextPlan = {
        ...state.floorPlan,
        walls: [...state.floorPlan.walls, ...walls],
      };
      persistActivePlan(nextPlan);
      return {
        floorPlan: nextPlan,
        floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
        floorPlanHistoryFuture: [],
      };
    }),

  updateWall: (wallId, updater) =>
    set((state) => {
      const nextPlan = {
        ...state.floorPlan,
        walls: state.floorPlan.walls.map((w) => (w.id === wallId ? updater(w) : w)),
      };
      persistActivePlan(nextPlan);
      return {
        floorPlan: nextPlan,
        floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
        floorPlanHistoryFuture: [],
      };
    }),

  updateWalls: (wallIds, updater) =>
    set((state) => {
      if (wallIds.length === 0) return state;
      const idSet = new Set(wallIds);
      const nextPlan = {
        ...state.floorPlan,
        walls: state.floorPlan.walls.map((w) => (idSet.has(w.id) ? updater(w) : w)),
      };
      persistActivePlan(nextPlan);
      return {
        floorPlan: nextPlan,
        floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
        floorPlanHistoryFuture: [],
      };
    }),

  deleteWall: (wallId) =>
    set((state) => {
      const nextPlan = {
        ...state.floorPlan,
        walls: state.floorPlan.walls.filter((w) => w.id !== wallId),
        openings: state.floorPlan.openings.filter((o) => o.wallId !== wallId),
      };
      persistActivePlan(nextPlan);
      return {
        floorPlan: nextPlan,
        floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
        floorPlanHistoryFuture: [],
      };
    }),

  deleteWalls: (wallIds) =>
    set((state) => {
      if (wallIds.length === 0) return state;
      const idSet = new Set(wallIds);
      const nextPlan = {
        ...state.floorPlan,
        walls: state.floorPlan.walls.filter((w) => !idSet.has(w.id)),
        openings: state.floorPlan.openings.filter((o) => !idSet.has(o.wallId)),
      };
      persistActivePlan(nextPlan);
      return {
        floorPlan: nextPlan,
        floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
        floorPlanHistoryFuture: [],
      };
    }),

  addOpening: (opening) =>
    set((state) => {
      const nextPlan = {
        ...state.floorPlan,
        openings: [...state.floorPlan.openings, opening],
      };
      persistActivePlan(nextPlan);
      return {
        floorPlan: nextPlan,
        floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
        floorPlanHistoryFuture: [],
      };
    }),

  updateOpening: (openingId, updater) =>
    set((state) => {
      const nextPlan = {
        ...state.floorPlan,
        openings: state.floorPlan.openings.map((o) => (o.id === openingId ? updater(o) : o)),
      };
      persistActivePlan(nextPlan);
      return {
        floorPlan: nextPlan,
        floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
        floorPlanHistoryFuture: [],
      };
    }),

  deleteOpening: (openingId) =>
    set((state) => {
      const nextPlan = {
        ...state.floorPlan,
        openings: state.floorPlan.openings.filter((o) => o.id !== openingId),
      };
      persistActivePlan(nextPlan);
      return {
        floorPlan: nextPlan,
        floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
        floorPlanHistoryFuture: [],
      };
    }),

  addStaircase: (stair) =>
    set((state) => {
      const nextPlan = {
        ...state.floorPlan,
        staircases: [...(state.floorPlan.staircases ?? []), stair],
      };
      persistActivePlan(nextPlan);
      return {
        floorPlan: nextPlan,
        floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
        floorPlanHistoryFuture: [],
      };
    }),

  updateStaircase: (stairId, updater) =>
    set((state) => {
      const nextPlan = {
        ...state.floorPlan,
        staircases: (state.floorPlan.staircases ?? []).map((st) =>
          st.id === stairId ? updater(st) : st
        ),
      };
      persistActivePlan(nextPlan);
      return {
        floorPlan: nextPlan,
        floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
        floorPlanHistoryFuture: [],
      };
    }),

  deleteStaircase: (stairId) =>
    set((state) => {
      const nextPlan = {
        ...state.floorPlan,
        staircases: (state.floorPlan.staircases ?? []).filter((st) => st.id !== stairId),
      };
      persistActivePlan(nextPlan);
      return {
        floorPlan: nextPlan,
        floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
        floorPlanHistoryFuture: [],
      };
    }),

  mergeRooms: (roomIdA, roomIdB) =>
    set((state) => {
      const a = state.floorPlan.rooms.find((r) => r.id === roomIdA);
      const b = state.floorPlan.rooms.find((r) => r.id === roomIdB);
      if (!a || !b || a.id === b.id) return state;
      const pts = [...a.polygon, ...b.polygon];
      const minX = Math.min(...pts.map((p) => p[0]));
      const maxX = Math.max(...pts.map((p) => p[0]));
      const minZ = Math.min(...pts.map((p) => p[1]));
      const maxZ = Math.max(...pts.map((p) => p[1]));
      const merged = recomputeRoomMetrics({
        ...a,
        polygon: [
          [minX, minZ],
          [maxX, minZ],
          [maxX, maxZ],
          [minX, maxZ],
        ],
        wallIds: Array.from(new Set([...a.wallIds, ...b.wallIds])),
        source: 'edited',
        uncertain: false,
      });
      const nextPlan = {
        ...state.floorPlan,
        rooms: state.floorPlan.rooms
          .filter((r) => r.id !== b.id)
          .map((r) => (r.id === a.id ? merged : r)),
      };
      persistActivePlan(nextPlan);
      return {
        floorPlan: nextPlan,
        floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
        floorPlanHistoryFuture: [],
        selectedRoomId: merged.id,
      };
    }),

  splitRoom: (roomId, axis) =>
    set((state) => {
      const r = state.floorPlan.rooms.find((rm) => rm.id === roomId);
      if (!r) return state;
      const minX = Math.min(...r.polygon.map((p) => p[0]));
      const maxX = Math.max(...r.polygon.map((p) => p[0]));
      const minZ = Math.min(...r.polygon.map((p) => p[1]));
      const maxZ = Math.max(...r.polygon.map((p) => p[1]));
      const midX = Number(((minX + maxX) / 2).toFixed(2));
      const midZ = Number(((minZ + maxZ) / 2).toFixed(2));
      const poly1: [number, number][] =
        axis === 'x'
          ? [[minX, minZ], [midX, minZ], [midX, maxZ], [minX, maxZ]]
          : [[minX, minZ], [maxX, minZ], [maxX, midZ], [minX, midZ]];
      const poly2: [number, number][] =
        axis === 'x'
          ? [[midX, minZ], [maxX, minZ], [maxX, maxZ], [midX, maxZ]]
          : [[minX, midZ], [maxX, midZ], [maxX, maxZ], [minX, maxZ]];
      const r1 = recomputeRoomMetrics({ ...r, polygon: poly1, source: 'edited' });
      const r2 = recomputeRoomMetrics({
        ...r,
        id: `${r.id}_split_${Date.now()}`,
        name: `${r.name} (2)`,
        polygon: poly2,
        source: 'manual',
      });
      const nextPlan = {
        ...state.floorPlan,
        rooms: state.floorPlan.rooms.flatMap((rm) => (rm.id === r.id ? [r1, r2] : [rm])),
      };
      persistActivePlan(nextPlan);
      return {
        floorPlan: nextPlan,
        floorPlanHistoryPast: [...state.floorPlanHistoryPast.slice(-39), state.floorPlan],
        floorPlanHistoryFuture: [],
      };
    }),

  selectRoom: (roomId, alsoJumpCamera = false) =>
    set({
      selectedRoomId: roomId,
      selectedSurfaceId: `${roomId}::floor`,
      cameraTargetRoomId: alsoJumpCamera ? roomId : null,
    }),

  selectSurface: (surfaceId) => {
    const state = get();
    if (surfaceId.endsWith('::floor')) {
      const roomId = surfaceId.replace('::floor', '');
      set({ selectedRoomId: roomId, selectedSurfaceId: surfaceId });
    } else {
      set({ selectedSurfaceId: surfaceId });
    }
    void state;
  },

  clearCameraTarget: () => set({ cameraTargetRoomId: null }),

  setCameraMode: (mode) => set({ cameraMode: mode, isTouring: mode === 'walkthrough' ? get().isTouring : false }),
  setIsTouring: (touring) =>
    set({
      isTouring: touring,
      cameraMode: touring ? 'walkthrough' : get().cameraMode,
    }),
  setShowCeiling: (show) => set({ showCeiling: show }),
  setShowWalls: (show) => set({ showWalls: show }),
  setShowGrid: (show) => set({ showGrid: show }),
  setShowFurniture: (show) => set({ showFurniture: show }),
  setDisplayUnit: (unit) => set({ displayUnit: unit }),
  triggerCameraFit: () => set((s) => ({ cameraFitCounter: s.cameraFitCounter + 1 })),
  setWallFilterMode: (mode) => set({ wallFilterMode: mode }),
  setArchitecturalView: (enabled) => set({ architecturalView: enabled }),
  toggleHideWall: (wallId) =>
    set((state) => ({
      hiddenWallIds: state.hiddenWallIds.includes(wallId)
        ? state.hiddenWallIds.filter((id) => id !== wallId)
        : [...state.hiddenWallIds, wallId],
    })),
  resetHiddenWalls: () => set({ hiddenWallIds: [] }),

  applyTileToSelectedSurface: (tileId) => {
    const { selectedSurfaceId, surfaceAssignments, historyPast } = get();
    if (!selectedSurfaceId) return;
    const tile = getTileById(tileId);
    const existing = surfaceAssignments[selectedSurfaceId];
    const nextAssignment: SurfaceAssignment = {
      surfaceId: selectedSurfaceId,
      tileId,
      layout: existing?.layout ?? 'straight',
      rotationDeg: existing?.rotationDeg ?? 0,
      groutWidthMm: tile.defaultGroutWidthMm,
      groutColor: tile.defaultGroutColor,
      finishOverride: 'default',
    };
    set({
      historyPast: [...historyPast.slice(-24), surfaceAssignments],
      historyFuture: [],
      surfaceAssignments: {
        ...surfaceAssignments,
        [selectedSurfaceId]: nextAssignment,
      },
    });
  },

  applyTileToAllFloors: (tileId) => {
    const { floorPlan, surfaceAssignments, historyPast } = get();
    const tile = getTileById(tileId);
    const updated = { ...surfaceAssignments };
    for (const room of floorPlan.rooms) {
      const sid = `${room.id}::floor`;
      const existing = updated[sid];
      updated[sid] = {
        surfaceId: sid,
        tileId,
        layout: existing?.layout ?? 'straight',
        rotationDeg: existing?.rotationDeg ?? 0,
        groutWidthMm: tile.defaultGroutWidthMm,
        groutColor: tile.defaultGroutColor,
        finishOverride: 'default',
      };
    }
    set({
      historyPast: [...historyPast.slice(-24), surfaceAssignments],
      historyFuture: [],
      surfaceAssignments: updated,
    });
  },

  updateSelectedSurfaceSettings: (partial) => {
    const { selectedSurfaceId, surfaceAssignments, historyPast } = get();
    if (!selectedSurfaceId) return;
    const existing = surfaceAssignments[selectedSurfaceId] ?? {
      surfaceId: selectedSurfaceId,
      tileId: 'carrara-bianco-600x600',
      layout: 'straight' as TileLayoutMode,
      rotationDeg: 0,
      groutWidthMm: 2,
      groutColor: '#E4E5E7',
      finishOverride: 'default' as const,
    };
    set({
      historyPast: [...historyPast.slice(-24), surfaceAssignments],
      historyFuture: [],
      surfaceAssignments: {
        ...surfaceAssignments,
        [selectedSurfaceId]: { ...existing, ...partial },
      },
    });
  },

  resetSelectedSurface: () => {
    const { selectedSurfaceId, surfaceAssignments, historyPast, isDemoMode } = get();
    if (!selectedSurfaceId) return;
    const updated = { ...surfaceAssignments };
    if (isDemoMode && DEMO_DEFAULT_ASSIGNMENTS[selectedSurfaceId]) {
      updated[selectedSurfaceId] = { ...DEMO_DEFAULT_ASSIGNMENTS[selectedSurfaceId] };
    } else if (selectedSurfaceId.startsWith('wall::')) {
      delete updated[selectedSurfaceId];
    } else {
      const tile = getTileById('carrara-bianco-600x600');
      updated[selectedSurfaceId] = {
        surfaceId: selectedSurfaceId,
        tileId: tile.id,
        layout: 'straight',
        rotationDeg: 0,
        groutWidthMm: tile.defaultGroutWidthMm,
        groutColor: tile.defaultGroutColor,
        finishOverride: 'default',
      };
    }
    set({
      historyPast: [...historyPast.slice(-24), surfaceAssignments],
      historyFuture: [],
      surfaceAssignments: updated,
    });
  },

  undo: () => {
    const { historyPast, historyFuture, surfaceAssignments } = get();
    if (historyPast.length === 0) return;
    const previous = historyPast[historyPast.length - 1];
    set({
      historyPast: historyPast.slice(0, -1),
      historyFuture: [surfaceAssignments, ...historyFuture],
      surfaceAssignments: previous,
    });
  },

  redo: () => {
    const { historyPast, historyFuture, surfaceAssignments } = get();
    if (historyFuture.length === 0) return;
    const next = historyFuture[0];
    set({
      historyPast: [...historyPast, surfaceAssignments],
      historyFuture: historyFuture.slice(1),
      surfaceAssignments: next,
    });
  },

  toggleDoorOpen: (openingId) =>
    set((state) => ({
      closedDoorIds: state.closedDoorIds.includes(openingId)
        ? state.closedDoorIds.filter((id) => id !== openingId)
        : [...state.closedDoorIds, openingId],
    })),

  toggleWindowOpen: (openingId) =>
    set((state) => ({
      openWindowIds: state.openWindowIds.includes(openingId)
        ? state.openWindowIds.filter((id) => id !== openingId)
        : [...state.openWindowIds, openingId],
    })),

  renameProject: (projectName, imageName) =>
    set((state) => {
      const cleanName = projectName.trim() || state.floorPlan.name;
      const nextPlan = { ...state.floorPlan, name: cleanName };
      persistActivePlan(nextPlan);
      const nextFile =
        state.uploadedFile && imageName !== undefined
          ? { ...state.uploadedFile, name: imageName.trim() || state.uploadedFile.name }
          : state.uploadedFile;
      return { floorPlan: nextPlan, uploadedFile: nextFile };
    }),

  saveCurrentDesign: (name, imageName) => {
    const { surfaceAssignments, savedDesigns, floorPlan, uploadedFile } = get();
    const cleanName = name.trim() || floorPlan.name || `Design ${savedDesigns.length + 1}`;
    const cleanImgName = imageName?.trim() || uploadedFile?.name;
    const updatedPlan = { ...floorPlan, name: cleanName };
    persistActivePlan(updatedPlan);
    const design: SavedDesign = {
      id: `design-${Date.now()}`,
      name: cleanName,
      imageName: cleanImgName,
      createdAt: new Date().toISOString(),
      assignments: JSON.parse(JSON.stringify(surfaceAssignments)),
      floorPlan: JSON.parse(JSON.stringify(updatedPlan)),
    };
    const next = [design, ...savedDesigns];
    persistSavedDesigns(next);
    set({
      savedDesigns: next,
      floorPlan: updatedPlan,
      uploadedFile: uploadedFile && cleanImgName ? { ...uploadedFile, name: cleanImgName } : uploadedFile,
    });
    return design;
  },

  duplicateDesign: (designId) => {
    const { savedDesigns } = get();
    const source = savedDesigns.find((d) => d.id === designId);
    if (!source) return;
    const copy: SavedDesign = {
      id: `design-${Date.now()}`,
      name: `${source.name} (Copy)`,
      imageName: source.imageName,
      createdAt: new Date().toISOString(),
      assignments: JSON.parse(JSON.stringify(source.assignments)),
      floorPlan: source.floorPlan ? JSON.parse(JSON.stringify(source.floorPlan)) : undefined,
    };
    const next = [copy, ...savedDesigns];
    persistSavedDesigns(next);
    set({ savedDesigns: next });
  },

  renameDesign: (designId, name, imageName) => {
    const { savedDesigns } = get();
    const next = savedDesigns.map((d) =>
      d.id === designId
        ? {
            ...d,
            name: name.trim() || d.name,
            imageName: imageName !== undefined ? imageName.trim() || d.imageName : d.imageName,
            floorPlan: d.floorPlan ? { ...d.floorPlan, name: name.trim() || d.floorPlan.name } : undefined,
          }
        : d
    );
    persistSavedDesigns(next);
    set({ savedDesigns: next });
  },

  restoreDesign: (designId) => {
    const { savedDesigns, surfaceAssignments, historyPast, floorPlan } = get();
    const target = savedDesigns.find((d) => d.id === designId);
    if (!target) return;
    const nextPlan = target.floorPlan ? JSON.parse(JSON.stringify(target.floorPlan)) : floorPlan;
    if (target.floorPlan) persistActivePlan(nextPlan);
    const firstRoom = nextPlan.rooms[0];
    set({
      historyPast: [...historyPast.slice(-24), surfaceAssignments],
      historyFuture: [],
      floorPlan: nextPlan,
      selectedRoomId: firstRoom ? firstRoom.id : '',
      selectedSurfaceId: firstRoom ? `${firstRoom.id}::floor` : '',
      surfaceAssignments: JSON.parse(JSON.stringify(target.assignments)),
      currentPage: 'studio',
    });
  },

  deleteDesign: (designId) => {
    const { savedDesigns } = get();
    const next = savedDesigns.filter((d) => d.id !== designId);
    persistSavedDesigns(next);
    set({ savedDesigns: next });
  },

  setWastagePercent: (pct) => set({ wastagePercent: Math.max(0, Math.min(35, pct)) }),
  setInstallationCostPerSqFt: (cost) => set({ installationCostPerSqFt: Math.max(0, cost) }),

  hydrateTileStudio: async () => {
    if (get().tileStudioHydrated) return;
    const { customTiles, collections, catalogues } = await loadTileStudioState();
    set({
      customTiles,
      tileCollections: collections,
      tileCatalogues: catalogues,
      tileStudioHydrated: true,
    });
  },

  addCustomTile: (tile) => {
    const next = [tile, ...get().customTiles];
    set({ customTiles: next });
    void saveCustomTiles(next);
  },

  addCustomTilesBulk: (tiles) => {
    const existingIds = new Set(get().customTiles.map((t) => t.id));
    const uniqueNew = tiles.filter((t) => !existingIds.has(t.id));
    const next = [...uniqueNew, ...get().customTiles];
    set({ customTiles: next });
    void saveCustomTiles(next);
  },

  updateCustomTile: (tileId, updater) => {
    const existing = get().customTiles;
    const hasOverride = existing.some((t) => t.id === tileId);
    const next = hasOverride
      ? existing.map((t) => (t.id === tileId ? updater(t) : t))
      : [updater({ ...getTileById(tileId) }), ...existing];
    set({ customTiles: next });
    void saveCustomTiles(next);
  },

  deleteCustomTile: (tileId) => {
    const next = get().customTiles.filter((t) => t.id !== tileId);
    const nextCols = get().tileCollections.map((c) => ({
      ...c,
      tileIds: c.tileIds.filter((id) => id !== tileId),
    }));
    set({ customTiles: next, tileCollections: nextCols });
    void saveCustomTiles(next);
    void saveTileCollections(nextCols);
  },

  createCollection: (col) => {
    const next = [col, ...get().tileCollections];
    set({ tileCollections: next });
    void saveTileCollections(next);
  },

  updateCollection: (colId, updater) => {
    const next = get().tileCollections.map((c) => (c.id === colId ? updater(c) : c));
    set({ tileCollections: next });
    void saveTileCollections(next);
  },

  deleteCollection: (colId) => {
    const next = get().tileCollections.filter((c) => c.id !== colId);
    set({ tileCollections: next });
    void saveTileCollections(next);
  },

  addCatalogueDocument: (doc) => {
    const next = [doc, ...get().tileCatalogues];
    set({ tileCatalogues: next });
    void saveCatalogueDocuments(next);
  },
}));

if (typeof window !== 'undefined') {
  void useAppStore.getState().hydrateTileStudio();
}
