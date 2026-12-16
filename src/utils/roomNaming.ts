import type { RoomData } from '../types';

const GENERIC_NAME_RE = /^(?:Room|Balcony\s*\/\s*Open|Unlabeled\s+Space|Open\s+Space)\s+\d+$/i;

function inferSafeFallbackBase(room: RoomData): string {
  if (room.ocrLabel && room.ocrLabel.trim() && !GENERIC_NAME_RE.test(room.ocrLabel.trim())) {
    return room.ocrLabel.trim();
  }

  // Only use category when explicitly classified (not 'other')
  if (room.category === 'balcony') return 'Balcony';
  if (room.category === 'bathroom') return 'Bathroom';
  if (room.category === 'kitchen') return 'Kitchen';
  if (room.category === 'living') return 'Living Room';
  if (room.category === 'dining') return 'Dining Room';
  if (room.category === 'bedroom') return 'Bedroom';
  if (room.category === 'hallway') return 'Foyer / Passage';

  // Commercial & site categories
  if (room.category === 'office') return 'Office';
  if (room.category === 'reception') return 'Reception';
  if (room.category === 'cafeteria') return 'Cafeteria';
  if (room.category === 'lift_lobby') return 'Lift Lobby';
  if (room.category === 'corridor') return 'Corridor';
  if (room.category === 'service_room') return 'Service Room';
  if (room.category === 'loading_bay') return 'Loading Bay';
  if (room.category === 'lift') return 'Lift';
  if (room.category === 'garden') return 'Garden';
  if (room.category === 'landscape') return 'Landscape';
  if (room.category === 'parking_bay') return 'Parking Bay';
  if (room.category === 'driveway') return 'Driveway';
  if (room.category === 'plaza') return 'Entrance Plaza';
  if (room.category === 'walkway') return 'Walkway';
  if (room.category === 'road') return 'Road';
  if (room.category === 'outdoor_paved') return 'Outdoor Paved';

  // Never guess Bedroom/Kitchen/Bathroom from area alone when ambiguous
  return room.spaceType === 'open' ? 'Open Space' : 'Unlabeled Space';
}

/**
 * Returns a consistent architectural room name for UI panels.
 * Preserves explicit/OCR room names, and labels truly ambiguous spaces
 * neutrally ("Open Space N" / "Unlabeled Space N") instead of guessing wrong types.
 */
export function getDisplayRoomName(room: RoomData, allRooms: RoomData[]): string {
  const trimmed = room.name?.trim() ?? '';
  if (trimmed && !GENERIC_NAME_RE.test(trimmed)) {
    return trimmed;
  }

  const base = inferSafeFallbackBase(room);
  const sameBaseRooms = allRooms.filter((r) => {
    const t = r.name?.trim() ?? '';
    if (t && !GENERIC_NAME_RE.test(t)) return t.toLowerCase() === base.toLowerCase();
    return inferSafeFallbackBase(r) === base;
  });

  if (sameBaseRooms.length <= 1) {
    return base;
  }

  const idx = sameBaseRooms.findIndex((r) => r.id === room.id);
  return idx >= 0 ? `${base} ${idx + 1}` : base;
}
