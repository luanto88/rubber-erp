# Module Chấm công / Điểm danh (`/dashboard/attendance`) — đang xây (2026-11-19)

Kế hoạch đầy đủ + quyết định đã chốt: `.claude/plans/cham-cong-2026-11-19.md` (đọc mục 0, 7, 8 trước khi làm).
KPI chỉ ĐỌC kết quả chuyên cần của module này (rule 27).

## Nguyên tắc đã chốt
- Mọi tổ (tiếp nhận, cơ điện, nâng hàng, ca sản xuất) do TRỰC CA điểm danh bằng QR dán tại ca; người có
  `attendance.mark` / `attendance.mark_all` làm thay được. 1 ngày = 1 phiếu / dây chuyền (F01 Mủ tạp, F02 Mủ nước), tối đa 3 ca.
- Tiếng Khmer CHỈ ở màn điểm danh của trực ca (chuyển ngôn ngữ) và phiếu F01/F02 song ngữ. Lịch công, Cài đặt: tiếng Việt.
- Mọi chữ Khmer mới ⇒ thêm vào `src/lib/attendance/khmer-catalog.json` (danh mục) hoặc `khmer-ui.json` (chữ màn hình, từ C2)
  rồi chạy `node scripts/export-attendance-khmer.mjs` ⇒ `cung_cap_dl/dich_khmer_cham_cong.xlsx` cho chuyên gia duyệt.
  Chuyên gia gửi lại ⇒ sửa JSON, `scripts/seed-attendance-catalog.mjs --apply --update`.
- Người = `maintenance_staff` (Nhân sự), `loai_nhan_su` nhan_vien | cong_nhan; công nhân không cần tài khoản.
- **Công nhân KHÔNG có nghỉ tua** (người địa phương, lương theo công thực tế + sản lượng tháng, không có công chuẩn): chỉ
  Có mặt (A/B) / Nghỉ có phép / Nghỉ không phép. Số ngày nghỉ có/không phép + tỷ lệ A/B dùng phân loại thi đua cuối năm.
  Chặn ở DB bằng trigger `trg_attendance_records_worker_no_tua` (migration `20261204`), UI khoá nút "Nghỉ tua" và cột
  "Chuẩn" để "—". Màn điểm danh trực ca (C2), chuyên cần KPI, bảng công tháng (C6) PHẢI tôn trọng quy tắc này
  (không đặt trước tua, không tính công chuẩn / hệ số chuyên cần theo tua cho công nhân).
- Nhãn quyền tiếng Việt: `ATTENDANCE_PERMISSION_LABELS` (`src/lib/attendance/types.ts`), trải vào `PERMISSION_CODE_LABELS`
  của Cài đặt; module label "Chấm công".

## GĐ C0 — nền nhân sự (2026-11-19, chờ chạy migration + test tay)
- Migration `20261201_attendance_c0_foundation.sql` (**chạy tay TRƯỚC deploy**): cột mới `maintenance_staff` (loai_nhan_su,
  ma_nhan_su, day_chuyen_mac_dinh, ca_mac_dinh, cong_viec_mac_dinh_id, thu_tu_diem_danh, ngay_vao_lam, ngay_nghi_viec,
  nguon_tao, cho_xac_nhan); bảng `attendance_job_types` (dây chuyền + tổ + Việt/Khmer + số người gợi ý + loại xe) và
  `attendance_absence_reasons`; `dispatch_drivers.staff_id`; bảng `dispatch_vehicle_secondary_drivers` (tài xế phụ, lịch sử);
  6 quyền `attendance.*` (admin đủ; manager/user có `attendance.view`). Hàm `attendance_can_manage_config()`,
  `attendance_can_quick_add()` (trực ca thêm nhanh lý do).
- Cài đặt: tab "Chấm công" (`settings/_components/attendance-config-tab.tsx`: Công việc theo dây chuyền/tổ, Lý do vắng);
  form Nhân sự có khối "Chấm công" (`staff-attendance-fields.tsx`); danh sách Nhân sự lọc "Công nhân" / "Chờ xác nhận";
  Xe & Tài xế: tài xế phụ (nhiều người, đóng/thêm từ hôm nay, giữ lịch sử) + ô "Hồ sơ nhân sự" của tài xế.
  Chưa chạy migration ⇒ form Nhân sự / tài xế tự lưu như cũ (bỏ cột mới), tab Chấm công báo cần migration.
- Script (mặc định chỉ xem, `--apply` ghi): `seed-attendance-catalog.mjs` (58 công việc F01+F02, 6 lý do),
  `import-attendance-workers.mjs` (44 công nhân, Ca 1→A, Ca 2→B), `link-drivers-to-staff.mjs` (nối theo tên, chỉ khớp đúng 1).
  Thứ tự: migration → seed → import công nhân → nối tài xế.
- Dữ liệu thật 2026-11-19: 44 công nhân trong file chưa có ai trong Nhân sự; tài xế trùng tên Nhân sự: Bao Thea, Keo Sarath,
  Chau Som Rên (+ Pheap Phin sau khi nhập công nhân). Xe sản xuất: X01 Uk SaRath, X02 Pheap Phin, X04 "Tài xế mới",
  N01 Chau Som Rên, N02 Keo Sarath, X03 (Biomass) Ban So Sieng.
- C0 đã chạy migration + 3 script `--apply`, test PASS 2026-11-20.

## GĐ C1 — Lịch công tháng + chấm tay (2026-11-20, chờ chạy migration + test tay)
- Migration `20261202_attendance_c1_records.sql` (**chạy tay TRƯỚC deploy**): `attendance_records` (1 dòng / nhân sự / ngày,
  trạng thái, nguồn, xếp loại A/B chỉ khi có mặt, lý do bắt buộc khi chấm tay), `attendance_logs` (trigger chặn sửa/xoá).
  RLS chỉ SELECT qua `attendance_can_view_staff()`; ghi qua RPC `attendance_set_days` / `attendance_clear_days`
  (SECURITY DEFINER, `attendance_can_mark_staff()`: admin / mark_all mọi người; `attendance.mark` chỉ nhân sự có
  `department_id` = phòng ban của mình — hồ sơ nhân sự trước, `profiles.department_id` dự phòng). Không chấm "Có mặt" ngày
  tương lai; không chấm ngoài khoảng ngày vào làm – nghỉ việc; tối đa 2.000 ô / lần.
- Script `assign-workers-department.mjs` (xem trước → `--apply`): gán NMCB cho công nhân chưa có phòng ban (44 người) để
  trưởng phòng NMCB chấm được.
- Trang `/dashboard/attendance` (theme mint, menu "Chấm công" trong Quản lý sản xuất, guard `attendance.view`):
  `_components/attendance-calendar.tsx` — FilterBar (tháng ‹ ›, phòng ban, loại, ca, dây chuyền, tìm), StatGrid, lưới
  nhân sự × ngày nhóm theo phòng ban (ô: + có mặt, B có mặt xếp B, T tua, P có phép, K không phép; tím = chấm tay),
  chọn ô / Shift dải / bấm tiêu đề ngày chọn cả cột ⇒ hộp chấm (4 trạng thái, A/B, lý do) hoặc "Xoá chấm"; bấm tên ⇒
  nhật ký tháng. Hàm thuần `src/lib/attendance/calendar.ts` (công chuẩn = ngày lịch − 6, tháng làm không trọn, tổng hợp).
- `StatusBadge` domain `attendance`.
- Test tay C1 bước 1–6 PASS 2026-11-20. Sau test: chấm "Có mặt" xếp A KHÔNG bắt buộc lý do (migration
  `20261203_attendance_c1_reason_optional.sql`, **chạy tay**; nhật ký ghi "Chấm có mặt (A)"); Có mặt B, các loại nghỉ,
  Xoá chấm vẫn bắt buộc. Mọi `CREATE OR REPLACE attendance_set_days` về sau chép từ file 20261203.
- Migration 20261203 + 20261204 ĐÃ CHẠY, test PASS 2026-11-20. Giao diện: ô Tháng của bộ lọc rộng 1,2 phần (lưới riêng
  trong FilterBar, không sửa FilterBar dùng chung); cột ngày xen kẽ nền/viền đậm–nhạt (`dayColCls`), cột hôm nay giữ màu
  nhấn. Test PASS 2026-11-20.
- Khoảng trống đã biết: đổi nhân sự từ nhân viên sang công nhân KHÔNG chặn các ô "nghi_tua" đã có từ trước.

## GĐ C2 — Điểm danh ca (2026-11-20, chờ chạy migration + test tay)
Người dùng chốt (kế hoạch mục 10): gửi / duyệt / trả về THEO TỪNG PHẦN; Tổ tiếp nhận / Cơ điện / Nâng hàng = 1 phần / ngày
(ca NULL), Ca sản xuất = 1 phần / ca; trực ca mở được ca khác ca phân công (cảnh báo + `ngoai_phan_cong`); 1 người ở nhiều
phần cùng ngày ⇒ Có mặt nếu có mặt ≥ 1 phần, xếp B nếu bất kỳ phần nào B. **Đã duyệt ⇒ KHOÁ**: phần không sửa / trả về được;
ngày công `attendance_records.sheet_line_id` khác NULL ⇒ `attendance_set_days` / `attendance_clear_days` từ chối (chỉ admin,
lý do bắt buộc).
- Migration `20261205_attendance_c2_shift_sheets.sql` (**chạy tay TRƯỚC deploy**, sau 20261204): `attendance_qr_points`
  (token base64url 22), `attendance_daily_sheets` (UNIQUE ngày + dây chuyền, mã `F01-ddmmyy` / `F02-ddmmyy`, trạng thái SUY
  bằng `attendance_recompute_sheet`), `attendance_sheet_sections`, `attendance_sheet_lines` (UNIQUE phần + người;
  `thay_cho_staff_id` trên dòng NGƯỜI THAY). RLS chỉ SELECT. RPC: `attendance_resolve_qr`, `attendance_open_section`
  (trực ca chỉ hôm nay / hôm qua; người chấm công mọi ngày quá khứ), `attendance_save_section` (thay toàn bộ dòng, 1 giao
  dịch), `attendance_submit_section` (+ chuông người có approve / mark_all), `attendance_review_sections` (duyệt ⇒ ghi ngày
  công nguồn `truc_ca`, KHÔNG đè `bo_sung_tay`, log `duyet_phieu`; trả về ⇒ lý do bắt buộc + chuông trực ca),
  `attendance_quick_add_worker` (công nhân `cho_xac_nhan`, trùng tên ⇒ trả người cũ). Mọi `CREATE OR REPLACE
  attendance_set_days / clear_days` về sau chép từ file này.
- Quyền sửa phần: người lập (`truc_ca_user_id`) có `shift_check`, hoặc mark / mark_all / admin; chỉ khi `dang_lam | tra_ve`.
- Màn `/dashboard/attendance/shift?qr=<token>` (hoặc `?section=<id>` từ chuông; layout bypass sidebar): chọn dây chuyền / ngày /
  phần / ca (tự theo `production_shift_assignments`) → "Mở điểm danh" → danh sách mặc định `buildDefaultLines`
  (`src/lib/attendance/shift.ts`): mỗi công việc hiện max(số người gợi ý, số người có việc đó mặc định) dòng; Ca sản xuất thêm
  công nhân của ca chưa có việc ở nhóm "Chưa phân công việc". Ô trống không lưu. Chọn người thay ⇒ tự thêm dòng người thay
  nhận đúng việc. Ô Xe khi việc có `loai_xe`, mặc định xe người đó là tài xế chính/phụ. Lưu nháp / Gửi chấm công (chỉ online).
- Song ngữ: `src/lib/attendance/khmer-ui.json` + `i18n.ts` (`at`, `bilingual`); xuất file chuyên gia bằng
  `node scripts/export-attendance-khmer.mjs` (70 chữ màn điểm danh, máy dịch).
