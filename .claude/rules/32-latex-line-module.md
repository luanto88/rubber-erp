# Dây chuyền Mủ nước — Hồ hỗn hợp → Xe → Mương (Đợt 1, 2026-12-08, chờ chạy migration + test tay)

Kế hoạch: `C:\Users\Software\.claude\plans\k-ho-ch-claude-plans-dinh-muc-floofy-jellyfish-of-14897fd4-c212-40f0-bdba-67385e9e6c75.md`.
Thiết kế tổng thể (các đợt sau): `cung_cap_dl/plan-dinh-muc-mu-nuoc-va-tach-nguon-2026-12-08.md`.

## Mô hình
- Hồ = 1 `ngans` (`loai_nl 'Mủ nước'`, `la_ho = true`) + 1 `latex_tanks` (1-1 `ngan_id`) ⇒ Thành phẩm / EUDR / QR / Xuất hàng
  đi qua `ngan_id` như ngăn. Vị trí hồ = mã tự do 1–10 ký tự, gợi ý H11 / H12 / H21 / H22 (hồ · lần); duy nhất theo ngày đánh đông.
  `ma_ngan` = "H11 · dd/mm/yy", `ten_ngan` = "H11", `ngans.ghi_chu` = nguồn gốc.
- `latex_tank_trucks`: xe CHỈ chọn từ chuyến Mủ nước của Điều xe ngày đó (`trip_ref` = `dispatch_entry_id::row_id`); 1 chuyến chia
  nhiều hồ, Σ KL đổ ≤ `kl_mn` của chuyến (RPC kiểm). DRC Nhà máy nhập tay, QK NM = KL × DRC (cột GENERATED). DRC QLCL không lưu —
  suy từ `kl_mnk / kl_mn` của chuyến (Sản lượng ghi ngược).
- `latex_tank_troughs`: M1..MN + "Bọt", tự sinh từ giờ rót / số mương / giờ cán mương 1 (`src/lib/latex/schedule.ts`):
  rót Torricelli α 0,25 (mương sau lâu hơn, Σ = thời lượng rót), giờ cán = gioCan1 + (k−1)·(QK/N)/công suất, thành thục = cán − đđ.
  Kiểm: `node --experimental-strip-types scripts/check-latex-schedule.mjs`.
- Công suất (t/giờ) + chế độ sấy chụp từ Kiểm soát quá trình (bản mới nhất Mủ nước + CSR, `src/lib/process-latest.ts`). Công suất
  KHÔNG hiện trên form / chi tiết hồ.
- Nhãn hồ: "Nguồn gốc" (ký hiệu danh mục, rỗng = Nông trường); 1 hồ 1 nhóm nguồn (TM… / GC… / còn lại), xe khác nhóm bị chặn.

## Trạng thái (tên Ngăn lưu, không Chờ sản xuất, không 6/21 ngày)
Đang nhận → Đóng (`latex_tank_close`, cần ≥ 1 xe, CSR, giờ rót, số mương, giờ cán M1) → Đang sản xuất TỰ khi
`now ≥ giờ cán M1 − 2h` (`latex_tanks_promote_ready`, gọi khi mở Kho nguyên liệu, Thành phẩm, Hub màn quét, chi tiết hồ) →
Đã sản xuất TỰ khi mọi kiện dự đoán trỏ vào hồ đã có bành (`sync_ngan_production_status`, nhánh hồ) hoặc TAY khi TP ≥ 90% QK NM
(`latex_tank_mark_done`, nút ở Hub màn quét + chi tiết hồ). Mở lại (admin) `latex_tank_reopen`: Đóng → Đang nhận, Đã SX → Đang SX.
- `deriveStorageStatus({ isTank })`, `resolveStorageNgansActualTotals`, `writeBackToDispatch` (sync KL ngăn) BỎ QUA ngăn `la_ho`.
- Mọi `CREATE OR REPLACE sync_ngan_production_status` về sau chép từ `20261251_latex_tanks.sql`.

## Giao diện
- Kho nguyên liệu → Mủ nước = `storage/_components/latex-storage-view.tsx` (banner "Hồ hỗn hợp", StatGrid, FilterBar, bảng + dòng
  xổ lịch mương) + form `latex-tank-form.tsx` (Hồ · Xe mủ · Rót & mương; pH HAS / Mooney / LP152 chỉ CV50/CV60; khuấy (CV) hoặc lắng
  30 s/1.000 lít; giờ cán thực tế mở bằng nút). `?ho=<ngan_id>` mở form sửa. Ngăn Mủ nước cũ (không hồ) hiện nhãn "Ngăn cũ".
- Chi tiết `/dashboard/storage/[id]`: `StorageDetailDashboard` có nhánh hồ (tab Phiếu hồ — `src/lib/latex-tank-pdf.ts` / Xe mủ / Mương /
  Lô thành phẩm / Bản đồ, thẻ "Hồ hỗn hợp", Đóng hồ / Đã sản xuất / Sửa hồ).
- Dự đoán số lô: chip Dây chuyền trước bước chọn; Mủ nước liệt kê hồ Đóng / Đang SX (sức chứa = QK NM), CSR gợi ý theo hồ.
- Màn quét: chọn tay chỉ ngăn/hồ cùng dây chuyền và `tong_kho > 0`; Hub có dải hồ đang SX (kiện đã quét / dự kiến, tấn).
- Đổi hồ cho kiện ĐÃ QUÉT (Mủ nước): icon đổi ở `/product-label` → `swapKienNgan` → RPC `swap_scanned_kien_tank` (service role;
  tách dòng giao dịch khi chứa nhiều kiện, cập nhật kế hoạch kiện, log `nguon = 'doi_ho'`, sync lô + 2 hồ). Chặn: ca đã phê duyệt (trừ
  admin), hồ đích không Đang SX, vượt 110% QK, còn nháp, lô Xuất hàng.
- Nhãn theo dây chuyền: `storageUnitLabel` ("Hồ" / "Ngăn") ở Thành phẩm, màn quét (`hoNguon`), tra cứu nhãn (`plHoNguonGoc` —
  chữ Khmer máy dịch, cần duyệt).

## Migration (chạy tay theo thứ tự, TRƯỚC deploy)
`20261250_process_params_capacity.sql` → `20261251_latex_tanks.sql`.

## Đợt 1b — QLCL nhập tại hồ + Parem cấp 1 + LP152 bí mật (2026-12-09, chờ chạy migration 20261252 + test tay)
Migration `20261252_latex_tank_qc_parem.sql` (**chạy tay SAU 20261251, TRƯỚC deploy**; mọi `CREATE OR REPLACE latex_tank_save` về
sau chép từ file này).
- **Xe**: mỗi dòng KL tươi · DRC NM (tổ đánh đông) · DRC QLCL (QLCL nhập tại hồ) · QK NM · QK QLCL. |NM − QLCL| > `drc_lech_max`
  (mặc định 0,50) ⇒ dòng đỏ, CHẶN lưu cả hồ (client + RPC). Bỏ giới hạn "KL ≤ kl_mn của chuyến" — hồ là nguồn KL tươi; vẫn kiểm
  chuyến còn trong Điều xe. Chọn xe liệt kê MỌI chuyến Mủ nước của ngày (dòng / phiếu Điều xe `day_chuyen`, kể cả chưa có KL —
  `StorageTripItem.day_chuyen`, `isLatexTrip`).
