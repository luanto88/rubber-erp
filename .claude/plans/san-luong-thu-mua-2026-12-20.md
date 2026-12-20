# Kế hoạch: Mã xe thu mua theo khách hàng + Sản lượng thu mua + Đối soát thay Nhập file / f(x)
(2026-12-20, bản 3 — ĐÃ DUYỆT; GĐ1–4 ĐÃ CODE, chờ chạy script + test tay; GĐ5 chưa làm)

## 0. Quyết định người dùng đã chốt (20/12/2026)
- Mã xe thu mua đặt theo KHÁCH HÀNG (đại lý), không theo biển số / tài xế — xe thuê ngoài. Quy tắc:
  `TM<số 2 chữ số>_<TÊN NGẮN KHÁCH HÀNG>`; Tên xe = "Thu mua <tên khách hàng>"; Loại = "Thuê ngoài";
  Biển số + Tài xế chính = "Không xác định". Khách hàng mới về sau theo đúng quy tắc này.
- Bảng gộp mã:

| Mã cũ | Mã mới | Tên xe |
|---|---|---|
| 3A1064, TM1 | TM01_CTY | Thu mua công ty |
| TM09_1106, TM09_3031, TM09_4446, TM09_RITHY | TM09_RITHY | Thu mua OCNHA RENG RITHY |
| TM6 | TM06_SUMLIM | Thu mua SUM LIM |

- Sửa dữ liệu cũ từ 01/09/2026 tới nay cho khớp mã mới, rồi XOÁ mã cũ khỏi Cài đặt → Bảo trì → Xe & Tài xế.
- Chuyến thu mua nằm ở phiếu Điều xe riêng, chứng nhận "Không".
- Khi màn Đối soát chạy ổn ⇒ thay 2 nút "Nhập file" và "f(x)" (Hỗ trợ kỹ thuật) bằng nút Đối soát.

## 1. Hiện trạng code (đã đọc)
1. `src/lib/output-parser.ts` (dùng cho f(x) + Đối soát): file "BÁO CÁO SẢN LƯỢNG THU MUA" bị đọc nhầm là phiếu đội
   ⇒ 0 dòng; chỉ số cột gán cứng (mẫu thu mua lệch cột so với mẫu đội). File Toàn công ty chỉ lấy tổng khô dòng "Thu mua".
2. Nhập file thường (`output-import.tsx`) chỉ nhận `sl_mau` + SLRpt_TongHop, không nhận 3 mẫu QLCL.
3. Đối soát (`src/lib/output-reconcile.ts`): `pickTargetDispatchEntry` chọn phiếu theo dây chuyền, bỏ qua `chung_nhan`
   ⇒ ngày có phiếu CS + phiếu "Không" thì dòng thu mua so vào phiếu đầu tiên. Lưu bản ghi còn dự phòng gắn
   `entriesForDate[0]` (sai phiếu). Đối soát chỉ admin, mỗi lần 1 ngày.
4. Form tay ghi cứng biển `3A1064` ⇒ nguồn thu mua. Thu mua lưu 2 kiểu đội: 0 (import) và NULL (form tay / đối soát)
   ⇒ khoá chống trùng (ngày, xe, chuyến, đội) không chặn được khi đội NULL.

## 2. Đánh giá rủi ro đổi mã + xoá mã cũ (rà toàn bộ code + migration)

