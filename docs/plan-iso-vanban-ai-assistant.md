# Kế hoạch triển khai Session sau — Trợ lý AI Gemini (Voice + Chat) cho Module ISO & Văn bản

> **Rule bắt buộc đọc trước khi code**: `.claude/rules/33-iso-vanban-ai-assistant.md`
> **Trạng thái**: Sẵn sàng duyệt & triển khai ở session tiếp theo (chưa sửa code).

---

## 1. Mục tiêu sản phẩm

Xây dựng **Trợ lý AI Gemini (hỗ trợ cả Giọng nói tiếng Việt và Tin nhắn)** gắn trực tiếp trong 2 module **ISO** và **Văn bản nội bộ**, giúp lãnh đạo, Ban ISO, đánh giá viên và nhân viên tra cứu số liệu tức thì và xuất/tải hồ sơ hàng loạt chỉ bằng 1 câu nói hoặc 1 tin nhắn tự nhiên:

- *"Lọc giúp tôi tất cả mẫu F11 tháng 11 năm 2026 và download về máy"* → Lọc đúng `iso_generated_records` theo quyền user, hiển thị tóm tắt danh sách + nút **Tải ngay N phiếu F11 (ZIP)** (chia sẵn thư mục theo mã biểu mẫu).
- *"Có bao nhiêu tài liệu của nhà máy chế biến đang hết hiệu lực?"* → Đếm chính xác 100% từ DB theo quyền xem `canSeeIsoDocInLibrary` (`NMCB` + `het_hieu_luc`) kèm danh sách tài liệu & link mở chi tiết.
- *"Tài liệu NMCB-QT77 còn ai chưa xem?"* → Kiểm tra `iso_distribution_recipients`, liệt kê người chưa xem + nút **Gửi nhắc nhở ngay** (chỉ hiện nếu user có quyền phân phối/phê duyệt tài liệu đó).
- *"Thống kê các văn bản nội bộ của phòng KHXD đã duyệt trong quý 4"* → Lọc đúng phạm vi RLS `gioi_han` của người hỏi.

---

## 2. Kiến trúc tổng thể (Gemini Function Calling + Dual Voice)

```mermaid
flowchart LR
  U["Người dùng (Voice / Text)"] --> UI["DocAiAssistantWidget\n(IsoShell & DocumentsShell)"]
  UI -->|"Web Speech API (vi-VN)\nhoặc Audio Base64 fallback"| API["POST /api/ai/doc-assistant\n(requireAuthUser + factoryId)"]
  API -->|"REST API + Function Declarations\n(gemini-2.5-flash)"| G["Google Gemini API"]
  G -->|"functionCall (typed args)"| T["Server Tool Executors\n(5 Typed Tools)"]
  T -->|"Kiểm quyền chặt:\ncanSeeIsoDocInLibrary\nresolveGeneratedAccess\nvan_ban_is_participant"| DB[("Supabase DB")]
  DB --> T
  T -->|"functionResponse +\nStructured Payload (cards, zipItems)"| G
  G -->|"Câu trả lời tiếng Việt súc tích"| API
  API --> UI
  UI -->|"Bấm Tải ZIP (JSZip +\nSigned URL routes)"| DL["File .ZIP về máy"]
```

---

## 3. Phân chia 3 Giai đoạn triển khai chi tiết

### Giai đoạn 1 — Backend AI Engine & 5 Typed Tools
1. **Tạo `src/lib/ai/doc-assistant-types.ts`**:
   - Khai báo kiểu dùng chung cho Request/Response, `AssistantMessage`, `AssistantCard` (bảng tóm tắt tài liệu / văn bản / phân phối), `AssistantDownloadAction` (danh sách ID + endpoint tải ZIP + tên file gợi ý), `AssistantQuickAction` (mở trang đã gắn sẵn bộ lọc, hoặc nút xác nhận gửi nhắc nhở chưa xem).
