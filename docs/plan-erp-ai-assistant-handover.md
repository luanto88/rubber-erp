# Kế hoạch Bàn giao Session tiếp theo — Trợ lý AI ERP Hợp nhất (Giai đoạn 2 → 5)

> **Rule bắt buộc đọc trước khi code**: `.claude/rules/33-iso-vanban-ai-assistant.md` và `AGENTS.md`
> **Trạng thái hiện tại (2026-12-10)**:
> - ✅ **Đã hoàn thành & push `main` (Production)**: Trợ lý AI ISO & Văn bản (Voice 2 lớp + Chat + Auto-ZIP 4 loại + Deep-Link URL) **và trọn vẹn Giai đoạn 1** (Hybrid Search cho ISO & Văn bản + Modular Tool Registry + Server Excel Export Engine `exceljs` có ký HMAC-SHA256).
> - ⏳ **Còn lại cho session sau**: Triển khai **Giai đoạn 2 (Bảo trì)**, **Giai đoạn 3 (Quản lý kho)**, **Giai đoạn 4 (Nguyên liệu)**, và **Giai đoạn 5 (Thành phẩm, Kho TP, Xuất kho & Hợp nhất Widget vào `DashboardLayout`)**.

---

## 1. Hiện trạng Hạ tầng đã hoàn thành ở Giai đoạn 1 (Tái sử dụng trực tiếp)

| File | Vai trò đã sẵn sàng |
|---|---|
| `src/lib/ai/doc-assistant-types.ts` | Kiểu dữ liệu chung đã mở rộng sẵn `AssistantModule` đủ 9 module (`iso`, `documents`, `maintenance`, `inventory`, `output`, `storage`, `product`, `warehouse`, `export`) và `AssistantExcelAction`. |
| `src/lib/ai/tools/shared.ts` | `loadAssistantActorContext(actor)` đã nạp sẵn `factoryName`, `departments`, `viewer` và **đầy đủ cờ quyền cho cả 5 giai đoạn** (`canMaintenanceView`, `canMaintenanceCost`, `canMaintenanceViewAll`, `canMaintenanceQrLookup`, `canInventoryView`, `canInventoryAnalytics`, `canInventoryDailyReport`, `canOutputView`, `canStorageView`, `canProductView`, `canWarehouseView`, `canQualityView`, `canExportView`), chặn cứng `role === "customer"`. Có sẵn `buildSignedExcelAction()`, `scoreHybridKeywordMatch()`, `embedTextForHybridSearch()`, `resolveDepartmentFilter()`. |
| `src/lib/ai/tools/iso-docs-tools.ts` | 5 tool ISO & Văn bản (đã nâng cấp Hybrid Search: Keyword Token + `mo_ta_tim_kiem` + Vector RPC `match_iso_templates`/`match_van_ban_documents` + hỗ trợ cả Auto-ZIP và Auto-Excel). |
| `src/lib/ai/tools/registry.ts` | Registry trung tâm — **GĐ 2–5 chỉ cần tạo file tool mới và nối vào `getFunctionDeclarationsForActor()` + `executeAssistantTool()`**. |
| `src/lib/ai/excel-export.ts` | Engine tạo file `.xlsx` nhiều sheet bằng `exceljs` (header nhà máy, tiêu đề, phụ đề ngày, đóng băng header, định dạng số `#,##0.##`, dòng Tổng cộng) + ký nén HMAC-SHA256 (`createSignedExcelToken` / `verifySignedExcelToken`, TTL 30 phút, ràng buộc `uid` + `fid`). |
| `src/app/api/ai/export-excel/route.ts` | `POST /api/ai/export-excel` — xác thực `resolveIsoActor`, chặn `customer`, kiểm chữ ký token và stream `.xlsx`. |
| `src/app/api/ai/doc-assistant/route.ts` | Vòng lặp Gemini 2.5 Flash Function Calling (tối đa 3 bước, fallback `gemini-2.5-flash-lite`, hỗ trợ text & audio base64, trả `cards`, `downloadAction`, `excelAction`, `quickActions`). |
| `src/app/dashboard/_components/doc-ai-assistant.tsx` | UI Voice 2 lớp + Chat + **Auto-ZIP (≤ 200 file)** + **Auto-Excel (`.xlsx`)** + nút xác nhận nhắc nhở 1 click. |

---

## 2. Các Quyết định Nghiệp vụ đã được Người dùng chốt (Bất biến cho GĐ 2–5)

