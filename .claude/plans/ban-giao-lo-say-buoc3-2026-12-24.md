# Bàn giao Lò sấy Mủ tạp + F05 / F13 — Bước 3–12 test ĐẠT, đã gộp `main` (2026-12-29). Phần 2 mẫu nóng quét tem + thời gian xích ĐÃ gộp `main` 2026-12-29, chờ test lại trên production (mục 3o, 3p)

Nhánh: `feature/f05-lo-say`, ĐÃ gộp `main` 2026-12-29. Bản mẫu đã được người dùng duyệt qua 8 vòng thử trên điện thoại thật.
Kế hoạch tổng: `C:\Users\Software\.claude\plans\l-n-k-ho-ch-th-c-concurrent-chipmunk-of-e94f7fc7-cc72-49d1-9e16-063e880d6796.md`
(đọc các mục "Đã chốt", "Bản mẫu vòng 3 → 8", "Kế hoạch code thật").

## 1. Đã xong
- **Bước 1 — Đợt 2 chặn ngày SX lùi** (commit 87a51e0): `getFactoryProductionDayISO` (đổi ngày 05:00) trong `src/lib/date-utils.ts`;
  `backdateError` / `draftScanTime` trong `product/confirm/actions.ts`; ô Ngày SX khoá với người không phải admin.
  Khoảng hở còn lại: RPC `submit_confirm_draft_batch` chưa kiểm lại ngày (chỉ chặn ở server action).
- **Bước 2 — Bản mẫu** `ui-prototypes/dryer-realtime-sim/index.html` (1 file HTML tự chạy, không phụ thuộc mạng). Đây là ĐẶC TẢ
  SỐNG của Bước 3–5: mọi quy tắc dưới đây đều có code JS chạy được trong file này (hàm `exitAt`, `phase`, `exited`, `allocate`,
  `reds`, `stateOf`, `editable`, `endShiftPlan`, `qcOf`, `reweighOf`, `stopNow`/`resume`, `openF05`, `openF13`).
- **Bước 3 — Engine thuần** `src/lib/dryer/pacing.ts` + `scripts/check-dryer-pacing.mjs` (28 ca PASS, tsc + eslint sạch). Chưa nơi nào
  trong `src/app/` dùng. Chi tiết + chỗ khác bản mẫu: mục 3b.
- **Bước 4 — Migration + gói ghi**: `supabase/migrations/20261280_dryer_f05.sql` (đã chạy) + `src/lib/dryer/commit.ts`. Mục 3d.

## 2. Quy tắc nghiệp vụ đã chốt (nguồn sự thật cho engine)
1. **Giờ ra lò**: thùng #k (đếm liên tục từ lúc lò chạy, không reset theo ca) ra khi thời gian chạy thật (bỏ các đoạn ngưng)
   = k × thời gian sấy. `exitAt(k) = t0 + k·dry + Σ thời lượng các đoạn ngưng bắt đầu trước thời điểm đó`.
   Giờ vào lò = giờ thùng #(k − 30) ra, tức GỒM CẢ thời gian ngưng (người dùng chốt ở Bước 3, thay "giờ ra − 30 × thời gian sấy").
   Đổi thời gian sấy = đổi tốc độ ngay, phần lượt còn lại của thùng đang chạy theo tốc độ mới.
2. **Thùng**: mặc định 14 bành, chuẩn 15 (> 15 tô cam), tối đa 18; KL/vỉ = bành × loại bành ÷ 28 hộc (14 × 35 ÷ 28 = 17,5 kg).
3. **Kiện**: 1 nguồn = nháp `product_confirm_drafts` (Lưu tạm ở màn quét). Kiện tự xếp theo thứ tự quét lên thùng còn chỗ;
   **trực ca ĐỔI ĐƯỢC thùng nào vào kiện nào** (chốt ở Bước 4, thay "không gán tay"): xem mục 3c. Tối đa 8 kiện chờ. Giờ ra lò của kiện = giờ ra thùng cuối của kiện ⇒ ghi vào `lot_transactions.quet_luc`.
4. **Sửa bành thùng đã ra**: được sửa tới khi THÙNG KẾ TIẾP ra (hạn sửa). Kiện tự gửi khi thùng cuối đã ra VÀ hết hạn sửa VÀ
   không còn KT thiết bị chưa kiểm. Thùng thuộc kiện đã gửi khoá cứng (không phân bổ lại kiện đã gửi).
5. **Dừng**: bấm DỪNG ⇒ lò ngưng NGAY, sau đó mới chọn lý do (Hư máy — bắt chọn thiết bị `maintenance_assets` theo dây chuyền,
   tìm không dấu "Mã TB - Tên TB" · Mất điện · Chờ NL · Đổi ca — lưu xong mở Kết thúc ca · Khác — bắt nhập ghi chú). Thiếu lý do ⇒
   CHẠY TIẾP bắt chọn trước. **Ngưng lùi** (quên bấm dừng): chạm thùng đã ngưng → "Lò ngưng từ thùng này" ⇒ thùng đó trở đi về
   lò; kiện chưa gửi gán từ thùng đó về rỗng; kiện đã gửi chỉ tính lại giờ ra lò. Không lùi quá kiện KT thiết bị đã kiểm.
6. **Cảnh báo thùng trống**: thùng ra lò mà chưa có kiện ⇒ dải đỏ + rung; thùng sắp ra chưa có kiện ⇒ dải vàng + đếm ngược.
   Quét muộn vẫn gán đúng thùng đã ra.
7. **Kiểm tra chất lượng từng thùng** (10 bành kiểm 1) — MẶC ĐỊNH ĐẠT, trực ca chạm thùng để sửa: Cắt kiểm tra (Đạt / số bành
   lỗi), Cân lại (điền sẵn 35,02 / 35,04 / 35,06 cố định theo thùng = bành 35 + bọc 0,04 ±0,02; lệch ⇒ đỏ), Dò kim loại
   Fe / Non-Fe / SUS (✗ ⇒ số bành có kim loại). Sửa được tới khi kết thúc ca. In F05.
8. **KT thiết bị = ĐÚNG 1 LẦN / 1 LÔ, XUYÊN CA** (chốt 2026-12-25): kiện ĐẦU TIÊN của mỗi lô (mã lô, vd 2300cs), trừ kiện lô ngoại lệ. Lô đã kiểm ⇒ ca sau
   KHÔNG kiểm lại, kể cả lô / kiện vắt 2 ca (`DryerState.gated` + tra `dryer_gates.lo_key`, không giới hạn ngày).
   Kiện đầu lô vắt 2 ca mà chưa kiểm: ca ra NHIỀU bành hơn kiểm, bằng nhau ⇒ ca trước (mục 3h).
   Xoá kiện đầu lô ⇒ kiện kế tiếp của lô thành kiện cần kiểm. Chạy tiếp sau dừng KHÔNG bắt kiểm lại lô đã kiểm.
   Nội dung (mặc định Đạt): máy dò mẫu chuẩn Fe 2.0 / Non-Fe 2.5 / SUS304 3.0 mm · cân quả cân 35,00 ±0,02 · T1 / T2 theo chế độ
   mới nhất (Kiểm soát quá trình), lệch > ±2° ⇒ đỏ · MC2 (11–13) · MC5 (10–12). In **F13** (MC2/MC5 in F05). Nút KIỂM TRA có gợn sóng
   lan toả + số lô chưa kiểm góc phải trên.
9. **Xoá kiện quét dư**: kiện chưa có bành nào ra lò + chưa gửi + do chính ca đang làm quét. CA NÀO QUÉT CA ĐÓ DÙNG.
10. **Kết thúc ca** (lò không dừng), 3 bước: ① chạm thùng cuối của ca ② số bành của ca trong thùng đó (phần còn lại = ca sau)
    ③ ca nhận (bản thật mặc định = Ca của trực ca nhận lò theo phân công điểm danh). Mốc = vị trí bành P liên tục qua các thùng:
    kiện trước P ⇒ ca này (chưa gửi thì gửi). Vắt qua P, chưa gửi ⇒ CA NÀO CHỐT PHẦN CA ĐÓ: phần còn lại không tự chuyển, ca sau quét
    lại tem (mục 3h). Chốt muộn: kiện đã gửi vắt qua P ⇒ tách giao dịch, kiện đã ra lò trọn sau P ⇒ chuyển sang ca sau. Kiện quét trước
    chưa ra bành nào ⇒ xoá. Thùng chia đôi in ở F05 cả 2 ca với số bành từng ca. Ca sau đếm thùng từ #01.
    Chặn khi phần gửi cho ca này còn kiện KT thiết bị chưa kiểm. Bản thật đi chung luồng Kết thúc ca của Hub (F09 + đóng điểm danh).
11. **Bắt đầu chạy**: giờ ra #01 phải SAU giờ thùng cuối của ca trước (chống trùng giờ); ca trước báo hư ⇒ phải xác nhận
    "Đã sửa xong".
12. **F05** theo ca: Thùng · Vào · Ra · KL/vỉ · Bành · Số bành kiểm · Cân lại · Cắt · Dò KL · Lô TP (mã lô có hậu tố, không /26,
    vd `2303cs-D`) · Ghi chú (ngưng: lý do + thiết bị + ghi chú).
13. **F13** Sổ kiểm tra theo dõi thiết bị đo (`NMCB-QT01-F13`): 1 dòng / lần KT thiết bị: Ngày · Số lô · Fe 2.0 · Non-Fe 2.5 ·
    SUS304 3.0 · Kiểm tra cân · T1 · T2 · t · Người kiểm tra. Tiêu đề song ngữ Khmer TRƯỚC, Việt SAU (Khmer máy dịch, cần duyệt).

## 3. Bước 3 — đề bài gốc (ĐÃ LÀM; kiểu dữ liệu + chữ ký hàm ĐÚNG xem trong code, mục 3b)
Viết engine thuần `src/lib/dryer/pacing.ts` (TypeScript, KHÔNG import server / supabase / React — dùng được cả trình duyệt lẫn
server action) + script kiểm `scripts/check-dryer-pacing.mjs`. Chuyển logic từ bản mẫu sang, KHÔNG phát minh lại quy tắc.

### 3.1. Kiểu dữ liệu
```ts
type DryerConfig = { soThung:number; banhMacDinh:number; banhChuan:number; banhMax:number; maxCho:number; soHoc:number;
  loaiBanh:number; bocKg:number; canDungSai:number; tempTol:number; mc2:[number,number]; mc5:[number,number];
  mau:{ fe:string; nonfe:string; sus:string } }
type DryerStop = { from:number; to:number|null; reason:string|null; assetId?:string|null; note?:string; atBox?:number|null; late?:boolean }
type DryerState = { t0:number|null; dryMs:number; stops:DryerStop[]; caps:Record<number,number>; lockTo:number; base:number;
  prevBase:number; ca:string; prevCa:string; split?:{ box:number; a:number; b:number; caA:string; caB:string } }
type DryerKien = { id:string; lo:string; kien:"A"|"B"|"C"|"D"; banh:number; ca:string; caQuet:string;
  gateAt?:number|null; sentAt?:number|null; sentExit?:number|null; part?:boolean; cont?:boolean }
type BoxQc = { cut:boolean; cutN:number; kg:number; fe:boolean; nonfe:boolean; sus:boolean; metN:number }
```
(Giờ = ms epoch. Đổi thời gian sấy giữa ca: `dryMs` thành danh sách đoạn {from, dryMs} — engine phải hỗ trợ ngay từ đầu.)

### 3.2. Hàm (thuần, có kiểm thử)
`exitAt(st, k)`, `phase(st, now)`, `exitedCount(st, now)`, `capOf(st, cfg, k)`, `allocate(kiens, st, cfg)` ⇒ lát `{box, banh}[]`
mỗi kiện, `needsGate(kiens)` (quy tắc 8), `kienState(i, …)` ⇒ `sent|wait|gate|grace|ready`, `editableBox(k, …)`,
`emptyBoxWarning(…)`, `lateStop(st, atBox, …)` (không lùi quá KT đã kiểm), `resume(st, now)` (trả danh sách kiện đã gửi cần
tính lại `quet_luc`), `endShiftPlan(P, …)` ⇒ `{a, b, drop, gate}` + `applyEndShift(…)`, `defaultReweigh(box, cfg)`
(35,02 / 35,04 / 35,06 cố định theo thùng), `qcBad(qc, cfg)`, `kgPerTray`, `caPhaOf`, `inAt`, `f05Rows(…)`, `f13Rows(…)`.

