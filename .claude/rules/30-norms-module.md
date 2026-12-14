# Module Định mức Kinh tế Kỹ thuật (`/dashboard/norms`) — GĐ1–GĐ3b PASS (2026-11-12, migration 20261121–20261123 đã chạy)

Kế hoạch + quyết định: `.claude/plans/dinh-muc-ktkt-2026-11-10.md`. Nguồn: `cung_cap_dl/dinh_muc_2026.pdf`, `cung_cap_dl/dm.png` (2025, tách NT/TM).

## Mô hình (migration `20261121_tech_norms_module.sql`, chạy tay TRƯỚC deploy)
- `tech_norm_items` — danh mục chỉ tiêu theo nhà máy; ánh xạ vật tư kho bằng `inventory_item_ids` (theo **id**);
  `actual_source` kho | dong_ho (Điện/Nước); chỉ tiêu vận chuyển có `vehicle_types` (khớp `dispatch_vehicles.vehicle_type`).
  Bọc 0,04 = 1 chỉ tiêu gắn MỌI mã `B004%` (định mức chung theo CSR, thực tế cộng mọi mã).
- `tech_norm_versions` — "khung" có `effective_from`/`effective_to`; 1 năm nhiều khung. `draft` → `active` → `locked`
  (GĐ4, khi đã có báo cáo ký). Trigger: active/locked không chồng ngày (`NORM_VERSION_OVERLAP`); đổi trạng thái cần
  `norms.approve`, sửa nội dung cần `norms.manage_config` + khung Nháp; chỉ xoá khung Nháp.
- `tech_norm_version_items` — cột của khung: chỉ tiêu + cơ sở tính (`tan_tp` / `tan_nl_kho` / `tan_nl_tuoi` / `km100`) + đơn vị.
  Cơ sở tính/đơn vị theo TỪNG KHUNG (đổi khung sau không đổi lịch sử).
- `tech_norm_rows` — dòng: dây chuyền + csr_codes[] (mã đầy đủ CSRCV50…) + nguon_codes[] (`cong_ty`/`thu_mua`/`gia_cong`/
  `thanh_ly`, rỗng = mọi nguồn). 1 (dây chuyền, CSR, nguồn) chỉ thuộc 1 dòng/khung (`NORM_ROW_OVERLAP`).
- `tech_norm_matrix_values` — ô (cột × dòng), cột km100 thì `row_id` NULL. `merge_key` = ô gộp (vd Điện 95 cả dây chuyền).
- Bảng con chỉ sửa khi khung Nháp (trigger). RPC `tech_norm_copy_version` sao chép sâu sang khung Nháp mới.
- Không dùng 4 bảng `inventory_consumption_norms*` (lỗi thời).

## Quy ước nghiệp vụ đã chốt
- Tấn TP tính MỌI nguồn, định mức theo dòng CSR × nguồn; Gia công theo dòng NT; Thanh lý / CSR chưa có dòng ⇒ "không có
  định mức" (UI cảnh báo vàng theo Quy cách chủng loại).
- Thay bọc tiêu hao thêm 1 lần: cho phép += khối lượng thay × định mức bọc (GĐ3).
- Kỳ [F,T] tính trọn cả 2 đầu; đầu kỳ = kiểm kê cuối ngày F−1; kỳ sau từ T+1 (GĐ2/3).
- Dữ liệu ngày đã nằm trong báo cáo đã ký: khoá cứng, sai thì điều chỉnh kỳ sau (GĐ2/4).
- Ký báo cáo (GĐ4): như biên bản bảo trì, Giám đốc mặc định `maintenance_staff.mac_dinh_ky`, thêm bước kiểu Văn bản chèn
  giữa, Giám đốc ký cuối; PDF có QR góc phải trên.

## Code
- Lib thuần `src/lib/norms/`: `types.ts` (nhãn, `nguonCodeFromLabel` map từ `makeNguonResolver`), `matrix.ts` (bố cục,
  rowSpan, `findRowOverlap`/`findVersionOverlap` khớp trigger, `findUncoveredCombos`), `resolve.ts`
  (`versionForDate`, `resolveNormValue` — Nháp không bao giờ dùng). Loader `client.ts`.
