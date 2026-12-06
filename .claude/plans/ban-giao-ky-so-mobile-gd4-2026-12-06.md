# Bàn giao: sửa màn ký mobile (sau test GĐ3) + GĐ4 ký số F11/F12 — 2026-12-06

Kế hoạch đã duyệt: `C:\Users\Software\.claude\plans\pasted-content-id-466f-tr-c-k-splendid-cocke-of-969a7adb-d4c7-499e-a1fa-2475b706aedf.md`.
Trạng thái: ĐÃ CODE, `npx tsc --noEmit` 0 lỗi, `npx eslint` 0 lỗi; CHƯA commit, CHƯA test tay. GĐ5 chưa làm.

## 1. Việc đã làm
### Phần A — màn ký mobile
- Tab mặc định "Tài liệu": `doc-ui/detail-split-layout.tsx` + 16 trang chi tiết (`useState<"doc"|"info">("doc")`), dispatch.
- ISO tài liệu `iso/documents/[id]/page.tsx`: `MobileSignBar` dời xuống cuối trang (hết khoảng trống dưới thanh tab).
- Chân màn ký 3 nút đều: `doc-ui/sign-workspace-shell.tsx` (`SignFooterActions` + `onReturn`/`returnLabel`), Văn bản
  (`documents/[id]`), Thực hiện ISO (`iso/forms/[id]`), ISO hàng loạt (`iso/_components/iso-batch-sign-modal.tsx`), `ky/[id]`.
- Phóng to / thu nhỏ: mới `doc-ui/sign-zoom.tsx`; `SignCanvasArea` nhận `areaRef` + `overlay`; áp 3 modal ký (Văn bản, Thực hiện
  ISO, ISO hàng loạt) — mọi Draggable/Resizable có `scale={zoom}`.
- Bàn phím che ô lý do: `_components/reason-confirm-dialog.tsx` theo `visualViewport`. `ReturnModal` Thực hiện ISO truyền `busy`.
- Thực hiện ISO: bỏ bắt "Xem mẫu vị trí ký" lại; sắp lại cột Ký duyệt (Hành động · Tệp hồ sơ · Người ký · Tiến trình ký).
- Văn bản nhớ vị trí ký: `api/documents/sign/route.ts` (`_mau.file_goc`, `giu_vi_tri`, 409 `CAN_CAI_DAT_VI_TRI`),
  `documents/[id]/page.tsx` (`viTriDaChot`, nút phụ "Cài đặt lại vị trí").
### Phần B — GĐ4
- Mới: `src/lib/system-report-sign/registry.ts`, `pdf-block.ts`; `product/confirm/report-snapshots-core.ts`;
  `src/lib/product-report-sign/server.ts`; route `api/product/report-sign/{route, approvers, submit, cancel-day, _access}`;
  `product/_components/report-sign-dialog.tsx`; migration `supabase/migrations/20261246_product_report_signing.sql`.
- Sửa: `lot-report-pdf.ts`, `daily-report-pdf.ts` (khối ký), `report-snapshots.ts` (sign_boxes, sha256, signable),
  `report-bundle.ts` (lưu sign_boxes, `loadReportSnapshotBytes`, `signHref`), `shift-report-preview-bar.tsx` (F11/F12 riêng),
  `product/day/[date]/page.tsx` (tab F11/F12, ký số, thẻ bảo chứng F09), `product/page.tsx` (huỷ phê duyệt ca ⇒ cancel-day),
  `shift-report-pdf.ts` (dấu "xác nhận nhập kho" + link), `lib/attendance/f01-sheet.ts` ("Phiếu đã được duyệt bởi" + link),
  `lib/pdf-approval-stamp.ts` (label + khung bao), lõi ký: `labels.ts`, `notify.ts`, `file-url`, `sign-field`, `return-request`,
  `cancel-request`, `ky/[id]` (Đóng → trang ngày), `module-tasks.ts` (`getProductTasks`).
- Rule: 06 mục 4.31, 20, 22, 29 mục J, 31.

## 2. Việc người dùng phải làm trước khi test
1. Chạy `supabase/migrations/20261246_product_report_signing.sql` trong Supabase SQL Editor (chưa chạy ⇒ F11/F12 vẫn lập bản cứng
   như cũ nhưng không ký được, route submit báo cần migration).

