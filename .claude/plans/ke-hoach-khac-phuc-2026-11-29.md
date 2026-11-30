# Kế hoạch khắc phục 8 báo cáo (2026-11-29)

## Context
Người dùng báo 7 lỗi / yêu cầu sau test production (Chấm công ↔ Thành phẩm, PDF mờ trên mobile, phiếu F09) và 4 nhóm bug
trong `cung_cap_dl/sua_bug.md` (đã kiểm chứng với code — 4 nhận định trong file sai, đã điều chỉnh bên dưới). Chia 7 giai
đoạn độc lập, mỗi GĐ tự kiểm `npx tsc --noEmit` + `npx eslint <file>`, test tay, rồi mới sang GĐ sau. Migration chạy tay
TRƯỚC deploy. Thứ tự đề xuất: GĐ1 → GĐ4 (PDF mờ, ảnh hưởng mọi module) → GĐ2 → GĐ3 → GĐ5 → GĐ8 (dùng lại helper PNG
của GĐ5) → GĐ6 → GĐ9 → GĐ7 → GĐ10. Bổ sung theo phản hồi: GĐ8 Điều xe bỏ ký số → phê duyệt + PNG; GĐ9 lọc "chỉ dòng của
tôi"; GĐ10 Kho nguyên liệu báo cáo kỳ theo bộ lọc (`cung_cap_dl/ngan_nl_bug.md`).

Quyết định đã chốt: (#5) `attendance.mark_all` = chấm/điểm danh TOÀN ĐƠN VỊ của người đó (cùng phòng ban/nhà máy với hồ sơ
của họ), không còn toàn nhà máy; (#7) lô Gia công / Thanh lý thêm cột riêng chỉ khi có; (Bảo trì) "Gửi ký lại" huỷ luồng
cũ, ký lại từ bước 1.

---

## GĐ1 — Quét thành phẩm ↔ Điểm danh (#1, #2, #3)

**#2 Banner đổi ngày không mất** — `src/app/dashboard/product/confirm/page.tsx:336-357, 1541-1545`: banner đang theo
`ngaySx`/`ca` của FORM QUÉT, không theo ngày/ca người dùng chọn ở Hub (`historyNgay`/`historyCa`, dòng 436-437). Sửa:
Hub hiển thị và kiểm theo `historyNgay`/`historyCa` (thêm vào deps effect + `setAttStatus(null)` ngay khi đổi để không
hiện kết quả cũ); form quét giữ check riêng theo `ngaySx`/`ca` của chính nó (server `saveDraftKien` vẫn là chốt chặn).
Thêm số thứ tự lượt tải (bỏ response muộn) như pattern `loadSeqRef`.

**#1 "Điểm danh ngay" dẫn thẳng + chọn sẵn** — nút `page.tsx:2350-2360` (hiện `<a href="/dashboard/attendance/shift">`
không tham số). Đổi thành `/dashboard/attendance/shift?ngay=<ngày>&ca=<mã ca>&dc=<dây chuyền>&from=product`.
- `attendance/shift/page.tsx:251-332`: đọc thêm `ngay`, `unit`/`ca`, `dc` (chỉ khi không có `section`; kiểm `unit` thuộc
  danh sách được phép, ngày ≤ hôm nay với Ca). Không có `unit` ⇒ chọn đơn vị của CHÍNH người đang quét: phân công
  `production_shift_assignments` → `maintenance_staff.ca_mac_dinh` (vd Tô Thành Lộc → Tổ cơ điện – bảo trì – xe nâng).
- Chọn sẵn người + việc: phiếu chưa có phần của tôi ⇒ chạy `suggestFromPrevious` (`src/lib/attendance/shift.ts:490`) như
  hiện có (gợi ý bố trí lần gần nhất = hôm qua) VÀ bảo đảm chính người đăng nhập có dòng Có mặt A với việc lần trước của
  họ (fallback `cong_viec_mac_dinh_id`, rồi việc "Trực ca" qua `findTrucCaJob`). Chỉ điền sẵn, lưu ở lần sửa đầu (giữ quy
  tắc 20261212). Banner tím hiện "Đã chọn sẵn theo bố trí ngày dd/mm".