1. **Xuất file Excel (`.xlsx`)**: Khi người dùng yêu cầu *"Tạo file tổng hợp..."* / *"Xuất Excel..."*, AI **tự động tải file `.xlsx` về máy ngay** (gồm Sheet 1 *Tổng hợp* + Sheet 2 *Chi tiết*), kèm thẻ kết quả & nút **"Tải lại Excel"**.
2. **Dữ liệu dầu/vật tư Kho (GĐ 3)**: Mặc định gộp **xuất kho thật (`inventory_stock_movements`) + dữ liệu lịch sử (`inventory_legacy_movements`)** theo đúng quy tắc không cộng trùng `mergeRealAndLegacy` (`src/lib/inventory-daily-report/compute.ts`) và đọc thêm cấu hình cột từ **Mẫu báo cáo ngày 12B / 55-BC** (`inventory_daily_report_templates`) để nhận diện chính xác nhóm mã dầu (VD: *"xe xúc sản xuất"*).
3. **Phân quyền Bảo trì (GĐ 2)**:
   - Khóa chặt cột **Đơn giá / Thành tiền / Tổng chi phí** theo quyền `maintenance.view_cost` (hoặc `admin`) — ẩn hoàn toàn cả trên khung chat lẫn trong file Excel nếu user không có quyền.
   - Tra cứu & tổng hợp vật tư đã thay theo mã thiết bị (VD `MC-3T1`) mở cho user có `maintenance.view` hoặc `maintenance.qr_lookup`.
4. **Bảo mật `customer`**: Ẩn hoàn toàn widget và chặn API `403` cho `role === "customer"`.

---

## 3. Kế hoạch Chi tiết từng Giai đoạn cho Session sau

### Giai đoạn 2 — Module Bảo trì (`maintenance`)
- **Tạo `src/lib/ai/tools/maintenance-tools.ts`** và đăng ký vào `src/lib/ai/tools/registry.ts`.
- **3 Typed Tools**:
  1. `query_equipment_materials`:
     - Tham số: `equipment_keyword` (mã `MC-3T1`, tên *"máy cán 3 trục 1"*, biển số xe), `bo_phan`, `hang_muc` (`Sửa chữa` | `Bảo dưỡng`), `nguon` (`trong_kho` | `ben_ngoai` | `gia_cong`), `from_date`, `to_date`, `wants_export_excel`.
     - Tra cứu trên cả `maintenance_assets` (`ma_tb`, `ten_tb`, `bo_phan`) và `dispatch_vehicles` (`code`, `name`, `plate_number`).
     - Join `maintenance_records` (bỏ `huy`/`tu_choi`, lọc `ngay`) → `maintenance_record_lines` (`asset_id` / `dispatch_vehicle_id`, `noi_dung`, `cac_khac_phuc`) → `maintenance_materials` (`ten_vat_tu`, `dvt`, `so_luong`, `nguon`, `inventory_item_id`, `don_gia`, `loai_tien`, `thanh_tien`).
     - Gom vật tư tái sử dụng `normalizeMaterialName` từ `src/lib/equipment-qr.ts`.
     - **Khóa giá**: Nếu `!ctx.canMaintenanceCost` → bỏ sạch `don_gia`, `thanh_tien`, `cong_tho` trong cả `modelResponse`, `cards` và `excelAction`!
     - Excel 2 sheet: *Sheet 1 — Tổng hợp vật tư* (STT, Mã VT, Tên vật tư, Nguồn, ĐVT, Số lần thay, Tổng SL, [Thành tiền nếu có quyền]); *Sheet 2 — Chi tiết theo biên bản* (Ngày, Mã BB, Hạng mục, Thiết bị, Nội dung hư hỏng, Cách khắc phục, Vật tư, ĐVT, SL, [Đơn giá, Thành tiền], Trạng thái).
  2. `query_maintenance_records`:
     - Lọc/đếm `maintenance_records` theo `from_date`, `to_date`, `bo_phan`, `equipment_keyword`, `hang_muc`, `loai_sua_chua` (`lon`/`nho`), `trang_thai` (`cho_duyet`/`da_duyet`/`tu_choi`), `wants_export_excel`. Link chi tiết `/dashboard/maintenance/records/[id]`.
     - Nếu `!ctx.canMaintenanceViewAll`: lọc lại chỉ giữ biên bản "Của tôi" (`created_by === uid` hoặc tên nằm trong `nguoi_tao`/`nv_phu_trach`/`phu_trach_bao_tri` hoặc có trong `nguoi_ky`).
  3. `query_maintenance_cost_summary`:
     - Chỉ khai báo / thực thi khi `ctx.canMaintenanceCost === true`! Tổng hợp chi phí vật tư + công thợ theo thiết bị / bộ phận / tháng / `nguon_chi`, xuất Excel tổng hợp chi phí.
