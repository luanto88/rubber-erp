---
description: Business logic các module sản xuất - Điều xe, Kho nguyên liệu, Thành phẩm
---

# Business Logic: Sản xuất

## 1. Rule chung

- Mọi query phải filter theo `factory_id`.
- Mọi form CRUD phải có field `day_chuyen` đặt ở đầu form khi nghiệp vụ phụ thuộc dây chuyền.
- Các dropdown phụ thuộc phải reset khi đổi `day_chuyen`.
- Các option sản phẩm phải lấy từ matrix cấu hình nhà máy, không hard-code rải rác.

## 2. Điều xe

- `dispatch_entries` là header/chứng từ.
- `dispatch_entry_rows` là nguồn dữ liệu vật lý chính cho từng chuyến.
- Không đọc/ghi trực tiếp `dispatch_entries.rows` cho logic mới, chỉ xem như cache legacy tạm thời.
- Khi thêm/sửa/import điều xe, chi tiết phải đi qua `dispatch_entry_rows`.
- Khối lượng khô phải auto-calc từ khối lượng tươi và DRC.
- `chuyen` được auto-assign theo xe trong ngày:
  - Khi chọn `so_xe` cho một dòng: `chuyen` = số dòng khác đã có cùng `so_xe` + 1.
  - Khi nhân bản dòng hoặc xóa dòng trong form Điều xe (`src/app/dashboard/dispatch/page.tsx`): phải đánh lại `chuyen` tuần tự (1,2,3...) cho **tất cả** dòng cùng `so_xe`, theo đúng thứ tự xuất hiện trong mảng. Không được để dòng nhân bản giữ nguyên số chuyến của dòng gốc; không được để hở số chuyến khi xóa dòng ở giữa hoặc đầu danh sách cùng xe.
  - Helper dùng chung cho việc đánh số lại: `renumberChuyenForVehicle(rows, so_xe)` trong `dispatch/page.tsx`, gọi từ `cloneRow` và `removeRow`.
  - Dòng chưa chọn `so_xe` (rỗng) không bị đụng tới bởi việc đánh số lại.
- Danh mục `diem_gn` dùng `dispatch_delivery_points`, có filter `factory_id`.
- `lo_thu_hoach` của chuyến phải suy ra từ `diem_gn + phiên`.

## 3. Kho nguyên liệu (`ngans`)

### Trạng thái hợp lệ

- `Đang nhận`
- `Đóng`
- `Chờ sản xuất`
- `Đang sản xuất`
- `Đã sản xuất`

### Rule trạng thái

- Không có trạng thái `Hoàn thành` cho ngăn.
- Nếu đã có `Từ ngày` nhưng chưa có `Đến ngày` thì trạng thái là `Đang nhận`.
- Nếu đã có cả `Từ ngày` và `Đến ngày` thì trạng thái nền là `Đóng`.
- Nếu đã có cả `Từ ngày` và `Đến ngày`, đồng thời `ngày hiện tại - Từ ngày >= 21` thì tự động chuyển `Chờ sản xuất`.
- Admin được chuyển tay từ `Đóng` sang `Chờ sản xuất` khi `ngày lưu >= 6`.
- Nút đổi trạng thái ngăn nằm ở hàng icon header của card ngăn trong `src/app/dashboard/storage/page.tsx`.
- Không đặt nút đổi trạng thái trong vùng chọn ngăn của module Thành phẩm.

### Rule tạo/sửa ngăn

- Được phép tạo ngăn rỗng để giữ chỗ và cập nhật nguyên liệu sau.
- Khi nhập `Ngày bắt đầu`, hệ thống phải lọc chuyến xe ngay, không chờ `Ngày kết thúc`.
- Vẫn cho phép lưu khi chỉ có `Ngày bắt đầu`.
- Chuyển `Đóng -> Chờ sản xuất` là thao tác chỉ dành cho admin.
- Chuyển `Đã sản xuất -> Đang sản xuất` để mở lại cho nhập tiếp cũng chỉ dành cho admin.
- Nút "Sửa" ngăn ở `src/app/dashboard/storage/page.tsx`: user thường chỉ sửa được khi ngăn ở `Đang nhận`, `Đóng`, `Chờ sản xuất`. Admin được sửa ở **mọi trạng thái**, kể cả `Đang sản xuất` và `Đã sản xuất` — dùng để đồng bộ lại khối lượng nguyên liệu (thêm/bớt chuyến, đổi ngày) khi dữ liệu điều xe có sai lệch phát sinh sau khi ngăn đã vào sản xuất.

### Đồng bộ trạng thái ngăn theo sản lượng thật (2026-08-08)

- **Bug đã fix**: luồng quét QR nhập thành phẩm (`/dashboard/product/confirm`, "Lưu tạm" rồi "Gửi tất cả") ghi `lot_transactions` thật qua RPC `submit_confirm_draft_batch` nhưng chưa từng cập nhật `ngans.trang_thai` — ngăn kẹt mãi ở `Chờ sản xuất` dù tỷ lệ TP/QK hiển thị trên card đã tăng theo thời gian thực. Nguyên nhân: hàm `syncNganStatusAfterLotEdit()` (đồng bộ trạng thái theo % lấp đầy) chỉ tồn tại phía client trong `product/page.tsx`, được gọi từ luồng nhập tay (`handleCreateSave`/`handleEditSave`/`handleDelete`) — luồng quét QR hoàn toàn tách biệt, không bao giờ gọi tới.
- **Fix**: RPC mới `sync_ngan_production_status(p_ngan_id)` (`supabase/migrations/20260808_sync_ngan_production_status.sql`) — chỉ đụng 2 trạng thái "sống" (`Chờ sản xuất`/`Đang sản xuất`), không chạm `Đang nhận`/`Đóng`/`Đã sản xuất`. Quy tắc: có bất kỳ sản lượng thật nào (`SUM(lot_transactions.so_kg) > 0`) → chuyển `Đang sản xuất` ngay; về 0 (xóa hết giao dịch) → trả lại `Chờ sản xuất`.
- **Khác quy tắc luồng nhập tay có chủ đích**: quy tắc mới **kể cả khi tỷ lệ đã ≥100% ngay từ lần nhập đầu tiên** vẫn chuyển thẳng `Đang sản xuất` — không chờ xác nhận tay như luồng nhập tay (`Lưu: lưu phiếu và giữ ngăn ở luồng nhập tiếp, kể cả khi ngăn đã đạt 100% - 110%` ở trên chỉ áp dụng cho `product/page.tsx`). Việc đánh dấu `Đã sản xuất` vẫn là thao tác tay riêng (nút trên `storage/page.tsx`, ngưỡng ≥50%), không đổi. Đã chốt với người dùng — **không** sửa `syncNganStatusAfterLotEdit()` để đồng nhất 2 luồng, tránh đổi hành vi đã ổn định của luồng nhập tay ngoài phạm vi yêu cầu.
- **Wire vào 3 nơi ghi `lot_transactions` của module quét QR** (`src/app/dashboard/product/confirm/actions.ts`): `submit_confirm_draft_batch` (atomic trong transaction, vòng lặp `v_touched_ngans` mirror `v_touched_lots`/`sync_lot_master_snapshot` có sẵn), `deleteShiftHistoryEntry` và `editShiftHistoryEntry` (best-effort, gọi RPC sau khi thao tác chính thành công, không chặn kết quả nếu lỗi — `editShiftHistoryEntry` sync cả ngăn cũ lẫn ngăn mới nếu người dùng đổi ngăn nguồn). Không đụng `confirmKienProduction()` — hàm chết, không còn call site nào từ khi nút "GỬI DỮ LIỆU" đổi thành "LƯU TẠM" (xem mục "Quét theo lượt" phía dưới).
- **Migration `20260808_sync_ngan_production_status.sql` cần chạy thủ công trên Supabase SQL Editor** trước khi tính năng hoạt động — cho tới lúc đó, luồng quét QR vẫn hoạt động bình thường (ghi `lot_transactions` thành công) nhưng trạng thái ngăn tiếp tục không tự đồng bộ.
- **Backfill 1 lần cho dữ liệu cũ**: RPC mới chỉ kích hoạt khi có ghi mới đi qua — không hồi tố cho `lot_transactions` đã tồn tại TRƯỚC migration. Migration đã kèm sẵn 1 khối `DO $$ ... $$` backfill toàn bộ ngăn `Chờ sản xuất`/`Đang sản xuất` hiện có (idempotent, an toàn chạy lại) — **đã xác nhận thật trên 3 ngăn N1/N5.1/N2** (factory `phuochoa_kt`, đều có 50-94 dòng `lot_transactions` ghi trước migration, tỷ lệ 103-105%) bằng cách gọi trực tiếp RPC qua script tạm: cả 3 chuyển đúng `Chờ sản xuất → Đang sản xuất`.
- **Nút "Đồng bộ nhanh" trên card ngăn** (`storage/page.tsx`, `handleQuickSyncNgan`) giờ gọi thêm `sync_ngan_production_status` sau khi đồng bộ lại KL tươi/khô — cho admin công cụ tự tay bù lại trạng thái cho từng ngăn cụ thể mà không cần chạy script, thông báo kết quả có thêm phần "trạng thái X → Y" nếu có đổi.
- **Chưa test tay trên UI thật** — cần: quét QR nhập 1 kiện cho ngăn `Chờ sản xuất` (cả trường hợp <100% và trường hợp 1 lần gửi đã đẩy thẳng lên ≥100%) → xác nhận card ngăn chuyển `Đang sản xuất` ngay; sửa/xóa 1 dòng trong "Lịch sử ca" đổi/xóa hết sản lượng của 1 ngăn → xác nhận trạng thái đồng bộ đúng theo cả 2 chiều; bấm nút "Đồng bộ nhanh" trên 1 ngăn cũ còn kẹt sai trạng thái → xác nhận UI cập nhật ngay không cần tải lại trang; xác nhận luồng nhập tay (`/dashboard/product`) không đổi hành vi.

### Cập nhật 2026-08-30 — Fix ngăn kẹt "Chờ sản xuất" dù đã đầy thật (lô mồ côi + thiếu escape-hatch tay)

Phát sinh từ báo cáo thật: ngăn N10 đạt tỷ lệ lấp đầy 107% (`152.460 / 142.498,24 kg`) nhưng `trang_thai` vẫn kẹt `Chờ sản xuất`, và admin không thấy bất kỳ nút nào trên card để tự sửa. Có 2 bug độc lập chồng lên nhau:

- **Bug 1 (RPC)**: `sync_ngan_production_status()` (2026-08-08) tính `v_total_kg` chỉ từ `SUM(lot_transactions.so_kg)`, trong khi card ngăn ở `storage/page.tsx` tính `tpKg`/`tpPct` qua `loadStorageLots()` (`storage-detail.ts`), vốn CÓ thêm fallback cộng `lots.tong_kg` cho các lô "mồ côi" (có `ngan_id` đúng nhưng không có `lot_transactions` nào — xem mục "Invariant bắt buộc... lot_transactions backing" phía trên). Khi sản lượng thật của một ngăn đến từ (một phần) lô mồ côi, RPC thấy `v_total_kg` thấp hơn thực tế (có thể bằng 0) nên không bao giờ tự chuyển `Chờ sản xuất` → `Đang sản xuất`, dù UI hiển thị tỷ lệ lấp đầy > 100%. **Fix**: `CREATE OR REPLACE FUNCTION sync_ngan_production_status` (mới trong `supabase/migrations/20260830_sync_ngan_production_status_orphan_lots.sql`) cộng thêm `SUM(lots.tong_kg) WHERE lots.ngan_id = p_ngan_id AND NOT EXISTS (lot_transactions ứng với lô đó)` — cùng công thức với `loadStorageLots()`. Guard trạng thái, khóa `FOR UPDATE`, logic 2 chiều giữ nguyên không đổi.
- **Bug 2 (UI)**: nhánh `nextManualStatus` trên card ngăn (`storage/page.tsx`) trước đây không có case nào cho `n.trang_thai === "Chờ sản xuất"` — nên dù RPC có đúng hay không, admin cũng không có nút thủ công nào để tự đẩy ngăn `Chờ sản xuất` sang `Đang sản xuất` khi phát hiện ngăn đã có sản lượng thật. **Fix**: thêm `canForceInProduction` (`n.trang_thai === "Chờ sản xuất" && tpPct > 0`) vào cascade `nextManualStatus`, nút mới "Bắt đầu SX" (chỉ admin thấy, màu emerald — cùng theme với trạng thái đích "Đang sản xuất"), vẫn gọi chung `handleNganStatusToggle()` như 3 nút chuyển trạng thái tay còn lại.
- **Migration `20260830_sync_ngan_production_status_orphan_lots.sql` cần chạy thủ công trên Supabase SQL Editor** — bao gồm 1 vòng backfill `DO $$ ... $$` re-sync lại toàn bộ ngăn đang `Chờ sản xuất`/`Đang sản xuất` trên mọi nhà máy (idempotent, an toàn chạy lại nhiều lần) để các ngăn bị kẹt từ trước (vd N10) tự sửa ngay khi chạy migration, không cần đợi admin bấm nút "Bắt đầu SX" mới ở trên.
- **Chưa test tay**:
  - [ ] Chạy migration trên Supabase SQL Editor, xác nhận không lỗi.
  - [ ] Ngăn N10 (hoặc ngăn tương tự đang kẹt) tự chuyển sang "Đang sản xuất" sau backfill mà không cần thao tác gì thêm (kiểm tra lại UI sau khi refresh `/dashboard/storage`).
  - [ ] Xác nhận nút "Bắt đầu SX" xuất hiện đúng lúc `tpPct > 0` cho ngăn còn kẹt (nếu vì lý do nào đó backfill chưa xử lý hết) và biến mất sau khi bấm.
  - [ ] Xác nhận nút "Đồng bộ nhanh" (`handleQuickSyncNgan`) trên 1 ngăn KHÔNG có lô mồ côi vẫn hoạt động bình thường như trước (không regression).
  - [ ] Xác nhận RPC vẫn không đụng ngăn "Đang nhận"/"Đóng"/"Đã sản xuất" (gọi RPC tay qua Supabase SQL Editor trên 1 ngăn ở mỗi trạng thái đó, xác nhận `trang_thai` không đổi).
  - [ ] Xác nhận 3 chuyển trạng thái tay hiện có (Đóng→Chờ SX, Đang SX→Đã SX ở ≥50%, Đã SX→Đang SX từ tab Lịch sử) không có regression.

## 4. Thành phẩm (`lots`)

- `lots` là bảng master tổng hợp theo `ma_lo`.
- `lot_transactions` là lịch sử chi tiết theo từng ca / ngày / ngăn.
- Trong cùng `factory_id`, chỉ được 1 dòng `lots` cho mỗi `ma_lo`.
- `ma_lo` là định danh nghiệp vụ duy nhất trong cùng `factory_id`.
- `tong_banh = kien_a + kien_b + kien_c + kien_d`.
- `tong_kg = tong_banh * loai_banh`.
- `ma_lo = ${num}${suffix}/${year}`.

### Rule chọn ngăn cho Thành phẩm

- Picker ngăn ở `src/app/dashboard/product/page.tsx` hiển thị chung một danh sách.
- Các mã chuẩn `N1-N24` và mã nhập tay như `BN`, `10.2`, `MN` không tách khu riêng.
- Một phiếu thành phẩm có thể có nhiều `block`; mỗi `block` chọn `ngan_id` riêng, không còn mô hình cả phiếu chỉ có 1 ngăn.
- Khi lưu phiếu, phải ưu tiên `block.ngan_id`; không quay lại dùng `session.ngan_id` cho logic ghi transaction.
- Chỉ hiển thị ngăn có trạng thái `Chờ sản xuất` hoặc `Đang sản xuất`.
- Ngăn `Đã sản xuất`, `Đóng`, `Đang nhận` không được hiện trong form nhập thành phẩm.
- Chỉ hiển thị ngăn có nguyên liệu thực sự, tức có baseline nguyên liệu như `tong_kho > 0`.
- Ngăn rỗng tuyệt đối không được dùng để tạo thành phẩm.
- Ngăn chỉ xuất hiện lại trong form khi admin chuyển tay từ `Đã sản xuất` về `Đang sản xuất`.
- Không tự chuyển trạng thái ngăn sang `Đang sản xuất` chỉ vì người dùng vừa chọn ngăn trong form.

### Rule lưu thành phẩm và trạng thái ngăn

- Khi ngăn ở `Chờ sản xuất`, người dùng được chọn để nhập thành phẩm.
- Khi phiếu có nhiều block, save-time phải kiểm tra theo từng ngăn được chọn trong từng block, không chỉ theo tổng của cả phiếu.
- Save-time phải chặn cứng nếu bất kỳ ngăn nào sau lưu vượt `110%`.
- Sau khi lưu thành công, nếu có ngăn nào đạt trong khoảng `100% - 110%` thì UI phải hiện banner cho phép tick nhanh và đánh dấu các ngăn đó sang `Đã sản xuất`.
- Banner hậu lưu hoạt động theo danh sách ngăn đạt chuẩn của phiên vừa nhập, không được suy diễn lại từ header cũ của phiếu.
- `Lưu`: lưu phiếu và giữ ngăn ở luồng nhập tiếp, kể cả khi ngăn đã đạt `100% - 110%`.
- Từ banner hậu lưu hoặc thao tác admin tay, người dùng/admin mới chuyển ngăn sang `Đã sản xuất`.
- Save-time phải chặn cứng nếu:
  - ngăn không có nguyên liệu
  - thiếu `ngan_id` ở bất kỳ block nào
  - tỷ lệ sau lưu vượt `110%`
- **Cập nhật 2026-07-11**: Nút đánh dấu thủ công `Đã SX` trên thẻ ngăn ở `src/app/dashboard/storage/page.tsx` (chỉ admin thấy) không còn giới hạn trong khoảng `100% - 110%` — admin được chuyển tay sang `Đã sản xuất` khi ngăn đang `Đang sản xuất` và tỷ lệ lấp đầy đạt **từ 50% trở lên** (`tpPct >= 50`, không giới hạn trên). Ngưỡng `100% - 110%` của banner hậu lưu trong module Thành phẩm (dòng dưới) giữ nguyên không đổi — 2 cơ chế độc lập nhau.
- Nếu ngăn đang là `Đã sản xuất` và dữ liệu đồng bộ làm tỷ lệ xuống dưới `100%`, hệ thống tự chuyển về `Đang sản xuất`.
- Nếu ngăn đang là `Đã sản xuất` và tỷ lệ sau đồng bộ vẫn trong `100% - 110%`, giữ nguyên `Đã sản xuất`.
- Không tự trả về `Đang sản xuất` chỉ vì user bấm nhầm `Lưu & đánh dấu đã sản xuất` sớm nhưng tỷ lệ vẫn còn trong `100% - 110%`; case này admin xử lý tay.
- Sau khi nhập/sửa/xóa thành phẩm, việc đồng bộ trạng thái ngăn phải tuân theo logic của module Kho nguyên liệu, không dùng rule cũ mâu thuẫn.

### Invariant bắt buộc: mọi lô có `tong_banh > 0` phải có `lot_transactions` backing (2026-07-03)

