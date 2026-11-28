# C8 Bổ sung — kế hoạch (2026-11-28, ĐÃ DUYỆT + ĐÃ CODE; B1–B3 test PASS, đã commit)

Người dùng chốt: máy dùng chung do admin đánh dấu (không báo "1 máy nhiều tài khoản" cho máy đó); quyền mới riêng
`attendance.audit` ("xem phân tích thao tác & nghi vấn dùng chung tài khoản", seed admin); độ khó Dễ 1 · Vừa 2 · Khó 3;
màn "Phân tích thao tác" = tab mới trong Chấm công. Mọi chỉ số CHỈ CẢNH BÁO, không tự trừ điểm (chốt K1 2026-11-19).
Thứ tự sau: C (U11 KPI) → D (rà soát Đề nghị mua, chờ file quyết định).

Một migration `20261227_c8_device_activity_difficulty.sql` (chạy SAU 20261226). Làm B1 → B2 → B3, mỗi bước tsc + eslint, dừng test.

## B1. Nhật ký thiết bị + nghi vấn dùng chung tài khoản
- Bảng `app_device_sessions` (factory_id, user_id, device_id, ngay, first_at, last_at, so_lan, ip, user_agent, nen_tang),
  UNIQUE (factory, user, device, ngay). RLS SELECT: chính mình | admin | `attendance.audit`. Không ghi trực tiếp.
- Bảng `app_shared_devices` (factory_id, device_id UNIQUE theo nhà máy, ten, ghi_chu, created_by) — ghi qua RPC
  `app_shared_device_save / _delete` (admin | audit).
- Ghi: route `POST /api/device-log` (`requireAuthUser`, IP = phần đầu `x-forwarded-for` / `x-real-ip`, UA từ header, service role
  upsert: giữ first_at, cập nhật last_at, so_lan + 1). `device_id` = UUID ngẫu nhiên lưu `localStorage erp_device_id` (try/catch;
  không đọc được ⇒ id theo phiên). Gọi từ `dashboard/layout.tsx` sau bootstrap và khi focus lại, tối đa 15 phút / lần (để
  giờ đầu – giờ cuối có nghĩa). Lỗi ⇒ bỏ qua lặng. Không GPS.
- Công khai với nhân viên: menu người dùng có "Thiết bị của tôi" (hộp xem 30 ngày gần nhất của chính mình) + 1 dòng chú thích
  "Hệ thống ghi thiết bị và IP mỗi ngày để phát hiện dùng chung tài khoản"; cùng dòng đó ở trang đăng nhập.
- Hàm thuần `src/lib/attendance/device-audit.ts`: (a) 1 máy KHÔNG đánh dấu dùng chung có ≥ 2 tài khoản cùng ngày;
  (b) 1 tài khoản có ≥ 2 máy mà khoảng giờ đầu – cuối chồng nhau (tín hiệu yếu — người văn phòng hay mở cả máy tính lẫn điện
  thoại, chỉ hiện để xem); (c) có thao tác vào ngày đang chấm nghỉ (= ô Mâu thuẫn sẵn có, link Lịch công). IP chỉ hiển thị bổ trợ.
- UI: tab "Phân tích thao tác" (`?tab=activity`, thấy khi admin | audit), thẻ con "Thiết bị & nghi vấn": chọn tháng, StatGrid
  (số nghi vấn a / b / c), bảng theo ngày + máy / tài khoản, nút "Đánh dấu máy dùng chung" (đặt tên), danh sách máy dùng chung.

## B2. Phân tích thao tác (dồn cuối tháng, nhập trễ)
- RPC `attendance_activity_analysis(factory, from, to)` (admin | audit, ≤ 62 ngày): đếm TỪNG thao tác ghi (cùng nguồn với có
  mặt tự động C3), gom theo (người, ngày thao tác, nguồn): số thao tác, số phiếu trễ ≥ 1 / ≥ 3 ngày, tổng ngày trễ. Ngày nghiệp
  vụ: sản lượng `ngay`, thành phẩm `ngay_nhap`, điều xe `ngay` (text dd/mm/yyyy hoặc ISO), kiểm nghiệm `ngay_kn`, đo nhanh `ngay`,
  bảo trì `ngay`, kho `document_date`, đồng hồ `ngay`. Trễ = ngày thao tác − ngày nghiệp vụ (âm ⇒ 0). Nguồn khác (ký số, ghi chú,
  KPI…) chỉ đếm, không tính trễ.
- Thẻ con "Thao tác": tháng, phòng ban, tìm; bảng mỗi nhân viên: số thao tác, số ngày có thao tác, % thao tác 5 ngày cuối tháng
  (chỉ khi tháng đã hết), phiếu trễ ≥ 1 / ≥ 3, trễ trung bình, nguồn chính. Tô vàng khi % cuối tháng ≥ 40% hoặc phiếu trễ ≥ 3
  ngày ≥ 10% (hằng số trong lib, chỉnh sau). Dòng xổ: biểu đồ cột thao tác theo ngày (recharts nạp lười) + bảng theo nguồn.
  Chỉ nhân viên (công nhân không dùng app).

## B3. Độ khó công việc KPI
- `kpi_tasks.do_kho` và `kpi_task_templates.do_kho` SMALLINT NOT NULL DEFAULT 1 CHECK (1,2,3). Việc định kỳ sinh ra chép độ khó
  (CREATE OR REPLACE hàm sinh việc từ migration mới nhất của nó).
- `kpi_compute_monthly_scores` chép từ 20261224, CHỈ đổi A, B: A = Σ(tiến độ × độ khó) / Σ độ khó; B = Σ độ khó việc đúng hạn /
  Σ độ khó việc đã đến hạn × 100. `chi_tiet` thêm `do_kho = true`. JS `src/lib/kpi-score-breakdown.ts` mirror. Việc cũ = 1 ⇒ điểm
  không đổi; tháng đã khoá sổ không tính lại.
- UI: form giao việc + form việc định kỳ có chip "Dễ · Vừa · Khó" (mặc định Dễ); nhãn độ khó ở danh sách / chi tiết việc; "Chi tiết
  cách tính điểm" hiện trọng số từng việc.

## Kiểm & test tay
B1: mở app trên 2 trình duyệt bằng 2 tài khoản cùng 1 máy ⇒ báo (a); đánh dấu máy dùng chung ⇒ hết báo; 1 tài khoản mở 2 máy cùng
lúc ⇒ (b); nhân viên thấy "Thiết bị của tôi" chỉ của mình; tài khoản không có quyền audit không thấy tab. B2: nhập 1 phiếu sản
lượng ngày cũ ⇒ tăng trễ đúng số ngày; số thao tác khớp số bản ghi. B3: giao 2 việc Khó 100% / Dễ 40% ⇒ A = 85; Tính điểm tháng
khớp "Chi tiết cách tính điểm". Mobile 360/390/430 px.
