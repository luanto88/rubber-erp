# Bàn giao 2026-12-14 — Định dạng số hồ Mủ nước + gọn form + Meta + đồng bộ Hồ ↔ Sản lượng (Sản lượng là gốc)

Người dùng đã chốt (2026-12-14): Sản lượng là gốc; Meta = 0,1 kg / tấn QK hồ; QK hồ = thể tích × DRC hồ (DRC từ TSC đã nhân hệ số
hồ 0,882 — không nhân hệ số lít→kg lần 2). B + C phiên trước (PDF TSC, Định mức Đợt 5A bước 4–8) CHƯA commit — commit chung sau khi test.
Test 2026-12-14: PDF TSC PASS; định dạng TSC / DRC / pH bỏ số 0 cuối = lỗi (mục dưới). Định mức KTKT người dùng test sau.

### Phân tích luồng hiện tại (đã đọc code)
- Điều xe là danh sách chuyến (`dispatch_entries.rows`, `trip_ref = entry_id::row_id`). Sản lượng (`production_records`) ghi
  ngược KL/DRC sang Điều xe qua `writeBackToDispatch` (`output-types.ts`).
- Chọn xe vào hồ (`loadAvailableLatexTrips`, `src/lib/latex/tanks-client.ts:284`): KL tươi + DRC QLCL ưu tiên Sản lượng
  (`loadProductionMnForDate`), dự phòng Điều xe; `usedKg` = đã đổ hồ khác. Form (`latex-tank-form.tsx` `addTrip` ~600) điền KL =
  còn lại, DRC QLCL = Sản lượng — **cả 2 ô vẫn sửa tự do**.
- Lưu hồ ⇒ `syncLatexToProduction` (`storage/latex-actions.ts:48`) cho chuyến của hồ + chuyến vừa bỏ: mỗi chuyến
  `mn_tuoi = Σ KL mọi hồ`, `mn_drc` = BQ DRC QLCL, chuyến không còn ở hồ nào ⇒ **mn_* = 0** ⇒ `writeBackToDispatch`.
  ⇒ Hồ là GỐC, GHI ĐÈ số file. Đây là nguyên nhân 2 xe ngày 16 về 0 (Điều xe giữ chuyến, KL Điều xe cũng thành 0 qua ghi ngược).
- Nhập file Sản lượng: chuyến đang ở hồ gắn `MN_FROM_HO`, sau nhập lại gọi sync ⇒ số file bị hồ ghi đè (`output-import.tsx` ~458, ~681).
  Form tay Sản lượng khoá ô Mủ nước "Từ hồ" (`output-form.tsx` ~158, ~492).
- Ô chọn xe (`freeTrips`, form ~975, ~1075) hiện cả chuyến đã đổ HẾT vào hồ khác (chỉ ghi "đã đổ … vào hồ khác").
- Trả lời câu hỏi người dùng: hiện tại sửa KL / DRC QLCL ở hồ ĐƯỢC và ghi đè thẳng Sản lượng + Điều xe — sẽ đổi như dưới.

### Quy tắc mới — Sản lượng là gốc
- Migration `20261273_latex_production_source.sql` (chạy SAU 20261272): `production_records.mn_tu_ho BOOLEAN NOT NULL DEFAULT
  false` (true = số Mủ nước do hồ ghi, chưa có file/nhập tay); backfill true khi `nguoi_upload = 'Hồ hỗn hợp'`. `latex_tank_save`
  chép từ 20261272 + kiểm: chuyến có Sản lượng "gốc" (mn_tuoi > 0 và mn_tu_ho = false, khớp ngày + xe gốc + chuyến, Σ mọi đội) ⇒
  Σ KL chuyến qua MỌI hồ ≤ mn_tuoi + 0,5 kg (báo "Xe X c1 còn Y kg"), và `drc_qlcl_pct` = DRC Sản lượng (ghi đè số client).
  Mọi `CREATE OR REPLACE latex_tank_save` về sau chép từ 20261273.
