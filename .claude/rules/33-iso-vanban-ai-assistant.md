# Rule 33 — Trợ lý AI Gemini (Voice + Chat) cho Module ISO & Văn bản nội bộ

Tài liệu quy chuẩn kiến trúc, bảo mật, phân quyền và trải nghiệm cho **Trợ lý AI Gemini** (giọng nói & tin nhắn tiếng Việt) áp dụng trên 2 phân hệ **ISO** (`/dashboard/iso/*`) và **Văn bản nội bộ** (`/dashboard/documents/*`).
Kế hoạch triển khai chi tiết cho session tiếp theo: `docs/plan-iso-vanban-ai-assistant.md`.

---

## 1. Năm nguyên tắc bất biến (Hard Invariants)

1. **Zero Hallucination (Không bịa số liệu)**: AI tuyệt đối KHÔNG được tự ước lượng số lượng, ngày tháng hay tên tài liệu. Mọi con số, danh sách, link tải và trạng thái phân phối PHẢI đến từ kết quả trả về thật của **Typed Tool** chạy phía server.
2. **Zero Raw SQL (Không sinh SQL tự do)**: Tuyệt đối không cho Gemini sinh câu lệnh SQL/PostgREST hay nhận chuỗi filter tự do từ LLM đẩy thẳng vào `.or()` / `.rpc()`. Gemini chỉ được phép gọi danh sách **Function Declarations** đã khai báo cứng với schema tham số nghiêm ngặt (enum, date `YYYY-MM-DD`, string đã sanitize).
3. **Strict Permission Parity (Bằng quyền tuyệt đối)**: Mọi tool thực thi phía server PHẢI dùng cùng bộ hàm phân quyền hiện hành của nhà máy (`factory_id` lấy từ phiên đăng nhập đã xác thực qua Bearer token — KHÔNG tin `factoryId` client gửi):
   - Tài liệu ISO: `canSeeIsoDocInLibrary` (`co_hieu_luc`, `het_hieu_luc` cần `iso.view_het_hieu_luc` hoặc đã tham gia, `draft`/đang luân chuyển chỉ người tham gia).
   - Hồ sơ thực hiện ISO: `iso.forms.view_all` hoặc `isFormInstanceRelated` / lãnh đạo phòng / được phân phối.
   - Tài liệu hệ thống (`iso_generated_records`): dùng đúng `resolveGeneratedAccess` + `canSeeGeneratedRow` (công khai theo nhà máy / phòng ban + phiếu được phân phối).
   - Văn bản nội bộ (`van_ban_documents`): áp đúng luật `gioi_han` / `cong_khai` (chỉ admin, người tham gia ký/soạn/duyệt, người được phân phối, hoặc cùng phòng ban với văn bản công khai).
   - Phân phối: dùng đúng phạm vi của `/api/iso/distribute/list` và `/api/documents/distribute/list`.
4. **Read-Only mặc định — Mọi hành động ghi phải có nút xác nhận rõ ràng**:
   - Các lệnh **lọc / đếm / tra cứu / xuất danh sách tải ZIP** thực thi ngay (read-only).
   - Các lệnh có tác động gửi thông báo hoặc thay đổi dữ liệu (ví dụ *"Nhắc nhở những người chưa xem văn bản 57"*) KHÔNG tự chạy ngầm ngay trong lượt gọi AI — chỉ trả về **Action Card** kèm nút xác nhận để người dùng bấm tay 1 lần.
5. **Không thêm thư viện SDK nặng**: Gọi trực tiếp Gemini REST API (`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`) bằng `fetch()` và `process.env.GEMINI_API_KEY`, đồng bộ với các route Gemini hiện có trong dự án (`ocr-image`, `extract-image-codes`, `documents/search`, `iso/forms/search`).

---

## 2. Cấu hình Model & Gọi Gemini Function Calling

- **Model mặc định**: `process.env.GEMINI_ASSISTANT_MODEL || "gemini-2.5-flash"` (cân bằng tốt giữa hiểu tiếng Việt tự nhiên, Function Calling chuẩn xác, hỗ trợ audio multimodal và tốc độ phản hồi ~1–2s).
- **Fallback model**: `gemini-2.5-flash-lite` khi cần tiết kiệm quota cho bước chuyển giọng nói sang văn bản ngắn (STT) hoặc khi gặp 429/503.
- **Vòng lặp Tool-Calling chuẩn (tối đa 3 vòng / lượt hỏi)**:
  1. Client gửi `{ message, history (tối đa 6 lượt gần nhất), context: { module: "iso" | "documents", pathname }, audioBase64?, audioMimeType? }` kèm `Authorization: Bearer <token>`.
  2. Server nạp metadata động của nhà máy (`departments` đang active để AI ánh xạ chính xác tên phòng ban → mã phòng ban; danh sách mã biểu mẫu hệ thống chuẩn `F01/F02/F09/F11/F12`; ngày hiện tại theo múi giờ `Asia/Ho_Chi_Minh`).
  3. Gọi Gemini với `tools: [{ functionDeclarations }]` + `systemInstruction` tiếng Việt ngắn gọn.
  4. Nếu Gemini trả `functionCall`, server validate tham số bằng schema nghiêm ngặt, chạy đúng handler nội bộ theo quyền của `actor`, trả lại `functionResponse` cho Gemini tóm tắt câu trả lời tự nhiên **đồng thời đính kèm payload có cấu trúc (`cards`, `downloadAction`, `quickActions`)** về client để UI render trực tiếp (không phụ thuộc Gemini tự viết lại link URL!).