- UI dùng chung `src/app/dashboard/norms/_components/norms-config.tsx` ở `/dashboard/norms` (guard `norms.view`, theme moss)
  và Cài đặt → Cấu hình nhà máy → "Định mức KTKT" (hiện khi có `norms.view`). Sửa ô tại chỗ (Enter/Esc), gộp/tách ô.
- Quyền: `norms.view`, `norms.manage_config`, `norms.approve`, `norms.periodic_entry` (GĐ2), `norms.report` (GĐ4) — seed cho admin.
- Seed: danh mục chỉ tiêu + khung "Định mức KTKT 2026" Nháp (từ 01/01/2026), dòng L,3L,5 / CV50 / CV60 / 10,20 × NT(+GC) / TM,
  số PDF 2026 chép vào cả NT và TM, L/3L/5 trống, Điện/Nước/Xe nâng Mủ nước + dầu nhớt mỡ/Điện/Nước Mủ tạp gộp ô; Cozon VC 26,
  Isuzu VC 28 lít/100 km; Cozon nội bộ không số. Mã kho seed: DCS, AF, AM, HAS, LP152, MT, NA, TT, B004%, DON, DOXU12,
  N50/68/90, MOTH, MOCN, DOCZVC, DOX, DOCZNB (chỉ gắn khi tồn tại). Bọc 0,13 chưa có mã.

## Ma trận — chọn nhiều ô (2026-11-10)
- Bấm ô = sửa. **Ctrl/⌘ + bấm** thêm/bớt ô; **Shift + bấm** chọn vùng chữ nhật từ ô neo. Thanh xanh: Gộp / Tách ô đã chọn / Bỏ chọn (Esc).
- Gộp CHỈ dọc theo từng cột (`planMergeSelection`, matrix.ts): ô chọn thuộc nhóm gộp sẵn ⇒ lấy cả nhóm; dòng phải liền nhau;
  số = ô trên cùng có số; khoá = khoá sẵn đầu tiên hoặc mới; ô trống trong vùng được chèn. Tách = `planSplitSelection` (giữ số).
- Lưới kẻ rõ: class `norm-matrix` (globals.css), vạch đậm `line-start` giữa 2 dây chuyền, ô chọn `cell-selected`.

## GĐ2 — Nhập liệu theo ngày (2026-11-11, test PASS 2026-11-12)
Kế hoạch GĐ2–4: `C:\Users\Software\.claude\plans\pasted-content-id-0c49-c-claude-md-silly-milner.md` (chốt 4 câu + chọn mẫu báo cáo).
- Migration `20261122_tech_norms_entry.sql` (**chạy tay TRƯỚC deploy** — loader chỉ tiêu GĐ1 nay select `kiem_ke_ton_xuong`):
  `tech_norm_meters` (ký hiệu, khu vực in báo cáo, loại điện/nước/nước thải, hệ số, tick `dung_dinh_muc` + chỉ tiêu + dây chuyền +
  hiệu lực), `tech_norm_meter_readings` (theo NGÀY, hệ số CHỤP theo lần ghi, `thay_dong_ho` + `chi_so_chot_cu`, ảnh, `nhap_qua`,
  `client_id` cho offline sau), `tech_norm_floor_locations` + `tech_norm_floor_counts` (kiểm kê cuối ngày), cột
  `tech_norm_items.kiem_ke_ton_xuong`. Seed 15 đồng hồ Mẫu 09 cho `phuochoa_kt` (ĐH-01/02/05 → Điện × Mủ tạp, ĐH-03/04 → Điện ×
  Mủ nước, ĐHN-01/02 → Nước). Lần ghi không CASCADE khi xoá đồng hồ (đồng hồ đã ghi chỉ ngừng dùng).
- Khoá ngày: `tech_norm_entry_locked()` là STUB (false) + trigger `NORM_DAY_LOCKED` — GĐ4 thay bằng kiểm báo cáo đã ký.
- RLS: lần ghi / kiểm kê ghi = `norms.periodic_entry`; đồng hồ / vị trí ghi = `norms.manage_config`; đọc = `norms.view`.
- Lib thuần `src/lib/norms/meters.ts`: tiêu thụ = (mới − cũ) × hệ số lần ghi sau; thay ĐH ⇒ đoạn đó = chốt cũ − cũ;
  `consumptionBetween` cộng từng đoạn (đúng khi thay ĐH / đổi hệ số giữa kỳ); `suggestMeterPeriod` (cũ ≤ F−1, mới ≤ T — người lập
  báo cáo đổi được); cảnh báo giảm chỉ số (đỏ) / lệch > 30% TB 3 kỳ (vàng); tem QR `/dashboard/norms/meter/{id}`. Kiểm 17/17 PASS.
