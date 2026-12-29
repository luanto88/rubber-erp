# Rule 34 — Trợ lý AI ERP Hợp nhất (Toàn hệ thống — GĐ 1 → GĐ 9)

Tài liệu quy chuẩn kiến trúc, bảo mật, phân quyền, giọng nói 2 chiều (STT + TTS) và xuất báo cáo Excel/ZIP cho **Trợ lý AI ERP Hợp nhất** phục vụ đủ **17 phân hệ** trong `DashboardLayout`.
Bổ sung và mở rộng trực tiếp từ `.claude/rules/33-iso-vanban-ai-assistant.md`.

---

## 1. Kiến trúc Modular Tool Registry (34 Typed Tools / 9 Domain Modules / 17 Phân hệ)

| Giai đoạn | File Tool | Danh sách Typed Tools | Điều kiện phân quyền |
|---|---|---|---|
| **GĐ 1 — ISO & Văn bản** | `src/lib/ai/tools/iso-docs-tools.ts` | `query_system_records`, `query_iso_documents`, `query_iso_forms`, `query_van_ban`, `query_distribution_status` | `iso.view` / `documents.view` + lọc chuẩn RLS/viewer scope |
| **GĐ 2 — Bảo trì** | `src/lib/ai/tools/maintenance-tools.ts` | `query_equipment_materials`, `query_maintenance_records`, `query_maintenance_cost_summary` | `maintenance.view` / `maintenance.qr_lookup`; chi phí khóa cứng bởi `maintenance.view_cost` |
| **GĐ 3 — Quản lý kho** | `src/lib/ai/tools/inventory-tools.ts` | `query_inventory_usage`, `query_inventory_stock`, `query_inventory_documents` | `inventory.view` |
| **GĐ 4 — Nguyên liệu** | `src/lib/ai/tools/raw-material-tools.ts` | `query_raw_material_output`, `query_raw_material_storage`, `query_raw_to_finished_ratio` | `output.view` / `storage.view` / (`storage.view` + `product.view`) |
| **GĐ 5 — TP, Kho TP & Xuất kho** | `src/lib/ai/tools/product-export-tools.ts` | `query_finished_lots`, `query_finished_warehouse`, `query_export_orders`, `query_lot_traceability` | `product.view` / `warehouse.view` / `export.view` (+ `quality.view` khi ghép KQKN) |
| **GĐ 5 bổ sung — Lò sấy** | `src/lib/ai/tools/dryer-tools.ts` | `query_dryer_status` (chỉ đọc, không `syncDryer`, không điều khiển lò) | `product.view` |
| **GĐ 6 — Điều xe & Mua vật tư** | `src/lib/ai/tools/dispatch-purchase-tools.ts` | `query_dispatch_plan`, `query_dispatch_vehicles`, `query_purchase_requests`, `query_purchase_shortages` | `dispatch.view` / `purchase.view` (+ phạm vi `purchase.view_all` & khóa giá) |
| **GĐ 7 — Chất lượng, Quá trình & Định mức** | `src/lib/ai/tools/quality-process-norms-tools.ts` | `query_quality_analytics`, `query_quality_lot_metrics`, `query_process_measurements`, `query_tech_norms_comparison` | `quality.view` / `process.view` / `norms.view` |
| **GĐ 8 — Chấm công & KPI** | `src/lib/ai/tools/hr-kpi-tools.ts` | `query_attendance_summary`, `query_attendance_leave`, `query_kpi_tasks`, `query_kpi_scores` | `attendance.view` (+ `attendance.mark_all`/`audit`/`approve`) / `kpi.view` (+ `kpi.view_all`/`evaluate`) |
| **GĐ 9 — Bản đồ lô, EUDR & Ghi chú** | `src/lib/ai/tools/eudr-notes-tools.ts` | `query_forest_plots`, `query_eudr_order_trace`, `query_operation_notes` | User nội bộ (`!customer`) / (`!customer` + `export.view`) / `notes.view` |

- **Registry trung tâm**: `src/lib/ai/tools/registry.ts` — chỉ khai báo cho Gemini những tool mà `actor` thực sự có quyền (`getFunctionDeclarationsForActor`), và mỗi handler vẫn kiểm tra quyền độc lập lần thứ 2 trước khi chạm DB.
- **Actor Context dùng chung**: `src/lib/ai/tools/shared.ts` (`loadAssistantActorContext`) — nạp 1 lần `factoryId`, `factoryName`, `userFullName`, `userUsername`, `departments`, `viewer`, và toàn bộ cờ quyền cho 17 phân hệ; chặn cứng `role === "customer"`.

---

## 2. Nguyên tắc Bất biến (Hard Invariants)

