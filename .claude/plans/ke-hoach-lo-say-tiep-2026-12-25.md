# Lò sấy — việc phiên sau: chốt ca tự quét lại, KT theo số nhiều, liên kết mẫu nóng, màn máy tính, hướng Mủ nước

## Context
Bước 3–7 lò sấy Mủ tạp đã code (nhánh `feature/f05-lo-say`, commit `cec3d50`), migration 20261280 → 20261283 đã chạy. Người dùng trả lời 3 câu
hỏi treo, đổi cách chốt ca, yêu cầu xoá hẳn hạn chế mã lô, và hỏi về màn máy tính, Mủ nước, mẫu nóng ở Kiểm soát quá trình.
Các bảng `dryer_kiens / shifts / gates` hiện trống ⇒ đổi cấu trúc lúc này không phải chuyển dữ liệu cũ.

## Trả lời câu hỏi
**Hạn chế mã lô là gì?** Lò chỉ nhớ lô bằng chữ ngắn "12cs", không kèm chủng loại và năm. CSR10 và CSR20 đánh số riêng nên có thể cùng có "12cs". Khi đó
KT thiết bị lô 12cs CSR10 xong, lô 12cs CSR20 bị hiểu là đã kiểm ⇒ mất 1 lần kiểm và thiếu 1 dòng F13. Tôi quét 2.452 lô trong hệ thống: **chưa có cặp nào
trùng như vậy**, nên chưa gây sai. Sửa triệt để ở mục 1.4: nhận lô bằng đủ chủng loại + mã lô + năm, bỏ luôn giới hạn "30 ngày".

**Kế hoạch cũ có màn máy tính và Mủ nước chưa?** Chưa. Bản cũ chỉ ghi "cận cảnh cho máy tính" ở bản mẫu và "Mủ nước để sau". Nay lập ở Phần 3 và Phần 4.

**Mẫu nóng nối với lò thế nào khi mẫu đo TRƯỚC lúc trực ca quét?** Nối bằng **tem kiện**: người đo quét QR nhãn lô ngay lúc cắt mẫu, phiếu đo biết chắc lô + kiện, không
phụ thuộc trực ca đã quét ở lò chưa. Số mẫu cho biết lớp bành trong kiện. Số thùng app gợi ý theo dự kiến, khi lò có thùng thật thì tự cập nhật lại.
Đối chiếu dữ liệu thật: lô 2348 mẫu 10 ở thùng 43, lô 2349 mẫu 2 ở thùng 47 — tính theo quy tắc 14 mẫu cách nhau 4,3 thùng, khớp. Dữ liệu cũng có lỗi gõ
tay (thùng 8 ghi lô 2238, đúng ra 2338); quét tem sẽ hết lỗi này.

## Đã chốt
1. **KT thiết bị lô mới vắt 2 ca**: ca ra NHIỀU bành hơn của kiện đầu lô thì ca đó kiểm; bằng nhau ⇒ ca trước. Ca trước ra nhiều hơn ⇒ kiểm ngay trong tấm Kết
   thúc ca rồi mới chốt được. Ca trước ra ít hơn ⇒ về luôn, ca sau kiểm. Lô đã kiểm rồi thì không kiểm lại.
2. **F09** ghi theo giờ ra lò. Bản cứng cũ giữ nguyên.
3. **Sửa kiện đã gửi**: người quét + Giám đốc / Phó giám đốc nhà máy + admin.
4. **Chốt ca: ca nào chốt phần ca đó.** Ví dụ thùng #15 có 14 bành, ca A chốt 12 bành 2299cs-A; 2 bành còn lại KHÔNG tự chuyển. Ca B quét lại tem 2299cs-A, app
   biết còn thiếu 2 bành và tự gán vào phần trống của thùng #15.
