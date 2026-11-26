// 4. テキスト抽出・検索・メタデータ編集/サニタイズ・AcroForm操作系
import {
  PDFDocument,
  PDFTextField,
  PDFCheckBox,
  PDFDropdown,
  PDFRadioGroup,
  PDFOptionList,
} from 'pdf-lib';

/** PDF内の全文（または指定ページ）テキストを座標順に行整形して抽出 */
export async function extractTextFromPdf(pdfBytes, pdfjsLib, singlePageIndex = null) {
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(pdfBytes) }).promise;
  try {
    const start = singlePageIndex !== null ? singlePageIndex + 1 : 1;
    const end = singlePageIndex !== null ? singlePageIndex + 1 : doc.numPages;
    const sections = [];

    for (let p = start; p <= end; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const lines = groupTextItemsIntoLines(tc.items);
      const header = singlePageIndex !== null ? '' : `=== ページ ${p} / ${doc.numPages} ===\n`;
      sections.push(header + lines.join('\n'));
    }
    return sections.join('\n\n');
  } finally {
    await doc.destroy();
  }
}

/** 座標情報から同じ行のテキストをまとめて自然な読み順へ整形 */
function groupTextItemsIntoLines(items) {
  const valid = items
    .filter((it) => it.str && it.str.length > 0)
    .map((it) => ({
      str: it.str,
      x: it.transform[4],
      y: it.transform[5],
      h: Math.abs(it.height || it.transform[3] || 12),
    }));

  valid.sort((a, b) => {
    if (Math.abs(b.y - a.y) > Math.max(4, a.h * 0.45)) return b.y - a.y;
    return a.x - b.x;
  });

  const lines = [];
  let currentLine = [];
  let lastY = null;

  for (const item of valid) {
    if (lastY === null || Math.abs(item.y - lastY) <= Math.max(4, item.h * 0.45)) {
      currentLine.push(item);
    } else {
      currentLine.sort((a, b) => a.x - b.x);
      lines.push(currentLine.map((c) => c.str).join(' '));
      currentLine = [item];
    }
    lastY = item.y;
  }
  if (currentLine.length > 0) {
    currentLine.sort((a, b) => a.x - b.x);
    lines.push(currentLine.map((c) => c.str).join(' '));
  }
  return lines;
}

/** PDF内キーワード検索（全ページ横断＋ハイライト用のページ座標矩形付き） */
export async function searchTextInPdf(pdfBytes, query, pdfjsLib) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return [];
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(pdfBytes) }).promise;
  const results = [];

  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const viewport = page.getViewport({ scale: 1.0 });
      const tc = await page.getTextContent();

      for (const item of tc.items) {
        if (!item.str) continue;
        if (item.str.toLowerCase().includes(q)) {
          const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
          const fontH = Math.hypot(tx[2], tx[3]) || 12;
          const x = tx[4];
          const yTop = tx[5] - fontH;
          const w = Math.max(12, item.width || fontH * item.str.length * 0.55);

          results.push({
            pageIndex: p - 1,
            snippet: item.str.trim(),
            rect: { x, y: yTop, w, h: fontH * 1.15 },
          });
        }
      }
    }
    return results;
  } finally {
    await doc.destroy();
  }
}

/** メタデータ読み取り */
export async function readMetadata(pdfBytes) {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  return {
    title: (pdfDoc.getTitle() || '').trim(),
    author: (pdfDoc.getAuthor() || '').trim(),
    subject: (pdfDoc.getSubject() || '').trim(),
    keywords: (pdfDoc.getKeywords() || '').trim(),
    creator: (pdfDoc.getCreator() || '').trim(),
    producer: (pdfDoc.getProducer() || '').trim(),
  };
}

/** メタデータ書き込み */
export async function writeMetadata(pdfBytes, meta) {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  pdfDoc.setTitle(meta.title || '');
  pdfDoc.setAuthor(meta.author || '');
  pdfDoc.setSubject(meta.subject || '');
  const kwList = (meta.keywords || '')
    .split(/[,、\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  pdfDoc.setKeywords(kwList);
  pdfDoc.setCreator(meta.creator || ' ');
  pdfDoc.setProducer(meta.producer || ' ');
  pdfDoc.setModificationDate(new Date());
  return await pdfDoc.save();
}

/** メタデータ一括消去（サニタイズ） */
export async function sanitizeMetadata(pdfBytes) {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  pdfDoc.setTitle('');
  pdfDoc.setAuthor('');
  pdfDoc.setSubject('');
  pdfDoc.setKeywords([]);
  pdfDoc.setCreator(' ');
  pdfDoc.setProducer(' ');
  const epoch = new Date(0);
  pdfDoc.setCreationDate(epoch);
  pdfDoc.setModificationDate(epoch);
  return await pdfDoc.save();
}

/** AcroForm（入力可能フォーム）のフィールド一覧を取得 */
export async function readAcroFormFields(pdfBytes) {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const form = pdfDoc.getForm();
  const fields = form.getFields();
  return fields.map((f) => {
    const name = f.getName();
    if (f instanceof PDFTextField) {
      return { name, type: 'text', value: f.getText() || '' };
    }
    if (f instanceof PDFCheckBox) {
      return { name, type: 'checkbox', value: f.isChecked() };
    }
    if (f instanceof PDFDropdown) {
      return { name, type: 'dropdown', value: (f.getSelected() || [])[0] || '', options: f.getOptions() };
    }
    if (f instanceof PDFRadioGroup) {
      return { name, type: 'radio', value: f.getSelected() || '', options: f.getOptions() };
    }
    if (f instanceof PDFOptionList) {
      return { name, type: 'optionlist', value: (f.getSelected() || [])[0] || '', options: f.getOptions() };
    }
    return { name, type: 'unknown', value: '' };
  });
}

/** AcroFormへ値を一括セットし、必要なら form.flatten() で確定（編集不可）にする */
export async function updateAcroFormFields(pdfBytes, fieldValuesMap, flatten = false) {
  const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const form = pdfDoc.getForm();
  const fields = form.getFields();

  for (const f of fields) {
    const name = f.getName();
    if (!(name in fieldValuesMap)) continue;
    const val = fieldValuesMap[name];
    try {
      if (f instanceof PDFTextField) {
        f.setText(String(val ?? ''));
      } else if (f instanceof PDFCheckBox) {
        if (val) f.check();
        else f.uncheck();
      } else if (f instanceof PDFDropdown) {
        if (val) f.select(String(val));
      } else if (f instanceof PDFRadioGroup) {
        if (val) f.select(String(val));
      } else if (f instanceof PDFOptionList) {
        if (val) f.select(String(val));
      }
    } catch (err) {
      console.warn(`Field "${name}" update skipped:`, err);
    }
  }

  if (flatten) {
    form.flatten();
  }
  return await pdfDoc.save();
}
