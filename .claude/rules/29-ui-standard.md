# QUY CHUẨN GIAO DIỆN MODULE — BẮT BUỘC (2026-10-14)

File này là nguồn DUY NHẤT cho bố cục danh sách / dòng xổ / trang chi tiết / thao tác. Khi đụng
vào BẤT KỲ module nào có danh sách hoặc trang chi tiết, tự áp dụng đủ checklist dưới đây — không
chờ người dùng nhắc. Mẫu tham chiếu đã chạy: Bảo trì (`maintenance/records/[id]`), Điều xe
(`dispatch/page.tsx`). Chi tiết component: rule 05.

## A. Danh sách & Cân chỉnh bố cục
1. Banner `PageHeaderBanner` màu module; vùng module bọc `moduleThemeClass(theme)`; tab
   `SegmentedTabs`; KPI `StatGrid`/`StatCard`; bộ lọc `FilterBar layout="grid"`.
2. **Cân chỉnh Header & Action (Desktop & Mobile)**:
   - Các trường header và các action luôn phải cân chỉnh vừa vặn với desktop hoặc mobile, không lệch trái, lệch phải hoặc xuống dòng vô điều kiện.
   - Header bảng và ô dữ liệu bên dưới phải gióng hàng đồng nhất: văn bản căn trái, số liệu căn phải, cột thao tác/mũi tên căn phải.
   - Ô tìm kiếm và các action trong thanh lọc/header phải có kích thước vừa vặn (`w-full sm:w-72` hoặc `sm:w-80`), không để ô tìm kiếm phình to chiếm hết diện tích làm xô lệch hoặc đẩy các bộ lọc/nút bấm xuống dòng vô lý trên desktop.
3. Bảng `enterprise-table dense` trong `ResponsiveTableWrapper`. Trạng thái CHỈ qua `StatusBadge
   domain=…`; ký duyệt CHỈ qua `SignStatusBadge`.
4. **Dòng có chi tiết con ⇒ `ExpandableRow`** (phiếu có chuyến, biên bản có thiết bị, ngày có lô…):
   mũi tên XUỐNG ở ô CUỐI (sau cụm thao tác, `endCell`), bấm dòng mở/thu, mũi tên KHÔNG chuyển
   trang, header cột cuối `ExpandHeaderCell`, có `ExpandAllToggle` trên bảng, chi tiết = bảng con
   `enterprise-table dense`. Không có con ⇒ `canExpand={false}`. Ô có nút riêng (mã, badge ký) phải
   `stopPropagation`.
5. Cột cuối "Thao tác" — `IconActionGroup` + `RowAction`:
   - Hiển thị tự nhiên ở cuối dòng, KHÔNG ghim cố định (`position: sticky`) trên cả Desktop lẫn Mobile.
   - Kết hợp với khai báo `min-w-[...]` phù hợp (`min-w-[640px]` đến `min-w-[980px]`) trên `enterprise-table dense` trong `ResponsiveTableWrapper` để bảng cuộn ngang tự nhiên, tuyệt đối không để cụm nút thao tác đè lên nội dung các cột dữ liệu.

## B. Thao tác (từ điển `action-registry.ts`) — một icon = một nghĩa
Thứ tự: [Ký ngay] → **view** `Eye` → signed `FileCheck2` → download `Download` → draft `FileText` /
print `Printer` → riêng module → edit `Pencil` → copy `Copy` → delete `Trash2`.
- **Con mắt (`view`): BẮT BUỘC mở trang/khung xem CHI TIẾT (Detail View) có kèm nhúng file PDF** (`DocViewer`), không bao giờ mở file tải về riêng lẻ hay mở form sửa:
  + Nếu đã gửi ký duyệt / có file ký: nhúng file PDF đã ký.
  + Nếu chưa gửi ký duyệt (hoặc đang là bản nháp): BẮT BUỘC render bản xem trước PDF chưa ký duyệt (qua `loadBytes` dựng PDF trực tiếp trong trình duyệt).
- `signed` = xem file ĐÃ KÝ trong tab mới qua route token (mục D). `download` = tải đúng tên.
- `draft`/`print` = bản CHƯA ký — CHỈ hiện khi chưa có file ký.
- Sửa/Xoá: giữ nguyên điều kiện quyền + chủ sở hữu + khoá sau ký của module; không hiện khi chưa
  tải xong trạng thái ký.