5. **Mẫu nóng: 1 lô 14 mẫu**, mỗi lớp 6 bành, đánh số liền A = 1–3, B = 4–7, C = 8–10, D = 11–14:
   | Loại bành | Kiện A, C | Kiện B, D |
   |---|---|---|
   | 35 và 33,33 kg (36 bành, 6 lớp) | lớp 1, 3, 5 (bành 1–6, 13–18, 25–30) | thêm lớp 6 (bành 31–36) |
   | 20 kg (60 bành, 10 lớp) | lớp 1, 3, 6 (bành 1–6, 13–18, 31–36) | thêm lớp 9 (bành 49–54) |

   Số mẫu BẮT BUỘC nhập và phải thuộc đúng kiện: kiện A không nhập được mẫu 7.
6. **Màn máy tính**: xem + chạm chi tiết, KHÔNG điều khiển lò.

## Phần 1 — Phiên kế tiếp (rồi test, gộp `main`)
**1.1 Chốt ca tự quét lại** — `src/lib/dryer/pacing.ts` (`applyEndShift`, `endShiftPlan`, `layout`)
- Kiện chưa gửi bị vắt: gửi phần ca trước; phần còn lại thành **chỗ giữ** trong `pins` (`{ id: null, banh, due: <khoá lô-kiện> }`), không tạo nháp cho ca sau.
- Ca sau quét đúng lô-kiện đó ⇒ kiện tự nhận chỗ giữ trước, dư mới xếp tiếp. Quét muộn, sau các kiện khác, vẫn vào đúng chỗ. Số bành còn thiếu dùng sẵn
  `remainingBanh` của `computeKienLookup` (`confirm/kien-lookup.ts`).
- Màn lò ca sau hiện dòng vàng "2299cs·A còn 2 bành — quét lại" và thùng #15 ghi "chờ quét". Hết ca chưa quét ⇒ vào cảnh báo "bành chưa có kiện" như hiện nay.
- Giữ nguyên 1 trường hợp: ca trước chốt MUỘN, ca sau đã quét / kiện đã gửi vào Thành phẩm ⇒ vẫn chuyển sang ca sau, không bắt quét lại, không xoá sản lượng.
- `canCancelShift`, `compact`, F05 (thùng chia vẫn in ở cả 2 ca) theo cách mới.

**1.2 KT theo số nhiều** — `endShiftPlan.gate` chỉ chặn khi phần ca trước ≥ một nửa kiện; `applyOp("gate")` cho kiểm sớm trong trường hợp đó;
`EndShiftSheet` (`dryer/sheets.tsx`) có nút KIỂM TRA mở `GateSheet` rồi quay lại tấm chốt ca.

**1.3 F09 theo giờ ra lò** — `loadDayTransactions` + `loadShiftReportData` (`confirm/actions.ts`) dùng `quet_luc ?? created_at` cho giờ Hoàn thành, thứ tự lô và thứ tự
Ca 1 / Ca 2. Mủ nước theo đó hiện giờ quét thay giờ gửi.

**1.4 Mã lô đầy đủ** — `DryerKien.key` = `chủng loại|mã lô có năm`; `needsGate`, `gated`, chỗ giữ so theo `key`, `lo` chỉ còn để hiển thị. Tra lần KT cũ theo `key` khi kiện
mới vào lò, bỏ tìm 30 ngày (`dryer-actions.ts`, `dryer-sheet-actions.ts`).

**1.5 Ban giám đốc sửa kiện** — theo `chuc_vu_chinh_quyen`, trống thì `chuc_vu`: "Giám đốc" hoặc bắt đầu "Phó giám đốc", loại "Tổng" (hiện 3 tài khoản). Cùng
giới hạn như người quét: tới khi ca phê duyệt, khoá số bành / ngày / ngăn. Kiểm ở cả `loadShiftHistory`, `editShiftHistoryEntry` và RPC.

**1.6 Migration `20261284_dryer_lot_key.sql`** (chạy tay, chạy lại được): cột `lo_key` ở `dryer_kiens`, `dryer_gates` + index; `dryer_commit` chép từ 20261281 thêm `lo_key`;
`shift_update_lot_transaction_info` chép từ 20261283 thêm ban giám đốc.