2. **Tạo `src/lib/ai/doc-assistant-tools.ts`**:
   - Khai báo `GEMINI_FUNCTION_DECLARATIONS` (JSON Schema chuẩn REST API Gemini) cho 5 tool:
     - `query_system_records`: lọc/đếm `iso_generated_records` (`loai`, `ma_tai_lieu`, `modun`, `phong_ban`, `from_date`, `to_date`, `trang_thai`, `keyword`, `wants_download`). Tái sử dụng trực tiếp `resolveGeneratedAccess`, `canSeeGeneratedRow`, `decorateGeneratedRows` từ `src/app/api/iso/generated-records/_lib.ts`.
     - `query_iso_documents`: lọc/đếm `iso_documents` (`phong_ban`, `loai_tai_lieu`, `trang_thai`, `cap_tl`, `standard`, `keyword`, `only_parent`). Kiểm quyền chặt theo `iso.view` + `iso.view_library` + `canSeeIsoDocInLibrary` + `iso.view_het_hieu_luc`.
     - `query_iso_forms`: lọc/đếm `iso_form_instances` (`ma_tai_lieu`, `phong_ban`, `trang_thai`, `from_date`, `to_date`, `keyword`, `wants_download`). Kiểm quyền theo `iso.forms.view_all` / `isFormInstanceRelated` / lãnh đạo phòng / phân phối.
     - `query_van_ban`: lọc/đếm `van_ban_documents` (`loai_van_ban`, `phong_ban`, `trang_thai`, `from_date`, `to_date`, `keyword`). Áp đúng điều kiện RLS `documents.view` + `gioi_han`/`cong_khai` + `van_ban_is_participant`.
     - `query_distribution_status`: tra cứu ai đã xem / chưa xem / đã tải / quá hạn cho 1 mã tài liệu/văn bản cụ thể, hoặc danh sách *"phân phối cho tôi mà chưa xem"*. Trả kèm cờ `canRemind` + danh sách `unviewedRecipientIds` để hiện nút **Nhắc nhở ngay** (xác nhận 1 click).
   - Hàm chuẩn hóa phòng ban thông minh (`resolveDepartmentFilter`) đọc từ bảng `departments` của factory + từ điển viết tắt tiếng Việt (`nhà máy chế biến` → `NMCB`, `kế hoạch xây dựng` → `KHXD`, `quản lý chất lượng` → `QLCL`, `tài chính kế toán` → `TCKT`, ...).
3. **Tạo `src/app/api/ai/doc-assistant/route.ts`**:
   - Xác thực Bearer token (`requireAuthUser` + `assertAccountActive`), lấy `factoryId`, `role`, danh sách `permissions` hiệu lực.
   - Hỗ trợ đồng thời:
     - Input text (`message`)
     - Input giọng nói (`audioBase64` + `audioMimeType`) gửi dạng `inlineData` lên `gemini-2.5-flash` (fallback cho iOS/Safari hoặc chế độ nhận diện chính xác cao).
   - Chạy vòng lặp Gemini Function Calling (tối đa 3 bước), kiểm soát rate-limit nhẹ (20 req/phút/user) và timeout 20s.
   - Trả về `{ reply, transcript?, cards, downloadAction?, quickActions?, toolsUsed }`.

### Giai đoạn 2 — Giao diện Trợ lý AI (Voice + Chat) & Tích hợp Tải ZIP
1. **Tạo `src/app/dashboard/_components/doc-ai-assistant.tsx`**:
   - **Nút nổi (Floating Launcher)** tinh tế ở góc phải dưới (icon `Sparkles` + nhãn gọn *"Trợ lý AI"*, tự nâng vị trí trên mobile khi có thanh ký nổi).
   - **Drawer hội thoại chuẩn Doc-UI**:
     - Header có tên *"Trợ lý AI ISO & Văn bản"*, nút xóa hội thoại, nút đóng.
     - Màn trống có **4 Prompt Chips gợi ý theo ngữ cảnh** (tự đổi theo `module === "iso"` hay `"documents"`).
     - **Voice Input 2 lớp**:
       - Bấm nút **Micro** dùng `window.SpeechRecognition || window.webkitSpeechRecognition` (`lang = "vi-VN"`, `interimResults = true`) để hiện chữ trực tiếp khi nói.
       - Nếu trình duyệt không hỗ trợ SpeechRecognition (iOS Safari / Firefox), tự động chuyển sang `MediaRecorder` ghi âm tối đa 20s và gửi trực tiếp lên Gemini Multimodal API.
     - **Thẻ kết quả thông minh (Structured Cards)**:
       - Hiển thị con số KPI nổi bật (VD: **12 tài liệu hết hiệu lực — NMCB**).
       - Bảng/danh sách tối đa 8 mục đầu tiên (có link mở trực tiếp trang chi tiết + nút *"Xem tất cả N mục trên trang"*).
       - **Nút Tải ZIP ngay tại khung chat**: gọi `fetchSecureUrl` từng file qua các route `/file-url?download=1` hiện có + nén `JSZip` chia sẵn thư mục con theo mã biểu mẫu, hiển thị thanh tiến độ `Đang tải 10/28...`, giới hạn an toàn ≤ 200 file.
       - **Nút Xác nhận Nhắc nhở** (khi hỏi ai chưa xem và user có quyền): bấm 1 lần gọi `/api/iso/distribute/remind` hoặc `/api/documents/distribute/remind`.