- Nút "Quay lại quét thành phẩm" khi `from=product`.
- **Không cần Gửi mới được quét** (người dùng chốt): điều kiện quét giữ như hiện tại = phiếu Ca sản xuất đã có ≥ 1 dòng
  người ĐÃ LƯU (`shiftAttendanceStatus`, `product/confirm/shift-attendance.ts:16-60` đếm `attendance_sheet_lines`, không xét
  trạng thái gửi). Vướng duy nhất: dòng chọn sẵn chưa lưu tới lần sửa đầu ⇒ ở chế độ `from=product` thêm nút chính
  "Xác nhận nhân sự & quay lại quét" — lưu ngay (`attendance_save_section`) rồi về `/dashboard/product/confirm`. Hub kiểm
  lại trạng thái ngay khi trang được hiện lại (`visibilitychange`/`focus`), không chờ chu kỳ 60 giây.

**#3 Nút "Bỏ phiếu ca" lên cùng dòng header** — `shift/page.tsx:1586-1593` (pill trạng thái + mã phiếu) và nút ở
1648-1658. Gộp thành 1 hàng `flex items-center gap-2 min-w-0`: pill + mã phiếu (`truncate`) bên trái, nút bên phải
`shrink-0 whitespace-nowrap`; nhãn đầy đủ "Bỏ qua phiếu này" từ `sm:` trở lên, mobile chỉ "Bỏ qua" (thêm 2 khoá
`boQuaPhieu`/`boQua` vào `khmer-ui.json`, chạy `export-attendance-khmer.mjs`). Kiểm 360 px + tiếng Khmer.

## GĐ2 — Phân quyền chấm công (#5)
- Migration `20261228_attendance_mark_all_unit_scope.sql`: `CREATE OR REPLACE attendance_can_mark_staff` /
  `attendance_can_view_staff` (chép từ 20261202) — `mark_all` chỉ còn nhân sự có `department_id = attendance_my_department_id()`
  (giống `mark`), giữ admin toàn nhà máy. `attendance_can_view_all()` (dùng cho xem tất cả) bỏ nhánh mark_all → thay
  bằng lọc đơn vị. `attendance_can_edit_any_section()` / `attendance_open_section` (chép bản mới nhất 20261222/20261210):
  mark/mark_all chỉ mở được Ca/Tổ có thành viên cùng đơn vị (hoặc ghi rõ: Ca/Tổ của NMCB) — kiểm lại kỹ khi viết.
- Nhãn `ATTENDANCE_PERMISSION_LABELS` (`src/lib/attendance/types.ts:58-67`): mark_all → "chấm công & điểm danh toàn đơn vị
  (phòng ban/nhà máy của mình)".
- Tab (`attendance/page.tsx:62-100`): Sổ phép với người chỉ có `attendance.view` ⇒ chỉ dòng của chính mình (lọc theo hồ sơ
  liên kết); Bảng công / Thi đua năm: approve | close_month | admin thấy toàn nhà máy, mark_all chỉ thấy đơn vị mình
  (lọc phòng ban mặc định + khoá); không có các quyền đó ⇒ ẩn tab. Chốt/Mở lại tháng giữ nguyên quyền.
- Client `shift/page.tsx:207, 318-332`: danh sách đơn vị cho mark/mark_all lọc theo đơn vị (khớp SQL).

## GĐ3 — Phiếu TKSX + xe bắt buộc (#6)
- `src/lib/attendance/section-people.ts:35-40` đã có cờ `tam`; thêm `tam` vào `F01Person` (`f01-model.ts:6-12`) và copy ở
  `sheet-report-actions.ts:356-359`. `f01-sheet.ts:236-257`: người thay trong danh sách nhà máy ⇒ in nghiêng; tên tạm ⇒
  in nghiêng + gạch ngang (vẽ `fillRect` mảnh ngang giữa chiều cao chữ theo `measureText`), bỏ hậu tố "(tạm)" khi in
  (gạch là dấu hiệu). Bản cứng đã lưu bất biến.
