// ========================================================
// FILE: js/folder-tree.js
// NÂNG CẤP BỔ SUNG THEO YÊU CẦU:
// 1. Màu nền xen kẽ (Zebra-striping): Dòng trắng / dòng xám sáng giúp phân biệt bài đăng cực rõ ràng
// 2. Cơ chế Accordion 1 chạm: Khi mở rộng thư mục này, tất cả các thư mục khác tự động thu gọn lại
// 3. Highlight mượt mà khi rê chuột: Đổi nền ửng nhẹ và chữ chuyển sang Đỏ Crimson (#A51C30), triệt tiêu 100% rung giật
// 4. Giữ nguyên toàn bộ cấu trúc hiển thị trọn vẹn 100% tựa đề và không mở rộng chiều ngang cột
// ========================================================

import { 
  db, tagConfigDocRef, setDoc, updateDoc, doc, 
  escapeHtml, safeSetLocal, toVietnameseLowerNFC, removeAccents 
} from "./firebase-config.js";

import { 
  state, isAdmin, updateCustomTags, isTagSelected, 
  toggleSelectedTag, setSelectedFolder 
} from "./state.js";

import { buildPhraseMatcher } from "./search-engine.js";

// Dọn dẹp popup cũ nếu còn sót lại
const oldTip = document.getElementById('treeHoverTooltipBox');
if (oldTip) oldTip.remove();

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

// 2. Lấy danh sách thẻ hiệu lực của bài đăng
export function getDocEffectiveTags(d) {
  const rawTags = Array.isArray(d.tags) && d.tags.length > 0 
    ? d.tags 
    : (d.tag ? [d.tag] : (d.category && d.category !== "Tài liệu chung" ? [d.category] : []));
  const cleanTags = rawTags.filter(Boolean);
  return cleanTags.length > 0 ? cleanTags : ["Tài liệu chung"];
}

// 3. Lấy danh mục thống nhất (Tài liệu chung luôn đứng đầu bảng)
export function getUnifiedCategoriesList() {
  const tagsWithoutDefault = (state.customTags || []).filter(t => t && t !== "Tài liệu chung");
  return ["Tài liệu chung", ...tagsWithoutDefault];
}

