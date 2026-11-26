// モーダル群：1) 複数画像→PDFビルダー  2) HTML・請求書・レポート→PDFスタジオ
import Sortable from 'sortablejs';
import { state, setPdfBytes, updatePdfWithHistory } from '../core/pdfState.js';
import { mergePdfBuffers } from '../core/pageOps.js';
import { buildPdfFromImages, renderHtmlElementToPdfBytes } from '../core/convertOps.js';
import { showToast, setLoading, downloadBytes, formatDateJp } from '../utils/toast.js';

let imgItems = []; // { id, name, bytes, dataUrl, mime }
let imgSortable = null;

const HTML_TEMPLATES = {
  invoice: () => `<div style="font-family:'Yu Gothic UI','Hiragino Sans',sans-serif;color:#111827;line-height:1.6;">
  <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #1e293b;padding-bottom:14px;margin-bottom:20px;">
    <div>
      <h1 style="margin:0;font-size:26px;letter-spacing:4px;color:#0f172a;">御 請 求 書</h1>
      <p style="margin:4px 0 0;font-size:12px;color:#64748b;">INVOICE</p>
    </div>
    <div style="text-align:right;font-size:12px;">
      <div>請求書番号：INV-2026-0118</div>
      <div>発行日：${formatDateJp()}</div>
      <div>お支払期限：翌月末日</div>
    </div>
  </div>

  <div style="display:flex;justify-content:space-between;margin-bottom:24px;">
    <div style="width:54%;">
      <div style="font-size:16px;font-weight:700;border-bottom:1px solid #cbd5e1;padding-bottom:4px;">株式会社サンプル商事 御中</div>
      <p style="font-size:12px;color:#475569;margin-top:8px;">下記の通りご請求申し上げます。</p>
      <div style="background:#f1f5f9;border-left:4px solid #e11d48;padding:10px 14px;margin-top:12px;">
        <div style="font-size:11px;color:#475569;">ご請求金額（税込）</div>
        <div style="font-size:24px;font-weight:800;color:#0f172a;">¥ 605,000 -</div>
      </div>
    </div>
    <div style="width:40%;font-size:12px;background:#f8fafc;padding:12px;border-radius:6px;border:1px solid #e2e8f0;">
      <strong style="font-size:13px;">PDF Studio 株式会社</strong><br/>
      〒100-0001 東京都千代田区千代田1-1-1<br/>
      登録番号：T1234567890123<br/>
      担当：山田 太郎 / TEL: 03-1234-5678
    </div>
  </div>

  <table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:20px;">
    <thead>
      <tr style="background:#1e293b;color:#fff;">
        <th style="padding:8px;text-align:left;">品目・摘要</th>
        <th style="padding:8px;text-align:right;width:65px;">数量</th>
        <th style="padding:8px;text-align:right;width:100px;">単価</th>
        <th style="padding:8px;text-align:right;width:110px;">金額</th>
      </tr>
    </thead>
    <tbody>
      <tr style="border-bottom:1px solid #e2e8f0;">
        <td style="padding:9px 8px;">Webシステム設計・UI構築費</td>
        <td style="padding:9px 8px;text-align:right;">1 式</td>
        <td style="padding:9px 8px;text-align:right;">¥350,000</td>
        <td style="padding:9px 8px;text-align:right;">¥350,000</td>
      </tr>
      <tr style="border-bottom:1px solid #e2e8f0;">
        <td style="padding:9px 8px;">PDF自動生成モジュール実装</td>
        <td style="padding:9px 8px;text-align:right;">1 式</td>
        <td style="padding:9px 8px;text-align:right;">¥150,000</td>
        <td style="padding:9px 8px;text-align:right;">¥150,000</td>
      </tr>
      <tr style="border-bottom:1px solid #e2e8f0;">
        <td style="padding:9px 8px;">テスト検証・ドキュメント作成</td>
        <td style="padding:9px 8px;text-align:right;">1 式</td>
        <td style="padding:9px 8px;text-align:right;">¥50,000</td>
        <td style="padding:9px 8px;text-align:right;">¥50,000</td>
      </tr>
    </tbody>
  </table>

  <div style="display:flex;justify-content:flex-end;">
    <table style="width:240px;font-size:12.5px;border-collapse:collapse;">
      <tr><td style="padding:5px 8px;color:#475569;">小計（税抜）</td><td style="padding:5px 8px;text-align:right;">¥550,000</td></tr>
      <tr><td style="padding:5px 8px;color:#475569;">消費税（10%）</td><td style="padding:5px 8px;text-align:right;">¥55,000</td></tr>
      <tr style="border-top:2px solid #0f172a;font-weight:800;font-size:14px;">
        <td style="padding:7px 8px;">合計金額</td><td style="padding:7px 8px;text-align:right;">¥605,000</td>
      </tr>
    </table>
  </div>

  <div style="margin-top:28px;padding:12px;border:1px solid #cbd5e1;border-radius:6px;font-size:11.5px;color:#334155;">
    <strong>お振込先：</strong>サンプル銀行 本店営業部 普通 1234567 カ）ピーディーエフスタジオ<br/>
    ※ 恐れ入りますが、振込手数料は貴社にてご負担をお願いいたします。
  </div>
</div>`,

  report: () => `<div style="font-family:'Yu Gothic UI','Hiragino Sans',sans-serif;color:#111827;line-height:1.65;">
  <div style="background:#0f172a;color:#fff;padding:18px 22px;border-radius:8px;margin-bottom:20px;">
    <div style="font-size:11px;color:#94a3b8;letter-spacing:1px;">MONTHLY OPERATIONS REPORT</div>
    <h1 style="margin:4px 0 0;font-size:22px;">月次プロジェクト進捗レポート</h1>
    <div style="font-size:12px;color:#cbd5e1;margin-top:6px;">作成日：${formatDateJp()} ／ 担当：プロダクト開発チーム</div>
  </div>
  <h2 style="font-size:15px;border-left:4px solid #3b82f6;padding-left:10px;margin-bottom:10px;">1. 今月の主要KPIサマリー</h2>
  <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;margin-bottom:20px;">
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;text-align:center;">
      <div style="font-size:11px;color:#64748b;">処理PDF件数</div>
      <div style="font-size:22px;font-weight:800;color:#2563eb;">12,480</div>
    </div>
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;text-align:center;">
      <div style="font-size:11px;color:#64748b;">平均変換速度</div>
      <div style="font-size:22px;font-weight:800;color:#059669;">0.18 秒</div>
    </div>
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;text-align:center;">
      <div style="font-size:11px;color:#64748b;">エラー発生率</div>
      <div style="font-size:22px;font-weight:800;color:#e11d48;">0.00 %</div>
    </div>
  </div>
  <h2 style="font-size:15px;border-left:4px solid #3b82f6;padding-left:10px;margin-bottom:8px;">2. 完了タスクおよび次月アクション</h2>
  <ul style="font-size:13px;padding-left:20px;">
    <li>ブラウザ完結型PDF結合・並び替え・墨消し機能のリリース完了</li>
    <li>日本語テキストの自動高精細レンダリングエンジン導入</li>
    <li>次月予定：定型帳票テンプレートの拡充およびキーボードショートカット強化</li>
  </ul>
</div>`,

  custom: () => `<div style="font-family:'Yu Gothic UI',sans-serif;color:#111827;padding:8px;">
  <h1 style="margin-top:0;">自由編集ドキュメント</h1>
  <p>ここに任意のHTMLとインラインCSSを記述すると、右側にリアルタイムプレビューされ、そのままPDFとして出力できます。</p>
</div>`,
};