- **Trả về Sản lượng**: server action `storage/latex-actions.ts` `syncLatexToProduction(token, fid, tripRefs)` (service role; quyền
  storage.create|edit | output.create|edit): mỗi chuyến Σ KL mọi hồ ⇒ `production_records.mn_tuoi`, DRC QLCL bình quân gia quyền
  (chỉ khi mọi dòng có) ⇒ `mn_drc`, `mn_kho`; nhiều bản ghi (nhiều đội) ⇒ ghi vào đội nhỏ nhất, còn lại 0; chưa có ⇒ thêm (đội đầu
  của chuyến); chuyến không còn hồ nào ⇒ mn = 0. Rồi `writeBackToDispatch` tuần tự từng ngày. Gọi sau lưu / xoá hồ; lỗi ⇒ toast
  vàng + nút "Đồng bộ lại Sản lượng" (icon ↻ ở dòng hồ). Ngày sản lượng đã duyệt ⇒ báo lỗi, không ghi.
- Sản lượng: form thủ công khoá ô Mủ nước "Từ hồ H11" (`loadLatexTripLinks`, khoá `latexTripKey(ngày, xe, chuyến)`); nhập file đánh
  `MN_FROM_HO` (không chặn) rồi sau khi nhập ghi lại Mủ nước theo hồ. Trang ngày: dải vàng "N chuyến Mủ nước chưa vào hồ"
  (`loadLatexTripsNotInTank`). Nhập file: DRC "34,5" đọc đúng (`toNum`), DRC ngoài 0–100 ⇒ `DRC_INVALID` chặn. Kiểm dữ liệu cũ:
  `node --env-file=.env.local scripts/check-mn-drc.mjs` (chỉ đọc; 2026-12-09: 0 ô sai).
- **Hồ**: DRC hồ (%), QK hồ = lít × DRC hồ / 100 × `he_so_lit_kg` (0,8820) so Σ QK NM xe, lệch > `qk_lech_pct` (5%) ⇒ cảnh báo vàng;
  C% acid formic (`c_formic_pct`). Số mương thực tế `latex_tank_troughs.ma_muong` bắt buộc cho mương thường, không trùng trong hồ và
  giữa các hồ cùng ngày đánh đông (RPC); Bọt được trùng. Nút "Điền số mương liên tiếp từ M1".
- Ô số giữ chuỗi người gõ (`src/lib/latex/num.ts` `parseDecimal`, phẩy/chấm), chuẩn hoá 2 số lẻ khi rời ô. Mặc định: rót = ngày
  đánh đông + giờ hiện tại, cán M1 = ngày đánh đông + 1, 05:00; đổi ngày đánh đông dời cả 3 ô giờ. Chặn: kết thúc rót < bắt đầu,
  cán M1 ≤ kết thúc rót. Thành thục hiện "15,0 giờ", âm ⇒ đỏ.
- **Parem cấp 1** (`latex_parem_versions` + `_ph_rows` + `_formic_rows`, seed 15/06/2023 cho mọi nhà máy): hàm thuần
  `src/lib/latex/parem.ts` (`paremGroup` CV50/CV60 ⇒ CV, còn lại L; `paremPh` theo TGTT — khe giữa 2 khoảng lấy khoảng gần nhất trong
  dung sai TGTT; `paremFormic` theo pH hồ — CV dùng pH có HAS, L dùng pH đầu, biên thuộc khoảng sau; `pickParemVersion` theo ngày
  đánh đông). Form: pH đđ Parem từng mương (±0,2), TGTT thực tế (±1 giờ), DRC hồ mục tiêu (L 22±2, CV 23±2), C% formic (±0,1) — CHỈ
  cảnh báo. Kiểm: `node --experimental-strip-types scripts/check-latex-parem.mjs`.
- **LP152 bí mật**: bảng `latex_tank_lp152` (chép số cũ rồi DROP `latex_tanks.lp152_g_per_tan`), RLS + quyền `latex.lp152` (seed admin,
  nhãn "xem / nhập LP152 (bí mật)"); RPC `latex_tank_lp152_save`, `latex_lp152_suggest(mooney)` (lần gần nhất cùng Mooney, không có ⇒
  Mooney gần nhất). Form: ô LP152 + gợi ý, lệch > `lp152_dung_sai` (2) ⇒ cảnh báo. PDF / chi tiết hồ KHÔNG in LP152. Màn Hồ có tab
  "LP152" (`latex-lp152-stats.tsx`: theo Mooney, biểu đồ, dòng xổ theo hồ), Xuất Excel chỉ admin.
- **Cài đặt** → Cấu hình nhà máy → "Dây chuyền Mủ nước" (`settings/_components/latex-line-settings-tab.tsx`): 4 ngưỡng
  (`latex_line_settings`) + Parem theo phiên bản (bản hiện hành sửa được, bản cũ chỉ xem, "Phiên bản mới" chép bản hiện hành).
  Ghi = `settings.manage_config` | admin.