- Xe bắt buộc: việc có `loai_xe` (Vận hành xe xúc, Lái xe nâng, Xe xúc tiếp liệu…) — `job-sheet.tsx`: nút "Xong" khoá +
  thông báo "Chọn xe cho việc …" khi thiếu `vehicle_id`; bỏ lựa chọn "Không xe" khi bắt buộc. Mặc định giữ logic
  `vehicleByStaff` (tài xế chính trước, rồi phụ) nhưng chỉ khi xe đó khớp `loai_xe` của việc. Áp thêm cho kéo-thả sơ đồ
  (`diagram.ts` `addJobForWorker` — chặn + mở tấm chọn xe), bước gửi (`linesMissingVehicle` thuần trong `shift.ts`, như
  `linesMissingHours`) và server: `attendance_submit_section` (chép từ 20261225) từ chối dòng có mặt mà việc có `loai_xe`
  nhưng `vehicle_id` null (cùng migration GĐ2 hoặc file riêng). Lưu nháp tự động vẫn cho (chặn ở Xong + Gửi).

## GĐ4 — PDF mờ trên mobile (#4) — ÁP DỤNG MỌI MODULE
Nguyên nhân chung: DPR bị chặn ở 2 (điện thoại thường DPR 3), kích thước CSS lẻ so với bitmap làm tròn xuống, pinch-zoom
không vẽ lại, màn ký dùng JPEG scale cố định 1.5 trên mobile. Sửa ở 1 helper dùng chung rồi áp cho MỌI nơi render PDF:
- Helper mới `src/lib/pdf-render-scale.ts` (thuần, dùng được ở client): `computeRenderRatio(cssW, cssH, dpr, zoom)` = 
  `min(dpr,3) × zoom`, kẹp theo cạnh 4096 VÀ diện tích ~16 triệu px; `sizeCanvas(canvas, cssW, cssH, ratio)` làm tròn
  CSS thành số nguyên. Hook `usePinchRerender()` nghe `visualViewport` (scale/resize, debounce 250 ms).
- Áp vào: `DocViewer` (`doc-ui/doc-viewer-impl.tsx` — phủ ~19 màn chi tiết: Điều xe, Đề nghị mua, Bảo trì, Kho (phiếu +
  báo cáo ngày), Chấm công TKSX, Xuất hàng, Văn bản, ISO tài liệu + hồ sơ, Định mức, Sản lượng, Đo nhanh, Thành phẩm
  ngày/lô, Kiểm nghiệm, Kho NL); và các màn tự render pdf.js: màn ký `ky/[id]/page.tsx`, `ky/mau-vi-tri/page.tsx`,
  `documents/[id]/page.tsx` (canvas modal ký + rail), `iso/forms/[id]/page.tsx`, `iso/_components/iso-batch-sign-modal.tsx`.
  Trang đang ký/đặt vị trí dùng PNG (không JPEG); thumbnail giữ JPEG/WebP.
- PDF dạng ảnh (bản thân file đã raster): F01/F02 `f01-sheet.ts:12` `SCALE = 2` → 3; ảnh PNG chia sẻ
  (`rasterizeDocToPng`) scale 2 → 3.
- Chi tiết `doc-ui/doc-viewer-impl.tsx:143-152, 186-188`: tỉ lệ = `min(devicePixelRatio, 3)` (bỏ trần
  2); làm tròn kích thước CSS thành số nguyên, `canvas.width = round(cssW × ratio)`; giới hạn thêm theo DIỆN TÍCH
  (~16 triệu px, iOS) ngoài cạnh 4096; nghe `visualViewport` resize/scale (pinch) ⇒ vẽ lại trang đang thấy với
  ratio × `visualViewport.scale` (debounce 250 ms, trần diện tích); giải phóng canvas trang ra khỏi màn hình (`width=0`).
- Màn ký `ky/[id]/page.tsx:386-411, 822-826`: scale theo bề rộng hiển thị thật `displayW × min(dpr,3) / page.w` (bỏ trần
  1.5 cho mobile), PNG thay JPEG cho trang đang ký (giữ JPEG cho thumbnail).
- F01/F02 tự vẽ Canvas: `f01-sheet.ts:12` `SCALE = 2` → 3 (≈ 290 dpi), JPEG 0.92. Purchase / các PDF jsPDF dạng vector ⇒
  hết mờ nhờ sửa viewer, không cần đổi file.
