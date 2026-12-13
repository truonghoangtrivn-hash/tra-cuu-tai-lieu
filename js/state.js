// ========================================================
// FILE: js/state.js
// QUẢN LÝ TRẠNG THÁI HỆ THỐNG & ĐẠI TỪ ĐIỂN ĐỒNG NGHĨA 30 NHÓM (v1.8)
// 1. Tích hợp trọn vẹn 684 mục từ chuyên ngành Hàng không chuẩn quốc tế
// 2. Bảo toàn 100% cấu trúc state và các hàm phân quyền, bộ nhớ đệm
// 3. Tương thích hoàn hảo với bộ tìm kiếm BM25 và từ điển quản trị
// ========================================================

import { auth, safeGetLocal, safeSetLocal, toVietnameseLowerNFC, removeAccents } from "./firebase-config.js";

// ============================================================================
// ĐẠI TỪ ĐIỂN NGHIỆP VỤ HÀNG KHÔNG TOÀN DIỆN (30 NHÓM CHỦ ĐỀ - 684 MỤC TỪ)
// ============================================================================
export const DEFAULT_AVIATION_SYNONYMS = [
  // --- NHÓM CỐT LÕI ĐẶC TRỊ KHAI THÁC & CHỖ NGỒI ---
  { id: "syn_c1", words: ["upgrade", "nâng hạng", "nâng hạng dịch vụ", "nâng hạng ghế", "nâng hạng thương gia", "lên hạng c", "regrade", "Op-up"] },
  { id: "syn_c2", words: ["downgrade", "hạ hạng", "hạ hạng dịch vụ", "xuống hạng y", "Involuntary Downgrade"] },
  { id: "syn_c3", words: ["block ghế", "khóa ghế", "block chỗ", "giữ chỗ", "seat block", "seat blocking"] },
  { id: "syn_c4", words: ["thoát hiểm", "cửa thoát hiểm", "lối thoát hiểm", "ghế thoát hiểm", "emergency exit", "exit row", "cửa khẩn nguy", "EX"] },
  { id: "syn_c5", words: ["c-saving", "c saving", "chính sách c-saving", "bản c-saving"] },
  { id: "syn_c6", words: ["đổi chỗ", "đổi ghế", "thay đổi vị trí ghế", "change seat", "SC", "seat change"] },

  // --- NHÓM 1: CƠ QUAN, ĐƠN VỊ & HÃNG HÀNG KHÔNG ---
  { id: "syn_1_1", words: ["Vietnam Airlines", "VNA", "VN", "738", "TCT", "Tổng công ty", "Tổng công ty Hàng không Việt Nam", "TCTHK"] },
  { id: "syn_1_2", words: ["Pacific Airlines", "PA", "BL", "550"] },
  { id: "syn_1_3", words: ["VASCO", "0V", "Công ty Bay dịch vụ hàng không"] },
  { id: "syn_1_4", words: ["ASOC", "Trung tâm Dịch vụ và Khai thác sân bay", "Airport Service and Operation Center"] },
  { id: "syn_1_5", words: ["VIAGS", "Công ty Dịch vụ mặt đất sân bay Việt Nam", "PVMĐ", "Công ty phục vụ mặt đất"] },
  { id: "syn_1_6", words: ["SAGS", "Công ty Cổ phần Phục vụ Mặt đất Sài Gòn"] },
  { id: "syn_1_7", words: ["VAECO", "Công ty TNHH MTV Kỹ thuật Máy bay"] },
  { id: "syn_1_8", words: ["SKYPEC", "Công ty TNHH MTV Nhiên liệu Hàng không Việt Nam"] },
  { id: "syn_1_9", words: ["Cảng hàng không quốc tế Tân Sơn Nhất", "TSN", "SGN", "TIA", "Sân bay Tân Sơn Nhất", "VVTS"] },
  { id: "syn_1_10", words: ["Cảng hàng không quốc tế Nội Bài", "NBA", "HAN", "NIA", "Sân bay Nội Bài", "VVNB"] },
  { id: "syn_1_11", words: ["Cảng hàng không quốc tế Đà Nẵng", "DAD", "Sân bay Đà Nẵng", "VVDN"] },
  { id: "syn_1_12", words: ["Ban Dịch vụ Hành khách", "DVHK", "PSD", "Passenger Service Department"] },
  { id: "syn_1_13", words: ["Ban Tiếp thị và Bán sản phẩm", "TTBSP", "MPD"] },
  { id: "syn_1_14", words: ["Trung tâm Điều hành Khai thác", "TTĐHKT", "OCC", "Operations Control Center"] },
  { id: "syn_1_15", words: ["Trung tâm Chăm sóc khách hàng", "TT CSKH", "Sabre VN", "Telesales"] },
  { id: "syn_1_16", words: ["Phòng Dịch vụ và Khai thác Tân Sơn Nhất", "P.DVKT TSN", "P.TSN"] },
  { id: "syn_1_17", words: ["Phòng An toàn Chất lượng", "P.ATCL", "ATCL"] },

  // --- NHÓM 2: THỜI GIAN KHAI THÁC CHUYẾN BAY ---
  { id: "syn_2_1", words: ["Giờ khởi hành theo lịch", "STD", "Scheduled Time of Departure", "giờ bay kế hoạch"] },
  { id: "syn_2_2", words: ["Giờ khởi hành dự kiến", "ETD", "Estimated Time of Departure", "giờ bay dự kiến"] },
  { id: "syn_2_3", words: ["Giờ khởi hành thực tế", "ATD", "Actual Time of Departure", "giờ rút chèn", "AOBT", "Actual Off-Block Time"] },
  { id: "syn_2_4", words: ["Giờ hạ cánh theo lịch", "STA", "Scheduled Time of Arrival", "giờ đến kế hoạch"] },
  { id: "syn_2_5", words: ["Giờ hạ cánh dự kiến", "ETA", "Estimated Time of Arrival", "giờ đến dự kiến"] },
  { id: "syn_2_6", words: ["Giờ hạ cánh thực tế", "ATA", "Actual Time of Arrival", "giờ chạm bánh"] },
  { id: "syn_2_7", words: ["Giờ đóng chèn thực tế", "AOnBT", "Actual On-Block Time", "giờ vào bãi đỗ"] },
  { id: "syn_2_8", words: ["Giờ hoàn thành phục vụ mặt đất", "FHT", "Flight Handling Time", "TOC", "Time of Completion"] },
  { id: "syn_2_9", words: ["Giờ đóng tất cả cửa tàu bay", "DCT", "Door Closing Time", "giờ đóng cửa máy bay"] },
  { id: "syn_2_10", words: ["Giờ kết sổ chuyến bay", "giờ chốt số liệu", "finalised time"] },

  // --- NHÓM 3: HÀNH KHÁCH & PHÂN LOẠI HÀNH KHÁCH ---
  { id: "syn_3_1", words: ["Hành khách", "pax", "HK", "customer"] },
  { id: "syn_3_2", words: ["Người lớn", "ADT", "Adult"] },
  { id: "syn_3_3", words: ["Trẻ em", "CHD", "Child", "trẻ em từ 2 đến dưới 12 tuổi"] },
  { id: "syn_3_4", words: ["Trẻ sơ sinh", "INF", "Infant", "em bé dưới 2 tuổi"] },
  { id: "syn_3_5", words: ["Hành khách nối chuyến", "transfer", "xfer", "khách nối chặng", "IB/OB"] },
  { id: "syn_3_6", words: ["Hành khách tạm dừng", "transit", "khách quá cảnh cùng chuyến"] },
  { id: "syn_3_7", words: ["Hành khách đến", "inbound", "IB", "arriving pax"] },
  { id: "syn_3_8", words: ["Hành khách đi", "outbound", "OB", "departing pax"] },
  { id: "syn_3_9", words: ["Khách đi cùng / đi kèm", "companion", "traveling together", "khách đi cùng đoàn"] },
  { id: "syn_3_10", words: ["Hành khách không có tên trong danh sách đặt chỗ", "NOREC", "No Record"] },
  { id: "syn_3_11", words: ["Hành khách mua vé giờ chót tại sân bay", "go-show", "goshow"] },
  { id: "syn_3_12", words: ["Hành khách bỏ chuyến", "no-show", "noshow"] },
  { id: "syn_3_13", words: ["Hành khách dự bị / chờ chỗ", "standby", "SBY", "SA"] },
  { id: "syn_3_14", words: ["Hành khách bị cắt lại / từ chối vận chuyển", "offload", "offloaded", "denied boarding", "IDB", "VDB"] },
  { id: "syn_3_15", words: ["Hành khách đã lên máy bay", "onboard", "on-board", "OBD", "boarded"] },

  // --- NHÓM 4: HÀNH LÝ & TIÊU CHUẨN HÀNH LÝ ---
  { id: "syn_4_1", words: ["Hành lý", "HL", "bag", "bags", "baggage", "luggage"] },
  { id: "syn_4_2", words: ["Hành lý ký gửi", "HLKG", "checked baggage", "checked bag", "hold baggage"] },
  { id: "syn_4_3", words: ["Hành lý xách tay", "HLXT", "hand baggage", "carry-on", "cabin baggage", "HL xách tay"] },
  { id: "syn_4_4", words: ["Hành lý miễn cước", "HLMC", "free baggage allowance", "FBA"] },
  { id: "syn_4_5", words: ["Hành lý quá cước", "HLQC", "excess baggage", "XBG", "hành lý tính cước"] },
  { id: "syn_4_6", words: ["Hành lý cồng kềnh / quá khổ", "oversized baggage", "bulky baggage", "OOG", "out of gauge"] },
  { id: "syn_4_7", words: ["Hành lý dễ vỡ", "fragile", "FRAG"] },
  { id: "syn_4_8", words: ["Hành lý ưu tiên", "priority baggage", "PRIO"] },
  { id: "syn_4_9", words: ["Hành lý gửi tại cửa lên máy bay", "delivery at aircraft", "DAA", "gate bag", "HL gửi tại gate"] },
  { id: "syn_4_10", words: ["Hành lý chiếm ghế", "CBBG", "Cabin Baggage"] },
  { id: "syn_4_11", words: ["Ghế trống mua thêm", "EXST", "Extra Seat"] },

  // --- NHÓM 5: HẠNG DỊCH VỤ & HẠNG ĐẶT CHỖ ---
  { id: "syn_5_1", words: ["Hạng Thương gia", "C", "J", "D", "I", "Business Class", "khoang C", "khoang Thương gia"] },
  { id: "syn_5_2", words: ["Hạng Phổ thông đặc biệt", "W", "Z", "U", "Premium Economy", "Deluxe", "PE", "khoang W", "khoang Deluxe"] },
  { id: "syn_5_3", words: ["Hạng Phổ thông", "Y", "B", "M", "S", "H", "K", "L", "Q", "N", "R", "T", "E", "P", "G", "Economy Class", "khoang Y", "khoang Phổ thông"] },
  { id: "syn_5_4", words: ["Hạng đặt chỗ", "RBD", "Reservation Booking Designator", "booking class", "hạng vé"] },
  { id: "syn_5_5", words: ["Sơ đồ ghế ngồi", "seatmap", "seat plan", "cấu hình ghế", "config"] },
  { id: "syn_5_6", words: ["Tải cung ứng / Số ghế khai thác", "CAP", "Capacity", "cấu hình tàu bay"] },

  // --- NHÓM 6: KHÁCH ƯU TIÊN & HỘI VIÊN BÔNG SEN VÀNG ---
  { id: "syn_6_1", words: ["Khách quan trọng", "VIP", "VVIP", "AAAVIP", "khách đối ngoại"] },
  { id: "syn_6_2", words: ["Khách thương mại quan trọng", "CIP", "VCIP", "AACIP", "CCIP"] },
  { id: "syn_6_3", words: ["Hội viên Triệu dặm", "MM", "Million Miler", "khách triệu dặm"] },
  { id: "syn_6_4", words: ["Hội viên Bạch kim", "PLA", "Platinum", "Elite Plus"] },
  { id: "syn_6_5", words: ["Hội viên Vàng", "GLD", "Gold"] },
  { id: "syn_6_6", words: ["Hội viên Titan", "TTN", "Titanium"] },
  { id: "syn_6_7", words: ["Hội viên Bạc", "SLV", "Silver"] },
  { id: "syn_6_8", words: ["Chương trình Bông Sen Vàng", "BSV", "Lotusmiles", "FFP", "Frequent Flyer Program"] },
  { id: "syn_6_9", words: ["Phòng chờ hạng Thương gia", "CKL", "Check-in Lounge", "Business Lounge", "phòng C", "Lotus Lounge"] },

  // --- NHÓM 7: KHÁCH DỊCH VỤ ĐẶC BIỆT (SSR CODES) ---
  { id: "syn_7_1", words: ["Dịch vụ đặc biệt", "DVĐB", "SSR", "Special Service Request"] },
  { id: "syn_7_2", words: ["Khách xe lăn lên xuống cầu thang", "WCHR", "Wheelchair Ramp"] },
  { id: "syn_7_3", words: ["Khách xe lăn lên xuống bậc thang tàu bay", "WCHS", "Wheelchair Steps"] },
  { id: "syn_7_4", words: ["Khách xe lăn hoàn toàn không tự di chuyển", "WCHC", "Wheelchair Cabin"] },
  { id: "syn_7_5", words: ["Trẻ em đi một mình", "UMNR", "UM", "Unaccompanied Minor"] },
  { id: "syn_7_6", words: ["Thanh thiếu niên đi một mình", "YPTA", "Young Passenger Traveling Alone"] },
  { id: "syn_7_7", words: ["Khách cần sự trợ giúp đặc biệt", "MAAS", "Meet and Assist"] },
  { id: "syn_7_8", words: ["Khách khiếm thị", "BLND", "Blind Passenger"] },
  { id: "syn_7_9", words: ["Khách khiếm thính", "DEAF", "Deaf Passenger"] },
  { id: "syn_7_10", words: ["Khách nằm cáng", "STCR", "Stretcher"] },
  { id: "syn_7_11", words: ["Khách sử dụng bình oxy y tế", "OXYG", "Oxygen"] },
  { id: "syn_7_12", words: ["Hồ sơ giám định y tế", "MEDIF", "MEDA", "Medical Information Form", "khách bệnh lý"] },
  { id: "syn_7_13", words: ["Nôi trẻ em trên máy bay", "BSCT", "Bassinet"] },
  { id: "syn_7_14", words: ["Suất ăn đặc biệt", "SPML", "Special Meal"] },
  { id: "syn_7_15", words: ["Khách bị trục xuất có người áp giải", "DEPA", "Deportee Accompanied"] },
  { id: "syn_7_16", words: ["Khách bị trục xuất không có người áp giải", "DEPU", "Deportee Unaccompanied", "deportee"] },
  { id: "syn_7_17", words: ["Động vật cảnh đi cùng trên khoang khách", "PETC", "Pet in Cabin"] },
  { id: "syn_7_18", words: ["Động vật sống vận chuyển đường hàng không", "AVIH", "AVI", "Live Animals in Hold"] },

  // --- NHÓM 8: CHỨNG TỪ VẬN CHUYỂN, VÉ & THANH TOÁN ---
  { id: "syn_8_1", words: ["Vé điện tử", "ETKT", "E-ticket", "ETK", "ETV"] },
  { id: "syn_8_2", words: ["Chứng từ điện tử đa năng", "EMD", "Electronic Miscellaneous Document"] },
  { id: "syn_8_3", words: ["Phiếu thu dịch vụ hỗn hợp", "MCO", "Miscellaneous Charges Order"] },
  { id: "syn_8_4", words: ["Bản kê chuyển đổi hành khách", "FIM", "Flight Interruption Manifest"] },
  { id: "syn_8_5", words: ["Vé giảm cước / miễn cước nhân viên", "ID", "ID90", "ID50", "ID00", "vé nội bộ", "staff ticket", "vé v", "duty travel"] },
  { id: "syn_8_6", words: ["Vé miễn giảm cước đại lý", "AD", "Agent Discount"] },
  { id: "syn_8_7", words: ["Đổi vé / Xuất lại vé", "reissue", "exchange", "EXCH"] },
  { id: "syn_8_8", words: ["Hoàn vé", "refund", "RFND"] },
  { id: "syn_8_9", words: ["Hủy vé trong ngày", "void", "VOID"] },
  { id: "syn_8_10", words: ["Phiếu giảm giá / Bồi thường điện tử", "e-voucher", "evoucher", "voucher"] },
  { id: "syn_8_11", words: ["Dịch vụ mua trước chỗ ngồi", "Paidseat", "MTCN", "ASR", "Advance Seat Request"] },

  // --- NHÓM 9: KHAI THÁC MẶT ĐẤT, NHÀ GA & TÀU BAY ---
  { id: "syn_9_1", words: ["Cửa khởi hành", "Gate", "cửa ra tàu bay", "cổng lên máy bay"] },
  { id: "syn_9_2", words: ["Vị trí đỗ tàu bay", "Bãi", "Stand", "Bay", "vị trí đỗ"] },
  { id: "syn_9_3", words: ["Ống lồng hành khách", "PBB", "Passenger Boarding Bridge", "cầu hành khách", "airbridge", "jetway"] },
  { id: "syn_9_4", words: ["Xe buýt chở khách sân đỗ", "Cobus", "xe bus sân đỗ", "bãi xa", "apron bus"] },
  { id: "syn_9_5", words: ["Hệ thống hiển thị thông tin chuyến bay", "FIDS", "Flight Information Display System"] },
  { id: "syn_9_6", words: ["Thẻ lên máy bay", "BP", "Boarding Pass", "E-boarding pass", "thẻ lên tàu", "thẻ lên tàu bay"] },
  { id: "syn_9_7", words: ["Quá trình mời khách lên máy bay", "Boarding", "BDG", "LTB", "lên tàu bay", "phát thanh lên tàu"] },
  { id: "syn_9_8", words: ["Số đăng ký tàu bay", "AC Reg", "Registration", "tên tàu", "số hiệu tàu bay"] },
  { id: "syn_9_9", words: ["Tàu bay Airbus A321", "321", "32A", "32B", "32C", "32E", "32K", "32N", "A321neo", "thân hẹp", "narrow body"] },
  { id: "syn_9_10", words: ["Tàu bay Airbus A350", "350", "35A", "35B", "A359", "thân rộng", "wide body"] },
  { id: "syn_9_11", words: ["Tàu bay Boeing 787", "787", "78A", "78B", "78X", "B789", "B781", "boeing 787"] },
  { id: "syn_9_12", words: ["Tàu bay ATR 72", "AT7", "ATR", "AT72"] },

  // --- NHÓM 10: BẤT THƯỜNG KHAI THÁC & BỒI THƯỜNG ---
  { id: "syn_10_1", words: ["Chuyến bay chậm giờ", "Delay", "DLY", "chậm chuyến", "trễ chuyến", "hoãn chuyến", "chậm giờ bay"] },
  { id: "syn_10_2", words: ["Chuyến bay hủy", "Cancel", "CNL", "hủy chuyến", "hủy bay", "flight cancellation"] },
  { id: "syn_10_3", words: ["Chuyến bay chuyển hướng hạ cánh", "Divert", "Diversion", "chuyển hướng"] },
  { id: "syn_10_4", words: ["Thay đổi lịch bay", "Schedule Change", "SC"] },
  { id: "syn_10_5", words: ["Bán quá tải chỗ", "Overbooking", "Overbook", "OVB", "bán vượt chỗ"] },
  { id: "syn_10_6", words: ["Đổi loại tàu bay", "Equipment Change", "Aircraft Switch", "EQT", "thay tàu", "aircraft swap"] },
  { id: "syn_10_7", words: ["Tình huống bất thường khai thác", "IRROPS", "Irregular Operations", "bất thường", "phục vụ bất thường", "sự vụ"] },
  { id: "syn_10_8", words: ["Bồi thường thiện chí", "Goodwill", "bồi thường gắn kết", "compensation", "emco"] },
  { id: "syn_10_9", words: ["Phục hồi dịch vụ", "Service Recovery", "PHDV"] },

  // --- NHÓM 11: HỆ THỐNG AMADEUS & TÌNH TRẠNG ĐẶT CHỖ/VÉ ---
  { id: "syn_11_1", words: ["Hệ thống quản lý hành khách làm thủ tục", "CM", "Customer Management", "Altea CM", "DCS", "Departure Control System"] },
  { id: "syn_11_2", words: ["Hệ thống kiểm soát tải chuyến bay", "FM", "Flight Management", "Altea FM", "hệ thống làm tải"] },
  { id: "syn_11_3", words: ["Hệ thống phục vụ hành khách tổng thể", "PSS", "Passenger Service System", "Amadeus", "1A"] },
  { id: "syn_11_4", words: ["Hồ sơ khách hàng trên hệ thống làm thủ tục", "CPR", "Customer Product Record"] },
  { id: "syn_11_5", words: ["Hồ sơ đặt chỗ hành khách", "PNR", "Passenger Name Record", "booking", "code đặt chỗ", "mã đặt chỗ"] },
  { id: "syn_11_6", words: ["Chế độ dự phòng khi hệ thống gián đoạn", "GH Mode", "Ground Handling Mode", "Outage", "manual check-in", "làm thủ tục thủ công"] },
  { id: "syn_11_7", words: ["Tình trạng đã xác nhận chỗ", "HK", "KK", "KL", "RR", "Holding Confirmed"] },
  { id: "syn_11_8", words: ["Tình trạng thay đổi lịch bay trên PNR", "TK", "TL", "TN", "Schedule Change Confirmed"] },
  { id: "syn_11_9", words: ["Tình trạng chuyến bay hủy trên PNR", "UN", "HX", "UC", "Unable"] },
  { id: "syn_11_10", words: ["Tình trạng danh sách chờ / dự bị", "HL", "WL", "RQ", "GL", "Waitlist", "Ghost Waitlist"] },
  { id: "syn_11_11", words: ["Chặng di chuyển mặt đất", "ARNK", "Arrival Unknown"] },
  { id: "syn_11_12", words: ["Tình trạng tờ vé chưa sử dụng", "O", "Open", "Open for use"] },
  { id: "syn_11_13", words: ["Tình trạng tờ vé sân bay đang kiểm soát", "A", "Airport Control"] },
  { id: "syn_11_14", words: ["Tình trạng tờ vé đã làm thủ tục", "C", "Checked-in"] },
  { id: "syn_11_15", words: ["Tình trạng tờ vé đã bay / đã sử dụng", "L", "F", "Boarded", "Lifted", "Flown", "Used", "used vé"] },
  { id: "syn_11_16", words: ["Thông tin hộ chiếu / CCCD trong hệ thống", "DOCS", "Travel Document Information"] },
  { id: "syn_11_17", words: ["Thông tin liên hệ hành khách", "CTCM", "CTCE", "AP", "CTC"] },
  { id: "syn_11_18", words: ["Liên kết hồ sơ đặt chỗ đi cùng", "LNK", "Link", "AXR", "Associated Cross Reference"] },

  // --- NHÓM 12: ĐIỆN VĂN SITA / TELETYPE ---
  { id: "syn_12_1", words: ["Danh sách hành khách đặt chỗ", "PNL", "Passenger Name List"] },
  { id: "syn_12_2", words: ["Danh sách khách đặt chỗ bổ sung", "ADL", "Additional List", "Additions and Deletions List"] },
  { id: "syn_12_3", words: ["Danh sách hành khách thực tế đã lên tàu", "TPM", "Teletype Passenger Manifest"] },
  { id: "syn_12_4", words: ["Danh sách tổng kết khách thực tế sau chuyến bay", "PFS", "Passenger Final Sale"] },
  { id: "syn_12_5", words: ["Danh sách vé điện tử", "ETL", "Electronic Ticket List"] },
  { id: "syn_12_6", words: ["Danh sách thông tin hành khách phục vụ trên chuyến bay", "PIL", "Passenger Information List", "tờ thông tin đặc biệt cho tiếp viên"] },
  { id: "syn_12_7", words: ["Điện văn khách nối chuyến", "PTM", "Passenger Transfer Message"] },
  { id: "syn_12_8", words: ["Điện văn thông báo chỗ ngồi khách tạm dừng", "SOM", "Seat Occupied Message"] },
  { id: "syn_12_9", words: ["Điện văn thông báo giữ chỗ đặc biệt", "SPM", "Seat Protected Message"] },
  { id: "syn_12_10", words: ["Điện văn thông báo giờ cất hạ cánh thực tế", "MVT", "Movement Message"] },
  { id: "syn_12_11", words: ["Điện văn thông báo thay đổi lịch bay", "ASM", "Advice Schedule Message"] },
  { id: "syn_12_12", words: ["Điện văn phân bổ tải trọng chuyến bay", "LDM", "Load Distribution Message"] },
  { id: "syn_12_13", words: ["Điện văn phân bổ thùng mâm chất xếp", "CPM", "Container and Pallet Message"] },
  { id: "syn_12_14", words: ["Điện văn thống kê tải thương mại", "SLS", "Statistical Load Summary"] },
  { id: "syn_12_15", words: ["Điện văn kiểm soát thùng mâm", "UCM", "SCM", "ULD Control Message", "Stock Check Message"] },
  { id: "syn_12_16", words: ["Điện văn thông tin hành lý", "BTM", "BPM", "BUM", "Baggage Transfer Message", "Baggage Processed Message"] },

  // --- NHÓM 13: WORLDTRACER & BẤT THƯỜNG HÀNH LÝ ---
  { id: "syn_13_1", words: ["Hệ thống truy tìm hành lý thất lạc", "WorldTracer", "WTD"] },
  { id: "syn_13_2", words: ["Hồ sơ hành lý đến chậm / thất lạc", "AHL", "Delayed Baggage File", "Missing Baggage File", "hồ sơ hành lý thất lạc"] },
  { id: "syn_13_3", words: ["Hồ sơ hành lý hư hỏng / rách vỡ", "DPR", "Damaged Baggage Pilferage Report", "hồ sơ hành lý hư hại"] },
  { id: "syn_13_4", words: ["Hồ sơ hành lý vô chủ / nhặt được", "OHD", "On-Hand Baggage File"] },
  { id: "syn_13_5", words: ["Số thẻ hành lý gốc", "TN", "Tag Number", "số thẻ hành lý"] },
  { id: "syn_13_6", words: ["Thẻ hành lý gửi gấp / gửi bù", "Rush tag", "XT", "Expedite Tag", "thẻ rush"] },
  { id: "syn_13_7", words: ["Biên bản bất thường hành lý", "PIR", "Property Irregularity Report", "giấy xác nhận hành lý bất thường"] },
  { id: "syn_13_8", words: ["Quyền rút vốn đặc biệt", "SDR", "Special Drawing Rights"] },

  // --- NHÓM 14: MÃ KHÓA GHẾ (SEAT BLOCKS) ---
  { id: "syn_14_1", words: ["Khóa ghế khách ưu tiên / thương mại", "mã H", "Block H", "Z-block"] },
  { id: "syn_14_2", words: ["Khóa ghế do giới hạn tải trọng", "mã P", "Block P", "Payload restriction block"] },
  { id: "syn_14_3", words: ["Khóa ghế do hỏng hóc trang thiết bị", "mã K", "Block K", "Broken seat block", "INOP seat"] },
  { id: "syn_14_4", words: ["Khóa ghế cho tổ bay / tiếp viên", "mã W", "Block W", "Crew block"] },
  { id: "syn_14_5", words: ["Khóa ghế cho khách tạm dừng", "mã T", "Block T", "Transit block"] },
  { id: "syn_14_6", words: ["Khóa ghế để chất hàng hóa / hành lý trên ghế", "mã D", "Block D", "CBBG block"] },
  { id: "syn_14_7", words: ["Ghế dành cho tiếp viên / nhân viên công vụ", "jumpseat", "Jseat", "JS"] },
  { id: "syn_14_8", words: ["Khu vực nghỉ ngơi của tổ bay", "crew rest", "CRC", "Crew Rest Compartment"] },

  // --- NHÓM 15: GIẤY TỜ ĐI ĐƯỜNG, XUẤT NHẬP CẢNH & AN NINH ---
  { id: "syn_15_1", words: ["Giấy tờ đi đường / Giấy tờ du lịch", "GTDL", "Travel Documents", "traveldocs"] },
  { id: "syn_15_2", words: ["Giấy tờ tùy thân", "GTTT", "ID card", "CCCD", "Căn cước công dân", "Passport", "PPT", "hộ chiếu"] },
  { id: "syn_15_3", words: ["Thông tin hành khách nâng cao", "APIS", "API", "IAPI", "APP", "IAPP", "AQQ"] },
  { id: "syn_15_4", words: ["Chỉ thị không cho phép lên tàu bay", "NBD", "No Boarding Directive", "Do Not Board"] },
  { id: "syn_15_5", words: ["Thị thực điện tử / Thư chấp thuận nhập cảnh", "e-Visa", "ETA", "IPA", "In-Principle Approval", "SGAC", "SG Arrival Card"] },
  { id: "syn_15_6", words: ["Định danh điện tử và sinh trắc học", "VNeID", "Biometric", "Autogate", "cửa kiểm soát tự động"] },
  { id: "syn_15_7", words: ["An ninh hàng không / An ninh soi chiếu", "ANHK", "ANSC", "AVSEC", "Aviation Security"] },
  { id: "syn_15_8", words: ["Thẻ miễn trừ trách nhiệm hành lý", "Limited Release tag", "LRT", "thẻ miễn trừ trách nhiệm"] },

  // --- NHÓM 16: CÂN BẰNG TRỌNG TẢI & LÀM TẢI (LOAD CONTROL) ---
  { id: "syn_16_1", words: ["Bảng cân bằng trọng tải", "Loadsheet", "bảng tải", "Weight and Balance sheet", "W&B"] },
  { id: "syn_16_2", words: ["Hướng dẫn chất xếp hầm hàng", "LIR", "Loading Instruction Report", "hướng dẫn chất xếp"] },
  { id: "syn_16_3", words: ["Trọng lượng khai thác cơ bản", "DOW", "Dry Operating Weight", "BOW", "Basic Operating Weight"] },
  { id: "syn_16_4", words: ["Chỉ số khai thác cơ bản", "DOI", "Dry Operating Index", "BOI"] },
  { id: "syn_16_5", words: ["Trọng lượng không nhiên liệu", "ZFW", "Zero Fuel Weight"] },
  { id: "syn_16_6", words: ["Trọng lượng cất cánh", "TOW", "Take-off Weight"] },
  { id: "syn_16_7", words: ["Trọng lượng hạ cánh", "LAW", "Landing Weight", "LW"] },
  { id: "syn_16_8", words: ["Giới hạn trọng lượng không nhiên liệu tối đa", "MZFW", "Maximum Zero Fuel Weight"] },
  { id: "syn_16_9", words: ["Giới hạn trọng lượng cất cánh tối đa", "MTOW", "Maximum Take-off Weight"] },
  { id: "syn_16_10", words: ["Giới hạn trọng lượng hạ cánh tối đa", "MLAW", "Maximum Landing Weight"] },
  { id: "syn_16_11", words: ["Hạn chế tải trọng thương mại", "Payload restriction", "PR", "hạn chế tải"] },
  { id: "syn_16_12", words: ["Vị trí trọng tâm tàu bay", "MAC", "%MAC", "Mean Aerodynamic Chord", "LIZFW", "LITOW", "LILAW"] },
  { id: "syn_16_13", words: ["Chỉnh tải giờ chót", "LMC", "Last Minute Change"] },
  { id: "syn_16_14", words: ["Tải dằn cân bằng tàu bay", "Ballast", "tải dằn", "bao cát dằn"] },

  // --- NHÓM 17: KỸ THUẬT TÀU BAY & HỎNG CABIN ---
  { id: "syn_17_1", words: ["Danh mục thiết bị tối thiểu cho phép khai thác", "MEL", "Minimum Equipment List"] },
  { id: "syn_17_2", words: ["Danh mục sai lệch cấu hình tàu bay", "CDL", "Configuration Deviation List"] },
  { id: "syn_17_3", words: ["Hỏng hóc kỹ thuật / Không hoạt động", "INOP", "Inoperative", "defect", "ADD", "Acceptable Deferred Defect", "hỏng hóc"] },
  { id: "syn_17_4", words: ["Hỏng hóc khoang khách và giải trí", "CAB/IFE defects", "lỗi MHGT", "màn hình giải trí hỏng", "seat INOP", "latch INOP"] },
  { id: "syn_17_5", words: ["Động cơ phụ trên tàu bay", "APU", "Auxiliary Power Unit"] },
  { id: "syn_17_6", words: ["Hệ thống điều hòa không khí tàu bay", "PACK", "Pneumatic Air Conditioning Kit"] },
  { id: "syn_17_7", words: ["Xe khởi động khí nén", "ASU", "Air Starter Unit", "xe khí nén"] },
  { id: "syn_17_8", words: ["Xe cấp điện mặt đất", "GPU", "Ground Power Unit", "xe điện"] },
  { id: "syn_17_9", words: ["Tàu bay nằm đất chờ vật tư kỹ thuật", "AOG", "Aircraft on Ground", "Tech"] },
  { id: "syn_17_10", words: ["Sổ nhật ký kỹ thuật tàu bay", "Tech Log", "Technical Logbook", "AML", "Aircraft Maintenance Log"] },

  // --- NHÓM 18: THIẾT BỊ CHẤT XẾP (ULD) & HÀNG HÓA ---
  { id: "syn_18_1", words: ["Thiết bị chất xếp đơn vị", "ULD", "Unit Load Device", "thùng mâm"] },
  { id: "syn_18_2", words: ["Thùng hàng tàu thân rộng", "AKE", "LD3"] },
  { id: "syn_18_3", words: ["Thùng hàng tàu thân hẹp A320/A321", "AKH", "LD3-45"] },
  { id: "syn_18_4", words: ["Mâm hàng hóa kích thước lớn", "PMC", "PAG", "PLA"] },
  { id: "syn_18_5", words: ["Hầm hàng rời", "Bulk", "hầm 5"] },
  { id: "syn_18_6", words: ["Thư tín / Vật tư nội bộ hãng vận chuyển", "COMAT", "Company Material"] },
  { id: "syn_18_7", words: ["Hàng nguy hiểm / Pin năng lượng", "DG", "Dangerous Goods", "Lithium battery", "pin lithium", "sạc dự phòng", "power bank"] },
  { id: "syn_18_8", words: ["Hài cốt / Thi hài vận chuyển đường hàng không", "HUM", "Human Remains"] },
  { id: "syn_18_9", words: ["Hàng mau hỏng / tươi sống", "PER", "Perishable Cargo"] },
  { id: "syn_18_10", words: ["Hàng giá trị cao / dễ tổn thương", "VAL", "VUN", "Valuable Cargo", "Vulnerable Cargo"] },

  // --- NHÓM 19: ĐIỀU HÀNH BAY & LUỒNG KHÔNG LƯU ---
  { id: "syn_19_1", words: ["Kế hoạch bay ngày", "FPL", "Flight Plan", "CORR FPL", "lịch bay ngày"] },
  { id: "syn_19_2", words: ["Giờ cất cánh tính toán theo luồng không lưu", "CTOT", "Calculated Take-Off Time", "giờ slot không lưu"] },
  { id: "syn_19_3", words: ["Thời gian tàu quay đầu tại sân bay", "Ground time", "GRT", "GT", "thời gian quay đầu"] },
  { id: "syn_19_4", words: ["Điều tiết luồng không lưu", "Flow control", "ATFM", "Air Traffic Flow Management"] },
  { id: "syn_19_5", words: ["Đài kiểm soát không lưu", "ATC", "Air Traffic Control", "không lưu"] },
  { id: "syn_19_6", words: ["Công an Cửa khẩu / Xuất nhập cảnh", "CA CK", "XNC", "IMM", "Immigration"] },
  { id: "syn_19_7", words: ["Hải quan", "HQ", "Customs"] },
  { id: "syn_19_8", words: ["Tài liệu khai thác mặt đất", "GOM", "Ground Operations Manual", "tài liệu gom"] },

  // --- NHÓM 20: VIẾT TẮT VIBER & ĐIỀU HÀNH ASOC ---
  { id: "syn_20_1", words: ["Cán bộ đội", "CBĐ", "Đội trưởng", "Đội phó"] },
  { id: "syn_20_2", words: ["Cán bộ trực điều hành", "CBDTĐH", "CB trực ĐH", "WOD", "Watch Officer on Duty"] },
  { id: "syn_20_3", words: ["Thủ tục viên", "TTV", "Check-in agent", "checkin service", "tổ quầy"] },
  { id: "syn_20_4", words: ["Nhân viên phục vụ đặc biệt", "NV PVĐB"] },
  { id: "syn_20_5", words: ["Nhân viên tài liệu trọng tải", "NV TLTT", "TLTT", "Loadsheet agent"] },
  { id: "syn_20_6", words: ["Bộ phận hành lý thất lạc", "LL", "LNF", "Lost and Found"] },
  { id: "syn_20_7", words: ["Trực ban cảng / Trực ban trưởng", "TBC", "TBCTSN"] },
  { id: "syn_20_8", words: ["Khách nối chuyến ngắn", "Short-con", "Tight conx", "Short connection", "Tight connection"] },
  { id: "syn_20_9", words: ["Phục vụ khách sạn", "PVKS", "hotel", "lưu trú qua đêm"] },

  // --- NHÓM 21: MÃ DELAY IATA ---
  { id: "syn_21_1", words: ["Hạn chế sân bay và không lưu", "AD", "AF", "AG", "AM", "AS", "AT", "AA", "AR", "hạn chế slot"] },
  { id: "syn_21_2", words: ["Hàng hóa và thư tín", "CA", "CC", "CD", "CE", "CI", "CL", "CO", "CP", "CU", "kéo hàng trễ"] },
  { id: "syn_21_3", words: ["Hư hỏng máy bay trong khai thác", "DF", "DG", "chim va", "sét đánh", "va chạm mặt đất"] },
  { id: "syn_21_4", words: ["Hệ thống máy tính EDP", "ED", "EC", "EF", "hỏng hệ thống máy tính"] },
  { id: "syn_21_5", words: ["Hoạt động khai thác và tổ bay", "FP", "FF", "FT", "FS", "FR", "FL", "FA", "FB", "phi công ra tàu muộn", "tiếp viên ra tàu muộn"] },
  { id: "syn_21_6", words: ["Lịch bay Groundtime ngắn", "SG", "Groundtime ngắn"] },
  { id: "syn_21_7", words: ["Hành khách và hành lý", "PD", "PL", "PE", "PO", "PH", "PS", "PC", "PB", "thiếu khách", "chờ tìm khách", "quá tải quầy"] },
  { id: "syn_21_8", words: ["Máy bay về trễ / Nối chuyến", "RC", "RL", "RO", "RS", "RT", "RA", "máy bay về trễ", "chờ khách nối chuyến"] },
  { id: "syn_21_9", words: ["Cung ứng dịch vụ máy bay / Mặt đất", "GD", "GL", "GE", "GS", "GC", "GF", "GB", "GU", "GT", "vệ sinh máy bay chậm", "nạp nhiên liệu chậm", "giao suất ăn muộn", "xe thang"] },
  { id: "syn_21_10", words: ["Kỹ thuật máy bay", "TD", "TM", "TN", "TS", "TA", "TC", "TL", "TV", "hỏng máy bay do kỹ thuật", "bảo dưỡng"] },
  { id: "syn_21_11", words: ["Thời tiết", "WO", "WT", "WR", "WI", "WS", "WG", "thời tiết xấu", "phá băng", "dọn tuyết"] },

  // --- NHÓM 22 & 24: SÂN BAY & MÃ IATA / ICAO ---
  { id: "syn_22_1", words: ["Sân bay Nội Bài (Hà Nội)", "HAN", "NBA", "VVNB", "NIA"] },
  { id: "syn_22_2", words: ["Sân bay Tân Sơn Nhất (TP. Hồ Chí Minh)", "SGN", "TSN", "VVTS", "TIA"] },
  { id: "syn_22_3", words: ["Sân bay Đà Nẵng", "DAD", "VVDN"] },
  { id: "syn_22_4", words: ["Sân bay Cam Ranh (Nha Trang)", "CXR", "VVCR"] },
  { id: "syn_22_5", words: ["Sân bay Phú Quốc", "PQC", "VVPQ"] },
  { id: "syn_22_6", words: ["Sân bay Liên Khương (Đà Lạt)", "DLI", "VVDL"] },
  { id: "syn_22_7", words: ["Sân bay Cát Bi (Hải Phòng)", "HPH", "VVCI"] },
  { id: "syn_22_8", words: ["Sân bay Phú Bài (Huế)", "HUI", "VVPB"] },
  { id: "syn_22_9", words: ["Sân bay Buôn Ma Thuột", "BMV", "VVBM"] },
  { id: "syn_22_10", words: ["Sân bay Cần Thơ", "VCA", "VVCT"] },
  { id: "syn_22_11", words: ["Sân bay Vinh (Nghệ An)", "VII", "VVVH"] },
  { id: "syn_22_12", words: ["Sân bay Vân Đồn (Quảng Ninh)", "VDO", "VVVD"] },
  { id: "syn_22_13", words: ["Sân bay Chu Lai (Quảng Nam)", "VCL", "VVCA"] },
  { id: "syn_22_14", words: ["Sân bay Đồng Hới (Quảng Bình)", "VDH", "VVDH"] },
  { id: "syn_22_15", words: ["Sân bay Thọ Xuân (Thanh Hóa)", "THD", "VVTX"] },
  { id: "syn_22_16", words: ["Sân bay Phù Cát (Quy Nhơn)", "UIH", "VVPC"] },
  { id: "syn_22_17", words: ["Sân bay Tuy Hòa (Phú Yên)", "TBB", "VVTH"] },
  { id: "syn_22_18", words: ["Sân bay Pleiku (Gia Lai)", "PXU", "VVPK"] },
  { id: "syn_22_19", words: ["Sân bay Điện Biên", "DIN", "VVDB"] },
  { id: "syn_22_20", words: ["Sân bay Côn Đảo", "VCS", "VVCS"] },
  { id: "syn_22_21", words: ["Sân bay London Heathrow (Anh)", "LHR", "EGLL"] },
  { id: "syn_22_22", words: ["Sân bay Frankfurt am Main (Đức)", "FRA", "EDDF"] },
  { id: "syn_22_23", words: ["Sân bay Paris Charles de Gaulle (Pháp)", "CDG", "LFPG"] },
  { id: "syn_22_24", words: ["Sân bay Seoul Incheon (Hàn Quốc)", "ICN", "RKSI"] },
  { id: "syn_22_25", words: ["Sân bay Tokyo Narita (Nhật Bản)", "NRT", "RJAA"] },
  { id: "syn_22_26", words: ["Sân bay Tokyo Haneda (Nhật Bản)", "HND", "RJTT"] },
  { id: "syn_22_27", words: ["Sân bay Singapore Changi", "SIN", "WSSS"] },
  { id: "syn_22_28", words: ["Sân bay Bangkok Suvarnabhumi (Thái Lan)", "BKK", "VTBS"] },
  { id: "syn_22_29", words: ["Sân bay Sydney Kingsford Smith (Úc)", "SYD", "YSSY"] },
  { id: "syn_22_30", words: ["Sân bay Melbourne Tullamarine (Úc)", "MEL", "YMML"] },
  { id: "syn_22_31", words: ["Sân bay San Francisco (Mỹ)", "SFO", "KSFO"] },

  // --- NHÓM 23: NHÀ GA TÂN SƠN NHẤT ---
  { id: "syn_23_1", words: ["Nhà ga Quốc nội T1 (SGN)", "T1", "ga T1", "nhà ga T1", "quốc nội T1"] },
  { id: "syn_23_2", words: ["Nhà ga Quốc tế T2 (SGN)", "T2", "ga T2", "nhà ga T2", "quốc tế T2"] },
  { id: "syn_23_3", words: ["Nhà ga Quốc nội T3 (SGN)", "T3", "ga T3", "nhà ga T3", "quốc nội T3"] },
  { id: "syn_23_4", words: ["Khu vực làm thủ tục / Quầy check-in", "quầy", "counter", "check-in", "island", "đảo quầy", "quầy C", "quầy ưu tiên"] },
  { id: "syn_23_5", words: ["Khu vực cửa khởi hành / Ra tàu bay", "gate", "cửa khởi hành", "cửa ra tàu", "boarding gate", "phòng chờ ra tàu", "gate service", "tổ cửa"] },
  { id: "syn_23_6", words: ["Giao nhận ca trực & Briefing chuyến bay", "giao ca", "nhận ca", "bàn giao ca", "briefing", "BF", "họp ca", "chuyển giao ca"] },

  // --- NHÓM 25: HÃNG HÀNG KHÔNG & PREFIX VÉ ---
  { id: "syn_25_1", words: ["Air France", "AF", "AFR", "057"] },
  { id: "syn_25_2", words: ["KLM Royal Dutch Airlines", "KL", "KLM", "074"] },
  { id: "syn_25_3", words: ["Korean Air", "KE", "KAL", "180"] },
  { id: "syn_25_4", words: ["China Airlines", "CI", "CAL", "297"] },
  { id: "syn_25_5", words: ["China Eastern Airlines", "MU", "CES", "781"] },
  { id: "syn_25_6", words: ["China Southern Airlines", "CZ", "CSN", "784"] },
  { id: "syn_25_7", words: ["Delta Air Lines", "DL", "DAL", "006"] },
  { id: "syn_25_8", words: ["All Nippon Airways (ANA)", "NH", "ANA", "205"] },
  { id: "syn_25_9", words: ["Japan Airlines (JAL)", "JL", "JAL", "131"] },
  { id: "syn_25_10", words: ["Cathay Pacific", "CX", "CPA", "160"] },
  { id: "syn_25_11", words: ["Singapore Airlines", "SQ", "SIA", "618"] },
  { id: "syn_25_12", words: ["Thai Airways International", "TG", "THA", "217"] },
  { id: "syn_25_13", words: ["Malaysia Airlines", "MH", "MAS", "232"] },
  { id: "syn_25_14", words: ["Emirates", "EK", "UAE", "176"] },
  { id: "syn_25_15", words: ["Qatar Airways", "QR", "QTR", "157"] },
  { id: "syn_25_16", words: ["United Airlines", "UA", "UAL", "016"] },
  { id: "syn_25_17", words: ["VietJet Air", "VJ", "VJC", "Vietjet"] },
  { id: "syn_25_18", words: ["Bamboo Airways", "QH", "BAV", "265"] },

  // --- NHÓM 26: CÂU LỆNH AMADEUS DCS (CM), RESERVATION & TICKETING ---
  { id: "syn_26_1", words: ["Danh sách hành khách chuyến bay trên Amadeus CM", "LP", "LPA", "LPN", "danh sách khách CM"] },
  { id: "syn_26_2", words: ["Tìm kiếm hành khách theo điều kiện trên CM", "LPC", "tìm khách LPC", "lọc danh sách CM"] },
  { id: "syn_26_3", words: ["Xem chi tiết hồ sơ hành khách trên CM", "FQ", "FQQ", "xem hồ sơ CM"] },
  { id: "syn_26_4", words: ["Cập nhật thông tin hộ chiếu / giấy tờ trên CM", "DFD", "cập nhật docs CM", "sửa giấy tờ CM"] },
  { id: "syn_26_5", words: ["Hủy check-in / Hủy lên tàu trên CM", "CNL check-in", "hủy thủ tục CM", "offload CM"] },
  { id: "syn_26_6", words: ["Mở lại chuyến bay / Đóng chuyến bay trên CM", "FLOP", "FLCL", "mở chuyến CM", "đóng chuyến CM"] },
  { id: "syn_26_7", words: ["Hiển thị lịch bay / Chuyến bay trên Amadeus", "AN", "TN", "SN", "tra lịch bay 1A"] },
  { id: "syn_26_8", words: ["Mở hồ sơ đặt chỗ (PNR) theo mã / tên / chuyến", "RT", "RTN", "mở PNR", "hiển thị booking"] },
  { id: "syn_26_9", words: ["Lưu hồ sơ đặt chỗ trên Amadeus", "ET", "ER", "IG", "lưu PNR", "bỏ qua thay đổi"] },
  { id: "syn_26_10", words: ["Xem mặt vé điện tử / Tờ vé", "TWD", "TWD/TKT", "xem mặt vé", "hiển thị vé điện tử"] },
  { id: "syn_26_11", words: ["Xuất vé điện tử trên Amadeus", "TTP", "xuất vé", "ticketing"] },
  { id: "syn_26_12", words: ["Hoàn vé / Tính hoàn vé trên Amadeus", "TRF", "TRF/I", "hoàn vé 1A"] },
  { id: "syn_26_13", words: ["Hủy vé trong ngày (Void) trên Amadeus", "TRDC", "void vé 1A"] },
  { id: "syn_26_14", words: ["Tra cứu quy tắc giá vé / Hành lý / Điều kiện vé", "FQD", "FQN", "FQP", "tra giá vé", "tra luật vé"] },
  { id: "syn_26_15", words: ["Nhắn tin / Gửi điện văn nghiệp vụ qua hệ thống", "TETD", "RM", "OSI", "SSR", "nhắn tin PNR"] },

  // --- NHÓM 27: MÃ SUẤT ĂN ĐẶC BIỆT (SPML CODES) ---
  { id: "syn_27_1", words: ["Suất ăn chay nghiêm ngặt (không trứng, sữa, mật ong)", "VGML", "Vegetarian Vegan Meal", "ăn chay trường"] },
  { id: "syn_27_2", words: ["Suất ăn chay có trứng và sữa", "VLML", "Vegetarian Lacto-Ovo Meal", "ăn chay trứng sữa"] },
  { id: "syn_27_3", words: ["Suất ăn chay kiểu Ấn Độ", "AVML", "Asian Vegetarian Meal", "chay Ấn Độ"] },
  { id: "syn_27_4", words: ["Suất ăn chay kiểu phương Đông / Phật giáo", "VOML", "Vegetarian Oriental Meal", "chay Phật giáo"] },
  { id: "syn_27_5", words: ["Suất ăn chay kiểu Hindu", "HNML", "Hindu Meal", "ăn chay Hindu"] },
  { id: "syn_27_6", words: ["Suất ăn theo quy định Hồi giáo (Halal)", "MOML", "Muslim Meal", "suất ăn Halal"] },
  { id: "syn_27_7", words: ["Suất ăn theo quy định Do Thái (Kosher)", "KSML", "Kosher Meal", "suất ăn Kosher"] },
  { id: "syn_27_8", words: ["Suất ăn trẻ em (2 đến dưới 12 tuổi)", "CHML", "Child Meal", "suất ăn trẻ em"] },
  { id: "syn_27_9", words: ["Suất ăn / Sữa / Đồ ăn dặm cho trẻ sơ sinh", "BBML", "Baby Meal", "suất ăn em bé"] },
  { id: "syn_27_10", words: ["Suất ăn ít chất béo / Ít cholesterol", "LFML", "Low Fat Meal", "ăn ít béo"] },
  { id: "syn_27_11", words: ["Suất ăn ít muối / Không muối", "LSML", "NLML", "Low Salt Meal", "No Salt Meal", "ăn nhạt"] },
  { id: "syn_27_12", words: ["Suất ăn cho người tiểu đường", "DBML", "Diabetic Meal", "ăn tiểu đường"] },
  { id: "syn_27_13", words: ["Suất ăn không chứa Gluten", "GFML", "Gluten Free Meal", "không gluten"] },
  { id: "syn_27_14", words: ["Suất ăn hải sản", "SFML", "Seafood Meal", "ăn hải sản"] },
  { id: "syn_27_15", words: ["Suất ăn trái cây", "FPML", "Fruit Platter Meal", "ăn trái cây"] },
  { id: "syn_27_16", words: ["Suất ăn mềm / Dễ tiêu hóa", "BLML", "Bland Meal", "ăn mềm"] },

  // --- NHÓM 28: PIN LITHIUM / SẠC DỰ PHÒNG & HÀNG NGUY HIỂM (DG) ---
  { id: "syn_28_1", words: ["Sạc dự phòng / Pin lithium rời", "sạc dự phòng", "pin dự phòng", "powerbank", "power bank", "pin lithium rời", "không ký gửi sạc dự phòng"] },
  { id: "syn_28_2", words: ["Công suất pin tính theo Wh (Watt-hour)", "Wh", "watt-hour", "mAh sang Wh", "100Wh", "160Wh"] },
  { id: "syn_28_3", words: ["Vật sắc nhọn / Dao kéo / Dụng cụ nguy hiểm", "vật sắc nhọn", "dao kéo", "kéo cắt", "dũa móng", "vật dụng nguy hiểm"] },
  { id: "syn_28_4", words: ["Chất lỏng / Gel / Bình xịt lên tàu bay", "chất lỏng", "100ml", "LAGs", "liquid aerosol gel", "mỹ phẩm dạng lỏng", "nước mắm"] },
  { id: "syn_28_5", words: ["Bật lửa / Diêm trên người hoặc hành lý", "bật lửa", "hộp quẹt", "diêm", "lighter", "matches"] },
  { id: "syn_28_6", words: ["Đá khô (Dry Ice - UN 1845)", "đá khô", "dry ice", "UN 1845", "băng khô"] },
  { id: "syn_28_7", words: ["Bình oxy cá nhân / Thiết bị y tế có pin", "POC", "Portable Oxygen Concentrator", "thiết bị y tế có pin", "xe lăn pin lithium"] },

  // --- NHÓM 29: XUẤT NHẬP CẢNH, TIMATIC & RỦI RO NHẬP CẢNH ---
  { id: "syn_29_1", words: ["Hệ thống tra cứu quy định xuất nhập cảnh và visa", "Timatic", "tra visa", "kiểm tra điều kiện nhập cảnh", "yêu cầu visa"] },
  { id: "syn_29_2", words: ["Khách bị từ chối nhập cảnh tại sân bay đến", "INAD", "Inadmissible Passenger", "khách trả về"] },
  { id: "syn_29_3", words: ["Vé khứ hồi hoặc vé rời khỏi nước sở tại", "onward ticket", "return ticket", "vé chiều về", "vé đi tiếp"] },
  { id: "syn_29_4", words: ["Hiệu lực hộ chiếu tối thiểu", "hiệu lực hộ chiếu", "hộ chiếu còn hạn", "6 tháng", "3 tháng"] },
  { id: "syn_29_5", words: ["Rủi ro nhập cảnh trái phép / Hồ sơ bất thường", "nhập cảnh trái phép", "rủi ro XNC", "vé mua sát giờ", "one-way risk", "hồ sơ nghi vấn"] },

  // --- NHÓM 30: PHỤC VỤ KHÁCH CHẬM/HỦY (IRROPS), GIẢI TỎA & BỒI THƯỜNG ---
  { id: "syn_30_1", words: ["Phục vụ ăn uống cho khách chậm / hủy chuyến", "phục vụ ăn", "voucher ăn", "suất ăn giải tỏa", "nước uống"] },
  { id: "syn_30_2", words: ["Phục vụ lưu trú khách sạn cho khách chậm / hủy chuyến", "phục vụ khách sạn", "PVKS", "hotel", "lưu trú qua đêm", "xe đưa đón khách sạn"] },
  { id: "syn_30_3", words: ["Chuyển đổi hành trình / Đưa khách sang chuyến khác", "chuyển chuyến", "rebooking", "rerouting", "chuyển hãng khác", "FIM"] },
  { id: "syn_30_4", words: ["Bồi thường ứng trước không hoàn lại theo quy định", "bồi thường ứng trước", "bồi thường chậm hủy chuyến", "mức bồi thường"] },
  { id: "syn_30_5", words: ["Xác nhận chậm chuyến / Hủy chuyến cho hành khách", "giấy xác nhận chậm chuyến", "giấy xác nhận hủy chuyến", "xác nhận delay"] }
];

