// 全機能を即テストできるデモ用3ページPDF（テキスト・表・メタデータ・AcroForm入力欄付き）を生成

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { renderTextToPngBytes } from './textRender.js';

export async function generateSamplePdfBytes() {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // メタデータ設定（サニタイズ機能の検証用）
  pdfDoc.setTitle('PDF Studio Pro Sample Document');
  pdfDoc.setAuthor('Taro Yamada (Sample Author)');
  pdfDoc.setSubject('PDF Editing, Form Filling & Redaction Demo');
  pdfDoc.setKeywords(['PDF', 'Sample', 'AcroForm', 'Demo']);
  pdfDoc.setCreator('PDF Studio Pro Sample Generator');
  pdfDoc.setProducer('pdf-lib Engine');

  // === Page 1: カバー & 編集可能テキスト ===
  const p1 = pdfDoc.addPage([595.28, 841.89]); // A4
  p1.drawRectangle({ x: 0, y: 745, width: 595.28, height: 97, color: rgb(0.11, 0.14, 0.22) });
  p1.drawText('PDF Studio Pro - Interactive Demo Report', {
    x: 42, y: 792, size: 20, font: fontBold, color: rgb(1, 1, 1),
  });
  p1.drawText('Confidential Business Document | Version 2026.1', {
    x: 42, y: 765, size: 11, font, color: rgb(0.75, 0.82, 0.94),
  });

  // 日本語見出し（高精細埋め込み）
  const jpTitle = renderTextToPngBytes({
    text: '第1ページ：テキスト編集・検索・墨消しテスト用ドキュメント',
    fontSize: 16,
    color: '#111827',
    bold: true,
  });
  const jpTitleImg = await pdfDoc.embedPng(jpTitle.bytes);
  p1.drawImage(jpTitleImg, { x: 42, y: 690, width: jpTitle.widthPt, height: jpTitle.heightPt });

  p1.drawText('1. Direct Text Editing & Search Test', {
    x: 42, y: 650, size: 14, font: fontBold, color: rgb(0.85, 0.12, 0.28),
  });
  p1.drawText('Use the "Text Edit" tool to click this sentence and rewrite it directly on the page.', {
    x: 42, y: 625, size: 11, font, color: rgb(0.15, 0.18, 0.24),
  });
  p1.drawText('Client Name: Acme Global Corporation (Tokyo HQ)', {
    x: 42, y: 602, size: 11, font, color: rgb(0.15, 0.18, 0.24),
  });
  p1.drawText('Secret Access Code: SEC-9981-CONFIDENTIAL (Try Redaction tool here!)', {
    x: 42, y: 579, size: 11, font: fontBold, color: rgb(0.75, 0.12, 0.12),
  });
  p1.drawText('Contract Amount: JPY 1,450,000 (Tax Included)', {
    x: 42, y: 556, size: 11, font, color: rgb(0.15, 0.18, 0.24),
  });

  // サマリーボックス
  p1.drawRectangle({
    x: 42, y: 420, width: 510, height: 105,
    color: rgb(0.96, 0.97, 0.99),
    borderColor: rgb(0.82, 0.85, 0.90),
    borderWidth: 1,
  });
  p1.drawText('Executive Summary', {
    x: 56, y: 498, size: 12, font: fontBold, color: rgb(0.11, 0.14, 0.22),
  });
  p1.drawText('This sample PDF includes 3 pages so you can immediately test page reordering,', {
    x: 56, y: 476, size: 10.5, font, color: rgb(0.25, 0.29, 0.36),
  });
  p1.drawText('rotation, duplication, blank page insertion, watermarks, headers/footers,', {
    x: 56, y: 458, size: 10.5, font, color: rgb(0.25, 0.29, 0.36),
  });
  p1.drawText('ZIP image export, text extraction, metadata sanitization, and AcroForm flattening.', {
    x: 56, y: 440, size: 10.5, font, color: rgb(0.25, 0.29, 0.36),
  });

  // === Page 2: AcroForm（入力可能フォーム）テスト ===
  const p2 = pdfDoc.addPage([595.28, 841.89]);
  p2.drawText('Page 2: Interactive PDF Form (AcroForm)', {
    x: 42, y: 785, size: 18, font: fontBold, color: rgb(0.11, 0.14, 0.22),
  });
  p2.drawText('Open the "Info / Form" tab on the right panel to auto-fill or flatten these fields.', {
    x: 42, y: 760, size: 10.5, font, color: rgb(0.35, 0.4, 0.48),
  });

  const form = pdfDoc.getForm();

  p2.drawText('Applicant Full Name:', { x: 42, y: 705, size: 11, font: fontBold, color: rgb(0.15, 0.18, 0.24) });
  const nameField = form.createTextField('applicant_name');
  nameField.setText('Taro Yamada');
  nameField.addToPage(p2, { x: 180, y: 696, width: 320, height: 24 });

  p2.drawText('Department / Team:', { x: 42, y: 660, size: 11, font: fontBold, color: rgb(0.15, 0.18, 0.24) });
  const deptField = form.createTextField('department');
  deptField.setText('Product Engineering');
  deptField.addToPage(p2, { x: 180, y: 651, width: 320, height: 24 });

  p2.drawText('Approval Priority:', { x: 42, y: 615, size: 11, font: fontBold, color: rgb(0.15, 0.18, 0.24) });
  const priorityDropdown = form.createDropdown('priority_level');
  priorityDropdown.addOptions(['Normal', 'High', 'Urgent']);
  priorityDropdown.select('High');
  priorityDropdown.addToPage(p2, { x: 180, y: 606, width: 180, height: 24 });

  p2.drawText('Agree to Security Policy:', { x: 42, y: 570, size: 11, font: fontBold, color: rgb(0.15, 0.18, 0.24) });
  const agreeCheck = form.createCheckBox('agree_policy');
  agreeCheck.check();
  agreeCheck.addToPage(p2, { x: 180, y: 565, width: 18, height: 18 });

  p2.drawText('Additional Notes:', { x: 42, y: 525, size: 11, font: fontBold, color: rgb(0.15, 0.18, 0.24) });
  const notesField = form.createTextField('notes');
  notesField.setText('Ready for final approval and flattening.');
  notesField.addToPage(p2, { x: 180, y: 480, width: 320, height: 60 });

  // === Page 3: 回転・クロップ・ページ並び替えテスト ===
  const p3 = pdfDoc.addPage([595.28, 841.89]);
  p3.drawText('Page 3: Page Operations & Export Check', {
    x: 42, y: 785, size: 18, font: fontBold, color: rgb(0.11, 0.14, 0.22),
  });
  p3.drawText('Try dragging this page thumbnail to Page 1, rotating 90 degrees, or exporting all pages as ZIP.', {
    x: 42, y: 755, size: 10.5, font, color: rgb(0.3, 0.35, 0.42),
  });

  // 装飾的なグラフ風ボックス
  const bars = [
    { label: 'Q1 Sales', h: 120, color: rgb(0.23, 0.51, 0.96) },
    { label: 'Q2 Sales', h: 165, color: rgb(0.06, 0.72, 0.51) },
    { label: 'Q3 Sales', h: 210, color: rgb(0.96, 0.62, 0.04) },
    { label: 'Q4 Sales', h: 260, color: rgb(0.88, 0.11, 0.28) },
  ];
  bars.forEach((b, i) => {
    const bx = 75 + i * 115;
    p3.drawRectangle({ x: bx, y: 400, width: 72, height: b.h, color: b.color });
    p3.drawText(b.label, { x: bx + 8, y: 380, size: 10.5, font: fontBold, color: rgb(0.2, 0.24, 0.3) });
  });

  return await pdfDoc.save();
}