- UI tab "Nhập liệu" (`?tab=entry`): Chỉ số đồng hồ (lưới theo ngày gom khu vực, lưu cả bảng, ảnh, lịch sử xổ, Quét QR) · Kiểm kê
  tồn xưởng (chỉ tiêu tick × vị trí) · Danh mục (đồng hồ, vị trí, In tem QR — `buildQrLabelsPdf` chung với tem thiết bị). Trang
  nhập nhanh mobile `/dashboard/norms/meter/[id]`. Form chỉ tiêu GĐ1 có tick "Có kiểm kê tồn xưởng".

## Chốt cho GĐ3–4 (2026-11-11)
- Thực tế = xuất kho trong kỳ; chỉ tiêu tick kiểm kê ⇒ + tồn đầu (kiểm kê F−1) − tồn cuối (kiểm kê T).
- Tấn NL khô/tươi: `production_records` theo Từ–Đến ngày + Loại NL (multi) + Ký hiệu KT (multi); bỏ "TM" = chỉ nông trường.
- Dầu xe xúc tách mã: `DOXU12` sản xuất, `DOXUNL` cào xé NL. Km theo phân loại xe Điều xe (logic km chưa chuẩn, sửa sau).
- Báo cáo chỉ hiện dòng > 0. Bộ báo cáo kỳ: tick mẫu (8A tháng, 09 điện nước, VT HC theo ngày, 12B dầu), mỗi mẫu 1 chứng từ + 1
  yêu cầu ký, chung 1 snapshot; sổ đăng ký mẫu `tech_norm_report_templates` (kiểu cấu hình `bang_ngay`/`dong_ho` thêm không cần
  code, kiểu cố định `thang_8a`). Mục 8 của 8A chỉ in tiêu đề.

## GĐ3 — Đối soát động (2026-11-11, test PASS)
- Lib thuần `src/lib/norms/compute.ts` (`computeReconciliation`): cho phép = Σ theo NGÀY của cơ sở × định mức khung hiệu lực
  ngày đó. tấn TP → `resolveNormValue` (dây chuyền, CSR, nguồn); tấn NL → `resolveLineValue` (dây chuyền theo loại mủ + nguồn, mọi
  CSR; các dòng khác số ⇒ lấy dòng đầu + ghi chú); 100 km → ô km theo `vehicle_types`; Thay bọc → cộng cho `THAY_BOC_ITEM_CODES`
  (BOC_004). Thực tế kho = xuất kho (+ tồn đầu F−1 − tồn cuối T nếu tick kiểm kê, thiếu ⇒ 0 + cảnh báo); đồng hồ = Σ đồng hồ tick
  theo kỳ đồng hồ người chọn. Chỉ tiêu đồng hồ tách dòng theo dây chuyền, trừ khi có đồng hồ gắn chỉ tiêu mà không chọn dây
  chuyền. Bỏ dòng 0/0.
- Loader trình duyệt `src/lib/norms/reconcile-loader.ts` (`loadReconcile`): `lot_transactions` + lô mồ côi, `sk_history` Thay bọc,
  `production_records` (lọc loại mủ + ký hiệu KT `ghi_chu`, nguồn theo `ma_nguon`), `loadDispatchEntriesWithResolvedRows` + loại xe,
  `inventory_stock_movements` export, kiểm kê F−1/T, đồng hồ. "Xuất kho chưa gắn định mức" = mã cùng nhóm vật tư với mã đã gắn.
  `useDraft` = xem thử bằng khung Nháp khi chưa có khung áp dụng (banner cảnh báo).