### 3.3. Ca kiểm bắt buộc (`scripts/check-dryer-pacing.mjs`, chạy `node --experimental-strip-types scripts/check-dryer-pacing.mjs`, cwd = gốc repo)
Cấu hình chuẩn: 30 thùng, 14 bành/thùng, kiện 36 bành, sấy 9,5′.
1. Phân bổ: 2299A = #01:14 #02:14 #03:8 · 2299B = #03:6 #04:14 #05:14 #06:2 · 2300A = #11:10 #12:14 #13:12.
2. Sửa #03 xuống 6 trong hạn ⇒ 2299A kéo sang #04 (#04:2), chưa gửi; thùng kế ra ⇒ gửi, `quet_luc` = giờ ra thùng cuối.
3. Ngưng 60′ ⇒ mọi thùng sau dời đúng 60′; đổi thời gian sấy giữa ca ⇒ thùng sau theo thời gian mới.
4. Ngưng lùi về #30 khi đã ra #34 ⇒ số thùng đã ra = 29, kiện chưa gửi từ #30 về rỗng, kiện đã gửi chỉ đổi giờ; không lùi quá KT đã kiểm.
5. KT thiết bị: quét 8 kiện (lô 2299 A–D, 2300 A–D) ⇒ cần kiểm đúng 2 kiện 2299A, 2300A; xoá 2300A ⇒ 2300B thành kiện cần kiểm;
   lô 2300 vắt sang ca B ⇒ phần ca B kiểm lại 1 lần.
6. Kết thúc ca tại #12, 10 bành ca A (7 kiện quét, đã ra #12): 2299A–D ca A trọn, 2300A 20b ca A / 16b ca B, 2300B + 2300C xoá,
   base ca B = 11, F05 ca A #12 = 10/14, ca B #01 = 4/14.
7. Kiện đã gửi vắt qua mốc ⇒ tách 2 phần đã gửi (ca A / ca B, `reCa`).
8. Cân lại mặc định ∈ {35,02; 35,04; 35,06}, cố định theo thùng; 35,08 ⇒ `qcBad`.
9. Ca phả: thùng #01–#30 của ca mới = ca trước; #31 = ca hiện tại. KL/vỉ 14 bành = 17,5 kg.
10. Bắt đầu chạy: giờ ra #01 ≤ giờ thùng cuối ca trước ⇒ từ chối.
Script tự kiểm bằng số cụ thể (không chỉ "không lỗi"); in PASS/FAIL từng ca; thoát mã 1 nếu có FAIL.

### 3.4. Ràng buộc
- Chỉ kiểm bằng `npx tsc --noEmit` + `npx eslint <file>` + script trên. KHÔNG `npm run build`.
- Không sửa `src/app/` ở Bước 3 (màn lò là Bước 5). Không migration ở Bước 3 (Bước 4).
- Commit riêng trên `feature/f05-lo-say`; không stage `cung_cap_dl/` đang xoá hay CLAUDE.md đang sửa dở.
- Tiếng Việt có dấu trong chú thích; số hiển thị dùng dấu phẩy thập phân.

## 3b. Engine thật — khác đề bài / bản mẫu
Người dùng đã duyệt: engine là nguồn đúng, bản mẫu HTML KHÔNG sửa theo.
1. So ca bằng `shiftIdx` (tăng dần trong phiên lò), không so chữ A/B/C. Kiện có `shiftIdx` + `scanShiftIdx` (thay `caQuet`).
2. `dry` là danh sách `{from, dryMs}`; `split` ⇒ `splits`; `prevBase` ⇒ `closed` (các ca đã đóng); thêm `pins` (thùng ⇒ các phần đã ghim cho kiện).
   `prevCa` = ca nạp thùng TRƯỚC phiên lò, null = lò rỗng ⇒ ca phả #01–#30 = chính ca đang chạy.
3. **Thiếu kiện khi kết thúc ca** (`plan.missing > 0`): `applyEndShift` từ chối tới khi truyền `confirmMissing: true`; khi đó ghim
   bành bỏ trống (`id: null`), kiện ca sau không lấp vào thùng ca trước.
4. Ngưng đúng lúc thùng ra ⇒ thùng đã ra. Các đoạn ngưng chồng nhau (ngưng lùi phủ ngưng cũ) chỉ tính 1 lần.
5. Ngưng lùi ĐƯỢC đi qua kiện đã gửi (chỉ tính lại giờ, `resume` trả `retimed`); chặn ở KT thiết bị đã kiểm và mốc ca trước.
   Kiện đã gửi được ghim thùng nên sửa / xoá kiện khác không làm nó xê dịch.
6. Kiện đã gửi bị chia: phần ca này lấy giờ thùng cuối của phần đó ⇒ Bước 4 phải cập nhật `quet_luc` giao dịch cũ. Phần ca sau có
   `reCa`, `gateAt = null`; lô vẫn kiểm lại ở kiện chưa gửi kế tiếp.
7. Ca phả = ca đang trực lúc thùng vào lò (ca ngắn hơn 30 thùng vẫn đúng).
8. `f05Rows` có `canDienSan` (true = số cân điền sẵn, trực ca chưa nhập). Bước 6 quyết cách in; nên phân biệt với số cân thật vì F05
   là hồ sơ ISO.

Lưu ý khi dùng: `kiens` = đúng danh sách engine trả ra lần trước (sau `compact`) + kiện mới quét ở cuối. Kiện chỉ chờ KT thiết bị của chính
nó: kiện đầu lô chưa kiểm không giữ lại các kiện sau. id phần chia = `<id gốc>~<shiftIdx>` (chỉ là khoá tạm, DB cấp id thật).

## 3c. Bốn mục người dùng chốt ở Bước 4
1. **1 thùng nhiều chủng loại**: thùng chứa được nhiều lô / chủng loại cùng lúc (kiện chính + nhiều "Lô khác"), mỗi kiện CHỈ tính đúng số bành của nó.
   Vd #01 = 10 bành CSR10 + 2 bành CSR20 + 2 bành ngoại lệ = 14, KL/vỉ tính theo 14; phần CSR10 còn lại của kiện tự sang thùng kế. Bành lô khác ⇒ quét tem
   lô đó ("Lô khác", `manual: true`, số bành = số bành thật của lô đó trong thùng). Không sang lô khác ⇒ vẫn tính cho kiện chính. Bỏ ra phế phẩm ⇒ giảm số
   bành thùng, KL/vỉ giảm theo; bớt kiện chính trước, không cắt vào lô khác.
2. **Hai người vô 2 kiện song song** (thùng 1 kiện B, thùng 2 kiện A) là chuyện thường ⇒ KHÔNG chặn: `setBoxKiens` chia 1 thùng cho nhiều
   kiện, tổng ≤ số bành thùng (≤ 18), làm được tới khi kết thúc ca, kể cả kiện đã gửi (chỉ đổi giờ ra lò). Quét nhầm: quét kiện đúng, gán
   lại thùng, kiện nhầm hết bành thì xoá được.
3. **Không hỏi công nhân**: ca phả tự suy. Nghỉ đêm / hư máy / cuối tuần = DỪNG + Kết thúc ca, hôm sau CHẠY TIẾP cùng phiên. Đã kiểm: A để 30
   thùng, B ra 15 rồi về, A quay lại ⇒ #01–#15 ca A phả, #16–#30 ca B. Chỉ hết mùa mới "Tắt lò" (`nextCa: null`); phiên mở sau đó tự
   hiểu lò trống (`startEmptyState`): #01 ra sau đủ 30 lượt, #01–#30 do chính ca đó phả, thùng trống bị đẩy ra không đếm.
4. **Giờ theo máy chủ**, máy tự bù lệch; RPC từ chối giờ ở tương lai quá 1 phút.

Tôi (Claude) tự quyết, người dùng chưa xác nhận: kiện lô ngoại lệ không bắt KT thiết bị riêng; bỏ khái niệm "1 người điều khiển" (2 người
2 điện thoại cùng thao tác, chống ghi đè bằng `version`); bỏ `ngans.tinh_trang_nl` vì F05 đã chốt không có cột này.

## 3d. DB (Bước 4)
- `dryer_line_configs` (chưa có dòng ⇒ `DEFAULT_DRYER_CONFIG`), `dryer_sessions` (`state` = DryerState, `version`), `dryer_kiens` (id = id nháp),
  `dryer_box_qc` (không có dòng = số cân điền sẵn), `dryer_gates`, `dryer_shifts` (F05 / F13 chụp lúc chốt ca), `dryer_events` (chỉ thêm).
- `dryer_open`, `dryer_commit`: chỉ service_role. Luồng server action: đọc phiên + kiện → engine → `buildCommit(...)` → RPC. Lỗi `DRYER_VERSION` ⇒ tải
  lại, tính lại, gửi lại. Cùng `clientId` ⇒ không ghi 2 lần (mất mạng). `sent[].isNewLot` ⇒ gọi `markLotPredictionRealized` như `submitConfirmDraftBatch`.
- `submit_confirm_draft_batch` KHÔNG sửa (vẫn bản 20261270); `dryer_commit` gọi từng kiện, đứng tên người quét.
- Nháp đã vào lò: màn quét không gửi / xoá / sửa số bành được (lỗi `DRYER_DRAFT`) ⇒ Bước 5 phải lọc `dryer_session_id is null` ở "Gửi tất cả".
- Đã chạy thử trên Postgres nhúng (PGlite, bảng giả, hàm submit + sync thật): chạy migration 2 lần, quét 2 người, ngoại lệ, tự gửi, chia kiện
  chưa gửi / đã gửi, ca đã phê duyệt chặn + hoàn tác, gửi trùng, tắt lò, RLS. CHƯA thử trên DB thật (trigger thật của `lots`…).

## 3e. Bước 5 — màn Lò sấy (ĐÃ CODE 2026-12-24, chờ test tay)
Tất cả trong `src/app/dashboard/product/confirm/`:
- `dryer-actions.ts` (máy chủ): `syncDryer`, `startDryer`, `runDryerOp`, `loadDryerBrief`. Client chỉ gửi "ý định" (`DryerOp`), máy chủ tính lại bằng
  `src/lib/dryer/ops.ts` trên dữ liệu mới nhất. Mỗi lần gọi còn: nhận nháp Mủ tạp cùng ca (mọi người quét), theo thời gian sấy của Kiểm soát
  quá trình, tự gửi kiện đủ điều kiện (kiện lỗi hiện câu lỗi ngay trên kiện, không giữ kiện khác).
- `dryer/use-dryer.ts` + `src/lib/dryer/queue-store.ts`: bấm là áp ngay trên máy; mất mạng giữ ở IndexedDB, có mạng gửi lại theo giờ bấm; bù giờ máy
  chủ; đồng bộ 20 giây. Bắt đầu lò và "Lô khác" cần có mạng.
- `dryer/dryer-view.tsx` · `oven.tsx` · `sheets.tsx` · `ui.tsx` · `i18n.ts` (Khmer máy dịch) · `dryer.module.css`.
- `page.tsx`: nút "🔥 Lò sấy" ở Hub; quét từ lò mở đúng form Lưu tạm rồi quay lại lò; chốt ca ở lò xong về Hub mở phần phiếu F09 của ca vừa đóng;
  Kết thúc ca ở Hub (Mủ tạp, lò đang chạy đúng ca + ngày) ⇒ chuyển sang màn lò chốt thùng trước.
- `actions.ts`: `loadDrafts` + `submitConfirmDraftBatch` bỏ nháp đã vào lò; `saveDraftKien` — ca đêm quét sau 05:00 mà lò còn chạy ca đó ⇒ lấy
  ngày SX của ca ở lò (không nhảy ngày mới, không bị chặn "chưa điểm danh").
- ⚠️ Production phải chạy `20261280_dryer_f05.sql` TRƯỚC deploy (thiếu cột `dryer_session_id` ⇒ "Đang chờ gửi" lỗi).
- Đã kiểm: engine 28 ca, `tsc`, `eslint`, bấm tự động trên Edge với máy chủ giả lập (bắt đầu, KT, thùng, lô khác, dừng / chạy tiếp, mất mạng, ngưng
  lùi, kết thúc ca, thiếu kiện, tắt lò, Khmer, 360 px), các truy vấn đọc trên DB thật. CHƯA kiểm: ghi thật vào DB, luồng qua camera quét QR.

