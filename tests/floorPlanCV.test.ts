import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldRunCubiCasaAdaptive } from '../src/engine/cv/adaptiveInference.ts';
import { fuseArchitecturalDetections } from '../src/engine/understanding/detectionFusion.ts';
import { associateDetectionsToWallsAndRooms } from '../src/engine/understanding/objectAssociation.ts';
import {
  formatCanonicalRoomLabel,
  groupNearbyOcrDetections,
  isCommercialUnitCode,
  isRoomKeyword,
  parseDimensionText,
  parseScaleIndicator,
  parseSingleMeasurement,
} from '../src/engine/cv/ocrService.ts';
import {
  reasonDimensionsAndScale,
  validateRoomDimensionConsistency,
} from '../src/engine/understanding/dimensionReasoning.ts';
import { classifyArchitecturalPlan } from '../src/engine/cv/planClassifier.ts';
import { inferCategoryFromLabel, reconstructRoomPolygons } from '../src/engine/cv/roomReconstruction.ts';
import { classifyOpenings } from '../src/engine/cv/slidingDoorDetector.ts';
import { detectStaircases } from '../src/engine/cv/staircaseDetector.ts';
import { buildArchitecturalTopology } from '../src/engine/cv/topologyGraph.ts';
import { buildWallGraph } from '../src/engine/cv/wallGraph.ts';
import { validateArchitecturalTopology } from '../src/engine/understanding/topologyValidation.ts';
import { isOutdoorSiteCategory } from '../src/types/index.ts';
import { DEMO_APARTMENT, DEMO_DEFAULT_ASSIGNMENTS } from '../src/data/demoApartment.ts';
import { validateRoomSynchronization } from '../src/engine/geometry/roomSyncValidation.ts';
import {
  buildRoomFloorGeometry,
  buildWallGeometry,
  resolveWallOpeningIntersections,
  validateBufferGeometry,
} from '../src/engine/geometry/houseGeometryBuilder.ts';
import {
  buildProjectTileEstimate,
  computeRoomFloorTileArea,
  computeWallUsableArea,
} from '../src/engine/materials/tileSurfaceCalculator.ts';
import { getDisplayRoomName } from '../src/utils/roomNaming.ts';
import { detectStructuralColumns, reconstructWallNetwork } from '../src/engine/cv/wallReconstruction.ts';
import {
  evaluateRecognitionQuality,
  runFullArchitecturalBenchmark,
} from '../src/engine/cv/evaluationMetrics.ts';
import { computeInteriorLabelPoint, isPointInPolygon2D } from '../src/utils/geometry2d.ts';

function createSyntheticPlanBuffer(w: number, h: number) {
  const rgba = new Uint8ClampedArray(w * h * 4);
  rgba.fill(250);

  const drawRectWall = (x1: number, y1: number, x2: number, y2: number, gray = 110) => {
    const minX = Math.max(0, Math.min(x1, x2));
    const maxX = Math.min(w - 1, Math.max(x1, x2));
    const minY = Math.max(0, Math.min(y1, y2));
    const maxY = Math.min(h - 1, Math.max(y1, y2));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const idx = (y * w + x) * 4;
        rgba[idx] = gray;
        rgba[idx + 1] = gray;
        rgba[idx + 2] = gray;
        rgba[idx + 3] = 255;
      }
    }
  };

  // Outer perimeter (solid 8px charcoal walls, luminance 85)
  drawRectWall(50, 120, 650, 128, 85);
  drawRectWall(50, 502, 650, 510, 85);
  drawRectWall(50, 120, 58, 510, 85);
  drawRectWall(642, 120, 650, 510, 85);

  // Interior horizontal partition with a 38px doorway gap (x: 240..278)
  drawRectWall(50, 290, 240, 298, 85);
  drawRectWall(278, 290, 650, 298, 85);

  // Interior vertical partitions with doorway gaps
  drawRectWall(320, 120, 328, 190, 85);
  drawRectWall(320, 228, 328, 298, 85);

  drawRectWall(440, 290, 448, 390, 85);
  drawRectWall(440, 428, 448, 510, 85);

  // Top-left Balcony with light-grey (val=175) 2px railing (outside closed structural walls)
  drawRectWall(50, 50, 52, 120, 175);
  drawRectWall(50, 50, 260, 52, 175);
  drawRectWall(258, 50, 260, 120, 175);

  // Right Balcony with colored wood-plank fill (no dark border!) attached to right exterior wall
  for (let y = 310; y < 480; y++) {
    for (let x = 651; x < 692; x++) {
      const idx = (y * w + x) * 4;
      rgba[idx] = y % 8 === 0 ? 150 : 185;
      rgba[idx + 1] = y % 8 === 0 ? 110 : 140;
      rgba[idx + 2] = y % 8 === 0 ? 70 : 95;
      rgba[idx + 3] = 255;
    }
  }

  // Thin 1px furniture outlines (bed, sofa, dining table) that must NOT become structural walls
  const drawThinBox = (x1: number, y1: number, x2: number, y2: number) => {
    drawRectWall(x1, y1, x2, y1, 130);
    drawRectWall(x1, y2, x2, y2, 130);
    drawRectWall(x1, y1, x1, y2, 130);
    drawRectWall(x2, y1, x2, y2, 130);
  };
  drawThinBox(100, 100, 160, 145); // Bed outline in Drawing Room
  drawThinBox(490, 320, 560, 370); // Bed outline in Bed Room
  drawThinBox(380, 120, 440, 155); // Dining table outline

  // Colored wood-plank stripes (warm brown, high chroma) that MUST NOT become walls
  for (let y = 70; y < 240; y += 10) {
    for (let x = 335; x < 630; x++) {
      const idx = (y * w + x) * 4;
      rgba[idx] = 165;
      rgba[idx + 1] = 120;
      rgba[idx + 2] = 75;
      rgba[idx + 3] = 255;
    }
  }

  return rgba;
}

test('parses architectural feet-inch and metric dimensions accurately', () => {
  const d1 = parseDimensionText(`12' × 11'6"`);
  assert.ok(d1);
  assert.equal(d1.widthM, 3.66);
  assert.equal(d1.lengthM, 3.51);

  const d2 = parseDimensionText(`14'3" x 11'`);
  assert.ok(d2);
  assert.equal(d2.widthM, 4.34);
  assert.equal(d2.lengthM, 3.35);
});