## Đợt 2A — Ngưỡng theo thời gian + pH đầu/HAS + phím ↓/↑ + LP152 tham khảo/hồi quy + Độ nhớt CV + mất mạng (2026-12-10, chờ chạy migration 20261255 + test tay)
Migration `20261255_latex_d2a_settings_lp152.sql` (**chạy tay SAU 20261252, TRƯỚC deploy**; mọi `CREATE OR REPLACE latex_tank_save` về sau PHẢI chép từ file này).
- **Ngưỡng kiểm hồ theo phiên bản**: `latex_threshold_versions` (`ap_dung_tu` UNIQUE) + `latex_ph_dau_rows` (`csr_codes TEXT[]`, `ph_min`, `ph_sau_has_min`, `cho_bo_sung_nh3`). `latex_line_settings` thành LEGACY. Seed mặc định (2023-01-01): `L, 3L` pH đầu ≥ 7,0 (không bổ sung NH3) · `5S` pH đầu ≥ 7,0 (cho bổ sung NH3) · `CV50, CV60` pH đầu ≥ 7,5, pH sau HAS ≥ 7,2 (cho bổ sung NH3). Ngoài khung ⇒ cảnh báo vàng, không chặn. Hàm thuần `src/lib/latex/settings-version.ts`, kiểm bằng `scripts/check-latex-settings-version.mjs`.
- **Cài đặt** (`latex-line-settings-tab.tsx`): cả 2 khối **Ngưỡng kiểm hồ & pH đầu** và **Parem cấp 1** dạng danh sách `enterprise-table dense` + `ExpandableRow` (bản hiện hành sửa được, bản cũ chỉ xem, "Phiên bản mới" chép bản hiện hành; chặn 1 mã CSR thuộc 2 dòng pH đầu).
- **LP152 tham khảo & hồi quy**: `latex_lp152_reference` (CV50/CV60 × NT/TM, RLS `latex_can_lp152()`, seed `50NT` 2 dòng / `60NT` 24 dòng / `60TM` 15 dòng cho `phuochoa_kt`, giữ cả điểm 0 vì điểm 0 dao động vùng 60–64; nguồn `GC` dùng chung bảng `NT`). `latex_lp152_suggest(p_csr, p_nguon, p_mooney, p_exclude_tank)`: lịch sử đúng Mooney → bảng chuẩn đúng Mooney → hồi quy OLS (≥ 3 điểm, kẹp ≥ 0) → Mooney gần nhất, trả kèm `nguon_goi_y` + `r2`. Hàm thuần `src/lib/latex/regression.ts`, kiểm bằng `scripts/check-latex-regression.mjs`. Tab LP152 (`latex-lp152-stats.tsx` + `latex-lp152-chart.tsx`) có chip 4 nhóm, sửa bảng tham khảo tại chỗ, biểu đồ phân tán + đường hồi quy + thử tra Mooney; xuất Excel chỉ admin.
- **Form hồ** (`latex-tank-form.tsx`): chọn ngưỡng theo `ngay_danh_dong`; cảnh báo pH đầu / pH sau HAS; gợi ý LP152 kèm nguồn; phím `↓`/`↑` qua `use-arrow-nav.ts` (bảng Xe/Mương: đổi dòng cùng cột; ô thông số: ô kế/trước; giữ nguyên `Tab`); **mất mạng**: `loadAvailableLatexTrips` ưu tiên KL tươi + DRC QLCL từ `production_records` (kể cả chuyến đã chia hồ khác vẫn kéo DRC QLCL) + nút `↻` "Lấy lại từ Sản lượng" trên từng dòng xe.
- **Tab mới "Độ nhớt CV"** (`latex-mooney-dashboard.tsx` + `latex-mooney-chart.tsx`, không bí mật, quyền `storage.view`): so sánh Mooney đầu vào (test nhanh trên hồ) vs Mooney đầu ra (TB mẫu `qc_results.samples.mooney` lần kiểm nghiệm hiệu lực mới nhất của các lô từ hồ); lọc CV50/CV60, NT/TM, chọn nhiều năm so sánh biểu đồ theo tháng; bảng xổ Hồ → Lô TP.
- **Đã chốt cho bước kế tiếp**: 2B (`20261256_latex_tank_chemicals.sql`, mọi hóa chất đều ĐVT `kg`) → 2C (`20261257_latex_f04.sql`, chọn phương án A: F04 bản cứng ISO lưu nguyên LP152, chỉ chặn xem tab LP152).

## Đợt 2B + Sửa sau test 2A — Hóa chất tổ đánh đông + NH3 cấp xe Điều xe → Hồ → Trả lại (2026-12-11, chờ chạy migration 20261256 + test tay)
Migration `20261256_latex_tank_chemicals.sql` (**chạy tay SAU 20261255, TRƯỚC deploy**; mọi `CREATE OR REPLACE latex_tank_save` và `inventory_cancel_document` về sau PHẢI chép từ file này).
- **Sửa sau test 2A**:
  - pH bắt buộc trong ngưỡng **1–14** (`isValidPh`) và **pH sau HAS ≤ pH đầu** (`validatePhPair`), chặn cả ở Cài đặt, Form hồ (`pH đầu`, `pH có HAS`, `pH đđ` mương) và RPC `latex_tank_save`.
  - Gợi ý LP152 / PR005 **tự điền ngay vào ô nhập liệu** trên Form hồ khi người dùng chưa sửa tay (vẫn sửa tự do; hiện nút 1 chạm "Dùng gợi ý …" khi khác gợi ý).
  - Biểu đồ LP152 / PR005 (`latex-lp152-chart.tsx`) hiển thị đủ từng mốc độ nhớt cách nhau **0,5** (`interval={0}`, cuộn ngang khi dải rộng) và badge **Phương trình hồi quy (`y = ax + b · R² · n`)** ngay trên biểu đồ.
- **NH3 cấp xe (Điều xe → Hồ → Báo cáo trả lại)**:
  - Trên Điều xe Mủ nước (`dispatch/page.tsx`, `dispatch-entry-rows.ts`, `storage-detail.ts`): thêm 2 ô `nh3_cap` + `nh3_c_pct` (tự gợi ý giống dòng trước, nút "Áp tất cả", khoá theo trạng thái duyệt Điều xe — chỉ admin mở sửa sau duyệt), tự quy về chuẩn 10% (`Lượng × C% / 10`).
  - Tại Form hồ (`latex-tank-form.tsx`): chọn xe tự gợi ý NH3 quy 10% còn lại của chuyến; người dùng sửa ít hơn được, **CHẶN nhập lớn hơn** (`Σ NH3 dùng của chuyến qua mọi hồ ≤ NH3 cấp quy 10%`, kiểm client + RPC `latex_tank_save`). Tổng NH3 dùng của các xe tự cộng sang cột `Cấp xe` dòng NH3 10%; bổ sung vào hồ nhập thêm ở `Đổ hồ` ⇒ `Sử dụng = Cấp xe + Đổ hồ`.
  - Phần dư (`Trả lại = Quy 10% − Đã dùng`) xem & xuất Excel theo ngày / từng xe tại tab **Hóa chất → Theo dõi NH3 cấp xe**.
- **Hóa chất tổ đánh đông (dùng kho vật tư thật `KDD`)**:
  - Bảng `latex_chemical_config` (`chem_warehouse_id`), `latex_chemical_slots` (5 khe: `acid_formic`, `nh3_10`, `meta_10`, `has`, `lp152`; mặc định mở NH3/Meta/HAS; LP152 tự gắn `PR005` nếu có, hỗ trợ mã thay thế đổi trên từng hồ), `latex_tank_chemicals`, `latex_tanks.chem_issue_doc_id`.
  - Ứng hóa chất = phiếu **Chuyển kho** `KA/KB → KDD` (module Kho). Lưu hồ có hóa chất (`> 0`) ⇒ server action `issueLatexTankChemicals` gọi RPC `service_role` `latex_tank_issue_chemicals` kiểm tồn KDD + huỷ phiếu cũ + lập & ghi sổ phiếu xuất **`X-HO-<mã hồ>-<ddmmyy>`** trong 1 transaction (hết tồn ⇒ chặn lưu, báo còn bao nhiêu kg tại KDD). Hồ chưa nhập hóa chất vẫn lưu bình thường. Xoá hồ ⇒ gọi `cancelLatexTankChemicals` huỷ `X-HO`.
  - `inventory_cancel_document` chặn huỷ tay phiếu `X-HO-*` từ module Kho (giống `X-BT-*`).
  - Tab mới **"Hóa chất"** (`latex-chemicals-ledger.tsx`): (1) Sổ theo kỳ `Tồn đầu + Ứng − Dùng = Tồn cuối` từ kho KDD + chi tiết tiêu hao theo hồ & BQ `kg/tấn QK`; (2) Theo dõi & xuất Excel **NH3 cấp xe** (cấp · C% · quy 10% · đã dùng · trả lại).
  - Kiểm: `node --experimental-strip-types scripts/check-latex-chemicals.mjs` (thêm `--env-file=.env.local` để kiểm dữ liệu thật `Σ dùng tại hồ = Σ xuất X-HO KDD`, `tồn KDD ≥ 0`).
