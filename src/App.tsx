import { useState } from 'react';
import { FloorPlanEditorPage } from './features/floor-plan-editor/FloorPlanEditorPage';
import { UploadPage } from './features/floor-plan-upload/UploadPage';
import { GeneratingPage } from './features/model-generation/GeneratingPage';
import { LandingPage } from './pages/LandingPage';
import { StudioPage } from './pages/StudioPage';
import { TileStudioPage } from './features/tile-studio/TileStudioPage';
import { useAppStore } from './store/useAppStore';

export function App() {
  const currentPage = useAppStore((s) => s.currentPage);
  const [analysisMeta, setAnalysisMeta] = useState<{
    status: 'success' | 'partial' | 'manual_needed';
    summary: string;
  }>({
    status: 'success',
    summary: '',
  });

  if (currentPage === 'landing') {
    return <LandingPage />;
  }

  if (currentPage === 'upload') {
    return (
      <UploadPage
        onAnalysisComplete={(status, summary) => setAnalysisMeta({ status, summary })}
      />
    );
  }

  if (currentPage === 'analysis') {
    return (
      <FloorPlanEditorPage
        analysisStatus={analysisMeta.status}
        analysisSummary={analysisMeta.summary}
      />
    );
  }

  if (currentPage === 'generating') {
    return <GeneratingPage />;
  }

  if (currentPage === 'tile-studio') {
    return <TileStudioPage />;
  }

  return <StudioPage />;
}

export default App;