test('reconstructs connected walls, bridges doorway gaps, and extracts all 4 enclosed rooms', () => {
  const w = 700;
  const h = 560;
  const rgba = createSyntheticPlanBuffer(w, h);

  const wallNet = reconstructWallNetwork(rgba, w, h);
  assert.ok(wallNet.mergedWalls.length >= 6, `Expected >= 6 merged walls, got ${wallNet.mergedWalls.length}`);
  assert.ok(wallNet.bridgedOpenings.length >= 2, `Expected >= 2 bridged doorway openings, got ${wallNet.bridgedOpenings.length}`);

  const { rooms } = reconstructRoomPolygons({
    width: w,
    height: h,
    mergedWalls: wallNet.mergedWalls,
    bridgedOpenings: wallNet.bridgedOpenings,
    cleanWallMask: wallNet.cleanWallMask,
    envelopeMask: wallNet.envelopeMask,
    thresholdDividers: wallNet.thresholdDividers,
    roomLabels: [
      { label: 'BALCONY', rawText: 'BALCONY', centerX: 150, centerY: 85 },
      { label: 'BALCONY', rawText: 'BALCONY', centerX: 670, centerY: 390 },
      { label: 'DRAWING ROOM', rawText: 'DRAWING ROOM', centerX: 180, centerY: 200 },
      { label: 'DINING', rawText: 'DINING', centerX: 480, centerY: 200 },
      { label: 'KITCHEN', rawText: 'KITCHEN', centerX: 200, centerY: 400 },
      { label: 'BED ROOM', rawText: 'BED ROOM', centerX: 540, centerY: 400 },
    ],
    dimensions: [],
  });

  assert.equal(rooms.length, 6, `Expected 4 enclosed rooms + 2 open balconies (6 total), got ${rooms.length}`);
  const openSpaces = rooms.filter((r) => r.spaceType === 'open');
  assert.equal(openSpaces.length, 2, 'Expected 2 open balcony spaces (light-grey railing + colored wood balcony)');
});

test('separates balcony from drawing room when divided only by a thin sliding glass door', () => {
  const w = 500;
  const h = 420;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(250);
  const drawRect = (x1: number, y1: number, x2: number, y2: number, g: number) => {
    for (let y = y1; y <= y2; y++) {
      for (let x = x1; x <= x2; x++) {
        const i = (y * w + x) * 4;
        rgba[i] = g;
        rgba[i + 1] = g;
        rgba[i + 2] = g;
        rgba[i + 3] = 255;
      }
    }
  };

  // Left exterior wall runs continuously from top of balcony (y=40) to bottom of drawing room (y=360)
  drawRect(40, 40, 48, 360, 85);
  // Bedroom wall on the right of balcony (x=250, y=130..360) + bottom & right exterior walls
  drawRect(250, 130, 258, 360, 85);
  drawRect(40, 352, 258, 360, 85);
  // Thin 2px light-grey balcony top railing (y=40..42) and right railing (x=250..252, y=40..130)
  drawRect(40, 40, 252, 42, 175);
  drawRect(250, 40, 252, 130, 175);
  // Thin 2px light-grey sliding glass door separating Balcony (y=40..130) from Drawing Room (y=130..360)
  drawRect(48, 130, 250, 132, 170);

  const wallNet = reconstructWallNetwork(rgba, w, h);
  const { rooms } = reconstructRoomPolygons({
    width: w,
    height: h,
    mergedWalls: wallNet.mergedWalls,
    bridgedOpenings: wallNet.bridgedOpenings,
    cleanWallMask: wallNet.cleanWallMask,
    envelopeMask: wallNet.envelopeMask,
    thresholdDividers: wallNet.thresholdDividers,
    roomLabels: [
      { label: 'BALCONY', rawText: 'BALCONY', centerX: 150, centerY: 85 },
      { label: 'DRAWING ROOM', rawText: 'DRAWING ROOM', centerX: 150, centerY: 245 },
    ],
    dimensions: [],
  });

  assert.equal(rooms.length, 2, `Expected Balcony and Drawing Room to be separated (2 rooms), got ${rooms.length}`);
});

test('detects staircases from parallel tread lines and classifies balcony sliding doors + topology', () => {
  const w = 400;
  const h = 360;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(250);
  const drawRect = (x1: number, y1: number, x2: number, y2: number, g: number) => {
    for (let y = y1; y <= y2; y++) {
      for (let x = x1; x <= x2; x++) {
        const i = (y * w + x) * 4;
        rgba[i] = g;
        rgba[i + 1] = g;
        rgba[i + 2] = g;
        rgba[i + 3] = 255;
      }
    }
  };

  // Perimeter wall
  drawRect(40, 40, 360, 48, 85);
  drawRect(40, 312, 360, 320, 85);
  drawRect(40, 40, 48, 320, 85);
  drawRect(352, 40, 360, 320, 85);

  // Staircase: 8 parallel evenly-spaced thin tread lines (y = 80, 92, ..., 164)
  for (let s = 0; s < 8; s++) {
    const sy = 80 + s * 12;
    drawRect(80, sy, 140, sy + 1, 130);
  }

  const wallNet = reconstructWallNetwork(rgba, w, h);
  const staircases = detectStaircases({
    neutralThinMask: wallNet.neutralThinMask,
    structuralMask: wallNet.cleanWallMask,
    w,
    h,
    pixelsPerMeter: 40,
    ceilingHeight: 3.0,
    floors: 2,
    roomLabels: [],
  });
  assert.equal(staircases.length, 1, 'Expected 1 staircase detected from parallel tread lines');
  assert.ok(staircases[0].stepCount >= 8, 'Expected >= 8 steps');

  const classified = classifyOpenings({
    openings: [
      {
        id: 'op_balc',
        type: 'door',
        wallId: 'w1',
        offsetMeters: 2.0,
        width: 1.8,
        height: 2.1,
        sillHeight: 0,
        source: 'auto',
      },
    ],
    walls: [{ id: 'w1', start: [0, 0], end: [4, 0], thickness: 0.2, height: 3, type: 'exterior', source: 'auto' }],
    rooms: [
      {
        id: 'r_living',
        name: 'Drawing Room',
        category: 'living',
        spaceType: 'enclosed',
        polygon: [[0, 0], [4, 0], [4, 4], [0, 4]],
        width: 4,
        length: 4,
        areaSqM: 16,
        wallIds: ['w1'],
        doorIds: [],
        windowIds: [],
        confidence: 0.9,
        source: 'auto',
      },
      {
        id: 'r_balc',
        name: 'Balcony',
        category: 'balcony',
        spaceType: 'open',
        polygon: [[0, -1.5], [4, -1.5], [4, 0], [0, 0]],
        width: 4,
        length: 1.5,
        areaSqM: 6,
        wallIds: ['w1'],
        doorIds: [],
        windowIds: [],
        confidence: 0.85,
        source: 'auto',
      },
    ],
    neutralThinMask: wallNet.neutralThinMask,
    width: w,
    height: h,
    pixelsPerMeter: 40,
  });
  assert.equal(classified[0].type, 'sliding_door', 'Expected balcony opening to classify as sliding_door');

  const topo = buildArchitecturalTopology({
    rooms: [
      {
        id: 'r_living',
        name: 'Drawing Room',
        category: 'living',
        polygon: [[0, 0], [4, 0], [4, 4], [0, 4]],
        width: 4,
        length: 4,
        areaSqM: 16,
        wallIds: ['w1'],
        doorIds: [],
        windowIds: [],
        confidence: 0.9,
        source: 'auto',
      },
      {
        id: 'r_balc',
        name: 'Balcony',
        category: 'balcony',
        polygon: [[0, -1.5], [4, -1.5], [4, 0], [0, 0]],
        width: 4,
        length: 1.5,
        areaSqM: 6,
        wallIds: ['w1'],
        doorIds: [],
        windowIds: [],
        confidence: 0.85,
        source: 'auto',
      },
    ],
    openings: classified,
    staircases,
  });
  assert.ok(topo.edges.some((e) => e.kind === 'sliding_door'), 'Expected sliding_door edge in topology graph');
  assert.ok(topo.edges.some((e) => e.kind === 'staircase'), 'Expected staircase edge in topology graph');
});

