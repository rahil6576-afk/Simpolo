import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { resolveWalkthroughCollision } from '../../engine/navigation/collision';
import { useAppStore } from '../../store/useAppStore';
import { computePolygonBounds, computePolygonCentroid, getFloorPlanCenter } from '../../utils/geometry2d';

interface CameraControllerProps {
  mobileMoveRef: React.MutableRefObject<{ x: number; y: number }>;
}

export const CameraController: React.FC<CameraControllerProps> = ({ mobileMoveRef }) => {
  const orbitRef = useRef<OrbitControlsImpl>(null);
  const { camera, gl } = useThree();

  const floorPlan = useAppStore((s) => s.floorPlan);
  const cameraMode = useAppStore((s) => s.cameraMode);
  const isTouring = useAppStore((s) => s.isTouring);
  const setIsTouring = useAppStore((s) => s.setIsTouring);
  const selectedRoomId = useAppStore((s) => s.selectedRoomId);
  const selectRoom = useAppStore((s) => s.selectRoom);
  const cameraFitCounter = useAppStore((s) => s.cameraFitCounter);
  const setCameraMode = useAppStore((s) => s.setCameraMode);
  const cameraTargetRoomId = useAppStore((s) => s.cameraTargetRoomId);
  const clearCameraTarget = useAppStore((s) => s.clearCameraTarget);

  const keysRef = useRef<Record<string, boolean>>({});
  const isDraggingLook = useRef(false);
  const lastPointer = useRef({ x: 0, y: 0 });
  const yawPitch = useRef({ yaw: -Math.PI / 4, pitch: -0.05 });
  const verticalRef = useRef({ y: 1.65, vy: 0 });

  // Smooth transition target
  const transitionGoal = useRef<{
    pos: THREE.Vector3;
    lookAt: THREE.Vector3;
    active: boolean;
  }>({
    pos: new THREE.Vector3(),
    lookAt: new THREE.Vector3(),
    active: false,
  });

  // React to cameraMode changes with dynamic bounding-box framing
  useEffect(() => {
    const pts = [
      ...floorPlan.rooms.flatMap((r) => r.polygon),
      ...floorPlan.walls.flatMap((w) => [w.start, w.end]),
    ];
    const bounds = computePolygonBounds(pts);
    const span = Math.max(8, bounds.width, bounds.length);
    const [cx, cz] = getFloorPlanCenter(floorPlan.rooms, floorPlan.walls);

    if (cameraMode === 'dollhouse') {
      transitionGoal.current = {
        pos: new THREE.Vector3(cx + span * 0.95, span * 1.05, cz + span * 1.05),
        lookAt: new THREE.Vector3(cx, 0.4, cz),
        active: true,
      };
    } else if (cameraMode === 'topdown') {
      transitionGoal.current = {
        pos: new THREE.Vector3(cx, span * 1.55, cz + 0.01),
        lookAt: new THREE.Vector3(cx, 0, cz),
        active: true,
      };
    } else if (cameraMode === 'orbit') {
      transitionGoal.current = {
        pos: new THREE.Vector3(cx + span * 0.72, span * 0.58, cz + span * 0.8),
        lookAt: new THREE.Vector3(cx, 0.8, cz),
        active: true,
      };
    } else if (cameraMode === 'walkthrough') {
      const selectedId = useAppStore.getState().selectedRoomId;
      const entranceRoom = floorPlan.rooms.find(
        (r) => r.category === 'hallway' || /foyer|vestibule|entry/i.test(r.name)
      );
      const room =
        floorPlan.rooms.find((r) => r.id === selectedId) ?? entranceRoom ?? floorPlan.rooms[0];
      const [rx, rz] = room ? computePolygonCentroid(room.polygon) : [cx, cz];
      camera.position.set(rx, 1.65, rz);
      yawPitch.current = { yaw: 0, pitch: -0.04 };
      transitionGoal.current.active = false;
    }
  }, [cameraMode, cameraFitCounter, floorPlan, camera]);

  // React to room jump clicks
  useEffect(() => {
    if (!cameraTargetRoomId) return;
    const room = floorPlan.rooms.find((r) => r.id === cameraTargetRoomId);
    if (!room) {
      clearCameraTarget();
      return;
    }
    const [rx, rz] = computePolygonCentroid(room.polygon);
    const roomSpan = Math.max(4.5, room.width, room.length);
    if (cameraMode === 'walkthrough') {
      if (!isTouring) {
        camera.position.set(rx, 1.65, rz);
      }
    } else {
      transitionGoal.current = {
        pos: new THREE.Vector3(rx, Math.max(6.5, roomSpan * 1.65), rz + 0.01),
        lookAt: new THREE.Vector3(rx, 0, rz),
        active: true,
      };
    }
    clearCameraTarget();
  }, [cameraTargetRoomId, floorPlan.rooms, cameraMode, isTouring, camera, clearCameraTarget]);

  // Guided House Tour auto-advance timer
  useEffect(() => {
    if (!isTouring || cameraMode !== 'walkthrough' || floorPlan.rooms.length <= 1) return;
    const timer = setInterval(() => {
      const rooms = useAppStore.getState().floorPlan.rooms;
      const curId = useAppStore.getState().selectedRoomId;
      const idx = Math.max(0, rooms.findIndex((r) => r.id === curId));
      const nextRoom = rooms[(idx + 1) % rooms.length];
      if (nextRoom) selectRoom(nextRoom.id, false);
    }, 4500);
    return () => clearInterval(timer);
  }, [isTouring, cameraMode, floorPlan.rooms.length, selectRoom]);

  // Keyboard & mouse-look listeners for walkthrough
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      keysRef.current[e.code] = true;
      if (e.code === 'Escape' && useAppStore.getState().cameraMode === 'walkthrough') {
        setCameraMode('dollhouse');
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current[e.code] = false;
    };

    const dom = gl.domElement;
    const onPointerDown = (e: PointerEvent) => {
      if (useAppStore.getState().cameraMode !== 'walkthrough') return;
      isDraggingLook.current = true;
      lastPointer.current = { x: e.clientX, y: e.clientY };
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!isDraggingLook.current || useAppStore.getState().cameraMode !== 'walkthrough') return;
      const dx = e.clientX - lastPointer.current.x;
      const dy = e.clientY - lastPointer.current.y;
      lastPointer.current = { x: e.clientX, y: e.clientY };
      yawPitch.current.yaw -= dx * 0.004;
      yawPitch.current.pitch = Math.max(
        -Math.PI / 2.4,
        Math.min(Math.PI / 2.4, yawPitch.current.pitch - dy * 0.004)
      );
    };
    const onPointerUp = () => {
      isDraggingLook.current = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [gl, setCameraMode]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);

    if (cameraMode === 'walkthrough') {
      if (isTouring) {
        const targetRoom =
          floorPlan.rooms.find((r) => r.id === selectedRoomId) ?? floorPlan.rooms[0];
        if (targetRoom) {
          const [tx, tz] = computePolygonCentroid(targetRoom.polygon);
          const goalPos = new THREE.Vector3(tx, 1.65, tz);
          camera.position.lerp(goalPos, 0.045);
          // Gently rotate yaw toward movement direction
          const dx = tx - camera.position.x;
          const dz = tz - camera.position.z;
          if (Math.hypot(dx, dz) > 0.25) {
            const targetYaw = Math.atan2(-dx, -dz);
            yawPitch.current.yaw += (targetYaw - yawPitch.current.yaw) * 0.04;
          } else {
            yawPitch.current.yaw += 0.22 * dt;
          }
          yawPitch.current.pitch = -0.14;
        }
      }

      // Apply yaw/pitch
      const euler = new THREE.Euler(yawPitch.current.pitch, yawPitch.current.yaw, 0, 'YXZ');
      camera.quaternion.setFromEuler(euler);

      const forward = new THREE.Vector3(0, 0, -1).applyEuler(
        new THREE.Euler(0, yawPitch.current.yaw, 0)
      );
      const right = new THREE.Vector3(1, 0, 0).applyEuler(
        new THREE.Euler(0, yawPitch.current.yaw, 0)
      );

      let moveZ = 0;
      let moveX = 0;
      const keys = keysRef.current;
      if (keys['KeyW'] || keys['ArrowUp']) moveZ += 1;
      if (keys['KeyS'] || keys['ArrowDown']) moveZ -= 1;
      if (keys['KeyD'] || keys['ArrowRight']) moveX += 1;
      if (keys['KeyA'] || keys['ArrowLeft']) moveX -= 1;

      // Mobile joystick input
      moveX += mobileMoveRef.current.x;
      moveZ -= mobileMoveRef.current.y;

      if (Math.abs(moveX) > 0.01 || Math.abs(moveZ) > 0.01) {
        if (isTouring) setIsTouring(false);
        const sprinting = keys['ShiftLeft'] || keys['ShiftRight'];
        const speed = (sprinting ? 5.8 : 3.2) * dt;
        const deltaVec = new THREE.Vector3()
          .addScaledVector(forward, moveZ)
          .addScaledVector(right, moveX)
          .normalize()
          .multiplyScalar(speed);

        const nextPos = resolveWalkthroughCollision(
          [camera.position.x, camera.position.z],
          [camera.position.x + deltaVec.x, camera.position.z + deltaVec.z],
          floorPlan.walls,
          floorPlan.openings,
          0.28,
          useAppStore.getState().closedDoorIds
        );

        camera.position.x = nextPos[0];
        camera.position.z = nextPos[1];
      }

      // Jump physics (Spacebar)
      if (keysRef.current['Space'] && verticalRef.current.y <= 1.66) {
        verticalRef.current.vy = 5.4;
      }
      if (verticalRef.current.y > 1.65 || verticalRef.current.vy !== 0) {
        verticalRef.current.vy -= 18 * dt;
        verticalRef.current.y += verticalRef.current.vy * dt;
        if (verticalRef.current.y <= 1.65) {
          verticalRef.current.y = 1.65;
          verticalRef.current.vy = 0;
        }
      }
      camera.position.y = verticalRef.current.y;
      return;
    }

    // Smooth camera transition for orbit/topdown/dollhouse
    if (transitionGoal.current.active && orbitRef.current) {
      camera.position.lerp(transitionGoal.current.pos, 0.12);
      orbitRef.current.target.lerp(transitionGoal.current.lookAt, 0.12);
      orbitRef.current.update();
      if (camera.position.distanceTo(transitionGoal.current.pos) < 0.05) {
        transitionGoal.current.active = false;
      }
    }
  });

  const allPts = [
    ...floorPlan.rooms.flatMap((r) => r.polygon),
    ...floorPlan.walls.flatMap((w) => [w.start, w.end]),
  ];
  const sceneBounds = computePolygonBounds(allPts);
  const sceneSpan = Math.max(10, sceneBounds.width, sceneBounds.length);
  const dynamicMaxDistance = Math.max(100, sceneSpan * 4.5);

  if (cameraMode === 'walkthrough') {
    return null;
  }

  return (
    <OrbitControls
      ref={orbitRef}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      maxPolarAngle={cameraMode === 'topdown' ? 0.05 : Math.PI / 2 - 0.04}
      minDistance={1.5}
      maxDistance={dynamicMaxDistance}
    />
  );
};
