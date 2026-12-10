# Kế hoạch Bàn giao Session tiếp theo — Trợ lý AI ERP Toàn diện (Giai đoạn 6 → 9)

> **Rule bắt buộc đọc trước khi code**: `.claude/rules/34-erp-ai-assistant.md`, `.claude/rules/33-iso-vanban-ai-assistant.md`, `AGENTS.md`
> **Trạng thái hiện tại (2026-12-10)**:
> - ✅ **Đã hoàn thành GĐ 1 → GĐ 5 (18 Typed Tools / 9 phân hệ)**:
>   - ISO & Văn bản nội bộ (`iso-docs-tools.ts`, Hybrid Search + Auto-ZIP + Auto-Excel)
>   - Bảo trì (`maintenance-tools.ts`, khóa chi phí `maintenance.view_cost`, phạm vi "Của tôi")
>   - Quản lý kho (`inventory-tools.ts`, khớp cột Mẫu 12B/55-BC + gộp `mergeRealAndLegacy` không cộng trùng)
>   - Nguyên liệu (`raw-material-tools.ts`, 5 loại mủ + DRC bình quân gia quyền + ngăn/hồ + đối chiếu tỷ lệ thực tế & dự kiến `lot_prediction_lots`)
>   - Thành phẩm, Kho TP & Xuất kho (`product-export-tools.ts`, truy xuất 360° theo mã lô)
>   - Widget `<DocAiAssistant />` đã hợp nhất gắn 1 lần duy nhất tại `src/app/dashboard/layout.tsx` + **Trả lời nhanh bằng giọng nói (TTS `vi-VN`)** + **Nút hạ khung chat (`Minus`) + lưu `sessionStorage`** giữ nguyên hội thoại & câu đang nhập khi chuyển module.
> - ⏳ **Còn lại cho session sau (GĐ 6 → GĐ 9 — 15 Typed Tools / 8 phân hệ còn lại của ERP)**:
>   - **GĐ 6**: Điều xe (`dispatch`) & Đề nghị mua vật tư (`purchase`)
>   - **GĐ 7**: Chất lượng chuyên sâu (`quality` / `quality-analytics`), Kiểm soát quá trình (`process`) & Định mức KTKT (`norms`)
>   - **GĐ 8**: Chấm công (`attendance`) & Công việc / KPI (`kpi`)
>   - **GĐ 9**: Bản đồ lô & EUDR (`map`, `eudr`), Ghi chú nhanh (`notes`) & Cập nhật Prompt Chips / Rule 34

---

## 0. Hạ tầng cần mở rộng trước khi code GĐ 6 (5 phút)

1. **`src/lib/ai/doc-assistant-types.ts`**: Mở rộng union `AssistantModule` thêm:
   `"dispatch" | "purchase" | "quality" | "process" | "norms" | "attendance" | "kpi" | "eudr" | "notes"`
2. **`src/lib/ai/tools/shared.ts`**: Mở rộng `AssistantActorContext` nạp thêm các cờ quyền (vẫn chặn cứng `role === "customer"`):
   - `canDispatchView: has("dispatch.view")`
   - `canPurchaseView: has("purchase.view")`, `canPurchaseViewAll: has("purchase.view_all")`
   - `canProcessView: has("process.view")`
   - `canNormsView: has("norms.view")`, `canNormsReport: has("norms.report")`
   - `canAttendanceView: has("attendance.view")`, `canAttendanceAll: has("attendance.mark_all") || has("attendance.audit") || has("attendance.approve")`
   - `canKpiView: has("kpi.view")`, `canKpiViewAll: has("kpi.view_all") || has("kpi.evaluate")`
   - `canNotesView: has("notes.view")`
   - `canEudrView: !isCustomer` (mirror `NAV` trong `dashboard/layout.tsx`: `map` và `eudr` mở cho mọi user nội bộ trừ `customer`).
3. **`src/app/dashboard/_components/doc-ai-assistant.tsx`**: Cập nhật `AI_SUPPORTED_PERMISSIONS`, `resolveAssistantModuleFromPath()`, `MODULE_LABELS` và **4 Prompt Chips** cho từng phân hệ mới.

---

## 1. Giai đoạn 6 — Điều xe (`dispatch`) & Đề nghị mua vật tư (`purchase`)

