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

  const normX = (clientX - rect.left) / Math.max(1, rect.width);
  const normY = (clientY - rect.top) / Math.max(1, rect.height);

  const vbX = panX + normX * (viewBoxWidth / zoom);
  const vbY = panY + normY * (viewBoxHeight / zoom);

  return [
    Math.max(0, vbX / svgPxPerMeter),
    Math.max(0, vbY / svgPxPerMeter),
  ];
}
