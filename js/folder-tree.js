// ========================================================
// FILE: js/folder-tree.js
// BƯỚC 2: GỘP THẺ (TAG) VÀ THƯ MỤC THỐNG NHẤT Ở CỘT BÊN TRÁI
// 1. Cây danh mục bên trái hiển thị trực tiếp theo danh sách Thẻ nghiệp vụ
// 2. "Tài liệu chung" luôn nằm đầu bảng để chứa các bài chưa gắn thẻ
// 3. Sức mạnh Đa Thẻ: 1 bài đăng có nhiều thẻ sẽ xuất hiện ở tất cả các thư mục thẻ tương ứng
// 4. Kéo thả bài đăng vào thẻ nào sẽ tự động gán thẻ đó cho bài đăng
// ========================================================

import { 
  db, tagConfigDocRef, setDoc, updateDoc, doc, 
  escapeHtml, safeSetLocal, toVietnameseLowerNFC, removeAccents 
} from "./firebase-config.js";

import { state, isAdmin, updateCustomTags, setSelectedTag, setSelectedFolder } from "./state.js";
import { buildPhraseMatcher } from "./search-engine.js";

// 1. Tạo huy hiệu định dạng tệp (PDF, Word, Excel, Ảnh, Text)
export function getFileBadgeMini(fileType) {
  const t = (fileType || "TXT").toUpperCase();
  if (t === 'PDF') {
    return `<span class="text-[10px] font-bold text-[#A51C30] bg-rose-50 border border-rose-200 px-1.5 py-0.2 rounded shrink-0">PDF</span>`;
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
  return `<span class="text-[10px] font-extrabold text-[#A51C30] bg-rose-50 border border-rose-200 px-1.5 py-0.2 rounded shrink-0">📎 ${filesList.length}</span>`;
}

// 2. Lấy danh sách thẻ hiệu lực của bài đăng (Tương thích 100% với cả bài cũ lẫn bài mới)
export function getDocEffectiveTags(d) {
  const rawTags = Array.isArray(d.tags) && d.tags.length > 0 
    ? d.tags 
    : (d.tag ? [d.tag] : (d.category && d.category !== "Tài liệu chung" ? [d.category] : []));
  const cleanTags = rawTags.filter(Boolean);
  return cleanTags.length > 0 ? cleanTags : ["Tài liệu chung"];
}

// 3. Lấy danh sách danh mục thống nhất (Tài liệu chung luôn đứng đầu, tiếp theo là các Thẻ)
export function getUnifiedCategoriesList() {
  const tagsWithoutDefault = (state.customTags || []).filter(t => t && t !== "Tài liệu chung");
  return ["Tài liệu chung", ...tagsWithoutDefault];
}

// 4. Dựng cây danh mục bên trái hiển thị trực tiếp theo Thẻ
export function renderFolderTree() {
  const folderTreeContainer = document.getElementById('folderTreeContainer');
  const treeFilterInput = document.getElementById('treeFilterInput');
  if (!folderTreeContainer) return;

  const filterMatcher = treeFilterInput ? buildPhraseMatcher(treeFilterInput.value.trim()) : null;
  const isSearchingActive = state.currentSearchMatchedDocsMap.size > 0;
  const adminMode = isAdmin();
  const categoriesList = getUnifiedCategoriesList();
  let html = "";

  categoriesList.forEach((categoryName, fIndex) => {
    // SỨC MẠNH ĐA THẺ: Bài đăng có chứa thẻ categoryName sẽ xuất hiện trong mục này
    const docsInFolder = state.allDocuments.filter(d => {
      const docTags = getDocEffectiveTags(d);
      if (!docTags.includes(categoryName)) return false;
      if (!filterMatcher) return true;

      const titleTarget = filterMatcher.isAccented ? (d.nfcTitle || toVietnameseLowerNFC(d.title)) : (d.asciiTitle || removeAccents(d.title));
      const filesTarget = (d.filesList || []).map(f => filterMatcher.isAccented ? toVietnameseLowerNFC(f.fileName) : removeAccents(f.fileName)).join(" ");
      const rx = new RegExp(filterMatcher.regex.source, 'iu');
      return rx.test(titleTarget) || rx.test(filesTarget) || titleTarget.includes(filterMatcher.targetPhrase) || filesTarget.includes(filterMatcher.targetPhrase);
    });

    if (filterMatcher && docsInFolder.length === 0) return;

    const matchedDocsInThisFolder = docsInFolder.filter(d => state.currentSearchMatchedDocsMap.has(d.id));
    const hasSearchMatchInFolder = matchedDocsInThisFolder.length > 0;
    const isOpen = state.openFoldersState.has(categoryName) || Boolean(filterMatcher) || hasSearchMatchInFolder;
    
    // Thẻ/Thư mục đang được chọn để lọc
    const isSelected = (state.currentSelectedFolder === categoryName) || (state.currentSelectedTag === categoryName);

    const folderBorderClass = hasSearchMatchInFolder 
      ? 'border-amber-400 bg-amber-50/25 shadow-sm ring-1 ring-amber-200/70' 
      : (isSelected ? 'border-[#A51C30] bg-rose-50/40 shadow-sm ring-1 ring-rose-200' : 'border-slate-200 bg-white');

    const dragEventsHtml = adminMode 
      ? `ondragover="window.onFolderDragOver(event, this)" ondragleave="window.onFolderDragLeave(event, this)" ondrop="window.onFolderDropByIdx(event, this, ${fIndex})"` 
      : ``;

    const isDefaultCategory = (categoryName === "Tài liệu chung");

    html += `
      <div class="rounded-lg border ${folderBorderClass} overflow-hidden transition" data-folder-idx="${fIndex}" ${dragEventsHtml}>
        <div class="flex items-center justify-between px-3 py-2 cursor-pointer hover:bg-slate-50 transition" onclick="window.clickFolderHeaderByIdx(${fIndex})">
          <div class="flex items-center gap-2 min-w-0 flex-1">
            <span class="text-[10px] text-slate-400 w-3">${isOpen ? '▼' : '▶'}</span>
            <span class="font-bold text-xs sm:text-sm ${hasSearchMatchInFolder ? 'text-amber-900' : (isSelected ? 'text-[#A51C30]' : 'text-slate-800')} truncate">
              ${isDefaultCategory ? '📁' : '🏷️'} ${escapeHtml(categoryName)}
            </span>
          </div>
          <div class="flex items-center gap-1 shrink-0" onclick="event.stopPropagation()">
            ${hasSearchMatchInFolder ? `<span class="text-[10px] font-extrabold bg-amber-200/90 text-amber-950 px-2 py-0.5 rounded-full">${matchedDocsInThisFolder.length} khớp</span>` : ''}
            <span class="text-[11px] font-bold ${docsInFolder.length > 0 ? (isSelected ? 'bg-[#A51C30] text-white' : 'bg-slate-100 text-slate-700') : 'bg-slate-100 text-slate-400'} px-2 py-0.5 rounded-full">${docsInFolder.length}</span>
            ${(adminMode && !isDefaultCategory) ? `
              <button type="button" onclick="window.promptRenameCategoryByIdx(${fIndex})" class="text-slate-400 hover:text-[#A51C30] text-xs px-1.5 py-0.5 rounded hover:bg-slate-100 cursor-pointer" title="Đổi tên thẻ">Sửa</button>
              <button type="button" onclick="window.promptDeleteCategoryByIdx(${fIndex})" class="text-slate-400 hover:text-rose-600 text-xs px-1.5 py-0.5 rounded hover:bg-rose-50 cursor-pointer" title="Xóa thẻ">Xóa</button>
            ` : ''}
          </div>
        </div>
        ${isOpen ? `
          <div class="border-t border-slate-100 bg-slate-50/50 pl-3 sm:pl-4 pr-2 py-1.5 space-y-1">
            ${docsInFolder.length === 0 ? `<div class="text-xs text-slate-400 italic py-1.5 pl-2">Chưa có bài đăng nào trong mục này</div>` : docsInFolder.map(d => {
              const isSelectedDoc = state.selectedDocIdInTree === d.id;
              const matchMeta = state.currentSearchMatchedDocsMap.get(d.id);
              let docItemStyle = 'hover:bg-white hover:shadow-xs text-slate-700 border border-transparent';
              
              if (matchMeta) {
                docItemStyle = matchMeta.isFuzzy 
                  ? 'bg-purple-50/90 text-purple-950 font-bold border border-purple-300 shadow-xs' 
                  : 'bg-amber-50/95 text-slate-900 font-bold border border-amber-300 shadow-xs';
              } else if (isSelectedDoc) {
                docItemStyle = 'bg-rose-50 text-[#A51C30] font-bold border border-rose-300';
              } else if (isSearchingActive) {
                docItemStyle = 'opacity-55 hover:opacity-100 hover:bg-white text-slate-600 border border-transparent';
              }

              const targetOpenPage = matchMeta ? matchMeta.firstPageNum : 1;
              const targetFileId = matchMeta ? matchMeta.firstFileId : null;
              const dragItemHtml = adminMode ? `draggable="true" ondragstart="window.onDocDragStart(event, '${d.id}')"` : ``;

              return `
                <div ${dragItemHtml} onclick="window.clickFileInTree('${d.id}', ${targetOpenPage}, '${targetFileId || ''}')" class="group flex items-center justify-between gap-2 px-2 sm:px-2.5 py-2 sm:py-1.5 rounded-md cursor-pointer text-xs transition ${docItemStyle}">
                  <div class="flex items-center gap-1.5 min-w-0 flex-1">
                    <span class="truncate font-medium">${escapeHtml(d.title)}</span>
                  </div>
                  <div class="flex items-center gap-1 shrink-0">
                    ${matchMeta ? `<span class="text-[10px] font-extrabold ${matchMeta.isFuzzy ? 'bg-purple-200 text-purple-900' : 'bg-amber-200/90 text-amber-950'} px-1.5 py-0.5 rounded shrink-0">${matchMeta.pageCount} vị trí</span>` : ''}
                    ${adminMode ? `
                      <div class="flex lg:hidden lg:group-hover:flex items-center gap-1" onclick="event.stopPropagation()">
                        <button type="button" onclick="window.openEditPostModal('${d.id}')" class="text-[11px] text-slate-600 hover:text-[#A51C30] bg-white border border-slate-200 px-1.5 py-0.5 rounded font-medium cursor-pointer" title="Chỉnh sửa bài đăng">Sửa</button>
                        <button type="button" onclick="window.openMoveModal('${d.id}')" class="text-[11px] text-slate-600 hover:text-sky-700 bg-white border border-slate-200 px-1.5 py-0.5 rounded font-medium cursor-pointer" title="Gán thẻ khác">Thẻ</button>
                        <button type="button" onclick="window.deleteDocument('${d.id}')" class="text-[11px] text-slate-400 hover:text-rose-600 bg-white border border-slate-200 px-1.5 py-0.5 rounded font-bold cursor-pointer">✕</button>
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

// 5. Tương tác đóng/mở thư mục & Đồng bộ chọn Thẻ lọc tra cứu
window.clickFolderHeaderByIdx = (fIdx) => { 
  const categoriesList = getUnifiedCategoriesList();
  const categoryName = categoriesList[fIdx]; 
  if (!categoryName) return; 

  if (state.openFoldersState.has(categoryName) && state.currentSelectedTag === categoryName) {
    state.openFoldersState.delete(categoryName); 
  } else {
    state.openFoldersState.add(categoryName); 
  }
  window.selectFolder(categoryName); 
};

// ĐỒNG BỘ 100%: Chọn thư mục bên trái đồng nghĩa với chọn Thẻ lọc tra cứu!
window.selectFolder = (categoryName) => {
  const targetTag = (categoryName === "ALL" || categoryName === "Tất cả") ? "ALL" : categoryName;
  setSelectedFolder(targetTag);
  setSelectedTag(targetTag);

  const btnAll = document.getElementById('btnFolderAll');
  if (btnAll) {
    btnAll.className = targetTag === 'ALL' 
      ? 'font-extrabold text-[#A51C30] underline cursor-pointer py-0.5' 
      : 'font-semibold text-slate-600 hover:text-[#A51C30] hover:underline cursor-pointer py-0.5';
  }

  // Đồng bộ sáng nút Thẻ ở thanh tra cứu phía trên
  if (window.renderTagFilterPills) {
    window.renderTagFilterPills();
  }

  renderFolderTree();
  if (window.performSearch) window.performSearch();
};

window.expandAllFolders = (expand) => { 
  const categoriesList = getUnifiedCategoriesList();
  if (expand) {
    categoriesList.forEach(c => state.openFoldersState.add(c)); 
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

// 6. Kéo thả bài đăng vào thẻ phân loại (Thêm thẻ đó vào danh sách thẻ của bài đăng)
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
  const categoriesList = getUnifiedCategoriesList();
  const targetCategory = categoriesList[fIdx]; 
  const docId = e.dataTransfer.getData("text/plain"); 
  if (docId && targetCategory) {
    await executeMoveDocument(docId, targetCategory); 
  }
};

// 7. Đổi tên & Xóa Thẻ phân loại trực tiếp trên Cột danh mục
window.promptRenameCategoryByIdx = async (fIdx) => {
  if (!isAdmin()) return;
  const categoriesList = getUnifiedCategoriesList();
  const oldName = categoriesList[fIdx]; 
  if (!oldName || oldName === "Tài liệu chung") {
    alert("Không thể đổi tên mục mặc định Tài liệu chung!");
    return;
  }

  const name = prompt(`Đổi tên thẻ phân loại "${oldName}" thành:`, oldName);
  if (!name || !name.trim() || name.trim() === oldName) return;
  const newName = name.trim();

  const tagIdx = state.customTags.indexOf(oldName);
  if (tagIdx !== -1) {
    state.customTags[tagIdx] = newName;
  } else {
    state.customTags.push(newName);
  }
  updateCustomTags(state.customTags);

  try {
    await setDoc(tagConfigDocRef, { tags: state.customTags, updatedAt: Date.now() }, { merge: true });
    // Cập nhật tất cả các bài đăng đang gắn thẻ cũ sang thẻ mới
    for (const d of state.allDocuments) {
      const docTags = getDocEffectiveTags(d);
      if (docTags.includes(oldName)) {
        const updatedTags = docTags.map(t => (t === oldName ? newName : t));
        for (const docId of (d.allDocIds || [d.id])) {
          await updateDoc(doc(db, "tai_lieu_trien_khai", docId), {
            tag: updatedTags[0] || "Thông báo nghiệp vụ",
            tags: updatedTags
          });
        }
      }
    }
    if (window.loadDocuments) await window.loadDocuments();
  } catch (err) {
    alert("Lỗi khi đổi tên thẻ: " + err.message);
  }
};

window.promptDeleteCategoryByIdx = async (fIdx) => {
  if (!isAdmin()) return;
  const categoriesList = getUnifiedCategoriesList();
  const tagName = categoriesList[fIdx]; 
  if (!tagName || tagName === "Tài liệu chung") {
    alert("Không thể xóa mục mặc định Tài liệu chung!");
    return;
  }

  const tagIdx = state.customTags.indexOf(tagName);
  if (tagIdx === -1) return;
  await window.promptDeleteTag(tagIdx);
};

// 8. Cửa sổ gán thẻ nhanh (Move Modal)
export function updateMoveFolderDropdown(selectedVal) {
  const sel = document.getElementById('moveTargetSelect');
  if (!sel) return;
  const categoriesList = getUnifiedCategoriesList();
  sel.innerHTML = categoriesList.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  if (selectedVal && categoriesList.includes(selectedVal)) sel.value = selectedVal;
}

window.openMoveModal = (docId) => {
  if (!isAdmin()) return;
  const item = state.allDocuments.find(x => x.id === docId); 
  if (!item) return;
  state.docIdPendingMove = docId; 
  const titleEl = document.getElementById('moveModalDocTitle');
  if (titleEl) titleEl.textContent = item.title;
  const docTags = getDocEffectiveTags(item);
  updateMoveFolderDropdown(docTags[0] || "Tài liệu chung");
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

export async function executeMoveDocument(docId, targetCategory) {
  if (!isAdmin()) return;
  const item = state.allDocuments.find(x => x.id === docId); 
  if (!item || !targetCategory) return;

  const currentTags = getDocEffectiveTags(item);
  let updatedTags;

  if (targetCategory === "Tài liệu chung") {
    updatedTags = ["Tài liệu chung"];
  } else {
    // Thêm thẻ đích vào danh sách thẻ của bài đăng
    const tagSet = new Set(currentTags.filter(t => t !== "Tài liệu chung"));
    tagSet.add(targetCategory);
    updatedTags = Array.from(tagSet);
  }

  try {
    for (const idItem of (item.allDocIds || [item.id])) {
      await updateDoc(doc(db, "tai_lieu_trien_khai", idItem), {
        category: updatedTags[0] || "Tài liệu chung",
        tag: updatedTags[0] || "Thông báo nghiệp vụ",
        tags: updatedTags
      });
    }
    state.openFoldersState.add(targetCategory); 
    window.closeMoveModal(); 
    if (window.loadDocuments) await window.loadDocuments();
  } catch (err) { 
    alert("Lỗi khi phân loại bài đăng: " + err.message); 
  }
}

const confirmMoveBtn = document.getElementById('confirmMoveBtn');
if (confirmMoveBtn) {
  confirmMoveBtn.addEventListener('click', () => { 
    const sel = document.getElementById('moveTargetSelect');
    if (isAdmin() && state.docIdPendingMove && sel) {
      executeMoveDocument(state.docIdPendingMove, sel.value); 
    }
  });
}

const treeFilterInputEl = document.getElementById('treeFilterInput');
if (treeFilterInputEl) {
  treeFilterInputEl.addEventListener('input', renderFolderTree);
}