- **File mới**: `src/lib/ai/tools/dispatch-purchase-tools.ts` → đăng ký vào `src/lib/ai/tools/registry.ts`.
- **4 Typed Tools**:
  1. `query_dispatch_plan` (yêu cầu `ctx.canDispatchView`):
     - Tham số: `from_date`, `to_date`, `so_xe`, `tai_xe`, `doi` (`0` = TM, `1..12`), `day_chuyen` (`Mủ tạp` | `Mủ nước`), `trang_thai_duyet` (`nhap`/`cho_duyet`/`da_duyet`/`tra_ve`), `progress` (`ke_hoach`/`mot_phan`/`du`), `wants_export_excel`.
     - Nguồn: dùng `loadDispatchEntriesWithResolvedRows` (`src/lib/dispatch-entry-rows.ts`) để đọc chuẩn cả `dispatch_entries` và `dispatch_entry_rows`; tổng hợp số chuyến, tiến độ ghép sản lượng, điểm giao nhận, tài xế. Xuất Excel 2 sheet (*Tổng hợp theo ngày/xe* + *Chi tiết từng chuyến*).
  2. `query_dispatch_vehicles` (yêu cầu `ctx.canDispatchView`):
     - Tham số: `keyword` (mã xe, tên xe, biển số, tên tài xế), `vehicle_type`, `only_active`.
     - Nguồn: `dispatch_vehicles` + `dispatch_vehicle_driver_assignments` (`is_current = true`) + `dispatch_drivers` + `dispatch_vehicle_secondary_drivers`.
  3. `query_purchase_requests` (yêu cầu `ctx.canPurchaseView`):
     - Tham số: `from_date`, `to_date`, `bo_phan`, `trang_thai` (`nhap`/`cho_ky`/`tra_ve`/`da_duyet`/`dang_mua`/`hoan_tat`/`dong`/`huy`), `keyword` (mã phiếu, tên vật tư, người đề nghị), `only_mine`, `wants_export_excel`.
     - Nguồn: `purchase_requests` + `purchase_request_lines` + `purchase_receipts` + `purchase_service_completions`.
     - **Phân quyền phạm vi**: Nếu `!ctx.canPurchaseViewAll` → chỉ giữ phiếu "Của tôi" (`created_by === uid`, tên người đề nghị trùng `userFullName`/`userUsername`, hoặc có tên trong `nguoi_ky` + `yeu_cau_ky` với `modun = 'purchase'`).
     - **Khóa giá**: Chỉ trả `don_gia` / `thanh_tien` khi `ctx.canMaintenanceCost || ctx.actor.isAdmin` (hoặc chủ phiếu). Link mở `/dashboard/purchase/[id]`.
  4. `query_purchase_shortages` (yêu cầu `ctx.canPurchaseView`):
     - Tham số: `bo_phan`, `keyword`, `wants_export_excel`.
     - Tổng hợp các dòng `purchase_request_lines` thuộc phiếu `da_duyet` / `dang_mua` mà `so_luong_da_nhan < so_luong` (vật tư còn thiếu chưa giao đủ hoặc đang chặn ký biên bản bảo trì qua `purchase_line_record_allocations`).
- **Ví dụ nghiệm thu GĐ 6**:
  - *"Ngày 09/12/2026 có bao nhiêu chuyến xe điều đi nhận mủ và còn chuyến nào chưa có sản lượng?"*
  - *"Liệt kê các đề nghị mua vật tư đang mua nhưng chưa giao đủ hàng và xuất Excel"*

---

## 2. Giai đoạn 7 — Chất lượng chuyên sâu (`quality`), Kiểm soát quá trình (`process`) & Định mức KTKT (`norms`)

- **File mới**: `src/lib/ai/tools/quality-process-norms-tools.ts` → đăng ký vào `src/lib/ai/tools/registry.ts`.
- **4 Typed Tools**:
  1. `query_quality_analytics` (yêu cầu `ctx.canQualityView`):
     - Tham số: `from_date`, `to_date`, `chung_loai` (`CSR10`/`CSR20`/`CSRL`/`CSR3L`/`CV50`/`CV60`...), `tieu_chuan` (`TCCS 112:2022`/`TCVN 3769:2016`), `trang_thai` (`dat`/`khong_dat`), `group_by` (`month`/`chung_loai`/`day`), `wants_export_excel`.
     - Nguồn: `qc_results` (tổng hợp tỷ lệ Đạt/Không đạt %, số lô kiểm nghiệm, giá trị trung bình các chỉ tiêu cơ lý hóa từ cột JSON `grade` — `tap_chat`, `tro`, `bay_hoi`, `nito`, `po`, `pri`, `mooney`, `mau` — và liệt kê các chỉ tiêu rớt phổ biến nhất).
  2. `query_quality_lot_metrics` (yêu cầu `ctx.canQualityView`):
     - Tham số: `ma_lo` (hoặc `pkn`, `ngay_kn`).
     - Trả chi tiết từng chỉ tiêu kiểm nghiệm (Tạp chất, Tro, Bay hơi, Nitơ, Po, PRI, Mooney, Màu, đạt hạng, số mẫu) của 1 lô cụ thể hoặc toàn bộ 1 ngày KQKN; link mở `/dashboard/quality/[ngay_kn]`.
  3. `query_process_measurements` (yêu cầu `ctx.canProcessView`):
     - Tham số: `from_date`, `to_date`, `day_chuyen` (`Mủ tạp`/`Mủ nước`), `ca`, `keyword`, `only_out_of_spec`, `wants_export_excel`.
     - Nguồn: `process_params` (thông số chuẩn đang áp dụng) + `quick_measurements` + `quick_measurement_rows` (nhiệt độ sấy, thời gian sấy, độ ẩm, pH, công suất); tự đối chiếu với ngưỡng chuẩn của `process_params` để lọc điểm vượt ngưỡng.
  4. `query_tech_norms_comparison` (yêu cầu `ctx.canNormsView`):
     - Tham số: `from_date`, `to_date`, `item_keyword` (vd: *"Acid Formic"*, *"dầu DO"*, *"điện"*, *"củi"*), `day_chuyen`, `wants_export_excel`.
     - Nguồn: `tech_norm_versions` + `tech_norm_items` + `tech_norm_rows` + `tech_norm_matrix_values` đối chiếu với tiêu hao thực tế (tái sử dụng `mergeRealAndLegacy` + `loadAdjustmentDocumentIds` từ Kho và tổng tấn thành phẩm `lots`) để tính **định mức/tấn vs thực tế/tấn & tỷ lệ vượt/tiết kiệm (%)**.