- **Sửa sau test 2B (`20261257_latex_2b_fixes_and_msds.sql`)**:
  - Đính chính mã hóa chất ổn định độ nhớt là **`PR0015`** (không phải `PR005`), `LP152` và `PR0015` là 2 hóa chất riêng biệt; ô nhập liều trên form hiển thị đúng mã người dùng chọn (vd `PR0015 (g/tấn)` hoặc `LP152 (g/tấn)`), không hiển thị gộp; bảng Hóa chất trên form bỏ dòng tiêu đề thừa phía trên dropdown.
  - Sửa lỗi mặc định `C%` cấp xe trên Điều xe = `5%` khi bỏ trống (vd cấp `30` @ `5%` ⇒ hiện sẵn `15` quy 10% trên form hồ, chặn nhập `> 15`), bỏ dòng chú thích dài bên dưới ô NH3 dùng.
  - Bổ sung `cas_no` (Số CAS) + tải tệp `MSDS` (`/api/inventory/upload-msds`, bucket `inventory-msds`, không bắt buộc) khi tạo/sửa Vật tư/Hóa chất; Thủ kho (`inventory_warehouses`) chọn từ danh sách nhân sự thực (`profiles` + `maintenance_staff`), lưu kèm `keeper_user_id`.
- **Sửa vòng 2 sau test 2B (`20261258_latex_2b_pr0015_lots.sql`)**:
  - **Tách riêng dữ liệu tham khảo & hồi quy `PR0015` vs `LP152`**: thêm `chem_code IN ('LP152','PR0015')` trên `latex_lp152_reference` (seed copy dữ liệu `LP152` sang `PR0015` làm điểm khởi đầu để người dùng tự sửa sau) và `latex_tank_lp152`; cập nhật `latex_lp152_suggest` + `latex_tank_lp152_save` nhận `p_chem_code`; tab LP152 (`latex-lp152-stats.tsx`) có nút chuyển `PR0015 | LP152` quản lý riêng bảng chuẩn / hồi quy / lịch sử / xuất Excel; Form hồ tự gọi gợi ý đúng theo hóa chất đang chọn.
  - **Số lô hóa chất theo tồn kho KDD**: `loadKddLotBalances` lấy các số lô đang còn tồn (`> 0`) tại kho KDD (`inventory_lot_balances` + fallback `inventory_stock_movements`); tự điền sẵn số lô FIFO đầu tiên, nếu có ≥ 1 số lô hiện dropdown chọn (kèm tồn kg); `latex_tank_issue_chemicals` tự tra `expiry_date` tương ứng khi ghi phiếu `X-HO`.
  - **NH3 cấp xe trên Form hồ**: tự điền sẵn số tối đa quy 10% (vd `15`, không để trống kiểu placeholder xám), giảm được, nhập vượt hiện viền đỏ + cảnh báo gọn `≤ 15` ngay tại ô và chặn lưu.
  - **Bảng Hóa chất gọn rõ**: gộp thành 1 cột `Lượng sử dụng (kg)` (chỉ riêng dòng NH3 hiện nội tuyến `Xe X + [Đổ hồ] = Tổng`, các hóa chất khác 1 ô `Nhập kg` rõ ràng); ô `C%` dòng Acid formic đồng bộ 2 chiều trực tiếp với ô `C% acid formic` phía trên (không còn nhập lệch được).
- **Sửa vòng 3 sau test 2B (`20261260_latex_2b_chung_nhan_and_slots.sql`)**:
  - Sửa lỗi mất khung nhập Hóa chất trên form hồ & sổ kho KDD: `inventory_stock_movements` dùng `quantity_in` / `quantity_out` (không có `quantity_change`); bọc `.catch` độc lập cho truy vấn tồn/lô KDD để `chemConfig` luôn tải được.
  - NH3 cấp xe chỉ cảnh báo gọn `≤ max` ngay dưới ô nhập liệu (bỏ cảnh báo trùng ở cột tên xe).
  - Đổi tên tab `LP152` → **`Hóa chất cắt mạch`** và nhãn quyền `latex.lp152` → `"xem / nhập hóa chất cắt mạch (bí mật)"`.
  - Form hồ: hàng đầu 4 cột cân đối (**Ngày đánh đông · Vị trí hồ · Mã nguồn gốc · Chứng nhận**, `latex_tank_save` lưu `ngans.chung_nhan`); Chủng loại dự kiến mặc định chọn **`CV60`** khi tạo mới; bỏ ô `C% acid` ở header, chỉ giữ ở dòng **Acid formic** (mở mặc định) trong khung Hóa chất kèm gợi ý/cảnh báo Parem.
  - Điều xe (`dispatch/page.tsx`): tách rõ 2 tab **`Mủ tạp | Mủ nước`** (lọc cả Danh sách, StatGrid, Thống kê, nhân bản phiếu cùng dây chuyền; dropdown Loại NL ở Mủ nước chỉ có `Mủ nước`, ở Mủ tạp loại `Mủ nước`).
  - Rà soát toàn hệ thống đổi nhãn hiển thị **"Ký hiệu KT" / "Ký hiệu kỹ thuật"** → **"Mã nguồn gốc"**; sửa `openEdit` ở `storage/page.tsx` khôi phục đúng bộ lọc `Mã nguồn gốc` đã lưu của ngăn thay vì reset về "Tất cả".

## Đợt 2C + Định mức HAS theo mùa — Phiếu F04 (`NMCB-QT01-F04`) + Duyệt 2 lần + Bản cứng ISO (2026-12-11, chờ chạy migration 20261261 + test tay)
Migration `20261261_latex_f04.sql` (**chạy tay SAU 20261260, TRƯỚC deploy**).
- **Định mức HAS theo mùa cho CV50/CV60**: cột `latex_threshold_versions.has_kg_per_tan` (mặc định `1,5 kg/tấn`, đổi theo phiên bản ngày áp dụng ở Cài đặt → Ngưỡng kiểm hồ). Trên Form hồ (`latex-tank-form.tsx`), với CV50/CV60 tự tính & điền sẵn `1,5 × QK (tấn)` (ưu tiên Σ QK NM xe, fallback QK hồ), cho sửa tay + nút `tự tính`.
- **Duyệt 2 lần Phiếu F04 (`NMCB-QT01-F04`)**:
  - Quyền mới `storage.latex_f04_approve` (seed `admin`, nhãn `"duyệt phiếu tiếp nhận đánh đông (F04)"`).
  - Bảng `latex_day_approvals` + nhật ký bất biến `latex_day_approval_logs` + 3 RPC: `latex_f04_approve_tiep_nhan` (Lần 1 — mọi hồ của ngày đã Đóng trở lên), `latex_f04_approve_can_doi` (Lần 2 — đã duyệt tiếp nhận & mọi hồ `Đã sản xuất`), `latex_f04_unapprove` (chỉ admin, bắt buộc lý do).
