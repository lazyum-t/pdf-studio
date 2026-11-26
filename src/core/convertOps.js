// 3. 変換・書き出し系（PDF→PNG/JPG/ZIP、複数画像→PDF、HTML要素→PDF）
import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';

/** 指定1ページをCanvasにレンダリングしてBlobを返す */
export async function exportPageAsImage(pdfBytes, pageIndex, format = 'png', scale = 2.0, pdfjsLib) {
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(pdfBytes) }).promise;
  try {
    const page = await doc.getPage(pageIndex + 1);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;

    const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
    const quality = format === 'jpeg' ? 0.92 : undefined;
    return await new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
  } finally {
    await doc.destroy();
  }
}

/** 全ページを高解像度画像化し、JSZipで1つのZIPアーカイブにまとめて返す */
export async function exportAllPagesAsZip(pdfBytes, format = 'png', scale = 2.0, baseName = 'document', pdfjsLib, onProgress) {
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(pdfBytes) }).promise;
  const zip = new JSZip();
  const ext = format === 'jpeg' ? 'jpg' : 'png';
  const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const quality = format === 'jpeg' ? 0.92 : undefined;
  const cleanBase = baseName.replace(/\.pdf$/i, '') || 'pdf_pages';

  try {
    const total = doc.numPages;
    for (let i = 1; i <= total; i++) {
      if (onProgress) onProgress(i, total);
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;

      const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
      const pad = String(i).padStart(String(total).length < 2 ? 2 : String(total).length, '0');
      zip.file(`${cleanBase}_page_${pad}.${ext}`, blob);
    }
    return await zip.generateAsync({ type: 'blob' });
  } finally {
    await doc.destroy();
  }
}

/** 複数画像（JPG/PNG/WebP）から1つのPDFを生成 */
export async function buildPdfFromImages(imageItems, pageMode = 'a4-fit') {
  const pdfDoc = await PDFDocument.create();
  const A4_W = 595.28;
  const A4_H = 841.89;

  for (const item of imageItems) {
    let embedded;
    if (item.mime === 'image/jpeg' || item.mime === 'image/jpg') {
      embedded = await pdfDoc.embedJpg(item.bytes);
    } else if (item.mime === 'image/png') {
      embedded = await pdfDoc.embedPng(item.bytes);
    } else {
      // WebP等はCanvas経由でPNG変換してから埋め込む
      const pngBytes = await convertDataUrlToPngBytes(item.dataUrl);
      embedded = await pdfDoc.embedPng(pngBytes);
    }

    const imgW = embedded.width;
    const imgH = embedded.height;

    if (pageMode === 'image-size') {
      const page = pdfDoc.addPage([imgW, imgH]);
      page.drawImage(embedded, { x: 0, y: 0, width: imgW, height: imgH });
    } else {
      const margin = pageMode === 'a4-fit' ? 28 : 0;
      const availW = A4_W - margin * 2;
      const availH = A4_H - margin * 2;
      const scale = Math.min(availW / imgW, availH / imgH);
      const drawW = imgW * scale;
      const drawH = imgH * scale;
      const page = pdfDoc.addPage([A4_W, A4_H]);
      page.drawImage(embedded, {
        x: (A4_W - drawW) / 2,
        y: (A4_H - drawH) / 2,
        width: drawW,
        height: drawH,
      });
    }
  }

  return await pdfDoc.save();
}

/** HTML要素（請求書・レポート等）を高解像度A4マルチページPDFバイト列へ変換 */
export async function renderHtmlElementToPdfBytes(element) {
  // 画面幅に依存せず常にA4標準幅(794px)で美しくレイアウトしてキャプチャする
  const sandbox = document.createElement('div');
  sandbox.style.position = 'fixed';
  sandbox.style.left = '-10000px';
  sandbox.style.top = '0';
  sandbox.style.width = '794px';
  sandbox.style.background = '#ffffff';
  sandbox.style.padding = '36px 40px';
  sandbox.style.boxSizing = 'border-box';
  sandbox.style.color = '#111827';
  sandbox.innerHTML = element.innerHTML;
  document.body.appendChild(sandbox);

  let canvas;
  try {
    canvas = await html2canvas(sandbox, {
      scale: 2,
      width: 794,
      windowWidth: 794,
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
    });
  } finally {
    sandbox.remove();
  }

  const imgData = canvas.toDataURL('image/png');
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();

  const imgW = pageW;
  const imgH = (canvas.height * imgW) / canvas.width;

  let heightLeft = imgH;
  let position = 0;

  pdf.addImage(imgData, 'PNG', 0, position, imgW, imgH);
  heightLeft -= pageH;

  // 微小な1〜12ptのはみ出しで不要な白紙2ページ目ができないよう閾値を設定
  while (heightLeft > 12) {
    position -= pageH;
    pdf.addPage();
    pdf.addImage(imgData, 'PNG', 0, position, imgW, imgH);
    heightLeft -= pageH;
  }

  const arrayBuffer = pdf.output('arraybuffer');
  return new Uint8Array(arrayBuffer);
}

async function convertDataUrlToPngBytes(dataUrl) {
  const img = new Image();
  img.src = dataUrl;
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
  });
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  c.getContext('2d').drawImage(img, 0, 0);
  const pngUrl = c.toDataURL('image/png');
  const bin = atob(pngUrl.split(',')[1]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
