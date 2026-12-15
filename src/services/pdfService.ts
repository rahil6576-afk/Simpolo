import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfRenderResult {
  pageCount: number;
  pageNumber: number;
  dataUrl: string;
  width: number;
  height: number;
  extractedTextHints: string[];
}

export async function renderPdfPageToImage(
  buffer: ArrayBuffer,
  pageNumber = 1,
  scale = 2.0
): Promise<PdfRenderResult> {
  const loadingTask = pdfjsLib.getDocument({ data: buffer.slice(0) });
  const pdf = await loadingTask.promise;
  const clampedPage = Math.max(1, Math.min(pdf.numPages, pageNumber));
  const page = await pdf.getPage(clampedPage);

  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not initialize 2D canvas for PDF rendering');

  await page.render({ canvasContext: ctx, viewport, canvas }).promise;

  // Extract any vector text labels (room names, dimensions)
  const extractedTextHints: string[] = [];
  try {
    const textContent = await page.getTextContent();
    for (const item of textContent.items) {
      if ('str' in item && item.str.trim().length > 1) {
        extractedTextHints.push(item.str.trim());
      }
    }
  } catch {
    // Non-fatal if PDF has no text layer
  }

  return {
    pageCount: pdf.numPages,
    pageNumber: clampedPage,
    dataUrl: canvas.toDataURL('image/png'),
    width: canvas.width,
    height: canvas.height,
    extractedTextHints,
  };
}
