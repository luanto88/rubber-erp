# Kế hoạch phiên sau — Tinh chỉnh PDF F04 chuẩn mẫu + Sổ theo dõi hóa chất đánh đông (`NMCB-QT01-F14`) & Gửi ký số

**Ngày lập**: 2026-12-11  
**Trạng thái hiện tại**: Đợt 2A, 2B, 2C (migration `20261255` → `20261261`) đã chạy migration và hoạt động. Toàn bộ yêu cầu của phiên sau đã được người dùng chốt rõ qua 2 vòng hỏi-đáp.

---

## Hạng mục 1: Thiết kế lại PDF Phiếu F04 (`src/lib/latex-f04-pdf.ts` + `loadLatexF04DayData`) chuẩn theo mẫu đính kèm

### 1.1. Header gọn gàng, QR `15 × 15 mm`, không lặp thông tin
- **Góc trên trái (chỉ in 1 lần duy nhất ở đầu trang 1)**:
  - Dòng 1: Tên công ty (`CÔNG TY TNHH PHÁT TRIỂN CAO SU PHƯỚC HÒA KAMPONG THOM` — theo cấu hình nhà máy).
  - Dòng 2 (in đậm, gạch chân): `NHÀ MÁY CHẾ BIẾN`.
- **Góc trên phải**: Mã QR kích thước đúng **`15 × 15 mm`** (giảm từ `19 × 19 mm`).
- **Tiêu đề căn giữa**: **`PHIẾU TÍNH TOÁN - GHI NHẬN SỐ LIỆU TIẾP NHẬN, ĐÁNH ĐÔNG`**.
- **2 cột tóm tắt dưới tiêu đề**:
  - Trái: `Ngày đánh đông: dd/mm/yyyy` · `Mã phiếu: F04-ddmmyy`
  - Phải: `Tổng quy khô: X.XXX kg` · `Tổng số hồ: 0X`
- **Bỏ hoàn toàn thanh tiêu đề lặp lại phía trên từng hồ**; chỉ giữ 1 dòng chữ nghiêng căn phải ngay trên góc phải từng bảng hồ: `Trạng thái: Đã sản xuất` (hoặc trạng thái thực tế của hồ).

### 1.2. Bảng từng hồ chuẩn mẫu (nền trắng viền đen mảnh, KHÔNG xuống dòng vỡ ô)
- **Khu 1 — Hồ hỗn hợp (bỏ STT 14 `Thời gian sấy`, gộp `TG khuấy / TG lắng` theo chủng loại CSR ⇒ còn 16 dòng với CV50/60, 13 dòng với L/3L/5S)**:
  1. `Hồ hỗn hợp` (`H11`)
  2. `CSR dự kiến` (`CV60`)
  3. `Mã nguồn gốc` (`Nông trường` / `TM` / `GCTBK`…)
  4. `Chứng nhận` (`PEFC CS`…)
  5. `Thể tích hồ (lít):`
  6. `DRC (%)`
  7. `Quy khô (kg)` = **QK hồ** (`Thể tích × DRC hồ / 100 × he_so_lit_kg` của phiên bản ngưỡng ngày đó; fallback QK NM nếu chưa nhập thể tích/DRC hồ).
  8. `pH đầu`
  9. *(chỉ CV50/60)* `pH có HAS`
  10. **Theo chủng loại CSR**: `TG khuấy (phút)` (nếu CV50/60) **HOẶC** `TG lắng (phút)` (nếu L/3L/5S) — chỉ hiện 1 dòng đúng chủng loại.
  11. *(chỉ CV50/60)* `Mooney test nhanh`
  12. *(chỉ CV50/60)* `${catMachCode} (g/tấn):` *(động: `PR0015 (g/tấn):` hoặc `LP152 (g/tấn):`)*
  13. *(chỉ CV50/60)* `Lô ${catMachCode}:`
  14. `Lô acid:`
  15. *(chỉ CV50/60)* `Lô HAS:`
  16. `Lô Meta:`
  *(Bỏ hoàn toàn dòng `Thời gian sấy (s)` bên trái vì khu Ghi chú bên phải đã có `Chế độ sấy: T1: 125  T2: 120  t: 600s`.)*
