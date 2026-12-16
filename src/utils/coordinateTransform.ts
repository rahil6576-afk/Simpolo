import type { Point2D } from '../types';

export interface CanonicalPlanTransform {
  imageWidthPx: number;
  imageHeightPx: number;
  pixelsPerMeter: number;
  rotationDeg: number;
}

export interface ViewportPanZoom {
  zoom: number;
  panX: number;
  panY: number;
}

/**
 * Converts original-image (or normalized-image) pixel coordinates into world meters
 * WITHOUT shifting the origin away from (0, 0), guaranteeing 1:1 overlay alignment.
 */
export function imagePxToWorldMeters(
  px: number,
  py: number,
  transform: CanonicalPlanTransform
): Point2D {
  const ppm = Math.max(1, transform.pixelsPerMeter);
  return [Number((px / ppm).toFixed(3)), Number((py / ppm).toFixed(3))];
}

export function worldMetersToImagePx(
  xM: number,
  zM: number,
  transform: CanonicalPlanTransform
): Point2D {
  return [xM * transform.pixelsPerMeter, zM * transform.pixelsPerMeter];
}

export function worldMetersToSvg(xM: number, zM: number, svgPxPerMeter: number): Point2D {
  return [xM * svgPxPerMeter, zM * svgPxPerMeter];
}

export function clientToWorldMeters(options: {
  clientX: number;
  clientY: number;
  rect: DOMRect;
  viewBoxWidth: number;
  viewBoxHeight: number;
  svgPxPerMeter: number;
  panZoom?: ViewportPanZoom;
}): Point2D {
  const { clientX, clientY, rect, viewBoxWidth, viewBoxHeight, svgPxPerMeter, panZoom } = options;
  const zoom = panZoom?.zoom ?? 1;
  const panX = panZoom?.panX ?? 0;
  const panY = panZoom?.panY ?? 0;

  const normZoom = Math.max(0.01, zoom);
  const vbW = viewBoxWidth / normZoom;
  const vbH = viewBoxHeight / normZoom;

  // Account for SVG preserveAspectRatio="xMidYMid meet" letterboxing inside rect
  const scale = Math.min(rect.width / Math.max(1e-6, vbW), rect.height / Math.max(1e-6, vbH));
  const offsetX = (rect.width - vbW * scale) * 0.5;
  const offsetY = (rect.height - vbH * scale) * 0.5;

  const vbX = panX + (clientX - rect.left - offsetX) / Math.max(1e-6, scale);
  const vbY = panY + (clientY - rect.top - offsetY) / Math.max(1e-6, scale);

  return [
    Math.max(0, vbX / svgPxPerMeter),
    Math.max(0, vbY / svgPxPerMeter),
  ];
}
