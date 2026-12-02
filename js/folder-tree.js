// ========================================================
// FILE: js/folder-tree.js
// BƯỚC 4: QUẢN LÝ CÂY THƯ MỤC, KÉO THẢ & CHUYỂN BÀI ĐĂNG
// Hoạt động mượt mà, chuẩn xác trên cả PC và Điện thoại
// ========================================================

import { 
  db, folderConfigDocRef, setDoc, updateDoc, doc, 
  escapeHtml, safeSetLocal, toVietnameseLowerNFC, removeAccents 
} from "./firebase-config.js";

import { state, isAdmin, updateCustomFolders } from "./state.js";
import { buildPhraseMatcher } from "./search-engine.js";

// 1. Tạo huy hiệu định dạng tệp (PDF, Word, Excel, Ảnh, Text)
export function getFileBadgeMini(fileType) {
  const t = (fileType || "TXT").toUpperCase();
  if (t === 'PDF') {
    return `<span class="text-[10px] font-bold text-red-700 bg-red-50 border border-red-200 px-1.5 py-0.2 rounded shrink-0">PDF</span>`;
  }
  if (['DOCX', 'DOC'].includes(t)) {
    return `<span class="text-[10px] font-bold text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.2 rounded shrink-0">WORD</span>`;
  }
  if (['XLSX', 'XLS', 'CSV'].includes(t)) {
    return `<span class="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.2 rounded shrink-0">EXCEL</span>`;
  }
  if (['PNG', 'JPG', 'JPEG', 'WEBP'].includes(t)) {
    return `<span class="text-[10px] font-bold text-purple-700 bg-purple-50 border border-purple-200 px-1.5 py-0.2 rounded shrink-0">ẢNH</span>`;
  }
  return `<span class="text-[10px] font-bold text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.2 rounded shrink-0">TXT</span>`;
}

export function renderPostFilesBadgePills(filesList) {
  if (!Array.isArray(filesList) || filesList.length === 0) {
    return `<span class="text-[10px] font-bold text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.2 rounded shrink-0">TEXT</span>`;
  }
  if (filesList.length === 1) {
    return getFileBadgeMini(filesList[0].fileType);
  }
  return `<span class="text-[10px] font-extrabold text-sky-800 bg-sky-100 border border-sky-200 px-1.5 py-0.2 rounded shrink-0">📎 ${filesList.length} tệp</span>`;
}