- **Khu 2 — Xe mủ (5 cột)**: `Số xe` · `Nguồn gốc` · `Kh/lượng (kg)` · `DRC (%)` · `Quy khô (kg)`.
  - **Cột `Nguồn gốc` của từng xe**:
    - Tải thêm trường `doi` (mảng số đội) của chuyến xe từ `dispatch_entries` / `dispatch_entry_rows` trong `loadLatexF04DayData`:
      - Nếu xe là **Thu mua** (`TM*` hoặc `doi = 0`): hiển thị **`TM`** (hoặc đúng mã `TM...`).
      - Nếu xe là **Gia công** (`GC*`): hiển thị đúng **Mã nguồn gốc** của chuyến (vd **`GCTBK`**).
      - Nếu xe là **Nông trường**: hiển thị **số Đội** của xe đó (vd `1`, `2`, `3`, hoặc `1, 2`).
  - **Dòng tổng cuối bảng (khu Xe mủ)** — đặt so sánh `QK QLCL` kế bên `QK NM`:
    - Cột 1–2 (gộp): `Tổng tươi: X.XXX` (nhỏ gọn, 1 dòng)
    - Cột 3 (`Kh/lượng`): `QK QLCL` (căn phải, chữ thường)
    - Cột 4 (`DRC %`): **`7.352`** (tổng QK QLCL, căn phải, ngay cạnh QK NM để so sánh trực tiếp)
    - Cột 5 (`Quy khô`): **`7.313`** (tổng QK NM, in đậm thẳng hàng dọc dưới cột `Quy khô (kg)`).
    *(Hoặc đặt thêm dòng chênh lệch `Δ QK` trên trang Cân đối thành phẩm như hiện có.)*
- **Khu 3 — Mương mủ (5 cột)**: `Số mương` · `pH đđ` · `Giờ đđ` (`HH:mm`) · `T/gian TT` (`14,00`) · `Dự kiến giờ cán` (`HH:mm` gọn 1 dòng).
  - Dòng tổng cuối bảng: cột `Số mương` = số mương bọt (vd `9`), cột `pH đđ` = `bọt`.
- **Khu 4 — Ghi chú & Sử dụng hóa chất (5 cột)**:
  - Hàng tiêu đề 2 (gộp 5 cột): **`Chế độ sấy:`** `T1: 125   T2: 120   t: 600s`
  - Hàng 1 (gộp 5 cột): `Sử dụng hóa chất`
  - Hàng 2–3: Header 2 tầng `Tên hóa chất` | `C%` | `Sử dụng (kg)` [cột trái: tổng/cấp xe · cột phải: `Đổ hồ`] | `BQ kg/tấn QK`.
  - Hàng 4–8: `Acid formic`, `Amoniac`, `Meta`, `HAS` *(chỉ CV)*, `PR0015` / `LP152` *(chỉ CV, đúng mã hồ dùng)*.
  - Không lặp `Mã nguồn gốc` / `Chứng nhận` ở khu này; ghi chú tự do (nếu có) in gọn 1 dòng bên dưới.

### 1.3. Nhiều hồ / nhiều chủng loại trong cùng ngày render chung 1 file từ trên xuống dưới
- Không ép `doc.addPage()` trước từng hồ; nối tiếp các khối bảng hồ theo chiều dọc (`currentY = lastAutoTable.finalY + 5`), chỉ tự nhảy trang mới khi không gian còn lại trên trang không đủ chứa trọn khối hồ kế tiếp (tránh xé đôi bảng giữa 2 trang).
- Trang **Cân đối thành phẩm** đặt tiếp sau hồ cuối cùng (sang trang mới nếu cần) + 2 dấu bảo chứng `Duyệt tiếp nhận` / `Chốt cân đối`.
- Tinh chỉnh chiều rộng 18 cột (`277 mm` trên A4 ngang lề `10 mm`, `fontSize: 7.1`, `cellPadding: 0.85`) để **không ô số/ngày/giờ nào bị xuống dòng**.

---

## Hạng mục 2: Tab Sổ theo dõi hóa chất đánh đông theo kỳ (`NMCB-QT01-F14`) + Gửi ký số 2 cấp