// ============================================================================
// 1. QUẢN LÝ TRẠNG THÁI HỆ THỐNG TRUNG TÂM (STATE)
// ============================================================================
export const state = {
  allDocuments: [],
  avgPageLengthGlobal: 1200,
  totalPagesGlobal: 1,

  customFolders: ["Tài liệu chung", "Quy trình nghiệp vụ", "Công văn - Triển khai"],
  openFoldersState: new Set(),
  currentSelectedFolder: "ALL",
  selectedDocIdInTree: null,
  docIdPendingMove: null,
  isMobileTreeCollapsed: false,

  customTags: ["PHM", "Bản trích", "Chỉ đạo khẩn", "Quy trình SOP", "Checklist tra nhanh", "Thông báo nghiệp vụ"],
  currentSelectedTags: new Set(["ALL"]),
  currentSelectedTag: "ALL",

  // Tự động nạp bộ từ điển 30 nhóm chuyên sâu
  customSynonyms: JSON.parse(JSON.stringify(DEFAULT_AVIATION_SYNONYMS)),

  currentUserRole: null,

  currentSearchMatchedDocsMap: new Map(),
  activeRankedMatchedPages: [],

  uploadFilesQueue: [],
  editingPostDocId: null,
  uploadSessionCounter: 0,
  activeUploadSessionId: 0,
  saveAbortRequested: false,

  activeViewerBlobUrls: [],
  activeViewerDoc: null,
  activeViewerFileItem: null,
  activeDocZoom: 1.0,
  isRawTextMode: false,

  selectedAnnotationState: null
};

