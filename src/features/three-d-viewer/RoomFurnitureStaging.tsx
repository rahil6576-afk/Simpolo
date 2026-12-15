import React from 'react';
import type { RoomData } from '../../types';
import { computePolygonBounds, computePolygonCentroid } from '../../utils/geometry2d';

interface RoomFurnitureStagingProps {
  rooms: RoomData[];
}

const BedGroup: React.FC<{ scale: number }> = ({ scale }) => (
  <group scale={[scale, 1, scale]}>
    {/* Area Rug */}
    <mesh position={[0, 0.008, 0.15]} receiveShadow>
      <boxGeometry args={[2.5, 0.014, 2.3]} />
      <meshStandardMaterial color="#8E9092" roughness={0.95} />
    </mesh>
    {/* Bed Frame */}
    <mesh position={[0, 0.16, 0]} castShadow receiveShadow>
      <boxGeometry args={[1.75, 0.3, 2.05]} />
      <meshStandardMaterial color="#D8D4CE" roughness={0.8} />
    </mesh>
    {/* Headboard */}
    <mesh position={[0, 0.55, -0.98]} castShadow receiveShadow>
      <boxGeometry args={[1.82, 0.95, 0.09]} />
      <meshStandardMaterial color="#6D675F" roughness={0.75} />
    </mesh>
    {/* Mattress & Duvet */}
    <mesh position={[0, 0.36, 0.05]} castShadow receiveShadow>
      <boxGeometry args={[1.65, 0.18, 1.9]} />
      <meshStandardMaterial color="#EAE8E4" roughness={0.9} />
    </mesh>
    {/* Throw Blanket */}
    <mesh position={[0, 0.46, 0.48]} castShadow>
      <boxGeometry args={[1.68, 0.04, 0.92]} />
      <meshStandardMaterial color="#737578" roughness={0.92} />
    </mesh>
    {/* Pillows */}
    <mesh position={[-0.4, 0.49, -0.72]} castShadow>
      <boxGeometry args={[0.62, 0.12, 0.38]} />
      <meshStandardMaterial color="#F5F4F0" roughness={0.88} />
    </mesh>
    <mesh position={[0.4, 0.49, -0.72]} castShadow>
      <boxGeometry args={[0.62, 0.12, 0.38]} />
      <meshStandardMaterial color="#F5F4F0" roughness={0.88} />
    </mesh>
    {/* Nightstands */}
    <mesh position={[-1.15, 0.24, -0.78]} castShadow receiveShadow>
      <boxGeometry args={[0.44, 0.48, 0.42]} />
      <meshStandardMaterial color="#2C2C2E" roughness={0.55} />
    </mesh>
    <mesh position={[1.15, 0.24, -0.78]} castShadow receiveShadow>
      <boxGeometry args={[0.44, 0.48, 0.42]} />
      <meshStandardMaterial color="#2C2C2E" roughness={0.55} />
    </mesh>
  </group>
);

const LivingGroup: React.FC<{ scale: number }> = ({ scale }) => (
  <group scale={[scale, 1, scale]}>
    {/* Woven Area Rug */}
    <mesh position={[0, 0.008, 0]} receiveShadow>
      <boxGeometry args={[2.8, 0.014, 2.2]} />
      <meshStandardMaterial color="#7E8082" roughness={0.96} />
    </mesh>
    {/* Main Sofa */}
    <mesh position={[0, 0.22, -0.75]} castShadow receiveShadow>
      <boxGeometry args={[2.3, 0.42, 0.85]} />
      <meshStandardMaterial color="#C8C1B6" roughness={0.88} />
    </mesh>
    {/* Sofa Backrest */}
    <mesh position={[0, 0.54, -1.08]} castShadow>
      <boxGeometry args={[2.3, 0.44, 0.18]} />
      <meshStandardMaterial color="#BEB6AA" roughness={0.88} />
    </mesh>
    {/* Coffee Table */}
    <mesh position={[0, 0.21, 0.25]} castShadow receiveShadow>
      <cylinderGeometry args={[0.48, 0.48, 0.05, 24]} />
      <meshStandardMaterial color="#222325" roughness={0.35} metalness={0.2} />
    </mesh>
    <mesh position={[0, 0.1, 0.25]} castShadow>
      <cylinderGeometry args={[0.14, 0.18, 0.2, 16]} />
      <meshStandardMaterial color="#222325" roughness={0.4} />
    </mesh>
  </group>
);

const DiningGroup: React.FC<{ scale: number }> = ({ scale }) => (
  <group scale={[scale, 1, scale]}>
    {/* Marble-top Dining Table */}
    <mesh position={[0, 0.74, 0]} castShadow receiveShadow>
      <boxGeometry args={[1.65, 0.05, 0.95]} />
      <meshStandardMaterial color="#ECEAE4" roughness={0.25} />
    </mesh>
    <mesh position={[-0.62, 0.36, 0]} castShadow>
      <boxGeometry args={[0.08, 0.72, 0.6]} />
      <meshStandardMaterial color="#2B2C2E" roughness={0.5} />
    </mesh>
    <mesh position={[0.62, 0.36, 0]} castShadow>
      <boxGeometry args={[0.08, 0.72, 0.6]} />
      <meshStandardMaterial color="#2B2C2E" roughness={0.5} />
    </mesh>
    {/* 4 Chairs */}
    {[-0.42, 0.42].map((x) =>
      [-0.65, 0.65].map((z) => (
        <group key={`${x}_${z}`} position={[x, 0, z]}>
          <mesh position={[0, 0.44, 0]} castShadow>
            <boxGeometry args={[0.42, 0.05, 0.42]} />
            <meshStandardMaterial color="#D6D2CA" roughness={0.75} />
          </mesh>
          <mesh position={[0, 0.65, z > 0 ? 0.18 : -0.18]} castShadow>
            <boxGeometry args={[0.42, 0.4, 0.05]} />
            <meshStandardMaterial color="#353638" roughness={0.6} />
          </mesh>
        </group>
      ))
    )}
  </group>
);

