# Bàn giao 2026-12-12 — F09 tách dây chuyền · Bảo dưỡng "Hành chính" · Nút Trợ lý AI · Đợt 5A định mức

Kế hoạch đã duyệt: `C:\Users\Software\.claude\plans\h-y-kh-c-ph-c-cryptic-swan-of-36862d9c-2d97-4c00-b527-852414519af1.md`.

## Đã code (CHƯA commit, tsc + eslint sạch)
- A. F09 tách 2 phiếu Mủ tạp / Mủ nước (rule 06 mục 4.34) — migration `20261268_product_f09_day_chuyen.sql`.
- B. Việc giờ cố định "Hành chính" ở tổ phân ca (rule 31 mục cuối) — migration `20261269_attendance_job_fixed_hours.sql`.
- C. Nút Trợ lý AI tròn, kéo được, avatar giới tính ngược (rule 34 mục 5) — không migration.
- D. Ảnh phiếu điều xe: "ជ័រទឹក/Mủ nước" | "ជ័រកក/Mủ tạp" (rule 32 mục cuối). Test 3–5 sau 2C: ĐẠT; việc treo H11 / phiếu
  Mủ tạp 10/12 đóng (dữ liệu test đã xoá).

## Chạy trước khi test / deploy
1. `20261268_product_f09_day_chuyen.sql` → 2. `20261269_attendance_job_fixed_hours.sql` (Supabase SQL Editor, idempotent).
   Kiểm sau khi chạy 20261269: `select ten, gio_co_dinh_bd, gio_co_dinh_kt from attendance_job_types where gio_co_dinh_bd is not null;`
   phải ra "Bảo dưỡng máy móc định kỳ" 07:30 / 17:00 (tên khác ⇒ vào Cài đặt → Chấm công → Công việc nhập "Giờ cố định").

## Test tay
- A1. Ngày có lô cả CSR10 (Mủ tạp) lẫn CV60 (Mủ nước): danh sách Thành phẩm → icon Phiếu TP ⇒ hộp chọn "F09 Mủ tạp / F09 Mủ nước";
  mỗi PDF chỉ lô của dây chuyền đó, ô Ngày ghi "Dây chuyền: …", bảng lũy kế chỉ CSR của dây chuyền đó.
- A2. Ngày chỉ 1 dây chuyền ⇒ mở thẳng như cũ. Hub màn quét: nút "Phiếu TP" như A1/A2 (song ngữ Khmer).
- A3. Phê duyệt đủ ca ⇒ mở từng phiếu ⇒ 2 bản cứng; modal Phê duyệt ca liệt kê "F09 · Mủ tạp", "F09 · Mủ nước"; Thực hiện hồ sơ ISO có
  2 phiếu hệ thống F09 (tiêu đề kèm dây chuyền).
- A4. Ngày CŨ đã có bản cứng F09 gộp ⇒ chỉ 1 phiếu (gộp), hint "Bản cứng GỘP 2 dây chuyền".
- A5. Trang ngày `/dashboard/product/day/<ngày>`: tab F09 có thanh chọn dây chuyền; Tải PDF / Chia sẻ ảnh đúng phiếu đang xem.
  F11 / F12 không đổi (vẫn chung).
- B1. Màn điểm danh Tổ cơ điện: chạm 1 người ⇒ hàng Ca có chip "Hành chính 07:30–17:00"; tick "Bảo dưỡng máy móc định kỳ" ⇒ dòng
  Hành chính (thẻ việc có nhãn giờ). Chọn thêm Ca B + việc khác ⇒ được (thẻ người "Hành chính + Ca B").
- B2. Người đang "Cả ngày" ⇒ chip Hành chính mờ + câu "Bỏ Cả ngày trước…". Lưu / Gửi / Duyệt bình thường.
- B3. TKSX khối Tổ cơ điện có nhóm "Hành chính (07:30 – 17:00)" đứng đầu; chi tiết phiếu cột Ca ghi "Hành chính 07:30–17:00".
- B4. Trực ca chỉ phân công Ca A vẫn giao được Hành chính; việc thường vẫn chỉ ca mình.
- C1. Nút tròn avatar góc phải dưới; kéo (chuột / ngón tay) đi chỗ khác ⇒ thả ra hít mép trái/phải, tải lại trang vẫn ở đó; chạm
  không kéo ⇒ mở chat (máy tính: khung chat mở về phía mép nút). Tài khoản nam ⇒ avatar nữ, nữ ⇒ nam, chưa khai ⇒ nữ.
