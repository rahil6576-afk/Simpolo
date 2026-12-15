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
      <header className="h-12 shrink-0 border-b border-[#E3E5E0] bg-white px-4 flex items-center justify-between gap-3">
        {/* Left: Logo + Breadcrumb + Project Name */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => setPage('landing')}
            className="flex items-center gap-2 shrink-0 cursor-pointer group"
            title="Return to Home"
          >
            <div className="w-7 h-7 rounded-md bg-[#202B30] text-white flex items-center justify-center text-xs font-semibold tracking-tight group-hover:bg-[#2C9B70] transition-colors">
              TV
            </div>
            <span className="text-xs font-semibold tracking-wider text-[#202A2A] hidden sm:inline">
              TILEVISION
            </span>
          </button>

          <div className="h-4 w-px bg-[#E3E5E0] hidden sm:block" />

          {/* Breadcrumb */}
          <nav className="hidden md:flex items-center gap-1 text-xs text-[#78827D]">
            <button
              onClick={() => setPage('upload')}
              className="hover:text-[#202A2A] transition-colors cursor-pointer"
            >
              Upload
            </button>
            <ChevronRight className="w-3.5 h-3.5" />
            <button
              onClick={() => setPage('analysis')}
              className={`transition-colors cursor-pointer ${
                stage === 'analysis' ? 'text-[#202A2A] font-medium' : 'hover:text-[#202A2A]'
              }`}
            >
              2D Blueprint
            </button>
            <ChevronRight className="w-3.5 h-3.5" />
            <button
              onClick={() => setPage('studio')}
              className={`transition-colors cursor-pointer ${
                stage === 'studio' ? 'text-[#202A2A] font-medium' : 'hover:text-[#202A2A]'
              }`}
            >
              3D Studio
            </button>
            <ChevronRight className="w-3.5 h-3.5" />
            <button
              onClick={() => setPage('tile-studio')}
              className="hover:text-[#2C9B70] text-[#3978D5] font-medium transition-colors cursor-pointer"
            >
              Tile Studio
            </button>
          </nav>

          <div className="h-4 w-px bg-[#E3E5E0] hidden md:block" />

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
                className="px-2 py-0.5 text-xs rounded border border-[#3978D5] bg-[#F4F3EE] focus:bg-white focus:outline-none w-36"
              />
              <button
                onClick={() => {
                  renameProject(draftName);
                  setEditingName(false);
                }}
                className="p-1 rounded bg-[#2C9B70] text-white cursor-pointer"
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
              className="flex items-center gap-1 text-xs font-medium text-[#202A2A] hover:text-[#3978D5] truncate max-w-[160px] lg:max-w-[240px] cursor-pointer group"
              title="Rename 3D Planner Project"
            >
              <span className="truncate">{floorPlan.name}</span>
              <Pencil className="w-3 h-3 text-[#78827D] opacity-0 group-hover:opacity-100 shrink-0" />
            </button>
          )}

          <span className="hidden xl:inline-flex items-center gap-1 text-[11px] text-[#2C9B70] bg-[#2C9B70]/8 px-2 py-0.5 rounded-full">
            <Check className="w-3 h-3" />
            {saveStatus}
          </span>
        </div>

        {/* Right: Units, Undo/Redo, Extra Actions, Help, Profile, Primary CTA */}
        <div className="flex items-center gap-1.5">
          {/* Unit Switcher */}
          <div
            className="hidden sm:flex items-center bg-[#F4F3EE] p-0.5 rounded-md border border-[#E3E5E0] text-[11px]"
            title="Measurement Units"
          >
            {(['m', 'cm', 'ft'] as DisplayUnit[]).map((u) => (
              <button
                key={u}
                onClick={() => setDisplayUnit(u)}
                className={`px-2 py-0.5 rounded font-mono-tech transition-colors cursor-pointer ${
                  displayUnit === u
                    ? 'bg-white text-[#202A2A] font-medium shadow-2xs'
                    : 'text-[#78827D] hover:text-[#202A2A]'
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
                className="p-1.5 rounded-md border border-[#E3E5E0] text-[#202A2A] hover:bg-[#F4F3EE] disabled:opacity-35 transition-colors cursor-pointer"
                title="Undo (Ctrl+Z)"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={redo}
                disabled={historyFuture.length === 0}
                className="p-1.5 rounded-md border border-[#E3E5E0] text-[#202A2A] hover:bg-[#F4F3EE] disabled:opacity-35 transition-colors cursor-pointer"
                title="Redo (Ctrl+Y)"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {extraActions}

          <button
            onClick={() => setHelpOpen(true)}
            className="p-1.5 rounded-md text-[#78827D] hover:text-[#202A2A] hover:bg-[#F4F3EE] transition-colors cursor-pointer"
            title="Studio Shortcuts & Guide"
          >
            <HelpCircle className="w-4 h-4" />
          </button>

          <div
            className="hidden sm:flex w-7 h-7 rounded-full bg-[#F4F3EE] border border-[#E3E5E0] items-center justify-center text-[#78827D]"
            title="Studio Workspace"
          >
            <User className="w-3.5 h-3.5" />
          </div>

          <div className="ml-1">{primaryAction}</div>
        </div>
      </header>

      {/* Help Modal */}
      {helpOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-[#E3E5E0] rounded-xl max-w-md w-full p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#E3E5E0] pb-3">
              <h3 className="text-sm font-semibold text-[#202A2A]">Architectural Studio Guide</h3>
              <button
                onClick={() => setHelpOpen(false)}
                className="p-1 rounded hover:bg-[#F4F3EE] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2.5 text-xs text-[#202A2A]">
              <div className="font-medium text-[#78827D] uppercase text-[10px] tracking-wider">
                2D Blueprint Shortcuts
              </div>
              <div className="grid grid-cols-2 gap-1.5 font-mono-tech text-[11px]">
                <div>V — Select & Adjust</div>
                <div>H — Pan Canvas</div>
                <div>R — Draw Room Polygon</div>
                <div>W — Add Wall</div>
                <div>M — Measure Distance</div>
                <div>D / N — Door / Window</div>
                <div>E — Erase Element</div>
                <div>Scroll — Smooth Zoom</div>
              </div>
              <div className="font-medium text-[#78827D] uppercase text-[10px] tracking-wider pt-2">
                3D Walkthrough Controls
              </div>
              <p className="text-[#78827D]">
                Use <strong>WASD / Arrow Keys</strong> to walk, <strong>Drag</strong> to look around, and{' '}
                <strong>Esc</strong> to exit walkthrough. Click any floor or wall mesh to apply tiles.
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