## 3. Hướng dẫn test tay
**Mobile (điện thoại thật, production hoặc localhost qua IP):**
1. Mở 1 văn bản / tài liệu ISO / hồ sơ Thực hiện ISO / biên bản bảo trì → mặc định ở tab "Tài liệu".
2. ISO tài liệu (bộ có hồ sơ con) tab "Ký duyệt" → không còn khoảng trống lớn dưới thanh tab.
3. Vào màn ký 3 module → trang vừa bề ngang; chụm 2 ngón / nút − + → phóng to thu nhỏ; kéo khung chữ ký khi đang phóng → khung đi
   đúng theo ngón tay; ký xong PDF đúng vị trí.
4. Chân màn ký: 3 nút đều nhau (Trả về/Từ chối · Hủy · Ký); bước 1 không trả lại được ⇒ nút đầu mờ.
5. Bấm Trả về/Từ chối → gõ lý do: ô nhập nằm trên bàn phím.
6. Thực hiện ISO: biểu mẫu đã có mẫu vị trí → người ký bước 1 bấm "Ký & Gửi" ngay (không phải vào Xem mẫu). Cột Ký duyệt: Tệp hồ
   sơ (Thay file) và Người ký (Lưu cấu hình) tách thẻ rõ.
7. Văn bản: gửi ký 1 văn bản PDF (qua cài đặt vị trí) → người ký Trả về → người soạn bấm "Gửi ký" ⇒ gửi thẳng, không vào màn cài
   đặt; bấm "Cài đặt lại vị trí" ⇒ vào màn cài đặt. Thay file rồi gửi ⇒ bắt vào màn cài đặt.
**GĐ4 (sau migration):**
8. Chọn 1 ngày Thành phẩm, admin phê duyệt đủ ca → "Báo cáo ngày" nhập dầu → thanh xem trước có F11 / F12 mỗi phiếu Xem · Tải ·
   Ảnh + "Tải bản gộp"; PDF F11 / F12 có khối ký NGƯỜI LẬP | GIÁM ĐỐC NHÀ MÁY; F12 vẫn 1 trang.
9. Trang ngày `/dashboard/product/day/<ngày>` → tab F11 → "Gửi ký F11" → chọn Người lập (mặc định mình) + Giám đốc → màn ký → ký 2
   bước → tab F11 hiện bản đã ký; Trả về → "Gửi ký lại".
10. Hủy phê duyệt 1 ca của ngày đang ký → yêu cầu ký F11/F12 bị huỷ; phê duyệt lại → lập lại Báo cáo ngày → gửi ký bản mới.
11. Ngày phê duyệt TRƯỚC bản này (bản cứng cũ) → tab F11 báo "tạo trước khi có khung ký".
12. F09 bản cứng mới: dấu "✓ Phiếu được xác nhận nhập kho bởi …", bấm vào mở trang ngày; thẻ "Bảo chứng bản cứng F09" có SHA-256.
13. Phiếu TKSX (F01/F02) bản cứng mới: dấu "✓ Phiếu đã được duyệt bởi …", bấm mở chi tiết phiếu.
14. Chuông ở trang Thành phẩm: "Báo cáo ngày (F11 / F12) chờ bạn ký".

## 4. Còn lại / lệch kế hoạch
- Hub màn quét + header ngày chưa có hộp chọn trước [F11][F12][Cả hai] (F11 và F12 dựng chung 1 lần nhập dầu; tách ở thanh xem
  trước + trang ngày) — người dùng cần thì thêm.
- `ky/[id]` (Bảo trì/Điều xe/KN/ĐNMVT) chưa có nút phóng to (trang vốn vừa bề ngang, pinch trình duyệt dùng được ngoài khung ký).
- `ShiftLockModal` chưa hiện trạng thái ký cạnh bản cứng (xem ở trang ngày).
- Hộp gửi ký F11/F12 đang ghi đè trực tiếp từ trang ngày; Hub màn quét chỉ có link "Ký số F11 / F12 ở trang ngày".
- File đang sửa dở ngoài phạm vi (phiên khác): `.gitignore`, `next.config.ts`, `src/lib/auth.ts`, `iso-shell.tsx`… — KHÔNG commit chung.

## 5. Prompt phiên sau
```
Đọc CLAUDE.md, rule 06 mục 4.31, rule 29 mục I + J, rule 20 (mục cuối), rule 22 (mục cuối), rule 31 (mục cuối) và file
.claude/plans/ban-giao-ky-so-mobile-gd4-2026-12-06.md. Người dùng đã test (kết quả kèm theo) — sửa lỗi nếu có, rồi commit phần
ký số (không commit file ngoài phạm vi). Sau đó làm GĐ5 theo .claude/plans/ban-giao-ky-so-gd4-gd5-2026-12-06.md mục "GĐ5".
```
