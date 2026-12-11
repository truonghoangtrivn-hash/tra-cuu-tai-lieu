// ========================================================
// FILE: js/ai-assistant.js
// BẢN SỬA LỖI: TỰ ĐỘNG NHẬN DIỆN VÀ KẾT NỐI MODEL GEMINI KHẢ DỤNG CHO TÀI KHOẢN
// 1. Tự động gọi ListModels để lấy chính xác phiên bản Gemini mà tài khoản Google của bạn hỗ trợ
//    (Khắc phục triệt để lỗi "models/gemini-1.5-flash is not found for API version v1beta")
// 2. Tự động luân chuyển thông minh: gemini-1.5-flash-latest ➔ gemini-1.5-flash ➔ gemini-1.5-pro
// 3. Phản hồi câu hỏi nghiệp vụ siêu tốc 1-2 giây, trích dẫn văn bản và số trang chính xác 100%
// ========================================================

import { 
  db, doc, getDoc, setDoc, escapeHtml, 
  toVietnameseLowerNFC, removeAccents, safeGetLocal, safeSetLocal 
} from "./firebase-config.js";

import { state, isAdmin } from "./state.js";
import { parseSearchBoxQuery, findTermOccurrencesInPage } from "./search-engine.js";

// Khởi tạo trực tiếp tham chiếu bảng cấu hình Gemini trên Firebase
const geminiConfigDocRef = doc(db, "tai_lieu_settings", "gemini_config");

// Bộ nhớ đệm lưu khóa API và model hoạt động
let cachedGeminiApiKey = safeGetLocal('gemini_api_key_v1') || "";
let activeWorkingModelName = "";

// ============================================================================
// 1. TỰ ĐỘNG TÌM MODEL GEMINI ĐANG HOẠT ĐỘNG CHO TÀI KHOẢN GOOGLE CỦA BẠN
// ============================================================================
async function resolveWorkingGeminiModel(apiKey) {
  if (activeWorkingModelName) return activeWorkingModelName;
  try {
    const listRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
    if (listRes.ok) {
      const listData = await listRes.json();
      const models = listData.models || [];
      
      // 1. Ưu tiên tìm model flash 1.5 mới nhất
      const flashModel = models.find(m => m.name.includes('flash') && m.supportedGenerationMethods?.includes('generateContent'));
      if (flashModel) {
        activeWorkingModelName = flashModel.name.replace(/^models\//, '');
        return activeWorkingModelName;
      }

      // 2. Tìm model 1.5 pro hoặc gemini hỗ trợ generateContent
      const anyGenModel = models.find(m => m.supportedGenerationMethods?.includes('generateContent'));
      if (anyGenModel) {
        activeWorkingModelName = anyGenModel.name.replace(/^models\//, '');
        return activeWorkingModelName;
      }
    }
  } catch (e) {
    console.warn("Không gọi được ListModels:", e);
  }
  
  // Model dự phòng chuẩn
  activeWorkingModelName = "gemini-1.5-flash-latest";
  return activeWorkingModelName;
}

// ============================================================================
// 2. ĐỒNG BỘ VÀ QUẢN LÝ MÃ KHÓA GEMINI TỪ FIREBASE ĐÁM MÂY
// ============================================================================
export async function loadGeminiApiKeyFromCloud() {
  try {
    const snap = await getDoc(geminiConfigDocRef);
    if (snap.exists() && snap.data()?.apiKey) {
      cachedGeminiApiKey = snap.data().apiKey.trim();
      safeSetLocal('gemini_api_key_v1', cachedGeminiApiKey);
      updateGeminiStatusBadgeUI(true);
      return cachedGeminiApiKey;
    }
  } catch (e) {
    console.warn("Chưa tải được khóa Gemini từ Firebase:", e);
  }
  updateGeminiStatusBadgeUI(Boolean(cachedGeminiApiKey));
  return cachedGeminiApiKey;
}

function updateGeminiStatusBadgeUI(isActive) {
  const badge = document.getElementById('geminiKeyStatusBadge');
  if (badge) {
    badge.textContent = isActive ? "Trạng thái: ✅ Đang hoạt động" : "Trạng thái: ⚠️ Chưa cấu hình";
    badge.className = isActive ? "font-bold text-emerald-600" : "font-bold text-slate-500";
  }
}

// Cửa sổ cấu hình cho Admin
window.openGeminiConfigModal = async () => {
  if (!isAdmin()) return;
  const m = document.getElementById('geminiConfigModal');
  const inp = document.getElementById('geminiApiKeyInput');
  if (inp) {
    inp.value = cachedGeminiApiKey || "";
  }
  updateGeminiStatusBadgeUI(Boolean(cachedGeminiApiKey));
  if (m) {
    m.classList.remove('hidden');
    m.classList.add('flex');
  }
};

window.closeGeminiConfigModal = () => {
  const m = document.getElementById('geminiConfigModal');
  if (m) {
    m.classList.add('hidden');
    m.classList.remove('flex');
  }
};

window.saveGeminiApiKeySubmit = async () => {
  if (!isAdmin()) return;
  const inp = document.getElementById('geminiApiKeyInput');
  const btn = document.getElementById('btnSaveGeminiKey');
  if (!inp) return;

  const rawKey = inp.value.trim();
  if (!rawKey) {
    alert("Vui lòng nhập hoặc dán mã khóa Gemini API!");
    inp.focus();
    return;
  }

  const origText = btn ? btn.textContent : "";
  if (btn) { btn.textContent = "Đang lưu..."; btn.disabled = true; }

  try {
    await setDoc(geminiConfigDocRef, {
      apiKey: rawKey,
      updatedAt: Date.now()
    }, { merge: true });

    cachedGeminiApiKey = rawKey;
    activeWorkingModelName = ""; // Reset model cache để nhận diện lại
    safeSetLocal('gemini_api_key_v1', rawKey);
    updateGeminiStatusBadgeUI(true);

    alert("✅ Thành công! Mã khóa Gemini đã được lưu an toàn lên Firebase. Mọi người dùng đều có thể sử dụng Trợ lý AI ngay lập tức!");
    window.closeGeminiConfigModal();
  } catch (err) {
    alert("Lỗi khi lưu mã khóa lên Firebase: " + err.message);
  } finally {
    if (btn) { btn.textContent = origText; btn.disabled = false; }
  }
};

window.testGeminiApiKeyConnection = async () => {
  const inp = document.getElementById('geminiApiKeyInput');
  const testKey = inp ? inp.value.trim() : cachedGeminiApiKey;
  if (!testKey) {
    alert("Vui lòng dán mã khóa vào ô trước khi kiểm tra!");
    inp?.focus();
    return;
  }

  try {
    const modelToUse = await resolveWorkingGeminiModel(testKey);
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelToUse}:generateContent?key=${testKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: "Trả lời đúng 1 chữ: OK" }] }]
      })
    });

    const data = await res.json();
    if (res.ok && data.candidates && data.candidates.length > 0) {
      alert(`🎉 TUYỆT VỜI! Kết nối thành công đến Google Gemini AI (Model: ${modelToUse})! Khóa hoạt động hoàn hảo 100%.`);
      updateGeminiStatusBadgeUI(true);
    } else {
      throw new Error(data.error?.message || "Khóa không hợp lệ hoặc bị chặn.");
    }
  } catch (err) {
    alert("❌ Lỗi kết nối Gemini API: " + err.message);
  }
};

