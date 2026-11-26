// 左サイドバー：ページサムネイル描画・SortableJS並び替え・ページ個別操作
import Sortable from 'sortablejs';
import { createIcons, icons } from 'lucide';
import { state, emit, updatePdfWithHistory } from '../core/pdfState.js';
import {
  reorderPages,
  rotatePage,
  duplicatePage,
  insertBlankPage,
  deletePages,
  extractPages,
} from '../core/pageOps.js';
import { getActivePdfJsDoc } from './canvasStage.js';
import { showToast, setLoading, downloadBytes } from '../utils/toast.js';

let sortableInstance = null;
let thumbRenderSeq = 0;

export function initThumbnailSidebar() {
  document.getElementById('btnSelectAllPages').addEventListener('click', () => {
    if (state.pageCount === 0) return;
    if (state.selectedPages.size === state.pageCount) {
      state.selectedPages.clear();
    } else {
      for (let i = 0; i < state.pageCount; i++) state.selectedPages.add(i);
    }
    syncThumbnailSelectionUI();
  });

  document.getElementById('btnAddBlankPage').addEventListener('click', async () => {
    if (!state.pdfBytes) return;
    setLoading(true, '白紙ページを挿入中...');
    try {
      const { bytes, newPageIndex } = await insertBlankPage(state.pdfBytes, state.currentPage);
      updatePdfWithHistory(bytes, { targetPage: newPageIndex });
      showToast(`ページ ${newPageIndex + 1} に白紙ページを挿入しました`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });

  document.getElementById('btnExtractSelected').addEventListener('click', async () => {
    if (!state.pdfBytes) return;
    const targets = state.selectedPages.size > 0 ? [...state.selectedPages] : [state.currentPage];
    setLoading(true, '選択ページを抽出中...');
    try {
      const extracted = await extractPages(state.pdfBytes, targets);
      const base = state.fileName.replace(/\.pdf$/i, '');
      downloadBytes(extracted, `${base}_extracted.pdf`);
      showToast(`${targets.length} ページを抽出して保存しました`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });

  document.getElementById('btnDeleteSelected').addEventListener('click', async () => {
    if (!state.pdfBytes) return;
    const targets = state.selectedPages.size > 0 ? [...state.selectedPages] : [state.currentPage];
    if (targets.length >= state.pageCount) {
      showToast('全ページを削除することはできません（最低1ページ残してください）', 'error');
      return;
    }
    setLoading(true, 'ページを削除中...');
    try {
      const updated = await deletePages(state.pdfBytes, targets);
      updatePdfWithHistory(updated, { targetPage: Math.max(0, state.currentPage - 1) });
      showToast(`${targets.length} ページを削除しました`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });
}

/** サムネイル一覧を再構築してpdf.jsで順次レンダリング */
export async function renderThumbnailList() {
  const list = document.getElementById('thumbnailList');
  const badge = document.getElementById('pageCountBadge');
  const seq = ++thumbRenderSeq;

  if (sortableInstance) {
    sortableInstance.destroy();
    sortableInstance = null;
  }

  const jsDoc = getActivePdfJsDoc();
  badge.textContent = String(state.pageCount);

  if (!jsDoc || state.pageCount === 0) {
    list.innerHTML = `
      <div class="empty-hint">
        <i data-lucide="file-plus-2"></i>
        <p>PDFを開くとページ一覧が表示され、ドラッグ＆ドロップで並び替えできます。</p>
      </div>`;
    createIcons({ icons });
    syncThumbnailSelectionUI();
    return;
  }

  list.innerHTML = '';
  const canvases = [];

  for (let i = 0; i < state.pageCount; i++) {
    const card = document.createElement('div');
    card.className = `thumb-card${i === state.currentPage ? ' active' : ''}${state.selectedPages.has(i) ? ' selected' : ''}`;
    card.dataset.pageIndex = String(i);

    card.innerHTML = `
      <div class="thumb-top-row">
        <label class="thumb-check-wrap" title="複数選択（抽出・一括削除）">
          <input type="checkbox" class="thumb-checkbox" ${state.selectedPages.has(i) ? 'checked' : ''} />
          <span>P.${i + 1}</span>
        </label>
        <span style="font-size:10px;color:#767f92;">ドラッグで移動</span>
      </div>
      <div class="thumb-canvas-wrap">
        <canvas></canvas>
      </div>
      <div class="thumb-actions">
        <button class="thumb-act-btn" data-act="rot-l" title="左へ90°回転"><i data-lucide="rotate-ccw"></i></button>
        <button class="thumb-act-btn" data-act="rot-r" title="右へ90°回転"><i data-lucide="rotate-cw"></i></button>
        <button class="thumb-act-btn" data-act="rot-180" title="180°回転"><i data-lucide="refresh-cw"></i></button>
        <button class="thumb-act-btn" data-act="dup" title="複製"><i data-lucide="copy"></i></button>
        <button class="thumb-act-btn" data-act="blank" title="後ろに白紙挿入"><i data-lucide="file-plus"></i></button>
        <button class="thumb-act-btn danger" data-act="del" title="このページを削除"><i data-lucide="trash-2"></i></button>
      </div>
    `;

    // クリックでページ遷移
    card.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.closest('input') || e.target.closest('label')) return;
      state.currentPage = i;
      emit('page-changed');
    });

    // 複数選択チェックボックス
    const cb = card.querySelector('.thumb-checkbox');
    cb.addEventListener('change', () => {
      if (cb.checked) state.selectedPages.add(i);
      else state.selectedPages.delete(i);
      card.classList.toggle('selected', cb.checked);
      syncThumbnailSelectionUI();
    });

    // 個別ページ操作ボタン
    card.querySelectorAll('.thumb-act-btn').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await handleThumbAction(btn.dataset.act, i);
      });
    });

    list.appendChild(card);
    canvases.push({ idx: i, canvas: card.querySelector('canvas') });
  }

  createIcons({ icons });
  syncThumbnailSelectionUI();

  // SortableJSによるドラッグ＆ドロップ並び替えを有効化
  sortableInstance = new Sortable(list, {
    animation: 150,
    ghostClass: 'sortable-ghost',
    filter: 'button, input, label',
    preventOnFilter: false,
    onEnd: async (evt) => {
      if (evt.oldIndex === evt.newIndex) return;
      const cards = [...list.querySelectorAll('.thumb-card')];
      const newOrder = cards.map((c) => Number(c.dataset.pageIndex));
      setLoading(true, 'ページ順序を再構築中...');
      try {
        const reordered = await reorderPages(state.pdfBytes, newOrder);
        updatePdfWithHistory(reordered, { targetPage: evt.newIndex });
        showToast(`ページ順序を変更しました (P.${evt.oldIndex + 1} → P.${evt.newIndex + 1})`, 'success');
      } catch (err) {
        showToast(`並び替えエラー: ${err.message}`, 'error');
      } finally {
        setLoading(false);
      }
    },
  });

  // サムネイルCanvasを非同期描画（UIをブロックしない）
  for (const item of canvases) {
    if (seq !== thumbRenderSeq) return;
    try {
      const page = await jsDoc.getPage(item.idx + 1);
      const vp = page.getViewport({ scale: 0.32 });
      const c = item.canvas;
      c.width = Math.ceil(vp.width);
      c.height = Math.ceil(vp.height);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
    } catch {
      // ignore cancelled
    }
  }
}

