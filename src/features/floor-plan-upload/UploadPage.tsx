import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  FileText,
  Image as ImageIcon,
  Loader2,
  Ruler,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { analyzeFloorPlanImage } from '../../engine/cv/floorPlanCV';
import { renderPdfPageToImage } from '../../services/pdfService';
import { useAppStore } from '../../store/useAppStore';

interface UploadPageProps {
  onAnalysisComplete: (status: 'success' | 'partial' | 'manual_needed', summary: string) => void;
}

export const UploadPage: React.FC<UploadPageProps> = ({ onAnalysisComplete }) => {
  const uploadedFile = useAppStore((s) => s.uploadedFile);
  const setUploadedFile = useAppStore((s) => s.setUploadedFile);
  const calibration = useAppStore((s) => s.calibration);
  const updateCalibration = useAppStore((s) => s.updateCalibration);
  const setFloorPlan = useAppStore((s) => s.setFloorPlan);
  const setCvDiagnostics = useAppStore((s) => s.setCvDiagnostics);
  const setPage = useAppStore((s) => s.setPage);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeStepIdx, setAnalyzeStepIdx] = useState(0);
  const analyzeSteps = [
    'Detecting structural walls & openings...',
    'Reading blueprint labels & dimensions (OCR)...',
    'Reconstructing rooms, balconies & curved boundaries...',
    'Validating geometry & building 3D topology...',
  ];

  useEffect(() => {
    if (!isAnalyzing) {
      setAnalyzeStepIdx(0);
      return;
    }
    const timer = window.setInterval(() => {
      setAnalyzeStepIdx((i) => (i + 1) % analyzeSteps.length);
    }, 1400);
    return () => window.clearInterval(timer);
  }, [isAnalyzing]);
  const [pdfTextHints, setPdfTextHints] = useState<string[]>([]);

  // Interactive scale calibration line drawing
  const [isCalibratingLine, setIsCalibratingLine] = useState(false);
  const [calStart, setCalStart] = useState<[number, number] | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const handleFile = async (file: File) => {
    setErrorMsg('');
    const validTypes = ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf'];
    const ext = file.name.split('.').pop()?.toLowerCase();
    if (!validTypes.includes(file.type) && !['jpg', 'jpeg', 'png', 'pdf'].includes(ext ?? '')) {
      setErrorMsg('Unsupported file format. Please upload a JPG, JPEG, PNG, or PDF floor plan.');
      return;
    }
    if (file.size > 30 * 1024 * 1024) {
      setErrorMsg('File exceeds 30 MB limit.');
      return;
    }

    setUploadProgress(25);
    try {
      if (file.type === 'application/pdf' || ext === 'pdf') {
        const buffer = await file.arrayBuffer();
        setUploadProgress(60);
        const rendered = await renderPdfPageToImage(buffer, 1, 2.0);
        setPdfTextHints(rendered.extractedTextHints);
        setUploadedFile({
          name: file.name,
          mimeType: 'application/pdf',
          sizeBytes: file.size,
          dataUrl: rendered.dataUrl,
          isPdf: true,
          pdfPageCount: rendered.pageCount,
          selectedPdfPage: 1,
          rawPdfBuffer: buffer,
        });
        setUploadProgress(100);
      } else {
        const reader = new FileReader();
        reader.onprogress = (ev) => {
          if (ev.lengthComputable) {
            setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
          }
        };
        reader.onload = () => {
          setPdfTextHints([]);
          setUploadedFile({
            name: file.name,
            mimeType: file.type,
            sizeBytes: file.size,
            dataUrl: String(reader.result),
            isPdf: false,
            pdfPageCount: 1,
            selectedPdfPage: 1,
          });
          setUploadProgress(100);
        };
        reader.readAsDataURL(file);
      }
      updateCalibration({ calibrationLinePx: null });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to process file.');
      setUploadProgress(0);
    }
  };

  const handleSelectPdfPage = async (pageNum: number) => {
    if (!uploadedFile?.rawPdfBuffer) return;
    setUploadProgress(50);
    try {
      const rendered = await renderPdfPageToImage(uploadedFile.rawPdfBuffer, pageNum, 2.0);
      setPdfTextHints(rendered.extractedTextHints);
      setUploadedFile({
        ...uploadedFile,
        selectedPdfPage: rendered.pageNumber,
        dataUrl: rendered.dataUrl,
      });
      updateCalibration({ calibrationLinePx: null });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to render PDF page.');
    } finally {
      setUploadProgress(100);
    }
  };

  const getImagePixelCoords = (e: React.MouseEvent<HTMLDivElement>): [number, number] | null => {
    const img = imgRef.current;
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const scaleX = img.naturalWidth / rect.width;
    const scaleY = img.naturalHeight / rect.height;
    return [
      Math.round((e.clientX - rect.left) * scaleX),
      Math.round((e.clientY - rect.top) * scaleY),
    ];
  };

  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isCalibratingLine) return;
    const pt = getImagePixelCoords(e);
    if (!pt) return;
    if (!calStart) {
      setCalStart(pt);
    } else {
      updateCalibration({ calibrationLinePx: { start: calStart, end: pt } });
      setCalStart(null);
      setIsCalibratingLine(false);
    }
  };

  const handleAnalyze = async () => {
    if (!uploadedFile) return;
    setIsAnalyzing(true);
    setErrorMsg('');
    try {
      const result = await analyzeFloorPlanImage({
        dataUrl: uploadedFile.dataUrl,
        planName: uploadedFile.name,
        ceilingHeight: calibration.ceilingHeight,
        floors: calibration.floors,
        knownWallMeters: calibration.knownWallMeters,
        calibrationLinePx: calibration.calibrationLinePx,
        textHints: pdfTextHints,
        rawPdfBuffer: uploadedFile.rawPdfBuffer,
        pdfPageIndex: (uploadedFile.selectedPdfPage ?? 1) - 1,
      });
      setFloorPlan(result.plan, false);
      setCvDiagnostics(result.diagnostics);
      onAnalysisComplete(result.status, result.summaryMessage);
      setPage('analysis');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Floor plan analysis failed.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-[#141414] flex flex-col">
      <header className="h-14 border-b border-[#E5E5E2] bg-white px-6 flex items-center justify-between">
        <button
          onClick={() => setPage('landing')}
          className="flex items-center gap-2 text-[11px] uppercase tracking-[0.12em] font-medium text-[#76767A] hover:text-black cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Home</span>
        </button>
        <div className="flex items-center gap-2.5">
          <img
            src="/images/simpolo-logo.webp"
            alt="Simpolo"
            className="h-6 w-auto object-contain invert"
          />
          <span className="text-[10px] uppercase tracking-[0.12em] text-[#76767A] hidden sm:inline border-l border-[#E5E5E2] pl-2.5">
            Upload & Calibrate
          </span>
        </div>
        <div className="w-24" />
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-8 grid lg:grid-cols-12 gap-8">
        {/* Left: Upload & Preview Area */}
        <div className="lg:col-span-8 flex flex-col gap-4">
          {!uploadedFile ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const f = e.dataTransfer.files?.[0];
                if (f) handleFile(f);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`flex-1 min-h-[420px] rounded-2xl border-2 border-dashed flex flex-col items-center justify-center p-10 text-center transition-colors cursor-pointer ${
                isDragging
                  ? 'border-[#9A7B56] bg-[#9A7B56]/8'
                  : 'border-[#D5CDC0] bg-white hover:border-[#9A7B56]'
              }`}
            >
              <div className="w-14 h-14 rounded-2xl bg-[#F3EFE7] flex items-center justify-center mb-4">
                <UploadCloud className="w-7 h-7 text-[#9A7B56]" />
              </div>
              <h2 className="font-serif-display text-2xl font-semibold">
                Drop your architectural floor plan here
              </h2>
              <p className="text-sm text-[#6B655E] mt-2 max-w-md">
                Supports high-resolution JPG, JPEG, PNG, or multi-page PDF blueprints.
              </p>
              <button
                type="button"
                className="mt-6 px-5 py-2.5 rounded-xl bg-[#1F1E1C] text-white text-xs font-medium hover:bg-[#33312E] cursor-pointer"
              >
                Browse Files
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFile(f);
                }}
              />
            </div>
          ) : (
            <div className="bg-white border border-[#E6E0D6] rounded-2xl p-4 flex flex-col gap-3">
              {/* File Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E6E0D6]">
                <div className="flex items-center gap-2.5">
                  {uploadedFile.isPdf ? (
                    <FileText className="w-4 h-4 text-[#9A7B56]" />
                  ) : (
                    <ImageIcon className="w-4 h-4 text-[#9A7B56]" />
                  )}
                  <span className="text-xs font-medium">{uploadedFile.name}</span>
                  <span className="text-[11px] font-mono-tech text-[#6B655E]">
                    ({(uploadedFile.sizeBytes / 1024).toFixed(0)} KB)
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 text-xs rounded-lg border border-[#E6E0D6] hover:bg-[#F3EFE7] cursor-pointer"
                  >
                    Replace
                  </button>
                  <button
                    onClick={() => {
                      setUploadedFile(null);
                      setUploadProgress(0);
                    }}
                    className="p-1.5 text-xs rounded-lg border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer"
                    title="Remove file"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleFile(f);
                    }}
                  />
                </div>
              </div>

              {/* Multi-page PDF selector */}
              {uploadedFile.isPdf && uploadedFile.pdfPageCount > 1 && (
                <div className="flex items-center justify-between bg-[#FAF8F4] px-3 py-2 rounded-lg border border-[#E6E0D6] text-xs">
                  <span className="text-[#6B655E]">
                    PDF Page {uploadedFile.selectedPdfPage} of {uploadedFile.pdfPageCount}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {Array.from({ length: uploadedFile.pdfPageCount }, (_, i) => i + 1).map(
                      (pg) => (
                        <button
                          key={pg}
                          onClick={() => handleSelectPdfPage(pg)}
                          className={`px-2.5 py-1 rounded text-xs cursor-pointer ${
                            uploadedFile.selectedPdfPage === pg
                              ? 'bg-[#1F1E1C] text-white'
                              : 'bg-white border border-[#E6E0D6] hover:bg-[#F3EFE7]'
                          }`}
                        >
                          {pg}
                        </button>
                      )
                    )}
                  </div>
                </div>
              )}

              {/* Large Preview Area with optional Calibration Line clicker */}
              <div
                onClick={handlePreviewClick}
                className={`relative bg-[#F3EFE7] rounded-xl overflow-hidden flex items-center justify-center min-h-[380px] max-h-[540px] ${
                  isCalibratingLine ? 'cursor-crosshair ring-2 ring-[#9A7B56]' : ''
                }`}
              >
                <img
                  ref={imgRef}
                  src={uploadedFile.dataUrl}
                  alt="Uploaded floor plan preview"
                  className="max-h-[520px] w-auto object-contain select-none"
                />
                {isCalibratingLine && (
                  <div className="absolute top-3 left-3 bg-[#1F1E1C]/85 text-white text-xs px-3 py-1.5 rounded-full">
                    {calStart
                      ? 'Click the END point of the known wall'
                      : 'Click the START point of a known wall'}
                  </div>
                )}
              </div>

              {uploadProgress > 0 && uploadProgress < 100 && (
                <div className="w-full bg-[#E6E0D6] h-1.5 rounded-full overflow-hidden">
                  <div
                    className="bg-[#9A7B56] h-full transition-all"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Right: Calibration Settings */}
        <div className="lg:col-span-4">
          <div className="bg-white border border-[#E6E0D6] rounded-2xl p-5 space-y-5 sticky top-6">
            <div>
              <h3 className="text-sm font-semibold">Scale & Spatial Calibration</h3>
              <p className="text-xs text-[#6B655E] mt-1">
                Provide one known wall measurement so 2D pixels convert accurately into real-world meters.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#1F1E1C] mb-1">
                  Known Wall Measurement (meters)
                </label>
                <input
                  type="number"
                  step={0.1}
                  min={0.5}
                  max={50}
                  value={calibration.knownWallMeters}
                  onChange={(e) =>
                    updateCalibration({
                      knownWallMeters: Math.max(0.5, Number(e.target.value) || 5.0),
                    })
                  }
                  className="w-full px-3 py-2 text-sm border border-[#E6E0D6] rounded-lg bg-[#FAF8F4]"
                />
              </div>

              {uploadedFile && (
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      setIsCalibratingLine(!isCalibratingLine);
                      setCalStart(null);
                    }}
                    className={`w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      isCalibratingLine
                        ? 'bg-[#9A7B56] text-white border-[#9A7B56]'
                        : 'bg-[#FAF8F4] text-[#1F1E1C] border-[#E6E0D6] hover:border-[#9A7B56]'
                    }`}
                  >
                    <Ruler className="w-3.5 h-3.5" />
                    <span>
                      {calibration.calibrationLinePx
                        ? 'Redraw Calibration Line on Plan'
                        : 'Mark Known Wall on Plan'}
                    </span>
                  </button>
                  {calibration.calibrationLinePx && (
                    <p className="text-[11px] text-[#2E7D5B] mt-1 font-mono-tech">
                      ✓ Calibration span marked (
                      {Math.round(
                        Math.hypot(
                          calibration.calibrationLinePx.end[0] -
                            calibration.calibrationLinePx.start[0],
                          calibration.calibrationLinePx.end[1] -
                            calibration.calibrationLinePx.start[1]
                        )
                      )}{' '}
                      px = {calibration.knownWallMeters} m)
                    </p>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#1F1E1C] mb-1">
                  Floor-to-Ceiling Height (meters)
                </label>
                <input
                  type="number"
                  step={0.1}
                  min={2.2}
                  max={6.0}
                  value={calibration.ceilingHeight}
                  onChange={(e) =>
                    updateCalibration({
                      ceilingHeight: Math.max(2.2, Number(e.target.value) || 3.0),
                    })
                  }
                  className="w-full px-3 py-2 text-sm border border-[#E6E0D6] rounded-lg bg-[#FAF8F4]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#1F1E1C] mb-1">
                  Number of Floors
                </label>
                <input
                  type="number"
                  min={1}
                  max={4}
                  value={calibration.floors}
                  onChange={(e) =>
                    updateCalibration({
                      floors: Math.max(1, Math.min(4, Number(e.target.value) || 1)),
                    })
                  }
                  className="w-full px-3 py-2 text-sm border border-[#E6E0D6] rounded-lg bg-[#FAF8F4]"
                />
              </div>
            </div>

            <button
              onClick={handleAnalyze}
              disabled={!uploadedFile || isAnalyzing}
              className="w-full relative overflow-hidden flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[#1F1E1C] text-[#FAF8F4] text-sm font-medium hover:bg-[#33312E] disabled:opacity-75 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              {isAnalyzing && (
                <span className="absolute inset-0 bg-gradient-to-r from-transparent via-white/15 to-transparent animate-pulse pointer-events-none" />
              )}
              {isAnalyzing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Analyzing Floor Plan...</span>
                </>
              ) : (
                <>
                  <span>Analyze Floor Plan</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            {isAnalyzing && (
              <div className="space-y-1.5 pt-1">
                <div className="h-1.5 w-full bg-[#E6E0D6] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#1F1E1C] rounded-full transition-all duration-700 ease-out"
                    style={{ width: `${Math.min(92, 25 + analyzeStepIdx * 22)}%` }}
                  />
                </div>
                <p className="text-[11px] text-[#6E6A63] text-center animate-pulse">
                  {analyzeSteps[analyzeStepIdx]}
                </p>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
