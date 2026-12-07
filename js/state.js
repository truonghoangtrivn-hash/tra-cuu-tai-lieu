// ========================================================
// FILE: js/state.js
// BƯỚC 2: TÍCH HỢP BỘ TỪ ĐIỂN ĐỒNG NGHĨA HÀNG KHÔNG (80 NHÓM TỪ CHUYÊN SÂU)
// 1. Nạp sẵn 80 nhóm từ điển đồng nghĩa (Phần 1 + Phần 2) bao quát toàn bộ tài liệu điều hành bay
// 2. Tự động lưu trữ cục bộ (localStorage) & đồng bộ Firebase đám mây (tai_lieu_settings/synonyms_list)
// 3. Hàm tra cứu biến thể đồng nghĩa: getSynonymVariants(term)
// ========================================================

import { auth, safeGetLocal, safeSetLocal, toVietnameseLowerNFC, removeAccents } from "./firebase-config.js";

// ĐẠI TỪ ĐIỂN ĐỒNG NGHĨA NGÀNH HÀNG KHÔNG (80 NHÓM TỪ CỐT LÕI TẠO SẴN)
export const DEFAULT_AVIATION_SYNONYMS = [
  // --- NHÓM 1: HẠNG VÉ, NÂNG HẠNG & XỬ LÝ CHỖ NGỒI ---
  { id: "syn_1", words: ["upgrade", "nâng hạng", "nâng hạng dịch vụ", "nâng hạng ghế", "nâng hạng thương gia", "lên hạng c"] },
  { id: "syn_2", words: ["block ghế", "khóa ghế", "block chỗ", "giữ chỗ", "seat block", "seat blocking"] },
  { id: "syn_3", words: ["thoát hiểm", "cửa thoát hiểm", "lối thoát hiểm", "ghế thoát hiểm", "emergency exit", "exit row", "cửa khẩn nguy"] },
  { id: "syn_4", words: ["hạng c", "hạng thương gia", "khoang c", "khoang thương gia", "business class", "hạng j"] },
  { id: "syn_5", words: ["hạng w", "phổ thông đặc biệt", "premium economy"] },
  { id: "syn_6", words: ["hạng y", "phổ thông", "economy class", "khoang y"] },
  { id: "syn_7", words: ["downgrade", "hạ hạng", "hạ hạng dịch vụ", "xuống hạng y"] },
  { id: "syn_8", words: ["đổi chỗ", "đổi ghế", "thay đổi vị trí ghế", "change seat"] },

  // --- NHÓM 2: KHÁCH ƯU TIÊN, PHÒNG CHỜ & KHÁCH ĐẶC BIỆT ---
  { id: "syn_9", words: ["vip", "khách vip", "hành khách vip", "khách ưu tiên", "very important person"] },
  { id: "syn_10", words: ["vip 1", "vip 2", "vip 3", "vipa", "khách vvip"] },
  { id: "syn_11", words: ["cip", "khách cip", "cip 1", "cip 2", "cip 3", "khách thương mại ưu tiên"] },
  { id: "syn_12", words: ["lounge", "phòng chờ", "phòng khách bông sen", "lotus lounge", "phòng chờ thương gia", "business lounge"] },
  { id: "syn_13", words: ["khách đặc biệt", "special passenger", "special pax", "khách wchr", "khách xe lăn"] },
  { id: "syn_14", words: ["um", "trẻ em đi một mình", "unaccompanied minor"] },
  { id: "syn_15", words: ["deportee", "inad", "khách trục xuất", "khách từ chối nhập cảnh"] },

  // --- NHÓM 3: KHAI THÁC MẶT ĐẤT & PHỤC VỤ HÀNH KHÁCH (GOM & PHM) ---
  { id: "syn_16", words: ["gom", "quy trình khai thác mặt đất", "ground operations manual", "tài liệu gom"] },
  { id: "syn_17", words: ["phm", "hướng dẫn phục vụ hành khách", "passenger handling manual", "tài liệu phm"] },
  { id: "syn_18", words: ["offload", "cắt khách", "hạ khách", "hủy chặng bay của khách"] },
  { id: "syn_19", words: ["no show", "noshow", "khách không đến", "khách bỏ chuyến"] },
  { id: "syn_20", words: ["check in", "check-in", "làm thủ tục", "thủ tục hành khách"] },
  { id: "syn_21", words: ["boarding", "lên tàu", "lên máy bay", "ra cửa khởi hành", "phát thanh lên tàu"] },
  { id: "syn_22", words: ["gate", "cửa khởi hành", "cửa ra máy bay", "boarding gate"] },
  { id: "syn_23", words: ["overbook", "overbooking", "bán vượt chỗ", "quá tải chỗ"] },
  { id: "syn_24", words: ["traveldoc", "travel doc", "xác thực traveldoc", "kiểm tra giấy tờ xuất nhập cảnh"] },

  // --- NHÓM 4: KỸ THUẬT, BẢO DƯỠNG & ĐỘI BAY (VAECO & MAINTENANCE) ---
  { id: "syn_25", words: ["vaeco", "kỹ thuật máy bay", "công ty kỹ thuật máy bay", "công ty tnhh mtv kỹ thuật máy bay"] },
  { id: "syn_26", words: ["nvkt", "nhân viên kỹ thuật", "kỹ thuật viên", "nvkt bay theo", "thợ máy bay theo"] },
  { id: "syn_27", words: ["tổ bay", "phi hành đoàn", "crew", "flight crew", "cabin crew", "tổ lái", "tiếp viên"] },
  { id: "syn_28", words: ["ttdhkt", "ttđhkt", "trung tâm điều hành kỹ thuật", "điều hành kỹ thuật"] },
  { id: "syn_29", words: ["bảo dưỡng", "kiểm tra kỹ thuật", "maintenance", "bảo dưỡng định kỳ", "khắc phục kỹ thuật"] },
  { id: "syn_30", words: ["cabin report", "cr", "nhật ký kỹ thuật", "cabin logbook"] },
  { id: "syn_31", words: ["mel", "danh sách mel", "minimum equipment list", "thiết bị hỏng theo mel"] },

  // --- NHÓM 5: NỘI THẤT TÀU BAY, TRANG THIẾT BỊ & IFE ---
  { id: "syn_32", words: ["ife", "hệ thống ife", "giải trí trên tàu bay", "in-flight entertainment", "màn hình giải trí"] },
  { id: "syn_33", words: ["ttb", "trang thiết bị", "thiết bị nội thất", "trang thiết bị tàu bay"] },
  { id: "syn_34", words: ["ghế", "ghế hành khách", "tựa lưng", "bàn ăn", "tay ghế", "đệm ghế", "dây an toàn", "seat belt"] },
  { id: "syn_35", words: ["hỏng hóc", "bất thường nội thất", "hỏng ghế", "hỏng ife", "bất thường ttb"] },
  { id: "syn_36", words: ["bồi thường", "bồi thường ttb", "bồi thường hỏng hóc", "compensation", "emco", "phiếu emd"] },
  { id: "syn_37", words: ["ipad", "định mức cấp ipad", "máy tính bảng phi hành đoàn"] },

  // --- NHÓM 6: HÀNH LÝ & VẬN CHUYỂN HÀNG HÓA ---
  { id: "syn_38", words: ["hlmc", "hành lý miễn cước", "tiêu chuẩn hành lý", "free baggage allowance"] },
  { id: "syn_39", words: ["hlxt", "hành lý xách tay", "carry-on baggage", "cabin baggage"] },
  { id: "syn_40", words: ["hlkg", "hành lý ký gửi", "checked baggage"] },
  { id: "syn_41", words: ["gửi thẳng", "gửi hành lý thẳng", "through check-in", "chuyển tiếp hành lý"] },
  { id: "syn_42", words: ["bất thường hành lý", "hành lý thất lạc", "hành lý hỏng", "lost luggage", "mishandled baggage"] },

  // --- NHÓM 7: BẤT THƯỜNG, ĐIỀU HÀNH BAY & CÁC ĐƠN VỊ ---
  { id: "syn_43", words: ["delay", "chậm chuyến", "trễ chuyến", "hoãn chuyến", "chậm giờ bay"] },
  { id: "syn_44", words: ["cancel", "hủy chuyến", "hủy bay", "flight cancellation"] },
  { id: "syn_45", words: ["bất thường", "phục vụ bất thường", "sự vụ", "irregular ops", "irops"] },
  { id: "syn_46", words: ["khpt", "ban khpt", "kế hoạch phát triển"] },
  { id: "syn_47", words: ["vna", "vietnam airlines", "tcthk", "tổng công ty hàng không"] },
  { id: "syn_48", words: ["viags", "phục vụ mặt đất", "công ty tnhh mtv dịch vụ mặt đất sân bay việt nam"] },
  { id: "syn_49", words: ["skypec", "nhiên liệu hàng không", "tra nạp nhiên liệu"] },
  { id: "syn_50", words: ["acv", "tổng công ty cảng hàng không", "nhà ga sân bay"] },

  // --- NHÓM 8: AN NINH SOI CHIẾU & GIẤY TỜ TÙY THÂN ---
  { id: "syn_51", words: ["kiểm tra an ninh", "soi chiếu", "an ninh hàng không", "aviation security", "avsec", "soi chiếu an ninh"] },
  { id: "syn_52", words: ["cccd", "căn cước công dân", "căn cước", "cmnd", "chứng minh nhân dân", "giấy tờ tùy thân"] },
  { id: "syn_53", words: ["passport", "hộ chiếu", "visa", "thị thực", "giấy thông hành"] },
  { id: "syn_54", words: ["giấy khai sinh", "bản sao khai sinh", "trích lục khai sinh", "giấy chứng sinh"] },
  { id: "syn_55", words: ["giấy xác nhận nhân thân", "xác nhận nhân thân", "chứng nhận nhân thân"] },
  { id: "syn_56", words: ["boarding pass", "thẻ lên tàu", "thẻ lên máy bay", "thẻ lên tàu bay"] },

  // --- NHÓM 9: HÀNG HÓA NGUY HIỂM & VẬN CHUYỂN ĐẶC BIỆT ---
  { id: "syn_57", words: ["dgr", "hàng nguy hiểm", "dangerous goods", "vật phẩm nguy hiểm"] },
  { id: "syn_58", words: ["pin lithium", "pin dự phòng", "sạc dự phòng", "power bank", "lithium battery"] },
  { id: "syn_59", words: ["vũ khí", "súng đạn", "công cụ hỗ trợ", "vũ khí quân dụng"] },
  { id: "syn_60", words: ["avi", "động vật sống", "thú cưng", "chó mèo", "live animals", "pet"] },
  { id: "syn_61", words: ["hum", "hài cốt", "thi hài", "tro cốt", "human remains"] },

  // --- NHÓM 10: TẢI TRỌNG, CÂN BẰNG & ĐIỀU ĐỘ CHUYẾN BAY ---
  { id: "syn_62", words: ["loadsheet", "load sheet", "bảng cân bằng", "tính tải", "cân bằng trọng tải"] },
  { id: "syn_63", words: ["flight plan", "kế hoạch bay", "bản điều phái", "điều phái bay", "dispatch"] },
  { id: "syn_64", words: ["slot", "giờ slot", "slot bay", "lượt cất hạ cánh", "slot time"] },
  { id: "syn_65", words: ["atd", "giờ khởi hành thực tế", "etd", "giờ dự kiến khởi hành"] },
  { id: "syn_66", words: ["ata", "giờ đến thực tế", "eta", "giờ dự kiến đến"] },
  { id: "syn_67", words: ["turnaround", "thời gian quay đầu", "quay đầu tàu bay"] },
  { id: "syn_68", words: ["xe phục vụ", "xe bus", "xe buýt", "xe nâng", "xe thang", "apron bus"] },

  // --- NHÓM 11: MẠNG BAY, THUÊ CHUYẾN & VÉ ---
  { id: "syn_69", words: ["charter", "thuê chuyến", "bay thuê chuyến", "chuyến bay charter"] },
  { id: "syn_70", words: ["bay thường lệ", "chuyến bay thường lệ", "scheduled flight"] },
  { id: "syn_71", words: ["đổi tàu", "đổi máy bay", "thay đổi tàu bay", "aircraft swap", "thay tàu"] },
  { id: "syn_72", words: ["thân rộng", "wide body", "b787", "a350", "boeing 787", "airbus 350"] },
  { id: "syn_73", words: ["thân hẹp", "narrow body", "a321", "airbus 321"] },
  { id: "syn_74", words: ["vé v", "vé miễn cước", "vé giảm cước", "duty travel", "staff ticket"] },
  { id: "syn_75", words: ["c-saving", "c saving", "chính sách c-saving", "bản c-saving"] },

  // --- NHÓM 12: ĐƠN VỊ ĐIỀU HÀNH & TRUNG TÂM KIỂM SOÁT ---
  { id: "syn_76", words: ["asoc", "aocc", "toc", "trung tâm điều hành bay", "điều hành bay sgn", "asoc-sgn"] },
  { id: "syn_77", words: ["noc", "doc", "trung tâm khai thác", "điều hành khai thác"] },
  { id: "syn_78", words: ["dvhk", "dịch vụ hành khách", "ban dvhk"] },
  { id: "syn_79", words: ["gate service", "tổ cửa", "phục vụ cửa khởi hành"] },
  { id: "syn_80", words: ["checkin service", "tổ quầy", "phục vụ quầy thủ tục"] }
];

