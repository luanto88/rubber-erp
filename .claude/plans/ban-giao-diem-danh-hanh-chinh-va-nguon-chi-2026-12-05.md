# Bàn giao 2026-12-05 — (1) Điểm danh tổ hành chính + "Xoá hết việc" · (2) Nguồn chi Công ty / Nhà máy

Đã xong trước đó: commit `1362188` (đã push main) — phiếu điều chỉnh ĐNMVT tách dòng / đổi mã + giá tham
chiếu mã mới, `UnitCombobox` (ĐVT gợi ý), tắt nhanh thông báo, ghi chú đính kèm tệp. Migration 20261240–20261242
ĐÃ CHẠY production. Migration kế tiếp còn trống: **20261243**.

Hai phần dưới làm ở 2 phiên riêng (hoặc lần lượt). Mỗi phần: chỉ tự kiểm `npx tsc --noEmit` + `npx eslint <file>`,
cuối phiên bàn giao theo rule 29 mục E, cập nhật rule liên quan + CLAUDE.md "Việc còn treo".

---

## PROMPT PHIÊN A — Điểm danh ca: tổ hành chính + "Xoá hết việc"

```
Đọc .claude/plans/ban-giao-diem-danh-hanh-chinh-va-nguon-chi-2026-12-05.md mục "Phần A" và rule 31
(.claude/rules/31-attendance-module.md, các mục A2, A4/A4b, Đợt 2 GĐ1). Thực hiện Phần A, không migration
nếu không thật cần. Trước khi code, kiểm DB thật (chỉ đọc, script node --env-file=.env.local) cấu hình
attendance_units của Tổ Vệ sinh – Tạp vụ (code, day_chuyen, loai, phan_ca, khung_mac_dinh) và
attendance_qr_points.unit_codes có chứa tổ này không; báo lại tôi trước khi sửa nếu khác giả định.
```

### Phần A — ĐÃ LÀM 2026-12-05 (chờ test tay) — QUY TẮC ĐÃ ĐỔI so với bên dưới
Người dùng chốt: mỗi dây chuyền điểm danh tổ riêng (thiếu vẫn cảnh báo, không làm thì Báo nghỉ), KHÔNG có trạng thái
`hanh_chinh_xong`, KHÔNG ghi chú chéo trên TKSX; chỉ chặn cùng người trùng giờ / ca giữa 2 phiếu. Xem rule 31 mục
"Tổ dùng chung 2 dây chuyền". Phần B: vật tư / gia công nguồn Công ty KHÔNG ký số — chỉ lưu, in, lọc, thống kê.

### Phần A — chi tiết (đề xuất cũ, đã thay)

**Bối cảnh 03/12/2026:** `somren` điểm danh Tổ Vệ sinh – Tạp vụ khung hành chính 07:30–17:00
(`khung_mac_dinh = 'hanh_chinh'`, migration 20261238 chỉ UPDATE theo tên, không seed unit). Tổ dây chuyền
NULL ⇒ `qrPointUnitCodes` (`src/lib/attendance/shift.ts` ~881) kỳ vọng tổ này ở CẢ TKSXMT lẫn TKSXMN.
`loadDaySections` (`attendance/shift/page.tsx` ~1262) chỉ nạp phiếu ngày của dây chuyền hiện tại ⇒ ở dây
chuyền còn lại tổ VSTP luôn "chưa điểm danh" ⇒ cảnh báo thiếu QR, người dùng bấm "Báo nghỉ" (SAI: in "NGHỈ").

**A1. Tổ hành chính dùng chung 2 dây chuyền**
- `loadDaySections`: thêm truy vấn phiếu ngày CÙNG ngày, dây chuyền KHÁC → section `ca_san_xuat` của unit
  `khung_mac_dinh = 'hanh_chinh'` và `day_chuyen` NULL, trạng thái `da_gui | da_duyet` (hoặc có dòng `gui_luc`),
  kèm tên người lập (`truc_ca_user_id` → profiles) ⇒ map `crossLine`.
