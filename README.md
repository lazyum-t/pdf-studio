# PDF Studio Pro

すべてブラウザ内で完結する Adobe Acrobat 風の高機能 PDF 編集・変換・解析ウェブアプリです。ファイルはサーバーへ一切送信されず、端末内のメモリ上だけで安全に処理されます。

- **公開ページ (GitHub Pages)**: https://lazyum-t.github.io/pdf-studio/

## 主な機能

1. **ページ構成・操作（`pdf-lib` + `pdf.js` + `SortableJS`）**
   - 複数 PDF の結合（マージ）
   - サムネイル一覧のドラッグ＆ドロップによるページ並び替え
   - ページ回転（90° / 180° / 270°）、複製、白紙ページ挿入、削除、選択ページ抽出
   - Undo / Redo（`Ctrl+Z` / `Ctrl+Y`）
2. **加工・編集・スタンプ・墨消し（`pdf-lib` + `@pdf-lib/fontkit`）**
   - 既存 PDF テキストのクリック直接書き換え・新規テキスト追加（日本語完全対応）
   - ページ番号（ノンブル）・ヘッダー／フッター一括挿入
   - 透かし（ウォーターマーク）・プリセットスタンプ（「社外秘」「済」「至急」「承認」「極秘」）・PNG 印影配置
   - 黒塗り（墨消し）および **安全な完全墨消し（高解像度画像化による元テキスト物理消去）**
   - 余白トリミング（クロップ）・用紙サイズ統一（A4 / A3 / B5 / Letter）
3. **変換・書き出し（`pdf.js` / `JSZip` / `html2canvas` / `jsPDF`）**
   - PDF 全ページの PNG / JPEG 画像化＆ZIP 一括ダウンロード
   - 複数画像（JPG / PNG / WebP）からの PDF 生成・結合
   - HTML・請求書・業務レポートテンプレートからの高画質 A4 PDF 生成
4. **テキスト・メタデータ・フォーム（`pdf.js` / `pdf-lib`）**
   - PDF 内キーワード検索（ハイライト表示）＆全文テキスト抽出
   - メタデータ編集・完全サニタイズ（Title / Author / Creator / Producer 一括消去）
   - フォーム入力欄（AcroForm）の検出・編集・自動入力・フラット化（`form.flatten()`）

## 開発・ビルド

```bash
npm install
npm run dev
npm run build
```