## Phần 2 — Liên kết mẫu nóng ↔ lò (phiên sau nữa)
**Người đo làm gì** (`process/measurements/page.tsx`, Tạo phiếu mới / Thêm mẫu): bấm **Quét nhãn lô** ⇒ quét tem kiện ⇒ chọn số mẫu ⇒ nhập Po / Mo ⇒ Lưu. Quét tiếp tem khác ⇒
thêm dòng mới. Nút nhập tay hiện nay GIỮ NGUYÊN cho mọi dây chuyền.
- **Tự điền khi quét**: số lô, kiện, dây chuyền, chủng loại, ngăn / hồ, số ngày lưu, chế độ sấy, ca. Dùng lại `QrScanPortal`,
  cách đọc tem ở `confirm/page.tsx` (tách thành hàm chung trong `src/lib/product-label.ts`) và `resolveKienForConfirm`; action riêng kiểm quyền `process.create` / `process.edit`
  để người đo không cần quyền quét thành phẩm. Khác nhà máy ⇒ báo lỗi; khác dây chuyền / chủng loại của phiếu đang lập ⇒ đề nghị lập phiếu khác, không trộn.
- **Số mẫu**: chỉ hiện các nút hợp lệ của kiện (A: 1 · 2 · 3), kèm lớp và bành; chọn sẵn mẫu kế tiếp chưa đo. Máy chủ kiểm lại. Mẫu đã đo ⇒ báo "đã đo 38 / 80", vẫn cho đo lần 2.
  Dòng nhập tay không bị ràng buộc này.
- **Số thùng, 3 mức** (ghi rõ trên phiếu):
  - *Thật*: kiện đã vào lò ⇒ lấy thùng chứa đúng lớp bành của mẫu.
  - *Dự kiến*: kiện chưa quét ở lò ⇒ tính nối tiếp sau kiện cuối cùng đang có; không suy được thì gợi ý thùng vừa ra.
  - *Sửa tay*: người đo gõ lại ⇒ app không tự đổi nữa, chỉ báo nếu khác thùng thật.
- **Đồng bộ TỰ ĐỘNG**: mỗi lần mở danh sách / chi tiết / in phiếu, app tính lại thùng và ca của các dòng chưa "sửa tay" (kiện vừa được quét, trực ca đổi thùng, chốt ca, ngưng
  lùi) rồi ghi lại. Có thêm nút **Đồng bộ thùng** để làm ngay và hiện "Thùng 47 → 48"; nút này cũng cho dòng sửa tay quay về thùng thật. Kiện đã phê duyệt ca ⇒
  thùng chốt, không đổi nữa.
- **Hiện ngược**: chip Po / Mo trên thùng ở màn lò; mục mẫu nóng ở trang chi tiết lô (mẫu nào đã đo / còn thiếu trong 14, so với kết quả kiểm nghiệm).
- **Kỹ thuật**: module thuần `src/lib/dryer/sample-plan.ts` (loại bành + kiện ⇒ số mẫu, lớp, bành; bành ⇒ thùng theo `allocate`, kiện chia 2 ca ghép theo thứ tự ca). Dữ liệu gốc là lô +
  kiện + số mẫu; số thùng chỉ là số tính ra. Migration `20261285_quick_measurement_kien.sql`: `lo_key`, `kien`, `mau_so`, `thung_nguon` (that / du_kien / tay), `do_luc` ở
  `quick_measurement_rows`. Action máy chủ `syncSampleBoxes`. 223 dòng cũ giữ nguyên. Bảng lớp lấy mẫu để trong module, đổi quy định thì sửa 1 chỗ.
- Mủ nước: quét tem dùng được ngay (lô, hồ, số mẫu); số thùng gõ tay tới khi có Phần 4.

## Phần 3 — Màn máy tính (thiết kế theo ảnh `cung_cap_dl/lo_say.png`)
Trang `/dashboard/product/dryer`, quyền `product.view`, chỉ xem + chạm chi tiết. Cùng phong cách màn điện thoại: nền lò tối, thùng chữ U có bánh xe, cam = nhiệt, xanh lá =
thùng sắp ra, đỏ = chờ KT.