- `qrUnitProgress` nhận `crossLine`: unit hành chính không có phiếu có người ở dây chuyền hiện tại mà đã gửi /
  duyệt ở dây chuyền kia ⇒ state mới `hanh_chinh_xong`; `computeMissingQrUnits` coi là xong (không vào danh sách
  thiếu, không cần tick xác nhận, cả "Gửi chấm công" lẫn "Gửi tất cả").
- Chip + khi mở chính tổ đó ở dây chuyền còn lại: nhãn xanh "Đã điểm danh hành chính (07:30–17:00) tại Mủ tạp
  bởi <tên>"; ẩn "Báo nghỉ" (`canMarkOff`), không gợi ý phiếu trước, không tự lưu. Phiếu trống đã bị bỏ qua ở
  `attendance_recompute_sheet` (20261235) + `approvalOf` (`sheet-report-actions.ts`) ⇒ không chặn duyệt TKSX.
- Tình huống B (cùng dây chuyền, ca sau mở lại tổ đã gửi): xác nhận không gọi `attendance_save_section` khi
  không có thay đổi (tự lưu chỉ sau `markChanged`); hiện nhãn "Đã điểm danh hành chính … bởi <tên>".
- Có nên ghi chú trên TKSX dây chuyền kia ("Tổ VSTP đã điểm danh tại TKSXMT")? → HỎI người dùng.
- Chữ mới vào `src/lib/attendance/khmer-ui.json` + `node scripts/export-attendance-khmer.mjs`.

**A2. Nút "Xoá hết việc" (`clearAllJobs`, `shift/page.tsx` ~838; nút ~2341, chỉ hiện trong banner gợi ý)**
- Hiện tại thay TOÀN BỘ `lines` (kể cả dòng đã gửi / người khác giao), không cập nhật `linesRef`.
- Sửa: giữ mọi dòng `!canEditHere(l)` (hàm có sẵn ~677); chỉ xoá dòng sửa được; xử lý vị trí phụ trách trên
  phần còn lại; cập nhật `linesRef`.
- Hộp xác nhận nêu phạm vi (chuỗi song ngữ có tham số): "Xoá việc của N người do bạn giao trong <Ca/Tổ>
  [· Ca của bạn: A]? Giữ nguyên M dòng đã gửi / người khác giao." N = 0 ⇒ báo "Không có việc nào bạn được xoá".

**Test tay:** tổ VSTP gửi ở Mủ tạp ⇒ mở Mủ nước: chip xanh, gửi không cảnh báo thiếu VSTP, không có nút Báo nghỉ,
TKSXMN đủ duyệt khi các Ca/Tổ khác duyệt; Tổ phân ca có dòng đã gửi + dòng người khác ⇒ "Xoá hết việc" chỉ xoá
dòng của mình, câu xác nhận đúng số.

---

## PROMPT PHIÊN B — Nguồn chi Công ty / Nhà máy cho vật tư mua ngoài & gia công

```
Đọc .claude/plans/ban-giao-diem-danh-hanh-chinh-va-nguon-chi-2026-12-05.md mục "Phần B", rule 14
(Bảo trì: kho tạm KT, GĐ3/GĐ4, gia công), rule 28 (Đề nghị mua, Thống kê). Đây là thay đổi nghiệp vụ lớn:
TRƯỚC KHI viết bất kỳ dòng code nào, hỏi tôi THẬT KỸ toàn bộ danh sách câu hỏi B2 (bằng AskUserQuestion,
tiếng Việt, ví dụ X01 thực tế, ưu/nhược mỗi phương án), tóm tắt lại các quyết định để tôi xác nhận, rồi mới
lập kế hoạch và code. Không tự quyết thay tôi bất kỳ điểm nào trong B2.
```

### Phần B — chi tiết

**B1. Bài toán (biên bản xe xúc X01):** phục hồi turbo $300 — Công ty chi trả; gia công phe cài hộp số $200 —
Công ty chi trả; gia công bố thắng $180 — Nhà máy chi trả (lập ĐNMVT nguồn Nhà máy).

