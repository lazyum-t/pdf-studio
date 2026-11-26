// 2. 加工・編集・スタンプ・黒塗り・透かし・ノンブル系
import { PDFDocument, rgb, degrees } from 'pdf-lib';
import { drawSmartText, drawCenteredWatermark } from '../utils/textRender.js';
import { hexToRgbUnit, formatDateJp } from '../utils/toast.js';

/**
 * キャンバス上の全オーバーレイ（テキスト編集・追加・スタンプ・画像・黒塗り）をPDF本体へ焼き込む
 */
export async function commitOverlaysToPdf(pdfBytes, overlays, customFontBytes = null) {
  if (!overlays || overlays.length === 0) return pdfBytes;
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });

  for (const item of overlays) {
    if (item.pageIndex < 0 || item.pageIndex >= pdfDoc.getPageCount()) continue;
    const page = pdfDoc.getPage(item.pageIndex);
    const pageH = page.getHeight();

    if (item.type === 'redact') {
      const c = hexToRgbUnit(item.color || '#000000');
      page.drawRectangle({
        x: item.x,
        y: pageH - item.y - item.height,
        width: item.width,
        height: item.height,
        color: rgb(c.r, c.g, c.b),
        opacity: item.opacity ?? 1,
      });
    } else if (item.type === 'text') {
      await drawSmartText(pdfDoc, page, {
        text: item.text,
        x: item.x,
        yTop: item.y,
        fontSize: item.fontSize || 14,
        color: item.color || '#111827',
        bold: !!item.bold,
        opacity: item.opacity ?? 1,
        rotateDeg: item.rotation || 0,
        hasBg: !!item.hasBg,
        bgColor: item.bgColor || '#ffffff',
        isStamp: false,
        widthPt: item.width,
        heightPt: item.height,
        customFontBytes,
      });
    } else if (item.type === 'stamp') {
      await drawSmartText(pdfDoc, page, {
        text: item.text || '済',
        x: item.x,
        yTop: item.y,
        fontSize: item.fontSize || 22,
        color: item.color || '#dc2626',
        bold: true,
        opacity: item.opacity ?? 0.85,
        rotateDeg: item.rotation || -15,
        hasBg: false,
        isStamp: true,
        customFontBytes,
      });
    } else if (item.type === 'image' && item.imgBytes) {
      const img = item.imgMime === 'image/jpeg'
        ? await pdfDoc.embedJpg(item.imgBytes)
        : await pdfDoc.embedPng(item.imgBytes);
      page.drawImage(img, {
        x: item.x,
        y: pageH - item.y - item.height,
        width: item.width,
        height: item.height,
        opacity: item.opacity ?? 1,
        rotate: degrees(-(item.rotation || 0)),
      });
    }
  }

  return await pdfDoc.save();
}

/**
 * 安全な完全墨消し（黒塗り対象ページをpdf.jsで高解像度ラスタライズし、下層の元テキストを物理的に完全消去）
 */
export async function commitSecureRedaction(pdfBytes, overlays, customFontBytes, pdfjsLib) {
  // まず通常通りオーバーレイを焼き込んだ中間PDFを生成
  const withOverlays = await commitOverlaysToPdf(pdfBytes, overlays, customFontBytes);
  const redactedPageIndices = new Set(
    overlays.filter((o) => o.type === 'redact').map((o) => o.pageIndex)
  );
  if (redactedPageIndices.size === 0) {
    return withOverlays;
  }

  // pdf.js で対象ページを2.5x高解像度レンダリングし、新PDFへページ差し替え
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(withOverlays) });
  const jsDoc = await loadingTask.promise;

  const srcDoc = await PDFDocument.load(withOverlays, { ignoreEncryption: true });
  const dstDoc = await PDFDocument.create();
  const total = srcDoc.getPageCount();

  for (let i = 0; i < total; i++) {
    if (!redactedPageIndices.has(i)) {
      const [copied] = await dstDoc.copyPages(srcDoc, [i]);
      dstDoc.addPage(copied);
      continue;
    }

    const origPage = srcDoc.getPage(i);
    const { width: ptW, height: ptH } = origPage.getSize();
    const jsPage = await jsDoc.getPage(i + 1);
    const viewport = jsPage.getViewport({ scale: 2.5 });

    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await jsPage.render({ canvasContext: ctx, viewport }).promise;

    const pngDataUrl = canvas.toDataURL('image/png');
    const pngBytes = dataUrlToUint8Array(pngDataUrl);
    const embeddedPng = await dstDoc.embedPng(pngBytes);

    const flatPage = dstDoc.addPage([ptW, ptH]);
    flatPage.drawImage(embeddedPng, { x: 0, y: 0, width: ptW, height: ptH });
  }

  await jsDoc.destroy();
  return await dstDoc.save();
}