**Bố cục** (cả lò nằm trọn 1 hàng, thùng chạy PHẢI → TRÁI, không cuộn ngang từ 1366 px):
```
 Ca A · Đang chạy · Ra #15 sau 05:29 (08:30)      T1 115° · T2 112° · 9,5′/thùng     ⛶
 ───────────────────────────────────────────────────────────────────────────────────────
   ❄ quạt nguội + hồi lưu         ┌T2┐   ←←←←←   ┌T1┐                      ║ ống khói
  [✣]  [ ✣ ✣ ]  [✣]      ___──────│✣ │           │✣ │──────___            [✣]┘ quạt thải
 ┌─────────────────────────────────────────────────────────────────────────────────────┐
 │ ~ gió mát ~      ≈ ≈ ≈ sương nóng lan TRÊN thùng ≈ ≈ ≈ ≈ ≈ ≈ ≈ ≈ ≈ ≈ ≈   hút khói → │
 │#15│#16│#17│#18│ …                    30 thùng                            … │#43│#44│
 │ ~ ~ ~            ≈ ≈ ≈ sương nóng lan DƯỚI thùng ≈ ≈ ≈ ≈ ≈ ≈ ≈ ≈ ≈ ≈ ≈              │
 └─────────────────────────────────────────────────────────────────────────────────────┘
  ◄ cửa ra                                                                    cửa vào ◄
 ── Vừa ra & sắp ra (5 thùng phóng to) ──┬── Kiện chờ · lô chờ KT ──┬── Hôm nay: tấn, bành, ngưng ──
```
**Vị trí đo từ ảnh** (tính theo thùng, từ cửa ra): quạt nguội + hồi lưu 0,8–4,5 (3 cụm) · chụp gió T2 8–14, buồng T2 ở 14 · buồng T1 ở 19, chụp gió T1 19–25 · quạt thải 28,4–29,3.
Để trong 1 bảng số, đổi số thùng thì tự co theo tỉ lệ.

**Hiệu ứng**
- **Nhiệt**: 2 quạt chính ở T1, T2 quay; khí nóng cam chảy dọc chụp gió dốc, đi XUỐNG thân lò rồi toả sang 2 bên, thành 2 lớp sương trên và dưới thùng (cùng kiểu sương ở màn điện thoại,
  `.haze`). Sương đậm nhất dưới T1, T2, nhạt dần ra 2 đầu. Độ đậm theo nhiệt độ T1 / T2 đang cài.
- **Khói thải**: sương ở đầu cửa vào bị hút về quạt thải, đi lên ống khói và bay ra ngoài thành khói xám.
- **Quạt nguội**: 3 cụm quạt quay, luồng gió xanh nhạt thổi xuống 4–5 thùng gần cửa ra; mủ trong thùng chuyển dần từ cam nóng sang nâu nguội khi trôi qua vùng này.
- **Dừng lò**: thùng đứng lại, dải đỏ ghi lý do + thời gian ngưng, sương nhạt đi, quạt chính quay chậm; quạt nguội và quạt thải vẫn quay. Lò trống ⇒ tắt hết.
- Vẽ bằng SVG (lò, quạt, thùng) + 1 lớp canvas cho sương / khói / gió, tối đa 30 hình/giây, ngừng khi ẩn tab. Máy cài "giảm chuyển động" ⇒ hình tĩnh. Đây là hình minh hoạ, không phải số đo.

**Chạm / rê thùng**: rê ⇒ số thùng, kiện, giờ ra; chạm ⇒ ngăn bên phải: lô + kiện + số bành từng lô, KL/vỉ, giờ vào / ra, ca phả, kiểm tra chất lượng, KT thiết bị, mẫu Po / Mo (sau Phần 2), bù giờ,
lần ngưng liên quan. Thùng hẹp chỉ in số thùng + màu; tên lô in 1 lần cho cả đoạn thùng cùng lô ở dải bên dưới. Nút ⛶ toàn màn hình; dưới 1024 px ⇒ hiện câu mời mở màn điện thoại.

**Kỹ thuật**: action CHỈ ĐỌC mới `loadDryerLive` (không dùng `syncDryer` vì hàm đó nhận và gửi kiện); vị trí thùng tính bằng `phase` / `exitAt` / `kiensInBox` sẵn có, trôi theo đúng nhịp thật;
tải lại 10 giây, bù lệch giờ máy chủ như `use-dryer.ts`.

