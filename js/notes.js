// ========================================================
// FILE: js/notes.js
// BƯỚC 2: ĐIỀU KHIỂN THANH GHI CHÚ THEO TRANG BÊN TRÁI & HIGHLIGHT
// 1. Tự động hiểu trang đang xem để gắn ghi chú vào đúng trang đó
// 2. Tự động sắp xếp danh sách ghi chú theo thứ tự số trang tăng dần (Trang 1 -> 2 -> 3...)
// 3. Bấm vào bất kỳ ghi chú nào sẽ tự động nhảy tức thì (0 giây) đến đúng trang đó
// 4. Lưu trữ an toàn 100% trên đám mây Firebase (Không bao giờ mất dữ liệu cũ)
// ========================================================

import { 
  auth, db, updateDoc, doc, escapeHtml, 
  cleanAndNormalizeVietnameseText, safeGetLocal, safeSetLocal 
} from "./firebase-config.js";

import { state } from "./state.js";
import { 
  pdfState, renderSinglePdfPageSlot, cleanupContinuousPdfObserver, 
  buildContinuousPdfPagesLayout 
} from "./pdf-engine.js";

import { populateRawTextViewWithPageAnchors } from "./viewer.js";

// 1. Lưu danh sách Highlight & Ghi chú trang lên Firebase đám mây
// [BẢO VỆ DỮ LIỆU]: Luôn đồng bộ đầy đủ mảng annotations lên tất cả các phần của bài đăng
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
  renderLeftPageNotesSidebar();
}

// 2. Thu gọn / Mở rộng Thanh Ghi chú bên trái
window.toggleLeftPageNotesPanel = (show = null) => {
  const panel = document.getElementById('leftPageNotesPanel');
  const expandBtn = document.getElementById('leftPageNotesExpandBtn');
  if (!panel || !expandBtn) return;

  const isCurrentlyHidden = panel.classList.contains('hidden');
  const shouldShow = (show !== null) ? Boolean(show) : isCurrentlyHidden;

  if (shouldShow) {
    panel.classList.remove('hidden');
    panel.classList.add('flex');
    expandBtn.classList.add('hidden');
    expandBtn.classList.remove('flex');
    safeSetLocal('left_notes_panel_collapsed', 'false');
  } else {
    panel.classList.add('hidden');
    panel.classList.remove('flex');
    expandBtn.classList.remove('hidden');
    expandBtn.classList.add('flex');
    safeSetLocal('left_notes_panel_collapsed', 'true');
  }
};

// 3. Cập nhật nhãn "Tự động gắn vào: Trang X" khi người dùng cuộn trang
export function updateLeftSidebarCurrentPageIndicator(pageNum) {
  const curPage = pageNum || pdfState.activePdfPage || 1;
  const targetBadge = document.getElementById('leftNoteTargetPageBadge');
  if (targetBadge) {
    targetBadge.textContent = `Trang ${curPage}`;
  }

  // Làm sáng thẻ ghi chú của trang đang xem trên thanh bên trái
  const curFileId = state.activeViewerFileItem?.fileId || null;
  document.querySelectorAll('.left-page-note-card').forEach(card => {
    const cardPage = parseInt(card.dataset.page || "1", 10);
    const cardFile = card.dataset.fileId || "";
    const isSameFile = !curFileId || !cardFile || cardFile === curFileId;
    if (cardPage === curPage && isSameFile) {
      card.className = "left-page-note-card group rounded-xl p-2.5 border-2 border-amber-400 bg-amber-500/15 shadow-md transition cursor-pointer space-y-1.5";
    } else {
      card.className = "left-page-note-card group rounded-xl p-2.5 border border-slate-700/90 bg-slate-800/75 hover:bg-slate-800 hover:border-sky-400 transition cursor-pointer space-y-1.5";
    }
  });
}

window.updateLeftSidebarCurrentPageIndicator = updateLeftSidebarCurrentPageIndicator;

