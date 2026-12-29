import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Globe,
  Pencil,
  Search,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { TILE_CATALOG } from '../data/tileCatalog';
import { GlbPreviewModal } from '../features/three-d-viewer/GlbPreviewModal';
import { useAppStore } from '../store/useAppStore';

interface HeroSlide {
  id: string;
  eyebrow: string;
  title: string;
  subtitle: string;
  image: string;
  collectionTag: string;
  tileSpec: string;
}

const HERO_SLIDES: HeroSlide[] = [
  {
    id: 'calacatta',
    eyebrow: 'ATELIER MARBLE · 3D VISUALISATION',
    title: 'Precision Floor Planning. Authentic Simpolo Surfaces.',
    subtitle:
      'Upload any 2D floor plan to reconstruct true-to-scale 3D architecture and experience curated Simpolo collections across every floor and wall.',
    image:
      'https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=2000&q=85',
    collectionTag: 'Calacatta Oro',
    tileSpec: '600 × 1200 mm · Glossy Vitrified',
  },
  {
    id: 'travertine',
    eyebrow: 'LITHOS STONE · ARCHITECTURAL SERIES',
    title: 'Roman Travertine. Sculpted for Serene Spaces.',
    subtitle:
      'Linear vein-cut natural stone aesthetics mapped accurately in meters. Preview grout widths, layout patterns, and real daylight reflections.',
    image: '/images/hero-travertine.jpg',
    collectionTag: 'Roman Travertine',
    tileSpec: '600 × 1200 mm · Matte Stone',
  },
  {
    id: 'obsidian',
    eyebrow: 'CONTEMPORARY MONOLITH · LARGE FORMAT',
    title: 'Nero Marquina. Dramatic Architectural Depth.',
    subtitle:
      'Transform living, dining, and kitchen plans into walk-through 3D interiors with independent floor and wall surface assignments.',
    image: '/images/hero-obsidian.jpg',
    collectionTag: 'Nero Marquina',
    tileSpec: '800 × 1600 mm · Full-Body Porcelain',
  },
];

const COLLECTION_SHOWCASE = [
  {
    id: 'atelier-marble',
    name: 'Atelier Marble',
    subtitle: 'Italian-inspired large-format marble slabs',
    size: '600×1200 · 800×1600 mm',
    finish: 'Glossy & Satin',
    image:
      'https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?auto=format&fit=crop&w=1200&q=80',
  },
  {
    id: 'lithos-stone',
    name: 'Lithos Stone',
    subtitle: 'Tactile travertine & architectural sandstone',
    size: '600×600 · 600×1200 mm',
    finish: 'Matte & Textured',
    image:
      'https://images.unsplash.com/photo-1600566753086-00f18fb6b3ea?auto=format&fit=crop&w=1200&q=80',
  },
  {
    id: 'nordic-timber',
    name: 'Nordic Timber',
    subtitle: 'Warm architectural wood-look porcelain planks',
    size: '200×1200 mm',
    finish: 'Natural Matte',
    image: '/images/collection-wood.jpg',
  },
  {
    id: 'monolith-concrete',
    name: 'Monolith Concrete',
    subtitle: 'Minimalist industrial concrete & terrazzo surfaces',
    size: '600×1200 · 1200×1200 mm',
    finish: 'Honed Matte',
    image:
      'https://images.unsplash.com/photo-1600573472550-8090b5e0745e?auto=format&fit=crop&w=1200&q=80',
  },
];

const MEGA_MENU_CATEGORIES = [
  {
    title: 'Marble & Slabs',
    items: ['Calacatta Oro', 'Statuario Venato', 'Bianco Carrara', 'Nero Marquina'],
  },
  {
    title: 'Stone & Travertine',
    items: ['Roman Travertine', 'Tivoli Sandstone', 'Slate Graphite', 'Limestone Ivory'],
  },
  {
    title: 'Wood & Concrete',
    items: ['Nordic Oak', 'Smoked Walnut', 'Raw Concrete', 'Architectural Terrazzo'],
  },
  {
    title: 'Planning Tools',
    items: ['2D Blueprint Editor', '3D Walkthrough Studio', 'Tile Surface Calculator', 'GLB Exporter'],
  },
];