**Đã chốt (2026-12-05):**
- Phương án **B**: có phiếu đề nghị riêng gắn nguồn **Công ty**, Thống kê ĐNMVT lọc / tách riêng 2 nguồn.
- Ngưỡng Sửa chữa **Lớn/Nhỏ tính theo TỔNG** chi phí (Nhà máy + Công ty) ⇒ X01 = $680 ⇒ Lớn. Giữ
  `computeLineChiPhiFromMaterials` / `syncMaintenanceExtPrices` cộng mọi dòng như hiện tại.

**B2. Câu hỏi PHẢI hỏi lại người dùng trước khi quyết định (phần Công ty):**
1. Hàng do Công ty chi trả có **đi qua kho tạm KT** không (ghi nhận mua → nhập kho → ký biên bản tự xuất kho)
   như hàng Nhà máy, hay chỉ ghi nhận đã mua/đã gia công mà KHÔNG nhập/xuất kho? (ảnh hưởng tồn kho,
   `buildIssuePlan` xuất cả `ben_ngoai`, chặn gửi ký biên bản khi thiếu hàng).
2. Phiếu nguồn Công ty **ai ký duyệt**: cùng 3 bước (Người đề nghị → Giám đốc NM → Kế toán NM) hay người ký
   khác (vd Kế toán / lãnh đạo Công ty)? Có cần ký số trong app không, hay chỉ lưu chứng từ Công ty?
3. **Số phiếu**: chung dãy `NN/ĐNMVT` hay dãy riêng (vd `NN/ĐNMVT-CT`)? Tiêu đề PDF có đổi không
   (vd "ĐỀ NGHỊ MUA VẬT TƯ — NGUỒN CÔNG TY")?
4. Nguồn chi gắn ở **cấp phiếu** (1 phiếu = 1 nguồn) hay **cấp dòng** (1 phiếu trộn 2 nguồn)? Đề xuất cấp
   phiếu + cấp dòng vật tư biên bản (`maintenance_materials.nguon_chi`).
5. Trên biên bản: ai được chọn "Công ty chi trả" (người tạo / NV phụ trách / admin / cần quyền mới)? Mặc định
   Nhà máy? Sau khi gửi ký biên bản có được đổi không?
6. Lập đề nghị từ biên bản: tách thành 2 nút "Lập đề nghị (Nhà máy)" / "Lập đề nghị (Công ty)" — đồng ý? Biên
   bản có cả 2 nguồn có cần đủ CẢ 2 phiếu duyệt + nhập/hoàn thành mới gửi ký được không?
7. "Dùng đề nghị có sẵn" (phân bổ): có cho gắn phiếu Công ty vào dòng Nhà máy (và ngược lại) không? Đề xuất
   chặn khác nguồn.
8. **Giá**: giá phiếu Công ty có làm giá tham chiếu cho lần mua sau của Nhà máy không (`pickReferencePrice`
   đang lấy mọi phiếu đã duyệt)?
9. **Thống kê ĐNMVT**: mặc định hiện "Tất cả" hay chỉ "Nhà máy"? KPI tách 2 nguồn; PDF/Excel thêm cột Nguồn chi?
   Tab "Gia công ngoài" cũng tách?
10. **Biên bản / báo cáo bảo trì**: hiển thị tách "Nhà máy $180 · Công ty $500 · Tổng $680" ở đâu (trang chi
    tiết, PDF F10/F13/F15, Lý lịch thiết bị F01/F02, báo cáo kỳ F07, thống kê chu kỳ)? Cột "Giá trị" trên F07 /
    lý lịch là tổng hay chỉ Nhà máy?
11. Thông báo Telegram/email phiếu Công ty: cùng nhóm `QL_CHI_PHI` hay nhóm khác? Có ghi rõ "Nguồn: Công ty"?
12. Dữ liệu cũ: mọi biên bản / phiếu hiện có = Nhà máy (không backfill) — đúng?

**B3. Vùng code dự kiến (sau khi chốt):**
- Migration `20261243_maintenance_purchase_funding_source.sql`: `maintenance_materials.nguon_chi` và
  `purchase_requests.nguon_chi` TEXT NOT NULL DEFAULT 'nha_may' CHECK ('nha_may','cong_ty') + index.