- Kiểm trên điện thoại thật: TKSXMT-291126 và 158/ĐNMVT, chụp màn so với desktop.

## GĐ5 — Phiếu thành phẩm F09 tách nguồn + bảng tổng hợp mẫu tp.png (#7)
- Dữ liệu (`product/confirm/actions.ts` `loadDayTransactions` 729-750, `loadShiftReportData` 1399-1608): thêm `lots.suffix`
  vào select, nạp `suffixes` (code, nguon, name), dùng `makeNguonResolver` (`src/lib/lot-source.ts`) gán `nguon` cho
  `ShiftReportLotRow`. Mỗi ca thêm `tongTheoNguon: {nguon, soBanh, soKg}[]`.
- PDF `shift-report-pdf.ts` `renderCaSection` (240-306): sau dòng "Tổng" thêm dòng "– NT", "– TM" (và GC/TL khi có), chỉ khi
  ca có ≥ 2 nguồn; cập nhật `tongRowIndex`/hook Trực ca cho nhiều dòng tổng.
- Thay khối "Tổng hợp" (319-351) + "Lũy kế thành phẩm" (`renderCumulative` 372-487) bằng 1 bảng theo mẫu:
  Loại thành phẩm | Chế biến trong ngày (NT, TM, [GC], [TL], Tổng) | Lũy kế tháng (…) | Lũy kế năm (…), đơn vị kg dạng
  `9,725,940`; dòng = "CSR10 - <mã bọc> - 35kg", chỉ các dòng có số trong năm, dòng "Tổng" đậm. Nguồn số: pivot
  `data.cumulative` (`loadProductionCumulative`, `daily-report-actions.ts:752-824` — đã có `ngayKg/thangKg/namKg` theo
  nguồn, bọc LÚC SẢN XUẤT). "Chế biến" ⇒ NT; dòng Tồn ĐK tính lũy kế năm cộng vào NT kèm dấu *. Cột GC/TL chỉ thêm khi
  có số ≠ 0. Chân bảng: ghi chú Thay bọc (`cumulativeNotes`) bên trái, "Tính đến hết ngày dd/mm/yyyy" bên phải.
- Mã bọc: helper `bocItemCode(boc, loaiCsr, packagingCfg)` — khớp `product_packaging_types` qua `applyCsrToken`, lấy
  `inventory_items.code` của `inventory_item_ids` có tên/quy cách chứa CSR; không có ⇒ `shortBocLabel`. Cấu hình hiện
  chưa gắn mã ⇒ cần admin gắn mã vật tư cho bọc ở Cài đặt → Quy cách đóng gói TP (kiểm DB có B004VRC10 hay không).
- Bản cứng F09 cũ bất biến; bản mới khi ngày khoá đủ ca.

## GĐ6 — Bảo trì: nháy nút + mở khoá khi Trả về (sua_bug Module 2)
File `src/app/dashboard/maintenance/records/[id]/page.tsx`.
- Nháy 1 giây: gate nút "Chỉnh sửa" (3813), "Gửi ký duyệt" (3663) bằng `signingStatusChecked` (đã có, dòng 864) — chưa
  kiểm xong ⇒ hiện skeleton nút.
- `isSigningReturned = trangThai === "dang_luan_chuyen" && !!traVeLyDo` (API `/api/maintenance/signing-status` đã trả
  `traVeLyDo`; `signField` tự xoá khi ký tiếp nên cờ tin được). `isSigningInProgress` loại trừ trạng thái trả về ⇒
  `isSignLocked` false cho người tạo / NV phụ trách / admin. Thay banner vàng bằng banner đỏ "Biên bản bị trả về — <lý do>".
- "Gửi ký lại": route mới `POST /api/maintenance/records/[id]/resend` (mirror `api/norms/reports/[id]/submit/route.ts:48-53`):
  kiểm quyền (`isMaintenanceRecordTeam`), huỷ `yeu_cau_ky` đang trả về (`cancelSigningRequest`, ghi `nhat_ky_ky`), rồi
  client mở `MaintenanceSignModal` dựng PDF mới + `create-request` (dấu vân tay `du_lieu_hash` mới). Bắt buộc vì
  `signField` so hash và unique index `uniq_yeu_cau_ky_active_business_key` chặn tạo trùng. Nút "Sửa & ký lại" cũ đổi thành
  2 nút: "Chỉnh sửa biên bản" + "Gửi ký lại".