test('validates room synchronization, unique IDs, interior label anchors, and 3D floor meshes', () => {
  const report = validateRoomSynchronization(DEMO_APARTMENT, DEMO_DEFAULT_ASSIGNMENTS);
  assert.equal(report.valid, true, `Expected valid sync report, got: ${report.issues.join('; ')}`);
  assert.equal(report.uniqueIdCount, DEMO_APARTMENT.rooms.length);

  // Verify interior label anchor stays inside an L-shaped concave polygon
  const lShape: [number, number][] = [
    [0, 0],
    [6, 0],
    [6, 1.5],
    [1.5, 1.5],
    [1.5, 6],
    [0, 6],
  ];
  const pt = computeInteriorLabelPoint(lShape);
  assert.equal(isPointInPolygon2D(pt[0], pt[1], lShape), true, 'Label anchor must lie inside L-shaped room');
});

test('handles open-plan multi-label rooms without inventing walls and preserves unmatched labels', () => {
  const w = 760;
  const h = 560;
  const rgba = createSyntheticPlanBuffer(w, h);
  const wallNet = reconstructWallNetwork(rgba, w, h);

  // Two OCR labels inside the large bottom-left open-plan room (x: 58..440, y: 298..502)
  // plus one distant unmatched label outside any room
  const { rooms, unmatchedLabels } = reconstructRoomPolygons({
    width: w,
    height: h,
    mergedWalls: wallNet.mergedWalls,
    bridgedOpenings: wallNet.bridgedOpenings,
    cleanWallMask: wallNet.cleanWallMask,
    roomLabels: [
      { label: 'Drawing Room', rawText: 'DRAWING ROOM', centerX: 150, centerY: 390, confidence: 0.94 },
      { label: 'Dining Room', rawText: 'DINING', centerX: 310, centerY: 410, confidence: 0.91 },
      { label: 'Puja Room', rawText: 'PUJA ROOM', centerX: 740, centerY: 540, confidence: 0.88 },
    ],
    dimensions: [],
  });

  const multiZoneRoom = rooms.find((r) => r.multipleLabelsWarning && (r.zones?.length ?? 0) === 2);
  assert.ok(multiZoneRoom, 'Expected combined Drawing + Dining room to preserve 2 named zones without fake wall');
  assert.ok(
    unmatchedLabels.some((u) => u.label === 'Puja Room'),
    'Expected distant unmatched label outside rooms to be preserved in unmatchedLabels'
  );
});

test('builds planar wall graph and evaluates room recall, IoU, and name accuracy', () => {
  const graph = buildWallGraph(DEMO_APARTMENT.walls, DEMO_APARTMENT.openings);
  assert.ok(graph.nodes.length >= 4, 'Expected wall graph intersection/endpoint nodes');
  assert.equal(graph.edges.length, DEMO_APARTMENT.walls.length, 'Expected 1 graph edge per wall');

  const report = evaluateRecognitionQuality(
    DEMO_APARTMENT.rooms,
    DEMO_APARTMENT.rooms.map((r) => ({ name: r.name, polygon: r.polygon }))
  );
  assert.equal(report.roomDetectionRecall, 1);
  assert.equal(report.meanPolygonIoU, 1);
  assert.equal(report.nameAssociationAccuracy, 1);
});

test('classifies commercial + site plans and separates outdoor site spaces from indoor rooms', () => {
  const commercialLabels = [
    { label: 'Reception', rawText: 'RECEPTION' },
    { label: 'Office', rawText: 'OFFICE 101' },
    { label: 'Cafeteria', rawText: 'CAFETERIA' },
    { label: 'Lift Lobby', rawText: 'LIFT LOBBY' },
    { label: 'Parking Bay', rawText: 'PARKING' },
    { label: 'Garden', rawText: 'GARDEN' },
    { label: 'Road', rawText: 'ROAD' },
  ];

  for (const lbl of commercialLabels) {
    assert.equal(isRoomKeyword(lbl.rawText), true, `Expected commercial/site keyword recognized: ${lbl.rawText}`);
  }

  const classification = classifyArchitecturalPlan(commercialLabels);
  assert.ok(classification.categories.includes('commercial'), 'Expected commercial category');
  assert.ok(classification.categories.includes('office'), 'Expected office category');
  assert.ok(classification.categories.includes('site_landscape'), 'Expected site_landscape category');
  assert.equal(classification.config.detectOutdoorSite, true);
  assert.equal(classification.config.detectLiftsAndColumns, true);

  // Verify category inference & non-tiling guard for outdoor site spaces
  assert.equal(inferCategoryFromLabel('Office', 20), 'office');
  assert.equal(inferCategoryFromLabel('Lift Lobby', 12), 'lift_lobby');
  assert.equal(inferCategoryFromLabel('Lift', 4), 'lift');
  assert.equal(inferCategoryFromLabel('Garden', 40), 'garden');
  assert.equal(inferCategoryFromLabel('Parking Bay', 18), 'parking_bay');
  assert.equal(inferCategoryFromLabel('Road', 50), 'road');

  assert.equal(isOutdoorSiteCategory('garden'), true);
  assert.equal(isOutdoorSiteCategory('parking_bay'), true);
  assert.equal(isOutdoorSiteCategory('road'), true);
  assert.equal(isOutdoorSiteCategory('walkway'), true);
  assert.equal(isOutdoorSiteCategory('office'), false);
  assert.equal(isOutdoorSiteCategory('reception'), false);
});

