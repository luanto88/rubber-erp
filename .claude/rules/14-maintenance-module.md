# Module Bảo trì

## Phạm vi

Module quản lý toàn bộ vòng đời sự cố / bảo dưỡng thiết bị & xe tại nhà máy:

- Biên bản kiểm tra sự cố (Sửa chữa) và biên bản bảo dưỡng (Bảo dưỡng)
- Quản lý vật tư sử dụng: trong kho hoặc mua ngoài
- Tự động tạo phiếu xuất kho khi biên bản được phê duyệt
- Lý lịch thiết bị / xe (lịch sử bảo trì theo từng thiết bị)
- In biên bản theo 8 type: F13, F10+F15, F13+F10+F15+Ảnh, F03+F15+Ảnh, F03+F15+F06+Ảnh, F08+F15SmallXe+F06, F01, F02

Route riêng: `/dashboard/maintenance`  
Tất cả bảng có `factory_id`, mọi query đều filter theo `factory_id`.

---

## Hai loại biên bản

| Hạng mục    | Mô tả                            | Chọn thiết bị                 |
| ----------- | -------------------------------- | ----------------------------- |
| `Sửa chữa`  | Sự cố xảy ra, cần sửa / thay thế | 1 hoặc nhiều                  |
| `Bảo dưỡng` | Bảo trì định kỳ                  | Nhiều thiết bị (multi-select) |

**Bảo dưỡng**: Chọn nhiều thiết bị cùng lúc → mỗi thiết bị hiển thị 1 form nhập liệu riêng bên dưới,  
giống pattern multi-item trong Nhập/Xuất kho (`inventory/receipts`, `inventory/issues`).

---

## Phân loại sửa chữa Lớn / Nhỏ

Chỉ áp dụng khi `hang_muc = Sửa chữa`.

Ngưỡng: **200 USD** (quy đổi từ loại tiền thực tế).

```typescript
const usdEquiv =
  loai_tien === "USD"
    ? chi_phi_dk
    : loai_tien === "KHR"
      ? chi_phi_dk / 4000
      : loai_tien === "VND"
        ? chi_phi_dk / 26500
        : 0;
const suggested = usdEquiv > 200 ? "lon" : "nho";
```

Hệ thống tự gợi ý `Lớn` / `Nhỏ` nhưng user có thể override thủ công.  
Ba loại tiền: `USD` ($), `KHR` (៛), `VND` (₫).

---

## Bộ phận

```
Mủ tạp | Mủ nước | Nước thải | Biomass | Đội xe | Văn phòng | Khác
```

Bộ phận quyết định danh sách thiết bị khả dụng (filter `maintenance_assets.bo_phan`).  
Bộ phận `Đội xe` hiển thị thêm trường `Tên tài xế` trên mỗi dòng thiết bị.

### Asset picker theo bộ phận

| Bộ phận | Nguồn danh sách                            | FK lưu vào line       |
| ------- | ------------------------------------------ | --------------------- |
| Đội xe  | `dispatch_vehicles` (active, theo factory) | `dispatch_vehicle_id` |
| Còn lại | `maintenance_assets` (filter `bo_phan`)    | `asset_id`            |

Khi bộ phận = `Đội xe`:

- Dropdown picker load từ `dispatch_vehicles` thay vì `maintenance_assets`
- Tự điền `ten_tai_xe` từ tài xế hiện hành (`dispatch_vehicle_driver_assignments.is_current = true`)
- Dòng line lưu `dispatch_vehicle_id`, `asset_id = null`

---

## Nội dung chung cho Bảo dưỡng nhiều thiết bị

Khi `hang_muc = Bảo dưỡng` và chọn ≥ 2 thiết bị, form hiển thị card nội dung chung với nút "+ Nhập nội dung chung".

### 4 trường chung (mirror cấu trúc của từng dòng thiết bị)

| Trường DB             | Label UI                                          | Dùng trong mẫu in                        |
| --------------------- | ------------------------------------------------- | ---------------------------------------- |
| `noi_dung_chung`      | 1/ Nội dung bảo dưỡng chung                       | F03 — "1/ Nội dung bảo dưỡng"            |
| `nguyen_nhan_chung`   | 2/ Lý do bảo dưỡng chung                          | F03 — "2/ Lý do bảo dưỡng"               |
| `cac_khac_phuc_chung` | 3/ Cách khắc phục / Khối lượng đã bảo dưỡng chung | F15 — "Khối lượng đã bảo dưỡng"          |
| `image_urls_chung`    | 4/ Ảnh chung (6 slot)                             | Trang ảnh — section "Ảnh chung" đứng đầu |

### Rule kết hợp nội dung khi in

```typescript
function mergeNoidung(common: string | null, own: string | null): string {
  return [common, own].filter(Boolean).join("\n");
}
```

- **F03 — Nội dung bảo dưỡng**: `mergeNoidung(noi_dung_chung, line.noi_dung)`
- **F03 — Lý do bảo dưỡng**: `mergeNoidung(nguyen_nhan_chung, line.nguyen_nhan)`
- **F15 — Khối lượng đã bảo dưỡng**: `mergeNoidung(cac_khac_phuc_chung, line.cac_khac_phuc)` (fallback về noi_dung nếu trống)
- **Ảnh chung** in trước ảnh riêng từng thiết bị trong `PrintImagesPage`

### UX

- Nút ẩn/hiện form nội dung chung; auto-hiện khi load biên bản có dữ liệu chung
- Khi form ẩn, hiện dòng preview tóm tắt + số lượng ảnh chung
- Mỗi dòng thiết bị hiển thị gợi ý "Để trống = dùng nội dung chung" khi có dữ liệu chung
- Ảnh chung dùng màu amber để phân biệt với ảnh riêng (màu slate/orange)

---

## Bảng dữ liệu

### `maintenance_assets` — Danh mục thiết bị / xe

```sql
id           UUID PK
factory_id   UUID
ma_tb        TEXT  UNIQUE per factory
ten_tb       TEXT
bo_phan      TEXT  -- Mủ tạp|Mủ nước|Nước thải|Biomass|Đội xe|Văn phòng|Khác
loai         TEXT  -- may_moc | xe
nam_sd       TEXT  -- năm sản xuất / mua
bien_so      TEXT  -- biển số (chỉ xe)
mo_ta        TEXT
trang_thai   TEXT  -- active | inactive
created_at, updated_at
```

Seed từ `cung_cap_dl/kho_bao_tri/bao_tri/danh_muc_thiet_bi_goc.xlsx` (151 items).  
Xe lấy thêm từ `vehicles` / `dispatch_entries`.

### `maintenance_staff` — Nhân sự bảo trì

```sql
id        UUID PK
factory_id UUID
ten        TEXT
chuc_vu    TEXT
email      TEXT    -- dùng cho thông báo email BGĐ (thêm bằng migration)
active     BOOLEAN DEFAULT true
created_at
```

SQL migration (chạy trong Supabase SQL Editor):

```sql
ALTER TABLE maintenance_staff ADD COLUMN IF NOT EXISTS email TEXT;
```

Seed từ `cung_cap_dl/kho_bao_tri/bao_tri/danh_sach_nm.xlsx` (14 người).

Phân loại nhân sự (dùng trong UI) — cập nhật 2026-07-14, thay thế bảng cũ (`bgdStaff`/`nvStaff`/`workerStaff` không còn tồn tại trong code):

| Nhóm                | Điều kiện                                                                                     | Dùng cho trường          |
| ------------------- | ---------------------------------------------------------------------------------------------- | ------------------------ |
| `giamDocStaff`       | `chuc_vu` HOẶC `chuc_vu_chinh_quyen` khớp **chính xác** (không phải chuỗi con) `"giám đốc"`     | Giám đốc                 |
| `bgdPhuTrachStaff`   | `chuc_vu` HOẶC `chuc_vu_chinh_quyen` khớp **chính xác** `"phó giám đốc"`                        | BGĐ phụ trách            |
| `eligibleStaff`      | `chuc_vu` chứa `"nhân viên"`                                                                    | Nhân viên phụ trách      |
| `nguoiThucHienStaff` | `group_names` (nhóm nhân sự gán qua Cài đặt → Bảo trì → Nhân sự bảo trì) chứa "Cơ điện"/"Bảo trì"/"Cơ khí" | Người thực hiện (chips) |

```typescript
const matchesChucVu = (s: MaintenanceStaff, target: string) =>
  s.chuc_vu?.trim().toLowerCase() === target || s.chuc_vu_chinh_quyen?.trim().toLowerCase() === target;
const giamDocStaff = staffList.filter((s) => matchesChucVu(s, "giám đốc"));
const bgdPhuTrachStaff = staffList.filter((s) => matchesChucVu(s, "phó giám đốc"));
const eligibleStaff = staffList.filter((s) => s.chuc_vu?.toLowerCase().includes("nhân viên"));
const nguoiThucHienStaff = staffList.filter((s) =>
  s.group_names?.some((g) => NGUOI_THUC_HIEN_GROUP_NAMES.includes(g)),
);
```

Ghi chú quan trọng:

- `giamDocStaff`/`bgdPhuTrachStaff` dùng **so khớp chính xác**, không phải chuỗi con — nhờ vậy tự động loại "Tổng giám đốc"/"Phó tổng giám đốc" (cấp công ty, không phê duyệt biên bản cấp nhà máy) ra khỏi cả 2 dropdown mà không cần logic loại trừ riêng, vì `"tổng giám đốc" !== "giám đốc"`. Trước đây dùng `chuc_vu?.includes("giám đốc")` (chuỗi con) làm gộp cả 3 vai trò vào 1 danh sách.
- Kiểm tra cả `chuc_vu` lẫn `chuc_vu_chinh_quyen` vì thực tế có nhân sự bị điền nhầm `chuc_vu` (vd điền email) nhưng `chuc_vu_chinh_quyen` vẫn đúng chức danh thật.
- Admin cần đảm bảo Chức vụ được gõ đúng nguyên văn `"Giám đốc"` hoặc `"Phó giám đốc"` (không thêm hậu tố như "nhà máy") ở 1 trong 2 cột trên trong Cài đặt → Bảo trì → Nhân sự bảo trì để được nhận diện đúng.
- `nguoiThucHienStaff` dựa trên `personnel_groups`/`personnel_group_members` (bảng `Bảo trì`/`Cơ điện`/`Cơ khí`/`Trực ca`/`Bảo vệ`, xem mục "Update 2026-07-14" bên dưới) — **không** dùng `chuc_vu` string-match nữa, để tránh lọt nhân sự quản lý cấp cao (vd Phó Tổng Giám đốc) vào danh sách như trước.
- `eligibleStaff` ("Nhân viên phụ trách") và `nv_phu_trach`/`phu_trach_bao_tri` DB column: 2 cột DB vẫn tồn tại riêng, nhưng UI chỉ còn 1 dropdown — khi lưu, giá trị chọn được ghi cùng lúc vào cả `nv_phu_trach` và `phu_trach_bao_tri` để không phá vỡ dữ liệu/mẫu in cũ đang đọc cột `phu_trach_bao_tri`.

**Quy tắc loại trừ**: `bgd_phu_trach` và `giam_doc` không được chọn cùng một người — dropdown của field này lọc bỏ giá trị đã chọn ở field kia.

### `maintenance_external_materials` — Vật tư ngoài (master list)

```sql
id            UUID PK
factory_id    UUID
ten_vat_tu    TEXT  -- lưu lâu dài để tái sử dụng
dvt           TEXT
code          TEXT  -- mã vật tư (unique per factory khi không null)
specification TEXT  -- quy cách / đặc tính
category_id   UUID REFERENCES inventory_item_categories  -- nhóm vật tư
is_active     BOOLEAN DEFAULT true
created_at    TIMESTAMPTZ
```

Index: `UNIQUE (factory_id, code) WHERE code IS NOT NULL`

**Lưu ý**: Bảng này dùng làm gợi ý tên vật tư bên ngoài. UI hiện tại không còn dùng `<datalist>` — xem mục Vật tư trong Quy tắc UI.

### `maintenance_records` — Biên bản (document header)

```sql
id                    UUID PK
factory_id            UUID
ma_bb                 TEXT     -- MT-DDMMYY/XXX (auto, read-only sau khi tạo)
hang_muc              TEXT     -- Sửa chữa | Bảo dưỡng
ngay                  DATE
tu_gio                TIME     -- khi tạo mới mặc định giờ hiện tại "HH:mm"
den_gio               TEXT     -- datetime-local "YYYY-MM-DDTHH:mm"; TEXT thay TIME để hỗ trợ sửa nhiều ngày
                               -- khi tạo mới mặc định thời điểm hiện tại; cảnh báo "Giờ kết thúc đang sớm hơn giờ bắt đầu" khi den_gio < tu_gio
bo_phan               TEXT

-- Nhân sự chung (snapshot tên tại thời điểm tạo)
nguoi_tao             TEXT
nguoi_thuc_hien       TEXT[]
nv_phu_trach          TEXT
phu_trach_bao_tri     TEXT
bgd_phu_trach         TEXT
giam_doc              TEXT

-- Workflow
trang_thai            TEXT     -- cho_duyet | da_duyet | huy
nguoi_duyet           TEXT
ngay_duyet            TIMESTAMPTZ
inventory_issue_doc_id UUID    -- link phiếu xuất kho auto-tạo khi duyệt

ghi_chu               TEXT

-- Nội dung chung (Bảo dưỡng nhiều thiết bị) — mirror 3 trường nội dung của từng dòng + ảnh chung
noi_dung_chung        TEXT     -- F03: 1/ Nội dung bảo dưỡng chung
nguyen_nhan_chung     TEXT     -- F03: 2/ Lý do bảo dưỡng chung
cac_khac_phuc_chung   TEXT     -- F15: Khối lượng đã bảo dưỡng chung
image_urls_chung      TEXT[]   -- 6 slot ảnh chung

created_at, updated_at
```

### `maintenance_record_lines` — Dòng thiết bị trong biên bản

Một biên bản có N dòng thiết bị (N ≥ 1).

```sql
id                    UUID PK
record_id             UUID → maintenance_records
factory_id            UUID
sort_order            INTEGER

-- Thiết bị (snapshot tại thời điểm tạo)
asset_id              UUID → maintenance_assets    -- NULL khi Đội xe dùng dispatch_vehicle_id
dispatch_vehicle_id   UUID → dispatch_vehicles     -- NULL khi không phải Đội xe
ten_tb                TEXT
ma_tb                 TEXT
ten_tai_xe            TEXT     -- Đội xe only

-- Nội dung
noi_dung              TEXT
nguyen_nhan           TEXT     -- chỉ Sửa chữa
cac_khac_phuc         TEXT

-- Chi phí per dòng
loai_sua_chua         TEXT     -- lon | nho (auto gợi ý, overrideable)
chi_phi_dk            NUMERIC
loai_tien             TEXT     -- USD | KHR | VND
cong_tho              NUMERIC

-- Nhiên liệu (Đội xe only)
nhien_lieu_su_dung    TEXT
dvt_do                TEXT
so_luong_do           NUMERIC

-- Xe nhỏ (Sửa chữa nhỏ Đội xe — dùng cho F08 và F15SmallVehicle)
km_dong_ho            NUMERIC  -- chỉ số đồng hồ Km/giờ
chat_luong            TEXT     -- "Đạt" | "Không đạt" — lưu bằng radio button, mặc định "Đạt"

-- Ảnh per thiết bị (tối đa 6)
image_urls            TEXT[]
```

Ảnh upload lên bucket `order-files` với path `{factory_id}/maintenance/{timestamp}_{filename}`.  
Upload nhiều file cùng lúc; code tự append vào `image_urls` theo thứ tự, tối đa 6. Click ảnh → xem full. Nút × → xóa từng ảnh.

### `maintenance_materials` — Vật tư per dòng thiết bị

```sql
id                    UUID PK
line_id               UUID → maintenance_record_lines
record_id             UUID → maintenance_records   -- dễ query tổng hợp
factory_id            UUID
nguon                 TEXT    -- trong_kho | ben_ngoai
inventory_item_id     UUID    -- → inventory_items (nullable); lưu cho CẢ trong_kho VÀ ben_ngoai
ten_vat_tu            TEXT    -- snapshot tên tại thời điểm lưu
dvt                   TEXT
so_luong              NUMERIC
don_gia               NUMERIC    -- chỉ ben_ngoai
loai_tien             TEXT       -- chỉ ben_ngoai
thanh_tien            NUMERIC    -- so_luong * don_gia
sort_order            INTEGER
```

**Quan trọng**: `inventory_item_id` được lưu cho cả hai loại nguồn (`trong_kho` và `ben_ngoai`) — không chỉ `trong_kho`. Lý do: vật tư bên ngoài cũng được chọn từ `inventory_items` thông qua `<select>`. `ten_vat_tu` vẫn là snapshot bất biến.

### Quan hệ bảng

```
maintenance_records (1 biên bản)
  └── maintenance_record_lines (N dòng thiết bị)
        └── maintenance_materials (N vật tư per dòng)
```

---

## Mã biên bản

Format: `XX-DDMMYY/XXX` — trong đó `XX` là ký hiệu viết tắt theo **bộ phận**.  
Ví dụ: `DX-110426/001` (Đội xe), `MT-110426/002` (Mủ tạp)

### Bảng ký hiệu bộ phận

| Bộ phận   | Ký hiệu |
| --------- | ------- |
| Mủ tạp    | `MT`    |
| Mủ nước   | `MN`    |
| Đội xe    | `DX`    |
| Nước thải | `NT`    |
| Biomass   | `BO`    |
| Văn phòng | `VP`    |
| Khác      | `K`     |

- Tự sinh khi save lần đầu, read-only sau đó
- Đếm tuần tự **trong ngày + bộ phận** theo `factory_id` (mỗi bộ phận đếm riêng)
- Fallback về `MT` nếu bộ phận không khớp bảng trên
- QR trỏ về URL đầy đủ của trang chi tiết: `{origin}/dashboard/maintenance/records/{uuid}`
- QR hiển thị ở trang chi tiết (góc trên trái) và trong các mẫu in (góc trên phải)

```typescript
const BO_PHAN_PREFIX: Record<string, string> = {
  "Mủ tạp": "MT",
  "Mủ nước": "MN",
  "Đội xe": "DX",
  "Nước thải": "NT",
  Biomass: "BO",
  "Văn phòng": "VP",
  Khác: "K",
};
// prefix = `${BO_PHAN_PREFIX[boPhan] || "MT"}-${dd}${mm}${yy}`
// like query: `${prefix}/%` để đếm tuần tự theo prefix
```

---

## Quyền chỉnh sửa biên bản

Biên bản `cho_duyet` chỉ được sửa bởi:

- **Người tạo biên bản** (`nguoi_tao` khớp với `full_name` hoặc `username` của user hiện tại), **hoặc**
- **User có quyền `maintenance.approve`**

Biên bản `da_duyet`: read-only với tất cả, **ngoại trừ Admin** (`user.role === "admin"`).  
Biên bản `huy`: read-only hoàn toàn với mọi người.

```typescript
const isAdmin = user?.role === "admin";
const isCreator =
  isNew ||
  (record?.nguoi_tao != null &&
    (record.nguoi_tao === user?.full_name ||
      record.nguoi_tao === user?.username));
const isReadOnly =
  record?.trang_thai === "huy" ||
  (record?.trang_thai === "da_duyet" && !isAdmin) ||
  (!isNew && !isCreator && !isAdmin);
```

**Quy tắc `isAdmin`**: Dùng `user?.role === "admin"` (không dùng permission code riêng). Admin có thể thêm/sửa/xóa vật tư và chỉnh sửa biên bản đã duyệt. Biên bản `huy` là trường hợp duy nhất admin cũng không sửa được.