- Áp cho cả 4 loại biên bản (dùng chung trang). Kiểm thêm khối kiểm tồn / KT trước khi gửi lại (đã có ở create-request).

## GĐ7 — Trả về ngoài màn chi tiết + KPI tua + QR Văn bản (sua_bug Module 1, 3, 4)
**Module 3 — nút Trả về ở 5 trang chi tiết** (maintenance/records/[id], purchase/[id], quality/[date], norms/report/[id],
inventory/daily-reports/[id]): hook dùng chung `src/app/dashboard/_components/use-signing-return.tsx` —
`canReturn` mirror `ky/[id]/page.tsx:339-345` (đến lượt tôi + có người ký trước đã ký), `ReasonConfirmDialog`
(`_components/reason-confirm-dialog.tsx`), POST `/api/signing/return-request` (đã sync purchase/norms/inventory), gọi
`onReturned()` tải lại. Thêm vào `danger` của `SignActionBox`. KHÔNG sửa backend `returnSigningRequest`: norms/inventory
thực tế 2 người ký (người lập → BGĐ) nên đã trả về được — nhận định "1 bước" trong sua_bug.md sai.

**Module 1 — công chuẩn Lịch công / Bảng công lệch KPI**: tua chuẩn chỉ đọc được qua RLS `kpi.view` ⇒ tạo RPC
`attendance_tua_for_month(factory, month)` SECURITY DEFINER (quyền attendance.view) trả tua theo nhóm (thứ tự: tháng nhóm →
tháng chung → trọng số nhóm → trọng số chung → 6, chép từ `20261224` dòng 214-245). Client `calendar.ts` thêm
`resolveStandardDays(month, groupId, tuaMap)`; `attendance-calendar.tsx:365` + `monthly-timesheet.tsx:257` giữ `group_id` nhóm
chính (đã query `personnel_group_members is_primary`) và tính cột Chuẩn từng người, dùng `Math.max(1, …)` như SQL; Excel
theo cùng số. `kpi-month-tua-card.tsx:64, 141-146`: đổi tháng/nhóm ⇒ ô nhập lấy giá trị đang có.

**Module 4 — Văn bản chỉ Lãnh đạo ký (`so_buoc_tong = 0`)**: `documents/[id]/page.tsx` `handleGuiKy` (2107-2125) + nhãn
(2484): `so_buoc_tong === 0` ⇒ "Gửi phê duyệt", gọi thẳng `doAction("gui_ky")`, không vào màn mẫu vị trí.
`api/documents/sign/route.ts:1005` bỏ yêu cầu mẫu khi `so_buoc_tong === 0`; khi đó KHÔNG gieo `placement_ky` từ mẫu
(986-996) ⇒ Lãnh đạo đi luồng kéo-thả tự do sẵn có (`allowQrPlacement`, `mergeQrBox` 1270-1272) đặt cả chữ ký, tên, QR.
Không sửa mẫu dùng chung theo loại văn bản. Màn `ky/mau-vi-tri` không đổi.
**Bổ sung sau test GĐ2 mục 5 (2026-11-30, đã xác nhận trong code)**: (a) văn bản `so_buoc_tong = 0` vẫn vào màn mẫu vị trí và
bị bắt đặt khung bước ký phòng ban (`handleGuiKy` không xét `so_buoc_tong`) — chính lỗi mục này; (b) "Sửa thông tin" (cây bút,
`documents/_components/edit-doc-modal.tsx`) chỉ thêm/bớt bước, KHÔNG đổi được người phê duyệt ⇒ thêm ô người phê duyệt (+ KT.)
khi Nháp / Bị trả về: Công ty ⇒ `/api/documents/approvers`, Đơn vị ⇒ `/api/documents/dept-leader`; loại người đang là người ký
bước; lưu `phe_duyet_user_id`, `phe_duyet`, `phe_duyet_is_kt`. ISO đã kiểm: KHÔNG bị tương tự (mẫu vị trí ISO dựng theo đúng
N bước thật; người phê duyệt ISO sửa được khi Nháp / Trả về).