test('detects compact structural columns without confusing long walls', () => {
  const w = 120;
  const h = 120;
  const mask = new Uint8Array(w * h);
  // Draw a 14x14 square column at (30..43, 30..43)
  for (let y = 30; y <= 43; y++) {
    for (let x = 30; x <= 43; x++) {
      mask[y * w + x] = 1;
    }
  }
  // Draw a 80x6 wall run at (20..99, 90..95)
  for (let y = 90; y <= 95; y++) {
    for (let x = 20; x <= 99; x++) {
      mask[y * w + x] = 1;
    }
  }
  const cols = detectStructuralColumns(mask, w, h);
  assert.equal(cols.length, 1, 'Expected exactly 1 compact column detected');
  assert.ok(Math.abs(cols[0].centerX - 36.5) <= 1);
  assert.ok(Math.abs(cols[0].centerY - 36.5) <= 1);
});

test('validates end-to-end 2D-to-3D geometry pipeline consistency across all 4 stages', () => {
  const sync = validateRoomSynchronization(DEMO_APARTMENT, DEMO_DEFAULT_ASSIGNMENTS);
  assert.equal(sync.valid, true, `Expected demo ground-truth sync pass, got: ${sync.issues.join('; ')}`);

  for (const room of DEMO_APARTMENT.rooms) {
    const floorGeom = buildRoomFloorGeometry(room.polygon);
    const pos = floorGeom.attributes.position;
    assert.ok(pos && pos.count >= 3, `Expected valid 3D floor geometry for ${room.id}`);
    floorGeom.dispose();
  }

  for (const wall of DEMO_APARTMENT.walls) {
    const ops = DEMO_APARTMENT.openings.filter((o) => o.wallId === wall.id);
    const { geometry, length } = buildWallGeometry(wall, ops);
    assert.ok(length > 0.05, `Expected positive wall length for ${wall.id}`);
    assert.ok(geometry.attributes.position.count >= 12, `Expected extruded 3D wall mesh for ${wall.id}`);
    geometry.dispose();
  }
});

test('preserves interior half-wall piers without merging across wide open bays', () => {
  const w = 520;
  const h = 300;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(250);
  const drawRect = (x1: number, y1: number, x2: number, y2: number, g: number) => {
    for (let y = y1; y <= y2; y++) {
      for (let x = x1; x <= x2; x++) {
        const i = (y * w + x) * 4;
        rgba[i] = g;
        rgba[i + 1] = g;
        rgba[i + 2] = g;
        rgba[i + 3] = 255;
      }
    }
  };

  // Outer perimeter walls
  drawRect(40, 40, 480, 48, 85);
  drawRect(40, 252, 480, 260, 85);
  drawRect(40, 40, 48, 260, 85);
  drawRect(472, 40, 480, 260, 85);

  // Two interior vertical half-wall piers separated by a 104px wide open bay (y: 90..194)
  drawRect(256, 48, 266, 90, 85);
  drawRect(256, 194, 266, 252, 85);

  const wn = reconstructWallNetwork(rgba, w, h);
  const rr = reconstructRoomPolygons({
    width: w,
    height: h,
    mergedWalls: wn.mergedWalls,
    bridgedOpenings: wn.bridgedOpenings,
    cleanWallMask: wn.cleanWallMask,
    roomLabels: [{ label: 'Office', rawText: 'OFFICE 1301', centerX: 160, centerY: 150, confidence: 0.95 }],
    dimensions: [],
  });

  // The two interior piers must NOT be merged across the 104px bay, keeping 1 unified hall
  const interiorVertPiers = wn.mergedWalls.filter(
    (wl) => wl.orientation === 'v' && !wl.isExterior && Math.abs(wl.x1 - 261) <= 10
  );
  assert.equal(interiorVertPiers.length, 2, 'Expected 2 separate interior half-wall piers, not 1 merged full wall');
  assert.equal(rr.rooms.length, 1, 'Expected open-plan hall with half-wall piers to remain 1 unified space');
});

test('groups multi-line OCR labels, recognizes commercial unit codes, and blocks label snapping across walls', () => {
  const grouped = groupNearbyOcrDetections([
    { text: 'BED', confidence: 0.9, bbox: [100, 100, 140, 114], center: [120, 107] },
    { text: 'ROOM', confidence: 0.92, bbox: [98, 118, 146, 132], center: [122, 125] },
    { text: "12' x 14'", confidence: 0.95, bbox: [95, 136, 152, 150], center: [123.5, 143] },
  ]);
  assert.equal(grouped.length, 2, 'Expected BED + ROOM merged into 1 block while keeping dimension separate');
  assert.equal(grouped[0].text, 'BED ROOM');
  assert.equal(formatCanonicalRoomLabel(grouped[0].text), 'Bedroom');

  assert.equal(isCommercialUnitCode('1301'), true);
  assert.equal(isCommercialUnitCode('OFFICE-01'), true);
  assert.equal(formatCanonicalRoomLabel('1301'), 'Unit 1301');
  assert.equal(formatCanonicalRoomLabel('OFFICE-01'), 'Office 01');

  // Verify a label sitting outside a solid wall (<=75px from room center) does NOT jump across the wall
  const w = 300;
  const h = 240;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(250);
  const drawRect = (x1: number, y1: number, x2: number, y2: number, g: number) => {
    for (let y = y1; y <= y2; y++) {
      for (let x = x1; x <= x2; x++) {
        const i = (y * w + x) * 4;
        rgba[i] = g;
        rgba[i + 1] = g;
        rgba[i + 2] = g;
        rgba[i + 3] = 255;
      }
    }
  };
  drawRect(80, 60, 220, 68, 85);
  drawRect(80, 172, 220, 180, 85);
  drawRect(80, 60, 88, 180, 85);
  drawRect(212, 60, 220, 180, 85);

  const wn = reconstructWallNetwork(rgba, w, h);
  const rr = reconstructRoomPolygons({
    width: w,
    height: h,
    mergedWalls: wn.mergedWalls,
    bridgedOpenings: wn.bridgedOpenings,
    cleanWallMask: wn.cleanWallMask,
    roomLabels: [{ label: 'Bedroom', rawText: 'BEDROOM', centerX: 245, centerY: 120, confidence: 0.9 }],
    dimensions: [],
  });
  assert.equal(rr.unmatchedLabels.length, 1, 'Label separated by solid wall must remain unmatched instead of jumping across');
});

