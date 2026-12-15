import React, { useRef, useState } from 'react';
import { ArrowRight, Check, Compass, FolderOpen, Grid2x2, Layers, Pencil, Ruler, Sparkles, Trash2 } from 'lucide-react';
import { GlbPreviewModal } from '../features/three-d-viewer/GlbPreviewModal';
import { useAppStore } from '../store/useAppStore';

export const LandingPage: React.FC = () => {
  const setPage = useAppStore((s) => s.setPage);
  const enterDemoMode = useAppStore((s) => s.enterDemoMode);
  const savedDesigns = useAppStore((s) => s.savedDesigns);
  const restoreDesign = useAppStore((s) => s.restoreDesign);
  const renameDesign = useAppStore((s) => s.renameDesign);
  const deleteDesign = useAppStore((s) => s.deleteDesign);
  const glbInputRef = useRef<HTMLInputElement>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editProjectName, setEditProjectName] = useState('');
  const [editImageName, setEditImageName] = useState('');
  const [openedGlb, setOpenedGlb] = useState<{
    blobUrl: string;
    sizeBytes: number;
    fileName: string;
  } | null>(null);

  const handleOpenGlbFile = (file: File | null) => {
    if (!file) return;
    setOpenedGlb({
      blobUrl: URL.createObjectURL(file),
      sizeBytes: file.size,
      fileName: file.name,
    });
  };

  return (
    <div className="min-h-screen bg-[#F4F3EE] text-[#202A2A] flex flex-col">
      {/* Minimal Architectural Header */}
      <header className="border-b border-[#E3E5E0] bg-white/90 backdrop-blur-md sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-6 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-[#202B30] text-white flex items-center justify-center text-xs font-semibold tracking-tight">
              TV
            </div>
            <div>
              <span className="font-semibold tracking-wider text-xs text-[#202A2A]">TILEVISION</span>
              <span className="text-[11px] text-[#2C9B70] font-mono-tech ml-1.5">3D</span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <input
              ref={glbInputRef}
              type="file"
              accept=".glb,.gltf"
              className="hidden"
              onChange={(e) => handleOpenGlbFile(e.target.files?.[0] ?? null)}
            />
            <button
              onClick={() => glbInputRef.current?.click()}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#78827D] hover:text-[#202A2A] px-2.5 py-1.5 transition-colors cursor-pointer"
              title="Open a downloaded .glb 3D model"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#3978D5]" />
              Open .GLB
            </button>
            <button
              onClick={() => setPage('tile-studio')}
              className="text-xs font-medium text-[#3978D5] hover:text-[#202A2A] px-3 py-1.5 transition-colors cursor-pointer"
            >
              Tile Studio
            </button>
            <button
              onClick={enterDemoMode}
              className="text-xs font-medium text-[#78827D] hover:text-[#202A2A] px-3 py-1.5 transition-colors cursor-pointer"
            >
              Explore Demo
            </button>
            <button
              onClick={() => setPage('upload')}
              className="text-xs font-medium bg-[#202B30] text-white px-4 py-2 rounded-md hover:bg-[#2C3A40] transition-colors cursor-pointer"
            >
              Start Designing
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <main className="flex-1 max-w-7xl mx-auto w-full px-6 py-12 lg:py-20 grid lg:grid-cols-12 gap-12 items-center">
        <div className="lg:col-span-6 space-y-7">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#F3EFE7] border border-[#E6E0D6] text-xs text-[#7D6140] font-medium">
            <Sparkles className="w-3.5 h-3.5 text-[#9A7B56]" />
            <span>2D Floor Plan to Interactive 3D Tile Studio</span>
          </div>

          <h1 className="text-4xl sm:text-5xl leading-[1.08] tracking-tight font-semibold text-[#202A2A]">
            See Your Home in 3D. Find Your Perfect Tiles.
          </h1>

          <p className="text-base text-[#78827D] leading-relaxed max-w-xl">
            Upload your floor plan, explore your future home and experiment with beautiful
            tile designs in real time.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              onClick={() => setPage('upload')}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-[#202B30] text-white text-sm font-medium hover:bg-[#2C3A40] transition-all shadow-xs cursor-pointer"
            >
              <span>Start Designing</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              onClick={enterDemoMode}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-white border border-[#E3E5E0] text-[#202A2A] text-sm font-medium hover:border-[#3978D5] transition-all cursor-pointer"
            >
              <Compass className="w-4 h-4 text-[#3978D5]" />
              <span>Explore the Demo</span>
            </button>

            <button
              onClick={() => setPage('tile-studio')}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-white border border-[#E3E5E0] text-[#202A2A] text-sm font-medium hover:border-[#2C9B70] transition-all cursor-pointer"
            >
              <Grid2x2 className="w-4 h-4 text-[#2C9B70]" />
              <span>Tile Studio</span>
            </button>
          </div>

          {/* Precision Pillars */}
          <div className="grid grid-cols-3 gap-4 pt-6 border-t border-[#E6E0D6]">
            <div>
              <div className="text-xs font-semibold text-[#1F1E1C] flex items-center gap-1.5">
                <Ruler className="w-3.5 h-3.5 text-[#9A7B56]" />
                True-to-Scale
              </div>
              <p className="text-xs text-[#6B655E] mt-1">
                600×600mm and 600×1200mm tiles mapped in real meters.
              </p>
            </div>
            <div>
              <div className="text-xs font-semibold text-[#1F1E1C] flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-[#9A7B56]" />
                Per-Room Control
              </div>
              <p className="text-xs text-[#6B655E] mt-1">
                Independent floor & wall meshes for every room.
              </p>
            </div>
            <div>
              <div className="text-xs font-semibold text-[#1F1E1C] flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-[#9A7B56]" />
                3D Walkthrough
              </div>
              <p className="text-xs text-[#6B655E] mt-1">
                Walk through rooms, orbit, or inspect in dollhouse view.
              </p>
            </div>
          </div>
        </div>

        {/* Architectural Visual Showcase */}
        <div className="lg:col-span-6">
          <div className="relative rounded-2xl border border-[#E6E0D6] bg-white p-6 shadow-sm">
            <div className="flex items-center justify-between border-b border-[#E6E0D6] pb-3 mb-5">
              <span className="text-xs font-mono-tech text-[#6B655E]">
                ATELIER RESIDENCE · 97.2 m²
              </span>
              <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-[#F3EFE7] text-[#7D6140] font-medium">
                Live 3D Geometry
              </span>
            </div>

            {/* Clean Architectural Isometric / Blueprint Illustration */}
            <svg
              viewBox="0 0 540 360"
              className="w-full h-auto rounded-xl bg-[#FAF8F4] border border-[#E6E0D6]"
            >
              {/* Grid */}
              <defs>
                <pattern id="heroGrid" width="24" height="24" patternUnits="userSpaceOnUse">
                  <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#ECE7DD" strokeWidth="1" />
                </pattern>
              </defs>
              <rect width="540" height="360" fill="url(#heroGrid)" />

              {/* Left: 2D Floor Plan */}
              <g transform="translate(36, 44)">
                <text x="0" y="-12" className="text-[10px] fill-[#6B655E] font-mono-tech">
                  01. VERIFIED 2D PLAN
                </text>
                <rect x="0" y="0" width="115" height="96" fill="#F2EFE9" stroke="#1F1E1C" strokeWidth="2.5" />
                <rect x="115" y="0" width="90" height="88" fill="#F5F2EC" stroke="#1F1E1C" strokeWidth="2.5" />
                <rect x="0" y="96" width="66" height="84" fill="#EDEAE3" stroke="#1F1E1C" strokeWidth="2.5" />
                <rect x="66" y="96" width="49" height="84" fill="#E6E1D8" stroke="#1F1E1C" strokeWidth="2.5" />
                <rect x="115" y="88" width="45" height="44" fill="#DCD6CA" stroke="#1F1E1C" strokeWidth="2.5" />
                <polygon points="160,88 205,88 205,180 115,180 115,132 160,132" fill="#F2ECE2" stroke="#1F1E1C" strokeWidth="2.5" />
                <text x="57" y="52" textAnchor="middle" className="text-[9px] fill-[#1F1E1C] font-semibold">LIVING</text>
                <text x="160" y="48" textAnchor="middle" className="text-[9px] fill-[#1F1E1C] font-semibold">MASTER</text>
                <text x="33" y="142" textAnchor="middle" className="text-[8px] fill-[#6B655E]">DINING</text>
                <text x="90" y="142" textAnchor="middle" className="text-[8px] fill-[#6B655E]">KITCHEN</text>
              </g>

              {/* Arrow */}
              <g transform="translate(262, 130)">
                <line x1="0" y1="0" x2="36" y2="0" stroke="#9A7B56" strokeWidth="2" />
                <polygon points="36,-4 44,0 36,4" fill="#9A7B56" />
              </g>

              {/* Right: Isometric 3D House */}
              <g transform="translate(320, 62)">
                <text x="0" y="-26" className="text-[10px] fill-[#9A7B56] font-mono-tech">
                  02. 3D TILE STUDIO
                </text>
                {/* Floor diamond */}
                <polygon
                  points="95,40 185,92 95,144 5,92"
                  fill="#E8DBC7"
                  stroke="#9A7B56"
                  strokeWidth="1.5"
                />
                {/* Tile grid lines on floor */}
                <line x1="35" y1="75" x2="125" y2="127" stroke="#CBBCA5" strokeWidth="1" />
                <line x1="65" y1="57" x2="155" y2="109" stroke="#CBBCA5" strokeWidth="1" />
                <line x1="155" y1="75" x2="65" y2="127" stroke="#CBBCA5" strokeWidth="1" />
                <line x1="125" y1="57" x2="35" y2="109" stroke="#CBBCA5" strokeWidth="1" />

                {/* Back Left Wall */}
                <polygon
                  points="5,92 95,40 95,-12 5,40"
                  fill="#FAF8F4"
                  stroke="#1F1E1C"
                  strokeWidth="1.5"
                />
                {/* Back Right Wall */}
                <polygon
                  points="95,40 185,92 185,40 95,-12"
                  fill="#F0ECE3"
                  stroke="#1F1E1C"
                  strokeWidth="1.5"
                />
                {/* Window cutout */}
                <polygon
                  points="122,38 156,58 156,30 122,10"
                  fill="#CBE2EE"
                  stroke="#4A453F"
                  strokeWidth="1.2"
                />
              </g>

              {/* Bottom caption */}
              <text x="36" y="318" className="text-[11px] fill-[#6B655E]">
                Click any room floor or wall in 3D to swap marble, travertine, concrete, or wood-look porcelain.
              </text>
            </svg>

            <div className="mt-4 flex items-center justify-between text-xs text-[#6B655E]">
              <span>Supports JPG, PNG & Multi-page PDF</span>
              <button
                onClick={enterDemoMode}
                className="text-[#9A7B56] font-medium hover:underline cursor-pointer"
              >
                Open Sample Apartment →
              </button>
            </div>
          </div>
        </div>
      </main>

      {/* Previous Created / Saved Projects */}
      {savedDesigns.length > 0 && (
        <section className="max-w-7xl mx-auto w-full px-6 pb-14">
          <div className="bg-white border border-[#E3E5E0] rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#202A2A]">
                  Saved 3D Planner Projects ({savedDesigns.length})
                </h2>
                <p className="text-xs text-[#78827D]">
                  Open, rename, or manage your previously saved floor plans and tile designs.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {savedDesigns.map((proj) => (
                <div
                  key={proj.id}
                  className="p-4 rounded-xl border border-[#E3E5E0] bg-[#F4F3EE]/60 flex flex-col justify-between gap-3"
                >
                  {editingId === proj.id ? (
                    <div className="space-y-2 text-xs">
                      <input
                        type="text"
                        value={editProjectName}
                        onChange={(e) => setEditProjectName(e.target.value)}
                        placeholder="Project Name"
                        className="w-full px-2.5 py-1.5 rounded border border-[#3978D5] bg-white"
                      />
                      <input
                        type="text"
                        value={editImageName}
                        onChange={(e) => setEditImageName(e.target.value)}
                        placeholder="Image Name"
                        className="w-full px-2.5 py-1.5 rounded border border-[#E3E5E0] bg-white"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          onClick={() => setEditingId(null)}
                          className="px-2 py-1 rounded border border-[#E3E5E0] text-[#78827D] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={() => {
                            renameDesign(proj.id, editProjectName, editImageName);
                            setEditingId(null);
                          }}
                          className="px-2.5 py-1 rounded bg-[#2C9B70] text-white font-medium flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                          Save
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div>
                        <div className="text-sm font-semibold text-[#202A2A] truncate">
                          {proj.name}
                        </div>
                        {proj.imageName && (
                          <div className="text-[11px] text-[#78827D] truncate mt-0.5">
                            Image: {proj.imageName}
                          </div>
                        )}
                        <div className="text-[10.5px] text-[#78827D] mt-1 font-mono-tech">
                          {new Date(proj.createdAt).toLocaleDateString()} ·{' '}
                          {proj.floorPlan?.rooms.length ?? Object.keys(proj.assignments).length} spaces
                        </div>
                      </div>
                      <div className="flex items-center gap-2 pt-2 border-t border-[#E3E5E0]">
                        <button
                          onClick={() => restoreDesign(proj.id)}
                          className="flex-1 py-1.5 px-3 rounded-md bg-[#202B30] text-white text-xs font-medium hover:bg-[#2C9B70] cursor-pointer"
                        >
                          Open Project
                        </button>
                        <button
                          onClick={() => {
                            setEditingId(proj.id);
                            setEditProjectName(proj.name);
                            setEditImageName(proj.imageName ?? '');
                          }}
                          className="p-1.5 rounded-md border border-[#E3E5E0] bg-white text-[#78827D] hover:text-[#202A2A] cursor-pointer"
                          title="Rename project or image"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => deleteDesign(proj.id)}
                          className="p-1.5 rounded-md border border-[#E3E5E0] bg-white text-[#D95C58] hover:bg-[#D95C58]/10 cursor-pointer"
                          title="Delete saved project"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {openedGlb && (
        <GlbPreviewModal
          blobUrl={openedGlb.blobUrl}
          sizeBytes={openedGlb.sizeBytes}
          fileName={openedGlb.fileName}
          onClose={() => {
            URL.revokeObjectURL(openedGlb.blobUrl);
            setOpenedGlb(null);
          }}
        />
      )}
    </div>
  );
};
