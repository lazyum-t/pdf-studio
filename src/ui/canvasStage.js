// 中央メインキャンバス（pdf.js高精細レンダリング・既存文字クリック編集・ドラッグ移動/リサイズ/墨消し/クロップ）
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { state, emit, addOverlay, updateOverlay, removeOverlay } from '../core/pdfState.js';
import { showToast } from '../utils/toast.js';

// ViteアセットURLとしてローカルワーカーを設定（CORS・ネットワーク依存ゼロ）
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export { pdfjsLib };

let activePdfJsDoc = null;
let currentPageSizePt = { width: 595.28, height: 841.89 };
let renderSeq = 0;

const els = {
  welcome: () => document.getElementById('welcomeDropzone'),
  stageContainer: () => document.getElementById('pageStageContainer'),
  pageWrapper: () => document.getElementById('pageWrapper'),
  canvas: () => document.getElementById('pdfCanvas'),
  searchLayer: () => document.getElementById('searchHighlightLayer'),
  textEditLayer: () => document.getElementById('textEditLayer'),
  overlayLayer: () => document.getElementById('overlayLayer'),
  interactionLayer: () => document.getElementById('interactionLayer'),
  navBar: () => document.getElementById('pageNavBar'),
  inputPage: () => document.getElementById('inputCurrentPage'),
  totalPages: () => document.getElementById('totalPagesLabel'),
  pageSizeInfo: () => document.getElementById('pageSizeInfo'),
  zoomLabel: () => document.getElementById('zoomLabel'),
  toolHint: () => document.getElementById('toolHintText'),
};

export function getActivePdfJsDoc() {
  return activePdfJsDoc;
}

export function getCurrentPageSizePt() {
  return currentPageSizePt;
}

/** PDFバイナリをpdf.jsへ読み込み直してページ数を更新 */
export async function reloadPdfJsDocument() {
  if (activePdfJsDoc) {
    try {
      await activePdfJsDoc.destroy();
    } catch {
      // ignore
    }
    activePdfJsDoc = null;
  }

  if (!state.pdfBytes) {
    state.pageCount = 0;
    els.welcome().classList.remove('hidden');
    els.stageContainer().classList.add('hidden');
    els.navBar().classList.add('hidden');
    return;
  }

  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(state.pdfBytes) });
  activePdfJsDoc = await loadingTask.promise;
  state.pageCount = activePdfJsDoc.numPages;
  if (state.currentPage >= state.pageCount) {
    state.currentPage = Math.max(0, state.pageCount - 1);
  }

  els.welcome().classList.add('hidden');
  els.stageContainer().classList.remove('hidden');
  els.navBar().classList.remove('hidden');

  await renderCurrentPage();
}

/** 現在のページを高DPIで描画し、オーバーレイ・既存文字編集ヒット枠・検索ハイライトを更新 */
export async function renderCurrentPage() {
  if (!activePdfJsDoc || state.pageCount === 0) return;
  const seq = ++renderSeq;

  const page = await activePdfJsDoc.getPage(state.currentPage + 1);
  if (seq !== renderSeq) return;

  const baseViewport = page.getViewport({ scale: 1.0 });
  currentPageSizePt = { width: baseViewport.width, height: baseViewport.height };

  const cssW = baseViewport.width * state.zoom;
  const cssH = baseViewport.height * state.zoom;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const renderViewport = page.getViewport({ scale: state.zoom * dpr });

  const canvas = els.canvas();
  const wrapper = els.pageWrapper();
  canvas.width = Math.ceil(renderViewport.width);
  canvas.height = Math.ceil(renderViewport.height);
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  wrapper.style.width = `${cssW}px`;
  wrapper.style.height = `${cssH}px`;

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport: renderViewport }).promise;
  if (seq !== renderSeq) return;

  // ナビバー情報更新
  els.inputPage().value = String(state.currentPage + 1);
  els.inputPage().max = String(state.pageCount);
  els.totalPages().textContent = String(state.pageCount);
  els.zoomLabel().textContent = `${Math.round(state.zoom * 100)}%`;
  els.pageSizeInfo().textContent = `${Math.round(baseViewport.width)} × ${Math.round(baseViewport.height)} pt`;

  renderSearchHighlights();
  await renderEditableTextHitBoxes(page, baseViewport);
  renderOverlays();
  syncInteractionLayerMode();
}