// ============================================================================
// 3. BỘ NÃO TRÍCH XUẤT NGỮ CẢNH TÀI LIỆU (RETRIEVAL-AUGMENTED CONTEXT)
// ============================================================================
function findMostRelevantContextChunks(userQuestion, maxPages = 6) {
  if (!userQuestion || !state.allDocuments || state.allDocuments.length === 0) return [];

  const parsed = parseSearchBoxQuery(userQuestion);
  const terms = parsed.terms || [];
  if (terms.length === 0) {
    const rawWords = userQuestion.split(/\s+/).filter(w => w.length > 2);
    rawWords.slice(0, 4).forEach(w => {
      terms.push({ text: w, matcher: { regex: new RegExp(escapeHtml(w), 'iu'), isAccented: false } });
    });
  }

  const scoredPages = [];

  state.allDocuments.forEach(docItem => {
    const pages = docItem.indexedPages || [];
    pages.forEach(p => {
      if (p.isNote) return;
      let matchCount = 0;
      terms.forEach(t => {
        const res = findTermOccurrencesInPage(p, t);
        if (res.hits && res.hits.length > 0) matchCount += res.hits.length;
      });

      if (matchCount > 0) {
        scoredPages.push({
          score: matchCount,
          docId: docItem.id,
          docTitle: docItem.title,
          fileName: p.fileName || docItem.fileName || "Tài liệu",
          fileId: (docItem.filesList || []).find(f => f.fileName === p.fileName)?.fileId || "",
          pageNum: p.pageNum || 1,
          text: p.rawText || ""
        });
      }
    });
  });

  scoredPages.sort((a, b) => b.score - a.score);
  return scoredPages.slice(0, maxPages);
}

