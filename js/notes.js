// ========================================================
// FILE: js/notes.js
// NÂNG CẤP ĐA ĐỊNH DẠNG: GHI NHỚ VỊ TRÍ CUỘN CHÍNH XÁC CHO TẤT CẢ ĐỊNH DẠNG
// (PDF, POWERPOINT THEO TỪNG SLIDE, WORD, EXCEL, ẢNH, TEXT)
// + TỰ ĐỘNG CẬP NHẬT CHỈ MỤC TÌM KIẾM TỨC THÌ KHI THÊM/SỬA/XÓA GHI CHÚ
// ========================================================

import { 
  auth, db, updateDoc, doc, escapeHtml, 
  cleanAndNormalizeVietnameseText, safeGetLocal, safeSetLocal 
} from "./firebase-config.js";

import { state } from "./state.js";
import { pdfState } from "./pdf-engine.js";

let lastSyncedDocAndFileKey = "";
let lastSyncedPageNum = -1;

// 1. Lấy thông tin định danh duy nhất của Tệp & Tài liệu đang mở
function getCurrentActiveDocAndFileIdentity() {
  const curDoc = state.activeViewerDoc || pdfState.activeViewerDoc;
  const curFile = state.activeViewerFileItem || pdfState.activeViewerFileItem || (curDoc?.filesList?.[0] || null);
  const docId = curDoc?.id || "";
  const docGroupId = curDoc?.docGroupId || docId;
  const fileId = curFile?.fileId || "file_legacy";
  const fileName = (curFile?.fileName || curDoc?.fileName || curDoc?.title || "").trim();
  const fileType = (curFile?.fileType || curDoc?.fileType || "PDF").toUpperCase();
  return { curDoc, curFile, docId, docGroupId, fileId, fileName, fileType };
}

function getActiveUnitLabel(fileType) {
  return (fileType === "PPTX" || fileType === "PPT") ? "Slide" : "Trang";
}

function findActiveNoteContainerSlot(pageNum) {
  const otherW = document.getElementById('otherOriginalWrapper');
  if (otherW && !otherW.classList.contains('hidden')) {
    return otherW.querySelector(`[data-page-num="${pageNum}"].pdf-page-slot`)
      || otherW.querySelector(`#pdf-page-slot-${pageNum}`)
      || otherW;
  }
  const pdfW = document.getElementById('pdfCanvasWrapper');
  if (pdfW && !pdfW.classList.contains('hidden')) {
    return pdfW.querySelector(`#pdf-page-slot-${pageNum}`) || document.getElementById(`pdf-page-slot-${pageNum}`);
  }
  const rawW = document.getElementById('rawTextWrapper');
  if (rawW && !rawW.classList.contains('hidden')) return rawW;
  return document.getElementById(`pdf-page-slot-${pageNum}`);
}

// 2. Kiểm tra một ghi chú có thuộc về đúng Tài liệu & Tệp đang mở hay không
function isAnnotationBelongingToCurrentFile(ann, identity) {
  if (!ann || !identity.curDoc) return false;

  if (ann.docId && identity.docId && ann.docId !== identity.docId && ann.docId !== identity.docGroupId) {
    return false;
  }
  if (ann.docGroupId && identity.docGroupId && ann.docGroupId !== identity.docGroupId) {
    return false;
  }

  if (ann.fileName && identity.fileName && ann.fileName.trim() !== identity.fileName) {
    return false;
  }

  const hasMultipleFiles = (identity.curDoc.filesList || []).length > 1;
  if (hasMultipleFiles && ann.fileId && identity.fileId && ann.fileId !== identity.fileId) {
    return false;
  }

  return true;
}

// 3. Lưu danh sách Ghi chú trang lên Firebase đám mây & cập nhật tức thì bộ tìm kiếm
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
  if (window.refreshDocSearchIndex) {
    window.refreshDocSearchIndex(docItem);
  }
}

// 4. Thu gọn / Mở rộng Thanh Ghi chú bên trái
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

