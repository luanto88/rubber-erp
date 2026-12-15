# Sửa sau test tay Mủ nước (2026-12-16) — 4 lỗi + chặn ngày SX lùi + gửi kiện theo công suất

## Context
Test tay sau đợt "cải tiến latex 2026-12-14" báo 4 lỗi, kèm 2 yêu cầu mới về màn quét:
1. Dự đoán số lô, tab **Mủ nước → Lịch sử** vẫn hiện thoáng đợt của ngăn Mủ tạp (`cung_cap_dl/mt.jpg`: N23-M-ĐC-X).
2. **Kết thúc ca** Mủ nước: hộp "Còn N lô dở dang" lẫn lô Mủ tạp (`44m/26`), chỉ có mã + kiện (`bn.jpg`).
   Phải đúng dây chuyền và ghi đủ: `02cs/26 · 35 kg · CV50 — Kiện C, D`.
3. Màn quét (cả 2 dây chuyền) chờ rất lâu sau khi quét.
4. F09 Mủ nước: cột "Loại CSR" xuống dòng "CSRCV6 / 0" (`tp.jpg`).
5. (Mới) Quét kiện cho ngày SX trước ngày sản xuất thật ⇒ CHẶN CỨNG, chỉ admin nhập bù.
6. (Mới) Chống quét dồn: kiện chỉ được GỬI khi đã đủ thời gian sản xuất theo công suất (người dùng chốt làm CUỐI CÙNG).

Thứ tự làm: Đợt 1 (mục 1–4) → Đợt 2 (mục 5) → Đợt 3 (mục 6). Mỗi đợt tsc + eslint + test tay riêng.

**Đợt 1 ĐÃ XONG + đã push 2026-12-16 (rule 06 mục 4.36). Phiên sau làm Đợt 2 rồi Đợt 3.**
Chỉ stage đúng các file Đợt 1 sửa (không stage file người dùng đang xoá trong `cung_cap_dl/` hay CLAUDE.md đang sửa dở),
cập nhật rule 06 / 32 + CLAUDE.md phần liên quan Đợt 1. Đợt 1 không có migration ⇒ push xong là lên production.
Đợt 2, 3 để phiên sau (ghi vào CLAUDE.md "Việc còn treo").

## Đợt 1 — 4 lỗi

### 1. Lịch sử dự đoán lẫn dây chuyền — `src/app/dashboard/product/predict/page.tsx`
Nguyên nhân: `loadHistory` (~dòng 532) giữ `batches` cũ khi đổi tab; không có số thứ tự lượt tải ⇒ phản hồi cũ về muộn đè.
- `histSeqRef` bỏ phản hồi cũ; tải lại từ đầu ⇒ `setBatches([])` ngay; nút đổi dây chuyền xoá `batches`.
- Lọc thêm ở client theo `batch.day_chuyen` (null ⇒ Mủ tạp), khớp server `actions.ts` 759–763.
- Nếu sau sửa vẫn thấy N23 ở Mủ nước ⇒ script chỉ đọc `scripts/check-prediction-batch-line.mjs` đối chiếu
  `lot_prediction_batches.day_chuyen` với ngăn (`loai_nl`, `la_ho`), báo dòng lệch; hỏi người dùng trước khi sửa dữ liệu.

### 2. Kết thúc ca — cảnh báo lô dở dang đúng dây chuyền
Nguyên nhân: `checkIncompleteLotsForDay` (`confirm/actions.ts` 1174) không lọc dây chuyền; dây chuyền ca (`lastScannedLine`)
chỉ tính SAU bước kiểm; UI `key={w.maLo}` (2 lô cùng mã khác CSR gộp sai).
- `LotCompletenessWarning` thêm `lotId`, `loaiCsr`, `loaiBanh`, `dayChuyen`; hàm nhận `dayChuyen?`, dây chuyền lô =
  `lots.day_chuyen || dayChuyenForCsr(loai_csr, grade)`; sắp CSR → bành → mã lô.
- `confirm/page.tsx`: tính dây chuyền Kết thúc ca TRƯỚC (state `endShiftLine`), dùng chung cho bước kiểm dở dang lẫn
  `proceedGenerateEndShiftReport`. Bước "còn nháp" cũng lọc theo dây chuyền đó.
- Hộp cảnh báo: "Còn 2 lô dở dang Mủ nước chưa đủ kiện"; dòng `02cs/26 · 35 kg · CV50 — Kiện C, D`
  (CSR bỏ tiền tố CSR/SVR, bành theo `loai_banh` — 20, 33,33, 35); `key={w.lotId}`. i18n vi + km.