// 2. Dựng cây thư mục hiển thị lên giao diện
export function renderFolderTree() {
  const folderTreeContainer = document.getElementById('folderTreeContainer');
  const treeFilterInput = document.getElementById('treeFilterInput');
  if (!folderTreeContainer) return;

  const filterMatcher = treeFilterInput ? buildPhraseMatcher(treeFilterInput.value.trim()) : null;
  const isSearchingActive = state.currentSearchMatchedDocsMap.size > 0;
  const adminMode = isAdmin();
  let html = "";

  state.customFolders.forEach((folderName, fIndex) => {
    // Lọc tài liệu theo từ khóa lọc nhanh cây thư mục
    const docsInFolder = state.allDocuments.filter(d => {
      if ((d.category || "Tài liệu chung") !== folderName) return false;
      if (!filterMatcher) return true;
      const titleTarget = filterMatcher.isAccented ? (d.nfcTitle || toVietnameseLowerNFC(d.title)) : (d.asciiTitle || removeAccents(d.title));
      const filesTarget = (d.filesList || []).map(f => filterMatcher.isAccented ? toVietnameseLowerNFC(f.fileName) : removeAccents(f.fileName)).join(" ");
      const rx = new RegExp(filterMatcher.regex.source, 'iu');
      return rx.test(titleTarget) || rx.test(filesTarget) || titleTarget.includes(filterMatcher.targetPhrase) || filesTarget.includes(filterMatcher.targetPhrase);
    });

    if (filterMatcher && docsInFolder.length === 0) return;

    const matchedDocsInThisFolder = docsInFolder.filter(d => state.currentSearchMatchedDocsMap.has(d.id));
    const hasSearchMatchInFolder = matchedDocsInThisFolder.length > 0;
    const isOpen = state.openFoldersState.has(folderName) || Boolean(filterMatcher) || hasSearchMatchInFolder;
    const isSelected = state.currentSelectedFolder === folderName;

    const folderBorderClass = hasSearchMatchInFolder 
      ? 'border-amber-400 bg-amber-50/25 shadow-sm ring-1 ring-amber-200/70' 
      : (isSelected ? 'border-sky-500 bg-sky-50/30 shadow-sm' : 'border-slate-200 bg-white');

    const dragEventsHtml = adminMode 
      ? `ondragover="window.onFolderDragOver(event, this)" ondragleave="window.onFolderDragLeave(event, this)" ondrop="window.onFolderDropByIdx(event, this, ${fIndex})"` 
      : ``;

    html += `
      <div class="rounded-lg border ${folderBorderClass} overflow-hidden transition" data-folder-idx="${fIndex}" ${dragEventsHtml}>
        <div class="flex items-center justify-between px-3 py-2 cursor-pointer hover:bg-slate-50 transition" onclick="window.clickFolderHeaderByIdx(${fIndex})">
          <div class="flex items-center gap-2 min-w-0 flex-1">
            <span class="text-[10px] text-slate-400 w-3">${isOpen ? '▼' : '▶'}</span>
            <span class="font-bold text-xs sm:text-sm ${hasSearchMatchInFolder ? 'text-amber-900' : (isSelected ? 'text-sky-800' : 'text-slate-800')} truncate">${escapeHtml(folderName)}</span>
          </div>
          <div class="flex items-center gap-1 shrink-0" onclick="event.stopPropagation()">
            ${hasSearchMatchInFolder ? `<span class="text-[10px] font-extrabold bg-amber-200/90 text-amber-950 px-2 py-0.5 rounded-full">${matchedDocsInThisFolder.length} khớp</span>` : ''}
            <span class="text-[11px] font-bold ${docsInFolder.length > 0 ? 'bg-sky-100 text-sky-800' : 'bg-slate-100 text-slate-400'} px-2 py-0.5 rounded-full">${docsInFolder.length}</span>
            ${adminMode ? `
              <button type="button" onclick="window.promptRenameFolderByIdx(${fIndex})" class="text-slate-400 hover:text-sky-700 text-xs px-1.5 py-0.5 rounded hover:bg-slate-100 cursor-pointer">Sửa</button>
              <button type="button" onclick="window.promptDeleteFolderByIdx(${fIndex})" class="text-slate-400 hover:text-red-600 text-xs px-1.5 py-0.5 rounded hover:bg-red-50 cursor-pointer">Xóa</button>
            ` : ''}
          </div>
        </div>
        ${isOpen ? `
          <div class="border-t border-slate-100 bg-slate-50/50 pl-3 sm:pl-4 pr-2 py-1.5 space-y-1">
            ${docsInFolder.length === 0 ? `<div class="text-xs text-slate-400 italic py-1.5 pl-2">Chưa có bài đăng nào trong thư mục này</div>` : docsInFolder.map(d => {
              const isSelectedDoc = state.selectedDocIdInTree === d.id;
              const matchMeta = state.currentSearchMatchedDocsMap.get(d.id);
              let docItemStyle = 'hover:bg-white hover:shadow-sm text-slate-700 border border-transparent';
              
              if (matchMeta) {
                docItemStyle = matchMeta.isFuzzy 
                  ? 'bg-purple-50/90 text-purple-950 font-bold border border-purple-300 shadow-sm' 
                  : 'bg-amber-50/95 text-slate-900 font-bold border border-amber-300 shadow-sm';
              } else if (isSelectedDoc) {
                docItemStyle = 'bg-sky-100/80 text-sky-950 font-semibold border border-sky-300';
              } else if (isSearchingActive) {
                docItemStyle = 'opacity-55 hover:opacity-100 hover:bg-white text-slate-600 border border-transparent';
              }

              const targetOpenPage = matchMeta ? matchMeta.firstPageNum : 1;
              const targetFileId = matchMeta ? matchMeta.firstFileId : null;
              const dragItemHtml = adminMode ? `draggable="true" ondragstart="window.onDocDragStart(event, '${d.id}')"` : ``;

              return `
                <div ${dragItemHtml} onclick="window.clickFileInTree('${d.id}', ${targetOpenPage}, '${targetFileId || ''}')" class="group flex items-center justify-between gap-2 px-2 sm:px-2.5 py-2 sm:py-1.5 rounded-md cursor-pointer text-xs transition ${docItemStyle}">
                  <div class="flex items-center gap-2 min-w-0 flex-1">
                    ${renderPostFilesBadgePills(d.filesList)}
                    <span class="truncate">${escapeHtml(d.title)}</span>
                  </div>
                  <div class="flex items-center gap-1 shrink-0">
                    ${matchMeta ? `<span class="text-[10px] font-extrabold ${matchMeta.isFuzzy ? 'bg-purple-200 text-purple-900' : 'bg-amber-200/90 text-amber-950'} px-1.5 py-0.5 rounded shrink-0">${matchMeta.pageCount} vị trí</span>` : ''}
                    ${adminMode ? `
                      <div class="flex lg:hidden lg:group-hover:flex items-center gap-1" onclick="event.stopPropagation()">
                        <button type="button" onclick="window.openEditPostModal('${d.id}')" class="text-[11px] text-slate-600 hover:text-sky-700 bg-slate-100 hover:bg-sky-50 px-1.5 py-0.5 rounded font-medium cursor-pointer" title="Chỉnh sửa bài đăng">Sửa</button>
                        <button type="button" onclick="window.openMoveModal('${d.id}')" class="text-[11px] text-slate-500 hover:text-sky-700 bg-slate-100 hover:bg-sky-50 px-1.5 py-0.5 rounded font-medium cursor-pointer">Chuyển</button>
                        <button type="button" onclick="window.deleteDocument('${d.id}')" class="text-[11px] text-slate-400 hover:text-red-600 bg-slate-100 hover:bg-red-50 px-1.5 py-0.5 rounded font-bold cursor-pointer">✕</button>
                      </div>
                    ` : ''}
                  </div>
                </div>`;
            }).join('')}
          </div>
        ` : ''}
      </div>`;
  });

  folderTreeContainer.innerHTML = html || `<div class="text-xs text-slate-400 italic text-center py-8">Không tìm thấy bài đăng phù hợp.</div>`;
}

