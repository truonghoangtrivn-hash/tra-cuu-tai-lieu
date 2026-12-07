// ========================================================
// FILE: js/state.js
// BƯỚC 1: NÂNG CẤP BỘ NHỚ HỖ TRỢ CHỌN NHIỀU THẺ KHI TRA CỨU
// 1. Quản lý tập hợp đa thẻ `currentSelectedTags` (Set)
// 2. Các hàm kiểm tra, chọn/bỏ chọn thẻ (toggleSelectedTag, isTagSelected)
// 3. Tương thích ngược 100% với `currentSelectedTag` cũ để không sinh lỗi
// ========================================================

import { auth, safeGetLocal, safeSetLocal } from "./firebase-config.js";

// 1. Quản lý Tài liệu, Thư mục & Thẻ nghiệp vụ (Tags)
export const state = {
  // Danh sách toàn bộ bài đăng đã đồng bộ từ đám mây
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

  // Danh mục Thẻ nghiệp vụ (Tags) & Tập hợp các Thẻ đang được chọn để lọc
  customTags: ["Chỉ đạo khẩn", "Quy trình SOP", "Checklist tra nhanh", "Thông báo nghiệp vụ"],
  currentSelectedTags: new Set(["ALL"]),
  currentSelectedTag: "ALL", // Giữ tương thích ngược với code cũ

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

  // Bôi đen văn bản để Highlight & Ghim ghi chú
  selectedAnnotationState: null
};

// 2. Hàm kiểm tra quyền quản trị viên (Admin)
export function isAdmin() {
  return Boolean(auth.currentUser && state.currentUserRole === 'admin');
}

// 3. Các hàm quản lý Đa Thẻ lọc (Multi-tag Filter)
export function isTagSelected(tagName) {
  if (tagName === "ALL" || tagName === "Tất cả") {
    return state.currentSelectedTags.has("ALL") || state.currentSelectedTags.size === 0;
  }
  return state.currentSelectedTags.has(tagName);
}

export function toggleSelectedTag(tagName) {
  if (tagName === "ALL" || tagName === "Tất cả") {
    state.currentSelectedTags.clear();
    state.currentSelectedTags.add("ALL");
    state.currentSelectedTag = "ALL";
    state.currentSelectedFolder = "ALL";
    return;
  }

  // Khi chọn một thẻ cụ thể, bỏ chọn chế độ "Tất cả thẻ"
  state.currentSelectedTags.delete("ALL");

  if (state.currentSelectedTags.has(tagName)) {
    state.currentSelectedTags.delete(tagName);
  } else {
    state.currentSelectedTags.add(tagName);
  }

  // Nếu người dùng bỏ chọn hết các thẻ lẻ -> tự động quay về "Tất cả thẻ"
  if (state.currentSelectedTags.size === 0) {
    state.currentSelectedTags.add("ALL");
    state.currentSelectedTag = "ALL";
    state.currentSelectedFolder = "ALL";
  } else {
    state.currentSelectedTag = Array.from(state.currentSelectedTags)[0];
    state.currentSelectedFolder = state.currentSelectedTag;
  }
}

export function setSelectedTags(tagsList) {
  state.currentSelectedTags.clear();
  if (!tagsList || tagsList.length === 0 || tagsList.includes("ALL") || tagsList.includes("Tất cả")) {
    state.currentSelectedTags.add("ALL");
    state.currentSelectedTag = "ALL";
    state.currentSelectedFolder = "ALL";
  } else {
    tagsList.forEach(t => state.currentSelectedTags.add(t));
    state.currentSelectedTag = tagsList[0];
    state.currentSelectedFolder = tagsList[0];
  }
}

// Giữ hàm cũ để tương thích với các lệnh gọi cũ
export function setSelectedTag(tagName) {
  toggleSelectedTag(tagName);
}

export function setSelectedFolder(folderName) {
  state.currentSelectedFolder = folderName;
}

// 4. Các hàm cập nhật danh mục Thư mục & Thẻ nghiệp vụ
export function setCurrentUserRole(role) {
  state.currentUserRole = role;
}

export function setAllDocuments(docs) {
  state.allDocuments = docs;
}

export function updateCustomFolders(foldersList) {
  if (Array.isArray(foldersList) && foldersList.length > 0) {
    state.customFolders = [...new Set(foldersList)];
    safeSetLocal('my_custom_folders_v42', JSON.stringify(state.customFolders));
  }
}

export function updateCustomTags(tagsList) {
  if (Array.isArray(tagsList) && tagsList.length > 0) {
    state.customTags = [...new Set(tagsList)];
    safeSetLocal('my_custom_tags_v42', JSON.stringify(state.customTags));
  }
}

// 5. Giải phóng bộ nhớ Blob URLs tạm thời để tránh tràn RAM trình duyệt
export function revokeViewerBlobUrls() {
  while (state.activeViewerBlobUrls.length > 0) {
    try {
      const url = state.activeViewerBlobUrls.pop();
      URL.revokeObjectURL(url);
    } catch (e) {}
  }
}

// 6. Khôi phục danh mục Thư mục & Thẻ nghiệp vụ từ bộ nhớ máy người dùng
try {
  const localSavedFolders = safeGetLocal('my_custom_folders_v42');
  if (localSavedFolders) {
    const parsed = JSON.parse(localSavedFolders);
    if (Array.isArray(parsed) && parsed.length > 0) {
      state.customFolders = parsed;
      state.openFoldersState = new Set(parsed);
    }
  }

  const localSavedTags = safeGetLocal('my_custom_tags_v42');
  if (localSavedTags) {
    const parsed = JSON.parse(localSavedTags);
    if (Array.isArray(parsed) && parsed.length > 0) {
      state.customTags = parsed;
    }
  }
} catch (e) {}