2. **Gắn vào 2 Shell dùng chung**:
   - [src/app/dashboard/iso/_components/iso-shell.tsx](file:///c:/Users/Software/rubber-erp/src/app/dashboard/iso/_components/iso-shell.tsx): render `<DocAiAssistant module="iso" />`.
   - [src/app/dashboard/documents/_components/documents-shell.tsx](file:///c:/Users/Software/rubber-erp/src/app/dashboard/documents/_components/documents-shell.tsx): render `<DocAiAssistant module="documents" />`.
3. **Hỗ trợ Deep-Link bộ lọc URL trên trang đích** (tiện khi bấm *"Mở danh sách đã lọc"* từ Trợ lý AI):
   - [src/app/dashboard/iso/forms/page.tsx](file:///c:/Users/Software/rubber-erp/src/app/dashboard/iso/forms/page.tsx) & [system-records-tab.tsx](file:///c:/Users/Software/rubber-erp/src/app/dashboard/iso/forms/_components/system-records-tab.tsx): đọc thêm query `?tab=system&ma=F11&from=2026-11-01&to=2026-11-30&pb=NMCB`.
   - [src/app/dashboard/iso/documents/page.tsx](file:///c:/Users/Software/rubber-erp/src/app/dashboard/iso/documents/page.tsx): đọc thêm query `?pb=NMCB&status=het_hieu_luc`.

### Giai đoạn 3 — Kiểm thử & Kịch bản nghiệm thu (QA Matrix)
- `npx tsc --noEmit` & `npx eslint` đạt 0 lỗi.
- Kiểm thử thực tế 8 kịch bản trọng tâm:
  1. Voice tiếng Việt: *"Lọc giúp tôi tất cả mẫu F11 tháng 11 năm 2026 và download về máy"* → trích đúng `F11` + `2026-11-01..2026-11-30` → tải file ZIP chia thư mục `NMCB-QT01-F11/...pdf`.
  2. Hỏi đếm: *"Có bao nhiêu tài liệu của nhà máy chế biến đang hết hiệu lực?"* → số khớp 100% với bộ lọc tay trên trang `Tài liệu ISO`.
  3. Kiểm tra phân quyền user thường (không có `iso.view_het_hieu_luc`): hỏi câu #2 chỉ trả tài liệu user có quyền xem, **không lộ** tài liệu hết hiệu lực khác.
  4. Kiểm tra phân quyền Văn bản `gioi_han`: user thường hỏi văn bản phòng khác không tham gia → trả 0 kết quả, không rò rỉ tiêu đề/số văn bản.
  5. Hỏi tiến độ phân phối: *"Tài liệu NMCB-QT77 còn ai chưa xem?"* → trả đúng danh sách chưa xem; user có quyền thấy nút *"Gửi nhắc nhở"*, user thường không thấy nút.
  6. Hỏi *"Việc cần tôi ký/duyệt hôm nay"* / *"Văn bản phân phối cho tôi chưa xem"*.
  7. Kịch bản không có kết quả (tháng không có dữ liệu) → trả lời trung thực `0 kết quả`, không bịa.
  8. Test fallback ghi âm trên trình duyệt không hỗ trợ Web Speech API.

---

## 4. Hai điểm nhỏ chốt nhanh đầu session sau

1. **Phân quyền bật Trợ lý AI**:
   - **PA1 (Khuyến nghị)**: Mở cho mọi user có quyền vào module (`iso.view` hoặc `documents.view`) vì server đã lọc dữ liệu tuyệt đối theo quyền từng người.
   - **PA2**: Tạo thêm mã quyền riêng (`ai.doc_assistant` — *"dùng trợ lý AI ISO/Văn bản"*) để admin bật/tắt theo từng tài khoản trong Cài đặt.
2. **Hành vi khi người dùng nói *"download về máy"***:
   - **PA1 (Khuyến nghị)**: Hiện thẻ kết quả (VD: *Tìm thấy 28 mẫu F11 tháng 11/2026*) + nút **"Tải ngay 28 file (ZIP)"** để người dùng kiểm tra số lượng rồi bấm tải (hoặc tự động tải luôn nếu ≤ 30 file).
   - **PA2**: Tự động bắt đầu tải ZIP ngay lập tức khi có kết quả mà không cần bấm thêm.