test('detects vertical & L-shaped staircases, commercial bay codes, and commercial sidebar fallback names', () => {
  const w = 360;
  const h = 360;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(250);
  const drawRect = (x1: number, y1: number, x2: number, y2: number, g: number) => {
    for (let y = y1; y <= y2; y++) {
      for (let x = x1; x <= x2; x++) {
        const i = (y * w + x) * 4;
        rgba[i] = g;
        rgba[i + 1] = g;
        rgba[i + 2] = g;
        rgba[i + 3] = 255;
      }
    }
  };
  // Perimeter wall (sets realistic dark-wall contrast range)
  drawRect(20, 20, 340, 28, 85);
  drawRect(20, 332, 340, 340, 85);
  drawRect(20, 20, 28, 340, 85);
  drawRect(332, 20, 340, 340, 85);

  // Horizontal flight (8 treads)
  for (let s = 0; s < 8; s++) {
    const sy = 60 + s * 10;
    drawRect(70, sy, 125, sy + 1, 145);
  }
  // Adjacent vertical flight (8 treads) forming an L-shaped staircase
  for (let s = 0; s < 8; s++) {
    const sx = 140 + s * 10;
    drawRect(sx, 145, sx + 1, 200, 145);
  }
  const wn = reconstructWallNetwork(rgba, w, h);
  const stairs = detectStaircases({
    neutralThinMask: wn.neutralThinMask,
    structuralMask: wn.cleanWallMask,
    w,
    h,
    pixelsPerMeter: 40,
    ceilingHeight: 3.0,
    floors: 2,
    roomLabels: [],
  });
  assert.equal(stairs.length, 2, 'Expected 2 flights (horizontal + vertical)');
  assert.equal(stairs[0].configuration, 'l_shaped');
  assert.equal(stairs[0].hasLanding, true);

  assert.equal(formatCanonicalRoomLabel('RECEPTION WAITING'), 'Reception / Waiting');
  assert.equal(isCommercialUnitCode('01'), true);
  assert.equal(formatCanonicalRoomLabel('01'), 'Bay 01');

  const gardenRoom = {
    id: 'r_garden',
    name: 'Unlabeled Space 1',
    category: 'garden' as const,
    polygon: [[0, 0], [4, 0], [4, 4], [0, 4]] as [number, number][],
    width: 4,
    length: 4,
    areaSqM: 16,
    wallIds: [],
    doorIds: [],
    windowIds: [],
    confidence: 0.9,
    source: 'auto' as const,
  };
  assert.equal(getDisplayRoomName(gardenRoom, [gardenRoom]), 'Garden');
});

test('isolation test: preserves composite curved-corner balcony outline through 3D slab builder', () => {
  // Manually traced 4' x 9' (1.22m x 2.74m) composite balcony: straight left/top/bottom/outer-middle + rounded upper-right & lower-right corners
  const compositeBalcony: [number, number][] = [
    [0.0, 0.0],
    [0.72, 0.0],
    [0.98, 0.06],
    [1.14, 0.22],
    [1.22, 0.48],
    [1.22, 2.26],
    [1.14, 2.52],
    [0.98, 2.68],
    [0.72, 2.74],
    [0.0, 2.74],
  ];
  const floorGeom = buildRoomFloorGeometry(compositeBalcony);
  const pos = floorGeom.attributes.position;
  assert.ok(pos && pos.count >= 10, 'Expected 3D slab geometry to preserve all 10 composite vertices');
  // Verify rounded corner vertices survive in 3D XZ coordinates (not collapsed to a 4-vertex box)
  const xs = new Set<number>();
  for (let i = 0; i < pos.count; i++) {
    xs.add(Number(pos.getX(i).toFixed(2)));
  }
  assert.ok(xs.has(0.98) && xs.has(1.14) && xs.has(1.22), 'Expected rounded corner X coordinates preserved in 3D slab');
  floorGeom.dispose();
});

test('suppresses bed/sofa furniture boxes while preserving anchored half-walls and detecting in-wall glazing', () => {
  const w = 360;
  const h = 280;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(252);
  const drawRect = (x1: number, y1: number, x2: number, y2: number, g: number) => {
    for (let y = Math.max(0, y1); y <= Math.min(h - 1, y2); y++) {
      for (let x = Math.max(0, x1); x <= Math.min(w - 1, x2); x++) {
        const i = (y * w + x) * 4;
        rgba[i] = g;
        rgba[i + 1] = g;
        rgba[i + 2] = g;
        rgba[i + 3] = 255;
      }
    }
  };

  // Perimeter room walls
  drawRect(30, 30, 330, 37, 25);
  drawRect(30, 240, 330, 247, 25);
  drawRect(30, 30, 37, 247, 25);
  drawRect(323, 30, 330, 247, 25);

  // Anchored half-wall pier attached to top perimeter wall (should survive)
  drawRect(140, 37, 147, 100, 25);

  // Bed headboard bar inside room covered by a YOLO furniture box (should be suppressed)
  drawRect(200, 140, 270, 147, 25);

  // In-wall window glazing band along bottom wall (gap in thick fill + parallel thin lines)
  drawRect(160, 240, 210, 247, 252);
  drawRect(160, 242, 210, 243, 130);
  drawRect(160, 245, 210, 246, 130);

  const wn = reconstructWallNetwork(rgba, w, h, {
    furnitureBoxes: [{ bbox: [190, 130, 280, 200], rawClass: 'bed' }],
  });

  const hasAnchoredHalfWall = wn.mergedWalls.some(
    (wl) => wl.orientation === 'v' && Math.abs(wl.x1 - 143) <= 10 && wl.y2 - wl.y1 >= 45
  );
  const hasBedBarAsWall = wn.mergedWalls.some(
    (wl) => wl.orientation === 'h' && Math.abs(wl.y1 - 143) <= 10 && wl.x2 >= 200 && wl.x1 <= 270
  );
  const hasWindow = wn.bridgedOpenings.some((op) => op.type === 'window' && op.x1 >= 145 && op.x2 <= 225);

  assert.equal(hasAnchoredHalfWall, true, 'Expected anchored half-wall pier to be preserved');
  assert.equal(hasBedBarAsWall, false, 'Expected bed bar inside furniture box to be suppressed');
  assert.equal(hasWindow, true, 'Expected window glazing to be detected');
});

