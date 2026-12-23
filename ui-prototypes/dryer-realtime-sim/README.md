# Bản mẫu Lò sấy Mủ tạp

**`index.html` (2026-12-23, thiết kế lại sau góp ý ui1–ui3)** — bản chính để thử trên điện thoại:
- 1 dòng trên: Ca · T1/T2 · thời gian sấy · giờ · KM/VI · ⚙ (tốc độ mô phỏng, F05, giao ca — chỉ bản mẫu).
- Lò: "Ra #xx" + đếm ngược + thanh tiến độ; 2 đầu lò chỉ còn mũi tên ← (trái = cửa ra, phải = đầu nạp); T2 (phía ra) · T1 (phía vào).
  Chạm xe = sửa số bành (−/+, giữ nhấn tăng nhanh, trần 18, > 15 cam + Ca phả). Dưới lò: 📤 thùng đã ra chưa gán kiện / thùng ✂ chưa kiểm.
- Kiện 1 cột: chạm thẳng chip `#01:14b` để sửa số bành thùng đó; 🧲 chạm 1 lần. Không còn "Chỉnh thùng", ↑ ↓ ✕.
- Thanh dưới cố định: 1 nút chính (Chạy / Dừng / Chạy tiếp / Kiểm tra kiện đỏ) + Quét.
- Ngưng lùi: chạm thùng đã ra (sau kiện đỏ đã kiểm) → "Lò ngưng từ thùng này".
- Bản cũ: `index-v1.html` (bản trước góp ý), `index-v2.html` (dạng ô số).

# Bản mẫu Mô phỏng — Lò sấy Mủ tạp Realtime (Đợt 3)
`ui-prototypes/dryer-realtime-sim/index.html`

Bản mẫu **Pure HTML5 + CSS + Vanilla JavaScript tự chứa hoàn toàn** (mở trực tiếp bằng Chrome/Edge, không chạm `src/` hoặc `supabase/`).

## Điểm nổi bật
- **Cố định màn Mủ tạp** (`30 thùng · chuẩn 14b · chuẩn tối đa 15b · trần cứng 18b · 9,5 phút/thùng`), bỏ tab chuyển Mủ nước.
- **Đúng chiều lò thực tế**: **Cửa RA LÒ bên TRÁI ← ← ← Đầu NẠP bên PHẢI** (`#01` sát cửa ra bên trái, `#30` ở đầu nạp bên phải).
- **Xe thùng sấy chữ U 2 khoang ngang chuẩn bản vẽ** với chuyển động trượt `translate3d` 60fps trên ray đôi + bánh xe xoay thật; chuyển nhanh **`Cận cảnh`** ↔ **`Toàn lò 30 thùng`**.
- **Đánh giá tay nghề công nhân cuối năm (`> 15` bành)**:
  - Mỗi ca ra về để lại **`30` thùng** trong lò cho ca sau ⇒ thùng **`#01 .. #30`** tính cho **Ca trước (Ca phả)**, thùng **`#31+`** mới tính cho **Ca hiện tại**.
  - Tăng thùng lên **`16, 17, 18` bành** (khóa trần `18b`) ⇒ cảnh báo **`>15b (Ca phả)`**, tuyệt đối không tính cho ca ra lò, tổng hợp ở tab **`🏆 Tay nghề Phả (>15b)`**.
- **Gán thùng bắt buộc TỪ NHỎ ĐẾN LỚN (FIFO tuần tự — không kéo-thả tự do)**:
  - Bỏ kéo-thả nhảy cóc lên thùng bất kỳ. Kiện mới tự nối vào thùng nhỏ nhất còn trống.
  - Mỗi thẻ kiện hiện rõ số bành trên từng thùng (VD `2302 A`: `#11:14b · #12:14b · #13:8b`) + nút **`Chỉnh thùng`** mở Popup chỉnh `−1 / +1` ngay cho từng thùng của kiện đó (hoặc nhấp trực tiếp lên thùng trên lò).
  - Khóa `↑ / ↓ / ✕` đối với kiện đã có thùng ra lò một phần; khay **`Thùng đã ra lò — Chờ gán kiện`** cũng chỉ cho gán thùng nhỏ nhất đầu tiên.