// 1. Quản lý Tài liệu, Thư mục, Thẻ nghiệp vụ & Từ điển đồng nghĩa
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
  currentSelectedTag: "ALL",

  // TỪ ĐIỂN ĐỒNG NGHĨA NGÀNH HÀNG KHÔNG
  customSynonyms: JSON.parse(JSON.stringify(DEFAULT_AVIATION_SYNONYMS)),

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

// 3. Hàm tra cứu tất cả các từ đồng nghĩa của một từ khóa (Synonym Expansion)
export function getSynonymVariants(rawTerm) {
  const clean = (rawTerm || "").trim();
  if (!clean) return [];
  const nfcTerm = toVietnameseLowerNFC(clean);
  const asciiTerm = removeAccents(clean);

  const synonymsList = Array.isArray(state.customSynonyms) ? state.customSynonyms : DEFAULT_AVIATION_SYNONYMS;
  const matchedVariants = new Set([clean]);

  for (const group of synonymsList) {
    const words = Array.isArray(group.words) ? group.words : [];
    const isMatched = words.some(w => {
      const wNfc = toVietnameseLowerNFC(w);
      const wAscii = removeAccents(w);
      return wNfc === nfcTerm || wAscii === asciiTerm;
    });

    if (isMatched) {
      words.forEach(w => {
        if (w && w.trim()) matchedVariants.add(w.trim());
      });
    }
  }

  return Array.from(matchedVariants);
}