// 5. Cập nhật nhãn "Tự động gắn vào: Trang X / Slide X" khi chuyển trang hoặc cuộn
export function updateLeftSidebarCurrentPageIndicator(pageNum) {
  const curPage = parseInt(pageNum || pdfState.activePdfPage || 1, 10);
  lastSyncedPageNum = curPage;

  const identity = getCurrentActiveDocAndFileIdentity();
  const unitLabel = getActiveUnitLabel(identity.fileType);

  const targetBadge = document.getElementById('leftNoteTargetPageBadge');
  if (targetBadge) {
    targetBadge.textContent = `${unitLabel} ${curPage}`;
  }

  document.querySelectorAll('.left-page-note-card').forEach(card => {
    const cardPage = parseInt(card.dataset.page || "1", 10);
    if (cardPage === curPage) {
      card.className = "left-page-note-card group rounded-xl p-2.5 border-2 border-amber-400 bg-amber-500/15 shadow-md transition cursor-pointer space-y-1.5";
    } else {
      card.className = "left-page-note-card group rounded-xl p-2.5 border border-slate-700/90 bg-slate-800/75 hover:bg-slate-800 hover:border-sky-400 transition cursor-pointer space-y-1.5";
    }
  });
}

window.updateLeftSidebarCurrentPageIndicator = updateLeftSidebarCurrentPageIndicator;

// 6. Hiển thị danh sách ghi chú (Sắp xếp theo thứ tự trang / vị trí tăng dần)
export function renderLeftPageNotesSidebar() {
  const listEl = document.getElementById('leftPageNotesList');
  const countBadge = document.getElementById('leftNotesCountBadge');
  const collapsedCount = document.getElementById('leftNotesCollapsedCount');
  if (!listEl) return;

  const identity = getCurrentActiveDocAndFileIdentity();
  const unitLabel = getActiveUnitLabel(identity.fileType);
  const curPage = parseInt(pdfState.activePdfPage || 1, 10);

  const targetBadge = document.getElementById('leftNoteTargetPageBadge');
  if (targetBadge) targetBadge.textContent = `${unitLabel} ${curPage}`;

  lastSyncedDocAndFileKey = `${identity.docId}__${identity.fileId}__${identity.fileName}`;
  lastSyncedPageNum = curPage;

  const allAnnots = Array.isArray(identity.curDoc?.annotations) ? identity.curDoc.annotations : [];

  const notesList = allAnnots.filter(a => {
    const hasNoteText = (a.note && a.note.trim().length > 0) || a.type === 'page_note';
    if (!hasNoteText) return false;
    return isAnnotationBelongingToCurrentFile(a, identity);
  });

  if (countBadge) countBadge.textContent = `${notesList.length}`;
  if (collapsedCount) collapsedCount.textContent = `${notesList.length}`;

  if (notesList.length === 0) {
    const fileTitleHint = identity.fileName ? `<strong class="text-slate-300">${escapeHtml(identity.fileName)}</strong>` : "tài liệu này";
    listEl.innerHTML = `
      <div class="text-[11px] text-slate-400 italic text-center py-8 px-2.5 bg-slate-950/40 rounded-xl border border-dashed border-slate-800 leading-relaxed">
        Chưa có ghi chú nào cho ${fileTitleHint}.<br><br>Khi bạn tạo ghi chú ở ô phía trên, ghi chú sẽ lưu vị trí chính xác của đoạn văn bạn đang xem.
      </div>`;
    return;
  }

  const sortedNotes = [...notesList].sort((a, b) => {
    const pageA = parseInt(a.pageNum || 1, 10);
    const pageB = parseInt(b.pageNum || 1, 10);
    if (pageA !== pageB) return pageA - pageB;
    return (a.scrollRatioInPage || 0) - (b.scrollRatioInPage || 0);
  });

  listEl.innerHTML = sortedNotes.map(item => {
    const pNum = parseInt(item.pageNum || 1, 10);
    const isCurrentPage = (pNum === curPage);
    const cardCls = isCurrentPage
      ? "left-page-note-card group rounded-xl p-2.5 border-2 border-amber-400 bg-amber-500/15 shadow-md transition cursor-pointer space-y-1.5"
      : "left-page-note-card group rounded-xl p-2.5 border border-slate-700/90 bg-slate-800/75 hover:bg-slate-800 hover:border-sky-400 transition cursor-pointer space-y-1.5";

    const ratio = item.scrollRatioInPage !== undefined ? item.scrollRatioInPage : 0.35;

    return `
      <div class="${cardCls}" data-page="${pNum}" data-file-id="${escapeHtml(item.fileId || '')}" onclick="window.jumpToLeftPageNote(${pNum}, '${escapeHtml(item.fileId || '')}', ${ratio})">
        <div class="flex items-center justify-between gap-1.5">
          <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-extrabold ${isCurrentPage ? 'bg-amber-400 text-slate-950' : 'bg-sky-500/20 text-sky-300 border border-sky-500/30'}">
            <span>📌 ${unitLabel} ${pNum}</span>
          </span>
          <div class="flex items-center gap-1" onclick="event.stopPropagation()">
            <button type="button" onclick="window.editLeftPageNote('${item.id}')" class="text-[11px] text-slate-400 hover:text-amber-300 px-1.5 py-0.5 rounded hover:bg-slate-700/80 transition cursor-pointer" title="Sửa ghi chú">✏️</button>
            <button type="button" onclick="window.deleteLeftPageNote('${item.id}')" class="text-[11px] text-slate-400 hover:text-rose-400 px-1.5 py-0.5 rounded hover:bg-slate-700/80 font-bold transition cursor-pointer" title="Xóa ghi chú">✕</button>
          </div>
        </div>
        <div class="text-xs text-slate-100 font-medium leading-relaxed whitespace-pre-wrap break-words">${escapeHtml(item.note || '')}</div>
        <div class="text-[9px] text-slate-400 flex justify-between items-center pt-0.5">
          <span>${escapeHtml(item.createdAt || '')}</span>
          <span class="text-amber-300/90 font-bold group-hover:underline">Nhảy đúng vị trí ➔</span>
        </div>
      </div>`;
  }).join('');
}

