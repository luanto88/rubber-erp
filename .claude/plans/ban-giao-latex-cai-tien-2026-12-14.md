# Bàn giao — Mủ nước cải tiến sau test (2026-12-14)

## Đã làm (đã push main)
1. Form hồ (`storage/_components/latex-tank-form.tsx`):
   - Chặn trùng mã hồ cùng ngày đánh đông ngay khi gõ; datalist Vị trí hồ = mã đã từng dùng ∪ H11/H12/H21/H22.
   - Chặn mương còn bận (hồ khác chưa Đã sản xuất / cùng ngày) — ô đỏ "Bận: H11 15/12", tooltip đủ ngày + trạng thái, chặn lưu.
   - Enter sang ô kế tiếp (`use-arrow-nav.ts`); ↓/↑ giữ như cũ.
   - Chờ tải xong chuyến + bể NH3 mới đánh giá giới hạn (sửa chớp màn hình).
2. Migration `20261275_latex_trough_busy.sql` — latex_tank_save chép 20261274, chặn mương bận ở máy chủ.
3. `scripts/fill-latex-tsc.mjs` ĐÃ `--apply`: 1 hồ (11/12/2023) + 17 xe có TSC, DRC tính lại (lệch ≤ 0,05), QK NM 3 hồ tính lại.

## Việc người dùng phải làm
0. Chạy `20261275_latex_trough_busy.sql` trên Supabase (production; trước đó 20261268 → 20261274 đã chạy).
   Chưa chạy: giao diện vẫn chặn, chỉ máy chủ chưa chặn.
⚠️ Dữ liệu test hiện có: H11 14/12 (mương 2–8), H11 15/12 (4–10), H11 16/12 (1–6) — đều "Đóng", dùng trùng mương 2–8 ⇒ mở sửa
   các hồ này sẽ báo "mương bận". Xoá hồ test hoặc chuyển các hồ trước sang Đã sản xuất.

## Test tay
1. Tạo hồ mới ngày đã có H11 ⇒ gõ "H11" ⇒ ô đỏ "H11 ngày … đã có", nút Lưu mờ; đổi "H12" ⇒ hết lỗi. Bấm ô Vị trí hồ ⇒ danh sách gợi ý
   có các mã đã dùng.
2. Hồ đang Đóng / Đang SX dùng mương 12 ⇒ hồ mới nhập số mương 12 ⇒ ô đỏ "Bận: H11 dd/mm", chân form "Mương 12 còn bận", không lưu
   được. Hồ cũ chuyển Đã sản xuất ⇒ mở lại form ⇒ nhập được.
3. Enter ở ô Thể tích ⇒ sang TSC hồ ⇒ pH đầu …; Enter trong bảng xe / mương ⇒ sang ô kế tiếp cùng dòng rồi dòng sau; ô Ghi chú (nhiều
   dòng) Enter vẫn xuống dòng; ô Vị trí hồ chọn gợi ý bằng Enter vẫn điền đúng rồi chuyển ô.
4. Mở hồ H11 11/12/2023 và các hồ 14–15/12 ⇒ cột TSC đã có số, DRC NM không còn chữ xám "dữ liệu cũ".

## Prompt mở đầu phiên sau
"Đọc CLAUDE.md, rule 32 mục 'Cải tiến sau test (2026-12-14)' và `.claude/plans/ban-giao-latex-cai-tien-2026-12-14.md`. Hỏi kết quả
test 4 bước; lỗi thì sửa. Sau đó tiếp Định mức Đợt 5A Pha 2B (Mẫu 4b) theo `.claude/plans/ban-giao-dot5a-xong-2026-12-14.md`."
