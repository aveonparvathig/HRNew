// The words in a PDF bill. Most bills (hotels, flights, cabs) carry their
// text, which is exact and quick to read. A scanned one is only pictures,
// so its pages are drawn and read like photos.
// pdf.js is imported on demand, so it never weighs down the page bundle.
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { ocrImage, parseReceipt, preprocessImage } from './ocr';

const MAX_TEXT_PAGES = 10;
const MAX_SCANNED_PAGES = 3; // each takes seconds to read
const PAGE_PIXELS = 1800; // longest side of a drawn page

export interface TextPiece { str: string; x: number; y: number; height: number }

// A PDF places pieces of text anywhere, in any order. Put them back into
// lines, top to bottom and left to right, so "Total" sits beside its amount.
export function piecesToLines(pieces: TextPiece[]): string[] {
  const rows: { y: number; pieces: TextPiece[] }[] = [];
  for (const p of [...pieces].sort((a, b) => b.y - a.y)) {
    if (!p.str.trim()) continue;
    const row = rows[rows.length - 1];
    if (row && Math.abs(row.y - p.y) <= Math.max(2, p.height * 0.4)) row.pieces.push(p);
    else rows.push({ y: p.y, pieces: [p] });
  }
  return rows.map(r => r.pieces.sort((a, b) => a.x - b.x).map(p => p.str.trim()).join(' ').replace(/\s+/g, ' '));
}

async function ownText(doc: PDFDocumentProxy): Promise<string> {
  const lines: string[] = [];
  for (let n = 1; n <= Math.min(doc.numPages, MAX_TEXT_PAGES); n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    lines.push(...piecesToLines(items.flatMap(i => ('str' in i
      ? [{ str: i.str, x: i.transform[4], y: i.transform[5], height: i.height }] : []))));
  }
  return lines.join('\n');
}

async function pictureText(doc: PDFDocumentProxy, onProgress: (pct: number) => void): Promise<string> {
  const pages = Math.min(doc.numPages, MAX_SCANNED_PAGES);
  const texts: string[] = [];
  for (let n = 1; n <= pages; n++) {
    const page = await doc.getPage(n);
    const size = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: PAGE_PIXELS / Math.max(size.width, size.height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise;
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) continue;
    const { processed } = await preprocessImage(new File([blob], 'page.png', { type: 'image/png' }));
    const { text } = await ocrImage(processed, pct => onProgress(Math.round(((n - 1) * 100 + pct) / pages)));
    texts.push(text);
  }
  return texts.join('\n');
}

export async function readPdf(file: File, onProgress: (pct: number) => void): Promise<string> {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  // A password-protected or damaged file is refused here
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
  try {
    const doc = await task.promise;
    const text = await ownText(doc);
    // No amount in the text: a scan, perhaps with a stamp or footer typed on it
    if (parseReceipt(text).amount) return text;
    const seen = await pictureText(doc, onProgress);
    return parseReceipt(seen).amount || !text.trim() ? seen : text;
  } finally {
    await task.destroy();
  }
}