- Tab "Đối soát" (`?tab=reconcile`, `norms-reconcile.tsx`): FilterBar (kỳ, loại mủ, ký hiệu KT, kỳ đồng hồ gợi ý tự động), StatGrid,
  bảng nhóm theo cơ sở tính, dòng xổ = chi tiết theo dòng định mức. Không ghi DB.
- Kiểm bằng code thật trên tháng 10/2026 (khung Nháp): TP 1.485,19 t, NL khô 1.342,792 t (bỏ TM), Dầu CS 135/148,5 (−9,1%),
  Bọc 0,04 2.100/2.227,8 (−5,74%), Xe nâng 558/668,3, Isuzu 3.929 km 1.030/1.100,2 — khớp báo cáo 54-BC. Cozon lệch vì 2 xe 13B,
  14B loại "Cozon" (không phải "Cozon vận chuyển").

## GĐ3b — Mọi số đều hiển thị, chỉ số được tick mới so sánh (2026-11-11, test PASS 2026-11-12)
Người dùng chốt: tick 2 mức + phạm vi theo nhóm vật tư chọn sẵn.
- Migration `20261123_tech_norms_report_scope.sql` (**chạy tay**): `tech_norm_report_categories` (nhóm vật tư thuộc báo cáo, seed
  lần đầu = nhóm của các mã đã gắn; ghi `norms.manage_config`) + `tech_norm_export_exclusions` (1 dòng xuất kho KHÔNG tính định
  mức + lý do bắt buộc, `movement_id` UNIQUE, CASCADE khi phiếu huỷ, khoá theo `tech_norm_entry_locked`; ghi `norms.report`).
  Loader chịu được khi 2 bảng chưa có (coi như rỗng).
- `computeReconciliation` trả `lines` (CHỈ dòng có định mức cho phép > 0 — so sánh) + `outside` (chỉ hiển thị) 4 loại:
  `khong_dinh_muc` (chỉ tiêu có phát sinh nhưng kỳ không có định mức, vd Formic khi chỉ SX mủ tạp, hoặc chỉ tiêu chưa có trong
  khung), `loai_tru` (dòng xuất bị bỏ tick, kèm lý do), `chua_gan` (mã thuộc nhóm vật tư báo cáo chưa gắn chỉ tiêu), `dong_ho`
  (đồng hồ không tick / hết hiệu lực — theo khu vực). Đồng hồ tick luôn ở phần so sánh kể cả khi chưa chọn kỳ đồng hồ.
- UI Đối soát: dòng xổ của chỉ tiêu kho liệt kê từng phiếu xuất (link chi tiết phiếu) với ô "Tính ĐM"; bỏ tick ⇒ hộp nhập lý do,
  tính lại tại chỗ (`recomputeWithExclusion`, không tải lại). Mục "Phát sinh ngoài định mức" dưới bảng so sánh.
  Nhập liệu → Danh mục có thẻ "Nhóm vật tư báo cáo".
- Kiểm code thật: tháng 10 bỏ tick 1 dòng Bọc 0,04 (60) ⇒ thực tế 2.100 → 2.040, dòng sang `loai_tru`; tháng 8 kỳ đồng hồ 27/07 →
  27/08 ⇒ Điện XLNT (ĐH-06) 23.603 kWh khớp 51-BC.

## GĐ4 — Báo cáo kỳ + ký số, CHỈ Mẫu 8A (54-BC) + Mẫu 09 (51-BC) (2026-11-15, chờ chạy migration + test tay)
Người dùng chốt: số báo cáo = dãy Văn bản nội bộ (BC-NMCB, năm, thời gian thực); ký 2 người Người lập → BGĐ (`mac_dinh_ky`), cần
nhiều người ⇒ "Ký nhiều bước qua Văn bản nội bộ" (tạo văn bản nháp đúng số + PDF); 8A dùng đúng nguồn Sản lượng / F12; mục 1 = MỌI
NL (kể cả TM), mục 6 = NL khô nông trường (lọc ký hiệu KT mặc định bỏ "TM"); khoá ngày chỉ khi 8A/09 Chờ ký / Đã ký; 8A đã ký ⇒
khung định mức đã áp → `locked`. Mẫu 55 / 46 (bảng ngày) chuyển sang Kho vật tư — `.claude/plans/kho-vat-tu-bao-cao-ngay.md`.
- Migration `20261124_tech_norms_reports.sql` (**chạy tay TRƯỚC test**): `tech_norm_report_templates` (seed 8A + 09, config 8A
  `thanhPhan` + `xlntItemCodes`), `tech_norm_report_batches` (snapshot JSON dùng chung + `du_lieu_hash`), `tech_norm_reports`
  (số, trạng thái nhap|cho_ky|da_ky|tra_ve|huy, giải trình, kiến nghị, `yeu_cau_ky_id` | `van_ban_document_id`, `khoa_tu/den`).
  RPC `tech_norm_report_reserve_number` (service role, advisory lock, max(van_ban BC-NMCB năm, báo cáo) + 1, chặn trùng),
  `tech_norm_report_used_numbers` (cho Văn bản nội bộ không cấp trùng), `tech_norm_entry_locked()` thay STUB. RLS tách 4 policy.