1. **Zero Hallucination & Zero Raw SQL**: Không cho LLM tự đoán số liệu hay sinh chuỗi lọc tự do. Mọi truy vấn DB dùng Supabase query builder có tham số hóa, luôn cô lập nhà máy bằng `ctx.actor.factoryId` (với bảng con không có cột `factory_id` như `lot_transactions`, cô lập qua ID cha đã lọc hoặc join `!inner`).
2. **Bảo mật `customer`**:
   - API `/api/ai/doc-assistant` và `/api/ai/export-excel` trả `403` cho `role === "customer"`.
   - Giao diện `canUserUseErpAiAssistant(user)` ẩn hoàn toàn nút nổi Trợ lý AI với `customer`, trang in (`/print`) và tài khoản chưa có quyền xem bất kỳ phân hệ hỗ trợ nào.
3. **Khóa giá Bảo trì & Đề nghị mua tuyệt đối**:
   - Bảo trì: nếu `!ctx.canMaintenanceCost` → ẩn tuyệt đối `don_gia`, `thanh_tien`, `cong_tho`, `chi_phi_dk`, quy đổi USD ở cả `modelResponse`, `cards` lẫn Excel; nếu `!ctx.canMaintenanceViewAll` → chỉ giữ biên bản *"Của tôi"*.
   - Đề nghị mua (`purchase`): nếu `!ctx.canPurchaseViewAll` → chỉ giữ phiếu *"Của tôi"* (người đề nghị/tạo/lập/GĐ/KT hoặc trong `nguoi_ky` + `yeu_cau_ky` `modun = 'purchase'`). Chỉ trả `don_gia` / `thanh_tien` / `tong_tien` khi `ctx.actor.isAdmin || ctx.canMaintenanceCost` hoặc là chủ phiếu.
4. **Dữ liệu Kho & Định mức KTKT (GĐ 3 & GĐ 7)**:
   - Mặc định gộp xuất kho thật (`inventory_stock_movements`, loại bỏ phiếu điều chỉnh tồn qua `loadAdjustmentDocumentIds`) + dữ liệu lịch sử (`inventory_legacy_movements`) không cộng trùng theo `(ngày, item_id)`.
   - Định mức KTKT dùng trực tiếp engine thuần `computeReconciliation` (`src/lib/norms/compute.ts`) để bảo đảm số liệu khớp 100% với báo cáo định mức.
5. **Quy ước Kho nguyên liệu (GĐ 4) & EUDR (GĐ 9)**:
   - Kho nguyên liệu: hiển thị chung 1 danh sách ngăn (`N1..N24` + mã nhập tay `BN`, `10.2`, `MN`), trạng thái suy qua `deriveStorageStatus`, ngưỡng đối chiếu TP/NL khô chuẩn `100%–110%`.
   - Bản đồ lô / EUDR: ưu tiên `forest_plots` + `forest_plot_code_aliases` trong DB, ghép thêm thuộc tính chuẩn từ `public/geojson/Lo cao su - 2026_Full.geojson` theo `Ten`; truy xuất đơn hàng EUDR dùng trực tiếp `traceExportOrderGeoChain()` (`src/lib/eudr-trace.ts`).
6. **Xuất Excel (`.xlsx`) có ký xác thực**:
   - Sinh workbook nhiều sheet (Sheet 1 *Tổng hợp* + Sheet 2 *Chi tiết*) bằng `exceljs` tại `src/lib/ai/excel-export.ts`, ký nén HMAC-SHA256 ràng buộc `uid` + `fid` với TTL 30 phút qua `POST /api/ai/export-excel`.
   - Giới hạn kích thước `modelResponse` (top 20–30 dòng tiêu biểu + tổng hợp đầy đủ), toàn bộ chi tiết xuất qua Excel.

---

## 3. Quy ước Bảo mật Dữ liệu Cá nhân (Chấm công, KPI & Ghi chú nhanh)