### Sửa sau rà soát (2026-12-24) — PHẢI chạy `20261281_dryer_fixes_after_review.sql` (sau 20261280) trước khi test tay
Mọi `CREATE OR REPLACE dryer_commit` về sau chép từ 20261281.
- Kết thúc ca: thùng cuối có 1…số bành thùng của ca này (0 ⇒ từ chối; muốn chốt trước #12 thì chọn trọn #11).
- "Lô khác": nháp mang cờ `product_confirm_drafts.dryer_manual`, lò không tự nhận như kiện thường; lưu thẳng lên máy chủ, cần có mạng. Lưu
  xong mà chưa gán được vào thùng ⇒ nháp nằm ở Hub "Đang chờ gửi", gửi / xoá được. Đã bỏ `manualIds`.
- Kiện chia 2 ca: nắp chỉ ghi ở phần ca trước (tồn nắp vốn đếm theo kiện nên trước đó không bị đếm đôi, chỉ hiện 2 lần).
- `BoxQc.kgManual` / `dryer_box_qc.reweigh_manual`: chỉ bật khi trực ca bấm −/+ ở Cân lại ⇒ F05 `canDienSan` đúng.
- Tấm Thùng: −/+ bù trừ được với lô khác; nút không đổi được gì thì mờ. Bành cuối của lô khác chỉ bỏ ở chính dòng đó.
- Mất mạng hiện ngay; Kết thúc ca / Tắt lò cần có mạng, rớt mạng giữa chừng ⇒ báo thử lại, không giữ hàng đợi. Ngừng tự đồng bộ khi ở màn quét.
- Quét từ lò ra tem Mủ nước ⇒ báo lỗi + nút Quét QR lại. Lò trống đầu mùa: xe trống nét đứt chạy thật.
- Nút Lò sấy ở Hub thu nhỏ với người có "Dây chuyền mặc định" = Mủ nước trong hồ sơ Nhân sự.

### Test tay Bước 5 — người dùng test 2026-12-25: 9/11 PASS (2 mục cần quét camera thật chưa thử)
⚠️ Localhost dùng CHUNG DB thật: lò chạy Ca X sẽ kéo mọi kiện Mủ tạp đang "Lưu tạm" của Ca X vào lò. Test lúc không ai quét Mủ tạp, tốt nhất chọn
Ca C; dùng lô thử rồi xoá giao dịch sau.
| # | Thao tác | Mong đợi |
|---|---|---|
| 1 | Hub → 🔥 Lò sấy → CHẠY → giữ mặc định → CHẠY | Lò trôi, đếm ngược tới giờ ra #01; về Hub thấy nhãn "Ca … đang chạy" |
| 2 | Nút QR → quét tem → Lưu tạm | Quay lại lò, kiện hiện với các chip thùng; Hub "Đang chờ gửi" KHÔNG có kiện này |
| 3 | Người thứ 2 quét + Lưu tạm từ Hub, cùng ca | ≤ 20 giây kiện hiện ở lò của người 1 |
| 4 | Chạm chip thùng → bớt bành, "→ kiện", −/+, chạm Fe → LƯU | Chip đổi ngay; mở lại đúng số đã lưu |
| 5 | Trong tấm Thùng → Lô khác (điện thoại khác mở lò cùng lúc) → quét tem lô khác → Lưu tạm | Form sẵn 1 bành; quay lại thùng thấy vạch tím 1 bành |
| 6 | Kiện đầu lô ra hết → KIỂM TRA → XONG; chờ thùng kế ra | Kiện có ✓, có trong Lịch sử ca với giờ ra lò |
| 7 | DỪNG → Hư máy → tìm "mcc 2" → LƯU → CHẠY TIẾP | Giờ các thùng sau lùi đúng số phút dừng |
| 8 | Tắt Wi-Fi → DỪNG / chọn lý do / CHẠY TIẾP → bật lại | "Mất mạng" hiện ngay, Lô khác + Kết thúc ca mờ; dải "Mất mạng · N thao tác chờ gửi" rồi tự hết |
| 9 | Ca ▾ → chọn thùng cuối, bớt bành → KẾT THÚC CA | Về Hub, đúng ngày + ca vừa đóng, hộp Kết thúc ca mở; phiếu F09 có phần kiện chia |
| 10 | Mở lại lò | Ca sau đang chạy, đếm từ #01, kiện chia dở KHÔNG phải KT thiết bị lại |
| 11 | Ca ▾ → Tắt lò (hết mùa) 2 lần | Lò tắt; lần CHẠY sau tự chọn "Lò trống" |

## 3f. Sau Bước 5 — ĐÃ CODE 2026-12-24, chờ test tay
**Giao diện (`94db480`)**: dải Hồ Mủ nước ẩn khi đang ở Mủ tạp; tấm Thùng đổi tên "Thùng sấy", chia bành bằng "+ Chọn kiện" / "Cả thùng" (không gợi ý
sẵn); chân tấm đáy cố định cho màn thấp 360 px.

**Mủ tạp chỉ gửi kiện + chốt ca ở màn Lò sấy (`41e0452`)** — thay mọi câu nói Hub "Gửi tất cả" / "Kết thúc ca" Mủ tạp ở mục 3d, 3e. Mủ nước giữ 2 nút.
- Máy chủ: `submitConfirmDraftBatch` từ chối nháp Mủ tạp của người không phải admin (kể cả điện thoại còn mở bản cũ). Lõi gửi: `confirm/draft-submit.ts`.
- Hub: thẻ "N kiện chờ lò sấy" + "Mở Lò sấy". Lò đang chạy đúng ca ⇒ Hub tự đưa kiện vào lò (mỗi nháp thử 1 lần), không cần ai mở màn lò.
- Màn lò: "N kiện chưa vào lò ▾" (cả khi lò tắt): chủ nháp / admin xoá; CHỈ admin "Gửi thẳng" (không qua lò ⇒ không có trong F05 / F13).
- Chốt ca ở lò xong ⇒ về Hub tự chạy cảnh báo lô dở dang → F09. Còn kiện trong hàng đợi trên máy ⇒ không tự ra phiếu.

**Bước 6 — F05 / F13 gắn vào app**. Người dùng chốt in theo CỘT ĐÃ CHỐT (mục 2.12, 2.13), tự soát xét lại 2 biểu mẫu ISO sau (bản hiện hành khác cột).
- 1 phiếu = (ngày SX, ca). Dữ liệu `confirm/dryer-sheet-actions.ts` đọc `dryer_shifts` + `dryer_gates`; vẽ `src/lib/dryer/sheet-pdf.ts`; mã / tên / link
  `src/lib/dryer/sheet-doc.ts`.
- Trang ngày Thành phẩm: tab F05, F13 (chỉ hiện khi ngày có ca đã chốt ở lò), chọn ca khi ≥ 2 ca; QR trên phiếu mở `?tab=F05&ca=A`.
- Ca chưa phê duyệt ⇒ "BẢN CHƯA DUYỆT". Đã phê duyệt ⇒ lần mở ĐẦU TIÊN lưu bản cứng (`approval_snapshots`, loại `dryer_f05` / `dryer_f13`) và đẩy
  sang Phiếu hệ thống ISO — không ai mở tab thì chưa có bên ISO (như F09).
- Hủy phê duyệt ca A ⇒ chỉ F05 / F13 ca A hết hiệu lực; duyệt lại + mở lại ⇒ bản mới.
- Đã kiểm: engine, tsc, eslint, migration 2 lần trên PGlite, câu truy vấn trên DB thật (chỉ đọc), PDF 70 thùng giả lập + ca C thử. CHƯA kiểm: lưu bản cứng
  thật, tab trong trình duyệt (2 ca thử 24/12 không còn trong DB, chưa có ca thật để dựng).

⚠️ PHẢI chạy `20261282_dryer_sheets_snapshots.sql` (sau 20261281, chạy lại được) TRƯỚC deploy. Chưa chạy ⇒ vẫn xem được, có dải vàng, không lưu bản cứng.

### Test tay — người dùng test 2026-12-25: 9/9 PASS
| # | Thao tác | Mong đợi |
|---|---|---|
| 1 | Lò chạy Ca X; điện thoại khác quét kiện Mủ tạp Ca X ở Hub → Lưu tạm, không ai mở màn lò | Kiện tự vào lò, thẻ "chờ lò sấy" hết kiện đó |
| 2 | Lò tắt, quét kiện Mủ tạp → Lưu tạm | Thẻ cam "1 kiện chờ lò sấy"; không có "Gửi tất cả", "Kết thúc ca" cho Mủ tạp |
| 3 | Màn lò → "N kiện chưa vào lò ▾" bằng tài khoản thường, rồi admin | Thường: chỉ xoá kiện mình quét. Admin: thêm "Gửi thẳng" |
| 4 | Quét kiện Mủ nước | "Gửi tất cả" + "Kết thúc ca" vẫn như cũ |
| 5 | Kết thúc ca ở màn lò | Về Hub, cảnh báo lô dở dang (nếu có) rồi F09 Mủ tạp tự hiện, không hỏi lần 2 |
| 6 | Thành phẩm → trang ngày đó → F05, F13 | "BẢN CHƯA DUYỆT"; số thùng, bành, ngăn, giờ ra khớp màn lò |
| 7 | Phê duyệt ca → mở lại F05, F13 | Dấu ✓ tên + giờ, dải xanh "Bản cứng đã lưu"; bấm dấu ⇒ trang xác thực "hiện hành" (link trỏ production ⇒ chỉ mở được sau deploy) |
| 8 | ISO → Thực hiện hồ sơ → phiếu hệ thống | Có F05, F13 "Mủ tạp · Ca X", Đã phê duyệt; bấm nguồn về đúng tab + ca |
| 9 | Ngày có 2 ca đã duyệt: hủy phê duyệt ca A | F05 / F13 ca A hết hiệu lực, ca B còn |

## 3g. Bước 7 — yêu cầu sau test (ĐÃ CODE 2026-12-25, chờ test tay)
⚠️ PHẢI chạy `20261283_dryer_cancel_and_kien_info.sql` (sau 20261282, chạy lại được) TRƯỚC khi test / deploy: 2 RPC `dryer_cancel`,
`shift_update_lot_transaction_info`. Chưa chạy ⇒ lò vẫn chạy, chỉ "Huỷ ca" và "Sửa" ở Lịch sử ca báo lỗi.
- **Sửa kiện đã gửi** (Hub → Lịch sử ca → bút): NGƯỜI QUÉT kiện hoặc admin sửa Ca, Bọc, Pallet, Nắp, Chỉ thị, Thảm, Ghi chú tới khi ca được phê duyệt. Số bành
  khoá với mọi người (kiện qua lò); Ngày, Ngăn chỉ admin. Người quét không phải nhập lý do; mọi lần đổi ghi `lot_admin_edits`. Bọc đổi cả lô khi lô đang 1
  loại bọc, Thảm đổi cả lô, Pallet đổi cả kiện (gồm phần chia ca + phần còn trong lò); chạm phần đã phê duyệt ⇒ chặn, chỉ admin. Đổi Ca chỉ
  đổi ở Thành phẩm / F09, F05 vẫn theo ca đứng lò. Kiện nhập tay / Mủ nước: như cũ (chỉ admin).
- **Bù giờ** (nút "±s" cạnh đồng hồ đếm ngược ở đầu lò): chọn thùng vừa ra / sắp ra, ±5 / 10 / 30 giây hoặc "#N vừa ra NGAY BÂY GIỜ". Thùng đó và các thùng sau
  tịnh tiến, thùng trước + kiện đã gửi đứng yên. Tối đa ±nửa lượt sấy (9,5′ ⇒ ±285″), không quá 5 phút; cộng dồn được. Lưu `DryerState.adjusts`, nhật ký
  `dryer_events.kind = 'adjust'`, F05 ghi "Bù giờ +30″" ở Ghi chú.
- **Huỷ ca, tắt lò**: Ca ▾ khi chưa có thùng nào ra lò và chưa gửi kiện nào ⇒ nút huỷ (bấm 2 lần, cần mạng). Kiện đã quét về "chưa vào lò", không mất.
- **F05 / F13**: ca không có lần KT riêng (lô kiểm ở ca trước) ⇒ đầu phiếu F05 lấy lần KT cũ của các lô trong ca. F13 chỉ in lần KT thật của ca.
- Lỗi nhỏ: hủy phê duyệt ⇒ dải "đã phê duyệt đủ" mất ngay; trang ngày ghi `?tab=&ca=` lên URL; Lịch sử ca hiện giờ ra lò (`quet_luc`).
- Đã kiểm: engine 35 ca, tsc, eslint, PGlite (migration 2 lần + 2 RPC mới + bộ cũ), Edge 360 px VI + KM, PDF F05. CHƯA kiểm trên trình duyệt thật:
  hộp Sửa kiện, URL trang ngày, dải phê duyệt.

### Test tay
| # | Thao tác | Mong đợi |
|---|---|---|
| 1 | Hub → Lịch sử ca → bút ở kiện mình quét (tài khoản thường) → đổi Bọc, Pallet, Chỉ thị, Thảm, Ghi chú → Lưu | Lưu ngay, không hỏi lý do; ô Số bành, Ngày, Ngăn xám |
| 2 | Phê duyệt ca đó → mở lại Lịch sử ca | Không còn bút với tài khoản thường; admin vẫn sửa, có hỏi lý do |
| 3 | Kiểm lô 23xx ở ca A → Kết thúc ca giữa lô → ca B quét kiện tiếp của lô đó | Ca B không hiện KIỂM TRA cho lô đó; chỉ lô mới mới hiện, nút có gợn sóng |
| 4 | 1 thùng: giữ 10 bành kiện chính, "Lô khác" 2 bành CSR20, "Lô khác" 2 bành ngoại lệ | Tổng 14, 3 màu, KL/vỉ 17,5; 4 bành dư của kiện chính sang thùng kế |
| 5 | ±s → #sắp ra → +30″ → LƯU | Đếm ngược thêm 30 giây; giờ các kiện sau lùi 30 giây; thùng trước không đổi |
| 6 | ±s → "#N vừa ra NGAY BÂY GIỜ" khi thùng thật vừa ra | Thùng kế đếm lại từ đầu lượt |
| 7 | CHẠY nhầm ca → Ca ▾ → Huỷ ca, tắt lò (2 lần) | Lò tắt, kiện đã quét nằm ở "chưa vào lò"; CHẠY lại không tự chọn "Lò trống" |
| 8 | Thành phẩm → Hủy phê duyệt 1 ca | Dải xanh "Ngày đã phê duyệt đủ…" mất ngay |
| 9 | Trang ngày → F13 → ca B → F5 | Vẫn ở F13 ca B |
| 10 | F05 của ca có bù giờ | Ghi chú "Bù giờ +30″" đúng thùng |

## 3h. Bước 8 — Phần 1 của kế hoạch 2026-12-25 (ĐÃ CODE, chờ test tay)
⚠️ PHẢI chạy `20261284_dryer_lot_key.sql` (sau 20261283, chạy lại được) TRƯỚC khi test / deploy. Chưa chạy ⇒ quét kiện vào lò, KT thiết bị, F05 / F13 và
Lịch sử ca (tài khoản thường) báo lỗi. Mọi `CREATE OR REPLACE dryer_commit` / `shift_update_lot_transaction_info` về sau chép từ file này.
- **Chỗ giữ**: `DryerPin` có `id: null` + `due` = "<khoá lô>|<kiện>". Kiện ca sau quét đúng lô-kiện đó tự nhận chỗ (kể cả quét muộn), kiện khác không chiếm.
  Màn lò: dải vàng "2300cs·A còn 13 bành — quét lại tem" (bấm = mở quét), thùng có nhãn vàng ⟳, tấm Thùng ghi "chờ quét lại". Tới lúc chốt ca sau mà chưa
  quét ⇒ tính vào "N bành đã ra lò chưa có kiện"; xác nhận ⇒ bỏ trống, phần ở các thùng SAU mốc vẫn giữ cho ca kế. Trực ca chia tay thùng đó thì
  chỗ giữ nhường chỗ. Không còn kiện chia chưa gửi (`cont`, `restId` ở `sends` đã bỏ).
- **KT theo số nhiều**: `endShiftPlan.gate` chỉ chặn khi ca này ra ≥ nửa kiện. Tấm Kết thúc ca có nút KIỂM TRA cho đúng kiện đó, kiểm xong quay lại, giữ
  nguyên mốc đã chọn; `canGateEarly` cho kiểm khi kiện chưa ra hết.
- **Khoá lô** `DryerKien.key` / `lo_key` = "csr10|2299cs/26" (`lotKey`). `lo` chỉ để hiển thị. F05 `lots[].key`.
- **F09**: giờ Hoàn thành, thứ tự lô, thứ tự Ca 1 / Ca 2 theo `quet_luc ?? created_at`. Mủ nước ⇒ giờ quét. Bản cứng cũ giữ nguyên.
- **Sửa kiện đã gửi**: thêm Giám đốc / Phó giám đốc nhà máy (`product_is_plant_director`: chức vụ chính quyền, trống thì chức vụ; không gồm Tổng giám đốc),
  cùng giới hạn như người quét, không phải nhập lý do.
- Đã kiểm: engine 34 nhóm ca, tsc, eslint, PGlite (migration 2 lần, chốt ca / quét lại / tách kiện đã gửi / ban giám đốc), Edge 360 px VI + KM. CHƯA kiểm: DB
  thật, camera thật, F09 trên trình duyệt.

### Test tay
| # | Thao tác | Mong đợi |
|---|---|---|
| 1 | Ca A: Ca ▾ → thùng vừa ra → bớt còn 12 bành → KẾT THÚC CA | Cột ca sau ghi "◐ … · quét lại"; F09 ca A chỉ có phần ca A; Hub KHÔNG có nháp phần còn lại |
| 2 | Mở lò (ca B) | Dải vàng "… còn N bành — quét lại tem · #01"; thùng có nhãn ⟳ |
| 3 | Ca B quét 1 kiện KHÁC trước, rồi mới bấm dải vàng, quét lại tem kiện dở | Form ghi sẵn đúng số bành còn thiếu; Lưu tạm xong kiện vào đúng thùng cũ, dải vàng mất |
| 4 | Lặp lại 1–2, không quét lại, chốt ca B | Báo "N bành đã ra lò chưa có kiện", phải bấm xác nhận bỏ trống |
| 5 | Lô mới, kiện A đã ra hơn nửa, chưa KT → Kết thúc ca | Nút đỏ KIỂM TRA ngay trong tấm, chưa chốt được; kiểm xong quay lại đúng thùng + số bành đã chọn |
| 6 | Như 5 nhưng ca A chỉ có dưới nửa kiện | Chốt được ngay; ca B quét lại ⇒ nút KIỂM TRA hiện ở ca B |
| 7 | Phiếu F09 của ngày chưa phê duyệt | Cột Hoàn thành = giờ kiện ra lò, trùng Lịch sử ca |
| 8 | Đăng nhập Giám đốc / Phó giám đốc nhà máy → Lịch sử ca → bút ở kiện người khác quét | Sửa được Ca, Bọc, Pallet, Chỉ thị, Thảm, Ghi chú; Số bành, Ngày, Ngăn xám; ca đã phê duyệt ⇒ không còn bút |

## 3i. Bản mẫu màn máy tính (Phần 3 bước a) — CHỜ NGƯỜI DÙNG DUYỆT, chưa code vào app
`ui-prototypes/dryer-desktop/index.html` (mở thẳng bằng trình duyệt, không cần mạng), ảnh ở `ui-prototypes/dryer-desktop/anh/`. Số liệu là giả. Thanh "Giả lập" (Chạy / Dừng / Lò
trống / tốc độ / 30–18 thùng) chỉ có ở bản mẫu. Vị trí quạt, buồng T1 / T2, ống khói nằm trong bảng `GEO` (đo từ `lo_say.png`); chiều cao vẽ phóng đại so với bản vẽ.
Đã đo trên Edge: 30 hình/giây, 1–2 ms mỗi hình ở 1366 và 1920 px, không cuộn ngang; dưới 1024 px hiện câu mời mở màn điện thoại.

## 3j. Bước 9 — sửa sau test localhost 2026-12-28 (20261285 ĐÃ CHẠY, test ĐẠT)
- **1 lối vào lò**: bỏ nút "Mở Lò sấy" trong thẻ kiện chờ; còn nút "Lò sấy" ở Hub.
- **Giao diện** cùng ngôn ngữ với màn quét QR: thẻ xanh cho Số bành, nhãn nhỏ xám có biểu tượng lucide (bỏ emoji), ô viền xanh nhạt, bớt in đậm (600 / 700),
  thanh chia bành mảnh màu nhạt, giờ vào / ra + ca phả + KL/vỉ gom lên dưới tiêu đề, 3 mục kiểm tra chung 1 thẻ.
- **Số bành mặc định**: tấm Thùng đổi số bành ⇒ công tắc "Áp dụng N bành cho các thùng sau" (`DryerState.capFrom`, `setBoxCap(…, rest)`). Áp từ thùng đó trở đi, qua cả ca sau, tới
  khi đặt lại; thùng đã sửa riêng giữ nguyên. Đầu lò hiện "N bành/thùng".
- **KT thiết bị**: nút Lưu + nhắc "Chưa lưu" khi đóng lúc đang sửa.
- **Thùng đã chỉnh** (số bành, kiện, kiểm tra, bù giờ, lô khác): viền + nền vàng nhạt ở hình lò và chip (`DryerState.edited`).
- **Sửa thông tin kiện ngay trên màn lò** (`dryer/kien-sheet.tsx`, chạm tên kiện): bành, bọc, pallet, nắp, chỉ thị, thảm, ghi chú; ngăn chỉ xem.
  Kiện đang ở lò (quyền sửa: xem 3k) sửa được mọi thông tin, cả số bành (xếp lại thùng ngay) — RPC `dryer_edit_kien` (20261285: sửa nháp rồi gọi `dryer_commit`, trọn 1 giao dịch).
  Bọc / thảm lan cả lô; lô đã có kiện gửi thì chỉ người quét, Giám đốc / Phó giám đốc nhà máy, admin. Kiện đã gửi: số bành khoá, quyền như 1.5. Cần mạng.
- **Giao ca có khoảng nghỉ**: Kết thúc ca có bước 4 "Lò trong lúc giao ca": Vẫn chạy | Dừng chờ ca sau. Sau đó lò ở trạng thái CHỜ NHẬN (`DryerState.wait`): chưa nhận thì chỉ
  dừng / chạy tiếp được, mọi thao tác khác bị chặn (`ops.ts` `WHILE_WAITING`). Ca sau bấm "Nhận ca" (`receiveShift`): đổi được ca nhận khi chưa có kiện; khai lò
  đã ngưng mà không ai bấm ("Dừng suốt" hoặc "Dừng từ thùng #…") ⇒ giờ ra lò tính lại; nhận xong chạy tiếp hoặc chưa chạy. Thùng ra lúc chờ thuộc ca nhận. F05 ghi lần
  ngưng lý do "Đổi ca". Hub hiện "Chờ Ca B nhận lò".
- **Bản mẫu màn máy tính**: quạt chính T1, T2 to gấp 3, có vỏ riêng (ảnh trong `ui-prototypes/dryer-desktop/anh/`).
- Đã kiểm: engine 32 nhóm ca, tsc, eslint, PGlite (20261285 chạy 2 lần + sửa bành / bọc / quyền / version / gửi lại), Edge 360–390 px Việt + Khmer + mất mạng. CHƯA thử DB thật.

| # | Thao tác | Mong đợi |
|---|---|---|
| 1 | Hub có kiện chờ lò | Chỉ còn 1 nút "Lò sấy" |
| 2 | Chạm thùng vừa ra → + lên 15 → bật "Áp dụng 15 bành cho các thùng sau" → Lưu | Thùng đó và mọi thùng sau 15 bành, thùng trước giữ nguyên; đầu lò ghi "15 bành/thùng" |
| 3 | Nhìn hình lò và chip thùng vừa sửa | Viền + nền vàng nhạt, thùng khác không đổi |
| 4 | KT thiết bị → đổi cân → ✕ | Nhắc "Chưa lưu"; bấm Lưu thì ghi, ✕ lần nữa thì bỏ |
| 5 | Chạm tên kiện chưa ra → bớt bành, đổi pallet → Lưu | Các kiện sau dồn lên ngay; dòng dưới tên kiện đổi pallet; máy khác thấy trong 20 giây |
| 6 | Chạm tên kiện đã gửi | Số bành khoá; bọc, pallet sửa được theo quyền |
| 7 | Kết thúc ca A → bước 4 "Dừng chờ ca sau" | Lò dừng; mở lại màn lò thấy "Chờ Ca B nhận lò" + thời gian chờ |
| 8 | Bấm "Nhận ca B" → "Nhận ca và chạy tiếp" | Lò chạy; giờ ra các thùng dời đúng khoảng nghỉ; F05 ca B ghi ngưng "Đổi ca" |
| 9 | Kết thúc ca B → "Vẫn chạy", chờ ra 1–2 thùng → Nhận ca | Báo số thùng đã ra lúc chờ; các thùng đó tính cho ca nhận, đòi quét kiện |
| 10 | Như 9 nhưng khi nhận chọn "Dừng từ thùng #01" | Số thùng đã ra lùi lại đúng thùng đó |

## 3k. Bước 10 — quyền sửa kiện, viên nhiệt độ, đăng xuất, bản mẫu máy tính (2026-12-28, 20261286 ĐÃ CHẠY, test ĐẠT 7/7)
- Quyền sửa thông tin kiện (đang ở lò lẫn đã gửi, màn lò lẫn Lịch sử ca): người quét kiện tới khi KẾT THÚC CA; Giám đốc / Phó giám đốc nhà máy tới khi
  PHÊ DUYỆT CA; quản trị viên cả sau phê duyệt; người khác chỉ xem. Đổi bọc / thảm (cả lô) hoặc pallet (cả kiện) mà chạm kiện của ca đã kết thúc thì xét
  theo ca đó. "Kết thúc ca" = có dòng `dryer_shifts` (`dryer_shift_is_closed`). Chỉnh bành theo thùng, KT thiết bị, dừng / chạy, bù giờ không đổi.
- Viên nhiệt độ cạnh Ca không còn bị cắt; nút phụ "Nhận ca, lò vẫn dừng".
- Đăng xuất treo 8 giây: hàm nghe `onAuthStateChange` ở `dashboard/layout.tsx` gọi lại getSession trong lúc signOut giữ khoá ⇒ chờ nhau. Nay hàm nghe trả về
  ngay (`setTimeout 0`), `isSigningOut()` trong `src/lib/auth.ts`, chờ tối đa 3 giây khi mạng chậm.
- Bản mẫu máy tính theo `cung_cap_dl/lo_say_realtime.png`: 4 vách ngăn, motor các quạt, quạt T1 / T2 giữ cỡ, nằm trọn trong buồng quạt (buồng cao như cũ), ngang trục motor, bỏ mũi tên xanh, chữ Inter,
  khí nóng / mát / khói theo từng khoang. CHỜ DUYỆT rồi mới viết vào app.
- Đã kiểm: tsc, eslint, engine; PGlite (20261286 chạy 2 lần + ma trận quyền); supabase-js thật với mạng giả (bản cũ treo, bản mới xong ngay); Edge 360–670 px.
- Nhánh đẩy lên origin để Vercel dựng Preview, CHƯA gộp `main` (production giữ `65654f6`; nhánh chưa có commit đó).

| # | Test tay | Mong đợi |
|---|---|---|
| 1 | Công nhân 2 chạm tên kiện do công nhân 1 quét | Chỉ xem, có dòng nêu ai sửa được |
| 2 | Công nhân 1 sửa kiện mình quét (đang ở lò và đã gửi) khi ca đang chạy | Lưu được |
| 3 | Kết thúc ca A → công nhân 1 mở kiện ca A ở Lịch sử ca | Không còn nút Sửa |
| 4 | Giám đốc / Phó giám đốc nhà máy sửa kiện đó; rồi phê duyệt ca và thử lại | Trước phê duyệt sửa được, sau thì không; quản trị viên vẫn sửa được |
| 5 | Lô vắt 2 ca: người quét ca B đổi bọc | Bị từ chối, nêu ca A đã kết thúc |
| 6 | Đăng xuất từ màn quét | Về /login ngay, console không còn "hết thời gian chờ" |
| 7 | Nhìn viên nhiệt độ cạnh Ca A, đổi KM | 1 dòng, không bị cắt |

## 3l. Bước 11 — quyền thao tác lò, xoá kiện, Sửa ở trang Thành phẩm, ngưng lùi + cúp điện, bản mẫu quạt (2026-12-28, test Preview ĐẠT, KHÔNG migration)
- Quyền thao tác (`src/lib/dryer/access.ts`, dùng chung màn hình + máy chủ): người được phân công ca đang chạy (`production_shift_assignments`), người đã
  quét kiện cho ca đó, Giám đốc / Phó giám đốc nhà máy, admin. Nhận ca / Chạy lò xét theo ca được chọn. Lúc chờ nhận ca, ca vừa kết thúc còn bấm được
  Dừng / Chạy. Người khác xem được, không có nút. Người trực thay chưa phân công: quét 1 kiện của ca là thao tác được.
- Xoá kiện 🗑: chỉ người quét kiện đó, GĐ / PGĐ nhà máy, admin.
- Trang Thành phẩm (tab Mủ tạp): GĐ / PGĐ có nút Sửa ở dòng ngày khi còn ca chưa phê duyệt ⇒ `product/_components/day-entries-modal.tsx` (kiện đã qua lò)
  ⇒ form chung `confirm/edit-entry-modal.tsx`, cùng RPC `shift_update_lot_transaction_info`. Khoá số bành, ngày, ngăn.
- Ngưng lùi: "Lò ngưng SAU thùng này" = thùng đó đã ra, thùng kế nằm lại đủ 1 lượt (trước đây lùi 1 giây nên trượt ra ngay). Tấm Nhận ca: "Chạy suốt" /
  "Ngưng, chưa thùng nào ra" (ngưng từ lúc giao ca, #01 nằm lại) / "Hoặc ngưng sau khi thùng này ra".
- Mất điện: mủ nằm trong lò lúc cúp vẫn tính giờ sấy, bộ đếm máy về 0. Chạy tiếp mở tấm "Có điện lại": đủ giờ ⇒ báo bấm tay cho ra, "#NN đã ra lò, chạy
  tiếp" (giờ ra = lúc bấm); chưa đủ ⇒ đếm phần còn thiếu + dải nhắc bấm tay + rung. Lưu `DryerAdjust.power`, không ăn vào giới hạn Bù giờ, không in
  "bù giờ" trên F05. Lý do khác: thời gian ngưng không tính là sấy như cũ.
- Bản mẫu máy tính: quạt T1 / T2, 2 quạt nguội, quạt hồi lưu vẽ theo `cung_cap_dl/quat.webp` (vỏ tròn, bích bu-lông, giá chữ A, dây đai nghiêng xuống motor
  thấp), khung đế sát mặt lò. ĐÃ DUYỆT 2026-12-28 (mục 3m).

| # | Test tay | Mong đợi |
|---|---|---|
| 1 | Tài khoản không trực ca, chưa quét kiện nào của ca: mở lò, chạm thùng | Xem được; không có nút Dừng, ±s, Kết thúc ca, Lưu, 🗑; có dòng "Chỉ xem" |
| 2 | Người trực ca (phân công) xoá kiện do người khác quét | Không thấy 🗑; kiện mình quét thì có |
| 3 | Giám đốc: trang Thành phẩm, ngày còn ca chưa phê duyệt → Sửa → sửa bọc / pallet 1 kiện | Lưu được; số bành, ngày, ngăn bị khoá |
| 4 | Phê duyệt hết các ca của ngày đó | Giám đốc không còn nút Sửa |
| 5 | Kết thúc ca "Vẫn chạy", chờ #01 ra → Nhận ca, chọn "Ngưng, chưa thùng nào ra" → Nhận ca và chạy tiếp | #01 nằm lại trong lò, đồng hồ đếm phần còn thiếu |
| 6 | Chạm thùng đã ra → "Lò ngưng sau thùng này" → chọn lý do → Chạy tiếp | Thùng kế ra sau đủ 1 lượt sấy |
| 7 | Dừng, lý do Mất điện; chờ tới khi báo đủ giờ → Chạy tiếp | "Thùng #NN đã đủ thời gian…"; bấm nút xanh ⇒ thùng ra ngay, thùng kế đủ 1 lượt |
| 8 | Dừng, lý do Mất điện, chạy lại sau vài giây | Báo còn thiếu bao nhiêu; dải vàng đếm ngược; hết giờ điện thoại rung (Android) |

## 3m. Phần 3 bước b — màn máy tính trong app (2026-12-28, test Preview ĐẠT, KHÔNG migration)
- Trang `/dashboard/product/dryer` (nút "Lò sấy" trên banner Thành phẩm, tab Mủ tạp, từ 1024 px), quyền `product.view`, toàn màn hình không sidebar, CHỈ XEM.
- `src/lib/dryer/live.ts` (thuần, suy từ `pacing.ts`): kiện trong thùng, dải lô, kiện ở lò, tổng ngày sản xuất, chi tiết thùng. Kiểm: `node --experimental-strip-types scripts/check-dryer-live.mjs`.
- `product/dryer/live-actions.ts` `loadDryerLive`: chỉ đọc, KHÔNG gọi `syncDryer` (hàm đó nhận + gửi kiện). Thùng của ca trước lấy từ F05 đã chốt (`dryer_shifts`).
- `product/dryer/_components/`: `scene.ts` (SVG + canvas theo bản mẫu, 30 hình/giây, ngừng khi ẩn tab), `live-view.tsx`, `use-dryer-live.ts` (tải lại 10 giây).
- Đọc dòng DB dùng chung với màn trực ca chuyển sang `src/lib/dryer/config.ts`.
- Khác bản mẫu: dải lô khớp đúng thùng (bản mẫu lệch 1 thùng); thùng có lỗi kiểm tra chất lượng viền tím; mẫu nóng chờ Phần 2.

| # | Test tay | Mong đợi |
|---|---|---|
| 1 | Máy tính: Thành phẩm → tab Mủ tạp → "Lò sấy" | Mở màn lò; số thùng kế tiếp + đồng hồ khớp màn điện thoại |
| 2 | Rê chuột rồi bấm 1 thùng; Esc | Hiện kiện + giờ ra; ngăn phải có chi tiết; Esc đóng |
| 3 | Điện thoại bấm Dừng lò, chọn lý do | Trong 10 giây: dải đỏ + lý do, thùng đứng, sương nhạt |
| 4 | Điện thoại quét thêm 1 kiện / KT thiết bị xong | Trong 10 giây dải lô dài ra / hết đỏ |
| 5 | Kết thúc ca, chưa nhận ca | "Chờ nhận ca", thùng ca trước ghi A#NN, kiện vắt 2 ca ghi chờ quét lại |
| 6 | Ngắt mạng máy tính khoảng 1 phút | Nhãn vàng "Số liệu lúc HH:MM"; có mạng lại tự hết |
| 7 | Mở trên điện thoại | Câu mời mở màn quét QR |

## 3n. Bước 12 — F05 / F13 theo ngày, đổi ca là tắt lò, màn quét nhanh hơn (2026-12-29, test Preview ĐẠT, KHÔNG migration)
3l + 3m: người dùng test Preview ĐẠT. Bước 12 sửa 3 việc người dùng báo sau đó.

**F05 / F13** — 1 phiếu = 1 ngày SX (05:00 → 05:00 hôm sau), gom mọi lần chốt ca theo thứ tự, mỗi lần 1 dải (ca, ca trưởng, giờ, số thùng, số bành, nhiệt độ, MC2 · MC5).
- Khoá bản cứng = ngày SX (`dryer_f05` / `dryer_f13`, `nguon_id = YYYY-MM-DD`); mã cũ `ngày_ca` vẫn đọc được, luôn "không còn hiện hành" (`parseDryerSheetId`).
- Duyệt = mọi ca đã chốt của ngày đã phê duyệt ở Thành phẩm VÀ lò không còn chạy ca nào của ngày đó (`approval-snapshots/source.ts`). Huỷ duyệt 1 ca ⇒ phiếu ngày hết hiệu lực.
- F05: số trực ca nhập / chỉnh IN NGHIÊNG, không in đậm, bỏ câu ghi chú "Cân lại…"; số điền sẵn chữ thường (bỏ màu xám); đỏ = lỗi / ngoài dung sai.

**Đổi ca** — là tắt lò, không phải lý do dừng.
- Tấm Kết thúc ca chọn: "Giao ca sau" · "Đổi ca, tắt lò" (`keep: true`, mủ nằm lại) · "Ra hết thùng, tắt lò". 2 kiểu tắt lò luôn chốt trọn thùng vừa ra (`applyEndShift`, `nextCa: null`).
- Ca chưa có thùng ra / đang chờ nhận ca: nút "Đổi ca, tắt lò" dùng `cancelDryer`.
- Lần chạy sau: `lastClosed` + `leftInOven` lấy trạng thái phiên cũ ⇒ `DryerState.left` giữ giờ vào lò thật + ca phả của các thùng nằm lại; số thùng từ #01; giờ #01 ra mặc định = lúc bấm + 1 lượt sấy, sửa được.
- Dừng chờ giao ca ghi lý do `cho_ca` "Chờ giao ca". `doi_ca` chỉ còn để đọc dữ liệu cũ.

**Tốc độ + hiển thị**
- `vercel.json` đặt máy chủ ở Singapore (`sin1`), cùng vùng Supabase (người dùng xác nhận). Trước đó chạy ở Mỹ (iad1): API đơn giản 2,1–2,7 giây.
- Màn quét + màn lò gọi `POST /api/product/scan` (`confirm/scan-api.ts`) thay server action, vì Next chạy server action nối tiếp ⇒ tra kiện phải chờ các lệnh mở trang. Thêm hàm đọc mới: khai ở CẢ `scan-api.ts` lẫn `route.ts` (OPEN = route kiểm quyền; GUARDED = hàm tự kiểm token).
- Gói mất mạng tải sau 5 giây. Kiện đủ điều kiện ở lò gửi gộp 1 lần, lỗi mới gửi từng kiện.
- Lịch sử ca: chỉ hiện khi khớp ngày + ca đang chọn (`historyKey`), bỏ lượt tải cũ; mặc định theo ca đang chạy ở lò → ca phân công; tự sang ngày mới lúc 05:00.
- Màn lò: bản lưu cũ hơn 60 giây ⇒ chỉ xem "Đang cập nhật…", quá 10 giây coi như mất mạng, cho thao tác. Thao tác gửi kèm `shiftIdx`; lò đã sang ca khác ⇒ máy chủ từ chối.

| # | Test tay (Preview, điện thoại thật) | Mong đợi |
|---|---|---|
| 1 | Quét tem 1 kiện bằng 4G | Hết "Đang tải thông tin kiện…" nhanh hơn hẳn; ghi lại số giây |
| 2 | Hub: đổi ngày rồi đổi ca liên tục | Danh sách cũ biến mất ngay; chỉ hiện kiện đúng ngày + ca đang chọn |
| 3 | Mở màn quét khi lò đang chạy ca B | Tự chọn ca B và ngày của ca đó |
| 4 | Mở màn lò, khoá điện thoại hơn 1 phút, mở lại | "Đang cập nhật…", nút khoá; có số mới thì bấm được |
| 5 | Máy 1 kết thúc ca A, máy 2 (tắt màn hình từ trước) mở lại bấm ngay | Máy 2 không sửa được vào ca mới, báo lò đã sang ca khác hoặc đang cập nhật |
| 6 | Bật chế độ máy bay giữa ca, bấm Dừng / sửa thùng, bật mạng lại | Vẫn thao tác được, có mạng tự gửi |
| 7 | Phiên đang treo "Đổi ca" ngày 28/12: mở lò → Nhận ca (hoặc Ca A ▾) → "Đổi ca, tắt lò", bấm 2 lần | Lò tắt; kiện đã quét về danh sách "chưa vào lò" |
| 8 | Bấm Chạy lò | Ghi "Trong lò còn 30 thùng mủ của Ca … để lại", công tắc lò trống tắt, thùng từ #01 |
| 9 | Có thùng ra → Kết thúc ca → "Đổi ca, tắt lò" → 2 lần | Chốt trọn thùng vừa ra, ra phiếu F09; F05 dòng đầu lần chạy sau có giờ vào lò của ca trước |
| 10 | Kết thúc ca → "Ra hết thùng, tắt lò" → Chạy lò | Công tắc "Lò trống" bật sẵn |
| 11 | Dừng lò | Chỉ còn Hư máy, Mất điện, Chờ NL, Khác |
| 12 | Thành phẩm → ngày 28/12 → tab F05, F13 | 1 phiếu đủ ca A, B; số nhập tay in nghiêng; không còn câu "Cân lại…" |
| 13 | Phê duyệt 1 ca, xem F05; rồi phê duyệt đủ các ca (lò không còn chạy ca của ngày đó) | Lần đầu "BẢN CHƯA DUYỆT"; lần sau có dấu duyệt, vào hồ sơ ISO 1 phiếu / ngày |

## 3o. Phần 2 — mẫu nóng quét tem (2026-12-29, ĐÃ CODE, chờ chạy 20261287 + test Preview)
Nhánh `feature/mau-nong-quet-tem`. Kế hoạch đã duyệt: `C:\Users\Software\.claude\plans\pasted-content-id-55f5-c-clau-misty-possum-of-a1363421-3f53-4b50-a901-33878ac364f0.md`.
- Dữ liệu gốc của 1 mẫu = lô (`lo_key`) + kiện + số mẫu. Số thùng chỉ suy ra ⇒ lò đổi thì tính lại; ca kết thúc thì chốt theo F05.
- `src/lib/dryer/sample-plan.ts` (thuần): bảng 14 mẫu, lớp ⇒ thùng, dự kiến cho kiện chưa quét. `sample-server.ts`: đọc lò, `syncSamples` chỉ ghi cột suy ra, mẫu trong 10 ngày.
- Đồng bộ chạy: sau mỗi lần lò ghi thay đổi (`after()` ở `dryer-actions.ts`, lỗi không ảnh hưởng lò), khi mở danh sách / chi tiết / in, và nút "Đồng bộ thùng".
- Lớp vắt 2 thùng ⇒ thùng nhiều bành hơn, bằng nhau ⇒ thùng ra trước. Dòng "Sửa tay" không bị đè; "Dùng thùng thật" để trả về số của lò.
- Lò tắt mà kiện chưa vào lò ⇒ thùng để trống. Kiện admin gửi thẳng, không qua lò ⇒ không có thùng. Mủ nước: thùng gõ tay.
- Đổi quy định lấy mẫu: sửa cả `sample-plan.ts` lẫn CHECK `qm_rows_mau_dung_kien` trong SQL.
- Kiểm: `check-dryer-samples.mjs`, pacing, live PASS; tsc + eslint sạch; migration chạy 2 lần trên PGlite, từ chối mẫu 7 kiện A; Edge 360 px Việt + Khmer, 1366 px bằng dữ liệu giả (camera giả quét tem thật định dạng).

### Test tay (Preview dùng chung DB với production ⇒ phiếu test là dữ liệu thật, thử xong xoá)
| # | Làm | Phải thấy |
|---|---|---|
| 1 | Đo nhanh → Tạo phiếu → Quét nhãn lô, quét kiện đang ở lò | Tự điền lô, kiện, CSR, ngăn, chế độ sấy, ca, thùng; nhãn "Thật" |
| 2 | Quét kiện trực ca CHƯA quét ở lò, lưu; rồi trực ca quét kiện đó ở màn quét | Lúc đầu "Dự kiến"; mở lại phiếu số thùng thành số thật |
| 3 | Kiện A | Chỉ có nút mẫu 1, 2, 3; mẫu đã đo có dấu ✓ kèm Po / Mo cũ |
| 4 | Quét tiếp kiện khác cùng loại; rồi quét tem khác chủng loại | Thêm dòng; loại khác bị từ chối, mời lập phiếu khác |
| 5 | Ở màn lò đổi số bành 1 thùng phía trước kiện đã đo, mở phiếu | Báo "47 → 48", chip trên lò chuyển theo |
| 6 | Gõ lại số thùng, lưu; mở chi tiết, tab Dòng đo | "(sửa tay)", "Theo lò: thùng …", nút "Dùng thùng thật" |
| 7 | Màn lò điện thoại (Việt, Khmer) và máy tính | Chip Po / Mo trên thùng, dòng "Mẫu gần nhất", chạm thùng thấy đủ mẫu |
| 8 | Kết thúc ca, mở lại phiếu | Số thùng khớp F05 và đứng yên |
| 9 | Đổi ca, tắt lò, chạy lại từ #01, đo mẫu mới | Mẫu cũ không nhảy sang thùng #01 mới |
| 10 | Thêm dòng nhập tay như trước, sửa phiếu cũ | Không đổi gì |
| 11 | Chi tiết lô → Mẫu nóng | 14 ô theo kiện, trung bình Po / Mo so với kiểm nghiệm |
| 12 | Tải PDF, In phiếu | Có kiện, "(dự kiến)" / "(sửa tay)" |

### Sửa sau test Preview (2026-12-29, chờ test lại, KHÔNG migration)
20261287 ĐÃ CHẠY. Luồng quét, số thùng, chặn quyền sửa phiếu: test đúng.
- Form phiếu đo nhanh làm lại theo Mẫu A người dùng chọn: Quét nhãn lô | Nhập tay ở đầu trang (ghim khi cuộn), dòng quét tem chỉ để lộ số mẫu, Po, Mo, ảnh, ghi chú; ca / chế độ sấy / ngăn / thùng thu 1 dòng + nút Sửa.
  File: `process/measurements/_components/measurement-row-form.tsx`, `pinned-bar.tsx`. Dòng trống chưa bấm Nhập tay KHÔNG hiện và KHÔNG lưu (`isPendingRow`). Nội dung lưu của phiếu nhập tay + sửa phiếu đã so trước / sau: giống hệt.
- Trang in: bỏ đọc `factories.address` (cột không có, từng báo lỗi 400).
- Chip 2 mẫu cùng thùng: `36/77 +1`. Đổi lò xong màn điện thoại tự lấy lại số thùng sau 2 giây (trước 20 giây).
- Hình lò máy tính: Tab, ← →, Esc.

| # | Làm | Phải thấy |
|---|---|---|
| 1 | Điện thoại: Tạo phiếu | 3 ô ngày / dây chuyền / CSR 1 hàng, 2 nút Quét / Nhập tay bằng nhau, chưa có ô trống nào |
| 2 | Quét nhãn lô | Tự cuộn tới mẫu, 1 mẫu gần vừa 1 màn hình, Lưu ở đáy không bị nút AI che |
| 3 | Bấm Sửa, đổi ca / thùng, bấm Xong | Dòng tóm tắt đổi theo; thùng thành "Sửa tay" |
| 4 | Quét tiếp 2 kiện, cuộn xuống | 2 nút Quét / Nhập tay ghim đầu màn hình |
| 5 | Nhập tay, lưu; Sửa phiếu cũ; Thêm mẫu | Đủ ô, xếp cặp, lưu đúng như trước |
| 6 | Máy tính: làm lại bước 1–5 | 2 nửa trái / phải bằng nhau, Lưu ở góc phải |
| 7 | In phiếu | Không còn lỗi 400 trong Console |
| 8 | Đo 2 mẫu cùng 1 thùng, rồi đổi số bành 1 thùng phía trước | Chip có "+1", chuyển thùng sau khoảng 2–3 giây |
| 9 | Màn lò máy tính: Tab vào hình lò, ← →, Esc | Chọn thùng, mở / đóng chi tiết |

## 3p. Tấm Chạy lò gọn, thời gian xích, gỡ kiện đã xoá (2026-12-29, ĐÃ gộp `main`, chờ test production)
Người dùng chốt: đồng hồ lò đếm lại từ lúc xích DỪNG; đặt 1 số giây xích, bỏ nút ±s; Chạy lò 1 câu hỏi 1 nút; ca đã ra thùng chỉ quản trị viên, GĐ / PGĐ huỷ.
- 1 lượt = thời gian sấy + xích (`DryerDry.pushMs`, không có = 0 ⇒ phiên cũ y nguyên). Đổi xích (`setPush`, op `push`, nhật ký loại `adjust`) áp từ thùng kế. Lò bật mới: số của lần chạy trước, chưa có ⇒ 30″.
  F05 / F13 vẫn in thời gian sấy, không in giây xích. "#N vừa ra NGAY BÂY GIỜ" dùng lại `adjustTime`.
- Ca chạy lò = ca của kiện mình vừa Lưu tạm trong ngày SX, chưa có thì ca ở màn quét. Câu "Còn 30 thùng: 25 Ca B, 5 Ca C" đếm theo ca phả (`leftInOven`).
- Kiện đã xoá ở Thành phẩm = `sent_at` có, `transaction_id` trống (`isDeletedKien`). `ovenKiens` (config.ts) là chỗ DUY NHẤT đọc kiện của phiên lò: gỡ kiện đó, kiện khác đứng yên, quét lại vào đúng chỗ trống.
  Mẫu nóng bỏ thùng của kiện đã xoá ở ca đã chốt; F05 đã chốt không sửa.
- Huỷ ca đã ra thùng: `canCancelShift(…, boss)` khi ca không còn kiện nào. Cần migration `20261289_dryer_cancel_deleted_kiens.sql` (người dùng tự chạy, sau 20261287); chưa chạy thì chỉ nút này báo lỗi khi ca có kiện đã xoá.
- Kiểm: pacing 39 ca, live, samples PASS; Edge 360 px Việt + Khmer bằng dữ liệu giả.

| # | Làm | Phải thấy |
|---|---|---|
| 1 | Hub chọn Ca C → Lò sấy → Chạy lò Ca C | Không hỏi ca; "Còn 30 thùng: …" đúng số từng ca; #01 ra = bây giờ + sấy + 30″ |
| 2 | Quét Lưu tạm ở Hub lúc lò tắt, vào Lò sấy | Dòng "Đã lưu 2410cs·A. Bấm Chạy lò…", nút ghi đúng ca của kiện |
| 3 | Chạm nút 30″ → 45 → Lưu | Thùng kế ra trễ thêm 15 giây, thùng đã ra giữ giờ |
| 4 | Chờ những giây cuối của lượt | "Xích đang quay 0:xx" rồi sang thùng kế |
| 5 | Lò thật ra thùng mà app lệch: bấm "#N vừa ra NGAY BÂY GIỜ" | Đếm lại từ lúc bấm |
| 6 | Xoá 1 kiện đã gửi ở Thành phẩm, mở lại lò | Kiện biến khỏi lò, kiện khác không đổi thùng; quét lại thì vào chỗ cũ |
| 7 | Xoá hết kiện của ca, tài khoản quản trị viên: Ca ▾ → Huỷ ca, không lưu F05 | Bấm 2 lần, lò tắt, không có F05 của ca. Trực ca không thấy nút |
| 8 | Đo nhanh: quét kiện chưa vào lò ca này nhưng từng chạy lò rồi bị xoá | "Dự kiến", không phải "Thật" |

## 3q. Sửa sau test production + bành 33,33 kg (2026-12-29, đã chạy 2 migration, test Preview đạt 12/12, đã gộp `main` 2026-12-29)
Migration, đúng thứ tự: chạy LẠI cả file `20261288_banh_3333_exact_weight.sql` (bản trước có lỗi gõ: dự đoán `cs` nối nhầm lô dở dang hậu tố khác) → `20261290_dryer_com_ngan_tinh_trang.sql`.
- Kiện "mất" ở màn quét: không mất, đã tự vào lò mà không báo. Nay báo thùng + giờ ra, có khối "Đang ở lò", lỗi có nút Thử lại.
- Nút Lò sấy hiện trên điện thoại, mở màn xem phủ kín màn hình nằm ngang; trực ca có nút Điều khiển.
- F05: bỏ dòng nhiệt độ / thời gian / bề dày, thêm Ngăn đầy đủ + Tình trạng NL + Cốm, số bành kiểm 10% cộng dồn. F13: thêm MC2, MC5.
- Trợ lý AI trả lời về lò (chỉ đọc).

### Test tay (Preview dùng chung DB thật)
| # | Làm | Phải thấy |
|---|---|---|
| 1 | Điện thoại → Thành phẩm → Lò sấy | Hình lò nằm ngang phủ kín màn hình |
| 2 | Khoá xoay máy, cầm ngang; chạm 1 thùng; bấm Thùng / Kiện / Hôm nay | Đọc được số thùng, mở đúng thùng vừa chạm |
| 3 | Bấm Điều khiển; thử thêm tài khoản chỉ xem | Trực ca vào màn điều khiển; tài khoản chỉ xem không có nút |
| 4 | Lò ở Ca A, quét kiện Ca A → Lưu tạm | "Đang đưa vào lò…" → báo thùng + giờ ra; kiện ở khối "Đang ở lò" |
| 5 | Lò tắt, quét kiện | Kiện ở khối "chờ lò sấy" như cũ |
| 6 | Chạm thùng đã ra, Cốm = Mềm → Lưu, chốt ca | F05 thùng đó in "Mềm" |
| 7 | Sửa ngăn → Tình trạng nguyên liệu = Trung bình | F05 in TB |
| 8 | Mở F05 | Không còn dòng dưới dải ca; mã ngăn đầy đủ; thùng 14 bành kiểm 2, 1, 2, 1, 1 |
| 9 | Mở F13 | Có MC2, MC5 |
| 10 | Dự đoán lô `cs` khi còn lô `m` dở dang | Không mời nối lô `m` |
| 11 | Quét kiện bành 33,33, 36 bành | 1.200 kg |
| 12 | Hỏi trợ lý AI "2413cs kiện B đang ở đâu?" | Đúng thùng, giờ ra như màn lò |

Quay lui: `git revert -m 1 <commit gộp 2026-12-29 lần 3>` rồi đẩy `main`; không gỡ migration.
Mẫu trống F05 / F13 (PDF, chừa chỗ QR, chân trang "<mã> (Lần ban hành, Ngày hiệu lực) Tình trạng"): `cung_cap_dl/mau_F05_F13/` trên máy người dùng, không commit. Phiếu do app in chân trang vẫn chỉ có mã.
Kế tiếp: Phần 4 Mủ nước (đã trả lời: lò riêng chạy song song, 18 thùng, 28 hộc, bành/thùng 35 = 14, 33,33 = 15, 20 = 24, bề dày chỉ máy cán số 3: 7,5–10,5 mm).
Biểu mẫu ISO F05 / F13 đang hiệu lực (03-01/8/2026) khác phiếu trong app ⇒ cần soát xét lại.

## 3r. Phần 4 Mủ nước (nhánh `feature/lo-say-mu-nuoc`, ĐÃ CODE 4a → 4e, CHƯA push, chờ test Preview) + dọn 29/12
Kế hoạch đã duyệt: `C:\Users\Software\.claude\plans\vi-c-ti-p-theo-s-wise-cascade-of-8ace9ffd-d8c4-44af-a765-bb6546195c51.md` (quyết định, file phải sửa, thứ tự 4a → 4e).
- **Dọn 29/12**: XONG 2026-12-29, người dùng đã chạy SQL, `--verify` đạt 12/12. Sao lưu: `../rubber-erp-backups/dryer-test-2026-12-29-…json`.
- **4a Engine** xong (0541db0): sức chứa thùng theo phần chiếm chỗ của từng loại bành (`capByBale`), kiện tách 2 hồ (`phan`), thùng ⇒ mương
  (`src/lib/dryer/trough.ts`). Kiểm: `scripts/check-dryer-latex.mjs` + 3 bộ cũ. Mủ tạp khớp bản cũ khi so ngẫu nhiên.
- **Ảnh mẫu** `ui-prototypes/dryer-latex/` đã trả lời: mỗi lò 1 màn RIÊNG, KHÔNG tab chuyển Mủ tạp | Mủ nước (vào từ 2 nút ở Hub). F06 khổ ngang.
- **Dung sai cân** (tài liệu người dùng gửi): bành 35 và 33,33 kg ±20 g, bành 20 kg ±10 g (`tolByBale`). **Để ráo**: tối thiểu 1t = thời gian ra lò 1 thùng
  của chế độ đang chạy (vd 125-123-10 phút ⇒ 10 phút, tự đổi theo chế độ), tối đa 60 phút (`raoRange`). Cột `rao_min` trong DB không dùng.
- **4b** migration `20261291_dryer_latex.sql` ĐÃ CHẠY 2026-12-29. Server action lò nhận thêm tham số dây chuyền (thiếu = Mủ tạp). Khoá sửa kiện sau Kết thúc ca xét theo
  dây chuyền. Mọi `CREATE OR REPLACE dryer_commit / dryer_edit_kien / shift_update_lot_transaction_info` về sau chép từ 20261291.
- **4c** ĐÃ CODE: `DryerView` nhận `line`, hàng đợi mất mạng riêng từng lò (Mủ tạp giữ khoá cũ), tấm Cán mương (`TroughSheet`), thùng lẫn loại bành, MC3. Hub 2 nút lò (lò của
  người đang dùng đứng trước), bỏ hẳn "Gửi tất cả" + "Kết thúc ca" + lời nhắc gắn việc KPI đi kèm nút gửi; kiện Mủ nước Lưu tạm tự vào lò đang chạy đúng ca. Admin nhập bù bằng "Gửi thẳng" ở lò.
- **4d** ĐÃ CODE: `src/lib/dryer/sheet-doc.ts` `DRYER_SHEETS` là bảng DUY NHẤT nối phiếu ↔ dây chuyền ↔ loại bản cứng ↔ loại ISO (F05, F13 Mủ tạp; F06, F13MN Mủ nước).
  Trang ngày `?tab=F06` | `?tab=F13MN`. F06 không có cột Dò kim loại ⇒ lỗi dò ghi ở Ghi chú.
- **4e** ĐÃ CODE: màn xem `/dashboard/product/dryer?dc=Mủ nước` (nút theo tab ở Thành phẩm), mẫu nóng Mủ nước suy thùng như Mủ tạp, trợ lý AI có tham số `day_chuyen`.
- Đã kiểm: 4 bộ `check-dryer-*`, tsc, eslint, PGlite migration; giao diện 360 px Việt / Khmer và 1366 px bằng component thật với máy chủ giả. CHƯA chạy với DB thật, CHƯA quét camera.

### Test tay Phần 4 (Preview dùng chung DB thật ⇒ thử xong phải dọn)
Chuẩn bị: 1 hồ Mủ nước "Đang sản xuất" có số mương, dự đoán 2 lô (1 lô bành 35 kg, 1 lô bành 20 kg), điểm danh Ca.

| # | Thao tác | Kết quả mong đợi |
|---|---|---|
| 1 | Mở màn quét | 2 nút "Lò Mủ tạp", "Lò Mủ nước"; không còn "Gửi tất cả", "Kết thúc ca" |
| 2 | Quét 1 kiện Mủ nước, Lưu tạm khi lò chưa chạy | Nằm ở "kiện chờ lò sấy" |
| 3 | Lò Mủ nước → Chạy lò | Màn ghi "Lò Mủ nước", đúng chế độ sấy Mủ nước; kiện vào lò, bành 35 kg = 14 bành/thùng |
| 4 | Đang chạy Mủ tạp, mở lại | Lò Mủ tạp không đổi ca, thùng, đồng hồ |
| 5 | "Cán mương" → chọn mương, mủ đông, MC3, để ráo → Lưu | Thanh "Đang cán" đổi; để ráo thấp nhất = phút/thùng đang chạy, cao nhất 60 |
| 6 | Sửa rồi xoá 1 mương đã cán | Đổi đúng; giờ cán ở phiếu Hồ (Kho nguyên liệu) đổi theo |
| 7 | Quét tiếp lô bành 20 kg | Thùng giao nhau ghi "8 × 35 kg + 10 × 20 kg"; các thùng sau 24 bành |
| 8 | KT thiết bị lô mới | Có MC3 (điền sẵn từ mương), không có MC2 / MC5; cân 20,00 ±0,01 |
| 9 | Quét tem Mủ tạp từ lò Mủ nước | Báo sai dây chuyền, không cho lưu |
| 10 | Tắt mạng, ghi mương, bật mạng | Giữ trên máy rồi tự gửi |
| 11 | Kiện ra lò | Tự vào Thành phẩm, giờ = giờ ra lò, đúng hồ |
| 12 | Kết thúc ca, ca sau nhận, quét lại kiện vắt | Kiện chia đúng bành cho 2 ca; ra phiếu F09 Mủ nước |
| 13 | Thành phẩm → trang ngày | Có F06 và F13 Mủ nước, tách khỏi F05 / F13 Mủ tạp |
| 14 | Phê duyệt ca | F06, F13 có dấu duyệt, vào Phiếu hệ thống ISO; F13 Mủ tạp cùng ngày không bị hết hiệu lực |
| 15 | Thành phẩm tab Mủ nước → "Lò Mủ nước" | Màn xem 18 thùng |
| 16 | Đo nhanh: quét tem kiện Mủ nước | Tự điền số thùng |
| 17 | Chuyển KM, đi lại bước 3, 5, 7, 8 | Không tràn ngang |

## 3s. Phiếu F07 "Sổ theo dõi cân ép bao gói" cả 2 lò + sửa nút tải (2026-12-30, 20261292 ĐÃ CHẠY, chờ test Preview)
Người dùng chốt: gộp vào nút KT thiết bị, 2 tab, thiếu thì không lưu được; số lô bọc / thảm gợi ý lô gần nhất; chiều cao điền sẵn ngẫu nhiên 17–20 cm; dài × ngang theo khuôn 67 × 33.
- Quy tắc thuần `src/lib/dryer/pack.ts`. Số liệu nằm trong `DryerGate.ep` (cột `dryer_gates.data`), chụp vào `dryer_shifts.f13[].ep` lúc chốt ca ⇒ F07 lọc từ F13, KHÔNG đổi RPC.
- Bành 20 kg: chiều cao điền sẵn 11–13 cm (người dùng xác nhận 2026-12-30). Nhiệt độ trước ép: bắt buộc, điền sẵn số lần trước, quá 50° (Mủ tạp) / 45° (Mủ nước) báo đỏ, vẫn lưu được.
- Chiều cao: số trực ca chỉnh in nghiêng, số điền sẵn in đứng, chân phiếu ghi rõ (như số cân lại ở F05). Lệch quá 17 ±0,5 (bành 20 kg: 11 ±0,5) vẫn lưu được, tô đỏ ở màn nhập và trên phiếu.
- Phiếu bỏ cột "Thùng chứa" (loại pallet đã có ở F09, F11), thêm dài × ngang. Thảm Cũ in "C", số lô mặc định "Tận dụng". Kho chưa quản lý số lô bọc / thảm ⇒ lần đầu phải gõ tay.
- Sửa số đã lưu: chạm kiện của lô → "Sửa KT thiết bị" (tới khi kết thúc ca; ghi thêm 1 dòng `fix`, `latestGates` lấy dòng sau cùng).
- 2 phiếu riêng theo dây chuyền: `F07`, `F07MN`. Ngày trước khi có mục này không hiện tab F07.
- Nút tải (`secure-file-open.ts`): tải ngay tại trang thay vì mở tab mới sau khi chờ máy chủ (trình duyệt dễ chặn); lỗi trước đây bị nuốt im lặng nay hiện thông báo.

### Test tay
| # | Việc | Kết quả mong đợi |
|---|---|---|
| 0 | Chạy `20261292_dryer_f07.sql` trong Supabase SQL Editor | Câu kiểm cuối file ra 2 |
| 1 | Kiện đầu lô ra lò → Kiểm tra | Tab 1 Thiết bị, nút "Tiếp: Cân ép, bao gói" |
| 2 | Sang tab 2, để trống số lô bọc | Nút Lưu mờ, báo "Chưa nhập số lô bọc." |
| 3 | Nhập đủ → Lưu; kiểm lô kế cùng loại bọc | Số lô bọc, lô thảm, nhiệt độ tự điền; số cũ hơn hiện thành ô chạm |
| 4 | Chạm kiện của lô vừa kiểm → Sửa KT thiết bị → đổi số lô → Lưu | Phiếu chỉ có 1 dòng của lô, đúng số mới |
| 5 | Kết thúc ca → trang ngày → tab "F07 Cân ép" | Đủ cột; chiều cao đã chỉnh in nghiêng |
| 6 | Phê duyệt đủ ca → mở lại F07 | Có dấu duyệt; có trong Phiếu hệ thống ISO |
| 7 | Làm lại 1–5 ở lò Mủ nước | Phiếu ghi "Dây chuyền: Mủ nước", bành 20 kg cao 11–13 |
| 8 | Kho ISO → F07 → Tải về | File tải xuống ngay; không có quyền thì hiện lý do |

## 4. Còn lại — kế hoạch đã duyệt: `.claude/plans/ke-hoach-lo-say-tiep-2026-12-25.md`
**Gộp `main` 2026-12-29:** người dùng test Preview đạt 13 mục 3n, Vercel Functions đều ở SIN1. Trước khi gộp đã rà lại máy chủ lò, route quét, hàng đợi mất mạng, bản cứng / ISO, quyền: không thấy lỗi.
Supabase dùng CHUNG cho localhost / Preview / production ⇒ 20261280 → 20261286 đã có sẵn trên production. Lúc gộp: lò đang tắt, 0 nháp Mủ tạp.
`dryer_line_configs` trống ⇒ chạy theo mặc định trong `src/lib/dryer/config.ts` (30 thùng, 14 bành).

Từ lúc deploy, trên production:
- Mủ tạp BẮT BUỘC đi qua màn Lò sấy, không còn "Gửi tất cả" / "Kết thúc ca" ở màn quét (admin vẫn gửi thẳng được). Mủ nước như cũ.
- Ngày SX khoá theo ngày sản xuất (đổi lúc 05:00), nhập bù chỉ admin.
- Quay lui: `git revert -m 1 <commit gộp>` rồi đẩy `main`; KHÔNG cần gỡ migration.

Quay lui riêng phần mẫu nóng + xích: `git revert -m 1 <commit gộp 2026-12-29 lần 2>`.
Thứ tự tiếp: test 3o + 3p trên production → Phần 4 Mủ nước (cần người dùng trả lời 5 câu ở cuối Phần 4 của kế hoạch).
Còn: người dùng soát biểu mẫu F05, F13; duyệt chữ Khmer (máy dịch); màn Cài đặt cho `dryer_line_configs` (số thùng 28–30); cột Tình trạng NL / cốm;
RPC `submit_confirm_draft_batch` chưa tự kiểm ngày SX lùi (mới chặn ở server action).

### 3t. Sửa sau test Preview 30/12 (không migration)
- Màn quét chỉ hiện 1 dây chuyền (`hubLine`): lò, kiện đang sấy, kiện chờ, đã gửi, dải hồ, điểm danh, phiếu F09. Tự chọn theo hồ sơ Nhân sự → lần chọn trước trên máy → Mủ tạp; quét tem dây chuyền nào thì
  màn tự sang dây chuyền đó. Số trên nút dây chuyền kia = kiện còn chờ ở đó.
- Kết thúc ca lỗi "window.open is not a function": trình duyệt trong Zalo / Telegram không có `window.open`. `openShiftReportPdfInNewTab` nay trả false thay vì ném lỗi.
- Chạy lò: 2 mốc riêng "Lò bắt đầu chạy" và "Thùng #01 ra lò" (= bắt đầu + 1 lượt, sửa được; lò trống = đi hết lò, chỉ xem). Lưu `DryerState.startedAt`. Mủ nước ghi luôn mương cán đầu: lò trống thì giờ
  cán + để ráo = giờ #01 vào lò; còn mủ thì mương đầu vào từ thùng #19 (lúc #01 ra).
- Nhiệt độ trước ép điền sẵn: Mủ tạp 45–50°, Mủ nước 38–45° (`defaultNhiet`, cố định theo lô); trực ca chỉnh thì `nhietNhap`, F07 in nghiêng.
- Trang chủ, thẻ Thành phẩm: 2 nút Lò Mủ tạp / Lò Mủ nước (màn xem lò, quyền `product.view`).

Test tay: (1) màn quét chuyển Mủ tạp / Mủ nước, không lẫn số liệu; (2) kết thúc ca Mủ nước ra phiếu F09, không báo lỗi; (3) Chạy lò Mủ tạp còn mủ, sửa "Lò bắt đầu chạy" lùi 10 phút ⇒ giờ #01 lùi theo;
(4) Chạy lò Mủ nước lò trống, sửa giờ cán ⇒ giờ #01 vào và ra đổi theo, chạy xong mương đã được ghi; (5) KT thiết bị thấy nhiệt độ điền sẵn đúng khoảng.

## 5. Prompt mở đầu phiên sau
> Đọc `.claude/plans/ban-giao-lo-say-buoc3-2026-12-24.md` (mục 3r), rule 06 mục 4.37, rule 32.
> Phần 4 Mủ nước đã code đủ 4a → 4e, migration 20261291 đã chạy. Kết quả test Preview theo bảng mục 3r và 3s (F07, chạy 20261292 trước): [ghi số bước đạt / lỗi].
> Sửa lỗi nếu có, rồi gộp `main`, dọn số liệu thử.
> Không `npm run build`. Không stage: verify-rls-lockdown, output-converter-view, output-import, 20261278, CLAUDE.md, ban-giao-man-quet-dot2-3, cung_cap_dl, previews.

## 6. Hướng dẫn test bản mẫu (trên điện thoại)
Chạy: `npx serve ui-prototypes/dryer-realtime-sim` → điện thoại cùng Wi-Fi mở `http://<IP máy>:3000`. ⚙ chỉnh tốc độ ×60 / ×300,
"Làm lại" để bắt đầu lại.

| # | Thao tác | Kết quả mong đợi |
|---|---|---|
| 1 | ▶ CHẠY → để mặc định → CHẠY | Lò chạy, hơi nhiệt trôi, thùng trượt trái, bánh xe quay; dải đỏ "#01 ra lò chưa có kiện" + rung |
| 2 | Bấm QR 8 lần | 8 kiện 2299cs·A…2300cs·D xếp FIFO; nút QR mờ khi đủ 8 |
| 3 | Chờ 2299cs·A ra hết | Nút 🔴 KIỂM TRA 2299cs·A nhấp nháy, badge = 2 (2 lô chưa kiểm) |
| 4 | Mở KT thiết bị, chạm Non-Fe, T1 + 3 lần | Non-Fe đỏ ✗, T1 118° đỏ, nút XONG đỏ; bấm XONG ⇒ badge còn 1 |
| 5 | ⚙ → F13 | 1 dòng 2299cs-A: Non-Fe ✗, T1 118° đỏ; tiêu đề Khmer trên, Việt dưới |
| 6 | Chạm thùng vừa ra (chip có "· N′") → − còn 6 → ✕ | Nhắc "Chưa lưu"; ✕ lần 2 bỏ; sửa lại → LƯU ⇒ kiện kéo bành sang thùng sau |
| 7 | Chạm thùng đã ra → Cắt kiểm tra, SUS, cân + 3 lần → LƯU | Dòng đỏ đúng mục; ⚙ → F05: "1 lỗi", "1 lỗi (SUS)", cân 35,08 đỏ |
| 8 | DỪNG | Lò ngưng NGAY, mở chọn lý do; ✕ ⇒ nhãn vàng "Chọn lý do"; CHẠY TIẾP bắt chọn |
| 9 | Hư máy → gõ "mcc 2" → chọn MCC-2 → LƯU → CHẠY TIẾP | Nhãn ngưng ghi "Hư máy · MCC-2"; F05 cột Ghi chú có lý do |
| 10 | Khác không ghi chú | Nút LƯU khoá tới khi nhập nội dung |
| 11 | Chạm thùng đã ra (chưa qua KT) → "Lò ngưng từ thùng này" | Số thùng đã ra lùi về thùng đó; kiện gán từ thùng đó về chờ |
| 12 | 🗑 trên kiện chưa ra bành nào | Xoá được; quét lại dùng lại đúng mã vừa xoá |
| 13 | Chạm "Ca A ▾" → ① chọn thùng → ② − bớt bành | Cột Ca A / Ca B đổi theo; kiện vắt qua chia bành; kiện chưa ra 🗑 |
| 14 | ③ chọn Ca B → KẾT THÚC CA A | Ca B đếm thùng từ #01; phần ca A của thùng chia hiện "A#12:10b"; kiện đầu lô của ca B cần KT |
| 15 | Lý do dừng "Đổi ca" → LƯU | Tự mở Kết thúc ca |
| 16 | KM | Chuyển chữ Khmer; không tràn ngang ở khổ 360 px |