## C. Trang chi tiết (chuẩn 70/30)
- `DetailPageHeader`: quay lại, eyebrow (loại chứng từ), tiêu đề, `code` (mã), chip phụ; actions:
  có file ký ⇒ "Xem file ký" + "Tải file ký", chưa có ⇒ "Xuất/In bản chưa ký"; "Chỉnh sửa" theo quyền;
  `HeaderQr` nếu bản ghi có URL riêng.
- `DetailSplitLayout` (`mobileTab` "doc"/"info", mặc định "info"):
  - Cột trái: có file ký ⇒ `SegmentedTabs` ["File đã ký" | "Nội dung"], tab file = **`DocViewer`
    nhúng PDF** (`active = (isDesktop || mobileTab==="doc") && !modal ký đang mở`, `key=fileHienTai`);
    không có file ⇒ chỉ nội dung (bảng `enterprise-table dense`).
  - Cột phải: `StatusSummaryBar` (+ `SignStatusBadge chipOnly`) → `SignActionBox` (primary DUY NHẤT:
    Ký ngay / Sửa & ký lại / Gửi ký duyệt; secondary: thao tác phụ; danger: huỷ/xoá) →
    `InspectorCard` "Tiến trình ký" (`TimelineSteps` + `TimelineProgress`) → thẻ tổng hợp (`MetaList`).
- Hộp xác nhận + modal ký phải render ở CẢ danh sách lẫn chi tiết (tách thành node dùng chung).

## D. File đã ký — xem & tải
- Xem: `openSecureFile('/api/signing/requests/{yeuCauId}/file-url?view=1&name=<tên>')` → route
  `/api/files/view/<token>/<tên>` (token 120s, `Content-Disposition: inline` đúng tên; file >4MB tự
  302 về Signed URL). KHÔNG href thẳng `fileHienTai` (lưu ra `v4.pdf`).
- Tải: `buildStorageDownloadUrl(fileHienTai, tên)` hoặc `…/file-url?download=1&name=…`.
- `DocViewer` endpoint = `/api/signing/requests/{yeuCauId}/file-url` (không tham số).
- Tên file: "<Loại chứng từ> <mã>" (vd "Biên bản DX-…", "Phiếu điều xe ĐX-…").

## D2. QR trên phiếu + Quét QR ở ô tìm (2026-10-14)
- Mọi phiếu PDF có URL riêng ⇒ in QR **GÓC PHẢI TRÊN** trang đầu (không bao giờ góc trái), không
  đè tiêu đề/dòng chữ đầu trang. QR trỏ trang chi tiết trong app (chưa đăng nhập → `/login?next=`).
  Đã áp: Bảo trì, Đề nghị mua (có từ trước), Kiểm nghiệm (`buildQualityKqknLookupUrl` →
  `/dashboard/quality/{ngay_kn}`), Điều xe (`buildDispatchEntryLookupUrl` →
  `/dashboard/dispatch?entry={id}`, trang danh sách tự mở chi tiết). PDF đã ký trước đó bất biến.
- Ô tìm của danh sách có nút **Quét QR** (`QrScanner` qua `next/dynamic ssr:false` +
  `createPortal` ra `document.body`, mirror `maintenance/history`). Quét ra URL phiếu ⇒ lọc/mở đúng
  phiếu; ra chuỗi khác ⇒ đưa vào ô tìm.

## E. Bàn giao mỗi lần sửa (bắt buộc cuối phiên)
1. Liệt kê việc đã làm theo file. 2. Hướng dẫn test tay (từng bước, kết quả mong đợi). 3. Việc còn
lại / lệch chuẩn đã thấy. 4. Prompt bàn giao cho phiên sau (đọc rule 29 + phần còn lại).
Kiểm tra: `npx tsc --noEmit` + `npx eslint <file>` — không `npm run build`.

