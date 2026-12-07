# Kế hoạch sửa sau test màn ký mobile + GĐ4 — 2026-12-06

Nguồn: kết quả test của người dùng (bước 1–14 trong `ban-giao-ky-so-mobile-gd4-2026-12-06.md`), ảnh `cung_cap_dl/8.jpg`,
`bug_1s.png`, `bug_1s2.png`, `bug_1s3.png`. Migration 20261246 ĐÃ CHẠY; lỗi `ReportSnapshotKind is not defined` người dùng đã tự sửa.
Trạng thái: ĐÃ CODE cả 6 lỗi (2026-12-06), tsc + eslint sạch, CHƯA commit — chạy migration 20261247 rồi test tay (mục cuối).

## Đã PASS (không làm gì thêm)
Bước 1, 2, 4, 5, 8, 9, 10, 11. Bước 14 chưa test (đang tắt thông báo).

---

## Lỗi 1 — Thanh zoom (− 100% + ⤢) không cần (bước 3)
**Xác nhận:** `SignZoomControls` đang render ở góc dưới phải 3 màn ký (Văn bản, ISO hàng loạt, Thực hiện ISO).
**Sửa:** bỏ render `SignZoomControls` ở cả 3 nơi (desktop lẫn mobile). Giữ: tự vừa bề ngang khi mở, chụm 2 ngón, Ctrl+lăn chuột.
File: `documents/[id]/page.tsx`, `iso/_components/iso-batch-sign-modal.tsx`, `iso/forms/[id]/page.tsx` (+ ghi rule 29 mục J).

## Lỗi 2 — Thực hiện ISO: người KHÔNG phải người ký bước 1 vẫn "Ký & Gửi" được (KB1, KB2, ảnh 8.jpg) — NGHIÊM TRỌNG
**Xác nhận (code thật, `iso/forms/[id]/page.tsx` ~3234–3240):**
```
const isStep1Signer = isDrafter || isNguoiTao
const canSignStep1 = isEditable && (isStep1Signer || userRole === "admin")
```
⇒ NGƯỜI TẠO (cnho) và MỌI ADMIN (luanto — ảnh 8.jpg là tài khoản T) đều thấy và bấm được "Ký & Gửi phê duyệt" dù bước 1 đã giao
cho Ryta. Chữ ký là của cá nhân — không ai ký thay được.
**Sửa:**
- `canSignStep1` = hồ sơ Nháp / Trả về VÀ người đăng nhập = người ký bước 1 (`firstStepSignerId`); chưa chọn bước ký ⇒ người tạo.
  Bỏ nhánh admin và nhánh người tạo khi đã có người ký bước 1 khác.
- Người tạo / admin không phải người ký bước 1 ⇒ không có nút ký; hộp hành động hiện dòng "Chờ <Ryta> ký bước 1".
- Kiểm thêm ở server `api/iso/forms/[id]/finalize` (action bước 1): người gọi phải = người ký bước 1 của `thu_tu_ky_json`
  (hiện route có kiểm không — đọc lại khi làm; thiếu thì thêm, trả 403).

## Lỗi 3 — Thực hiện ISO: mẫu vị trí phải CHỈ ĐỂ THAM KHẢO, mỗi hồ sơ phải cài đặt vị trí 1 lần (KB1, KB2, KB3)
**Xác nhận:** sau bản trước, nút chính dựa vào `templateExists` (mẫu của BIỂU MẪU có hay chưa, `mau_vi_tri`) — không có dấu xác nhận
theo TỪNG hồ sơ. Hệ quả đúng như người dùng thấy:
- KB1/KB2: biểu mẫu NMCB-QT01-F01 đã có mẫu ⇒ nút "Cài đặt vị trí" không hiện, "Ký & Gửi" sáng ngay; phải vào bằng "Xem mẫu vị trí ký".
- KB3: Ryta thay file sau Trả về ⇒ vẫn không bắt cài lại (không có gì gắn vị trí với file).
- Màn cài đặt ghi đè MẪU DÙNG CHUNG của biểu mẫu ⇒ 2 hồ sơ cùng biểu mẫu đang chạy song song sẽ đổi vị trí của nhau.
**Sửa (người dùng chốt: người tạo đã cài đặt ⇒ người ký bước 1 ký luôn, không cài lại):**
- Migration mới `20261247_iso_form_instance_sign_position.sql` (chạy tay TRƯỚC deploy): thêm vào `iso_form_instances`
  `vi_tri_ky jsonb` (bản chụp khung của hồ sơ này), `vi_tri_ky_xac_nhan_at timestamptz`, `vi_tri_ky_xac_nhan_boi uuid`,
  `vi_tri_ky_file_goc text`. Hồ sơ đã gửi / đã duyệt: đánh dấu đã xác nhận (không đổi luồng đang chạy).