- Mọi `lots` có `tong_banh > 0` phải có **ít nhất 1** bản ghi `lot_transactions` tương ứng (`lot_id`). Modal "Sửa lô" (`src/app/dashboard/product/page.tsx`) tìm transaction để sửa từ `lot.lot_transactions`; nếu rỗng, hiển thị lỗi "Lô này chưa có giao dịch để sửa." và không sửa được, dù `lots` vẫn có `tong_banh/trang_thai` hợp lệ.
- Nguồn gốc vi phạm invariant này **không phải bug trong luồng sống**: `saveLotTransaction()` (`product/actions.ts`) luôn ghi đồng thời `lots` + `lot_transactions` qua `syncLotMasterSnapshot()`. Vi phạm chỉ xảy ra khi có ai đó **ghi trực tiếp vào bảng `lots` ngoài luồng app** (CSV bulk-upload, thao tác tay trên Supabase Table Editor/SQL Editor...) mà không kèm ghi `lot_transactions`.
- **Case thật đã xảy ra và đã xử lý (2026-07-01 phát sinh, 2026-07-03 fix xong)**: CSV bulk-upload ghi đè 86 lô (`895cs/26`–`980cs/26`) trực tiếp vào `lots`, bỏ qua `lot_transactions`. 65/86 đã có `qc_results` thật, 21/86 đã thật sự nằm trong `export_orders.assignments` của 2 đơn xuất có thật — tức đây là dữ liệu lịch sử đúng, không phải lô rác, chỉ thiếu lớp `lot_transactions`. Đã fix bằng: (1) chạy nút "Đồng bộ trạng thái lô" cho 21 lô đã xuất hàng bị lệch `trang_thai`; (2) backfill INSERT-only (copy y nguyên `kien_a/b/c/d`, `tong_banh`, `tong_banh*loai_banh` từ chính `lots` hiện tại) cho 65 lô chưa xuất hàng còn lại — verify bằng diff trước/sau xác nhận 0 sai lệch số liệu.
- **KHÔNG bao giờ** sửa/xóa `id`, `ma_lo`, `kien_a-d`, `tong_banh` của lô đang được `export_orders`/`qc_results` tham chiếu qua `lot_id` để "fix" tình trạng thiếu `lot_transactions` — chỉ được bổ sung (insert) dữ liệu còn thiếu, không sửa đè dữ liệu đúng.
- **Consumer thứ 2 bị ảnh hưởng đã phát hiện (2026-07-03)**: `loadStorageLots()` trong `src/lib/storage-detail.ts` — nguồn dữ liệu cho khối "Thành phẩm đã dùng nguyên liệu" ở chi tiết ngăn lưu (`/dashboard/storage` modal xem chi tiết, trang public tra cứu `/storage`, PDF chi tiết ngăn) — cũng chỉ đọc từ `lot_transactions` join `lots`. Lô nào thiếu `lot_transactions` backing (21 lô "đã xuất hàng" cố ý không backfill ở lần fix 2026-07-03 trước, ví dụ `910cs/26`, `911cs/26` dùng ngăn N14 ngày 21/06/2026) sẽ **biến mất hoàn toàn** khỏi view này dù `lots.ngan_id` vẫn đúng — kéo theo cả `lotStats`/`tpPct` (% lấp đầy ngăn, điều kiện admin đánh dấu "Đã sản xuất") bị tính thiếu.
  - **Đã fix bằng fallback tại tầng đọc** (không đụng dữ liệu): `loadStorageLots()` giờ query thêm `lots` trực tiếp theo `factory_id + ngan_id`, chỉ lấy các lô **chưa** có mặt trong kết quả `lot_transactions` (so theo `lot_id`), rồi merge vào làm dòng tổng hợp 1-bản-ghi (dùng `lots.ngay_sx/ca/tong_banh/tong_kg` thay cho `lot_transactions.ngay_nhap/ca/so_banh/so_kg`). Vì `loadStorageDetail()` và `lotStats` đều gọi qua `loadStorageLots()`, fix này tự động lan ra mọi nơi hiển thị (modal, trang public, PDF, % lấp đầy ngăn).
  - Nếu phát hiện thêm nơi khác đọc trực tiếp `lot_transactions` mà không qua `loadStorageLots()`/`loadStorageLotsByNgans()`, phải áp dụng cùng fallback này, không tạo query rời rạc mới.

#### ⚠️ Nguồn gốc đã xác nhận của case 2026-07-01: Supabase Table Editor "Export as CSV" → sửa `id` tay → "Insert data from CSV"

- Đã xác nhận với người vận hành (2026-07-03): quy trình gây ra 86 lô mồ côi là thao tác tay trong **Supabase Dashboard → Table Editor**: chọn các dòng `lots` cần xử lý → **Export → Export as CSV** → sửa `id` trong file CSV cho khớp với `id` của các lô đã tồn tại/đã xuất hàng → **Insert → Insert data from CSV** để ghi lại vào bảng `lots`.
- Đây **không phải** một script trong `scripts/`, không phải tính năng import nào trong app — hoàn toàn là thao tác qua UI của Supabase, nằm ngoài mọi code guard của app. Vì vậy **không có code nào trong repo có thể chặn được thao tác này** — hướng chặn chỉ có thể là quy trình vận hành, không phải sửa code.
- **Quy tắc vận hành bắt buộc từ nay**: tuyệt đối không dùng Table Editor "Insert data from CSV" (hoặc bất kỳ hình thức ghi hàng loạt trực tiếp nào khác) để tạo hoặc sửa đè lên bảng `lots`. Nếu cần sửa dữ liệu lô hàng loạt ngoài luồng app:
  - Ưu tiên tuyệt đối: dùng UI của app (`/dashboard/product`) để tạo/sửa từng lô — `saveLotTransaction()` tự động ghi đồng thời `lots` + `lot_transactions`.
  - Nếu bắt buộc phải thao tác trực tiếp trên DB (migration dữ liệu lớn, sửa lỗi hàng loạt): phải viết **cả hai** — INSERT/UPDATE vào `lots` VÀ INSERT tương ứng vào `lot_transactions` trong cùng một bước, không được tách rời. Không dùng Table Editor CSV import cho việc này; dùng SQL Editor với transaction rõ ràng, có review payload trước khi chạy.
  - Nếu chỉ sửa `id` để "gộp" lô CSV vào lô đã tồn tại: đây là dấu hiệu cho thấy nên sửa `lot_id` trên bảng tham chiếu (`export_orders.assignments`, `qc_results.lot_id`) thay vì sửa `id` của `lots`, hoặc nên hỏi trước khi thao tác vì rất dễ phá vỡ invariant `lot_transactions` backing như đã xảy ra ở case này.

#### ⚠️ Trigger `trigger_update_lot_master` ghi `trang_thai` KHÔNG DẤU — landmine khi insert `lot_transactions` trực tiếp bằng SQL

- Migration `supabase/migrations/20260515_refactor_lots_master_detail.sql` tạo trigger `trigger_update_lot_master` trên bảng `lot_transactions`, chạy `AFTER INSERT OR UPDATE OR DELETE`, tự tính lại `lots.tong_banh`, `tong_kg` **và `trang_thai`** từ `SUM(lot_transactions)` của lô đó.
- Hàm `update_lot_master_totals()` set `trang_thai` bằng chuỗi **ASCII không dấu**: `'Hoan thanh'` / `'Do dang'` — khác hoàn toàn với chuẩn có dấu `"Hoàn thành"` mà toàn bộ app dùng để filter/hiển thị (`export/page.tsx`, `product/page.tsx`...). Trigger này không biết về trạng thái `"Xuất hàng"`.
- **Hệ quả nếu insert `lot_transactions` bằng SQL trực tiếp (backfill, migration, sửa lỗi tay) mà không xử lý trigger**: `trang_thai` của lô bị ghi đè thành ASCII không dấu → lô biến mất khỏi mọi filter dùng chuỗi có dấu; nếu lô đó đang là `"Xuất hàng"`, trigger sẽ hạ nhầm về `"Hoan thanh"` (không dấu), tái tạo đúng loại bug "lô kẹt sai trạng thái" mà nút "Đồng bộ trạng thái lô" được sinh ra để fix.
- **Cách an toàn đã dùng khi backfill 65 lô (2026-07-03)**: gói trong 1 transaction SQL Editor — `ALTER TABLE lot_transactions DISABLE TRIGGER trigger_update_lot_master;` → `INSERT` các dòng cần thiết → `ALTER TABLE lot_transactions ENABLE TRIGGER trigger_update_lot_master;` → `COMMIT;`. Vì trigger không chạy trong lúc insert, `lots` hoàn toàn không bị đụng tới — đúng insert-only, không rủi ro corrupt `trang_thai`. Đã verify bằng diff trước/sau: 0 sai lệch `tong_banh/tong_kg/trang_thai` trên cả 65 lô.
- Không có migration nào sau `20260515` DROP hoặc sửa trigger này cho tới **2026-07-08**, khi migration `supabase/migrations/20260708_fix_lot_status_trigger.sql` được tạo để sửa dứt điểm: đổi 2 literal trong `update_lot_master_totals()` sang chuẩn có dấu (`'Hoàn thành'`/`'Dở dang'`), đồng thời thêm điều kiện **không ghi đè `trang_thai`** khi lô hiện tại đã là `'Xuất hàng'` (trước đây trigger có thể hạ cấp nhầm lô đã xuất hàng nếu 1 giao dịch cũ của lô đó bị sửa/xóa sau này). Migration này **cần chạy tay** trong Supabase SQL Editor (đúng quy ước dự án) — kèm 2 câu `UPDATE` chuẩn hóa 1 lần các dòng `lots.trang_thai` đang sai hiện có.
- **Xác nhận bằng dữ liệu thật (2026-07-08)**: tại thời điểm phát hiện, có **278/1035 lô (27%)** của nhà máy `phuochoa_kt` mang giá trị ASCII không dấu (`Hoan thanh`: 277, `Do dang`: 1) — gây tách sai slice trên biểu đồ "Trạng thái lô" ở Dashboard chính (`src/app/dashboard/page.tsx`, khắc phục bằng gọi `normalizeLotStatus()` trước khi group, đồng thời phân trang lại query `lots` không giới hạn tại đây vì cùng lỗi 1000-dòng nêu ở mục dưới). Cũng phát hiện 2 nơi khác filter DB trực tiếp bằng chuỗi có dấu (`src/app/dashboard/warehouse/page.tsx`, `src/app/dashboard/_components/module-tasks.ts`, và nút "Đồng bộ trạng thái lô" trong `product/page.tsx`) có nguy cơ âm thầm bỏ sót lô mang giá trị ASCII còn sót — đã thêm `"Hoan thanh"` vào các `.in("trang_thai", [...])` này làm lưới an toàn tạm thời trong lúc chờ migration/chuẩn hóa dữ liệu.

### Cập nhật 2026-07-08 — Mất dữ liệu ngày do PostgREST cắt 1000 dòng + sai lệch ngăn khi lô trải nhiều ngăn/ngày

- **Bug đã fix**: `loadData()` trong `src/app/dashboard/product/page.tsx` query toàn bộ `lots` của nhà máy **không phân trang** (`.range()`) — khi nhà máy vượt 1000 lô (PostgREST mặc định cắt ở mốc này), các lô có `ngay_sx` **cũ nhất** bị cắt mất hoàn toàn khỏi danh sách thành phẩm chính một cách im lặng, dù vẫn hiện đúng trong chi tiết ngăn (vì `loadStorageLots()` filter theo `ngan_id` cụ thể nên luôn dưới 1000 dòng). Đã fix bằng vòng lặp phân trang `fetchAllLots()` theo đúng pattern `.claude/rules/04-code-patterns.md`. Cùng lỗi này cũng tồn tại ở query `allLots` trong `src/app/dashboard/page.tsx` (Dashboard) — đã fix tương tự.
- **Bug đã fix — `dorDangCountByNganId`** (`product/page.tsx`): trước đây đếm số lô "Dở dang" theo `lots.ngan_id` (giá trị đơn, luôn bị `syncLotMasterSnapshot()` ghi đè thành ngăn của **giao dịch mới nhất**) — nếu 1 lô dở dang trải qua 2 ngăn khác ngày (vd kiện A/B ở ngăn X ngày 1, kiện C/D ở ngăn Y ngày 2), cảnh báo "ngăn đang có lô dở dang" chỉ hiện đúng cho ngăn Y, bỏ sót ngăn X. Đã sửa để tính theo **tất cả** `lot_transactions.ngan_id` thật sự có giao dịch của lô đó, không chỉ ngăn đơn trên `lots`.
- **Lưu ý quan trọng liên quan tới lô "mồ côi"**: hiện tượng "1 lô dở dang chia 2 ngày lại tự gộp thành 1 dòng khi chuyển Xuất hàng, mất sản lượng ca sản xuất" mà người dùng từng báo cáo — trường hợp cụ thể đã điều tra (`895cs/26`) hóa ra chính là 1 trong 21 lô "mồ côi" thiếu `lot_transactions` (mục trên), KHÔNG phải do lỗi `dorDangCountByNganId`. Một lô có `lot_transactions` đầy đủ (tạo đúng qua UI) sẽ hiển thị đúng từng ngày/từng ngăn riêng biệt trong danh sách — không bao giờ tự gộp. Module Xuất hàng (`export/page.tsx`) đã xác nhận **không đụng tới `lot_transactions`** ở bất kỳ đâu (chỉ đọc/ghi `export_orders.assignments` và `UPDATE lots.trang_thai` khi reconcile) nên **không thể** tạo thêm lô mồ côi mới trong tương lai — nguồn gốc duy nhất của lô mồ côi vẫn là thao tác tay ngoài luồng app đã ghi ở mục trên.
- **21 lô mồ côi còn lại (đã "Xuất hàng", cố ý chưa backfill ở lần fix 2026-07-03)**: đã có migration `supabase/migrations/20260708_backfill_orphan_lot_transactions.sql` — khác cách tiếp cận với 65 lô trước (không liệt kê cứng từng lô), dùng 1 câu `INSERT ... SELECT` động với điều kiện **chính là định nghĩa vi phạm invariant** (`tong_banh > 0 AND NOT EXISTS lot_transactions`), nên an toàn chạy lại nhiều lần và tự áp dụng cho bất kỳ lô mồ côi nào phát sinh sau này từ cùng nguyên nhân. Vẫn tắt/bật trigger trong lúc insert như kỹ thuật cũ. Đây là backfill **xấp xỉ** — chỉ khôi phục đúng tổng số liệu, không khôi phục được lịch sử ngày/ca/ngăn chi tiết thật đã mất do CSV ghi đè.

### Rule sửa transaction thành phẩm

- Modal sửa ở `src/app/dashboard/product/page.tsx` là modal sửa theo transaction cụ thể, không phải header chung của cả phiếu.
- Trong modal sửa phải hiện rõ `ngan_id` của transaction đang sửa và cho đổi trực tiếp tại đó.
- Danh sách ngăn trong modal sửa vẫn theo rule chọn ngăn của Thành phẩm, nhưng được phép giữ lại ngăn hiện tại của transaction để tránh mất dấu dữ liệu cũ khi ngăn đó không còn nằm trong trạng thái chọn bình thường.
- `pallet` là dữ liệu nhiều giá trị; UI sửa phải dùng kiểu chọn nhiều giá trị rõ ràng, không dùng input text thô.
- `ca`, `bọc`, `pallet`, `thảm` nên là nhóm chọn nhanh dễ bấm, dễ đọc để người dùng không nhầm giữa header phiếu và dòng nhập.
- Modal sửa nên hiển thị thêm thông tin tỷ lệ dự kiến của ngăn sau lưu để cảnh báo sớm trước khi bấm lưu.

## 4.4b. Khóa ca sản xuất (2026-08-28)

### Bối cảnh

`lot_transactions` không có snapshot/khóa nào — "Ngày sản xuất" trên form quét QR
(`/dashboard/product/confirm`) hoàn toàn tự do, không validate so với ngày hệ thống. Nếu công
nhân chọn nhầm ngày, dữ liệu ghi thẳng vào ngày sai mà không ai cản, kể cả sau khi bấm "Kết thúc
ca" (hành động đó chỉ sinh PDF, không khóa gì). Tính năng này thêm 1 lớp khóa theo
`(factory_id, ngay_sx, ca)` — sau khi khóa, không ai (trừ admin) ghi/sửa/xóa được
`lot_transactions` của đúng ca đó nữa, dù ghi qua kênh nào (quét QR hay nhập tay module Thành
phẩm chính). **Không** giải quyết triệt để việc nhập sai ngày TRƯỚC khi khóa — đây là rủi ro còn
tồn tại, chỉ chặn được các thao tác SAU thời điểm duyệt.

### Schema

- `product_shift_locks` — `factory_id, ngay_sx DATE, ca TEXT, is_active BOOLEAN, locked_by,
  locked_at, unlocked_by, unlocked_at, unlock_reason`. Lưu lịch sử đầy đủ (khóa → mở khóa → khóa
  lại tạo dòng mới, không ghi đè) — partial unique index `WHERE is_active` đảm bảo chỉ 1 khóa
  active tại 1 thời điểm cho mỗi `(factory_id, ngay_sx, ca)`.
- RLS chỉ có SELECT cho `authenticated` — không có INSERT/UPDATE/DELETE nào cho client, mọi ghi
  đi qua 2 RPC `product_lock_shift`/`product_unlock_shift`.
- Permission `product.approve_shift` — cấp mặc định `admin` + `manager` (không cấp `user`).
- `product_lock_shift(p_factory_id, p_ngay_sx, p_ca)` — `SECURITY DEFINER`, gọi TRỰC TIẾP từ
  client (không qua server action) để dùng `auth.uid()` thật, tránh giả mạo actor. Check
  `current_profile_has_permission('product.approve_shift')`.
- `product_unlock_shift(p_factory_id, p_ngay_sx, p_ca, p_reason)` — cũng gọi trực tiếp từ
  client, chỉ `profiles.role = 'admin'`, bắt buộc `p_reason` non-empty, giữ lại dòng lịch sử cũ
  (`is_active=false` + `unlock_reason`), không xóa.
- Cả 2 RPC dùng `pg_advisory_xact_lock` theo hash `(factory_id, ngay_sx, ca)` để tránh race khi
  bấm khóa/mở khóa đồng thời.

### 6 điểm guard (tất cả đường ghi `lot_transactions` đã xác nhận qua code)

| # | Hàm/RPC | Cơ chế | Cách chèn |
|---|---|---|---|
| 1 | `saveLotTransaction()` — `product/actions.ts` | JS `"use server"`, service role | `assertShiftNotLocked()` đầu hàm, nhận `actorUserId` |
| 2 | `delete_lot_transaction` RPC | `SECURITY DEFINER` | Guard trong SQL, nhận thêm `p_actor_id` |
| 3 | `submit_confirm_draft_batch` RPC | `SECURITY DEFINER`, atomic | Guard trong vòng lặp draft, dùng `p_user_id` sẵn có |
| 4 | `editShiftHistoryEntry()` — `confirm/actions.ts` | JS `"use server"` | 2 lần `assertShiftNotLocked()` (ca nguồn + ca đích nếu đổi ca) |
| 5 | `deleteShiftHistoryEntry()` — `confirm/actions.ts` | Gọi lại #2 | Thread `actorUserId` xuống |
| 6 | `handleDateHeaderSave()` — `product/page.tsx` | **Ghi thẳng bằng browser client, chịu RLS thật** | Pre-check UX phía client + mở rộng RLS `lot_transactions_update`/`lots_update` |

Helper dùng chung `assertShiftNotLocked()` trong `src/app/dashboard/product/shift-lock.ts`
(`"use server"`) — vì #1/#3/#4/#5 chạy bằng service role (không có `auth.uid()`), phải thread
`actorUserId` như tham số rồi tra `profiles.role` để xác định admin. Không tin thẳng 1 boolean
từ client.

### UI

- Hành động Duyệt/Mở khóa đặt **duy nhất** ở `/dashboard/product` (module Thành phẩm chính) —
  header mỗi nhóm Ngày có 1 icon đại diện tổng trạng thái khóa của cả ngày (`ShieldCheck` màu
  emerald nếu chưa khóa gì và có quyền; `Lock` đỏ nếu khóa hết, hổ phách nếu khóa một phần; ẩn
  hẳn nếu chưa khóa gì và không có quyền). Click mở `ShiftLockModal` — liệt kê từng `ca` trong
  ngày, cho khóa/mở khóa riêng từng ca (mở khóa bắt buộc nhập lý do).
- Cụm icon header Ngày (Xem phiếu PDF/Duyệt-khóa/Thêm/Sửa/Xóa) dùng style icon-only
  (`rounded-lg p-1.5 text-{color}-600 hover:bg-{color}-50`, không nền màu, không chữ, chỉ
  `title` tooltip) — đồng bộ với style đã dùng ở Điều xe/Sản lượng. Chế độ xóa hàng loạt
  (`deleteMode === date`) vẫn giữ dạng có chữ (cần hiện số lượng đã chọn động).
- Nút "Sửa" cấp ngày disable khi ngày đó có bất kỳ ca nào đã khóa và người xem không phải admin.
- Mỗi bảng con theo `ca` có badge "🔒 Đã khóa" cạnh nhãn "Ca {ca}" nếu ca đó đang khóa; checkbox
  chọn xóa hàng loạt bị disable cho ca đã khóa (trừ admin).