/** 検索ヒットのハイライト矩形を描画 */
export function renderSearchHighlights() {
  const layer = els.searchLayer();
  layer.innerHTML = '';
  const hits = state.searchMatches.filter((m) => m.pageIndex === state.currentPage);
  for (const h of hits) {
    const div = document.createElement('div');
    div.className = 'search-highlight-box';
    div.style.left = `${h.rect.x * state.zoom}px`;
    div.style.top = `${h.rect.y * state.zoom}px`;
    div.style.width = `${h.rect.w * state.zoom}px`;
    div.style.height = `${h.rect.h * state.zoom}px`;
    layer.appendChild(div);
  }
}

/** 既存PDFテキストをクリック編集するためのヒットボックス層を構築 */
async function renderEditableTextHitBoxes(page, baseViewport) {
  const layer = els.textEditLayer();
  layer.innerHTML = '';
  layer.classList.toggle('active', state.activeTool === 'edit-text');
  if (state.activeTool !== 'edit-text') return;

  const tc = await page.getTextContent();
  for (const item of tc.items) {
    if (!item.str || !item.str.trim()) continue;
    const tx = pdfjsLib.Util.transform(baseViewport.transform, item.transform);
    const fontH = Math.max(8, Math.hypot(tx[2], tx[3]) || 12);
    const xPt = tx[4];
    const yTopPt = tx[5] - fontH;
    const wPt = Math.max(18, item.width || fontH * item.str.length * 0.55);
    const hPt = fontH * 1.2;

    const hit = document.createElement('div');
    hit.className = 'pdf-text-hit';
    hit.title = `クリックして「${item.str.trim()}」を書き換え`;
    hit.style.left = `${xPt * state.zoom}px`;
    hit.style.top = `${yTopPt * state.zoom}px`;
    hit.style.width = `${wPt * state.zoom}px`;
    hit.style.height = `${hPt * state.zoom}px`;

    hit.addEventListener('click', (e) => {
      e.stopPropagation();
      // 既存文字を白背景で覆い、同じサイズ・座標で編集可能テキストオーバーレイを作成
      addOverlay({
        type: 'text',
        pageIndex: state.currentPage,
        x: Math.max(0, xPt - 2),
        y: Math.max(0, yTopPt - 1),
        width: wPt + 10,
        height: hPt + 4,
        text: item.str.trim(),
        fontSize: Math.round(fontH),
        color: '#111827',
        hasBg: true,
        bgColor: '#ffffff',
        opacity: 1,
        rotation: 0,
      });
      state.activeTool = 'select';
      emit('tool-changed');
      const propText = document.getElementById('propText');
      if (propText) {
        propText.focus();
        propText.select();
      }
      showToast('既存テキストを編集モードにしました。右パネルで書き換えてください。', 'info');
    });

    layer.appendChild(hit);
  }
}

/** 現在のページのオーバーレイ要素をHTML層へ描画（ドラッグ移動・リサイズ対応） */
export function renderOverlays() {
  const layer = els.overlayLayer();
  layer.innerHTML = '';
  const pageOverlays = state.overlays.filter((o) => o.pageIndex === state.currentPage);

  for (const item of pageOverlays) {
    const el = document.createElement('div');
    el.className = `overlay-item${item.id === state.selectedOverlayId ? ' selected' : ''}`;
    el.dataset.id = item.id;
    el.style.left = `${item.x * state.zoom}px`;
    el.style.top = `${item.y * state.zoom}px`;
    el.style.opacity = String(item.opacity ?? 1);
    el.style.transform = item.rotation ? `rotate(${item.rotation}deg)` : '';

    if (item.type === 'redact') {
      el.style.width = `${item.width * state.zoom}px`;
      el.style.height = `${item.height * state.zoom}px`;
      const box = document.createElement('div');
      box.className = 'overlay-redact-box';
      box.style.background = item.color || '#000000';
      el.appendChild(box);
    } else if (item.type === 'text') {
      if (item.width) el.style.minWidth = `${item.width * state.zoom}px`;
      if (item.height) el.style.minHeight = `${item.height * state.zoom}px`;
      const box = document.createElement('div');
      box.className = 'overlay-text-content';
      box.textContent = item.text || '';
      box.style.fontSize = `${(item.fontSize || 14) * state.zoom}px`;
      box.style.color = item.color || '#111827';
      box.style.fontWeight = item.bold ? '700' : '400';
      if (item.hasBg) {
        box.style.background = item.bgColor || '#ffffff';
      }
      el.appendChild(box);
    } else if (item.type === 'stamp') {
      const box = document.createElement('div');
      box.className = 'overlay-stamp-box';
      box.textContent = item.text || '済';
      box.style.fontSize = `${(item.fontSize || 22) * state.zoom}px`;
      box.style.color = item.color || '#dc2626';
      el.appendChild(box);
    } else if (item.type === 'image') {
      el.style.width = `${item.width * state.zoom}px`;
      el.style.height = `${item.height * state.zoom}px`;
      const img = document.createElement('img');
      img.className = 'overlay-img-box';
      img.src = item.imgDataUrl;
      el.appendChild(img);
    }

    // リサイズハンドル（黒塗り・画像・テキスト幅用）
    if (item.type === 'redact' || item.type === 'image' || item.type === 'text') {
      const handle = document.createElement('div');
      handle.className = 'resize-handle';
      handle.addEventListener('mousedown', (e) => startResizeOverlay(e, item));
      el.appendChild(handle);
    }

    // クリック選択＆ドラッグ移動
    el.addEventListener('mousedown', (e) => {
      if (e.target.classList.contains('resize-handle')) return;
      e.stopPropagation();
      state.selectedOverlayId = item.id;
      emit('overlay-selected');
      startDragOverlay(e, item, el);
    });

    layer.appendChild(el);
  }
}