- Biên bản (`maintenance/records/[id]/page.tsx`): select Nguồn chi sau ô Nguồn (~2869, chỉ khi ≠ trong_kho),
  nạp ~1002, lưu ~1655; thẻ chi phí tách 2 nguồn; `data-fingerprint.ts` băm thêm `nguon_chi` (yêu cầu cũ coi
  nha_may); PDF `maintenance-pdf.ts` cột Nguồn / F10.
- `maintenance-kt.ts` (`computeKtCore` ~449–545, `needsRequest` ~809): nhu cầu + đã đề nghị theo nguồn;
  `purchase-draft/route.ts` nhận `nguonChi`; khung KT 2 nút; phân bổ (`api/purchase/lines/[lineId]/allocations`,
  `allocation-candidates`) kiểm cùng nguồn; nếu Q1 = không qua kho ⇒ loại dòng Công ty khỏi `buildIssuePlan`
  (`maintenance-stock-issuance.ts` ~70) và khỏi chặn thiếu hàng.
- Đề nghị mua: form ô Nguồn chi; API lưu `api/purchase/requests`; điều chỉnh chép từ phiếu gốc; danh sách +
  chi tiết badge + lọc; Thống kê (`stats-server.ts`, `purchase-stats-view.tsx`, `report-pdf.ts`,
  `report-excel.ts`); PDF phiếu (`purchase-pdf.ts`); `buildPurchaseSummary` (`signing/notify.ts`); tab Hướng dẫn.

**Test tay (dự kiến):** biên bản X01 3 dòng như B1 ⇒ thẻ chi phí 180 / 500 / 680, Lớn; "Lập đề nghị (Nhà máy)"
chỉ bố thắng; "Lập đề nghị (Công ty)" 2 dòng, phiếu mang nhãn Công ty; Thống kê lọc Nhà máy không có phiếu
Công ty; ký xong biên bản xử lý kho đúng theo quyết định Q1.

---

## Phần B — QUYẾT ĐỊNH ĐÃ CHỐT (2026-12-05, chờ người dùng xác nhận bản tóm tắt rồi mới lập kế hoạch + code)
- Nguồn chi = 1 PHÒNG BAN (danh mục `departments`: PHK, KTNN, QLCL, KHXD, TCKT, TCHC, TTBV, NMCB, CS), mặc định NMCB.
  NMCB = Nhà máy (luồng hiện tại, ký số). Phòng ban khác = phòng ban đó chi trả.
- Gắn ở: dòng vật tư biên bản (mua ngoài / gia công) + cấp phiếu đề nghị (1 phiếu = 1 nguồn). Biên bản X01 ⇒ 2 phiếu.
- Phiếu nguồn phòng ban: KHÔNG ký số, KHÔNG thông báo; trạng thái Nháp → Hoàn tất (không bước ghi nhận mua / hoàn thành);
  Huỷ khi cần. Số phiếu dãy RIÊNG mỗi phòng ban, quay về 01 mỗi năm: `NN/ĐNMVT-PHK`, `NN/ĐNMVT-KHXD`. PDF tiêu đề có
  "NGUỒN <phòng ban>", không khối ký số.
- Hàng / dịch vụ nguồn phòng ban KHÔNG qua kho tạm (không nhập, ký biên bản không xuất, không tính thiếu hàng).
- Phiếu ĐNMVT Nhà máy lập từ biên bản: chỉ liệt kê dòng NMCB; phần phòng ban khác in thành GHI CHÚ dưới bảng
  (vd "Phần PHK chi trả: Turbo $300, phe cài $200 — phiếu 01/ĐNMVT-PHK").
- Biên bản: ai sửa được biên bản thì chọn nguồn chi; khoá khi gửi ký (đưa vào dấu vân tay dữ liệu, yêu cầu cũ coi NMCB).
  Khung vật tư mua ngoài: nút lập đề nghị theo nguồn. Gửi ký biên bản: phần NMCB như hiện tại; phần phòng ban khác cần phiếu
  nguồn đó đã Hoàn tất đủ SL.
