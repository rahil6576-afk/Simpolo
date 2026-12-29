import * as THREE from 'three';
import { USDZExporter } from 'three/examples/jsm/exporters/USDZExporter.js';

/**
 * Exports a Three.js house group to Apple USDZ format for iOS AR Quick Look.
 * Zero impact on CV detection, 2D editing, or live 3D rendering.
 */
export async function exportHouseToUSDZ(
  group: THREE.Group,
  fileName = 'simpolo-ar-model.usdz'
): Promise<{ sizeBytes: number }> {
  const exporter = new USDZExporter();
  const arraybuffer = await exporter.parseAsync(group);
  const blob = new Blob([arraybuffer], { type: 'model/vnd.usdz+zip' });
  const url = URL.createObjectURL(blob);
  const safeName = fileName.endsWith('.usdz') ? fileName : `${fileName}.usdz`;

  const isIOS =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  const link = document.createElement('a');
  link.href = url;
  if (isIOS) {
    // Apple requires rel="ar" with an inner <img> to launch AR Quick Look directly in iOS Safari
    link.setAttribute('rel', 'ar');
    const img = document.createElement('img');
    img.alt = '';
    img.style.display = 'none';
    link.appendChild(img);
  } else {
    link.download = safeName;
  }
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  // Release object URL after Quick Look / download has grabbed it
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { sizeBytes: blob.size };
}
