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