function startDragOverlay(startEvent, item, el) {
  const startX = startEvent.clientX;
  const startY = startEvent.clientY;
  const origX = item.x;
  const origY = item.y;

  const onMove = (e) => {
    const dx = (e.clientX - startX) / state.zoom;
    const dy = (e.clientY - startY) / state.zoom;
    item.x = Math.max(0, origX + dx);
    item.y = Math.max(0, origY + dy);
    el.style.left = `${item.x * state.zoom}px`;
    el.style.top = `${item.y * state.zoom}px`;
  };

  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    emit('overlay-changed');
  };

  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}

function startResizeOverlay(startEvent, item) {
  startEvent.stopPropagation();
  const startX = startEvent.clientX;
  const startY = startEvent.clientY;
  const origW = item.width || 120;
  const origH = item.height || 32;

  const onMove = (e) => {
    const dx = (e.clientX - startX) / state.zoom;
    const dy = (e.clientY - startY) / state.zoom;
    updateOverlay(item.id, {
      width: Math.max(16, origW + dx),
      height: Math.max(14, origH + dy),
    });
  };

  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
  };

  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}

/** ツールに応じたインタラクション層の挙動を同期 */
export function syncInteractionLayerMode() {
  const iLayer = els.interactionLayer();
  const tLayer = els.textEditLayer();
  const hintMap = {
    select: '配置した要素をクリック選択・ドラッグ移動・Deleteキーで削除できます',
    'edit-text': '青枠の既存PDFテキストをクリックしてそのまま書き換えできます',
    'add-text': 'ページの任意の位置をクリックして新しいテキストを追加します',
    redact: '隠したい範囲をドラッグして黒塗り（墨消し）を作成します',
    stamp: `クリックして「${state.activeStampPreset.text}」スタンプを配置します`,
    crop: '残したい範囲をドラッグして余白トリミング値を自動セットします',
  };
  els.toolHint().textContent = hintMap[state.activeTool] || '';

  const needsCanvasInteraction = ['add-text', 'redact', 'stamp', 'crop'].includes(state.activeTool);
  iLayer.classList.toggle('active', needsCanvasInteraction);
  tLayer.classList.toggle('active', state.activeTool === 'edit-text');
}