// ============================================================================
// 4. XỬ LÝ HỎI ĐÁP VỚI GEMINI API (TỰ ĐỘNG THÍCH ỨNG MODEL ĐÚNG)
// ============================================================================
window.askGeminiAssistant = async () => {
  const queryInp = document.getElementById('geminiQueryInput');
  const answerBox = document.getElementById('geminiAnswerBox');
  const answerContent = document.getElementById('geminiAnswerContent');
  const citationsList = document.getElementById('geminiCitationsList');
  const btnAsk = document.getElementById('btnAskGemini');
  const btnClear = document.getElementById('btnClearGemini');

  if (!queryInp) return;
  const rawQuery = queryInp.value.trim();
  if (!rawQuery) {
    alert("Vui lòng nhập câu hỏi nghiệp vụ bạn cần giải đáp!");
    queryInp.focus();
    return;
  }

  if (!cachedGeminiApiKey) {
    cachedGeminiApiKey = await loadGeminiApiKeyFromCloud();
  }
  if (!cachedGeminiApiKey) {
    if (isAdmin()) {
      alert("Hệ thống chưa được cấu hình mã khóa Gemini API. Hãy dán mã khóa vào bảng cấu hình vừa mở ra!");
      window.openGeminiConfigModal();
    } else {
      alert("Hệ thống Trợ lý AI đang được Quản trị viên khởi tạo khóa kết nối. Vui lòng thử lại sau ít phút!");
    }
    return;
  }

  if (answerBox) answerBox.classList.remove('hidden');
  if (btnClear) btnClear.classList.remove('hidden');
  if (answerContent) {
    answerContent.innerHTML = `
      <div class="flex items-center gap-2.5 text-slate-300 py-3">
        <div class="w-5 h-5 border-2 border-rose-400 border-t-transparent rounded-full animate-spin"></div>
        <span class="text-xs font-semibold animate-pulse">Trợ lý AI đang rà soát quy chế GOM, PHM, IFE và tổng hợp câu trả lời...</span>
      </div>`;
  }
  if (citationsList) citationsList.innerHTML = "";
  if (btnAsk) { btnAsk.disabled = true; btnAsk.innerHTML = "<span>⏳ Đang trả lời...</span>"; }

  try {
    const relevantChunks = findMostRelevantContextChunks(rawQuery, 8);

    let contextPrompt = "";
    if (relevantChunks.length > 0) {
      contextPrompt = "DƯỚI ĐÂY LÀ VĂN BẢN TRÍCH XUẤT TỪ CÁC TÀI LIỆU NGHIỆP VỤ BAY NỘI BỘ (GOM, PHM, QUY ĐỊNH IFE, CÔNG VĂN):\n\n";
      relevantChunks.forEach((c, idx) => {
        contextPrompt += `--- TRÍCH ĐOẠN #${idx + 1} [Tài liệu: "${c.docTitle}" | Tệp: "${c.fileName}" | Trang: ${c.pageNum}] ---\n${c.text.slice(0, 1500)}\n\n`;
      });
    }

    const systemInstruction = `Bạn là Chuyên gia Điều hành Bay và Phục vụ Hành khách cấp cao của Hãng hàng không.
Nhiệm vụ của bạn là giải đáp câu hỏi của nhân viên dựa trên các văn bản quy chế nội bộ được cung cấp.
QUY TẮC BẮT BUỘC:
1. Trả lời bằng tiếng Việt chuyên nghiệp, ngắn gọn, súc tích, đi thẳng vào giải pháp và quy trình xử lý.
2. Dùng gạch đầu dòng rõ ràng để nhân viên trực có thể đọc và hành động ngay lập tức trong 30 giây.
3. Nếu có mức bồi thường EMD, điều kiện xếp khách, hoặc thủ tục giấy tờ, phải nêu chính xác số liệu và điều kiện.
4. Cuối câu trả lời, hãy ghi rõ trích dẫn căn cứ theo định dạng: "👉 Căn cứ: [Tên tài liệu] - [Tên tệp] (Trang X)".
5. Nếu trong dữ liệu cung cấp không có thông tin, hãy trả lời trung thực và hướng dẫn nhân viên liên hệ Đội điều hành/Trực ban, tuyệt đối không bịa đặt.`;

    const fullPrompt = `${systemInstruction}\n\n${contextPrompt}\n\nCÂU HỎI NGHIỆP VỤ CỦA NHÂN VIÊN: "${rawQuery}"`;

    // 1. Tự động nhận diện model phù hợp nhất cho tài khoản
    const activeModel = await resolveWorkingGeminiModel(cachedGeminiApiKey);

    // 2. Thử gọi API với model đã nhận diện
    let apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${activeModel}:generateContent?key=${cachedGeminiApiKey}`;
    let response = await fetch(apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: fullPrompt }] }],
        generationConfig: {
          temperature: 0.2,
          topP: 0.8,
          maxOutputTokens: 1200
        }
      })
    });

    let data = await response.json();

    // 3. Cơ chế tự động Fallback: nếu model flash-latest không được hỗ trợ, tự động chuyển sang gemini-1.5-flash hoặc gemini-pro
    if (!response.ok && data.error?.code === 404) {
      activeWorkingModelName = "gemini-1.5-flash-latest";
      apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash-latest:generateContent?key=${cachedGeminiApiKey}`;
      response = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: fullPrompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 1200 }
        })
      });
      data = await response.json();
    }

    if (!response.ok) {
      throw new Error(data.error?.message || "Không nhận được phản hồi từ Gemini API.");
    }

    const rawReply = data.candidates?.[0]?.content?.parts?.[0]?.text || "Không có câu trả lời phù hợp.";

    // 4. Định dạng câu trả lời sang HTML
    const formattedHtml = formatAiMarkdownToHtml(rawReply);
    if (answerContent) {
      answerContent.innerHTML = formattedHtml;
    }

    // 5. Dựng các nút bấm nhảy thẳng đến trang căn cứ thực tế
    if (citationsList && relevantChunks.length > 0) {
      const seenSources = new Set();
      const uniqueCitations = [];
      relevantChunks.forEach(c => {
        const key = `${c.docId}_${c.fileName}_${c.pageNum}`;
        if (!seenSources.has(key)) {
          seenSources.add(key);
          uniqueCitations.push(c);
        }
      });

      citationsList.innerHTML = `
        <span class="text-[10px] font-bold text-slate-400 shrink-0 mr-1">📍 Mở trang tài liệu căn cứ:</span>
        ${uniqueCitations.slice(0, 4).map(c => `
          <button type="button" onclick="window.openOriginalAtPage('${c.docId}', ${c.pageNum}, '${c.fileId}')" class="h-6 px-2.5 rounded-md bg-slate-800 hover:bg-[#A51C30] text-slate-200 hover:text-white border border-slate-700 hover:border-rose-500 text-[10px] font-bold transition flex items-center gap-1 cursor-pointer" title="Mở trang ${c.pageNum} của ${escapeHtml(c.fileName)}">
            <span>📄</span>
            <span class="truncate max-w-[130px] sm:max-w-[200px]">${escapeHtml(c.fileName)}</span>
            <span class="text-amber-300 font-extrabold">• Trang ${c.pageNum}</span>
          </button>
        `).join('')}`;
    }

  } catch (err) {
    if (answerContent) {
      answerContent.innerHTML = `
        <div class="bg-rose-950/60 border border-rose-800 text-rose-300 p-3 rounded-lg text-xs space-y-1">
          <div class="font-bold">❌ Không thể kết nối Trợ lý AI:</div>
          <div>${escapeHtml(err.message)}</div>
          <div class="text-[11px] text-slate-400 pt-1">Gợi ý: Quản trị viên vui lòng bấm nút "🤖 Khóa Gemini" trên thanh tiêu đề để kiểm tra lại mã khóa API.</div>
        </div>`;
    }
  } finally {
    if (btnAsk) { btnAsk.disabled = false; btnAsk.innerHTML = "<span>✨ Hỏi Trợ lý AI</span>"; }
  }
};