export const LandingPage: React.FC = () => {
  const setPage = useAppStore((s) => s.setPage);
  const enterDemoMode = useAppStore((s) => s.enterDemoMode);
  const savedDesigns = useAppStore((s) => s.savedDesigns);
  const restoreDesign = useAppStore((s) => s.restoreDesign);
  const renameDesign = useAppStore((s) => s.renameDesign);
  const deleteDesign = useAppStore((s) => s.deleteDesign);

  const glbInputRef = useRef<HTMLInputElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [activeSlide, setActiveSlide] = useState(0);
  const [megaMenuOpen, setMegaMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [carouselIdx, setCarouselIdx] = useState(0);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editProjectName, setEditProjectName] = useState('');
  const [editImageName, setEditImageName] = useState('');
  const [openedGlb, setOpenedGlb] = useState<{
    blobUrl: string;
    sizeBytes: number;
    fileName: string;
  } | null>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 48);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % HERO_SLIDES.length);
    }, 7000);
    return () => window.clearInterval(timer);
  }, []);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return TILE_CATALOG.slice(0, 6);
    return TILE_CATALOG.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.brandSeries.toLowerCase().includes(q) ||
        t.finish.toLowerCase().includes(q)
    ).slice(0, 8);
  }, [searchQuery]);

  const handleOpenGlbFile = (file: File | null) => {
    if (!file) return;
    setOpenedGlb({
      blobUrl: URL.createObjectURL(file),
      sizeBytes: file.size,
      fileName: file.name,
    });
  };

  const slide = HERO_SLIDES[activeSlide];
  const isLightHeader = scrolled || megaMenuOpen || searchOpen;

  return (
    <div className="min-h-screen bg-white text-[#141414] flex flex-col">
      <input
        ref={glbInputRef}
        type="file"
        accept=".glb,.gltf"
        className="hidden"
        onChange={(e) => handleOpenGlbFile(e.target.files?.[0] ?? null)}
      />

      {/* TWO-LEVEL SIMPOLO HEADER */}
      <header
        onMouseLeave={() => setMegaMenuOpen(false)}
        className={`fixed top-0 left-0 right-0 z-40 transition-all duration-300 ${
          isLightHeader
            ? 'bg-white text-[#141414] border-b border-[#E5E5E2]'
            : 'bg-gradient-to-b from-black/70 via-black/35 to-transparent text-white border-b border-white/15'
        }`}
      >
        {/* Level 1: Utility Row with Centered Simpolo Logo */}
        <div className="max-w-[1440px] mx-auto px-6 lg:px-10 h-14 grid grid-cols-3 items-center">
          {/* Left: Corporate / Studio links */}
          <div className="hidden md:flex items-center gap-6 text-[10px] uppercase tracking-[0.14em] font-medium">
            <button
              onClick={() => document.getElementById('collections')?.scrollIntoView({ behavior: 'smooth' })}
              className="hover:opacity-70 transition-opacity cursor-pointer"
            >
              Collections
            </button>
            <button
              onClick={() => document.getElementById('studio-workflow')?.scrollIntoView({ behavior: 'smooth' })}
              className="hover:opacity-70 transition-opacity cursor-pointer"
            >
              Architecture
            </button>
            <button
              onClick={() => glbInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 hover:opacity-70 transition-opacity cursor-pointer"
              title="Open a downloaded .glb 3D model"
            >
              <FolderOpen className="w-3 h-3" />
              Open .GLB
            </button>
          </div>
          <div className="md:hidden" />

          {/* Center: Official Simpolo Logo */}
          <button
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="flex items-center justify-center cursor-pointer"
            title="Simpolo Design Studio"
          >
            <img
              src="/images/simpolo-logo.webp"
              alt="Simpolo Tiles & Bathware"
              className={`h-8 sm:h-9 w-auto object-contain transition-all duration-300 ${
                isLightHeader ? 'invert' : ''
              }`}
            />
          </button>

          {/* Right: Search, Language, Account */}
          <div className="flex items-center justify-end gap-4 text-[10px] uppercase tracking-[0.12em]">
            <button
              onClick={() => {
                setSearchOpen((v) => !v);
                setMegaMenuOpen(false);
              }}
              className="p-1.5 hover:opacity-70 transition-opacity cursor-pointer"
              title="Search Tile Collections"
            >
              <Search className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setPage('upload')}
              className="hidden sm:inline-block hover:opacity-70 transition-opacity cursor-pointer"
            >
              Start Project
            </button>
            <span className="hidden lg:inline-flex items-center gap-1 opacity-75">
              <Globe className="w-3 h-3" />
              EN
            </span>
            <button
              onClick={() => setPage('tile-studio')}
              className="p-1.5 hover:opacity-70 transition-opacity cursor-pointer"
              title="Studio Workspace"
            >
              <User className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Fine Separator */}
        <div className={`h-px w-full ${isLightHeader ? 'bg-[#E5E5E2]' : 'bg-white/15'}`} />

        {/* Level 2: Main Application Navigation */}
        <nav className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 h-11 flex items-center justify-start sm:justify-center gap-5 sm:gap-9 text-[10px] sm:text-[11px] uppercase tracking-[0.14em] sm:tracking-[0.16em] font-medium overflow-x-auto">
          <button
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="whitespace-nowrap hover:opacity-70 transition-opacity cursor-pointer border-b border-transparent hover:border-[#C8102E] pb-0.5"
          >
            Home
          </button>
          <button
            onClick={() => setPage('upload')}
            className="whitespace-nowrap hover:opacity-70 transition-opacity cursor-pointer border-b border-transparent hover:border-[#C8102E] pb-0.5"
          >
            Floor Planner
          </button>
          <button
            onClick={() => setPage('tile-studio')}
            className="whitespace-nowrap hover:opacity-70 transition-opacity cursor-pointer border-b border-transparent hover:border-[#C8102E] pb-0.5"
          >
            Tile Studio
          </button>
          <button
            onMouseEnter={() => {
              setMegaMenuOpen(true);
              setSearchOpen(false);
            }}
            onClick={() => setMegaMenuOpen((v) => !v)}
            className="whitespace-nowrap inline-flex items-center gap-1 hover:opacity-70 transition-opacity cursor-pointer border-b border-transparent hover:border-[#C8102E] pb-0.5"
          >
            Tile Collections
            <ChevronDown className="w-3 h-3" />
          </button>
          <button
            onClick={enterDemoMode}
            className="whitespace-nowrap hover:opacity-70 transition-opacity cursor-pointer border-b border-transparent hover:border-[#C8102E] pb-0.5"
          >
            Explore Demo
          </button>
        </nav>

        {/* DARK CHARCOAL MEGA MENU */}
        {megaMenuOpen && (
          <div className="bg-[#141414] text-white border-t border-white/10">
            <div className="max-w-[1440px] mx-auto px-6 lg:px-10 py-10 grid grid-cols-1 lg:grid-cols-12 gap-10">
              <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-8">
                {MEGA_MENU_CATEGORIES.map((cat) => (
                  <div key={cat.title} className="space-y-3">
                    <div className="text-[10px] uppercase tracking-[0.18em] text-[#9A9A95] font-semibold">
                      {cat.title}
                    </div>
                    <ul className="space-y-2 text-xs text-white/85">
                      {cat.items.map((item) => (
                        <li key={item}>
                          <button
                            onClick={() => {
                              setMegaMenuOpen(false);
                              if (item.includes('Blueprint') || item.includes('GLB')) {
                                setPage('upload');
                              } else if (item.includes('Walkthrough')) {
                                enterDemoMode();
                              } else {
                                setPage('tile-studio');
                              }
                            }}
                            className="hover:text-white hover:underline underline-offset-4 transition-colors cursor-pointer text-left"
                          >
                            {item}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
              <div className="lg:col-span-5 grid grid-cols-2 gap-4">
                {COLLECTION_SHOWCASE.slice(0, 2).map((col) => (
                  <button
                    key={col.id}
                    onClick={() => {
                      setMegaMenuOpen(false);
                      setPage('tile-studio');
                    }}
                    className="group text-left cursor-pointer"
                  >
                    <div className="aspect-[4/3] overflow-hidden bg-[#262629]">
                      <img
                        src={col.image}
                        alt={col.name}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                    </div>
                    <div className="mt-2.5 text-[11px] uppercase tracking-[0.14em] text-white font-medium">
                      {col.name}
                    </div>
                    <div className="text-[10px] text-[#9A9A95] mt-0.5 font-mono-tech">
                      {col.size}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* SEARCH DROPDOWN */}
        {searchOpen && (
          <div className="bg-white text-[#141414] border-t border-[#E5E5E2] py-5">
            <div className="max-w-3xl mx-auto px-6 space-y-4">
              <div className="flex items-center gap-3 border-b border-black pb-2">
                <Search className="w-4 h-4 text-[#76767A]" />
                <input
                  type="text"
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Simpolo collections, finishes, or sizes..."
                  className="flex-1 text-sm bg-transparent focus:outline-none"
                />
                <button
                  onClick={() => setSearchOpen(false)}
                  className="p-1 text-[#76767A] hover:text-black cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {filteredCatalog.map((tile) => (
                  <button
                    key={tile.id}
                    onClick={() => {
                      setSearchOpen(false);
                      setPage('tile-studio');
                    }}
                    className="p-2.5 text-left border border-[#E5E5E2] hover:border-black transition-colors cursor-pointer"
                  >
                    <div className="text-xs font-medium text-black truncate">{tile.name}</div>
                    <div className="text-[10px] text-[#76767A] font-mono-tech mt-0.5">
                      {tile.widthMm}×{tile.heightMm} mm · {tile.finish}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </header>

      {/* FULL-BLEED ARCHITECTURAL HERO */}
      <section className="relative h-[90vh] min-h-[620px] w-full overflow-hidden bg-[#141414]">
        <img
          key={slide.id}
          src={slide.image}
          alt={slide.title}
          className="absolute inset-0 w-full h-full object-cover transition-opacity duration-700"
        />
        {/* Subtle dark gradient overlay for legibility */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-black/45" />

        {/* Hero Typography & CTAs */}
        <div className="relative z-10 h-full max-w-[1440px] mx-auto px-6 lg:px-10 flex flex-col justify-end pb-24 lg:pb-28">
          <div className="max-w-2xl space-y-5 text-white">
            <div className="inline-flex items-center gap-2.5 text-[10px] uppercase tracking-[0.22em] text-white/85 font-medium">
              <span className="w-6 h-px bg-[#C8102E]" />
              <span>{slide.eyebrow}</span>
            </div>

            <h1 className="text-4xl sm:text-5xl lg:text-[58px] font-medium leading-[1.06] tracking-[-0.025em]">
              {slide.title}
            </h1>

            <p className="text-[15px] sm:text-base text-white/80 leading-relaxed max-w-xl">
              {slide.subtitle}
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-3">
              <button
                onClick={() => setPage('upload')}
                className="inline-flex items-center gap-3 bg-black text-white px-7 py-4 text-[11px] uppercase tracking-[0.16em] font-semibold hover:bg-[#262629] transition-colors cursor-pointer"
              >
                <span>Upload Floor Plan</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={enterDemoMode}
                className="inline-flex items-center gap-3 bg-transparent border border-white/75 text-white px-7 py-4 text-[11px] uppercase tracking-[0.16em] font-semibold hover:bg-white hover:text-black transition-colors cursor-pointer"
              >
                <span>Explore 3D Studio</span>
              </button>
            </div>
          </div>

          {/* Bottom Collection Navigation Bar */}
          <div className="mt-12 pt-5 border-t border-white/20 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-6 sm:gap-10">
              {HERO_SLIDES.map((s, idx) => (
                <button
                  key={s.id}
                  onClick={() => setActiveSlide(idx)}
                  className={`text-left pb-1.5 border-b transition-all cursor-pointer ${
                    idx === activeSlide
                      ? 'border-white text-white'
                      : 'border-transparent text-white/55 hover:text-white/85'
                  }`}
                >
                  <div className="text-[11px] uppercase tracking-[0.14em] font-medium">
                    0{idx + 1}. {s.collectionTag}
                  </div>
                  <div className="hidden sm:block text-[10px] font-mono-tech text-white/60 mt-0.5">
                    {s.tileSpec}
                  </div>
                </button>
              ))}
            </div>

            {/* Prev / Next Circular Controls */}
            <div className="flex items-center gap-2">
              <button
                onClick={() =>
                  setActiveSlide((prev) => (prev - 1 + HERO_SLIDES.length) % HERO_SLIDES.length)
                }
                className="w-9 h-9 rounded-full border border-white/50 text-white flex items-center justify-center hover:bg-white hover:text-black transition-colors cursor-pointer"
                aria-label="Previous slide"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => setActiveSlide((prev) => (prev + 1) % HERO_SLIDES.length)}
                className="w-9 h-9 rounded-full border border-white/50 text-white flex items-center justify-center hover:bg-white hover:text-black transition-colors cursor-pointer"
                aria-label="Next slide"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* IMAGE-LED TILE COLLECTIONS SECTION */}
      <section id="collections" className="max-w-[1440px] mx-auto w-full px-6 lg:px-10 py-20 lg:py-28">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 mb-12">
          <div>
            <div className="text-[10px] uppercase tracking-[0.2em] text-[#76767A] font-semibold mb-2">
              Curated Surfaces
            </div>
            <h2 className="text-3xl sm:text-4xl font-medium tracking-[-0.025em] text-black">
              Tile Collections
            </h2>
          </div>
          <div className="flex items-center gap-4">
            <button
              onClick={() => setPage('tile-studio')}
              className="text-[11px] uppercase tracking-[0.14em] font-semibold text-black border-b border-black pb-1 hover:opacity-70 transition-opacity cursor-pointer"
            >
              View Full Catalogue
            </button>
            <div className="flex items-center gap-2">
              <button
                onClick={() =>
                  setCarouselIdx(
                    (i) => (i - 1 + COLLECTION_SHOWCASE.length) % COLLECTION_SHOWCASE.length
                  )
                }
                className="w-9 h-9 rounded-full border border-[#D4D4D0] flex items-center justify-center hover:border-black transition-colors cursor-pointer"
                aria-label="Previous collection"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setCarouselIdx((i) => (i + 1) % COLLECTION_SHOWCASE.length)}
                className="w-9 h-9 rounded-full border border-[#D4D4D0] flex items-center justify-center hover:border-black transition-colors cursor-pointer"
                aria-label="Next collection"
              >
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {COLLECTION_SHOWCASE.map((_, idx) => {
            const col = COLLECTION_SHOWCASE[(idx + carouselIdx) % COLLECTION_SHOWCASE.length];
            return (
              <button
                key={col.id}
                onClick={() => setPage('tile-studio')}
                className="group text-left cursor-pointer flex flex-col"
              >
                <div className="aspect-[4/5] w-full overflow-hidden bg-[#F6F6F3]">
                  <img
                    src={col.image}
                    alt={col.name}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700"
                  />
                </div>
                <div className="pt-4 space-y-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-base font-medium text-black">{col.name}</h3>
                    <span className="text-[10px] uppercase tracking-[0.1em] text-[#76767A]">
                      {col.finish}
                    </span>
                  </div>
                  <p className="text-xs text-[#464649]">{col.subtitle}</p>
                  <p className="text-[11px] font-mono-tech text-[#76767A] pt-1">{col.size}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* EDITORIAL COMPOSITION: 2D FLOOR PLAN TO 3D ARCHITECTURE */}
      <section id="studio-workflow" className="bg-[#F6F6F3] border-y border-[#E5E5E2]">
        <div className="max-w-[1440px] mx-auto px-6 lg:px-10 py-20 lg:py-28 grid lg:grid-cols-12 gap-12 lg:gap-16 items-center">
          <div className="lg:col-span-7 overflow-hidden">
            <img
              src="https://images.unsplash.com/photo-1600607687920-4e2a09cf159d?auto=format&fit=crop&w=1600&q=85"
              alt="Architectural living space with large-format Simpolo floor tiles"
              className="w-full aspect-[16/10] object-cover"
            />
          </div>
          <div className="lg:col-span-5 space-y-6">
            <div className="text-[10px] uppercase tracking-[0.2em] text-[#76767A] font-semibold">
              01 · Floor Plan to 3D Studio
            </div>
            <h2 className="text-3xl sm:text-4xl font-medium tracking-[-0.025em] leading-[1.12] text-black">
              From Blueprint to Walk-Through Space in Minutes.
            </h2>
            <p className="text-sm text-[#464649] leading-relaxed">
              Upload any JPG, PNG, or multi-page PDF floor plan. Our reconstruction pipeline detects
              structural walls, doors, windows, and room boundaries — calibrated to real-world
              meters so every tile slab renders at authentic scale.
            </p>
            <div className="grid grid-cols-2 gap-6 py-4 border-y border-[#E5E5E2] text-xs">
              <div>
                <div className="font-mono-tech text-lg font-medium text-black">600–2400 mm</div>
                <div className="text-[#76767A] mt-0.5">True-to-scale slab formats</div>
              </div>
              <div>
                <div className="font-mono-tech text-lg font-medium text-black">360° 3D</div>
                <div className="text-[#76767A] mt-0.5">Orbit, dollhouse & walkthrough</div>
              </div>
            </div>
            <div className="flex flex-wrap gap-3 pt-2">
              <button
                onClick={() => setPage('upload')}
                className="bg-black text-white px-6 py-3.5 text-[11px] uppercase tracking-[0.14em] font-semibold hover:bg-[#262629] transition-colors cursor-pointer"
              >
                Upload Floor Plan
              </button>
              <button
                onClick={enterDemoMode}
                className="bg-white border border-[#D4D4D0] text-black px-6 py-3.5 text-[11px] uppercase tracking-[0.14em] font-semibold hover:border-black transition-colors cursor-pointer"
              >
                Open Sample Apartment
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* SAVED PROJECTS (IF ANY) */}
      {savedDesigns.length > 0 && (
        <section className="max-w-[1440px] mx-auto w-full px-6 lg:px-10 py-20">
          <div className="flex items-end justify-between mb-10 border-b border-[#E5E5E2] pb-4">
            <div>
              <div className="text-[10px] uppercase tracking-[0.2em] text-[#76767A] font-semibold">
                Your Workspace
              </div>
              <h2 className="text-2xl font-medium tracking-[-0.02em] text-black mt-1">
                Saved 3D Planner Projects ({savedDesigns.length})
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {savedDesigns.map((proj) => (
              <div
                key={proj.id}
                className="border border-[#E5E5E2] bg-white p-6 flex flex-col justify-between gap-4"
              >
                {editingId === proj.id ? (
                  <div className="space-y-2.5 text-xs">
                    <input
                      type="text"
                      value={editProjectName}
                      onChange={(e) => setEditProjectName(e.target.value)}
                      placeholder="Project Name"
                      className="w-full px-3 py-2 border border-black bg-white focus:outline-none"
                    />
                    <input
                      type="text"
                      value={editImageName}
                      onChange={(e) => setEditImageName(e.target.value)}
                      placeholder="Image Name"
                      className="w-full px-3 py-2 border border-[#E5E5E2] bg-white focus:outline-none"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        onClick={() => setEditingId(null)}
                        className="px-3 py-1.5 border border-[#E5E5E2] text-[#76767A] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={() => {
                          renameDesign(proj.id, editProjectName, editImageName);
                          setEditingId(null);
                        }}
                        className="px-3 py-1.5 bg-black text-white font-medium flex items-center gap-1 cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div>
                      <div className="text-base font-medium text-black truncate">{proj.name}</div>
                      {proj.imageName && (
                        <div className="text-xs text-[#76767A] truncate mt-1">
                          Source: {proj.imageName}
                        </div>
                      )}
                      <div className="text-[11px] text-[#76767A] mt-2 font-mono-tech">
                        {new Date(proj.createdAt).toLocaleDateString()} ·{' '}
                        {proj.floorPlan?.rooms.length ?? Object.keys(proj.assignments).length} spaces
                      </div>
                    </div>
                    <div className="flex items-center gap-2 pt-3 border-t border-[#E5E5E2]">
                      <button
                        onClick={() => restoreDesign(proj.id)}
                        className="flex-1 py-2 px-4 bg-black text-white text-[11px] uppercase tracking-[0.12em] font-medium hover:bg-[#262629] transition-colors cursor-pointer"
                      >
                        Open Project
                      </button>
                      <button
                        onClick={() => {
                          setEditingId(proj.id);
                          setEditProjectName(proj.name);
                          setEditImageName(proj.imageName ?? '');
                        }}
                        className="p-2 border border-[#E5E5E2] text-[#464649] hover:border-black hover:text-black cursor-pointer"
                        title="Rename project or image"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => deleteDesign(proj.id)}
                        className="p-2 border border-[#E5E5E2] text-[#B42318] hover:border-[#B42318] cursor-pointer"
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
        </section>
      )}

      {/* MINIMAL ARCHITECTURAL FOOTER */}
      <footer className="bg-[#141414] text-white mt-auto">
        <div className="max-w-[1440px] mx-auto px-6 lg:px-10 py-12 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="flex items-center gap-4">
            <img
              src="/images/simpolo-logo.webp"
              alt="Simpolo Tiles & Bathware"
              className="h-8 w-auto object-contain"
            />
            <span className="text-[10px] uppercase tracking-[0.14em] text-white/50">
              Architectural Design Studio
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-[10px] uppercase tracking-[0.14em] text-white/65">
            <button onClick={() => setPage('upload')} className="hover:text-white cursor-pointer">
              Floor Planner
            </button>
            <button onClick={() => setPage('tile-studio')} className="hover:text-white cursor-pointer">
              Tile Studio
            </button>
            <button onClick={enterDemoMode} className="hover:text-white cursor-pointer">
              Explore Demo
            </button>
          </div>
        </div>
      </footer>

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
