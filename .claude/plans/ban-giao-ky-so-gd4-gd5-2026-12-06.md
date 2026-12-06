# Bàn giao: Ký số — GĐ4 (F11/F12 tách riêng + ký số) & GĐ5 (phiếu hệ thống trong "Thực hiện hồ sơ ISO")

Kế hoạch gốc 5 GĐ: `C:\Users\Software\.claude\plans\lexical-waddling-moonbeam-of-808cb637-0d84-4997-8015-e1cf1d940f54.md`.

## Trạng thái tới 2026-12-06
- GĐ1 / GĐ1b / GĐ1c (ISO soạn thảo bộ tài liệu, QR bắt buộc, xác nhận vị trí theo tài liệu — migration 20261245 ĐÃ CHẠY),
  GĐ2 (Văn bản bỏ qua QR, chỉ Lãnh đạo ký phải qua cài đặt), GĐ3 (chuẩn màn ký): test desktop PASS, ĐÃ push main `e7b68b5`.
  GĐ3 trên mobile: người dùng đang test production. Chi tiết: rule 16 (mục cuối), rule 22 (mục cuối), rule 29 mục I.
- Còn file đang sửa dở NGOÀI phạm vi ký số, CHƯA commit (phiên khác, tối ưu dev): `.gitignore`, `eslint.config.mjs`,
  `next.config.ts`, `src/app/globals.css`, `tsconfig.json`, `src/lib/auth.ts`, `src/app/dashboard/iso/_components/iso-shell.tsx`,
  các file xoá trong `cung_cap_dl/`. KHÔNG commit chung khi chưa hỏi người dùng.

## Quyết định đã chốt (không hỏi lại)
- Ký F09/F11/F12: 2 bước **Người lập → Giám đốc**. Giám đốc gợi ý = nhân sự tick "Người ký mặc định khi trùng chức vụ"
  (`maintenance_staff.mac_dinh_ky`), người gửi ĐỔI ĐƯỢC trong hộp gửi ký.
- Tên nút trả lại: ISO = "Từ chối"; module khác (gồm Thành phẩm) = "Trả về".
- Chuẩn màn ký (rule 29 mục I): vào màn ký đọc trước, bấm "Ký" mới hỏi PIN; Trả về trong màn ký; hộp lý do Enter.
- Bản cứng vẫn theo quy tắc "render lần đầu sau khi ngày đã phê duyệt đủ ca" (rule 06 mục 4.15) — không đổi.

## GĐ4 — F11 / F12 tách riêng + ký số
### Hiện trạng (đã khảo sát)
- `src/app/dashboard/product/confirm/report-bundle.ts`: `prepareDailyReport` (:234) → `buildDailyReport` (:276) dựng CÙNG LÚC
  F11 (`buildLotReportPdf`, `lot-report-pdf.ts`), F12 (`buildDailyReportPdf`, `daily-report-pdf.ts`), gộp F11_F12; ngày khoá đủ ca ⇒
  lưu bản cứng F11 → F12 → F11_F12 (bản gộp là dấu "đủ bộ"). F09: `openShiftReport` / `resolveShiftReport` (:150-195).
- Bản cứng: `report-snapshots.ts` + bảng `product_shift_report_snapshots` (loai F09/F11/F12/F11_F12, `lock_ids`, bất biến),
  bucket private `product-shift-reports`; quyền `report-access.ts` (`REPORT_SHIFT_PERMISSIONS`, `REPORT_DAILY_PERMISSIONS`).
- Nơi gọi: `product/page.tsx` (`openReportPdfModal` ~:3580, `handlePdfReportInputsSubmit` ~:3622, `ShiftLockModal` ~:7212),
  `product/confirm/page.tsx` (~:1207-1278), `product/day/[date]/page.tsx` (chỉ F09). UI: `DailyReportPreviewBar`,
  `DailyReportInputForm` (`shift-report-preview-bar.tsx`, `daily-report-input-form.tsx`).
- Chưa có ký số cho F09/F11/F12/F01/F02; PDF chưa vẽ khung ký.
- Lõi ký chung: `src/lib/signing/requests.ts` `createSigningRequest({factoryId, modun, loaiTaiLieu, banGhiId, maHoSo, nguoiTaoId,
  fileBytes, fileExt, signers:[{userId, thuTu, vaiTro, fields}]})`; unique `(factory, modun, loai_tai_lieu, ma_ho_so)` khi đang ký /
  hoàn tất. Route chung `api/signing/create-request` CHỈ nhận dispatch/quality/maintenance (:91-93) ⇒ cần route riêng.
- Mẫu gần nhất để chép: báo cáo kho ngày `src/app/api/inventory/daily-reports/[id]/submit/route.ts` (PDF client dựng +
  `fieldsByRole` → `createSigningRequest`; gửi lại thì huỷ yêu cầu cũ :45-50); người ký dùng chung
  `src/app/api/_lib/report-approvers.ts`. Mẫu modal client: `quality/_components/quality-sign-modal.tsx` (`jsPdfBoxToPt`).
