export type Point2D = [number, number]; // [x, z] in meters

export type ElementSource = 'auto' | 'manual' | 'edited';

export type PlanCategory =
  | 'residential'
  | 'commercial'
  | 'office'
  | 'industrial'
  | 'site_landscape'
  | 'mixed_use';

export type RoomCategory =
  | 'living'
  | 'bedroom'
  | 'kitchen'
  | 'bathroom'
  | 'dining'
  | 'hallway'
  | 'balcony'
  | 'staircase'
  | 'office'
  | 'reception'
  | 'cafeteria'
  | 'lift_lobby'
  | 'corridor'
  | 'service_room'
  | 'loading_bay'
  | 'lift'
  | 'garden'
  | 'landscape'
  | 'parking_bay'
  | 'driveway'
  | 'plaza'
  | 'walkway'
  | 'road'
  | 'outdoor_paved'
  | 'other';

export const OUTDOOR_SITE_CATEGORIES: ReadonlySet<RoomCategory> = new Set<RoomCategory>([
  'garden',
  'landscape',
  'parking_bay',
  'driveway',
  'plaza',
  'walkway',
  'road',
  'outdoor_paved',
]);

export function isOutdoorSiteCategory(category: RoomCategory): boolean {
  return OUTDOOR_SITE_CATEGORIES.has(category);
}

export type SpaceType = 'enclosed' | 'open' | 'outdoor_site' | 'circulation';

export type ArchitecturalComponentType =
  | 'door'
  | 'window'
  | 'column'
  | 'opening'
  | 'balcony_railing'
  | 'curved_boundary'
  | 'bathroom_partition'
  | 'shower_partition'
  | 'exterior_boundary';

export interface ArchitecturalComponent {
  id: string;
  type: ArchitecturalComponentType;
  position: Point2D;
  width: number;
  length: number;
  orientationDeg: number;
  associatedRoomIds: string[];
  confidence: number;
}

export interface RoomZone {
  id: string;
  name: string;
  category: RoomCategory;
  ocrText?: string;
  ocrDimensions?: {
    widthM: number;
    lengthM: number;
    rawText: string;
  };
  position: Point2D;
  confidence: number;
}

export interface RoomData {
  id: string;
  name: string;
  category: RoomCategory;
  spaceType?: SpaceType;
  polygon: Point2D[];
  labelPosition?: Point2D;
  width: number;
  length: number;
  areaSqM: number;
  wallIds: string[];
  adjacentRoomIds?: string[];
  doorIds: string[];
  windowIds: string[];
  confidence: number;
  ocrText?: string;
  ocrConfidence?: number;
  matchingConfidence?: number;
  detectionSource?: ('cubicasa' | 'opencv' | 'ocr' | 'manual')[];
  verified?: boolean;
  verificationStatus?: VerificationStatus;
  zones?: RoomZone[];
  multipleLabelsWarning?: boolean;
  source: ElementSource;
  uncertain?: boolean;
  ocrLabel?: string;
  ocrDimensions?: {
    widthM: number;
    lengthM: number;
    rawText: string;
  };
  dimensionDiscrepancy?: string;
}

export interface WallData {
  id: string;
  start: Point2D;
  end: Point2D;
  thickness: number;
  height: number;
  type: 'exterior' | 'interior';
  source: ElementSource;
  disconnected?: boolean;
  isRailing?: boolean;
  isSuspectedHalfWall?: boolean;
  curved?: boolean;
  curveControl?: Point2D;
  curveGroupId?: string;
}

export type OpeningKind =
  | 'door'
  | 'sliding_door'
  | 'window'
  | 'sliding_window'
  | 'open_passage';

export interface OpeningData {
  id: string;
  type: OpeningKind;
  wallId: string;
  /** Distance in meters from wall.start to the center of the opening */
  offsetMeters: number;
  width: number;
  height: number;
  sillHeight: number;
  panelCount?: number;
  slidingDirection?: 'left' | 'right' | 'center';
  connectedRoomIds?: string[];
  source: ElementSource;
}

export type StairConfiguration = 'straight' | 'l_shaped' | 'u_shaped' | 'dog_leg';

export interface StaircaseData {
  id: string;
  configuration: StairConfiguration;
  polygon: Point2D[];
  labelPosition?: Point2D;
  width: number;
  length: number;
  stepCount: number;
  treadDepth: number;
  riserHeight: number;
  totalRise: number;
  directionDeg: number;
  hasLanding: boolean;
  confidence: number;
  source: ElementSource;
  uncertain?: boolean;
}