- Màn `ky/mau-vi-tri` mở từ hồ sơ (`formInstanceId`): nạp `vi_tri_ky` của hồ sơ nếu có, không có thì nạp mẫu biểu mẫu làm GỢI Ý.
  "Xác nhận vị trí & Gửi đi" ghi `vi_tri_ky` + 3 cột xác nhận (file gốc = `draft_file_url` hiện tại) và — tuỳ người dùng — có lưu
  ngược thành mẫu biểu mẫu hay không (xem Câu hỏi 1). Vẫn gửi thông báo phân công cho người ký bước 1 như hiện nay.
- Trang chi tiết: "đã cài đặt" = `vi_tri_ky_xac_nhan_at` có VÀ `vi_tri_ky_file_goc = draft_file_url`. Thay file ⇒ tự hết xác nhận.
  - Chưa cài đặt: nút chính "Cài đặt vị trí ký" (người tạo / người ký bước 1; khoá tới khi chọn đủ người ký). Không có nút Ký.
  - Đã cài đặt: người ký bước 1 thấy "Ký & Gửi"; người tạo thấy "Chờ … ký bước 1" + nút phụ "Chỉnh lại vị trí".
  - Bỏ hẳn nhánh `templateExists` làm điều kiện ký (chỉ dùng để gắn nhãn "có mẫu gợi ý").
- Modal ký (mọi bước) đọc khung từ `vi_tri_ky` của hồ sơ trước, không có mới đọc `mau_vi_tri` (hồ sơ cũ).
- Server `finalize` cũng từ chối bước 1 khi PDF mà hồ sơ chưa xác nhận vị trí cho đúng file (409).

## Lỗi 4 — Màn ký Thực hiện ISO: QR biến mất sau ~1 giây, PDF sau ký mất QR, tên nhảy khỏi khung (KB1, KB3; không đều)
**Xác nhận nguyên nhân (đọc `SignPlacementModal`, `iso/forms/[id]/page.tsx` 643–1087):**
1. Effect nạp PDF + mẫu có dependency `userChucVu` (và factoryId, …). Chức vụ người ký tải xong SAU khi modal mở ⇒ effect CHẠY LẠI
   lần 2 khi lần 1 đang chạy. Lần 1 đã `setCurrentPage(2)` (trang có khung ký của mẫu); lần 2 vẽ lại TRANG 1 nhưng KHÔNG đặt lại
   `currentPage = 1` ⇒ canvas hiện trang 1 mà state nghĩ đang ở trang 2 ⇒ khối QR (chỉ vẽ khi `currentPage === 1`) biến mất — đúng
   ảnh bug_1s → bug_1s2 (trang 1, "1/2", QR mất; thumbnail vẫn ghi QR).
2. Lần 2 đặt lại toàn bộ vị trí mặc định (`setQrState/setNameState… mặc định`) rồi mới áp mẫu; 2 lần `page.render()` chạy chồng trên
   CÙNG 1 canvas (renderPdfPage không huỷ lượt cũ) ⇒ pdf.js có thể ném lỗi ⇒ `applyTemplate` rơi vào catch giữa chừng ⇒ có khi tên
   giữ vị trí mặc định / khung mẫu của lần 1 ⇒ tên đóng dấu lệch khỏi khung; QR toạ độ lệch ⇒ PDF không có QR. Thứ tự 2 lượt phụ
   thuộc mạng ⇒ lỗi lúc có lúc không (đúng như người dùng thấy: lần test lại thì đúng).