/**
 * ページ番号（ノンブル）・ヘッダー／フッターの全ページ一括挿入
 */
export async function applyHeaderFooter(pdfBytes, opts, customFontBytes = null) {
  const {
    template = '{page} / {total}',
    position = 'bottom-right',
    fontSize = 11,
    startNum = 1,
    color = '#374151',
    extraHeader = '',
  } = opts;

  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();
  const total = pages.length;
  const dateStr = formatDateJp();
  const marginX = 32;
  const marginY = 20;

  for (let i = 0; i < total; i++) {
    const page = pages[i];
    const { width, height } = page.getSize();
    const pageNum = startNum + i;

    const text = template
      .replaceAll('{page}', String(pageNum))
      .replaceAll('{total}', String(total + startNum - 1))
      .replaceAll('{date}', dateStr);

    // 概算幅（日本語対応のため全角をfontSize、半角を0.55*fontSizeで見積もり）
    const estWidth = estimateTextWidthPt(text, fontSize);
    let x = marginX;
    if (position.endsWith('center')) x = (width - estWidth) / 2;
    else if (position.endsWith('right')) x = Math.max(marginX, width - estWidth - marginX);

    const yTop = position.startsWith('top')
      ? marginY
      : Math.max(marginY, height - marginY - fontSize * 1.4);

    await drawSmartText(pdfDoc, page, {
      text,
      x,
      yTop,
      fontSize,
      color,
      customFontBytes,
    });

    // 追加ヘッダー文字列がある場合（上部中央に同時印字）
    if (extraHeader && extraHeader.trim()) {
      const hText = extraHeader
        .replaceAll('{page}', String(pageNum))
        .replaceAll('{total}', String(total + startNum - 1))
        .replaceAll('{date}', dateStr);
      const hW = estimateTextWidthPt(hText, fontSize);
      await drawSmartText(pdfDoc, page, {
        text: hText,
        x: Math.max(marginX, (width - hW) / 2),
        yTop: 16,
        fontSize,
        color,
        customFontBytes,
      });
    }
  }

  return await pdfDoc.save();
}

/**
 * テキスト透かし（ウォーターマーク）の一括適用
 */
export async function applyWatermarkText(pdfBytes, opts) {
  const {
    text = '社外秘',
    fontSize = 48,
    angleDeg = 45,
    opacity = 0.25,
    color = '#dc2626',
    pageIndices = null, // null なら全ページ
  } = opts;

  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const targets = pageIndices || pdfDoc.getPageIndices();

  for (const idx of targets) {
    const page = pdfDoc.getPage(idx);
    await drawCenteredWatermark(pdfDoc, page, {
      text,
      fontSize,
      color,
      opacity,
      angleDeg,
    });
  }
  return await pdfDoc.save();
}

/**
 * 画像（PNG印影・ロゴ・サイン）の透かし一括適用
 */
export async function applyWatermarkImage(pdfBytes, { imgBytes, imgMime, opacity = 0.3, angleDeg = 0, scaleRatio = 0.35, pageIndices = null }) {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const img = imgMime === 'image/jpeg'
    ? await pdfDoc.embedJpg(imgBytes)
    : await pdfDoc.embedPng(imgBytes);
  const targets = pageIndices || pdfDoc.getPageIndices();

  for (const idx of targets) {
    const page = pdfDoc.getPage(idx);
    const { width: pageW, height: pageH } = page.getSize();
    const targetW = pageW * scaleRatio;
    const ratio = targetW / img.width;
    const drawW = img.width * ratio;
    const drawH = img.height * ratio;
    const rad = (angleDeg * Math.PI) / 180;
    const cx = pageW / 2;
    const cy = pageH / 2;
    const x = cx - (drawW / 2) * Math.cos(rad) + (drawH / 2) * Math.sin(rad);
    const y = cy - (drawW / 2) * Math.sin(rad) - (drawH / 2) * Math.cos(rad);

    page.drawImage(img, {
      x,
      y,
      width: drawW,
      height: drawH,
      opacity,
      rotate: degrees(angleDeg),
    });
  }
  return await pdfDoc.save();
}

function estimateTextWidthPt(str, fontSize) {
  let w = 0;
  for (const ch of String(str || '')) {
    w += ch.charCodeAt(0) > 127 ? fontSize * 1.05 : fontSize * 0.58;
  }
  return w + 8;
}

function dataUrlToUint8Array(dataUrl) {
  const base64 = dataUrl.split(',')[1];
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}
