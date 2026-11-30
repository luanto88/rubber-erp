# Bàn giao kế hoạch khắc phục 8 báo cáo — sau GĐ1 + GĐ4 + GĐ2 (2026-11-30)

Kế hoạch gốc (đã duyệt): `C:\Users\Software\.claude\plans\l-n-k-ho-ch-kh-c-twinkly-tower-of-7ffb5a93-b9ec-4b12-8191-0c0f56ccf9b5.md`
(bản sao trong repo: `.claude/plans/ke-hoach-khac-phuc-2026-11-29.md`).

## Đã xong
- GĐ1 (Quét TP ↔ Điểm danh, #1 #2 #3) — test localhost PASS 2026-11-30. Rule 31 mục "Quét TP ↔ Điểm danh".
- GĐ4 (PDF mờ trên mobile, mọi module) — đã code, CHỜ test trên điện thoại thật (production). Rule 05 mục cuối.
- GĐ2 (mark_all = toàn đơn vị, #5) — đã code, CHỜ chạy migration `20261228_attendance_mark_all_unit_scope.sql` + test.
  Rule 31 mục cuối.

## Cập nhật 2026-11-30 (phiên 2)
- Kết quả test: GĐ2 mục 1–4, 6, 7 PASS; GĐ4 mục 1–7 PASS. GĐ2 mục 5 = lỗi Văn bản nội bộ (chỉ Lãnh đạo ký vẫn bị bắt đặt
  khung bước phòng ban; cây bút không đổi được người phê duyệt) ⇒ GỘP vào GĐ7 mục 4 (đã ghi ở kế hoạch gốc). ISO không bị.
- GĐ3 ĐÃ CODE (tsc + eslint sạch, hàm thuần 11/11 PASS, CHƯA commit): TKSX người thay nghiêng / tên tạm nghiêng + gạch dưới; xe bắt
  buộc cho việc có loại xe (tấm chọn việc, sơ đồ, bước gửi, Gửi tất cả, server); NGƯỜI TRỰC XUẤT HÀNG bắt buộc trên đơn xuất
  (yêu cầu bổ sung). Chạy `20261229_attendance_submit_require_vehicle.sql` TRƯỚC deploy. Rule 31 + 08 mục cuối.
- Test tay GĐ3: (1) chạy migration; (2) TKSX: người thay nhân sự nghiêng, tên gõ tay nghiêng + gạch dưới, không còn "(tạm)"; chi
  tiết lô tab Nhân sự ca vẫn "(tạm)"; (3) giao "Xe xúc tiếp liệu" cho Pheap Phin ⇒ tự X02; người không lái xe ⇒ ô Xe đỏ, Xong
  khoá; (4) Tổ cơ điện "Lái xe nâng" cho Keo Sarath ⇒ N02, Chau Som Rên ⇒ N01; (5) sơ đồ kéo người không lái xe vào ô xe nâng
  ⇒ tấm chọn việc mở (phiếu đang mở) / báo vàng (Ca/Tổ khác); (6) Gửi / Gửi tất cả có dòng thiếu xe ⇒ khoá + nêu tên; (7) vắng
  không người thay của việc có xe ⇒ gửi được; (8) Xuất hàng: tạo đơn không chọn người trực ⇒ không lưu; sửa đơn cũ chưa có người
  ⇒ phải chọn; Duyệt đơn cũ chưa có người vẫn duyệt được.

## Cập nhật 2026-11-30 (phiên 3)
- GĐ3 test localhost 1, 3–8 PASS; mục 2 sửa: tên thay gõ tay nay in nghiêng + GẠCH DƯỚI (không gạch ngang) — chờ test lại.
- GĐ5 ĐÃ CODE (tsc + eslint sạch, CHƯA commit, không migration): F09 dòng "– NT / – TM" dưới Tổng mỗi ca (khi ≥ 2 nguồn) + bảng
  tổng hợp mẫu `tp.png` thay khối Tổng hợp + Lũy kế cũ; mã bọc tra từ Quy cách đóng gói TP. Đã dựng thử PDF bằng code thật với
  số liệu mẫu tp.png ⇒ khớp từng ô. Rule 06 mục 4.29.
- Test tay GĐ5: (1) mở Phiếu thành phẩm (FileDown) của 1 ngày CHƯA khoá đủ ca có lô NT + TM (vd 28/11) ⇒ mỗi ca có "– NT", "–
  TM"; ca chỉ 1 nguồn thì không có; (2) bảng cuối: dòng "CSR10 - B004VC10 - 35kg", "CSR10 - B004VRC10 - 35kg", "CSR10 - B004K -
  35kg", số Lũy kế tháng/năm khớp F12 cột Nhập (theo bọc lúc SX); (3) ngày có lô Gia công ⇒ thêm cột GC; (4) ghi chú Thay bọc ở
  chân trái, "Tính đến hết ngày" chân phải; (5) ngày đã có bản cứng cũ ⇒ vẫn hiện bản cũ (bất biến); (6) Báo cáo ngày F11/F12
  không đổi.

## Cập nhật phiên 4 (2026-11-30)
- GĐ3 mục 2 + GĐ5 test PASS. Sau test: dòng tổng từng ca F09 tách theo TỔ HỢP CSR · mã bọc · bành · nguồn (rule 06 4.29).
- GĐ8 ĐÃ CODE, CHƯA commit: chạy `supabase/migrations/20261230_dispatch_approval.sql` TRƯỚC deploy (rule 19 mục GĐ8).
- Test tay GĐ8: (1) người lập tạo phiếu → cột "Duyệt" = Nháp + nút "Gửi duyệt" → bấm ⇒ Chờ duyệt, người có dispatch.phe_duyet
  nhận chuông; (2) tài khoản duyệt (khác người lập) thấy "Duyệt" + "Trả về" trên dòng; người duyệt tự lập phiếu thì KHÔNG thấy
  (trừ admin); (3) Duyệt ⇒ "Đã duyệt" + "✓ Tên dd/mm/yyyy hh:mm:ss", Sửa/Xoá ẩn với người không phải admin, Tải PDF / tab
  "Phiếu đã duyệt" có dấu góc phải dưới; (4) Trả về bắt buộc lý do ⇒ lý do hiện dưới badge, người lập sửa + gửi lại; (5) người
  lập sửa phiếu đang Chờ duyệt ⇒ về Nháp; (6) admin "Huỷ duyệt" (lý do) ⇒ Nháp, dấu biến mất; (7) import Sản lượng ngày của
  phiếu đã duyệt ⇒ KL vẫn ghi ngược; (8) phiếu cũ đã ký số ⇒ "Đã duyệt" + tab "File ký số cũ"; (9) "Chia sẻ ảnh" ⇒ 1 PNG;
  (10) F09 ngày 1 ca có 2 bọc ⇒ có dòng tổ hợp dưới "Tổng", ca 1 tổ hợp ⇒ không có.

## Cập nhật phiên 5 (2026-11-30) — GĐ8b
- GĐ8 (migration 20261230) test localhost PASS 1–8. Sau test ĐÃ CODE, CHƯA commit (tsc + eslint sạch):
  - F09: ca 1 tổ hợp ⇒ dòng "Tổng CSR10 · B004VRC10 · 35 kg · TM" (1 dòng, co chữ); ≥ 2 tổ hợp ⇒ dòng tổ hợp KHÔNG có "– ";
    cột Bọc co chữ 1 dòng (`fitFontSize` trong shift-report-pdf.ts). Bản cứng cũ bất biến.
  - Danh sách Điều xe: ô "Duyệt" = badge + nút 1 hàng, dòng 2 "✓ Tên giờ" / lý do trả về.
  - Khoá cứng 2 tầng + Duyệt sản lượng ngày: migration `20261231_dispatch_output_approval_lock.sql` (**chạy tay sau 20261230,
    TRƯỚC deploy**; quyền mới `output.phe_duyet` seed admin — tick cho người duyệt ở Cài đặt → Phân quyền). Chi tiết rule 15 + 19.
  - PDF sản lượng ngày: A4 ngang, tự giảm mật độ cho vừa 1 trang, Xe/Chuyến/Đội/Tài xế + cột số không xuống dòng, dấu duyệt góc
    phải dưới (chưa duyệt ⇒ "BẢN CHƯA DUYỆT"), số trang chuyển góc trái.
- Test tay GĐ8b: (1) F09 ngày ca 1 tổ hợp ⇒ dòng Tổng có tổ hợp 1 dòng; ca 2 bọc ⇒ dòng tổ hợp không "–"; bọc dài không xuống
  dòng. (2) Danh sách ĐX ô Duyệt 1 hàng (máy tính + 390 px). (3) Phiếu ĐX đã duyệt: người không phải admin sửa chuyến qua bất kỳ
  đường nào ⇒ "không đổi được chuyến xe"; sửa sản lượng ngày đó ⇒ KL phiếu vẫn đổi. (4) Sản lượng: cột "Duyệt" — "Duyệt SL" khi còn
  phiếu ĐX ngày đó chưa duyệt ⇒ báo mã phiếu; người nhập bản ghi ngày đó (không admin) ⇒ báo "không tự duyệt"; duyệt xong ⇒ ẩn
  Thêm/Sửa/Xoá ngày + dòng, import file có ngày đó ⇒ chặn nêu ngày, chuông người nhập; PDF ngày có dấu duyệt, 1 trang ngang.
  (5) ĐX ngày đã duyệt SL: admin "Huỷ duyệt" phiếu ĐX ⇒ báo phải huỷ duyệt SL trước. (6) admin "Huỷ duyệt" SL (lý do) ⇒ mở lại.
  (7) Chuông ở /dashboard/output: "Ngày sản lượng chờ duyệt".

## Cập nhật phiên 6 (2026-11-30) — sửa lỗi Duyệt SL
- Người dùng đã chạy 20261230 → 20261231 localhost; test GĐ8b bước 1–3 PASS; bước 4 "Duyệt SL" lỗi `column e.ma_dx does not
  exist`: RPC `output_approve_day` dùng `e.ma_dx` để liệt kê phiếu ĐX chưa duyệt, nhưng `ma_dx` KHÔNG phải cột DB (chỉ tính ở
  màn Điều xe `dispatch/page.tsx`: `DX-ddmmyy/<thứ tự theo created_at trong ngày>`).
- Sửa: migration `20261232_output_approve_day_fix.sql` (**chạy tay sau 20261231**) — tính mã y hệt client bằng `row_number()`
  theo `created_at` trong ngày; đã sửa luôn bản trong 20261231. Không đổi TypeScript.
- Test lại GĐ8b từ bước 4 (danh sách bước ở "Cập nhật phiên 5"): báo lỗi phải nêu đúng mã DX-ddmmyy/N như màn Điều xe.
- Đã thêm GĐ10 (Kho nguyên liệu: báo cáo kỳ theo bộ lọc + FilterBar 1 dòng, `cung_cap_dl/ngan_nl_bug.md`) vào kế hoạch gốc.

## Cập nhật phiên 7 (2026-11-30) — GĐ8b PASS, GĐ6 đã code
- Người dùng chạy 20261232, test GĐ8b PASS (cả Duyệt sản lượng ngày). GĐ8 + GĐ8b + sửa ma_dx CHƯA commit.
- GĐ6 (Bảo trì) ĐÃ CODE, CHƯA commit, không migration (tsc + eslint sạch) — chi tiết rule 14 mục "GĐ6 khắc phục":
  `records/[id]/page.tsx` (signingReady, signingStatusError, isSigningReturned, nút "Gửi ký lại" + "Ký tiếp (không sửa)", khung đỏ),
  route mới `api/maintenance/records/[id]/resend/route.ts`, `sign-status-badge.tsx` (onResign / resignHref),
  `maintenance-row-cells.tsx` + `maintenance/page.tsx` + `maintenance/records/page.tsx` (resignHref → trang chi tiết).
- Test tay GĐ6: (1) mở biên bản đã gửi ký / đang ký / chưa gửi bằng mạng chậm (DevTools Slow 3G) ⇒ "Chỉnh sửa" và "Gửi ký duyệt"
  KHÔNG chớp hiện rồi biến mất; (2) DevTools chặn `/api/maintenance/signing-status` ⇒ khung vàng + "Tải lại trạng thái ký", không có
  Chỉnh sửa / Gửi ký; (3) BGĐ "Trả về" (lý do) ⇒ người tạo mở biên bản thấy khung đỏ + lý do, nút "Chỉnh sửa" hiện, sửa + Lưu được;
  (4) đang chế độ sửa bấm "Gửi ký lại" ⇒ báo lưu trước; (5) Lưu xong "Gửi ký lại" ⇒ mở modal ký, PDF có nội dung mới, gửi ⇒ yêu cầu
  ký mới ký từ bước 1 (NV phụ trách), yêu cầu cũ "Đã huỷ" (nhật ký ký); (6) NV phụ trách (không phải người tạo) cũng "Gửi ký lại"
  được; người ngoài nhóm không thấy nút; (7) người đến lượt ký bấm "Ký tiếp (không sửa)" khi biên bản chưa sửa ⇒ ký được; nếu đã sửa
  ⇒ báo nội dung đã bị sửa; (8) danh sách Tổng quan + Biên bản: biên bản trả về hiện "Sửa & gửi ký lại" mở trang chi tiết;
  (9) Kiểm nghiệm vẫn "Sửa & ký lại" → màn ký như cũ.

## Cập nhật phiên 8 (2026-11-30) — GĐ6 PASS 9/9, GĐ9 đã code
- GĐ6 test PASS 9/9 (chưa commit chung GĐ8 + GĐ8b + GĐ6).
- GĐ9 ĐÃ CODE, CHƯA commit (tsc + eslint sạch). Người dùng chốt: "Của tôi" = tôi lập + tôi phụ trách / đề nghị + tôi có tên trong
  luồng ký (kể cả đã ký xong); `inventory.view_all` cấp sẵn cho người có `inventory.post`.
  - Migration `20261233_view_all_permissions.sql` (**chạy tay TRƯỚC deploy**): quyền `maintenance.view_all` (seed theo
    `maintenance.approve`), `inventory.view_all` (seed theo `inventory.post`); nhãn Cài đặt + `DEFAULT_PERMISSION_CODES`.
  - Component dùng chung `_components/list-scope-bar.tsx` (toggle "Của tôi | Tất cả" khi có view_all, ngược lại chỉ câu chú thích).
  - Bảo trì: route `GET /api/signing/my-records?modun=` (id bản ghi tôi có tên trong luồng ký, trừ yêu cầu huỷ);
    `isMyMaintenanceRecord` / `canViewAllMaintenanceRecords` / `loadMySignerRecordIds` (`maintenance-data.ts`); lọc client ở
    Biên bản + Tổng quan (KPI + "Gần đây" — tải 200 dòng mới nhất rồi lọc lấy 8).
  - Đề nghị mua: "Của tôi" thêm `lap_boi_id` (người lập nháp hộ từ biên bản); còn lại giữ nguyên.
  - Kho (Nhập / Xuất / Chuyển): đọc thêm `created_by`, `approved_by`; "Của tôi" = phiếu tôi lập | tôi duyệt | (Giám đốc duyệt
    được) phiếu đã ghi sổ chờ duyệt; phiếu cũ AppSheet chỉ hiện ở "Tất cả"; thẻ thống kê theo phạm vi.
- Test tay GĐ9 (sau khi chạy 20261233): (1) tài khoản có maintenance.view, không view_all: Biên bản / Tổng quan chỉ hiện biên bản
  mình lập, phụ trách hoặc có tên ký (kể cả đã duyệt), không có toggle, KPI khớp; mở QR biên bản người khác vẫn xem chi tiết;
  (2) tài khoản có maintenance.approve: toggle mặc định "Của tôi", "Tất cả" thấy đủ; (3) Đề nghị mua: người lập nháp từ biên bản
  thấy phiếu ở "Của tôi", Giám đốc vẫn thấy phiếu đã ký; (4) Kho: người chỉ có inventory.create chỉ thấy phiếu mình lập, không thấy
  phiếu cũ AppSheet; thủ kho (inventory.post) có toggle; Giám đốc không có view_all vẫn thấy phiếu chờ duyệt + duyệt được, duyệt
  xong phiếu vẫn còn trong "Của tôi"; (5) thẻ thống kê đổi theo Của tôi / Tất cả.

## Cập nhật phiên 9 (2026-11-30) — GĐ9 PASS, GĐ7 đã code
- GĐ9 test PASS (người dùng báo). GĐ7 ĐÃ CODE, CHƯA commit (tsc + eslint sạch):
  - Trả về ở 5 trang chi tiết: hook `_components/use-signing-return.tsx` (rule 29 mục H). Không đổi backend.
  - Công chuẩn theo tua tháng: migration `20261234_attendance_tua_for_month.sql` (**chạy tay TRƯỚC deploy**), Lịch công + Bảng công
    + Excel theo từng người (rule 31 mục cuối); ô tua tháng ở Cài đặt hiện giá trị đã lưu (rule 27).
  - Văn bản 0 bước: "Gửi phê duyệt" không qua mẫu vị trí, Lãnh đạo tự đặt chữ ký + QR; "Sửa thông tin" đổi được Người phê duyệt
    (rule 22 mục cuối).
- Test tay GĐ7: (1) biên bản bảo trì / đề nghị mua / KQKN ngày / báo cáo 8A / báo cáo 55 đang ký, người bước 2 (đã có bước 1 ký)
  mở trang chi tiết ⇒ thấy "Trả về" (khối Hành động, nhóm nguy hiểm), nhập lý do ⇒ hồ sơ bị trả về, người bước 1 nhận chuông;
  người bước 1 / người ngoài / người đã ký không thấy nút. (2) chạy 20261234; Cài đặt → KPI → Trọng số: đặt tua 11/2026 = 7 cho 1
  nhóm ⇒ Lịch công cột Chuẩn người nhóm đó = 23, người khác 24 (tháng 30 ngày, tua 6); Bảng công cột + Excel cùng số; khớp "Chi
  tiết cách tính điểm" KPI. Đổi tháng / nhóm ở Cài đặt ⇒ ô số ngày hiện đúng giá trị đã lưu. (3) văn bản PDF chỉ Lãnh đạo ký ⇒ nút
  "Gửi phê duyệt", không vào màn mẫu; Lãnh đạo mở ký thấy QR + chữ ký + tên kéo được, PDF có QR đúng chỗ. (4) văn bản Bị trả về ⇒
  "Sửa thông tin" đổi Người phê duyệt (danh sách không có người ký bước), gửi lại ⇒ người mới nhận chuông + ký được.

## Cập nhật phiên 10 (2026-11-30) — GĐ10 đã code
- GĐ10 ĐÃ CODE, CHƯA commit, không migration (tsc + eslint sạch): `storage/page.tsx` báo cáo kỳ = đúng danh sách tab đang xem
  (`activeNgans` / `historyNgans`), Loại NL chọn nhiều, FilterBar 1 hàng; `_components/filter-bar.tsx` thêm prop `gridCols`
  (rule storage.md mục 19). GĐ7 chưa có kết quả test.
- Test tay GĐ10: (1) tab Đang hoạt động lọc Ký hiệu KT = TM + Trạng thái "Đang sản xuất" + Từ/Đến ⇒ PDF kỳ chỉ đúng các ngăn trên
  bảng; (2) tab Lịch sử lọc TM ⇒ chỉ ngăn Đã SX TM; (3) ngăn "Đang nhận" chưa có ngày kết thúc (nằm trong kỳ) vẫn vào PDF; (4) gõ
  ô tìm ra 0 ngăn ⇒ báo đỏ, không tải file; (5) chọn 2 loại NL cùng lúc ⇒ bảng + PDF gồm cả 2; đổi Mủ tạp ↔ Mủ nước ⇒ loại NL bị
  xoá chọn; (6) màn 1366 px: 6 ô lọc + 2 nút trên 1 hàng, không cắt chữ; 1024 px: 2 hàng gọn; 390 px: nút "Bộ lọc" thu gọn;
  (7) Điều xe / Sản lượng (dùng FilterBar grid) bố cục không đổi.

## Còn lại (theo thứ tự đã chốt)
Test GĐ7 + GĐ10 → commit. (Thứ tự cũ: Test GĐ6 → GĐ9 (Bảo trì / Đề nghị mua / Kho chỉ hiện dòng của mình, quyền view_all) → GĐ7 (nút Trả về ở 5 trang chi tiết, công
chuẩn Lịch công theo tua tháng, Văn bản chỉ Lãnh đạo ký ⇒ Lãnh đạo đặt QR) → GĐ10 (Kho nguyên liệu: báo cáo kỳ theo bộ lọc +
FilterBar 1 dòng).

## Prompt phiên sau
Đọc `.claude/plans/ban-giao-khac-phuc-2026-11-30.md` (mục "Cập nhật phiên 9" + "phiên 10"), kế hoạch gốc
`.claude/plans/ke-hoach-khac-phuc-2026-11-29.md`, rule 29, rule storage.md mục 19. Hỏi kết quả test GĐ7 (đã chạy migration 20261234
chưa) và GĐ10; sửa nếu lỗi. PASS hết ⇒ commit các GĐ chưa commit (3, 5, 6, 7, 8, 8b, 9, 10) và nhắc thứ tự migration production
20261229 → 20261234. Mỗi lần sửa: `npx tsc --noEmit` + eslint, bàn giao test tay, cập nhật rule.
