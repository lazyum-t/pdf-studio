// 1. ページ構成・操作系（pdf-lib による高速バイナリ操作）
import { PDFDocument, degrees } from 'pdf-lib';

const PAPER_PRESETS = {
  A4: { width: 595.28, height: 841.89 },
  'A4-L': { width: 841.89, height: 595.28 },
  A3: { width: 841.89, height: 1190.55 },
  B5: { width: 515.91, height: 728.50 },
  LETTER: { width: 612, height: 792 },
};

/** 複数PDFバイナリを順番に結合（マージ） */
export async function mergePdfBuffers(buffers) {
  const merged = await PDFDocument.create();
  for (const buf of buffers) {
    const src = await PDFDocument.load(buf, { ignoreEncryption: true });
    const indices = src.getPageIndices();
    const copied = await merged.copyPages(src, indices);
    copied.forEach((p) => merged.addPage(p));
  }
  return await merged.save();
}

/** ページ順序の入れ替え（新しいインデックス配列通りに再構築） */
export async function reorderPages(pdfBytes, newOrderIndices) {
  const src = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const dst = await PDFDocument.create();
  const copied = await dst.copyPages(src, newOrderIndices);
  copied.forEach((p) => dst.addPage(p));
  // 可能な範囲でメタデータを引き継ぐ
  copyMetadata(src, dst);
  return await dst.save();
}

/** 特定ページの回転（90度・180度・270度 / 相対回転） */
export async function rotatePage(pdfBytes, pageIndex, deltaDegrees = 90) {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const page = pdfDoc.getPage(pageIndex);
  const currentAngle = page.getRotation().angle || 0;
  const nextAngle = ((currentAngle + deltaDegrees) % 360 + 360) % 360;
  page.setRotation(degrees(nextAngle));
  return await pdfDoc.save();
}

/** 白紙ページの挿入（指定ページの直後に同じサイズで追加） */
export async function insertBlankPage(pdfBytes, afterPageIndex) {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const count = pdfDoc.getPageCount();
  const refIdx = Math.min(Math.max(0, afterPageIndex), Math.max(0, count - 1));
  const refSize = count > 0 ? pdfDoc.getPage(refIdx).getSize() : PAPER_PRESETS.A4;
  const insertAt = Math.min(count, afterPageIndex + 1);
  pdfDoc.insertPage(insertAt, [refSize.width, refSize.height]);
  return { bytes: await pdfDoc.save(), newPageIndex: insertAt };
}

/** 特定ページの複製（直後にコピーを挿入） */
export async function duplicatePage(pdfBytes, pageIndex) {
  const src = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const total = src.getPageCount();
  const order = [];
  for (let i = 0; i < total; i++) {
    order.push(i);
    if (i === pageIndex) order.push(i);
  }
  const dst = await PDFDocument.create();
  const copied = await dst.copyPages(src, order);
  copied.forEach((p) => dst.addPage(p));
  copyMetadata(src, dst);
  return { bytes: await dst.save(), newPageIndex: pageIndex + 1 };
}

/** 指定ページ群の削除 */
export async function deletePages(pdfBytes, indicesToDelete) {
  const src = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const delSet = new Set(indicesToDelete);
  const keepIndices = src.getPageIndices().filter((idx) => !delSet.has(idx));
  if (keepIndices.length === 0) {
    throw new Error('すべてのページを削除することはできません（最低1ページ必要です）。');
  }
  const dst = await PDFDocument.create();
  const copied = await dst.copyPages(src, keepIndices);
  copied.forEach((p) => dst.addPage(p));
  copyMetadata(src, dst);
  return await dst.save();
}

/** 指定ページだけを抽出して別PDFを生成 */
export async function extractPages(pdfBytes, indicesToExtract) {
  const sorted = [...new Set(indicesToExtract)].sort((a, b) => a - b);
  if (sorted.length === 0) throw new Error('抽出するページを選択してください。');
  const src = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const dst = await PDFDocument.create();
  const copied = await dst.copyPages(src, sorted);
  copied.forEach((p) => dst.addPage(p));
  copyMetadata(src, dst);
  return await dst.save();
}

/** 余白のトリミング（クロップ）：上・下・左・右の削除量(pt)を指定 */
export async function cropPages(pdfBytes, pageIndices, { top = 0, bottom = 0, left = 0, right = 0 }) {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  for (const idx of pageIndices) {
    const page = pdfDoc.getPage(idx);
    const box = page.getCropBox();
    const newX = box.x + Math.max(0, left);
    const newY = box.y + Math.max(0, bottom);
    const newW = box.width - Math.max(0, left) - Math.max(0, right);
    const newH = box.height - Math.max(0, top) - Math.max(0, bottom);
    if (newW < 30 || newH < 30) {
      throw new Error(`ページ ${idx + 1} のトリミング後のサイズが小さすぎます。`);
    }
    page.setCropBox(newX, newY, newW, newH);
    page.setMediaBox(newX, newY, newW, newH);
  }
  return await pdfDoc.save();
}

/** 全ページの用紙サイズを統一（中央フィット・アスペクト比維持） */
export async function normalizePaperSize(pdfBytes, presetKey = 'A4') {
  const target = PAPER_PRESETS[presetKey] || PAPER_PRESETS.A4;
  const src = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const dst = await PDFDocument.create();

  const total = src.getPageCount();
  for (let i = 0; i < total; i++) {
    const [embedded] = await dst.embedPdf(src, [i]);
    const newPage = dst.addPage([target.width, target.height]);
    const scale = Math.min(target.width / embedded.width, target.height / embedded.height);
    const drawW = embedded.width * scale;
    const drawH = embedded.height * scale;
    const x = (target.width - drawW) / 2;
    const y = (target.height - drawH) / 2;
    newPage.drawPage(embedded, { x, y, width: drawW, height: drawH });
  }
  copyMetadata(src, dst);
  return await dst.save();
}

function copyMetadata(src, dst) {
  try {
    if (src.getTitle()) dst.setTitle(src.getTitle());
    if (src.getAuthor()) dst.setAuthor(src.getAuthor());
    if (src.getSubject()) dst.setSubject(src.getSubject());
    if (src.getCreator()) dst.setCreator(src.getCreator());
    if (src.getProducer()) dst.setProducer(src.getProducer());
  } catch {
    // 無視
  }
}