- Văn phòng: tab "Phiếu điểm danh" (`?tab=sheets`, `sheet-review-list.tsx`) + chi tiết `/dashboard/attendance/sheet/[id]`
  (Duyệt / Trả về từng phần, "Duyệt mọi phần đã gửi"). Chuông `getAttendanceTasks`. Registry `attendance_sheet`.
- Cài đặt → Chấm công → "Điểm QR điểm danh" (`attendance-qr-points-card.tsx`): thêm / sửa / tạo lại token / in tem
  (`buildQrLabelsPdf`). QR = `buildAttendanceQrUrl` (domain qlsxkpt.vercel.app như tem thiết bị).
- Chưa làm: chi tiết phiếu chưa có PDF F01/F02 (GĐ C7); không có hàng đợi mất mạng; Lịch công chưa tô ô đã khoá (RPC báo lỗi
  khi chấm vào); `ket_thuc_luc` + khối nhân sự ca ở chi tiết lô = C2b.

## C2 làm lại "lưới ô người" (2026-11-22/23) — GĐ1 test PASS, GĐ2–3 chưa làm
Bàn giao + mô hình đầy đủ: `.claude/plans/ban-giao-cham-cong-c2-luoi.md`. Thay mô hình "phần" ở mục GĐ C2 trên: 1 phiếu / CA
(section `loai = 'ca_san_xuat'`), dòng nhiều việc (`cong_viec_ids`), người vắng có người thay (`thay_the_staff_id` /
`thay_the_ten` gõ tay — không tạo nhân sự). Migration `20261206_attendance_c2b_grid.sql` ĐÃ CHẠY (mọi CREATE OR REPLACE
save / submit / review_section về sau chép từ file này). Danh mục 48 việc theo F01/F02 cải tiến (tổ `co_dien` = "Cơ điện – nâng
hàng", việc mẫu cũ đã tắt). `maintenance_staff.to_vai_tro` / `to_pham_vi` (tổ trưởng / tổ phó in phiếu, thiếu ⇒ không in).
`personnel_groups.hien_diem_danh` = nhóm hiện thành THẺ trong CÙNG màn điểm danh của trực ca (không phải màn / phiếu riêng).
`export_orders.nguoi_xuat_hang_ids` (UI ở GĐ3).

### GĐ2 màn lưới + văn phòng (2026-11-23, chờ test tay)
- `/dashboard/attendance/shift` viết lại: mở màn TỰ mở phiếu ca (`attendance_open_section(..., 'ca_san_xuat', ca)`), chip Ca
  (mặc định ca được phân công) / Dây chuyền (mặc định `day_chuyen_mac_dinh` của trực ca → của điểm QR) / ngày trên header.
  Thẻ = "Ca X" + nhóm `hien_diem_danh` + "Khác" (người có dòng ngoài các thẻ). Ô người `_components/worker-tile.tsx`,
  tấm chọn việc `job-sheet.tsx` (nhiều việc, A/B, xe khi việc có `loai_xe`, người thay từ công nhân ca khác + thành viên nhóm
  hoặc tên gõ tay "(tạm)"), bước gửi `submit-review.tsx` (vắng: có / không phép + lý do; công nhân ca chưa giao: Vắng / Bỏ qua).
- Tự lưu 2 s sau thay đổi cuối (`attendance_save_section`, chỉ gửi người có việc hoặc vắng), lỗi ⇒ thử lại sau 8 s; đổi ca /
  dây chuyền / ngày / rời màn ⇒ lưu ngay trước. Phiếu ca mới chưa có dòng ⇒ gợi ý từ phiếu cùng dây chuyền + ca gần nhất
  (10 phiếu ngày trước) — chỉ chép việc + xe, banner "Xoá hết việc".
- Hàm thuần `src/lib/attendance/shift.ts`: `buildRosterTabs`, `classifyTile`, `countRoster`, `suggestFromPrevious`,
  `linesToPayload`, `jobIdsOf` (dòng cũ chỉ có `cong_viec_id`). Đã bỏ `buildDefaultLines` / `validateLines`.
- Văn phòng: danh sách thêm cột "Người thay"; chi tiết phiếu = mỗi phiếu ca 1 khối, cột Việc (nhiều) + Người thay ("(tạm)").


### Sửa sau test GĐ2 (2026-11-23, chờ chạy migration 20261207 + test tay)
- Thẻ ↔ loại việc: `personnel_groups.diem_danh_to_nhom` (tiep_nhan | co_dien | ca_san_xuat; trống = mọi tổ trừ ca SX), chọn ở
  Cài đặt → Chấm công → Điểm QR → "Loại việc của từng thẻ". Thẻ Ca chỉ việc `ca_san_xuat`; thẻ "Khác" mọi việc. Hàm thuần
  `jobsForTab` (shift.ts) luôn giữ việc đang có trên dòng. Thành viên nhóm có thẻ riêng KHÔNG hiện ở thẻ Ca.
- Nhóm hệ thống "Tổ tiếp nhận" (code tiep_nhan) — thêm thành viên ở Cài đặt → Nhân sự.
- `attendance_job_types.an_diem_danh` (ô "Ẩn ở màn điểm danh" ở form công việc): Trực xuất hàng — chọn người ở đơn xuất.
- Bước gửi có khối tóm tắt (dây chuyền · ca · ngày · mã, số có mặt / vắng / người thay, bảng theo việc).
- RPC `attendance_reopen_section(section, ly_do)` — CHỈ admin mở lại phiếu ca đã duyệt (UI ở GĐ3). Bảng bản cứng
  `attendance_sheet_snapshots` + bucket `attendance-sheet-reports` (dùng ở GĐ3).
- Sau test lần 2 (2026-11-23): màn điểm danh nạp quyền mới nhất (`hydrateActiveSession`, lỗi mạng mới dùng cache); KHÔNG có
  quyền trực ca, hoặc có `shift_check` nhưng chưa được phân công ca nào (Cài đặt → Cấu hình nhà máy → Phân công trực ca) và
  không có mark / mark_all ⇒ chỉ hiện thông báo + Về trang chính / Đăng xuất. Lưới xếp nam → nữ → chưa khai giới tính
  (`genderRank`). Đăng xuất có lớp phủ "Đang đăng xuất...". Khmer: dây chuyền, tên thẻ theo code nhóm (tiep_nhan / co_dien /
  bao_tri), "Khác". Icon xám = chưa khai giới tính (không phải bị khoá).
- Test lần 2 PASS (2026-11-23). Header màn điểm danh: tiêu đề "QR điểm danh <tên điểm QR>" + mã phiếu; góc phải = tên +
  chức vụ thật (`chuc_vu_chinh_quyen || chuc_vu`), bấm ⇒ menu. Cài đặt → Điểm QR: xem QR có "Tải PNG" (`OrderQrDownload`),
  admin xoá được điểm QR. Bàn giao GĐ3 (+ vị trí Ca trưởng / Tổ trưởng mặc định, đổi người thay):
  `.claude/plans/ban-giao-cham-cong-c2-gd3.md`.

### GĐ3 (2026-11-24, chờ chạy migration 20261208 + test tay)
- **Admin mở lại phiếu ca đã duyệt**: chi tiết phiếu, nút "Mở lại để sửa" (chỉ `role = admin`) ⇒ `ReasonConfirmDialog` ⇒
  RPC `attendance_reopen_section` (20261207).
- **Vị trí phụ trách** (migration `20261208_attendance_section_positions.sql`, **chạy tay TRƯỚC deploy** — `SECTION_SELECT` đọc
  cột `vi_tri`, thiếu cột là mọi màn chấm công lỗi). Người dùng chốt: (a) người giữ vị trí = có mặt A dù không giao việc;
  (b) người mặc định bị thay ⇒ tự VẮNG, người thay = người giữ mới, chọn phép lúc gửi; (c) cả 3 tổ; (d) Ca trưởng = Tổ trưởng ca.
  `attendance_sheet_sections.vi_tri` = 6 khoá `<ca_san_xuat|tiep_nhan|co_dien>.<to_truong|to_pho>` → `{staff_id, goc_staff_id}`.
  Phiếu chưa có vị trí ⇒ màn trực ca điền mặc định theo hồ sơ (`defaultPositions`, `to_vai_tro` + `to_pham_vi`, ca SX theo
  `ca_mac_dinh`). Khối "Vị trí phụ trách" (`shift/_components/position-block.tsx`) trên lưới; ô người giữ vị trí có nhãn tím.
  Hàm thuần: `applyPositionChange`, `positionHolderIds`, `classifyTile(line, isHolder)`, `linesToPayload(lines, holderIds)`
  (người giữ chưa có dòng ⇒ thêm dòng Có mặt A). RPC save nhận `p_header.vi_tri`, đồng bộ `to_truong_staff_id` /
  `to_pho_staff_id` / `ca_truong_ten`. Mọi `CREATE OR REPLACE attendance_save_section` về sau chép từ 20261208.
- **Đơn xuất**: ô "Người trực xuất hàng" (nhóm `xuat_hang`, `export_orders.nguoi_xuat_hang_ids`), chi tiết đơn hiện tên.
- **Kết thúc ca** (màn quét TP): sau khi dựng phiếu F09 thành công gọi `attendance_close_shift(ngày, ca của Hub)` best-effort.
- **Phiếu F01/F02**: tab "Phiếu F01/F02" ở chi tiết phiếu. Dữ liệu `sheet-report-actions.ts` (`loadF01Model`, service role,
  quyền attendance.view|approve|mark_all|shift_check); mô hình `src/lib/attendance/f01-model.ts`; vẽ Canvas → JPEG → jsPDF A4
  `f01-sheet.ts` (QR góc phải trên, chân trang mã tài liệu, bảng Vắng cuối mỗi ca, chỉ in việc có người, người thay ghi
  "(thay X)", Trực xuất hàng ∪ người trên đơn xuất ĐÃ DUYỆT cùng ngày cùng dây chuyền). Giờ ca = `bat_dau_luc` – `ket_thuc_luc`.
  Chữ in song ngữ ở `khmer-ui.json` nhóm "Phiếu F01/F02" (`nguon: mau_giay` = chép mẫu giấy).
- **Bản cứng F01/F02 + dấu duyệt**: đủ duyệt = mọi phiếu ca `da_duyet`; `approval_key` = sha256 `section_id:duyet_luc`; lần mở
  đầu sau khi đủ duyệt dựng PDF có dấu (`src/lib/pdf-approval-stamp.ts`) rồi lưu (`attendance_sheet_snapshots`, bucket
  `attendance-sheet-reports`); mở lại dùng đúng bản đó (`f01-client.ts`). Admin mở lại ⇒ key đổi ⇒ bản mới. Lỗi lưu không chặn xem.
- **F09**: bản cứng mới (ngày khoá đủ ca) có dấu "Đã duyệt: <người khoá ca cuối> · giờ khoá" (`loadDayLockState` trả
  `lastLockName/lastLockAt`). Bản cứng cũ bất biến. Không áp F11/F12.
- Sửa sau test 2026-11-24 (migration `20261209_attendance_logs_fix_delete_sheet.sql`, **chạy tay**): ràng buộc
  `attendance_logs.hanh_dong` trên DB thật thiếu `mo_lai_phieu` (phần đó của 20261207 không được áp) ⇒ thêm lại + `xoa_phieu`;
  RPC `attendance_delete_sheet` (CHỈ admin, lý do) xoá cả phiếu ngày, tính lại ngày công truc_ca từ phiếu khác (nút "Xoá phiếu"
  ở chi tiết); bỏ FK `attendance_sheet_snapshots.sheet_id`. Form Nhân sự: "Vai trò trong tổ" = Không ⇒ ô "Của tổ" khoá
  (người thường để Không); lưu chặn trùng vị trí (`findRoleConflict`: cùng vai trò + tổ + ca (ca SX) + dây chuyền giao nhau).
  F01/F02: mỗi việc 1 dòng (chữ tự thu), nhiều người nối "A, B", người thay in nghiêng, xếp loại "A-A-B", KHÔNG in người vắng,
  Ngăn / Chỉ thị xuống dòng đủ chữ, chân trang chỉ số trang. Dấu duyệt kiểu Văn bản: tick xanh + chữ xám
  "Phiếu được duyệt bởi {Tên} dd/mm/yyyy hh:mm:ss" (cả F09).

### Ca / Tổ điểm danh (2026-11-24, chờ chạy migration 20261210 + test tay)
Người dùng chốt: Tổ xử lý nước thải, Tổ tiếp nhận mủ tạp, Tổ cơ điện – bảo trì – xe nâng hoạt động như Ca A/B/C; thêm được
ca/tổ mới; mỗi ca/tổ có trưởng/phó (trống thì phiếu để trống); tổ ⇒ "Tổ trưởng / Tổ phó", ca ⇒ "Ca trưởng / Ca phó"; thành
viên = nhân sự có "Ca/Tổ mặc định" là đơn vị đó; tổ dùng chung 2 dây chuyền đi theo dây chuyền người điểm danh chọn — cùng
ngày + cùng dây chuyền ⇒ chung 1 phiếu.
- Migration `20261210_attendance_units.sql` (**chạy tay TRƯỚC deploy**): bảng `attendance_units` (code bất biến, tên, tên Khmer,
  loai ca|to, to_nhom = loại việc hiện khi giao, thứ tự, đang dùng; seed TN_MT, XLNT, CD, A, B, C); bỏ CHECK ca A/B/C ở
  `maintenance_staff.ca_mac_dinh`, `production_shift_assignments.ca`, `attendance_sheet_sections.ca` (cột `ca` nay giữ MÃ đơn vị,
  section vẫn `loai = 'ca_san_xuat'`); chuyển `to_pham_vi` cũ → `ca_mac_dinh` CD / TN_MT (chỉ khi đang trống); `vi_tri` 6 khoá →
  `{truong, pho}`; `attendance_qr_points.unit_code`; đổi mã phiếu cũ sang `TKSXMT-` / `TKSXMN-` + ddmmyy. `attendance_open_section`
  mới: người không có mark / mark_all / admin phải có dòng `production_shift_assignments` với `ca = mã đơn vị`. Mọi
  `CREATE OR REPLACE attendance_open_section / attendance_save_section` về sau chép từ file 20261210.
- Cài đặt → Chấm công → "Ca / Tổ" (`attendance-units-card.tsx`, không xoá — chỉ tắt). Nhân sự: "Ca/Tổ mặc định" + "Vai trò trong
  ca/tổ" (trưởng/phó), chặn trùng (`findRoleConflict`: cùng vai trò + cùng Ca/Tổ + dây chuyền giao nhau). Điểm QR có "Ca/Tổ mặc
  định". Phân công điểm danh (`shift-assignments-tab.tsx`) liệt kê mọi Ca/Tổ.
- Màn điểm danh: ô chọn Ca/Tổ (người được phân công chỉ thấy đơn vị của mình; mark / mark_all thấy tất cả), thẻ chính = người có
  Ca/Tổ mặc định là đơn vị đó; khối vị trí 2 ô trưởng / phó theo loại đơn vị.
- Phiếu TKSX (tab "Phiếu TKSX", trước là "Phiếu F01"): mỗi Ca/Tổ có phát sinh 1 khối theo `sort_order`; khối ca có giờ ca + sản
  lượng; QR nhỏ hơn 20%. `loadUserShiftAssignment` (màn quét TP) chỉ lấy ca A/B/C.
- Sau test 2026-11-24 (migration `20261211_attendance_unit_jobs.sql`, **chạy tay sau 20261210**). Người dùng chốt: nhóm nhân sự
  chỉ là nhóm CHUYÊN MÔN (KPI, người thực hiện biên bản, người trực xuất hàng) — màn điểm danh KHÔNG còn thẻ nhóm (migration tắt
  `hien_diem_danh`, Cài đặt → Điểm QR bỏ mục thẻ nhóm); trực ca chỉ `shift_check` chỉ thấy đúng Ca/Tổ được phân công, người thay
  mượn từ ca/tổ khác nằm ở thẻ "Khác" và chỉ nhận việc của Ca/Tổ đang điểm danh. Trực ca / Trực xuất hàng là NHIỆM VỤ, không phải tổ.
  `attendance_units.day_chuyen`: NULL = chọn khi điểm danh (Ca A/B/C, tổ độc lập Cơ điện / XLNT / Đội xe cơ khí `XE_CK` mới — mỗi
  dây chuyền phân công riêng, in ở cả TKSXMT lẫn TKSXMN, người có ở cả 2 thì in 2 phiếu, ngày công 1 lần); `Mủ tạp` (TN_MT) /
  `Mủ nước` (Tổ tiếp nhận mủ nước `TN_MN` mới) = khoá dây chuyền (RPC open chặn, màn điểm danh khoá nút). Việc:
  `attendance_job_types.unit_code` (việc của tổ, `day_chuyen` NULL được), việc ca = `unit_code` NULL + `ca_san_xuat` + dây chuyền;
  hàm `isJobOfUnit` / `jobsForUnit` (shift.ts). Migration chuyển việc tiếp nhận MT → TN_MT, MN → TN_MN, "Trực hồ XLNT" → XLNT,
  cơ điện → CD (bản Mủ nước trùng tên tắt). Cài đặt → Công việc: chip theo "Thuộc" (Ca sản xuất · dây chuyền / từng tổ).
### Sửa sau test production (2026-11-25, chờ chạy migration 20261212 + test tay)
- Lỗi 25/11 (TKSXMT-251126): mở màn điểm danh ⇒ RPC open tạo phiếu Ca A (đơn vị mặc định) + TỰ LƯU vị trí Ca trưởng mặc
  định ⇒ phiếu Ca A có 1 dòng ⇒ phiếu ngày không "đủ duyệt" ⇒ TKSX không có dấu duyệt; phải gửi Ca A với 21 người "có phép" (sai).
  Sửa: (a) màn điểm danh KHÔNG tự lưu khi chỉ điền sẵn vị trí / gợi ý phiếu trước — lần sửa đầu mới lưu; (b) phiếu ca TRỐNG
  (dang_lam, 0 dòng) không tính vào trạng thái phiếu ngày (`attendance_recompute_sheet`, migration
  `20261212_attendance_empty_sections.sql`) / dấu duyệt + mô hình TKSX (`sheet-report-actions.ts`) / danh sách + chi tiết;
  (c) RPC `attendance_discard_section` "Bỏ phiếu ca" (Ca/Tổ không làm việc): chưa duyệt ⇒ người lập / mark / mark_all / admin;
  đã duyệt ⇒ chỉ admin + lý do, ngày công tính lại như xoá phiếu ngày. Mọi `CREATE OR REPLACE attendance_recompute_sheet` chép từ 20261212.
  Dữ liệu 25/11: admin bấm "Bỏ phiếu ca" ở dòng Ca A (tab Phiếu TKSX, dòng xổ).
- Migration 20261212 xoá công việc ĐÃ TẮT chưa dòng / hồ sơ nào dùng (16 việc mẫu cũ, kiểm 2026-11-25: 0 tham chiếu).
- Màn điểm danh: thẻ việc hiện SỐ người đang nhận việc đó; "Gửi tất cả" (admin / mark / mark_all) gửi mọi phiếu ca đang lập /
  trả về có dòng của phiếu ngày — Ca A/B/C người chưa giao tự VẮNG CÓ PHÉP, tổ bỏ qua; phiếu thiếu lý do không phép không gửi
  (`shift/_components/send-all-dialog.tsx`). Bước gửi 1 phiếu: Ca ⇒ người chưa giao mặc định Vắng có phép, Tổ ⇒ mặc định Bỏ qua.
- Tab Phiếu TKSX: thao tác dòng = Xem · Tải PDF · Sửa (mở phiếu ca sửa được đầu tiên) · Xoá phiếu ngày (admin); dòng phiếu ca:
  Sửa · Bỏ phiếu ca. Tải PDF trên mobile lỗi "tải xuống không thành công" do thu hồi blob URL ngay sau click ⇒ `downloadF01`
  (`f01-client.ts`): bản cứng tải qua Signed URL có tên file, bản dựng trực tiếp giữ blob 60 giây.
- Cài đặt: Phân công điểm danh hiển thị dòng gọn sau khi lưu (Sửa / Xoá); Nhân sự gọn (chip tóm tắt, panel tài khoản thu gọn,
  ẩn tài khoản đã khoá, bảng `enterprise-table`, gộp 3 cột chức vụ); `.row-hover` bỏ `transform: scale` (làm bảng cuộn ngang giật).
- Sau test A–H (2026-11-25, chờ chạy migration `20261213_attendance_shift_end_by_scan.sql` + test tay):
  - Tấm chọn việc: mỗi thẻ việc hiện số + dòng tên "A, B +n" (PC rê chuột thấy đủ tên) — prop `jobPeople`.
  - Dropdown Ca/Tổ: đơn vị người đăng nhập được phân công in đậm + "★".
  - Mở phiếu Ca/Tổ có việc tên "Trực ca" (`findTrucCaJob`, hiện là Tổ cơ điện) ⇒ người đăng nhập tự có dòng "Trực ca" có mặt
    A (chỉ điền sẵn, lưu ở lần sửa đầu / khi Gửi).
  - `lot_transactions.quet_luc` = giờ quét kiện thật (giờ tạo nháp); `submit_confirm_draft_batch` chép từ 20261213 (mọi CREATE
    OR REPLACE về sau chép từ file này). TKSX: giờ kết thúc khối ca = kiện quét cuối của ca (`quet_luc ?? created_at`, dây
    chuyền của phiếu); không có kiện ⇒ giờ "Kết thúc ca".
  - Trigger `trg_attendance_guard_shift_approve`: phiếu Ca sản xuất (đơn vị loại ca) chỉ sang `da_duyet` khi ngày + ca có kiện
    TP thì ca đó đã "Phê duyệt" ở Thành phẩm (`product_shift_is_locked`, không tách dây chuyền). Dấu duyệt TKSX bỏ khi có kiện
    quét sau giờ duyệt (`hasScanAfter`, cảnh báo vàng). Chi tiết phiếu hiện "Thành phẩm: đã / chưa phê duyệt ca".
  - Ngăn trên TKSX = `ma_ngan` đầy đủ.
- Tài khoản test + đã khoá: `scripts/delete-disabled-accounts.mjs` (xem trước → `--apply`; bảng nghiệp vụ không ON DELETE
  ⇒ tài khoản có lịch sử tự bị giữ lại). ĐÃ `--apply` 2026-11-25: xoá 3 (Chau Kim Sêne, Nguyễn Trung Cường, User Test),
  giữ 6 (5 tài khoản E2E + Vương Nguyễn Phương Lâm — có lịch sử).
## C2b Truy vết nhân sự ca ở chi tiết lô (2026-11-25, chờ test tay)
Người dùng chốt: tab + thẻ tóm tắt; người chỉ có quyền Thành phẩm thấy Việc + Người + Xe; xếp loại A/B, người vắng, link
"Mở phiếu" CHỈ cho người có attendance.view|approve|mark_all|shift_check (hoặc admin); phiếu chưa duyệt vẫn hiện + nhãn vàng.
Không migration.
- Server action `product/lot/[id]/shift-staff-actions.ts` `loadLotShiftStaff(token, factoryId, lotId)` (service role — RLS
  attendance_* chặn người chỉ có product.view): giao dịch của lô gom theo (ngày, ca) → kiện, bành, kg; phiếu ngày theo
  dây chuyền của lô (`lots.day_chuyen || dayChuyenForCsr`) → phiếu Ca sản xuất cùng mã ca (bỏ phiếu ca trống). Giờ ca =
  sớm hơn giữa kiện quét đầu của CẢ ca và lúc mở phiếu → kiện quét cuối (dự phòng `ket_thuc_luc`).
- Quy tắc đọc dòng dùng chung F01/F02 + C2b: `src/lib/attendance/section-people.ts` (`linePerson`, `lineJobIds`,
  `slotHolderText`, `isEmptyOpenSection`). Sửa quy tắc người thay / việc ở đây.
- UI `product/lot/[id]/_components/lot-shift-staff.tsx`: tab "Nhân sự ca" (mỗi ngày + ca 1 khối, bảng Việc | Người | Xe |
  [Xếp loại], dòng Vắng) + thẻ "Ca sản xuất" cột phải (bấm ⇒ mở tab).
- C2b test PASS, commit `2baf33b` (2026-11-25). Giờ bắt đầu khối Ca trên TKSX nay = sớm hơn giữa kiện quét đầu của ca và
  `bat_dau_luc` (`startOf` trong `sheet-report-actions.ts`, người dùng chốt); tổ vẫn `bat_dau_luc`. Bản cứng cũ bất biến.
  Ca sản xuất KHÔNG quét kiện nào trong ngày ⇒ để TRỐNG cả giờ bắt đầu lẫn kết thúc (phiếu in "……"; giờ mở phiếu không phải
  giờ làm thật — người dùng chốt 2026-11-25).

## C3 Có mặt tự động cho NHÂN VIÊN (2026-11-25, migration 20261214 ĐÃ CHẠY, test PASS, đã push)
Người dùng chốt: chỉ thao tác GHI dữ liệu (tạo / ký / duyệt / ghi sổ) mới tính — đăng nhập / xem không tính; ngày đã chấm
Nghỉ (nguồn cao hơn) mà có thao tác ⇒ GIỮ chấm, gắn cờ mâu thuẫn; có mặt tự động KHÔNG có xếp loại A/B.
- Migration `20261214_attendance_c3_auto_presence.sql` (**chạy tay TRƯỚC deploy**): cột `attendance_records.hoat_dong` jsonb
  (`[{nguon, luc}]`, giờ sớm nhất mỗi nguồn); hàm chỉ đọc `attendance_collect_activity(factory, from, to)` (service_role) gom
  ~20 bảng nguồn (nhãn: dieu_xe, san_luong, thanh_pham, kiem_nghiem, xuat_hang, do_nhanh, bao_tri, kho, de_nghi_mua, ky_so, iso,
  ghi_chu, dong_ho, kpi, diem_danh) + `cham_diem_d` = người ĐƯỢC chấm `kpi_daily_evaluations` theo cột `ngay`; RPC
  `attendance_sync_auto(factory, from, to)` (cần `attendance.view`, ≤ 62 ngày, tới hôm nay): chỉ nhân viên có `profile_id`, trong
  khoảng vào làm – nghỉ việc; chưa có dòng ⇒ Có mặt nguồn `cham_diem_d` | `auto_app`; dòng tự động cập nhật nguồn (D > app) +
  `hoat_dong`, mất hết hoạt động ⇒ xoá; dòng `truc_ca` / `bo_sung_tay` chỉ cập nhật `hoat_dong`. Không ghi `attendance_logs`.
  Thêm bảng nguồn mới ⇒ thêm 1 nhánh `union all` + nhãn `ACTIVITY_LABEL` (`src/lib/attendance/calendar.ts`).
- Cờ mâu thuẫn KHÔNG lưu cột: `isAttendanceConflict` = trạng thái ≠ có mặt và `hoat_dong` không rỗng.
- Lịch công (`attendance-calendar.tsx`): mỗi lần tải tháng (đã bắt đầu) gọi sync trước; lỗi ⇒ dải vàng, lịch vẫn hiện; nút
  "Đồng bộ lại"; ô chấm D có chấm xanh nhỏ; ô mâu thuẫn viền cam; tooltip "Thao tác app: Sản lượng 08:15 · …"; thẻ "Ô mâu thuẫn"
  bấm để lọc. Đọc `select("*")` để chịu được khi chưa chạy migration.
- Bộ lọc Lịch công mặc định = phòng ban của người đăng nhập (đặt 1 lần sau lần tải đầu) + Loại "Nhân viên"; "Xóa lọc" về đúng
  mặc định đó, 2 giá trị mặc định không tính là đang lọc. `StatCard` có `onClick` (dùng chung mọi module): nổi lên khi rê, lún
  khi bấm, icon phễu góc phải, nền màu module khi đang lọc.
- Vận hành: xoá chấm tay một ngày có thao tác ⇒ lần đồng bộ sau tự thành Có mặt lại; muốn ghi vắng phải chấm Nghỉ (hiện cờ).
- Kiểm: `node --env-file=.env.local scripts/check-attendance-auto.mjs [--month=2026-11]` (chỉ đọc; đối chiếu 4 nguồn lớn bằng JS,
  liệt kê ô mâu thuẫn / ô tự động sẽ bị bỏ). Không có cron — C5 phải gọi sync trước khi "Tính điểm tháng".

## C4 Sổ phép thưởng + chuỗi 3 tháng (2026-11-25, migration 20261215 ĐÃ CHẠY, test PASS)
Người dùng chốt: chỉ NHÂN VIÊN quốc tịch VIỆT NAM (`maintenance_staff.quoc_tich` VN | KH | KHAC, để trống ⇒ chưa xét, admin tự
khai — Cài đặt → Nhân sự lọc "Chưa khai quốc tịch"); tháng đủ = có mặt MỌI ngày lịch (tua, phép, ô trống, vào làm / nghỉ việc giữa
tháng đều đứt chuỗi); đủ 3 tháng liên tiếp trong năm ⇒ +1 phép, đếm lại; dùng phép = người chấm tick "Dùng phép thưởng" khi chấm
Nghỉ có phép (phiếu ca duyệt không tự trừ); sửa ngược làm tháng hết đủ ⇒ tự thu hồi (dòng −1), đã dùng ⇒ số dư âm; chỉ admin
cộng / trừ tay (lý do); xem theo quyền Lịch công.
- Migration `20261215_attendance_c4_bonus_leave.sql` (**chạy tay TRƯỚC deploy**): `attendance_leave_ledger` (insert-only; loai
  tich_luy | thu_hoi | dieu_chinh; `chuoi_key` "2026-01..2026-03"; `hieu_luc_tu` = đầu tháng sau chuỗi, điều chỉnh = 01/01); hàm
  `attendance_leave_flags_internal` (nội bộ) / `attendance_leave_month_flags` (lọc người xem được), RPC `attendance_leave_recompute`
  (idempotent, so net theo chuỗi), `attendance_leave_adjust` (admin). `attendance_set_days` bản 7 tham số (`p_dung_phep_thuong`,
  bản 6 tham số đã DROP) — kiểm số dư theo năm + chỉ dùng phép đã có hiệu lực tới ngày đó. Mọi `CREATE OR REPLACE
  attendance_set_days` về sau chép từ file này.
- Số ngày ĐÃ DÙNG không ghi sổ: đếm `attendance_records.dung_phep_thuong` trong năm ⇒ đổi trạng thái / xoá chấm / duyệt phiếu ca
  đè ⇒ tự hoàn phép. Số dư = Σ sổ năm − đã dùng. Phép năm N chỉ dùng trong năm N (chuỗi T10–T12 hiệu lực 01/01 năm sau ⇒ mất).
- Thuần: `src/lib/attendance/leave.ts`. Lịch công gọi recompute mỗi lần tải tháng, hộp chấm có ô tick + số dư, ô dùng phép có chấm
  vàng. Tab "Sổ phép" (`?tab=leave`, `_components/bonus-leave-book.tsx`): 12 ô tháng, chuỗi hiện tại, Đạt / Thu hồi / Điều chỉnh /
  Đã dùng / Số dư, dòng xổ lịch sử sổ, "Xét lại chuỗi" (đồng bộ auto đầu tháng trước → nay rồi recompute), admin "Điều chỉnh".
- Kiểm: `node --env-file=.env.local scripts/check-attendance-leave.mjs [--nam=2026]` (chỉ đọc) — sau khi mở tab Sổ phép, lệch = 0.
- Lịch công (sau test mục 10, 2026-11-25): mọi thẻ số liệu bấm được để lọc (Nhân sự = bỏ lọc thẻ, Có mặt, Không phép, Chưa ghi
  nhận, Mâu thuẫn); bộ lọc Tìm → Tháng → Phòng ban (rộng) → … → Xóa lọc (hẹp).

## C5 KPI dùng hệ số chuyên cần mới (2026-11-25, migration 20261216 ĐÃ CHẠY localhost, test PASS)
Công thức + quy tắc: rule 27 mục "Hệ số chuyên cần". Migration `20261216_kpi_c5_attendance_factor.sql` (chạy tay TRƯỚC deploy):
- Lõi KHÔNG kiểm quyền `attendance_sync_auto_internal` / `attendance_leave_recompute_internal(…, p_actor)` (chỉ service_role +
  gọi nội bộ); `attendance_sync_auto` / `attendance_leave_recompute` thành vỏ kiểm quyền. Mọi `CREATE OR REPLACE` 2 lõi này về
  sau chép từ 20261216.
- `kpi_attendance_summary_internal(factory, nam, thang)` gom `attendance_records` theo tài khoản (1 hồ sơ / tài khoản: ưu tiên
  nhân viên, đang dùng); `kpi_attendance_month_summary` = bản giao diện (chính mình / admin / kpi.view_all / kpi.manage_config).
- `kpi_score_weights.so_ngay_nghi_tua_chuan`, `he_so_phat_khong_phep` (Cài đặt → KPI & 5S → Trọng số).
- Script chỉ đọc `scripts/compare-kpi-attendance-factor.mjs [--months=2026-10,2026-11]` (tự kiểm JS ↔ SQL; dòng v2 lệch).
- Lưu ý vận hành: ngày không thao tác app + chưa ai chấm ⇒ "chưa ghi nhận" ⇒ hệ số thấp (T10: nhiều người 0,75–0,84).

## Màn điểm danh — header 2 dòng + thẻ người (A1, 2026-11-26, test PASS)
- Header `attendance/shift/page.tsx` ĐÚNG 2 dòng, không cắt chữ: [icon "QR điểm danh"] … [ngày][1 nút ngôn ngữ hiện ngôn ngữ sẽ
  chuyển sang][vòng tròn chữ cái đầu tên → menu họ tên + chức vụ + Về trang chính + Đăng xuất] / [Ca/Tổ giãn ★][Mủ tạp|Mủ nước].
  Trạng thái phiếu + mã phiếu + điểm QR = dải đầu nội dung; trạng thái tự lưu ở thanh đáy. Thêm nút vào header phải kiểm 360 px + Khmer.
- Thẻ người: nhãn việc đủ chữ (≤ 2 dòng), huy hiệu khi đã giao việc, icon giữ màu giới tính; Nam → Nữ → chưa khai (`compareStaffOrder`).
- Việc "Vệ sinh tạp vụ" đổi tên "Vệ sinh dây chuyền" (migration `20261217_attendance_rename_ve_sinh.sql`, cả Mủ tạp + Mủ nước).
- Đã chốt chưa làm (bàn giao `ban-giao-cham-cong-ca-to.md` mục 14): A2 việc của tổ phải chọn ca (`ca_lam`) + A2b mở ngày mới
  chép ngày gần nhất của Ca/Tổ kể cả người thay, A3 sơ đồ dây chuyền
  kéo-thả theo quyền, B tua chuẩn theo tháng + thẻ Chuyên cần (chỉ số phụ KPI).

## A2 Tổ theo KHUNG GIỜ / theo GIỜ GIAO VIỆC + A2b chép bố trí (2026-11-26, chờ chạy migration 20261219 + test tay)
Bản đầu (20261218, chip Ca A/B + "Cả ngày") đã BỎ — hiểu sai: Ca A/B/C là ĐỘI (Ca A Shok Khoeun, Ca B Binh Ban), không phải
khung giờ; và 20261218 lỗi `record "v_sec" has no field "ca"` ở MỌI lần lưu (`attendance_lock_section_for_edit` không trả `ca`).
Người dùng chốt:
- Ca sản xuất: giờ bắt đầu / kết thúc theo kiện quét thật (không đổi).
- Tổ theo KHUNG GIỜ (`attendance_units.khung_mac_dinh`, chỉ seed, KHÔNG có giao diện cài đặt): TN_MT + XE_CK = `auto` (ngày/đêm),
  XLNT = `24h`. Giờ khung chung cho phiếu tổ (`attendance_sheet_sections.khung_gio`), mặc định ngày 05:00–17:00 / đêm 17:00–05:00
  / 24h 05:00–05:00, sửa được; khung mặc định khi giao việc theo giờ hiện tại (5h–17h ⇒ ngày). Mỗi người chọn khung (ngày và/hoặc
  đêm), việc RIÊNG từng khung (`attendance_sheet_lines.viec_theo_khung`, `cong_viec_ids` = hợp). Ca đêm thuộc phiếu ngày bắt đầu.
- Tổ khác (Cơ điện – Bảo trì – Xe nâng…): không chọn gì. `attendance_sheet_lines.giao_luc` = lần đầu được giao việc (server giữ
  theo id dòng / người khi lưu lại). TKSX xếp vào Ca A / Ca B bằng `assignToProductionCa` (khung kiện quét đầu → cuối từng ca;
  chồng ⇒ ca bắt đầu muộn nhất; trước mọi ca ⇒ ca bắt đầu kế tiếp; sau ⇒ ca kết thúc gần nhất). Không có kiện ⇒ in phẳng như cũ.
- TKSX: khối tổ có nhóm con (`F01Block.groups`): "Khung ngày (05:00–17:00)" / "Khung đêm (…)" / "24h (…)" hoặc "Ca A (Ca trưởng)".
  Chi tiết phiếu: cột "Khung giờ" (tổ theo khung) / "Giao lúc" (tổ khác).
- Nhãn QR: `attendance_qr_points.unit_codes` (Cài đặt → Điểm QR, chip chọn nhiều) giới hạn Ca/Tổ khi quét; QR có dây chuyền mặc định
  ⇒ khoá dây chuyền. `attendance_resolve_qr` trả thêm `unit_codes`.
- Tự lưu lỗi không còn chặn đổi Ca/Tổ / dây chuyền / ngày (hỏi xác nhận).
- Migration `20261219_attendance_unit_time_frames.sql` (chạy tay; mọi `CREATE OR REPLACE attendance_save_section / submit_section`
  về sau chép từ file này). `ca_lam` của 20261218 để lại (LEGACY, không đọc).
- A2b `suggestFromPrevious(prevLines, staffById, ngay, activeJobIds)`: phiếu Ca/Tổ mới chưa có dòng ⇒ chép phiếu cùng Ca/Tổ +
  dây chuyền gần nhất: có mặt có việc (kể cả người ngoài danh sách ⇒ thẻ "Khác") + vắng CÓ người thay (cả "(tạm)"), việc + việc
  theo khung + xe. KHÔNG chép xếp loại, phép, lý do, `giao_luc` (tính lúc lưu ⇒ các dòng gợi ý lưu cùng lúc mang cùng 1 giờ giao).

### Sửa sau test A2 (2026-11-26, chờ chạy migration 20261220 + test tay)
- BỎ khối "Khung giờ" trên màn điểm danh và thẻ Ngày/Đêm khi phân việc. Tổ ghi giờ làm (`khung_mac_dinh`: TN_MT `auto`, XLNT `24h`,
  XE_CK `ngay`) ⇒ sau khi chọn việc, tấm phân việc hiện "Giờ làm" từ–đến của NGƯỜI ĐÓ, tự điền: auto ⇒ theo giờ điểm danh (5h–17h ⇒
  05:00–17:00, còn lại 17:00–05:00); XLNT 05:00–05:00; cơ khí 05:00–17:00; sửa được. Lưu `attendance_sheet_lines.gio_bd/gio_kt`.
  Thuần: `defaultWorkHours`, `workHoursLabel`, `linesMissingHours`. Gửi phiếu thiếu giờ ⇒ "Chưa có giờ làm cho: …".
- TKSX khối tổ ghi giờ: nhóm "Giờ làm 05:00 – 17:00" / "Giờ làm 17:00 – 05:00" (sắp theo giờ). Chi tiết phiếu cột "Giờ làm".
- Migration `20261220_attendance_line_work_hours.sql` (chạy tay sau 20261219; mọi CREATE OR REPLACE save/submit về sau chép từ
  file này). `viec_theo_khung`, `attendance_sheet_sections.khung_gio` = LEGACY.
- **Phải điểm danh Ca trước khi quét thành phẩm** (người dùng chốt; không ngoại lệ, kể cả admin; mất mạng thì không chặn):
  `saveDraftKien` từ chối nếu phiếu Ca sản xuất (ngày + ca + dây chuyền của kiện) chưa có dòng người nào
  (`product/confirm/shift-attendance.ts` `shiftAttendanceStatus`; chỉ áp mã ca là đơn vị loại `ca`). Hub màn quét: banner đỏ +
  khoá nút Quét QR + nút "Điểm danh ngay" (`loadShiftAttendanceStatus`, kiểm lại mỗi 60 giây). Mục lưu lúc mất mạng có
  `savedOffline` ⇒ đồng bộ sau không bị chặn.
- Lỗi "Pak Sorphoun không hiện": dữ liệu thật chỉ có dòng Tổ trưởng không việc ở phiếu Đội xe cơ khí đã duyệt (việc chưa từng
  được lưu do lỗi v_sec của 20261218) ⇒ admin "Mở lại để sửa" rồi giao việc lại.

### Sửa sau test A2 lần 2 (2026-11-27, không migration, chờ test tay)
- PDF TKSX tải về 0 byte: `DocViewer` đưa thẳng bytes cho pdf.js ⇒ ArrayBuffer bị chuyển sang worker, `F01Result.bytes` rỗng ⇒
  nút Tải PDF ra file trống. Sửa chung ở `doc-viewer-impl.tsx` (`bytes.slice()`); `downloadF01` dựng lại nếu bytes rỗng.
- Không thêm nút "Lưu tạm" (người dùng chốt: tự lưu 2 giây là đủ).
- "Gửi tất cả" mở bằng QR có `unit_codes` ⇒ khối vàng liệt kê Ca/Tổ của QR (đang dùng, đúng dây chuyền) chưa điểm danh; CHỈ cảnh
  báo, vẫn gửi được phiếu đã có.
- Người thay: người CÙNG Ca/Tổ đang có mặt thay được người vắng của chính ca (1 người nhiều vị trí); 1 người thay được nhiều người.
  Chỉ loại chính người vắng + người đang vắng trong phiếu. Danh sách: người cùng ca đứng đầu, nhãn "Cùng ca · việc đang làm".
  A2b chép cả trường hợp người thay có dòng riêng.

## A3 Sơ đồ dây chuyền Mủ tạp (2026-11-27, chờ chạy migration 20261221 + test tay)
Người dùng chốt: điện thoại = chạm ô → tấm chọn người (thẻ người vẫn mở tấm chọn việc); chạm tên trong ô = chọn, chạm ô khác =
chuyển (bỏ việc ô cũ, nhận việc ô mới, giữ việc khác); máy tính kéo-thả thêm (thẻ người / tên trong ô). Người có mark / mark_all /
admin ghi thẳng phiếu Ca/Tổ khác (mở + đọc lại dòng mới nhất ngay trước khi lưu; phiếu đã gửi/duyệt ⇒ khoá); chỉ shift_check ⇒
chỉ ô của Ca/Tổ đang mở. Ô "Sửa chữa cơ khí" = việc "Sửa chữa xe, cơ khí" (XE_CK).
- Migration `20261221_attendance_job_diagram.sql` (**chạy tay TRƯỚC deploy**; không đổi RPC): `attendance_job_types.so_do_vi_tri`
  (19 khoá, CHECK + UNIQUE (factory, ô) khi đang dùng), seed theo tên. Cài đặt → Chấm công → Công việc có ô "Vị trí trên sơ đồ".
- Thuần `src/lib/attendance/diagram.ts` (`STATION_KEYS`, `buildDiagram`, `toLineVisible`, `addJobForWorker`, `moveJobOnLine`,
  `removeJobFromLine`, `lineOfWorkerJob`); UI `shift/_components/line-diagram.tsx`, `station-picker.tsx`, `diagram-icons.tsx`
  (19 SVG chép từ bản mẫu HTML); thẻ người: huy hiệu = icon ô của việc đầu tiên có ô.
- Sơ đồ đọc MỌI phiếu Ca/Tổ của phiếu ngày (RLS SELECT đủ cho shift_check), phiếu đang mở dùng dòng đang sửa. Chip Ca A/B/C:
  dải Ca = phiếu ca đó; tổ ghi giờ hiện người có giờ làm giao khung kiện quét của ca (24h luôn hiện); tổ khác theo
  `assignToProductionCa(giao_luc)`; ca chưa có kiện quét ⇒ hiện mọi người của tổ + chú thích.
- Khung kiện quét: server action `shift/diagram-actions.ts` `loadProductionWindows` (service role + `assertProductAccess`), cùng
  cách tính `prodWindows` của TKSX (F01 KHÔNG đổi, chưa dùng chung hàm). Tải lại sơ đồ + khung mỗi 60 giây.
- Việc có ô nhưng sai phiếu / việc không có ô ⇒ khung "Việc khác". Mủ nước ⇒ "Chưa có sơ đồ".
- Rủi ro chấp nhận: ghi phiếu tổ khác đúng cùng giây với trực ca tổ đó ⇒ bên lưu sau đè (máy kia thấy sau khi tải lại).
- Sau test 2026-11-27 (migration 20261221 ĐÃ CHẠY localhost, test PASS): gỡ người khỏi ô = dấu X trên tên (mọi thiết bị) hoặc
  kéo tên thả ra khoảng trống của khung sơ đồ (máy tính, khung viền đỏ "Thả ra đây để gỡ khỏi ô") — chỉ bỏ việc của ô đó,
  việc khác giữ; dòng hết việc thì xoá dòng (người giữ vị trí vẫn có mặt). Ô tự chặn lan sự kiện kéo.

## A4 Tổ phân ca + phiếu Tổ không khoá cứng + icon thẻ người (2026-11-27, chờ chạy migration 20261222 + test tay)
Người dùng chốt (sau test A3 production): trực ca B gửi phiếu Tổ cơ điện ⇒ trực ca A không phân công tiếp được.
- CHỈ đơn vị `attendance_units.phan_ca = true` (seed CD — Tổ cơ điện – bảo trì – xe nâng) có trường Ca cho từng dòng
  (`attendance_sheet_lines.ca_phan_cong` = mã Ca A/B/C hoặc `CA_NGAY` = cả ngày 24h). 1 người làm 2 ca = 2 dòng, việc riêng từng
  ca (unique đổi thành `(section, staff, coalesce(ca_phan_cong,''))`). Cả ngày không đi chung ca khác. Tổ khác giữ giờ làm / giao_luc.
- Phiếu TỔ (mọi tổ) đã gửi VẪN sửa được; `attendance_sheet_lines.gui_luc` = dòng đã gửi ⇒ khoá việc / ca / xe với mọi người trừ
  admin (server: bỏ dòng ⇒ chèn lại, đổi ⇒ báo lỗi). Vẫn ghi vắng / người thay / xếp loại. Phiếu đang "Trả về" ⇒ không khoá.
  Sửa phiếu `da_gui` ⇒ về `dang_lam`, gửi lại ⇒ văn phòng duyệt 1 lần. `da_duyet` khoá hẳn. Phiếu Ca sản xuất không đổi.
- Ai sửa phiếu tổ: người chấm công / người lập / người được phân công tổ đó (mọi dòng chưa khoá); trực ca chỉ có phân công Ca A/B/C
  ⇒ mở được tổ phân ca nhưng chỉ thêm / sửa dòng của Ca mình (server kiểm `attendance_my_ca_codes`).
- Tổ trưởng phân trước 1 ngày: phiếu tổ mở được NGÀY MAI (ô ngày cho chọn khi đơn vị là tổ; chuyển sang Ca ⇒ ngày về hôm nay).
- Ca mặc định khi giao ở tổ phân ca = Ca người đăng nhập đang trực (phân công Ca → `ca_mac_dinh` trong hồ sơ); trực ca tự nhận việc
  "Trực ca" theo ca đó. Tổ phân ca không gợi ý từ phiếu trước.
- Admin "Thu hồi" (`attendance_recall_section`, lý do bắt buộc): xoá `gui_luc` mọi dòng, phiếu về `tra_ve`, chuông cho người lập —
  nút ở màn điểm danh và chi tiết phiếu.
- Tấm chọn việc (tổ phân ca): 1 hàng [Ca A · B · C · Cả ngày] [Xếp loại A · B]; ca đã gửi có ổ khoá. Thẻ người: nhãn "Ca A + Ca B"
  (sky, 2 dòng), ổ khoá khi có dòng đã gửi. Sơ đồ: ô tổ phân ca lọc theo `ca_phan_cong` (= chip hoặc Cả ngày); kéo vào ô ⇒ dòng
  mang ca của chip. TKSX: khối tổ phân ca nhóm "Ca A (Ca trưởng)" / "Ca B (…)" / "Cả ngày (24h)"; dòng cũ không ca ⇒ giao_luc.
  Chi tiết phiếu: cột "Ca".
- Icon người (`gender-icon.tsx`, cả thẻ / tấm chọn / bước gửi): người đội mũ bảo hộ phong cách icon sơ đồ, áo theo giới tính.
- Mọi `CREATE OR REPLACE attendance_lock_section_for_edit / save_section / submit_section / open_section` về sau chép từ 20261222.
- Sửa sau test bước 1 (2026-11-27): (1) Supabase bật safeupdate ⇒ RPC không được `DELETE` không WHERE — bảng tạm của
  `attendance_save_section` tạo lại bằng `drop table if exists` + `create temp table … as select` (chạy lại cả file 20261222).
  (2) Tấm chọn việc: Ca CHỌN NHIỀU (trái) ↔ Xếp loại (phải); tick việc áp cho mọi ca đang chọn (việc chỉ có ở 1 số ca = viền đứt);
  chọn thêm ca mới ⇒ chép việc của ca chính; Cả ngày ↔ Ca A/B/C loại trừ nhau (chuyển việc chưa gửi sang ca vừa chọn).
  (3) Dòng cũ chưa có ca: tấm chọn việc gộp vào ca đang chọn; mở phiếu tổ phân ca tự gộp dòng cũ trùng người có dòng đã có ca
  (`mergeLegacyCaLines`) rồi tự lưu. Dòng cũ đã gửi (khoá, trước A4) không chặn gửi lại; phiếu "Trả về" thì phải chọn ca.

### A4b "Giữ chỗ" theo người giao (2026-11-27, chờ chạy migration 20261223 + test tay)
Sau test A4 bước 1 (Danh Ngàn / Somren / Uk Sarath). Migration `20261223_attendance_line_owner.sql` (chạy SAU 20261222, TRƯỚC
deploy; mọi CREATE OR REPLACE save / submit / recall về sau chép từ file này; lock / open vẫn ở 20261222):
- `attendance_sheet_lines.lap_boi` (người giao, backfill = người lập phiếu), `gui_boi`, `chot_ca`. Unique
  `(section, staff, ca_phan_cong, lap_boi)`; save chặn trùng: phiếu Ca 1 dòng / người, tổ phân ca (người, ca), tổ khác (người, người giao).
- Quyền sửa 1 dòng phiếu tổ = SQL `attendance_line_editable` ↔ client `canEditLine` (`shift.ts`), PHẢI khớp nhau:
  chưa gửi / phiếu "Trả về" ⇒ người giao hoặc (tổ phân ca) trực ca đúng ca; đã gửi ⇒ chỉ tổ phân ca, đúng ca, `chot_ca = false`;
  admin mọi dòng. Sửa được là sửa hết (việc, xe, xếp loại, vắng, người thay). Người chấm công tất cả cũng bị giữ chỗ.
- Người khác giao ⇒ tấm chọn việc hiện khối "Phân công khác" (chỉ xem, "X giao", Đã gửi / Chưa gửi); việc chọn bên dưới = phân
  công RIÊNG của mình; tổ ghi giờ chặn trùng giờ (`workHoursOverlap`). Sơ đồ: giao vào ô tổ không phân ca ⇒ dòng của mình.
- Save: dòng không sửa được ⇒ giữ bản DB (bỏ qua client, không báo lỗi); sửa dòng đã gửi ⇒ dòng về chưa gửi.
- Submit (phiếu tổ): gửi dòng mình sửa được (`chot_ca` = đúng ca của mình); phiếu "Đã gửi" + chuông văn phòng chỉ khi mọi dòng có
  nội dung đã gửi, ngược lại trả `mot_phan:N` (thông báo "còn N phân công của người khác"). Admin thu hồi báo mọi người giao.
- Nút đáy: "Gửi tất cả" và "Gửi chấm công · {Ca của mình | tên Ca/Tổ}" rộng bằng nhau. Hàng Ca / Xếp loại giãn đầy hàng.
- Chi tiết phiếu tổ: cột "Người giao".

## B Tua chuẩn theo tháng + Chuyên cần / Mâu thuẫn (2026-11-27, chờ chạy migration 20261224 + test tay)
Người dùng chốt (bàn giao mục 14). Công thức + cấu hình: rule 27 mục "B".
- Lịch công: thẻ "Ô mâu thuẫn" tách 2: **Chuyên cần** (ô viền xanh lá) = Nghỉ tua có thao tác thuộc nguồn của nhóm chính;
  **Mâu thuẫn** (viền cam) = Nghỉ có phép / không phép có thao tác. Nghỉ tua + thao tác ngoài nhóm chính ⇒ chỉ ghi ở tooltip.
  Hàm thuần `classifyActivityDay(r, nguồnNhómChính)` (`src/lib/attendance/calendar.ts`) — phải khớp SQL `ngay_chuyen_can`.
  `isAttendanceConflict` cũ giữ lại nhưng Lịch công không dùng.
- Nguồn thao tác của nhóm: Cài đặt → Nhân sự → sửa nhóm → "Nguồn thao tác tính chuyên cần" (`personnel_groups.nguon_hoat_dong`,
  khoá `ACTIVITY_LABEL`). Chưa chạy migration ⇒ ô ẩn, Lịch công không đếm chuyên cần.
- Kiểm: `node --env-file=.env.local scripts/compare-kpi-attendance-factor.mjs --months=2026-11,2026-12` tự kiểm tua + ngày
  chuyên cần JS ↔ SQL (cột Tua, NCC).

## Sửa sau test B (2026-11-28, test localhost PASS, đã push main — production chạy 20261224 → 20261225)
Migration `20261225_attendance_review_lock_kpi_unlock.sql` (**chạy tay SAU 20261224, TRƯỚC deploy**; mọi CREATE OR REPLACE
`attendance_submit_section` / `attendance_line_editable` / `attendance_can_review` về sau chép từ file này).
- **Duyệt / trả về chỉ admin | `attendance.approve`** (bỏ mark_all): `attendance_can_review`, chuông "chờ duyệt" lúc gửi, nút
  Duyệt ở chi tiết phiếu, mục chuông `getAttendanceTasks`. Mark_all vẫn xem + chấm + điểm danh.
- **Dòng phiếu Tổ ĐÃ GỬI khoá hẳn trừ admin** (kể cả dòng ca của mình chưa chốt): `attendance_line_editable` ↔ `canEditLine`.
  Sửa ⇒ văn phòng Trả về / admin Thu hồi. Vẫn thêm phân công mới chưa gửi. Phiếu Ca đã gửi: như cũ (chỉ xem).
- **Phiếu TỔ: chỉ thấy phần của mình** (người không phải admin): `splitVisibleLines` / `isLineMine` (shift.ts) — dòng mình giao +
  (tổ phân ca) dòng giao cho ca mình (phân công Ca → Ca mặc định hồ sơ). Dòng người khác chấm cho ca khác ẩn (`hiddenLines`), payload
  lưu chỉ gồm dòng hiện — server giữ nguyên dòng không sửa được. Sơ đồ vẫn vẽ cả dòng ẩn.
- **Trùng ca / giờ báo đỏ tức thì** (`lineConflicts`): tấm chọn việc so cả dòng ẩn, khoá "Xong"; kéo-thả trên sơ đồ cũng chặn.
- **Gợi ý (A2b) theo người chấm**: chạy khi PHẦN CỦA TÔI trống (ca khác đã chấm trước vẫn gợi ý), chỉ chép dòng `isLineMine` của
  lần gần nhất, kể cả người thay, mỗi (người, ca) 1 dòng; bật cho cả tổ phân ca; dòng trùng phần người khác hôm nay ⇒ bỏ + báo.
- Người thay: "Dùng tên … (tạm)" lên đầu, danh sách cuộn riêng ngay dưới ô tìm.
- Lịch công: thẻ chỉ nhãn + số (giải thích ở `StatCard.hint` — tooltip), chú thích gom vào nút "Chú thích" (mặc định ẩn), thanh
  "Đã chọn N ô" chỉ hiện khi có ô chọn.

## C6 Bảng công tháng + Thi đua năm (2026-11-28, migration 20261226 ĐÃ CHẠY localhost, test PASS mục 1,2,4–7)
Người dùng chốt: khoá CẢ NHÀ MÁY 1 lần / tháng; quyền mới `attendance.close_month` (seed admin, nhãn "chốt / khoá bảng công
tháng") để chốt; MỞ LẠI chỉ admin + lý do + nhật ký; thi đua năm CHỈ công nhân. Kế hoạch: `.claude/plans/cham-cong-c6-bang-cong-2026-11-28.md`.
- Migration `20261226_attendance_c6_month_close.sql` (**chạy tay SAU 20261225, TRƯỚC deploy**): `attendance_month_closes`
  (1 dòng `da_chot` / tháng, mở lại = `da_mo`, chốt lại = dòng mới, `tong_hop` lúc chốt), `attendance_month_close_logs`
  (insert-only), hàm `attendance_month_locked(factory, ngay)`. `attendance_can_view_all` thêm close_month.
- Khoá ở DB bằng trigger: `attendance_records` (mọi ghi), `attendance_daily_sheets` (tạo / xoá), `attendance_sheet_sections` +
  `attendance_sheet_lines` (mọi ghi) ⇒ chấm tay, xoá chấm, mở / lưu / gửi / duyệt / trả về / mở lại / thu hồi / bỏ / xoá phiếu ca
  của tháng đã chốt đều báo `ATT_MONTH_LOCKED: …` (UI bỏ tiền tố bằng `friendlyLockError`). Đồng bộ có mặt tự động lọc bỏ ngày
  đã chốt + cờ `attendance.lock_silent` (trigger bỏ qua lặng). Mọi `CREATE OR REPLACE attendance_sync_auto_internal` chép từ 20261226.
- RPC `attendance_month_close` (close_month | admin): tháng đã hết; chặn khi còn phiếu ca CÓ NGƯỜI chưa duyệt (trả mã phiếu);
  đồng bộ tự động + xét lại sổ phép rồi khoá. `attendance_month_reopen` chỉ admin, lý do bắt buộc.
- Tab "Bảng công" (`?tab=payroll`, `_components/monthly-timesheet.tsx`; approve | mark_all | close_month | admin): mặc định tháng
  trước; trạng thái chốt + Chốt / Mở lại / Nhật ký / Xuất Excel; khối "Kiểm tra trước khi chốt" (phiếu chưa duyệt — link, chưa ghi
  nhận, mâu thuẫn); bảng 1 dòng / người (Có mặt A/B, Tua, Có phép + phép thưởng, Không phép, Chưa ghi nhận, Công chuẩn NV, ghi chú
  vào làm / nghỉ việc), dòng xổ = số ngày theo công việc (dòng phiếu ĐÃ DUYỆT, người thay nhận việc của dòng vắng) + lưới ngày.
  "A" = có mặt không xếp B (có mặt tự động không có xếp loại ⇒ tính A). Excel 3 sheet: Tổng hợp / Lưới ngày (+, B, T, P, P*, K) /
  Công việc (`src/lib/attendance/timesheet-excel.ts`, exceljs nạp động). Hàm thuần `src/lib/attendance/timesheet.ts`.
- Tab "Thi đua năm" (`?tab=yearly`, `_components/yearly-ranking.tsx`): công nhân, sắp không phép ↑ → có phép ↑ → %A ↓ (đồng hạng),
  "Tạm tính" khi chưa chốt đủ tháng, Excel 1 sheet. Chốt loại A/B cuối năm = ngoài phạm vi.
- Lịch công / chi tiết phiếu: tháng đã chốt hiện dải "đã chốt công — chỉ xem"; chi tiết phiếu ẩn Duyệt / Trả về / Thu hồi /
  Mở lại / Xoá. Màn điểm danh hiện câu báo khoá tháng dễ đọc.

## C8 Bổ sung (2026-11-28, test PASS B1–B3 — kế hoạch `.claude/plans/cham-cong-c8-bo-sung-2026-11-28.md`)
Migration `20261227_c8_device_activity_difficulty.sql` (**chạy tay SAU 20261226**, idempotent — mỗi bước B1/B2/B3 bổ sung vào
cùng file, chạy lại cả file). Quyền mới `attendance.audit` (seed admin) — tab "Phân tích thao tác" (`?tab=activity`).
Mọi chỉ số CHỈ CẢNH BÁO, không tự trừ điểm.
- **B1 Nhật ký thiết bị** (test PASS 2026-11-28): `app_device_sessions` 1 dòng / tài khoản / máy / ngày (giờ nhà máy): giờ đầu, giờ cuối,
  số lần, IP (`x-forwarded-for` đầu), user-agent. Ghi CHỈ qua `POST /api/device-log` (service role → RPC
  `app_device_log_upsert`); mã máy = UUID `localStorage erp_device_id` (`src/lib/device-log-client.ts`), gọi từ
  `dashboard/layout.tsx` khi có tài khoản + khi quay lại tab, tối đa 15 phút / lần. Không GPS. RLS SELECT: chính mình | audit.
  Công khai: menu người dùng "Thiết bị của tôi" (`_components/my-devices-modal.tsx`, 30 ngày) + dòng thông báo trang đăng nhập.
  Máy dùng chung `app_shared_devices` (RPC `app_shared_device_save / _delete`, audit). Báo cáo `app_device_audit` (kèm tên người).
  Nghi vấn (`src/lib/attendance/device-audit.ts`): (a) 1 máy không dùng chung ≥ 2 tài khoản / ngày; (b) 1 tài khoản 2 máy giờ chồng
  nhau (tín hiệu yếu); (c) thao tác vào ngày chấm Nghỉ có / không phép. UI `_components/device-audit-view.tsx`.
- **B2 Phân tích thao tác** (test PASS 2026-11-28): RPC `attendance_activity_analysis(factory, from, to)` (audit, ≤ 62 ngày) đếm TỪNG
  thao tác (cùng nguồn C3 — thêm nguồn ở C3 phải thêm ở đây), gom (người, ngày thao tác, nguồn) + số chứng từ có ngày nghiệp vụ,
  trễ ≥ 1 / ≥ 3, tổng ngày trễ. Ngày nghiệp vụ: điều xe `ngay` (text ISO / dd/mm/yyyy), sản lượng `ngay`, thành phẩm `ngay_nhap`,
  KN `ngay_kn`, đo nhanh / bảo trì / đồng hồ `ngay`, kho `document_date`, chấm D `ngay`. Thuần `src/lib/attendance/activity-analysis.ts`
  (ngưỡng: ≥ 40% thao tác trong 5 ngày cuối tháng khi tháng đã hết & ≥ 10 thao tác; ≥ 10% chứng từ trễ ≥ 3 ngày & ≥ 5 chứng từ).
  UI thẻ con "Thao tác" (`activity-ops-view.tsx`, mặc định tháng trước + Nhân viên; dòng xổ = biểu đồ theo ngày + bảng nguồn).
- **B3 Độ khó việc KPI** (test PASS 2026-11-28): xem rule 27 mục "Độ khó việc".

## Quét TP ↔ Điểm danh — sửa 2026-11-29 (GĐ1 kế hoạch khắc phục, chờ test tay, không migration)
- Hub màn quét (`product/confirm/page.tsx`) kiểm "đã điểm danh" theo NGÀY + CA đang chọn ở Hub (`historyNgay`/`historyCa`),
  không còn theo ngày/ca của form quét; đổi ngày ⇒ ẩn cảnh báo ngay (khoá `attCheckedKey`), bỏ kết quả lượt cũ; kiểm lại khi
  quay lại trang (focus / visibilitychange) và mỗi 60 giây.
- "Đã điểm danh" (`shift-attendance.ts`) = phiếu Ca có ≥ 1 dòng ĐÃ LƯU, HOẶC phiếu Tổ phân ca (vd Tổ cơ điện) có dòng
  `ca_phan_cong` = ca đó / `CA_NGAY`. KHÔNG cần Gửi.
- "Điểm danh ngay" → `/dashboard/attendance/shift?ngay=&ca=&from=product`: màn điểm danh mở Ca/Tổ của CHÍNH người quét
  (`ca_mac_dinh` hồ sơ → phân công → ca ở Hub), ngày theo Hub; chọn sẵn bố trí lần trước + chính người quét với việc mặc
  định trong hồ sơ (`cong_viec_mac_dinh_id`, nếu thuộc Ca/Tổ). Khối "Mở từ màn quét": "Quay lại quét" + "Xác nhận nhân sự &
  quay lại quét" (lưu ngay rồi về màn quét).
- Header phiếu 1 hàng: trạng thái + mã phiếu (co lại) | nút "Bỏ qua phiếu này" (mobile chỉ "Bỏ qua") — thay nút "Bỏ phiếu ca
  này" cũ ở dưới.

## Quyền mark_all = TOÀN ĐƠN VỊ (GĐ2, 2026-11-30, chờ chạy migration 20261228 + test tay)
Người dùng chốt: "chấm công & điểm danh toàn đơn vị (nhân sự thuộc nhà máy / phòng ban của mình)".
- Migration `20261228_attendance_mark_all_unit_scope.sql` (**chạy tay TRƯỚC deploy**): `attendance_can_view_all` = admin |
  approve | close_month (bỏ mark_all); `attendance_can_view_staff` / `attendance_can_mark_staff`: mark | mark_all chỉ nhân sự
  `department_id = attendance_my_department_id()`, admin toàn nhà máy. Mọi `CREATE OR REPLACE` 3 hàm này về sau chép từ 20261228.
- Client khớp SQL qua `src/lib/attendance/scope.ts` (`attendanceViewsAllFactory`, `attendanceCanSeeUnitReports`,
  `attendanceScopeDepartment`): Lịch công (chấm toàn nhà máy chỉ admin), Bảng công + Thi đua năm (mark_all ⇒ khoá phòng ban
  của mình; chưa có phòng ban ⇒ không thấy ai), Sổ phép (RLS tự lọc: view ⇒ chỉ mình).
- KHÔNG đổi quyền mở / sửa phiếu điểm danh Ca/Tổ (`attendance_can_edit_any_section`) — Ca/Tổ đều thuộc nhà máy chế biến.
- Người có mark_all mà hồ sơ chưa có phòng ban ⇒ không chấm được ai (câu SQL kiểm cuối file migration).

## GĐ3 khắc phục — TKSX người thay / tên tạm + xe bắt buộc (2026-11-30, chờ chạy migration 20261229 + test tay)
- TKSX (`f01-sheet.ts`): người thay là nhân sự ⇒ in nghiêng; tên thay gõ tay ⇒ nghiêng + GẠCH DƯỚI, bỏ chữ "(tạm)"
  (`F01Person.tam`, `sheet-report-actions.ts` `personOf` lấy `thay_the_ten` gốc). `linePerson` không đổi (C2b chi tiết lô vẫn
  hiện "(tạm)"). Bản cứng đã lưu bất biến.
- Việc có `attendance_job_types.loai_xe` (Vận hành xe xúc, Xe xúc tiếp liệu → "Xúc sản xuất"; Lái xe nâng → "Nâng sản xuất")
  BẮT BUỘC chọn xe khi dòng có người làm (có mặt, hoặc vắng có người thay). Hàm thuần `shift.ts`: `jobVehicleTypes`,
  `lineNeedsVehicle`, `linesMissingVehicle`, `vehicleJobNames`, `pickDriverVehicle` (xe người đó lái — tài xế CHÍNH trước,
  PHỤ sau — đang dùng, ĐÚNG loại xe của việc; không có ⇒ trống, không lấy xe khác loại). `vehicleByStaff` = `Map<staff, xe[]>`;
  `LineEditOptions.vehicleOf(staffId, jobIds)`.
- Tấm chọn việc: ô Xe không còn "Không xe", viền đỏ khi trống, nút Xong khoá + câu "Chọn xe cho việc …". Sơ đồ: giao việc cần
  xe mà thiếu xe ⇒ phiếu đang mở tự mở tấm chọn việc của người đó; Ca/Tổ khác ⇒ báo "mở … để chọn xe". Bước gửi + "Gửi tất cả"
  chặn ("Chưa chọn xe cho: …"). Tự lưu nháp KHÔNG chặn.
- Migration `20261229_attendance_submit_require_vehicle.sql` (**chạy tay TRƯỚC deploy**): `attendance_submit_section` chép
  20261225 + khối kiểm xe (khớp `lineNeedsVehicle`). Mọi `CREATE OR REPLACE attendance_submit_section` về sau chép từ file này.
  Cùng file: trigger INSERT `export_orders` bắt buộc người trực xuất hàng (rule 08).

## Công chuẩn Lịch công / Bảng công theo tua tháng (GĐ7, 2026-11-30, chờ chạy migration 20261234 + test tay)
Cột "Chuẩn" (Lịch công) và "Công chuẩn" (Bảng công + Excel) = `greatest(1, ngày lịch − tua)` THEO TỪNG NGƯỜI, tua lấy từ RPC
`attendance_tua_for_month(factory, năm, tháng)` (migration `20261234_attendance_tua_for_month.sql`, chạy tay TRƯỚC deploy; quyền
attendance.*; 1 dòng group_id NULL + 1 dòng / nhóm, thứ tự y hệt KPI 20261224: tháng nhóm → tháng chung → trọng số nhóm → trọng
số chung → 6). Client: `buildTuaMap` / `tuaFor` / `standardDaysFor` (`src/lib/attendance/calendar.ts`), nhóm = nhóm chính
(`personnel_group_members.is_primary`). RPC lỗi / chưa chạy ⇒ 6 như cũ. Mọi `CREATE OR REPLACE kpi_attendance_summary_internal`
đổi thứ tự tra tua ⇒ sửa cả RPC này.

## Đợt 2 GĐ1 — "Để sau" / "Báo nghỉ" + điểm QR điểm danh + làm rõ "chưa duyệt đủ" (2026-12-02, chờ chạy migration 20261235 + test tay)
Nguồn: `cung_cap_dl/sua_bug_2.md` Phần 3. Migration `20261235_attendance_section_off_status.sql` (**chạy tay TRƯỚC deploy** — `SECTION_SELECT`
đọc cột `nghi_*`, `qr_point_id`). Mọi `CREATE OR REPLACE` recompute_sheet / discard_section / review_sections / lock_section_for_edit về sau
chép từ file này (save ← 20261223, submit ← 20261229, open ← 20261222 không đổi).
- **Để sau** (`attendance_discard_section`): chỉ xoá nháp, không khoá. Không phải admin: chỉ phiếu đang lập / trả về không có dòng đã gửi;
  phiếu Tổ có phân công người khác giao ⇒ chỉ xoá dòng của mình (`mode: own_lines`). Admin bỏ được phiếu đã gửi / đã duyệt (lý do bắt buộc,
  ngày công tính lại qua `attendance_recompute_staff_days_internal`). Luôn ghi `attendance_section_logs` (`bo_phieu_ca` / `bo_phan_cua_toi`).
- **Báo nghỉ** (`attendance_mark_section_off`): `trang_thai = 'nghi'` + `nghi_ly_do/boi/luc`, lý do bắt buộc, xoá dòng, KHÔNG xoá phiếu.
  Ca sản xuất có kiện TP (ngày + ca + `lots.day_chuyen` hoặc NULL) ⇒ chặn. Đã gửi / đã duyệt ⇒ chỉ admin. Phiếu `nghi`: lock_section_for_edit
  chặn lưu / gửi; open trả nguyên phiếu. Văn phòng CHỈ "Duyệt xác nhận nghỉ" (review 'duyet' ghi `duyet_luc`, 'tra_ve' bị từ chối).
  Mở lại CHỈ admin (`attendance_reopen_off_section`, lý do). Chuông "Báo nghỉ chờ duyệt xác nhận".
- **Chặn 2 chiều với Thành phẩm**: Ca đã báo nghỉ ⇒ `shiftAttendanceStatus.offDayChuyens` ⇒ `saveDraftKien` từ chối (kể cả mục offline, kể
  cả Tổ phân ca có dòng `CA_NGAY`); Hub hiện "đã báo nghỉ".
- **Đủ duyệt** (`approvalOf`, `sheet-report-actions.ts`): phần duyệt = `da_duyet` hoặc `nghi` có `duyet_luc` (`isSectionApproved`); phần
  trống = đang lập / trả về, 0 dòng (`isEmptyOpenSection`). Kiện quét sau duyệt: so TỪNG ca với `duyet_luc` của chính phần chịu trách nhiệm
  (Ca; Ca không có phiếu ⇒ phiếu Tổ phân ca có dòng ca đó), lọc dây chuyền phiếu; lỗi truy vấn ⇒ ném lỗi. `reasonCode` + `unapprovedDetails`
  ⇒ TKSX in câu đỏ song ngữ đúng lý do; khối Ca/Tổ nghỉ in "NGHỈ (Không làm việc) — Lý do …" (+ "(Chờ duyệt)").
- **Điểm QR điểm danh** (màn `/dashboard/attendance/shift`): `?qr=` khoá cứng; `?section=` không hỏi; vào thẳng / `from=product` ⇒ điểm QR
  lần gần nhất (localStorage `attendance_qr_point:{uid}` → `attendance_sheet_sections.qr_point_id` của người đó), `from=product` ưu tiên
  điểm khớp (dc, ca) (`pickQrPoint`), không có ⇒ hộp chọn. "Đổi điểm QR"; admin / mark / mark_all có "Tất cả Ca/Tổ". Chưa có điểm QR ⇒
  như cũ. Dải chip tiến độ (`qrUnitProgress`) + cảnh báo thiếu (`computeMissingQrUnits`) ở CẢ "Gửi chấm công" lẫn "Gửi tất cả", phải tick
  xác nhận mới gửi. Bỏ logic gộp union QR.
- `from=product`: link mang `&dc=`; ca ưu tiên `ca` URL → Ca/Tổ mặc định hồ sơ → phân công; banner "Lưu tạm & quay lại quét" |
  "Gửi chấm công & quay lại quét".
- Thêm / xoá dòng làm phiếu đổi trống ↔ có người ⇒ trigger `trg_attendance_sheet_lines_recompute` tính lại phiếu ngày.

## Tổ dùng chung 2 dây chuyền — chống trùng giữa 2 phiếu + "Xoá hết việc" (2026-12-05, chờ test tay, không migration)
Người dùng chốt (thay đề xuất "hanh_chinh_xong" trong bàn giao): mỗi dây chuyền là 1 phiếu TKSX riêng, điểm danh ở đâu in ở
đó (VD VSTP: QR Mủ nước điểm danh Nho, Sên ⇒ TKSXMN; ca C QR Mủ tạp điểm danh Thọ, RyTa ⇒ TKSXMT). Dây chuyền chưa điểm danh
tổ ⇒ vẫn cảnh báo thiếu; không làm ⇒ Báo nghỉ. Ca sau cùng dây chuyền không bắt buộc quét lại (phiếu tổ 1 / ngày / dây chuyền).
Việc riêng từng dây chuyền: tự thêm việc cho tổ ở Cài đặt (không có trường dây chuyền cho việc của tổ).
- Tổ dùng chung = `isSharedTo` (loai `to`, `day_chuyen` NULL: TVS, CD, XLNT, XE_CK). Màn điểm danh nạp dòng CÙNG tổ ở phiếu
  ngày dây chuyền kia (`loadCrossLines`, bỏ phiếu `nghi`) ⇒ `CrossLine` (`shift.ts`, có `crossDayChuyen`, `crossMaPhieu`).
- Chặn cùng người trùng giờ (tổ ghi giờ) / trùng ca (tổ phân ca) theo `lineConflicts`: tấm chọn việc (khoá Xong, câu
  `trungDayChuyenKhac`), sơ đồ (phiếu đang mở), bước Gửi (blockText + đọc lại ngay trước khi gửi trong `confirmSubmit`),
  "Gửi tất cả" (phiếu trùng không gửi, ghi lý do). Thẻ người có nhãn vàng "Đã ĐD <dây chuyền> <giờ/ca>".
- Chỉ kiểm ở trình duyệt (server không kiểm chéo) — 2 máy lưu cùng giây có thể lọt; ghi dòng sơ đồ vào Ca/Tổ KHÁC phiếu đang
  mở không kiểm chéo (bước gửi của tổ đó sẽ chặn). So theo `staff_id` dòng (không theo người thay).
- "Xoá hết việc" (banner gợi ý) chỉ xoá dòng người đăng nhập sửa được (`canEditHere`), giữ dòng đã gửi / người khác giao;
  câu xác nhận nêu số người + số dòng giữ (`xacNhanXoaHet2`), không có gì xoá ⇒ `khongCoViecDeXoa`.

## Dấu bảo chứng F01/F02 (2026-12-06)
Bản cứng TKSX mới: dấu "✓ Phiếu đã được duyệt bởi {Tên} dd/mm/yyyy hh:mm:ss" (tick xanh) là dấu xác nhận bảo chứng — KHÔNG ký số;
có link annotation trỏ `/dashboard/attendance/sheet/<id>`. `pdf-approval-stamp.ts` nhận `label` + trả khung bao. Bản cứng cũ bất biến.
- (Sau test 2026-12-06) Dấu bảo chứng F01/F02 bản cứng mới trỏ `/xac-thuc-ban-cung/<verify_token>` (`attendance_sheet_snapshots.verify_token`,
  migration 20261247) thay trang chi tiết phiếu.
- (GĐ5, 2026-12-07) Bản cứng F01/F02 lưu xong tự đăng ký sang Thực hiện hồ sơ ISO ("Phiếu hệ thống", Đã phê duyệt) — rule 20 mục GĐ5.

## Việc giờ cố định — "Hành chính" ở tổ phân ca (2026-12-12, chờ chạy migration 20261269 + test tay)
Người dùng chốt: việc "Bảo dưỡng máy móc định kỳ" (Tổ cơ điện, 1 ngày / tuần ngưng máy) 07:30 – 17:00; người làm vẫn trực Ca
A/B/C (vd 17:00 – 05:00), KHÔNG chặn.
- Migration `20261269_attendance_job_fixed_hours.sql` (chạy tay TRƯỚC deploy): `attendance_job_types.gio_co_dinh_bd/kt` (seed việc
  "Bảo dưỡng máy móc định kỳ" 07:30–17:00); `attendance_save_section` chép 20261238 + mã ca giả `HANH_CHINH` (dòng chỉ chứa việc giờ
  cố định, giờ lấy theo việc; ai mở được phiếu tổ đều giao được). Trùng: 2 dòng HANH_CHINH cùng người, HANH_CHINH + Cả ngày.
  Mọi `CREATE OR REPLACE attendance_save_section` về sau chép từ 20261269.
- Client: `CA_HANH_CHINH`, `jobFixedHours` (shift.ts); tấm chọn việc có chip "Hành chính 07:30–17:00" (đi chung Ca A/B/C, không chung
  Cả ngày), việc giờ cố định tự vào dòng Hành chính kèm giờ; sơ đồ: dòng Hành chính hiện ở mọi chip ca, kéo việc giờ cố định vào
  ô ⇒ dòng Hành chính. TKSX nhóm "Hành chính (07:30 – 17:00)" đứng đầu khối tổ. Cài đặt → Chấm công → Công việc: ô "Giờ cố định".

## Sửa sau test Hành chính (2026-12-13, chờ chạy migration 20261270 + test tay)
- Tấm chọn việc tổ phân ca: hàng Ca chỉ Ca A · B · C · Cả ngày (bỏ chip "Hành chính" — từng đè chữ "Ca:"). Việc thường mờ tới khi chọn ca;
  việc giờ cố định (Bảo dưỡng máy móc định kỳ) luôn chọn được ⇒ tự thêm dòng HANH_CHINH + khung "Từ giờ – Đến giờ" (mặc định giờ cố
  định, SỬA ĐƯỢC); bỏ hết việc giờ cố định ⇒ bỏ dòng. Trùng: chỉ chặn chung "Cả ngày" (người dùng chốt).
- `attendance_save_section` (20261270, chép 20261269) nhận `gio_bd/gio_kt` của dòng HANH_CHINH, sai / thiếu ⇒ giờ cố định của việc.
  Mọi `CREATE OR REPLACE attendance_save_section` về sau chép từ 20261270.
- Phiếu điểm danh (tab "Phiếu điểm danh"): 2 tab Mủ tạp | Mủ nước thay ô lọc dây chuyền, thẻ số liệu theo tab.
- Tên ca theo ca trưởng (`production_shift_names`) chuyển sang Cài đặt → Hệ thống → Nhân sự; ca trưởng CHỌN từ danh sách nhân sự
  (gợi ý người có vai trò `to_truong` + `ca_mac_dinh` = Ca), vẫn lưu tên (bản chụp).