- **Model & PDF F04 (`src/lib/latex/f04-model.ts`, `src/lib/latex-f04-pdf.ts`, server action `loadLatexF04DayData`)**:
  - PDF A4 ngang bám sát `cung_cap_dl/MN/F04.png` (16 thông số, Xe mủ, Mương mủ + Bọt, Sử dụng hóa chất + Lô, in đầy đủ liều cắt mạch `PR0015/LP152` theo Phương án A) + trang **Cân đối thành phẩm** (QK NM, QK QLCL, chênh DRC, TP chính phẩm, Hạ cấp/bọt, Thu hồi /NM, /QLCL, dòng tổng ngày) + QR góc phải trên + mã tài liệu chân trang + 2 dấu bảo chứng duyệt có link `/xac-thuc-ban-cung/<token>`.
- **Bản cứng & ISO**: mở rộng `approval_snapshots` (`loai = 'latex_f04'`, sự kiện `duyet_tiep_nhan` / `chot_can_doi`, fingerprint tự phát hiện sửa hồ sau duyệt), `iso_generated_records` (`modun = 'storage'`, `loai = 'F04'`, lần 2 tự thay thế bản lần 1 thành bản hiện hành), và `/api/public/snapshot-verify/[token]`.
- **UI & Chuông**: màn Hồ (`latex-storage-view.tsx`) nhóm theo ngày đánh đông có dải F04 (badge + nút mở `/dashboard/storage/f04/[ngay]` + nút duyệt nhanh); trang chi tiết 70/30 `/dashboard/storage/f04/[ngay]`; chuông việc (`module-tasks.ts`) báo "F04 chờ duyệt tiếp nhận" / "F04 chờ chốt cân đối".
- Kiểm: `node --experimental-strip-types scripts/check-latex-f04.mjs`.

## Sửa sau test thật trên `main` — Tab Dự đoán Mủ tạp/Mủ nước · Mã nguồn gốc tự động & Ghi chú tự do · Chặn 100% QK hồ & Tách hồ khi quét (`20261265`)
Migration `20261265_product_origin_notes_and_latex_split.sql` (**chạy tay SAU 20261264, TRƯỚC deploy**).
- **Dự đoán số lô (`product/predict/page.tsx`, `actions.ts`, `transfer-panel.tsx`)**: bộ chuyển dây chuyền **`Mủ tạp | Mủ nước`** cấp trang, lọc đồng bộ Tạo dự đoán, Chuyển ngăn/hồ dự kiến (`TransferPanel`), Lịch sử dự đoán (`loadPredictionBatches` filter `dayChuyen`), và khối Ngăn/Hồ đã đóng dự kiến.
- **Tách bạch Mã nguồn gốc (`ghi_chu`) & Ghi chú vận hành (`ghi_chu_quet`)**:
  - `resolveAutoOriginCode` (`src/lib/lot-source.ts`) tự động điền Mã nguồn gốc theo ưu tiên Hồ/Ngăn nguồn → Hậu tố mã lô → rỗng (Nông trường).
  - Màn quét QR (`product/confirm/page.tsx`): Mã nguồn gốc hiển thị **chỉ đọc** (bỏ `RequiredNoteSelect`, không cho thêm bừa vào `required_notes`); ô **"Ghi chú (nếu có)"** là text tự do thật (`ghi_chu_quet`) lưu trên `product_confirm_drafts`, `lot_transactions`, `lots`, hiển thị ở Hub màn quét, Danh sách Thành phẩm và Chi tiết lô (`/dashboard/product/lot/[id]`).
  - Rà soát nhãn lọc Thành phẩm & `RequiredNoteSelect` đổi hết sang `"Mã nguồn gốc"`.
- **Chặn vượt 100% quy khô hồ & Action "Tách hồ" có điều kiện khi quét Mủ nước**:
  - Hàm thuần `computeLatexTankScanConstraint` & `pickActiveTankForKienScan` (`src/lib/product-prediction-3tier.ts`): trần số bành tính động theo quy khô còn lại thực tế của hồ (`tong_kho − committedKg − pendingDraftKg`, trần `100%` QK hồ) kết hợp phân bổ `kien_allocations` (vd `02cs/26 B = 20 bành` ⇒ gợi ý & khóa cứng `≤ 20`, chặn ở cả UI, `saveDraftKien`, `updateDraftKien`, và RPC `submit_confirm_draft_batch`).
  - Nút **"Tách hồ"** CHỈ hiện khi quét đến kiện cuối/kiện chia bành của hồ hoặc gán trọn kiện sẽ vượt QK hồ; cho chọn Hồ thứ 2 đang SX (tự gợi ý hồ nối tiếp nếu có trong `kien_allocations`) và 1 lần Lưu tạm tạo 2 nháp độc lập (`is_tank_split = true`).
  - Cập nhật `latex_tank_kien_progress` chỉ đếm bành thật gắn đúng `lt.ngan_id = p_ngan_id` & khớp `loai_csr` + `kien_allocations`, tránh chốt nhầm Hồ 1 khi kiện được chuyển sang Hồ 2.
- Kiểm: `node --experimental-strip-types scripts/check-latex-confirm-split.mjs`.

## Sửa lỗi trùng `ma_lo` khác `loai_csr` · Dãy lô bỏ tách `loai_banh` · Chia tab Sản lượng (`20261266`)
Migration `20261266_lot_series_ignore_loai_banh.sql` (**chạy tay SAU 20261265, TRƯỚC deploy**).
- **Quy tắc dãy số lô `(factory_id, loai_csr, suffix, year)` — KHÔNG tách theo `loai_banh`**:
  - Giữ nguyên unique index `20261263` theo `(factory_id, loai_csr, ma_lo)` — mỗi chủng loại (`CV60`, `CV50`, `3L`, `CSR10`, `CSR20`...) và mỗi hậu tố nguồn gốc/chứng nhận (`cs`, rỗng, `m`, `gctpk`...) là 1 dãy lô độc lập, nhưng **không tách theo trọng lượng bành** (`35 kg`, `33.33 kg`, `20 kg`), bọc, pallet (vd `CV60 cs 35kg` `01cs..04cs/26` → `CV60 cs 20kg` nối tiếp `05cs..06cs/26`).
  - Bỏ lọc `loai_banh` khi tính `MAX(num)+1` trong RPC `create_lot_prediction_batch` (`20261266`), `suggestNextLotNum` (`product/predict/actions.ts`), và `LotSeries` / `isSameLotSeries` / `jumpLotNums` (`product/page.tsx`, bổ sung đúng `suffix` vào series; vẫn giữ kiểm khớp `loai_banh` khi nối tiếp kiện dở dang vào cùng 1 lô vật lý).
