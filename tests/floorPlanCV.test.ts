import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatCanonicalRoomLabel,
  groupNearbyOcrDetections,
  isCommercialUnitCode,
  isRoomKeyword,
  parseDimensionText,
} from '../src/engine/cv/ocrService.ts';
import { classifyArchitecturalPlan } from '../src/engine/cv/planClassifier.ts';
import { inferCategoryFromLabel, reconstructRoomPolygons } from '../src/engine/cv/roomReconstruction.ts';
import { classifyOpenings } from '../src/engine/cv/slidingDoorDetector.ts';
import { detectStaircases } from '../src/engine/cv/staircaseDetector.ts';
import { buildArchitecturalTopology } from '../src/engine/cv/topologyGraph.ts';
import { detectStructuralColumns, reconstructWallNetwork } from '../src/engine/cv/wallReconstruction.ts';
import { isOutdoorSiteCategory } from '../src/types/index.ts';
import { DEMO_APARTMENT, DEMO_DEFAULT_ASSIGNMENTS } from '../src/data/demoApartment.ts';
import { validateRoomSynchronization } from '../src/engine/geometry/roomSyncValidation.ts';
import { buildRoomFloorGeometry, buildWallGeometry } from '../src/engine/geometry/houseGeometryBuilder.ts';
import { getDisplayRoomName } from '../src/utils/roomNaming.ts';
import { buildWallGraph } from '../src/engine/cv/wallGraph.ts';
import { evaluateRecognitionQuality } from '../src/engine/cv/evaluationMetrics.ts';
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
