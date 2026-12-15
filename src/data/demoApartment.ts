import type { FloorPlanModel, SurfaceAssignment } from '../types';

/**
 * Sample 11m x 9m architectural apartment with 6 distinct rooms:
 * - Living Room (0..6.0, 0..5.0) -> 30.0 m²
 * - Dining Area (0..4.0, 5.0..9.0) -> 16.0 m²
 * - Kitchen (4.0..6.0, 5.0..9.0) -> 8.0 m² (openings to dining)
 * - Master Bedroom (6.0..11.0, 0..4.8) -> 24.0 m²
 * - Bedroom 2 (6.0..11.0, 4.8..9.0) -> 21.0 m²  (with En-Suite Bath carved or adjacent)
 * Wait: let's carve Bathroom cleanly:
 * - Master Bedroom (6.0..11.0, 0..4.2) -> 21.0 m²
 * - Bathroom (6.0..8.6, 4.2..6.6) -> 6.24 m²
 * - Hallway (6.0..8.6, 6.6..9.0) or let's make:
 *   - Living Room: (0,0) -> (5.6, 5.0) = 28.0 m²
 *   - Dining Area: (0,5.0) -> (3.6, 9.0) = 14.4 m²
 *   - Kitchen: (3.6,5.0) -> (6.2, 9.0) = 10.4 m²
 *   - Bedroom 1: (5.6,0) -> (10.6, 4.4) = 22.0 m²
 *   - Bathroom: (5.6,4.4) -> (8.2, 6.8) = 6.24 m² (wait: 5.6..6.2 is 0.6m, let's align cleanly!)
 *
 * Clean rectilinear grid:
 * X lines: 0, 3.6, 6.0, 10.8
 * Z lines: 0, 4.6, 6.8, 9.0
 * - Living Room: x [0, 6.0], z [0, 4.6] = 6.0 x 4.6 = 27.6 m²
 * - Dining Area: x [0, 3.6], z [4.6, 9.0] = 3.6 x 4.4 = 15.84 m²
 * - Kitchen: x [3.6, 6.0], z [4.6, 9.0] = 2.4 x 4.4 = 10.56 m²
 * - Master Bedroom: x [6.0, 10.8], z [0, 4.6] = 4.8 x 4.6 = 22.08 m²
 * - Bathroom: x [6.0, 8.4], z [4.6, 6.8] = 2.4 x 2.2 = 5.28 m²
 * - Bedroom 2: x [8.4, 10.8] U [6.0, 10.8] -> better:
 *   Let's make Bedroom 2: x [6.0, 10.8], z [4.6, 9.0] with Bathroom at x [6.0, 8.2], z [4.6, 6.8]?
 *   No, simple non-overlapping rectangles are cleanest for polygon triangulation & wall sharing:
 *   Let's use:
 *   - Living Room: [0, 0] to [6.0, 4.8] (6.0m x 4.8m = 28.8 m²)
 *   - Dining Area: [0, 4.8] to [3.4, 9.0] (3.4m x 4.2m = 14.28 m²)
 *   - Kitchen: [3.4, 4.8] to [6.0, 9.0] (2.6m x 4.2m = 10.92 m²)
 *   - Bedroom 1: [6.0, 0] to [10.8, 4.4] (4.8m x 4.4m = 21.12 m²)
 *   - Bathroom: [6.0, 4.4] to [8.2, 6.6] (2.2m x 2.2m = 4.84 m²)
 *   - Bedroom 2: [6.0, 6.6] to [10.8, 9.0] + [8.2, 4.4] to [10.8, 6.6] (L-shaped! Great test of polygon floor triangulation!)
 *     Actually, an L-shaped Bedroom 2 is an awesome demonstration of irregular polygon floor mapping!
 */
