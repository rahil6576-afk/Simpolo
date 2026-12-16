import type { PlanCategory, RoomCategory } from '../../types';
import type { ParsedRoomLabel } from './ocrService';

export interface PlanClassificationResult {
  categories: PlanCategory[];
  primaryCategory: PlanCategory;
  confidence: number;
  signals: {
    residentialCount: number;
    commercialCount: number;
    officeCount: number;
    industrialCount: number;
    siteCount: number;
  };
  config: {
    detectOutdoorSite: boolean;
    detectLiftsAndColumns: boolean;
    allowUnenclosedOutdoor: boolean;
  };
}

const RESIDENTIAL_TOKENS = /\b(BED\s*ROOM|BEDROOM|MASTER|DRAWING|LIVING|DINING|KITCHEN|BALCONY|POOJA|PUJA|SITOUT|VESTIBULE)\b/i;
const OFFICE_TOKENS = /\b(OFFICE|CONFERENCE|MEETING|CABIN|WORKSTATION|RECEPTION|BOARD\s*ROOM|CUBICLE|MANAGER)\b/i;
const COMMERCIAL_TOKENS = /\b(RECEPTION|WAITING|CAFETERIA|CANTEEN|CAFE|LIFT\s*LOBBY|LOBBY|RETAIL|SHOWROOM|SHOP|COMMERCIAL|PLAZA|FOYER)\b/i;
const INDUSTRIAL_TOKENS = /\b(LOADING|UNLOADING|DOCK|WAREHOUSE|FACTORY|PLANT|SERVICE|SERVER|METER|POWER|ELECTRIC|CHILLER|UTILITY\s*YARD)\b/i;
const SITE_TOKENS = /\b(GARDEN|LAWN|LANDSCAPE|PARKING|DRIVEWAY|WALKWAY|PATHWAY|ROAD|OUTDOOR|PLAZA|COURTYARD|DROP\s*OFF)\b/i;

/**
 * Classifies an architectural plan into one or more categories
 * (residential, commercial, office, industrial, site_landscape, mixed_use)
 * from OCR labels and/or room categories so downstream segmentation
 * does not force site-plan or commercial spaces into residential-only logic.
 */
export function classifyArchitecturalPlan(
  roomLabels: Pick<ParsedRoomLabel, 'label' | 'rawText'>[],
  roomCategories: RoomCategory[] = []
): PlanClassificationResult {
  let residentialCount = 0;
  let commercialCount = 0;
  let officeCount = 0;
  let industrialCount = 0;
  let siteCount = 0;

  for (const lbl of roomLabels) {
    const text = `${lbl.label} ${lbl.rawText}`;
    if (RESIDENTIAL_TOKENS.test(text)) residentialCount++;
    if (OFFICE_TOKENS.test(text)) officeCount++;
    if (COMMERCIAL_TOKENS.test(text)) commercialCount++;
    if (INDUSTRIAL_TOKENS.test(text)) industrialCount++;
    if (SITE_TOKENS.test(text)) siteCount++;
  }

  for (const cat of roomCategories) {
    if (cat === 'bedroom' || cat === 'living' || cat === 'kitchen' || cat === 'dining' || cat === 'balcony') {
      residentialCount++;
    } else if (cat === 'office') {
      officeCount++;
    } else if (cat === 'reception' || cat === 'cafeteria' || cat === 'lift_lobby' || cat === 'lift') {
      commercialCount++;
    } else if (cat === 'loading_bay' || cat === 'service_room') {
      industrialCount++;
    } else if (
      cat === 'garden' ||
      cat === 'landscape' ||
      cat === 'parking_bay' ||
      cat === 'driveway' ||
      cat === 'plaza' ||
      cat === 'walkway' ||
      cat === 'road' ||
      cat === 'outdoor_paved'
    ) {
      siteCount++;
    }
  }

  const categories: PlanCategory[] = [];
  if (residentialCount > 0) categories.push('residential');
  if (officeCount > 0) categories.push('office');
  if (commercialCount > 0 || officeCount >= 2) categories.push('commercial');
  if (industrialCount > 0) categories.push('industrial');
  if (siteCount > 0) categories.push('site_landscape');

  const buildingCategoryCount =
    (residentialCount > 0 ? 1 : 0) +
    (officeCount > 0 || commercialCount > 0 ? 1 : 0) +
    (industrialCount > 0 ? 1 : 0);

  if (buildingCategoryCount >= 2) {
    categories.push('mixed_use');
  }

  if (categories.length === 0) {
    categories.push('residential');
  }

  const uniqueCategories = Array.from(new Set(categories));

  let primaryCategory: PlanCategory = uniqueCategories[0];
  if (uniqueCategories.includes('mixed_use')) {
    primaryCategory = 'mixed_use';
  } else if (siteCount > residentialCount + commercialCount + officeCount + industrialCount) {
    primaryCategory = 'site_landscape';
  } else if (industrialCount > 0 && industrialCount >= commercialCount && industrialCount >= officeCount) {
    primaryCategory = 'industrial';
  } else if (officeCount > 0 && officeCount >= residentialCount) {
    primaryCategory = 'office';
  } else if (commercialCount > 0 && commercialCount >= residentialCount) {
    primaryCategory = 'commercial';
  }

  const totalSignals = residentialCount + commercialCount + officeCount + industrialCount + siteCount;
  const confidence = totalSignals > 0 ? Math.min(0.98, 0.55 + totalSignals * 0.06) : 0.45;

  const isNonResidential =
    uniqueCategories.includes('commercial') ||
    uniqueCategories.includes('office') ||
    uniqueCategories.includes('industrial') ||
    uniqueCategories.includes('site_landscape') ||
    uniqueCategories.includes('mixed_use');

  return {
    categories: uniqueCategories,
    primaryCategory,
    confidence: Number(confidence.toFixed(2)),
    signals: {
      residentialCount,
      commercialCount,
      officeCount,
      industrialCount,
      siteCount,
    },
    config: {
      detectOutdoorSite: uniqueCategories.includes('site_landscape') || isNonResidential,
      detectLiftsAndColumns: isNonResidential,
      allowUnenclosedOutdoor: true,
    },
  };
}