- Lib: `report-types.ts` (snapshot, hash sha256 canonical), `report-loader.ts` (`buildReportSnapshot` từ bundle đối soát + NL theo
  Đội × loại mủ, TP xuất kho từ `export_orders` đã duyệt, chỉ số cũ/mới đồng hồ), `report-templates.ts` (`build8a`, `buildDongHo`,
  `overLines`; mục 7 = mã cấu hình + tên có "nước thải"/"XLNT" + nhóm Khác), `report-pdf.ts` (A4 dọc, QR góc phải trên, khối ký
  GIÁM ĐỐC NHÀ MÁY | LẬP BIỂU), `report-client.ts`, `server.ts` (đồng bộ trạng thái từ ký số / văn bản, khoá khung).
- API `/api/norms/approvers`, `/api/norms/reports/[id]/{reserve-number,submit,to-van-ban,cancel}`, `/api/norms/reports/sync`.
  Hook: `sign-field`, `return-request` (`syncNormReportFromSigning`), `api/documents/sign` gui_ky/phe_duyet/tra_ve
  (`syncNormReportFromVanBan`). Modun `norms`: labels, notify (tóm tắt mẫu/kỳ/số dòng vượt), file-url (`norms.view`), màn ký nút Đóng,
  chuông (`getNormsTasks`), registry `norms_report`.
- UI tab "Báo cáo" (`norms-reports.tsx`: Danh sách · Lập bộ báo cáo kỳ · Mẫu báo cáo), hộp gửi ký `norms-report-send.tsx`,
  trang chi tiết `/dashboard/norms/report/[id]` (70/30, PDF đã ký / bản chưa ký, kiểm "Đã ký — dữ liệu đã đổi" bằng tính lại hash).
- Kiểm code thật: 8A tháng 10/2026 TP 1.485,19 · NL khô mọi nguồn 1.440,981 · NL khô NT 1.342,792 · xuất kho 814,8 · Dầu CS 135/148,5 ·
  Bọc 2.100/2.227,8 · Xe nâng 558/668,3 · Isuzu 1.030/1.100,2 (khớp 54-BC); 09 kỳ 27/07→27/08 ĐH-06 23.603 kWh (khớp 51-BC, các đồng
  hồ khác chưa nhập lần ghi).

## Còn lại
GĐ4 test PASS 2026-11-15; sau test: header 3 dòng (dòng 3 đậm, `src/lib/pdf-company-heading.ts`), biểu ngữ đậm, QR 12,8 mm +
mã mẫu trên QR, Thành phần chọn từ nhân sự thật (`/api/norms/staff-options`, config `thanhPhanList`, chức vụ mặc định chính
quyền, in 2 cột), tiêu đề mục giữ cùng bảng + lặp tiêu đề bảng khi sang trang, xem trước chỉ dựng lại khi bấm "Cập nhật".
Người ký dùng chung `src/app/api/_lib/report-approvers.ts`; số BC-NMCB nay tính cả báo cáo kho (migration 20261125).
Còn: GĐ2b ghi đồng hồ offline. Báo cáo ngày 55/46 đã làm ở Kho vật tư (rule 13).