- `syncLatexToProduction` viết lại: bỏ qua chuyến có Sản lượng gốc (không ghi gì); chỉ chuyến chưa có / mn_tu_ho = true mới ghi
  (`mn_tu_ho = true`); chuyến không còn ở hồ nào + mn_tu_ho = true ⇒ mn_* = 0, mn_tu_ho = false (giữ dòng để ghi ngược Điều xe về 0);
  không bao giờ đụng dòng gốc. Ghi ngược Điều xe chỉ ngày có thay đổi.
- Chiều ngược `syncProductionToLatex(token, fid, ngay[])` (server action mới, latex-actions.ts): sau nhập file / lưu tay Sản lượng ⇒
  cập nhật `latex_tank_trucks.drc_qlcl_pct` theo DRC Sản lượng cho mọi hồ có chuyến đó; KL: chuyến chỉ ở 1 hồ ⇒ KL = mn_tuoi, chia
  nhiều hồ ⇒ không đổi, trả cảnh báo "Σ hồ X ≠ Sản lượng Y". Bỏ qua hồ thuộc ngày F04 đã chốt cân đối (báo tên). Nhập file + form tay:
  set `mn_tu_ho = false` khi ghi Mủ nước; bỏ `MN_FROM_HO` (đổi thành cảnh báo "Chuyến đang ở hồ — số mới sẽ cập nhật sang hồ"),
  bỏ khoá "Từ hồ" ở form tay khi dòng là gốc (chỉ khoá khi mn_tu_ho = true).
- Form hồ: `AvailableTrip` thêm `prodLocked` (Sản lượng gốc). Ô chọn xe ẨN chuyến gốc đã đổ hết (`usedKg ≥ freshKg − 0,5`); còn một
  phần ⇒ "còn X kg · đã đổ Y kg vào H11" (tên hồ: thêm `ma_ho` vào truy vấn `latex_tank_trucks` join `latex_tanks`). Chuyến không có
  Sản lượng gốc vẫn chia tự do như cũ. Dòng xe có `prodLocked`: DRC QLCL chỉ đọc (nhãn "Sản lượng"), KL chặn > còn lại (viền đỏ,
  "≤ X"), nút ↻ giữ. Bỏ xe khỏi hồ KHÔNG đổi Sản lượng.
- Sửa dữ liệu ngày 16: dòng đã bị ghi 0 không phân biệt được ⇒ người dùng tải lại file Sản lượng ngày 16 (sau bản sửa); script chỉ đọc
  `scripts/check-latex-production-sync.mjs --from --to` liệt kê chuyến: Σ hồ ≠ Sản lượng, Sản lượng 0 mà Điều xe còn chuyến, mn_tu_ho.

### Định dạng số xx,xx
- `src/lib/latex/num.ts`: hàm mới `toFixedText(n, digits = 2)` (`toFixed` + dấu phẩy). Dùng khi blur / tự điền cho TSC (xe + hồ, đổi
  3 → 2 số lẻ), DRC QLCL, DRC NM nhập cũ, pH đầu, pH có HAS, pH đđ mương (cả giá trị Parem tự điền), C% formic. `toInputText` giữ cho
  KL / NH3 / kg hóa chất. Hiển thị chỉ đọc đã dùng `fmt2`.
- PDF / màn khác: `latex-tank-pdf.ts`, `latex-f04-pdf.ts` (dùng `fmtNumFixed` có sẵn), `storage-detail-dashboard.tsx`,
  `latex-storage-view.tsx`, `latex-line-settings-tab.tsx` (pH ngưỡng) — mọi pH / DRC / TSC in 2 số lẻ cố định.

### Gọn form hồ (`latex-tank-form.tsx`)
- Thông số hồ 1 hàng ở ≥ lg: `grid-cols-2 sm:grid-cols-4 lg:grid-cols-[1.3fr_repeat(6,1fr)]` (Thể tích rộng hơn; TSC, DRC, pH đầu,
  pH HAS, Mooney, PR0015); gợi ý dưới ô cỡ 10px, tối đa 2 dòng; NumField nhận `compact`.
- Bảng Xe bỏ `min-w-[980px]` ở ≥ md (giữ cuộn chỉ < md): gộp "Mã nguồn gốc" xuống dòng phụ ô Xe, ô nhập hẹp (KL w-20, TSC/QLCL/NH3
  w-16, `text-right`), QK NM / QK QLCL gộp 1 cột 2 dòng, thu padding — vừa modal 5xl không thanh trượt.