3. Màn hình hiện vị trí MẶC ĐỊNH trước rồi mới nhảy sang vị trí mẫu (cái "1 giây").
**Sửa:**
- Chỉ nạp khi đủ dữ liệu (factoryId, tên, chức vụ đã tải xong); bỏ `userChucVu`/`userStaffTitles` khỏi dependency của việc tải PDF
  (chức vụ chỉ cập nhật CHỮ của khối chức vụ, không dựng lại cả màn). Mỗi lượt nạp có số thứ tự, lượt cũ bị bỏ.
- `renderPdfPage` huỷ lượt render đang chạy (`renderTask.cancel()`) + luôn đặt `currentPage` theo trang vừa vẽ.
- Che canvas bằng lớp "Đang nạp vị trí ký…" tới khi áp mẫu xong — không còn hiện vị trí mặc định rồi nhảy.
- QR gắn trang theo mẫu (`so_trang` của khung QR), không cố định trang 1; vẽ + gửi `qrPage` đúng trang đó.
- Trước khi gửi bước 1: kiểm QR nằm trọn trong trang và tên/chữ ký nằm trong khung (đã kẹp) — sai ⇒ báo lỗi, không ký.
- Server `finalize` bước 1 PDF: thiếu QR hợp lệ ⇒ từ chối (không đóng dấu file thiếu QR).
- Kiểm bằng script tạm: giả lập 2 lượt nạp chồng nhau, xác nhận state cuối = mẫu.

## Lỗi 5 — Không có lối vào trang ngày `/dashboard/product/day/<ngày>` (bước 8–11)
**Xác nhận:** lối vào duy nhất trên danh sách là icon con mắt ở dòng NGÀY, nhãn "Xem Phiếu thành phẩm của ngày" — không ai biết đó là
nơi ký F11/F12. Hub màn quét chỉ có 1 link chữ nhỏ trong thanh xem trước.
**Sửa:**
- Dòng ngày ở Thành phẩm: con mắt đổi nhãn "Xem / ký báo cáo ngày (F09 · F11 · F12)"; thêm chip trạng thái ký F11/F12 của ngày
  (Chờ ký / Đã ký / Trả về) — bấm chip mở thẳng trang ngày ở tab tương ứng (`?tab=f11`).
- Hộp "Phê duyệt ca sản xuất" (ShiftLockModal): khi ngày đã phê duyệt đủ ca, thêm nút "Mở trang ngày để ký F11 / F12".
- Hub màn quét + thanh xem trước Báo cáo ngày: nút rõ "Gửi ký F11 / F12" (mở trang ngày đúng tab).
- Chuông Thành phẩm (bước 14) đã trỏ trang ngày — giữ.

## Lỗi 6 — Link dấu bảo chứng F09 / F01-F02 dẫn vào trang chi tiết thay vì trang xác thực (bước 12, 13)
**Xác nhận:** dấu dẫn tới `/dashboard/product/day/<ngày>` và `/dashboard/attendance/sheet/<id>` (cần đăng nhập, trang làm việc).
Module khác dẫn tới trang xác thực CÔNG KHAI: `/sign-verify/<id>` (ký số dùng chung), `/van-ban-verify/<id>` (Văn bản).
**Sửa:** trang xác thực công khai mới `/xac-thuc-ban-cung/<mã>` (cùng phong cách `/sign-verify`): loại phiếu + mã tài liệu, ngày,
"Phiếu được xác nhận nhập kho bởi …" / "Phiếu đã được duyệt bởi …" + giờ, thời điểm lưu bản cứng, mã SHA-256, trạng thái (còn hiệu
lực / đã có bản mới sau khi hủy phê duyệt), nút "So khớp file" (chọn file PDF trên máy ⇒ tính SHA-256 trong trình duyệt và so).
- Mã trong link = mã ngẫu nhiên sinh TRƯỚC khi dựng PDF và lưu cùng bản cứng (cột mới `verify_token` ở
  `product_shift_report_snapshots` và `attendance_sheet_snapshots` — cùng migration 20261247). Không lộ dữ liệu nghiệp vụ khác.
- API công khai `GET /api/public/snapshot-verify/<mã>` (service role, chỉ trả các trường trên, giới hạn tần suất như `/tb`).
- Bản cứng đã lưu trước bản sửa này giữ link cũ (bất biến).