| Phân hệ | Quyền xem rộng | Khi KHÔNG có quyền xem rộng | Bảo vệ bổ sung |
|---|---|---|---|
| **Chấm công (`attendance`)** | `admin`, `attendance.mark_all`, `attendance.audit`, `attendance.approve` | **CHỈ** trả dữ liệu chấm công (`attendance_records`, ca đêm) và sổ phép (`attendance_leave_ledger`) của chính hồ sơ `maintenance_staff.profile_id === ctx.actor.userId`. | Bỏ qua `staff_keyword` của người khác và trả `privacy_note` rõ ràng; tuyệt đối không lộ bảng công/phép đồng nghiệp. |
| **Công việc & KPI (`kpi`)** | `admin`, `kpi.view_all`, `kpi.evaluate` | **CHỈ** trả công việc do `userId` giao hoặc tham gia (`kpi_task_members`), điểm KPI của chính `userId`; nếu là lãnh đạo phòng (`ctx.viewer.leaderDeptCode`) và không bật `only_mine`, mở thêm trong phạm vi đúng phòng ban phụ trách. | Không để lộ bảng điểm KPI phòng ban khác; tôn trọng `only_mine` ngay cả với quản lý. |
| **Ghi chú nhanh (`notes`)** | Không mở rộng theo vai trò | **CHỈ** đọc bản ghi trong `operation_notes` mà `created_by === ctx.actor.userId` HOẶC có dòng chia sẻ trực tiếp trong `operation_note_shares` với `shared_with_user_id === ctx.actor.userId`. | Bảo vệ tuyệt đối quyền riêng tư ghi chú cá nhân cho mọi tài khoản. |

---

## 4. Hợp nhất Widget & Giọng nói 2 chiều (STT + Fast TTS)

- **Mount duy nhất**: `<DocAiAssistant />` được gắn 1 lần duy nhất tại `src/app/dashboard/layout.tsx` (không mount lặp trong từng module shell). Hỗ trợ nút hạ khung chat (`Minus`) + lưu `sessionStorage` giữ nguyên hội thoại khi chuyển phân hệ.
- **Tự nhận diện ngữ cảnh**: `resolveAssistantModuleFromPath(pathname)` tự xác định phân hệ hiện tại (17 phân hệ) để đổi **4 Prompt Chips gợi ý nhanh** tương ứng, trong khi backend vẫn mở toàn bộ công cụ thuộc quyền của người dùng để hỏi xuyên phân hệ bất cứ lúc nào.
- **Giọng nói 2 chiều**:
  - **Đầu vào (STT 2 lớp)**: Lớp 1 Web Speech API (`vi-VN`, tự gửi sau 1.5s im lặng); Lớp 2 `MediaRecorder` gửi Audio Multimodal lên Gemini (≤ 25s / ≤ 2 MB).
  - **Đầu ra (Trả lời nhanh bằng giọng nói — TTS `vi-VN`)**: Khi người dùng hỏi bằng micro và bật loa (`autoSpeakOnVoice`, mặc định bật, lưu `localStorage`), widget tự động đọc to câu trả lời tiếng Việt ngắn gọn qua `window.speechSynthesis` (chọn giọng `vi-VN`, tốc độ `1.12x`, tự làm sạch Markdown/URL). Mỗi tin nhắn AI đều có nút **Nghe / Dừng đọc**, và tự động ngắt đọc khi người dùng bấm Micro, gửi câu mới hoặc đóng drawer.

## 5. Nút Trợ lý AI tròn, kéo được (2026-12-12, chờ test tay)
- Nút nổi = vòng tròn 56px avatar (`_components/ai-assistant-avatar.tsx`), giới tính NGƯỢC người dùng (`maintenance_staff.gioi_tinh`
  theo profile_id; nam ⇒ trợ lý nữ, nữ ⇒ trợ lý nam, chưa khai ⇒ nữ; cache sessionStorage `erp_ai_avatar_kind`).
- Kéo bằng Pointer Events (> 6px = kéo, ngược lại = mở chat; Enter/Space mở), thả hít mép trái/phải, kẹp khung nhìn (chừa header 64px),
  vị trí lưu `localStorage erp_ai_fab_pos`, tự kẹp lại khi đổi kích thước. Chưa kéo lần nào ⇒ góc phải dưới như cũ. Khung chat mở
  bên mép nút đang đứng (máy tính). Badge số tin / chấm vàng "đang soạn"; vòng quay khi AI xử lý.
- Giọng đọc TTS ưu tiên giọng vi-VN cùng giới tính trợ lý nếu trình duyệt có (`pickVietnameseVoice(prefer)`).

## 6. Nút nổi Enterprise (2026-12-13, chờ test tay — thay mục 5 phần nút)
Nút tròn 52px nền trắng viền `slate-200`, icon `Sparkles` #2563EB; kéo tự do 2 chiều (ngưỡng 5px, KHÔNG hít mép), lề 16px theo
`documentElement.clientWidth` / `visualViewport` (không lẹm thanh cuộn), chừa header 64px; hover/focus phóng 1.08 + bóng sâu + tooltip
"Trợ lý AI" phía còn chỗ; nút nhỏ ‹/› thu gọn thành thẻ hẹp sát mép (`erp_ai_fab_collapsed`), chạm thẻ ⇒ hiện lại đúng chỗ. Avatar giới
tính chỉ còn ở đầu khung chat (giọng TTS vẫn theo).