- **Ví dụ nghiệm thu GĐ 7**:
  - *"Tháng 11/2026 tỷ lệ kiểm nghiệm đạt CSR10 là bao nhiêu phần trăm, chỉ tiêu nào hay bị rớt nhất?"*
  - *"So sánh định mức và tiêu hao thực tế Acid Formic quý 4/2026 và xuất Excel"*

---

## 3. Giai đoạn 8 — Chấm công (`attendance`) & Công việc / KPI (`kpi`)

- **File mới**: `src/lib/ai/tools/hr-kpi-tools.ts` → đăng ký vào `src/lib/ai/tools/registry.ts`.
- **4 Typed Tools** (bắt buộc giữ **Strict Personal vs Manager Privacy Parity**):
  1. `query_attendance_summary` (yêu cầu `ctx.canAttendanceView`):
     - Tham số: `from_date`, `to_date`, `month` (`YYYY-MM`), `staff_keyword`, `unit_or_section`, `only_mine`, `wants_export_excel`.
     - Nguồn: `attendance_records`, `attendance_daily_sheets`, `attendance_sheet_sections`, `attendance_sheet_lines`, `attendance_job_types`, `attendance_absence_reasons`, `attendance_month_closes`.
     - **Khóa quyền riêng tư**: Nếu `!ctx.canAttendanceAll` → CHỈ trả dữ liệu chấm công của chính nhân sự gắn với `ctx.actor.userId` (qua `maintenance_staff.profile_id`), tuyệt đối không lộ bảng công người khác!
  2. `query_attendance_leave` (yêu cầu `ctx.canAttendanceView`):
     - Tham số: `year`, `staff_keyword`, `only_mine`.
     - Nguồn: `attendance_leave_ledger` + `attendance_absence_reasons` — tra cứu ngày phép năm còn lại, phép thưởng, lịch sử nghỉ (khóa đúng phạm vi bản thân nếu `!ctx.canAttendanceAll`).
  3. `query_kpi_tasks` (yêu cầu `ctx.canKpiView`):
     - Tham số: `from_date`, `to_date`, `status`, `department`, `assignee_keyword`, `only_mine`, `only_overdue`, `wants_export_excel`.
     - Nguồn: `kpi_tasks` + `kpi_task_members` + `kpi_task_transfers` + `kpi_5s_evaluations`.
     - **Khóa quyền riêng tư**: Nếu `!ctx.canKpiViewAll` → chỉ giữ công việc do `ctx.actor.userId` tạo, được giao (`kpi_task_members`), hoặc thuộc phòng ban do `ctx.viewer.leaderDeptCode` phụ trách.
  4. `query_kpi_scores` (yêu cầu `ctx.canKpiView`):
     - Tham số: `month` (`YYYY-MM`), `department`, `staff_keyword`, `only_mine`, `wants_export_excel`.
     - Nguồn: `kpi_monthly_scores` + `kpi_score_adjustments` + `kpi_appeals` + `kpi_daily_evaluations`.
     - **Khóa quyền riêng tư**: Nếu `!ctx.canKpiViewAll` → chỉ trả điểm KPI của chính `ctx.actor.userId` (hoặc nhân sự trong phòng nếu là `leaderDeptCode`).