/** キャンバス上のクリック／ドラッグ描画リスナーを初期化 */
export function initCanvasInteractions() {
  const iLayer = els.interactionLayer();

  // 背景クリックで選択解除
  els.pageWrapper().addEventListener('mousedown', (e) => {
    if (e.target === els.canvas() || e.target === els.overlayLayer()) {
      if (state.selectedOverlayId) {
        state.selectedOverlayId = null;
        emit('overlay-selected');
      }
    }
  });

  iLayer.addEventListener('mousedown', (e) => {
    if (!activePdfJsDoc) return;
    const rect = iLayer.getBoundingClientRect();
    const startX = (e.clientX - rect.left) / state.zoom;
    const startY = (e.clientY - rect.top) / state.zoom;

    if (state.activeTool === 'add-text') {
      addOverlay({
        type: 'text',
        pageIndex: state.currentPage,
        x: startX,
        y: startY,
        text: '新しいテキスト',
        fontSize: 16,
        color: '#111827',
        hasBg: false,
        bgColor: '#ffffff',
      });
      state.activeTool = 'select';
      emit('tool-changed');
      const propText = document.getElementById('propText');
      if (propText) {
        propText.focus();
        propText.select();
      }
      return;
    }

    if (state.activeTool === 'stamp') {
      addOverlay({
        type: 'stamp',
        pageIndex: state.currentPage,
        x: Math.max(0, startX - 35),
        y: Math.max(0, startY - 16),
        text: state.activeStampPreset.text || '済',
        fontSize: 22,
        color: state.activeStampPreset.color || '#dc2626',
        opacity: 0.85,
        rotation: -15,
      });
      state.activeTool = 'select';
      emit('tool-changed');
      return;
    }

    if (state.activeTool === 'redact' || state.activeTool === 'crop') {
      const mode = state.activeTool;
      const preview = document.createElement('div');
      preview.className = `draw-preview-rect ${mode}`;
      preview.style.left = `${startX * state.zoom}px`;
      preview.style.top = `${startY * state.zoom}px`;
      iLayer.appendChild(preview);

      let curX = startX;
      let curY = startY;

      const onMove = (ev) => {
        curX = Math.min(currentPageSizePt.width, Math.max(0, (ev.clientX - rect.left) / state.zoom));
        curY = Math.min(currentPageSizePt.height, Math.max(0, (ev.clientY - rect.top) / state.zoom));
        const x = Math.min(startX, curX);
        const y = Math.min(startY, curY);
        const w = Math.abs(curX - startX);
        const h = Math.abs(curY - startY);
        preview.style.left = `${x * state.zoom}px`;
        preview.style.top = `${y * state.zoom}px`;
        preview.style.width = `${w * state.zoom}px`;
        preview.style.height = `${h * state.zoom}px`;
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        preview.remove();

        const x = Math.min(startX, curX);
        const y = Math.min(startY, curY);
        const w = Math.abs(curX - startX);
        const h = Math.abs(curY - startY);
        if (w < 8 || h < 8) return;

        if (mode === 'redact') {
          addOverlay({
            type: 'redact',
            pageIndex: state.currentPage,
            x,
            y,
            width: w,
            height: h,
            color: '#000000',
            opacity: 1,
          });
          state.activeTool = 'select';
          emit('tool-changed');
          showToast('黒塗り範囲を追加しました。「安全な完全墨消し」で元テキストも消去できます。', 'info');
        } else if (mode === 'crop') {
          const topMargin = Math.round(y);
          const leftMargin = Math.round(x);
          const rightMargin = Math.round(Math.max(0, currentPageSizePt.width - (x + w)));
          const bottomMargin = Math.round(Math.max(0, currentPageSizePt.height - (y + h)));
          document.getElementById('cropTop').value = String(topMargin);
          document.getElementById('cropLeft').value = String(leftMargin);
          document.getElementById('cropRight').value = String(rightMargin);
          document.getElementById('cropBottom').value = String(bottomMargin);
          // 加工タブへ自動切替
          document.querySelector('.tab-btn[data-tab="decorate"]')?.click();
          state.activeTool = 'select';
          emit('tool-changed');
          showToast('トリミング余白をセットしました。右パネルの「トリミングを実行」で確定します。', 'success');
        }
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    }
  });

  // Deleteキーで選択中オーバーレイ削除
  window.addEventListener('keydown', (e) => {
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedOverlayId) {
      e.preventDefault();
      removeOverlay(state.selectedOverlayId);
      showToast('選択要素を削除しました', 'info');
    }
  });
}

/** ページ幅に合わせてズーム倍率を自動フィット */
export function fitZoomToViewport() {
  const vp = document.getElementById('canvasViewport');
  if (!vp || !currentPageSizePt.width) return;
  const availW = Math.max(320, vp.clientWidth - 64);
  state.zoom = Math.max(0.35, Math.min(2.2, Number((availW / currentPageSizePt.width).toFixed(2))));
  renderCurrentPage();
}
