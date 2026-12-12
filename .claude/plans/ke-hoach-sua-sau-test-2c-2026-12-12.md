# Kế hoạch sửa sau test 2C — Kho nguyên liệu / Mủ nước (2026-12-12) — CHỜ DUYỆT

## 0. Tiến độ hiện tại

- Đã làm xong code: Đợt 1, 1b, 2A, 2B, 2C (F04 + duyệt 2 lần + bản cứng ISO), F14, dự đoán 3 tầng, lô duy nhất theo CSR.
- Commit cuối `240dccf`. Sau đó còn **chưa commit**: 21 file (màn quét, dự đoán, nhãn, Sản lượng…) + 3 migration
  `20261265`, `20261266` (đã chạy localhost), `20261267_latex_fixes_nh3_and_split_carry.sql` (**chưa chạy**, phiên trước
  soạn sẵn: vá NH3 theo xe/chuyến + giữ chỗ khi tách hồ).
- Đang test 2C trên localhost. Production chưa chạy các migration từ 20261250 trở đi (cần kiểm lại danh sách lúc deploy).

## 1. Lỗi NH3 cấp xe không nhận — ĐÃ TÌM RA NGUYÊN NHÂN GỐC (kiểm dữ liệu thật ngày 10/12/2026)

Ngày 10/12 có **2 phiếu Điều xe**: phiếu Mủ nước (16 xe, có NH3 30 lít 5%) và phiếu **Mủ tạp** (12 xe, NH3 trống).
Khi nhập Sản lượng, hàm ghi ngược `writeBackToDispatch` **không phân biệt dây chuyền** ⇒ ghi KL Mủ nước (`kl_mn`) vào cả
12 dòng của phiếu Mủ tạp. Màn chọn xe của hồ coi "có `kl_mn` > 0" là chuyến Mủ nước (`isLatexTrip`) ⇒ hiện cả xe của phiếu
Mủ tạp. Hồ H11 · 10/12 đã chọn 9/12 xe từ phiếu **Mủ tạp** (NH3 = trống ⇒ tối đa 0 ⇒ chặn nhập).

Hệ quả nghiêm trọng hơn: xe **9A, 22A, 13A bị chọn 2 lần** (1 dòng từ mỗi phiếu) ⇒ hồ cộng trùng ~9.425 kg tươi
(≈ 2.800 kg QK). QK hồ 12.127,6 kg hiện tại nhiều khả năng bị thổi phồng.

Sửa (không dùng cách vá "khớp theo xe/chuyến" của 20261267 vì sẽ che lỗi trùng):
1. `writeBackToDispatch`: KL Mủ nước (mn_*) chỉ ghi vào phiếu/dòng **Mủ nước**; KL Mủ tạp (ct/dct/dkt/dt) chỉ ghi vào phiếu
   Mủ tạp. Dòng cũ không có dây chuyền ⇒ giữ cách cũ. Nhập Sản lượng: nếu ngày không có phiếu Mủ nước mà file có KL Mủ nước
   ⇒ cảnh báo vàng (không ghi vào phiếu Mủ tạp).
2. `isLatexTrip`: chỉ nhận dòng/phiếu `day_chuyen = Mủ nước`; dự phòng `kl_mn > 0` CHỈ khi dòng không có dây chuyền (dữ liệu cũ).
3. Form hồ: chặn chọn 2 chuyến cùng (ngày, số xe, chuyến) trong 1 hồ và giữa các hồ; RPC `latex_tank_save` kiểm lại.
4. Bỏ phần 1 (fallback NH3) khỏi 20261267, giữ phần NH3 chính xác theo `trip_ref` + mặc định C% 5%.
5. Script dọn dữ liệu `scripts/repair-latex-dispatch-line-mix.mjs` (xem trước → `--apply`, sao lưu trước khi ghi):
   (a) xoá `kl_mn/drc_mn/kl_mnk` trên dòng phiếu Mủ tạp khi cùng ngày có phiếu Mủ nước chứa cùng xe/chuyến;
   (b) liệt kê xe hồ trỏ phiếu Mủ tạp + cặp trùng — **hướng xử lý cho hồ H11 · 10/12: hỏi anh (câu hỏi Q1)**.

## 2. Form hồ — giờ rót mặc định + "Đã điền đủ thông tin" + nút Đóng hồ

- Hồ mới: Bắt đầu rót = ngày đánh đông **13:00**; Kết thúc rót = Bắt đầu + **số mương × 5 phút**, tự tính lại khi đổi giờ bắt
  đầu / số mương, cho tới khi người dùng sửa tay ô kết thúc (có nút "tự tính" để quay lại). Hồ đã có giữ nguyên giờ đã lưu.
- Vẫn cho Lưu khi chưa đủ (như hiện nay). Chân form có dòng trạng thái:
  - Chưa đủ ⇒ chữ vàng "Còn thiếu: DRC NM xe 7A, số mương thực tế M3, pH đầu…" (bấm để nhảy tới ô).
  - Đủ ⇒ chữ xanh "✓ Đã điền đủ thông tin hồ".
