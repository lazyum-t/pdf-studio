// PDF Studio Pro エントリポイント
import { createIcons, icons } from 'lucide';
import { state, subscribe, emit, setPdfBytes, updatePdfWithHistory, undo, redo } from './core/pdfState.js';
import { mergePdfBuffers, rotatePage, duplicatePage, deletePages } from './core/pageOps.js';
import { commitOverlaysToPdf } from './core/overlayOps.js';
import {
  reloadPdfJsDocument,
  renderCurrentPage,
  renderOverlays,
  syncInteractionLayerMode,
  initCanvasInteractions,
  fitZoomToViewport,
} from './ui/canvasStage.js';
import {
  initThumbnailSidebar,
  renderThumbnailList,
  syncThumbnailActiveHighlight,
} from './ui/thumbnailSidebar.js';
import {
  initRightPanels,
  syncSelectedOverlayInspector,
  syncInspectPanelsWithPdf,
} from './ui/rightPanels.js';
import { initModals } from './ui/modals.js';
import { generateSamplePdfBytes } from './utils/samplePdf.js';
import { showToast, setLoading, downloadBytes } from './utils/toast.js';

// webapp-auto-update 保護フック（未保存の編集中は自動リロードを保留）
window.__APP_CAN_RELOAD__ = () => !state.pdfBytes || state.overlays.length === 0;
window.__APP_BEFORE_UPDATE__ = () => {
  // 必要に応じて将来的なローカル設定フラッシュを記述
};

function bootstrap() {
  createIcons({ icons });

  const modals = initModals();
  initCanvasInteractions();
  initThumbnailSidebar();
  initRightPanels(modals);

  bindTopBarAndShortcuts(modals);
  bindDragDropFiles();

  // 状態変化に応じたUI再同期
  subscribe(async (reason) => {
    syncTopBarState();

    if (reason === 'pdf-loaded' || reason === 'pdf-updated') {
      await reloadPdfJsDocument();
      await renderThumbnailList();
      await syncInspectPanelsWithPdf();
      syncSelectedOverlayInspector();
    } else if (reason === 'page-changed') {
      await renderCurrentPage();
      syncThumbnailActiveHighlight();
      syncSelectedOverlayInspector();
    } else if (reason === 'tool-changed') {
      syncToolRibbonUI();
      syncInteractionLayerMode();
      await renderCurrentPage();
    } else if (reason === 'overlay-changed' || reason === 'overlay-selected') {
      renderOverlays();
      syncSelectedOverlayInspector();
    }
  });

  syncTopBarState();
}