---

## 3. Danh mục Bộ Công Cụ Chuẩn (Typed Tools)

| Tên Tool | Nghiệp vụ phục vụ | Ví dụ câu nói tiếng Việt |
|---|---|---|
| `query_system_records` | Lọc, đếm và chuẩn bị tải ZIP **Tài liệu hệ thống** (`iso_generated_records`: F01, F02, F09, F11, F12) theo mã biểu mẫu, phân hệ (`product`/`attendance`), phòng ban, khoảng ngày/tháng/năm, trạng thái. | *"Lọc giúp tôi tất cả mẫu F11 tháng 11 năm 2026 và download về máy"*, *"Tháng này còn bao nhiêu phiếu F12 chưa ký?"* |
| `query_iso_documents` | Lọc, đếm, tìm kiếm **Tài liệu ISO** (`iso_documents`) theo phòng ban, loại (`QT`/`HD`/`F`/`PL`...), trạng thái (`co_hieu_luc`, `het_hieu_luc`, `cho_xem_xet`, `cho_phe_duyet`, `draft`, `tra_ve`), cấp, tiêu chuẩn ISO, từ khóa. | *"Có bao nhiêu tài liệu của nhà máy chế biến đang hết hiệu lực?"*, *"Liệt kê quy trình đang chờ phê duyệt của phòng QLCL"* |
| `query_iso_forms` | Lọc, đếm **Hồ sơ thực hiện ISO** lập tay (`iso_form_instances`) theo mã biểu mẫu, phòng ban, trạng thái, khoảng ngày, từ khóa. | *"Hồ sơ không phù hợp tháng 10 đã duyệt hết chưa?"* |
| `query_van_ban` | Lọc, đếm, tìm kiếm **Văn bản nội bộ** (`van_ban_documents`) theo loại văn bản, phòng ban, trạng thái, khoảng ngày, từ khóa (tôn trọng tuyệt đối RLS `gioi_han`). | *"Tìm các tờ trình của phòng KHXD đã phê duyệt trong quý 4"* |
| `query_distribution_status` | Tra cứu tiến độ phân phối (ai đã xem, ai chưa xem, ai đã tải, vai trò `Xử lý chính`/`Phối hợp`/`Xem để biết`, quá hạn xử lý) trên Văn bản hoặc ISO. | *"Tài liệu NMCB-QT77 còn ai chưa xem?"*, *"Những văn bản nào phân phối cho tôi mà tôi chưa xem?"* |

### Quy tắc ánh xạ tiếng Việt & thời gian (Server-side Normalization)
- **Ánh xạ phòng ban**: Luôn đối chiếu động từ bảng `departments` của hệ thống + bảng alias phổ biến (VD: `"nhà máy chế biến"` / `"nhà máy"` / `"nmcb"` → `NMCB`; `"kế hoạch xây dựng"` / `"khxd"` → `KHXD`; `"quản lý chất lượng"` / `"qlcl"` / `"kcs"` → `QLCL`; `"tài chính kế toán"` / `"tckt"` → `TCKT`; `"tổ chức hành chính"` / `"tchc"` → `TCHC`).
- **Ánh xạ mã phiếu hệ thống**: `"F11"` / `"mẫu F11"` / `"báo cáo lô"` → khớp `loai = 'F11'` hoặc `ma_tai_lieu ILIKE '%F11%'`; tương tự `F01`, `F02`, `F09`, `F12`.
- **Ánh xạ thời gian**: Múi giờ cố định `Asia/Ho_Chi_Minh`. *"tháng 11 năm 2026"* → `from = 2026-11-01`, `to = 2026-11-30`; *"tháng này"*, *"tháng trước"*, *"quý này"*, *"hôm nay"*, *"tuần này"* tính từ ngày hiện tại server truyền vào `systemInstruction`.

---

## 4. Quy chuẩn Giọng nói (Voice Input)