const KitchenGroup: React.FC<{ scale: number }> = ({ scale }) => (
  <group scale={[scale, 1, scale]}>
    {/* Base Counter */}
    <mesh position={[0, 0.44, -0.55]} castShadow receiveShadow>
      <boxGeometry args={[2.1, 0.88, 0.62]} />
      <meshStandardMaterial color="#3A3C3F" roughness={0.55} />
    </mesh>
    {/* Stone Countertop */}
    <mesh position={[0, 0.89, -0.55]} castShadow receiveShadow>
      <boxGeometry args={[2.14, 0.04, 0.65]} />
      <meshStandardMaterial color="#F0EEE9" roughness={0.25} />
    </mesh>
    {/* Sink */}
    <mesh position={[-0.45, 0.915, -0.55]}>
      <boxGeometry args={[0.52, 0.02, 0.4]} />
      <meshStandardMaterial color="#AEB4B8" roughness={0.2} metalness={0.75} />
    </mesh>
    {/* Cooktop */}
    <mesh position={[0.52, 0.915, -0.55]}>
      <boxGeometry args={[0.58, 0.02, 0.44]} />
      <meshStandardMaterial color="#1E1F21" roughness={0.15} metalness={0.2} />
    </mesh>
  </group>
);

const BathroomGroup: React.FC<{ scale: number }> = ({ scale }) => (
  <group scale={[scale, 1, scale]}>
    {/* Vanity */}
    <mesh position={[-0.45, 0.42, -0.35]} castShadow receiveShadow>
      <boxGeometry args={[0.75, 0.82, 0.48]} />
      <meshStandardMaterial color="#D8D4CC" roughness={0.6} />
    </mesh>
    {/* Basin */}
    <mesh position={[-0.45, 0.86, -0.35]} castShadow>
      <cylinderGeometry args={[0.18, 0.14, 0.08, 20]} />
      <meshStandardMaterial color="#FFFFFF" roughness={0.15} />
    </mesh>
    {/* WC */}
    <mesh position={[0.45, 0.22, -0.3]} castShadow>
      <boxGeometry args={[0.38, 0.42, 0.55]} />
      <meshStandardMaterial color="#F7F7F5" roughness={0.2} />
    </mesh>
    <mesh position={[0.45, 0.52, -0.48]} castShadow>
      <boxGeometry args={[0.38, 0.36, 0.18]} />
      <meshStandardMaterial color="#F7F7F5" roughness={0.2} />
    </mesh>
  </group>
);

const BalconyGroup: React.FC<{ scale: number }> = ({ scale }) => (
  <group scale={[scale, 1, scale]}>
    {/* Lounge Chair */}
    <mesh position={[0, 0.22, 0]} castShadow>
      <cylinderGeometry args={[0.36, 0.32, 0.42, 20]} />
      <meshStandardMaterial color="#EFECE6" roughness={0.85} />
    </mesh>
    {/* Planter */}
    <mesh position={[0.65, 0.2, 0]} castShadow>
      <cylinderGeometry args={[0.18, 0.14, 0.38, 16]} />
      <meshStandardMaterial color="#4A4D48" roughness={0.7} />
    </mesh>
    <mesh position={[0.65, 0.48, 0]} castShadow>
      <sphereGeometry args={[0.22, 12, 12]} />
      <meshStandardMaterial color="#587A46" roughness={0.85} />
    </mesh>
  </group>
);

export const RoomFurnitureStaging: React.FC<RoomFurnitureStagingProps> = ({ rooms }) => {
  return (
    <group name="architectural_staging" raycast={() => null}>
      {rooms.map((room) => {
        if (room.areaSqM < 2.2) return null;
        const [cx, cz] = computePolygonCentroid(room.polygon);
        const b = computePolygonBounds(room.polygon);
        const minSpan = Math.min(b.width, b.length);
        const scale = Math.max(0.55, Math.min(1.05, minSpan / 3.2));
        const rotateY = b.width < b.length ? Math.PI / 2 : 0;

        let content: React.ReactNode = null;
        if (room.category === 'bedroom') {
          content = <BedGroup scale={scale} />;
        } else if (room.category === 'living') {
          content = <LivingGroup scale={scale} />;
        } else if (room.category === 'dining') {
          content = <DiningGroup scale={scale} />;
        } else if (room.category === 'kitchen') {
          content = <KitchenGroup scale={scale} />;
        } else if (room.category === 'bathroom') {
          content = <BathroomGroup scale={Math.min(0.85, scale)} />;
        } else if (
          room.category === 'balcony' ||
          room.spaceType === 'open' ||
          room.name.toUpperCase().includes('BALCONY')
        ) {
          content = <BalconyGroup scale={Math.min(0.85, scale)} />;
        }

        if (!content) return null;

        return (
          <group key={`furn_${room.id}`} position={[cx, 0, cz]} rotation={[0, rotateY, 0]}>
            {content}
          </group>
        );
      })}
    </group>
  );
};