## F. Tình trạng áp dụng (cập nhật 2026-10-27 — lộ trình U8–U14 ở `.claude/plans/ke-hoach-dong-bo-ui-toan-app.md`)
| Module | Danh sách | Dòng xổ | Chi tiết 70/30 + PDF | Xem file token | QR phiếu + Quét QR |
|---|---|---|---|---|---|
| Bảo trì | ✅ | Lý lịch ✅ · Biên bản ✅ · Tổng quan ✅ | ✅ (+ bản chưa ký nhúng) | ✅ | ✅ (quét ở Lý lịch) |
| Điều xe | ✅ (cột Duyệt inline, GĐ8) | ✅ | ✅ (PDF dựng tại chỗ, dấu duyệt) | ✅ (chỉ phiếu ký số cũ) | ✅ |
| Kiểm nghiệm | ✅ | ✅ (ngày → lô → số liệu mẫu) | ✅ `/dashboard/quality/[date]` | ✅ | ✅ (tab Xếp hạng) |
| Đề nghị mua | ✅ | ✅ (dòng vật tư) | ✅ (+ bản chưa ký nhúng khi Nháp) | ✅ | ✅ (Đã tích hợp Quét QR ở ô tìm) |
| Sản lượng | ✅ StatusBadge (cảnh báo/nguồn) + ListState + bảng Thống kê chuẩn; Converter theme + banner; cột Duyệt SL inline (GĐ8b) | ✅ (ngày → xe / chuyến) | ✅ `/dashboard/output/day/[date]` (PDF ngày A4 ngang nhúng loadBytes, dấu duyệt) | — | ✅ QR góc phải trên PDF ngày + Quét QR ở ô tìm |
| Văn bản | (Doc-UI riêng) | ✅ tiến trình ký | ✅ | ❌ (lưu tên object) | — |
| ISO tài liệu | (Doc-UI riêng) | ✅ hồ sơ con | ✅ | ❌ (lưu tên object) | — |
| Xuất hàng | ✅ | ✅ (xe + lô gán + chỉ tiêu + KH được cấp) | ✅ `/dashboard/export/[id]` (PDF nhúng loadBytes) | — | ✅ (quét QR EUDR + quét QR kiện lên xe) |
| Kho vật tư (Nhập/Xuất/Chuyển) | ✅ | ✅ (dòng vật tư của phiếu) | ✅ `/dashboard/inventory/document/[type]/[id]` (PDF A5 nhúng loadBytes) | — | ✅ (QR phiếu mới + nhận QR cũ `?documentId=`) |
| Thành phẩm | ✅ theme + StatusBadge lot + StatGrid + FilterBar grid | ✅ (ngày → ca → lô, DateGroupRow) | ✅ chi tiết NGÀY `/dashboard/product/day/[date]` (F09 nhúng, con mắt dòng ngày) + chi tiết lô `/dashboard/product/lot/[id]` (link mã lô) | — | QR góc phải trên PDF lô + ✅ Quét QR ở ô tìm (nhãn kiện / trang lô) |
| Kho nguyên liệu | ✅ theme + StatusBadge storage + SegmentedTabs + StatGrid + FilterBar grid; tab Lịch sử `enterprise-table dense` | ✅ (bảng ngăn, ExpandableRow) | ✅ `/dashboard/storage/[id]` (PDF F03 nhúng loadBytes) | — | QR có sẵn trên PDF (trỏ trang công khai `/storage`) + ✅ Quét QR ở ô tìm (mở chi tiết ngăn) |
| Kho thành phẩm | 🟡 theme orange | — (sơ đồ kho) | — | — | — |
| Kiểm soát quá trình | ✅ theme teal + SegmentedTabs + banner mọi tab + StatGrid + FilterBar grid + enterprise-table | ✅ (phiếu đo → dòng đo) | ✅ `/dashboard/process/measurements/[id]` (PDF A4 nhúng loadBytes) | — | ✅ QR góc phải trên PDF + Quét QR ở ô tìm |
| Kho vật tư — Thẻ kho/Sổ chi tiết/Tổng quan | ✅ theme amber (shell) + SegmentedTabs + StatGrid + FilterBar grid + enterprise-table + StatusBadge + ListState (U10) | — (báo cáo phẳng) | con mắt Sổ chi tiết → chi tiết phiếu | — | — |
| Chấm công | ✅ theme mint + SegmentedTabs + StatGrid + FilterBar grid (tab Phiếu điểm danh) | ✅ (phiếu ngày → các phần) | 🟡 `/dashboard/attendance/sheet/[id]` chỉ nội dung, PDF F01/F02 ở C7 | — | QR điểm danh dán tại ca (Cài đặt) |
| KPI | ✅ U11 (2026-11-28): banner violet dịu mọi trang + SegmentedTabs + StatusBadge kpi_* + enterprise-table (máy tính) / hàng gọn (điện thoại) + ListState | ✅ (việc → người thực hiện · việc định kỳ → mô tả · khiếu nại → nội dung) | 🟡 chi tiết việc / vị trí 5S chia 3:2 (không PDF) | — | ✅ Quét QR tem vị trí 5S ở ô tìm |
| Ghi chú | 🟡 banner rose, FilterBar không grid (giữ thẻ pastel) — U12 | — | — | — | — |
| Chất lượng phân tích / Báo cáo | ❌ `<h1>` thường — U13 | — | — | — | — |
| EUDR / Customer portal / Cài đặt | 🟡/❌ — U14 | — | — | — | — |
| Bản đồ / Dashboard | Không áp đủ rule 29 (màn đặc thù) | — | — | — | — |