- **Sửa 4 lỗi `loai_csr` khi quét kiện & mở QR (`1cs/26` CSRCV60 bị dính nhầm CSR10 đã sản xuất)**:
  - `product-label-client.tsx` & `kien-swap-ngan-modal.tsx`: truyền đủ `&csr=` trên link `"Xác nhận sản xuất"` và vào `loadKienSwapContext` / `swapKienNgan`.
  - `confirm/actions.ts` (`resolveKienForConfirm`), `src/lib/product-label.ts`, và `src/lib/confirm-csr-disambiguation.ts`: khi QR cũ thiếu `&csr=` nhưng nhiều chủng loại dùng chung `ma_lo`, tự ưu tiên chủng loại còn mở (`predicted`/`partial`/`partial_kien`, vd tự mở `CSRCV60` bỏ qua `CSR10` đã xong); nếu ≥ 2 chủng loại cùng đang mở trả trạng thái `ambiguous` để người dùng chọn đúng chủng loại.
  - `loadConfirmOfflinePack` & `confirm/page.tsx`: đổi khóa gói offline `sources` và `lotNap` sang `makeOfflineSourceKey(loai_csr, ma_lo)` để 2 chủng loại trùng `ma_lo` không ghi đè nhau; lọc `offline.queue` và `loadLotNapStates` theo `loai_csr`.
  - `checkOtherIncompleteLotsForCategory`: bổ sung `.eq("loai_csr", loaiCsr)` trên truy vấn `product_confirm_drafts`.
- **Sản lượng (`/dashboard/output`)**: chia 2 tab **`Mủ tạp | Mủ nước`** cho Danh sách, Thống kê và Form nhập tay (`OutputForm`, có nút phụ `"Hiện tất cả loại mủ"` nếu cần nhập chuyến hỗn hợp; tự giữ đủ 5 dòng khi sửa bản ghi hỗn hợp); giữ **Duyệt ngày**, **PDF ngày**, **Import Excel** và **Hỗ trợ kỹ thuật** gộp chung cả 2 dây chuyền; đổi nhãn lọc còn sót sang `"Mã nguồn gốc"`.
- Kiểm: `node --experimental-strip-types scripts/check-latex-confirm-split.mjs` (10/10 PASS).

## Sửa sau test 2C (2026-12-12, chờ chạy migration 20261267 + script dọn + test tay)
Kế hoạch: `.claude/plans/ke-hoach-sua-sau-test-2c-2026-12-12.md`.
- **NH3 không nhận — nguyên nhân gốc**: cùng ngày có phiếu Điều xe Mủ tạp + Mủ nước; ghi ngược Sản lượng từng ghi `kl_mn` vào
  dòng phiếu Mủ tạp ⇒ màn chọn xe của hồ hiện xe phiếu Mủ tạp (NH3 trống) và chọn trùng chuyến. Sửa: `writeBackToDispatch`
  (rule 15) tách theo dây chuyền; `isLatexTrip` chỉ nhận dòng/phiếu `day_chuyen = Mủ nước` (dòng không có dây chuyền mới dự
  phòng theo `kl_mn`); `pickLatexTrips` chỉ dùng dự phòng khi ngày không có phiếu Mủ nước nào; form hồ chặn chọn 2 lần cùng
  (ngày, xe, chuyến) (`latexTripBusinessKey`); trigger `trg_latex_tank_trucks_guard_dup_trip` (20261267) chặn ở DB.
  20261267 phần 1 CHỈ khớp đúng `trip_ref` (bỏ dự phòng theo xe/chuyến). Dọn dữ liệu cũ:
  `scripts/repair-latex-dispatch-line-mix.mjs` (xem trước → `--apply`, sao lưu `../rubber-erp-backups/`).
- **Form hồ**: hồ mới bắt đầu rót = ngày đánh đông 13:00; kết thúc rót tự tính = bắt đầu + số mương × 5 phút tới khi sửa tay
  ("tự tính lại"). Chân form "✓ Đã điền đủ thông tin hồ" / "Còn thiếu: …"; nút **"Lưu & đóng hồ"** chỉ bật khi đủ. Danh sách:
  "Đóng hồ" chỉ hiện khi đủ, ngược lại nhãn "Thiếu thông tin" (tooltip). Điều kiện đủ = hàm thuần
  `src/lib/latex/tank-completeness.ts` (RPC Đóng hồ + DRC NM & QLCL mọi xe + thể tích + DRC hồ + pH đầu, CV thêm pH có HAS +
  Mooney + C% formic + số mương thực tế + kg Acid formic, CV thêm HAS). Vẫn lưu được khi chưa đủ.
- **Dự đoán hồ**: khối phân rã "Trần dự đoán − thành phẩm đã quét − đã dự kiến − giữ chỗ − tiếp tục lô dở dang = còn cho lô
  mới → lô mới tối đa" (`PredictPreview.capKg/existingRealKg/predictedKg/reservedKg/continuationKg`). Ví dụ thật H11 10/12:
  12.127,6 − 560 − tiếp tục 2cs C+D 2.520 = 9.047 ⇒ lô mới 1 lô 3 kiện 6 bành (9.030) — không phải lỗi tính.

## Sau test 2C — kết quả (2026-12-12)
Test mục 3–5 bàn giao ĐẠT. Dữ liệu test 10/12 người dùng đã tự xoá ⇒ việc treo H11 thiếu DRC / phiếu Mủ tạp trùng ĐÓNG. Ảnh
"Phiếu điều xe" dòng dây chuyền đổi song ngữ "ជ័រទឹក/Mủ nước" | "ជ័រកក/Mủ tạp" (`dispatch-plan-image.ts`).

## Trần 105% QK hồ (2026-12-13, chờ chạy migration 20261270)
Dự đoán + quét + gửi nháp hồ Mủ nước tối đa 105% quy khô (trước 100%) — QK chỉ là ước tính. Không bấm "Tách hồ" thì mọi bành quét
vẫn ghi vào hồ đó ⇒ Cân đối F04 đủ số. Hồ B chưa dự kiến mà nhận phần tách từ hồ A: dự kiến hồ B = 105% QK B − TP đã quét (gồm bành
tách) − phần còn lại của lô dở dang (kiện còn lại làm tiếp ở B) ⇒ phần dư mới chia lô mới. Mọi `CREATE OR REPLACE
submit_confirm_draft_batch / create_lot_prediction_batch` về sau chép từ 20261270.