- TSC > 10 (hoặc ≤ 0): viền đỏ + chữ "≤ 10 g" ngay dưới ô (xe và hồ), nút Lưu / Lưu & đóng hồ mờ + "Còn lỗi: TSC …" ở chân form
  (RPC 20261272 đã chặn — giữ).

### Meta + QK hồ
- Migration 20261273 thêm `latex_threshold_versions.meta_kg_per_tan NUMERIC DEFAULT 0.1`; Cài đặt → Ngưỡng kiểm hồ có ô "Meta (kg /
  tấn QK)" cạnh HAS (`settings-version.ts`, `tanks-client.ts` stripNewThresholdCols thêm cột, `latex-line-settings-tab.tsx`).
- QK hồ: helper duy nhất `tankQkHoKg({ theTichLit, tscHoG, drcHoPct, heSoLitKg })` trong `f04-model.ts`: có TSC ⇒ `lít × DRC / 100`;
  hồ cũ DRC nhập thẳng (không TSC) ⇒ giữ `× he_so_lit_kg`. Thay ở form (dòng ~544), `calcTankQkHoKg` (F04, F14, `latex-actions.ts`
  ~302/486), PDF hồ. Cài đặt: nhãn hệ số đổi "Hệ số lít → kg (chỉ hồ cũ nhập DRC thẳng)". F04 bản cứng đã lưu bất biến; ngày đã
  duyệt dựng lại sẽ khác dấu vân tay ⇒ bản cứng mới (ghi rõ trong bàn giao test).
- Meta tự điền (mọi CSR, giống HAS ~570 / ~742 / ~1428): `autoMetaKg = meta_kg_per_tan × QK hồ / 1000` (thiếu QK hồ ⇒ Σ QK NM xe),
  khe `meta_10`, sửa tay được + "tự tính", dòng chú thích "0,10 kg/t × 12,000 t".

### Kiểm tra (phiên sau)
- `npx tsc --noEmit`, `npx eslint <file>`; `node --experimental-strip-types scripts/check-latex-tsc.mjs` (thêm ca toFixedText + QK hồ).
- Test tay: (1) form hồ gõ TSC "8" ⇒ "8,00", DRC QLCL "29,5" ⇒ "29,50", pH đđ Parem "5,3" ⇒ "5,30"; (2) Thông số hồ 1 hàng ở màn
  1366px, bảng Xe 5 xe không thanh trượt; (3) TSC 12 ⇒ đỏ + chặn lưu; (4) Meta CV60 QK 12.000 kg ⇒ 1,20 kg; QK hồ = lít × DRC;
  (5) ngày mới: tải file Sản lượng 3 chuyến Mủ nước → hồ A chọn 2 xe (DRC QLCL khoá, KL tối đa = file) → xoá 1 xe, lưu ⇒ Sản lượng
  + Điều xe KHÔNG đổi; chia 1 chuyến cho hồ A 3.000 + hồ B phần còn lại, chuyến đổ hết không còn ở ô chọn; (6) chuyến chưa có Sản
  lượng: hồ nhập KL + DRC ⇒ Sản lượng có số (mn_tu_ho), bỏ xe ⇒ về 0; sau đó tải file ⇒ file thắng, hồ cập nhật DRC QLCL;
  (7) tải lại file ngày 16 ⇒ 2 xe có lại số, script check sạch.

### Prompt mở đầu phiên sau
"Đọc CLAUDE.md, rule 32 mục cuối và `.claude/plans/ban-giao-latex-dong-bo-san-luong-2026-12-14.md`. Làm theo thứ tự: định dạng xx,xx →
gọn form + TSC > 10 → migration 20261273 (mn_tu_ho, meta_kg_per_tan, latex_tank_save) → QK hồ + Meta → đồng bộ Sản lượng là gốc 2
chiều → script kiểm. Lưu ý B + C (PDF TSC, Định mức 5A bước 4–8) chưa commit — commit chung sau khi người dùng test."

