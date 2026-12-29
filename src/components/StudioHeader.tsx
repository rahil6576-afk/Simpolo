import React, { useState } from 'react';
import {
  Check,
  ChevronRight,
  HelpCircle,
  Pencil,
  Redo2,
  Undo2,
  User,
  X,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import type { DisplayUnit } from '../utils/units';

interface StudioHeaderProps {
  stage: 'analysis' | 'studio';
  saveStatus?: string;
  showUndoRedo?: boolean;
  extraActions?: React.ReactNode;
  primaryAction: React.ReactNode;
}

export const StudioHeader: React.FC<StudioHeaderProps> = ({
  stage,
  saveStatus = 'Saved',
  showUndoRedo = false,
  extraActions,
  primaryAction,
}) => {
  const floorPlan = useAppStore((s) => s.floorPlan);
  const renameProject = useAppStore((s) => s.renameProject);
  const setPage = useAppStore((s) => s.setPage);
  const displayUnit = useAppStore((s) => s.displayUnit);
  const setDisplayUnit = useAppStore((s) => s.setDisplayUnit);
  const historyPast = useAppStore((s) => s.historyPast);
  const historyFuture = useAppStore((s) => s.historyFuture);
  const undo = useAppStore((s) => s.undo);
  const redo = useAppStore((s) => s.redo);

  const [helpOpen, setHelpOpen] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState('');

  return (
    <>
      <header className="min-h-14 shrink-0 border-b border-[#E5E5E2] bg-white px-3 sm:px-5 py-2 flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 sm:gap-3 overflow-x-auto">
        {/* Left: Simpolo Wordmark + Breadcrumb + Project Name */}
        <div className="flex items-center gap-3.5 min-w-0">
          <button
            onClick={() => setPage('landing')}
            className="flex items-center gap-2.5 shrink-0 cursor-pointer group"
            title="Return to Simpolo Design Studio Home"
          >
            <img
              src="/images/simpolo-logo.webp"
              alt="Simpolo"
              className="h-7 w-auto object-contain invert"
            />
            <span className="hidden sm:inline text-[9px] font-medium tracking-[0.14em] text-[#76767A] uppercase border-l border-[#E5E5E2] pl-2.5">
              Studio
            </span>
          </button>

          <div className="h-4 w-px bg-[#E5E5E2] hidden sm:block" />

          {/* Breadcrumb */}
          <nav className="hidden md:flex items-center gap-1.5 text-[11px] tracking-[0.06em] uppercase text-[#76767A]">
            <button
              onClick={() => setPage('upload')}
              className="hover:text-black transition-colors cursor-pointer"
            >
              Upload
            </button>
            <ChevronRight className="w-3 h-3 text-[#BBBBBB]" />
            <button
              onClick={() => setPage('analysis')}
              className={`transition-colors cursor-pointer ${
                stage === 'analysis' ? 'text-black font-semibold border-b border-[#C8102E] pb-0.5' : 'hover:text-black'
              }`}
            >
              2D Blueprint
            </button>
            <ChevronRight className="w-3 h-3 text-[#BBBBBB]" />
            <button
              onClick={() => setPage('studio')}
              className={`transition-colors cursor-pointer ${
                stage === 'studio' ? 'text-black font-semibold border-b border-[#C8102E] pb-0.5' : 'hover:text-black'
              }`}
            >
              3D Studio
            </button>
            <ChevronRight className="w-3 h-3 text-[#BBBBBB]" />
            <button
              onClick={() => setPage('tile-studio')}
              className="hover:text-black text-[#464649] font-medium transition-colors cursor-pointer"
            >
              Tile Studio
            </button>
          </nav>

          <div className="h-4 w-px bg-[#E5E5E2] hidden md:block" />

          {editingName ? (
            <div className="flex items-center gap-1">
              <input
                type="text"
                autoFocus
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    renameProject(draftName);
                    setEditingName(false);
                  } else if (e.key === 'Escape') {
                    setEditingName(false);
                  }
                }}
                className="px-2 py-0.5 text-xs rounded-[2px] border border-black bg-[#F6F6F3] focus:bg-white focus:outline-none w-36"
              />
              <button
                onClick={() => {
                  renameProject(draftName);
                  setEditingName(false);
                }}
                className="p-1 rounded-[2px] bg-black text-white cursor-pointer"
              >
                <Check className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <button
              onClick={() => {
                setDraftName(floorPlan.name);
                setEditingName(true);
              }}
              className="flex items-center gap-1 text-xs font-medium text-[#141414] hover:text-black truncate max-w-[160px] lg:max-w-[240px] cursor-pointer group"
              title="Rename 3D Planner Project"
            >
              <span className="truncate">{floorPlan.name}</span>
              <Pencil className="w-3 h-3 text-[#76767A] opacity-0 group-hover:opacity-100 shrink-0" />
            </button>
          )}

          <span className="hidden xl:inline-flex items-center gap-1 text-[10px] tracking-[0.06em] uppercase text-[#1F7A54] bg-[#1F7A54]/8 px-2 py-0.5 rounded-[2px] border border-[#1F7A54]/20">
            <Check className="w-3 h-3" />
            {saveStatus}
          </span>
        </div>

        {/* Right: Units, Undo/Redo, Extra Actions, Help, Profile, Primary CTA */}
        <div className="flex items-center gap-1.5">
          {/* Unit Switcher */}
          <div
            className="hidden sm:flex items-center bg-[#F6F6F3] p-0.5 rounded-[2px] border border-[#E5E5E2] text-[10px] uppercase"
            title="Measurement Units"
          >
            {(['m', 'cm', 'ft'] as DisplayUnit[]).map((u) => (
              <button
                key={u}
                onClick={() => setDisplayUnit(u)}
                className={`px-2 py-0.5 rounded-[1px] font-mono-tech transition-colors cursor-pointer ${
                  displayUnit === u
                    ? 'bg-black text-white font-medium'
                    : 'text-[#76767A] hover:text-black'
                }`}
              >
                {u}
              </button>
            ))}
          </div>

          {showUndoRedo && (
            <div className="flex items-center gap-1 ml-1">
              <button
                onClick={undo}
                disabled={historyPast.length === 0}
                className="p-1.5 rounded-[2px] border border-[#E5E5E2] text-[#141414] hover:border-black disabled:opacity-30 transition-colors cursor-pointer"
                title="Undo (Ctrl+Z)"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={redo}
                disabled={historyFuture.length === 0}
                className="p-1.5 rounded-[2px] border border-[#E5E5E2] text-[#141414] hover:border-black disabled:opacity-30 transition-colors cursor-pointer"
                title="Redo (Ctrl+Y)"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {extraActions}

          <button
            onClick={() => setHelpOpen(true)}
            className="p-1.5 rounded-[2px] text-[#76767A] hover:text-black hover:bg-[#F6F6F3] transition-colors cursor-pointer"
            title="Studio Shortcuts & Guide"
          >
            <HelpCircle className="w-4 h-4" />
          </button>

          <div
            className="hidden sm:flex w-7 h-7 rounded-[2px] bg-[#F6F6F3] border border-[#E5E5E2] items-center justify-center text-[#464649]"
            title="Studio Workspace"
          >
            <User className="w-3.5 h-3.5" />
          </div>

          <div className="ml-1">{primaryAction}</div>
        </div>
      </header>

      {/* Help Modal */}
      {helpOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E5E5E2] rounded-[2px] max-w-md w-full p-6 shadow-lg space-y-4">
            <div className="flex items-center justify-between border-b border-[#E5E5E2] pb-3">
              <h3 className="text-xs font-semibold uppercase tracking-[0.1em] text-black">
                Simpolo Studio Guide
              </h3>
              <button
                onClick={() => setHelpOpen(false)}
                className="p-1 rounded-[2px] hover:bg-[#F6F6F3] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2.5 text-xs text-[#141414]">
              <div className="font-semibold text-[#76767A] uppercase text-[10px] tracking-[0.1em]">
                2D Blueprint Shortcuts
              </div>
              <div className="grid grid-cols-2 gap-1.5 font-mono-tech text-[11px] text-[#464649]">
                <div>V — Select & Adjust</div>
                <div>H — Pan Canvas</div>
                <div>R — Draw Room Polygon</div>
                <div>W — Add Wall</div>
                <div>M — Measure Distance</div>
                <div>D / N — Door / Window</div>
                <div>E — Erase Element</div>
                <div>Scroll — Smooth Zoom</div>
              </div>
              <div className="font-semibold text-[#76767A] uppercase text-[10px] tracking-[0.1em] pt-2">
                3D Walkthrough Controls
              </div>
              <p className="text-[#464649] leading-relaxed">
                Use <strong>WASD / Arrow Keys</strong> to walk, <strong>Drag</strong> to look around, and{' '}
                <strong>Esc</strong> to exit walkthrough. Click any floor or wall mesh to apply Simpolo tiles.
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