## Xuất kho cũ (tháng 1–7/2026) trong đối soát (2026-11-15)
- `reconcile-loader.ts`: sau xuất thật (đã bỏ phiếu điều chỉnh tồn) cộng thêm `inventory_legacy_movements` export trong kỳ,
  BỎ dòng cũ ở ô (ngày, vật tư) đã có xuất thật — cùng quy tắc báo cáo 55/46 (`legacyExportsNotInReal`, rule 13). Dòng SL 0 bỏ.
- `ExportMovement.legacy = true`, id `legacy:<uuid>`; checkbox "Tính ĐM" khoá (không ghi được `tech_norm_export_exclusions`);
  trùng lệch ngày loại bằng `EXCLUDE` trong `scripts/import-inventory-legacy-nxt.mjs`. Cột "Phiếu xuất" = mã NX, ghi chú
  "Phiếu cũ (AppSheet) — …", không link.
- Kiểm code thật T7/2026: thật 50 dòng + cũ 128 dòng (32 dòng trùng ô bị bỏ) ⇒ TT 490, DCS 75, DOX 1.319, DOCZVC 485,
  B004VC10 1.620, DO750K 8.233 (khớp 8A / 46-BC giấy).
- Sản lượng tháng 1–7 trong DB (2026-11-15): TP giao dịch có T1–4, T7; T5 = 0, T6 = 88; NL Sản lượng T3, T4 = 0; Km điều
  xe T3, T4 = 0. **ĐÚNG THỰC TẾ** (người dùng xác nhận 2026-11-15): T3–T4 không thu gom nguyên liệu, T5 bắt đầu thu gom, T6 mới
  sản xuất lại ⇒ không phải thiếu dữ liệu, không cần bổ sung. Kiểm kê tồn xưởng / đồng hồ T1–7 gần như chưa có (không bắt buộc).
- Test tay phiếu cũ (tab Nhập/Xuất + Định mức T7) PASS 2026-11-15.
- File 8A/M9 tháng 5 ban đầu đưa nhầm bản 2025; bản đúng `cung_cap_dl/du_lieu_cu/T05-2026 …` (bổ sung 2026-11-15). Không
  code/script nào đọc PDF 8A ⇒ không ảnh hưởng. 8A T5/2026 giấy: TP chế biến 0, NL khô 291,706 t, xuất kho 467,880, Isuzu 1.397 km.
- TP chế biến (mục 2) dùng SỐ THỰC TẾ trên app — người dùng chốt 2026-11-16, không đối chiếu giấy (`tp_xk.png` bảng I).

## Xuất kho bù — lô ngoài hệ thống (2026-11-16)
- Vấn đề: module Xuất hàng chỉ có đơn gán lô 2026; lô sản xuất 2025 không có nhập TP nên đơn xuất của chúng không vào app
  ⇒ mục 3 8A hụt. Đối chiếu `cung_cap_dl/du_lieu_cu/tp_xk.png` bảng II: T3, T5–T10 KHỚP; thiếu T1 1.527,120 (app không có
  đơn), T2 243,600 (app 1.338,120), T4 114,905 (app 1.288,735) — tất cả CSR10 Công ty.
- Giải pháp (người dùng chốt): bảng `tech_norm_export_extra` (migration `20261127_tech_norm_export_extra.sql`, chạy tay):
  ngay (= ngày cuối tháng), loai_csr, nguon (cong_ty/gia_cong/thu_mua), kg, ghi_chu; khoá ngày bằng `tech_norm_entry_locked`
  (trigger riêng `tech_norm_export_extra_guard`); RLS xem `norms.view`, ghi `norms.periodic_entry`. KHÔNG đụng tồn TP, đơn xuất, EUDR.
- `report-loader.ts` cộng các dòng có ngày trong kỳ vào `tpExport` + `snapshot.tpExportExtra` (CHỈ thêm khi có dòng ⇒ hash
  snapshot cũ không đổi; bảng chưa có ⇒ coi như rỗng). PDF in dòng xám "Đã gồm xuất kho bù ngày … — ghi chú" dưới bảng mục 3.