## GĐ8 — Điều xe: bỏ ký số, thay bằng luồng phê duyệt + chia sẻ PNG
Hiện tại: ký số qua `yeu_cau_ky` (`dispatch-sign-modal.tsx`, `/api/dispatch/signing-status`, khoá sửa/xoá khi `hoan_tat`,
`page.tsx:1064-1094, 2144-2151, 2301-2534`). Quyền duyệt sẵn có: `dispatch.phe_duyet`.
- Migration `20261229_dispatch_approval.sql`: cột `dispatch_entries.trang_thai_duyet` (`nhap | cho_duyet | da_duyet |
  tra_ve`, mặc định `nhap`), `nguoi_duyet_id`, `duyet_luc`, `tra_ve_ly_do`, `gui_duyet_luc`; bảng nhật ký
  `dispatch_approval_logs` (insert-only). RPC SECURITY DEFINER: `dispatch_submit_approval` (người lập / `dispatch.edit`),
  `dispatch_review(entry, approve|return, ly_do)` (`dispatch.phe_duyet` | admin, không tự duyệt phiếu mình lập trừ admin),
  `dispatch_unapprove(entry, ly_do)` (chỉ admin). Backfill: phiếu có `yeu_cau_ky` `hoan_tat` ⇒ `da_duyet` với người ký
  `phe_duyet` + thời điểm ký; đang luân chuyển ⇒ `cho_duyet`.
- Khoá: `da_duyet` không sửa/xoá (trừ admin "Huỷ duyệt" có lý do); `cho_duyet` sửa được bởi người lập ⇒ tự về `nhap`.
  Ghi ngược Sản lượng (`writeBackToDispatch`) vẫn chạy như cũ (không đụng trạng thái duyệt) — ghi rõ trong rule 19.
- PDF `src/lib/dispatch-pdf.ts`: bỏ khối 2 ô ký khỏi bản mới; khi `da_duyet` vẽ `drawApprovalStampPdf`
  (`src/lib/pdf-approval-stamp.ts:23`) góc phải dưới "Phiếu được duyệt bởi {Tên} dd/mm/yyyy hh:mm:ss" (như F09); chưa
  duyệt ⇒ chữ "BẢN CHƯA DUYỆT". PDF dựng tại chỗ (không lưu bản cứng). Phiếu cũ đã ký số vẫn xem được file ký (giữ nhánh
  `fileHienTai` chỉ để xem, không tạo yêu cầu ký mới).
- Chia sẻ PNG: chuyển `shareShiftReportImage`/`shareReportImages`/`rasterizeDocToPng` từ
  `product/confirm/shift-report-pdf.ts:506-650` sang `src/lib/pdf-share-image.ts` (re-export ở chỗ cũ); Điều xe thêm nút
  "Chia sẻ ảnh" + "Tải PDF" ở dòng danh sách và trang chi tiết (giống thanh xem trước F09).
- UI: cột "Ký duyệt" → `StatusBadge domain="dispatch_approval"` (registry mới); `SignActionBox` primary: "Gửi duyệt" (người
  lập) / "Duyệt" + "Trả về" (người duyệt, dùng `ReasonConfirmDialog`) / admin "Huỷ duyệt". Chuông `module-tasks.ts`:
  "Phiếu điều xe chờ bạn duyệt". Bỏ `dispatch-sign-modal.tsx`, `dispatch-sign-status.tsx` khỏi luồng (giữ file tới khi test xong).
- Cần hỏi lại khi làm: có cần bước "Gửi duyệt" hay người duyệt duyệt thẳng phiếu nháp? (mặc định kế hoạch: có Gửi duyệt).

## GĐ9 — Bảo trì / Đề nghị mua / Kho: chỉ xem dòng của chính mình
Danh sách quá nhiều dòng ⇒ mặc định CHỈ dòng người đó lập; quyền "xem tất cả" mới thấy toàn bộ. Lọc ở tầng truy vấn danh
sách (RLS giữ theo nhà máy — các màn khác như ký, chuông, kho tồn, lý lịch vẫn cần đọc chéo).
- Quyền mới (migration `20261230_view_all_permissions.sql`, seed admin + tài khoản/vai trò đang có quyền duyệt tương ứng để
  không mất việc): `maintenance.view_all`, `inventory.view_all` (purchase đã có `purchase.view_all`). Thêm nhãn Cài đặt +
  `DEFAULT_PERMISSION_CODES` (`src/lib/auth.ts`).