async function handleThumbAction(action, pageIndex) {
  if (!state.pdfBytes) return;
  try {
    if (action === 'rot-l' || action === 'rot-r' || action === 'rot-180') {
      const deg = action === 'rot-l' ? -90 : action === 'rot-r' ? 90 : 180;
      setLoading(true, 'ページを回転中...');
      const updated = await rotatePage(state.pdfBytes, pageIndex, deg);
      updatePdfWithHistory(updated, { targetPage: pageIndex });
      showToast(`ページ ${pageIndex + 1} を回転しました`, 'success');
    } else if (action === 'dup') {
      setLoading(true, 'ページを複製中...');
      const { bytes, newPageIndex } = await duplicatePage(state.pdfBytes, pageIndex);
      updatePdfWithHistory(bytes, { targetPage: newPageIndex });
      showToast(`ページ ${pageIndex + 1} を複製しました`, 'success');
    } else if (action === 'blank') {
      setLoading(true, '白紙ページを挿入中...');
      const { bytes, newPageIndex } = await insertBlankPage(state.pdfBytes, pageIndex);
      updatePdfWithHistory(bytes, { targetPage: newPageIndex });
      showToast(`ページ ${newPageIndex + 1} に白紙を挿入しました`, 'success');
    } else if (action === 'del') {
      if (state.pageCount <= 1) {
        showToast('最後の1ページは削除できません', 'error');
        return;
      }
      setLoading(true, 'ページを削除中...');
      const updated = await deletePages(state.pdfBytes, [pageIndex]);
      updatePdfWithHistory(updated, { targetPage: Math.max(0, Math.min(pageIndex, state.pageCount - 2)) });
      showToast(`ページ ${pageIndex + 1} を削除しました`, 'success');
    }
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setLoading(false);
  }
}

export function syncThumbnailActiveHighlight() {
  document.querySelectorAll('.thumb-card').forEach((card) => {
    const idx = Number(card.dataset.pageIndex);
    card.classList.toggle('active', idx === state.currentPage);
  });
}

export function syncThumbnailSelectionUI() {
  const hasDoc = state.pageCount > 0;
  document.getElementById('btnAddBlankPage').disabled = !hasDoc;
  document.getElementById('btnExtractSelected').disabled = !hasDoc;
  document.getElementById('btnDeleteSelected').disabled = !hasDoc || state.pageCount <= 1;

  document.querySelectorAll('.thumb-card').forEach((card) => {
    const idx = Number(card.dataset.pageIndex);
    const checked = state.selectedPages.has(idx);
    card.classList.toggle('selected', checked);
    const cb = card.querySelector('.thumb-checkbox');
    if (cb) cb.checked = checked;
  });
}