// 3. Tương tác đóng/mở thư mục & Chọn phạm vi tra cứu
window.clickFolderHeaderByIdx = (fIdx) => { 
  const f = state.customFolders[fIdx]; 
  if (!f) return; 
  if (state.openFoldersState.has(f) && state.currentSelectedFolder === f) {
    state.openFoldersState.delete(f); 
  } else {
    state.openFoldersState.add(f); 
  }
  window.selectFolder(f); 
};

window.selectFolder = (folderName) => {
  state.currentSelectedFolder = folderName;
  const btnAll = document.getElementById('btnFolderAll');
  if (btnAll) {
    btnAll.className = folderName === 'ALL' 
      ? 'font-extrabold text-sky-700 underline cursor-pointer py-0.5' 
      : 'font-semibold text-slate-600 hover:text-sky-700 hover:underline cursor-pointer py-0.5';
  }
  const headingEl = document.getElementById('activeFolderHeading');
  if (headingEl) {
    headingEl.textContent = folderName === 'ALL' 
      ? 'Phạm vi tra cứu: Tất cả thư mục • Tự động gợi ý từ khóa & ưu tiên vị trí kết hợp gần nhau' 
      : `Phạm vi tra cứu: Thư mục "${folderName}" • Tự động gợi ý từ khóa & ưu tiên vị trí kết hợp gần nhau`;
  }
  if (window.performSearch) window.performSearch();
};

