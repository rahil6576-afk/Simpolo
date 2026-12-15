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
    <div className="min-h-screen bg-[#FAF8F4] text-[#1F1E1C] flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-white border border-[#E6E0D6] rounded-2xl p-8 shadow-sm space-y-6">
        <div className="flex items-center gap-3">
          <Loader2 className="w-6 h-6 text-[#9A7B56] animate-spin" />
          <div>
            <h2 className="font-serif-display text-2xl font-semibold">
              Building 3D Architecture
            </h2>
            <p className="text-xs text-[#6B655E]">
              {floorPlan.rooms.length} rooms · {floorPlan.walls.length} walls ·{' '}
              {floorPlan.ceilingHeight}m ceiling
            </p>
          </div>
        </div>

        <div className="space-y-3">
          {GENERATION_STEPS.map((label, idx) => {
            const done = idx < stepIdx;
            const active = idx === stepIdx;
            return (
              <div key={label} className="flex items-center gap-2.5 text-xs">
                <CheckCircle2
                  className={`w-4 h-4 shrink-0 ${
                    done
                      ? 'text-[#2E7D5B]'
                      : active
                      ? 'text-[#9A7B56]'
                      : 'text-[#D5CDC0]'
                  }`}
                />
                <span className={done || active ? 'text-[#1F1E1C]' : 'text-[#9A948C]'}>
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