## Sửa sau test T1–T10 (2026-12-13, chờ chạy migration 20261272 + test tay)
Migration `20261272_latex_tsc_nh3_carry.sql` (chạy SAU 20261271, TRƯỚC deploy; mọi `CREATE OR REPLACE latex_tank_save / latex_tank_close`
về sau chép từ file này).
- **TSC → DRC**: xe (cột "TSC (g)") và hồ ("TSC hồ (g)") nhập GAM còn lại sau đốt mẫu 10 g; DRC = g / 10 × 100 × hệ số, chỉ đọc.
  Hệ số theo nhóm nguồn NT / TM / GC, riêng xe và hồ, theo phiên bản ngày áp dụng (`latex_threshold_versions.tsc_he_so_{xe|ho}_{nt|tm|gc}`,
  mặc định xe 0,89 / hồ 0,882; Cài đặt → Dây chuyền Mủ nước → Ngưỡng kiểm hồ). RPC tự tính lại DRC khi có TSC (không tin client).
  DRC QLCL vẫn nhập thẳng %. Hồ / xe cũ không có TSC giữ DRC cũ (hiện xám). Thuần: `tscToDrc`, `pickTscFactor`, `tscGroupOf`
  (`settings-version.ts`).
- **Form hồ**: Hồ → Xe mủ → Thông số hồ → Rót & mương → Hóa chất. Bảng mương bỏ cột "Rót (ph)" và "pH đđ Parem"; ô pH đđ tự điền
  pH Parem (tới khi sửa tay, cờ `phManual`), lệch quá dung sai ⇒ viền vàng; trống ⇒ đỏ + "Còn thiếu: pH đđ M…" ⇒ "Lưu & đóng hồ" mờ;
  `latex_tank_close` cũng chặn mương thường chưa có pH.
- **NH3 cấp xe** (sửa sau test 2026-12-13): MỖI CHUYẾN tối đa `nh3_cap_mac_dinh_lit` (30 lít); chuyến ĐẦU của xe trong ngày tối đa
  30 − phần DƯ mang sang của XE (lít theo C% dòng). Kiểm mọi dòng chưa khoá khi lưu (kể cả dòng đã lưu); tự điền chỉ sau khi tải xong dư. Dư (quy 10%)
  = cấp các ngày trước − dùng tại hồ các ngày trước − đã trả (`latex_nh3_xe_balance`). Điều xe: dòng mới đầu tiên của xe tự điền trần,
  chip "Dư N" + nút "Đã trả" (`latex_nh3_return_confirm` ⇒ `latex_nh3_returns`), vượt trần ⇒ đỏ + chặn lưu. Hồ: NH3 dùng tính theo
  "bể" xe/ngày = Σ cấp chuyến trong ngày + dư mang sang − đã dùng ở hồ khác (client + RPC). Tab Hóa chất: bảng "Đã xác nhận trả".
- **Dự đoán số lô hồ**: Loại CSR khoá = `csr_du_kien` của hồ; hậu tố khoá theo (nguồn gốc, chứng nhận hồ) tra bảng `suffixes`
  (`resolveTankSuffix` trong `src/lib/lot-source.ts`: NT ⇒ nguồn NT + chứng nhận khớp, TM ⇒ nguồn TM / Thu mua, GC… ⇒ mã = mã nguồn gốc);
  0 / nhiều kết quả ⇒ chặn. Server `createLotPredictionBatchMulti` kiểm lại.
- **Ngày SX ≥ ngày đánh đông**: trigger `trg_lot_transactions_tank_date` + `trg_product_confirm_drafts_tank_date` (mọi đường ghi: quét,
  gửi nháp, nhập tay, admin sửa, đổi hồ).
- Thành phẩm: F09 ở dòng ngày lập theo tab đang xem (Mủ tạp | Mủ nước), không hỏi chọn.
- Dự đoán: nhãn hồ "H11 · CV60 · 14/12/2026 — H11 (Đóng · còn … kg)". Mương: pH đđ lệch Parem ⇒ chữ "Lệch Parem 5,30 ± 0,2".
- Kiểm: `node --experimental-strip-types scripts/check-latex-tsc.mjs` (15/15).
- PDF phiếu hồ + F04 in TSC (g) (2026-12-14): cột "TSC (g)" ở bảng Xe mủ, "TSC hồ (g)" ở thông số hồ; xe/hồ cũ không TSC ⇒ ô trống.
  F04 bản cứng đã lưu bất biến.

## Việc treo sau test 2026-12-14
Định dạng TSC / DRC / pH xx,xx, Thông số hồ 1 hàng, bảng Xe không cuộn ngang, TSC > 10 chặn tại ô, Meta = 0,1 kg/tấn QK hồ, QK hồ =
thể tích × DRC (không nhân hệ số lít→kg khi có TSC), sửa đồng bộ Hồ ↔ Sản lượng (Sản lượng là gốc, migration 20261273):
`.claude/plans/ban-giao-latex-dong-bo-san-luong-2026-12-14.md`.

## Sản lượng là gốc + gọn form hồ + Meta / QK hồ (2026-12-14, chờ chạy migration 20261273 + test tay)
Migration `20261273_latex_production_source.sql` (chạy SAU 20261272, TRƯỚC deploy; mọi `CREATE OR REPLACE latex_tank_save` về sau chép từ file này).
- `production_records.mn_tu_ho` (true = số Mủ nước do hồ ghi; backfill theo `nguoi_upload = 'Hồ hỗn hợp'`). Trigger
  `trg_production_records_mn_source`: ghi Mủ nước KHÔNG phải service_role (file / form tay) ⇒ `mn_tu_ho = false` (số gốc).
- `latex_trip_production_goc(factory, trip_ref)`: Sản lượng gốc của chuyến (Σ mọi đội, `mn_tu_ho = false`, DRC BQ theo KL tươi).
  `latex_tank_save`: chuyến có Sản lượng gốc ⇒ Σ KL chuyến qua MỌI hồ ≤ Sản lượng + 0,5 kg, DRC QLCL = DRC Sản lượng.
- Hồ → Sản lượng (`syncLatexToProduction`): chuyến có Sản lượng gốc ⇒ KHÔNG ghi (bỏ xe khỏi hồ không đổi Sản lượng); chuyến chưa có
  / mn_tu_ho ⇒ ghi như cũ + `mn_tu_ho = true`; không còn ở hồ nào ⇒ 0. Ghi ngược Điều xe chỉ ngày có đổi.
- Sản lượng → Hồ (`syncProductionToLatex`, sau nhập file + lưu tay): DRC QLCL theo Sản lượng; KL = Sản lượng khi chuyến chỉ ở 1 hồ,
  chia nhiều hồ ⇒ cảnh báo lệch; bỏ qua hồ ngày F04 đã chốt cân đối; tính lại `ngans.tong_tuoi / tong_kho`. Nhập file: `MN_FROM_HO`
  chỉ là thông tin "số mới sẽ cập nhật sang hồ". Form tay chỉ khoá ô Mủ nước khi số hiện tại do hồ ghi.