window.expandAllFolders = (expand) => { 
  if (expand) {
    state.customFolders.forEach(f => state.openFoldersState.add(f)); 
  } else {
    state.openFoldersState.clear(); 
  }
  renderFolderTree(); 
};

window.clickFileInTree = (docId, targetPage = 1, targetFileId = null) => { 
  state.selectedDocIdInTree = docId; 
  renderFolderTree(); 
  if (window.openOriginalAtPage) {
    window.openOriginalAtPage(docId, targetPage, targetFileId); 
  }
};

// Thu gọn / Mở rộng cây thư mục trên điện thoại di động
window.toggleMobileFolderTree = () => {
  const treeBody = document.getElementById('mobileFolderTreeBody');
  const toggleBtn = document.getElementById('mobileToggleTreeBtn');
  if (!treeBody || !toggleBtn) return;
  
  state.isMobileTreeCollapsed = !state.isMobileTreeCollapsed;
  if (state.isMobileTreeCollapsed) {
    treeBody.classList.add('hidden');
    toggleBtn.textContent = 'Mở rộng ▼';
  } else {
    treeBody.classList.remove('hidden');
    toggleBtn.textContent = 'Thu gọn ▲';
  }
};

// 4. Kéo thả bài đăng giữa các thư mục (Drag & Drop)
window.onDocDragStart = (e, docId) => { 
  if (isAdmin()) e.dataTransfer.setData("text/plain", docId); 
};

window.onFolderDragOver = (e, el) => { 
  if (isAdmin()) { 
    e.preventDefault(); 
    el.classList.add('folder-drop-hover'); 
  } 
};

window.onFolderDragLeave = (e, el) => {
  el.classList.remove('folder-drop-hover');
};

window.onFolderDropByIdx = async (e, el, fIdx) => { 
  if (!isAdmin()) return; 
  e.preventDefault(); 
  el.classList.remove('folder-drop-hover'); 
  const targetFolder = state.customFolders[fIdx]; 
  const docId = e.dataTransfer.getData("text/plain"); 
  if (docId && targetFolder) {
    await executeMoveDocument(docId, targetFolder); 
  }
};

// 5. Thêm, Sửa tên & Xóa thư mục
window.promptCreateFolder = async (fromUploadModal = false, fromMoveModal = false) => {
  if (!isAdmin()) return;
  const name = prompt("Nhập tên thư mục mới:"); 
  if (!name || !name.trim()) return;
  const cleanName = name.trim();
  
  if (!state.customFolders.includes(cleanName)) { 
    state.customFolders.push(cleanName); 
    state.openFoldersState.add(cleanName); 
    await setDoc(folderConfigDocRef, { folders: state.customFolders, updatedAt: Date.now() }, { merge: true }); 
    safeSetLocal('my_custom_folders_v42', JSON.stringify(state.customFolders)); 
  }
  
  renderFolderTree();
  if (fromUploadModal && window.updateUploadFolderDropdown) window.updateUploadFolderDropdown(cleanName);
  if (fromMoveModal) updateMoveFolderDropdown(cleanName);
};

window.promptRenameFolderByIdx = async (fIdx) => {
  if (!isAdmin()) return;
  const oldName = state.customFolders[fIdx]; 
  if (!oldName) return;
  const name = prompt(`Đổi tên thư mục "${oldName}" thành:`, oldName);
  if (!name || !name.trim() || name.trim() === oldName) return;
  const newName = name.trim();
  if (state.customFolders.includes(newName)) { 
    alert("Tên thư mục này đã tồn tại!"); 
    return; 
  }
  
  state.customFolders[fIdx] = newName; 
  state.openFoldersState.add(newName); 
  await setDoc(folderConfigDocRef, { folders: state.customFolders, updatedAt: Date.now() }, { merge: true }); 
  safeSetLocal('my_custom_folders_v42', JSON.stringify(state.customFolders)); 
  
  for (const d of state.allDocuments.filter(d => (d.category || "Tài liệu chung") === oldName)) {
    for (const idItem of (d.allDocIds || [d.id])) {
      await updateDoc(doc(db, "tai_lieu_trien_khai", idItem), { category: newName });
    }
  }
  
  if (state.currentSelectedFolder === oldName) state.currentSelectedFolder = newName;
  if (window.loadDocuments) await window.loadDocuments();
};