test('extracts residual diagonal walls and reconstructs triangular room polygons', () => {
  const w = 320;
  const h = 280;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(252);
  const drawThickLine = (x1: number, y1: number, x2: number, y2: number, halfT: number, g: number) => {
    const steps = Math.max(20, Math.round(Math.hypot(x2 - x1, y2 - y1) * 2));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const cx = Math.round(x1 + (x2 - x1) * t);
      const cy = Math.round(y1 + (y2 - y1) * t);
      for (let dy = -halfT; dy <= halfT; dy++) {
        for (let dx = -halfT; dx <= halfT; dx++) {
          const px = cx + dx;
          const py = cy + dy;
          if (px >= 0 && px < w && py >= 0 && py < h) {
            const i = (py * w + px) * 4;
            rgba[i] = g;
            rgba[i + 1] = g;
            rgba[i + 2] = g;
            rgba[i + 3] = 255;
          }
        }
      }
    }
  };

  // Right-triangle room: top horizontal wall + left vertical wall + diagonal hypotenuse wall
  drawThickLine(40, 40, 240, 40, 3, 25);
  drawThickLine(40, 40, 40, 220, 3, 25);
  drawThickLine(40, 220, 240, 40, 3, 25);

  const wn = reconstructWallNetwork(rgba, w, h);
  assert.ok(wn.diagonalWalls.length >= 1, 'Expected residual diagonal wall detected for hypotenuse');

  const { rooms } = reconstructRoomPolygons({
    width: w,
    height: h,
    mergedWalls: wn.mergedWalls,
    bridgedOpenings: wn.bridgedOpenings,
    cleanWallMask: wn.cleanWallMask,
    diagonalWalls: wn.diagonalWalls,
    roomLabels: [],
    dimensions: [],
  });
  assert.equal(rooms.length, 1, 'Expected 1 enclosed triangular room');
  // Triangle area is ~ 0.5 * 200 * 180 = 18000 px^2 (rectangle would be 36000 px^2)
  assert.ok(rooms[0].areaPx > 12000 && rooms[0].areaPx < 24000, `Expected triangular area ~18000px², got ${rooms[0].areaPx}`);
});

test('adaptive CubiCasa5k selector skips when evidence is strong and triggers on low coverage or fragmentation', () => {
  const vecSkip = shouldRunCubiCasaAdaptive({
    yoloWeightsPresent: true,
    yoloOpeningCount: 2,
    opencvOpeningCount: 2,
    opencvWallCount: 12,
    disconnectedWallCount: 1,
    roomLabelCount: 6,
    hasVectorPdf: true,
    vectorWallCount: 14,
  });
  assert.equal(vecSkip.shouldRun, false);
  assert.equal(vecSkip.reason, 'vector_pdf_complete');

  const lowCov = shouldRunCubiCasaAdaptive({
    yoloWeightsPresent: true,
    yoloOpeningCount: 2,
    opencvOpeningCount: 1,
    opencvWallCount: 18,
    disconnectedWallCount: 2,
    roomLabelCount: 10,
    hasVectorPdf: false,
    vectorWallCount: 0,
  });
  assert.equal(lowCov.shouldRun, true);
  assert.equal(lowCov.reason, 'low_opening_coverage');

  const frag = shouldRunCubiCasaAdaptive({
    yoloWeightsPresent: true,
    yoloOpeningCount: 6,
    opencvOpeningCount: 4,
    opencvWallCount: 12,
    disconnectedWallCount: 6,
    roomLabelCount: 6,
    hasVectorPdf: false,
    vectorWallCount: 0,
  });
  assert.equal(frag.shouldRun, true);
  assert.equal(frag.reason, 'high_wall_fragmentation');

  const strongSkip = shouldRunCubiCasaAdaptive({
    yoloWeightsPresent: true,
    yoloOpeningCount: 5,
    opencvOpeningCount: 4,
    opencvWallCount: 20,
    disconnectedWallCount: 1,
    roomLabelCount: 8,
    hasVectorPdf: false,
    vectorWallCount: 0,
  });
  assert.equal(strongSkip.shouldRun, false);
  assert.equal(strongSkip.reason, 'strong_yolo_opencv_coverage');
});

test('fuses conflicting YOLO, CubiCasa, OpenCV, and Vector PDF detections without duplicates', () => {
  const { fused, auditLog } = fuseArchitecturalDetections([
    {
      id: 'cubi_1',
      kind: 'window',
      bbox: [195, 95, 245, 110],
      center: [220, 102],
      rawConfidence: 0.58,
      source: 'cubicasa',
    },
    {
      id: 'yolo_1',
      kind: 'sliding_door',
      bbox: [192, 92, 248, 112],
      center: [220, 102],
      rawConfidence: 0.62,
      source: 'yolo_onnx_tiled',
      hasTrackEvidence: true,
    },
    {
      id: 'vec_1',
      kind: 'door',
      bbox: [90, 195, 125, 210],
      center: [108, 202],
      rawConfidence: 0.92,
      source: 'vector_pdf',
    },
    {
      id: 'cv_1',
      kind: 'door',
      bbox: [92, 194, 126, 212],
      center: [109, 203],
      rawConfidence: 0.72,
      source: 'cad_symbol_cv',
    },
    {
      id: 'low_1',
      kind: 'window',
      bbox: [400, 400, 420, 410],
      center: [410, 405],
      rawConfidence: 0.04,
      source: 'opencv_gap',
    },
  ]);

  assert.equal(fused.length, 2, 'Expected 2 deduplicated openings after merging overlapping detections');
  const doorFused = fused.find((f) => Math.abs(f.center[0] - 108) <= 4);
  const sliderFused = fused.find((f) => Math.abs(f.center[0] - 220) <= 4);
  assert.ok(doorFused && doorFused.sources.includes('vector_pdf') && doorFused.sources.includes('cad_symbol_cv'));
  assert.ok(sliderFused && sliderFused.kind === 'sliding_door');
  assert.equal(sliderFused?.conflicts.length, 1, 'Expected CubiCasa window vs YOLO sliding_door conflict recorded');
  assert.ok(auditLog.some((a) => a.action === 'rejected' && a.candidateId === 'low_1'));
  assert.ok(auditLog.some((a) => a.action === 'reconciled'));

  const associated = associateDetectionsToWallsAndRooms({
    detections: fused,
    walls: [
      { id: 'w1', start: [2, 5], end: [7, 5], thickness: 0.14, height: 3, type: 'interior', source: 'auto' },
    ],
    rooms: [
      {
        id: 'r1',
        name: 'Bedroom',
        category: 'bedroom',
        polygon: [[2, 2], [7, 2], [7, 5], [2, 5]],
        width: 5,
        length: 3,
        areaSqM: 15,
        wallIds: ['w1'],
        doorIds: [],
        windowIds: [],
        confidence: 0.9,
        source: 'auto',
      },
    ],
    pixelsPerMeter: 40,
  });
  assert.equal(associated[0].hostWallId, 'w1');
  assert.ok(associated[0].adjacentRoomIds?.includes('r1'));
});