- **Modal `Chạy tự động`**: mặc định `t0 = now()`, gợi ý `VH = t0 − 60p`, `Ra #01 = t0 + thoi_gian_say`, sửa được mọi mốc + checkbox xác nhận bắt buộc.
- **STOP chọn thiết bị hư hỏng (không bắt buộc)**: lọc theo **Dây chuyền** & **Thiết bị** cả trong **Modal STOP** lẫn trực tiếp trên **Banner STOP đỏ**.

## Kịch bản test tay nhanh
1. Nhấp **Thùng `#02`** (hoặc bấm **`Chỉnh thùng`** trên thẻ **`2299 A`**) → tăng lên **`16b`** ⇒ hiện cảnh báo **`>15b · +1b`** tính cho **Ca phả (Ca 3 hôm qua)**, kiểm tra tab **`🏆 Tay nghề Phả (>15b)`**. Thử bấm tới `18b` thì khóa nút `+1`.
2. Quan sát **khay Hàng chờ kiện**: không kéo-thả nhảy cóc được; mỗi thẻ ghi rõ dải thùng & số bành từng thùng (`#01:14b · #02:14b · #03:1b`).
3. Bấm **`▶ Chạy tự động`** → sửa thử giờ `t0` → tick xác nhận → chạy thật.
4. Bấm **`⏸ STOP`** → lọc dây chuyền / chọn thiết bị hư hỏng (hoặc đổi ngay trên Banner STOP đỏ) → **`▶ PLAY`**.
5. Bấm **`🧪 Test thùng trống`** 2–3 lần ⇒ khay **`Thùng đã ra lò — Chờ gán kiện`** chỉ mở nút **`Gán`** cho thùng nhỏ nhất đầu tiên.

## Bản v2 — `index-v2.html` (2026-12-23, chờ người dùng thử trên điện thoại thật)

Bản đơn giản hoá cho trực ca (kế hoạch: `C:\Users\Software\.claude\plans\l-n-k-ho-ch-th-c-concurrent-chipmunk-of-e94f7fc7-cc72-49d1-9e16-063e880d6796.md`).
Bản v1 (`index.html`) giữ nguyên để so sánh.

- 1 màn 3 vùng: **Lò** (30 ô số, ô đầu = sát cửa ra) · **Nút chính** (Bắt đầu / Dừng / Chạy tiếp / Kiểm tra) + **Quét kiện** · **Kiện chờ** (≤ 8).
- Song ngữ Việt / Khmer (nút KM/VI góc phải; chữ Khmer máy dịch — cần người bản ngữ duyệt). Font hệ thống, không cần mạng.
- Chạm thùng: −/+ số bành (giữ nhấn tăng nhanh, trần 18), > 15 ⇒ cam + "Vượt chuẩn · Ca phả" (#01–#30 = ca trước), KL/vỉ = bành × 35 ÷ 28.
- Thùng ✂ (10%: #05, #15, #25…): sau khi ra lò chạm ✓ Đạt / ✗ + số bành lỗi, cân lại bành 35,00 ±0,02 (lệch > 0,10 ⇒ vàng).
- Mỗi kiện 1 chạm 🧲 (dò kim loại) — không tick sẵn. Kiện xong (thùng cuối ra lò) + 🧲 ⇒ tự gửi.
- Kiện đỏ (kiện đầu ca, mỗi 4 kiện, kiện kế sau CHẠY TIẾP) ⇒ nút chính đổi "KIỂM TRA": 🧲 máy dò · ⚖️ cân (35,00 ±0,02) · 🌡️ chế độ sấy · 📏 MC2/MC5/cốm (điền sẵn lần trước).
- **STOP lùi**: quên bấm Dừng ⇒ chạm thùng đã ra (sau kiện đỏ đã kiểm gần nhất) → "Lò ngưng từ thùng này": thùng đó trở đi về lại lò, kiện chưa gửi về chờ; kiện đã gửi được "Tính lại giờ" khi bấm Chạy tiếp.
- ⚙ (chỉ bản mẫu): tốc độ ×1/×30/×120, giao ca, xem trước F05, làm lại.