**Cách làm**: bước a — bản mẫu HTML `ui-prototypes/dryer-desktop/index.html` có đủ hiệu ứng + nút giả lập chạy / dừng / lò trống, gửi bạn xem và góp ý; bước b — duyệt rồi mới code vào app.

## Phần 4 — Realtime Mủ nước (CHỈ lập hướng, chưa làm)
- Dùng chung engine và 2 màn, thêm tham số dây chuyền; mỗi dây chuyền 1 phiên lò, 1 dòng `dryer_line_configs`.
- Phải sửa: loại bành theo TỪNG KIỆN (35 / 33,33 / 20) thay vì cố định 35 ⇒ KL/vỉ, số bành/thùng, cân lại, 60 bành/kiện; nguồn là hồ + mương (giờ cán đã có ở
  `src/lib/latex/schedule.ts`) thay ngăn; đổi chủng loại giữa ca; trần 105% quy khô và Tách hồ; hồ tự "Đã sản xuất" theo kiện ra lò.
- Sau đó bỏ "Gửi tất cả" / "Kết thúc ca" của Mủ nước như Mủ tạp.
- Cần bạn cung cấp khi bắt đầu: 2 dây chuyền chung hay riêng lò; số thùng trong lò (bản cũ ghi 18); số hộc và bành mặc định theo từng loại bành; nội dung KT thiết bị; mẫu
  phiếu F05 của Mủ nước.

## Kiểm tra
- Phần 1: `scripts/check-dryer-pacing.mjs` thêm ca (12 + 2 bành quét lại đúng #15, quét muộn sau kiện khác, không quét, KT 24/12 · 12/24 · 18/18, trùng "12cs" khác chủng loại);
  sửa ca 5–7, 16, 22 theo cách mới; `tsc --noEmit`, `eslint`; PGlite chạy migration 2 lần + bộ RPC cũ + ban giám đốc; Edge 360 px Việt / Khmer. Không `npm run build`.
- Phần 2: script kiểm bảng 14 mẫu cho kiện 36 và 60 bành (mẫu 7 kiện A bị từ chối), thùng dự kiến → thật khi kiện được quét / đổi thùng / chia 2 ca; đối chiếu dòng thật (chỉ
  đọc); test tay quét tem khi trực ca chưa quét, rồi quét ở lò và mở lại phiếu.
- Phần 3a: chụp Edge ở 1366, 1920 px khi chạy / dừng / lò trống; đo khung hình với 30 thùng + sương.
- Test tay: chạy lại bảng 3g trong bàn giao + 5 bước mới (chốt ca chia bành, quét lại, KT số nhiều, giờ F09, tài khoản Phó giám đốc sửa kiện).
- Tài liệu: cập nhật `.claude/plans/ban-giao-lo-say-buoc3-2026-12-24.md` (quy tắc 8, 10, mục 3c, 4, prompt phiên sau) và rule 06 mục 4.37. Commit riêng từng phần trên nhánh,
  không push; không stage `CLAUDE.md`, `cung_cap_dl/`, file sửa dở khác.

## Thứ tự
Phiên kế tiếp: Phần 1 + bản mẫu màn máy tính (Phần 3 bước a) → bạn test Phần 1, duyệt bản mẫu → gộp `main` (production chạy 20261280 → 20261284 trước deploy) → Phần 2 →
Phần 3 bước b → Phần 4.

## Prompt phiên sau
> Đọc `.claude/plans/ban-giao-lo-say-buoc3-2026-12-24.md` và `.claude/plans/ke-hoach-lo-say-tiep-2026-12-25.md` (đã duyệt). Nhánh `feature/f05-lo-say`, đã chạy 20261283. Làm **Phần 1**, commit trên nhánh, cập nhật bàn
> giao và rule 06, báo tôi SQL cần chạy + bảng test tay. Sau đó làm **bản mẫu màn máy tính** (Phần 3 bước a), chụp ảnh gửi tôi duyệt. Không `npm run build`, không push.