- Hub quét QR (`/dashboard/product/confirm`) **chỉ hiển thị badge thông tin** (đỏ, "Ca này đã
  được duyệt & khóa bởi {tên} · {giờ}. Liên hệ quản trị viên...") — KHÔNG có nút hành động ở đây,
  tránh 2 nơi cùng có logic khóa/mở khóa dễ lệch nhau. Nút Sửa/Xóa trong "Lịch sử ca" tự ẩn theo
  `canEdit`/`canDelete` đã tính lại ở server (`loadShiftHistory()`).

### Chia sẻ phiếu báo thành phẩm dạng ảnh (2026-08-28, không phụ thuộc khóa ca)

`ShiftReportPreviewBar` (`confirm/shift-report-preview-bar.tsx`) — nút "Chia sẻ phiếu" giờ gọi
`shareShiftReportImage()` (`shift-report-pdf.ts`): rasterize toàn bộ trang PDF qua `pdfjs-dist`
(worker local, không CDN — theo đúng convention repo) rồi **ghép dọc thành 1 ảnh PNG dài duy
nhất** trước khi chia sẻ qua Web Share API (fallback tải PNG nếu không hỗ trợ). Nút "Tải phiếu
PDF" **không đổi**, vẫn tải PDF gốc qua `downloadShiftReportPdfDoc()`. Hàm `shareShiftReportPdfDoc`
cũ (chia sẻ thẳng PDF) đã bị xóa vì không còn call site nào.

## 4.4c. `product-draft/page.tsx` — ĐÃ XÓA (2026-09-28)

Route `/dashboard/product-draft` là bản sao cũ của trang Thành phẩm: không có permission guard,
đóng băng từ 02/07/2026 (thiếu mọi fix toàn vẹn dữ liệu sau đó), lỗi encoding, không có link nào
trỏ tới. Người dùng đã **quyết định XÓA ngày 2026-09-28** — đã xóa thư mục
`src/app/dashboard/product-draft/` và dòng `revalidatePath("/dashboard/product-draft")` trong
`revalidateLotScreens()` (`product/actions.ts`); `grep "product-draft"` trong `src/` = 0 kết quả.
**Không hỏi lại, không khôi phục.** Nếu thấy route này xuất hiện lại thì đó là file lạ, cần hỏi nguồn gốc.

## 4.5. Sang kiện / Thay bọc — "tròn kiện" (viết lại GĐ6, 2026-09-28)

Quy tắc nghiệp vụ (người dùng chốt): khi SẢN XUẤT 1 lô không được lẫn 2 loại bọc; SAU sản xuất được
thay bọc / sang pallet nhưng **phải đổi NGUYÊN KIỆN**. Hệ quả: 1 lô có thể có kiện khác bọc/pallet,
**không còn tách lô tồn dư `…r`** (bản cũ 20260619 sinh lô `…r` không có giao dịch = lô mồ côi).

- Migration `20260930b_sang_kien_thay_boc_tron_kien.sql` (**chạy tay**): DROP bản 4 tham số, tạo
  `perform_sang_kien_thay_boc(p_factory_id, p_actor_id, p_loai, p_lots, p_new_boc, p_new_pallet,
  p_history_payload)`, **chỉ service_role**. `p_lots = [{lot_id, kiens:["a","c"]}]`.
- Gọi qua server action `performSangKienThayBoc` (`product/actions.ts`) — tự xác thực token, quyền
  `product.edit` (nút mở cũng gate quyền này; trước đây ai xem được Thành phẩm cũng mở được).
- Điều kiện 1 kiện đổi được: lô "Hoàn thành", kiện có bành, **tổng gán đơn xuất của kiện = 0** (khớp
  `lot_id` hoặc `ma_lo`). Kiện thuộc ca đã khóa → chặn, trừ admin.
- RPC sửa `lot_transactions` (bọc hoặc pallet của kiện được chọn). Dòng giao dịch chứa cả kiện đổi
  lẫn không đổi → tách dòng (dòng mới giữ ngày/ca/ngăn/người nhập/`created_at`; kg chia theo tỷ lệ
  bành). Rồi `sync_lot_master_snapshot`. Đổi bọc đủ mọi kiện → lan `lot_prediction_lots.boc` + nháp.
- UI: mỗi kiện là 1 nút bật/tắt (không nhập số bành); kiện đã xuất hiện "Đã xuất N" và bị khóa. Số
  liệu kiện tải qua `loadSkKienAvailability` (service role, không phụ thuộc RLS `export_orders`).
- `lots.boc`/`pallet` chỉ là snapshot giao dịch cuối → báo cáo phải lấy bọc/pallet **theo giao dịch
  / theo kiện**: F11 in "Bọc X A, B / Bọc Y C, D", F12 xuất kho tính bọc theo từng kiện.
- `sk_history` giữ nguyên cấu trúc; bản ghi mới có `split=false`, `residual_*=null`.

### GĐ6b (2026-09-29) — lọc theo kiện, nguồn bắt buộc, chặn đổi trùng
- Modal: ô "Tìm lô nhanh" (theo `ma_lo`) kết hợp các lọc. Mở modal nạp 1 lần `loadSkKienAvailability`
  cho mọi lô Hoàn thành — mỗi kiện `{produced, assigned, boc, pallet}` (bọc/pallet = giao dịch cuối chứa
  kiện). Lọc bọc/pallet **theo kiện**: lô hiện nếu có kiện `produced > assigned` mang đúng bọc / chứa pallet.
- **Bắt buộc chọn nguồn**: tab Thay bọc cần "Bọc hiện tại", tab Sang kiện cần "Pallet hiện tại"; chưa chọn thì
  danh sách lô khóa. Đổi tab/nguồn → xóa lô đang chờ. Thẻ lô chỉ hiện kiện mang đúng nguồn.
- "Bọc mới" = giao `getBocsForLoaiCSR(dc, csr)` của các lô đang chờ, trừ bọc nguồn. Server action kiểm bọc
  mới hợp lệ theo CSR; RPC chặn kiện đã mang đúng bọc mới / đúng tập pallet mới.
- Migration `20261004_sang_kien_guard_kien_changes.sql`: `sk_history.kien_changes` (bọc/pallet TRƯỚC khi
  đổi đọc từ giao dịch, theo kiện) + `sk_history.ngay` theo giờ nhà máy. `sk_history.from_boc` cũ lấy theo
  `lots.boc` nên **không tin được theo kiện** (đã có bản ghi "nhãn→nhãn" thực tế trơn→nhãn).
- Sửa bọc bằng "Sửa giao dịch" (admin) KHÔNG ghi `sk_history` — là sửa sai, không phải thay bọc.

### Lô tồn dư `…r` cũ
- Kiểm DB 2026-09-28: 0 lô `…r`. Nếu phát sinh (dữ liệu cũ) → `scripts/reconcile-f12-stock.mjs` mục [1].

## 4.6. Dự đoán số lô trước sản xuất + in nhãn QR theo kiện (2026-07-09)

### Mục tiêu

Cho phép dự đoán trước dãy số lô sẽ phát sinh khi sản xuất một ngăn cụ thể, in nhãn QR (theo từng **kiện**, không phải theo lô) để đưa xuống ca — công nhân dán nhãn lên pallet ngay khi sản xuất tới lô đó, thay vì văn phòng gõ lại toàn bộ sau khi nhận giấy ghi tay.

### Bảng mới (migration `20260709_lot_predictions.sql`)

- `lot_prediction_batches` — 1 dòng / 1 ngăn / lần "chọn ngăn → tạo dự đoán" (khi chọn nhiều ngăn cùng lúc, mỗi ngăn vẫn tạo 1 batch riêng — xem mục "Chọn nhiều ngăn" bên dưới, không đổi schema bảng này).
- `lot_prediction_lots` — 1 dòng / lô dự kiến, có 4 cột `kien_a_ngan_id..kien_d_ngan_id` (ngăn nguồn dự kiến của từng kiện), `unassignable_kien TEXT[]` (kiện đã có thật ở lô thật — đủ hoặc dở dang một phần — KHÔNG được gán ngăn mới qua dự đoán, dù cột `kien_X_ngan_id` tương ứng vẫn NULL), `carry_over_status` (`none|pending|continued|abandoned`), `trang_thai` (`Dự kiến|Đã dùng|Hủy`), `real_lot_id` (liên kết mềm khi đã có lô thật khớp `ma_lo`). `UNIQUE (factory_id, ma_lo)` — không được khóa cứng `ma_lo` như bảng `lots`, chỉ là gợi ý đã lưu lại để tra cứu/tự điền, không tạo bản ghi `lots` thật.
- RLS: SELECT mở public (`USING (true)`, mirror precedent "Allow all" của `ngans`/`lots`) để trang tra cứu QR công khai `/product-label` đọc được không cần đăng nhập; INSERT/UPDATE vẫn giới hạn theo `factory_id` của user đăng nhập.
- RPC atomic `create_lot_prediction_batch(...)` — xử lý **1 ngăn/lần gọi**, thực thi thuật toán phân bổ trong 1 transaction (`FOR UPDATE` lock ngăn + lô carry-over cùng series). Nhận thêm `p_reserved_kg`, `p_real_lot_ma_lo`, `p_real_lot_num`, `p_real_unassignable_kien` để tự "bridge" 1 lô thật Dở dang chưa từng qua dự đoán (xem mục "Kiện dở dang một phần"). Xem chi tiết thuật toán trong chính file migration (đã comment đầy đủ).

### Ràng buộc nghiệp vụ

- 1 lô có 4 kiện (a,b,c,d), **được phép sản xuất từ 2 ngăn khác nhau** theo kiện (vd A,B từ ngăn 1, C,D từ ngăn 2), nhưng **1 kiện đơn lẻ tuyệt đối không được lấy nguyên liệu từ 2 ngăn**.
  - **Lưu ý quan trọng (đã xác minh qua code thật, 2026-07-09)**: hệ thống thật (`product/page.tsx`, `product/actions.ts` `syncLotMasterSnapshot`) **hiện KHÔNG hề chặn cứng** điều này — `locked_X = prev_X >= max_per_kien` chỉ khóa kiện đã ĐỦ bánh, và tổng `kien_a/b/c/d` được tính bằng SUM tất cả `lot_transactions` cùng `lot_id` mà **không lọc theo `ngan_id`**. Rule "1 kiện 1 ngăn" hiện chỉ là quy ước vận hành, không phải ràng buộc code ở hệ thống thật — tính năng dự đoán tôn trọng đúng tinh thần rule này (xem mục "Kiện dở dang một phần"), nhưng không (và không thể) ngăn người dùng nhập liệu thật trái quy ước đó ngoài luồng dự đoán.
- Số lô đề xuất tự tính vừa khít 100–110% sức chứa còn lại của ngăn (dùng đúng công thức `getLoaiBanhConfig`/`lo_tron`/`kien_weight_kg` mirror từ `product/page.tsx`, xem `src/lib/product-lot-config.ts`), người dùng có thể giảm số lô muốn in (không được tăng vượt đề xuất).
- **Carry-over từ dự đoán trước KHÔNG được tự động ép buộc**: khi phát hiện 1 lô dở dang (`carry_over_status='pending'`) đang chờ nối từ ngăn trước cùng series (phát sinh từ chính thuật toán dự đoán, không phải lô thật), hệ thống bắt buộc hỏi người dùng rõ ràng "Tiếp tục lô dở dang" hay "Bỏ qua, bắt đầu lô mới" — không tự chọn thay (ví dụ thực tế: ngăn đang sản xuất phát hiện chất lượng kém phải ngưng giữa chừng, chuyển ngăn khác và muốn bắt đầu lô mới, không muốn nối tiếp phần kiện còn thiếu của lô cũ).
- QR trên nhãn dùng khóa nghiệp vụ thật `(factory_id, ma_lo, kiện)` — **không** dùng `lot_prediction_lots.id` — để hoạt động cho MỌI lô kể cả lô nhập tay trực tiếp không qua dự đoán, và để module Xuất hàng/EUDR sau này có thể tự tái sinh đúng QR này in trên báo cáo (xem `src/lib/product-label.ts`).
- "Sửa" 1 lô dự kiến (đổi ngăn nguồn từng kiện, đổi CSR/bọc/bành) chỉ chặn khi ngăn đích sau khi nhận thêm kiện vượt quá 110% — không có ràng buộc tối thiểu 100% (100% chỉ là ngưỡng "sẵn sàng đánh dấu Đã sản xuất", không phải điều kiện chặn sửa). User thường chỉ sửa được lô chưa `Đã dùng`; admin sửa được mọi trạng thái.

### Kiện dở dang một phần (2026-07-09)

Khi 1 lô thật đang "Dở dang" có kiện đã có sản lượng thật nhưng **chưa đủ** số bánh chuẩn (vd kiện C = 12/36 bánh) và **CHƯA từng qua dự đoán** (chưa có row `lot_prediction_lots` khớp `ma_lo`), thuật toán dự đoán tự động ("bridge", không hỏi người dùng — khác hẳn carry-over từ dự đoán trước):

- Xác định trạng thái từng kiện qua `findRealContinuationForSeries()` (`predict/actions.ts`) — quét `lot_transactions` của lô đó, với mỗi kiện: `empty` (chưa có bánh nào), `partial` (có nhưng chưa đủ `max_per_kien`), `full` (đã đủ).
- Kiện `full` và `partial` → đưa vào `unassignable_kien` của row bridge — KHÔNG được dự đoán/gán ngăn mới (dù cột `kien_X_ngan_id` vẫn NULL). Chỉ kiện `empty` (vd kiện D) mới được gán cho ngăn đang xử lý.
- Với mỗi kiện `partial`, phần bánh còn thiếu (`max_per_kien - real_count`) được coi là **"đã có chủ"** — quy về đúng ngăn đã sản xuất phần bánh thật đó (`origin_ngan_id` lấy từ `lot_transactions.ngan_id` của lần đóng góp gần nhất > 0 cho kiện đó). Phần KL này được TRỪ vào capacity khả dụng của đúng ngăn đó (`p_reserved_kg`) để tính đúng tỷ lệ ngăn, **dù không in nhãn/dự đoán cho phần đó**.
- Ví dụ thực tế: ngăn 8 đang sản xuất CSR10/bành 35, lô `1014cs` đã có kiện A,B đủ (thật) + kiện C thật = 12/36 bành; khi dự đoán tiếp cho ngăn 8 (hoặc ngăn khác), hệ thống tự bỏ qua C (không dự đoán), bắt đầu dự đoán từ kiện D, đồng thời trừ phần 24 bánh còn thiếu của kiện C vào capacity của **đúng ngăn 8** (ngăn đã sản xuất 12 bánh đầu của kiện C).

### Chọn nhiều ngăn cùng lúc (2026-07-09)

- Bước 1 của `predict/page.tsx` dùng `FilterMultiSelect` (đã dùng ở nhiều module khác) — cho phép chọn **nhiều ngăn cùng lúc** trong 1 lần tạo dự đoán, thay vì chỉ 1 ngăn/lần như bản đầu.
- Thứ tự tiêu thụ: **ngăn "Đang sản xuất" trước, sau đó theo đúng thứ tự người dùng bấm chọn** (không cho kéo sắp xếp lại) — tính bằng `Array.prototype.sort` ổn định trên mảng `selected` của `FilterMultiSelect` (mảng này tự nhiên giữ đúng thứ tự click vì `onChange` luôn append vào cuối).
- **Không đổi schema đa ngăn** — mỗi ngăn trong danh sách vẫn tạo **1 batch riêng** (`lot_prediction_batches` giữ nguyên 1 cột `ngan_id`). "Đa ngăn" chỉ là điều phối ở tầng client: `createLotPredictionBatchMulti()` (`predict/actions.ts`) gọi lại RPC atomic 1-ngăn hiện có, tuần tự từng ngăn theo đúng thứ tự đã sắp — carry-over phát sinh giữa các ngăn TRONG CÙNG thao tác này tự động "continue" (không hỏi lại người dùng); chỉ ngăn ĐẦU TIÊN mới có thể gặp carry-over từ 1 phiên trước và cần hỏi (`needsCarryDecision`).
- Không trộn ngăn khác `day_chuyen` (Mủ tạp/Mủ nước) trong cùng 1 lần chọn — `mixedDayChuyen` chặn tạo dự đoán nếu phát hiện.

### Lọc ngăn "hết dung lượng dự đoán" (2026-07-09)

- `loadPredictAvailableNgans()` ngoài lọc `trang_thai IN ('Chờ sản xuất','Đang sản xuất')`, giờ loại thêm ngăn đã hết dung lượng — real kg + predicted kg đã chạm ~110% `tong_kho` (không còn chỗ trống dù chỉ 1 kiện).
- Tính thuần theo kg, **không phụ thuộc CSR/bành cụ thể** (vì bước chọn ngăn diễn ra TRƯỚC khi chọn CSR/bành ở bước 2) — dùng chung `getExistingRealKg`/`getExistingPredictedKg` đã có.

### Quyền Hủy dự đoán — chỉ admin (2026-07-09)

- Nút "Hủy" trong tab Lịch sử chỉ hiển thị khi `user.role === 'admin'` (trước đây là `product.predict_manage`, mọi user có quyền quản lý đều hủy được).
- `cancelPredictionLot()` nhận thêm tham số `isAdmin`, kiểm tra chặn cứng ở tầng server action (không chỉ ẩn nút UI).
- Nút "Sửa" vẫn theo `product.predict_manage` như cũ (không đổi).

### Nhãn in lớn (redesign 2026-09-26, 6 nhãn/trang + icon + thanh lấp đầy)

A4 portrait, **cố định 6 nhãn/trang** (lưới 2×3, các nhãn sát nhau, khe 2mm để cắt kéo, lề trang 6mm — `computeSixPerPageLayout` trong `src/lib/product-label-pdf.ts`). Mỗi nhãn gồm 4 khối, không còn footer:

1. Logo (`public/logo-phk-moi.png`, giữ tỷ lệ gốc) + 3 dòng chữ thường: tên công ty 2 dòng + "NHÀ MÁY CHẾ BIẾN" (`ProductLabelPdfOptions.companyLine1/2/3`).
2. Trái: QR (trỏ `/product-label?f=...&lo=...&kien=...`) + mã ngăn 1 dòng (tự co chữ) + **thanh tỷ lệ lấp đầy** (`drawFillProgressBar`: phần đầy tô chuyển dần trắng→đen bằng 48 dải rect, chỉ hiện số `X%`, >~85% thì số đặt trong phần đầy màu trắng, >100% vẫn hiện số thật). Phải: CSR / **SỐ LÔ (to nhất, giả đậm)** / "Kiện {X}", tự co chữ cho vừa cột.
3. Một hàng: [icon quả cân KG] "Bành {x} kg" · [icon lá tái chế] "Bọc ...".
4. Ghi tay, **không nhãn chữ**: [icon lịch] = Ngày SX · [icon nhà máy] = Ca SX · [icon công nhân] = Trực ca, mỗi ô 1 đường kẻ đứt xám. Đã bỏ "Giờ SX" và footer "Nhà máy chế biến PHK".

Icon: SVG vẽ tay trong `src/lib/product-label-icons.ts`, chuyển PNG qua canvas (`loadIconPng`, có cache, lỗi → bỏ icon, không chặn in).

⚠️ Font PDF (`ensurePdfFont`) chỉ có NotoSans **Regular** — style "bold" trỏ cùng file nên `setFont(...,"bold")` KHÔNG đậm. Số lô giả đậm bằng `renderingMode: "fillThenStroke"` + `setLineWidth(size*0.016)`; nét dày hơn (~0.03) làm chữ số dính nhau.

PDF đã lưu Storage trước 2026-09-26 (`pdf_large_url`) vẫn là layout cũ 4 nhãn/trang — không hồi tố. Nhãn QR nhỏ (16/trang) không đổi.

In đen trắng hoàn toàn (logo màu vẫn nhúng nguyên bản — máy in đen trắng tự rasterize thành grayscale khi in, không cần xử lý trước). Mỗi kiện in đúng 2 bản giống nhau. Thuật ngữ hiển thị dùng **"Bành"** (dấu huyền), không phải "Bánh" — xem mục "Đính chính thuật ngữ" trong lịch sử plan, chỉ áp dụng phạm vi tính năng này, không đụng module Xuất hàng (rule 08 khóa cứng "bánh").

### File liên quan

- `src/lib/product-lot-config.ts` — mirror `getLoaiBanhConfig`/`buildMaLo`/`getLoaiCSRByDayChuyen`/`getBocsForLoaiCSR` từ `product/page.tsx` (các hàm gốc không export vì `page.tsx` là module-private — nếu sửa công thức ở `product/page.tsx`, phải cập nhật đồng bộ ở đây).
- `src/lib/product-label.ts`, `src/lib/product-label-pdf.ts` — URL/QR + resolve logic + PDF nhãn (logo, mã ngăn, Ca SX, footer).
- `src/app/product-label/page.tsx` + `src/app/dashboard/product/_components/product-label-client.tsx` — trang tra cứu công khai (mirror `/storage`).
- `src/app/dashboard/product/predict/page.tsx` + `actions.ts` — UI multi-select ngăn → xác nhận CSR/bọc/bành/số lô → xem trước & in + tab lịch sử (sửa/hủy admin-only/in lại/xóa đợt admin-only). `actions.ts` có thêm `findRealContinuationForSeries`, `createLotPredictionBatchMulti`, `getReservedKgForPartialKien`, `deletePredictionBatch`, `loadNganLabelInfoWithFill`.
- `src/lib/pdf-qr-shared.ts` — tách từ `storage-pdf.ts` (`ensurePdfFont`, `addQrImage`, `safeName`, `PDF_FONT_NAME`) để dùng chung giữa nhãn ngăn và nhãn kiện thành phẩm.
- Permission mới: `product.predict_view`, `product.predict_manage` (đã thêm vào `DEFAULT_PERMISSION_CODES` + `ROLE_DEFAULTS.manager` trong `src/lib/auth.ts`; `user` role không có quyền này).


### Lịch sử redesign 4.6 (nhãn in, luồng quét QR, phiếu báo thành phẩm) — đã chuyển ra file riêng

Toàn bộ nhật ký chi tiết các phiên redesign nhãn in QR, luồng "trạm quét" xác nhận sản xuất
(`/dashboard/product/confirm`), luồng "Lưu tạm nhiều kiện rồi Gửi 1 lần", fix race condition
`sync_lot_master_snapshot`, và phiếu báo thành phẩm (gộp theo ngày, sắp Ca 1/Ca 2 theo giờ thật...)
đã chuyển sang `.claude/history/06-module-production-history-4.6.md` (không tự nạp context). Toàn
bộ đó đã **code xong và qua ≥1 vòng test tay** tính đến 2026-07-22, trừ các mục còn treo dưới đây.

### Việc còn treo / cần xác minh lại (chưa xác nhận đã xong)

1. **Phiếu báo thành phẩm — sắp "Ca 1"/"Ca 2" theo giờ sản xuất thật**: logic
   (`earliestCreatedAtByCa` trong `confirm/actions.ts`) đã code đúng, nhưng lần test tay
   2026-07-22 vẫn thấy bug cũ tái hiện trên **bản deploy production** — nghi ngờ do fix chưa
   từng được commit/push/deploy thật (working tree có thay đổi chưa commit tại thời điểm đó).
   **Cần xác minh lại**: đối chiếu code hiện tại đã lên production chưa, nếu chưa thì
   commit+push+deploy rồi test lại đúng kịch bản (2 ca, ca sau có giao dịch sớm hơn ca trước).
2. **Mobile responsive cho 5 màn hình cụ thể** (ký phòng ban, xuất hàng, EUDR, báo cáo chất
   lượng, action Thành phẩm ở module quét QR) — trạng thái không rõ ràng trong nhật ký đã
   archive; có thể đã được xử lý trong đợt tổng rà responsive riêng (xem memory
   `project_mobile_responsive.md`), nhưng chưa xác nhận trực tiếp cho đúng 5 màn hình này. Nếu
   người dùng báo còn vỡ layout ở 1 trong 5 màn hình trên, đọc lại
   `.claude/history/06-module-production-history-4.6.md` mục "Kế hoạch phiên sau (2026-07-21)"
   để có đầy đủ yêu cầu gốc trước khi sửa.

## 4.7. Báo cáo lô sản xuất (F11) + bắt buộc & xác nhận ở Dự đoán số lô (2026-09-26)

- **Báo cáo lô sản xuất** (`NMCB-QT01-F11`, mẫu `cung_cap_dl/NMCB-QT01-F11Báo cáo lô sản xuất.pdf`)
  dựng ở `src/app/dashboard/product/confirm/lot-report-pdf.ts` (`buildLotReportPdf`) từ CHÍNH
  `ShiftReportData` của phiếu F09 — không query thêm. Là file RIÊNG, không gộp vào F09.
  - Mục 1: chỉ các lô **HOÀN THÀNH trong ngày báo cáo** (`lots.ngay_ht = ngày`, loại "Dở dang")
    — lấy qua `loadCompletedLotsForDay` → `ShiftReportData.completedLots`. Lô mở hôm trước nhưng
    tròn lô hôm nay VẪN có; lô mở hôm nay còn dở dang thì KHÔNG. Mỗi lô 1 dòng theo `num`; tên lô
    bỏ đuôi năm (`1636cs/26` → `1636cs`); pallet gom từ `lot_transactions` của lô (mọi ngày), nối
    `/`; ghi chú = `lots.ghi_chu`. Cuối bảng có dòng **"Tổng: N lô"**.
  - Mục 2: `data.byGroup` = thành phẩm SẢN XUẤT trong ngày (theo giao dịch, như phiếu F09) + dòng
    Cộng — cố ý khác phạm vi mục 1 (đúng mẫu giấy: 13-14 lô nhưng tổng 1.941 bành).
  - Ô trùng dòng liền trên in dấu `"` (`applyDitto`) — không áp cho Số bành/Số kg.
- `ShiftReportPreviewBar` giờ bắt buộc `lotDoc`/`lotFileName`: 2 nút chia sẻ ảnh riêng
  ("Thành phẩm" / "Báo cáo lô") + 1 icon tải **cả 2 PDF**. 3 call site (product/page.tsx,
  confirm/page.tsx ×2) dựng `lotDoc` cùng lúc với `doc`.
- **Dự đoán số lô** (`predict/page.tsx`): Thảm là dropdown cứng `Cũ`/`Mới` (mặc định `Cũ`); Loại
  bọc và Hậu tố bắt buộc — hậu tố KHÔNG còn tự chọn sẵn `cs`, state `null` = chưa chọn, "Trống
  (không hậu tố)" là 1 lựa chọn rõ ràng. Nút "Tạo dự đoán" chỉ mở modal xác nhận liệt kê mọi lựa
  chọn; "Xác nhận & tạo" mới gọi `handleCreate()`.

## 4.8. Báo cáo sản xuất hằng ngày (F12) — xuất kèm F11 (2026-09-27)

- Mẫu `cung_cap_dl/NMCB-QT01-F12 Báo cáo sản xuất hàng ngày.pdf`, khổ NGANG, luôn đúng 1 trang
  (tự giảm mật độ chữ qua `DENSITY`, `confirm/daily-report-pdf.ts`), mã tài liệu góc trái dưới.
- Dữ liệu: `confirm/daily-report-actions.ts` (`loadDailyProductionReportData`, phân trang `.range()`).
  - Mục 1: gom theo Loại CSR + Nguồn gốc (`lots.suffix` → `suffixes.nguon`: NT=Công ty, M/TM=Thu
    mua, GC*=Gia công, TL=Thanh lý) + Bọc + Loại bành. Liệt kê mọi tổ hợp có nhập/xuất trong năm
    hoặc còn tồn (đã xuất hết vẫn hiện, tồn 0). Nhập = `lot_transactions`; Xuất = đơn xuất ĐÃ DUYỆT
    (`trang_thai` NULL/`da_phe_duyet`) theo `export_orders.ngay`, kg = bành gán × `lots.loai_banh`;
    Tồn = nhập mọi thời điểm − xuất mọi thời điểm (tới hết ngày).
  - Mục 2: sản lượng từng ca tách CSR + loại bành (KHÔNG tách bọc), lũy kế theo mã ca + CSR + bành;
    từ GĐ5 (2026-09-29) nhãn + thứ tự theo chữ cái ca A→B→C kèm tên ca trưởng (xem 4.14). Dòng dầu Diesel = số người dùng nhập.
- Dầu DO: KHÔNG lưu DB. Trước khi dựng PDF, 3 luồng (Hub, Kết thúc ca, "Xem phiếu PDF") đều hiện
  `DailyReportInputForm`: gợi ý = xuất kho `DO750K` (`movement_type='export'`) trong ngày, sửa được;
  lũy kế = xuất kho DO750K các ngày trước + số vừa nhập; ghi chú chỉ vào dòng dầu.
- `confirm/report-bundle.ts` dựng cả F09/F11/F12 1 lần. Chia sẻ "Báo cáo lô" = 2 ảnh tách rời
  (F11 + F12, `shareReportImages`); tải PDF = F09 + 1 file gộp F11 (dọc) + trang F12 (ngang).
- Form nhập dầu chỉ có tiếng Việt (chưa qua `i18n` của trang quét QR).

## 4.9. Tách "Phiếu thành phẩm" và "Báo cáo ngày" + quyền `product.report_daily` (2026-09-27)

- 2 hành động ĐỘC LẬP (`confirm/report-bundle.ts`):
  - **Phiếu thành phẩm (F09)** — `loadShiftReport()` → `buildShiftReport()`. Không nhập dầu, không
    dựng F11/F12. Quyền = **quyền tạo thành phẩm có sẵn** (`product.create` HOẶC
    `product.confirm_scan`), KHÔNG có mã quyền riêng (đã chốt với người dùng).
  - **Báo cáo ngày (F11 + F12)** — `loadDailyReportDraft()` → `DailyReportInputForm` (dầu DO) →
    `buildDailyReport()`. Quyền mới **`product.report_daily`** (nhân viên văn phòng).
- Thanh xem trước tách 2: `ShiftReportPreviewBar` (1 ảnh + 1 PDF) và `DailyReportPreviewBar`
  (2 ảnh F11/F12 + 1 PDF gộp).
- 3 call site: header nhóm ngày `product/page.tsx` (2 icon `FileDown` / `ClipboardList`), Hub quét
  QR (2 nút cạnh nhau), modal **"Kết thúc ca" CHỈ còn Phiếu thành phẩm** (bỏ bước nhập dầu).
- **Guard server**: `loadShiftReportData(fid, ngay, accessToken, purpose)` và
  `loadDailyProductionReportData(fid, ngay, accessToken)` tự xác thực token qua
  `confirm/report-access.ts` (`assertReportAccess`: đúng nhà máy, active, quyền hiệu lực mirror
  `fetchPermissionCodesForUser`, admin luôn qua). F11 dựng từ dữ liệu F09 nên `purpose: "daily"`
  nhận `product.report_daily`.
- Migration `20260927_product_report_daily_permission.sql` (**chạy tay**): seed `permissions` +
  `role_permissions` CHỈ cho admin. Mọi tài khoản đang có `user_permissions` tường minh ⇒ admin phải
  **tick tay** quyền này cho từng nhân viên văn phòng ở Cài đặt → Phân quyền (nhãn "báo cáo ngày (Báo
  cáo lô F11 + Báo cáo sản xuất F12)"). Cố ý không có trong `ROLE_DEFAULTS.manager/user`.

## 4.10. Bộ lọc danh sách thành phẩm (2026-09-27)

- Thứ tự: Tìm nhanh → Từ ngày → Đến ngày → Dây chuyền → Loại CSR → Loại bọc → Trạng thái → Ca →
  Ghi chú → Xóa lọc.
- Ngày mặc định = đầu tháng → hôm nay theo **múi giờ nhà máy** (`getDefaultListDateRange()` dùng
  `getFactoryTodayISO()`). "Xóa lọc" đưa về lại mặc định này; 2 ngày mặc định không tính vào
  `activeCount`. Cảnh báo lô dở dang, `dorDangCountByNganId`, KPI "Tổng/Hoàn thành/Dở dang" tính trên
  `lots` nên KHÔNG bị bộ lọc ngày ảnh hưởng (chỉ Tổng bành/kg theo danh sách đang lọc).
- Loại CSR: `getLoaiCSRByDayChuyen(dc, factoryPrefix)` (chưa chọn dây chuyền → hợp 2 dây chuyền) ∪
  `loai_csr` thực tế trong dữ liệu (giữ lọc được lô cũ kiểu "CSR5").
- Loại bọc (`filterBoc`, so khớp chính xác sau trim trên `c.boc`): `getBocsForLoaiCSR` theo DC+CSR ∪
  `boc` thực tế khớp cùng điều kiện.
- Đổi dây chuyền/CSR mà giá trị con không còn trong option → tự reset (CSR reset kéo theo Bọc).
- Trạng thái / Ca / Ghi chú độc lập, không lọc chéo.

## 4.11. Hotfix ngăn kẹt + thứ tự kiện F09 + đổi ngăn khi quét QR (2026-09-28)

### Ngăn kẹt "Chờ sản xuất" — lỗi hồi quy migration
- `20260808` đã thêm vòng `v_touched_ngans` → `sync_ngan_production_status` vào
  `submit_confirm_draft_batch`, nhưng `20260828_product_shift_lock_guards.sql` dựng lại hàm từ bản
  CŨ `20260716` nên làm mất vòng này; `20260918` chép tiếp bản thiếu ⇒ từ 28/08 ngăn không tự sang
  "Đang sản xuất" sau khi Gửi, admin phải bấm "Bắt đầu SX".
- Fix: `20260928_submit_draft_batch_restore_ngan_sync.sql` = nguyên thân bản 20260918 + khôi phục
  vòng (diff chỉ 3 chỗ thêm) + backfill. **Chạy tay.**
- ⚠️ Mọi `CREATE OR REPLACE submit_confirm_draft_batch` sau này PHẢI chép từ file MỚI NHẤT và giữ vòng
  `v_touched_ngans`. File mới nhất hiện là `20261213_attendance_shift_end_by_scan.sql` (thêm `lot_transactions.quet_luc` =
  giờ quét thật của nháp; trước đó 20261118_lot_nap.sql).
- 🐛 "Gửi tất cả" báo `column reference "lot_id" is ambiguous` (có từ `20260918`): hàm có
  `RETURNS TABLE (draft_id, lot_id, ma_lo, kien, so_kg)` nên dòng lan bọc
  `UPDATE lot_transactions SET boc … WHERE lot_id = v_lot_id` (không alias) mơ hồ với biến OUT; nháp
  luôn có bọc ⇒ mọi lần gửi đều hỏng. Fix `20260928b_…` (đổi đúng 1 dòng sang alias `ltb`).
  **Quy tắc: trong hàm PL/pgSQL có `RETURNS TABLE`, mọi cột trùng tên cột trả về phải có alias bảng.**

### F09 in kiện C, D, A, B
- Lô tách nhiều dòng (khác ngăn/pallet) từng được sắp theo lần quét mới nhất của từng dòng. Nay
  (`loadShiftReportData`): lô xếp theo mốc quét SỚM nhất → cùng lô liền nhau → kiện A, B, C, D →
  thời gian. Sửa kèm lỗi `created_at` null làm ca bị xếp đầu (F09 + F12).

### Đổi ngăn nguồn của kiện (cập nhật 2026-09-28, lần 2)
- Ngăn của 1 kiện có 3 nơi: kế hoạch (`lot_prediction_lots.kien_X_ngan_id`), nháp, thật
  (`lot_transactions.ngan_id`). Đổi ngăn = đổi KẾ HOẠCH của đúng kiện (+ nháp đang sửa) qua RPC
  `swap_predicted_kien_ngan` (`20260928_swap_predicted_kien_ngan.sql`, **chạy tay**, chỉ service
  role), ghi nhật ký `lot_prediction_ngan_changes`. Không tạo lô/kiện mới ⇒ không tính trùng.
- **Chỉ 1 lối vào**: màn tra cứu nhãn `/product-label`, icon `ArrowLeftRight` góc phải dòng "Xem chi
  tiết ngăn nguồn gốc" (`KienSwapNganModal`). Form Xác nhận sản xuất KHÔNG còn nút đổi, chỉ có link
  dẫn sang màn tra cứu. Icon chỉ hiện khi đã đăng nhập + đúng nhà máy + `product.confirm_scan` +
  status `predicted/partial`.
- ⚠️ `/product-label` là trang CÔNG KHAI ⇒ `loadKienSwapContext`/`swapKienNgan` tự xác thực access
  token bằng `assertProductAccess` (`confirm/report-access.ts`), không tin `userId`/`factoryId` client
  gửi; ngăn cũ + dây chuyền cũng tính lại ở server. Điều kiện được đổi nằm ở
  `evaluateSwapEligibility()` (nguồn sự thật duy nhất): kiện theo dự đoán, 0 bành thật, 0 bành nháp
  của bất kỳ ai, ngăn đang dùng = ngăn kế hoạch.
- Danh sách ngăn = `loadSwapCandidateNgans` (`predict/actions.ts`): Chờ/Đang SX, `tong_kho > 0`,
  **đã có lịch sử dự đoán** (là `lot_prediction_batches.ngan_id` hoặc xuất hiện trong
  `kien_X_ngan_id` của 1 lô dự đoán còn hiệu lực), **KỂ CẢ ngăn đã tick "đã dự kiến xong"**; cùng dây
  chuyền. % hiển thị là tỷ lệ SAU khi nhận kiện; ngăn vượt 110% hiện xám không chọn được, server kiểm
  lại trước khi ghi. Sức chứa dùng chung `computeNganCapacities` với màn Dự đoán.
- Sau khi đổi, quét lại QR (kể cả nhãn giấy cũ) phải ra ngăn mới: `resolveProductLabelLookupTarget`
  lấy `lastKienTx.ngan_id || kien_X_ngan_id (kế hoạch) || lots.ngan_id` — trước đây kiện chưa có bành
  của lô đã có kiện khác gửi rơi về `lots.ngan_id` (= ngăn của kiện KHÁC).
- Sửa nháp (`updateDraftKien`) đổi ngăn: nếu nháp đang đúng ngăn kế hoạch thì đi qua
  `swapKienNganInternal` (không export). ⚠️ `updateDraftKien` bản thân vẫn tin `userId` client gửi
  (lỗ hổng có sẵn, chưa vá).
- Vá lỗ giữ chỗ: `getReservedKgForPartialKien` cộng `kien_weight_kg` cho kiện CHƯA sản xuất của lô đã
  thành lô thật (có ngăn kế hoạch, 0 bành thật, không thuộc `unassignable_kien`).
- Rủi ro chấp nhận: nhãn giấy vẫn ghi ngăn + tỷ lệ cũ; ngăn "đã dự kiến xong" có thể nhận thêm kiện
  (vẫn chặn cứng ở 110%); không tự dời các kiện dự kiến khác của ngăn mới.
- Chữ Khmer của phần đổi ngăn (`doiNgan*` trong `confirm/i18n.ts`) do máy soạn — cần người bản ngữ duyệt.

### Thay bọc lô thành phẩm — 3 lỗi cũ ĐÃ SỬA ở GĐ6 (2026-09-28)
Bản cũ chỉ sửa `lots`, sinh lô tồn dư `…r` không có giao dịch, báo cáo không thấy bọc mới. Đã viết lại
theo quy tắc "tròn kiện" — xem mục 4.5.

## 4.12. Quyền sửa sau khi Gửi + RPC sửa giao dịch + bịt lỗ khóa ca (GĐ4 + GĐ7a, 2026-09-28)

### Quyền
- Giao dịch **ĐÃ GỬI** chỉ **admin** sửa/xóa — cả Lịch sử ca (màn quét) lẫn trang Thành phẩm (nút
  Sửa / Xóa / "Sửa theo ngày" ẩn với người khác, kể cả có `product.edit`). Nháp vẫn tự sửa như cũ.
  "Thêm" thủ công giữ `product.create`.
- Mọi server action sửa/xóa/tạo nhận **access token** và tự xác thực (`assertProductAdmin` /
  `assertProductAccess` / `resolveProductActor` trong `confirm/report-access.ts`). Đã bỏ việc tin
  `isAdmin`/`actorUserId` do trình duyệt gửi (trước đây gửi `isAdmin: true` là sửa được lô đã xong).

### Sửa giao dịch — 1 nguồn duy nhất
- `adminUpdateLotTransaction` (`product/actions.ts`) → RPC `admin_update_lot_transaction`
  (`20260929_lot_admin_edits.sql`, chỉ service role). Cả modal Sửa trang Thành phẩm lẫn
  `editShiftHistoryEntry` đều gọi hàm này. **Không đổi mã lô / CSR / loại bành / thảm**; sửa được ngăn,
  bọc, số bành 4 kiện, pallet, chỉ thị, ca, ngày nhập; **lý do bắt buộc**.
- RPC: chặn lô Xuất hàng + có KN; mỗi kiện ≤ `max_per_kien` (server tính bằng `getLoaiBanhConfig`);
  không giảm dưới số bành đã gán đơn xuất; ngăn mới không Đang nhận/Đóng và ≤110% (trừ chính giao
  dịch); đổi bọc → lan `lot_transactions` toàn lô + `lots` + `lot_prediction_lots.boc` + nháp **chỉ khi lô
  đang đồng nhất 1 bọc** — lô đã có kiện khác bọc (Thay bọc tròn kiện) thì chỉ đổi đúng giao dịch đang sửa
  (migration `20261001_admin_update_lot_transaction_fixes.sql`); đã gán đơn xuất khớp cả `lot_id` lẫn
  `ma_lo`. Form sửa ở trang Thành phẩm điền sẵn bọc/pallet/chỉ thị **từ chính giao dịch**, không từ bản
  chụp `lots`; Lịch sử ca sửa dòng nhiều kiện chỉ được đổi các trường khác (giữ số bành từng kiện); đổi ngăn →
  `lot_prediction_lots.kien_X_ngan_id` của các kiện trong dòng; `sync_lot_master_snapshot` +
  `sync_ngan_production_status` 2 ngăn; ghi `lot_admin_edits` (insert-only, trigger chặn sửa/xóa).
- `saveLotTransaction` **chỉ còn tạo mới** (truyền `transaction.id` ⇒ từ chối).
- "Sửa theo ngày" → `saveDateHeaderEdits` (server, admin): ngày SX, chỉ thị (ghi xuống cả giao dịch của
  ngày đó, nếu không snapshot sẽ ghi đè lại), ký hiệu kỹ thuật, ảnh. **Bỏ đổi hậu tố/năm** (= đổi mã
  lô, khóa QR của nhãn đã in). Lô lỗi trả về `skipped` và hiện rõ, không lưu một nửa âm thầm.

### Khóa ca (GĐ7a, `20260929_shift_lock_gaps.sql`)
- `sync_lot_master_snapshot` không hạ lô "Xuất hàng" (giữ `trang_thai` + `ngay_ht`); dựng lại từ bản
  kiểu INTEGER để chấm dứt 2 file cùng ngày 20260715 ghi đè nhau.
- `delete_orphan_lot`: chỉ admin (`auth.uid()`), cùng nhà máy, lô phải 0 giao dịch, không Xuất hàng,
  không có KN. Giữ chữ ký `(p_lot_id)` để code cũ trên production không gãy.
- RLS DELETE `lots` / `lot_transactions` thêm điều kiện khóa ca như policy UPDATE.
- `saveLotTransaction` lan bọc: người không phải admin chỉ lan cho giao dịch ở ca chưa khóa.
- `submit_confirm_draft_batch` KHÔNG cần sửa: hàm đã chặn bọc nháp ≠ bọc lô nên lệnh lan chỉ lấp `null`.

### Lý do sửa = banner cảnh báo (2026-09-28, sau test tay)
- Không còn ô "Lý do" đứng sẵn trong form. Bấm Lưu ⇒ `ReasonConfirmBanner`
  (`product/_components/reason-confirm-banner.tsx`) hiện ngay trên cụm nút, nhập lý do trong banner,
  chỉ "Xác nhận lưu" mới gọi server. Dùng ở modal Sửa giao dịch, "Sửa theo ngày" và `EditEntryModal`.

### Lô `lots` lệch `lot_transactions` (371cs/26, 1159cs/26)
- Quy tắc: `lots.kien_*`/`tong_banh` luôn = tổng giao dịch sản xuất (đủ 144); Xuất hàng tự trừ phần đã
  gán, 1 kiện xuất nhiều lần tới khi hết; lô "Xuất hàng" chỉ khi gán đủ tổng.
- 2 lô trên bị giảm `lots` xuống phần còn lại (không rõ nguồn, không qua Thay bọc) ⇒ Xuất hàng tính
  "còn lại" âm, ẩn lô. Sửa bằng `scripts/repair-lot-snapshot-from-transactions.mjs` (mặc định chỉ xem,
  `--apply` ghi): lan bọc Thay bọc xuống giao dịch nếu cần → `sync_lot_master_snapshot` → trạng thái
  theo đơn xuất. Script còn liệt kê 24 lô "đơn xuất gán > tổng lô" (vd 288/144) — chưa sửa, để GĐ6.

## 4.13. F11 pallet theo kiện + F12 tồn đầu kỳ + đối soát (GĐ6, 2026-09-28)

### F11 (`confirm/actions.ts` → `loadCompletedLotsForDay`)
- `formatPalletByKien()`: 1 loại pallet/bọc → in tên như cũ; ≥2 loại → `"Sắt mỏng A, C / Sắt đế gỗ B, D"`.
  Dùng cho cả cột pallet lẫn cột bọc (sau Thay bọc tròn kiện). Giao dịch không có pallet → pallet lô.
- `loadDayTransactions` và truy vấn giao dịch F11 đã phân trang (`fetchAllPaginated`, order thêm `id`).

### F12 (`confirm/daily-report-actions.ts`)
- Bảng mới `product_opening_stock` (migration `20260930_product_opening_stock.sql`, **chạy tay**):
  tồn kiểm kê tại **hết ngày** `ngay_chot`, theo `(loai_csr, nguon_goc, boc, loai_banh)`; `nguon_goc` lưu
  đúng nhãn F12 ("Công ty"/"Thu mua"/…), `boc` rỗng = `''`. Ghi: admin hoặc `settings.manage_config`.
- Quản trị: Cài đặt → Cấu hình nhà máy → **Tồn đầu kỳ thành phẩm** (`opening-stock-tab.tsx`) — chọn
  ngày chốt, "Gợi ý từ hệ thống" (`loadOpeningStockSuggestion`, số tự tính KHÔNG dùng mốc chốt cũ), sửa
  theo kiểm kê, Lưu (upsert trước, xóa dòng thừa sau).
- Công thức: mốc chốt gần nhất ≤ ngày báo cáo ⇒ tồn = chốt + nhập − xuất **sau** ngày chốt; nhóm
  không có trong chốt = 0. Chưa chốt ⇒ toàn bộ nhập − toàn bộ xuất. PDF ghi rõ nguồn số tồn.
- Bỏ ép tồn âm về 0 — âm tô đỏ trên PDF. Lũy kế tháng/năm không đổi.
- **GĐ6b (2026-09-29) — nhập theo BỌC LÚC SẢN XUẤT + sổ cái Thay bọc** (người dùng chốt): RPC ghi đè
  `lot_transactions.boc` tại chỗ nên F12 dựng lại bằng `src/lib/sk-boc-ledger.ts` (`buildBocLedger`) từ
  `sk_history` (ưu tiên `kien_changes`; bản ghi cũ dựng tuần tự theo kiện từ `source_snapshot.boc` của lần
  đầu). Ngày SX ghi bọc gốc; ngày thao tác ghi −bọc nguồn / +bọc đích (cùng CSR + nguồn gốc + bành), cộng
  cả lũy kế tháng/năm và tồn; lượng = sản lượng THẬT của kiện từ giao dịch (không theo số ghi ở sk_history).
  Cột "Ghi chú" của dòng: "+N bành từ Thay bọc nhãn 0,04→trơn 0,04" (bù trừ đi–về trong ngày).
  **Lưới an toàn**: kiện có bất kỳ giao dịch nào mang bọc ≠ trạng thái dựng lại (sửa tay) → giữ cách cũ (bọc
  hiện tại). Xuất kho vẫn theo bọc hiện tại của kiện. F12 không tách pallet ⇒ Sang kiện không ảnh hưởng.
  Kiểm chứng 2026-09-29: tổng tồn không đổi; tồn theo bọc ngày 29/09 khớp tuyệt đối bọc hiện tại.
- Đơn xuất trỏ `lot_id` không còn tồn tại: thử khớp theo `ma_lo` (chỉ khi mã lô duy nhất); vẫn không
  khớp ⇒ không trừ tồn, PDF in dòng đỏ "Có N bành trong M đơn xuất trỏ tới lô không còn tồn tại".
- Lô không có giao dịch ⇒ nhập = `lots.tong_kg` tại `ngay_ht || ngay_sx` (không vào Mục 2).
- Bọc lấy theo giao dịch trước, lô sau; xuất kho tính bọc theo từng kiện (map lô → kiện → bọc).

### Đối soát `scripts/reconcile-f12-stock.mjs` (chỉ đọc)
`--ngay=YYYY-MM-DD --factory=<code> --json=out.json`. In: [1] lô mồ côi, [2] lô lệch `lots` ↔ giao
dịch, [3] lệch bọc, [4] gán đơn xuất trỏ lô mất (tách "khớp theo mã" / "mất hẳn"), [5] lô gán vượt số
sản xuất + đơn nghi trùng, [6] tồn thô theo nhóm (+ tồn chốt nếu có).

Kết quả chạy 2026-09-28 (phuochoa_kt): [1][2][3] = 0; [4] 97 dòng — 74 khớp lại theo mã lô (lô bị tạo
lại id mới), **23 mất hẳn** (1428–1450cs/25, đơn `XH-PHR-1-080126/1`); [5] **29 lô gán vượt** (phần lớn
cặp đơn `XH-NBS-13-120226/1` + `XH-HK RUBBER-12-120226/1` cùng ngày 12/02/2026 gán trùng nguyên lô
154–177cs/26; 1593cs/25 sản xuất 29 nhưng gán 144) — **chưa sửa, chờ người dùng quyết**.

Cập nhật 2026-09-29: người dùng đã tự sửa phần lớn đơn gán vượt; `scripts/repair-export-orders.mjs` đã
relink 74 dòng (xem rule 08). Chạy lại: [4] chỉ còn 23 dòng lô 2025 (giữ nguyên, đã chốt); [5] còn 6 lô —
4 lô tổng gán đúng 144 nhưng **lệch theo kiện** (137, 143, 189, 593cs/26: đơn ghi kiện khác thực tế) và 2
lô **vượt thật**: `1593cs/25` (sản xuất 29, đơn `XH-PHR-22-210426/1` gán 144) và `934cs/26` (gán 288: đơn
`XH-PHR-1-080126/1` 08/01 + `XH-KUMHO-36-080726/1` 08/07) — chờ người dùng xem.

### Tab tồn đầu kỳ — dropdown dữ liệu thật (2026-09-29)
4 cột Loại CSR / Nguồn gốc / Bọc / Loại bành là `<select>` lọc xếp tầng, tổ hợp lấy từ server action
`loadOpeningStockOptions` (lots + bọc theo giao dịch + dòng đã chốt). Đổi cột trước → cột sau tự chọn nếu
chỉ còn 1 lựa chọn, ngược lại để trống; giá trị cũ không còn trong danh sách vẫn hiện nền vàng "(giá trị cũ)".

## 5. Kiểm nghiệm và Xuất hàng

- Luồng chính phải giữ:
  - `Tròn lô -> Kiểm nghiệm`
  - `Kiểm nghiệm Đạt hạng -> Xuất hàng`
  - `Xuất hàng -> Không cho sửa lô`
  - `Ngăn có nguyên liệu -> Mới tạo Thành phẩm`
- Lô `Xuất hàng` không được phép sửa/xóa theo luồng thành phẩm.
- Logic `Xuất hàng` phải reconcile theo snapshot `export_orders` đọc lại từ DB, không tin snapshot cục bộ.

### Rule reconcile trang thái lô sau xóa phiếu KN (2026-06-30)

**KHÔNG bao giờ** set cứng `trang_thai = "Hoàn thành"` sau khi xóa phiếu kiểm nghiệm (`qc_results`).

Lý do: lô có thể đang được gán trong `export_orders.assignments` dù phiếu KN đã xóa. Set cứng "Hoàn thành" sẽ downgrade nhầm lô đang thuộc đơn xuất.

**Pattern bắt buộc** trong `quality/page.tsx` `handleDelete` và `handleBulkDelete`:

```typescript
// SAI — set cứng không check export_orders
await supabase.from("lots").update({ trang_thai: "Hoàn thành" }).in("id", affectedLotIds)

// ĐÚNG — reconcile từ export_orders thực tế
const { data: allOrders } = await supabase
  .from("export_orders")
  .select("assignments")
  .eq("factory_id", factoryId)
const { data: lotsData } = await supabase
  .from("lots")
  .select("id, tong_banh, trang_thai")
  .eq("factory_id", factoryId)
  .in("id", affectedLotIds)
for (const lot of lotsData ?? []) {
  const assigned = (allOrders ?? []).reduce((sum, order) => {
    const assgns = (order.assignments as Array<{lot_id:string;kien_a:number;kien_b:number;kien_c:number;kien_d:number}>) ?? []
    return sum + assgns
      .filter(a => a.lot_id === lot.id)
      .reduce((s, a) => s + (a.kien_a||0) + (a.kien_b||0) + (a.kien_c||0) + (a.kien_d||0), 0)
  }, 0)
  const nextStatus = assigned > 0 && assigned >= Number(lot.tong_banh || 0)
    ? "Xuất hàng"
    : "Hoàn thành"
  if (lot.trang_thai !== nextStatus) {
    await supabase.from("lots").update({ trang_thai: nextStatus }).eq("id", lot.id)
  }
}
```

Logic này mirror `reconcileLotStatuses` trong `export/page.tsx` — các thay đổi phải đồng bộ giữa 2 nơi.

### Admin sync button — fix lô bị kẹt do xóa DB trực tiếp

Xóa dữ liệu trực tiếp từ Supabase (không qua UI) → không có code reconcile nào chạy → lô có thể kẹt sai trạng thái.

Nút **"Đồng bộ trạng thái lô"** (amber, chỉ hiện với `user.role === "admin"`) trong `/dashboard/product` (`handleSyncAllLotStatuses`):

- Quét tất cả `lots` có `trang_thai IN ("Hoàn thành", "Xuất hàng")` trong `factory_id`
- Tính lại `assigned` từ `export_orders.assignments` cho từng lô
- Cập nhật `trang_thai` về đúng giá trị
- Idempotent — chạy nhiều lần không có tác hại

Dùng khi người dùng báo lô hiển thị sai trạng thái sau khi thao tác trực tiếp trên DB.

## 6. Sản lượng

- Khóa nghiệp vụ chuẩn của `production_records` là `factory_id + ngay + doi + so_xe + chuyen`.
- Preview import phải cảnh báo:
  - trùng trong cùng file
  - trùng với dữ liệu đã có trong hệ thống
- Nếu file tự chứa nhiều dòng trùng cùng khóa thì phải chặn import.
- Import phải chủ động đọc trước dữ liệu hiện có để:
  - `insert` dòng chưa tồn tại
  - `update` dòng đã tồn tại đúng khóa
  - dọn bản ghi trùng cũ nếu lịch sử dữ liệu đã bị lỗi
- Sau import/sửa/xóa thủ công, phải write-back sang Điều xe.
- Thêm/sửa/xóa thủ công trong Sản lượng chỉ dành cho `admin`.

## 7. UI filter và thống kê

### Điều xe

- Danh sách và Thống kê có filter `Loại nguyên liệu` dạng `multi-select`.
- Filter này phải kết hợp được với `Ghi chú`.
- Filter `Đội` và `Xe` trong tab Thống kê cũng là `multi-select` (dùng chung component `FilterMultiSelect` với `Loại nguyên liệu`), phải hoạt động đồng thời với `Loại nguyên liệu`, `Ghi chú`, `Từ ngày`, `Đến ngày`.
- Thống kê phải hiển thị tổng bảng phân xe, tổng chuyến, tổng km, khối lượng tươi/khô theo loại.
- Không để text mojibake; mọi text phải là Unicode tiếng Việt bình thường.

### Sản lượng

- Danh sách và Thống kê có filter `Loại nguyên liệu` dạng `multi-select`.
- Danh sách hiển thị theo ngày, bấm mở rộng mới thấy chi tiết từng dòng.
- Header ngày phải có tổng `Tươi/Khô` và action của ngày.
- Thống kê phải hiển thị được khối lượng các loại nguyên liệu tươi/khô.

## 8. Ghi chú lô (`lots.ghi_chu`) bắt buộc chọn từ danh mục (Cập nhật 2026-07-22)

Chi tiết đầy đủ cơ chế + component dùng chung xem `.claude/rules/04-settings-master-data.md` mục "4.11. Ghi chú bắt buộc". Tóm tắt riêng phạm vi Thành phẩm:

- 3 nơi nhập `ghi_chu` của lô đều đổi từ `<input list="...">` (datalist) sang `RequiredNoteSelect` (`src/app/dashboard/_components/required-note-select.tsx`): form tạo phiên sản lượng mới (`product/page.tsx`, field `session.ghi_chu`), modal "Sửa theo ngày" (`dateEditHeader.ghi_chu`), và `product/confirm/page.tsx` (luồng quét QR mobile, `product_confirm_drafts.ghi_chu` — trước đó là `<textarea>` tự do hoàn toàn, không có gợi ý/quick-add).
- **Modal "Sửa transaction thành phẩm"** (`editModal`/`editForm` trong `product/page.tsx`) **KHÔNG có và KHÔNG cần thêm** field sửa `ghi_chu` — banner amber trong chính modal đó đã ghi rõ: "Header chung như ngày SX, hậu tố, ngăn và ghi chú được sửa ở modal theo ngày. Màn này chỉ sửa chi tiết riêng của transaction đang chọn." `editForm.ghi_chu` tồn tại trong state/type/payload chỉ để pass-through giữ nguyên giá trị hiện có của lô khi lưu transaction, không phải field còn thiếu UI.
- Đã bỏ 3 hàm `handleAddRequiredNote`/`handleAddSessionRequiredNote` cục bộ (mỗi hàm lặp lại y hệt logic `window.prompt` + `createRequiredNote`) — nay nằm gọn trong `RequiredNoteSelect`.
- State `requiredNotes: string[]` trong `product/page.tsx` vẫn giữ nguyên — vẫn cần cho filter `<select>` (Pattern A, lọc danh sách theo `ghi_chu`), không liên quan tới các input đã đổi.

## 4.14. Tên ca theo ca trưởng có ngày hiệu lực + nhãn F09/F12 (GĐ5, 2026-09-29)

- 2 khái niệm KHÁC nhau: **Ca 1 / Ca 2** = ca Ngày / ca Đêm (thứ tự theo giờ quét trong ngày, F09 đánh số);
  **Ca A / B / C** = ca theo ca trưởng (giá trị `lot_transactions.ca`).
- Bảng `production_shift_names` (`ca`, `ca_truong`, `hieu_luc_tu`, `ghi_chu`; unique `(factory_id, ca,
  hieu_luc_tu)`), migration `20261002_production_shift_names.sql` (**chạy tay**, seed từ `factories.ca_*_ten`
  mốc 2020-01-01). Ghi: admin hoặc `settings.manage_config`.
- Tên ca của ngày X = dòng `hieu_luc_tu ≤ X` mới nhất (`confirm/shift-names.ts` `resolveShiftNamesAt`, hàm thuần
  `pickShiftNamesAt`). Ca chưa có dòng / bảng chưa tồn tại ⇒ fallback 3 cột LEGACY `factories.ca_*_ten`.
  `shift-names.ts` là server-only (supabase-admin) — client gọi qua server action `loadFactoryShiftNames(fid, ngay)`.
- Cài đặt → Danh mục → Thông tin công ty: `settings/_components/shift-names-tab.tsx`. Đổi ca trưởng = THÊM mốc
  mới, không sửa đè; chỉ xóa được mốc khi ca còn ≥2 mốc. Không còn ghi `factories.ca_*_ten` từ UI.
- F09 (`shift-report-pdf.ts`): "Ca 1 (Ca ngày)" / "Ca 2 (Ca đêm)" / "Ca 3", cạnh đó chữ nhỏ "— Ca A – Sok Khum".
- F12 Mục 2: dòng "Khối lượng sản xuất Ca A (Sok Khum) – CSR10", sắp A→B→C; lũy kế giữ key `ca||csr||bành`
  (trước đây nhãn "Ca 1/2" theo giờ lệch với lũy kế theo chữ cái).
- Màn quét QR: dropdown ca nạp tên theo `ngaySx` đang chọn trên form.
- `shift-assignments-tab.tsx` (phân công người trực) là khái niệm khác, không đổi.

## 4.15. Bản cứng PDF F09 / F11 / F12 khi ngày đã khóa đủ ca (GĐ7b, 2026-09-29)

- **Điều kiện sinh bản cứng (người dùng chốt)**: (1) mọi ca có phát sinh trong ngày (`lot_transactions.ca`
  DISTINCT theo `ngay_nhap`) đều có khóa active trong `product_shift_locks`; (2) có người render lần đầu sau
  đó. **Khóa ca KHÔNG tự sinh PDF.**
  - F09: lần mở "Phiếu thành phẩm" đầu tiên → dựng + lưu.
  - F11 + F12: lần đầu người có `product.report_daily` nhập dầu DO/ghi chú → lưu 3 file `F11`, `F12`,
    `F11_F12` (bản gộp lưu CUỐI, là dấu "đủ bộ"); `inputs` (dầu, ghi chú) lưu kèm.
- Đã có bản hiện hành → **mọi người, kể cả admin**, mở lại nhận đúng bản đó (không dựng lại, không hỏi dầu).
  Muốn sửa: admin mở khóa → sửa → khóa lại → lần render kế tiếp tạo bản mới.
- "Bản hiện hành" = bản mới nhất có `lock_ids` trùng đúng bộ id khóa active của ngày. Mở/khóa lại đổi bộ id
  → bản cũ tự hết hiệu lực nhưng vẫn giữ (bảng bất biến, trigger chặn UPDATE/DELETE).
- Migration `20261003_product_shift_report_snapshots.sql` (**chạy tay**): bucket private
  `product-shift-reports` (không policy storage), bảng `product_shift_report_snapshots`, RLS chỉ SELECT.
- Server `confirm/report-snapshots.ts` (service role, xác thực token): `loadDayLockState`,
  `prepareReportSnapshotUpload` (signed upload URL — PDF không đi qua server action), `finalizeReportSnapshot`
  (tải lại object, kiểm `%PDF`, **tự tính sha256**, lock_ids tính ở server, từ chối nếu đã có bản hiện hành),
  `getReportSnapshotUrl` (signed URL 120s).
- Client `confirm/report-bundle.ts`: `openShiftReport` (F09), `prepareDailyReport` → `buildDailyReport`
  (F11/F12). Lỗi lưu bản cứng **không chặn** xem PDF — thanh preview hiện cảnh báo vàng, mở lại để thử lại.
  "Kết thúc ca" giữ render sống (ca chưa khóa). Bảng chưa tạo → tự tắt, chạy như cũ.
- PDF helpers nhận `PdfSource = jsPDF | Blob` (bản cứng tải về là Blob; chia sẻ ảnh/tải vẫn dùng chung).
- Quyền: tạo F09 = `product.create | product.confirm_scan | product.approve_shift` (thêm người khóa ca vào
  `REPORT_SHIFT_PERMISSIONS`); tạo F11/F12 = `product.report_daily`; xem = `product.view` hoặc các quyền trên.
- `ShiftLockModal` hiện khung "Ngày đã khóa đủ tất cả các ca — bản cứng PDF" + nút Xem từng bản.

## 4.16. Rule 29 — bước đầu Thành phẩm + Kho thành phẩm (2026-10-18, chờ test tay)
- `product/page.tsx` bọc `moduleThemeClass("forest")`; badge trạng thái lô → `StatusBadge domain="lot"`
  (đã xoá `getLotStatusBadgeClass`). "Xuất hàng" nay tông info (xanh dương, trước tím).
- `warehouse/page.tsx` bọc `moduleThemeClass("orange")`.
- Bước 2 (2026-10-18, chờ test tay): KPI → `StatGrid cols={5}` + `StatCard`; danh sách gom ngày → MỘT
  `enterprise-table dense` (`DateGroupHead hideSign` + `DateGroupRow` mỗi ngày, mở/thu theo
  `expandedDates`, có `ExpandAllToggle`). Dòng ngày: ngày · số lần nhập · bành | kg · chip ca · badge khóa
  ca; thao tác cuối dòng: Phiếu báo TP (FileDown) → Báo cáo ngày (ClipboardList) → Khóa ca (giữ màu xanh/
  vàng/đỏ theo trạng thái) → Thêm ca → Sửa → Xóa (Sửa/Xóa vẫn chỉ admin; Sửa khoá khi ngày có ca đã khóa).
  Bấm Xóa tự mở dòng ngày để thấy ô chọn. Chi tiết = từng ca, mỗi ca 1 bảng con `enterprise-table dense`.
  Mọi điều kiện quyền / khóa ca / chế độ xóa / chặn lô đã KN giữ nguyên.
- Bước 3 (2026-10-25, chờ test tay):
  - Bộ lọc → `FilterBar layout="grid"` (tìm span 2, mọi ô `h-10`, `FilterMultiSelect fullWidth`, "Xóa lọc"
    luôn hiện nhưng mờ khi không lọc). Thứ tự + logic lọc giữ nguyên (mục 4.10).
  - Bảng con từng ca thêm cột "Thao tác" — con mắt mở **trang chi tiết lô** `/dashboard/product/lot/[id]`
    (`ContribDisplayGroup.lotId` = `lots.id` của nhóm).
  - Trang chi tiết lô (CHỈ XEM — sửa/xoá/khoá ca/Sang kiện vẫn ở danh sách): `DetailPageHeader` (mã lô,
    chip ngày mở/tròn lô, bành·kg, Tải PDF, `HeaderQr`) + `DetailSplitLayout`; trái tab "Bản PDF"
    (`DocViewer loadBytes` = `buildProductLotPdfBytes`, `src/lib/product-lot-pdf.ts`, A4 dọc, QR góc phải
    trên trỏ trang chi tiết) / "Giao dịch nhập" / "Xuất hàng" (đơn có `assignments` chứa `lot_id`, link
    `/dashboard/export/[id]`); phải `StatusSummaryBar domain="lot"` (bành/lô tròn + còn chưa xuất) →
    Hành động (Tải PDF, Danh sách, Ngăn nguồn) → "Số bành theo kiện" (mỗi kiện link tra cứu nhãn
    `/product-label`) → Thông tin lô → Kiểm nghiệm (KN mới nhất theo `lan`). Guard `product.view`.
  - PDF lô là bản tham khảo, KHÔNG phải biểu mẫu có mã ISO.
  - Đơn xuất cũ chỉ gán theo `ma_lo` (không `lot_id`) KHÔNG hiện ở tab Xuất hàng của trang lô.

## 4.17. Con mắt dòng NGÀY → trang Phiếu thành phẩm của ngày (2026-10-26, chờ test tay)
- Danh sách: `RowAction view` đứng đầu cụm thao tác dòng ngày → `/dashboard/product/day/[date]`. Đã BỎ
  con mắt từng lô trong bảng con (cột Thao tác bảng con bỏ luôn); mã lô là link sang chi tiết lô.
- Trang ngày (`product/day/[date]/page.tsx`, chỉ XEM, guard `product.view`): trái tab "Phiếu thành phẩm"
  (`DocViewer loadBytes` = `resolveShiftReport` — cùng nội dung + quy tắc bản cứng của nút FileDown; cần
  quyền `REPORT_SHIFT_PERMISSIONS`, thiếu quyền chỉ hiện thông báo) / "Danh sách lô" (theo ca, từ
  `lot_transactions` của ngày, phân trang). Phải: trạng thái khoá ca, hint/cảnh báo bản cứng, Tải PDF /
  Chia sẻ ảnh / Về danh sách, Tổng hợp.
- `report-bundle.ts`: `resolveShiftReport` (không mở tab) + `shiftBundleBytes`; `openShiftReport` =
  resolve + mở tab (hành vi cũ). Mở trang ngày của ngày đã khoá đủ ca chưa có bản cứng ⇒ tự lưu bản cứng.

## 4.18. "Khóa ca" → "Phê duyệt" + Quét QR ô tìm (2026-10-26)
- Chỉ đổi CHỮ hiển thị (không đổi DB/RPC/tên hàm `product_lock_shift`…): Khóa → Phê duyệt, Đã khóa →
  Đã phê duyệt (badge tông valid xanh, trước là danger đỏ), Mở khóa → Hủy phê duyệt (lý do bắt buộc),
  "N/M ca đã phê duyệt". Áp ở `product/page.tsx` (dòng ngày, bảng con từng ca, `ShiftLockModal`),
  `product/day/[date]`, Hub quét QR, thông báo lỗi `shift-lock.ts`. RAISE trong RPC vẫn chữ "khóa" (không sửa DB).
- Ô tìm Thành phẩm có **Quét QR** (`_components/qr-scan-portal.tsx` dùng chung): nhãn kiện
  `/product-label?f=&lo=&kien=` → ô tìm = mã lô, bỏ lọc ngày, tự mở các ngày có lô (sai `f` → báo lỗi);
  `/dashboard/product/lot/{id}` → mở trang lô.
- Tồn pallet: trang cũ `/dashboard/product/pallet` + `loadPalletStockReport` đã XOÁ; tồn pallet tính ở Kho vật tư → Tồn
  (rule 13). Link "Tồn pallet" trên banner Thành phẩm đã GỠ 2026-10-27. `computeKienAvailability` (`product/actions.ts`)
  chỉ còn phục vụ `loadSkKienAvailability` (Sang kiện / Thay bọc).

## 4.19. Lưu tạm chống bấm lặp + kế hoạch quét khi mất mạng (2026-10-30)
- `saveDraftKien` nhận `accessToken` (xác thực `assertProductAccess`, quyền tạo thành phẩm) — không còn tin `userId`
  client gửi. Nhận `draftId` (UUID client sinh mỗi lần mở form, `draftKeyRef` ở page): nháp cùng id đã có ⇒ trả
  `alreadySaved` (kiểm TRƯỚC bước tính bành, nếu không chính nháp đó bị tính và báo vượt); trùng khoá chính 23505 ⇒ cũng
  coi là đã lưu. Không migration. Đọc/ghi `product_confirm_last_ca` bọc try/catch.
- Kế hoạch offline (hàng đợi IndexedDB, gói tải sẵn, thanh trạng thái mạng, SW cache trang): `.claude/plans/quet-qr-offline.md`.
  GĐ-A đã code (mục 4.20); GĐ-B (cache trang) chưa làm.

## 4.20. Quét QR khi mất mạng — GĐ-A (2026-10-31, chờ test tay)
- Chốt với người dùng: quét trùng kiện giữa 2 máy offline ⇒ mục đến sau "Lỗi"; khoá ca kiểm ngay khi Lưu tạm; mã ngoài
  gói cho nhập với nhãn "Chưa kiểm tra"; còn mục trên máy ⇒ khoá cứng "Gửi tất cả" + "Kết thúc ca". Không migration.
- Logic tra kiện tách thành hàm THUẦN `computeKienLookup` (`confirm/kien-lookup.ts`, không import server). Server
  `resolveKienForConfirm` chỉ gom dữ liệu rồi gọi hàm này; client offline gọi cùng hàm trên gói tải sẵn ⇒ 1 nguồn logic.
  Sửa quy tắc tra kiện thì sửa ở `kien-lookup.ts`. Type `ConfirmKienLookup` re-export từ `actions.ts`.
- Gói tải sẵn `loadConfirmOfflinePack(factoryId, token)`: ngăn Chờ/Đang SX, dự đoán trỏ các ngăn đó, lô của chúng + lô
  Dở dang, giao dịch, toàn bộ nháp nhà máy, tên ca hôm nay/hôm qua, khoá ca 3 ngày gần nhất, các CSR. Tải khi vào màn
  và khi có mạng lại (≥ 2 phút/lần). Gói > 12 giờ ⇒ cảnh báo "đã cũ".
- Hàng đợi IndexedDB `rubber-erp-confirm` (`src/lib/confirm-offline-store.ts`), khoá `factoryId:userId`, trạng thái
  `tren_may`/`cho_dong_bo`/`dang_gui`/`loi` (`StatusBadge domain="confirm_queue"`). Hook `confirm/use-offline-queue.ts`:
  đồng bộ TUẦN TỰ khi có mạng lại / mở trang / mỗi 60s nếu còn mục; lỗi mạng ⇒ dừng lượt; lỗi nghiệp vụ ⇒ "Lỗi" + lý
  do; phiên hết hạn ⇒ giữ nguyên hàng đợi, thanh đỏ yêu cầu đăng nhập lại.
- "Lưu tạm" luôn ghi IndexedDB TRƯỚC rồi có mạng thì gửi ngay (`saveDraftKien` với draftId = id mục): thành công ⇒ xoá
  mục (UX như cũ); lỗi nghiệp vụ khi đang online ⇒ xoá mục, báo trên form như cũ; lỗi mạng ⇒ giữ trên máy. IndexedDB
  không dùng được ⇒ gửi thẳng như trước.
- `saveDraftKien` thêm: `assertShiftNotLocked` (sau nhánh alreadySaved); chặn mã lô không có cả lô thật lẫn dự đoán;
  `unverified` ⇒ đối chiếu ngăn kế hoạch / CSR / bành dự đoán, lệch thì từ chối kèm giá trị đúng; `is_new_lot` tính ở server.
- Offline: Hub không gọi lịch sử / nháp; ghi chú lô ẩn (danh mục cần server); ngăn chọn tay lấy từ gói.
- Đăng xuất (`dashboard/layout.tsx`) còn mục ⇒ hỏi xác nhận; đồng ý thì chỉ xoá dữ liệu của tài khoản đó.
- GĐ-A chỉ chống mất mạng KHI TRANG ĐÃ MỞ; F5 lúc offline chưa mở được trang (GĐ-B service worker).
- Chữ Khmer của phần offline do máy soạn — cần người bản ngữ duyệt.

## 4.21. Quét QR khi mất mạng — GĐ-B mở trang offline + Đăng xuất màn quét (2026-10-31, preview PASS)
- SW `public/service-worker.js` (chỉ bản production; dev tự gỡ SW cũ — `sw-register.tsx`), đăng ký
  `/service-worker.js?v=<NEXT_PUBLIC_BUILD_ID>` (`next.config.ts`: 12 ký tự `VERCEL_GIT_COMMIT_SHA`, local = Date.now).
  Navigation `/dashboard/product/confirm*`: network-first (5s), lưu khoá chuẩn không query + quét HTML/CSS lưu đủ
  `/_next/static/*`; static chỉ cache khi client là trang quét; khớp `ignoreSearch` (Vercel `?dpl=`). Không cache
  POST/server action, `/api`, `_rsc`, khác origin, trang khác. Giữ cache 2 bản build gần nhất (`qlsxkpt-meta`).
  Chưa từng mở màn quét lúc có mạng ⇒ trang offline tĩnh "chưa tải sẵn".
- Trang quét (online) nạp sẵn chunk `qr-scanner` rồi `postMessage({type:"cache-confirm", statics})` cho SW tự tải HTML
  trang quét + mọi `/_next/static/*` đã dùng. BẮT BUỘC: lần mở đầu SW chưa kiểm soát trang, và vào màn quét bằng link
  trong app Next.js chỉ tải RSC ⇒ handler navigation không bao giờ lưu được HTML (bug preview 2026-10-31, đã sửa `3fc8bc1`).
- Đăng xuất màn quét: sau khi xác nhận hiện lớp phủ "Đang đăng xuất..." (portal, `onBeforeSignOut`). Test preview PASS 2026-10-31.
- Khởi động offline: `readCachedSessionUser()` / `isBrowserOffline()` (`src/lib/auth.ts`). `dashboard/layout.tsx` CHỈ trên
  màn quét: offline ⇒ dùng `erp_user`, không redirect/không xoá; interval/focus/SIGNED_OUT/nhánh session null bỏ qua khi
  offline; bootstrap quá 20s vẫn pending ⇒ dùng cache; sự kiện `online` ⇒ full hydration (rule 09). Trang khác không đổi.
  `confirm/page.tsx` bootstrap: offline hoặc lỗi mạng + có cache ⇒ chạy bằng cache; tên ca lấy `pack.shiftNames`.
- Chức vụ header = `maintenance_staff.chuc_vu_chinh_quyen || chuc_vu` (KHÔNG hard-code; "Trực ca" chỉ là dự phòng),
  hiện đúng nguyên văn (bỏ `uppercase`), cache `localStorage confirm_chuc_vu:{userId}`.
- Header màn quét: bấm tên/avatar ⇒ menu "Về trang chính" (khoá khi offline) + "Đăng xuất". Đăng xuất dùng chung
  `logoutWithConfirmQueueCheck` (`src/lib/confirm-logout.ts`, cả layout): còn hàng đợi ⇒ hỏi; offline ⇒ thêm cảnh báo.
- Rủi ro: tab cũ quá 2 lần deploy khi offline ⇒ lỗi nạp chunk; WebView Telegram/Zalo không có SW (chỉ GĐ-A);
  iOS Safari quota ~50MB + xoá dữ liệu site (cả IndexedDB) sau 7 ngày không dùng nếu không cài PWA; mạng "giả có"
  + token hết hạn vẫn có thể về /login (không sửa `refreshSessionOnce` toàn app).

## 4.22. Bọc / Pallet SX / Thảm theo cấu hình nhà máy (2026-11-08, chờ test tay)
Danh sách bọc, pallet sản xuất, thảm ở Thành phẩm, màn quét QR (cả offline — gói có `packaging`), Dự đoán số lô,
Thay bọc (server kiểm theo cấu hình), Xuất hàng đọc bảng `product_packaging_types`. Bọc mặc định = mục
`is_default` (trước: phần tử thứ 2). Thảm lưu chuẩn "Cũ"/"Mới" (`normalizeTham`). Chi tiết: rule 11 mục cuối.

## 4.23. Chủng loại / loại bành / lô tròn theo cấu hình nhà máy — GĐ2 (2026-11-08, chờ test tay)
Bảng `product_grade_types` thay hard-code `getLoaiBanhConfig/Options/getLoaiCSRByDayChuyen` (đã xoá bản sao trong
`product/page.tsx` — nay là lớp bọc đọc `pageGradeConfig` nạp lúc bootstrap) và CASE 20→240/144 trong SQL. Lô tròn =
4 × bành/kiện. Dòng đã có lô dùng không sửa số được. Chi tiết: rule 11 mục "GĐ2".

## 4.24. Nắp pallet theo kiện + lũy kế trên F09 (GĐ3B, deploy 2026-11-09)
Nắp ghi theo kiện ở `lot_transactions.nap` (chỉ pallet Sắt đế gỗ/nhựa), cảnh báo banner khi lô > 2 nắp — chi tiết rule 11 mục
"GĐ3 phần B". F09 có khối "Lũy kế thành phẩm" (ghi chú, không kẻ bảng) góc phải dưới Tổng hợp: Chế biến / Thu mua / Tổng theo
(CSR, bành), cùng nguồn cột Nhập F12 (`loadProductionCumulative`).

## 4.25. Ghi chú "TM" tự điền cho lô thu mua + điền sẵn nắp khi quét bổ sung (2026-11-09, chờ test tay)
- Nguồn theo hậu tố dùng chung `src/lib/lot-source.ts` (`makeNguonResolver` — F12 cũng dùng, `suffixOfMaLo`,
  `defaultLotNoteForMaLo`, `THU_MUA_NOTE = "TM"`). Hậu tố có `suffixes.nguon` M/TM/"Thu mua" = thu mua.
- Lô MỚI hậu tố thu mua ⇒ ký hiệu KT (`lots.ghi_chu`) mặc định "TM": màn quét (ô Ghi chú chọn sẵn), Thêm phiếu tay (đổi hậu tố
  chỉ thay ghi chú khi ô trống / đang là mặc định của hậu tố cũ), và server `saveDraftKien` (ghi chú trống ⇒ "TM", phủ cả hàng
  đợi mất mạng vì ô ghi chú bị ẩn khi offline). Lô cũ 1m/2m/3m/26 đã có "TM", không backfill.
- Quét bổ sung kiện đã có nắp (`partial_kien`) ⇒ ô Nắp chọn sẵn nắp đang có của kiện (đã gửi → nháp → hàng đợi máy này;
  offline lấy `pack.lotNap`). Hàm gộp dùng chung `loadMergedLotNapState` trong `confirm/page.tsx` (cũng dùng cho banner > 2 nắp).

## 4.26. Lũy kế F09 tách theo bọc (2026-11-10, chờ test tay)
`loadProductionCumulative` nay gom theo (CSR, loại bành, BỌC, nguồn) — `ProductionCumulativeRow.boc`. F09: mỗi (CSR, bành) có
sản xuất trong ngày in mỗi bọc có trong năm thành 1 nhóm ("CSR10 · bành 35 kg · Bọc nhãn 0,04 VRG CSR10"), ≥ 2 bọc thêm dòng
"Tổng các bọc". Bản cứng F09 đã lưu trước đó giữ nguyên.
- Cập nhật 2026-11-10 (chờ test tay): lũy kế F09 theo **bọc LÚC SẢN XUẤT** — `computeStock` thêm `sxKg/sxThangKg/sxNamKg` (không cộng/
  trừ Thay bọc; `nhap*`/`tonKg` của F12 không đổi) + `thayBocYear`. `loadProductionCumulative` trả `{ rows, notes }`; F09 in ghi chú
  "Thay bọc trong năm …" và dòng "– Tồn ĐK dd/mm/yy *" cho dòng `product_opening_stock.tinh_luy_ke = true` chốt NĂM TRƯỚC (migration
  `20261120_product_opening_stock_luy_ke.sql`, chạy tay; tick ở Cài đặt → Tồn đầu kỳ thành phẩm, cột "Tính lũy kế SX năm sau").
  Kiểm bằng code thật 31/10/2026: trơn lúc SX 732,060 t, nhãn chế biến 9.284,415, thay bọc 7.092 bành, tổng 10.031,595 (+0,770 khi tick
  dòng 31/12/2025 "Sản xuất bù 22 bành lô 54m" ⇒ 10.032,365).

## 4.27. Tab "Nhân sự ca" ở chi tiết lô (C2b Truy vết, 2026-11-25, chờ test tay)
Trang `/dashboard/product/lot/[id]` có tab "Nhân sự ca" + thẻ "Ca sản xuất": ai làm việc gì, xe nào trong các ca đã làm ra lô
(theo phiếu điểm danh ca). Chi tiết + quyền: rule 31 mục "C2b".

## 4.28. Phải điểm danh Ca trước khi quét thành phẩm (2026-11-26, chờ test tay)
Lưu tạm kiện bị từ chối khi phiếu điểm danh Ca sản xuất (ngày + ca + dây chuyền) chưa có người; Hub có banner + khoá nút quét.
Mất mạng không chặn. Chi tiết: rule 31 mục "Sửa sau test A2".

## 4.29. F09 tách nguồn NT/TM + bảng tổng hợp mẫu tp.png (GĐ5 khắc phục, 2026-11-30, chờ test tay)
- Mỗi dòng lô F09 có `nguon` (`ShiftReportLotRow.nguon`) = mã ngắn theo hậu tố mã lô (`suffixOfMaLo` + `makeNguonResolver` →
  `nguonShortCode` trong `src/lib/lot-source.ts`: Công ty/Chế biến → NT, Thu mua → TM, Gia công → GC, Thanh lý → TL). Mỗi ca có
  `tongTheoNguon`; ca có ≥ 2 nguồn ⇒ dưới dòng "Tổng" in "– NT", "– TM"… (nền nhạt).
- Khối "Tổng hợp" + "Lũy kế thành phẩm" cũ ĐÃ THAY bằng 1 bảng theo mẫu `cung_cap_dl/tp.png` (`renderSummaryTable` trong
  `shift-report-pdf.ts`): Loại thành phẩm "CSR10 - <mã bọc> - 35kg" | Chế biến trong ngày | Lũy kế tháng | Lũy kế năm, mỗi kỳ
  NT, TM (+ GC / TL / nguồn lạ CHỈ khi có số) + Tổng, kg kiểu `9,725,940`; dòng Tổng đậm; ô trống khi cả kỳ không có số; Tồn ĐK
  được tick cộng vào NT năm kèm "*". Chân bảng: ghi chú Thay bọc / Tồn ĐK bên trái, "Tính đến hết ngày dd/mm/yyyy" bên phải.
  Nguồn số = `data.cumulative` (`loadProductionCumulative`, bọc LÚC SẢN XUẤT). Không tính được lũy kế ⇒ giữ bảng "Tổng hợp" cũ
  (`renderLegacyGroupTable`). `data.byGroup` vẫn dựng (F11 dùng).
- Mã bọc: `bocItemCode` (`src/lib/product-packaging.ts`) — mục bọc của Quy cách đóng gói TP có tên (thay {CSR}) trùng chuỗi bọc
  ⇒ mã vật tư đã gắn; nhiều mã ⇒ giữ mã mà mọi từ trong tên vật tư (bỏ "Bọc", "PE") có trong chuỗi bọc. Không xác định ⇒
  `shortBocLabel`. Kiểm DB thật: "Bọc nhãn 0,04 VRG CSR10" → B004VC10, "Bọc PE 0,04 VRG Green CSR10" → B004VRC10, "Bọc trơn
  0,04" → B004K. Server tra trong `loadShiftReportData` → `data.bocCodes`.
- Bản cứng F09 đã lưu bất biến; bản mới khi ngày khoá đủ ca. Thứ tự dòng: CSR → mã bọc (chữ cái) → bành.
- Cập nhật 2026-11-30 (sau test GĐ5, người dùng chốt): dưới dòng "Tổng" mỗi ca in 1 dòng cho MỖI TỔ HỢP CSR · mã bọc · bành ·
  nguồn (vd "– CSR10 · B004VC10 · 35 kg · NT"), chỉ khi ca có ≥ 2 tổ hợp — thay dòng "– NT / – TM" cũ (`sumCaByCombo`,
  `bocLabelOf` trong `shift-report-pdf.ts`). `tongTheoNguon` vẫn có trong dữ liệu nhưng PDF không in. Bản cứng cũ bất biến.
- Sau test GĐ8 (2026-11-30, chờ test tay): ca CHỈ 1 tổ hợp ⇒ dòng Tổng ghi luôn tổ hợp "Tổng CSR10 · B004VRC10 · 35 kg · TM"
  (ô gộp 2 cột); dòng tổ hợp (≥ 2) KHÔNG còn "– ". Nhãn tổ hợp + cột Bọc của dòng lô luôn 1 dòng — co chữ theo bề rộng ô
  (`fitFontSize`, 7,6 → tối thiểu 5 pt, overflow visible).

## 4.30. Đợt 2 GĐ2 — Chuyển ngăn dự kiến + vá quyền màn Dự đoán / quét QR (2026-12-02, chờ chạy migration 20261236 + test tay)
- Migration `20261236_lot_prediction_bulk_transfer.sql` (**chạy tay TRƯỚC deploy**): `lot_prediction_ngans_used_kg()` (sức chứa SQL =
  thật + dự kiến + giữ chỗ, PHẢI khớp `computeNganCapacities` — kiểm bằng `scripts/check-prediction-capacity.mjs`),
  `lot_prediction_assert_ngan_capacity()` (110% trong khoá), RPC `transfer_predicted_kiens_ngan` (chuyển dải kiện, mỗi nhóm thông số
  tạo 1 "đợt chuyển ngăn" ở ngăn đích: `lot_prediction_batches.transfer_group_id / transfer_from_ngan_id / transfer_reason`, kiện trỏ
  `kien_X_batch_id` sang đợt đó ⇒ in lại tem theo đợt), `update_predicted_lot_kiens` (sửa lô ở Lịch sử: chặn kiện đã SX / có nháp, ghi
  nhật ký `nguon = sua_lo`), `swap_predicted_kien_ngan` kiểm 110% trong khoá, `submit_confirm_draft_batch` (chép 20261213 + kiện chưa có
  bành mà nháp ≠ ngăn kế hoạch ⇒ ghi theo ngăn kế hoạch, trả `ngan_doi_tu`; ngăn phải Chờ/Đang SX trừ admin; CHỈ service_role).
  `lot_prediction_ngan_changes` thêm `transfer_group_id`, `reason`, `nguon` (doi_ngan | chuyen_ngan | sua_lo).
  Mọi `CREATE OR REPLACE submit_confirm_draft_batch` về sau chép từ 20261236.
- Phần tính sức chứa + tra cứu dùng chung chuyển sang `predict/prediction-server.ts` (KHÔNG "use server" — trước đây là server action
  nhận factoryId tuỳ ý). Mọi server action `predict/actions.ts` nhận access token: xem = `product.predict_view|predict_manage`, tạo /
  sửa / chuyển / in lại = `predict_manage`, Hủy lô / Xoá đợt / Mở lại ngăn đã đóng = admin. Đợt chuyển ngăn không xoá được; đợt có kiện
  đã chuyển / nối tiếp sang đợt khác cũng không xoá được.
- Màn quét QR: `loadDrafts / deleteDraft / submitConfirmDraftBatch / loadShiftHistory` nhận token (bỏ userId / isAdmin client gửi);
  `savedOffline` chỉ được tin khi `queuedAt` (giờ quét trên máy) cách lúc gửi ≥ 30 giây và ngày SX ≤ hôm nay. Lô dự đoán Hủy không còn
  là dự kiến (`resolveKienForConfirm`, `saveDraftKien`, `markLotPredictionRealized`). `saveDraftKien`: kiện chưa có bành mà ngăn gửi lên ≠
  ngăn kế hoạch ⇒ mục mất mạng / "Chưa kiểm tra" tự ghi theo ngăn mới (hàng đợi hiện "Lô X kiện D: đã chuyển ngăn N12 → N11"); đang có
  mạng ⇒ báo "quét lại tem". Kiện đã sản xuất hiện ngăn của CHÍNH kiện (giao dịch gần nhất), không phải `lots.ngan_id` (P4); kiện vừa
  chuyển hiện badge "Đã chuyển ngăn N12 → N11".
- Đổi ngăn khi quét QR (`loadSwapCandidateNgans`) nay gồm cả ngăn chưa từng dự đoán (Chờ/Đang SX, còn nguyên liệu).
- UI `predict/page.tsx`: banner forest + 3 tab "Tạo dự đoán" (2 cột 65/35, thẻ Xem trước sticky) · "Chuyển ngăn dự kiến"
  (`_components/transfer-panel.tsx`: ngăn nguồn → ma trận Lô × A–D, Shift chọn dải, bấm mã lô chọn tới hết, "Gợi ý điểm cắt" vừa 110% →
  ngăn đích (% trước → sau) → lý do bắt buộc, tick "Chuyển luôn nháp", tick "Đóng dự kiến ngăn nguồn" → kết quả + In lại tem) ·
  "Lịch sử dự đoán" (FilterBar: ngày, ngăn, CSR, loại đợt; `enterprise-table` + dòng xổ lô × ngăn từng kiện; "Tải thêm" 50 đợt/lần;
  khối "Ngăn đã đóng dự kiến" thu gọn + tìm, "Mở lại" chỉ admin; ngăn vừa mở lại không tick sẵn "đóng dự kiến").

## 4.31. GĐ4 ký số F11 / F12 + dấu bảo chứng F09 (2026-12-06, chờ chạy migration 20261246 + test tay)
Người dùng chốt: CHỈ F11, F12 ký số 2 bước Người lập (10, ký) → Giám đốc (20, phê duyệt); F09 KHÔNG ký — dấu duyệt trên bản
cứng là dấu XÁC NHẬN BẢO CHỨNG "✓ Phiếu được xác nhận nhập kho bởi {người phê duyệt ca cuối} dd/mm/yyyy hh:mm:ss", bấm vào
mở `/dashboard/product/day/<ngày>` (thẻ "Bảo chứng bản cứng F09": người xác nhận, người lưu, SHA-256). Bản cứng cũ bất biến.
- Sổ cấu hình phiếu hệ thống `src/lib/system-report-sign/registry.ts` (vai trò ký / thứ tự / nhãn) + helper vẽ khối ký cuối phiếu
  `pdf-block.ts` (`drawSignatureBlock` chia N cột, `rememberSignBoxes` / `signBoxesOf` gắn toạ độ vào doc). Thêm biểu mẫu mới =
  1 mục registry + 1 lần gọi helper. Vị trí khác chuẩn: để sau (mau_vi_tri khoá `system:<loai>`).
- F11 (`lot-report-pdf.ts` `renderLotReport`) / F12 (`daily-report-pdf.ts`, phép thử 1 trang tính cả khối ký) có khối ký.
  Bản cứng F11/F12 tạo sau GĐ4 lưu `product_shift_report_snapshots.sign_boxes`; bản cũ NULL ⇒ không ký (admin hủy phê duyệt
  1 ca rồi phê duyệt lại để tạo bản mới).
- Migration `20261246_product_report_signing.sql` (chạy tay TRƯỚC deploy): cột `sign_boxes` + bảng nối
  `product_report_sign_requests` (snapshot ↔ yeu_cau_ky, trang_thai cho_ky|tra_ve|da_ky|huy, 1 dòng hiệu lực / bản cứng).
- Lõi bản cứng tách `confirm/report-snapshots-core.ts` (KHÔNG "use server": computeDayLocks, loadCurrentSnapshots) — dùng chung
  server action + route ký.
- Route `api/product/report-sign` (GET trạng thái ngày), `/approvers`, `/submit` (quyền `product.report_daily`; PDF = bản cứng tải
  từ bucket, khung ký = sign_boxes; maHoSo `F11-ddmmyy`, trùng thì `/2`), `/cancel-day` (admin; gọi sau `product_unlock_shift`
  ở ShiftLockModal ⇒ huỷ yêu cầu đang chạy, yêu cầu đã ký giữ nguyên). Đồng bộ `syncProductReportFromSigning` ở sign-field /
  return-request / cancel-request. modun `product`, loai `product_f11|product_f12` (labels, file-url quyền `product.view`, notify
  tóm tắt, `ky/[id]` nút Đóng → trang ngày, chuông `getProductTasks`).
- Trang ngày: tab F09 | F11 | F12 | Danh sách lô; tab F11/F12 nhúng file ký (nếu có) hoặc bản cứng; thẻ "Ký số" + Gửi ký /
  Mở màn ký / Xem file ký (`ProductReportSignDialog`). Thanh `DailyReportPreviewBar`: F11 và F12 mỗi phiếu Xem · Tải · Ảnh riêng,
  nút "Tải bản gộp", link "Ký số F11 / F12 ở trang ngày".
- Sau test (2026-12-06, chờ chạy migration 20261247): dòng ngày Thành phẩm có chip "F11 / F12 chờ ký · đã ký · trả về · chưa gửi ký"
  (đã phê duyệt đủ ca) → trang ngày `?tab=F11|F12`; con mắt "Xem / ký báo cáo ngày"; hộp Phê duyệt ca + thanh xem trước có nút ký.
  Dấu bảo chứng F09 bản cứng mới trỏ trang xác thực CÔNG KHAI `/xac-thuc-ban-cung/<verify_token>` (API
  `/api/public/snapshot-verify/[token]`: người xác nhận, thời điểm, SHA-256, còn hiện hành, nút so khớp file). `verify_token` sinh
  ở trình duyệt trước khi dựng PDF, lưu ở `product_shift_report_snapshots.verify_token`.

## 4.32. Trang ngày — xem đủ F09 / F11 / F12 + lập Báo cáo ngày tại tab (2026-12-07, chờ test tay, không migration)
- F09: ngày đã phê duyệt đủ ca có bản cứng ⇒ ai có `product.view` xem / tải / chia sẻ được (trước chỉ quyền tạo TP / quét / phê
  duyệt ca). Chưa có bản cứng ⇒ quy tắc cũ (`REPORT_SHIFT_PERMISSIONS` dựng sống, khoá đủ ca thì tự lưu bản cứng).
- Tab F11 / F12 chưa có bản cứng: người có `product.report_daily` thấy BẢN XEM TRƯỚC (`buildDailyPreviewBytes`, dầu DO = gợi ý xuất
  kho DO750K, không lưu); ngày đã phê duyệt đủ ca ⇒ ô dầu DO (`DailyReportInputForm`) + "Tạo phiếu" ngay trong tab ⇒
  `buildDailyReport(draft, inputs, { openTab: false })` lưu bản cứng F11/F12/F11_F12 ⇒ tab chuyển bản cứng, có "Gửi ký". Không có
  quyền ⇒ câu hướng dẫn. Bản cứng F11/F12 lưu xong tự sang Thực hiện hồ sơ ISO (rule 20 mục GĐ5).
- Link dấu bảo chứng luôn trỏ domain production (bản cứng ở localhost vẫn ghi DB production) — test localhost mở tay
  `http://localhost:3000/xac-thuc-ban-cung/<mã>`; 404 trên production nghĩa là trang chưa deploy.
- Sau test GĐ5 (2026-12-07, chờ test tay): "Tải PDF" / "Chia sẻ ảnh" (thẻ hành động + header) theo TAB đang xem — F09 như cũ,
  F11 / F12 = file ký hiện tại → bản cứng → bản xem trước (chỉ người có `product.report_daily`) (`resolveTabPdf`); tab "Danh sách
  lô" không có 2 nút. Nhãn nút ghi rõ phiếu ("Tải PDF F11").


## 4.33. Hộp "Báo cáo ngày" F11/F12 gửi ký tại chỗ + giao diện thoáng (2026-12-07, chờ test tay, không migration)
- `DailyReportPreviewBar` (prop `signNgay` thay `signHref`): mỗi phiếu 1 thẻ (mã + tên, Xem · Tải · Ảnh, rồi "Gửi ký F11/F12" mở
  `ProductReportSignDialog` lồng z-[60] ngay trong hộp; đã gửi ⇒ chip Chờ ký / Bị trả về / Đã ký + "Mở màn ký"). Tải bản gộp ở cuối.
- Dòng bản cứng ghi "Bản cứng ngày đã khoá đủ ca · lưu lúc … · bởi <người lưu>" (người LƯU, không phải người ký).
- Người lập F11/F12: `loadReportApprovers` scope `nmcb_staff` = nhân viên NMCB (loại công nhân) ∪ Ban giám đốc; mặc định người đang
  thao tác; Giám đốc mặc định `mac_dinh_ky`. Áp cả approvers + submit.
- Sau test 2026-12-08 (chờ test tay): bản cứng F11/F12 tạo trước GĐ4 (`sign_boxes` NULL) ⇒ nút "Lập lại bản cứng có khung ký"
  (hộp Báo cáo ngày + thẻ Ký số trang ngày, quyền `product.report_daily` | admin) — `rebuildSignableDaily` dựng lại từ dữ liệu
  hiện tại, dầu DO + ghi chú lấy từ bản cũ, lưu bản mới; server (`canSupersedeUnsignable` trong `report-snapshots.ts`) chỉ cho
  thay F11/F12 chưa có khung, F11_F12 khi cũ hơn F11/F12 hiện hành. Bản cũ giữ làm lịch sử.

## 4.34. F09 tách 2 phiếu Mủ tạp / Mủ nước (2026-12-12, chờ chạy migration 20261268 + test tay)
- Người dùng chốt: F09 = 2 phiếu riêng theo dây chuyền (lô `lots.day_chuyen`, thiếu ⇒ `dayChuyenForCsr`); F11 / F12 GIỮ CHUNG.
- `loadShiftReportData(..., { dayChuyen })` lọc giao dịch + lũy kế theo CSR của dây chuyền; `{ linesOnly: true }` chỉ trả
  `dayChuyens`. PDF ghi "Dây chuyền: …" ở ô Ngày, tên file `phieu-bao-thanh-pham-mu-tap|mu-nuoc-<ngày>.pdf`.
- Bản cứng: `product_shift_report_snapshots.day_chuyen` (migration `20261268_product_f09_day_chuyen.sql`, chạy tay TRƯỚC deploy).
  `loadCurrentSnapshots` trả `rows` (F09 = CHỈ bản gộp cũ day_chuyen NULL) + `f09ByLine`; `DayLockState.f09ByLine`. Ngày đã có
  bản F09 GỘP cũ ⇒ giữ bản đó cho cả 2 dây chuyền, không lập thêm. Mỗi bản F09 theo dây chuyền ⇒ 1 phiếu hệ thống ISO
  (`registerGeneratedRecord` có `dayChuyen`).
- `report-bundle.ts`: `loadShiftReport(fid, ngay, dc)`, `resolveShiftReport / openShiftReport(fid, ngay, dc)`, `loadShiftReportLines`.
  Hub màn quét + danh sách Thành phẩm: ngày có cả 2 dây chuyền ⇒ chọn "F09 Mủ tạp / Mủ nước"; "Kết thúc ca" in phiếu của dây
  chuyền có kiện quét gần nhất. Trang ngày: tab F09 có chọn dây chuyền; modal Phê duyệt ca liệt kê bản cứng từng dây chuyền.

## 4.35. Sửa sau test F09 (2026-12-13, chờ chạy migration 20261270 + test tay)
- Trang Thành phẩm có 2 tab Mủ tạp | Mủ nước (`filterDC`, mặc định Mủ tạp, `?dc=Mủ nước`; bỏ ô "Tất cả dây chuyền"); quét QR lô của
  dây chuyền kia ⇒ tự chuyển tab.
- Màn quét / tra cứu nhãn / modal đổi ngăn: kiện Mủ nước đổi chữ "ngăn" → "hồ" (Khmer "ផ្លង់" → "អាង") qua `tUnit` / `tankWording`
  (`confirm/i18n.ts`) — thêm khoá *Ngan* mới thì gọi `tUnit` ở chỗ dùng.
- Ô "Ghi chú" khi quét nhớ 5 ghi chú gần nhất theo tài khoản (`localStorage confirm_note_recent:{uid}`), chip chạm = điền, × = bỏ.
- Trần hồ Mủ nước 105% QK (dự đoán + quét + RPC gửi nháp) — `LATEX_TANK_CAP_RATIO` (`product-prediction-3tier.ts`) khớp SQL 20261270.
- PDF chi tiết lô: dòng `lots.ghi_chu` ghi "Mã nguồn gốc". F11 / F12 giữ cột "Ghi chú" theo mẫu giấy ISO.

## 4.36. Sửa sau test Mủ nước 2026-12-16 (Đợt 1, không migration)
- Dự đoán số lô → Lịch sử: đổi dây chuyền xoá danh sách ngay + bỏ phản hồi của lượt tải cũ (`histSeqRef`) + lọc thêm ở
  client theo `day_chuyen` của đợt (`lineBatches`) — trước đây tab Mủ nước hiện thoáng đợt ngăn Mủ tạp. Dữ liệu đợt không lệch.
- Kết thúc ca (màn quét): dây chuyền của lần kết thúc ca tính TRƯỚC (`resolveEndShiftLine`: kiện quét gần nhất → nháp mới
  nhất → dây chuyền đầu tiên), dùng chung cho cảnh báo nháp chưa gửi, lô dở dang và F09. `checkIncompleteLotsForDay(…,
  dayChuyen)` chỉ giữ lô đúng dây chuyền (`lots.day_chuyen || dayChuyenForCsr`), mỗi dòng `02cs/26 · 35 kg · CV50 — Kiện C, D`.
- Màn quét nhanh hơn (đo bằng `scripts/measure-confirm-lookup.mjs`, mỗi request ~210 ms từ máy văn phòng): tra kiện
  1,6 s → 0,45 s; danh sách hồ 1,15 s → 0,44 s; cảnh báo lô dở dang 0,9 s → 0,23 s. Cách làm: ngăn đã biết tra cùng vòng
  với giao dịch; `loadLatexTankBalancesServer` 3 truy vấn song song, giao dịch join `lots(ma_lo, loai_csr)` (bỏ 2 vòng tuần
  tự); `loadGradeConfigWith` 2 truy vấn song song; `loadGradeConfigServer` cache 60 giây theo nhà máy (sửa Quy cách chủng
  loại có hiệu lực ở màn quét sau ≤ 60 s); danh sách ngăn/hồ chọn tay tải nền, form hiện ngay. Kết quả tra giống hệt bản cũ.
- F09: cột Loại CSR 15 → 19 mm (tổng vẫn 182 mm), cột Lô số + Loại CSR co chữ luôn 1 dòng. Bản cứng cũ bất biến.
- CHƯA LÀM (đã chốt với người dùng): Đợt 2 chặn ngày SX lùi (chỉ admin nhập bù, mốc 05:00) và Đợt 3 gửi kiện theo công suất
  — `.claude/plans/ban-giao-man-quet-dot2-3-2026-12-16.md`.

## 4.37. Lò sấy Mủ tạp + F05 / F13 (test ĐẠT, đã gộp `main` 2026-12-29; migration 20261280 → 20261286 đã chạy)
Đặc tả đầy đủ + test tay: `.claude/plans/ban-giao-lo-say-buoc3-2026-12-24.md`. Màn quét → 🔥 Lò sấy.
- Engine THUẦN `src/lib/dryer/` (`pacing.ts` giờ ra lò / phân bổ / chốt ca, `ops.ts` thao tác, `commit.ts` gói ghi); máy chủ `confirm/dryer-actions.ts` áp lại
  đúng engine rồi ghi bằng RPC `dryer_commit` (chống ghi đè bằng `version`). Sửa quy tắc thì sửa engine + `scripts/check-dryer-pacing.mjs`, không viết lại ở
  UI / SQL. Mọi `CREATE OR REPLACE dryer_commit` về sau chép từ `20261296_tham_theo_kien.sql`.
- Mủ tạp CHỈ gửi kiện và chốt ca ở lò (máy chủ từ chối đường cũ, trừ admin). Kiện "Lưu tạm" của ca đang chạy tự vào lò, tự gửi khi thùng cuối đã ra + thùng kế
  đã ra + lô đã KT thiết bị; `lot_transactions.quet_luc` = giờ ra lò. Mủ nước giữ "Gửi tất cả" + "Kết thúc ca".
- 1 thùng chứa nhiều lô / chủng loại, mỗi kiện chỉ tính đúng số bành của nó (10 CSR10 + 2 CSR20 + 2 ngoại lệ = 14, KL/vỉ theo 14; dư tự sang thùng kế).
- Giao ca 2 bước (2027-01-01, chờ chạy migration 20261294 + test; THAY cách "Kết thúc ca" 1 tấm và quy tắc "chỗ giữ" cũ): `handOver` giao lò ngay ở trọn thùng, rồi `countShift` nhập
  kiện cuối + số bành. Giữa 2 bước là `DryerState.pend`: kiện ca trước giữ shiftIdx cũ và vẫn tự xếp thùng (`isLive`), KHÔNG kiện nào gửi (`held`), ca sau chưa giao ca được.
  Số lệch chia ĐỀU: mỗi thùng thêm / bớt 1 bành từ thùng cuối lùi dần (`respread`, tối đa 18/thùng; thùng trực ca tự đặt số bành đổi sau cùng), kiện trước tự đủ 36, kiện dở + kiện dư sang đầu hàng ca sau đứng tên trực ca sau; lệch quá `COUNT_ASK_BANH` = 36 thì hỏi lại 1 lần.
  Tấm Giao ca KHÔNG hỏi số bành (người dùng chốt 2027-01-02): giao ngay, thùng kế là #01 của ca sau; kiện cuối + số bành nhập sau ở thẻ vàng (`CountSheet`), điền sẵn theo lò đếm, chưa KT thiết bị thì
  nhập KT ngay tại đó. Số nhập là của CẢ kiện, không phải riêng thùng cuối (`CountNote` nói rõ). `lastKienMax`: kiện trước chưa thể đủ thì kiện sau bị khoá.
  Mọi chỗ lọc kiện theo ca phải dùng `isLive` (gồm ca chờ nhập số), không so `shiftIdx` với ca đang chạy: từng làm mất kiện khi đọc lại từ DB. Kiểm bằng ca 61 (đi qua `ovenKiens`).
  Giao tại thùng kế chưa ra: chỉ khi còn ≤ `handOverEarlyMax`. Sau khi bấm Xong, sửa số bành ở Thành phẩm.
- Tắt lò trễ: giao tại thùng `cut` đã qua ⇒ `haltAfter` bỏ các thùng app đếm dư. Ca sau không nhận mà nghỉ = `close_wait`. Ca chưa nhận lò thì kiện của ca đó chưa gửi.
  Kiện ĐÃ gửi mà số thật khác ⇒ `DryerCommit.fixes` sửa giao dịch trong `dryer_commit`; 0 bành = rút khỏi Thành phẩm, trả lại nháp. Hình lò luôn chừa 2 thùng ngoài cửa (Nguội, Ép).
- Số bành / thùng bước 0,5 (bành vắt 2 thùng); bành của kiện luôn nguyên. "Thùng vừa ra" (`justOut`) chỉnh đồng hồ, "Cho ra ngay" (`pushOut`) có lý do, in ở Ghi chú phiếu.
- Phiếu lò đi theo Thành phẩm lúc ĐỌC (`followShifts`, `src/lib/dryer/product-follow.ts`); bản chụp `dryer_shifts` không đổi, bản cứng cũ giữ làm lịch sử.
- Hình lò vẽ theo `stepPhase`: sấy thì đứng yên, xích quay thì chạy dần qua cửa lò cố định (ít nhất 5 giây). Giờ ra vẫn tính bằng `exitAt`.
- Nhận lô bằng `key` / `lo_key` = chủng loại + mã lô có năm (`lotKey`); `lo` chỉ để hiển thị. KT thiết bị đúng 1 lần / 1 lô, xuyên ca, không giới hạn ngày. Kiện
  đầu lô vắt 2 ca: ca ra nhiều bành hơn kiểm (bằng nhau ⇒ ca trước), kiểm ngay trong tấm Kết thúc ca.
- F09: giờ Hoàn thành + thứ tự lô / ca theo `quet_luc ?? created_at` (giờ ra lò; Mủ nước = giờ quét).
- Thao tác lò (dừng / chạy, thùng, bù giờ, KT thiết bị, kết thúc / nhận ca): chỉ người được phân công ca đang chạy, người đã quét kiện của ca, GĐ / PGĐ nhà máy, admin; xoá kiện: chỉ
  người quét, GĐ / PGĐ, admin. Quy tắc duy nhất ở `src/lib/dryer/access.ts` (`denyOp`), máy chủ + màn hình cùng dùng.
- Ngưng lùi "sau thùng k" = k đã ra, k+1 đủ 1 lượt mới ra. MẤT ĐIỆN: thời gian cúp vẫn tính là sấy cho thùng sắp ra (`powerBack`, `DryerAdjust.power`), đủ giờ ⇒ trực ca bấm tay cho ra.
- Trang Thành phẩm: GĐ / PGĐ sửa thông tin kiện qua lò bằng form chung `confirm/edit-entry-modal.tsx`; admin giữ form riêng.
- 1 lượt = thời gian sấy + xích quay (`DryerDry.pushMs`, đồng hồ lò đếm lại khi xích dừng); trực ca đổi số giây ở nút xích, áp từ thùng kế. Lệch lò thật ⇒ "#N vừa ra NGAY BÂY GIỜ" (`DryerState.adjusts`, in Ghi chú F05).
- Huỷ ca (RPC `dryer_cancel`, nháp không mất): khi chưa có thùng ra lò; đã ra thùng thì chỉ quản trị viên / GĐ / PGĐ và ca không còn kiện nào (migration 20261289).
- Kiện đã gửi bị xoá ở Thành phẩm (`sent_at` có, `transaction_id` trống) tự rời lò; đọc kiện của phiên lò LUÔN qua `ovenKiens` (`src/lib/dryer/config.ts`).
- Chạy lò không hỏi ca: theo kiện mình vừa Lưu tạm, chưa có thì ca ở màn quét.
- Quyền sửa thông tin kiện (đang ở lò lẫn đã gửi): người quét tới khi KẾT THÚC CA (`dryer_shift_is_closed`), Giám đốc / Phó giám đốc nhà máy (`product_is_plant_director`) tới khi
  ca phê duyệt, admin cả sau phê duyệt, người khác chỉ xem; bọc / thảm (cả lô), pallet (cả kiện) chạm ca đã kết thúc thì xét theo ca đó. RPC `shift_update_lot_transaction_info`
  (đã gửi), `dryer_edit_kien` (đang ở lò) — về sau chép từ 20261286. Kiện đã gửi sửa Ca, Bọc, Pallet, Nắp, Chỉ thị, Thảm, Ghi chú (ngoại lệ DUY NHẤT của "đã gửi chỉ admin sửa",
  mục 4.12); số bành khoá, Ngày / Ngăn chỉ admin; ghi `lot_admin_edits`.
- F05 / F13: 1 phiếu = 1 ngày SX gom mọi lần chốt ca (bản chụp `dryer_shifts`), tab ở trang ngày (`?tab=F05`); bản cứng (`approval_snapshots`, khoá = ngày) + Phiếu hệ thống
  ISO chỉ khi mọi ca của ngày đã phê duyệt và lò không còn chạy ca nào của ngày đó. Số trực ca nhập in nghiêng.
- ĐỔI CA = tắt lò (không phải lý do dừng): chốt trọn thùng vừa ra, ~30 thùng mủ nằm lại, lần chạy sau đếm lại từ #01 và giữ giờ vào lò thật (`leftInOven`, `DryerState.left`).
  "Ra hết thùng, tắt lò" = lần sau lò trống. Dừng chờ ca sau nhận = lý do `cho_ca`.
- Màn quét / màn lò gọi máy chủ qua `scanApi` (`/api/product/scan`), KHÔNG gọi thẳng server action (Next chạy nối tiếp ⇒ chậm). Máy chủ Vercel ở `sin1` (`vercel.json`) cùng vùng Supabase.
- Bản lưu cũ trên máy chỉ để xem tới khi có số mới; thao tác lò kèm `shiftIdx` để máy chủ từ chối khi lò đã sang ca khác.
- Giao ca: chốt xong lò CHỜ ca sau bấm "Nhận ca" (`DryerState.wait`, `receiveShift`), chưa nhận thì chỉ dừng / chạy được; ca trước chọn lò vẫn chạy hay dừng chờ; ca nhận khai được
  lò đã ngưng lúc chờ. Thùng ra lúc chờ thuộc ca nhận.
- Số bành mặc định đổi từ 1 thùng trở đi (`capFrom`), thùng sửa riêng (`caps`) không đổi. Thùng đã chỉnh (`edited`) tô vàng nhạt.
- Kiện đang ở lò sửa ngay trên màn lò (bành, bọc, pallet, nắp, chỉ thị, thảm, ghi chú) qua RPC `dryer_edit_kien`; bọc / thảm là của cả lô; quyền như trên.
- F05 / F13 từ 20261290: số bành kiểm = 10% cộng dồn trong ca (`checkCount(before, banh)` / `boxCheckCount`, tính lúc in, không chụp); F05 có Ngăn lưu (mã đầy đủ), Tình trạng NL
  (`ngans.tinh_trang_nl` T | TB | D), Cốm (`dryer_box_qc.com` 1 cứng, 2 vừa, 3 mềm); bề dày tờ mủ MC2 / MC5 chỉ ở F13.
- Màn quét: kiện của ca đang chạy tự vào lò ⇒ rời danh sách chờ, hiện ở khối "Đang ở lò" (`ovenBrief`, `src/lib/dryer/live.ts`); lỗi đưa vào lò phải hiện ra, không nuốt.
- Màn xem trên điện thoại phủ kín màn hình, luôn nằm ngang: máy dựng dọc thì XOAY khung bằng CSS (`live.module.css` cuối file). Phóng toàn màn hình gọi trên `document.documentElement`,
  KHÔNG gọi trên khung (trình duyệt sẽ bỏ phép xoay). Trợ lý AI đọc lò qua `query_dryer_status` ← `src/lib/dryer/live-server.ts`.
- Màn xem `/dashboard/product/dryer` (quyền `product.view`, chỉ xem): `src/lib/dryer/live.ts` (thuần) + `product/dryer/`; `loadDryerLive` chỉ đọc, không gọi
  `syncDryer`. Đổi quy tắc ở `pacing.ts` ⇒ chạy thêm `scripts/check-dryer-live.mjs`.
- Mẫu nóng Po / Mo (2026-12-29, chờ test, migration 20261287): số thùng của mẫu SUY từ lô + kiện + số mẫu (`src/lib/dryer/sample-plan.ts`, `sample-server.ts`),
  tính lại sau mỗi lần lò ghi thay đổi, chốt khi kết thúc ca. Đổi quy tắc ở `pacing.ts` / F05 ⇒ chạy thêm `scripts/check-dryer-samples.mjs`. Chi tiết: rule 23 mục cuối.
- Lò Mủ nước (2026-12-29, nhánh `feature/lo-say-mu-nuoc`, chờ test): 2 lò chạy song song, mỗi lò 1 màn riêng, mọi hàm lò nhận `line`. Quy tắc riêng: rule 32 mục cuối. Mọi `CREATE OR
  REPLACE dryer_commit` nay chép từ `20261296_tham_theo_kien.sql`. Phiếu ↔ dây chuyền: `DRYER_SHEETS` (`src/lib/dryer/sheet-doc.ts`).
- Phiếu F07 cân ép bao gói cả 2 lò (2026-12-30, chờ test, migration 20261292): nhập ở tab 2 của tấm KT thiết bị, 1 lô 1 lần, bắt buộc. Quy tắc `src/lib/dryer/pack.ts`; số liệu ở `DryerGate.ep`,
  F07 lọc từ `dryer_shifts.f13`. `caoNhap` không có = số điền sẵn, KHÔNG phải số đo (phiếu in đứng, số trực ca nhập in nghiêng). Đọc lần KT thiết bị luôn qua `latestGates`.
- Thảm chọn ở màn quét theo TỪNG KIỆN (Cũ | Mới, điền sẵn theo kiện trước của lô), lưu `lot_transactions.tham` (20261296; NULL = theo `lots.tham`). Số lô thảm CHỈ nhập ở tab cân ép; F07 lấy
  loại thảm của kiện được KT thiết bị. `product_confirm_drafts.tham_lo` (20261295) không dùng. Mọi `CREATE OR REPLACE` submit_confirm_draft_batch / dryer_edit_kien / shift_update_lot_transaction_info / dryer_commit chép từ 20261296.
- Lưu tạm / sửa / xoá kiện ở màn quét cũng đi qua `scanApi`, KHÔNG gọi thẳng server action (trang mở trước khi cập nhật app sẽ gọi hỏng, hàng đợi kẹt "Chờ đồng bộ").
- Màn quét chỉ hiện 1 dây chuyền (`hubLine`), kể cả điểm danh và F09; thêm khối mới vào Hub thì phải lọc theo nó. Giờ lò chạy (`startedAt`) chỉ để ghi nhận, đồng hồ thùng tính từ `t0`.

## 4.38. Mủ ngoại lệ (NL) (2027-01-02, migration 20261298 đã chạy, chờ test production)
- Luôn bành 35 kg (kể cả đang ép 20 / 33,33 kg), bọc không nhãn, kiện 36, lô 144. `loai_csr = "Ngoại lệ"`, mọi chủng loại chung 1 lô, tách theo dây chuyền + hậu tố nguồn:
  `01NLT/27`, `01mNLT/27` (Mủ tạp), `01NLN/27` (Mủ nước). Quy tắc ở `src/lib/ngoai-le.ts`; máy chủ `product/predict/nl-server.ts`.
- Dây chuyền của 1 lô PHẢI lấy bằng `dayChuyenOfLot(lot)` (`product-lot-config.ts`), không dùng `dayChuyenForCsr`: chủng loại "Ngoại lệ" dùng chung 2 dây chuyền. Nguồn theo hậu tố đã bỏ
  đuôi NLT / NLN (`nlBaseSuffix`), không theo ngăn.
- Dự kiến: Dự đoán số lô → "Lô ngoại lệ (NL)", không chọn ngăn (`lot_prediction_batches.ngan_id` NULL, `kien_X_ngan_id` NULL), không trừ sức chứa, không giữ chỗ ngăn.
- Ghi bành CHỈ ở màn Lò sấy: chạm thùng → "Bành ngoại lệ (NL)" (`addNlBanh`: 1 nháp `dryer_manual` + op `manual`), ngăn + chỉ thị theo kiện chính của thùng, pallet theo kiện NL đang dở.
  Quét tem NL ở Hub bị từ chối kèm hướng dẫn. Lô đầy tự ẩn (`nlPickable`), lô dở năm cũ làm tiếp với mã cũ, không dán lại tem, lô mở mới năm sau đánh số lại từ 01 (người dùng chốt); sản lượng tính theo ngày nhập từng bành.
- Không nhắc lô dở dang với NL. F05 có cột Loại CSR ("10, NL"), cột lô ghi "13cs-B (13), 01NLT-A (1)". Xuất hàng / Kiểm nghiệm chưa nhận lô NL.
- Mẫu mã lô trong `submit_confirm_draft_batch` nay là `[A-Za-z]*`: chép hàm từ 20261296 thì phải sửa theo 20261298.
- Đợt 2 (2027-01-02, chờ chạy migration 20261299 + test): CSR5 (Mủ nước, chỉ bành 35 kg) làm y như NL, tab "Lô ngoại lệ, CSR5" ở Dự đoán, `loai_csr = CSR5`, mã thường (`01/27`). Kiểm bằng `isThuPham` (NL hoặc CSR5), KHÔNG
  chỉ `isNl`. Dòng L = L, 3L (thứ phẩm 5); dòng CV = CV50, CV60; `sameMainGrade`: 2 loại cùng dòng đều là chính phẩm, dự kiến theo hồ, cân đối F04 tính chính phẩm.
- Tấm thùng: nút Lưu ghi luôn bành NL / CSR5 đang chọn, ghi xong mới đóng, lỗi thì ở lại. Màn lò: 1 kiện NL / CSR5 = 1 thẻ gộp mọi thùng.
- F07 = lô ĐẦY trong ngày như F11 (`loadF07Lots`, `src/lib/dryer/f07-server.ts`), ghi ở ca làm đầy lô, ô trống = chưa nhập cân ép. NL / CSR5 không KT thiết bị: lô đầy thì nhập cân ép
  bằng op `pack` (dòng `dryer_gates` có `packOnly`, không lên F13).