### Đã làm (2026-12-14, phiên sau) — chờ chạy migration 20261273 + test tay
Toàn bộ kế hoạch trên đã code (tsc + eslint sạch, `check-latex-tsc.mjs` / settings-version / f04 / f14 PASS). Không commit.
Khác bàn giao: mn_tu_ho tự về false bằng TRIGGER (ghi Mủ nước không phải service_role), không cần sửa payload nhập file / form.

### Test tay đợt 2026-12-14
0. Chạy `20261273_latex_production_source.sql` trên Supabase (sau 20261272).
1. Form hồ màn 1366px: Thông số hồ 1 hàng; bảng Xe 5 xe không thanh trượt ngang; gõ TSC "8" ⇒ "8,00", C% formic "6" ⇒ "6,00".
2. TSC xe 12 ⇒ ô đỏ "≤ 10 g", chân form "Còn lỗi: …", Lưu hồ + Lưu & đóng hồ mờ. TSC hồ 12 ⇒ tương tự.
3. Hồ CV60 thể tích 50.000, TSC hồ 2,54 (DRC 22,40) ⇒ QK hồ 11.200; khe Meta tự điền 1,12 kg "0,10 kg/t × 11,200 t", sửa tay ⇒ "tự tính".
   Cài đặt → Ngưỡng kiểm hồ có ô Meta.
4. Ngày mới: tải file Sản lượng 3 chuyến Mủ nước → hồ A chọn 2 xe: DRC QLCL chỉ đọc "Sản lượng", KL gợi ý = file, gõ lớn hơn ⇒ đỏ "≤ X".
   Bỏ 1 xe, lưu ⇒ Sản lượng + Điều xe KHÔNG đổi. Chia 1 chuyến: hồ A 3.000, hồ B phần còn lại ⇒ ô chọn ghi "còn X kg · đã đổ 3.000 kg
   vào H11"; đổ hết ⇒ chuyến biến mất khỏi ô chọn.
5. Chuyến chưa có Sản lượng: hồ nhập KL + DRC QLCL ⇒ Sản lượng có số (form tay khoá "Từ hồ"); bỏ xe ⇒ về 0. Sau đó nhập file có chuyến
   đó ⇒ file thắng, hồ cập nhật DRC QLCL (và KL nếu chỉ 1 hồ).
6. Tải lại file Sản lượng ngày 16 ⇒ 18A, 22A có lại số; `node --env-file=.env.local scripts/check-latex-production-sync.mjs
   --from=2026-12-01 --to=2026-12-31` ⇒ [1] 0, [2] chỉ còn chuyến thật sự không có Mủ nước.

## Sửa sau test 20261273 (2026-12-14) — test lại
0. Chạy `20261274_latex_fixes_after_test.sql`.
1. Hồ H11 dùng hết NH3 của xe 22A → H12 chọn 22A: ô NH3 gợi ý 0 (không còn 15), rê chuột ô NH3 thấy "Cấp trong ngày … + dư … − đã
   dùng ở hồ khác …"; nhập > còn lại ⇒ đỏ, không gửi lên máy chủ.
2. Mở sửa hồ đã lưu (H21, 15A dùng 15): không còn "NH3 vượt (≤ 0)" — giới hạn đã cộng lại phần của chính hồ đó.
3. Chuyến hồ đã ghi Sản lượng → nhập lại file Sản lượng (kể cả số trùng) → mở hồ: DRC QLCL là nhãn "Sản lượng", không phải ô nhập.
   Dữ liệu test trước migration: nhập lại file ngày đó 1 lần.

## Kết quả (2026-12-14, cuối ngày)
- Migration 20261271 → 20261274 ĐÃ CHẠY; test tay mọi bước trên PASS (kể cả Định mức 5A bước 3, 4, 5, 7, 8; bước 6 N/A — chưa có 8A
  đã ký cũ). Lỗi còn lại: form Sửa hồ chớp "≤ 0" / ô DRC QLCL 1–2 s đầu khi đang tải ⇒ đã sửa (rule 32 dòng cuối).
- Đã commit chung Mủ nước + PDF TSC + Định mức 5A (chưa push). Production phải chạy 20261268 → 20261274 TRƯỚC deploy.