---

## Workflow phê duyệt

```
Tạo → cho_duyet
  └─ handleSave kiểm tra tồn kho vật tư trong_kho TRƯỚC khi gọi API (chặn nếu không đủ)
Phê duyệt (maintenance.approve) → da_duyet
  └─ handleApprove kiểm tra lại tồn kho (tồn có thể thay đổi giữa lúc save và approve)
  └─ Nếu có vật tư trong_kho:
      → Tạo inventory_documents (loại Xuất kho, status = posted)
      → Ghi sổ inventory stock movements
      → Lưu inventory_issue_doc_id vào maintenance_records
Hủy (maintenance.approve) → huy
```

Sau phê duyệt, biên bản và phiếu xuất kho đều không chỉnh sửa được.

UX: Save / Phê duyệt / Hủy đều **ở lại trang hiện tại** và hiện success toast tự dismiss sau 4 giây.  
Chỉ khi tạo biên bản **mới** mới redirect sang trang chi tiết sau khi save lần đầu.

### Phiếu xuất kho auto-tạo khi phê duyệt

- 1 phiếu duy nhất gom toàn bộ vật tư `trong_kho` của cả biên bản (tất cả lines)
- Ghi chú phiếu xuất: `"Xuất kho cho biên bản sửa chữa/bảo trì số: {ma_bb}"`
- `document_code`: `X-BT-{ma_bb}`
- Kiểm tra tồn kho tại thời điểm phê duyệt, không tại thời điểm tạo biên bản
- Nếu không đủ tồn: hiển thị lỗi, chặn phê duyệt
- Tồn kho lấy từ cột `on_hand` trong bảng `inventory_stock_balances` (không phải `quantity_on_hand`)
- Vật tư `ben_ngoai` **không** tạo phiếu xuất kho (mua ngoài, không qua kho)

**Flow tạo phiếu xuất đúng** (thứ tự bắt buộc):

```
1. getFreshAuthSession() → lấy session.user.id (UUID Auth)
2. Tạo inventory_documents { status: "draft", notes: "Xuất kho cho biên bản...số: {ma_bb}" }
3. Insert inventory_document_lines (item_id, quantity, line_notes = ten_vat_tu)
4. rpc("inventory_post_export_document", { p_factory_id, p_document_id, p_posted_by: session.user.id })
   → phiếu chuyển "posted", on_hand bị trừ, tạo inventory_stock_movements
5. Lưu inventory_issue_doc_id vào maintenance_records
```

**Retry-safe**: Nếu phiếu đã tồn tại (duplicate document_code), reset về draft, xóa dòng cũ, insert lại rồi post lại.

**Hủy phê duyệt** (hoàn tồn kho):

```
1. getFreshAuthSession() → lấy session.user.id
2. rpc("inventory_cancel_document", { p_factory_id, p_document_id: inventory_issue_doc_id,
     p_cancelled_by: session.user.id, p_cancel_reason: "Hủy phê duyệt biên bản {ma_bb}" })
   → phiếu chuyển "cancelled", on_hand hoàn nguyên, stock_movements đảo ngược
3. Cập nhật maintenance_records: trang_thai = "cho_duyet", inventory_issue_doc_id = null
```

**Không** dùng `supabase.from("inventory_documents").update({ status: "cancelled" })` trực tiếp — phải dùng RPC để đảm bảo stock movements được đảo ngược đúng.

---

## Tích hợp Điều xe

- Thiết bị loại `xe` trong `maintenance_assets.loai = 'xe'`
- Xe được seed từ bảng `vehicles` / `dispatch_entries`
- Khi `bo_phan = Đội xe` → asset picker chỉ hiện xe
- Mỗi dòng xe: hiển thị thêm trường `Tên tài xế` (chọn từ danh sách hoặc nhập tay)
- Sau phê duyệt: dữ liệu tự cập nhật vào lý lịch xe (query từ `maintenance_record_lines`)

---

## Lý lịch thiết bị / xe

Bảng tổng hợp lịch sử bảo trì per thiết bị, 5 cột theo mẫu F01:

| Thời gian | Nội dung sửa chữa, thay thế phụ tùng | Giá trị | Người thực hiện | Người theo dõi |
| --------- | ------------------------------------ | ------- | --------------- | -------------- |

- `Người theo dõi` = `nv_phu_trach` của biên bản
- `Giá trị` = `chi_phi_dk` + ký hiệu tiền (`$`, `៛`, `₫`)
- Chỉ hiển thị biên bản `da_duyet`
- Xuất PDF bám mẫu F01 (`KHXD-QT02-F01.docx`)

### UI tab Lý lịch thiết bị (`history/page.tsx`)

**Picker tích hợp Thiết bị / Xe** (unified, không tách riêng):

- 1 button trigger duy nhất — label thay đổi theo mode: "N xe đã chọn" hoặc "N thiết bị đã chọn"
- Dropdown mở ra gồm: filter **Bộ phận** (select) + ô tìm kiếm nhanh (input) + danh sách checkbox
- **Khi bộ phận = "Đội xe"** (`isVehicleMode = true`): danh sách hiện xe từ `dispatch_vehicles` — mỗi item hiện `code` (monospace) + `name` + biển số / loại xe
- **Khi bộ phận ≠ "Đội xe"** (kể cả "Tất cả"): danh sách hiện thiết bị từ `maintenance_assets` — mỗi item hiện `ma_tb` (monospace) + `ten_tb` + bộ phận
- Đổi bộ phận → xóa selection của mode vừa rời (tránh trộn xe và thiết bị)
- State: `selectedAssetIds: string[]` cho thiết bị, `selectedVehicleIds: string[]` cho xe — chỉ 1 mảng active tại một thời điểm
- Chip tags bên dưới trigger hiện riêng từng loại (`ma_tb` + `ten_tb` cho thiết bị; `code` + `name` cho xe)
- Nút "Chọn tất cả (N)" và "Bỏ chọn tất cả" hoạt động trên mode đang active
- Dropdown đóng khi click ngoài (`useRef` + `mousedown` listener)

**Nút "In lý lịch"** — 1 nút duy nhất, phân nhánh F01/F02 theo loại đang chọn:

- Chưa chọn: xám `bg-slate-200 text-slate-400 cursor-not-allowed`, không navigate
- Xe được chọn: URL `?type=ly_lich_xe&vehicle_ids=id1,id2,...` → mẫu F02 (1 trang/xe)
- Thiết bị được chọn: URL `?type=ly_lich&asset_ids=id1,id2,...` → mẫu F01 (1 trang/thiết bị)
- Có selection: đen đậm `bg-slate-700 hover:bg-slate-800 text-white`, click mở tab in
- Luôn dùng `<Link>` duy nhất, chỉ thay className — **không toggle giữa `<span>` và `<Link>`**
- Label: "In lý lịch (N xe)" hoặc "In lý lịch (N thiết bị)" tuỳ mode

**Kỹ thuật query**: Do Supabase JS v2 không hỗ trợ `.order("related_table(col)")` cross-table, lịch sử phải dùng two-step query:

1. Query `maintenance_records` với filter/order trước → lấy danh sách `id`
2. Query `maintenance_record_lines` với `.in("record_id", ids)` rồi filter thêm:
   - Nếu có `selectedVehicleIds` → `.in("dispatch_vehicle_id", selectedVehicleIds)`
   - Nếu có `selectedAssetIds` → `.in("asset_id", selectedAssetIds)`
3. Client-side sort kết quả cuối

---

## Thông báo BGĐ (`/api/maintenance/notify`)

> ⚠️ **Đính chính 2026-09-04**: nút **"Thông báo BGĐ"** mô tả bên dưới **KHÔNG còn tồn tại trong
> code** (grep `"Thông báo"` toàn `src/app/dashboard/maintenance/` = 0 kết quả). Route
> `/api/maintenance/notify` hiện chỉ có **1 call site duy nhất**: `handleResubmit` ở
> `records/[id]/page.tsx` (nút "Gửi duyệt lại", chỉ hiện khi `trang_thai === "tu_choi"` — dữ liệu
> lịch sử từ trước khi bỏ nút "Từ chối") ⇒ thực tế gần như không bao giờ chạy. Route
> `/api/maintenance/notify-reject` là **dead code** (0 call site). Phần mô tả kênh Telegram/Email
> dưới đây vẫn đúng với code của route, giữ lại làm tham chiếu.
>
> Thông báo cho luồng **ký duyệt điện tử** (thay thế luồng `cho_duyet → da_duyet` cũ) nằm ở
> `src/lib/signing/notify.ts` — xem mục "Thông báo ký số dùng chung" cuối file này.

Gọi API route `POST /api/maintenance/notify` với `{ recordId, factoryId }`.

### Kênh 1 — Telegram

- Gửi đến group cấu hình bởi `TELEGRAM_BOT_TOKEN` và `TELEGRAM_CHAT_ID`
- Nội dung HTML có: mã biên bản, hạng mục, bộ phận, ngày, người tạo, thiết bị, BGĐ phụ trách, Giám đốc
- Link "Xem và phê duyệt biên bản" trỏ về `{NEXT_PUBLIC_APP_URL}/dashboard/maintenance/records/{id}`

### Kênh 2 — Email (Gmail SMTP)

- Lấy email của `bgd_phu_trach` và `giam_doc` từ bảng `maintenance_staff.email`
- Gửi qua `nodemailer` với Gmail SMTP, xác thực bằng App Password (không phải mật khẩu thường)
- Email HTML có header cam, bảng thông tin biên bản, nút CTA link về trang chi tiết

### Biến môi trường cần thiết

```
TELEGRAM_BOT_TOKEN=<bot token>
TELEGRAM_CHAT_ID=<group chat id (âm)>
GMAIL_USER=<gmail gửi đi>
GMAIL_APP_PASSWORD=<Google App Password — bật 2FA trước, tạo tại Google Account → Security → App passwords>
NEXT_PUBLIC_APP_URL=https://qlsxkpt.vercel.app  (fallback nếu không có)
```

### Xử lý lỗi

- Hai kênh hoạt động độc lập — lỗi một kênh không ảnh hưởng kênh còn lại
- HTTP 207 trả về khi có lỗi một phần, kèm mảng `errors`
- Nếu `GMAIL_APP_PASSWORD` trống → bỏ qua email, không báo lỗi

### Thiết lập email nhân sự

Sau khi chạy migration thêm cột `email`, vào **Cài đặt → Bảo trì → Nhân sự bảo trì** để điền email cho từng BGĐ / Giám đốc.

---

## In biên bản (9 type)

| `?type=`          | Mẫu in                                | Áp dụng                                                   |
| ----------------- | ------------------------------------- | --------------------------------------------------------- |
| `su_co`           | F13 — Biên bản kiểm tra sự cố         | Sửa chữa + Đội xe + `loai_sua_chua = lon` (nút "Sự cố")   |
| `de_nghi`         | F10 + F15 — Giấy đề nghị + Nghiệm thu | Sửa chữa + Đội xe + `loai_sua_chua = lon` (nút "Đề nghị") |
| `su_co_nho`       | F13 + F10 + F15 + Ảnh gộp 1 PDF       | Sửa chữa **ngoài** Đội xe                                 |
| `bao_duong`       | F03 + F15 + Ảnh                       | Bảo dưỡng **ngoài** Đội xe                                |
| `bao_duong_xe`    | F03 + F15 + F06 + Ảnh                 | Bảo dưỡng + Đội xe                                        |
| `sua_chua_nho_xe` | F08 + F15SmallVehicle + F06 + Ảnh     | Sửa chữa + Đội xe + `loai_sua_chua = nho`                 |
| `ly_lich`         | F01 — Lý lịch máy móc / thiết bị      | Thiết bị **ngoài** Đội xe, từ tab Lý lịch                 |
| `ly_lich_xe`      | F02 — Lý lịch xe máy (3 section)      | Xe Đội xe (`dispatch_vehicles`), từ tab Lý lịch           |
| `bao_cao_ky`      | F07 — Báo cáo công tác bảo trì theo kỳ | Từ tab **Biên bản** (`records/page.tsx`, không phải Lý lịch thiết bị), xem mục riêng bên dưới |

Tất cả dùng chung `print/page.tsx`, phân nhánh theo `type` và `record_id` / `asset_ids` / `vehicle_id` query param.

### F07 — Báo cáo công tác bảo trì theo kỳ (KHXD-QT02-F07, 2026-08-20)

Đặt tại tab **Biên bản** (`src/app/dashboard/maintenance/records/page.tsx`), **không đụng** tab Lý
lịch thiết bị (`history/page.tsx` — giữ nguyên 100% như trước, kể cả picker Thiết bị/Xe và logic
"In lý lịch" F01/F02).

- Tab Biên bản có thêm: `filterHangMuc`/`filterBoPhan` đổi từ đơn-select sang **multi-select**
  (dùng `FilterMultiSelect`, `HANG_MUC_LIST`/`BO_PHAN_LIST` từ `maintenance-data.ts`, trống =
  tất cả); thêm mới **Thiết bị/Xe** (multi-select gộp `maintenance_assets` + `dispatch_vehicles`,
  lọc theo Bộ phận đã chọn — bộ phận "Đội xe" → hiện xe, các bộ phận khác → hiện thiết bị, trống
  = gộp cả hai); thêm mới **Từ ngày/Đến ngày** (mặc định đầu tháng hiện tại → hôm nay qua
  `getFirstDayOfMonthISO()`/`getTodayISODate()` trong `src/lib/date-utils.ts`, áp dụng lọc
  `ngay` cho cả bảng trên màn hình lẫn báo cáo in). `filterTrangThai` giữ nguyên đơn-select.
- Nút "In Báo cáo theo kỳ (F07)" ở header, gate `maintenance.print` (tái dùng đúng permission
  duy nhất của mọi tính năng in trong module này) — disabled khi Từ ngày/Đến ngày trống. URL:
  `?type=bao_cao_ky&from=...&to=...&bo_phan=...&hang_muc=...&asset_ids=...&vehicle_ids=...`
  (4 param sau chỉ có khi đã chọn, trống = "tất cả" ở phía server).
- **Quan trọng**: báo cáo in **LUÔN chỉ lấy biên bản `trang_thai = "da_duyet"`**, bất kể filter
  Trạng thái trên màn hình đang chọn gì — `trang_thai` **không** được truyền qua URL, luôn hard-code
  trong `print/page.tsx`. Có dòng chú thích nhỏ cạnh nút in nhắc điều này.
- Khi chọn nhiều Bộ phận, báo cáo chia thành **các phiếu độc lập, ngắt trang riêng** (giống cách
  F01 in mỗi thiết bị 1 trang) — mỗi Bộ phận có tiêu đề, bảng riêng (sắp theo ngày tăng dần,
  KHÔNG tách theo Hạng mục), khối quy đổi USD riêng, khối ký tên (LÃNH ĐẠO ĐƠN VỊ | LẬP BIỂU)
  riêng. Chỉ in Bộ phận thực sự có dữ liệu khớp bộ lọc trong kỳ.
- 1 dòng báo cáo = 1 `maintenance_record_line` (không phải 1 biên bản — biên bản có thể có nhiều
  thiết bị/xe). Nếu có lọc thêm Thiết bị/Xe cụ thể, chỉ dòng khớp thiết bị/xe đó được đưa vào
  (không phải toàn bộ dòng của biên bản chứa nó).
- Cột "Nội dung sửa chữa/bảo dưỡng" map theo Hạng mục của biên bản: Sửa chữa →
  `cac_khac_phuc || noi_dung` (không có khái niệm "nội dung chung"); Bảo dưỡng → merge với nội
  dung chung cấp biên bản theo đúng thứ tự canonical của F15
  (`mergeNoidung(record.cac_khac_phuc_chung, line.cac_khac_phuc) ||
  mergeNoidung(record.noi_dung_chung, line.noi_dung)`, hàm `mergeNoidung()` dùng chung đã có
  sẵn trong `print/page.tsx`). Ô hiển thị dùng `whiteSpace: "pre-wrap"` để xuống dòng đúng khi
  nội dung chung + nội dung riêng được nối bằng `\n`.
  - **Bug đã fix (2026-08-20, sau test tay)**: bản đầu chỉ đọc `line.noi_dung`/`line.cac_khac_phuc`
    riêng từng dòng, không merge nội dung chung cấp biên bản — với biên bản "Bảo dưỡng nhiều
    thiết bị" dùng "Nội dung chung" (xem mục "Nội dung chung cho Bảo dưỡng nhiều thiết bị" phía
    trên), TOÀN BỘ các dòng thiết bị trong biên bản đó in ra cột Nội dung trống (`—`) dù biên bản
    có nội dung thật ở cấp chung — đã xác nhận bằng ảnh in thật (`cung_cap_dl/0.png`, biên bản
    `MT-010826/001` in ra 11+ dòng đều `—`/`$0`). Query `records` đã thêm `noi_dung_chung,
    cac_khac_phuc_chung` vào `.select()` để có dữ liệu merge.
  - **Không lọc bỏ dòng có "Tổng giá trị" = 0** — người dùng xác nhận dòng có Nội dung thật nhưng
    giá trị $0 vẫn phải hiển thị làm tham khảo (không phải rác cần loại), chỉ cột Nội dung là cần
    sửa đúng, không cần thêm cơ chế lọc/ẩn dòng nào.
- Cột "Tổng giá trị" = `chi_phi_dk + cong_tho` của dòng (cùng `loai_tien`).
- Cột "Số Km/giờ hoạt động" = `km_dong_ho` — chỉ có giá trị thật cho dòng thuộc Đội xe (giới hạn
  schema hiện có, không phải lỗi); các bộ phận khác luôn hiện "—".
- Footer mỗi phiếu: `"Quy đổi sang đơn giá USD 1USD={rate}VND; 1USD={rate} Riel: {tổng} USD"` —
  tổng = `Σ convertCurrency(chi_phi_dk+cong_tho, loai_tien, "USD")` theo tỷ giá đã hydrate (xem
  mục "Tỷ giá quy đổi USD" bên dưới). "LẬP BIỂU" tự điền tên người đang đăng nhập
  (`user.full_name`), "LÃNH ĐẠO ĐƠN VỊ" để trống chờ ký tay.

### Tỷ giá quy đổi USD (2026-08-20) — cấu hình được, thay thế hard-code cũ

- `src/lib/currency.ts`'s `USD_RATE` đổi từ hằng số sang biến mutable per-tab, có thể ghi đè qua
  `setCurrencyRates({ vnd, khr })` (giữ nguyên mặc định `VND: 25000, KHR: 4100` nếu factory chưa
  cấu hình/giá trị null/0). `getCurrencyRates()` đọc lại giá trị hiện tại. Chữ ký `CURRENCIES`/
  `currencySymbol`/`convertCurrency` giữ nguyên, không đổi call site nào ngoài phạm vi hydrate.
- Cấu hình tại **Cài đặt → Danh mục → Thông tin công ty**, card "Tỷ giá quy đổi USD" (2 field
  `factories.ty_gia_usd_vnd`/`ty_gia_usd_khr`, migration
  `supabase/migrations/20260820_factories_currency_rates.sql` — **cần chạy thủ công**). Dùng
  chung nút "Lưu thông tin" đã có sẵn của card "Thông tin công ty (EUDR Seller)" (cả 3 card dùng
  chung 1 state `factoryInfo`).
- Hydrate ở 2 nơi cần `convertCurrency`: `records/[id]/page.tsx` (bootstrap, ảnh hưởng ngưỡng
  Lớn/Nhỏ >200 USD và Chi phí ước tính từ vật tư) và `print/page.tsx` (chỉ khi
  `type=bao_cao_ky`, trước khi tính tổng USD).