export function initModals() {
  // モーダル閉じる処理
  document.querySelectorAll('.btn-close-modal').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.close)?.classList.add('hidden');
    });
  });
  document.querySelectorAll('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg) bg.classList.add('hidden');
    });
  });

  initImgToPdfModal();
  initHtmlToPdfModal();

  return {
    openImgToPdfModal: () => {
      document.getElementById('modalImgToPdf').classList.remove('hidden');
      syncImgBuilderButtons();
    },
    openHtmlToPdfModal: () => {
      const editor = document.getElementById('htmlSourceEditor');
      if (!editor.value.trim()) {
        editor.value = HTML_TEMPLATES.invoice();
        syncHtmlPreview();
      }
      document.getElementById('modalHtmlToPdf').classList.remove('hidden');
    },
  };
}

function initImgToPdfModal() {
  const fileInput = document.getElementById('fileInputImagesToPdf');

  document.getElementById('btnAddImagesForPdf').addEventListener('click', () => {
    fileInput.value = '';
    fileInput.click();
  });

  fileInput.addEventListener('change', async () => {
    const files = [...(fileInput.files || [])];
    if (files.length === 0) return;
    for (const file of files) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const dataUrl = await new Promise((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.readAsDataURL(file);
      });
      imgItems.push({
        id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: file.name,
        bytes,
        dataUrl,
        mime: file.type || 'image/png',
      });
    }
    renderImgBuilderList();
  });

  document.getElementById('btnClearImagesForPdf').addEventListener('click', () => {
    imgItems = [];
    renderImgBuilderList();
  });

  const generateBytes = async () => {
    const mode = document.getElementById('imgPdfPageMode').value;
    return await buildPdfFromImages(imgItems, mode);
  };

  document.getElementById('btnBuildImgPdfOpen').addEventListener('click', async () => {
    if (imgItems.length === 0) return;
    setLoading(true, '画像からPDFを生成中...');
    try {
      const pdfBytes = await generateBytes();
      setPdfBytes(pdfBytes, { fileName: 'images_combined.pdf', resetHistory: true });
      document.getElementById('modalImgToPdf').classList.add('hidden');
      showToast(`${imgItems.length} 枚の画像からPDFを作成しました`, 'success');
    } catch (err) {
      showToast(`生成エラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  });

  document.getElementById('btnBuildImgPdfAppend').addEventListener('click', async () => {
    if (imgItems.length === 0 || !state.pdfBytes) return;
    setLoading(true, '画像PDFを現在のPDF末尾へ結合中...');
    try {
      const imgPdf = await generateBytes();
      const merged = await mergePdfBuffers([state.pdfBytes, imgPdf]);
      updatePdfWithHistory(merged, { targetPage: state.pageCount });
      document.getElementById('modalImgToPdf').classList.add('hidden');
      showToast(`${imgItems.length} 枚の画像をPDF末尾へ結合しました`, 'success');
    } catch (err) {
      showToast(`結合エラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  });

  document.getElementById('btnBuildImgPdfDownload').addEventListener('click', async () => {
    if (imgItems.length === 0) return;
    setLoading(true, '画像PDFを書き出し中...');
    try {
      const pdfBytes = await generateBytes();
      downloadBytes(pdfBytes, 'images_to_pdf.pdf');
      showToast('画像PDFをダウンロードしました', 'success');
    } catch (err) {
      showToast(`書き出しエラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  });
}

function renderImgBuilderList() {
  const container = document.getElementById('imgBuilderList');
  if (imgSortable) {
    imgSortable.destroy();
    imgSortable = null;
  }

  if (imgItems.length === 0) {
    container.innerHTML = '<div class="empty-hint">JPG / PNG 画像を追加してください</div>';
    syncImgBuilderButtons();
    return;
  }

  container.innerHTML = '';
  imgItems.forEach((item, index) => {
    const card = document.createElement('div');
    card.className = 'img-builder-card';
    card.dataset.id = item.id;
    card.innerHTML = `
      <img src="${item.dataUrl}" alt="" />
      <div class="img-builder-meta">
        <span>${index + 1}. ${item.name}</span>
        <button class="btn-mini" data-del="${item.id}" title="削除">×</button>
      </div>
    `;
    card.querySelector('[data-del]').addEventListener('click', () => {
      imgItems = imgItems.filter((x) => x.id !== item.id);
      renderImgBuilderList();
    });
    container.appendChild(card);
  });

  imgSortable = new Sortable(container, {
    animation: 150,
    onEnd: () => {
      const ids = [...container.querySelectorAll('.img-builder-card')].map((el) => el.dataset.id);
      imgItems = ids.map((id) => imgItems.find((x) => x.id === id)).filter(Boolean);
      renderImgBuilderList();
    },
  });

  syncImgBuilderButtons();
}

function syncImgBuilderButtons() {
  const hasImgs = imgItems.length > 0;
  document.getElementById('btnBuildImgPdfOpen').disabled = !hasImgs;
  document.getElementById('btnBuildImgPdfDownload').disabled = !hasImgs;
  document.getElementById('btnBuildImgPdfAppend').disabled = !hasImgs || !state.pdfBytes;
}

function initHtmlToPdfModal() {
  const select = document.getElementById('htmlTemplateSelect');
  const editor = document.getElementById('htmlSourceEditor');

  editor.addEventListener('input', syncHtmlPreview);

  document.getElementById('btnLoadHtmlTemplate').addEventListener('click', () => {
    const fn = HTML_TEMPLATES[select.value] || HTML_TEMPLATES.invoice;
    editor.value = fn();
    syncHtmlPreview();
    showToast('テンプレートを読み込みました', 'info');
  });

  document.getElementById('btnHtmlToPdfDownload').addEventListener('click', async () => {
    setLoading(true, 'HTMLプレビューを高画質PDFへ変換中...');
    try {
      const bytes = await renderHtmlElementToPdfBytes(document.getElementById('htmlLivePreview'));
      downloadBytes(bytes, `${select.value || 'document'}_export.pdf`);
      showToast('HTMLからPDFをダウンロードしました', 'success');
    } catch (err) {
      showToast(`HTML→PDFエラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  });

  document.getElementById('btnHtmlToPdfOpenInEditor').addEventListener('click', async () => {
    setLoading(true, 'HTMLをPDF化してエディタで開いています...');
    try {
      const bytes = await renderHtmlElementToPdfBytes(document.getElementById('htmlLivePreview'));
      setPdfBytes(bytes, { fileName: `${select.value || 'html_report'}.pdf`, resetHistory: true });
      document.getElementById('modalHtmlToPdf').classList.add('hidden');
      showToast('HTMLからPDFを生成しエディタで開きました（続けてスタンプやページ番号追加が可能です）', 'success');
    } catch (err) {
      showToast(`HTML→PDFエラー: ${err.message}`, 'error');
    } finally {
      setLoading(false);
    }
  });
}

function syncHtmlPreview() {
  const editor = document.getElementById('htmlSourceEditor');
  const preview = document.getElementById('htmlLivePreview');
  preview.innerHTML = editor.value;
}