- **Ví dụ nghiệm thu GĐ 2**:
  - *"Tạo file tổng hợp vật tư sửa chữa cho máy cán 3 trục 1 mã MC-3T1 từ 1/2/2026 đến 31/5/2026"* → Auto tải Excel `.xlsx` 2 sheet khớp số liệu trang Lý lịch thiết bị.

---

### Giai đoạn 3 — Module Quản lý kho vật tư / Hóa chất / Dầu (`inventory`)
- **Tạo `src/lib/ai/tools/inventory-tools.ts`** và đăng ký vào `src/lib/ai/tools/registry.ts`.
- **3 Typed Tools** (yêu cầu `ctx.canInventoryView`):
  1. `query_inventory_usage`:
     - Tham số: `item_or_group_keyword` (VD: *"dầu xe xúc sản xuất"*, *"DOXU12"*, *"Acid Formic"*), `warehouse_code` (`KDDX`, `KDMT`, `KA`, `KB`...), `from_date`, `to_date`, `group_by` (`month` | `item` | `warehouse` | `day`), `include_legacy` (mặc định `true`), `wants_export_excel`.
     - **Nhận diện nhóm dầu/vật tư thông minh**:
       1. Đọc `inventory_daily_report_templates` (`is_active = true`, `kieu IN ('dau_12b', 'vt_hc')`) → đối chiếu `item_or_group_keyword` với nhãn cột (`config.columns[].label` + `subLabel`) để lấy thẳng danh sách `itemIds` chuẩn Mẫu 12B / 55-BC (ví dụ cột *"Xe xúc sản xuất"*).
       2. Kết hợp đối chiếu `inventory_items` (`code`, `name`, `equipment_name`, `uses_shared_oil_stock`, `category_id`).
     - Truy vấn `inventory_stock_movements` (`movement_type = 'export'`, `movement_date` trong `[from_date, to_date]`) + `inventory_legacy_movements` (nếu `include_legacy`), gộp chuẩn bằng `mergeRealAndLegacy` từ `src/lib/inventory-daily-report/compute.ts`.
     - Excel 2 sheet: *Sheet 1 — Tổng hợp theo tháng / mã vật tư* (có dòng Tổng cộng); *Sheet 2 — Chi tiết phát sinh xuất kho* (Ngày, Số phiếu / Nguồn lịch sử, Kho, Mã VT, Tên VT, ĐVT, Số lượng xuất, Người nhận / Ghi chú).
  2. `query_inventory_stock`:
     - Truy vấn tồn hiện tại từ `inventory_stock_balances`, `inventory_oil_stock_pools` (cho mã `uses_shared_oil_stock = true`), `inventory_lot_balances`; lọc `warehouse_code`, `keyword`, `only_low_stock` (`on_hand < min_stock`), `expiring_within_days` (`expiry_date <= today + N`).
  3. `query_inventory_documents`:
     - Truy vấn `inventory_documents` + `inventory_document_lines` theo `document_type` (`import`/`export`/`transfer`), `warehouse_code`, `status`, `from_date`, `to_date`, `keyword`; link mở `/dashboard/inventory/document/[type]/[id]`.
- **Ví dụ nghiệm thu GĐ 3**:
  - *"Tổng hợp dầu sử dụng cho xe xúc sản xuất năm 2026"* → khớp số tổng Báo cáo 12B, auto xuất Excel theo 12 tháng + chi tiết.

---