window.promptDeleteFolderByIdx = async (fIdx) => {
  if (!isAdmin()) return;
  const folderName = state.customFolders[fIdx]; 
  if (!folderName) return;
  const docsInFolder = state.allDocuments.filter(d => (d.category || "Tài liệu chung") === folderName);
  if (docsInFolder.length > 0) { 
    alert(`Thư mục "${folderName}" đang chứa ${docsInFolder.length} bài đăng. Vui lòng chuyển bài đăng sang thư mục khác trước khi xóa!`); 
    return; 
  }
  if (state.customFolders.length <= 1) { 
    alert("Cần giữ lại ít nhất 1 thư mục!"); 
    return; 
  }
  if (!confirm(`Bạn có chắc muốn xóa thư mục "${folderName}"?`)) return;
  
  state.customFolders.splice(fIdx, 1);
  await setDoc(folderConfigDocRef, { folders: state.customFolders, updatedAt: Date.now() }, { merge: true }); 
  safeSetLocal('my_custom_folders_v42', JSON.stringify(state.customFolders)); 
  
  if (state.currentSelectedFolder === folderName) state.currentSelectedFolder = "ALL";
  renderFolderTree(); 
  if (window.performSearch) window.performSearch();
};

// 6. Cửa sổ Chuyển thư mục lưu trữ (Move Modal)
export function updateMoveFolderDropdown(selectedVal) {
  const sel = document.getElementById('moveTargetSelect');
  if (!sel) return;
  sel.innerHTML = state.customFolders.map(f => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('');
  if (selectedVal && state.customFolders.includes(selectedVal)) sel.value = selectedVal;
}

window.openMoveModal = (docId) => {
  if (!isAdmin()) return;
  const item = state.allDocuments.find(x => x.id === docId); 
  if (!item) return;
  state.docIdPendingMove = docId; 
  const titleEl = document.getElementById('moveModalDocTitle');
  if (titleEl) titleEl.textContent = item.title;
  updateMoveFolderDropdown(item.category || "Tài liệu chung");
  const m = document.getElementById('moveFolderModal'); 
  if (m) {
    m.classList.remove('hidden'); 
    m.classList.add('flex');
  }
};

window.closeMoveModal = () => { 
  const m = document.getElementById('moveFolderModal'); 
  if (m) {
    m.classList.add('hidden'); 
    m.classList.remove('flex');
  }
  state.docIdPendingMove = null; 
};

export async function executeMoveDocument(docId, targetFolder) {
  if (!isAdmin()) return;
  const item = state.allDocuments.find(x => x.id === docId); 
  if (!item || !targetFolder) return;
  if ((item.category || "Tài liệu chung") === targetFolder) { 
    window.closeMoveModal(); 
    return; 
  }
  try {
    for (const idItem of (item.allDocIds || [item.id])) {
      await updateDoc(doc(db, "tai_lieu_trien_khai", idItem), { category: targetFolder });
    }
    state.openFoldersState.add(targetFolder); 
    window.closeMoveModal(); 
    if (window.loadDocuments) await window.loadDocuments();
  } catch (err) { 
    alert("Lỗi khi di chuyển bài đăng: " + err.message); 
  }
}

// Gắn sự kiện nút xác nhận chuyển thư mục
const confirmMoveBtn = document.getElementById('confirmMoveBtn');
if (confirmMoveBtn) {
  confirmMoveBtn.addEventListener('click', () => { 
    const sel = document.getElementById('moveTargetSelect');
    if (isAdmin() && state.docIdPendingMove && sel) {
      executeMoveDocument(state.docIdPendingMove, sel.value); 
    }
  });
}

// Lắng nghe ô lọc nhanh cây thư mục
const treeFilterInputEl = document.getElementById('treeFilterInput');
if (treeFilterInputEl) {
  treeFilterInputEl.addEventListener('input', renderFolderTree);
}