export type VerificationStatus = 'verified' | 'review_required' | 'needs_correction';

export interface WallGraphNode {
  id: string;
  position: Point2D;
  connectedWallIds: string[];
  degree: number;
  junctionType?: 'free' | 'L' | 'T' | 'X';
}

export interface WallGraphEdge {
  id: string;
  wallId: string;
  startNodeId: string;
  endNodeId: string;
  lengthMeters: number;
  openingIds: string[];
}

export interface WallGraph {
  nodes: WallGraphNode[];
  edges: WallGraphEdge[];
  junctionStats?: {
    lCount: number;
    tCount: number;
    xCount: number;
    freeCount: number;
  };
}
export interface TopologyEdge {
  id: string;
  fromRoomId: string;
  toRoomId: string;
  viaOpeningId?: string;
  viaStaircaseId?: string;
  kind: 'door' | 'sliding_door' | 'open_passage' | 'staircase';
}

export interface LiftData {
  id: string;
  label: string;
  polygon: Point2D[];
  center: Point2D;
  widthMeters: number;
  lengthMeters: number;
  associatedRoomIds: string[];
  confidence: number;
  source: ElementSource;
}

export interface ColumnData {
  id: string;
  center: Point2D;
  widthMeters: number;
  depthMeters: number;
  shape: 'rectangular' | 'circular';
  confidence: number;
  source: ElementSource;
}

export interface FloorPlanModel {
  id: string;
  name: string;
  ceilingHeight: number;
  floors: number;
  unitSystem: 'meters' | 'feet';
  planCategories?: PlanCategory[];
  rooms: RoomData[];
  walls: WallData[];
  openings: OpeningData[];
  staircases?: StaircaseData[];
  lifts?: LiftData[];
  columns?: ColumnData[];
  topologyEdges?: TopologyEdge[];
  wallGraph?: WallGraph;
  components?: ArchitecturalComponent[];
  deskewAngleDeg?: number;
  /** Scale factor used during 2D analysis (pixels per meter in normalized image space) */
  pixelsPerMeter?: number;
  sourceImageWidth?: number;
  sourceImageHeight?: number;
  originalImageWidth?: number;
  originalImageHeight?: number;
}

export type TileCategory =
  | 'Marble'
  | 'Stone & Travertine'
  | 'Concrete & Industrial'
  | 'Wood-Look'
  | 'Ceramic & Porcelain'
  | 'Terrazzo & Designer';

export type TileFinish = 'Matte' | 'Glossy' | 'Satin' | 'Textured';

export type TilePatternKind =
  | 'white_marble'
  | 'calacatta_gold'
  | 'statuario_vein'
  | 'beige_marble'
  | 'nero_marquina'
  | 'travertine'
  | 'grey_concrete'
  | 'charcoal_concrete'
  | 'dark_granite'
  | 'white_ceramic'
  | 'beige_porcelain'
  | 'sandstone'
  | 'slate'
  | 'terrazzo_light'
  | 'terrazzo_warm'
  | 'wood_oak'
  | 'wood_walnut'
  | 'wood_ash'
  | 'sage_ceramic'
  | 'onyx_ivory'
  | 'basalt_dark'
  | 'limestone';

export interface TileTextureConfig {
  repeatX: number;
  repeatY: number;
  offsetX: number;
  offsetY: number;
  rotationDeg: number;
  roughness: number;
  bumpScale: number;
  seamlessMode: boolean;
  normalMapUrl?: string;
  bumpMapUrl?: string;
  displacementMapUrl?: string;
  pbrMapsGenerated?: boolean;
}

export type TileImportStatus = 'discovered' | 'imported' | 'updated' | 'skipped_duplicate' | 'failed';
export type TileVerificationStatus = 'unverified' | 'verified' | 'needs_review';
export type TileApplication = 'floor' | 'wall' | 'floor_and_wall' | 'outdoor';

export interface TileImageAsset {
  url: string;
  kind: 'surface' | 'lifestyle' | 'product' | 'collection_banner' | 'technical_diagram';
  resolution?: { width: number; height: number };
  aspectRatio?: number;
  isSeamless?: boolean;
}

