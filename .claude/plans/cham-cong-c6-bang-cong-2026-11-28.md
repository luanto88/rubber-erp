# C6 Bảng công tháng + Thi đua năm công nhân — kế hoạch (2026-11-28, ĐÃ DUYỆT + ĐÃ CODE, chờ chạy migration + test tay)

Người dùng chốt: khoá CẢ NHÀ MÁY 1 lần / tháng; quyền mới `attendance.close_month` để chốt, MỞ LẠI chỉ admin + lý do + nhật ký;
thi đua năm CHỈ công nhân. Thứ tự lớn sau đó: B (C8) → C (U11 KPI) → D (rà soát Đề nghị mua, chờ file quyết định).

## 1. Migration `20261226_attendance_c6_month_close.sql` (chạy SAU 20261225)
- Bảng `attendance_month_closes` (factory_id, nam, thang, trang_thai `da_chot|da_mo`, chot_boi, chot_luc, mo_boi, mo_luc,
  ly_do_mo, tong_hop jsonb = số người / tổng có mặt… lúc chốt). UNIQUE 1 dòng `da_chot` / (factory, nam, thang).
  Nhật ký `attendance_month_close_logs` insert-only (chot | mo_lai, lý do). RLS chỉ SELECT (approve | mark_all | close_month | admin).
- Quyền `attendance.close_month` ("chốt / khoá bảng công tháng"), seed admin.
- Hàm `attendance_month_locked(factory, ngay)`.
- Trigger `trg_attendance_records_month_lock` (BEFORE INSERT/UPDATE/DELETE trên `attendance_records`): ngày thuộc tháng đã chốt ⇒
  báo lỗi `ATT_MONTH_LOCKED` "Tháng 11/2026 đã chốt công — nhờ admin mở lại". Chặn MỌI đường: chấm tay, xoá chấm, duyệt phiếu ca,
  xoá / bỏ phiếu ca, mở lại phiếu. Riêng đồng bộ tự động (C3, cũng chạy khi Tính điểm KPI) BỎ QUA LẶNG tháng đã chốt:
  `attendance_sync_auto_internal` chép từ 20261216, thêm `set_config('attendance.lock_silent','1',true)` đầu hàm, trả '0' cuối
  hàm; trigger thấy cờ ⇒ `return null` thay vì báo lỗi. (Mọi CREATE OR REPLACE sync_auto_internal về sau chép từ file này.)
- RPC `attendance_month_close(factory, nam, thang)` (close_month | admin): tháng đã HẾT (ngày cuối < hôm nay giờ nhà máy); CHẶN khi
  còn phiếu ca có người trong tháng chưa duyệt (vì duyệt sau sẽ bị khoá) — trả danh sách mã phiếu; chạy đồng bộ tự động + xét lại sổ
  phép tháng đó TRƯỚC khi khoá; ghi `tong_hop` + nhật ký.
- RPC `attendance_month_reopen(factory, nam, thang, ly_do)` CHỈ admin, lý do bắt buộc ⇒ `da_mo` + nhật ký. Chốt lại = dòng mới.
- Phiếu ca ở tháng đã chốt: chi tiết phiếu ẩn Duyệt / Trả về / Mở lại / Xoá kèm dòng giải thích (server vẫn chặn bằng trigger).

## 2. Tab "Bảng công" (`?tab=payroll`, `_components/monthly-timesheet.tsx`)
Thấy khi approve | mark_all | close_month | admin. Theme mint, FilterBar grid (Tháng ‹ ›, Phòng ban, Loại, Ca/Tổ, Tìm).
- Dải trạng thái: "Chưa chốt" / "Đã chốt bởi X lúc …" (`StatusBadge`), nút **Chốt công tháng** (close_month), **Mở lại** (admin,
  `ReasonConfirmDialog`), **Xuất Excel**.