1. **Lớp 1 — Browser Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`, `lang = "vi-VN"`)**:
   - Phản hồi realtime từng chữ ngay khi người dùng nói, chi phí 0 đồng, hoạt động mượt trên Chrome / Edge desktop & Android.
   - Bấm Micro bắt đầu nghe (hiện sóng âm / trạng thái *Đang nghe...*), bấm lại hoặc ngừng nói 1.5s tự điền vào ô nhập và cho phép gửi ngay (hoặc tự gửi khi bật chế độ *"Tự động gửi sau khi nói"*).
2. **Lớp 2 — Fallback Audio lên Gemini Multimodal (`MediaRecorder` → `audio/webm` / `audio/mp4`, giới hạn ≤ 30 giây / ≤ 2 MB)**:
   - Tự động kích hoạt trên Safari/iOS hoặc khi người dùng chọn chế độ *"Nhận diện giọng nói nâng cao (Gemini)"* — gửi trực tiếp audio lên API `/api/ai/doc-assistant` để Gemini vừa hiểu tiếng Việt địa phương + mã biểu mẫu (`NMCB-QT01-F11`) vừa gọi tool ngay trong 1 request!

---

## 5. Quy chuẩn Hành động Tải về (Download ZIP) & Giao diện (Doc-UI)

1. **Tải ZIP trực tiếp từ kết quả AI**:
   - Khi người dùng yêu cầu có ý định tải (*"download về máy"*, *"tải về"*, *"xuất zip"*, *"lấy file"*), tool trả về `downloadAction: { kind: "zip_system_records" | "zip_iso_forms", items: [...], suggestedFileName, totalCount }`.
   - Giao diện hiện **Action Card nổi bật** với nút **"Tải ngay N file (ZIP)"** (hiển thị tiến độ nén `12/28`, chia sẵn thư mục con theo mã biểu mẫu giống `SystemRecordsTab`), và nếu người dùng bật tùy chọn *"Tự tải khi AI tìm thấy ≤ 50 file"* có thể tự kích hoạt tải sau 1 thông báo ngắn.
   - **Giới hạn an toàn tải ZIP**: Tối đa **200 file / 1 lần tải ZIP** từ trình duyệt; nếu kết quả > 200 file thì thông báo số lượng tổng và gợi ý người dùng thu hẹp khoảng ngày hoặc mở trang danh sách đã gắn sẵn bộ lọc URL (`?tab=system&from=...&to=...`).
2. **UI/UX đồng bộ Doc-UI**:
   - Nút nổi nhỏ gọn ở góc phải dưới gắn trong `IsoShell` và `DocumentsShell` (chỉ hiện khi user có quyền vào module tương ứng).
   - Drawer / Panel nổi nền trắng `rounded-2xl border-slate-200 shadow-2xl`, không che nút hành động chính trên mobile (`bottom-20` khi có `MobileSignBar`).
   - Có **4 chip gợi ý nhanh (Prompt Chips)** theo ngữ cảnh trang hiện tại (VD đang ở ISO → *"Mẫu F11 tháng này & tải ZIP"*, *"Tài liệu NMCB hết hiệu lực"*, *"Tài liệu phân phối tôi chưa xem"*, *"Tài liệu chờ tôi duyệt"*).
   - Mỗi dòng kết quả trong thẻ trả lời đều là link bấm mở thẳng trang chi tiết (`/dashboard/iso/documents/[id]`, `/dashboard/iso/forms/he-thong/[id]`, `/dashboard/documents/[id]`).

---

## 6. Phân quyền, Bảo mật & Chống lạm dụng

- **Xác thực bắt buộc**: Mọi request tới `/api/ai/doc-assistant` dùng `authFetch` (Bearer token) + `requireAuthUser` + `assertAccountActive`.
- **Phân quyền**:
  - Mặc định cho phép user có `iso.view` (khi hỏi miền ISO) hoặc `documents.view` (khi hỏi miền Văn bản).
  - Nếu về sau cần tách quyền riêng (`ai.doc_assistant`), BẮT BUỘC khai báo đầy đủ vào bảng `permissions`, `role_permissions`, `DEFAULT_PERMISSION_CODES` (`src/lib/auth.ts`) và **Việt hóa nhãn** tại `src/app/dashboard/settings/page.tsx` (`"ai.doc_assistant": "dùng trợ lý AI ISO/Văn bản"`) theo quy ước trong `AGENTS.md`.
- **Rate-limit & Timeout**:
  - Giới hạn tối đa ~20 lượt/phút/user (in-memory hoặc nhẹ theo userId), timeout gọi Gemini 20 giây, không log nội dung tài liệu mật vào console server.
- **Không lộ link Storage công khai**: Mọi file tải từ thẻ AI đều phải đi qua route mint Signed URL hiện có (`/api/iso/generated-records/[id]/file-url?download=1`, `/api/iso/forms/[id]/file-url?download=1`, `/api/iso/documents/[id]/file-url?download=1`, `/api/documents/[id]/file-url?download=1`).
