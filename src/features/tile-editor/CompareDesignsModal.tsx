import React, { useState } from 'react';
import { Copy, Check, Edit2, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { getTileById } from '../../data/tileCatalog';
import { useAppStore } from '../../store/useAppStore';

interface CompareDesignsModalProps {
  open: boolean;
  onClose: () => void;
}

export const CompareDesignsModal: React.FC<CompareDesignsModalProps> = ({ open, onClose }) => {
  const floorPlan = useAppStore((s) => s.floorPlan);
  const savedDesigns = useAppStore((s) => s.savedDesigns);
  const saveCurrentDesign = useAppStore((s) => s.saveCurrentDesign);
  const duplicateDesign = useAppStore((s) => s.duplicateDesign);
  const renameDesign = useAppStore((s) => s.renameDesign);
  const restoreDesign = useAppStore((s) => s.restoreDesign);
  const deleteDesign = useAppStore((s) => s.deleteDesign);

  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');

  if (!open) return null;

  const handleSaveNew = (e: React.FormEvent) => {
    e.preventDefault();
    saveCurrentDesign(newName || `Design ${savedDesigns.length + 1}`);
    setNewName('');
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-[#E6E0D6] rounded-2xl max-w-4xl w-full max-h-[86vh] flex flex-col shadow-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E6E0D6] flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold font-sans">Saved Designs & Comparison</h2>
            <p className="text-xs text-[#6B655E]">
              Compare tile palettes across rooms while keeping 3D geometry identical
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[#F3EFE7] text-[#6B655E] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Save Current Bar */}
        <form
          onSubmit={handleSaveNew}
          className="px-6 py-3 bg-[#FAF8F4] border-b border-[#E6E0D6] flex items-center gap-2"
        >
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Name current tile combination (e.g., Warm Travertine Option)..."
            className="flex-1 px-3 py-1.5 text-xs bg-white border border-[#E6E0D6] rounded-lg"
          />
          <button
            type="submit"
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#1F1E1C] text-white text-xs font-medium hover:bg-[#33312E] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Save Current</span>
          </button>
        </form>

        <div className="flex-1 overflow-auto p-6">
          {savedDesigns.length === 0 ? (
            <div className="text-center py-12 text-xs text-[#6B655E]">
              No saved designs yet. Save your current tile combination above to compare options side-by-side.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E6E0D6]">
                    <th className="pb-3 pr-4 font-semibold text-[#6B655E] min-w-[140px]">
                      Room
                    </th>
                    {savedDesigns.map((d) => (
                      <th key={d.id} className="pb-3 px-3 min-w-[190px] align-top">
                        <div className="flex items-center justify-between gap-1">
                          {editingId === d.id ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                value={editValue}
                                onChange={(e) => setEditValue(e.target.value)}
                                className="px-1.5 py-0.5 text-xs border border-[#9A7B56] rounded w-28"
                              />
                              <button
                                onClick={() => {
                                  renameDesign(d.id, editValue);
                                  setEditingId(null);
                                }}
                                className="text-[#2E7D5B] cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <span className="font-semibold text-[#1F1E1C]">{d.name}</span>
                          )}
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => {
                                setEditingId(d.id);
                                setEditValue(d.name);
                              }}
                              className="p-1 text-[#6B655E] hover:text-[#1F1E1C] cursor-pointer"
                              title="Rename"
                            >
                              <Edit2 className="w-3 h-3" />
                            </button>
                            <button
                              onClick={() => duplicateDesign(d.id)}
                              className="p-1 text-[#6B655E] hover:text-[#1F1E1C] cursor-pointer"
                              title="Duplicate"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                            <button
                              onClick={() => deleteDesign(d.id)}
                              className="p-1 text-red-600 hover:text-red-800 cursor-pointer"
                              title="Delete"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        <button
                          onClick={() => {
                            restoreDesign(d.id);
                            onClose();
                          }}
                          className="mt-2 w-full flex items-center justify-center gap-1 py-1 rounded bg-[#F3EFE7] hover:bg-[#9A7B56] hover:text-white text-[11px] font-medium transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Restore in 3D
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F3EFE7]">
                  {floorPlan.rooms.map((room) => (
                    <tr key={room.id}>
                      <td className="py-3 pr-4 font-medium">{room.name}</td>
                      {savedDesigns.map((d) => {
                        const assign = d.assignments[`${room.id}::floor`];
                        const tile = assign ? getTileById(assign.tileId) : null;
                        return (
                          <td key={d.id} className="py-3 px-3">
                            {tile ? (
                              <div>
                                <div className="font-medium">{tile.name}</div>
                                <div className="text-[10px] text-[#6B655E]">
                                  {tile.widthMm}×{tile.heightMm}mm · ₹{tile.pricePerSqFt}/ft²
                                </div>
                              </div>
                            ) : (
                              <span className="text-[#9A948C]">Default</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