---

## Thứ tự làm
Lỗi 2 → 4 → 3 (+ migration) → 1 → 5 → 6. Kiểm `npx tsc --noEmit` + `npx eslint <file>`; không `npm run build`.
Migration 20261247 đưa người dùng duyệt nội dung trước khi chạy. Bàn giao theo rule 29 mục E, cập nhật rule 20, 06, 31, 29.

## Người dùng đã chốt (2026-12-06)
1. Vị trí cài cho 1 hồ sơ: LƯU RIÊNG cho hồ sơ (`vi_tri_ky`) VÀ lưu thành mẫu gợi ý của biểu mẫu (phiên bản mới `mau_vi_tri`).
   Hồ sơ mới mở ra đã đặt sẵn, vẫn phải bấm xác nhận; hồ sơ đang chạy song song không bị đổi theo (đọc `vi_tri_ky` riêng).
2. Ảnh 8.jpg: hiển thị + chức năng như module ISO — bước tạo / ký bước 1 CHỈ người ký bước 1 thấy nút ký (không có Trả về);
   từ bước 2 trở đi nút Trả về (nhãn "Từ chối" theo rule 29 mục I) sáng cho người đang tới lượt ký, cả hộp hành động lẫn thanh đáy mobile.
   Kiểm lại `canReturn` (đã có `buocHienTai > 0`) + hồ sơ kiểu cũ (Cấp 1/2) cho đúng như ISO.

## Hướng dẫn test tay (sau khi chạy 20261247)
1. Màn ký Văn bản / ISO / Thực hiện ISO: không còn thanh − 100% +; chụm 2 ngón vẫn phóng / thu.
2. KB1 lặp lại: cnho tạo NMCB-QT01-F01, chọn Ryta bước 1, Luanto phê duyệt → cnho thấy nút chính "Cài đặt vị trí ký" (không có
   Ký & Gửi). Luanto (admin) mở hồ sơ Nháp → không có nút ký, thấy "Chờ Ryta ký bước 1".
3. cnho bấm "Cài đặt vị trí ký" → (mẫu cũ hiện sẵn làm gợi ý) → Xác nhận & Gửi đi → về trang: cnho thấy "Chờ Ryta…" + nút phụ
   "Chỉnh lại vị trí ký".
4. Ryta đăng nhập → bấm Ký & Gửi ngay (không cài lại) → màn ký mở thẳng đúng vị trí (KHÔNG thấy vị trí mặc định rồi nhảy), QR ở
   trang của khung QR, đi qua đủ các trang có QR / khung ký mới bấm Ký được → PDF sau ký có QR + tên trong khung. Thử 3–4 lần.
5. KB3: Luanto Từ chối (nút có ở bước 2, cả thanh đáy mobile) → Ryta thay file → trang bắt "Đã thay file — cần cài đặt lại vị trí
   ký" → cài lại → ký.
6. 2 hồ sơ cùng biểu mẫu: hồ sơ A đặt khung lệch, hồ sơ B cài khác → mở lại màn ký A vẫn đúng vị trí của A.
7. Thành phẩm: ngày đã phê duyệt đủ ca có chip F11 / F12 → bấm mở trang ngày đúng tab; hộp Phê duyệt ca có nút "Mở trang ngày để
   ký F11 / F12"; thanh xem trước Báo cáo ngày có 2 nút "Gửi ký F11", "Gửi ký F12".
8. Hủy phê duyệt 1 ca rồi phê duyệt lại → mở Phiếu thành phẩm (bản cứng MỚI) → bấm dấu "✓ Phiếu được xác nhận nhập kho bởi…" →
   trang "Xác thực bản cứng" (không cần đăng nhập): người xác nhận, giờ, SHA-256, "Bản cứng hợp lệ"; chọn đúng file PDF vừa tải ⇒
   "trùng khớp"; chọn file khác ⇒ "KHÔNG trùng". Hủy phê duyệt lại ⇒ trang báo "không còn hiện hành".
9. F01/F02 bản cứng mới (duyệt đủ phiếu ca, mở tab Phiếu TKSX lần đầu) → bấm dấu "Phiếu đã được duyệt bởi…" → cùng trang xác thực.