## G. Bản CHƯA ký trong khung xem nhúng (2026-10-14)
Chưa gửi ký ⇒ tab "Bản xem trước (chưa ký)" dựng PDF ngay trong trình duyệt: `DocViewer`
nhận `loadBytes={() => build…DraftPdfBytes(...)}` + `sourceKey` (đổi để dựng lại; `endpoint` bỏ
trống). Chỉ dựng khi ĐÃ tải xong trạng thái ký và chắc chắn chưa có yêu cầu ký (lỗi tải ⇒ không
dựng). Hàm dựng: `buildMaintenanceDraftPdfBytes(bundle,…)`, `buildDispatchEntryDraftPdfBytes`,
`buildQualityKqknDraftPdfBytes` — cùng nội dung nút "In/Xuất PDF chưa ký".

## H. Trả về ngay ở trang chi tiết (GĐ7, 2026-11-30, chờ test tay)
Hook `src/app/dashboard/_components/use-signing-return.tsx` (`useSigningReturn({ yeuCauId, userId, onReturned })`): tự đọc
`yeu_cau_ky` + `nguoi_ky` theo yêu cầu; `canReturn` mirror màn ký `ky/[id]` (đang luân chuyển, tôi có tên, chưa ký, có người ký
trước đã ký); trả `action` (đưa vào `danger` của `SignActionBox`) + `dialog` (`ReasonConfirmDialog`, lý do bắt buộc, POST
`/api/signing/return-request`). Đã gắn: Bảo trì, Đề nghị mua, Kiểm nghiệm ngày, Báo cáo định mức, Báo cáo kho theo ngày. Hook gọi
TRƯỚC mọi `return` sớm của trang. Trang chi tiết mới có ký số ⇒ dùng hook này, không tự viết lại điều kiện.

## I. Chuẩn màn ký số (GĐ3, 2026-12-06, chờ test tay)
Áp cho Văn bản, ISO tài liệu (ký hàng loạt), ISO Thực hiện hồ sơ, màn ký chung `ky/[id]` (Bảo trì / Điều xe / KN / ĐNMVT…).
- Luồng: bấm "Ký / Phê duyệt" ⇒ VÀO MÀN KÝ đọc tài liệu + xê dịch khung ⇒ bấm "Ký" ⇒ hộp PIN (`PinDialog`, z-[60] trên màn ký;
  Enter = ký). Đã bỏ bước nhập PIN TRƯỚC khi xem tài liệu ở Văn bản + Thực hiện hồ sơ. Server vẫn kiểm PIN khi ký.
- Màn ký có nút trả lại ngay trong chân màn: "Trả về" (Văn bản, `ky/[id]`), "Từ chối" (ISO). Nút ngoài trang chi tiết giữ nguyên.
  Tên thống nhất: ISO (tài liệu + Thực hiện hồ sơ) = "Từ chối"; module khác = "Trả về".
