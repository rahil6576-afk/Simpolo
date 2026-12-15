import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

export function exportHouseToStandaloneHTML(
  blobUrl: string,
  filename = 'tilevision-3d-house.html'
): Promise<void> {
  return fetch(blobUrl)
    .then((r) => r.arrayBuffer())
    .then((buf) => {
      const bytes = new Uint8Array(buf);
      let binary = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      const b64 = btoa(binary);
      const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1.0" />
<title>TileVision 3D House Viewer</title>
<style>
  html,body{margin:0;height:100%;overflow:hidden;background:#F4F3EE;font-family:system-ui,sans-serif}
  #hud{position:fixed;top:14px;left:14px;background:rgba(255,255,255,.92);padding:8px 14px;border-radius:10px;border:1px solid #E3E5E0;font-size:12px;color:#202A2A}
</style>
</head>
<body>
<div id="hud"><strong>TileVision 3D Viewer</strong> · Drag to orbit · Scroll to zoom · Right-drag to pan</div>
<script type="module">
import * as THREE from 'https://esm.sh/three@0.170.0';
import { OrbitControls } from 'https://esm.sh/three@0.170.0/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'https://esm.sh/three@0.170.0/examples/jsm/loaders/GLTFLoader.js';

const scene = new THREE.Scene();
scene.background = new THREE.Color('#F4F3EE');
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 500);
camera.position.set(10, 11, 10);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
document.body.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0xffffff, 1.0));
const dir = new THREE.DirectionalLight(0xffffff, 1.15);
dir.position.set(8, 14, 8);
scene.add(dir);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

const raw = atob('${b64}');
const arr = new Uint8Array(raw.length);
for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
new GLTFLoader().parse(arr.buffer, '', (gltf) => {
  const box = new THREE.Box3().setFromObject(gltf.scene);
  const center = box.getCenter(new THREE.Vector3());
  gltf.scene.position.sub(center);
  scene.add(gltf.scene);
  const size = box.getSize(new THREE.Vector3()).length();
  camera.position.set(size * 0.85, size * 0.9, size * 0.85);
  controls.update();
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
(function animate(){ requestAnimationFrame(animate); controls.update(); renderer.render(scene, camera); })();
</script>
</body>
</html>`;
      const outBlob = new Blob([html], { type: 'text/html' });
      const url = URL.createObjectURL(outBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
}

export function exportHouseToGLBBlobUrl(group: THREE.Group): Promise<{
  blobUrl: string;
  sizeBytes: number;
  dispose: () => void;
}> {
  return new Promise((resolve, reject) => {
    const exporter = new GLTFExporter();
    exporter.parse(
      group,
      (result) => {
        const blob =
          result instanceof ArrayBuffer
            ? new Blob([result], { type: 'model/gltf-binary' })
            : new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' });
        const blobUrl = URL.createObjectURL(blob);
        resolve({
          blobUrl,
          sizeBytes: blob.size,
          dispose: () => URL.revokeObjectURL(blobUrl),
        });
      },
      (err) => reject(err),
      { binary: true }
    );
  });
}

export function exportHouseToGLB(group: THREE.Group, filename = 'tilevision-house.glb'): Promise<void> {
  return new Promise((resolve, reject) => {
    const exporter = new GLTFExporter();
    exporter.parse(
      group,
      (result) => {
        const blob =
          result instanceof ArrayBuffer
            ? new Blob([result], { type: 'model/gltf-binary' })
            : new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = result instanceof ArrayBuffer ? filename : filename.replace(/\.glb$/, '.gltf');
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        resolve();
      },
      (err) => reject(err),
      { binary: true }
    );
  });
}