// 2. Kiểm tra quyền Admin
export function isAdmin() {
  return Boolean(auth.currentUser && state.currentUserRole === 'admin');
}

// 3. Tra cứu nhanh toàn bộ biến thể đồng nghĩa (Hỗ trợ cả có dấu và không dấu)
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

// 4. Cập nhật Từ điển đồng nghĩa
export function updateCustomSynonyms(newList) {
  if (Array.isArray(newList)) {
    state.customSynonyms = newList;
    safeSetLocal('my_custom_synonyms_v42', JSON.stringify(state.customSynonyms));
  }
}

// 5. Quản lý Đa Thẻ lọc (Multi-tag Filter)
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

// 6. Khôi phục dữ liệu từ bộ nhớ máy người dùng
try {
  const localSavedFolders = safeGetLocal('my_custom_folders_v42');
  if (localSavedFolders) {
    const parsed = JSON.parse(localSavedFolders);
    if (Array.isArray(parsed) && parsed.length > 0) {
      state.customFolders = parsed;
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
      // Hợp nhất bản lưu cục bộ với bộ từ điển 30 nhóm chuẩn mới
      const existingIds = new Set(parsed.map(g => g.id));
      const combined = [...parsed];
      DEFAULT_AVIATION_SYNONYMS.forEach(grp => {
        if (!existingIds.has(grp.id)) {
          combined.push(grp);
        }
      });
      state.customSynonyms = combined;
    }
  }
} catch (e) {}