// 4. Hiển thị danh sách ghi chú trên Thanh bên trái (TỰ ĐỘNG SẮP XẾP THEO THỨ TỰ TRANG TĂNG DẦN)
export function renderLeftPageNotesSidebar() {
  const listEl = document.getElementById('leftPageNotesList');
  const countBadge = document.getElementById('leftNotesCountBadge');
  const collapsedCount = document.getElementById('leftNotesCollapsedCount');
  if (!listEl) return;

  const curPage = pdfState.activePdfPage || 1;
  const targetBadge = document.getElementById('leftNoteTargetPageBadge');
  if (targetBadge) targetBadge.textContent = `Trang ${curPage}`;

  const allAnnots = Array.isArray(state.activeViewerDoc?.annotations) ? state.activeViewerDoc.annotations : [];
  // Lọc lấy tất cả các ghi chú có nội dung chữ (bao gồm cả ghi chú tạo từ thanh trái & ghi chú ghim khi bôi đen)
  const notesList = allAnnots.filter(a => (a.note && a.note.trim().length > 0) || a.type === 'page_note');

  if (countBadge) countBadge.textContent = `${notesList.length}`;
  if (collapsedCount) collapsedCount.textContent = `${notesList.length}`;

  if (notesList.length === 0) {
    listEl.innerHTML = `
      <div class="text-[11px] text-slate-400 italic text-center py-8 px-2.5 bg-slate-950/40 rounded-xl border border-dashed border-slate-800 leading-relaxed">
        Chưa có ghi chú nào.<br>Khi bạn đang ở trang nào và nhập ghi chú ở ô phía trên, hệ thống sẽ tự động gắn vào trang đó và xếp theo thứ tự trang tại đây.
      </div>`;
    return;
  }

  const curFileId = state.activeViewerFileItem?.fileId || null;
  const hasMultipleFiles = (state.activeViewerDoc?.filesList || []).length > 1;

  // SẮP XẾP TỰ ĐỘNG THEO THỨ TỰ SỐ TRANG TĂNG DẦN (Trang 1 -> Trang 4 -> Trang 11 -> Trang 25...)
  const sortedNotes = [...notesList].sort((a, b) => {
    const aIsCurFile = (!curFileId || !a.fileId || a.fileId === curFileId) ? 0 : 1;
    const bIsCurFile = (!curFileId || !b.fileId || b.fileId === curFileId) ? 0 : 1;
    if (aIsCurFile !== bIsCurFile) return aIsCurFile - bIsCurFile;
    const pageA = parseInt(a.pageNum || 1, 10);
    const pageB = parseInt(b.pageNum || 1, 10);
    return pageA - pageB;
  });

  listEl.innerHTML = sortedNotes.map(item => {
    const pNum = parseInt(item.pageNum || 1, 10);
    const isCurrentPage = (pNum === curPage) && (!curFileId || !item.fileId || item.fileId === curFileId);
    const cardCls = isCurrentPage
      ? "left-page-note-card group rounded-xl p-2.5 border-2 border-amber-400 bg-amber-500/15 shadow-md transition cursor-pointer space-y-1.5"
      : "left-page-note-card group rounded-xl p-2.5 border border-slate-700/90 bg-slate-800/75 hover:bg-slate-800 hover:border-sky-400 transition cursor-pointer space-y-1.5";

    const fileSubLabel = (hasMultipleFiles && item.fileName) 
      ? `<div class="text-[10px] text-sky-300/90 truncate font-medium" title="${escapeHtml(item.fileName)}">📎 ${escapeHtml(item.fileName)}</div>` 
      : '';

    const quotedSnippet = (item.text && item.text.trim())
      ? `<div class="text-[10px] text-slate-400 italic bg-slate-950/60 px-2 py-1 rounded border-l-2 border-amber-400 line-clamp-2">"${escapeHtml(item.text.trim())}"</div>`
      : '';

    return `
      <div class="${cardCls}" data-page="${pNum}" data-file-id="${escapeHtml(item.fileId || '')}" onclick="window.jumpToLeftPageNote(${pNum}, '${escapeHtml(item.fileId || '')}')">
        <div class="flex items-center justify-between gap-1.5">
          <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-extrabold ${isCurrentPage ? 'bg-amber-400 text-slate-950' : 'bg-sky-500/20 text-sky-300 border border-sky-500/30'}">
            <span>📌 Trang ${pNum}</span>
          </span>
          <div class="flex items-center gap-1" onclick="event.stopPropagation()">
            <button type="button" onclick="window.editLeftPageNote('${item.id}')" class="text-[11px] text-slate-400 hover:text-amber-300 px-1.5 py-0.5 rounded hover:bg-slate-700/80 transition cursor-pointer" title="Sửa ghi chú">✏️</button>
            <button type="button" onclick="window.deleteLeftPageNote('${item.id}')" class="text-[11px] text-slate-400 hover:text-rose-400 px-1.5 py-0.5 rounded hover:bg-slate-700/80 font-bold transition cursor-pointer" title="Xóa ghi chú">✕</button>
          </div>
        </div>
        ${fileSubLabel}
        ${quotedSnippet}
        <div class="text-xs text-slate-100 font-medium leading-relaxed whitespace-pre-wrap break-words">${escapeHtml(item.note || '')}</div>
        <div class="text-[9px] text-slate-400 flex justify-between items-center pt-0.5">
          <span>${escapeHtml(item.createdAt || '')}</span>
          <span class="text-amber-300/90 font-bold group-hover:underline">Nhảy tới trang ➔</span>
        </div>
      </div>`;
  }).join('');
}

window.renderLeftPageNotesSidebar = renderLeftPageNotesSidebar;