- D1. Ảnh phiếu điều xe Mủ tạp / Mủ nước: dòng dây chuyền song ngữ.

## Đợt 5A — CHƯA code (làm đầu phiên sau, theo kế hoạch đã duyệt Phần E)
Đã chốt: 5A Mủ tạp trước; ô "Dây chuyền" trên dòng xuất kho, mặc định Mủ tạp (XLNT chỉ cho Sút / hoá chất nước thải, DCS không
có XLNT); Ký hiệu KT trên dòng xuất, trống = NT; GC dùng định mức TM; chỉ tiêu chung (điện, nước, XLNT, xe nâng, km) không tách nguồn;
khung Nháp mới theo bảng 11 dòng (`cung_cap_dl/plan-dinh-muc-mu-nuoc-va-tach-nguon-2026-12-08.md` Phần I 4.1).
Thứ tự đề xuất:
1. Migration `20261270_tech_norms_group_split.sql`: `inventory_document_lines.ky_hieu_kt`, `day_chuyen` (CHECK Mủ tạp|Mủ nước|XLNT|Chung);
   `tech_norm_export_tags` (mirror `tech_norm_export_exclusions`); `tech_norm_items.allocation_mode`, `split_by_csr`;
   `tech_norm_rows.report_cluster`; khung Nháp mới (RPC `tech_norm_copy_version` + điền 11 dòng). Kiểm lại RPC ghi sổ xuất kho có
   chép cột dòng sang movement không (movement có `document_line_id` ⇒ loader join dòng phiếu, không cần sửa RPC).
2. `src/lib/norms/types.ts`: `NormSourceGroup`, `normGroupFromKyHieu`, `normGroupOf`.
3. Form Xuất kho `inventory/issues/page.tsx` (2 chỗ insert dòng ~990 và ~1270): ô Ký hiệu KT (`RequiredNoteSelect`) + Dây chuyền + nút áp
   cả phiếu; hiện ở chi tiết phiếu + PDF A5. Phiếu X-HO (hồ Mủ nước, RPC `latex_tank_issue_chemicals`) ghi `day_chuyen = Mủ nước`.
4. `compute.ts`: hàm bọc `computeReconciliationScopes(input)` ⇒ { nt, tm, gc, chung } — lọc tp/nl/thayBoc theo nhóm nguồn, exports theo
   tag/ký hiệu dòng, items theo `allocation_mode` (chung ⇒ chỉ scope chung, kèm km + đồng hồ; kiểm kê tồn xưởng ⇒ NT). Bất biến Σ = toàn NM.
5. `reconcile-loader.ts`: nạp ky_hieu_kt / day_chuyen dòng xuất + tags; GC NL khô từ Sản lượng (ma_nguon gc*).
6. Tab Đối soát: SegmentedTabs NT · TM · GC · Chung; dòng xổ phiếu xuất sửa Ký hiệu KT / Dây chuyền (tag + lý do).
7. Snapshot + 8A: `linesByGroup` / `outsideByGroup` chỉ khi có (hash cũ không đổi); 8A in 4.1 / 4.2 / 4.3 / 4.x.
8. `scripts/check-norms-group-split.mjs` (chỉ đọc) T10, T11/2026.

## Prompt mở đầu phiên sau
```
Đọc CLAUDE.md, .claude/rules/30-norms-module.md, .claude/plans/ban-giao-f09-hanh-chinh-ai-va-dot5a-2026-12-12.md (mục "Đợt 5A")
và cung_cap_dl/plan-dinh-muc-mu-nuoc-va-tach-nguon-2026-12-08.md (Phần I mục 4, Phần II 5.1, Phần III 6.1 + 6.4). Báo kết quả test
A–D nếu tôi gửi. Sau đó code Đợt 5A theo thứ tự 1 → 8 (migration bắt đầu 20261270), mỗi bước tsc + eslint, cuối phiên bàn giao.
```