- Migration 20261127 ĐÃ CHẠY + người dùng đã nhập 3 dòng bù, test PASS 2026-11-16.
- **Chuyển chỗ 2026-11-16 (sau):** UI cũ Định mức → Nhập liệu → "Xuất kho bù" (`norms-export-extra.tsx`) ĐÃ XOÁ. Nay ở
  Cài đặt → Cấu hình nhà máy → **"Thành phẩm"** (tab cũ "Tồn đầu kỳ thành phẩm" đổi tên) gồm 2 bảng con:
  "Tồn thành phẩm đầu kỳ" (`opening-stock-tab.tsx`) + "Xuất bù kho" (`settings/_components/export-extra-tab.tsx`, bọc bởi
  `finished-product-tab.tsx`). Xuất bù kho thiết kế như Tồn đầu kỳ: chọn NGÀY cụ thể (người dùng chốt, dòng cũ giữ ngày cuối
  tháng), lưới nhiều dòng, dropdown xếp tầng dùng chung `optionsFor`/`cascade` (export từ opening-stock-tab, nguồn lọc còn
  Công ty/Gia công/Thu mua) — Loại CSR · Nguồn gốc · Bọc · Loại bành · Số lượng (kg) · Ghi chú; lưu cả ngày bằng
  `saveNormExportExtraDay` (sửa → thêm → xoá). Migration `20261128_tech_norm_export_extra_fields.sql`: cột `boc` ('' = không
  bọc), `loai_banh` (NULL ở dòng cũ ⇒ phải chọn khi sửa ngày đó), RLS ghi `norms.periodic_entry` HOẶC `settings.manage_config`.
  Chưa chạy migration ⇒ tab chỉ xem + cảnh báo. Người dùng chốt: VẪN KHÔNG trừ tồn F12.
  Migration 20261128 ĐÃ CHẠY, test tay PASS 2026-11-17; 3 dòng cũ đã điền loại bành 35 (mọi bành trong app = 35).

## Chỉ số đồng hồ T1–T10/2026 nhập từ file M9 (2026-11-16)
- `scripts/import-norm-meter-readings-m9.mjs` (mặc định chạy thử; `--apply` ghi, upsert theo (meter_id, ngay) ⇒ ĐÈ — người dùng
  cho phép). Nguồn `cung_cap_dl/du_lieu_cu/Tổng hợp Điện - Nước M9 (T01 - T10-2026).xlsx` sheet "Chỉ số chốt ngày 27"
  (15 đồng hồ × 11 mốc 27/12/2025 → 27/10/2026); tự kiểm tiêu thụ với sheet "Tổng hợp tiêu thụ 2026" (khớp 15 × 10 kỳ).
- Thay đồng hồ khai trong `REPLACEMENTS`: ĐHN-01 ngày 27/09/2026 ⇒ thay_dong_ho, chi_so_chot_cu 358.697, chi_so 0.
- Đã ghi 133 (có ghi đè ĐH-01 27/07, 27/08 đang = 0). 28 lần ghi 27/09 + 27/10 từng bị khoá bởi báo cáo test 56/BC-NMCB;
  người dùng đã xoá báo cáo đó 2026-11-16 ⇒ `--apply` ghi 28/28, chạy thử lại "mới 0, giữ nguyên 165". Kiểm bằng
  `consumptionBetween` thật: 09 T5 điện 19.509; T9 điện 217.927; T10 điện 286.821 / nước 17.379 / nước thải 18.607 — KHỚP giấy.

## Đợt 5A — tách nguồn NT / TM / GC (2026-12-13, bước 1–3 ĐÃ CODE, CHƯA commit; chờ chạy migration 20261271)
- Migration `20261271_tech_norms_group_split.sql` (chạy SAU 20261270): `inventory_document_lines.ky_hieu_kt` (Mã nguồn gốc, trống = NT) +
  `day_chuyen` (Mủ tạp | Mủ nước | XLNT | Chung, NULL = Mủ tạp; phiếu X-HO tự ghi Mủ nước bằng trigger); bảng `tech_norm_export_tags`
  (sửa 2 thông tin đó cho dòng xuất đã ghi sổ — `movement_id` hoặc `legacy_id` = id dòng cũ, khoá ngày, RLS xem norms.view / ghi
  norms.report); `tech_norm_items.allocation_mode` (chung: DIEN, NUOC, XE_NANG, đồng hồ… · theo_ho_mu_nuoc: FORMIC, NH3, HAS, LP152,
  META · phan_bo_dinh_muc: DAU_CS, SUT · còn lại theo_phieu_xuat), `split_by_csr` (LP152), `unit_conversion_factor`;
  `tech_norm_rows.report_cluster` (hàm `tech_norm_cluster_of`, backfill mọi khung); khung Nháp mới `DM2026-TACH-NGUON` (chép khung
  2026, NT = cong_ty, TM = thu_mua + gia_cong — GC dùng định mức TM, thêm dòng 5S / 10L, hoá chất theo bảng 4.1).