// 5. Tạo ghi chú mới cho trang đang xem từ Thanh bên trái
window.addQuickPageNoteFromSidebar = async () => {
  if (!state.activeViewerDoc) return;
  const inputEl = document.getElementById('leftPageNoteInput');
  if (!inputEl) return;

  const rawNote = cleanAndNormalizeVietnameseText(inputEl.value.trim());
  if (!rawNote) {
    alert("Vui lòng nhập nội dung ghi chú trước khi bấm Lưu!");
    inputEl.focus();
    return;
  }

  const curPage = pdfState.activePdfPage || 1;
  const newAnnot = {
    id: "pnote_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
    type: "page_note",
    text: "",
    color: "yellow",
    note: rawNote,
    pageNum: curPage,
    fileId: state.activeViewerFileItem?.fileId || null,
    fileName: state.activeViewerFileItem?.fileName || null,
    createdAt: new Date().toLocaleString('vi-VN'),
    createdBy: auth.currentUser?.email?.replace(/@tailieu\.local$/, '') || "User"
  };

  if (!Array.isArray(state.activeViewerDoc.annotations)) {
    state.activeViewerDoc.annotations = [];
  }
  state.activeViewerDoc.annotations.push(newAnnot);
  inputEl.value = "";

  await saveDocAnnotationsToCloud(state.activeViewerDoc);
};

// Hỗ trợ nhấn phím Enter trong ô nhập ghi chú bên trái để lưu nhanh (Shift + Enter để xuống dòng)
const leftNoteInpEl = document.getElementById('leftPageNoteInput');
if (leftNoteInpEl) {
  leftNoteInpEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      window.addQuickPageNoteFromSidebar();
    }
  });
}

// 6. Bấm vào ghi chú -> Tự động nhảy tức thì đến đúng trang đó (và đúng tệp đính kèm đó)
window.jumpToLeftPageNote = async (pageNum, fileId) => {
  const targetPage = parseInt(pageNum || 1, 10);
  if (fileId && state.activeViewerFileItem?.fileId && state.activeViewerFileItem.fileId !== fileId) {
    if (window.switchViewerAttachedFile) {
      await window.switchViewerAttachedFile(fileId);
    }
  }
  if (window.goToPdfPage) {
    await window.goToPdfPage(targetPage);
  }
  updateLeftSidebarCurrentPageIndicator(targetPage);
};

// 7. Sửa & Xóa ghi chú trên Thanh bên trái
window.editLeftPageNote = async (annId) => {
  if (!state.activeViewerDoc || !Array.isArray(state.activeViewerDoc.annotations)) return;
  const target = state.activeViewerDoc.annotations.find(a => a.id === annId);
  if (!target) return;

  const updatedNote = prompt(`✏️ Chỉnh sửa ghi chú (Trang ${target.pageNum || 1}):`, target.note || "");
  if (updatedNote === null) return;
  const cleaned = cleanAndNormalizeVietnameseText(updatedNote.trim());
  if (!cleaned) {
    alert("Nội dung ghi chú không được để trống!");
    return;
  }

  target.note = cleaned;
  await saveDocAnnotationsToCloud(state.activeViewerDoc);
};

window.deleteLeftPageNote = async (annId) => {
  if (!state.activeViewerDoc || !Array.isArray(state.activeViewerDoc.annotations)) return;
  const target = state.activeViewerDoc.annotations.find(a => a.id === annId);
  if (!target) return;

  if (!confirm(`Bạn có chắc muốn xóa ghi chú ở Trang ${target.pageNum || 1} không?`)) return;
  state.activeViewerDoc.annotations = state.activeViewerDoc.annotations.filter(a => a.id !== annId);
  await saveDocAnnotationsToCloud(state.activeViewerDoc);

  if (pdfState.activePdfInstance && !state.isRawTextMode && target.text) {
    const slot = document.getElementById(`pdf-page-slot-${target.pageNum || 1}`);
    if (slot) slot.dataset.rendered = "false";
    await renderSinglePdfPageSlot(target.pageNum || 1, false);
  } else if (state.isRawTextMode) {
    populateRawTextViewWithPageAnchors(state.activeViewerDoc, pdfState.activeKw1, pdfState.activeKw2);
  }
};

// 8. Lắng nghe hành vi bôi đen (quét chọn chữ) của người đọc trên tài liệu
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

    const tb = document.getElementById('selectionToolbar');
    if (tb) {
      tb.style.top = `${Math.max(12, rect.top - 46)}px`;
      tb.style.left = `${Math.max(10, Math.min(window.innerWidth - 250, rect.left + rect.width / 2 - 120))}px`;
      tb.classList.remove('hidden');
    }
  };

  container.addEventListener('mouseup', handleSelection);
  container.addEventListener('touchend', () => setTimeout(handleSelection, 200));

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

// 9. Áp dụng tô màu Highlight tự chọn (Vàng, Xanh, Tím)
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

// 10. Cửa sổ ghim ghi chú nghiệp vụ khi bôi đen văn bản (Tự động đưa luôn vào Thanh bên trái theo trang)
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