### Việc cần làm
1. Tách F11 / F12: Hub màn quét, header ngày trang Thành phẩm, trang ngày `product/day/[date]` cho chọn "F11", "F12" hoặc cả hai;
   xem / tải / chia sẻ riêng từng phiếu (giữ nút bản gộp để in nhanh). Thêm tab F11/F12 ở trang ngày (hiện chỉ F09).
2. Builder F09/F11/F12 trả thêm toạ độ khung ký (mm) cho 2 vai trò Người lập / Giám đốc (khối ký cuối phiếu) — cách làm như
   `buildQualityKqknPdfForSigning`. Bản cứng cũ bất biến.
3. Ký số dựa trên BẢN CỨNG (chỉ khi ngày đã phê duyệt đủ ca): nút "Gửi ký" ⇒ route mới `api/product/report-sign/submit`
   (xác thực `assertReportAccess`, quyền theo loại phiếu) ⇒ `createSigningRequest` modun `product`, loai `product_f09|f11|f12`,
   `maHoSo = <ngày>`, `banGhiId` = id bản cứng. Hộp gửi ký chọn Người lập (mặc định chính mình) + Giám đốc (`mac_dinh_ky`).
4. Thêm `product` vào `src/lib/signing/labels.ts`, file-url (quyền xem bản cứng), thông báo (`notify.ts`), chuông `getProductTasks`
   (nếu chưa có) — kiểm cách các modun inventory_report / norms đã làm.
5. Admin huỷ phê duyệt ca (khoá đổi ⇒ bản cứng hết hiệu lực) ⇒ huỷ yêu cầu ký đang chạy của ngày đó.
6. Trạng thái ký hiện ở trang ngày (StatusBadge + SignStatusBadge, rule 29) và ở thanh preview.
7. Migration (chạy tay): cột `yeu_cau_ky_id` (+ trạng thái) trên `product_shift_report_snapshots` hoặc bảng nối riêng (bảng snapshot
   có trigger chặn UPDATE ⇒ nên dùng BẢNG NỐI `product_report_sign_requests(snapshot_id, yeu_cau_ky_id, trang_thai…)`).

## GĐ5 — "Thực hiện hồ sơ ISO" chứa phiếu hệ thống
### Hiện trạng
- `iso_form_instances.template_doc_id` NOT NULL → `iso_documents`; danh sách `iso/forms/page.tsx` giới hạn 100 dòng, chỉ lọc trạng thái.
- Mã phiếu hard-code trong builder: F09 `shift-report-pdf.ts:26`, F11 `lot-report-pdf.ts:14`, F12 `daily-report-pdf.ts:20`,
  F01/F02 `src/lib/attendance/f01-model.ts:77-78` (+ F10/F03 `src/lib/storage-pdf.ts`).
- Bản cứng F01/F02: bảng `attendance_sheet_snapshots`, bucket `attendance-sheet-reports`, `sheet-report-actions.ts`, `f01-client.ts`.
### Việc cần làm (phương án đã chọn: sổ đăng ký riêng, KHÔNG nhét vào iso_form_instances)
1. Migration: bảng `iso_generated_records` (factory_id, ma_tai_lieu, iso_document_id NULL — tra theo mã có hiệu lực, modun, loai,
   ngay, day_chuyen NULL, storage_bucket, storage_path, sha256, nguon_table, nguon_id, yeu_cau_ky_id NULL, created_by, created_at);
   RLS SELECT theo nhà máy + quyền (iso.view_library | iso.forms.view_all | admin | quyền gốc của module), ghi qua service role.
2. Hàm server dùng chung `registerGeneratedRecord(...)` gọi trong `finalizeReportSnapshot` (product) và `finalizeSheetSnapshot`
   (attendance) — phiếu phát sinh sau này chỉ cần gọi hàm này. Script nạp bản cứng đã có (xem trước → `--apply`).
3. `iso/forms/page.tsx`: tab "Phiếu hệ thống" — lọc mã tài liệu (multi), từ–đến ngày, dây chuyền, trạng thái ký; ô tìm theo mã;
   phân trang `.range()`; con mắt mở xem bản cứng qua route kiểm quyền (dùng `getReportSnapshotUrl` / `getSheetSnapshotUrl`).
4. Ghi rule mới cho sổ đăng ký (rule 20 mục cuối) + cập nhật rule 06 / 31.

## Prompt mở đầu phiên sau
```
Đọc CLAUDE.md, rule 06 (mục 4.8, 4.9, 4.15), rule 20, rule 29 (mục I), rule 31 (mục F01/F02 bản cứng) và file
.claude/plans/ban-giao-ky-so-gd4-gd5-2026-12-06.md. Làm GĐ4 trước: tách F11/F12 riêng + ký số 2 bước Người lập → Giám đốc
theo đúng mục "GĐ4 — Việc cần làm". Đọc code thật trước khi sửa, đề xuất migration (bảng nối product_report_sign_requests)
và hỏi tôi trước khi chạy. Kiểm bằng npx tsc --noEmit + npx eslint <file>, không npm run build. Cuối phiên bàn giao
theo rule 29 mục E rồi dừng chờ test trước khi sang GĐ5.
```
