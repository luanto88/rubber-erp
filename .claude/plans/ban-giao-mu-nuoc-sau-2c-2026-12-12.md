# Bàn giao — Dây chuyền Mủ nước sau sửa test 2C (2026-12-12)

## Đã xong (commit cùng file này, đã push main)
- Đợt 1 → 2C + F14 + dự đoán 3 tầng + lô duy nhất theo CSR (commit trước `240dccf`) và đợt sửa sau test 2C:
  - Ghi ngược Sản lượng → Điều xe tách theo dây chuyền (rule 15 mục cuối).
  - Chọn xe của hồ chỉ lấy phiếu Mủ nước; chặn chọn trùng (ngày, xe, chuyến) ở form + trigger
    `trg_latex_tank_trucks_guard_dup_trip` (migration 20261267, đã chạy); NH3 khớp đúng `trip_ref` (rule 32 mục cuối).
  - Form hồ: rót mặc định 13:00, kết thúc = bắt đầu + số mương × 5 phút; "Đã điền đủ thông tin hồ" + "Lưu & đóng hồ";
    danh sách chỉ cho Đóng hồ khi đủ (`src/lib/latex/tank-completeness.ts`).
  - Dự đoán: khối phân rã sức chứa (trần − đã quét − đã dự kiến − giữ chỗ − tiếp tục lô dở dang = còn cho lô mới).
  - Ảnh "Phiếu điều xe" song ngữ Khmer/Việt theo `cung_cap_dl/MN/Phiếu điều xe.pdf`; Mủ nước "Phiên trút" + cột "NH3 cấp".
- Migration 20261265, 20261266, 20261267 ĐÃ CHẠY (DB dùng chung localhost / production).
- Dữ liệu: `scripts/repair-latex-dispatch-line-mix.mjs --apply` (người dùng chạy) và
  `scripts/fix-latex-day-2026-12-10.mjs --apply` (2026-12-12): phiếu Mủ nước 10/12 còn đúng 12 xe theo bảng Sản lượng
  (18A, 15A, 12A, 1A, 13A, 4A, 6A, 7A, 9A, 17A, 22A, 3A), NH3 30 lít 5% (= 15 quy 10%), cả 12 xe vào hồ H11 · 10/12;
  Sản lượng thêm 18A, 6A, 7A. Sao lưu: `../rubber-erp-backups/fix-latex-2026-12-10-backup-*.json`.

## Việc còn treo (làm đầu phiên sau)
1. Hồ H11 · 10/12: 3 xe mới 18A, 6A, 7A CHƯA có DRC NM ⇒ QK hồ đang thiếu phần này (9.245,84 kg). Mở form hồ (admin, hồ
   Đang sản xuất), nhập DRC NM 3 xe, bấm "Lưu hồ" ⇒ RPC tính lại QK + phiếu X-HO (NH3 cấp xe 12 × 15 = 180 kg + đổ hồ 30 kg —
   kiểm tồn NH3 tại kho KDD) + đồng bộ Sản lượng.
2. Phiếu Điều xe **Mủ tạp** 10/12 (`a7a90e0f…`, 12 xe trùng phiếu Mủ nước, không có KL mủ tạp) — người dùng quyết có xoá không
   (đang giữ, đã xoá trắng KL Mủ nước).
3. Test tay: ảnh phiếu điều xe Mủ tạp / Mủ nước; màn Dự đoán chọn hồ 10/12 + "Tiếp tục 2cs/26" xem khối phân rã; tạo hồ mới
   kiểm giờ rót mặc định + "Còn thiếu…" + "Lưu & đóng hồ"; nhập Sản lượng 1 ngày có cả 2 phiếu xem KL Mủ nước chỉ vào phiếu Mủ nước.
4. Tên Khmer nhà máy trong Cài đặt thiếu "កៅស៊ូ" so với mẫu — người dùng tự sửa nếu muốn ảnh phiếu đúng mẫu.
5. Test lại F04 (duyệt 2 lần + bản cứng ISO) và F14 với dữ liệu 10/12 đã sửa.

## Giai đoạn tiếp theo: Đợt 5 — Định mức tách nguồn NT / TM / GC + Mẫu 4b
- Thiết kế tổng thể: `cung_cap_dl/plan-dinh-muc-mu-nuoc-va-tach-nguon-2026-12-08.md` (Phần I mục 4 ma trận 11 dòng + 4 chế độ
  hạch toán `allocation_mode`; Phần II 5.1 migration tách nhóm; Phần III 6.4 đối soát & báo cáo).
- Mẫu tháng 11: `.claude/plans/dinh-muc-thu-mua-mau-t11-2026.md`; kế hoạch thu mua: `.claude/plans/dinh-muc-thu-mua-2026-12-07.md`.
- Module định mức hiện có: rule 30 (khung định mức theo dây chuyền × CSR × nguồn, đối soát, báo cáo 8A / 09 ký số).
- Lưu ý số migration: thiết kế ghi `20261250_tech_norms_group_split.sql` nhưng số 20261250–20261267 đã dùng ⇒ dùng số mới từ 20261268.

## Prompt mở đầu phiên sau
```
Đọc CLAUDE.md, .claude/rules/32-latex-line-module.md (mục cuối "Sửa sau test 2C"), .claude/rules/30-norms-module.md và
.claude/plans/ban-giao-mu-nuoc-sau-2c-2026-12-12.md. Bước 1: giúp tôi xử lý "Việc còn treo" 1–2 (hồ H11 10/12 thiếu DRC NM
3 xe, phiếu Mủ tạp 10/12 trùng) và tổng hợp kết quả test mục 3–5. Bước 2: bắt đầu Đợt 5 — Định mức tách nguồn NT/TM/GC +
Mẫu 4b theo cung_cap_dl/plan-dinh-muc-mu-nuoc-va-tach-nguon-2026-12-08.md và .claude/plans/dinh-muc-thu-mua-mau-t11-2026.md:
đọc kỹ, đối chiếu code hiện tại của module Định mức (rule 30), lập kế hoạch chi tiết theo giai đoạn (migration bắt đầu từ
20261268), hỏi lại điểm chưa rõ bằng ví dụ nghiệp vụ thực tế, chờ tôi duyệt rồi mới sửa code.
```
