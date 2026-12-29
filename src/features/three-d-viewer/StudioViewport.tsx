import React, { Suspense, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { ContactShadows, Environment } from '@react-three/drei';
import {
  Box,
  Camera,
  ChevronLeft,
  ChevronRight,
  Compass,
  Eye,
  EyeOff,
  Footprints,
  Grid,
  Layers,
  Pause,
  Play,
  RotateCcw,
  Scan,
  Square,
} from 'lucide-react';
import { getTileById } from '../../data/tileCatalog';
import { useAppStore } from '../../store/useAppStore';
import type { CameraMode } from '../../types';
import { computePolygonBounds, getFloorPlanCenter } from '../../utils/geometry2d';
import { getDisplayRoomName } from '../../utils/roomNaming';
import { CameraController } from './CameraController';
import { HouseScene } from './HouseScene';

interface StudioViewportProps {
  houseGroupRef: React.RefObject<THREE.Group | null>;
}

const CAMERA_MODES: { mode: CameraMode; label: string; icon: React.ReactNode }[] = [
  { mode: 'dollhouse', label: 'Dollhouse', icon: <Box className="w-3.5 h-3.5" /> },
  { mode: 'orbit', label: 'Orbit', icon: <Compass className="w-3.5 h-3.5" /> },
  { mode: 'topdown', label: 'Top-Down', icon: <Layers className="w-3.5 h-3.5" /> },
  { mode: 'walkthrough', label: 'Walkthrough', icon: <Footprints className="w-3.5 h-3.5" /> },
];

export const StudioViewport: React.FC<StudioViewportProps> = ({ houseGroupRef }) => {
  const cameraMode = useAppStore((s) => s.cameraMode);
  const setCameraMode = useAppStore((s) => s.setCameraMode);
  const isTouring = useAppStore((s) => s.isTouring);
  const setIsTouring = useAppStore((s) => s.setIsTouring);
  const floorPlan = useAppStore((s) => s.floorPlan);
  const selectedRoomId = useAppStore((s) => s.selectedRoomId);
  const selectRoom = useAppStore((s) => s.selectRoom);
  const surfaceAssignments = useAppStore((s) => s.surfaceAssignments);
  const showCeiling = useAppStore((s) => s.showCeiling);
  const setShowCeiling = useAppStore((s) => s.setShowCeiling);
  const showWalls = useAppStore((s) => s.showWalls);
  const setShowWalls = useAppStore((s) => s.setShowWalls);
  const showGrid = useAppStore((s) => s.showGrid);
  const setShowGrid = useAppStore((s) => s.setShowGrid);
  const triggerCameraFit = useAppStore((s) => s.triggerCameraFit);
  const wallFilterMode = useAppStore((s) => s.wallFilterMode);
  const setWallFilterMode = useAppStore((s) => s.setWallFilterMode);
  const architecturalView = useAppStore((s) => s.architecturalView);
  const setArchitecturalView = useAppStore((s) => s.setArchitecturalView);
  const hiddenWallIds = useAppStore((s) => s.hiddenWallIds);
  const resetHiddenWalls = useAppStore((s) => s.resetHiddenWalls);

  const { sceneCenter, sceneSpan } = useMemo(() => {
    const pts = [
      ...floorPlan.rooms.flatMap((r) => r.polygon),
      ...floorPlan.walls.flatMap((w) => [w.start, w.end]),
    ];
    const bounds = computePolygonBounds(pts);
    return {
      sceneCenter: getFloorPlanCenter(floorPlan.rooms, floorPlan.walls),
      sceneSpan: Math.max(12, bounds.width, bounds.length),
    };
  }, [floorPlan.rooms, floorPlan.walls]);
  const shadowHalf = Math.max(18, sceneSpan * 0.85);

  const mobileMoveRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const glRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.Camera | null>(null);
  const [joyOffset, setJoyOffset] = useState({ x: 0, y: 0 });
  const [vrSupported, setVrSupported] = useState(false);
  const [vrActive, setVrActive] = useState(false);
  const [vrNotice, setVrNotice] = useState('');

  React.useEffect(() => {
    const nav = navigator as Navigator & {
      xr?: { isSessionSupported: (mode: string) => Promise<boolean> };
    };
    nav.xr
      ?.isSessionSupported('immersive-vr')
      .then((ok) => setVrSupported(ok))
      .catch(() => setVrSupported(false));
  }, []);

  const handleToggleVR = async () => {
    const gl = glRef.current;
    if (!gl) return;
    if (vrActive) {
      const current = gl.xr.getSession();
      await current?.end();
      return;
    }
    const nav = navigator as Navigator & {
      xr?: {
        requestSession: (mode: string, options?: Record<string, unknown>) => Promise<XRSession>;
      };
    };
    if (!nav.xr || !vrSupported) {
      // Graceful fallback on desktop/mobile without a headset: enter 1:1 first-person walkthrough
      setCameraMode('walkthrough');
      setVrNotice(
        'No VR headset detected — switched to 1:1 Walkthrough. Open this HTTPS link in any WebXR headset browser for full VR.'
      );
      window.setTimeout(() => setVrNotice(''), 5000);
      return;
    }
    try {
      const session = await nav.xr.requestSession('immersive-vr', {
        optionalFeatures: ['local-floor', 'bounded-floor'],
      });
      gl.xr.enabled = true;
      gl.xr.setReferenceSpaceType('local-floor');

      // Drive the Three.js WebXR stereo render loop explicitly & place user at center of the house at 1:1 scale
      const xrScene = sceneRef.current;
      const xrCamera = cameraRef.current;
      const prevScenePos = xrScene ? xrScene.position.clone() : new THREE.Vector3();
      const prevBg = xrScene ? xrScene.background : null;

      if (xrScene) {
        // Center the house horizontally at the VR origin so the user stands inside at y = 0 (local-floor)
        xrScene.position.set(-sceneCenter[0], 0, -sceneCenter[1]);
        xrScene.background = new THREE.Color('#EAE7E1');
      }

      session.addEventListener('end', () => {
        gl.setAnimationLoop(null);
        if (xrScene) {
          xrScene.position.copy(prevScenePos);
          xrScene.background = prevBg;
        }
        setVrActive(false);
      });

      await gl.xr.setSession(session);
      if (xrScene && xrCamera) {
        const moveVec = new THREE.Vector3();
        const forward = new THREE.Vector3();
        const right = new THREE.Vector3();

        gl.setAnimationLoop(() => {
          // Smooth thumbstick walkthrough using any connected WebXR controller
          const xrSession = gl.xr.getSession();
          if (xrSession) {
            const xrCam = gl.xr.getCamera();
            xrCam.getWorldDirection(forward);
            forward.y = 0;
            if (forward.lengthSq() > 0.0001) forward.normalize();
            right.crossVectors(forward, THREE.Object3D.DEFAULT_UP).normalize();

            for (const source of xrSession.inputSources) {
              const gp = source.gamepad;
              if (!gp || gp.axes.length < 4) continue;
              const axX = Math.abs(gp.axes[2]) > 0.15 ? gp.axes[2] : 0;
              const axY = Math.abs(gp.axes[3]) > 0.15 ? gp.axes[3] : 0;
              if (axX !== 0 || axY !== 0) {
                const speed = 0.045;
                moveVec
                  .set(0, 0, 0)
                  .addScaledVector(forward, -axY * speed)
                  .addScaledVector(right, axX * speed);
                xrScene.position.sub(moveVec);
              }
            }
          }
          gl.render(xrScene, xrCamera);
        });
      }
      setVrActive(true);
    } catch {
      setVrActive(false);
    }
  };

  const handleCaptureImage = (format: 'png' | 'jpeg' = 'png') => {
    const canvasEl = viewportRef.current?.querySelector('canvas');
    if (!canvasEl) return;
    const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
    const dataUrl = canvasEl.toDataURL(mime, 0.95);
    const link = document.createElement('a');
    const safeName = (floorPlan.name || '3d-plan').replace(/[^\w\-]+/g, '_');
    link.href = dataUrl;
    link.download = `${safeName}-3d.${format === 'jpeg' ? 'jpg' : 'png'}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleJoystickPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.buttons !== 1 && e.pointerType === 'mouse') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width / 2 - 14;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    setJoyOffset({ x: dx, y: dy });
    mobileMoveRef.current = { x: dx / maxR, y: dy / maxR };
  };

  const resetJoystick = () => {
    setJoyOffset({ x: 0, y: 0 });
    mobileMoveRef.current = { x: 0, y: 0 };
  };

  return (
    <div ref={viewportRef} className="relative w-full h-full bg-[#F4F3EE] overflow-hidden select-none">
      {/* WebXR VR Entry Button (Always Clickable) */}
      <div className="absolute bottom-4 right-4 z-20 flex flex-col items-end gap-2">
        {vrNotice && (
          <div className="max-w-xs bg-black/90 text-white text-[11px] leading-snug px-3 py-2 border border-white/15">
            {vrNotice}
          </div>
        )}
        <button
          onClick={() => void handleToggleVR()}
          className={`flex items-center gap-2 px-3.5 py-2 text-[11px] uppercase tracking-[0.12em] font-semibold border transition-colors cursor-pointer ${
            vrActive
              ? 'bg-[#C8102E] text-white border-[#C8102E]'
              : 'bg-black text-white border-black hover:bg-[#262629]'
          }`}
          title={
            vrSupported
              ? 'Enter 1:1 WebXR VR Walkthrough (Quest, Vision Pro, Pico, Vive, Index)'
              : 'Click for 1:1 Walkthrough (or open in any WebXR VR headset browser for full VR)'
          }
        >
          <Box className="w-3.5 h-3.5" />
          <span>{vrActive ? 'Exit VR' : vrSupported ? 'Enter VR' : 'VR Mode'}</span>
        </button>
      </div>

      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ position: [15.5, 11.5, 16], fov: 42, near: 0.1, far: 600 }}
        gl={{ antialias: true, preserveDrawingBuffer: true }}
        onCreated={({ gl, scene, camera }) => {
          glRef.current = gl;
          sceneRef.current = scene;
          cameraRef.current = camera;
        }}
      >
        <color attach="background" args={['#F4F3EE']} />
        <fog attach="fog" args={['#F4F3EE', 140, 480]} />

        {/* Architectural Studio Lighting */}
        <ambientLight intensity={0.55} />
        <hemisphereLight args={['#FFFDF9', '#D6CFC2', 0.45]} />
        <directionalLight
          position={[sceneCenter[0] + shadowHalf * 0.7, Math.max(22, sceneSpan * 0.9), sceneCenter[1] + shadowHalf * 0.6]}
          intensity={1.35}
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-camera-left={-shadowHalf}
          shadow-camera-right={shadowHalf}
          shadow-camera-top={shadowHalf}
          shadow-camera-bottom={-shadowHalf}
          shadow-bias={-0.0004}
        />
        <directionalLight position={[sceneCenter[0] - 15, 16, sceneCenter[1] - 15]} intensity={0.35} color="#E8EEF5" />

        <Suspense fallback={null}>
          <Environment preset="apartment" environmentIntensity={0.35} />
          <HouseScene houseGroupRef={houseGroupRef} />
          <ContactShadows
            position={[sceneCenter[0], 0.002, sceneCenter[1]]}
            opacity={0.22}
            scale={Math.max(30, sceneSpan * 1.6)}
            blur={2.2}
            far={4}
          />
        </Suspense>

        <CameraController mobileMoveRef={mobileMoveRef} />
      </Canvas>

      {/* Top Floating Camera & Visibility Controls */}
      <div className="absolute top-3 left-3 right-3 z-10 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        {/* Top-Left Camera Mode Bar */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-1 bg-white/95 backdrop-blur-md border border-[#E3E5E0] rounded-lg px-1.5 py-1 shadow-xs">
        {CAMERA_MODES.map((item) => {
          const active = cameraMode === item.mode;
          return (
            <button
              key={item.mode}
              onClick={() => setCameraMode(item.mode)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-[#202B30] text-white'
                  : 'text-[#78827D] hover:text-[#202A2A] hover:bg-[#F4F3EE]'
              }`}
            >
              {item.icon}
              <span className="hidden sm:inline">{item.label}</span>
            </button>
          );
        })}
        <button
          onClick={() => setIsTouring(!isTouring)}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
            isTouring
              ? 'bg-[#2C9B70] text-white'
              : 'text-[#2C9B70] hover:bg-[#2C9B70]/10'
          }`}
          title="Guided 3D House Tour"
        >
          {isTouring ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          <span className="hidden sm:inline">{isTouring ? 'Touring' : 'Tour House'}</span>
        </button>
        <div className="w-px h-4 bg-[#E3E5E0] mx-0.5" />
        <button
          onClick={triggerCameraFit}
          className="p-1.5 rounded-md text-[#78827D] hover:text-[#202A2A] hover:bg-[#F4F3EE] cursor-pointer"
          title="Fit Building & Reset Camera"
        >
          <Scan className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => setShowGrid(!showGrid)}
          className={`p-1.5 rounded-md cursor-pointer ${
            showGrid ? 'text-[#202A2A] bg-[#F4F3EE]' : 'text-[#78827D] hover:bg-[#F4F3EE]'
          }`}
          title="Toggle Studio Grid"
        >
          <Grid className="w-3.5 h-3.5" />
        </button>
      </div>

        {/* Top-Right Visibility Controls */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
        <button
          onClick={() => handleCaptureImage('png')}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[#E6E0D6] bg-white/90 text-[#1F1E1C] backdrop-blur-md hover:bg-white transition-colors cursor-pointer"
          title="Download 3D Plan Screenshot (PNG)"
        >
          <Camera className="w-3.5 h-3.5 text-[#2C9B70]" />
          <span className="hidden sm:inline">Screenshot</span>
        </button>
        <button
          onClick={() => setArchitecturalView(!architecturalView)}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border backdrop-blur-md transition-colors cursor-pointer ${
            architecturalView
              ? 'bg-[#2563EB] text-white border-[#2563EB]'
              : 'bg-white/90 text-[#1F1E1C] border-[#E6E0D6] hover:bg-white'
          }`}
          title="Toggle Pure Architectural Geometry vs Tile Materials"
        >
          <span>{architecturalView ? 'Arch Clay' : 'Tile Mode'}</span>
        </button>

        <button
          onClick={() => setShowCeiling(!showCeiling)}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border backdrop-blur-md transition-colors cursor-pointer ${
            showCeiling
              ? 'bg-[#1F1E1C] text-white border-[#1F1E1C]'
              : 'bg-white/90 text-[#1F1E1C] border-[#E6E0D6] hover:bg-white'
          }`}
          title="Toggle Ceiling"
        >
          {showCeiling ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          <span>Ceiling</span>
        </button>

        <button
          onClick={() => setShowWalls(!showWalls)}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border backdrop-blur-md transition-colors cursor-pointer ${
            showWalls
              ? 'bg-white/90 text-[#1F1E1C] border-[#E6E0D6] hover:bg-white'
              : 'bg-[#9A7B56] text-white border-[#9A7B56]'
          }`}
          title="Toggle All Walls"
        >
          {showWalls ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          <span>Walls</span>
        </button>

        {showWalls && (
          <select
            value={wallFilterMode}
            onChange={(e) =>
              setWallFilterMode(e.target.value as 'all' | 'hide_exterior' | 'selected_room')
            }
            className="px-2 py-1.5 rounded-lg text-xs font-medium bg-white/90 text-[#1F1E1C] border border-[#E6E0D6] backdrop-blur-md cursor-pointer"
            title="Wall Visibility Filter"
          >
            <option value="all">All Walls</option>
            <option value="hide_exterior">Hide Exterior</option>
            <option value="selected_room">Selected Room Only</option>
          </select>
        )}

        {hiddenWallIds.length > 0 && (
          <button
            onClick={resetHiddenWalls}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/90 text-[#9A7B56] border border-[#E6E0D6] hover:bg-white cursor-pointer"
            title="Restore hidden walls"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Restore ({hiddenWallIds.length})</span>
          </button>
        )}
        </div>
      </div>

      {/* Walkthrough Hint + Guided House Tour Bar + Mobile Joystick */}
      {cameraMode === 'walkthrough' && (
        <>
          {isTouring ? (
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 bg-[#202B30]/92 text-white text-xs px-3 py-1.5 rounded-full backdrop-blur-md shadow-lg">
              <button
                onClick={() => {
                  const idx = Math.max(0, floorPlan.rooms.findIndex((r) => r.id === selectedRoomId));
                  const prev = floorPlan.rooms[(idx - 1 + floorPlan.rooms.length) % floorPlan.rooms.length];
                  if (prev) selectRoom(prev.id, false);
                }}
                className="p-1 hover:bg-white/15 rounded-full cursor-pointer"
                title="Previous Room"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="font-medium px-1">
                {(() => {
                  const r = floorPlan.rooms.find((rm) => rm.id === selectedRoomId) ?? floorPlan.rooms[0];
                  if (!r) return 'House Tour';
                  const assign = surfaceAssignments[`${r.id}::floor`];
                  const tile = assign ? getTileById(assign.tileId) : null;
                  return `${getDisplayRoomName(r, floorPlan.rooms)} (${r.areaSqM.toFixed(1)} m²)${tile ? ` · ${tile.name}` : ''}`;
                })()}
              </span>
              <button
                onClick={() => {
                  const idx = Math.max(0, floorPlan.rooms.findIndex((r) => r.id === selectedRoomId));
                  const next = floorPlan.rooms[(idx + 1) % floorPlan.rooms.length];
                  if (next) selectRoom(next.id, false);
                }}
                className="p-1 hover:bg-white/15 rounded-full cursor-pointer"
                title="Next Room"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setIsTouring(false)}
                className="p-1 hover:bg-white/15 rounded-full text-red-300 cursor-pointer"
                title="Stop Tour (Manual Walk)"
              >
                <Square className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 bg-[#202B30]/90 text-white text-xs px-3.5 py-1.5 rounded-full backdrop-blur-md pointer-events-none">
              WASD / Arrows to walk · Space to jump · Shift to sprint · Drag to look · Click doors/windows · Esc to exit
            </div>
          )}

          {/* Touch / Mobile Virtual Joystick */}
          <div
            onPointerDown={handleJoystickPointerMove}
            onPointerMove={handleJoystickPointerMove}
            onPointerUp={resetJoystick}
            onPointerCancel={resetJoystick}
            className="md:hidden absolute bottom-14 left-4 z-20 w-24 h-24 rounded-full bg-white/60 backdrop-blur-md border border-[#1F1E1C]/20 flex items-center justify-center touch-none"
          >
            <div
              className="w-10 h-10 rounded-full bg-[#1F1E1C]/80 shadow-md transition-transform duration-75"
              style={{ transform: `translate(${joyOffset.x}px, ${joyOffset.y}px)` }}
            />
          </div>
        </>
      )}
    </div>
  );
};