export const DEMO_APARTMENT: FloorPlanModel = {
  id: 'demo-atelier-residence',
  name: 'Atelier Residence (Sample 2BHK)',
  ceilingHeight: 3.0,
  floors: 1,
  unitSystem: 'meters',
  rooms: [
    {
      id: 'living_room',
      name: 'Living Room',
      category: 'living',
      polygon: [
        [0, 0],
        [6.0, 0],
        [6.0, 4.8],
        [0, 4.8],
      ],
      width: 6.0,
      length: 4.8,
      areaSqM: 28.8,
      wallIds: ['w_ext_top_left', 'w_int_living_bed1', 'w_int_living_south', 'w_ext_left_top'],
      doorIds: ['d_main_entry', 'd_living_bed1', 'd_living_dining'],
      windowIds: ['win_living_1', 'win_living_2'],
      confidence: 0.98,
      source: 'auto',
    },
    {
      id: 'dining_area',
      name: 'Dining Area',
      category: 'dining',
      polygon: [
        [0, 4.8],
        [3.4, 4.8],
        [3.4, 9.0],
        [0, 9.0],
      ],
      width: 3.4,
      length: 4.2,
      areaSqM: 14.28,
      wallIds: ['w_int_living_south', 'w_int_dining_kitchen', 'w_ext_bottom_left', 'w_ext_left_bottom'],
      doorIds: ['d_living_dining', 'd_dining_kitchen'],
      windowIds: ['win_dining_1'],
      confidence: 0.96,
      source: 'auto',
    },
    {
      id: 'kitchen',
      name: 'Kitchen',
      category: 'kitchen',
      polygon: [
        [3.4, 4.8],
        [6.0, 4.8],
        [6.0, 9.0],
        [3.4, 9.0],
      ],
      width: 2.6,
      length: 4.2,
      areaSqM: 10.92,
      wallIds: ['w_int_living_south', 'w_int_center_south', 'w_ext_bottom_mid', 'w_int_dining_kitchen'],
      doorIds: ['d_dining_kitchen', 'd_kitchen_bath'],
      windowIds: ['win_kitchen_1'],
      confidence: 0.95,
      source: 'auto',
    },
    {
      id: 'bedroom_1',
      name: 'Master Bedroom',
      category: 'bedroom',
      polygon: [
        [6.0, 0],
        [10.8, 0],
        [10.8, 4.4],
        [6.0, 4.4],
      ],
      width: 4.8,
      length: 4.4,
      areaSqM: 21.12,
      wallIds: ['w_ext_top_right', 'w_ext_right_top', 'w_int_bed1_south', 'w_int_living_bed1'],
      doorIds: ['d_living_bed1', 'd_bed1_bath'],
      windowIds: ['win_bed1_1'],
      confidence: 0.97,
      source: 'auto',
    },
    {
      id: 'bathroom',
      name: 'Bathroom',
      category: 'bathroom',
      polygon: [
        [6.0, 4.4],
        [8.2, 4.4],
        [8.2, 6.6],
        [6.0, 6.6],
      ],
      width: 2.2,
      length: 2.2,
      areaSqM: 4.84,
      wallIds: ['w_int_bed1_south', 'w_int_bath_right', 'w_int_bath_bottom', 'w_int_center_south'],
      doorIds: ['d_bed1_bath', 'd_kitchen_bath'],
      windowIds: [],
      confidence: 0.94,
      source: 'auto',
    },
    {
      id: 'bedroom_2',
      name: 'Bedroom 2',
      category: 'bedroom',
      polygon: [
        [8.2, 4.4],
        [10.8, 4.4],
        [10.8, 9.0],
        [6.0, 9.0],
        [6.0, 6.6],
        [8.2, 6.6],
      ],
      width: 4.8,
      length: 4.6,
      areaSqM: 17.24,
      wallIds: [
        'w_int_bed1_south',
        'w_ext_right_bottom',
        'w_ext_bottom_right',
        'w_int_center_south',
        'w_int_bath_bottom',
        'w_int_bath_right',
      ],
      doorIds: ['d_bed2_living_corridor'],
      windowIds: ['win_bed2_1'],
      confidence: 0.93,
      source: 'auto',
    },
  ],
  walls: [
    // Exterior perimeter
    { id: 'w_ext_top_left', start: [0, 0], end: [6.0, 0], thickness: 0.22, height: 3.0, type: 'exterior', source: 'auto' },
    { id: 'w_ext_top_right', start: [6.0, 0], end: [10.8, 0], thickness: 0.22, height: 3.0, type: 'exterior', source: 'auto' },
    { id: 'w_ext_right_top', start: [10.8, 0], end: [10.8, 4.4], thickness: 0.22, height: 3.0, type: 'exterior', source: 'auto' },
    { id: 'w_ext_right_bottom', start: [10.8, 4.4], end: [10.8, 9.0], thickness: 0.22, height: 3.0, type: 'exterior', source: 'auto' },
    { id: 'w_ext_bottom_right', start: [10.8, 9.0], end: [6.0, 9.0], thickness: 0.22, height: 3.0, type: 'exterior', source: 'auto' },
    { id: 'w_ext_bottom_mid', start: [6.0, 9.0], end: [3.4, 9.0], thickness: 0.22, height: 3.0, type: 'exterior', source: 'auto' },
    { id: 'w_ext_bottom_left', start: [3.4, 9.0], end: [0, 9.0], thickness: 0.22, height: 3.0, type: 'exterior', source: 'auto' },
    { id: 'w_ext_left_bottom', start: [0, 9.0], end: [0, 4.8], thickness: 0.22, height: 3.0, type: 'exterior', source: 'auto' },
    { id: 'w_ext_left_top', start: [0, 4.8], end: [0, 0], thickness: 0.22, height: 3.0, type: 'exterior', source: 'auto' },

    // Interior partitions
    { id: 'w_int_living_bed1', start: [6.0, 0], end: [6.0, 4.8], thickness: 0.14, height: 3.0, type: 'interior', source: 'auto' },
    { id: 'w_int_living_south', start: [0, 4.8], end: [6.0, 4.8], thickness: 0.14, height: 3.0, type: 'interior', source: 'auto' },
    { id: 'w_int_dining_kitchen', start: [3.4, 4.8], end: [3.4, 9.0], thickness: 0.12, height: 3.0, type: 'interior', source: 'auto' },
    { id: 'w_int_center_south', start: [6.0, 4.8], end: [6.0, 9.0], thickness: 0.14, height: 3.0, type: 'interior', source: 'auto' },
    { id: 'w_int_bed1_south', start: [6.0, 4.4], end: [10.8, 4.4], thickness: 0.14, height: 3.0, type: 'interior', source: 'auto' },
    { id: 'w_int_bath_right', start: [8.2, 4.4], end: [8.2, 6.6], thickness: 0.12, height: 3.0, type: 'interior', source: 'auto' },
    { id: 'w_int_bath_bottom', start: [6.0, 6.6], end: [8.2, 6.6], thickness: 0.12, height: 3.0, type: 'interior', source: 'auto' },
  ],
  openings: [
    // Doors
    { id: 'd_main_entry', type: 'door', wallId: 'w_ext_top_left', offsetMeters: 1.4, width: 1.05, height: 2.15, sillHeight: 0, source: 'auto' },
    { id: 'd_living_bed1', type: 'door', wallId: 'w_int_living_bed1', offsetMeters: 2.2, width: 0.95, height: 2.1, sillHeight: 0, source: 'auto' },
    { id: 'd_living_dining', type: 'door', wallId: 'w_int_living_south', offsetMeters: 1.7, width: 1.8, height: 2.2, sillHeight: 0, source: 'auto' },
    { id: 'd_dining_kitchen', type: 'door', wallId: 'w_int_dining_kitchen', offsetMeters: 1.8, width: 1.4, height: 2.15, sillHeight: 0, source: 'auto' },
    { id: 'd_bed1_bath', type: 'door', wallId: 'w_int_bed1_south', offsetMeters: 1.1, width: 0.85, height: 2.1, sillHeight: 0, source: 'auto' },
    { id: 'd_kitchen_bath', type: 'door', wallId: 'w_int_center_south', offsetMeters: 1.0, width: 0.85, height: 2.1, sillHeight: 0, source: 'auto' },
    { id: 'd_bed2_entry', type: 'door', wallId: 'w_int_center_south', offsetMeters: 2.9, width: 0.95, height: 2.1, sillHeight: 0, source: 'auto' },

    // Windows
    { id: 'win_living_1', type: 'window', wallId: 'w_ext_top_left', offsetMeters: 4.0, width: 1.8, height: 1.4, sillHeight: 0.85, source: 'auto' },
    { id: 'win_living_2', type: 'window', wallId: 'w_ext_left_top', offsetMeters: 2.4, width: 1.8, height: 1.4, sillHeight: 0.85, source: 'auto' },
    { id: 'win_dining_1', type: 'window', wallId: 'w_ext_left_bottom', offsetMeters: 2.1, width: 1.6, height: 1.35, sillHeight: 0.85, source: 'auto' },
    { id: 'win_kitchen_1', type: 'window', wallId: 'w_ext_bottom_mid', offsetMeters: 1.3, width: 1.2, height: 1.1, sillHeight: 1.05, source: 'auto' },
    { id: 'win_bed1_1', type: 'window', wallId: 'w_ext_right_top', offsetMeters: 2.2, width: 1.8, height: 1.4, sillHeight: 0.85, source: 'auto' },
    { id: 'win_bed2_1', type: 'window', wallId: 'w_ext_right_bottom', offsetMeters: 2.3, width: 1.8, height: 1.4, sillHeight: 0.85, source: 'auto' },
  ],
};