### Giai đoạn 4 — Module Nguyên liệu (`output` Sản lượng & `storage` Kho nguyên liệu)
- **Tạo `src/lib/ai/tools/raw-material-tools.ts`** và đăng ký vào `src/lib/ai/tools/registry.ts`.
- **3 Typed Tools**:
  1. `query_raw_material_output` (yêu cầu `ctx.canOutputView`):
     - Truy vấn `production_records` theo `from_date`, `to_date`, `doi` (`0` = Thu mua `TM`, `1..12`), `so_xe`, `loai_mu` (`mn`/`ct`/`dct`/`dkt`/`dt`/`all`), `group_by` (`doi`/`day`/`month`/`vehicle`), `wants_export_excel`.
     - Tính tổng khối lượng tươi, **DRC bình quân gia quyền** (`Σ(tuoi × drc) / Σ(tuoi)`), tổng khối lượng quy khô cho đủ 5 loại mủ + tổng chung. Xuất Excel 2 sheet.
  2. `query_raw_material_storage` (yêu cầu `ctx.canStorageView`):
     - Truy vấn `ngans` (chung danh sách cả `N1..N24` lẫn mã nhập tay `BN`, `10.2`, `MN` theo quy ước `AGENTS.md`).
     - Suy diễn trạng thái theo đúng mốc ngày: `Đang nhận`, `Đóng`, `Chờ sản xuất` (`hiện tại - tu_ngay >= 21` hoặc chuyển tay `>= 6`), `Đang sản xuất`, `Đã sản xuất`.
     - Kèm tổng hợp tồn hồ mủ nước (`latex_tanks` / `latex_tank_trucks`) khi hỏi về mủ nước tại hồ.
  3. `query_raw_to_finished_ratio` (yêu cầu `ctx.canStorageView && ctx.canProductView`):
     - Đối chiếu tỷ lệ thành phẩm / nguyên liệu khô từng ngăn (`100%–110%` đạt chuẩn).

---

### Giai đoạn 5 — Thành phẩm, Kho TP, Xuất kho & Hợp nhất Widget Toàn ERP
- **Tạo `src/lib/ai/tools/product-export-tools.ts`** và đăng ký vào `src/lib/ai/tools/registry.ts`.
- **4 Typed Tools**:
  1. `query_finished_lots` (yêu cầu `ctx.canProductView`):
     - Truy vấn `lots` (+ ghép trạng thái KQKN từ `qc_results` nếu `ctx.canQualityView`) theo `from_date`, `to_date`, `chung_loai` (`CSR10`/`CSR20`/`CSRL`/`CSR3L`...), `day_chuyen`, `ma_ngan`, `trang_thai`, `qc_status`, `wants_export_excel`.
  2. `query_finished_warehouse` (yêu cầu `ctx.canWarehouseView || ctx.canProductView`):
     - Truy vấn `warehouse_lot_placements` + `warehouse_slots` + `lots` tính tồn kho thành phẩm hiện tại theo chủng loại, vị trí dãy/ô, số lô & tổng tấn tồn.
  3. `query_export_orders` (yêu cầu `ctx.canExportView` — đã chặn `customer`):
     - Truy vấn `export_orders` + `customers` + `lot_transactions` + `export_pallet_types` theo `from_date`, `to_date`, `customer_keyword`, `chung_loai`, `trang_thai`, `wants_export_excel`.
  4. `query_lot_traceability` (yêu cầu `ctx.canProductView`):
     - Truy xuất 360° theo mã lô (`ma_lo`): Ngăn NL nguồn → Thông tin SX (`lots`) → KQKN (`qc_results`) → Vị trí Kho TP (`warehouse_lot_placements`) → Đơn hàng Xuất kho & Khách hàng (`export_orders`).
- **Hợp nhất Widget UI lên `src/app/dashboard/layout.tsx`**:
  - Chuyển `<DocAiAssistant />` thành component dùng chung gắn 1 lần duy nhất trong `src/app/dashboard/layout.tsx` (gỡ mount riêng ở `iso-shell.tsx` và `documents-shell.tsx`).
  - Tự nhận diện `module` hiện tại từ `usePathname()` để đổi **4 Prompt Chips gợi ý theo đúng phân hệ đang đứng**.
  - Ẩn hoàn toàn widget với `role === "customer"`, trang in (`/print`), và user không có quyền xem bất kỳ module nào được hỗ trợ.
  - Cập nhật `buildSystemInstruction()` trong `src/app/api/ai/doc-assistant/route.ts` bổ sung mô tả ngữ cảnh các phân hệ mới.
  - Tạo file quy chuẩn `.claude/rules/34-erp-ai-assistant.md` sau khi nghiệm thu toàn bộ GĐ 5.

---

## 4. Câu lệnh mở đầu nhanh cho Session sau

```text
Đọc docs/plan-erp-ai-assistant-handover.md và .claude/rules/33-iso-vanban-ai-assistant.md, tiếp tục triển khai Giai đoạn 2 (Module Bảo trì) và Giai đoạn 3 (Quản lý kho) — chạy tsc & eslint kiểm tra sạch sau mỗi giai đoạn.
```