### 2a. Nơi lưu MÃ XE dạng chữ (phải đổi chữ)
| Bảng / cột | Vai trò | Rủi ro khi đổi | Cách xử lý |
|---|---|---|---|
| `dispatch_entries.rows[].so_xe` (JSONB) | NGUỒN THẬT chuyến điều xe | Gộp 2 mã thành 1 ⇒ cùng phiếu có thể 2 dòng "TM09_RITHY chuyến 1" | Đánh lại chuyến 1,2,… theo thứ tự dòng (như `renumberChuyenForVehicle`) — CHỈ khi trùng; giữ `uid`/`row_id` (ngăn lưu liên kết theo row_id ⇒ không ảnh hưởng) |
| `production_records.so_xe` + `chuyen` | Sản lượng; unique (ngày, xe, chuyến, đội) | Gộp ⇒ đụng unique; ghi ngược Điều xe ghép theo `xe:chuyến` | Đổi xe + chuyến THEO ĐÚNG bảng ánh xạ của dòng điều xe cùng `dispatch_entry_id`; trùng không ghép được ⇒ dừng, liệt kê, không ghi |
| `dispatch_entry_rows.so_xe` | Bảng vật lý ĐÓNG BĂNG từ 12/06 | Không ai đọc runtime | Đổi theo cho nhất quán (không bắt buộc) |
| `latex_tank_trucks.so_xe`, `latex_nh3_returns.so_xe` | Hồ Mủ nước, dư NH3 theo xe | Dư NH3 tính theo mã xe ⇒ không đổi thì mất dư mang sang | Đổi cùng ánh xạ (chỉ nếu có dòng TM) |
| Dấu vân tay bản cứng `approval_snapshots` (phiếu ĐX + SL ngày đã duyệt) | Nội dung có mã xe | Đổi mã ⇒ khoá duyệt đổi ⇒ lần mở sau sinh BẢN CỨNG MỚI; bản cũ báo "không còn hiện hành" | Chấp nhận (đúng thiết kế); báo trước số ngày bị ảnh hưởng |
| `yeu_cau_ky.du_lieu_hash` (phiếu ĐX ký số cũ, trước GĐ8) | Badge "Đã ký — dữ liệu đã đổi" | Phiếu ký số cũ có xe TM sẽ hiện badge này; PDF đã ký bất biến vẫn ghi mã cũ | Chấp nhận, liệt kê |
| Trigger khoá (`dispatch_entries_approval_guard`, `production_records_day_lock`) | Chặn sửa phiếu/ngày đã duyệt | Script chạy service role ⇒ trigger cho qua (auth.uid() NULL) ⇒ sửa được cả ngày đã duyệt | Đây là sửa dữ liệu có chủ đích; ghi nhật ký + sao lưu |
| Định mức KTKT (km theo `dispatch_vehicles.vehicle_type` nối theo mã) | Báo cáo 8A đã ký | Xe "Thuê ngoài" không nằm trong chỉ tiêu vận chuyển ⇒ km không đổi | Script kiểm: nếu mã cũ có loại xe thuộc chỉ tiêu ⇒ dừng |

### 2b. Nơi tham chiếu XE theo ID (FK tới `dispatch_vehicles`) — xoá xe kéo theo
| Bảng | Khi xoá xe | Xử lý trước khi xoá |
|---|---|---|
| `dispatch_vehicle_driver_assignments` | CASCADE (mất lịch sử tài xế) | Không chuyển (xe thuê ngoài, tài xế "Không xác định"); liệt kê trước |
| `dispatch_vehicle_secondary_drivers` | CASCADE | Như trên |
| `maintenance_record_lines.dispatch_vehicle_id` | SET NULL — MẤT liên kết lý lịch bảo trì | Chuyển sang id xe mới trước khi xoá |
| `attendance_sheet_lines.vehicle_id` | SET NULL — phiếu TKSX mất xe | Chuyển sang id xe mới |
| `equipment_qr_tokens.dispatch_vehicle_id` | CASCADE — tem QR in rồi sẽ 404 | Liệt kê; thường không có |
| `dispatch_drivers` | Không FK | — |

### 2c. Rủi ro phạm vi ngày
- Chỉ sửa từ 01/09/2026 mà xoá mã cũ ⇒ dữ liệu trước 9/2026 còn chữ "3A1064"/"TM1" nhưng mã không còn trong danh mục:
  danh sách / PDF vẫn hiện chữ cũ (không lỗi), dropdown sửa phiếu cũ không chọn lại được. ĐỀ XUẤT: đổi TOÀN BỘ ngày
  (script báo số dòng trước 9/2026 để quyết). Cần người dùng chốt (Q1).
- Mã "TM1", "TM6" có thể còn xuất hiện như CHUỖI trong ghi chú / mã TM nhập file Excel cũ ("TM12" = TM1 chuyến 2):
  sau đổi, `resolveVehicleTrip` không còn tách được "TM12" ⇒ GĐ3 thêm bảng bí danh (alias) để file cũ vẫn khớp.

