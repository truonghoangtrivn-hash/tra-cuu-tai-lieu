// ========================================================
// FILE: js/notes.js
// BƯỚC TIẾP THEO: TINH GỌN BỘ CÔNG CỤ HIGHLIGHT & GHIM GHI CHÚ
// Đã lược bỏ hoàn toàn cửa sổ Sổ tay Note
// Giữ nguyên tính năng bôi đen tô màu 3 màu & ghim ghi chú trực tiếp
// ========================================================

import { 
  auth, db, updateDoc, doc, cleanAndNormalizeVietnameseText 
} from "./firebase-config.js";

import { state } from "./state.js";
import { 
  pdfState, renderSinglePdfPageSlot 
} from "./pdf-engine.js";

import { populateRawTextViewWithPageAnchors } from "./viewer.js";

// 1. Lưu danh sách Highlight & Ghi chú lên Firebase đám mây
export async function saveDocAnnotationsToCloud(docItem) {
  if (!docItem) return;
  const annots = docItem.annotations || [];
  for (const docId of (docItem.allDocIds || [docItem.id])) {
    try {
      await updateDoc(doc(db, "tai_lieu_trien_khai", docId), { annotations: annots });
    } catch (e) {
      console.error("Lỗi khi lưu ghi chú lên đám mây:", e);
    }
  }
}

// 2. Lắng nghe hành vi bôi đen (quét chọn chữ) của người đọc
export function setupTextSelectionListener() {
  const container = document.getElementById('viewerScrollContainer');
  if (!container) return;

  const handleSelection = () => {
    if (pdfState.isDrawingMode) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;

    const selectedText = sel.toString().trim();
    if (!selectedText || selectedText.length < 2) return;

    const range = sel.getRangeAt(0);
    let pageNum = pdfState.activePdfPage || 1;
    let node = range.commonAncestorContainer;
    if (node.nodeType === Node.TEXT_NODE) node = node.parentElement;

    // Xác định số trang tương ứng
    const slot = node.closest('.pdf-page-slot');
    if (slot && slot.dataset.pageNum) {
      pageNum = parseInt(slot.dataset.pageNum, 10);
    } else {
      const rawDiv = node.closest('[id^="raw-page-"]');
      if (rawDiv) {
        const m = rawDiv.id.match(/raw-page-(\d+)/);
        if (m) pageNum = parseInt(m[1], 10);
      }
    }

    const rect = range.getBoundingClientRect();
    if (!rect || rect.width === 0) return;

    state.selectedAnnotationState = {
      text: selectedText,
      pageNum,
      fileId: state.activeViewerFileItem?.fileId || null,
      fileName: state.activeViewerFileItem?.fileName || null
    };

    // Hiển thị thanh công cụ mini nổi ngay phía trên đoạn chọn
    const tb = document.getElementById('selectionToolbar');
    if (tb) {
      tb.style.top = `${Math.max(12, rect.top - 46)}px`;
      tb.style.left = `${Math.max(10, Math.min(window.innerWidth - 250, rect.left + rect.width / 2 - 120))}px`;
      tb.classList.remove('hidden');
    }
  };

  container.addEventListener('mouseup', handleSelection);
  container.addEventListener('touchend', () => setTimeout(handleSelection, 200));

  // Tự động đóng thanh công cụ khi nhấp ra ngoài
  document.addEventListener('mousedown', (e) => {
    const tb = document.getElementById('selectionToolbar');
    if (tb && !tb.classList.contains('hidden') && !tb.contains(e.target)) {
      const addModal = document.getElementById('addNoteQuickModal');
      if (addModal && !addModal.classList.contains('hidden')) return;
      window.closeSelectionToolbar();
    }
  });
}

window.closeSelectionToolbar = () => {
  const tb = document.getElementById('selectionToolbar');
  if (tb) tb.classList.add('hidden');
};