### 2.1. Mã tài liệu ISO, Quyền & CSDL (`supabase/migrations/20261262_latex_chem_report_f14.sql`)
- **Mã tài liệu ISO**: **`NMCB-QT01-F14`** — Tên: **`Sổ theo dõi hóa chất đánh đông`** (tiêu đề PDF: `BÁO CÁO SỬ DỤNG HÓA CHẤT MỦ NƯỚC` kèm mã `NMCB-QT01-F14` ở chân trang).
- **Quyền lập & gửi ký**: tái dùng quyền `storage.create` / `storage.edit` / `storage.latex_f04_approve` (hoặc thêm `storage.latex_f14_report` nếu muốn tách — sẽ dùng quyền Kho nguyên liệu hiện có + `admin`, ai có quyền `storage.view` / `iso.view_library` đều xem được bản cứng đã lập/đã ký kể cả không có `latex.lp152`!).
- **Bảng mới `latex_chem_report_snapshots`**:
  - `id`, `factory_id`, `ma_tai_lieu` (`'NMCB-QT01-F14'`), `tu_ngay`, `den_ngay`, `bo_loc` (`JSONB`: CSR, nguồn gốc, chứng nhận), `tong_ho`, `tong_qk_kg`, `storage_bucket` (`'iso-documents'` hoặc `'approval-snapshots'` — mirror F11/F12 dùng `'iso-documents'` để lõi ký số `generate-pdf` đóng dấu trực tiếp!), `storage_path`, `file_name`, `sha256`, `sign_boxes` (`JSONB` tọa độ 2 khung ký `nguoi_lap` & `giam_doc`), `yeu_cau_ky_id` (`REFERENCES yeu_cau_ky(id)`), `trang_thai` (`chua_gui_ky | cho_ky | tra_ve | da_phe_duyet | huy`), `nguoi_lap_id`, `giam_doc_id`, `created_by`, `created_at`, `updated_at`.
- **Mở rộng `CHECK` của `iso_generated_records`**: thêm `'F14'` vào `loai IN ('F09', 'F11', 'F12', 'F01', 'F02', 'F04', 'F14')`.

### 2.2. Model dữ liệu & PDF F14 (`src/lib/latex/f14-model.ts` + `src/lib/latex-f14-pdf.ts`)
- **Server action `loadLatexF14PeriodData(token, factoryId, { from, to, csrList, nguonList, chungNhanList, search })`** (`service_role` để bản cứng đầy đủ liều cắt mạch cho mọi người xem/ký):
  - Mỗi hồ = **1 dòng**, đúng **17 cột** theo mẫu ảnh:
    `Ngày | Hồ | Nguồn gốc | Chứng nhận | Loại CSR | Quy khô (kg) | Mương | pH sau | pH đđ | Độ nhớt | Cắt mạch (g/tấn) | Cắt mạch (kg) | HAS (kg) | Acid formic (kg) | DD NH3 10% cấp xe (kg) | DD NH3 10% đổ hồ (kg) | Metabisunfit (kg)`.
  - **Hiển thị đúng loại hóa chất cắt mạch của từng hồ**:
    - Nếu toàn bộ hồ trong kỳ dùng cùng 1 loại (vd `PR0015` hoặc `LP152`): tiêu đề cột hiển thị đúng mã đó (`PR0015 (g/tấn)` & `PR0015 (kg)`).
    - Nếu trong kỳ có cả 2 loại (`PR0015` và `LP152`): ô giá trị hiển thị kèm tiền tố mã (vd `PR0015: 90` / `LP152: 85`) và header tổng hợp tách rõ `Tổng PR0015: … kg` và `Tổng LP152: … kg`!
  - **Cột `Mương`**: hàm thuần `formatTroughRange(troughs)` gộp các số mương liên tiếp thành **`2-13, 9 bọt`** (nếu có khoảng đứt đoạn như `2-8, 12, 9 bọt` cũng xử lý chuẩn).
- **PDF `src/lib/latex-f14-pdf.ts`** (A4 ngang, QR **`15 × 15 mm`** góc phải trên, header xanh lá nhạt `#a9d08e`, lưới chấm mảnh, 5 cột tổng hợp phía trên bảng, chân trang `NMCB-QT01-F14`):
  - Cuối trang cuối gọi **`drawSignatureBlock(doc, SYSTEM_REPORTS.latex_f14.roles)`** vẽ 2 cột ký **`NGƯỜI LẬP`** và **`BAN GIÁM ĐỐC`** (trả `sign_boxes` để gửi ký số tự động không cần kéo-thả vị trí!).