### 3. Màn quét chậm — đo trước, sửa theo số đo
Nghi vấn từ code: `resolveKienForSingleCsr` (actions.ts 337–477) 4 vòng DB tuần tự; vòng cuối gọi
`loadLatexTankBalancesServer` (139–334) thêm ~5 vòng tuần tự; `loadGradeConfigServer` mỗi lần quét; page.tsx còn
`await loadActiveNgansForFactory` (lại tính balances) trước khi tắt spinner.
- Script `scripts/measure-confirm-lookup.mjs` (`_ts-alias-hook.mjs`, service role, cwd gốc repo) gọi thật
  `resolveKienForConfirm` cho 1 kiện Mủ tạp + 1 kiện Mủ nước, in ms từng vòng (bật bằng `CONFIRM_TIMING=1`).
- Sửa (không đổi kết quả `computeKienLookup`): vòng 2 + 3 song song (ngăn đã biết sau vòng 1 tra ngay, chỉ bổ sung ngăn
  từ `txRows`); grade + suffixes lên vòng 1; balances bước tx / nháp / dự đoán `Promise.all`; cache 60 s theo factory cho
  grade / packaging; page.tsx hiện form ngay khi có kết quả, danh sách ngăn tải nền ("Đang tải…").
- Số đo chỉ ra chỗ khác (Hub: lịch sử ca, điểm danh, gói offline) ⇒ sửa đúng chỗ đó, báo lại.

### 4. F09 cột Loại CSR một dòng — `confirm/shift-report-pdf.ts`
- `COLUMN_WIDTHS` (tổng 182 mm): Lô số 22 · Loại CSR 19 · Số bành 12 · K.lượng 16 · Bọc 35 · Thùng chứa 20 · Ngăn SX 33 · Trực ca 25.
- `fitFontSize` (dòng 259) áp thêm cột 0, 1 trong `didParseCell` ⇒ luôn 1 dòng (tối thiểu 5 pt). Bản cứng cũ bất biến.

## Đợt 2 — Chặn ngày SX lùi (chỉ admin nhập bù)
Người dùng chốt: thời gian thực là ngày 15 mà quét ngày SX 14 ⇒ chặn cứng, chỉ admin.
- "Ngày sản xuất hiện tại" = giờ nhà máy, mốc 05:00 (trước 5h = hôm qua) — đúng `getDefaultNgaySx` (page.tsx 211) để
  ca đêm 17:00–05:00 không bị chặn oan. Đưa hàm này về `src/lib/date-utils.ts` (`getFactoryProductionDayISO(at)`) dùng chung
  client + server.
- Chặn ở server `saveDraftKien` + `updateDraftKien` (+ RPC `submit_confirm_draft_batch` kiểm lại theo `created_at` nháp):
  `ngay_sx ≠ ngày sản xuất của thời điểm quét` và người thao tác không phải admin ⇒ từ chối "Ngày sản xuất phải là
  dd/mm (ngày hiện tại). Nhập bù ngày cũ cần admin." Mục mất mạng: so theo `queuedAt` (giờ quét trên máy), không theo giờ đồng bộ.
- UI: ô Ngày SX khoá cho người không phải admin (vẫn hiện giá trị); admin chọn tự do + dòng nhắc "Nhập bù".
- Các chặn có sẵn giữ nguyên: ca đã phê duyệt (`assertShiftNotLocked`), ngày SX ≥ ngày đánh đông hồ.
- Migration nếu cần sửa RPC: chép `submit_confirm_draft_batch` từ `20261270` (file mới nhất).

## Đợt 3 (làm cuối) — Gửi kiện theo công suất
Người dùng chốt: Lưu tạm không chặn; "Gửi tất cả" chỉ gửi kiện đủ điều kiện, kiện chưa đủ nằm lại nháp + cảnh báo chung;
công tắc "Tự gửi khi tới giờ"; mất mạng thì nháp nằm yên, người quét tự gửi lại; dung sai 20%; giờ ghi lên kiện = giờ đủ
điều kiện; kiện dở dang tính theo số bành thật; Kết thúc ca còn kiện chưa tới giờ ⇒ chặn, ADMIN được gửi bỏ qua; admin
bỏ qua mọi giới hạn công suất.

### Quy tắc
- Chuỗi theo DÂY CHUYỀN (mọi máy, mọi người): mốc = `quet_luc` lớn nhất đã gửi của dây chuyền (giao dịch gần nhất) + thời gian
  của chính giao dịch đó. Nháp chờ xếp theo `created_at`.
- Thời gian 1 nháp = `so_kg / 1000 ÷ công suất (t/giờ) × 0,8` (giờ). `so_kg` = bành thật × loại bành ⇒ kiện dở dang / Tách hồ
  tính đúng phần đã làm.
- Giờ đủ điều kiện nháp k = max(`created_at` nháp, giờ đủ điều kiện nháp trước + thời gian nháp trước). Gửi khi
  giờ đủ điều kiện ≤ bây giờ; `lot_transactions.quet_luc` = giờ đủ điều kiện.