export const DEMO_DEFAULT_ASSIGNMENTS: Record<string, SurfaceAssignment> = {
  'living_room::floor': {
    surfaceId: 'living_room::floor',
    tileId: 'calacatta-oro-600x1200',
    layout: 'straight',
    rotationDeg: 0,
    groutWidthMm: 2,
    groutColor: '#E5DFD5',
    finishOverride: 'default',
  },
  'dining_area::floor': {
    surfaceId: 'dining_area::floor',
    tileId: 'roman-travertine-600x1200',
    layout: 'straight',
    rotationDeg: 0,
    groutWidthMm: 3,
    groutColor: '#CBBCA5',
    finishOverride: 'default',
  },
  'kitchen::floor': {
    surfaceId: 'kitchen::floor',
    tileId: 'architectural-concrete-600x600',
    layout: 'straight',
    rotationDeg: 0,
    groutWidthMm: 2,
    groutColor: '#8B8F92',
    finishOverride: 'default',
  },
  'bedroom_1::floor': {
    surfaceId: 'bedroom_1::floor',
    tileId: 'nordic-oak-plank-200x1200',
    layout: 'straight',
    rotationDeg: 0,
    groutWidthMm: 2,
    groutColor: '#A68762',
    finishOverride: 'default',
  },
  'bathroom::floor': {
    surfaceId: 'bathroom::floor',
    tileId: 'alpine-slate-600x600',
    layout: 'straight',
    rotationDeg: 0,
    groutWidthMm: 3,
    groutColor: '#3D4043',
    finishOverride: 'default',
  },
  'bedroom_2::floor': {
    surfaceId: 'bedroom_2::floor',
    tileId: 'crema-marfil-600x600',
    layout: 'straight',
    rotationDeg: 0,
    groutWidthMm: 2,
    groutColor: '#D6C7B2',
    finishOverride: 'default',
  },
};