- Mọi hộp lý do trả về / từ chối dùng `ReasonConfirmDialog` (Enter gửi, Shift+Enter xuống dòng, Esc thôi; prop `error` hiện lỗi máy chủ).
- Chân màn ký MỘT hàng ở mọi khổ: mobile ẩn chữ phụ / nút Hủy (đã có nút đóng trên thanh tiêu đề), nút chính ghi "Ký".
- Trang chi tiết mobile: `MobileSignBar` (`doc-ui/mobile-sign-bar.tsx`) ghim ở đáy cả 2 tab "Tài liệu / Ký duyệt", chia đôi
  [Trả về / Từ chối | nút ký] khi có quyền trả lại. `DetailSplitLayout` nhận `mobilePrimary` + `mobileDanger={pickReturnAction(danger)}`;
  `SignActionBox mobileDocked` ẩn 2 nút đó dưới `lg` (CHỈ đặt ở đáy, không trùng trong hộp — sửa sau test production 2026-12-06).
  Đã gắn: Văn bản, ISO tài liệu, Thực hiện hồ sơ, Bảo trì, Đề nghị mua, Kiểm nghiệm ngày.
- Icon mắt bật/tắt tên / chức vụ / tiền tố: góc PHẢI TRÊN, ra ngoài khung (`-top-3.5 -right-3.5`, tròn 24px nền trắng);
  núm co giãn giữ góc phải dưới.

## J. Màn ký trên mobile — sửa sau test GĐ3 (2026-12-06, chờ test tay)
- Trang chi tiết mobile mặc định tab "Tài liệu" (`DetailSplitLayout` + mọi trang tự giữ `mobileTab`).
- `MobileSignBar` phải nằm CUỐI trang (phần đệm h-16) — ISO tài liệu từng đặt sau thanh tab ⇒ khoảng trống.
- Chân màn ký: `SignFooterActions` nhận `onReturn` + `returnLabel` ⇒ mobile lưới 3 ô đều [Trả về/Từ chối · Hủy · Ký]; bước không
  trả lại được ⇒ ô đầu mờ (giữ bố cục). Áp Văn bản, Thực hiện ISO, ISO hàng loạt (Xem tiếp lên dòng trên), `ky/[id]`.
- Phóng to / thu nhỏ: `doc-ui/sign-zoom.tsx` (`useSignZoom`: vừa bề ngang, pinch 2 ngón, Ctrl+lăn; `SignZoomFrame` scale CSS;
  `SignZoomControls` −/%/+/vừa màn hình). Mọi `<Draggable>`/`<Resizable>` trong trang phải `scale={zoom}`; handler tự viết lấy
  clientX thì chia zoom. Đã áp Văn bản, Thực hiện ISO, ISO hàng loạt. `ky/[id]` chưa (trang đã vừa bề ngang).
- `ReasonConfirmDialog` theo dõi `visualViewport` ⇒ bàn phím không che ô lý do.
- (Sau test 2026-12-06) KHÔNG hiện thanh − % + ở màn ký — chỉ tự vừa bề ngang, chụm 2 ngón, Ctrl+lăn (`SignZoomControls` không dùng).

## K. Bản cứng + dấu bảo chứng cho phiếu Duyệt / Ghi sổ (2026-12-07, chờ chạy migration 20261249 + test tay)
Áp cho Điều xe (phiếu ngày), Sản lượng ngày, Xuất hàng (đơn), Kho vật tư (Nhập / Xuất / Chuyển) — cùng cơ chế F09 / F01-F02.
- Migration `20261249_approval_snapshots.sql` (**chạy tay TRƯỚC deploy**): bảng bất biến `approval_snapshots` (loai, nguon_id,
  approval_key, su_kien, sha256, verify_token), bucket private `approval-snapshots`, cột `export_orders.approved_by_name`.
- Lõi `src/lib/approval-snapshots/`: `types.ts` (thuần), `source.ts` (server: đọc trạng thái duyệt THẬT + sự kiện + dấu vân tay nội
  dung `version` ⇒ `computeApprovalKey`), `actions.ts` ("use server": state / prepare upload / finalize tự tính SHA-256 / signed URL,
  quyền = quyền xem module), `client.ts` `resolveApprovedPdf({ loai, nguonId, fileName, localEvents, build(events, verifyToken) })`.
- Quy tắc: đã duyệt (Chuyển kho: đã ghi sổ) ⇒ lần mở / tải đầu sinh bản cứng, các lần sau mọi người nhận ĐÚNG bản đó. Huỷ duyệt /
  duyệt lại / sửa nội dung sau duyệt (vd KL điều xe ghi ngược, sửa đơn xuất) ⇒ approval_key đổi ⇒ bản mới; bản cũ trang xác thực báo
  "không còn hiện hành". Lỗi lưu không chặn xem (toast vàng, PDF dựng lại không link).