- Bảo trì `maintenance/records/page.tsx:281-293` + Tổng quan `maintenance/page.tsx:127-188`: không có view_all ⇒
  `.or(created_by.eq.me, nguoi_tao.eq.<họ tên>)` + biên bản tôi là người ký (lấy id từ `/api/signing/my-pending?modun=
  maintenance` + id có `nguoi_ky.user_id = me` qua route service role) để người ký vẫn thấy việc. Thẻ thống kê tính theo
  cùng phạm vi. Có view_all ⇒ toggle `SegmentedTabs` "Của tôi | Tất cả" (mặc định Của tôi).
- Đề nghị mua `purchase/page.tsx:83-206` + `api/purchase/requests/route.ts:20-56`: tab "Của tôi" hiện gồm cả phiếu mình là
  Giám đốc/Kế toán ⇒ tách: "Của tôi" = `nguoi_de_nghi_id | created_by | lap_boi_id = me`; "Chờ tôi xử lý" giữ nguyên (người
  ký thấy ở đây); tab Gia công `visible` theo cùng quy tắc.
- Kho `inventory/_components/inventory-document-list.tsx:176-220`: thêm `created_by` vào select; không có view_all ⇒ `.eq
  ("created_by", me)` + phiếu chờ tôi duyệt (người có quyền duyệt theo `resolveCanApproveInventory`) ; phiếu cũ (AppSheet)
  chỉ hiện với view_all. Thẻ thống kê cùng phạm vi; toggle "Của tôi | Tất cả".
- Trang chi tiết mở bằng QR/link vẫn mở được (không chặn theo người lập — chỉ lọc danh sách).

## GĐ10 — Kho nguyên liệu: báo cáo kỳ theo bộ lọc + FilterBar 1 dòng (`cung_cap_dl/ngan_nl_bug.md`, 2026-11-30)
File: `src/app/dashboard/storage/page.tsx`. Không migration.
- **Bug**: "Xuất báo cáo theo kỳ" (`handleExportPeriodReport`) lọc lại từ mảng gốc `ngans` ⇒ bỏ qua Ký hiệu KT
  (`filterGhiChu`, vd TM), Trạng thái (`filterTT`), tab đang xem (`nganTab`), ô tìm (`search`); ngăn "Đang nhận" chưa có
  `ngay_kt` bị loại dù bảng vẫn hiện.
- Bước 1: lấy danh sách xuất từ tab đang xem — `historyNgans` khi `nganTab === "history"`, `activeNgans` khi "active"/"print"
  (đã đủ mọi bộ lọc + khoảng ngày); ngày cuối = `ngay_kt || ngay_bd` (khớp `filtered`); rỗng ⇒ báo "Không có ngăn nào khớp bộ
  lọc hiện tại để xuất báo cáo." Cập nhật câu chú thích dưới FilterBar + rule `storage.md` (mục 6 kỳ báo cáo).
- Bước 2: `reportLoaiNL` → `string[]` + `FilterMultiSelect fullWidth` (placeholder "Tất cả loại NL"), reset `[]` khi đổi dây
  chuyền; lọc `reportLoaiNL.length > 0 && !reportLoaiNL.includes(n.loai_nl)`. Rà mọi chỗ khác đọc `reportLoaiNL` (PDF kỳ, tiêu đề).
- Bước 3: FilterBar 1 dòng trên desktop (xl): bỏ `sm:col-span-2` ô tìm (placeholder "Tìm tên, mã...", Quét QR gọn), thứ tự
  Tìm · Trạng thái · Ký hiệu KT · Loại NL · Từ ngày · Đến ngày · [Xóa lọc + Xuất báo cáo theo kỳ] (`shrink-0 whitespace-nowrap`);
  mọi ô `min-w-0`, không cắt chữ ở 1280–1440 px, tự xuống dòng trên tablet/mobile. Chú thích kỳ báo cáo `text-[11px]` dưới chân.

