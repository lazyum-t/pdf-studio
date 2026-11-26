// 右側5タブインスペクター（編集・加工・変換・テキスト検索・メタデータ/AcroForm）の全バインディング
import { state, emit, updatePdfWithHistory, addOverlay, updateOverlay, removeOverlay, getSelectedOverlay } from '../core/pdfState.js';
import { cropPages, normalizePaperSize } from '../core/pageOps.js';
import {
  commitOverlaysToPdf,
  commitSecureRedaction,
  applyHeaderFooter,
  applyWatermarkText,
  applyWatermarkImage,
} from '../core/overlayOps.js';
import { exportPageAsImage, exportAllPagesAsZip } from '../core/convertOps.js';
import {
  extractTextFromPdf,
  searchTextInPdf,
  readMetadata,
  writeMetadata,
  sanitizeMetadata,
  readAcroFormFields,
  updateAcroFormFields,
} from '../core/inspectOps.js';
import { pdfjsLib, renderSearchHighlights } from './canvasStage.js';
import { showToast, setLoading, downloadBlob } from '../utils/toast.js';

export function initRightPanels({ openImgToPdfModal, openHtmlToPdfModal }) {
  // タブ切り替え
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${target}`));
    });
  });

  initEditTab();
  initDecorateTab();
  initConvertTab(openImgToPdfModal, openHtmlToPdfModal);
  initTextTab();
  initMetaAndFormTab();
}

/** タブ1: 編集（プロパティ・スタンプ・完全墨消し・カスタムフォント） */
function initEditTab() {
  const bindProp = (id, fn) => {
    const el = document.getElementById(id);
    el.addEventListener('input', () => {
      const sel = getSelectedOverlay();
      if (!sel) return;
      fn(sel, el);
    });
  };

  bindProp('propText', (sel, el) => updateOverlay(sel.id, { text: el.value }));
  bindProp('propFontSize', (sel, el) => updateOverlay(sel.id, { fontSize: Math.max(6, Number(el.value) || 14) }));
  bindProp('propColor', (sel, el) => updateOverlay(sel.id, { color: el.value }));
  bindProp('propBgColor', (sel, el) => updateOverlay(sel.id, { bgColor: el.value }));
  bindProp('propOpacity', (sel, el) => {
    const v = Number(el.value);
    document.getElementById('propOpacityVal').textContent = `${Math.round(v * 100)}%`;
    updateOverlay(sel.id, { opacity: v });
  });
  bindProp('propRotation', (sel, el) => {
    const v = Number(el.value);
    document.getElementById('propRotationVal').textContent = `${v}°`;
    updateOverlay(sel.id, { rotation: v });
  });

  document.getElementById('propHasBg').addEventListener('change', (e) => {
    const sel = getSelectedOverlay();
    if (sel) updateOverlay(sel.id, { hasBg: e.target.checked });
  });
  document.getElementById('propBold').addEventListener('change', (e) => {
    const sel = getSelectedOverlay();
    if (sel) updateOverlay(sel.id, { bold: e.target.checked });
  });
  document.getElementById('btnDeleteOverlay').addEventListener('click', () => {
    if (state.selectedOverlayId) {
      removeOverlay(state.selectedOverlayId);
      showToast('選択要素を削除しました', 'info');
    }
  });

  // スタンププリセットボタン
  document.querySelectorAll('.stamp-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.activeStampPreset = {
        text: chip.dataset.stampText,
        color: chip.dataset.stampColor,
      };
      if (state.pdfBytes) {
        // すぐページへ配置するかスタンプツールをアクティブにする
        addOverlay({
          type: 'stamp',
          pageIndex: state.currentPage,
          x: 220,
          y: 120,
          text: state.activeStampPreset.text,
          fontSize: 26,
          color: state.activeStampPreset.color,
          opacity: 0.85,
          rotation: -15,
        });
        state.activeTool = 'select';
        emit('tool-changed');
        showToast(`スタンプ「${state.activeStampPreset.text}」を配置しました。ドラッグで移動できます。`, 'success');
      } else {
        showToast('先にPDFを開いてください', 'info');
      }
    });
  });

  // 画像スタンプ（印影・サインPNG）
  const stampInput = document.getElementById('fileInputStampImg');
  document.getElementById('btnUploadStampImg').addEventListener('click', () => {
    if (!state.pdfBytes) return showToast('先にPDFを開いてください', 'info');
    stampInput.value = '';
    stampInput.click();
  });
  stampInput.addEventListener('change', async () => {
    const file = stampInput.files?.[0];
    if (!file) return;
    const { bytes, dataUrl, width, height, mime } = await readImageFile(file);
    const scale = Math.min(140 / width, 140 / height, 1);
    addOverlay({
      type: 'image',
      pageIndex: state.currentPage,
      x: 180,
      y: 180,
      width: Math.max(40, width * scale),
      height: Math.max(40, height * scale),
      imgBytes: bytes,
      imgDataUrl: dataUrl,
      imgMime: mime,
      opacity: 0.9,
      rotation: 0,
    });
    state.activeTool = 'select';
    emit('tool-changed');
    showToast('印影・サイン画像を配置しました。ドラッグで位置調整できます。', 'success');
  });

  // 通常焼き込み
  const commitNormalHandler = async () => {
    if (!state.pdfBytes || state.overlays.length === 0) return;
    setLoading(true, '編集内容をPDF本体へ焼き込み中...');
    try {
      const updated = await commitOverlaysToPdf(state.pdfBytes, state.overlays, state.customFontBytes);
      updatePdfWithHistory(updated, { targetPage: state.currentPage, clearOverlays: true });
      showToast('オーバーレイ編集をPDF本体へ確定しました', 'success');
    } catch (err) {
      showToast(`確定エラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  };
  document.getElementById('btnCommitNormal').addEventListener('click', commitNormalHandler);
  document.getElementById('btnApplyOverlays').addEventListener('click', commitNormalHandler);

  // 安全な完全墨消し（元テキスト物理消去）
  document.getElementById('btnCommitSecureRedact').addEventListener('click', async () => {
    if (!state.pdfBytes) return;
    const hasRedact = state.overlays.some((o) => o.type === 'redact');
    if (!hasRedact) {
      showToast('黒塗り（墨消し）要素がありません。上部「黒塗り」ツールで範囲をドラッグしてください。', 'info');
      return;
    }
    setLoading(true, '黒塗りページを高解像度画像化して元テキストを完全消去中...');
    try {
      const updated = await commitSecureRedaction(state.pdfBytes, state.overlays, state.customFontBytes, pdfjsLib);
      updatePdfWithHistory(updated, { targetPage: state.currentPage, clearOverlays: true });
      showToast('安全な完全墨消しを適用しました（下層の元テキストデータも物理消去済み）', 'success');
    } catch (err) {
      showToast(`墨消しエラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  });

  // カスタム日本語フォント読込
  const fontInput = document.getElementById('fileInputCustomFont');
  document.getElementById('btnLoadCustomFont').addEventListener('click', () => {
    fontInput.value = '';
    fontInput.click();
  });
  fontInput.addEventListener('change', async () => {
    const file = fontInput.files?.[0];
    if (!file) return;
    state.customFontBytes = new Uint8Array(await file.arrayBuffer());
    state.customFontName = file.name;
    document.getElementById('customFontStatus').textContent = `読込済みカスタムフォント: ${file.name}（サブセットベクター埋め込み有効）`;
    showToast(`フォント「${file.name}」を読み込みました`, 'success');
  });
}

/** タブ2: 加工（ノンブル・透かし・クロップ・用紙サイズ統一） */
function initDecorateTab() {
  document.getElementById('wmOpacity').addEventListener('input', (e) => {
    document.getElementById('wmOpacityVal').textContent = e.target.value;
  });

  // ノンブル・ヘッダー/フッター一括挿入
  document.getElementById('btnApplyHeaderFooter').addEventListener('click', async () => {
    if (!state.pdfBytes) return;
    setLoading(true, '全ページへページ番号・ヘッダー/フッターを挿入中...');
    try {
      const updated = await applyHeaderFooter(
        state.pdfBytes,
        {
          template: document.getElementById('hfTemplate').value || '{page} / {total}',
          position: document.getElementById('hfPosition').value,
          fontSize: Number(document.getElementById('hfFontSize').value) || 11,
          startNum: Number(document.getElementById('hfStartNum').value) || 1,
          color: document.getElementById('hfColor').value,
          extraHeader: document.getElementById('hfExtraHeader').value,
        },
        state.customFontBytes
      );
      updatePdfWithHistory(updated, { targetPage: state.currentPage });
      showToast('全ページへノンブル・ヘッダー/フッターを挿入しました', 'success');
    } catch (err) {
      showToast(`挿入エラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  });

  // テキスト透かし一括適用
  document.getElementById('btnApplyWatermarkText').addEventListener('click', async () => {
    if (!state.pdfBytes) return;
    const text = document.getElementById('wmText').value.trim();
    if (!text) return showToast('透かしテキストを入力してください', 'error');
    const scope = document.getElementById('wmScope').value;
    const pageIndices = scope === 'current' ? [state.currentPage] : null;
    setLoading(true, '透かし（ウォーターマーク）を適用中...');
    try {
      const updated = await applyWatermarkText(state.pdfBytes, {
        text,
        fontSize: Number(document.getElementById('wmSize').value) || 48,
        angleDeg: Number(document.getElementById('wmAngle').value) || 45,
        opacity: Number(document.getElementById('wmOpacity').value) || 0.25,
        color: document.getElementById('wmColor').value,
        pageIndices,
      });
      updatePdfWithHistory(updated, { targetPage: state.currentPage });
      showToast('テキスト透かしを適用しました', 'success');
    } catch (err) {
      showToast(`透かしエラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  });

  // 画像透かし一括適用
  const wmImgInput = document.getElementById('fileInputWatermarkImg');
  document.getElementById('btnApplyWatermarkImage').addEventListener('click', () => {
    if (!state.pdfBytes) return;
    wmImgInput.value = '';
    wmImgInput.click();
  });
  wmImgInput.addEventListener('change', async () => {
    const file = wmImgInput.files?.[0];
    if (!file || !state.pdfBytes) return;
    setLoading(true, '画像透かしを適用中...');
    try {
      const { bytes, mime } = await readImageFile(file);
      const scope = document.getElementById('wmScope').value;
      const updated = await applyWatermarkImage(state.pdfBytes, {
        imgBytes: bytes,
        imgMime: mime,
        opacity: Number(document.getElementById('wmOpacity').value) || 0.3,
        angleDeg: Number(document.getElementById('wmAngle').value) || 0,
        pageIndices: scope === 'current' ? [state.currentPage] : null,
      });
      updatePdfWithHistory(updated, { targetPage: state.currentPage });
      showToast('画像透かしを適用しました', 'success');
    } catch (err) {
      showToast(`画像透かしエラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  });

  // 余白トリミング（クロップ）
  document.getElementById('btnApplyCrop').addEventListener('click', async () => {
    if (!state.pdfBytes) return;
    const margins = {
      top: Number(document.getElementById('cropTop').value) || 0,
      bottom: Number(document.getElementById('cropBottom').value) || 0,
      left: Number(document.getElementById('cropLeft').value) || 0,
      right: Number(document.getElementById('cropRight').value) || 0,
    };
    if (margins.top + margins.bottom + margins.left + margins.right === 0) {
      return showToast('削る余白を1pt以上指定してください（上部「トリミング」ツールでドラッグ指定も可能です）', 'info');
    }
    const scope = document.getElementById('cropScope').value;
    const indices = scope === 'all'
      ? Array.from({ length: state.pageCount }, (_, i) => i)
      : [state.currentPage];

    setLoading(true, '余白をトリミング中...');
    try {
      const updated = await cropPages(state.pdfBytes, indices, margins);
      updatePdfWithHistory(updated, { targetPage: state.currentPage });
      document.getElementById('cropTop').value = '0';
      document.getElementById('cropBottom').value = '0';
      document.getElementById('cropLeft').value = '0';
      document.getElementById('cropRight').value = '0';
      showToast(`${indices.length} ページの余白をトリミングしました`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });

  // 用紙サイズ統一（A4等へスケーリング）
  document.getElementById('btnNormalizeSize').addEventListener('click', async () => {
    if (!state.pdfBytes) return;
    const preset = document.getElementById('normalizePaperSize').value;
    setLoading(true, `全ページを ${preset} サイズへ統一中...`);
    try {
      const updated = await normalizePaperSize(state.pdfBytes, preset);
      updatePdfWithHistory(updated, { targetPage: state.currentPage });
      showToast(`全ページを ${preset} サイズに統一しました`, 'success');
    } catch (err) {
      showToast(`リサイズエラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  });
}

/** タブ3: 変換・書き出し（PNG/JPG/ZIP・画像→PDF・HTML→PDF） */
function initConvertTab(openImgToPdfModal, openHtmlToPdfModal) {
  document.getElementById('btnExportCurrentImg').addEventListener('click', async () => {
    if (!state.pdfBytes) return;
    const format = document.getElementById('exportImgFormat').value;
    const scale = Number(document.getElementById('exportImgScale').value) || 2;
    setLoading(true, '現在ページを高解像度画像化中...');
    try {
      const blob = await exportPageAsImage(state.pdfBytes, state.currentPage, format, scale, pdfjsLib);
      const base = state.fileName.replace(/\.pdf$/i, '');
      const ext = format === 'jpeg' ? 'jpg' : 'png';
      downloadBlob(blob, `${base}_p${state.currentPage + 1}.${ext}`);
      showToast(`ページ ${state.currentPage + 1} を ${ext.toUpperCase()} で保存しました`, 'success');
    } catch (err) {
      showToast(`画像変換エラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  });

  document.getElementById('btnExportAllZip').addEventListener('click', async () => {
    if (!state.pdfBytes) return;
    const format = document.getElementById('exportImgFormat').value;
    const scale = Number(document.getElementById('exportImgScale').value) || 2;
    setLoading(true, '全ページを画像化してZIPを作成中...');
    try {
      const zipBlob = await exportAllPagesAsZip(
        state.pdfBytes,
        format,
        scale,
        state.fileName,
        pdfjsLib,
        (cur, total) => {
          const label = document.getElementById('loadingText');
          if (label) label.textContent = `全ページ画像化中... (${cur} / ${total})`;
        }
      );
      const base = state.fileName.replace(/\.pdf$/i, '');
      downloadBlob(zipBlob, `${base}_images.zip`);
      showToast(`全 ${state.pageCount} ページをZIPで一括保存しました`, 'success');
    } catch (err) {
      showToast(`ZIP作成エラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  });

  document.getElementById('btnOpenImgToPdfFromPanel').addEventListener('click', openImgToPdfModal);
  document.getElementById('btnOpenHtmlToPdfFromPanel').addEventListener('click', openHtmlToPdfModal);
}

/** タブ4: テキスト抽出・検索 */
function initTextTab() {
  const runSearch = async () => {
    if (!state.pdfBytes) return;
    const q = document.getElementById('searchQueryInput').value.trim();
    state.searchQuery = q;
    const summaryEl = document.getElementById('searchSummary');
    const listEl = document.getElementById('searchResultsList');

    if (!q) {
      state.searchMatches = [];
      summaryEl.textContent = '';
      listEl.innerHTML = '';
      renderSearchHighlights();
      return;
    }

    setLoading(true, 'PDF内を検索中...');
    try {
      const matches = await searchTextInPdf(state.pdfBytes, q, pdfjsLib);
      state.searchMatches = matches;
      summaryEl.textContent = matches.length > 0 ? `${matches.length} 件ヒットしました` : '該当するテキストが見つかりませんでした';
      listEl.innerHTML = '';

      matches.slice(0, 100).forEach((m) => {
        const div = document.createElement('div');
        div.className = 'search-result-item';
        div.innerHTML = `<span class="search-result-page">P.${m.pageIndex + 1}</span><span>${escapeHtml(m.snippet)}</span>`;
        div.addEventListener('click', () => {
          state.currentPage = m.pageIndex;
          emit('page-changed');
        });
        listEl.appendChild(div);
      });

      if (matches.length > 0 && matches[0].pageIndex !== state.currentPage) {
        state.currentPage = matches[0].pageIndex;
        emit('page-changed');
      } else {
        renderSearchHighlights();
      }
    } catch (err) {
      showToast(`検索エラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  document.getElementById('btnRunSearch').addEventListener('click', runSearch);
  document.getElementById('searchQueryInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runSearch();
  });

  const textarea = document.getElementById('extractedTextArea');
  const btnCopy = document.getElementById('btnCopyExtractedText');
  const btnDl = document.getElementById('btnDownloadExtractedText');

  const doExtract = async (singlePage) => {
    if (!state.pdfBytes) return;
    setLoading(true, 'テキストを抽出中...');
    try {
      const txt = await extractTextFromPdf(state.pdfBytes, pdfjsLib, singlePage ? state.currentPage : null);
      textarea.value = txt || '（抽出できるテキストデータがありませんでした）';
      btnCopy.disabled = !txt;
      btnDl.disabled = !txt;
      showToast(singlePage ? `ページ ${state.currentPage + 1} のテキストを抽出しました` : '全ページのテキストを抽出しました', 'success');
    } catch (err) {
      showToast(`抽出エラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  document.getElementById('btnExtractPageText').addEventListener('click', () => doExtract(true));
  document.getElementById('btnExtractAllText').addEventListener('click', () => doExtract(false));

  btnCopy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(textarea.value);
      showToast('抽出テキストをクリップボードへコピーしました', 'success');
    } catch {
      textarea.select();
      document.execCommand('copy');
      showToast('テキストをコピーしました', 'success');
    }
  });

  btnDl.addEventListener('click', () => {
    const base = state.fileName.replace(/\.pdf$/i, '');
    downloadBlob(new Blob([textarea.value], { type: 'text/plain;charset=utf-8' }), `${base}_text.txt`);
    showToast('抽出テキスト(.txt)を保存しました', 'success');
  });
}

/** タブ5: メタデータ編集・サニタイズ＆AcroForm管理 */
function initMetaAndFormTab() {
  document.getElementById('btnSaveMetadata').addEventListener('click', async () => {
    if (!state.pdfBytes) return;
    setLoading(true, 'メタデータを更新中...');
    try {
      const updated = await writeMetadata(state.pdfBytes, {
        title: document.getElementById('metaTitle').value,
        author: document.getElementById('metaAuthor').value,
        subject: document.getElementById('metaSubject').value,
        keywords: document.getElementById('metaKeywords').value,
        creator: document.getElementById('metaCreator').value,
        producer: document.getElementById('metaProducer').value,
      });
      updatePdfWithHistory(updated, { targetPage: state.currentPage });
      showToast('PDFメタデータを更新しました', 'success');
    } catch (err) {
      showToast(`メタデータ更新エラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  });

  document.getElementById('btnSanitizeMetadata').addEventListener('click', async () => {
    if (!state.pdfBytes) return;
    setLoading(true, 'メタデータを完全消去（サニタイズ）中...');
    try {
      const updated = await sanitizeMetadata(state.pdfBytes);
      updatePdfWithHistory(updated, { targetPage: state.currentPage });
      showToast('作成者・ソフト名等のメタデータをすべて消去（サニタイズ）しました', 'success');
    } catch (err) {
      showToast(`サニタイズエラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  });

  // AcroForm自動入力テスト
  document.getElementById('btnAutoFillForm').addEventListener('click', () => {
    const inputs = document.querySelectorAll('#acroFormFieldsList [data-field-name]');
    const samples = ['山田 太郎 (Yamada Taro)', 'DX推進部', '2026-11-26', '承認済み・確認完了'];
    let idx = 0;
    inputs.forEach((el) => {
      if (el.type === 'checkbox') el.checked = true;
      else if (el.tagName === 'SELECT') el.selectedIndex = Math.min(1, el.options.length - 1);
      else el.value = samples[idx++ % samples.length];
    });
    showToast('フォーム欄へサンプル値を自動セットしました。「反映」または「フラット化」を押して確定してください。', 'info');
  });

  const applyForm = async (flatten) => {
    if (!state.pdfBytes) return;
    const map = {};
    document.querySelectorAll('#acroFormFieldsList [data-field-name]').forEach((el) => {
      const name = el.dataset.fieldName;
      map[name] = el.type === 'checkbox' ? el.checked : el.value;
    });
    setLoading(true, flatten ? 'フォームをフラット化（確定PDF化）中...' : 'フォーム入力値をPDFへ反映中...');
    try {
      const updated = await updateAcroFormFields(state.pdfBytes, map, flatten);
      updatePdfWithHistory(updated, { targetPage: state.currentPage });
      showToast(
        flatten ? 'フォームをフラット化しました（編集不可の確定PDFに変換済み）' : 'フォーム入力値をPDFへ反映しました',
        'success'
      );
    } catch (err) {
      showToast(`フォーム更新エラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  document.getElementById('btnApplyFormValues').addEventListener('click', () => applyForm(false));
  document.getElementById('btnFlattenForm').addEventListener('click', () => applyForm(true));
}

/** 選択中オーバーレイのプロパティフォームを同期 */
export function syncSelectedOverlayInspector() {
  const sel = getSelectedOverlay();
  const empty = document.getElementById('selectedOverlayEmpty');
  const form = document.getElementById('selectedOverlayForm');
  const hasOverlays = state.overlays.length > 0;
  const hasRedacts = state.overlays.some((o) => o.type === 'redact');

  document.getElementById('btnCommitNormal').disabled = !state.pdfBytes || !hasOverlays;
  document.getElementById('btnCommitSecureRedact').disabled = !state.pdfBytes || !hasRedacts;

  const badge = document.getElementById('pendingBadge');
  const btnApplyTop = document.getElementById('btnApplyOverlays');
  badge.classList.toggle('hidden', !hasOverlays);
  btnApplyTop.classList.toggle('hidden', !hasOverlays);
  document.getElementById('pendingCount').textContent = String(state.overlays.length);

  if (!sel) {
    empty.classList.remove('hidden');
    form.classList.add('hidden');
    return;
  }

  empty.classList.add('hidden');
  form.classList.remove('hidden');

  const isTextLike = sel.type === 'text' || sel.type === 'stamp';
  document.getElementById('propTextWrap').classList.toggle('hidden', !isTextLike);
  document.getElementById('propFontSizeWrap').classList.toggle('hidden', !isTextLike);
  document.getElementById('propBgRow').classList.toggle('hidden', sel.type !== 'text');
  document.getElementById('propBoldWrap').classList.toggle('hidden', sel.type !== 'text');
  document.getElementById('propColorWrap').classList.toggle('hidden', sel.type === 'image');

  document.getElementById('propText').value = sel.text || '';
  document.getElementById('propFontSize').value = String(sel.fontSize || 16);
  document.getElementById('propColor').value = sel.color || '#111827';
  document.getElementById('propHasBg').checked = !!sel.hasBg;
  document.getElementById('propBgColor').value = sel.bgColor || '#ffffff';
  document.getElementById('propOpacity').value = String(sel.opacity ?? 1);
  document.getElementById('propOpacityVal').textContent = `${Math.round((sel.opacity ?? 1) * 100)}%`;
  document.getElementById('propRotation').value = String(sel.rotation || 0);
  document.getElementById('propRotationVal').textContent = `${sel.rotation || 0}°`;
  document.getElementById('propBold').checked = !!sel.bold;
}

/** PDF読込・更新時にメタデータ、AcroForm、ボタン活性状態を一括同期 */
export async function syncInspectPanelsWithPdf() {
  const hasDoc = !!state.pdfBytes;
  const docBtns = [
    'btnApplyHeaderFooter',
    'btnApplyWatermarkText',
    'btnApplyWatermarkImage',
    'btnApplyCrop',
    'btnNormalizeSize',
    'btnExportCurrentImg',
    'btnExportAllZip',
    'btnRunSearch',
    'btnExtractPageText',
    'btnExtractAllText',
    'btnSaveMetadata',
    'btnSanitizeMetadata',
  ];
  docBtns.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.disabled = !hasDoc;
  });

  if (!hasDoc) return;

  // メタデータ読込
  try {
    const meta = await readMetadata(state.pdfBytes);
    document.getElementById('metaTitle').value = meta.title;
    document.getElementById('metaAuthor').value = meta.author;
    document.getElementById('metaSubject').value = meta.subject;
    document.getElementById('metaKeywords').value = meta.keywords;
    document.getElementById('metaCreator').value = meta.creator;
    document.getElementById('metaProducer').value = meta.producer;
  } catch (err) {
    console.warn('Metadata read warning:', err);
  }

  // AcroFormフィールド読込
  const statusEl = document.getElementById('acroFormStatus');
  const listEl = document.getElementById('acroFormFieldsList');
  listEl.innerHTML = '';

  try {
    const fields = await readAcroFormFields(state.pdfBytes);
    const hasFields = fields.length > 0;
    document.getElementById('btnAutoFillForm').disabled = !hasFields;
    document.getElementById('btnApplyFormValues').disabled = !hasFields;
    document.getElementById('btnFlattenForm').disabled = !hasFields;

    if (!hasFields) {
      statusEl.textContent = 'このPDFには編集可能なフォーム入力欄（AcroForm）はありません。';
      statusEl.classList.remove('hidden');
    } else {
      statusEl.textContent = `${fields.length} 件のフォーム項目を検出しました。`;
      statusEl.classList.remove('hidden');
      fields.forEach((f) => {
        const card = document.createElement('div');
        card.className = 'acro-field-item';
        let controlHtml = '';
        if (f.type === 'checkbox') {
          controlHtml = `<label class="checkbox-label"><input type="checkbox" data-field-name="${escapeAttr(f.name)}" ${f.value ? 'checked' : ''} /> チェックON</label>`;
        } else if (f.type === 'dropdown' || f.type === 'radio' || f.type === 'optionlist') {
          const opts = (f.options || [])
            .map((o) => `<option value="${escapeAttr(o)}" ${o === f.value ? 'selected' : ''}>${escapeHtml(o)}</option>`)
            .join('');
          controlHtml = `<select data-field-name="${escapeAttr(f.name)}">${opts}</select>`;
        } else {
          controlHtml = `<input type="text" data-field-name="${escapeAttr(f.name)}" value="${escapeAttr(f.value)}" />`;
        }
        card.innerHTML = `
          <div class="acro-field-head">
            <span class="acro-field-name">${escapeHtml(f.name)}</span>
            <span class="acro-field-type">${f.type}</span>
          </div>
          ${controlHtml}
        `;
        listEl.appendChild(card);
      });
    }
  } catch (err) {
    statusEl.textContent = `フォーム解析中にエラーが発生しました: ${err.message}`;
  }
}

async function readImageFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const dataUrl = await new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.readAsDataURL(file);
  });
  const img = new Image();
  img.src = dataUrl;
  await new Promise((resolve) => (img.onload = resolve));
  return {
    bytes,
    dataUrl,
    width: img.naturalWidth,
    height: img.naturalHeight,
    mime: file.type || 'image/png',
  };
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function escapeAttr(s) {
  return escapeHtml(s);
}
