# Thu mua theo khách hàng + Đối soát thay Nhập file / f(x) (2026-12-20 → 21 — GĐ1–5 ĐÃ CHỐT, test giao diện PASS)

## Quyết định đã chốt
- Mã xe thu mua `TM<nn>_<TÊN KHÁCH>`, "Thuê ngoài", biển + tài xế "Không xác định"; TM9 = TM09 = cùng khách.
  Gộp: 3A1064, TM1 → TM01_CTY · TM09_1106/3031/4446/RITHY → TM09_RITHY · TM6 → TM06_SUMLIM. Đổi MỌI ngày, xoá mã cũ.
- Thu mua không có chứng nhận ⇒ phiếu Điều xe "Không"; chỉ nông trường đội 1–12 có PEFC CS. Nhiều lần cân ⇒ chuyến 1, 2…
- Đối soát mở cho `output.import`. Đối soát ổn ⇒ bỏ "Nhập file" và f(x). f(x) KHÔNG sửa (đã gỡ).

## Trạng thái
- GĐ1 `scripts/merge-tm-vehicles.mjs` ĐÃ `--apply` (sao lưu `rubber-erp-backups/merge-tm-vehicles-2026-12-20T13-55-36-341Z.json`).
- GĐ2–4: Cài đặt gợi ý mã TM; đọc 3 mẫu QLCL (chi tiết đội, thu mua, toàn công ty); ghép thu mua ↔ phiếu "Không".
- 83293dd (người dùng): tự tạo phiếu "Không", bắt buộc Phiên EUDR, "Tách thêm". 20/12 đã lưu; 19/12 còn thiếu thu mua TM06_SUMLIM.
- Vá sau rà soát (d9d6571): thu mua chỉ phiếu "Không" cùng dây chuyền; đội không vào phiếu "Không"; đề xuất sửa nhắm đúng phiếu
  chứa dòng; bổ sung Phiên giữ Phiên cũ; tắt tự tạo phiếu ⇒ cảnh báo; lưu lỗi giữa chừng ⇒ nạp lại ngày (không tạo trùng phiếu).
- GĐ5: Đối soát đọc `sl_mau` + SLRpt TongHop, file nhiều ngày ⇒ thanh chọn ngày, lưu từng ngày; chặn DRC ngoài 0–100 + Mã nguồn
  gốc lạ; `toNum` hiểu "34,5". Gỡ nút "Import file" + f(x), `?action=import` → Đối soát, tab "Hướng dẫn" viết lại.

- Sửa sau test GĐ5 (2026-12-21): đối chiếu Toàn công ty theo đúng ngày đang chọn (hết lệch ngày giả ngày thứ 2); Đội 0 so với dòng
  "Thu mua" của file Toàn công ty; ô ngày chữ ISO "2026-12-19" đọc được, file đọc ra 0 dòng ⇒ báo lỗi; Phiên theo điểm rỗng (14B C1
  19/12) ⇒ tự bỏ mục rỗng, dùng Phiên chung; dòng đội không lọt phiếu "Không" khi trùng mã xe; DRC > 100 có cột Khô ⇒ tự tính lại +
  cảnh báo vàng (không chặn).

## Test tay GĐ5
1. Sản lượng: banner chỉ còn "Đối soát + T" và "Thêm mới"; tab "Hướng dẫn" mô tả Đối soát; menu nhanh "Đối soát file" mở Đối soát.
2. Nạp file sl_mau 2–3 ngày ⇒ thanh chọn ngày (số dòng mỗi ngày); ngày 1 ghép Điều xe đúng; Lưu ⇒ tự sang ngày 2 (ngày 1 có dấu tích).
3. Ô DRC 150 / ghi chú lạ ⇒ dòng đỏ, không lưu được. DRC "34,5" ⇒ đọc 34,5.
4. File TongHop nhiều ngày + file Toàn công ty 1 ngày ⇒ chỉ đối chiếu ở đúng ngày đó.
5. Lưu thu mua 19/12 (TM06_SUMLIM) ⇒ ghép phiếu "Không" (có hoặc tự tạo), không lấn phiếu CS.
6. Ngày chỉ có phiếu "Không" mà file có sản lượng đội ⇒ chặn "Ngày chưa có phiếu Điều xe nông trường".

## Chốt (2026-12-21)
- Người dùng test giao diện PASS toàn bộ (lưu file nhiều ngày, 14B C1 19/12, DRC 150 / "34,5", cảnh báo tự tính DRC, mã nguồn gốc lạ).
- Đã xoá `output-import.tsx`, `output-converter-view.tsx`. Mã thu mua "TM6 (2B-2895) · SUM LIM" đội 0 ⇒ TM06.
- Còn: "TM12" khi Điều xe ngày đó không có TM1 vẫn đọc là xe TM12 (giữ quy tắc cũ).
