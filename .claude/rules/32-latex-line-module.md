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