### 2.3. Tích hợp Ký số 2 cấp + Tự gợi ý Giám đốc + Đồng bộ ISO
- Thêm `latex_f14` vào `src/lib/system-report-sign/registry.ts`:
  - `maTaiLieu: "NMCB-QT01-F14"`, `tenPhieu: "Sổ theo dõi hóa chất đánh đông"`, `roles: [NGUOI_LAP, BAN_GIAM_DOC]`.
- Route API gửi ký `/api/storage/f14/send-sign/route.ts` (mirror `/api/product/report/send-sign/route.ts` của F11/F12):
  - Nhận `snapshotId`, `nguoiLapId`, `giamDocId` (mặc định gợi ý tài khoản Giám đốc từ danh sách lãnh đạo / `profiles`, cho phép đổi trong dropdown trước khi gửi ký).
  - Tạo bản ghi `yeu_cau_ky` + 2 dòng `nguoi_ky` (bước 10 Người lập, bước 20 Ban giám đốc) với tọa độ lấy từ `sign_boxes` (không cần bước kéo-thả vị trí ký).
  - Khi ký xong / trả về / huỷ (tích hợp callback đồng bộ trạng thái giống F11/F12 tại `syncGeneratedRecordForF14` + `iso_generated_records`): tự động cập nhật trạng thái và xuất hiện trong **Thực hiện hồ sơ ISO** dưới mã `NMCB-QT01-F14`!

### 2.4. Giao diện tab Hóa chất (`latex-chemicals-ledger.tsx` + `latex-f14-report-tab.tsx`)
- Nâng cấp tab **Hóa chất** trên màn Hồ Mủ nước thành 3 sub-tab:
  1. **`Sổ hóa chất (F14)`**: bộ lọc (Từ ngày – Đến ngày, CSR, Mã nguồn gốc, Chứng nhận, vị trí hồ) + dòng tổng hợp + bảng 17 cột + nút **Xuất Excel (`.xlsx`)** đúng mẫu ảnh 1 + nút **Xem / Tải PDF** + nút **Lập & Gửi ký số** (mở hộp chọn Người lập & Ban giám đốc có gợi ý mặc định Giám đốc) + danh sách lịch sử các kỳ F14 đã lập/ký (mở xem PDF đã ký, mở ký ngay nếu tới lượt).
  2. **`Sổ tồn kho tổ KDD`** *(giữ nguyên)*.
  3. **`Theo dõi NH3 cấp xe`** *(giữ nguyên)*.

---

## Prompt mở đầu phiên sau

> Đọc kế hoạch `.claude/plans/ke-hoach-f04-chuan-va-bao-cao-hoa-chat-ky-so-2026-12-11.md` và triển khai trọn bộ 2 hạng mục:
> 1. Thiết kế lại PDF Phiếu F04 (`src/lib/latex-f04-pdf.ts` + `loadLatexF04DayData`) đúng mẫu chuẩn (header gọn, QR 15×15mm, bỏ dòng 14 thời gian sấy, gộp TG khuấy/lắng theo CSR, cột Nguồn gốc xe in số Đội / TM / GCTBK, so sánh QK QLCL kế QK NM ở dòng tổng, nhiều hồ/nhiều chủng loại render liền mạch từ trên xuống dưới, không vỡ/xuống dòng).
> 2. Nâng cấp tab Hóa chất thêm sub-tab **Sổ theo dõi hóa chất đánh đông (`NMCB-QT01-F14`)** (lọc theo kỳ, mỗi hồ 1 dòng 17 cột, hiển thị đúng loại hóa chất cắt mạch từng hồ dùng, xuất Excel & PDF A4 ngang QR 15×15mm, gửi ký số 2 cấp Người lập → Ban giám đốc có gợi ý mặc định Giám đốc, đồng bộ Thực hiện hồ sơ ISO) kèm migration `20261262_latex_chem_report_f14.sql`.
> Kiểm tra `npx tsc --noEmit`, `npx eslint`, unit script `scripts/check-latex-f14.mjs` (không chạy `npm run build`) và bàn giao test tay trên localhost.
