// ========================================================
// FILE: js/state.js
// BƯỚC 3: KHO LƯU TRỮ DỮ LIỆU & TRẠNG THÁI TOÀN HỆ THỐNG
// Quản lý tập trung, giúp các module chia sẻ dữ liệu mượt mà
// ========================================================

import { auth, safeGetLocal, safeSetLocal } from "./firebase-config.js";

// 1. Quản lý Tài liệu & Thư mục
export const state = {
  // Danh sách toàn bộ tài liệu đã đồng bộ từ đám mây
  allDocuments: [],
  avgPageLengthGlobal: 1200,
  totalPagesGlobal: 1,

  // Danh mục thư mục & Trạng thái cây thư mục
  customFolders: ["Tài liệu chung", "Quy trình nghiệp vụ", "Công văn - Triển khai"],
  openFoldersState: new Set(["Tài liệu chung", "Quy trình nghiệp vụ", "Công văn - Triển khai"]),
  currentSelectedFolder: "ALL",
  selectedDocIdInTree: null,
  docIdPendingMove: null,
  isMobileTreeCollapsed: false,

  // Phân quyền tài khoản
  currentUserRole: null, // 'admin' | 'user' | null

  // Tìm kiếm & Khớp dữ liệu
  currentSearchMatchedDocsMap: new Map(),
  activeRankedMatchedPages: [],

  // Hàng đợi Đăng bài & Sửa bài
  uploadFilesQueue: [],
  editingPostDocId: null,
  uploadSessionCounter: 0,
  activeUploadSessionId: 0,
  saveAbortRequested: false,

  // Trình đọc tài liệu gốc (Viewer)
  activeViewerBlobUrls: [],
  activeViewerDoc: null,
  activeViewerFileItem: null,
  activeDocZoom: 1.0,
  isRawTextMode: false,

  // Chế độ xem song song & Sửa văn bản OCR
  isSideBySideOpen: false,
  sideEditorMode: 'page', // 'page' (trang hiện tại) | 'full' (toàn bài)
  lastLoadedSidePageText: "",
  lastLoadedSidePageNum: 1,
  pendingAutoMarkReviewedOnSave: false,
  ocrReviewFilter: 'pending', // 'pending' | 'done' | 'all'

  // Bôi đen văn bản để Highlight & Ghim ghi chú
  selectedAnnotationState: null
};

// 2. Hàm kiểm tra quyền quản trị viên (Admin)
export function isAdmin() {
  return Boolean(auth.currentUser && state.currentUserRole === 'admin');
}

// 3. Các hàm cập nhật trạng thái an toàn
export function setCurrentUserRole(role) {
  state.currentUserRole = role;
}

export function setAllDocuments(docs) {
  state.allDocuments = docs;
}

export function setSelectedFolder(folderName) {
  state.currentSelectedFolder = folderName;
}

export function updateCustomFolders(foldersList) {
  if (Array.isArray(foldersList) && foldersList.length > 0) {
    state.customFolders = [...new Set(foldersList)];
    safeSetLocal('my_custom_folders_v42', JSON.stringify(state.customFolders));
  }
}

// 4. Giải phóng bộ nhớ Blob URLs tạm thời để tránh tràn RAM trình duyệt
export function revokeViewerBlobUrls() {
  while (state.activeViewerBlobUrls.length > 0) {
    try {
      const url = state.activeViewerBlobUrls.pop();
      URL.revokeObjectURL(url);
    } catch (e) {}
  }
}

// 5. Khôi phục danh mục thư mục từ bộ nhớ máy nếu có
try {
  const localSaved = safeGetLocal('my_custom_folders_v42');
  if (localSaved) {
    const parsed = JSON.parse(localSaved);
    if (Array.isArray(parsed) && parsed.length > 0) {
      state.customFolders = parsed;
      state.openFoldersState = new Set(parsed);
    }
  }
} catch (e) {}