// 4. Dựng cây danh mục bên trái (NỀN XEN KẼ, TỰ THU GỌN VÀ HIGHLIGHT MƯỢT KHÔNG GIẬT)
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
    
    const isSelected = isTagSelected(categoryName);

    const folderBorderClass = hasSearchMatchInFolder 
      ? 'border-amber-400 bg-amber-50/25 shadow-sm ring-1 ring-amber-200/70' 
      : (isSelected ? 'border-[#A51C30] bg-rose-50/40 shadow-sm ring-1 ring-rose-200' : 'border-slate-200 bg-white');

    const dragEventsHtml = adminMode 
      ? `ondragover="window.onFolderDragOver(event, this)" ondragleave="window.onFolderDragLeave(event, this)" ondrop="window.onFolderDropByIdx(event, this, ${fIndex})"` 
      : ``;

    const isDefaultCategory = (categoryName === "Tài liệu chung");

    html += `
      <div class="rounded-lg border ${folderBorderClass} overflow-hidden transition-colors" data-folder-idx="${fIndex}" ${dragEventsHtml}>
        <div class="flex items-center justify-between px-3 py-2 cursor-pointer hover:bg-slate-50 transition-colors" onclick="window.clickFolderHeaderByIdx(${fIndex})">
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
          <div class="border-t border-slate-100 bg-slate-50/40 divide-y divide-slate-100">
            ${docsInFolder.length === 0 ? `<div class="text-[11px] text-slate-400 italic py-2 pl-4">Chưa có bài đăng nào trong mục này</div>` : docsInFolder.map((d, docIdx) => {
              const isSelectedDoc = state.selectedDocIdInTree === d.id;
              const matchMeta = state.currentSearchMatchedDocsMap.get(d.id);
              
              // 1. MÀU NỀN XEN KẼ (ZEBRA STRIPING): Dòng chẵn nền trắng, dòng lẻ nền xám sáng nhẹ
              const isOddRow = (docIdx % 2 !== 0);
              const zebraBaseBg = isOddRow ? 'bg-slate-50/80' : 'bg-white';
              
              let docItemStyle = zebraBaseBg;
              
              if (matchMeta) {
                docItemStyle = matchMeta.isFuzzy 
                  ? 'bg-purple-50 text-purple-950 font-bold border-l-3 border-purple-500' 
                  : 'bg-amber-50 text-slate-950 font-bold border-l-3 border-amber-500';
              } else if (isSelectedDoc) {
                docItemStyle = 'bg-rose-50 text-[#A51C30] font-bold border-l-3 border-[#A51C30]';
              } else if (isSearchingActive) {
                docItemStyle = `${zebraBaseBg} opacity-50`;
              }

              const targetOpenPage = matchMeta ? matchMeta.firstPageNum : 1;
              const targetFileId = matchMeta ? matchMeta.firstFileId : null;
              const dragItemHtml = adminMode ? `draggable="true" ondragstart="window.onDocDragStart(event, '${d.id}')"` : ``;

              return `
                <div ${dragItemHtml} 
                     onclick="window.clickFileInTree('${d.id}', ${targetOpenPage}, '${targetFileId || ''}')" 
                     class="group relative flex items-start justify-between gap-1.5 px-3 py-1.5 cursor-pointer transition-colors duration-100 hover:bg-rose-50/70 ${docItemStyle}">
                  
                  <!-- TỰA ĐỀ BÀI ĐĂNG: XUỐNG DÒNG ÊM ÁI & HIGHLIGHT ĐỎ CRIMSON KHI RÊ CHUỘT (KHÔNG GIẬT) -->
                  <div class="flex-1 min-w-0 pr-0.5">
                    <span class="block text-[11.5px] leading-snug break-words whitespace-normal font-medium tracking-tight text-slate-800 group-hover:text-[#A51C30] transition-colors duration-100">${escapeHtml(d.title)}</span>
                  </div>

                  <!-- PHẦN HUY HIỆU KHỚP & BỘ NÚT QUẢN TRỊ GỌN GÀNG -->
                  <div class="shrink-0 flex items-center gap-1 pt-0.5 self-start">
                    ${matchMeta ? `<span class="text-[9.5px] font-extrabold ${matchMeta.isFuzzy ? 'bg-purple-200 text-purple-900' : 'bg-amber-200 text-amber-950'} px-1.5 py-0.2 rounded shrink-0">${matchMeta.pageCount} vị trí</span>` : ''}
                    
                    ${adminMode ? `
                      <div class="opacity-0 group-hover:opacity-100 transition-opacity duration-150 flex items-center gap-0.5" onclick="event.stopPropagation()">
                        <button type="button" onclick="window.openEditPostModal('${d.id}')" class="text-[9.5px] text-slate-600 hover:text-[#A51C30] bg-white border border-slate-200 px-1 py-0.2 rounded font-bold cursor-pointer shadow-2xs" title="Chỉnh sửa bài đăng">Sửa</button>
                        <button type="button" onclick="window.openMoveModal('${d.id}')" class="text-[9.5px] text-slate-600 hover:text-sky-700 bg-white border border-slate-200 px-1 py-0.2 rounded font-bold cursor-pointer shadow-2xs" title="Gán thẻ khác">Thẻ</button>
                        <button type="button" onclick="window.deleteDocument('${d.id}')" class="text-[9.5px] text-slate-400 hover:text-rose-600 bg-white border border-slate-200 px-1 py-0.2 rounded font-bold cursor-pointer shadow-2xs" title="Xóa bài đăng">✕</button>
                      </div>
                    ` : ''}
                  </div>
                </div>`;
            }).join('')}
          </div>
        ` : ''}
      </div>`;
  });

  folderTreeContainer.innerHTML = html || `<div class="text-[11px] text-slate-400 italic text-center py-8">Không tìm thấy bài đăng phù hợp.</div>`;
}

// 5. TƯƠNG TÁC ĐÓNG/MỞ THƯ MỤC: CƠ CHẾ ACCORDION TỰ ĐỘNG THU GỌN CÁC THƯ MỤC KHÁC
window.clickFolderHeaderByIdx = (fIdx) => { 
  const categoriesList = getUnifiedCategoriesList();
  const categoryName = categoriesList[fIdx]; 
  if (!categoryName) return; 

  // Nếu thư mục đang mở thì bấm vào sẽ đóng lại
  if (state.openFoldersState.has(categoryName) && isTagSelected(categoryName)) {
    state.openFoldersState.delete(categoryName); 
  } else {
    // TỰ ĐỘNG THU GỌN: Xóa sạch các thư mục khác và chỉ mở duy nhất thư mục này
    state.openFoldersState.clear();
    state.openFoldersState.add(categoryName); 
  }
  window.selectFolder(categoryName); 
};

window.selectFolder = (categoryName) => {
  const targetTag = (categoryName === "ALL" || categoryName === "Tất cả danh mục" || categoryName === "Tất cả") ? "ALL" : categoryName;
  toggleSelectedTag(targetTag);

  // Nếu chọn một thư mục cụ thể, tự động thu gọn các thư mục khác
  if (targetTag !== "ALL") {
    state.openFoldersState.clear();
    state.openFoldersState.add(targetTag);
  }

  const btnAll = document.getElementById('btnFolderAll');
  if (btnAll) {
    const isAll = isTagSelected("ALL");
    btnAll.className = isAll 
      ? 'font-extrabold text-[#A51C30] underline cursor-pointer py-0.5' 
      : 'font-semibold text-slate-600 hover:text-[#A51C30] hover:underline cursor-pointer py-0.5';
  }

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

// 6. Kéo thả bài đăng vào thẻ phân loại
window.onDocDragStart = (e, docId) => { 
  if (isAdmin()) {
    e.dataTransfer.setData("text/plain", docId); 
  }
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

// 7. Sửa tên & Xóa Thẻ phân loại
window.promptRenameCategoryByIdx = async (fIdx) => {
  if (!isAdmin()) return;
  const categoriesList = getUnifiedCategoriesList();
  const oldName = categoriesList[fIdx]; 
  if (!oldName || oldName === "Tài liệu chung") {
    alert("Không thể đổi tên mục mặc định Tài liệu chung!");
    return;
  }

  const tagIdx = state.customTags.indexOf(oldName);
  if (tagIdx !== -1 && window.promptRenameTag) {
    await window.promptRenameTag(tagIdx);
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
  if (tagIdx !== -1 && window.promptDeleteTag) {
    await window.promptDeleteTag(tagIdx);
  }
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