---

## File chính
- Chấm công: `src/app/dashboard/attendance/shift/page.tsx`, `shift/_components/job-sheet.tsx`, `src/lib/attendance/{shift,diagram,section-people,f01-model,f01-sheet,calendar,types}.ts`, `attendance/page.tsx`, `_components/{attendance-calendar,monthly-timesheet,bonus-leave-book}.tsx`, migration mới `20261228_*`.
- Thành phẩm: `product/confirm/{page,actions,shift-report-pdf,daily-report-actions}.ts(x)`, `src/lib/lot-source.ts`, `src/lib/product-packaging.ts`.
- PDF: `doc-ui/doc-viewer-impl.tsx`, `ky/[id]/page.tsx`.
- Bảo trì / ký: `maintenance/records/[id]/page.tsx`, route mới `api/maintenance/records/[id]/resend`, hook mới `use-signing-return.tsx` + 5 trang chi tiết.
- Văn bản: `documents/[id]/page.tsx`, `api/documents/sign/route.ts`. KPI: `settings/_components/kpi-month-tua-card.tsx`.
- Cập nhật rule 31, 06, 14, 22, 27, 29 + CLAUDE.md "Việc còn treo" sau mỗi GĐ.

## Kiểm tra (mỗi GĐ)
- `npx tsc --noEmit` + `npx eslint <file đã sửa>` (không `npm run build`).
- GĐ1: ngày 29/11 chưa điểm danh ⇒ banner + bấm "Điểm danh ngay" mở đúng Tổ cơ điện, Tô Thành Lộc + việc hôm qua chọn
  sẵn; đổi Hub sang 28/11 (đã điểm danh) ⇒ banner mất ngay; header 360 px không xuống dòng.
- GĐ2: Danh Ngàn chỉ chấm/điểm danh được NMCB, không thấy dòng phòng ban khác; Sổ phép chỉ của mình với tài khoản view.
- GĐ3: TKSX in nghiêng người thay, tên tạm nghiêng + gạch; "Lái xe nâng" không chọn xe ⇒ không Xong/Gửi được; tài xế
  chính tự hiện đúng xe.
- GĐ4: mở TKSXMT-291126, 158/ĐNMVT trên điện thoại DPR 3 + pinch zoom ⇒ nét như desktop.
- GĐ5: F09 ngày có lô NT + TM ⇒ dòng tổng tách nguồn mỗi ca; bảng cuối khớp số Lũy kế cũ (script đối chiếu
  `loadProductionCumulative`).
- GĐ6: biên bản DX bị trả về ⇒ không nháy, người tạo sửa + lưu được, "Gửi ký lại" tạo luồng mới, luồng cũ "huỷ".
- GĐ7: Trả về ngay ở 5 trang chi tiết; tháng 11/2026 cột Chuẩn = 23; văn bản chỉ Lãnh đạo ký ⇒ Lãnh đạo đặt QR.
- GĐ8: lập phiếu điều xe → Gửi duyệt → người có `dispatch.phe_duyet` Duyệt ⇒ PDF có dấu "Phiếu được duyệt bởi …" góc phải
  dưới, phiếu khoá; Trả về có lý do; Chia sẻ ảnh ra 1 PNG; phiếu cũ đã ký số vẫn xem file ký và hiện "Đã duyệt".
- GĐ9: tài khoản không có view_all chỉ thấy dòng mình lập (+ việc chờ mình ký/duyệt); có view_all thấy toggle Tất cả;
  mở QR biên bản/phiếu của người khác vẫn xem được chi tiết.
- GĐ10: tab Đang hoạt động lọc Ký hiệu KT = TM + Trạng thái "Đang sản xuất" ⇒ PDF kỳ chỉ đúng các ngăn trên bảng; tab Lịch sử
  lọc TM ⇒ chỉ ngăn Đã SX TM; ngăn "Đang nhận" (chưa có ngày kết thúc) vẫn vào báo cáo; lọc ra 0 ngăn ⇒ thông báo, không tạo
  file; chọn 2 loại NL cùng lúc; FilterBar 1 hàng ở 1366 px không cắt chữ, 390 px thu gọn đúng.