- Công suất = `loadLatestProcessParam(dây chuyền, CSR)` (`src/lib/process-latest.ts`) — bản mới nhất tại thời điểm gửi.
  Chưa cấu hình ⇒ KHÔNG chặn + cảnh báo vàng "Chưa có công suất ở Kiểm soát quá trình".
- Chuỗi chỉ xét trong NGÀY SX + CA của nháp (kiện đầu ca không phải chờ ca trước).
- Ngày SX cũ do admin nhập bù ⇒ không áp.

### Thực thi
- Hàm thuần `src/lib/product-scan-pacing.ts` (`scheduleDrafts(lastSent, drafts, capacityByLine, now, tolerance)` → mỗi nháp
  `{ eligibleAt, due }`), dùng chung client (hiện đếm ngược) và server (kiểm thật).
- Server: `submitConfirmDraftBatch` tính lịch, chỉ đưa nháp `due` vào RPC kèm `eligibleAt`; RPC nhận mảng (draft_id,
  quet_luc) và kiểm lại (migration mới chép từ 20261270, khoá advisory theo factory + dây chuyền để 2 máy gửi cùng lúc
  không vượt nhịp). Trả về `{ sent, waiting: [{ draftId, eligibleAt }] }`; admin truyền cờ bỏ qua.
- Hub: cột "Gửi lúc" cho từng nháp chờ + đếm ngược; banner chung "Còn N kiện chưa tới giờ sản xuất, sớm nhất 09:05".
  Công tắc "Tự gửi khi tới giờ": hẹn giờ tới `eligibleAt` sớm nhất, giữ màn hình sáng (Screen Wake Lock API, máy không hỗ
  trợ ⇒ báo), mỗi lượt gọi lại server (server quyết định). Mất mạng / tắt app ⇒ dừng, nháp nằm yên.
- Kết thúc ca: còn nháp chưa tới giờ của dây chuyền ⇒ chặn, báo giờ sớm nhất; admin có nút "Gửi bỏ qua công suất".

### Rủi ro đã thấy (cần người dùng biết)
- Điện thoại tắt màn hình / chuyển app ⇒ trình duyệt dừng hẹn giờ, "tự gửi" không chạy dù bật công tắc.
- Người quét bận quét bù dồn cuối ca ⇒ giờ kiện bị đẩy sang ca sau, chuỗi kéo dài qua ngày ⇒ chỉ admin gỡ (đã chốt).
- Công suất ở Kiểm soát quá trình cũ / sai ⇒ chặn sai cả dây chuyền; cần nhắc cập nhật khi đổi chế độ chạy.
- 2 người quét 2 lô xen kẽ cùng dây chuyền vẫn chung 1 chuỗi (đúng vì chung máy cán).
- Phiếu điểm danh / TKSX dùng giờ kiện ⇒ giờ kết thúc ca kéo dài theo nhịp mới (đúng ý nhưng khác dữ liệu cũ).

## Files chính
`predict/page.tsx`, `confirm/actions.ts`, `confirm/page.tsx`, `confirm/i18n.ts`, `confirm/shift-report-pdf.ts`,
`src/lib/date-utils.ts`, mới: `src/lib/product-scan-pacing.ts`, migration Đợt 3 (`2026121x_scan_pacing.sql`), 2 script đo / kiểm.

## Kiểm tra
- `npx tsc --noEmit`, `npx eslint` từng file (không `npm run build`). Script đo mục 3 trước/sau, ghi ms vào bàn giao.
- `node --experimental-strip-types scripts/check-scan-pacing.mjs` cho hàm thuần (kiện đầy, dở dang, tách hồ, chưa có công
  suất, đầu ca, admin).
- Test tay:
  1. Dự đoán → Lịch sử: đổi Mủ tạp ↔ Mủ nước nhiều lần, Mủ nước không thấy ngăn Mủ tạp.
  2. Kết thúc ca Mủ nước khi cả 2 dây chuyền có lô dở dang ⇒ chỉ lô Mủ nước, dạng `02cs/26 · 35 kg · CV50 — Kiện C, D`.
  3. Đo cảm nhận thời gian mở form quét Mủ tạp / Mủ nước.
  4. F09 Mủ nước: "CSRCV60" 1 dòng, bảng thẳng cột; F09 Mủ tạp không vỡ.
  5. Tài khoản thường chọn ngày SX hôm qua (sau 05:00) ⇒ bị chặn; 02:00 sáng chọn ngày hôm trước ⇒ được; admin ⇒ được.
  6. Lưu tạm 3 kiện liên tiếp ⇒ Gửi tất cả: kiện 1 gửi, 2–3 nằm lại với giờ dự kiến; bật "Tự gửi" ⇒ tự gửi đúng giờ;
     Kết thúc ca bị chặn, admin gửi bỏ qua được; kiện dở dang 12 bành chờ ngắn hơn kiện đầy.
- Cập nhật rule 06 (mục 4.36), rule 32, CLAUDE.md "Việc còn treo"; bàn giao theo rule 29 mục E.
