import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Camera, Grid2x2, RotateCcw, X } from 'lucide-react';
import { TILE_CATALOG } from '../../data/tileCatalog';
import type { TileProduct } from '../../types';

interface LiveArFloorModalProps {
  initialTileId?: string;
  onClose: () => void;
}

function buildProceduralTileCanvas(tile: TileProduct): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  // Base grout background
  ctx.fillStyle = tile.defaultGroutColor || '#D8D4CC';
  ctx.fillRect(0, 0, 512, 512);

  // Tile face with slight grout border
  const groutPx = Math.max(4, Math.min(12, Math.round(tile.defaultGroutWidthMm * 2)));
  ctx.fillStyle = tile.palette.base;
  ctx.fillRect(groutPx, groutPx, 512 - groutPx * 2, 512 - groutPx * 2);

  // Subtle architectural veining / surface texture
  ctx.strokeStyle = tile.palette.vein;
  ctx.globalAlpha = 0.28;
  ctx.lineWidth = 3;
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.moveTo(groutPx, 40 + i * 80);
    ctx.bezierCurveTo(
      170,
      20 + i * 85 + (i % 2 ? 35 : -25),
      340,
      70 + i * 75,
      512 - groutPx,
      45 + i * 80
    );
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  return canvas;
}

export const LiveArFloorModal: React.FC<LiveArFloorModalProps> = ({
  initialTileId,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [selectedTileId, setSelectedTileId] = useState<string>(
    initialTileId || TILE_CATALOG[0]?.id || ''
  );
  const [xrSupported, setXrSupported] = useState<boolean | null>(null);
  const [xrActive, setXrActive] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [patchSizeM, setPatchSizeM] = useState(3.6);
  const [tileOpacity, setTileOpacity] = useState(0.82);
  const [shadowBlend, setShadowBlend] = useState(true);
  const [floorPitchOffset, setFloorPitchOffset] = useState(0); // radians from drag
  const [floorYOffset, setFloorYOffset] = useState(0); // meters from drag
  const [gyroEnabled, setGyroEnabled] = useState(false);
  const gyroBetaRef = useRef<number | null>(null);
  const dragRef = useRef<{ active: boolean; lastY: number }>({ active: false, lastY: 0 });
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const [statusMsg, setStatusMsg] = useState('Checking WebXR AR support...');

  const floorMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const floorMeshRef = useRef<THREE.Mesh | null>(null);
  const selectedTile = TILE_CATALOG.find((t) => t.id === selectedTileId) ?? TILE_CATALOG[0];

  // Check WebXR AR support
  useEffect(() => {
    let mounted = true;
    const nav = navigator as Navigator & {
      xr?: { isSessionSupported: (mode: string) => Promise<boolean> };
    };
    if (!nav.xr) {
      setXrSupported(false);
      setStatusMsg('WebXR AR unavailable on this browser — showing Live Floor Preview mode.');
      return;
    }
    nav.xr
      .isSessionSupported('immersive-ar')
      .then((ok) => {
        if (!mounted) return;
        setXrSupported(ok);
        setStatusMsg(
          ok
            ? 'WebXR AR ready! Tap "Start Live AR" to scan your real floor.'
            : 'WebXR AR not supported on this device — showing Live Floor Preview mode.'
        );
      })
      .catch(() => {
        if (!mounted) return;
        setXrSupported(false);
        setStatusMsg('Live Floor Preview ready (rear camera overlay supported).');
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Build / update Three.js texture whenever tile or patch size changes
  useEffect(() => {
    if (!floorMatRef.current || !selectedTile) return;
    const canvas = buildProceduralTileCanvas(selectedTile);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    const tileWm = Math.max(0.15, selectedTile.widthMm / 1000);
    const tileHm = Math.max(0.15, selectedTile.heightMm / 1000);
    tex.repeat.set(patchSizeM / tileWm, patchSizeM / tileHm);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;

    const oldMap = floorMatRef.current.map;
    floorMatRef.current.map = tex;
    floorMatRef.current.roughness = selectedTile.finish === 'Glossy' ? 0.18 : 0.68;
    floorMatRef.current.needsUpdate = true;
    oldMap?.dispose();

    if (floorMeshRef.current) {
      floorMeshRef.current.scale.set(patchSizeM, 1, patchSizeM);
    }
  }, [selectedTile, patchSizeM]);

  // Fallback Interactive Perspective Floor Preview (Three.js)
  useEffect(() => {
    const el = containerRef.current;
    if (!el || xrActive) return;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      48,
      Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight),
      0.05,
      50
    );
    camera.position.set(0, 1.55, 2.35);
    camera.lookAt(0, 0, -0.4);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(el.clientWidth, el.clientHeight);
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    const hemi = new THREE.HemisphereLight(0xffffff, 0xcccccc, 1.15);
    scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffffff, 0.9);
    dir.position.set(2, 5, 3);
    scene.add(dir);

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: selectedTile?.finish === 'Glossy' ? 0.18 : 0.68,
      metalness: 0.05,
      transparent: true,
      opacity: cameraActive ? tileOpacity : 1.0,
    });
    floorMatRef.current = mat;
    cameraRef.current = camera;

    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.scale.set(patchSizeM, 1, patchSizeM);
    scene.add(mesh);
    floorMeshRef.current = mesh;

    // Initial texture
    if (selectedTile) {
      const tex = new THREE.CanvasTexture(buildProceduralTileCanvas(selectedTile));
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      const tileWm = Math.max(0.15, selectedTile.widthMm / 1000);
      const tileHm = Math.max(0.15, selectedTile.heightMm / 1000);
      tex.repeat.set(patchSizeM / tileWm, patchSizeM / tileHm);
      tex.colorSpace = THREE.SRGBColorSpace;
      mat.map = tex;
      mat.needsUpdate = true;
    }

    let raf = 0;
    const render = () => {
      raf = requestAnimationFrame(render);
      // Adjust camera pitch from phone gyro (when enabled) + manual drag offset
      const gyroOffset =
        gyroEnabled && gyroBetaRef.current !== null
          ? THREE.MathUtils.clamp((gyroBetaRef.current - 60) * (Math.PI / 180) * 0.65, -0.55, 0.55)
          : 0;
      const baseHeight = 1.55 + floorYOffset;
      camera.position.set(0, Math.max(0.55, Math.min(3.2, baseHeight)), 2.35);
      camera.lookAt(0, Math.tan(floorPitchOffset + gyroOffset) * 1.4, -0.4);
      renderer.render(scene, camera);
    };
    render();

    const onResize = () => {
      if (!el) return;
      camera.aspect = Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(el.clientWidth, el.clientHeight);
    };
    window.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      mat.map?.dispose();
      mat.dispose();
      geo.dispose();
      renderer.dispose();
    };
  }, [xrActive, cameraActive, gyroEnabled, floorPitchOffset, floorYOffset]);

  // Keep live opacity updated without recreating the scene
  useEffect(() => {
    if (floorMatRef.current) {
      floorMatRef.current.opacity = cameraActive ? tileOpacity : 1.0;
      floorMatRef.current.needsUpdate = true;
    }
  }, [tileOpacity, cameraActive]);

  // Enable Gyro (with iOS 13+ permission support)
  const enableGyro = async () => {
    const devOri = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof devOri?.requestPermission === 'function') {
      try {
        const res = await devOri.requestPermission();
        if (res !== 'granted') {
          setStatusMsg('Motion permission denied — drag vertically to align floor.');
          return;
        }
      } catch {
        setStatusMsg('Motion sensor unavailable — drag vertically to align floor.');
        return;
      }
    }
    setGyroEnabled((v) => !v);
    setStatusMsg('Tilt tracking toggled. Drag screen vertically to fine-tune floor angle.');
  };

  useEffect(() => {
    if (!gyroEnabled) return;
    const onOrientation = (e: DeviceOrientationEvent) => {
      if (typeof e.beta === 'number') gyroBetaRef.current = e.beta;
    };
    window.addEventListener('deviceorientation', onOrientation);
    return () => window.removeEventListener('deviceorientation', onOrientation);
  }, [gyroEnabled]);

  // Toggle Rear Camera Overlay (fallback AR preview)
  const toggleCamera = async () => {
    if (cameraActive) {
      const stream = videoRef.current?.srcObject as MediaStream | null;
      stream?.getTracks().forEach((t) => t.stop());
      if (videoRef.current) videoRef.current.srcObject = null;
      setCameraActive(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
      setStatusMsg('Camera active — point at your floor and swap Simpolo tiles below.');
    } catch {
      setStatusMsg('Camera permission denied or unavailable. Showing studio floor preview.');
    }
  };

  // Real WebXR Hit-Test AR Session (ARCore Android Chrome)
  const startWebXrAr = async () => {
    const nav = navigator as Navigator & {
      xr?: {
        requestSession: (
          mode: string,
          options: Record<string, unknown>
        ) => Promise<XRSession>;
      };
    };
    if (!nav.xr) return;

    try {
      const session = await nav.xr.requestSession('immersive-ar', {
        requiredFeatures: ['hit-test'],
        optionalFeatures: ['dom-overlay'],
        domOverlay: { root: document.body },
      });

      const el = containerRef.current;
      if (!el) return;
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.xr.enabled = true;
      renderer.setSize(window.innerWidth, window.innerHeight);
      el.innerHTML = '';
      el.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera();
      scene.add(new THREE.HemisphereLight(0xffffff, 0xbbbbbb, 1.2));

      const reticle = new THREE.Mesh(
        new THREE.RingGeometry(0.12, 0.16, 32).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      reticle.matrixAutoUpdate = false;
      reticle.visible = false;
      scene.add(reticle);

      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: selectedTile?.finish === 'Glossy' ? 0.18 : 0.68,
      });
      floorMatRef.current = mat;
      const floorPatch = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
        mat
      );
      floorPatch.scale.set(patchSizeM, 1, patchSizeM);
      floorPatch.visible = false;
      scene.add(floorPatch);
      floorMeshRef.current = floorPatch;

      if (selectedTile) {
        const tex = new THREE.CanvasTexture(buildProceduralTileCanvas(selectedTile));
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(
          patchSizeM / Math.max(0.15, selectedTile.widthMm / 1000),
          patchSizeM / Math.max(0.15, selectedTile.heightMm / 1000)
        );
        tex.colorSpace = THREE.SRGBColorSpace;
        mat.map = tex;
        mat.needsUpdate = true;
      }

      const controller = renderer.xr.getController(0);
      controller.addEventListener('select', () => {
        if (reticle.visible) {
          floorPatch.position.setFromMatrixPosition(reticle.matrix);
          floorPatch.visible = true;
        }
      });
      scene.add(controller);

      let hitTestSource: XRHitTestSource | null = null;
      let hitTestSourceRequested = false;

      renderer.xr.setReferenceSpaceType('local');
      await renderer.xr.setSession(session);
      setXrActive(true);
      setStatusMsg('Point at the floor and tap to place Simpolo tiles.');

      session.addEventListener('end', () => {
        setXrActive(false);
        renderer.setAnimationLoop(null);
        renderer.dispose();
      });

      renderer.setAnimationLoop((_, frame) => {
        if (frame) {
          const refSpace = renderer.xr.getReferenceSpace();
          const currentSession = renderer.xr.getSession();
          if (currentSession && !hitTestSourceRequested) {
            currentSession.requestReferenceSpace('viewer').then((viewerSpace) => {
              currentSession
                .requestHitTestSource?.({ space: viewerSpace })
                ?.then((src) => {
                  hitTestSource = src;
                });
            });
            hitTestSourceRequested = true;
          }
          if (hitTestSource && refSpace) {
            const hits = frame.getHitTestResults(hitTestSource);
            if (hits.length > 0) {
              const pose = hits[0].getPose(refSpace);
              if (pose) {
                reticle.visible = true;
                reticle.matrix.fromArray(pose.transform.matrix);
              }
            } else {
              reticle.visible = false;
            }
          }
        }
        renderer.render(scene, camera);
      });
    } catch {
      setStatusMsg('Could not start WebXR session — use Camera Preview instead.');
    }
  };

  useEffect(() => {
    return () => {
      const stream = videoRef.current?.srcObject as MediaStream | null;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 bg-black text-white flex flex-col">
      {/* Top Bar */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/15 bg-black/85">
        <div className="flex items-center gap-2.5 min-w-0">
          <Grid2x2 className="w-4 h-4 text-[#C8102E] shrink-0" />
          <div className="truncate">
            <div className="text-xs font-semibold uppercase tracking-[0.14em]">
              Live AR Floor Preview
            </div>
            <div className="text-[10px] text-white/60 truncate">{statusMsg}</div>
          </div>
        </div>
        <button
          onClick={onClose}
          className="p-2 border border-white/25 hover:bg-white hover:text-black transition-colors cursor-pointer"
          aria-label="Close Live AR Preview"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Main Viewport */}
      <div className="relative flex-1 overflow-hidden bg-[#141414]">
        <video
          ref={videoRef}
          playsInline
          muted
          className={`absolute inset-0 w-full h-full object-cover ${
            cameraActive ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        />
        <div
          ref={containerRef}
          className={`absolute inset-0 w-full h-full touch-none ${
            cameraActive && shadowBlend ? 'mix-blend-multiply' : ''
          }`}
          onPointerDown={(e) => {
            if (xrActive) return;
            dragRef.current = { active: true, lastY: e.clientY };
          }}
          onPointerMove={(e) => {
            if (!dragRef.current.active || xrActive) return;
            const dy = e.clientY - dragRef.current.lastY;
            dragRef.current.lastY = e.clientY;
            setFloorPitchOffset((p) => THREE.MathUtils.clamp(p - dy * 0.004, -0.65, 0.65));
            setFloorYOffset((y) => THREE.MathUtils.clamp(y + dy * 0.003, -0.8, 1.2));
          }}
          onPointerUp={() => {
            dragRef.current.active = false;
          }}
          onPointerLeave={() => {
            dragRef.current.active = false;
          }}
        />

        {/* Action Overlay Buttons */}
        <div className="absolute top-3 left-3 flex flex-wrap gap-2 z-10">
          {xrSupported && !xrActive && (
            <button
              onClick={() => void startWebXrAr()}
              className="bg-white text-black px-4 py-2 text-[11px] uppercase tracking-[0.12em] font-semibold cursor-pointer"
            >
              Start WebXR AR
            </button>
          )}
          {!xrActive && (
            <button
              onClick={() => void toggleCamera()}
              className="inline-flex items-center gap-1.5 bg-black/75 border border-white/40 text-white px-3.5 py-2 text-[11px] uppercase tracking-[0.1em] font-medium cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
              {cameraActive ? 'Stop Camera' : 'Camera Overlay'}
            </button>
          )}
          <button
            onClick={() => setPatchSizeM((s) => (s >= 5 ? 2.4 : s + 1.2))}
            className="inline-flex items-center gap-1.5 bg-black/75 border border-white/40 text-white px-3 py-2 text-[11px] font-mono-tech cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Area: {patchSizeM.toFixed(1)}×{patchSizeM.toFixed(1)} m
          </button>
          {!xrActive && (
            <>
              <button
                onClick={() => void enableGyro()}
                className={`inline-flex items-center gap-1.5 border px-3 py-2 text-[11px] uppercase tracking-[0.08em] cursor-pointer ${
                  gyroEnabled
                    ? 'bg-white text-black border-white font-semibold'
                    : 'bg-black/75 text-white border-white/40'
                }`}
              >
                {gyroEnabled ? 'Tilt: On' : 'Tilt: Off'}
              </button>
              <button
                onClick={() => setShadowBlend((v) => !v)}
                className={`inline-flex items-center gap-1.5 border px-3 py-2 text-[11px] uppercase tracking-[0.08em] cursor-pointer ${
                  shadowBlend
                    ? 'bg-white text-black border-white font-semibold'
                    : 'bg-black/75 text-white border-white/40'
                }`}
              >
                {shadowBlend ? 'Shadow Blend: On' : 'Shadow Blend: Off'}
              </button>
            </>
          )}
        </div>

        {/* Opacity & Align Hint */}
        {!xrActive && cameraActive && (
          <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-3 bg-black/75 border border-white/25 px-3 py-2 z-10 text-[10px]">
            <span className="text-white/75 whitespace-nowrap">
              Drag screen to align floor angle
            </span>
            <label className="flex items-center gap-2 text-white shrink-0">
              <span>Opacity</span>
              <input
                type="range"
                min={0.35}
                max={1}
                step={0.05}
                value={tileOpacity}
                onChange={(e) => setTileOpacity(parseFloat(e.target.value))}
                className="w-20 accent-white"
              />
            </label>
          </div>
        )}
      </div>

      {/* Bottom Tile Swapper Strip */}
      <div className="bg-[#141414] border-t border-white/15 px-4 py-3 space-y-2">
        <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.14em] text-white/60">
          <span>{selectedTile?.name}</span>
          <span className="font-mono-tech">
            {selectedTile?.widthMm}×{selectedTile?.heightMm} mm · {selectedTile?.finish}
          </span>
        </div>
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {TILE_CATALOG.slice(0, 14).map((tile) => {
            const active = tile.id === selectedTileId;
            return (
              <button
                key={tile.id}
                onClick={() => setSelectedTileId(tile.id)}
                className={`shrink-0 px-3 py-2 text-left border transition-colors cursor-pointer ${
                  active
                    ? 'border-white bg-white text-black'
                    : 'border-white/20 bg-white/5 text-white hover:border-white/50'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="w-4 h-4 border border-black/20 shrink-0"
                    style={{ backgroundColor: tile.palette.base }}
                  />
                  <span className="text-[11px] font-medium whitespace-nowrap">{tile.name}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