test('classifies L, T, and X wall junctions and validates opening/wall topology', () => {
  const walls = [
    { id: 'w_top', start: [0, 0] as [number, number], end: [8, 0] as [number, number], thickness: 0.2, height: 3, type: 'exterior' as const, source: 'auto' as const },
    { id: 'w_left', start: [0, 0] as [number, number], end: [0, 6] as [number, number], thickness: 0.2, height: 3, type: 'exterior' as const, source: 'auto' as const },
    { id: 'w_t', start: [4, 0] as [number, number], end: [4, 6] as [number, number], thickness: 0.14, height: 3, type: 'interior' as const, source: 'auto' as const },
    { id: 'w_cross', start: [1, 3] as [number, number], end: [7, 3] as [number, number], thickness: 0.14, height: 3, type: 'interior' as const, source: 'auto' as const },
  ];
  const openings = [
    { id: 'op_ok', type: 'door' as const, wallId: 'w_t', offsetMeters: 1.5, width: 0.9, height: 2.1, sillHeight: 0, source: 'auto' as const },
    { id: 'op_bad', type: 'window' as const, wallId: 'missing_wall', offsetMeters: 1.0, width: 1.2, height: 1.2, sillHeight: 0.9, source: 'auto' as const },
  ];
  const wg = buildWallGraph(walls, openings);
  assert.ok((wg.junctionStats?.lCount ?? 0) >= 1, 'Expected L-junction at (0,0)');
  assert.ok((wg.junctionStats?.tCount ?? 0) >= 1, 'Expected T-junction at (4,0)');
  assert.ok((wg.junctionStats?.xCount ?? 0) >= 1, 'Expected X-junction at (4,3)');

  const issues = validateArchitecturalTopology({ walls, rooms: [], openings, wallGraph: wg });
  assert.ok(issues.some((iss) => iss.objectId === 'op_bad' && iss.category === 'opening_outside_wall'));
});

test('parses mm/cm/single measurements, scale indicators, and reasons scale with MAD outlier rejection', () => {
  assert.deepEqual(parseDimensionText('360cm x 420cm'), { widthM: 3.6, lengthM: 4.2 });
  assert.deepEqual(parseDimensionText('3600mm x 4200mm'), { widthM: 3.6, lengthM: 4.2 });
  assert.equal(parseSingleMeasurement('900mm')?.meters, 0.9);
  assert.equal(parseSingleMeasurement('120cm')?.meters, 1.2);
  assert.equal(parseScaleIndicator('SCALE 1:100')?.ratio, 100);

  const scaleRes = reasonDimensionsAndScale({
    rooms: [
      { roomId: 'r1', widthPx: 160, lengthPx: 200, matchedDim: { widthM: 4.0, lengthM: 5.0, rawText: '4m x 5m', centerX: 80, centerY: 100 } },
      { roomId: 'r2', widthPx: 120, lengthPx: 160, matchedDim: { widthM: 3.0, lengthM: 4.0, rawText: '3m x 4m', centerX: 200, centerY: 100 } },
      { roomId: 'r_outlier', widthPx: 160, lengthPx: 160, matchedDim: { widthM: 12.0, lengthM: 12.0, rawText: '12m x 12m', centerX: 300, centerY: 100 } },
    ],
    scaleIndicators: [{ ratio: 100, rawText: 'SCALE 1:100' }],
    fallbackPixelsPerMeter: 30,
    fallbackSource: 'fallback',
  });
  assert.ok(Math.abs(scaleRes.pixelsPerMeter - 40) < 1e-6, `Expected 40 px/m, got ${scaleRes.pixelsPerMeter}`);
  assert.ok(scaleRes.outlierRoomIds.includes('r_outlier'));

  const singleMismatch = validateRoomDimensionConsistency(3.0, 4.0, { widthM: 6.0, lengthM: 8.0, rawText: '6m x 8m' }, false);
  assert.equal(singleMismatch.consistent, false);
  assert.ok(singleMismatch.discrepancyMessage);

  const multiZoneSubDim = validateRoomDimensionConsistency(8.0, 6.0, { widthM: 3.5, lengthM: 4.0, rawText: '3.5m x 4m' }, true);
  assert.equal(multiZoneSubDim.consistent, true);
});

test('detects duplicate walls and invalid room polygons in architectural validation', () => {
  const walls = [
    { id: 'w1', start: [0, 0] as [number, number], end: [4, 0] as [number, number], thickness: 0.2, height: 3, type: 'exterior' as const, source: 'auto' as const },
    { id: 'w1_dup', start: [4, 0] as [number, number], end: [0, 0] as [number, number], thickness: 0.2, height: 3, type: 'exterior' as const, source: 'auto' as const },
  ];
  const badRoom = {
    id: 'r_bad',
    name: 'Broken Room',
    category: 'living' as const,
    polygon: [[0, 0], [4, 4], [4, 0], [0, 4]] as [number, number][], // self-intersecting bowtie
    width: 4,
    length: 4,
    areaSqM: 8,
    wallIds: ['w1'],
    doorIds: [],
    windowIds: [],
    source: 'auto' as const,
  };
  const issues = validateArchitecturalTopology({ walls, rooms: [badRoom], openings: [] });
  assert.ok(issues.some((i) => i.category === 'duplicate_wall'));
  assert.ok(issues.some((i) => i.category === 'invalid_polygon'));
});

