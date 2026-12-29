import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

const GENERATION_STEPS = [
  'Triangulating verified room floor polygons',
  'Extruding calibrated interior & exterior walls',
  'Punching door & window openings',
  'Generating world-meter UV coordinates for tile mapping',
];

export const GeneratingPage: React.FC = () => {
  const floorPlan = useAppStore((s) => s.floorPlan);
  const setPage = useAppStore((s) => s.setPage);
  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    const t1 = setTimeout(() => setStepIdx(1), 350);
    const t2 = setTimeout(() => setStepIdx(2), 700);
    const t3 = setTimeout(() => setStepIdx(3), 1050);
    const t4 = setTimeout(() => setPage('studio'), 1450);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      clearTimeout(t4);
    };
  }, [setPage]);

  return (
    <div className="min-h-screen bg-[#F6F6F3] text-[#141414] flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-white border border-[#E5E5E2] rounded-[2px] p-8 space-y-6">
        <div className="flex items-center gap-3.5 border-b border-[#E5E5E2] pb-5">
          <Loader2 className="w-5 h-5 text-[#C8102E] animate-spin shrink-0" />
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#76767A] mb-0.5">
              Simpolo Design Studio
            </div>
            <h2 className="text-xl font-semibold tracking-tight text-black">
              Constructing 3D Space
            </h2>
            <p className="text-xs font-mono-tech text-[#464649] mt-0.5">
              {floorPlan.rooms.length} spaces · {floorPlan.walls.length} walls ·{' '}
              {floorPlan.ceilingHeight}m height
            </p>
          </div>
        </div>

        <div className="space-y-3">
          {GENERATION_STEPS.map((label, idx) => {
            const done = idx < stepIdx;
            const active = idx === stepIdx;
            return (
              <div key={label} className="flex items-center gap-3 text-xs">
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 transition-colors ${
                    done
                      ? 'text-[#1F7A54]'
                      : active
                      ? 'text-[#C8102E]'
                      : 'text-[#D4D4D0]'
                  }`}
                />
                <span className={done || active ? 'text-black font-medium' : 'text-[#9A9A95]'}>
                  {label}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
