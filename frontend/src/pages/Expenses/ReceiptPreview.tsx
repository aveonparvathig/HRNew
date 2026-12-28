import { useEffect, useState } from 'react';

// A receipt on screen: a photo, or a PDF in the browser's own viewer.
export default function ReceiptPreview({ dataUri, name }: { dataUri: string; name: string }) {
  const isPdf = dataUri.startsWith('data:application/pdf');
  const [pdfUrl, setPdfUrl] = useState('');

  useEffect(() => {
    if (!isPdf) return;
    let url = '';
    try {
      const bytes = Uint8Array.from(atob(dataUri.slice(dataUri.indexOf(',') + 1)), c => c.charCodeAt(0));
      url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      setPdfUrl(url);
    } catch { setPdfUrl(''); }
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [dataUri, isPdf]);

  if (!isPdf) return <img className="ef-preview-img" src={dataUri} alt={`Receipt ${name}`} />;
  if (!pdfUrl) return null;
  return (
    <div className="ef-preview-pdf">
      <iframe src={pdfUrl} title={`Receipt ${name}`} />
      <a href={pdfUrl} target="_blank" rel="noreferrer">Open the PDF in a new tab</a>
    </div>
  );
}