- Dấu: Điều xe / Sản lượng giữ chữ "✓ Phiếu được duyệt bởi …" + link; Xuất hàng "✓ {Tên} đã duyệt vào lúc dd/mm/yy hh:mm:ss" dưới
  khối ký; Phiếu kho: cột Thủ kho = tên người ghi sổ + dấu 🖊 "… đã ghi sổ vào lúc …", cột BGĐ = tên người duyệt + dấu ✓ (vẽ bằng nét:
  `drawStampEventPdf`, `linkStampPdf` trong `pdf-approval-stamp.ts`).
- Danh sách Sản lượng / Điều xe: tải PDF của ngày / phiếu ĐÃ DUYỆT luôn là bản cứng toàn bộ dữ liệu (không theo bộ lọc).
- Trang `/xac-thuc-ban-cung/<mã>` (API `snapshot-verify`) có nhánh thứ 3 tra `approval_snapshots`, liệt kê từng sự kiện ghi sổ / duyệt.
- Chưa làm: đẩy 4 loại phiếu này sang "Phiếu hệ thống" ISO; trang in HTML kho (`/dashboard/inventory/print`) chưa có dấu.
- Sau test 2026-12-08: dấu luôn có link — có mã bản cứng ⇒ `/xac-thuc-ban-cung/<mã>`, chưa có ⇒ trang chi tiết phiếu
  (`linkStampPdf(…, fallbackUrl)`, `appAbsoluteUrl`). Migration chưa chạy ⇒ toast vàng "Chưa bật lưu bản cứng…". Test localhost
  2026-12-08 không thấy link vì 20261249 CHƯA CHẠY (DB chưa có bảng / bucket / cột).

## L. Thẻ "Tệp tài liệu" dùng chung (2026-12-15, chờ test tay)
`src/app/dashboard/_components/doc-ui/doc-file-card.tsx` (`DocFileCard`): tiêu đề + badge định dạng; trống = vùng chọn / kéo thả gọn
+ gợi ý; có file = dòng file (ô đuôi, tên, ghi chú) + nút Xem · Thay file · Gỡ (tuỳ prop); `children` cho phần riêng (vị trí ký, Tự
chuyển PDF, hồ sơ con). Thẻ KHÔNG tự tải lên — trang nhận file qua `onPick`.
- Vị trí: CỘT PHẢI. Màn tạo / sửa: thẻ đầu cột phải bằng lưới 3 khối `lg:grid-cols-3 lg:grid-rows-[auto_1fr]` (thẻ `col-start-3
  row-start-1`, form `col-span-2 row-span-2`, phần còn lại `col-start-3 row-start-2`) ⇒ mobile thẻ lên ĐẦU trang (tên file tự điền
  form), không render trùng. Màn chi tiết: sau Trạng thái + Hành động ký.
- Đã áp: Tạo/sửa tài liệu ISO (`renderMainFileCard`), Thực hiện hồ sơ ISO ("Tệp hồ sơ"), Soạn thảo văn bản, Upload văn bản ký tay.

## M. Bộ chọn dây chuyền Mủ tạp | Mủ nước dùng chung (2026-12-19, chờ test tay)
`doc-ui/line-tabs.tsx` (`LineTabs`): đặt NGAY DƯỚI banner; 2 nút bằng nhau (mobile trải đủ bề ngang, desktop 28rem), nút chọn nền
đặc (Mủ tạp emerald, Mủ nước teal), `counts` / `labels` / `hints` tuỳ chọn; `trailing` = tab chế độ xem (Danh sách / Thống kê…) cùng
hàng bên phải trên desktop, xuống dòng trên mobile. Đã áp: Sản lượng, Điều xe, Kho nguyên liệu (bỏ thẻ "Dây chuyến" trên banner, nhánh
Mủ nước truyền qua prop `lineTabs` của `LatexStorageView`), Kho thành phẩm (KHO 1/KHO 2 ra khỏi banner, nhãn "Kho 1 · Mủ tạp"; bỏ `p-4`
thừa ở gốc trang), Thành phẩm, Dự đoán số lô, Phiếu điểm danh. Module mới có 2 dây chuyền ⇒ dùng `LineTabs`, không tự vẽ nút.
