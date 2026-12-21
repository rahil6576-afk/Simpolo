import React from 'react';
import { Calculator, Info, X } from 'lucide-react';
import { getTileById } from '../../data/tileCatalog';
import { buildProjectTileEstimate } from '../../engine/materials/tileSurfaceCalculator';
import { useAppStore } from '../../store/useAppStore';

interface CalculatorModalProps {
  open: boolean;
  onClose: () => void;
}

export const CalculatorModal: React.FC<CalculatorModalProps> = ({ open, onClose }) => {
  const floorPlan = useAppStore((s) => s.floorPlan);
  const surfaceAssignments = useAppStore((s) => s.surfaceAssignments);
  const wastagePercent = useAppStore((s) => s.wastagePercent);
  const setWastagePercent = useAppStore((s) => s.setWastagePercent);
  const installationCostPerSqFt = useAppStore((s) => s.installationCostPerSqFt);
  const setInstallationCostPerSqFt = useAppStore((s) => s.setInstallationCostPerSqFt);

  if (!open) return null;

  const {
    roomRows: rows,
    wallRows,
    totalAreaSqM,
    totalOrderSqFt,
    totalMaterialCost,
    totalInstallCost,
    grandTotal,
  } = buildProjectTileEstimate({
    floorPlan,
    surfaceAssignments,
    getTileById,
    wastagePercent,
    installationCostPerSqFt,
  });

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-[#E6E0D6] rounded-2xl max-w-4xl w-full max-h-[88vh] flex flex-col shadow-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E6E0D6] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Calculator className="w-5 h-5 text-[#9A7B56]" />
            <div>
              <h2 className="text-base font-semibold font-sans">
                Quantity & Cost Estimator
              </h2>
              <p className="text-xs text-[#6B655E]">
                Calculated directly from verified 3D room floor geometry
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[#F3EFE7] text-[#6B655E] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Controls */}
        <div className="px-6 py-3 bg-[#FAF8F4] border-b border-[#E6E0D6] flex flex-wrap items-center gap-6 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-[#6B655E] font-medium">Wastage Allowance:</span>
            <input
              type="number"
              min={0}
              max={35}
              value={wastagePercent}
              onChange={(e) => setWastagePercent(Number(e.target.value) || 0)}
              className="w-16 px-2 py-1 rounded border border-[#E6E0D6] bg-white font-mono-tech"
            />
            <span>%</span>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[#6B655E] font-medium">Installation (optional):</span>
            <span>₹</span>
            <input
              type="number"
              min={0}
              max={500}
              value={installationCostPerSqFt}
              onChange={(e) => setInstallationCostPerSqFt(Number(e.target.value) || 0)}
              className="w-20 px-2 py-1 rounded border border-[#E6E0D6] bg-white font-mono-tech"
            />
            <span>/ ft²</span>
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-auto p-6">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E6E0D6] text-[#6B655E]">
                <th className="pb-2.5 font-semibold">Space / Surface</th>
                <th className="pb-2.5 font-semibold">Measured Area</th>
                <th className="pb-2.5 font-semibold">Selected Tile</th>
                <th className="pb-2.5 font-semibold">Est. Order Qty</th>
                <th className="pb-2.5 font-semibold text-right">Rate / m²</th>
                <th className="pb-2.5 font-semibold text-right">Est. Material Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3EFE7]">
              {rows.map((r) => (
                <tr key={r.room.id}>
                  <td className="py-3 font-medium">{r.room.name} (Floor)</td>
                  <td className="py-3 font-mono-tech text-[#6B655E]">
                    {r.room.areaSqM.toFixed(1)} m² ({r.areaSqFt.toFixed(0)} ft²)
                  </td>
                  <td className="py-3">
                    <div className="font-medium">{r.tile.name}</div>
                    <div className="text-[10px] text-[#6B655E]">
                      {r.tile.widthMm}×{r.tile.heightMm}mm · {r.tile.tilesPerBox}/box
                    </div>
                  </td>
                  <td className="py-3 font-mono-tech">
                    {r.boxesNeeded} boxes ({r.orderQtySqM.toFixed(1)} m²)
                  </td>
                  <td className="py-3 font-mono-tech text-right">
                    ₹{r.pricePerSqM}/m²
                  </td>
                  <td className="py-3 font-mono-tech font-medium text-right">
                    ₹{Math.round(r.materialCost).toLocaleString('en-IN')}
                  </td>
                </tr>
              ))}
              {wallRows.map((w) => (
                <tr key={w.id}>
                  <td className="py-3 font-medium">{w.label}</td>
                  <td className="py-3 font-mono-tech text-[#6B655E]">
                    {w.areaSqM.toFixed(1)} m² ({w.areaSqFt.toFixed(0)} ft²)
                  </td>
                  <td className="py-3">
                    <div className="font-medium">{w.tile.name}</div>
                    <div className="text-[10px] text-[#6B655E]">
                      {w.tile.widthMm}×{w.tile.heightMm}mm · {w.tile.tilesPerBox}/box
                    </div>
                  </td>
                  <td className="py-3 font-mono-tech">
                    {w.boxesNeeded} boxes ({w.orderQtySqM.toFixed(1)} m²)
                  </td>
                  <td className="py-3 font-mono-tech text-right">
                    ₹{w.pricePerSqM}/m²
                  </td>
                  <td className="py-3 font-mono-tech font-medium text-right">
                    ₹{Math.round(w.materialCost).toLocaleString('en-IN')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Totals & Disclaimer */}
        <div className="px-6 py-4 border-t border-[#E6E0D6] bg-[#FAF8F4] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-2 text-[11px] text-[#6B655E] max-w-md">
            <Info className="w-4 h-4 text-[#9A7B56] shrink-0 mt-0.5" />
            <span>
              <strong>Demo Pricing Notice:</strong> Rates shown are configurable sample prices for
              prototype estimation only and do not constitute a confirmed commercial quotation.
            </span>
          </div>

          <div className="text-right space-y-0.5">
            <div className="text-xs text-[#6B655E]">
              Total Floor Area: {totalAreaSqM.toFixed(1)} m² · Order Qty: {totalOrderSqFt.toFixed(0)} ft²
            </div>
            <div className="text-xs text-[#6B655E]">
              Material: ₹{Math.round(totalMaterialCost).toLocaleString('en-IN')} + Install: ₹
              {Math.round(totalInstallCost).toLocaleString('en-IN')}
            </div>
            <div className="text-lg font-semibold font-mono-tech text-[#1F1E1C]">
              Estimated Total: ₹{Math.round(grandTotal).toLocaleString('en-IN')}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
