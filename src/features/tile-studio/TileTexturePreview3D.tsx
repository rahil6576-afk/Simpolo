import React, { useMemo } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { ContactShadows, Environment, OrbitControls } from '@react-three/drei';
import { getTileTextures } from '../../engine/materials/tileTextureEngine';
import type { TileLayoutMode, TileProduct } from '../../types';

interface TileTexturePreview3DProps {
  tile: TileProduct;
  layout: TileLayoutMode;
  groutColor: string;
  groutWidthMm: number;
  rotationDeg: number;
  offsetX: number;
  offsetY: number;
  patternOffsetRatio: number;
  mode: 'both' | 'plane' | 'sphere';
}

const PreviewMeshes: React.FC<TileTexturePreview3DProps> = ({
  tile,
  layout,
  groutColor,
  groutWidthMm,
  rotationDeg,
  offsetX,
  offsetY,
  patternOffsetRatio,
  mode,
}) => {
  const textures = useMemo(
    () =>
      getTileTextures(tile, {
        layout,
        rotationDeg,
        groutWidthMm,
        groutColor,
        finishOverride: 'default',
        tileSpacingMm: groutWidthMm,
        patternOffsetRatio,
        offsetX,
        offsetY,
      }),
    [tile, layout, groutColor, groutWidthMm, rotationDeg, offsetX, offsetY, patternOffsetRatio]
  );

  // Build 2.4m x 2.4m plane with world-meter UVs so 600x600mm repeats 4x4 times accurately
  const planeGeo = useMemo(() => {
    const geo = new THREE.PlaneGeometry(2.4, 2.4);
    const uv = geo.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * 2.4, uv.getY(i) * 2.4);
    }
    uv.needsUpdate = true;
    return geo;
  }, []);

  return (
    <group>
      {(mode === 'both' || mode === 'plane') && (
        <mesh
          geometry={planeGeo}
          position={[mode === 'both' ? -0.65 : 0, 0, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          receiveShadow
        >
          <meshStandardMaterial
            map={textures.map}
            bumpMap={textures.bumpMap}
            bumpScale={tile.textureConfig?.bumpScale ?? 0.01}
            roughness={textures.roughness}
            metalness={textures.metalness}
          />
        </mesh>
      )}
      {(mode === 'both' || mode === 'sphere') && (
        <mesh position={[mode === 'both' ? 1.05 : 0, 0.55, 0]} castShadow receiveShadow>
          <sphereGeometry args={[0.52, 48, 48]} />
          <meshStandardMaterial
            map={textures.map}
            bumpMap={textures.bumpMap}
            bumpScale={tile.textureConfig?.bumpScale ?? 0.01}
            roughness={textures.roughness}
            metalness={textures.metalness}
          />
        </mesh>
      )}
    </group>
  );
};

export const TileTexturePreview3D: React.FC<TileTexturePreview3DProps> = (props) => {
  return (
    <div className="w-full h-72 rounded-xl overflow-hidden border border-[#E3E5E0] bg-[#F4F3EE] relative">
      <Canvas shadows dpr={[1, 2]} camera={{ position: [0.4, 2.1, 2.9], fov: 40 }}>
        <color attach="background" args={['#F4F3EE']} />
        <ambientLight intensity={0.45} />
        <directionalLight position={[4, 6, 4]} intensity={1.15} castShadow />
        <Environment preset="apartment" environmentIntensity={0.45} />
        <PreviewMeshes {...props} />
        <ContactShadows position={[0, -0.002, 0]} opacity={0.28} scale={6} blur={2.2} />
        <OrbitControls enableDamping dampingFactor={0.08} minDistance={1.2} maxDistance={6} />
      </Canvas>
      <div className="absolute bottom-2.5 left-3 px-2.5 py-1 rounded-md bg-white/90 border border-[#E3E5E0] text-[10.5px] text-[#202A2A] font-mono-tech">
        Real Scale: {props.tile.widthMm} × {props.tile.heightMm} mm · 2.4m × 2.4m sample
      </div>
    </div>
  );
};