- **Ví dụ nghiệm thu GĐ 8**:
  - *"Tháng 11/2026 tôi đi làm bao nhiêu công, có bao nhiêu ca đêm và còn mấy ngày phép?"*
  - *"Những công việc KPI nào của tôi đang quá hạn trong tuần này?"*

---

## 4. Giai đoạn 9 — Bản đồ lô & EUDR (`map`, `eudr`), Ghi chú nhanh (`notes`) & Hoàn thiện

- **File mới**: `src/lib/ai/tools/eudr-notes-tools.ts` → đăng ký vào `src/lib/ai/tools/registry.ts`.
- **3 Typed Tools**:
  1. `query_forest_plots` (yêu cầu `ctx.canEudrView`, chặn `customer`):
     - Tham số: `keyword` (mã lô vườn `Ten`, đội nhỏ, giống cao su), `doi`, `nam_trong`, `chung_nhan`, `wants_export_excel`.
     - Nguồn: `forest_plots` + `forest_plot_code_aliases` (ưu tiên DB `forest_plots` theo quy ước `AGENTS.md`), tổng hợp diện tích (ha), số lô vườn, giống, năm trồng, năm mở cạo, tổng cây kiểm kê.
  2. `query_eudr_order_trace` (yêu cầu `ctx.canEudrView && ctx.canExportView`):
     - Tham số: `ma_don` (hoặc `so_hop_dong`, `customer_keyword`).
     - Truy xuất chuỗi EUDR đầy đủ cho 1 đơn hàng xuất khẩu: `export_orders` → `lots` → `ngans` → `dispatch_delivery_points` → `forest_plots` (tổng số lô vườn nguồn, tổng diện tích, trạng thái hồ sơ/file EUDR đính kèm, phát hiện mã lô chưa ánh xạ).
  3. `query_operation_notes` (yêu cầu `ctx.canNotesView`):
     - Tham số: `keyword`, `from_date`, `to_date`.
     - Nguồn: `operation_notes` + `operation_note_shares` — **chỉ** đọc ghi chú do `ctx.actor.userId` tạo HOẶC được chia sẻ cho `ctx.actor.userId` (bảo vệ tuyệt đối quyền riêng tư ghi chú cá nhân).
- **Hoàn thiện cuối GĐ 9**:
  - Cập nhật `buildSystemInstruction()` trong `src/app/api/ai/doc-assistant/route.ts` bao phủ đủ 33 Typed Tools trên toàn bộ 17 phân hệ ERP.
  - Cập nhật `.claude/rules/34-erp-ai-assistant.md` bổ sung danh mục GĐ 6–9 và bảng quy ước bảo mật cho Chấm công / KPI / Ghi chú.
  - Chạy `npx tsc --noEmit` và `npx eslint` sạch 0 lỗi / 0 cảnh báo sau mỗi giai đoạn (GĐ 6, GĐ 7, GĐ 8, GĐ 9).

---

## 5. Lưu ý Kỹ thuật rút kinh nghiệm từ GĐ 1–5 (Tránh lặp lại)

1. **Không giả định cột `factory_id` trên bảng con**: Ví dụ `lot_transactions` không có `factory_id` — luôn kiểm tra migration SQL trước khi viết `.eq("factory_id", ...)` trên bảng detail/line; cô lập nhà máy qua tập ID cha đã lọc theo `factory_id` hoặc join `!inner`.
2. **Chuẩn hóa dấu gạch ngang Unicode**: `normalizeVi()` đã quy đổi `–`/`—` (`\u2010-\u2015\u2212`) sang `-` để không trượt mã khi người dùng copy-paste.
3. **Bắt lỗi PostgREST đúng chuẩn**: `fetchAllPaginated` ném object lỗi PostgREST (không phải `instanceof Error`), `route.ts` đã có `extractErrorMessage()` và `try/catch` cô lập từng tool.
4. **Giới hạn kích thước `modelResponse`**: Khi bảng có nhiều dòng (VD chấm công cả nhà máy hoặc hàng trăm lô vườn), chỉ trả top 20–30 dòng tóm tắt cho Gemini + số liệu tổng hợp đầy đủ, còn toàn bộ chi tiết đưa vào file Excel 2 sheet (`buildSignedExcelAction`).

---

## 6. Câu lệnh mở đầu nhanh cho Session sau

```text
Đọc docs/plan-erp-ai-assistant-phase6-9.md và .claude/rules/34-erp-ai-assistant.md, bắt đầu triển khai Giai đoạn 6 (Điều xe & Đề nghị mua vật tư) và Giai đoạn 7 (Chất lượng chuyên sâu, Kiểm soát quá trình & Định mức KTKT) — chạy tsc & eslint kiểm tra sạch sau mỗi giai đoạn.
```
