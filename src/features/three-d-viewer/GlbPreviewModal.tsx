import React, { Suspense, useEffect, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Center, OrbitControls, useGLTF } from '@react-three/drei';
import { Download, FolderOpen, Globe, X } from 'lucide-react';
import { exportHouseToStandaloneHTML } from '../../engine/geometry/glbExporter';

interface GlbModelProps {
  url: string;
}

const GlbModel: React.FC<GlbModelProps> = ({ url }) => {
  const { scene } = useGLTF(url);
  useEffect(() => {
    return () => {
      useGLTF.clear(url);
    };
  }, [url]);
  return (
    <Center>
      <primitive object={scene} />
    </Center>
  );
};

interface GlbPreviewModalProps {
  blobUrl: string;
  sizeBytes: number;
  fileName: string;
  onClose: () => void;
}

export const GlbPreviewModal: React.FC<GlbPreviewModalProps> = ({
  blobUrl,
  sizeBytes,
  fileName,
  onClose,
}) => {
  const [activeUrl, setActiveUrl] = useState(blobUrl);
  const [activeName, setActiveName] = useState(fileName);
  const [activeBytes, setActiveBytes] = useState(sizeBytes);
  const customUrlRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (customUrlRef.current) URL.revokeObjectURL(customUrlRef.current);
    };
  }, []);

  const handleDownloadGlb = () => {
    const link = document.createElement('a');
    link.href = activeUrl;
    link.download = activeName;
    link.click();
  };

  const handleDownloadHtml = () => {
    const htmlName = activeName.replace(/\.glb$/i, '') + '-viewer.html';
    void exportHouseToStandaloneHTML(activeUrl, htmlName);
  };

  const handleOpenLocalGlb = (file: File | null) => {
    if (!file) return;
    if (customUrlRef.current) URL.revokeObjectURL(customUrlRef.current);
    const url = URL.createObjectURL(file);
    customUrlRef.current = url;
    setActiveUrl(url);
    setActiveName(file.name);
    setActiveBytes(file.size);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-[#E3E5E0] rounded-2xl w-full max-w-4xl h-[78vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="px-5 py-3.5 border-b border-[#E3E5E0] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#202A2A]">3D Model Viewer</h3>
            <p className="text-[11px] text-[#78827D] font-mono-tech">
              {activeName} · {(activeBytes / 1024).toFixed(1)} KB
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".glb,.gltf"
              className="hidden"
              onChange={(e) => handleOpenLocalGlb(e.target.files?.[0] ?? null)}
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#E3E5E0] text-xs font-medium text-[#202A2A] hover:bg-[#F4F3EE] cursor-pointer"
              title="Open any saved .glb file from your computer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#3978D5]" />
              Open .GLB
            </button>
            <button
              onClick={handleDownloadHtml}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#2C9B70] text-white text-xs font-medium hover:bg-[#24825D] cursor-pointer"
              title="Download a self-contained HTML file that opens in any browser with no extra app"
            >
              <Globe className="w-3.5 h-3.5" />
              Save Browser 3D (.html)
            </button>
            <button
              onClick={handleDownloadGlb}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#202B30] text-white text-xs font-medium hover:bg-[#2C3A40] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download .GLB
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-md border border-[#E3E5E0] text-[#78827D] hover:text-[#202A2A] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 bg-[#F4F3EE]">
          <Canvas camera={{ position: [8, 9, 8], fov: 45 }}>
            <color attach="background" args={['#F4F3EE']} />
            <ambientLight intensity={1} />
            <directionalLight position={[5, 10, 5]} intensity={1.1} />
            <Suspense fallback={null}>
              <GlbModel url={activeUrl} />
            </Suspense>
            <OrbitControls enableDamping dampingFactor={0.08} />
          </Canvas>
        </div>
      </div>
    </div>
  );
};
