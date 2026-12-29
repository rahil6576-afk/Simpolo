import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  History,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  generateCatalogueQualityReport,
  loadImportHistory,
  parseCsvToRawRecords,
  runSafeTileImportBatch,
  saveImportHistoryEntry,
  type RawTileFeedRecord,
  type TileImportBatchResult,
} from '../../services/simpoloCatalogueImporter';
import type { CatalogueImportHistoryEntry, TileCollection, TileProduct } from '../../types';

interface CatalogueImporterPanelProps {
  allTiles: TileProduct[];
  collections: TileCollection[];
  onUpsertTiles: (tiles: TileProduct[]) => Promise<void> | void;
  onOpenLibrary: () => void;
}

export const CatalogueImporterPanel: React.FC<CatalogueImporterPanelProps> = ({
  allTiles,
  collections,
  onUpsertTiles,
  onOpenLibrary,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [history, setHistory] = useState<CatalogueImportHistoryEntry[]>(() => loadImportHistory());
  const [lastBatch, setLastBatch] = useState<TileImportBatchResult | null>(null);
  const [jsonText, setJsonText] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const report = useMemo(
    () => generateCatalogueQualityReport(allTiles, collections, history),
    [allTiles, collections, history]
  );

  const executeBatch = async (
    records: RawTileFeedRecord[],
    sourceType: CatalogueImportHistoryEntry['sourceType'],
    sourceName: string
  ) => {
    setBusy(true);
    setErrorMsg('');
    try {
      const result = runSafeTileImportBatch(records, allTiles, sourceType, sourceName);
      if (result.upsertedTiles.length > 0) {
        await onUpsertTiles(result.upsertedTiles);
      }
      const nextHistory = saveImportHistoryEntry(result.entry);
      setHistory(nextHistory);
      setLastBatch(result);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleFileUpload = async (file: File | null) => {
    if (!file) return;
    setErrorMsg('');
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.csv')) {
        const records = parseCsvToRawRecords(text);
        if (records.length === 0) {
          setErrorMsg('No tile rows found in CSV. Ensure the first row contains column headers.');
          return;
        }
        await executeBatch(records, 'csv_feed', file.name);
      } else {
        const parsed = JSON.parse(text) as unknown;
        const records = Array.isArray(parsed)
          ? (parsed as RawTileFeedRecord[])
          : Array.isArray((parsed as { products?: unknown[] })?.products)
          ? ((parsed as { products: RawTileFeedRecord[] }).products)
          : [];
        if (records.length === 0) {
          setErrorMsg('JSON must be an array of tile records or an object with a "products" array.');
          return;
        }
        await executeBatch(records, 'json_feed', file.name);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to parse uploaded feed file.');
    }
  };

  const handlePasteImport = async () => {
    if (!jsonText.trim()) return;
    try {
      const parsed = JSON.parse(jsonText) as unknown;
      const records = Array.isArray(parsed)
        ? (parsed as RawTileFeedRecord[])
        : Array.isArray((parsed as { products?: unknown[] })?.products)
        ? ((parsed as { products: RawTileFeedRecord[] }).products)
        : [];
      if (records.length === 0) {
        setErrorMsg('Provide a JSON array of tile products or { "products": [...] }.');
        return;
      }
      await executeBatch(records, 'json_feed', 'Pasted Authorized Feed');
      setJsonText('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid JSON payload.');
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F6F6F3] p-6 space-y-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5E5E2] pb-4">
          <div>
            <div className="text-[10px] uppercase tracking-[0.2em] text-[#76767A] font-semibold">
              Tile-Only Ingestion & Sync
            </div>
            <h2 className="text-2xl font-medium tracking-[-0.02em] text-black mt-1">
              Simpolo Catalogue Importer & Audit
            </h2>
            <p className="text-xs text-[#464649] mt-1 max-w-2xl">
              Safely import official Simpolo JSON/CSV product feeds into the existing IndexedDB tile
              catalogue. Automatically excludes non-tile items (bathware, sanitaryware, faucets),
              separates surface textures from lifestyle photos, deduplicates records, and preserves
              verified specifications.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.csv"
              className="hidden"
              onChange={(e) => void handleFileUpload(e.target.files?.[0] ?? null)}
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={busy}
              className="inline-flex items-center gap-2 bg-black text-white px-4 py-2.5 text-[11px] uppercase tracking-[0.12em] font-semibold hover:bg-[#262629] disabled:opacity-50 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Import JSON / CSV Feed
            </button>
          </div>
        </div>

        {/* Data Quality Audit KPI Grid */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          {[
            { label: 'Unique Products', value: report.totalUniqueProducts, icon: Database },
            { label: 'Verified Records', value: report.totalVerifiedProducts, icon: ShieldCheck },
            { label: '3D-Ready Textures', value: report.usable3DTextures, icon: CheckCircle2 },
            { label: 'Missing Images', value: report.missingImages, icon: AlertCircle },
            { label: 'Duplicates Caught', value: report.duplicatesDetected, icon: RefreshCw },
          ].map((stat) => {
            const Icon = stat.icon;
            return (
              <div key={stat.label} className="bg-white border border-[#E5E5E2] p-4">
                <div className="flex items-center justify-between text-[#76767A]">
                  <span className="text-[10px] uppercase tracking-[0.12em] font-medium">
                    {stat.label}
                  </span>
                  <Icon className="w-3.5 h-3.5" />
                </div>
                <div className="text-2xl font-mono-tech font-medium text-black mt-2">
                  {stat.value}
                </div>
              </div>
            );
          })}
        </div>

        {errorMsg && (
          <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 text-xs">
            {errorMsg}
          </div>
        )}

        {/* Paste Feed Box */}
        <div className="bg-white border border-[#E5E5E2] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.1em] text-black">
              <FileSpreadsheet className="w-4 h-4" />
              Authorized Product Feed (JSON)
            </div>
            <button
              onClick={onOpenLibrary}
              className="text-[11px] uppercase tracking-[0.1em] text-[#464649] hover:text-black underline underline-offset-4 cursor-pointer"
            >
              Browse Imported Tiles →
            </button>
          </div>
          <textarea
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            rows={4}
            placeholder='[{"name":"Calacatta Oro Slab","sku":"SIM-CAL-01","collection":"Atelier Marble","category":"Marble","widthMm":600,"heightMm":1200,"finish":"Glossy","application":"floor_and_wall","surfaceImageUrl":"https://..."}]'
            className="w-full border border-[#E5E5E2] bg-[#F6F6F3] p-3 text-xs font-mono-tech focus:bg-white focus:border-black focus:outline-none"
          />
          <div className="flex justify-end">
            <button
              onClick={() => void handlePasteImport()}
              disabled={busy || !jsonText.trim()}
              className="bg-black text-white px-5 py-2 text-[11px] uppercase tracking-[0.12em] font-semibold hover:bg-[#262629] disabled:opacity-40 cursor-pointer"
            >
              {busy ? 'Importing...' : 'Run Safe Upsert'}
            </button>
          </div>
        </div>

        {/* Last Batch Summary */}
        {lastBatch && (
          <div className="bg-white border border-[#E5E5E2] p-5 space-y-3">
            <div className="text-xs font-semibold uppercase tracking-[0.1em] text-black">
              Last Import Summary — {lastBatch.entry.sourceName}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs font-mono-tech">
              <div>Discovered: <strong>{lastBatch.entry.discoveredCount}</strong></div>
              <div className="text-[#1F7A54]">Imported: <strong>{lastBatch.entry.importedCount}</strong></div>
              <div>Updated: <strong>{lastBatch.entry.updatedCount}</strong></div>
              <div>Duplicates: <strong>{lastBatch.entry.duplicateCount}</strong></div>
              <div className="text-[#B87B24]">Non-Tile Skipped: <strong>{lastBatch.entry.rejectedNonTileCount}</strong></div>
              <div className="text-[#B42318]">Failed: <strong>{lastBatch.entry.failedCount}</strong></div>
            </div>
          </div>
        )}

        {/* Import History */}
        <div className="bg-white border border-[#E5E5E2] p-5 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.1em] text-black">
            <History className="w-4 h-4" />
            Import History ({history.length})
          </div>
          {history.length === 0 ? (
            <p className="text-xs text-[#76767A]">
              No feed imports recorded yet. Upload a JSON/CSV product feed above or use the PDF
              Catalogue Import tab to ingest official Simpolo catalogues.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E5E2] text-[10px] uppercase tracking-[0.12em] text-[#76767A]">
                    <th className="py-2 pr-4">Source</th>
                    <th className="py-2 pr-4">Date</th>
                    <th className="py-2 pr-4">Imported</th>
                    <th className="py-2 pr-4">Updated</th>
                    <th className="py-2 pr-4">Excluded</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.id} className="border-b border-[#E5E5E2]/60 font-mono-tech">
                      <td className="py-2 pr-4 font-sans text-black">{h.sourceName}</td>
                      <td className="py-2 pr-4 text-[#76767A]">
                        {new Date(h.timestamp).toLocaleString()}
                      </td>
                      <td className="py-2 pr-4">{h.importedCount}</td>
                      <td className="py-2 pr-4">{h.updatedCount}</td>
                      <td className="py-2 pr-4">{h.rejectedNonTileCount}</td>
                      <td className="py-2 uppercase text-[10px]">{h.status}</td>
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
