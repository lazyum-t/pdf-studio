// 日本語＆Unicode完全対応 スマートPDFテキスト／スタンプ描画エンジン
// - ASCIIのみ & カスタムフォント未指定 & 枠なし → pdf-lib標準フォントでベクター描画
// - カスタムTTF/OTF読込済み → @pdf-lib/fontkit によるサブセット埋め込みベクター描画
// - 日本語・絵文字等（カスタムフォント未指定） → 4x高DPIオフスクリーンCanvasで鮮明にレンダリングしPNG埋め込み

import { StandardFonts, rgb, degrees } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { hexToRgbUnit, isAsciiOnly } from './toast.js';

/**
 * テキストまたは枠付きスタンプを高解像度PNGバイト列にレンダリングする
 */
export function renderTextToPngBytes({
  text,
  fontSize = 16,
  color = '#111827',
  bold = false,
  hasBg = false,
  bgColor = '#ffffff',
  isStamp = false,
  maxWidthPt = null,
  dpiScale = 4,
}) {
  const lines = String(text || '').split('\n');
  const fontFamily = '"Hiragino Sans", "Yu Gothic UI", "Meiryo", "Noto Sans JP", sans-serif';
  const fontWeight = (bold || isStamp) ? '700' : '400';
  const lineHeightPt = fontSize * 1.28;

  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  mctx.font = `${fontWeight} ${fontSize * dpiScale}px ${fontFamily}`;

  // 折り返し処理（maxWidthPtが指定されている場合）
  const wrappedLines = [];
  if (maxWidthPt && maxWidthPt > 20) {
    const maxPx = maxWidthPt * dpiScale;
    for (const rawLine of lines) {
      if (!rawLine) {
        wrappedLines.push('');
        continue;
      }
      let current = '';
      for (const ch of rawLine) {
        const test = current + ch;
        if (mctx.measureText(test).width > maxPx && current.length > 0) {
          wrappedLines.push(current);
          current = ch;
        } else {
          current = test;
        }
      }
      if (current) wrappedLines.push(current);
    }
  } else {
    wrappedLines.push(...lines);
  }

  let maxLinePx = 0;
  for (const line of wrappedLines) {
    const w = mctx.measureText(line || ' ').width;
    if (w > maxLinePx) maxLinePx = w;
  }

  const padXPt = isStamp ? Math.max(8, fontSize * 0.45) : (hasBg ? 4 : 2);
  const padYPt = isStamp ? Math.max(4, fontSize * 0.25) : (hasBg ? 3 : 2);

  const widthPt = Math.max(maxWidthPt || 0, maxLinePx / dpiScale + padXPt * 2);
  const heightPt = Math.max(lineHeightPt, wrappedLines.length * lineHeightPt) + padYPt * 2;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(4, Math.ceil(widthPt * dpiScale));
  canvas.height = Math.max(4, Math.ceil(heightPt * dpiScale));
  const ctx = canvas.getContext('2d');

  // 背景塗りつぶし（既存文字を隠す白抜き等）
  if (hasBg) {
    ctx.fillStyle = bgColor || '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  // スタンプ枠線
  if (isStamp) {
    const bw = Math.max(2, fontSize * 0.1) * dpiScale;
    const radius = 6 * dpiScale;
    ctx.strokeStyle = color;
    ctx.lineWidth = bw;
    ctx.beginPath();
    ctx.roundRect(bw / 2, bw / 2, canvas.width - bw, canvas.height - bw, radius);
    ctx.stroke();
  }

  ctx.font = `${fontWeight} ${fontSize * dpiScale}px ${fontFamily}`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';

  wrappedLines.forEach((line, idx) => {
    const yPx = (padYPt + idx * lineHeightPt + fontSize * 0.12) * dpiScale;
    ctx.fillText(line, padXPt * dpiScale, yPx);
  });

  const dataUrl = canvas.toDataURL('image/png');
  const base64 = dataUrl.split(',')[1];
  const binStr = atob(base64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }

  return { bytes, widthPt, heightPt };
}

/**
 * pdf-libドキュメント上にスマートにテキストを描画（日本語完全対応・WinAnsiエラー回避）
 * 座標はPDF左下原点 (x, yBottom) または左上基準 (x, topFromPageTop) で指定可能
 */
export async function drawSmartText(pdfDoc, page, opts) {
  const {
    text,
    x,
    yTop,            // ページ上端からの距離(pt)
    fontSize = 14,
    color = '#111827',
    bold = false,
    opacity = 1,
    rotateDeg = 0,
    hasBg = false,
    bgColor = '#ffffff',
    isStamp = false,
    widthPt = null,
    heightPt = null,
    customFontBytes = null,
  } = opts;

  if (!text || !String(text).trim()) return;
  const pageHeight = page.getHeight();
  const c = hexToRgbUnit(color);

  // 1) ASCIIのみ、単一行、枠なし、カスタムフォントなし → pdf-lib標準フォント
  const canUseStandard = isAsciiOnly(text) && !isStamp && !String(text).includes('\n') && !customFontBytes;
  if (canUseStandard) {
    const font = await pdfDoc.embedFont(bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica);
    const textW = font.widthOfTextAtSize(text, fontSize);
    const textH = fontSize * 1.25;
    const boxW = Math.max(widthPt || 0, textW + 4);
    const boxH = Math.max(heightPt || 0, textH + 2);
    const yPdfBottom = pageHeight - yTop - boxH;

    if (hasBg) {
      const bg = hexToRgbUnit(bgColor);
      page.drawRectangle({
        x,
        y: yPdfBottom,
        width: boxW,
        height: boxH,
        color: rgb(bg.r, bg.g, bg.b),
        opacity,
        rotate: degrees(-rotateDeg),
      });
    }

    page.drawText(text, {
      x: x + 2,
      y: pageHeight - yTop - fontSize * 0.92,
      size: fontSize,
      font,
      color: rgb(c.r, c.g, c.b),
      opacity,
      rotate: degrees(-rotateDeg),
    });
    return;
  }

  // 2) カスタム日本語TTF/OTFフォントがある場合（枠なし・単一行）
  if (customFontBytes && !isStamp && !String(text).includes('\n')) {
    pdfDoc.registerFontkit(fontkit);
    const font = await pdfDoc.embedFont(customFontBytes, { subset: true });
    const textW = font.widthOfTextAtSize(text, fontSize);
    const textH = fontSize * 1.3;
    const boxW = Math.max(widthPt || 0, textW + 4);
    const boxH = Math.max(heightPt || 0, textH + 2);
    const yPdfBottom = pageHeight - yTop - boxH;

    if (hasBg) {
      const bg = hexToRgbUnit(bgColor);
      page.drawRectangle({
        x,
        y: yPdfBottom,
        width: boxW,
        height: boxH,
        color: rgb(bg.r, bg.g, bg.b),
        opacity,
        rotate: degrees(-rotateDeg),
      });
    }

    page.drawText(text, {
      x: x + 2,
      y: pageHeight - yTop - fontSize * 0.95,
      size: fontSize,
      font,
      color: rgb(c.r, c.g, c.b),
      opacity,
      rotate: degrees(-rotateDeg),
    });
    return;
  }

  // 3) 高DPI透過PNGレンダリング埋め込み（日本語・複数行・スタンプすべて100%美しく描画）
  const rendered = renderTextToPngBytes({
    text,
    fontSize,
    color,
    bold,
    hasBg,
    bgColor,
    isStamp,
    maxWidthPt: widthPt,
  });

  // 既存文字置換などで背景ボックスが指定サイズより大きい場合は先に白抜き矩形を敷く
  const finalW = Math.max(widthPt || 0, rendered.widthPt);
  const finalH = Math.max(heightPt || 0, rendered.heightPt);
  const yPdfBottom = pageHeight - yTop - rendered.heightPt;

  if (hasBg && (finalW > rendered.widthPt || finalH > rendered.heightPt)) {
    const bg = hexToRgbUnit(bgColor);
    page.drawRectangle({
      x,
      y: pageHeight - yTop - finalH,
      width: finalW,
      height: finalH,
      color: rgb(bg.r, bg.g, bg.b),
      opacity,
    });
  }

  const pngImage = await pdfDoc.embedPng(rendered.bytes);
  page.drawImage(pngImage, {
    x,
    y: yPdfBottom,
    width: rendered.widthPt,
    height: rendered.heightPt,
    opacity,
    rotate: degrees(-rotateDeg),
  });
}

/**
 * ページ中央に斜め透かし（ウォーターマーク）を描画する
 */
export async function drawCenteredWatermark(pdfDoc, page, { text, fontSize, color, opacity, angleDeg }) {
  const rendered = renderTextToPngBytes({
    text,
    fontSize,
    color,
    bold: true,
    hasBg: false,
    isStamp: false,
    dpiScale: 3,
  });

  const pngImage = await pdfDoc.embedPng(rendered.bytes);
  const { width: pageW, height: pageH } = page.getSize();
  const rad = (angleDeg * Math.PI) / 180;
  const w = rendered.widthPt;
  const h = rendered.heightPt;

  // 回転中心がページ中央に来るよう左下原点を補正
  const cx = pageW / 2;
  const cy = pageH / 2;
  const x = cx - (w / 2) * Math.cos(rad) + (h / 2) * Math.sin(rad);
  const y = cy - (w / 2) * Math.sin(rad) - (h / 2) * Math.cos(rad);

  page.drawImage(pngImage, {
    x,
    y,
    width: w,
    height: h,
    opacity,
    rotate: degrees(angleDeg),
  });
}