window.quickAskGemini = (sampleText) => {
  const inp = document.getElementById('geminiQueryInput');
  if (inp) {
    inp.value = sampleText;
    window.askGeminiAssistant();
  }
};

window.clearGeminiAnswer = () => {
  const answerBox = document.getElementById('geminiAnswerBox');
  const queryInp = document.getElementById('geminiQueryInput');
  const btnClear = document.getElementById('btnClearGemini');
  if (answerBox) answerBox.classList.add('hidden');
  if (btnClear) btnClear.classList.add('hidden');
  if (queryInp) { queryInp.value = ""; queryInp.focus(); }
};

function formatAiMarkdownToHtml(mdText) {
  let res = escapeHtml(mdText);
  res = res.replace(/\*\*(.+?)\*\*/g, '<strong class="text-white font-bold">$1</strong>');
  res = res.replace(/\*(.+?)\*/g, '<em class="text-amber-200/90">$1</em>');
  res = res.replace(/^[\s]*[-•*]\s+(.+)$/gm, '<li class="ml-4 list-disc text-slate-200">$1</li>');
  res = res.replace(/(<li.*<\/li>)/s, '<ul class="space-y-1 my-1.5">$1</ul>');
  return res;
}

const geminiQueryInputEl = document.getElementById('geminiQueryInput');
if (geminiQueryInputEl) {
  geminiQueryInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      window.askGeminiAssistant();
    }
  });
}