## 3. Các giai đoạn (thứ tự đề xuất)

### GĐ1 — Đổi mã xe thu mua (script dữ liệu, chạy trên máy có `.env.local`)
`scripts/merge-tm-vehicles.mjs` — mặc định CHỈ XEM, `--apply` mới ghi:
1. Đọc bảng ánh xạ (mảng cố định trong script, đúng bảng mục 0). Kiểm: mã cũ tồn tại; xe đích chọn = xe có sẵn mã mới, chưa có
   thì đổi mã xe cũ đầu tiên thành mã mới (giữ id ⇒ giữ FK).
2. Quét phân trang: phiếu ĐX (`rows` JSONB), sản lượng, hồ Mủ nước, NH3, dòng bảo trì, dòng chấm công, tem QR, phân công tài xế.
   In báo cáo: số dòng / ngày theo từng bảng, ngày đã duyệt ĐX / SL, phiếu ký số cũ, dòng trước 9/2026, chuyến phải đánh lại số,
   dòng sản lượng không ghép được.
3. Sao lưu toàn bộ dòng sẽ đổi ra `../rubber-erp-backups/merge-tm-vehicles-<ngày>.json` trước khi ghi.
4. `--apply`: cập nhật xe đích (mã, tên, loại, biển, tài xế) → đổi FK sang id xe đích → đổi `rows` (đánh lại chuyến khi trùng) →
   đổi sản lượng theo ánh xạ chuyến → hồ / NH3 → `writeBackToDispatch` từng ngày bị ảnh hưởng → XOÁ xe cũ (chỉ khi 0 tham chiếu).
   Dừng toàn bộ nếu có dòng sản lượng không ghép được.
5. Chạy lại = 0 việc (idempotent). Có `--from=2026-09-01` (mặc định theo Q1).

### GĐ2 — Quy tắc mã cho khách hàng thu mua mới (Cài đặt → Bảo trì → Xe & Tài xế)
- Loại xe "Thuê ngoài": gợi ý mã `TM<nn>_<TÊN>` (số kế tiếp, tên viết hoa không dấu), Biển số + Tài xế mặc định
  "Không xác định", chặn mã TM sai mẫu. Bỏ hard-code `3A1064` ở form Sản lượng — thu mua suy từ phiếu ĐX chứng nhận "Không"
  hoặc loại xe "Thuê ngoài".

### GĐ3 — Đọc 3 mẫu file QLCL
- Tách phần đọc xlsx thuần ra `src/lib/output-qlcl-xlsx.ts` (dùng được ở trình duyệt).
- Dò cột theo hàng tiêu đề (không gán cứng). Mẫu mới `thu_mua_xlsx`: `doi 0`, ghi chú TM, nguồn m.
- Tên xe trong file thu mua (`TM 9 (3A-1106)\nOCNHA-RENG RITHY`) ⇒ tra mã xe: số TM ("09") + tên khách ⇒ `TM09_RITHY`;
  biển số chỉ để hiển thị / ghi chú. Bảng bí danh mã cũ → mã mới (từ GĐ1) để file và mã "TM12" cũ vẫn khớp.
- File Toàn công ty: lấy đủ tươi + khô từng loại của dòng "Thu mua".
- Kiểm bằng 3 file mẫu: đội 24 dòng / 47.337,21 kg khô; thu mua 2 dòng / 69.780 kg tươi / 33.850,62 kg khô = dòng Thu mua.

### GĐ4 — Ghép thu mua ↔ Điều xe (Đối soát + f(x) + Nhập file)
- Dòng đội 0 ⇒ chỉ tìm chuyến trong phiếu chứng nhận "Không" cùng ngày + dây chuyền; dòng đội 1–12 ⇒ ưu tiên phiếu khác "Không".
  Sửa `pickTargetDispatchEntry(entries, line, isThuMua)`, bỏ dự phòng `entriesForDate[0]`.
- Nhiều lần cân cùng khách trong ngày (2 dòng TM09_RITHY): gán lần lượt chuyến 1, 2,… của phiếu "Không"; thiếu chuyến ⇒ Đối
  soát đề xuất "thêm chuyến" vào phiếu "Không" (cơ chế vá Điều xe sẵn có), không tạo vào phiếu CS.