- `src/lib/norms/types.ts`: `NormSourceGroup`, `NormScope`, `normGroupFromKyHieu`, `normGroupOf`, `EXPORT_LINE_DAY_CHUYEN`, nhãn.
- Form Xuất kho: mỗi dòng có "Mã nguồn gốc" (`RequiredNoteSelect`, trống = NT) + "Dây chuyền" + "Áp cho cả phiếu"; chỉ gửi 2 cột khi có
  giá trị (chưa chạy migration vẫn lưu được phiếu thường). Chi tiết phiếu xuất hiện 2 cột khi có dòng đã ghi. PDF A5 CHƯA in.
- Bước 4–8 (2026-12-14, test PASS bước 3, 4, 5, 7, 8 — bước 6 N/A, không migration mới):
  - Phân phạm vi (`computeReconciliationScopes`, compute.ts; Σ 4 phạm vi = toàn nhà máy, `checks` liệt kê lệch): TP / Thay bọc theo
    `normGroupOf({ kyHieu: lots.ghi_chu, nguon })`; NL theo `ghi_chu` + `ma_nguon`; Km theo `ghi_chu` chuyến Điều xe; dòng xuất kho theo
    tag `tech_norm_export_tags` > `inventory_document_lines.ky_hieu_kt` > nguồn gốc hồ (phiếu X-HO, `latex_tanks.chem_issue_doc_id`) > NT.
    Chỉ tiêu `allocation_mode = chung` + mọi chỉ tiêu đồng hồ ⇒ chỉ phạm vi Chung (toàn bộ cơ sở + đồng hồ + kiểm kê của chính nó);
    kiểm kê tồn xưởng chỉ tiêu khác ⇒ NT (`skipFloor` ở TM/GC); `phan_bo_dinh_muc` (Dầu CS, Sút) ⇒ thực tế chia theo tỷ lệ cho phép
    (Σ cho phép = 0 / dòng bỏ tick ⇒ NT). `theo_ho_mu_nuoc` hiện xử lý như `theo_phieu_xuat` (sổ hồ = Pha 2B).
  - `loadNormItems` đọc thêm `allocation_mode`, `split_by_csr` (chưa có cột ⇒ bộ cột cũ). `ReconcileBundle.scopes`; `recomputeWithTag`,
    `saveExportTag` (reconcile-loader.ts).
  - Tab Đối soát: SegmentedTabs Toàn nhà máy · NT · TM · GC · Chung; dòng xổ phiếu xuất có cột "Mã nguồn gốc · Dây chuyền" + bút sửa
    (`norms.report`, lý do bắt buộc, ngày khoá ⇒ lỗi NORM_DAY_LOCKED) ⇒ tính lại tại chỗ.
  - Snapshot `scopes?` (report-types / report-loader `buildReportSnapshot(..., { withScopes })`): bộ mới có; trang chi tiết kiểm "dữ liệu
    đã đổi" dựng lại với `withScopes: !!batch.snapshot.scopes` ⇒ hash báo cáo cũ không đổi. Mẫu 8A (có scopes): mục 4 = 4.1 NT · 4.2 TM ·
    4.3 GC · 4.x Chung, mục 6 = 6.1…; phạm vi rỗng không in; mục 5, 7, 9, 10 như cũ.
  - Phiếu xuất A5 in cột "Nguồn gốc · DC" khi có dòng ghi (inventory-document-pdf.ts).
  - Kiểm: `node --env-file=.env.local scripts/check-norms-group-split.mjs --month=2026-11 [--draft]` (hook `_norms-service-hook.mjs` thay
    `@/lib/supabase` bằng service role, đăng ký SAU alias hook). Chạy 2026-12-14: T10 / T11 / T12 Σ = toàn NM; T10 toàn NM khớp số GĐ3.