- Phân bổ "Dùng đề nghị có sẵn": chặn khác nguồn.
- Giá tham chiếu: dùng chung (phiếu phòng ban Hoàn tất cũng làm giá tham chiếu cho Nhà máy).
- Ngưỡng Lớn/Nhỏ theo TỔNG mọi nguồn. Báo cáo bảo trì (chi tiết biên bản, F07, F01/F02, thống kê chu kỳ): giá trị = tổng +
  dòng tách "NMCB $180 · PHK $500".
- Thống kê ĐNMVT + tab Gia công ngoài + danh sách: lọc Nguồn chi (phòng ban, chọn nhiều) mặc định NMCB; khi nhiều nguồn ⇒
  cột "Nguồn chi" + tổng theo nguồn (cả PDF / Excel).
- Dữ liệu cũ: tất cả = NMCB, không backfill.

- Sửa 2026-12-05: phiếu nguồn phòng ban KHÔNG dựng PDF, chỉ hiển thị dạng dòng. Phần B ĐÃ CODE (rule 14/28 mục "Nguồn chi").

---

## Kết quả 2026-12-06
- Phần A + Phần B: test localhost PASS, đã commit + push main.
- Sau test: khung vật tư biên bản còn 1 nút "Lập đề nghị mua (N phiếu)" (tách theo nguồn); PDF cột Nguồn / Ghi chú ghi "Gia công
  ngoài · PHK chi trả" (trước ghi sai "Mua ngoài").
- Thống kê chu kỳ thiết bị (`/tb`, Lý lịch → Thống kê, bảng tóm tắt nhiều thiết bị) tách chi phí theo nguồn chi.
- Phát hiện + sửa: `lpad(so, 2, '0')` cắt số ≥ 100 ⇒ migration `20261244_fix_lpad_so_truncation.sql` (CHƯA chạy).
- Dọn dữ liệu test (đã `--apply`, sao lưu `../rubber-erp-backups/cleanup-test-2026-12-06-*.json`): phiếu 138, 139, 176, 177, 178,
  181, 182, 01/ĐNMVT-PHK; biên bản DX-061226/001–003, DX-181126/002; phiếu kho N-KT-051226/001–002, X-KT-051226/001–005,
  N-KT-181126/001 (huỷ hoàn tồn rồi xoá); mã TEST_CODE, TEST_CODE_2, TEST_CODE_3; yêu cầu ký 138/176/177/178 chuyển "huy" (nhật ký
  ký bất biến, không xoá được). Bộ đếm 2026: NMCB = 180, PHK = 0. GIỮ (người dùng chốt): 179, 180, DX-021226/002, DX-031226/002,
  MT-051226/001.

## Prompt phiên sau (2026-12-06)
```
Đọc CLAUDE.md, rule 14 + 28 (mục "Nguồn chi" và "Số phiếu ≥ 100 bị cắt"), rule 31 mục cuối, và file
.claude/plans/ban-giao-diem-danh-hanh-chinh-va-nguon-chi-2026-12-05.md mục "Kết quả 2026-12-06".
Việc:
1. Tôi đã chạy (hoặc sẽ chạy) migration 20261244_fix_lpad_so_truncation.sql. Kiểm bằng câu SQL cuối file (phải rỗng) và
   kiểm ghi chú phiếu kho X-KA-041226/001, N-KA-041226/001 đã ghi "170/ĐNMVT".
2. Test production theo checklist: biên bản xe có dòng NMCB + PHK ⇒ 1 nút "Lập đề nghị mua (2 phiếu)" ⇒ phiếu PHK
   (01/ĐNMVT-PHK, không PDF) Hoàn tất ⇒ biên bản gửi ký được; PDF biên bản ghi "Gia công ngoài · PHK chi trả"; F07 / F01 / F02
   và Lý lịch → Thống kê chu kỳ hiện "(NMCB … · PHK …)"; Thống kê ĐNMVT lọc nguồn; điểm danh tổ VSTP 2 dây chuyền chặn trùng giờ.
3. Báo lại lỗi nếu có. Chỉ kiểm bằng npx tsc --noEmit + npx eslint <file>, không npm run build.
```