- Thu mua lưu thống nhất `doi 0` (Đối soát + form tay); script nhỏ chuyển `doi NULL` + nguồn m ⇒ 0 (xem trước → `--apply`).
- Đối soát nhận ô thứ 3 "SL Thu mua"; đối chiếu Σ file thu mua = dòng Thu mua của Toàn công ty.

### GĐ5 — Thay "Nhập file" + "f(x)" bằng "Đối soát" (chỉ sau khi GĐ3–4 test PASS)
Điều kiện trước khi thay (Đối soát chưa làm được ⇒ chưa gỡ):
- Mở quyền: hiện chỉ admin. Đề xuất: vào màn = `output.import`; áp phần vá Điều xe cần thêm `dispatch.edit` (đã có kiểm).
- Đối soát mỗi lần 1 ngày; Nhập file nhận nhiều ngày ⇒ GĐ5 cho Đối soát nhận file nhiều ngày (tách theo ngày, xử lý tuần tự)
  hoặc giữ Nhập file ẩn trong menu "…" cho admin một thời gian.
- Đối soát nhận cả 2 mẫu cũ (`sl_mau`, SLRpt_TongHop) + 3 mẫu QLCL + PDF (f(x) đang nhận PDF).
- Giữ cảnh báo chặn của Nhập file: ghi chú lạ (UNKNOWN_NOTE), DRC sai, trùng trong file, ngày đã duyệt.
- Rồi: banner Sản lượng chỉ còn nút "Đối soát"; tab "Hướng dẫn import" viết lại; xoá code `output-import.tsx` /
  `output-converter-view.tsx` ở đợt sau khi đã chạy ổn ≥ 2 tuần (hỏi lại trước khi xoá file).

## 4. Câu hỏi cần chốt
- Q1: Đổi mã CHỈ từ 01/09/2026 hay TOÀN BỘ ngày (đề xuất toàn bộ, vì mã cũ sẽ bị xoá)?
- Q2: Khi 2 dòng cũ cùng phiếu, cùng ngày gộp thành 1 mã (vd TM09_1106 ch1 + TM09_3031 ch1), cho đánh lại thành chuyến 1, 2?
- Q3: Ai được vào Đối soát sau khi thay: người có `output.import` (đề xuất), hay vẫn chỉ admin?

## 5. Người dùng chốt (bản 3, 20/12/2026) + trạng thái
- Q1: đổi TOÀN BỘ ngày. Xe thuê ngoài không có lịch sử bảo trì; phiếu ĐX / SL đã gửi ký người dùng đã trả lại; Mủ nước chỉ là dữ liệu test.
- Q2: đánh lại chuyến 1, 2… theo thứ tự. Thu mua KHÔNG có chứng nhận (phiếu "Không"); chỉ nông trường đội 1–12 có PEFC CS.
- Q3: Đối soát mở cho `output.import`. "TM9" / "TM09" trong file = cùng 1 mã (sai sót nhập liệu).
- Đã code: `scripts/merge-tm-vehicles.mjs` (GĐ1, + tài xế "Không xác định", + đội thu mua NULL → 0); `src/lib/tm-vehicle-code.ts`;
  Cài đặt → Xe: loại "Thuê ngoài" gợi ý / kiểm mã TM (GĐ2); form Sản lượng bỏ ghi cứng 3A1064, thu mua lưu đội 0;
  bộ đọc mẫu thu mua + thuMuaSummary (GĐ3); Đối soát ô Thu mua, ghép phiếu "Không", bỏ dự phòng phiếu đầu tiên (GĐ4).
- Kiểm bằng code thật: file thu mua 2 dòng / 69.780 tươi / 33.850,62 khô = dòng Thu mua Toàn công ty; đối soát CS + "Không" 2 chuyến
  ⇒ TM09_RITHY ch1, ch2 vào phiếu "Không"; chỉ có phiếu CS ⇒ chặn (cần lập phiếu thu mua).
- Còn: f(x) (converter) ghép thu mua chưa theo phiếu "Không" — sẽ bỏ ở GĐ5.