window.renderLeftPageNotesSidebar = renderLeftPageNotesSidebar;

// 7. Tạo ghi chú mới: ĐO CHÍNH XÁC VỊ TRÍ CHIỀU DỌC (% ĐỘ CAO) TRÊN MỌI ĐỊNH DẠNG
window.addQuickPageNoteFromSidebar = async () => {
  const identity = getCurrentActiveDocAndFileIdentity();
  if (!identity.curDoc) return;

  const inputEl = document.getElementById('leftPageNoteInput');
  if (!inputEl) return;

  const rawNote = cleanAndNormalizeVietnameseText(inputEl.value.trim());
  if (!rawNote) {
    alert("Vui lòng nhập nội dung ghi chú trước khi bấm Lưu!");
    inputEl.focus();
    return;
  }

  const curPage = parseInt(pdfState.activePdfPage || 1, 10);
  const container = document.getElementById('viewerScrollContainer');
  const slotEl = findActiveNoteContainerSlot(curPage);

  let scrollRatioInPage = 0.35;
  if (slotEl && container) {
    const cRect = container.getBoundingClientRect();
    const sRect = slotEl.getBoundingClientRect();
    const viewCenterClientY = cRect.top + (cRect.height / 2);
    const relativeY = viewCenterClientY - sRect.top;
    scrollRatioInPage = Math.max(0, Math.min(1, relativeY / Math.max(1, sRect.height)));
  }

  const newAnnot = {
    id: "pnote_" + Date.now() + "_" + Math.random().toString(36).substring(2, 6),
    type: "page_note",
    docId: identity.docId,
    docGroupId: identity.docGroupId,
    text: "",
    color: "yellow",
    note: rawNote,
    pageNum: curPage,
    scrollRatioInPage: Number(scrollRatioInPage.toFixed(4)),
    fileId: identity.fileId,
    fileName: identity.fileName,
    createdAt: new Date().toLocaleString('vi-VN'),
    createdBy: auth.currentUser?.email?.replace(/@tailieu\.local$/, '') || "User"
  };

  if (!Array.isArray(identity.curDoc.annotations)) {
    identity.curDoc.annotations = [];
  }
  identity.curDoc.annotations.push(newAnnot);
  inputEl.value = "";

  await saveDocAnnotationsToCloud(identity.curDoc);
};

