# Kế hoạch: Sản lượng THU MUA ↔ Điều xe (2026-12-20, CHƯA code)

Nguồn: 3 file QLCL người dùng gửi 20/12/2026
- `SLRpt_SanLuongNgay_2.xlsx` — "PHIẾU BÁO CÁO SẢN LƯỢNG MỦ - ĐỘI N-CS" (mỗi đội 1 khối, cột Tên xe = mã xe 8B, 16A…). Không có thu mua.
- `SLRpt_SLToanCongTy_20.xlsx` — "BÁO CÁO SẢN LƯỢNG MỦ CÔNG TY": 12 đội + dòng "Thu mua" (gộp, 69.780 kg tươi · 33.850,62 kg khô) + Tổng cộng.
- `SLRpt_SanLuongNgayAll.xlsx` — thực chất là "BÁO CÁO SẢN LƯỢNG THU MUA" (mẫu QLCL-QT02-F05): Tên xe dạng
  `TM 9 (3A-1106)\nOCNHA-RENG RITHY` (mã TM · biển số · đại lý), 2 dòng cùng "TM 9" khác biển số.

## Hiện trạng code (đã đọc)
1. `src/lib/output-parser.ts` (Converter + Đối soát): file thu mua có chữ "tên xe" ⇒ rơi vào `parseDetailXlsx`, nhưng không có
   dòng "PHIẾU … ĐỘI N" ⇒ `currentDoi = null` ⇒ **0 dòng**. Vị trí cột cũng khác mẫu đội (mẫu thu mua: Mủ nước 5/6/7, chén 9/11/12,
   đông chén 14/15/17, đông khối 18/20/22, dây 24/25/26, tổng 28; mẫu đội: 3/4/5, 7/9/11, 14/15/16, 17/19/21, 22/24/25, 27) —
   parser đang gán cứng chỉ số cột. Mẫu Toàn công ty chỉ lấy `thuMuaDry` (1 số tổng), không có chi tiết xe.
2. Nhập file thường (`output-import.tsx`): chỉ nhận `sl_mau` và SLRpt_TongHop (dòng phẳng); không nhận 3 mẫu QLCL trên.
   Thu mua = đội 0 / "TM" / trống ⇒ `ma_nguon = m`, ghi chú "TM"; ghép chuyến theo xe trong MỌI phiếu Điều xe của ngày.
3. Đối soát Điều xe (`src/lib/output-reconcile.ts`): `pickTargetDispatchEntry` chỉ chọn phiếu theo DÂY CHUYỀN, bỏ qua
   `chung_nhan` ⇒ ngày có 2 phiếu Mủ tạp (PEFC CS + "Không"/thu mua) thì dòng thu mua bị so vào phiếu đầu tiên (thường phiếu CS)
   ⇒ không khớp / đề xuất vá nhầm phiếu. Lưu bản ghi còn dự phòng `dispatch_entry_id = entriesForDate[0]` (sai phiếu).
4. Không nơi nào dùng `dispatch_entries.chung_nhan = "Không"` để nhận diện chuyến thu mua; form tay hard-code biển `3A1064`.
5. Đội thu mua lưu 2 kiểu: import = `doi 0`, form tay / đối soát thủ công = `doi NULL` ⇒ unique (ngày, xe, chuyến, đội) không chặn
   trùng khi NULL.
6. Không có bảng/cột lưu biển số + tên đại lý của lần cân thu mua.

## Đề xuất (theo giai đoạn)

### GĐ1 — Đọc đúng 3 mẫu QLCL (thuần, không migration)
- Tách phần đọc xlsx thuần khỏi `output-parser.ts` (file đó import fs/pdfjs) ⇒ `src/lib/output-qlcl-xlsx.ts` dùng được cả trình duyệt.
- Dò cột theo HÀNG TIÊU ĐỀ (nhóm "Mủ nước/Mủ chén/…" + hàng con "Kg|Tươi / DRC / Q.Khô", "Tổng mủ quy khô") thay chỉ số cứng.
- Định dạng mới `thu_mua_xlsx` (tiêu đề "BÁO CÁO SẢN LƯỢNG THU MUA", kiểm TRƯỚC nhánh "tên xe"): `doi 0`, `ghi_chu TM`,
  `ma_nguon m`; tách Tên xe ⇒ `ma_tm` ("TM 9" → "TM9"), `bien_so` ("3A-1106" → "3A1106"), `dai_ly`.
- Mẫu Toàn công ty: giữ `thuMuaDry`, thêm `thuMuaTuoi` + từng loại mủ của dòng Thu mua.
- Kiểm bằng script gọi code thật với 3 file mẫu: đội = 24 xe / 47.337,21 kg khô; thu mua = 2 dòng / 33.850,62; Σ khớp Toàn công ty.

### GĐ2 — Ghép thu mua với Điều xe theo phiếu "Không"
- Nhận diện phiếu thu mua: `chung_nhan = 'Không'` (cùng dây chuyền). Dòng đội 0 ⇒ chỉ tìm chuyến trong phiếu thu mua; dòng đội 1–12 ⇒
  ưu tiên phiếu khác "Không". Không có phiếu thu mua ⇒ tìm mọi phiếu + cảnh báo mới `TM_NO_TM_ENTRY` (không chặn).
- Khoá xe (thứ tự): mã trong file nguyên văn → `ma_tm` → `bien_so` → `dispatch_vehicles.plate_number` ⇒ `code`.
- Nhiều lần cân cùng xe trong ngày: gán lần lượt chuyến 1, 2… theo thứ tự trong phiếu; thừa lần cân hơn số chuyến ⇒ theo quyết định Q2.
- Sửa `pickTargetDispatchEntry(entries, line, isThuMua)` + bỏ dự phòng `entriesForDate[0]` khi lưu; áp cả Nhập file, Converter, Đối soát.

### GĐ3 — Đối soát 3 file
- Màn Đối soát thêm ô thứ 3 "SL Thu mua"; đối chiếu Σ file thu mua = dòng "Thu mua" của Toàn công ty (tươi + khô, từng loại mủ),
  đối chiếu số lần cân ↔ số chuyến phiếu "Không". Chế độ tách khống "T" không áp cho thu mua.
- (Tuỳ chọn) Nhập file thường nhận luôn 3 mẫu QLCL (dùng parser GĐ1) — người không có quyền hỗ trợ kỹ thuật vẫn nhập được.

### GĐ4 — Dữ liệu
- Chuẩn hoá thu mua = `doi 0` ở form tay + đối soát; script xem trước → `--apply` đổi `doi NULL` + `ma_nguon m` ⇒ 0, liệt kê trùng.
- Form tay: bỏ hard-code `3A1064`, suy "thu mua" từ phiếu `chung_nhan = 'Không'` / ghi chú TM.
- Lưu biển số + đại lý: thêm vào `ghi_chu_tu_do` hoặc cột mới `production_records.chi_tiet_can` (JSONB các lần cân) — theo Q2/Q3.

## Câu hỏi cần chốt
- Q1: Điều xe ghi số xe chuyến thu mua là gì — "TM9", biển số "3A1106", hay mã xe công ty đi chở?
- Q2: 2 dòng "TM 9" khác biển số = 2 chuyến (TM9 chuyến 1, 2) hay 1 chuyến điều xe GỘP 2 lần cân thành 1 dòng sản lượng?
- Q3: Có cần lưu biển số / tên đại lý (Oknha Reng Rithy) để thống kê thu mua theo đại lý không?