- Đề xuất đặt nút Đóng hồ (anh chọn — Q2):
  - **A (khuyến nghị)**: giữ nút "Đóng hồ" ở dòng danh sách (đã có) + thêm nút **"Lưu & đóng hồ"** ở chân form, chỉ bật khi đủ
    thông tin. Danh sách chỉ hiện "Đóng hồ" khi hồ đã đủ thông tin (thiếu ⇒ nhãn "Thiếu thông tin" + tooltip).
  - B: tự đóng hồ khi lưu đủ thông tin — nhanh nhưng dễ đóng nhầm khi còn xe chưa đổ.
  - C: chỉ ở danh sách như hiện tại (không thêm gì).
- "Đủ thông tin" = điều kiện của RPC Đóng hồ (≥1 xe, CSR, giờ rót, số mương, giờ cán M1) + các ô anh chốt ở Q3.

## 3. Tách hồ / dự đoán hồ tiếp theo — số liệu thật

Lô **2cs/26 (CV60)**: kiện A 36 bành (hồ 09/12), kiện B = 20 (hồ 09/12) + **16 (hồ 10/12)** = đủ 36; kiện C, D chưa có.
Hồ 10/12: QK 12.127,6 (không phải 12.180), đã có 560 kg thật ⇒ còn 11.567,6 kg.
Hệ thống hiện tính: nối tiếp 2cs kiện C + D = 72 bành (2.520 kg) + lô mới tối đa **1 lô 3 kiện 6 bành = 9.030 kg** ⇒ tổng 11.550 kg
— về số học là ĐÚNG; phần 9.030 chỉ là lô MỚI, phần 2.520 nằm trong "tiếp tục 2cs" nhưng màn hình không nói rõ.

Sửa:
1. Màn Dự đoán hiện rõ khối "Tiếp tục lô 2cs/26: kiện C, D — 72 bành (2.520 kg)" + "Lô mới tối đa …" + "Tổng dự kiến / còn lại".
2. Rà phần 2 + 4 của 20261267 (giữ chỗ theo `kien_allocations`, không trừ đúp bành đã tách hồ) bằng
   `scripts/check-latex-confirm-split.mjs` với đúng kịch bản trên trước khi cho chạy migration.
3. QK hồ sẽ đổi sau khi xử lý xe trùng ở mục 1 ⇒ dự đoán tính lại theo QK mới.
(Q4: anh xác nhận cách hiểu này.)

## 4. Ảnh "Phiếu điều xe" gửi tài xế — tách Mủ tạp / Mủ nước

Hiện ảnh không biết dây chuyền ⇒ 2 phiếu ra cùng 1 mẫu (mẫu Mủ tạp). Sửa `renderDispatchPlanImage` nhận `dayChuyen`:
- Chip màu cạnh tiêu đề: **MỦ TẠP** (nâu/hổ phách) | **MỦ NƯỚC** (xanh dương).
- Mủ nước: cột "Phiên bốc" → **"Phiên trút"**; thêm cột **"NH3 cấp"** dạng "30 (5%)" (Q5: có cần thêm số quy 10% không).
- Mủ tạp: giữ nguyên.
- Tên file `phieu-dieu-xe-mu-nuoc-yyyy-mm-dd.png` / `…-mu-tap-…`. Truyền dây chuyền ở cả 3 lối gọi (dòng danh sách, chi tiết, form).

## Quyết định đã chốt (2026-12-12)

- Q1 Hồ H11 · 10/12: script tự sửa (xem trước → `--apply`): xe trùng ⇒ giữ dòng của phiếu Mủ nước, bỏ dòng phiếu Mủ tạp;
  xe chỉ có ở phiếu Mủ tạp mà phiếu Mủ nước không có (1A, 3A, 4A, 12A, 15A, 17A) ⇒ liệt kê để anh quyết, không tự đổi.
  Tính lại QK hồ + đồng bộ Sản lượng sau khi sửa.
- Q2 Đóng hồ: phương án A (nút ở danh sách chỉ hiện khi đủ + "Lưu & đóng hồ" ở chân form).
- Q3 "Đủ thông tin" = bắt buộc của Đóng hồ + DRC NM & DRC QLCL mọi xe + thể tích + DRC hồ + pH đầu (CV: pH có HAS + Mooney)
  + C% formic + số mương thực tế mọi mương + lượng hóa chất (Acid formic; CV thêm HAS).
- Q5 Ảnh phiếu điều xe: cột NH3 dạng "30 (5%)". Đầu phiếu: góc trái trên "NHÀ MÁY CHẾ BIẾN PHƯỚC HÒA KAMPONG THOM –
  ĐỘI XE CƠ KHÍ" (dòng tên Khmer giữ dưới); tiêu đề giữa "PHIẾU ĐIỀU XE NGÀY dd/mm/yyyy"; dòng dưới "Dây chuyền: Mủ tạp |
  Mủ nước" (kèm chip màu). Tên nhà máy lấy `factories.name`, không hard-code.

## 5. Thứ tự làm + kiểm tra

1 (NH3 + chống trùng + ghi ngược Sản lượng) → script dọn dữ liệu (xem trước) → 4 (ảnh) → 2 (form hồ) → 3 (dự đoán).
Mỗi bước `npx tsc --noEmit` + `npx eslint <file>`; cập nhật rule 15, 19, 32. Không chạy `npm run build`.

## 6. Việc tiếp theo sau đợt sửa

Test lại 2C (F04 duyệt 2 lần) + F14 → commit 21 file đang treo + 3 migration → lập danh sách migration production
(20261250 → 2026126x) → deploy → Đợt 5 (định mức tách nguồn NT/TM/GC + Mẫu 4b).