const leftNoteInpEl = document.getElementById('leftPageNoteInput');
if (leftNoteInpEl) {
  leftNoteInpEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      window.addQuickPageNoteFromSidebar();
    }
  });
}

// 8. BẤM VÀO GHI CHÚ -> NHẢY TỨC THÌ ĐẾN ĐÚNG DÒNG/SLIDE/ĐOẠN VĂN ĐÃ LƯU
window.jumpToLeftPageNote = async (pageNum, fileId, scrollRatio = 0.35) => {
  const targetPage = parseInt(pageNum || 1, 10);
  if (fileId && state.activeViewerFileItem?.fileId && state.activeViewerFileItem.fileId !== fileId) {
    if (window.switchViewerAttachedFile) {
      await window.switchViewerAttachedFile(fileId);
    }
  }

  if (window.goToPdfPageWithOffset) {
    await window.goToPdfPageWithOffset(targetPage, scrollRatio);
  } else if (window.goToPdfPage) {
    await window.goToPdfPage(targetPage);
  }

  updateLeftSidebarCurrentPageIndicator(targetPage);
};

// 9. Sửa & Xóa ghi chú trên Thanh bên trái
window.editLeftPageNote = async (annId) => {
  const identity = getCurrentActiveDocAndFileIdentity();
  if (!identity.curDoc || !Array.isArray(identity.curDoc.annotations)) return;
  const target = identity.curDoc.annotations.find(a => a.id === annId);
  if (!target) return;

  const unitLabel = getActiveUnitLabel(identity.fileType);
  const updatedNote = prompt(`✏️ Chỉnh sửa ghi chú (${unitLabel} ${target.pageNum || 1}):`, target.note || "");
  if (updatedNote === null) return;
  const cleaned = cleanAndNormalizeVietnameseText(updatedNote.trim());
  if (!cleaned) {
    alert("Nội dung ghi chú không được để trống!");
    return;
  }

  target.note = cleaned;
  await saveDocAnnotationsToCloud(identity.curDoc);
};

window.deleteLeftPageNote = async (annId) => {
  const identity = getCurrentActiveDocAndFileIdentity();
  if (!identity.curDoc || !Array.isArray(identity.curDoc.annotations)) return;
  const target = identity.curDoc.annotations.find(a => a.id === annId);
  if (!target) return;

  const unitLabel = getActiveUnitLabel(identity.fileType);
  if (!confirm(`Bạn có chắc muốn xóa ghi chú ở ${unitLabel} ${target.pageNum || 1} không?`)) return;
  identity.curDoc.annotations = identity.curDoc.annotations.filter(a => a.id !== annId);
  await saveDocAnnotationsToCloud(identity.curDoc);
};

// 10. Bộ tự động đồng bộ khi mở tài liệu mới hoặc cuộn trang
function setupAutomaticLeftSidebarSync() {
  setInterval(() => {
    const modal = document.getElementById('originalViewerModal');
    if (!modal || modal.classList.contains('hidden')) return;

    const identity = getCurrentActiveDocAndFileIdentity();
    const currentKey = `${identity.docId}__${identity.fileId}__${identity.fileName}`;
    const currentPage = parseInt(pdfState.activePdfPage || 1, 10);

    if (currentKey !== lastSyncedDocAndFileKey) {
      const inputEl = document.getElementById('leftPageNoteInput');
      if (inputEl) inputEl.value = "";
      renderLeftPageNotesSidebar();
    } else if (currentPage !== lastSyncedPageNum) {
      updateLeftSidebarCurrentPageIndicator(currentPage);
    }
  }, 180);
}

setupAutomaticLeftSidebarSync();

// 11. Giữ hàm rỗng an toàn
export function setupTextSelectionListener() {
  const tb = document.getElementById('selectionToolbar');
  if (tb) tb.classList.add('hidden');
}

window.closeSelectionToolbar = () => {
  const tb = document.getElementById('selectionToolbar');
  if (tb) tb.classList.add('hidden');
};