- Form hồ: `AvailableTrip.prodLocked` / `usedTanks`; ô chọn xe ẩn chuyến gốc đã đổ hết, còn phần ⇒ "còn X kg · đã đổ Y kg vào H11";
  xe gốc: DRC QLCL chỉ đọc (nhãn "Sản lượng"), KL > còn lại ⇒ đỏ "≤ X" + chặn lưu.
- Định dạng TSC / DRC / pH / C% formic 2 số lẻ cố định (`toFixedInputText`); Thông số hồ 1 hàng ở ≥ lg; bảng Xe không cuộn ngang ≥ md
  (Mã nguồn gốc dưới ô Xe, QK NM · QLCL 1 cột); TSC ngoài (0; 10] ⇒ "≤ 10 g" tại ô + chân form "Còn lỗi: …", nút Lưu mờ.
- QK hồ = `tankQkHoKg` (f04-model.ts): có TSC ⇒ lít × DRC / 100; hồ cũ DRC thẳng ⇒ × hệ số lít → kg. F04 bản cứng cũ bất biến,
  ngày đã duyệt dựng lại có thể ra bản cứng mới.
- Meta: `latex_threshold_versions.meta_kg_per_tan` (0,1), ô ở Cài đặt → Ngưỡng kiểm hồ; form tự điền khe `meta_10` = định mức × QK
  hồ (thiếu ⇒ Σ QK NM), sửa tay + "tự tính".
- Kiểm: `scripts/check-latex-tsc.mjs` (thêm ca định dạng, QK hồ, Meta); `scripts/check-latex-production-sync.mjs --from --to` (chỉ đọc).
  Chạy 2026-12-14 (chưa migration): ngày 16 xe 18A, 22A Sản lượng Mủ nước = 0 ⇒ tải lại file Sản lượng ngày 16.

## Sửa sau test 20261273 (2026-12-14, chờ chạy migration 20261274 + test lại)
Migration `20261274_latex_fixes_after_test.sql` (chạy SAU 20261273; mọi `CREATE OR REPLACE latex_tank_save` về sau chép từ file này).
- NH3: form hồ tính giới hạn bằng RPC `latex_nh3_xe_pools(ngày, xe[], hồ đang sửa)` = cấp trong ngày + dư mang sang − đã dùng ở hồ
  khác (theo xe/ngày, đúng công thức `latex_tank_save`; trước đây form cộng từng chuyến và cắt âm về 0 ⇒ gợi ý 15 ở hồ thứ 2 dù hồ
  đầu đã dùng hết). Tooltip ô NH3 hiện đủ 3 số. Câu lỗi máy chủ nêu "cấp trong ngày + dư − đã dùng ở hồ khác". Chưa có RPC ⇒ cách cũ.
- Trigger `trg_production_records_mn_source`: nhập file (đổi `import_batch_id`) ⇒ số gốc kể cả khi số trùng số hồ đã ghi.
- Chuyến có Sản lượng gốc mà còn dòng cũ do hồ ghi (đội khác) ⇒ dòng đó về 0 (cả 2 chiều đồng bộ), tránh cộng trùng.
- (2026-12-14, sau test 20261274 PASS) Form hồ chờ chuyến (`loadAvailableLatexTrips`, khoá ngày + hồ) và bể NH3 (`latex_nh3_xe_pools`,
  khoá danh sách xe) tải xong mới đánh giá giới hạn KL / NH3 và hiện nhãn "Sản lượng": trong lúc tải ô hiện "đang tải…", chân form
  "Đang tải giới hạn Sản lượng / NH3…", nút Lưu khoá (`tripsReady` / `nh3Ready` / `limitsReady`).

## Cải tiến sau test (2026-12-14, chờ chạy migration 20261275 + test tay)
- Mã hồ trùng ngày: form chặn NGAY khi gõ (đỏ dưới ô Vị trí hồ + chân form "Còn lỗi", nút Lưu khoá). Gợi ý mã hồ = mọi mã đã từng
  lưu ∪ H11/H12/H21/H22 (`loadLatexTankOccupancy`, `src/lib/latex/tanks-client.ts`). RPC vẫn chặn như cũ.
- Mương còn bận: số mương thực tế đang thuộc hồ khác CHƯA "Đã sản xuất" (hoặc cùng ngày đánh đông) ⇒ ô mương đỏ "Bận: H11 15/12",
  chặn lưu (`busyTroughOwner` ↔ `latex_tank_save` 20261275 — 2 nơi phải khớp). Hồ chuyển Đã sản xuất ⇒ mương rảnh.
  Mọi `CREATE OR REPLACE latex_tank_save` về sau chép từ `20261275_latex_trough_busy.sql`.
- Phím Enter: sang ô nhập kế tiếp (input / select theo thứ tự màn hình; textarea giữ xuống dòng; ô datalist chờ điền gợi ý) —
  `use-arrow-nav.ts`.
- TSC dữ liệu cũ: `scripts/fill-latex-tsc.mjs` (xem trước → `--apply`): TSC = DRC ÷ hệ số ÷ 10 (2 số lẻ), DRC tính lại, tính lại
  `ngans.tong_kho`. ĐÃ `--apply` 2026-12-14: 1 hồ + 17 xe (sao lưu `../rubber-erp-backups/fill-latex-tsc-*.json`).

## Lò sấy Mủ nước (2026-12-29, chờ test Preview; migration 20261291 đã chạy)
Đặc tả + test tay: `.claude/plans/ban-giao-lo-say-buoc3-2026-12-24.md` mục 3r. Engine chung với Mủ tạp (rule 06 mục 4.37), khác ở cấu hình `defaultDryerConfig("Mủ nước")`:
- 18 thùng, 28 hộc; bành/thùng 35 kg = 14, 33,33 kg = 15, 20 kg = 24. Thùng lẫn 2 loại bành tính theo phần chiếm chỗ (8 bành 35 kg còn chỗ cho 10 bành 20 kg). Cân lại ±20 g, bành 20 kg ±10 g.
- Bề dày tờ mủ chỉ MC3 7,5–10,5 mm. Để ráo tối thiểu = thời gian ra lò 1 thùng của chế độ đang chạy, tối đa 60 phút.
- Trực ca ghi 1 lần / mương ở tấm "Cán mương" (`dryer_troughs`, quy tắc ở `src/lib/dryer/trough.ts`); mương của thùng = mương đang cán lúc (giờ vào lò − để ráo). Trigger ghi
  giờ cán về `latex_tank_troughs.gio_can_thuc_te`. Chưa ghi mương ⇒ chỉ nhắc, cột mương F06 trống. Sửa được tới khi chốt ca.
- Mủ nước KHÔNG còn "Gửi tất cả" / "Kết thúc ca" ở màn quét. Phiếu: F06 (cán sấy) và F13 riêng của lò Mủ nước.