function bindTopBarAndShortcuts(modals) {
  const openInput = document.getElementById('fileInputOpenPdf');
  const mergeInput = document.getElementById('fileInputMergePdf');

  const triggerOpen = () => {
    openInput.value = '';
    openInput.click();
  };
  const triggerMerge = () => {
    mergeInput.value = '';
    mergeInput.click();
  };

  document.getElementById('btnOpenPdf').addEventListener('click', triggerOpen);
  document.getElementById('btnWelcomeOpen').addEventListener('click', triggerOpen);
  document.getElementById('btnMergePdf').addEventListener('click', triggerMerge);

  openInput.addEventListener('change', async () => {
    await handleOpenFiles([...(openInput.files || [])], false);
  });

  mergeInput.addEventListener('change', async () => {
    await handleOpenFiles([...(mergeInput.files || [])], true);
  });

  // サンプルPDF生成
  const createSample = async () => {
    setLoading(true, 'デモ用サンプルPDF（全機能検証用）を生成中...');
    try {
      const bytes = await generateSamplePdfBytes();
      setPdfBytes(bytes, { fileName: 'PDF_Studio_Sample.pdf', resetHistory: true });
      showToast('サンプルPDF（3ページ・フォーム＆メタデータ付き）を生成しました！', 'success');
    } catch (err) {
      showToast(`サンプル生成エラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  };
  document.getElementById('btnCreateSample').addEventListener('click', createSample);
  document.getElementById('btnWelcomeSample').addEventListener('click', createSample);

  // モーダルショートカット
  document.getElementById('btnImgToPdfModal').addEventListener('click', modals.openImgToPdfModal);
  document.getElementById('btnWelcomeImg').addEventListener('click', modals.openImgToPdfModal);
  document.getElementById('btnHtmlToPdfModal').addEventListener('click', modals.openHtmlToPdfModal);
  document.getElementById('btnWelcomeHtml').addEventListener('click', modals.openHtmlToPdfModal);

  // Undo / Redo
  document.getElementById('btnUndo').addEventListener('click', () => {
    if (undo()) showToast('操作を元に戻しました', 'info');
  });
  document.getElementById('btnRedo').addEventListener('click', () => {
    if (redo()) showToast('操作をやり直しました', 'info');
  });

  window.addEventListener('keydown', (e) => {
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      if (undo()) showToast('元に戻しました', 'info');
    } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
      e.preventDefault();
      if (redo()) showToast('やり直しました', 'info');
    }
  });

  // ズーム操作
  document.getElementById('btnZoomIn').addEventListener('click', () => {
    if (!state.pdfBytes) return;
    state.zoom = Math.min(3.0, Number((state.zoom + 0.15).toFixed(2)));
    renderCurrentPage();
  });
  document.getElementById('btnZoomOut').addEventListener('click', () => {
    if (!state.pdfBytes) return;
    state.zoom = Math.max(0.35, Number((state.zoom - 0.15).toFixed(2)));
    renderCurrentPage();
  });
  document.getElementById('btnZoomFit').addEventListener('click', fitZoomToViewport);

  // ツールリボン切り替え
  document.querySelectorAll('.tool-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTool = btn.dataset.tool;
      emit('tool-changed');
    });
  });

  // ページナビゲーション＆クイック操作
  document.getElementById('btnPrevPage').addEventListener('click', () => {
    if (state.currentPage > 0) {
      state.currentPage--;
      emit('page-changed');
    }
  });
  document.getElementById('btnNextPage').addEventListener('click', () => {
    if (state.currentPage < state.pageCount - 1) {
      state.currentPage++;
      emit('page-changed');
    }
  });
  document.getElementById('inputCurrentPage').addEventListener('change', (e) => {
    const val = Math.min(state.pageCount, Math.max(1, Number(e.target.value) || 1));
    state.currentPage = val - 1;
    emit('page-changed');
  });

  document.getElementById('btnQuickRotateLeft').addEventListener('click', async () => {
    if (!state.pdfBytes) return;
    const updated = await rotatePage(state.pdfBytes, state.currentPage, -90);
    updatePdfWithHistory(updated, { targetPage: state.currentPage });
    showToast('左に90°回転しました', 'success');
  });
  document.getElementById('btnQuickRotateRight').addEventListener('click', async () => {
    if (!state.pdfBytes) return;
    const updated = await rotatePage(state.pdfBytes, state.currentPage, 90);
    updatePdfWithHistory(updated, { targetPage: state.currentPage });
    showToast('右に90°回転しました', 'success');
  });
  document.getElementById('btnQuickDuplicate').addEventListener('click', async () => {
    if (!state.pdfBytes) return;
    const { bytes, newPageIndex } = await duplicatePage(state.pdfBytes, state.currentPage);
    updatePdfWithHistory(bytes, { targetPage: newPageIndex });
    showToast('現在ページを複製しました', 'success');
  });
  document.getElementById('btnQuickDelete').addEventListener('click', async () => {
    if (!state.pdfBytes || state.pageCount <= 1) {
      return showToast('最後の1ページは削除できません', 'error');
    }
    const updated = await deletePages(state.pdfBytes, [state.currentPage]);
    updatePdfWithHistory(updated, { targetPage: Math.max(0, state.currentPage - 1) });
    showToast('ページを削除しました', 'success');
  });

  // PDF保存（未確定オーバーレイがあれば自動焼き込みしてからダウンロード）
  document.getElementById('btnDownloadPdf').addEventListener('click', async () => {
    if (!state.pdfBytes) return;
    setLoading(true, 'PDFファイルを生成してダウンロード中...');
    try {
      let outBytes = state.pdfBytes;
      if (state.overlays.length > 0) {
        outBytes = await commitOverlaysToPdf(state.pdfBytes, state.overlays, state.customFontBytes);
        updatePdfWithHistory(outBytes, { targetPage: state.currentPage, clearOverlays: true });
      }
      const name = state.fileName.endsWith('.pdf') ? state.fileName : `${state.fileName}.pdf`;
      downloadBytes(outBytes, name);
      showToast(`「${name}」を保存しました`, 'success');
    } catch (err) {
      showToast(`保存エラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  });
}

async function handleOpenFiles(files, mergeMode) {
  const pdfFiles = files.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
  if (pdfFiles.length === 0) {
    showToast('PDFファイルを選択してください', 'error');
    return;
  }

  setLoading(true, pdfFiles.length > 1 || mergeMode ? '複数PDFを結合して読み込み中...' : 'PDFを読み込み中...');
  try {
    const buffers = await Promise.all(pdfFiles.map((f) => f.arrayBuffer()));

    if (mergeMode && state.pdfBytes) {
      const merged = await mergePdfBuffers([state.pdfBytes, ...buffers]);
      updatePdfWithHistory(merged, { targetPage: state.pageCount });
      showToast(`${pdfFiles.length} 件のPDFを末尾へ結合しました`, 'success');
    } else if (buffers.length === 1) {
      setPdfBytes(new Uint8Array(buffers[0]), { fileName: pdfFiles[0].name, resetHistory: true });
      showToast(`「${pdfFiles[0].name}」を開きました`, 'success');
    } else {
      const merged = await mergePdfBuffers(buffers);
      setPdfBytes(merged, { fileName: `merged_${pdfFiles.length}files.pdf`, resetHistory: true });
      showToast(`${pdfFiles.length} 件のPDFを結合して開きました`, 'success');
    }
  } catch (err) {
    showToast(`PDF読み込みエラー: ${err.message}`, 'error');
  } finally {
    setLoading(false);
  }
}

function bindDragDropFiles() {
  const vp = document.getElementById('canvasViewport');
  ['dragenter', 'dragover'].forEach((ev) => {
    vp.addEventListener(ev, (e) => {
      e.preventDefault();
      vp.classList.add('drag-over');
    });
  });
  ['dragleave', 'drop'].forEach((ev) => {
    vp.addEventListener(ev, (e) => {
      e.preventDefault();
      vp.classList.remove('drag-over');
    });
  });
  vp.addEventListener('drop', async (e) => {
    const files = [...(e.dataTransfer?.files || [])];
    if (files.length === 0) return;
    await handleOpenFiles(files, !!state.pdfBytes);
  });
}

function syncTopBarState() {
  const hasDoc = !!state.pdfBytes;
  document.getElementById('docFileName').textContent = hasDoc
    ? `${state.fileName} (${state.pageCount}ページ)`
    : 'ファイル未選択';
  document.getElementById('btnDownloadPdf').disabled = !hasDoc;
  document.getElementById('btnUndo').disabled = state.undoStack.length === 0;
  document.getElementById('btnRedo').disabled = state.redoStack.length === 0;
}

function syncToolRibbonUI() {
  document.querySelectorAll('.tool-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tool === state.activeTool);
  });
}

bootstrap();
