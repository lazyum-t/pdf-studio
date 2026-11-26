// PDF Studio Pro 単一状態ストア（Undo/Redo・オーバーレイ・ページ選択・イベント通知）

const MAX_HISTORY = 25;

export const state = {
  pdfBytes: null,          // Uint8Array | null
  fileName: 'document.pdf',
  pageCount: 0,
  currentPage: 0,          // 0-indexed
  selectedPages: new Set(),
  zoom: 1.0,
  activeTool: 'select',    // 'select' | 'edit-text' | 'add-text' | 'redact' | 'stamp' | 'crop'
  activeStampPreset: { text: '社外秘', color: '#dc2626' },

  // まだPDF本体へ焼き込んでいない編集オーバーレイ群
  // { id, pageIndex, type: 'text'|'redact'|'stamp'|'image', x, y, width, height, text, fontSize, color, bold, hasBg, bgColor, opacity, rotation, imgDataUrl, imgBytes, imgMime }
  overlays: [],
  selectedOverlayId: null,

  // カスタム日本語フォント (Uint8Array | null)
  customFontBytes: null,
  customFontName: null,

  // 検索結果（ハイライト表示用）
  searchQuery: '',
  searchMatches: [], // { pageIndex, text, rects: [{x, y, w, h}] }

  // Undo / Redo スタック（PDFバイナリのスナップショット）
  undoStack: [],
  redoStack: [],
};

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emit(reason = 'change') {
  for (const fn of listeners) {
    try {
      fn(reason, state);
    } catch (err) {
      console.error('State listener error:', err);
    }
  }
}

export function pushHistorySnapshot() {
  if (!state.pdfBytes) return;
  state.undoStack.push({
    pdfBytes: new Uint8Array(state.pdfBytes),
    currentPage: state.currentPage,
    fileName: state.fileName,
  });
  if (state.undoStack.length > MAX_HISTORY) {
    state.undoStack.shift();
  }
  state.redoStack = [];
}

export function setPdfBytes(bytes, { fileName, resetHistory = false, keepPage = false, clearOverlays = true } = {}) {
  const arr = bytes instanceof Uint8Array ? new Uint8Array(bytes) : new Uint8Array(bytes);
  if (resetHistory) {
    state.undoStack = [];
    state.redoStack = [];
  }
  state.pdfBytes = arr;
  if (fileName) state.fileName = fileName;
  if (!keepPage) state.currentPage = 0;
  state.selectedPages.clear();
  if (clearOverlays) {
    state.overlays = [];
    state.selectedOverlayId = null;
  }
  state.searchMatches = [];
  emit('pdf-loaded');
}

export function updatePdfWithHistory(newBytes, { targetPage = null, clearOverlays = true } = {}) {
  pushHistorySnapshot();
  state.pdfBytes = new Uint8Array(newBytes);
  if (targetPage !== null) state.currentPage = Math.max(0, targetPage);
  state.selectedPages.clear();
  if (clearOverlays) {
    state.overlays = [];
    state.selectedOverlayId = null;
  }
  state.searchMatches = [];
  emit('pdf-updated');
}

export function undo() {
  if (state.undoStack.length === 0 || !state.pdfBytes) return false;
  state.redoStack.push({
    pdfBytes: new Uint8Array(state.pdfBytes),
    currentPage: state.currentPage,
    fileName: state.fileName,
  });
  const prev = state.undoStack.pop();
  state.pdfBytes = prev.pdfBytes;
  state.currentPage = prev.currentPage;
  state.fileName = prev.fileName;
  state.overlays = [];
  state.selectedOverlayId = null;
  state.selectedPages.clear();
  emit('pdf-updated');
  return true;
}

export function redo() {
  if (state.redoStack.length === 0 || !state.pdfBytes) return false;
  state.undoStack.push({
    pdfBytes: new Uint8Array(state.pdfBytes),
    currentPage: state.currentPage,
    fileName: state.fileName,
  });
  const next = state.redoStack.pop();
  state.pdfBytes = next.pdfBytes;
  state.currentPage = next.currentPage;
  state.fileName = next.fileName;
  state.overlays = [];
  state.selectedOverlayId = null;
  state.selectedPages.clear();
  emit('pdf-updated');
  return true;
}

let overlaySeq = 1;
export function addOverlay(item) {
  const obj = {
    id: `ov_${Date.now()}_${overlaySeq++}`,
    pageIndex: state.currentPage,
    opacity: 1,
    rotation: 0,
    bold: false,
    hasBg: false,
    bgColor: '#ffffff',
    ...item,
  };
  state.overlays.push(obj);
  state.selectedOverlayId = obj.id;
  emit('overlay-changed');
  return obj;
}

export function updateOverlay(id, patch) {
  const target = state.overlays.find((o) => o.id === id);
  if (!target) return null;
  Object.assign(target, patch);
  emit('overlay-changed');
  return target;
}

export function removeOverlay(id) {
  const idx = state.overlays.findIndex((o) => o.id === id);
  if (idx === -1) return;
  state.overlays.splice(idx, 1);
  if (state.selectedOverlayId === id) {
    state.selectedOverlayId = null;
  }
  emit('overlay-changed');
}

export function getSelectedOverlay() {
  return state.overlays.find((o) => o.id === state.selectedOverlayId) || null;
}