export interface TileProduct {
  id: string;
  slug?: string;
  name: string;
  sku?: string;
  brandSeries: string;
  manufacturer?: string;
  collectionId?: string;
  category: TileCategory;
  widthMm: number;
  heightMm: number;
  thicknessMm?: number;
  finish: TileFinish;
  materialType: string;
  lookAndFeel?: string;
  surfaceTexture?: string;
  colorFamily?: string;
  application?: TileApplication;
  suitableSpaces?: string[];
  pricePerSqFt: number;
  tilesPerBox: number;
  coveragePerBoxSqM?: number;
  weightKg?: number;
  patternKind: TilePatternKind;
  palette: {
    base: string;
    vein: string;
    secondary: string;
    accent?: string;
  };
  defaultGroutColor: string;
  defaultGroutWidthMm: number;
  description: string;
  originalImageUrl?: string;
  images?: TileImageAsset[];
  textureConfig?: TileTextureConfig;
  sourceUrl?: string;
  lastSyncedAt?: string;
  importStatus?: TileImportStatus;
  verificationStatus?: TileVerificationStatus;
  usableFor3D?: boolean;
  isCustom?: boolean;
  createdAt?: string;
}

export interface CatalogueImportHistoryEntry {
  id: string;
  sourceType: 'json_feed' | 'csv_feed' | 'pdf_catalogue';
  sourceName: string;
  timestamp: string;
  discoveredCount: number;
  importedCount: number;
  updatedCount: number;
  duplicateCount: number;
  rejectedNonTileCount: number;
  failedCount: number;
  status: 'completed' | 'partial' | 'failed';
  notes?: string;
}

export interface CatalogueDataQualityReport {
  generatedAt: string;
  totalCollections: number;
  totalUniqueProducts: number;
  totalVerifiedProducts: number;
  totalImages: number;
  usable3DTextures: number;
  missingImages: number;
  missingDimensions: number;
  missingFinish: number;
  duplicatesDetected: number;
  failedImports: number;
}

export interface TileCollection {
  id: string;
  name: string;
  manufacturer: string;
  description: string;
  tileIds: string[];
  createdAt: string;
}

export interface ExtractedCatalogueTile {
  tempId: string;
  name: string;
  sku: string;
  collectionName: string;
  manufacturer: string;
  category: TileCategory;
  materialType: string;
  widthMm?: number;
  heightMm?: number;
  finish?: TileFinish;
  colorFamily?: string;
  pricePerSqFt?: number;
  pageNumber: number;
  imageDataUrl?: string;
  verified: boolean;
}

export interface TileCatalogueDocument {
  id: string;
  fileName: string;
  pageCount: number;
  uploadedAt: string;
  extractedCount: number;
  publishedCount: number;
}

export type TileLayoutMode =
  | 'straight'
  | 'diagonal'
  | 'brick'
  | 'running_bond'
  | 'herringbone'
  | 'basketweave'
  | 'custom_offset';

export interface SurfaceAssignment {
  surfaceId: string; // `${roomId}::floor` or `wall::${wallId}`
  tileId: string;
  layout: TileLayoutMode;
  rotationDeg: number;
  groutWidthMm: number;
  groutColor: string;
  finishOverride: 'default' | 'Matte' | 'Glossy';
  tileSpacingMm?: number;
  patternOffsetRatio?: number;
  offsetX?: number;
  offsetY?: number;
}

export interface SavedDesign {
  id: string;
  name: string;
  imageName?: string;
  createdAt: string;
  assignments: Record<string, SurfaceAssignment>;
  floorPlan?: FloorPlanModel;
}

export type AppPage =
  | 'landing'
  | 'upload'
  | 'analysis'
  | 'generating'
  | 'studio'
  | 'tile-studio';

export type CameraMode = 'orbit' | 'walkthrough' | 'topdown' | 'dollhouse';

export interface CVDiagnostics {
  normalizedWidth: number;
  normalizedHeight: number;
  originalDataUrl: string;
  preprocessedDataUrl: string;
  thresholdDataUrl: string;
  rawSegments: { x1: number; y1: number; x2: number; y2: number }[];
  mergedSegments: { x1: number; y1: number; x2: number; y2: number; thickness: number }[];
  ocrTokens: {
    text: string;
    bbox: { x0: number; y0: number; x1: number; y1: number };
    confidence?: number;
    kind: 'room' | 'dimension' | 'other';
  }[];
  unmatchedRoomLabels?: {
    label: string;
    rawText: string;
    centerX: number;
    centerY: number;
    confidence: number;
  }[];
  metrics: {
    rawFragmentCount: number;
    mergedWallCount: number;
    duplicatesRemoved: number;
    furnitureFragmentsFiltered: number;
    roomCandidateCount: number;
    validRoomCount: number;
    invalidPolygonCount: number;
    uncertainRegionCount: number;
    detectedOpeningCount: number;
    processingMs: number;
    inferredScaleSource: string;
  };
}
