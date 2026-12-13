# Bàn giao 2026-12-13 — Sửa sau test F09 / Hành chính / nút AI + Đợt 5A bước 1–3

## Đã code (CHƯA commit, tsc + eslint sạch)
Phần 1 — sửa sau test (rule 06 mục 4.35, 31 / 32 / 34 mục cuối), migration `20261270_fixes_after_test_f09.sql`:
1. Thành phẩm + Chấm công → Phiếu điểm danh: 2 tab Mủ tạp | Mủ nước.
2. Màn quét / tra cứu nhãn / modal đổi ngăn: kiện Mủ nước ghi "hồ" (`tUnit`, `tankWording` trong `confirm/i18n.ts`).
3. Ô Ghi chú khi quét nhớ 5 mục gần nhất (localStorage).
4. "Mã nguồn gốc" thay "Ghi chú" ở PDF sản lượng ngày / chi tiết ngăn / báo cáo kỳ ngăn / chi tiết lô + Excel AI (điều xe, nguyên liệu).
   F11 / F12 giữ "Ghi chú" (mẫu giấy ISO).
5. Nút Trợ lý AI: Sparkles xanh trên nền trắng, kéo tự do 2 chiều, lề 16px, hover phóng + tooltip, nút thu gọn vào mép.
6. Tên ca theo ca trưởng: chuyển sang Cài đặt → Hệ thống → Nhân sự, chọn từ danh sách nhân sự.
7. Hồ Mủ nước trần 105% QK (dự đoán, quét, RPC gửi nháp, dự đoán RPC). `scripts/check-latex-confirm-split.mjs` 10/10 ĐẠT.
8. Tổ cơ điện: bỏ chip "Hành chính" ở hàng Ca; Bảo dưỡng định kỳ luôn chọn được, khung Từ – Đến giờ sửa được (RPC nhận giờ).

Phần 2 — Đợt 5A bước 1–3 (rule 30 mục cuối), migration `20261271_tech_norms_group_split.sql`.

## Chạy trước khi test (Supabase SQL Editor, đúng thứ tự)
20261268 → 20261269 (nếu chưa) → `20261270_fixes_after_test_f09.sql` → `20261271_tech_norms_group_split.sql`.
Kiểm sau 20261271: `select code, name from tech_norm_versions where code = 'DM2026-TACH-NGUON';` có 1 dòng / nhà máy;
`select label, nguon_codes, report_cluster from tech_norm_rows r join tech_norm_versions v on v.id = r.version_id where v.code = 'DM2026-TACH-NGUON' order by sort_order;`

## Test tay
- T1. Thành phẩm: 2 tab, mỗi tab chỉ lô dây chuyền đó; quét QR lô Mủ nước khi đang ở tab Mủ tạp ⇒ tự sang tab Mủ nước.
- T2. Chấm công → Phiếu điểm danh: 2 tab, thẻ số liệu theo tab.
- T3. Quét kiện CV60: mọi chữ "ngăn" thành "hồ" (VI + Khmer); kiện CSR10 vẫn "ngăn".
- T4. Lưu tạm có ghi chú 6 lần khác nhau ⇒ chỉ 5 chip mới nhất, chạm điền, × bỏ.
- T5. PDF sản lượng ngày / chi tiết ngăn / chi tiết lô: cột "Mã nguồn gốc".
- T6. Nút AI: kéo tới giữa màn hình được, không lẹm mép phải; rê chuột phóng + tooltip; ‹/› thu gọn ⇒ thẻ hẹp ở mép, bấm hiện lại.
- T7. Cài đặt → Nhân sự (cuối trang): "Đổi ca trưởng" chỉ chọn trong danh sách, người là trưởng Ca đó đứng đầu; F09 in đúng tên.
- T8. Hồ QK 7.000 kg: quét tới 7.350 kg được, vượt bị chặn "105% quy khô hồ"; màn Dự đoán ghi "105% QK".
- T9. Tổ cơ điện: chưa chọn ca ⇒ chỉ thẻ "Bảo dưỡng máy móc định kỳ" sáng; tick ⇒ khung 07:30 – 17:00, đổi 08:00 – 16:00 ⇒ lưu, mở lại
  đúng giờ, TKSX nhóm "Hành chính (08:00 – 16:00)"; chọn thêm Ca B + Trực ca ⇒ được; chọn Cả ngày ⇒ bị chặn.
- T10. Xuất kho: dòng có "Mã nguồn gốc" + "Dây chuyền", "Áp cho cả phiếu"; ghi sổ ⇒ chi tiết phiếu hiện 2 cột.

## Đợt 5A — còn lại (bước 4–8, thứ tự)
4. `src/lib/norms/compute.ts`: hàm bọc `computeReconciliationScopes(input)` ⇒ `{ nt, tm, gc, chung }`: lọc tp / nl / thayBoc theo
   `normGroupOf` (nguồn lô / `ma_nguon` + Mã nguồn gốc); xuất kho theo tag (`tech_norm_export_tags`) > `ky_hieu_kt` dòng phiếu; chỉ tiêu
   `allocation_mode = chung` (+ km, đồng hồ) chỉ vào scope chung; kiểm kê tồn xưởng ⇒ NT; `phan_bo_dinh_muc` chia theo tỷ lệ cho phép.
   Bất biến: Σ 4 phạm vi = toàn nhà máy (hàm cũ `computeReconciliation` giữ nguyên).
5. `reconcile-loader.ts`: join `inventory_document_lines` qua `inventory_stock_movements.document_line_id` lấy ky_hieu_kt / day_chuyen; nạp
   tags (bảng chưa có ⇒ rỗng); GC NL khô từ Sản lượng (`ma_nguon` gc*).
6. Tab Đối soát: `SegmentedTabs` NT · TM · GC · Chung; dòng xổ phiếu xuất sửa Mã nguồn gốc / Dây chuyền (ghi tag + lý do, khoá ngày).
7. Snapshot + Mẫu 8A: `linesByGroup` / `outsideByGroup` chỉ khi có (hash báo cáo cũ không đổi); 8A in 4.1 / 4.2 / 4.3 / 4.x.
8. `scripts/check-norms-group-split.mjs` (chỉ đọc) T10, T11/2026 — Σ phạm vi = toàn nhà máy.
Kèm: PDF A5 phiếu xuất in Mã nguồn gốc / Dây chuyền (`src/lib/inventory-document-pdf.ts`).

## Prompt mở đầu phiên sau
```
Đọc CLAUDE.md, .claude/rules/30-norms-module.md (mục cuối "Đợt 5A"), .claude/plans/ban-giao-dot5a-buoc4-8-2026-12-13.md và
cung_cap_dl/plan-dinh-muc-mu-nuoc-va-tach-nguon-2026-12-08.md (Phần I mục 4, Phần III 6.4). Báo kết quả test T1–T10 nếu tôi gửi.
Sau đó code Đợt 5A bước 4 → 8, mỗi bước tsc + eslint, cuối phiên bàn giao.
```