// 3. Áp dụng tô màu Highlight tự chọn (Vàng, Xanh, Tím)
window.applySelectedHighlight = async (color = 'yellow') => {
  if (!state.selectedAnnotationState || !state.activeViewerDoc) return;
  const newAnnot = {
    id: "ann_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
    text: state.selectedAnnotationState.text,
    color,
    note: "",
    pageNum: state.selectedAnnotationState.pageNum,
    fileId: state.selectedAnnotationState.fileId,
    fileName: state.selectedAnnotationState.fileName,
    createdAt: new Date().toLocaleString('vi-VN'),
    createdBy: auth.currentUser?.email?.replace(/@tailieu\.local$/, '') || "User"
  };

  if (!Array.isArray(state.activeViewerDoc.annotations)) state.activeViewerDoc.annotations = [];
  state.activeViewerDoc.annotations.push(newAnnot);

  await saveDocAnnotationsToCloud(state.activeViewerDoc);

  if (pdfState.activePdfInstance && !state.isRawTextMode) {
    const slot = document.getElementById(`pdf-page-slot-${state.selectedAnnotationState.pageNum}`);
    if (slot) slot.dataset.rendered = "false";
    await renderSinglePdfPageSlot(state.selectedAnnotationState.pageNum, false);
  } else {
    populateRawTextViewWithPageAnchors(state.activeViewerDoc, pdfState.activeKw1, pdfState.activeKw2);
  }

  window.closeSelectionToolbar();
  window.getSelection()?.removeAllRanges();
};

// 4. Cửa sổ ghim ghi chú nghiệp vụ vào đoạn văn bản đã chọn
window.openAddNoteModalFromSelection = () => {
  if (!state.selectedAnnotationState) return;
  const modal = document.getElementById('addNoteQuickModal');
  const previewEl = document.getElementById('addNoteSelectedTextPreview');
  const inputEl = document.getElementById('addNoteInputContent');
  if (previewEl) previewEl.textContent = state.selectedAnnotationState.text;
  if (inputEl) inputEl.value = "";
  if (modal) {
    modal.classList.remove('hidden'); 
    modal.classList.add('flex');
  }
  window.closeSelectionToolbar();
  setTimeout(() => inputEl?.focus(), 100);
};

window.closeAddNoteModal = () => {
  const modal = document.getElementById('addNoteQuickModal');
  if (modal) {
    modal.classList.add('hidden'); 
    modal.classList.remove('flex');
  }
};

window.saveAnnotationNoteSubmit = async () => {
  if (!state.selectedAnnotationState || !state.activeViewerDoc) return;
  const inputEl = document.getElementById('addNoteInputContent');
  const noteContent = cleanAndNormalizeVietnameseText(inputEl?.value.trim() || "");
  const checkedColor = document.querySelector('input[name="noteColorPick"]:checked')?.value || 'yellow';

  const newAnnot = {
    id: "ann_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
    text: state.selectedAnnotationState.text,
    color: checkedColor,
    note: noteContent,
    pageNum: state.selectedAnnotationState.pageNum,
    fileId: state.selectedAnnotationState.fileId,
    fileName: state.selectedAnnotationState.fileName,
    createdAt: new Date().toLocaleString('vi-VN'),
    createdBy: auth.currentUser?.email?.replace(/@tailieu\.local$/, '') || "User"
  };

  if (!Array.isArray(state.activeViewerDoc.annotations)) state.activeViewerDoc.annotations = [];
  state.activeViewerDoc.annotations.push(newAnnot);

  await saveDocAnnotationsToCloud(state.activeViewerDoc);

  if (pdfState.activePdfInstance && !state.isRawTextMode) {
    const slot = document.getElementById(`pdf-page-slot-${state.selectedAnnotationState.pageNum}`);
    if (slot) slot.dataset.rendered = "false";
    await renderSinglePdfPageSlot(state.selectedAnnotationState.pageNum, false);
  } else {
    populateRawTextViewWithPageAnchors(state.activeViewerDoc, pdfState.activeKw1, pdfState.activeKw2);
  }

  window.closeAddNoteModal();
  window.getSelection()?.removeAllRanges();
};
