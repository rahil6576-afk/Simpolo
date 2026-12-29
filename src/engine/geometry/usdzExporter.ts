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
  // Clone & normalize into a centered tabletop dollhouse (~1.0 m wide, bottom at y = 0)
  // so iOS AR Quick Look immediately frames the entire house crisply on a desk or floor.
  const arClone = group.clone(true);
  arClone.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(arClone);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxSpan = Math.max(size.x, size.z, 0.001);
  const scale = maxSpan > 1.5 ? 1.0 / maxSpan : 1.0;

  const wrapper = new THREE.Group();
  wrapper.name = 'SimpoloARDollhouse';
  arClone.scale.multiplyScalar(scale);
  arClone.position.set(
    -center.x * scale,
    -box.min.y * scale,
    -center.z * scale
  );
  wrapper.add(arClone);
  wrapper.updateMatrixWorld(true);

  const exporter = new USDZExporter();
  const arraybuffer = await exporter.parseAsync(wrapper);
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