- Đã verify bằng grep `convertCurrency` toàn repo: hàm này **chỉ dùng trong module Bảo trì** —
  đổi tỷ giá không ảnh hưởng Kho vật tư/Cài đặt (2 nơi đó chỉ dùng `CURRENCIES`/`currencySymbol`,
  không phụ thuộc tỷ giá).
- Số liệu mặc định 25.000/4.100 là số THẬT đang chạy trong code kể từ trước khi có tính năng
  này — không phải 4.000/26.500 như phần ghi chú lịch sử cũ phía dưới (đã lỗi thời).

**Chưa test tay** (2026-08-20) — cần: chạy migration trên Supabase SQL Editor; nhập tỷ giá tùy
chỉnh trong Cài đặt rồi xác nhận ngưỡng Lớn/Nhỏ và báo cáo F07 dùng đúng tỷ giá mới; test đủ các
kịch bản filter (nhiều Bộ phận, Thiết bị/Xe cụ thể, đổi Trạng thái màn hình xem báo cáo vẫn chỉ
in Đã duyệt, xóa Từ ngày để xác nhận nút bị khóa); xác nhận tab Lý lịch thiết bị không đổi gì.

### Nút in trên trang chi tiết — Sửa chữa + Đội xe (sau khi da_duyet)

| `loai_sua_chua` | Nút hiển thị                                     |
| --------------- | ------------------------------------------------ |
| `nho`           | 1 nút "Sửa chữa nhỏ" → `sua_chua_nho_xe`         |
| `lon`           | 2 nút "Sự cố" → `su_co` và "Đề nghị" → `de_nghi` |
| chưa rõ (null)  | 2 nút "Sự cố" + "Đề nghị" (fallback về `lon`)    |

### F08 — Giấy đề nghị sửa chữa nhỏ thường xuyên (KHXD-QT02-F08)

- Subtitle: "(Áp dụng cho sửa chữa nhỏ, thường xuyên)"
- Fields per line: Xe/Thiết bị, Biển số, **Chỉ số đồng hồ Km/giờ** (`km_dong_ho`), Họ tên lái xe
- Nội dung: 1/ Mức độ hư hỏng (`noi_dung`), 2/ Lý do hư hỏng (`nguyen_nhan`), 3/ Hướng sửa chữa + tạm tính (`cac_khac_phuc`)
- Ký 3 cột: Giám đốc NM | Nhân viên phụ trách | Tài xế

### F15SmallVehicle — Biên bản nghiệm thu sửa chữa nhỏ (KHXD-QT02-F15 variant nhỏ)

- Subtitle: "(Áp dụng cho sửa chữa nhỏ, thường xuyên)"
- Participants: GĐ NM, BGĐ phụ trách, Nhân viên phụ trách, **Đội trưởng đội xe** (`phu_trach_bao_tri`), **Tài xế** (`ten_tai_xe`)
- Section "Chất lượng:" → `chat_luong`
- Ký 4 cột: BGĐ | NV phụ trách | Tài xế | GĐ NM

### F02 — Lý lịch xe máy (KHXD-QT02-F02)

URL (multi): `?type=ly_lich_xe&vehicle_ids=<uuid1>,<uuid2>,...&from=<date>&to=<date>` — từ tab Lý lịch (ưu tiên)  
URL (legacy/single): `?type=ly_lich_xe&vehicle_id=<uuid>&from=<date>&to=<date>` — từ trang chi tiết biên bản (backward-compat)

- **Section I**: Lịch sử người vận hành — query từ `dispatch_vehicle_driver_assignments` JOIN `dispatch_drivers`
  - Columns: STT | Họ tên | Từ ngày | Đến ngày | Ghi chú
- **Section II**: Bảo trì-Bảo dưỡng — `maintenance_records` filter `hang_muc = Bảo dưỡng` + `dispatch_vehicle_id`
  - Columns: Ngày | Cấp bảo dưỡng Km/giờ (`km_dong_ho`) | Nội dung | Giá trị | Người thực hiện | Người theo dõi
- **Section III**: Sửa chữa — `maintenance_records` filter `hang_muc = Sửa chữa` + `dispatch_vehicle_id`
  - Columns: Ngày | Chỉ số đồng hồ Km/giờ (`km_dong_ho`) | Nội dung | Giá trị | Người thực hiện | Người theo dõi
- Ký 4 cột: Người lập | Tài xế | BGĐ phụ trách | GĐ NM
- Footer: `KHXD-QT02-F02 (01-15/05/2026)`

**Trang in bypass sidebar**: `dashboard/layout.tsx` kiểm tra `pathname.includes("/print")` và render `{children}` trực tiếp, không có sidebar.

### Nút in trên trang chi tiết biên bản

Logic điều kiện hiển thị nút in (`records/[id]/page.tsx`):

| `hang_muc` | `bo_phan`    | Khi `da_duyet`                                 | Khi chưa duyệt |
| ---------- | ------------ | ---------------------------------------------- | -------------- |
| Sửa chữa   | ngoài Đội xe | 1 nút "In biên bản" → `su_co_nho`              | 1 nút disabled |
| Sửa chữa   | Đội xe       | 2 nút "Sự cố" + "Đề nghị" → `su_co`, `de_nghi` | 2 nút disabled |
| Bảo dưỡng  | ngoài Đội xe | 1 nút "In biên bản" → `bao_duong`              | 1 nút disabled |
| Bảo dưỡng  | Đội xe       | 1 nút "In biên bản" → `bao_duong_xe`           | 1 nút disabled |

Nút in clickable (`<Link>`) khi `trang_thai === "da_duyet"`; trạng thái khác là `<span>` cursor-not-allowed có tooltip.

### Cấu trúc mẫu in

**F13 (`PrintSuCo`)** — Biên bản kiểm tra sự cố (KHXD-QT02-F13):