// 4. Các hàm cập nhật Từ điển đồng nghĩa
export function updateCustomSynonyms(newList) {
  if (Array.isArray(newList)) {
    state.customSynonyms = newList;
    safeSetLocal('my_custom_synonyms_v42', JSON.stringify(state.customSynonyms));
  }
}

// 5. Các hàm quản lý Đa Thẻ lọc (Multi-tag Filter)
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

  state.currentSelectedTags.delete("ALL");

  if (state.currentSelectedTags.has(tagName)) {
    state.currentSelectedTags.delete(tagName);
  } else {
    state.currentSelectedTags.add(tagName);
  }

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

export function setSelectedTag(tagName) {
  toggleSelectedTag(tagName);
}

export function setSelectedFolder(folderName) {
  state.currentSelectedFolder = folderName;
}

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

export function revokeViewerBlobUrls() {
  while (state.activeViewerBlobUrls.length > 0) {
    try {
      const url = state.activeViewerBlobUrls.pop();
      URL.revokeObjectURL(url);
    } catch (e) {}
  }
}

// 6. Khôi phục dữ liệu từ bộ nhớ máy người dùng (LocalStorage)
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

  const localSavedSynonyms = safeGetLocal('my_custom_synonyms_v42');
  if (localSavedSynonyms) {
    const parsed = JSON.parse(localSavedSynonyms);
    if (Array.isArray(parsed) && parsed.length > 0) {
      state.customSynonyms = parsed;
    }
  }
} catch (e) {}