- Trước khi chốt — khối kiểm tra: phiếu ca chưa duyệt (chặn, link từng phiếu), ô "Chưa ghi nhận", ô Mâu thuẫn (chỉ cảnh báo).
- Bảng `enterprise-table dense` 1 dòng / người: Mã · Họ tên · Loại · Phòng ban · Ca/Tổ · Công chuẩn (NV; CN "—") · Có mặt (A / B) ·
  Nghỉ tua · Có phép (trong đó phép thưởng) · Không phép · Chưa ghi nhận · Ghi chú (vào làm / nghỉ việc giữa tháng). Dòng xổ: số ngày
  theo CÔNG VIỆC (từ dòng phiếu điểm danh đã duyệt: việc × số ngày, xe) + lưới ngày rút gọn.
- Tổng hợp dùng chung hàm thuần `summarizeStaffMonth` (calendar.ts) + hàm mới `summarizeJobsMonth` (đọc `attendance_sheet_lines`
  của phiếu đã duyệt trong tháng, phân trang).
- Excel (exceljs nạp động, 3 sheet): "Tổng hợp" (bảng trên + dòng tiêu đề nhà máy / tháng / trạng thái chốt), "Lưới ngày" (người ×
  ngày, ký hiệu + / B / T / P / P* phép thưởng / K, như Lịch công), "Công việc" (người × việc × số ngày). Tên file
  "Bảng công 11-2026 (đã chốt).xlsx".

## 3. Tab "Thi đua năm" (`?tab=yearly`, `_components/yearly-ranking.tsx`) — chỉ CÔNG NHÂN
- Chọn năm; cột: Hạng · Mã · Họ tên · Ca · Ngày có mặt · A · B · %A · Có phép · Không phép · Chưa ghi nhận · số tháng đã chốt.
- Sắp: không phép ↑ → có phép ↑ → %A ↓ (đúng chốt mục 8 kế hoạch gốc). Nhãn "Tạm tính" khi năm còn tháng chưa chốt.
- Xuất Excel 1 sheet. Văn phòng chốt loại A/B cuối năm = ngoài phạm vi (ngưỡng cấu hình làm sau nếu cần).
- Đọc `attendance_records` cả năm phân trang `.range()` theo công nhân.

## 4. Không đổi
Lịch công, Sổ phép, KPI (tháng chốt công không ảnh hưởng tháng khoá sổ KPI — 2 khoá độc lập). Nhãn quyền vào
`ATTENDANCE_PERMISSION_LABELS`. Không chữ Khmer (màn văn phòng).

## 5. Kiểm & test tay
tsc + eslint từng file. Test: (1) tháng 11 chưa hết ⇒ nút Chốt khoá + giải thích; (2) tháng 10: còn phiếu ca chưa duyệt ⇒ bị chặn
kèm danh sách; duyệt xong ⇒ chốt được; (3) sau chốt: chấm tay 1 ô tháng 10 ⇒ báo "đã chốt công"; duyệt / xoá phiếu ca tháng 10 bị
chặn; mở Lịch công tháng 10 vẫn tải được (đồng bộ bỏ qua lặng); Tính điểm KPI tháng 10 vẫn chạy; (4) admin Mở lại có lý do ⇒ chấm
được, nhật ký hiện; (5) Excel 3 sheet khớp bảng; (6) Thi đua năm: thứ tự đúng, chỉ công nhân; mobile 360/390/430 px.

## 6. Bổ sung khi duyệt (người dùng, 2026-11-28) — đã làm
- Tháng đã chốt: chặn luôn Lưu / Gửi / Mở lại / Thu hồi phiếu điểm danh ca ⇒ trigger trên `attendance_daily_sheets` (tạo / xoá),
  `attendance_sheet_sections`, `attendance_sheet_lines`.
- `attendance_sync_auto_internal` lọc bỏ ngày đã chốt (`not attendance_month_locked`) ngoài cờ `lock_silent`.