- Header: Tên NM (12px, màu #000000) + Bộ phận | QR code góc trên phải; tiêu đề 13pt
- "Hôm nay vào lúc ... giờ, ngày ... tháng ... năm ..."
- "Chúng tôi gồm:" — thứ tự cố định từ lớn đến nhỏ:
  1. `giam_doc` → chức vụ từ `staffMap` hoặc "Giám đốc nhà máy"
  2. `bgd_phu_trach` → chức vụ từ `staffMap` hoặc "BGĐ phụ trách"
  3. `nv_phu_trach` (nếu có) → chức vụ từ `staffMap` hoặc "Nhân viên phụ trách"
  4. `phu_trach_bao_tri` (nếu có) → chức vụ từ `staffMap` hoặc "Phụ trách bảo trì"
  5. **Tổ trưởng cơ điện từ `nguoi_thuc_hien`** (nếu có): lọc `staffMap.get(name)` chứa "tổ trưởng" **VÀ** "cơ điện" → thêm người thật vào cuối danh sách với tên và chức vụ thật
  - Nếu cả 3, 4 đều trống **VÀ** không tìm được Tổ trưởng cơ điện từ `nguoi_thuc_hien` → thêm placeholder `"................................."` – Tổ trưởng cơ điện
  - **Không** thêm `nguoi_tao`, **Không** thêm `nguoi_thuc_hien` (trừ Tổ trưởng cơ điện như trên)
  - Placeholder name="" hiển thị dòng gạch để ký tay

```typescript
const toTruongCoDien = record.nguoi_thuc_hien.filter((name) => {
  const role = staffMap.get(name)?.toLowerCase() || "";
  return role.includes("tổ trưởng") && role.includes("cơ điện");
});
const participants: { name: string; role: string }[] = [];
if (record.giam_doc)
  participants.push({
    name: record.giam_doc,
    role: staffMap.get(record.giam_doc) || "Giám đốc nhà máy",
  });
if (record.bgd_phu_trach)
  participants.push({
    name: record.bgd_phu_trach,
    role: staffMap.get(record.bgd_phu_trach) || "BGĐ phụ trách",
  });
if (record.nv_phu_trach)
  participants.push({
    name: record.nv_phu_trach,
    role: staffMap.get(record.nv_phu_trach) || "Nhân viên phụ trách",
  });
if (record.phu_trach_bao_tri)
  participants.push({
    name: record.phu_trach_bao_tri,
    role: staffMap.get(record.phu_trach_bao_tri) || "Phụ trách bảo trì",
  });
for (const name of toTruongCoDien) {
  participants.push({ name, role: staffMap.get(name) || "Tổ trưởng cơ điện" });
}
if (
  !record.nv_phu_trach &&
  !record.phu_trach_bao_tri &&
  toTruongCoDien.length === 0
)
  participants.push({ name: "", role: "Tổ trưởng cơ điện" });
```

- Per thiết bị: Tên máy, số hiệu, Tình trạng sự cố, Nguyên nhân, Cách khắc phục, vật tư
  - Nội dung sau dấu hai chấm viết liền trên **cùng dòng** với label: "Tình trạng sự cố: [nội dung]"
  - Nếu trống: label hiện trước, blank lines bên dưới để ký tay
  - **Không hiển thị chi phí ước tính** trong F13 (chi phí thuộc F10)
  - **"Vật tư sử dụng:"** và trạng thái nằm trên **cùng 1 dòng**:
    - Có vật tư → hiện `MaterialsTable` ngay bên dưới label
    - Không có → `<span className="italic">Không có</span>` inline ngay sau label
- **"Kết luận và những kiến nghị..."**: label + nội dung viết **inline cùng dòng**:
  - Có `ghi_chu` → in nội dung liền sau label
  - Trống → `<BlankLine count={3} />` bên dưới label
- Ký tên 4 cột: BGĐ phụ trách | Nhân viên kỹ thuật | Tổ cơ điện | Giám đốc nhà máy
- Footer: `KHXD-QT02-F13 (01-15/05/2026)`

**Kỹ thuật `staffMap` (dùng cho F13, F15, F15BaoDuong)**:

- Sau khi load record, fetch `maintenance_staff` theo `factory_id` của record
- Build `Map<string, string>` với key = `ten`, value = `chuc_vu`
- Truyền vào `PrintSuCo`, `PrintF15`, `PrintF15BaoDuong` qua prop `staffMap`
- Wrappers `PrintDeNghi`, `PrintSuCoNho`, `PrintBaoDuong`, `PrintBaoDuongXe` nhận và truyền tiếp `staffMap` xuống
- **Dùng để tra chức vụ**: `staffMap.get(name)` → tên chức vụ thật; fallback là label mặc định theo vai trò
- **Lọc Tổ trưởng cơ điện**: `staffMap.get(name)?.toLowerCase()` chứa `"tổ trưởng"` **VÀ** `"cơ điện"` → người thật; không phụ thuộc string so sánh cứng

**F10 (`PrintF10`)** — Giấy đề nghị sửa chữa (KHXD-QT02-F10):

- "Kampong Thom, ngày ... tháng ... năm ..." (căn phải)
- "Kính gửi: Giám đốc Nhà máy..."
- Đề nghị cho sửa chữa: tên máy, đính kèm biên bản số
- Thời gian, người thực hiện, bảng nội dung thay thế
- Vật tư: dòng label **"Vật tư thay thế:"** + nội dung trên **cùng 1 dòng**:
  - Nếu có vật tư → hiện `MaterialsTable` ngay bên dưới label
  - Nếu không có → `<span className="italic text-slate-500">Không có</span>` inline ngay sau label
  - **Không** dùng bảng rỗng 3 hàng, **không** để "Không có" xuống dòng riêng
- Ký tên 3 cột: Giám đốc nhà máy | NV kỹ thuật | BGĐ phụ trách
- Footer: `KHXD-QT02-F10 (01-15/05/2026)`

**F15 (`PrintF15`)** — Biên bản nghiệm thu (KHXD-QT02-F15):

- "Xe/máy/thiết bị: ... Biển số/số hiệu: ..."
- "Căn cứ: Giấy đề nghị sửa chữa số ..."
- "Hôm nay, ngày ... Tại ..."
- "Chúng tôi gồm:" — thứ tự giống F13 (format "Ông: [Tên] – [Chức vụ]"):
  1. `giam_doc` → staffMap hoặc "Giám đốc Nhà máy"
  2. `bgd_phu_trach` → staffMap hoặc "BGĐ phụ trách"
  3. `nv_phu_trach` (nếu có) → staffMap hoặc "Nhân viên phụ trách"
  4. `phu_trach_bao_tri` (nếu có) → staffMap hoặc "Phụ trách bảo trì"
  - Nếu cả 3 và 4 đều trống → thêm dòng `Ông: "................................." – Tổ trưởng cơ điện`
  - **Không** hiển thị `nguoi_thuc_hien` trong F15
- **"Khối lượng đã sửa chữa, thay thế phụ tùng:"** viết **inline** cùng dòng với nội dung (`cac_khac_phuc` hoặc `noi_dung`):
  - 1 thiết bị: `<span>Khối lượng đã sửa chữa...: </span>[nội dung]` trên cùng 1 dòng
  - Nhiều thiết bị: mỗi device có số thứ tự + tên, rồi label + nội dung inline bên dưới
  - Bảng vật tư (nếu có) hiện bên dưới từng device (không hiện Đơn giá / Nguồn)
- Checkbox ☐ Đạt yêu cầu / ☐ Không đạt
- Giá trị sửa chữa
- **Kết luận**: 2 dòng kẻ, mỗi dòng cao `2rem` (1.5x line-height chuẩn) với `border-bottom` nhạt để ký tay
- Ký tên **3 cột** (đã bỏ "Người nghiệm thu"): BGĐ phụ trách | Nhân viên phụ trách | Giám đốc nhà máy
- Footer: `KHXD-QT02-F15 (01-15/05/2026)`

**F03 (`PrintF03`)** — Giấy đề nghị bảo trì - sửa chữa (KHXD-QT02-F03):

- Dùng cho **cả 2 type bảo dưỡng** (`bao_duong` và `bao_duong_xe`)
- "Kampong Thom, ngày ... tháng ... năm ..." (căn phải)
- Tiêu đề: "GIẤY ĐỀ NGHỊ BẢO TRÌ - SỬA CHỮA" (13pt, uppercase, căn giữa)
- Dòng Mã thiết bị + Tên thiết bị per line
- "Kính gửi: Giám đốc nhà máy chế biến."
- "Kính đề nghị giám đốc nhà máy cho bảo dưỡng xe, máy móc, thiết bị như sau:"
- Per thiết bị (đánh số nếu nhiều):
  - "1/ Nội dung bảo dưỡng:" + `line.noi_dung` hoặc `BlankLine(3)` nếu trống
  - "2/ Lý do bảo dưỡng:" + `line.nguyen_nhan` hoặc `BlankLine(3)` nếu trống
- Ký tên 4 cột: BGĐ phụ trách | Nhân viên phụ trách | Giám đốc nhà máy | Tổ cơ điện
- Footer: `KHXD-QT02-F03 (01-15/05/2026)`

**F15BaoDuong (`PrintF15BaoDuong`)** — Biên bản nghiệm thu cho Bảo dưỡng (KHXD-QT02-F15):

- Dùng thay cho `PrintF15` trong 2 type bảo dưỡng; **không dùng cho Sửa chữa**
- Sub-title: "(Áp dụng cho bảo dưỡng định kỳ)"
- Căn cứ: Giấy đề nghị bảo trì số …
- "Chúng tôi gồm:" — participants theo bộ phận:
  - **Non-Đội xe**: giam_doc → bgd_phu_trach → nv_phu_trach (→ placeholder tổ trưởng nếu thiếu cả nv/phu_trach_bao_tri)
  - **Đội xe**: giam_doc → bgd_phu_trach → nv_phu_trach → ten_tai_xe của dòng đầu tiên (vai trò "Lái xe")
- Label: "Khối lượng **đã bảo dưỡng**, thay thế phụ tùng:" (khác F15 sửa chữa)
- Ký tên:
  - Non-Đội xe: 3 cột — BGĐ phụ trách | Nhân viên phụ trách | Giám đốc nhà máy
  - Đội xe: 4 cột — BGĐ phụ trách | Nhân viên phụ trách | Tài xế | Giám đốc nhà máy
- Footer: `KHXD-QT02-F15 (01-15/05/2026)`

**F06 (`PrintF06`)** — Phiếu hoàn thành công việc bảo trì (KHXD-QT02-F06):

- Chỉ dùng cho type `bao_duong_xe` (Bảo dưỡng Đội xe)
- Sub-title: "(Áp dụng cho xe ôtô vận chuyển mủ)"
- Biển số / Tên lái xe per dòng xe
- Căn cứ giấy đề nghị bảo trì số {ma_bb}
- "Kết quả bảo dưỡng bao gồm:" — bảng per dòng xe: STT | Hạng mục | ĐVT | Số lượng | Thành tiền | Ghi chú
  - Hàng 1: Nhiên liệu bảo dưỡng (`line.nhien_lieu_su_dung`, `dvt_do`, `so_luong_do`)
  - Hàng 2..N: Phụ tùng thay thế (từng `line.materials[]`)
  - Hàng cuối trước cộng: Công thợ (`line.cong_tho`)
  - Hàng Cộng: tổng thành tiền tất cả dòng
- Ký tên 4 cột: BGĐ phụ trách | Nhân viên phụ trách | Tài xế | Giám đốc nhà máy
- Footer: `KHXD-QT02-F06 (01-15/05/2026)`

**F01 (`PrintLyLich`)** — Lý lịch máy móc / thiết bị (KHXD-QT02-F01):

- **Section I**: Thông tin thiết bị (Tên, Mã, Bộ phận, Năm sử dụng, Biển số nếu là xe)
- **Section II**: "BẢO TRÌ, SỬA CHỮA, THAY THẾ PHỤ TÙNG" — bảng 6 cột: STT | Thời gian | Nội dung | Giá trị | Người thực hiện | Người theo dõi
- Ký tên 4 cột: Người lập | Tổ cơ điện | BGĐ phụ trách | Giám đốc nhà máy
- Footer: `KHXD-QT02-F01 (01-15/05/2026)`

**Component `DocumentFooter`**: render ở cuối mỗi mẫu in — mã tài liệu + ngày ban hành dạng `(01-15/05/2026)`, canh trái, viền trên mỏng. **Không** hiển thị "Lần ban hành: 01" riêng bên phải.

**Cấu trúc `SignatureRow`**: Chức vụ → khoảng trắng `h-16` (≈2.5 cm để ký tay) → Tên → "(Ký và ghi rõ họ tên)". **Không có đường kẻ ngang** giữa khoảng ký và tên (`border-t` đã bỏ).

**`CompanyHeader`**: font `12px`, màu `#000000`, không có `tracking-wide`. Tên công ty in đậm uppercase, dòng bộ phận bên dưới cùng cỡ chữ.

**Typography toàn mẫu**:

- Body text: `font-size: 12pt` (CSS `@page`), `leading-5`, `space-y-0.5`
- Tiêu đề h2: `font-size: 13pt` (inline style)
- Khoảng cách giữa section: `mt-2` (giảm từ `mt-4`)

**Divider giữa các mẫu** (PrintSuCoNho, PrintDeNghi): chỉ dùng `page-break-before-always` + margin, **không** có `border-t-2 border-dashed`.

### Print URL params

| Param         | Mô tả                                                                                                                  |
| ------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `type`        | `su_co` \| `de_nghi` \| `su_co_nho` \| `bao_duong` \| `bao_duong_xe` \| `sua_chua_nho_xe` \| `ly_lich` \| `ly_lich_xe` |
| `record_id`   | UUID biên bản (dùng cho su_co / de_nghi / su_co_nho / bao_duong / bao_duong_xe / sua_chua_nho_xe)                      |
| `asset_id`    | UUID 1 thiết bị (ly_lich đơn)                                                                                          |
| `asset_ids`   | Danh sách UUID cách nhau dấu phẩy — **multi-device ly_lich**                                                           |
| `vehicle_id`  | UUID xe từ `dispatch_vehicles` (ly_lich_xe đơn — legacy/backward-compat từ trang chi tiết biên bản)                    |
| `vehicle_ids` | Danh sách UUID cách nhau dấu phẩy — **multi-vehicle ly_lich_xe** (từ tab Lý lịch, ưu tiên hơn `vehicle_id`)            |
| `from`        | Ngày bắt đầu lọc (ly_lich / ly_lich_xe)                                                                                |
| `to`          | Ngày kết thúc lọc (ly_lich / ly_lich_xe)                                                                               |

Multi-device ly_lich: `?type=ly_lich&asset_ids=uuid1,uuid2,uuid3&from=...&to=...` → mỗi thiết bị 1 trang F01, ngăn cách bằng `page-break-before-always`.

Multi-vehicle ly_lich_xe: `?type=ly_lich_xe&vehicle_ids=uuid1,uuid2&from=...&to=...` → mỗi xe 1 trang F02, ngăn cách bằng `page-break-before-always`.  
Legacy single: `?type=ly_lich_xe&vehicle_id=uuid&from=...&to=...` → 1 trang F02 (backward-compat).

---

## Permissions

```
maintenance.view
maintenance.create
maintenance.edit
maintenance.delete
maintenance.approve
maintenance.print
maintenance.export_file
```

Guard bắt buộc ở cả UI và logic thao tác.

---

## Settings (Cài đặt)

Tab `Bảo trì` trong `/dashboard/settings` có 4 sub-tab:

- `Thiết bị`: CRUD `maintenance_assets` (filter theo bộ phận, phân loại máy móc/xe)
- `Nhân sự bảo trì`: CRUD `maintenance_staff`
- `Xe & Tài xế`: CRUD `dispatch_vehicles` + `dispatch_vehicle_driver_assignments` — chuyển từ tab "Cấu hình nhà máy" (2026-05), dữ liệu và logic không thay đổi
- `Vật tư ngoài`: từ 2026-10-17 là `inventory_items` có `nguon_tao = 'bao_tri_mua_ngoai'` (xem mục "Vật tư mua ngoài tạo vào inventory_items" cuối file); `maintenance_external_materials` chỉ còn là dữ liệu lịch sử

---

## Cấu trúc thư mục

```text
src/app/dashboard/maintenance/
  page.tsx                   -- Overview: KPI cards (BB tháng, chờ duyệt, chi phí)
  records/
    page.tsx                 -- Danh sách biên bản + bộ lọc
    new/page.tsx             -- Redirect sang [id] với id="new"
    [id]/page.tsx            -- Form tạo / chỉnh sửa / xem chi tiết
  history/page.tsx           -- Lý lịch thiết bị / xe
  print/page.tsx             -- In biên bản (6 type: su_co/de_nghi/su_co_nho/bao_duong/bao_duong_xe/ly_lich), không có sidebar
  _components/
    maintenance-shell.tsx    -- Shell layout sidebar
    maintenance-data.ts      -- Types, data loaders, helpers
```

---

## Quy tắc UI

### Asset picker

- Dùng card picker inline (không tách component riêng) theo kiểu `CompactItemSelectorCard` của inventory
- Mỗi card: `ma_tb` (monospace), `ten_tb` (2-line clamp), loại (Xe / Máy + biển số nếu có)
- Viền cam + dấu check cam khi đã chọn; badge đếm số đã chọn ở tiêu đề; nút "Bỏ chọn tất cả"
- Ô tìm kiếm lọc theo mã hoặc tên, nổi phía trên grid card — container ô tìm kiếm phải có `z-10` để không bị thẻ card đè lên
- Grid: `grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5`

### Dòng thiết bị

- Mỗi dòng là 1 block expand/collapse với header cam
- Header hiển thị tên + mã + badge Lớn/Nhỏ (Sửa chữa)
- **Không dùng `overflow-hidden` trên wrapper của dòng thiết bị** — để dropdown vật tư (`position: absolute, bottom-full`) có thể nổi lên phía trên mà không bị cắt; thay bằng `rounded-t-xl` trực tiếp trên header

#### Ảnh hiện trường per dòng (tối đa 6)

- Hiển thị dạng thumbnail nhỏ (`w-14 h-14`, object-cover) + nút × góc trên phải để xóa từng ảnh
- Nút **"Thêm ảnh"** (màu cam) cho phép chọn **nhiều file cùng lúc** (`<input multiple>`)
- Code tự động phân bổ: các URL được append vào `image_urls` theo thứ tự upload, tối đa 6
- Nút "Thêm ảnh" ẩn khi đã đủ 6 ảnh
- Upload qua shared hidden `<input type="file" multiple>` + `activeSlotRef` (chỉ track `lineId`, không track số slot)
- State upload: `uploadingSlot: string | null` (lineId của dòng đang upload)
- Ảnh upload lên bucket `order-files` với path `{factory_id}/maintenance/{timestamp}_{filename}`

**Rule in ảnh (`PrintImagesPage`)**: ảnh in theo `grid-cols-2` (không dùng `grid-cols-3`) để ảnh lớn hơn ~50%.

### Vật tư

- **Cả hai loại** `trong_kho` và `ben_ngoai` đều chọn từ **`inventory_items`** — không dùng `maintenance_external_materials` cho dropdown
- Dropdown chọn vật tư là **custom dropdown** (không phải `<select>` native) gồm:
  - Trigger button hiển thị tên vật tư đã chọn hoặc "— Chọn vật tư —"
  - Panel nổi (`z-50`, `shadow-2xl`) gồm ô tìm kiếm nhanh phía trên + danh sách scroll bên dưới (`max-h-72`, ~10 dòng)
  - Ô tìm kiếm nằm **bên trong dropdown**, không phải trường riêng ngoài form
  - Lọc theo mã hoặc tên vật tư; kết hợp với bộ lọc **Nhóm** (native `<select>`) phía trước
  - Click ngoài dropdown → đóng (dùng `pointerdown` document listener + `matDropdownRef`)
  - State: `activeMaterialDropdown: string | null` (mat.id đang mở)
- Hiển thị khác nhau theo nguồn:
  - `trong_kho`: hiện "Tồn: X" ở bên phải mỗi item trong dropdown
  - `ben_ngoai`: không hiện tồn
- `inventory_item_id` được lưu cho **cả** `trong_kho` và `ben_ngoai` — payload save không phân biệt loại nguồn
- Tồn kho lấy từ `inventory_stock_balances.on_hand` (không phải `quantity_on_hand`)
- **Cảnh báo inline**: Khi `so_luong > currentStock`, ô nhập chuyển viền đỏ và hiện text đỏ bên dưới: `"Vượt (X)"`
- **Chặn SAVE**: `handleSave` validate toàn bộ vật tư `trong_kho` trước khi gọi API; nếu có vật tư vượt tồn → hiện `saveError` đa dòng liệt kê từng vi phạm, không gọi Supabase
- **Chặn phê duyệt**: `handleApprove` validate lại lần nữa (tồn kho có thể thay đổi giữa lúc save và approve); hiện `saveError` và return sớm nếu bất kỳ vật tư nào vượt tồn
- Dropdown vật tư mở **lên trên** (`bottom-full mb-1`) — không dùng `top-full`; bắt buộc vì wrapper dòng thiết bị không có `overflow-hidden`
- `ben_ngoai` vẫn có trường Đơn giá và Loại tiền; `trong_kho` chỉ có Số lượng (không có Đơn giá)
- Mỗi loại có nút **"+ Thêm mới"** mở modal tạo vật tư mới trực tiếp vào `inventory_items`; sau khi lưu tự động chọn vào dòng và đóng modal

#### Chiều rộng các trường vật tư

| Trường   | Chiều rộng  | Ghi chú                      |
| -------- | ----------- | ---------------------------- |
| Nguồn    | `w-[88px]`  |                              |
| Nhóm     | `w-[180px]` | native `<select>`            |
| Tìm/Chọn | `flex-1`    | custom dropdown, min `180px` |
| ĐVT      | `w-[42px]`  |                              |
| Số lượng | `w-[50px]`  |                              |
| Đơn giá  | `w-[72px]`  | chỉ `ben_ngoai`              |
| Tiền tệ  | `w-[74px]`  | chỉ `ben_ngoai`              |

Font tất cả labels và inputs vật tư: `text-xs` (không dùng `text-[10px]`).

### Nhiên liệu sử dụng (Đội xe only)

- Trường `nhien_lieu_su_dung` hiển thị `<select>` load từ `inventory_items` thuộc nhóm danh mục có tên chứa `"nhiên liệu"` (so sánh case-insensitive)
- Khi chọn từ dropdown: `dvt_do` tự điền theo `unit` của item đã chọn và bị disabled (không chỉnh tay)
- Nút **"+ Nhập tên khác"** (styled border, hover cam) cho phép nhập text tự do; khi ở mode nhập tay nút đổi thành "← Chọn danh sách" để quay lại
- Khi load biên bản cũ: nếu `nhien_lieu_su_dung` không khớp với tên bất kỳ item nào trong danh sách → tự chuyển sang mode nhập tay (`fuelManualModes[lineId] = true`)
- Khi ở mode nhập tay: `dvt_do` có thể nhập tay; không ảnh hưởng tồn kho (chỉ lưu tên để đồng bộ tên gọi)

### Chất lượng sau sửa chữa (Đội xe — Sửa chữa only)

- Trường `chat_luong` dùng 2 radio button inline: **"Đạt"** và **"Không đạt"**
- Mặc định "Đạt" khi tạo mới (emptyLine/emptyLineFromVehicle khởi tạo `chat_luong = "Đạt"`)
- Logic `checked`: `line.chat_luong !== "Không đạt"` → Đạt; `line.chat_luong === "Không đạt"` → Không đạt
- Màu emerald cho "Đạt", màu đỏ cho "Không đạt"

### Nhân sự (cập nhật 2026-07-14)

- `nguoi_thuc_hien`: chip multi-select, chỉ hiển thị `nguoiThucHienStaff`
- `nv_phu_trach` (UI chỉ còn 1 field "Nhân viên phụ trách", đã bỏ field "Phụ trách bảo trì" trùng lặp): `<select>` từ `eligibleStaff`; khi lưu ghi cùng giá trị vào cả `nv_phu_trach` và `phu_trach_bao_tri`
- `bgd_phu_trach`: `<select>` từ `bgdPhuTrachStaff` (không còn loại trừ theo `giam_doc` — 2 danh sách nay đã tách biệt tự nhiên)
- `giam_doc`: `<select>` từ `giamDocStaff` (không còn loại trừ theo `bgd_phu_trach`)

### QR code

- Dùng `QRCodeSVG` từ package `qrcode.react` (đã có trong project)
- Trang chi tiết: QR compact (size=56) hiện ngay sau khi biên bản có `ma_bb`
- Trang in: QR (size=64) ở góc trên phải mỗi mẫu, cạnh tiêu đề + số biên bản

### Toàn bộ giao diện tiếng Việt có dấu

## Cập nhật 2026-07-25 — Fix bug thật: "Không thể xuất kho vượt tồn. Số xuất: X, tồn hiện tại: 0" khi Phê duyệt dù Tồn kho hiển thị đủ

### Root cause — bug trigger dùng chung toàn hệ thống kho vật tư, không phải riêng Bảo trì

`inventory_post_export_document`/`inventory_post_transfer_document` (`supabase/migrations/20260522_fix_inventory_rpc_document_id_ambiguity.sql`) làm đúng thứ tự: `SELECT on_hand ... FOR UPDATE` kiểm tra đủ tồn → `UPDATE inventory_stock_balances` trừ tồn → `INSERT INTO inventory_stock_movements`. Nhưng câu INSERT này kích hoạt trigger `BEFORE INSERT` — hàm `inventory_prevent_negative_stock()` (gốc từ `20260501_inventory_module_foundation.sql`, chưa từng sửa lại) — hàm này **tự truy vấn lại** `inventory_stock_balances.on_hand` để so `quantity_out`, nhưng tại thời điểm đó `on_hand` **đã bị trừ xong**. Với tồn ban đầu `X`, xuất `Y` (`Y ≤ X`): sau khi trừ `on_hand = X - Y`; trigger raise sai bất cứ khi nào `Y > X - Y` (tức xuất hơn nửa tồn), và **luôn luôn raise khi xuất hết sạch tồn còn lại** (`X - Y = 0`). Đây là lý do lỗi khớp chính xác từng con số (`X=1, Y=1` → `"Số xuất: 1, tồn hiện tại: 0"`), và xảy ra với bất kỳ vật tư nào bị xuất hết sạch hoặc hơn nửa tồn — ở cả module Bảo trì (tự động ghi sổ khi Phê duyệt) lẫn Kho vật tư → Xuất kho/Chuyển kho thao tác tay.

**Fix**: migration `supabase/migrations/20260725_fix_inventory_prevent_negative_stock.sql` — `CREATE OR REPLACE FUNCTION inventory_prevent_negative_stock()` đổi sang kiểm tra thẳng `NEW.balance_after` (cột đã được cả 3 RPC ghi sổ tính đúng và gán trước khi INSERT, qua `RETURNING on_hand INTO v_balance_after`) thay vì tự truy vấn lại. Đồng thời bỏ khối kiểm tra lại tồn lô (`inventory_lot_balances`) trong trigger — có bug giống hệt, và cả 3 RPC (nơi duy nhất từng INSERT vào `inventory_stock_movements`) đã tự kiểm tra tồn lô đúng cách (FOR UPDATE trước khi trừ) trong chính thân hàm, nên bỏ bước kiểm tra lặp/sai này không giảm mức bảo vệ. **Migration này cần chạy tay trong Supabase SQL Editor** theo quy ước dự án.

### 2 vấn đề phụ đã sửa kèm trong `records/[id]/page.tsx`

1. **Số "Tồn: X" từng cộng gộp `on_hand` mọi kho + chỉ tải 1 lần lúc mount trang** (`loadInventoryItems`), trong khi kho thực sự bị trừ khi ghi sổ chỉ là 1 kho cụ thể — số hiển thị có thể cao hơn hẳn thực tế và lỗi thời. Đã sửa: `currentStock` giờ tính đúng theo 1 kho đã suy luận (xem mục 2), và có hàm `refreshMaterialStock(fid, itemIds)` gọi lại **fresh** ngay đầu `handleSave` và đầu `handleApprove` (trước các khối validate), trả về mảng mới để dùng ngay trong cùng lượt kiểm tra — tránh đọc phải state cũ do closure chưa kịp cập nhật sau `setInventoryItems`.
2. **Kho nguồn khi ghi sổ từng chọn ngầm bằng `item.default_warehouse_ids[0]`** (phần tử đầu 1 mảng, thứ tự không được đảm bảo — chỉ là thứ tự tick checkbox kho lúc tạo/sửa vật tư trong Cài đặt). Đã sửa: thêm field `primaryWarehouseId`/`primaryWarehouseCode` trên `InventoryItemOption`, suy luận ưu tiên đọc `inventory_item_warehouse_rules.is_primary` (nguồn có chủ đích cho "kho chính", dù không có ràng buộc DB cứng), chỉ fallback `default_warehouse_ids[0]` khi vật tư chưa có rule nào `is_primary`. `handleApprove` dòng suy luận `sourceWarehouseId` giờ dùng `item.primaryWarehouseId`. **Không** thêm bộ chọn kho thủ công cho từng dòng vật tư — `maintenance_materials` không có cột `warehouse_id`, thêm picker sẽ cần schema mới, ngoài phạm vi lần sửa này. Thay vào đó chỉ **hiển thị rõ mã kho** ngay cạnh mọi chỗ hiện "Tồn: X" (badge chọn vật tư, dòng dropdown, cảnh báo "Vượt (X)"/"Hết tồn") để không còn hoàn toàn ngầm định.

`npx tsc --noEmit`, `npx eslint`, `npm run build` đều sạch (đối chiếu qua `git stash` xác nhận 5 warning còn lại là pre-existing, không liên quan thay đổi này). **Chưa test tay** — cần: chạy migration trên Supabase SQL Editor trước; phê duyệt lại đúng biên bản từng lỗi (vật tư "Dao băm (máy băm thô/tinh)"/"Motor Tunglee 3,7kw") xác nhận không còn báo lỗi và tồn kho giảm đúng; test case xuất hơn nửa tồn (trước đây cũng bị chặn sai); "Hủy phê duyệt" xác nhận tồn được hoàn lại đúng; test 1 vật tư quản lý lô (hóa chất KB) xuất vượt tồn lô ở Kho vật tư → Xuất kho vẫn bị chặn đúng bởi chính RPC; mở 1 biên bản dùng vật tư `trong_kho` xác nhận "Tồn: X" hiện kèm đúng mã kho, khớp với trang Tồn kho lọc theo kho đó.

---

## Thông báo ký số dùng chung (2026-09-04)

Trước ngày này, TOÀN BỘ luồng ký số dùng chung (`src/lib/signing/`, phục vụ Bảo trì / Chất
lượng / Điều xe) **không gửi bất kỳ thông báo nào**: người ký kế tiếp không biết tới lượt mình,
người bị "Trả về" không biết phải sửa & ký lại. Đã bổ sung 3 kênh × 4 mốc.

### Kiến trúc

- **Lõi**: `src/lib/signing/notify.ts` — lib server-side, gọi **thẳng** từ 3 route handler
  (`/api/signing/create-request`, `sign-field`, `return-request`). **Không** tạo route HTTP
  riêng, **không** self-fetch (trên Vercel serverless self-fetch là thêm 1 invocation vô ích).
  Tiền lệ: `src/lib/maintenance-stock-issuance.ts` cũng được `signField()` gọi thẳng.
- **Tách "dựng kế hoạch" khỏi "gửi"**: `requests.ts` chỉ TRẢ VỀ `notifyPlan` (chỉ chứa ID);
  route handler gọi `scheduleSigningNotify(plan)`. Lý do: giữ `requests.ts` **không import
  `next/server`** — `after()` ném lỗi E468 khi chạy ngoài request scope (script/cron sau này).
  `requests.ts` chỉ `import type { SigningNotifyPlan }`.
- **Không chặn response**: `scheduleSigningNotify` dùng `after()` từ `next/server` (map sang
  `waitUntil`, giữ invocation sống sau khi response đã flush) — Telegram + SMTP mất 1-3s, không
  được cộng vào thời gian chờ của người vừa bấm "Ký". Đây là **lần đầu repo dùng `after()`**;
  có fallback `try { after(task) } catch { void task() }`.
- **Không cần migration**: `notifications.type` và `doc_type` là TEXT tự do (không CHECK
  constraint) ⇒ dùng `doc_type: "yeu_cau_ky"` được ngay; policy `notifications_service_insert
  WITH CHECK (true)` cho service role ghi.

### 4 mốc gửi

| Mốc | `notifications.type` | Tiêu đề | Người nhận |
|---|---|---|---|
| Tạo yêu cầu ký | `ky_so_cho_ky` | Hồ sơ chờ bạn ký | signer có `thu_tu` nhỏ nhất |
| Ký xong 1 bước | `ky_so_den_luot` | Đến lượt bạn ký hồ sơ | các signer chưa ký có `thu_tu` nhỏ nhất |
| Ký hoàn tất | `ky_so_hoan_tat` | Hồ sơ đã ký hoàn tất | `yeu_cau_ky.nguoi_tao` |
| Trả về | `ky_so_tra_ve` | Hồ sơ bị trả về — cần ký lại | `resetUserIds` (người bị reset về `cho`) |

- **`thu_tu` trùng nhau = ký song song** → báo TẤT CẢ người cùng `thu_tu` nhỏ nhất, không chỉ 1.
- Nhánh **idempotent** của `signField` (bấm "Ký" 2 lần / rớt mạng bấm lại) trả `notifyPlan: null`
  — **bắt buộc**, nếu không sẽ spam trùng.
- `sendSigningNotifications` tự loại `actorUserId` khỏi danh sách nhận (không tự báo cho chính
  mình) và khử trùng lặp.
- Link của cả 4 mốc đều là `/dashboard/ky/{yeuCauId}` (kể cả `hoan_tat`): màn đó hiển thị PDF
  cuối + panel "Luồng ký hồ sơ", là trang hồ sơ đúng nghĩa cho MỌI module — trỏ về module gốc sẽ
  cần map `modun → route` mà 3 module có cấu trúc route khác hẳn nhau (quality không có trang
  chi tiết theo id).

### 3 kênh (độc lập, lỗi 1 kênh không chặn 2 kênh còn lại, không kênh nào ném ra ngoài)

1. **Chuông in-app** — insert `notifications`, `doc_type: "yeu_cau_ky"`. Đây là kênh **duy nhất
   làm badge đỏ trên chuông sáng lên** (`layout.tsx` chỉ đếm `notifications` chưa đọc).
2. **Telegram** — dùng chung nhóm Bảo trì (`TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID`) cho MỌI
   module theo quyết định vận hành. Muốn tách nhóm riêng cho Chất lượng/Điều xe: thêm 1 entry
   vào `TELEGRAM_BY_MODUN` trong `notify.ts` + 2 biến môi trường, **không đụng chỗ nào khác**.
3. **Email** — Gmail SMTP, tra email theo **`maintenance_staff.profile_id`** (KHÔNG theo `ten`
   như `/api/maintenance/notify` — khớp chuỗi tiếng Việt có dấu, sai chính tả là mất email im
   lặng). Không dùng `profiles.auth_email` (email tổng hợp `username@AUTH_EMAIL_DOMAIN`, không
   phải hòm thư thật). Không tìm được hòm thư nào → `console.warn`, không throw.

### Bắt buộc escape HTML

Mọi giá trị từ DB (`ma_ho_so`, tên người, tên nhà máy, lý do trả về) phải qua
`escapeHtml()` (`src/lib/html-escape.ts`) trước khi nội suy vào tin Telegram (`parse_mode:
"HTML"`) và thân email. Không escape ⇒ một mã hồ sơ chứa `&`/`<`/`>` khiến Telegram trả **HTTP
400 `can't parse entities`** và **mất trắng cả tin nhắn**, không chỉ hỏng định dạng.

> Repo còn 2 bản copy `escapeHtml` (`api/kpi/notify`, `lib/inventory-notify`) và 2 route KHÔNG
> escape gì cả (`api/documents/notify`, `api/maintenance/notify`). Cố ý chưa gom lại để không
> đụng luồng ISO/Văn bản/Bảo trì đang chạy thật.

### Nhãn dùng chung

`MODUN_LABEL`/`LOAI_TAI_LIEU_LABEL` đã tách từ `dashboard/ky/[id]/page.tsx` sang
`src/lib/signing/labels.ts` để chuông/Telegram/email và SignScreen dùng chung MỘT nguồn — tránh
tình trạng thông báo hiển thị mã snake_case nội bộ (`dispatch_bang_phan_xe`) trong khi màn ký
hiển thị tiếng Việt.

### Mục chuông "Hồ sơ chờ bạn ký"

Xem `.claude/rules/24-notification-bell-module-tasks.md` mục "Hồ sơ ký chờ chính người dùng" —
gồm route `GET /api/signing/my-pending` và lý do BẮT BUỘC phải là route service-role (RLS
`nguoi_ky_select` chặn client đọc trạng thái người ký trước ⇒ không tự tính được "tới lượt").

---

## Bug ảnh HEIC đội lốt `.jpg` (2026-09-04) — PDF in "Không tải được ảnh"

### Triệu chứng

Biên bản `MT-020926/001` ký số xong, trang "HÌNH ẢNH BIÊN BẢN" của PDF hiện 3 ô **"Không tải
được ảnh"**, trong khi trang chi tiết biên bản vẫn hiển thị ảnh bình thường.

⚠️ **Hai chỗ đó là HAI TẬP ẢNH KHÁC NHAU** — không phải "cùng ảnh mà chỗ hiện chỗ không". PDF
chụp 3 ảnh HEIC tải lên lúc 00:06; trang chi tiết hiển thị 4 ảnh JPEG tải lên lúc 00:32 (người
dùng đã tự khắc phục bằng cách gửi ảnh qua Zalo — Zalo tự chuyển HEIC sang JPEG — rồi tải lên
lại). Đừng mất thời gian đi tìm "vì sao cùng một ảnh mà hai nơi khác nhau".

### Nguyên nhân gốc rễ

Ảnh là **file HEIC** (định dạng mặc định của điện thoại đời mới) nhưng mang **đuôi `.jpg`**.
`File.type` và `Content-Type` đều được hệ điều hành/Storage suy ra từ **đuôi tên file**, nên mọi
lớp kiểm tra dựa vào MIME đều bị qua mặt:

1. `validateImageFile()` chỉ xét `file.type` = `"image/jpeg"` → cho qua.
2. `compressImageForUpload()` không giải mã được HEIC (Chrome trên Android không hỗ trợ) →
   `catch { return file }` (**fail-open**) → đẩy nguyên file HEIC lên Storage.
3. `fetchRemoteImage()` dựng `data:image/jpeg;base64,<dữ liệu HEIC>` rồi gán vào `img.src`.
   **Data URL khai báo MIME tường minh nên trình duyệt tin lời khai đó thay vì nội dung** →
   chọn nhầm bộ giải mã JPEG → `onerror` → `catch { return null }` → in "Không tải được ảnh".

Lỗi ảnh hưởng **cả luồng "In biên bản" thường**, không riêng ký số (dùng chung `fetchRemoteImage`).

### Cách kiểm chứng nhanh khi nghi ngờ tái diễn

```bash
# 1. Ảnh có phải JPEG thật không? (ffd8ff = JPEG, ftyp+heic = HEIC)
node -e "fetch('<url ảnh>').then(r=>r.arrayBuffer()).then(b=>console.log(Buffer.from(b).slice(0,16).toString('hex')))"

# 2. PDF có thật sự nhúng được ảnh không? Đếm stream JPEG — phải bằng số ảnh, KHÔNG phải 0.
node -e "fetch('<url pdf>').then(r=>r.arrayBuffer()).then(b=>{const t=Buffer.from(b).toString('latin1');console.log('DCTDecode:',(t.match(/\/DCTDecode/g)||[]).length,'| Image:',(t.match(/\/Subtype\s*\/Image/g)||[]).length)})"
```

Đây chính là 2 phép đo đã dùng để tìm ra lỗi: `v1.pdf` có **1 XObject ảnh (chỉ QR) và 0 stream
JPEG** — bằng chứng không ảnh nào được nhúng, chứ không phải nhúng rồi hiển thị sai.

### Đã sửa

| Nơi | Thay đổi |
|---|---|
| `src/lib/image-format.ts` (mới) | Nguồn duy nhất để nhận diện định dạng theo **magic bytes**; `convertHeicBlobToJpeg` (nạp lười `heic-to`, ~3MB WASM, chỉ tải khi gặp HEIC); `fetchImageForPdf` dùng chung cho mọi PDF |
| `src/lib/image-upload.ts` | Thêm `prepareImageForUpload` — nhận diện theo nội dung, chuyển HEIC→JPEG, sửa MIME/đuôi khai báo sai, kiểm tra dung lượng **sau** khi chuyển đổi |
| `maintenance/records/[id]/page.tsx` | Dùng `prepareImageForUpload`; truyền `contentType` đúng khi upload |
| `maintenance-pdf.ts`, `export-order-pdf.ts` | `fetchRemoteImage` cũ thay bằng `fetchImageForPdf`; in **lý do cụ thể** thay vì câu chung chung |

### Quy tắc bắt buộc cho code mới

- **KHÔNG BAO GIỜ tin `file.type` / `blob.type` / `Content-Type`** để quyết định định dạng ảnh —
  chỉ tin magic bytes qua `sniffImageFormat()`.
- **KHÔNG dựng `data:<mime>;base64,...` rồi gán `img.src`** để đo kích thước ảnh. Dùng
  `createImageBitmap(blob)` hoặc object URL — cả hai nhận diện theo nội dung. Đây chính là dòng
  code đã gây ra lỗi này.
- Với định dạng trình duyệt không tự giải mã được: **fail-closed** (từ chối kèm lý do), không
  fail-open đẩy file hỏng lên Storage.
- jsPDF chỉ nhận chắc chắn **JPEG/PNG** — mọi định dạng khác phải quy về qua canvas trước khi
  `addImage` (kể cả WebP).

### Dữ liệu cũ

`scripts/convert-heic-images.mjs` — chuyển các file HEIC đã nằm trong Storage sang JPEG.
**Ghi đè đúng đường dẫn cũ** (sau khi sao lưu bản gốc sang `<path>.heic.bak`) nên URL không đổi,
**không phải sửa bảng nào** — tránh hẳn rủi ro đụng vào `image_urls` / `export_orders.vehicles`.

```bash
node --env-file=.env.local scripts/convert-heic-images.mjs            # khảo sát
node --env-file=.env.local scripts/convert-heic-images.mjs --apply    # chuyển đổi thật
```

⚠️ **PDF đã ký là bất biến** (PAdES + nhật ký ký) — không sửa lại được. Ảnh trong những PDF đó
vẫn hiện "Không tải được ảnh" vĩnh viễn; script chỉ giúp ảnh hiển thị lại ở trang chi tiết và ở
các bản PDF in/ký **MỚI**.

### Đã áp dụng cho TOÀN BỘ module (2026-09-05, mở rộng phạm vi)

Rà soát bằng `grep -rn "storage\.from([^)]*)\.upload("` và `grep -rn 'accept="image'` toàn
`src/` — mọi điểm upload ảnh nghiệp vụ đều đã được vá:

| Điểm upload | Module | Cách vá |
|---|---|---|
| `src/lib/image-upload.ts` | Bảo trì | `prepareImageForUpload` |
| `src/lib/kpi-5s.ts` `uploadKpi5sEvaluationImage` | KPI 5S | `prepareImageForUploadOrThrow` |
| `src/lib/kpi-tasks.ts` `uploadKpiEvidenceImage` | KPI công việc | `prepareImageForUploadOrThrow` |
| `src/lib/kpi-tasks.ts` `uploadKpiEvidenceFile` | KPI (ảnh lẫn tài liệu) | `prepareUploadFileIfImage` — chỉ xử lý khi nội dung thật sự là ảnh |
| `src/lib/operation-notes.ts` `uploadOperationNoteImage` | Ghi chú nhanh | `prepareImageForUploadOrThrow` |
| `inventory-image-upload.tsx` `uploadInventoryImage` | Kho vật tư + Thành phẩm | `prepareImageForUpload` (vá ở điểm vào chung, phủ cả 2 đường: upload thẳng và fallback qua API route) |
| `export/page.tsx` `handleVehicleImageUpload` | Xuất hàng | `prepareImageForUpload` + gom lỗi vào `showToast` |
| `process/measurements/page.tsx` (2 chỗ) | Kiểm soát quá trình | `prepareImageForUpload` |
| `api/storage/upload-image/route.ts` | Máy chủ | **Lớp phòng vệ cuối**: `sniffImageFormat` trên nội dung thật, từ chối HEIC kèm hướng dẫn; đặt `contentType` theo định dạng thật thay vì `fileEntry.type` |

**Vá ở tầng hàm dùng chung (`src/lib/*.ts`), không phải ở từng picker** — nhờ vậy mọi nơi gọi
chúng (`note-image-picker`, `kpi-evidence-picker`, `kpi-5s-image-picker`,
`kpi-task-form-modal`...) đều tự động được vá, không phải sửa từng file UI.

**Ảnh của Kiểm soát quá trình còn được gửi lên Gemini để OCR Po/Mo** — file HEIC làm hỏng cả OCR
(gửi kèm `mimeType` khai báo sai), nên ở đó phải chuẩn hóa **trước** khi vừa OCR vừa upload, dùng
chung một bản file đã chuyển đổi cho cả hai việc.

Máy chủ **cố ý không tự chuyển đổi** HEIC (chỉ từ chối kèm hướng dẫn) để khỏi kéo thư viện giải
mã HEIC vào runtime — client đã chuyển đổi trước khi gửi, nhánh này chỉ chặn client cũ hoặc gọi
thẳng API.

### Khảo sát toàn bộ Storage (2026-09-05)

| Bucket | Tổng file | HEIC |
|---|---|---|
| `order-files` | 6.121 | **49 → đã chuyển đổi hết** |
| `inventory-files` | 237 | 0 |
| `product-files` | 390 | 0 |
| `shipping-files` | 0 | 0 |

Chỉ `order-files` dính (đúng các module cho `accept="image/*"` hoặc không kiểm tra nội dung).
`inventory-files`/`product-files` sạch vì đi qua API route có kiểm tra MIME chặt hơn.

Sau khi chuyển đổi, `order-files` còn 6.021 JPEG + 59 PNG + 1 WebP + **40 tệp `%PDF`** — 40 tệp
này là **nhãn lô in ra** (`product-predict/.../*-large.pdf`), không phải ảnh hỏng; script báo
"không nhận ra" là đúng (chúng không phải ảnh) — **không cần xử lý gì**.

## Cập nhật 2026-09-26 — Thông báo ký nêu đích danh + màn ký mở từ link ngoài

- `src/lib/signing/notify.ts`: Telegram/email (kênh chung) tiêu đề "Đến lượt {tên} ký hồ sơ" /
  "Hồ sơ chờ {tên} ký" (tra `profiles` của người nhận); chuông in-app (cá nhân) giữ chữ "bạn".
- `dashboard/ky/[id]/page.tsx`: đọc `erp_user` từ cache thay vì hydrate lần 2; tải dữ liệu song
  song; PDF render dần từng trang (JPEG, nền trắng); sau 15s hiện "Tải lại"; nút "Đóng" dùng
  `router.back()` chỉ khi có trang trước cùng origin, ngược lại về màn nghiệp vụ của module (mở từ
  Telegram trước đây bấm Đóng không phản hồi). Header đổi gradient xanh dịu `#3f7f6f→#5fa593`.
- Cột "Ký duyệt" Bảo trì: cùng cơ chế chống lỗi như Điều xe (xem rule 19, mục 2026-09-26).

## Cột Ký duyệt không nhấp nháy (2026-10-04)

`records/page.tsx`: bỏ `setSigningStatusLoaded(false)` mỗi lần tải; effect theo
`signRecordIdsKey` (id có luồng ký, sắp xếp) thay vì mảng `records` (đổi identity mỗi lần tải).
`records/page.tsx` và `maintenance/page.tsx` chỉ hiện "Đang tải..." khi chưa có dữ liệu.

## Màn ký dùng chung `/dashboard/ky/[id]` — cập nhật 2026-10-05 (GĐ2e Đề nghị mua)

- **Bề rộng trang theo khổ giấy thật**: mỗi trang `maxWidth = min(pageWidthPt × 672/595.28, 672)px`
  (`PX_PER_PT`, `PAGE_MAX_PX`). A4 dọc và trang ngang giữ đúng 672px như trước (Bảo trì/Điều xe/Kiểm nghiệm
  không đổi); A5 (420pt) ≈ 474px. Khung ký tính bằng % theo wrapper ⇒ `pxBoxFor`/kéo-thả không đổi.
- **Topbar 3 dòng**: nhãn module · loại tài liệu + mã · [badge trạng thái (+ nút Bằng chứng nếu purchase)]
  ↔ nút **Đóng** góc phải cùng dòng badge (nền trắng chữ teal, cỡ bằng badge) — không rớt dòng trên mobile.
- Chỉ `modun === "purchase"` có thêm ngăn kéo "Bằng chứng tồn kho" (xem rule 28 mục GĐ2e).
- GĐ2f: phiếu Đề nghị mua mới là A5 NGANG (595×420pt) → hiển thị 672px (= `PAGE_MAX_PX`), không cần sửa màn ký.

## Vật tư mua ngoài qua Kho tạm KT (GĐ2g, 2026-10-06)

Trước đây vật tư `nguon='ben_ngoai'` chỉ lưu tên + giá, KHÔNG đi qua kho. Nay mọi vật tư mua ngoài có
`inventory_item_id` đi theo chuỗi: **Đề nghị mua → nhập kho `KT` → ký biên bản → tự xuất kho `KT`**.
`trong_kho` giữ nguyên logic cũ. Migration `20261012_purchase_maintenance_link.sql` (**chạy tay**).

- Kho tạm tra theo `inventory_warehouses.code = 'KT'` lúc chạy (`src/lib/maintenance-kt.ts`,
  `KT_WAREHOUSE_CODE`). ⚠️ Trên DB `phuochoa_kt` kho `KT` đang mang tên **"Kho xưởng cơ khí"** — xác nhận đúng kho.
- `computeKtStatuses(factoryId, recordId?)`: nhu cầu = vật tư mua ngoài của biên bản chưa duyệt/huỷ; khả dụng
  của biên bản R = tồn KT − nhu cầu các biên bản tạo TRƯỚC R (giữ hàng theo thứ tự tạo); đang đề nghị = SL dòng
  phiếu đề nghị liên kết còn hiệu lực − đã nhập. Mua dư (vd cần 1 mua 4) ⇒ biên bản sau dùng tiếp số dư.
- Biên bản thiếu KT **vẫn lưu được**, nhưng: khối "Vật tư mua ngoài — Kho tạm KT" trong thẻ ký hiện cần/khả
  dụng/thiếu/đang đề nghị + nút **"Lập đề nghị mua"** (người tạo biên bản/admin, `POST
  /api/maintenance/records/[id]/purchase-draft` → phiếu NHÁP, đã có nháp thì mở lại); nút "Gửi ký duyệt" khoá
  (`blockedReason`) và server `create-request` trả **409** khi còn thiếu.
- Ký xong: `issueMaintenanceStock` xuất cả `ben_ngoai` từ kho KT (mã `X-BT-{ma_bb}-KT`).
- Banner `KtShortageBanner` ở đầu `maintenance/page.tsx`, `records/page.tsx` (và module Đề nghị mua) —
  `GET /api/maintenance/kt-shortages`.
- Dữ liệu cũ: `scripts/backfill-maintenance-external-kt.mjs` (mặc định xem; `--apply --actor=<uuid admin>`).
  Biên bản đã duyệt → phiếu 00/ĐNMVT (lịch sử, không ký số) + nhập KT `N-KT-LS-{ma_bb}` + xuất KT
  `X-BT-{ma_bb}-KT` cùng ngày ⇒ tồn KT ròng 0. Vật tư quản lý lô bị bỏ qua (xử lý tay). Chạy ~1,5 phút.
  Xem trước 2026-10-06 (phuochoa_kt): 73 biên bản có mua ngoài, 23 đủ điều kiện (có mã vật tư), 13 vật tư,
  1 bỏ qua (lô). CHƯA `--apply`.
- Chưa làm: hiện "Tồn KT" ngay trong dropdown chọn vật tư mua ngoài (khối thẻ ký đã hiện đủ số liệu).

## Vật tư mua ngoài tạo vào `inventory_items` (2026-10-17)

**Lỗi đã sửa**: "+ Thêm mã vật tư ngoài" (biên bản) và Cài đặt → Bảo trì → Vật tư mua ngoài từng ghi
vào bảng cũ `maintenance_external_materials`, rồi gán id đó vào `maintenance_materials.inventory_item_id`
(không có FK). "Lập đề nghị mua" ghi id vào `purchase_request_lines.item_id` (FK `inventory_items`) ⇒
lỗi `purchase_request_lines_item_id_fkey`, phiếu đã tạo header nên route tự chuyển "Đã hủy"
(vd DX-141026/001).

- API chung `POST /api/maintenance/external-items` (`resolveIsoActor`; quyền `maintenance.create` |
  `maintenance.edit` | `settings.maintenance_config` | `settings.manage_config`): bắt buộc Mã, Tên,
  Phân loại, ĐVT, Đơn giá > 0; tuỳ chọn Quy cách, Hình ảnh (link http/https), Loại tiền (mặc định USD).
  Chặn trùng mã và trùng tên (chuẩn hoá) — 409 kèm `existing`. Ghi `inventory_items`
  (`nguon_tao='bao_tri_mua_ngoai'`, `default_warehouse_ids=[KT]`) + rule kho `is_primary`. Thiếu kho KT ⇒ 400.
- Biên bản: modal gọi API, thêm vật tư vào danh sách chọn và tự điền tên/ĐVT/đơn giá/loại tiền. Đã bỏ khối
  tự lưu tên vật tư ngoài vào bảng cũ. Lưu biên bản (chưa duyệt) bị chặn nếu dòng mua ngoài có tên nhưng
  không có mã hợp lệ trong `inventory_items`.
- Cài đặt: danh sách đọc `inventory_items` lọc `nguon_tao`; tạo qua API; sửa cập nhật thẳng
  `inventory_items`; "xoá" = `is_active=false` (giữ lịch sử kho/đề nghị mua).
- `purchase-draft`: kiểm mã vật tư mua ngoài TRƯỚC khi cấp số/tạo phiếu ⇒ thiếu mã trả 400, không còn
  phiếu "Đã hủy" rác.
- Chẩn đoán dữ liệu cũ: `supabase/migrations/20261017_ext_materials_to_inventory.sql` (chỉ SELECT).

## Modal vật tư mua ngoài dùng chung — ảnh upload, gợi ý gần giống, lịch sử, kho mặc định (2026-10-18, Bước 1)

Kế hoạch đầy đủ: `.claude/plans/vat-tu-mua-ngoai-gia-cong-2026-10-18.md`; bàn giao Bước 2–3:
`.claude/plans/ban-giao-vat-tu-mua-ngoai-buoc-2-3.md`.

- Component dùng chung `maintenance/_components/ext-material-modal.tsx` (`ExtMaterialModal`) cho biên bản
  (`records/[id]`) và Cài đặt → Bảo trì → Vật tư mua ngoài. Đã xoá 2 modal + 2 hàm lưu cũ.
  - Tự nạp danh mục `inventory_items` (phân trang, **kể cả vật tư ngừng dùng** vì server chặn trùng với
    cả chúng) + kho của nhà máy. Không thêm API GET — so trùng/gần giống chạy ở client.
  - Gõ Tên → tối đa 5 vật tư gần giống (`findSimilarNames`, ngưỡng 0,8). Mỗi dòng: ảnh, mã, ĐVT, % giống,
    nút **Lịch sử** (`PurchaseInsightPanel` qua `GET /api/purchase/item-insight`) và **Dùng mã này** (chỉ
    biên bản, vật tư đang dùng). Trùng tuyệt đối tên/mã ⇒ khoá nút Lưu ngay ở client; 409 của server
    (`existing`) cũng được đưa vào danh sách gợi ý.
  - **Ảnh = 1 ảnh upload/chụp** (`PurchaseImagePicker max={1}`, `documentType="inventory-items"`, bucket
    `inventory-files`). Không còn ô dán link.
  - **Kho mặc định** (chỉ khi tạo mới), mặc định KT. Chọn kho khác hiện cảnh báo: biên bản vẫn nhập/xuất
    vật tư mua ngoài qua KT (ép KT ở `receive/route.ts` + `maintenance-kt.ts` sẽ gỡ ở Bước 2).
  - Sửa (Cài đặt) vẫn cập nhật thẳng `inventory_items`, không đổi kho mặc định.
- API `POST /api/maintenance/external-items`: nhận `warehouseId` (kiểm thuộc nhà máy; trống = KT);
  `imageUrl` chỉ nhận URL public Storage của dự án (`NEXT_PUBLIC_SUPABASE_URL/storage/v1/object/public/`).
- Cài đặt: cột Tên vật tư có ảnh thu nhỏ.

## Bước 2–3 vật tư mua ngoài: chọn kho nhập + Gia công ngoài (2026-10-23, chờ test tay)

- **Bước 2** (commit 75ccb46): kho tạm không còn ép KT — mỗi vật tư mua ngoài nhập/xuất theo kho mặc định của
  chính nó (`maintenance-kt.ts` tổng quát hoá theo kho); `receive` của phiếu liên kết biên bản chỉ chặn kho
  khác kho mặc định của dòng.
- **Bước 3 — Gia công ngoài** (migration `20261023_maintenance_service_items.sql`, **chạy tay TRƯỚC deploy**):
  - Dịch vụ = `inventory_items.la_dich_vu = true`, `nguon_tao = 'bao_tri_gia_cong'`, không kho; trigger
    `trg_inventory_block_service_items` chặn đưa dịch vụ vào `inventory_document_lines`.
  - `maintenance_materials.nguon` thêm `gia_cong`; modal vật tư mua ngoài có tuỳ chọn "Dịch vụ gia công".
    Dịch vụ không tính vào thiếu kho, không xuất kho khi ký.
  - Đề nghị mua: dòng dịch vụ không qua "Ghi nhận mua"; người đề nghị/admin bấm **"Xác nhận hoàn thành"**
    (`POST /api/purchase/requests/[id]/complete-service` → RPC `purchase_complete_service`, ghi
    `purchase_service_completions`: SL ≤ còn lại, lệch giá ≤10%, ngày, đơn vị gia công, ảnh). `purchase_effective_lines.received`
    = nhập kho đã ghi sổ + tổng hoàn thành ⇒ phiếu tự sang Đang mua/Hoàn tất như vật tư thường.
  - Ẩn khỏi kho: `inventory-data.ts` lọc `nguon_tao <> 'bao_tri_gia_cong'` (Nhập/Xuất/Chuyển/Tồn/Báo cáo);
    ItemPicker Đề nghị mua hiện nhãn "Dịch vụ", thay panel tồn kho bằng dòng giải thích.
- Chống trùng mã vật tư: UNIQUE(factory_id, code) ở DB + API `external-items` chặn trùng mã/tên chuẩn hoá (409
  kèm `existing`) + modal khoá Lưu khi trùng tuyệt đối (kể cả vật tư ngừng dùng).

## Chặn gửi ký khi gia công ngoài chưa hoàn thành (2026-10-26, chờ test tay)
- `computeKtStatuses` nay đọc cả `nguon = 'gia_cong'`: mỗi dịch vụ thành 1 `KtItemStatus` `kind: "dich_vu"`
  (need = SL biên bản; available = tổng `purchase_service_completions.so_luong` trên phiếu GỐC liên kết biên
  bản, mọi trạng thái; không kho, không giữ chỗ). Vật tư qua kho là `kind: "vat_tu"`.
- `totalShortage` cộng cả phần gia công chưa xong ⇒ `create-request` (409) + `ktBlockedReason` + banner
  `KtShortageBanner` ("Chờ xác nhận gia công") tự chặn. Thông báo dùng `describeKtShortage`
  (`src/lib/maintenance-kt-message.ts`, thuần). `purchase-draft` chỉ lấy `kind === "vat_tu"` từ status (dịch vụ
  vẫn tính ở khối riêng — tránh trùng). Khối KT trang biên bản hiện dòng "Gia công · đã hoàn thành N".
  Ví dụ dữ liệu thật: `DX-261026/001` có gia công chưa hoàn thành → từ nay không gửi ký được.

## Ký biên bản an toàn — GĐ2 theo `bug.md` (2026-10-31, chờ test tay)
Kế hoạch: `C:\Users\Software\.claude\plans\c-file-bug-md-x-c-quizzical-meerkat.md`. Không migration.
- **Lập đề nghị mua** từ biên bản (`purchase-draft`): người tạo biên bản, NV phụ trách (`nv_phu_trach` /
  `phu_trach_bao_tri`, so với `full_name`/`username` của profile), người có `purchase.create`, hoặc admin.
  Nút trên khung "Vật tư mua ngoài" mirror đúng điều kiện. Đã có nháp/trả về ⇒ mở lại phiếu đó. Câu chữ khung
  bỏ "kho KT" cứng — nói theo kho mặc định của từng vật tư.
- `checkMaintenanceStock(factoryId, recordId)` (`maintenance-stock-issuance.ts`): dùng chung bước lập kế hoạch
  (`buildIssuePlan`) với `issueMaintenanceStock` — gom theo kho nguồn, CỘNG DỒN SL theo (kho, mã) qua mọi
  thiết bị, cả "Trong kho" lẫn "Mua ngoài", so `on_hand`; cộng lại phần tồn của phiếu `X-BT-<mã>` đã ghi sổ
  (sẽ bị huỷ khi xuất lại). Trả `{ ok, shortages, problems, message }`, chỉ đọc. Dòng "Trong kho" không có mã
  vẫn bị bỏ qua như cũ.
- Gọi ở `create-request` (409 khi gửi ký) và trong `signField` khi lượt ký sẽ HOÀN TẤT hồ sơ — chạy TRƯỚC khi
  đóng dấu ⇒ thiếu hàng thì từ chối ký, chưa ghi gì, hồ sơ vẫn đang luân chuyển.
- `issueMaintenanceStock`: kiểm toàn bộ trước khi ghi; kho thứ N lỗi ⇒ huỷ (`inventory_cancel_document`) các
  phiếu đã ghi sổ trong lượt rồi mới ném lỗi. Mã biên bản rỗng ⇒ từ chối (tránh `like "X-BT-%"`).
- `handleSave` (form biên bản): so tồn theo TỔNG SL mỗi mã "Trong kho" qua mọi thiết bị.
- **Biên bản kẹt** (`cho_duyet` + `yeu_cau_ky` `hoan_tat`): banner đỏ trên trang chi tiết; admin có
  "Thử xuất kho lại" (`POST /api/maintenance/records/[id]/retry-issue` — xuất kho, set `da_duyet`, người duyệt
  = người ký cuối, log `nhat_ky_ky` `thu_xuat_kho_lai`) và "Huỷ ký duyệt (về chờ ký)" (`reverse-approval` nay
  nhận cả trạng thái kẹt, tự huỷ thêm phiếu xuất mồ côi `X-BT-<mã>` đã ghi sổ).
- **Sau test tay (2026-11-01, chờ test lại)**:
  - Lỗi A (người có `purchase.create` không phải người tạo/NV phụ trách vẫn lập được) = ĐÚNG THIẾT KẾ, người
    dùng chốt giữ nguyên (đã xác nhận htho2000 được cấp `purchase.create` tường minh).
  - Lỗi B (sửa SL biên bản sau khi đã có nháp ⇒ 2 lối vào cùng mở nháp cũ SL cũ): `purchase-draft` nay ĐỒNG BỘ
    phiếu gốc `nhap` liên kết — cộng đúng phần còn thiếu (`shortage − pendingRequested`, pending đã gồm chính
    nháp) vào dòng cùng `item_id`, thêm dòng vật tư mới; **không bao giờ giảm SL, không xoá dòng** (giữ mua dư
    + dòng người mua tự thêm — người dùng chốt). Dòng đổi SL xoá `insight_snapshot`, tính lại `tong_tien`,
    log `cap_nhat_tu_bao_tri`. Nháp đã đủ ⇒ chỉ mở lại. Chỉ có phiếu `tra_ve` ⇒ mở lại, không đụng.
  - `computeKtStatuses` trả thêm `draftRequest` / `returnedRequest`. Khung "Vật tư mua ngoài": có nháp ⇒ nút
    "Cập nhật đề nghị nháp NN/ĐNMVT" (thay "Lập đề nghị mua"); chỉ có phiếu bị trả về ⇒ dòng chữ đỏ, không nút.
  - Trên phiếu đề nghị lập từ biên bản, người tạo + NV phụ trách là "nhóm phụ trách": cùng Sửa/Gửi ký/Huỷ khi
    Nháp/Bị trả về; người gửi ký thành người đề nghị. Chi tiết: rule 28 mục "Nhóm phụ trách biên bản".

## GĐ3 — giữ chỗ công bằng + liên kết theo dòng (2026-11-02, chờ test tay)
Migration `20261102_purchase_line_maintenance_link.sql` (**chạy tay TRƯỚC deploy**). Chi tiết phía đề nghị: rule 28 mục GĐ3.
`computeKtStatuses` (`src/lib/maintenance-kt.ts`) viết lại:
- Liên kết biên bản ↔ đề nghị đọc theo DÒNG (`purchase_request_lines.maintenance_record_id`): kho nhập gần nhất
  (`resolveExternalWarehouses`, dùng chung với xuất kho), đang đề nghị, gia công đã xong, `linkedRequests` (gồm phiếu
  có dòng gắn biên bản này). `draftRequest`/`returnedRequest` vẫn chỉ là phiếu LẬP TỪ biên bản này.
- **Chia tồn 2 tầng** (`allocateGroup`, hàm thuần) theo từng (kho, vật tư): tầng 1 mỗi biên bản nhận trước phần hàng
  đã nhập từ dòng gắn chính nó (≤ nhu cầu, theo thứ tự tạo, không vượt tồn); tầng 2 phần còn lại chia theo thứ tự
  tạo biên bản. Nhu cầu tính = mua ngoài + "Trong kho" (kho chính) của mọi biên bản chưa duyệt/huỷ. Với 1 biên bản,
  phần được chia dùng cho "Trong kho" trước, còn lại là khả dụng của mua ngoài. Hết bug "biên bản cũ chưa mua giữ
  hàng của biên bản mới đã tự mua".
- "Đang đề nghị" = SL hiệu lực (sau phiếu điều chỉnh đã duyệt, theo mã hiệu lực) − đã nhận; trước đây đọc SL dòng gốc.
- `purchase-draft`: dòng tạo/cộng thêm gắn `maintenance_record_id`; đồng bộ nháp chỉ cộng vào dòng CÙNG biên bản +
  cùng vật tư; gia công dùng chung số liệu `shortage − pendingRequested` của `computeKtStatuses`.
- Đã kiểm `allocateGroup` bằng code thật 6/6 kịch bản (Bug 1: A cần 5 chưa mua, B mua 3 ⇒ A 0, B 3).

## GĐ4 — giá vật tư mua ngoài / gia công khớp 2 chiều với đề nghị mua (2026-11-02, chờ test tay)
Không migration. Người dùng chốt: đề nghị là nguồn giá; chưa có giá thì nhập tay; lấy giá phiếu GẦN NHẤT.
- Quy tắc giá (`resolveExtPrices`, `src/lib/maintenance-ext-price.ts`, server-only) cho mỗi (biên bản, vật tư):
  (1) dòng đề nghị gắn biên bản của phiếu tạo GẦN NHẤT — mọi trạng thái trừ Huỷ, phiếu điều chỉnh chỉ khi
  `hoan_tat`; (2) lần mua đã duyệt gần nhất; (3) giá danh mục > 0; (4) không có ⇒ nhập tay. (2)+(3) =
  `pickReferencePrice` (`lib/purchase/types.ts`), form đề nghị dùng chung ⇒ cùng một giá.
- `syncMaintenanceExtPrices(factoryId, recordIds)`: CHỈ biên bản `cho_duyet` không có `yeu_cau_ky`
  `dang_luan_chuyen|hoan_tat`; ghi `maintenance_materials.don_gia/loai_tien`, tính lại `chi_phi_dk` + Lớn/Nhỏ
  (mirror `computeLineChiPhiFromMaterials`/`suggestLoaiSuaChua`, tỷ giá nhà máy qua `convertWithRates`).
  Biên bản đã gửi ký / đã duyệt không bao giờ bị đụng.
- Gọi đồng bộ: mở trang biên bản (route `POST /api/maintenance/ext-prices` `sync:true`), NGAY TRƯỚC khi dựng
  PDF gửi ký (`maintenance-sign-modal`, lỗi ⇒ dừng), lưu phiếu đề nghị (biên bản cũ + mới của các dòng),
  `purchase-draft`, huỷ phiếu, phiếu điều chỉnh duyệt xong (`syncPurchaseFromSigning`). Phía đề nghị lỗi chỉ log.
- Trang biên bản: có giá ⇒ ô Đơn giá chỉ đọc + Tiền tệ khoá, dòng chú thích "Đơn giá: Theo đề nghị NN/ĐNMVT ·
  Đã cập nhật 30 → 20 USD"; vật tư mới chọn tự hỏi giá (1 lần/mã) và tự thay trên form (lưu khi bấm Lưu).
- `purchase-draft` lấy giá theo cùng quy tắc, chưa có thì chép giá nhập tay trên biên bản.
- A4 (chờ test tay): mức ưu tiên (0) trước đề nghị = GIÁ THỰC TẾ — bình quân theo SL các lần nhập kho đã ghi
  sổ (`inventory_document_lines.purchase_request_line_id`) + xác nhận gia công (`purchase_service_completions`)
  của dòng GỐC gắn biên bản (phiếu ≠ Huỷ); khác loại tiền ⇒ quy về tiền của lần gần nhất. Đồng bộ ngay sau
  route `receive` / `complete-service`; huỷ phiếu nhập ở module Kho thì đồng bộ ở lần mở trang / gửi ký.
- A5 (chờ test tay): sửa giá thực tế / huỷ xác nhận gia công / điều chỉnh chỉ-đổi-giá — xem rule 28 mục
  "GĐ4 A5"; mọi thay đổi đều đồng bộ lại biên bản chưa gửi ký.
- A6 (chờ test tay): ngưỡng Lớn/Nhỏ = `factories.nguong_sua_chua_lon` (USD, mặc định 200, migration
  `20261104_factories_repair_threshold.sql` **chạy tay**). Sửa ở Cài đặt → Bảo trì → thẻ "Giá trị sửa chữa lớn"
  (`settings/_components/repair-threshold-card.tsx`, API `GET/POST /api/maintenance/repair-threshold`, admin /
  `settings.maintenance_config` / `settings.manage_config`). Module thuần `src/lib/maintenance-threshold.ts`
  (`setRepairThresholdUsd` lúc bootstrap như `setCurrencyRates`; `suggestLoaiSuaChua` dùng ngưỡng này).
  Lớn/Nhỏ **KHÔNG ai chọn tay, kể cả admin**: ô trên biên bản chỉ đọc, lưu luôn tính lại; `syncMaintenanceExtPrices`
  tính lại Lớn/Nhỏ cho MỌI dòng biên bản Sửa chữa chưa gửi ký (cả khi giá không đổi) ⇒ chạy lúc mở trang và trước
  khi dựng PDF gửi ký. PDF in "Sửa chữa lớn >N$" theo ngưỡng (`loadRecordForSigning` nạp ngưỡng). Biên bản đã gửi
  ký / đã duyệt giữ nguyên. Đọc `factories` bằng `select("*")` để chưa chạy migration vẫn chạy với 200.

## Sửa: mã tạo mới là Dịch vụ gia công ⇒ dòng tự thành "Gia công ngoài" (2026-10-27)
`applyExtMatToLine` (`records/[id]/page.tsx`) đặt `nguon` theo `la_dich_vu` của mã vừa tạo/chọn ("Dùng mã này")
— trước đây dòng giữ nguyên "Mua ngoài".

## Hộp xác nhận có lý do cho Hủy / Hủy sau hoàn tất / Xóa biên bản (2026-11-04, chờ test tay)
- 3 nút không còn `window.confirm`: mở `ReasonConfirmDialog` (`src/app/dashboard/_components/reason-confirm-dialog.tsx`,
  portal; desktop giữa màn hình, mobile tấm trượt đáy; Enter = xác nhận, Shift+Enter xuống dòng, Esc = thôi). Lý do bắt buộc.
- **Hủy biên bản** (`doCancel`): biên bản → `huy` vĩnh viễn (không gửi ký lại); biên bản đã duyệt thì huỷ các phiếu xuất
  `X-BT-…` (hoàn tồn). Lưu `ly_do_huy`, `huy_boi`, `huy_luc` (migration `20261109_inventory_cancel_negative_guard.sql`,
  **chạy tay TRƯỚC deploy**); trang biên bản hiện khung "Biên bản đã hủy · Lý do".
- **Hủy sau khi hoàn tất** (route `reverse-approval`, nay bắt buộc `lyDo`): biên bản về `cho_duyet`, yêu cầu ký cũ `huy`,
  phiếu xuất bị huỷ (hoàn tồn) ⇒ sửa rồi gửi ký lại. Lý do ghi vào `cancel_reason` phiếu kho + `nhat_ky_ky.chi_tiet.ly_do`.
- **Xóa biên bản**: lý do chỉ ghi vào `cancel_reason` của phiếu xuất bị huỷ (biên bản bị xoá hẳn).
- Hộp thoại đóng cả khi lỗi để thông báo lỗi của trang hiện ra.

## BGĐ ≠ Giám đốc, bố cục form, NV phụ trách gửi ký (2026-11-04, chờ test tay)
- BGĐ phụ trách và Giám đốc không được trùng người (có người nằm trong cả 2 danh sách vì chức vụ ở 2 cột): mỗi dropdown bỏ
  người đang chọn ở ô kia, `handleSave` chặn, và gộp vào lý do khoá nút gửi ký (`sameApproverReason` → `ktBlockedReason`).
- Chip "Người thực hiện" đã chọn: nền `mod-600` chữ trắng + icon Check.
- Form tạo/sửa: cột trái = Thông tin chung → Thiết bị → Ghi chú; cột phải = Phê duyệt & Nhân sự → Ký duyệt → Chi phí
  (bỏ hàng riêng cuối trang gây khoảng trống lớn).
- Gửi ký: người tạo, admin HOẶC NV phụ trách (`nv_phu_trach`/`phu_trach_bao_tri` trùng `full_name`/`username`) — client
  `canCreateSign`, server `create-request` dùng `isMaintenanceRecordTeam` (`src/lib/purchase/server.ts`). Vẫn cần
  `maintenance.create`.

## Tra cứu thiết bị bằng QR — GĐ1 (2026-11-06, chờ test tay)
Kế hoạch đầy đủ: `docs/qr-equipment-plan.md`. GĐ1 chỉ MÁY MÓC (`maintenance_assets`); xe để GĐ4.
- Migration `20261111_equipment_qr_tokens.sql` (**chạy tay TRƯỚC deploy**): bảng `equipment_qr_tokens`
  (token base64url 22 ký tự sinh bằng `extensions.gen_random_bytes(16)`, `asset_id` | `dispatch_vehicle_id`,
  `revoked_at`; 1 token hiệu lực/thiết bị; backfill mọi máy móc) + `public_rate_limits` + RPC
  `public_rate_limit_hit` (1 dòng/IP-băm/phút, tự xoá cửa sổ > 1 giờ). RLS bật, không policy ⇒ chỉ service role.
- QR = `https://qlsxkpt.vercel.app/tb/<token>` (`buildEquipmentQrUrl`, `src/lib/equipment-qr.ts`; dùng
  `NEXT_PUBLIC_APP_URL` nếu có, KHÔNG dùng origin hiện tại). Đổi domain = phải in lại toàn bộ tem.
- Trang công khai `src/app/tb/[token]/page.tsx` (SSR, noindex, no-referrer, rate limit 60/phút/IP): CHỈ tên,
  mã, loại, bộ phận, ngày bảo trì gần nhất (biên bản `da_duyet`). Token sai / thu hồi / khác GĐ1 ⇒ cùng 1 màn 404.
- Đã đăng nhập: `EquipmentHistoryPanel` gọi `GET /api/equipment/[token]/history` (`maintenance.view` + cùng nhà
  máy, khác nhà máy ⇒ 404); gồm biên bản `da_duyet` + `cho_duyet` (badge), lọc Sửa chữa/Bảo dưỡng, "Xem thêm"
  20 dòng; giá/chi phí chỉ trả khi admin / `maintenance.approve` (lọc ở server). Nhãn "Ngừng dùng" chỉ khi đăng nhập.
  Chưa đăng nhập ⇒ `/login?next=/tb/<token>`. Thanh đáy: Quét QR khác / Lý lịch.
- Server: `src/lib/equipment-lookup.ts` (service role), `src/lib/public-rate-limit.ts` (lỗi DB ⇒ cho qua).
- Cài đặt → Bảo trì → Thiết bị: nút QR từng dòng (`EquipmentQrModal`, `POST /api/equipment/qr-token` lấy/tạo
  token; quyền `maintenance.view` | `settings.maintenance_config` | `settings.manage_config`), tải PNG có mã dưới QR.
- Lưu ý dữ liệu: nhiều biên bản 2024 vẫn `cho_duyet` (dữ liệu cũ) ⇒ hiện badge "Chờ duyệt" trong lịch sử.
- 🐛 Lỗi production lần đầu (2026-11-06): `/tb/[token]/page.tsx` (Server Component) truyền `icon={Wrench}` vào
  `PageHeaderBanner` ("use client") ⇒ "An error occurred in the Server Components render" (dev chỉ cảnh báo).
  Sửa: banner bọc trong client `EquipmentQrBanner`. Quy tắc: trang server KHÔNG truyền hàm/component (icon,
  onClick…) làm prop cho client component — bọc trong 1 client component nhỏ.
- Cải tiến sau test (2026-11-06, chờ test tay): mỗi biên bản xổ ra có ảnh thumbnail (lưới 4/6 cột, bấm phóng to bằng
  `ImageLightbox` dùng lại từ purchase) — "Ảnh hiện trường" = `maintenance_record_lines.image_urls`, "Ảnh chung của
  biên bản" = `maintenance_records.image_urls_chung` (chỉ Bảo dưỡng); header dòng có icon máy ảnh + số ảnh. Góc phải
  trên cùng: chip người đăng nhập (chữ cái đầu, họ tên, `@username · chức vụ`) — API history trả `viewer`
  (`loadEquipmentViewer`: `profiles.username/full_name` + `maintenance_staff.chuc_vu_chinh_quyen || chuc_vu` theo
  profile_id) ở cả 200/403/404; chưa đăng nhập ⇒ nút "Đăng nhập". Banner + thẻ công khai nay nằm TRONG
  `EquipmentHistoryPanel` (thẻ công khai truyền làm `children` từ server).
- Sửa sau test lần 2 (2026-11-06, chờ test tay): chip người dùng bấm ⇒ menu "Về trang chính" / "Đăng xuất"
  (`signOutEverywhere` rồi tải lại đúng `/tb/<token>` ở chế độ khách, KHÔNG về /login); icon banner `ScanQrCode`.
  **Quyền riêng `maintenance.qr_lookup`** ("tra cứu lý lịch thiết bị bằng QR", ô tick nhóm Bảo trì) thay
  `maintenance.view` ở API history — migration `20261112_maintenance_qr_lookup_permission.sql` (**chạy tay TRƯỚC
  deploy**) cấp sẵn cho mọi role/tài khoản đang có `maintenance.view`. API trả `canOpenModule` (= `maintenance.view`)
  ⇒ nút "Lý lịch" + "Mở biên bản" chỉ hiện khi có. Nút QR ở Cài đặt (`qr-token`) giữ quyền cũ.

## Tra cứu thiết bị bằng QR — GĐ2 tab "Vật tư" (2026-11-06, chờ test tay)
- API `GET /api/equipment/[token]/materials` (cùng điều kiện /history: `maintenance.qr_lookup` + cùng nhà máy; giá chỉ
  admin / `maintenance.approve`). Query: `q`, `from`, `to`, `hang_muc`, `min_count`, `sort=count|latest`.
- `loadEquipmentMaterials` (`src/lib/equipment-lookup.ts`): biên bản da_duyet + cho_duyet; gom theo `inventory_item_id`
  CÓ THẬT trong `inventory_items` (id rác cũ của bảng vật tư ngoài ⇒ coi như không mã); không mã ⇒ tên chuẩn hoá
  (`normalizeMaterialName` ở `equipment-qr.ts`) và nhập vào nhóm có mã nếu trùng tên. Số lần = số biên bản; TB ngày =
  (ngày cuối − ngày đầu)/(số ngày khác nhau − 1). ĐVT gom không phân biệt hoa/dấu câu; dòng không ghi ĐVT nhập vào ĐVT
  duy nhất của nhóm. Tên khác chính tả ("cuaroa" ≠ "curoa") vẫn tách nhóm — bảng bí danh để GĐ3.
- UI: `equipment-materials-tab.tsx`; panel có `SegmentedTabs` [Lịch sử | Vật tư].
- "Tạo biên bản": history trả `createRecordHref` khi có `maintenance.create` + `maintenance.view` và thiết bị đang dùng
  ⇒ `/dashboard/maintenance/records/new?asset_id=`; `records/[id]` (nhánh tạo mới) đọc `asset_id` qua
  `window.location.search`, điền bộ phận + thiết bị (chỉ máy móc active, bộ phận có trong `BO_PHAN_LIST`). Thanh đáy:
  có nút Tạo biên bản thì thay nút "Lý lịch".
- Kiểm bằng code thật (MCC-1/MCC-2): Dao băm ×22 / ×33, không quyền giá ⇒ không có trường giá.
- Sửa sau test localhost (2026-11-06, chờ test lại):
  - Ô tìm vật tư lọc ở CLIENT (API vẫn nhận `q`) + dropdown gợi ý ngay dưới ô (tên, mã, ×số lần); chọn 1 dòng ⇒
    chỉ hiện đúng nhóm đó; Enter khi còn đúng 1 gợi ý ⇒ chọn.
  - Quyền riêng **`maintenance.view_cost`** ("xem giá / chi phí khi tra cứu QR thiết bị", nhóm Bảo trì) thay
    `maintenance.approve` ở cả /history lẫn /materials — migration `20261113_maintenance_view_cost_permission.sql`
    (**chạy tay TRƯỚC deploy**) cấp sẵn cho role/tài khoản đang có `maintenance.approve`. Admin luôn xem được.
  - Đăng nhập tại chỗ trên trang QR: ĐÃ BỎ (người dùng chốt) — giữ `/login?next=/tb/<token>`.

## Tra cứu thiết bị bằng QR — GĐ3 in tem hàng loạt + Tạo lại QR (2026-11-06, chờ test tay)
Không migration.
- Cài đặt → Bảo trì → Thiết bị: cột ☐ chọn (ô tiêu đề = chọn/bỏ mọi dòng ĐANG HIỆN sau lọc), lọc bộ phận + ô tìm,
  nút "In tem QR (N)" (cùng quyền nút QR từng dòng). API `POST /api/equipment/qr-token/bulk` `{assetIds}` (≤500):
  `getOrCreateAssetTokensBulk` (`equipment-lookup.ts`) — chỉ thiết bị đúng nhà máy, `.in()` lô 200, tạo token còn
  thiếu theo lô (23505 ⇒ tạo từng cái), trả theo thứ tự gửi lên kèm mã/tên/bộ phận.
- PDF `src/lib/equipment-qr-pdf.ts` (client, nạp lười): A4 dọc, 4×5 = 20 tem/trang, QR 35×35mm + mã (giả đậm) +
  tên 1 dòng cắt "…" bên dưới, viền nét đứt để cắt (bố cục A — như nhãn ngăn lưu, ô cao ~46mm). QR =
  `buildEquipmentQrUrl` (domain qlsxkpt.vercel.app).
- "Tạo lại QR" trong `EquipmentQrModal` (`canRegenerate` = admin | `settings.maintenance_config`): hộp xác nhận
  bắt tick "Tôi hiểu tem cũ sẽ ngừng hoạt động…" (2026-11-07 thay việc gõ lại mã — vô nghĩa vì mã hiện ngay trên
  hộp; bảng token không có cột lý do ⇒ không nhập lý do). Route
  `POST /api/equipment/qr-token/regenerate` → `regenerateAssetToken`: ghi `revoked_at/revoked_by` token cũ rồi chèn
  token mới; chèn lỗi ⇒ gỡ thu hồi token cũ. Tem cũ ⇒ 404 trung tính ngay.

## Ô tìm nhanh trong Cài đặt (2026-11-06, chờ test tay)
- Component `settings/_components/list-search.tsx` (`ListSearch` + `noSearchMatchText`), lọc client bằng
  `matchesSearchQuery` (`src/lib/text-normalize.ts`: bỏ dấu, đ→d, mọi từ phải khớp, "mcc1" khớp "MCC-1").
  `normalizeMaterialName` (equipment-qr) nay gọi `normalizeSearchText`.
- 12 danh sách: Người dùng (1 ô lọc 3 bảng), Nhân sự (dùng chung Hệ thống + Bảo trì), Nhóm vật tư, Vật tư/Hóa chất,
  Điểm giao nhận, Lô vườn, Khách hàng, Ký hiệu kỹ thuật, Thiết bị, Xe, Tài xế, Vật tư ngoài. Hiện "N/M" khi có từ khoá.
  Đổi tab/sub-tab ⇒ xoá từ khoá (trừ Nhân sự). Không đổi query/quyền.

## Tra cứu thiết bị bằng QR — GĐ3 quét tem ở ô tìm + in tem từ Lý lịch (2026-11-07, chờ test tay)
Không migration.
- API `GET /api/equipment/resolve?token=` (`maintenance.view`): token → `{assetId, ma_tb, ten_tb, bo_phan}`; token sai /
  thu hồi / khác nhà máy ⇒ cùng 404. Client: `resolveScannedEquipment` + `printEquipmentLabels`
  (`maintenance/_components/equipment-scan.ts`).
- Lý lịch (`history/page.tsx`): nút Quét QR nay nhận cả tem `/tb/<token>` ⇒ chọn đúng thiết bị, bộ phận theo thiết bị
  (trừ "Đội xe"), xoá lọc ngày + ô tìm, thông báo xanh. QR biên bản giữ như cũ. Banner thêm "In tem QR (N)" (khi đã
  chọn máy móc; đang chọn xe ⇒ khoá, gợi ý "chưa áp dụng xe"), dùng `/api/equipment/qr-token/bulk` (quyền
  `maintenance.view`). `BannerAction` thêm prop `onClick` (render nút).
- Biên bản (`records/page.tsx`): ô tìm có nút xoá + Quét QR. Tem thiết bị ⇒ lọc Thiết bị/Xe = thiết bị đó, BỎ lọc bộ
  phận (biên bản cũ có thể ghi bộ phận khác), giữ khoảng ngày, toast. QR biên bản (UUID / URL / mã `XX-ddmmyy/NNN`)
  ⇒ mở thẳng biên bản. Chuỗi khác ⇒ ô tìm. Thiết bị ngừng dùng được thêm tạm vào danh sách để chip hiện.
- "Tạo lại QR": xác nhận bằng ô tick (bỏ gõ lại mã).
- Còn lại GĐ3 (chưa làm, wireframe đã gửi): thống kê MTBF (đề xuất tab "Thống kê" trên `/tb`), PWA mở `/tb` khi mất
  mạng (đề xuất chỉ cache phần công khai) — 2 câu hỏi chờ người dùng chốt.

## Tra cứu thiết bị bằng QR — GĐ3b thống kê chu kỳ (2026-11-07, test localhost PASS, đã lên production)
Người dùng chốt (docs/qr-equipment-plan.md mục GĐ3b). Migration `20261114_equipment_stats_rpc.sql` (**chạy tay TRƯỚC deploy**):
RPC `equipment_daily_product_output` (thành phẩm theo ngày + dây chuyền, gồm lô mồ côi) và `equipment_daily_dispatch_output`
(KL tươi Điều xe theo ngày, đọc JSONB `rows`, lọc `p_so_xe`), chỉ service_role.
- Chu kỳ sửa chữa = giữa 2 lần **Sửa chữa** liên tiếp, bất kể Lớn/Nhỏ, cả `cho_duyet` + `da_duyet` (bỏ huỷ/từ chối); cùng
  ngày = 1 lần. TB ngày cần ≥ 3 lần. Sản lượng chu kỳ tính **cả ngày đầu và ngày cuối** (MCC-2 06/10–19/10 = 566.895 kg ✓).
- Bảo dưỡng: chỉ thống kê thời gian (TB ngày, từ lần gần nhất, dự kiến lần sau). Lọc "theo vật tư" chỉ cho sửa chữa.
- Loại sản lượng (`src/lib/equipment-stats.ts`, hàm thuần): máy Mủ tạp/Mủ nước → thành phẩm cùng dây chuyền (toàn nhà máy);
  xe "Nâng" → chỉ giờ; xe "Xúc" (trừ "Xúc Biomass" = none) → giờ + KL tươi mủ tạp nhập về toàn nhà máy; xe vận chuyển →
  KL tươi xe đó chở (theo `so_xe` = mã xe); còn lại không. Giờ = hiệu đồng hồ, chỉ khi CẢ 2 đầu có số và hiệu > 0.
- API: `GET /api/equipment/[token]/stats` (`maintenance.qr_lookup`) và `GET /api/equipment/stats?asset_id|vehicle_id`
  (`maintenance.view`); chi phí chỉ khi `maintenance.view_cost`. Loader `loadEquipmentStats` (`equipment-lookup.ts`).
- UI `_components/equipment-stats-view.tsx` (recharts nạp lười): tab "Thống kê" trên `/tb/<token>`; Lý lịch có
  SegmentedTabs "Lịch sử | Thống kê chu kỳ" khi chọn ĐÚNG 1 thiết bị/xe. 2 biểu đồ cột riêng (số ngày + đường TB; tấn) —
  không dùng 2 trục. Kỳ 6/12 tháng/Tất cả tính ở client.
- Sửa sau test (2026-11-07): Lý lịch truyền Từ–Đến ngày xuống tab Thống kê (`range`) ⇒ kỳ "Theo ngày đã chọn" chọn sẵn;
  `computeStats` có `until` (chu kỳ đang mở chỉ khi khoảng kéo tới hôm nay). Kiểm MCC-2 06/10–19/10 lọc Dao băm = 1 chu
  kỳ 13 ngày 566,895 tấn ✓.

## Tra cứu QR — GĐ4a tem cho xe Đội xe + 2 tầng tab /tb (2026-11-07, chờ test tay)
- Migration `20261115_equipment_qr_vehicle_backfill.sql` (**chạy tay**, tuỳ chọn): tạo sẵn token cho mọi xe. Bảng
  `equipment_qr_tokens` đã có `dispatch_vehicle_id` từ 20261111.
- `equipment-lookup.ts`: `EquipmentTarget = { factoryId } & ({ assetId } | { vehicleId })` (`isVehicleTarget`);
  `loadEntity` gộp máy móc / xe (xe: mã = `code`, bộ phận "Đội xe", `active` = `is_active`). Hàm token tổng quát:
  `getOrCreateEquipmentToken(factory, kind, id, actor)`, `getOrCreateEquipmentTokensBulk`, `regenerateEquipmentToken`
  (`kind` = "asset" | "vehicle"). API `qr-token*` nhận `{assetId}`/`{vehicleId}` hoặc `{assetIds}`/`{vehicleIds}`
  (`qr-token/_lib/parse-ref.ts`). `/resolve` trả `kind`.
- Công khai cho xe: tên, mã, loại xe (`vehicle_type`), "Đội xe", bảo trì gần nhất. Biển số + tài xế chính chỉ trả trong
  `/history` (`vehicle`) — người dùng chốt. Xe ngừng hoạt động: mở bình thường, nhãn "Ngừng dùng" khi đăng nhập, không
  có "Tạo biên bản".
- "Tạo biên bản" xe ⇒ `?vehicle_id=` (form điền "Đội xe" + xe + tài xế chính; chỉ xe đang dùng).
- Cài đặt → Bảo trì → Xe & Tài xế: cột chọn + "In tem QR (N)" + nút QR mỗi dòng (`EquipmentQrTarget.kind = "vehicle"`).
  Lý lịch: quét tem xe chọn đúng xe + "Đội xe"; In tem cho xe. Biên bản: quét tem xe lọc theo xe.
- /tb 2 tầng: `equipment-tab-ui.tsx` — `EquipmentMainTabs` (menu lớn, icon trên chữ, dính đầu màn) và `FilterChips`
  (chip nhỏ lọc hạng mục, dùng cả tab Vật tư). KHÔNG dùng SegmentedTabs cho cả 2 tầng.
- Cài đặt Xe sửa lỗi "Hiệu lực từ": Sửa xe điền NGÀY BẮT ĐẦU THẬT của tài xế chính (khoá ô khi không đổi tài xế);
  đổi tài xế ⇒ mặc định hôm nay giờ nhà máy, phải SAU ngày cũ. `addDays` trong settings/page.tsx tính theo UTC (trước
  lùi thêm 1 ngày ở UTC+7 ⇒ lịch sử tài xế hở 1 ngày giữa 2 dòng).

## Quyền xem giá `maintenance.view_cost` cho TOÀN module (2026-11-07, test localhost PASS, đã lên production)
Người dùng chốt. Nhãn Cài đặt: "xem giá / chi phí bảo trì". Chặn ở GIAO DIỆN + mẫu in (API `/api/equipment/*` chặn ở server).
- Helper `canSeeMaintenanceCostGlobal(user)` (admin | view_cost) và `canSeeMaintenanceRecordCost(user, rec)` (global |
  `created_by` = mình | `nguoi_tao`/`nv_phu_trach`/`phu_trach_bao_tri` trùng `full_name`/`username`) — `maintenance-data.ts`.
- Màn tổng hợp (chỉ global): Lý lịch (cột Giá trị + chi phí trong dòng xổ), in F01/F02/F07, `/tb`.
- Màn theo biên bản (global hoặc người tạo/phụ trách): dòng xổ Tổng quan + Biên bản (`MaintenanceLinesDetail showCost`),
  chi tiết biên bản (`canSeeCost`: đơn giá, tiền tệ, chi phí ước tính, công thợ, thẻ tổng hợp/Inspector chi phí), in biên
  bản lẻ, bản xem trước PDF chưa ký. Chỉ ẩn HIỂN THỊ — state/payload lưu giữ nguyên giá.
- PDF: `withMaintenancePdfCostVisible(visible, fn)` (`maintenance-pdf.ts`) — ẩn ⇒ `pdfMoney` trả "—", F07 bỏ dòng quy đổi
  USD; bố cục cột biểu mẫu giữ nguyên. `build…PdfForSigning` KHÔNG bọc ⇒ PDF gửi ký luôn có giá; PDF đã ký bất biến.

## Trang tem `/tb` khi mất mạng — GĐ3c (2026-11-07, test PC bản `next start` PASS, đã lên production)
⚠️ Test SW phải tắt HẲN `npm run dev` trước (dev giữ cổng 3000 ⇒ `npm run start` không lên, trình duyệt vẫn bản dev — bản dev
cố ý gỡ SW, dấu hiệu: nút tròn "N" góc trái dưới + Service workers trống).
- `public/service-worker.js`: nhánh `/tb/<token 22 ký tự>` network-first 5s; HTML công khai lưu ở cache `qlsxkpt-tb-pages`
  (KHÔNG xoá theo bản build, tối đa 30 trang, 404 ⇒ xoá); chunk ở `qlsxkpt-tb-<v>`. Mất mạng ⇒ bản lưu + chèn thanh vàng
  `#sw-offline-banner` "lưu lúc …" cuối `<body>`; chưa lưu ⇒ trang tĩnh. Message `cache-tb` {path, statics}. Nhánh màn quét
  Thành phẩm không đổi (static lookup thêm cache tb).
- `equipment-history-panel.tsx`: theo dõi online/offline; offline ⇒ state "offline", không gọi API, chỉ thẻ công khai + thông
  báo (không lặp nếu đã có thanh SW); gửi `cache-tb` sau 2s khi có mạng.
- Kiểm bằng giả lập SW 12/12 (lưu, offline + thanh, chưa lưu, 404 xoá, giới hạn 30, không chặn đường khác, activate).
- Sửa sau test lần 2 (2026-11-07): TB ngày / TB sản lượng hiện khi có ≥ 1 chu kỳ (trước đây "—" khi < 3 lần, trông như
  treo); `reliable` (≥ 3 lần) chỉ quyết định ghi chú "chưa đủ để coi là trung bình" và "Dự kiến lần sau". Khoảng ngày kết
  thúc trước hôm nay ⇒ thẻ "Đang chạy" ghi "Khoảng ngày đã chọn kết thúc …".

## Lý lịch — bảng tóm tắt thống kê nhiều thiết bị (2026-11-07, test PASS, đã lên production)
- Chọn ≥ 2 thiết bị (hoặc ≥ 2 xe) ⇒ tab "Thống kê chu kỳ (N)" mở được, hiện `EquipmentStatsSummary`
  (`maintenance/_components/equipment-stats-summary.tsx`): mỗi thiết bị 1 dòng — số lần sửa, TB ngày giữa 2 lần sửa
  ("ít dữ liệu" khi < 3 lần), sửa gần nhất, từ lần gần nhất, dự kiến lần tới (quá ⇒ đỏ), TB sản lượng/chu kỳ, số lần +
  TB ngày bảo dưỡng, chi phí sửa chữa theo loại tiền (chỉ khi `canSeeCost`). Mặc định xếp TB ngày tăng dần; bấm tiêu đề đổi.
- Không API mới: gọi `/api/equipment/stats` từng mục (4 song song, tối đa `SUMMARY_MAX` = 50) + `computeStats` ⇒ khớp số
  liệu khối chi tiết. Kỳ thống kê giống khối chi tiết (Theo ngày đã chọn / 6 / 12 tháng / Tất cả).
- Bấm 1 dòng ⇒ khối chi tiết của thiết bị đó (state `statsFocus`), nút "Bảng tóm tắt N thiết bị" để quay lại. Không đổi lựa chọn.
- Driver history: `scripts/fix-driver-assignment-gaps.mjs` đã `--apply` 17 dòng hở 1 ngày (2026-11-07). Còn 5B (3 dòng
  chồng chéo, nghi trùng người "Chres Meng Hout"/"Meng Hout") và X03 (Đến < Từ) — chờ người dùng sửa tay.

## Dùng phiếu đề nghị đã duyệt lập riêng (2026-11-17, chờ test tay)
Khung "Vật tư mua ngoài / Gia công ngoài" của biên bản chưa gửi ký: dòng còn thiếu có nút "Dùng đề nghị có sẵn" (người tạo /
NV phụ trách / admin) — chọn phiếu đã duyệt, lập riêng, cùng mã, nhập SL; dòng đã gắn hiện chip "Theo đề nghị NN/ĐNMVT · SL".
Chi tiết: rule 28 mục "Gắn phiếu ĐÃ DUYỆT (lập riêng) cho biên bản theo SL".

## Vá liên kết Biên bản ↔ Kho ↔ Ký số (2026-11-17, chờ chạy migration 20261130 + test tay)
- **Huỷ / Xoá biên bản chạy ở server**: `POST /api/maintenance/records/[id]/close` `{mode: cancel|delete, lyDo}` →
  `closeMaintenanceRecord` (`src/lib/maintenance-record-close.ts`): đóng `yeu_cau_ky` đang luân chuyển / hoàn tất (log
  `nhat_ky_ky` `huy_bien_ban` / `xoa_bien_ban`) → huỷ mọi phiếu X-BT-<mã> đã ghi sổ (id trên biên bản + tìm theo mã) →
  gỡ phân bổ đề nghị mua → cập nhật `huy` / xoá. Quyền: huỷ = người tạo (chờ duyệt) hoặc admin (đã duyệt / đã ký xong);
  xoá = admin hoặc người tạo khi chờ duyệt chưa gửi ký. Trước đây chạy rời ở trình duyệt.
- **Lõi ký** (`signField`): biên bản đã huỷ / đã duyệt / đã xoá ⇒ từ chối ký mọi bước (trước đây ký xong vẫn tự xuất kho và
  đổi "Đã hủy" thành "Đã duyệt").
- **Migration `20261130_maintenance_issue_doc_cancel_guard.sql`** (chạy tay): người dùng KHÔNG huỷ được phiếu X-BT ở module
  Kho nữa (kể cả admin) — chỉ qua biên bản (Huỷ / Hủy sau khi hoàn tất / Xoá / Thử xuất kho lại, đều service role). Bỏ nhánh
  `X-BT + maintenance.approve` của hàm vỏ. Mọi `CREATE OR REPLACE inventory_cancel_document` về sau chép từ file này.
- `reverse-approval` kiểm nhà máy của admin = `factoryId` gửi lên.
- Phân bổ đề nghị cho biên bản đã huỷ không còn chiếm SL dòng (RPC + `loadAllocations` + danh sách ứng viên).

## Khoá sửa khi đang ký + huỷ kèm phiếu đề nghị (2026-11-18, chờ test tay)
- **Khoá cả admin** khi biên bản đang luân chuyển ký hoặc kẹt (ký xong chưa xuất kho): `isSignLocked` trong
  `records/[id]/page.tsx` (`isReadOnly = isSignLocked || …`). Banner vàng "Đang ký duyệt — biên bản bị khoá sửa".
  Admin muốn sửa ⇒ nút nguy hiểm **"Huỷ yêu cầu ký để sửa"** (lý do bắt buộc) → `POST /api/signing/cancel-request`
  `{yeuCauId, force: true, lyDo}`: `cancelSigningRequest` cho admin huỷ kể cả đã có người ký, kiểm cùng nhà máy, ghi
  `nhat_ky_ky` `chi_tiet.force/ly_do/so_nguoi_da_ky`. "Trả về" KHÔNG giúp sửa (khôi phục file gốc cũ).
- **Dấu vân tay dữ liệu**: `create-request` lưu `yeu_cau_ky.du_lieu_hash` cho `modun='maintenance'` (`hashMaintenanceRecord`
  trong `src/lib/signing/data-fingerprint.ts`: trường đầu biên bản + dòng thiết bị + vật tư nguồn/mã/SL/giá; không dùng id dòng,
  không đưa ảnh). `signField` so lại ở MỌI lượt ký; lệch ⇒ từ chối "Nội dung biên bản đã bị sửa sau khi gửi ký". Yêu cầu
  cũ không có hash ⇒ không kiểm (28 yêu cầu đang luân chuyển lúc triển khai). Đồng bộ giá tự động bỏ qua biên bản đang ký
  nên không gây lệch giả.
- **Huỷ / Xoá biên bản**: hộp xác nhận tải `GET /api/maintenance/records/[id]/close` (`listRecordLinkedPurchases`):
  phiếu LẬP TỪ biên bản đang Nháp / Bị trả về / Đang ký ⇒ ô tick "Huỷ luôn các phiếu đề nghị này" (mặc định bật; phiếu
  người thao tác không có quyền huỷ thì ghi lý do, không gửi); phiếu đã duyệt / đang mua / đóng hoặc phiếu lập riêng chỉ
  có DÒNG gắn biên bản ⇒ chỉ cảnh báo. `POST` nhận `cancelPurchaseIds`; `closeMaintenanceRecord` kiểm TOÀN BỘ trước, rồi
  huỷ phiếu bằng `cancelPurchaseRequest` (lý do "Huỷ biên bản <mã>: …") TRƯỚC khi huỷ/xoá biên bản (xoá ⇒ FK SET NULL).
  Nút xác nhận khoá tới khi tải xong danh sách.
- Rà soát dữ liệu: `scripts/audit-purchase-maintenance.mjs` (chỉ đọc) + `scripts/apply-audit-decisions.mjs` — xem rule 28.

## Sửa sau test tay 2026-11-18
- Nút "Dùng đề nghị có sẵn" chỉ hiện khi đã kiểm có ≥ 1 dòng đề nghị dùng được (`allocCandidateCount`, gọi
  `/api/purchase/allocation-candidates` cho từng vật tư đang thiếu chưa gắn) — trước đây luôn hiện, bấm vào mới báo
  không có phiếu (vd vật tư tạo mới trong chính phiếu lập từ biên bản).
- Ô "Ký duyệt" ở danh sách Tổng quan + Biên bản: biên bản chưa gửi ký mà còn thiếu vật tư mua ngoài / gia công chưa
  xong ⇒ nhãn chờ ("Chưa lập đề nghị mua" / "Chờ nhập kho / gia công" / "Chờ xác nhận gia công", tooltip = lý do) thay
  cho nút "Gửi ký duyệt". Dữ liệu lấy từ chính `KtShortageBanner` (`onRecords` → `buildKtBlockedMap`), không gọi API lần 2.
- "Không tải được phiếu đề nghị liên quan" ở localhost 18/11 là do cache Turbopack hỏng (route trả HTML 500 "Failed
  to restore task data"), không phải lỗi code — tắt dev, xoá `.next/dev/cache/turbopack`, chạy lại.

## GĐ6 khắc phục — hết nháy nút + mở khoá khi Trả về + "Gửi ký lại" (2026-11-30, chờ test tay, không migration)
- Trang chi tiết (`records/[id]/page.tsx`): `signingReady = effectiveIsNew || !signBundle || signingStatusChecked`; "Chỉnh sửa"
  (`isEditable` gồm `signingReady`) và "Gửi ký duyệt" chỉ hiện khi đã tải xong trạng thái ký. Tải lỗi (`signingStatusError`) ⇒
  không đoán "chưa ký": khung vàng + nút "Tải lại trạng thái ký".
- `isSigningReturned = dang_luan_chuyen && traVeLyDo` (signField tự xoá `tra_ve_ly_do` khi có người ký tiếp). `isSigningInProgress`
  loại trừ trả về ⇒ biên bản bị trả về MỞ KHOÁ sửa (quyền sửa như thường: người tạo / admin). Khung đỏ "Biên bản bị trả về — lý do".
  Giá vật tư mua ngoài vẫn đứng yên khi còn yêu cầu ký (`isSigningActive`).
- Nút chính "Gửi ký lại" (`canCreateSign`: người tạo / NV phụ trách có maintenance.create / admin): đang ở chế độ sửa ⇒ báo lưu
  trước; gọi `POST /api/maintenance/records/[id]/resend` (`resolveIsoActor` + `isoActorHasPermission(maintenance.create)` +
  `isMaintenanceRecordTeam`; chỉ biên bản `cho_duyet`, chỉ yêu cầu ký đang trả về) ⇒ `cancelSigningRequest` (force, lý do "Gửi ký
  lại sau khi bị trả về: …", ghi `nhat_ky_ky`) rồi mở `MaintenanceSignModal` dựng PDF mới ⇒ `create-request` (hash mới, ký từ bước 1,
  vẫn kiểm KT + tồn). Đóng modal không gửi ⇒ biên bản về "chưa gửi ký" (bấm Gửi ký duyệt lại).
- Người đến lượt ký mà bị trả về không cần sửa: phụ "Ký tiếp (không sửa)" (màn ký cũ; sửa rồi thì signField chặn do lệch hash).
- `SignStatusBadge` prop mới `onResign` (trang chi tiết, thẻ ký ở chế độ sửa) / `resignHref` (danh sách Tổng quan + Biên bản →
  "Sửa & gửi ký lại" mở trang chi tiết). Module khác không truyền ⇒ link màn ký cũ như trước.

## GĐ9 — danh sách mặc định "Của tôi" (2026-11-30, chờ chạy migration 20261233 + test tay)
Danh sách Biên bản + Tổng quan (KPI, "Gần đây") chỉ hiện biên bản tôi lập / phụ trách (`created_by` hoặc tên `nguoi_tao`,
`nv_phu_trach`, `phu_trach_bao_tri`) / có tên trong luồng ký (`GET /api/signing/my-records?modun=maintenance`, mọi trạng thái trừ
yêu cầu huỷ). Admin | `maintenance.view_all` (seed theo `maintenance.approve`) có toggle "Của tôi | Tất cả" (`ListScopeBar`).
Lọc ở client (`isMyMaintenanceRecord`, `maintenance-data.ts`); RLS không đổi, chi tiết qua QR / link vẫn mở được.

## Đợt 2 GĐ3 — Tìm kiếm toàn diện danh sách Biên bản (2026-12-02, chờ test tay, không migration)
`records/page.tsx`: FilterBar `layout="grid"`, ô tìm + Quét QR lên ĐẦU (giữ `handleScanDecoded`). `loadRecords` phân trang
(`fetchAllPaginated`) + nạp thêm nội dung chung, nhân sự, ghi chú, nguyên nhân dòng; `maintenance_materials` theo record_id (lô 100)
rồi `inventory_items(code, name)` riêng (không FK). Lọc `matchesSearchQuery` (không dấu, mọi từ phải khớp) trên mã BB / bộ phận /
hạng mục, vật tư (mã + tên), nội dung (dòng + chung), thiết bị / xe / tài xế, nhân sự. Dòng xổ `MaintenanceLinesDetail` có prop
`materials` (hiện "Vật tư: mã tên (SL ĐVT) — nguồn"). Phạm vi "Của tôi | Tất cả" giữ nguyên.

## Nguồn chi từng dòng vật tư (2026-12-05, chờ chạy migration 20261243 + test tay)
Ô "Nguồn chi" (phòng ban, mặc định NMCB) trên dòng Mua ngoài / Gia công ngoài; ai sửa được biên bản thì chọn; vào dấu vân tay dữ liệu
(chỉ khi ≠ NMCB ⇒ yêu cầu cũ không đổi hash). `computeKtStatuses`: dòng nguồn ≠ NMCB KHÔNG qua kho — `KtItemStatus.nguonChi`,
có = SL dòng phiếu cùng nguồn Hoàn tất (+ phân bổ), đang đề nghị = phiếu Nháp; `draftByNguon`. Gửi ký biên bản cần phiếu phòng ban Hoàn tất
đủ SL (`describeKtShortage` nhóm "Phần phòng ban chi trả"). Xuất kho khi ký bỏ dòng ≠ NMCB. Khung vật tư: MỘT nút "Lập đề nghị mua (N phiếu)" lập / cập nhật
mọi phiếu cần theo từng nguồn (`purchase-draft` body `{nguonChi}`, gọi tuần tự; 1 phiếu ⇒ mở thẳng, nhiều ⇒ liệt kê link tại chỗ). Thẻ chi phí: "Trong đó PHK chi trả". Lớn/Nhỏ theo TỔNG. F07 + F01/F02: giá trị kèm
"(NMCB … · PHK …)". Chưa làm: tách nguồn ở thống kê chu kỳ thiết bị (`/tb`, Lý lịch → Thống kê).
- Thống kê chu kỳ thiết bị (2026-12-06): `loadEquipmentStats` trả `EquipmentStatsEvent.dept_costs` (phần vật tư / gia công phòng ban
  khác chi trả, quy về loại tiền của dòng theo tỷ giá nhà máy); `costTextWithSplit` (`src/lib/equipment-stats.ts`) in
  "$395 (NMCB $50 · PHK $345)" ở bảng chu kỳ (`/tb`, Lý lịch → Thống kê) và bảng tóm tắt nhiều thiết bị. Chỉ khi xem được giá.