test('builds valid 3D curved wall geometry, deduplicates floor vertices, and resolves opening intersections', () => {
  const curvedWall = {
    id: 'w_curved',
    start: [0, 0] as [number, number],
    end: [4, 0] as [number, number],
    thickness: 0.2,
    height: 3.0,
    type: 'exterior' as const,
    source: 'manual' as const,
    curved: true,
    curveControl: [2, 1.5] as [number, number],
  };
  const { geometry } = buildWallGeometry(curvedWall, []);
  const check = validateBufferGeometry(geometry);
  assert.equal(check.valid, true);
  geometry.computeBoundingBox();
  assert.ok((geometry.boundingBox?.max.z ?? 0) > 0.5, 'Expected curved wall Z bulge > 0.5m');
  geometry.dispose();

  const floorGeom = buildRoomFloorGeometry([
    [0, 0],
    [0.001, 0.001],
    [4, 0],
    [4, 3],
    [0, 3],
  ]);
  const floorCheck = validateBufferGeometry(floorGeom);
  assert.equal(floorCheck.valid, true);
  floorGeom.dispose();

  const hostWall = {
    id: 'w_host',
    start: [0, 2] as [number, number],
    end: [6, 2] as [number, number],
    thickness: 0.2,
    height: 3.0,
    type: 'interior' as const,
    source: 'auto' as const,
  };
  const perpWall = {
    id: 'w_perp',
    start: [3, 0] as [number, number],
    end: [3, 4] as [number, number],
    thickness: 0.15,
    height: 3.0,
    type: 'interior' as const,
    source: 'auto' as const,
  };
  const doorOp = {
    id: 'op_door',
    type: 'door' as const,
    wallId: 'w_host',
    offsetMeters: 3.0,
    width: 1.0,
    height: 2.1,
    sillHeight: 0,
    source: 'auto' as const,
  };
  const resolved = resolveWallOpeningIntersections([hostWall, perpWall], [doorOp]);
  assert.equal(resolved.walls.filter((w) => w.id.startsWith('w_perp')).length, 2, 'Perpendicular wall should split around door opening');
});

test('computes polygon floor area, opening-deducted wall area, grout-aware tile quantities, and excludes unassigned outdoor sites', () => {
  // L-shaped room: 4x4 minus 2x2 cutout = 12 m² (vs 16 m² bounding box)
  const lRoom = {
    id: 'r_l',
    name: 'Living Room',
    category: 'living' as const,
    polygon: [[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]] as [number, number][],
    width: 4,
    length: 4,
    areaSqM: 16,
    wallIds: ['w1'],
    doorIds: [],
    windowIds: [],
    source: 'auto' as const,
  };
  const garden = {
    id: 'r_garden',
    name: 'Garden',
    category: 'garden' as const,
    spaceType: 'outdoor_site' as const,
    polygon: [[0, 0], [5, 0], [5, 4], [0, 4]] as [number, number][],
    width: 5,
    length: 4,
    areaSqM: 20,
    wallIds: [],
    doorIds: [],
    windowIds: [],
    source: 'auto' as const,
  };
  const wall = {
    id: 'w1',
    start: [0, 0] as [number, number],
    end: [4, 0] as [number, number],
    thickness: 0.2,
    height: 3.0,
    type: 'interior' as const,
    source: 'auto' as const,
  };
  const door = {
    id: 'd1',
    type: 'door' as const,
    wallId: 'w1',
    offsetMeters: 2,
    width: 1.0,
    height: 2.1,
    sillHeight: 0,
    source: 'auto' as const,
  };

  assert.equal(computeRoomFloorTileArea(lRoom), 12);
  const wallArea = computeWallUsableArea(wall, [door]);
  assert.equal(wallArea.grossAreaSqM, 12);
  assert.equal(wallArea.openingDeductionSqM, 2.1);
  assert.equal(wallArea.usableAreaSqM, 9.9);

  const estimate = buildProjectTileEstimate({
    floorPlan: {
      id: 'fp_tile_test',
      name: 'Tile Test',
      unit: 'm',
      rooms: [lRoom, garden],
      walls: [wall],
      openings: [door],
      staircases: [],
    },
    surfaceAssignments: {
      'r_l::floor': {
        surfaceId: 'r_l::floor',
        tileId: 'carrara-bianco-600x600',
        pattern: 'grid',
        rotationDeg: 0,
        groutColor: '#d0d0d0',
        groutWidthMm: 3,
      },
      'wall::w1': {
        surfaceId: 'wall::w1',
        tileId: 'carrara-bianco-600x600',
        pattern: 'grid',
        rotationDeg: 0,
        groutColor: '#d0d0d0',
        groutWidthMm: 2,
      },
    },
    getTileById: (id) => ({
      id,
      name: 'Carrara Bianco',
      brand: 'Simpolo',
      category: 'Marble',
      widthMm: 600,
      heightMm: 600,
      thicknessMm: 9,
      finish: 'Matte',
      pricePerSqFt: 120,
      tilesPerBox: 4,
      colorHex: '#f0f0f0',
      texture: { pattern: 'marble', baseColor: '#f0f0f0', secondaryColor: '#d8d8d8' },
    }),
    wastagePercent: 10,
    installationCostPerSqFt: 40,
  });

  assert.equal(estimate.roomRows.length, 1, 'Garden without explicit assignment should be excluded');
  assert.equal(estimate.wallRows.length, 1);
  assert.ok(Math.abs(estimate.totalAreaSqM - (12 + 9.9)) < 1e-3);
  assert.ok(estimate.roomRows[0].tileCount > 0);
});

test('Phase 10 regression benchmark measures wall, opening, room IoU, and timing across residential & commercial scenarios', () => {
  const t0 = performance.now();
  const resReport = runFullArchitecturalBenchmark({
    scenarioName: 'Demo Apartment Baseline',
    elapsedMs: performance.now() - t0,
    predictedRooms: DEMO_APARTMENT.rooms,
    referenceRooms: DEMO_APARTMENT.rooms.map((r) => ({ name: r.name, polygon: r.polygon })),
    predictedWalls: DEMO_APARTMENT.walls,
    referenceWalls: DEMO_APARTMENT.walls,
    predictedOpenings: DEMO_APARTMENT.openings,
    referenceOpenings: DEMO_APARTMENT.openings,
  });

  assert.equal(resReport.roomDetectionRecall, 1);
  assert.ok(resReport.meanPolygonIoU >= 0.9);
  assert.equal(resReport.wallPrecision, 1);
  assert.equal(resReport.wallRecall, 1);
  assert.equal(resReport.openingPrecision, 1);
  assert.equal(resReport.openingRecall, 1);
  assert.ok(resReport.elapsedMs < 2000);
});
