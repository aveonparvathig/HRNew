// A receipt the user added, photo or PDF: the file to keep, and its words.
import { ocrImage, preprocessImage } from './ocr';
import { readPdf } from './pdfText';
import { MAX_RECEIPT_BYTES, readAsDataUri } from './expense';

export interface OpenedReceipt {
  data: string; // data URI to store
  read: (onProgress: (pct: number) => void) => Promise<string>;
}

const isPdf = (file: File) => file.type === 'application/pdf';

// Why this file cannot be a receipt, or '' when it can
export function receiptFileProblem(file: File): string {
  if (isPdf(file)) return file.size > MAX_RECEIPT_BYTES ? 'The PDF must be under 8 MB.' : '';
  return file.type.startsWith('image/') ? '' : 'Add a photo or a PDF.';
}

export async function openReceipt(file: File): Promise<OpenedReceipt> {
  if (isPdf(file)) return { data: await readAsDataUri(file), read: onProgress => readPdf(file, onProgress) };
  const { processed, original } = await preprocessImage(file);
  return { data: original, read: async onProgress => (await ocrImage(processed, onProgress)).text };
}
