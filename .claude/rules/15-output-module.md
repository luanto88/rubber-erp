# Module Sản lượng (Production Output)

## Phạm vi

Module quản lý sản lượng mủ cao su nhập về theo xe / chuyến / đội / ngày.

- Route: `/dashboard/output`
- Permission: `output.view`, `output.create`, `output.edit`, `output.delete`, `output.import`
- Dữ liệu nguồn: bảng `production_records`
- Liên kết: `dispatch_entries` (điều xe), `dispatch_delivery_points` (điểm giao nhận → đội)

---

## Schema bảng `production_records`

```sql
id               UUID PK
factory_id       UUID → factories
ngay             DATE
doi              INTEGER (1–12)
so_xe            TEXT    -- mã xe cơ sở đã normalize, e.g. "1A"
chuyen           INTEGER -- số chuyến (≥ 1)
tai_xe           TEXT    -- snapshot tên tài xế từ dispatch

-- Khối lượng theo loại mủ (mỗi loại: tuoi, drc, kho)
mn_tuoi/mn_drc/mn_kho       -- Mủ nước
ct_tuoi/ct_drc/ct_kho       -- Mủ chén
dct_tuoi/dct_drc/dct_kho    -- Mủ đông chén
dkt_tuoi/dkt_drc/dkt_kho    -- Mủ đông khối
dt_tuoi/dt_drc/dt_kho       -- Mủ dây

dispatch_entry_id  UUID → dispatch_entries (nullable)
warn_codes         TEXT[]  -- mảng mã cảnh báo
import_batch_id    UUID    -- nhóm import cùng file
ghi_chu            TEXT
created_by         UUID → auth.users
created_at, updated_at TIMESTAMPTZ

UNIQUE (factory_id, ngay, so_xe, chuyen, doi)
```

**Quan trọng**: Unique constraint gồm cả `doi` — một xe có thể chở 2 đội trong cùng 1 chuyến (cân 2 lần), tạo 2 bản ghi riêng với `doi` khác nhau.

---

## Quy tắc nghiệp vụ

### Mã xe và chuyến

File Excel mã hóa chuyến trong cột Số xe:
- `1A` = xe 1A chuyến 1
- `1A2` = xe 1A chuyến 2
- `1A3` = xe 1A chuyến 3
- `01A` hoặc `01A2` = normalize về `1A` / `1A2` (bỏ số 0 đầu)

Hàm parse chuẩn: `parseVehicleCode(raw)` trong `output-types.ts`:
```typescript
function parseVehicleCode(raw: string): { base_xe: string; chuyen: number } {
  const s = raw.trim().toUpperCase().replace(/^0+(\d)/, "$1")
  const m = s.match(/^(\d+[A-Z]+)(\d+)?$/)
  if (!m) return { base_xe: s, chuyen: 1 }
  return { base_xe: m[1], chuyen: m[2] ? parseInt(m[2]) : 1 }
}
```

### Đội (doi) và điểm giao nhận

- Trong file Excel: cột B là số nguyên 1–12 (số đội)
- Trong `dispatch_entry_rows.diem_gn` hoặc tập rows đã được resolve qua helper dùng chung: mảng mã điểm giao nhận như "E1", "G3"
- Trong `dispatch_delivery_points`: mỗi điểm có trường `doi` (số đội tương ứng)
- **DOI_MISMATCH**: khi `doi` trong file ≠ `doi` của bất kỳ điểm giao nhận nào trong dispatch của xe đó

### KL khô tự tính

Nếu cột Khô = 0 nhưng Tươi và DRC% có giá trị → tự tính: `kho = tuoi * drc / 100`

---

## Mã cảnh báo (warn_codes)

| Code | Mô tả | Màu |
|------|-------|-----|
| `NO_DISPATCH_DATE` | Không có bảng điều xe ngày này | Đỏ |
| `VEHICLE_NOT_FOUND` | Xe không có trong điều xe | Đỏ |
| `CHUYEN_NOT_FOUND` | Xe có trong điều xe nhưng không có chuyến này | Cam |
| `DOI_MISMATCH` | Đội trong file ≠ đội của điểm giao nhận trong dispatch | Cam |
| `ZERO_KL` | Tất cả khối lượng = 0 | Xám |
| `DUPLICATE_IN_FILE` | Trùng xe+chuyến+đội trong cùng file | Cam |

Bản ghi có cảnh báo vẫn được lưu — `warn_codes` là metadata để review sau, không chặn import.

---

## Import file Excel (sl_mau.xlsx)

### Cấu trúc file (18 cột A–R, bỏ 2 dòng header)

| Cột | Nội dung |
|-----|---------|
| A | Ngày (Excel serial date) |
| B | Đội (1–12) |
| C | Số xe (1A, 1A2, 1A3...) |
| D–F | Mủ nước: Tươi / DRC% / Khô |
| G–I | Mủ chén: Tươi / DRC% / Khô |
| J–L | Mủ đông chén: Tươi / DRC% / Khô |
| M–O | Mủ đông khối: Tươi / DRC% / Khô |
| P–R | Mủ dây: Tươi / DRC% / Khô |

### Matching algorithm

1. Build `dispatchIndex: Map<"YYYY-MM-DD", Map<"baseXe:chuyen", { entryId, tai_xe, diem_gn[] }>>` từ `loadDispatchEntriesWithResolvedRows(...)`
2. Build `doiByMaLo: Map<ma_lo, doi>` từ `dispatch_delivery_points`
3. Với mỗi dòng Excel: lookup dispatch → assign `dispatch_entry_id`, `tai_xe`, `warn_codes`
4. Duplicate detection: key = `ngay:base_xe:chuyen:doi`

**Quan trọng khi build dispatchIndex**: Dispatch lưu `so_xe` (mã xe cơ sở, ví dụ `"16A"`) và `chuyen` (số nguyên) ở hai field **riêng biệt**. Khi build index phải dùng `row.chuyen` trực tiếp — **không** dùng `parseVehicleCode(row.so_xe)` để suy ra chuyến vì sẽ luôn trả về `chuyen = 1`:

```typescript
// Đúng
const { base_xe } = parseVehicleCode(row.so_xe ?? "")
const chuyen = typeof row.chuyen === "number" ? row.chuyen : 1
const k = `${base_xe}:${chuyen}`

// SAI — xe 16A chuyến 2 sẽ bị lưu nhầm key "16A:1", ghi đè chuyến 1
const { base_xe, chuyen } = parseVehicleCode(row.so_xe ?? "")
```

Lỗi này gây ra DOI_MISMATCH sai (chuyến 2 ghi đè chuyến 1 trong Map, diem_gn bị nhầm) và CHUYEN_NOT_FOUND sai (key "16A:2" không tồn tại, hasVehicle lại tìm thấy "16A:1").

### Upsert

```typescript
supabase.from("production_records").upsert(rows, {
  onConflict: "factory_id,ngay,so_xe,chuyen,doi"
})
```

Upsert idempotent — upload cùng file 2 lần không tạo duplicate.

---

## Form thêm mới thủ công

- Chọn ngày → form tự fetch dispatch đã resolve rows cho ngày đó (xử lý cả format "YYYY-MM-DD" và "dd/mm/yyyy")
- Dropdown **Số xe** chỉ hiển thị xe từ điều xe của ngày đã chọn — **không fallback** sang `dispatch_vehicles` hay master data nào khác
  - Khi tạo mới mà ngày chưa có điều xe: dropdown bị disabled, placeholder `"-- Chưa có điều xe --"`, nút Lưu bị disabled
  - Khi sửa record đã tồn tại mà ngày không có dispatch: hiển thị xe đã lưu của record đó (read-only về danh sách, vẫn cho lưu)
- **Tài xế** tự điền từ dispatch khi chọn xe + chuyến (readonly, override được)
- **Chuyến**: select nếu xe có nhiều chuyến trong dispatch; text input nếu 1 chuyến
- **Banner tiến độ**: hiển thị ngay sau phần ngày/đội
  - Đỏ + block: ngày chưa có điều xe (chỉ khi tạo mới)
  - Amber + cảnh báo: còn xe chưa nhập
  - Emerald: tất cả xe từ điều xe đã nhập
  - Slate: không có điều xe ngày đó (chỉ khi sửa record cũ)

Banner đếm đúng theo dispatch: so sánh tập rows đã resolve từ `dispatch_entry_rows` với `production_records` ngày đó theo key `so_xe:chuyen`.

**Nguyên tắc**: Sản lượng chỉ được nhập cho xe đã có trong bảng điều xe ngày đó. `page.tsx` không cần load `dispatch_vehicles` master data vì form không dùng nữa.

---

## Cấu trúc file

```
src/app/dashboard/output/
  page.tsx                     -- Main: 3 tab (Danh sách / Thống kê / Hướng dẫn import)
  _components/
    output-types.ts            -- Types, parseVehicleCode, warn codes, helpers
    output-import.tsx          -- Upload → Preview → Confirm (3 bước)
    output-form.tsx            -- Modal thêm/sửa thủ công

supabase/migrations/
  20260521_production_records.sql   -- Tạo bảng + RLS
  20260521_production_permissions.sql -- Permissions (output.*)
  20260522_fix_production_records_unique.sql -- Fix unique thêm doi
```

---

## Ghi ngược sản lượng vào phiếu điều xe (Write-back)

### Cập nhật 2026-06-01

- Sau migration `20260601_dispatch_entry_rows.sql`, write-back phải cập nhật bảng vật lý `dispatch_entry_rows` trước.
- Nếu hệ thống vẫn còn giữ cache legacy, hàm `writeBackToDispatch` sẽ sync lại `dispatch_entries.rows[]` sau khi update bảng vật lý.
- `dispatch_entry_rows.ngay` là `DATE`; khi match ngày dùng helper `toISODate()` từ `src/lib/dispatch-entry-rows.ts`.
- Các module cũ vẫn có thể đọc `dispatch_entries.rows`, nhưng thống kê/PDF điều xe mới dùng dữ liệu vật lý đã hydrate từ `dispatch_entry_rows`.

Sau khi import Excel hoặc lưu / xóa thủ công, hệ thống tự động tổng hợp sản lượng từ `production_records`, ghi ngược vào `dispatch_entry_rows`, rồi sync cache legacy nếu cần.

### Hàm `writeBackToDispatch`

```typescript
// output-types.ts
export async function writeBackToDispatch(
  factoryId: string,
  ngay: string,            // ISO "YYYY-MM-DD"
  supabase: SupabaseClient
): Promise<void>
```

**Luồng xử lý:**

1. Fetch toàn bộ `production_records` cho `(factory_id, ngay)`
2. Group theo `(so_xe, chuyen)`, **cộng gộp KL qua tất cả `doi`**
   - Ví dụ: xe 2A ch1 đi đội E1 (2350 kg) + đội J7 (1350 kg) → tổng 3700 kg ghi vào 1 dòng dispatch
3. Fetch `dispatch_entries` header cho ngày đó và `dispatch_entry_rows` vật lý tương ứng
4. Với mỗi row đã resolve từ `dispatch_entry_rows`:
   - Normalize `row.so_xe` qua `parseVehicleCode()` để lấy `base_xe`
   - Lookup group `"${base_xe}:${chuyen}"` → nếu có, ghi các trường KL; nếu không có, giữ nguyên dòng
5. Chỉ `UPDATE` bảng vật lý nếu có ít nhất 1 dòng thay đổi (`changed = true`)
6. Sau khi update bảng vật lý, sync lại `dispatch_entries.rows[]` nếu cache legacy vẫn còn bật
7. Tập hợp tất cả `uid` của các dispatch rows thuộc ngày đó → tìm ngăn lưu có `trips[]` chứa bất kỳ uid nào
8. Tải lại toàn bộ dispatch đã resolve rows (mọi ngày) để build `uid → KL map` chính xác → tính lại `tong_tuoi/tong_kho` cho từng ngăn bị ảnh hưởng và `UPDATE ngans`

**Lý do load toàn bộ dispatch ở bước 7**: ngăn lưu tích lũy KL từ nhiều ngày. Cần tổng KL qua tất cả trips của ngăn (không chỉ ngày hiện tại). Load sau bước 5 đảm bảo DB đã có giá trị mới nhất cho ngày vừa cập nhật.

### Mapping trường

| `production_records` (tổng) | `dispatch_entry_rows` |
|---|---|
| `mn_tuoi` | `kl_mn` |
| `mn_kho` | `kl_mnk` |
| `(mn_kho/mn_tuoi*100)` | `drc_mn` |
| `ct_tuoi` | `kl_ct` |
| `ct_kho` | `kl_ck` |
| `(ct_kho/ct_tuoi*100)` | `drc_c` |
| `dct_tuoi` | `kl_dct` |
| `dct_kho` | `kl_dck` |
| `(dct_kho/dct_tuoi*100)` | `drc_dc` |
| `dkt_tuoi` | `kl_dkt` |
| `dkt_kho` | `kl_dkk` |
| `(dkt_kho/dkt_tuoi*100)` | `drc_dk` |
| `dt_tuoi` | `kl_dt` |
| `dt_kho` | `kl_dk` |
| `(dt_kho/dt_tuoi*100)` | `drc_d` |

Tất cả giá trị ghi vào dispatch dưới dạng **string** (dispatch lưu KL là string). DRC% tính theo `sum_kho / sum_tuoi * 100`; nếu `sum_tuoi = 0` thì ghi `"0"`.

### Khi nào trigger

| Sự kiện | Nơi gọi |
|---|---|
| Import Excel confirm | `output-import.tsx` — sau upsert thành công; gọi cho tất cả ngày unique trong batch |
| Lưu thủ công (thêm/sửa) | `page.tsx handleSave` — gọi cho `form.ngay` |
| Xóa bản ghi | `page.tsx handleDelete` — lấy `ngay` từ record trước khi xóa, gọi sau khi xóa xong |

**Quan trọng**: Khi xóa, hệ thống re-aggregate từ các records còn lại. Nếu không còn record nào cho xe đó → group trống → dòng dispatch **không bị reset** (giữ nguyên giá trị cũ). Chỉ các dòng có group mới bị ghi đè.

### Pattern gọi

```typescript
// Fire-and-forget — lỗi không chặn UI
void writeBackToDispatch(factoryId, ngay, supabase).catch(() => {})

// Import: nhiều ngày song song
void Promise.all(
  uniqueNgays.map(ngay => writeBackToDispatch(factoryId, ngay, supabase).catch(() => {}))
)
```

### Helper `getNganKL` (trong output-types.ts)

Hàm nội bộ ánh xạ `dispatch_entries.rows[]` sang `{tuoi, kho}` theo `loai_nl` — mirror chính xác `getKLFromTrip()` trong `storage/page.tsx`:

```typescript
function getNganKL(row: Record<string, number>, loai_nl: string): { tuoi: number; kho: number } {
  switch (loai_nl) {
    case "Mủ chén":      return { tuoi: row.kl_ct,  kho: row.kl_ck }
    case "Mủ đông chén": return { tuoi: row.kl_dct, kho: row.kl_dck }
    case "Mủ đông khối": return { tuoi: row.kl_dkt, kho: row.kl_dkk }
    case "Mủ dây":       return { tuoi: row.kl_dt,  kho: row.kl_dk }
    case "Mủ nước":      return { tuoi: row.kl_mn,  kho: row.kl_mnk }
    default:             return { tuoi: 0, kho: 0 }
  }
}
```

Hai hàm phải giữ đồng bộ nhau — nếu sửa mapping ở `storage/page.tsx` phải sửa tương tự ở đây.

### loadDispatches trong page.tsx

`loadDispatches` **không được** dùng `.gte/.lte` để lọc theo ngày vì `dispatch_entries.ngay` có thể lưu dạng `dd/mm/yyyy` — so sánh chuỗi lexicographic sẽ cho kết quả sai với format này.

```typescript
// Đúng — load toàn bộ, không lọc ngày
const loadDispatches = useCallback(async (fid: string) => {
  const { data } = await supabase
    .from("dispatch_entries")
    .select("id, ngay, rows")
    .eq("factory_id", fid)
  setDispatches((data as DispatchEntry[]) || [])
}, [])

// SAI — lọc ngày bằng gte/lte không hoạt động đúng cho dd/mm/yyyy
// .gte("ngay", from).lte("ngay", to) → bỏ sót entries lưu dạng "22/05/2026"
```

---

## Thống kê

- KPI cards: tổng KL tươi, tổng KL khô, số bản ghi, số cảnh báo
- Biểu đồ bar: KL khô theo đội (1–12)
- Bảng pivot: xe + tài xế + chuyến × KL tươi / KL khô
- Bộ lọc: từ ngày / đến ngày / đội / mã xe / chỉ hiển thị cảnh báo

---

## Bug đã fix 2026-07-21 — RLS `production_records` chặn user được cấp quyền qua Cài đặt

- Migration `supabase/migrations/20260721_production_records_permission_rls.sql` (**cần chạy thủ công**) — trước đó policy ghi (`production_records_write_manager`) hard-code `role in ('admin','manager')`, bỏ qua hoàn toàn `user_permissions`/`role_permissions`. Tài khoản `role='user'` được admin cấp riêng `output.create`/`output.import`/`output.edit` qua `Cài đặt → Phân quyền` vẫn bị Postgres chặn với lỗi `new row violates row-level security policy for table "production_records"` dù UI (`hasPermission()`) đã cho phép — chỉ admin (role thật `admin`) mới qua được.
- Đã thay bằng hàm `current_profile_has_permission(p_code)` (mirror đúng logic `fetchPermissionCodesForUser()` ở `src/lib/auth.ts`: có cấp quyền tường minh thì CHỈ dùng đúng tập đó, không cộng thêm `role_permissions`) + 3 policy insert/update/delete riêng theo đúng `output.create`/`output.edit`/`output.delete`, cộng `output.import` OR vào cả 3 (vì `output-import.tsx` vừa insert dòng mới, vừa update dòng trùng khóa, vừa delete dòng trùng lịch sử trong 1 lượt import).
- Nếu tạo bảng mới có RLS ghi trong tương lai và bảng đó có permission code riêng (`<module>.create/edit/delete`), **không** hard-code `role in (...)` trong policy — phải dùng `current_profile_has_permission()` để tôn trọng quyền cấp riêng qua Cài đặt, đúng như thiết kế hệ thống phân quyền `module + action`.

## Quy tắc quan trọng

- Mọi query phải filter `factory_id`
- `warn_codes` là thông tin tham khảo — không chặn nghiệp vụ
- Unique key phải luôn gồm `doi` — KHÔNG dùng `(factory_id, ngay, so_xe, chuyen)` cũ
- Upsert `onConflict` phải khớp với unique constraint: `"factory_id,ngay,so_xe,chuyen,doi"`
- `WarnBadge` hiển thị `WARN_LABELS[code]` (tiếng Việt), không phải `code.replace(/_/g, " ")`
- Dispatch `ngay` có thể là "YYYY-MM-DD" hoặc "dd/mm/yyyy" — query phải dùng `.or()` để match cả 2
## Cập nhật 2026-06-10: nhóm theo ngày và lọc loại nguyên liệu

- `Danh sách` ở `/dashboard/output` phải hiển thị theo nhóm ngày.
- Mặc định mỗi ngày chỉ hiển thị `header ngày`; bấm mở rộng mới thấy các dòng con.
- Header ngày phải chứa:
  - ngày
  - tổng số dòng trong ngày
  - tổng tươi
  - tổng khô
  - cụm action của ngày
- Cụm action ở header ngày:
  - `Thêm`: mở form nổi và truyền sẵn `ngày`
  - `Sửa`: bật chế độ sửa cho các dòng con trong ngày
  - `Xóa`: bật chế độ tick chọn các dòng con trong ngày để xóa theo lô
- `Loại nguyên liệu` là `multi-select`, không còn `single select`.
- Bộ lọc `Loại nguyên liệu` phải chạy cùng `Ghi chú`, `Đội`, `Xe`, `Chỉ cảnh báo`.
- KPI của tab `Thống kê` phải hiển thị thêm khối lượng tươi/khô theo từng loại nguyên liệu, không chỉ tổng cộng.
- Với tài khoản không phải `admin`, không hiển thị action thêm/sửa/xóa theo ngày hoặc theo dòng.

## Cập nhật 2026-07-11: filter Ghi chú là multi-select

- `Ghi chú` là `multi-select` (dùng `FilterMultiSelect`, cùng pattern với `Loại nguyên liệu`), không còn `single select`.
- Giá trị "rỗng" (khớp option "Không có ghi chú") gồm `null`, chuỗi rỗng, chuỗi chỉ có khoảng trắng, **và chuỗi `"0"`** (phát sinh khi import Excel đọc ô ghi chú trống thành số 0) — xem `isBlankNoteContent()` trong `src/lib/note-filter.ts`.
- Hàm so khớp multi-select dùng chung: `matchesNoteFilterMulti(note, selected)` trong `src/lib/note-filter.ts`.

## Lưu ý UI

- Form sửa nổi vẫn dùng `OutputForm`, nhưng phải nhận được `initialDate` khi mở từ header ngày.
- Nếu đổi layout danh sách theo ngày, phải rà lại các state:
  - `expandedDays`
  - `editingDay`
  - `deleteDay`
  - `selectedDeleteIds`
  để tránh xung đột giữa chế độ sửa và xóa.
## Update 2026-06-11: output reads resolved dispatch rows

- Output module phai doc dispatch thong qua `loadDispatchEntriesWithResolvedRows(...)` hoac helper resolve rows tuong duong.
- `dispatch_entry_rows` la source of truth cho chi tiet dieu xe, gom `diem_gn`, `tai_xe`, `so_xe`, `chuyen` va cac truong KL/DRC.
- `dispatch_entries.rows` chi con la cache legacy. Neu he thong van con giu cot nay, write-back cap nhat `dispatch_entry_rows` truoc roi moi sync lai cache.
- Banner doi soat, form manual, thong ke va PDF phai so sanh tren tap rows da resolve tu `dispatch_entry_rows`, khong duoc coi `dispatch_entries.rows` la nguon chinh.

> **Đính chính 2026-07-21**: mô tả trên đã lỗi thời. Cột JSONB `dispatch_entries.rows` mới là nguồn thật hiện tại (`writeBackToDispatch` trong `output-types.ts` đọc/ghi thẳng cột này, không đụng bảng vật lý `dispatch_entry_rows`) — xem đính chính đầy đủ tại `.claude/rules/19-dispatch-module.md` mục "Đính chính quan trọng 2026-07-21".

## Ghi chú (`production_records.ghi_chu`) bắt buộc chọn từ danh mục (Cập nhật 2026-07-22)

Chi tiết đầy đủ cơ chế + component dùng chung xem `.claude/rules/04-settings-master-data.md` mục "4.11. Ghi chú bắt buộc". Tóm tắt riêng phạm vi Sản lượng:

- Form nhập/sửa thủ công (`output-form.tsx`) đổi từ `<input list="...">` sang `RequiredNoteSelect` (`src/app/dashboard/_components/required-note-select.tsx`) — chỉ chọn được từ `required_notes`, quick-add tích hợp sẵn (đã bỏ hàm `handleAddRequiredNote` cục bộ).
- **Import Excel (`output-import.tsx`) — ghi chú lạ CHẶN import, khác các `warn_codes` còn lại**: thêm `WarnCode` mới `UNKNOWN_NOTE` (chưa khớp `required_notes`, case-insensitive sau trim; rỗng luôn hợp lệ vì `ghi_chu` optional) và hằng số `BLOCKING_WARN_CODES = new Set(["DUPLICATE_IN_FILE", "UNKNOWN_NOTE"])` trong `output-types.ts`. Câu quy tắc cũ bên dưới ("Bản ghi có cảnh báo vẫn được lưu... không chặn nghiệp vụ") **có ngoại lệ 2 mã này** — `handleConfirm()` đã chặn cứng `DUPLICATE_IN_FILE` từ trước (throw Error, code cũ hơn tài liệu), nay `UNKNOWN_NOTE` cũng chặn tương tự nhưng theo cơ chế khác (xem dưới).
- UX xử lý `UNKNOWN_NOTE` ở bước Xem trước (3 lớp, không phải chặn cứng vô điều kiện):
  1. **Sửa trực tiếp từng dòng**: ô "Ghi chú" của dòng có cảnh báo tự đổi thành `RequiredNoteSelect` compact ngay trong bảng preview — chọn giá trị đúng hoặc quick-add tại chỗ, tự xóa cảnh báo của đúng dòng đó.
  2. **Panel duyệt hàng loạt**: phía trên bảng liệt kê từng GIÁ TRỊ ghi chú lạ khác nhau kèm số dòng bị ảnh hưởng, nút "Thêm vào danh mục" xử lý 1 lần cho tất cả dòng cùng giá trị đó (`handleBulkAddNote`).
  3. **Van an toàn**: nút phụ "Nhập N dòng hợp lệ, bỏ qua M dòng lỗi" (`handleConfirm({ skipInvalidNotes: true })`) — chỉ loại các dòng còn `UNKNOWN_NOTE`, không đụng logic `DUPLICATE_IN_FILE` (mã đó vẫn chặn toàn bộ file, không cho bỏ qua từng dòng vì là lỗi cấu trúc file). Kết quả Bước 3 hiện thêm dòng "N dòng đã bị bỏ qua do ghi chú không hợp lệ" nếu có (`importResult.skippedInvalidNote`).
- Nút xác nhận chính bị `disabled` khi còn `DUPLICATE_IN_FILE` hoặc `UNKNOWN_NOTE` chưa xử lý; nút "Nhập phần hợp lệ" chỉ hiện khi có `UNKNOWN_NOTE` và KHÔNG có `DUPLICATE_IN_FILE` đồng thời.

## Cập nhật 2026-10-04 — Đội lớn/Đội nhỏ, bộ lọc lưới, import mẫu SLRpt

- **Bộ lọc** (`output/page.tsx`): `FilterBar layout="grid"` như Điều xe; ô tìm số xe đứng đầu; Đội lớn
  chọn nhiều (`filterDoi: string[]`, `"0"` = Thu mua); Đội nhỏ (`filterDoiNho`) phụ thuộc Đội lớn
  (đổi Đội lớn tự bỏ đội nhỏ không thuộc). Áp cho cả Danh sách lẫn Thống kê.
- **Đội nhỏ của 1 bản ghi** suy lúc đọc (`doiNhoKeysByRecord`): tìm chuyến điều xe cùng ngày + xe +
  chuyến (ưu tiên `dispatch_entry_id`), giữ các điểm GN thuộc đúng `record.doi`, rồi
  `resolveTripDoiNhoFilterKeys`. Sản lượng nhập theo chuyến ⇒ chuyến đi qua 1.1 + 1.5 khớp CẢ HAI
  (lọc 1.1 vẫn hiện nguyên KL gộp của chuyến). Không khớp chuyến / Thu mua ⇒ "Chưa gán đội nhỏ".
- **Mẫu SLRpt** (`SLRpt_SanLuongNgay_TongHop.xlsx`): tự nhận diện qua header
  `STT | Đội | Số xe | Ngày`. Cột: B "Đội N", C số xe, D ngày (text dd/mm/yyyy), E..S 5 bộ
  Tươi/DRC/Khô, T tổng quy khô (bỏ), U ghi chú; bỏ dòng "Tổng cộng". Mẫu cũ (sl_mau) không đổi.
- **Không có cột Chuyến** ⇒ `matchRows` ghép: ứng viên = chuyến điều xe của xe trong ngày có điểm GN
  thuộc đội lớn của dòng, sắp `chuyen` tăng; dòng thứ k của cùng (ngày, xe, đội) → ứng viên thứ k.
  Không có ứng viên mà xe chỉ có 1 chuyến ⇒ gán chuyến đó (cảnh báo `DOI_MISMATCH` chỉ phát sinh ở bước kiểm đội sau đó, không phát sinh cho đội 0); còn lại
  `CHUYEN_NOT_FOUND` (không chặn, chuyến tạm = 1). Bảng xem trước ghi "tự ghép" dưới số chuyến.
  Chỉ số chuyến được ghép xong mới tính khoá trùng (`getMatchedKey`).

## U9a — sửa bug S1–S10 (2026-10-28, chờ test tay)
- **Lọc ngày**: mặc định đầu tháng → hôm nay theo **giờ nhà máy** (`getFirstDayOfMonthISO(getFactoryTodayISO())`);
  "Xóa lọc" đưa về mặc định (không còn đặt ngày "" ⇒ query lỗi), nút chỉ hiện khi khác mặc định.
- **Phân trang**: `production_records` (trang, import `loadExistingRecords`, converter), `dispatch_entries` +
  `ngans` trong `writeBackToDispatch`, và hàm dùng chung `loadDispatchEntriesWithResolvedRows`
  (`src/lib/dispatch-entry-rows.ts`, trang 500, sắp thêm `id`) — ảnh hưởng tốt cho Kho NL / EUDR / form.
- **Lưu thủ công** (`handleSave`): tìm bản ghi cùng khoá (đội NULL dùng `.is`) ⇒ update, chưa có ⇒ insert;
  `created_by`/`nguoi_upload` CHỈ ghi khi tạo mới (import + converter cũng vậy khi cập nhật). Sửa đổi ngày ⇒
  ghi ngược cả ngày CŨ. Ghi ngược lỗi ⇒ báo "Đã lưu nhưng chưa ghi ngược...", danh sách vẫn tải lại.
  Xoá 1 dòng / nhiều dòng kiểm `error`, luôn tải lại.
- **Ghi ngược**: chuyến điều xe KHÔNG còn bản ghi sản lượng ⇒ GIỮ NGUYÊN KL (trước đây ghi 0, xoá cả KL nhập tay
  ở Điều xe). Hệ quả: xoá hết sản lượng của 1 chuyến thì KL điều xe giữ số cũ — sửa tay ở Điều xe nếu cần.
- **Converter**: trang truyền `showToast` (toast riêng phía trên Converter); `warn_codes` map trạng thái →
  mã chuẩn (`STATUS_TO_WARN`); bỏ xoá-rồi-chèn, thay bằng update tại chỗ / insert. Nút Converter cần
  `output.tech_support` + (`output.import` | `output.create`), hàm đẩy dữ liệu kiểm lại quyền.
- Nút "Bắt đầu import" ở tab Hướng dẫn gate `output.import`.
- **Dọn hard-code**: `OUTPUT_MATERIALS` (output-types) là nguồn duy nhất 5 loại mủ (trang, form, import, PDF);
  `compareSoXe` sắp xe tự nhiên ("2A" trước "10A"); đội lớn lọc lấy từ `dispatch_delivery_points` (dự phòng 1-12);
  phụ đề banner đã viết lại. CÒN LẠI: biển số `3A1064` + mã ghi chú → nguồn mủ trong `output-form.tsx`, đội 1-12
  trong form/converter (cần bảng cấu hình, chưa làm).

## U9b — giao diện rule 29 (2026-10-28, chờ test tay)
- Badge: `_components/output-badges.tsx` — `OutputWarnBadge` (tông theo `WARN_SEVERITY`: red→danger,
  amber→warn, slate→draft) và `OutputSourceCell` (Thu mua warn · GC Tân Biên/Chư Păh info · Thanh lý returned ·
  còn lại "Đội N"). Dùng `StatusBadge tone+label`, KHÔNG thêm domain registry (registry phải thuần, nhãn ở output-types).
  Đã bỏ `WarnBadge` ở `page.tsx` và `output-import.tsx`.
- Lỗi TẢI → state `loadError` + `ListState` (Thử lại gọi `refreshAll`); toast `saveError` chỉ còn cho lỗi lưu/xoá/ghi ngược.
  Tab Thống kê cũng có loading/lỗi/rỗng; bảng "Chi tiết theo xe" `enterprise-table dense min-w-[640px]`, số căn phải.
- Ô tìm số xe có **Quét QR**: URL `/dashboard/output/day/<YYYY-MM-DD>` ⇒ mở trang ngày; chuỗi khác ⇒ ô tìm.
- **Trang chi tiết ngày** `/dashboard/output/day/[date]` (chỉ XEM, guard `output.view`): trái "Bản PDF"
  (`buildOutputDayPdfBytes`, toàn bộ bản ghi của ngày, không theo bộ lọc) / "Bản ghi" (gom theo đội/nguồn + dòng
  tổng); phải badge cảnh báo → Hành động (Tải PDF; "Thêm dòng" → `/dashboard/output?add=<ngày>`; "Sửa / Xóa dòng" →
  `?day=<ngày>` mở bảng chọn dòng trong danh sách, tự nới khoảng lọc chứa ngày) → tổng theo loại mủ → thông tin ngày.
  Con mắt dòng ngày ở danh sách mở trang này; link "Mở bảng chi tiết có chọn dòng xóa/sửa" trong dòng xổ giữ nguyên.
- `src/lib/output-pdf.ts`: `buildOutputDayPdfBytes` + `downloadOutputDayPdf` (tham số `qrUrl` → QR 18mm góc phải
  trên), font/QR dùng chung `pdf-qr-shared`. PDF từ danh sách vẫn theo bộ lọc đang chọn, có QR trỏ trang ngày.
- Converter bọc `moduleThemeClass("forest")` + `PageHeaderBanner` (Quay lại / Tải Excel / Chọn file trên banner).

## Mã xe ghi dính chuyến + Thu mua + converter (2026-10-30, chờ test tay)
- **"TM12" = TM1 chuyến 2**: `parseVehicleCode` chỉ tách chuyến khi mã bắt đầu bằng số ⇒ "TM12" từng bị đọc là xe
  "TM12" ⇒ VEHICLE_NOT_FOUND. Nay `resolveVehicleTrip(raw, xeCủaNgày)` (`output-types.ts`) tra Điều xe CỦA ĐÚNG NGÀY:
  mã nguyên văn có trong Điều xe ⇒ giữ (X01, N02, TM1, 3A1064); bỏ 1 chữ số cuối (1-9) ra xe có trong Điều xe ⇒ số đó là
  chuyến; không khớp ⇒ quy tắc cũ. Áp ở `matchRows` (cả sl_mau lẫn SLRpt — SLRpt chỉ nhận chuyến từ mã khi Điều xe xác
  nhận) và `runSmartMatching` của converter. Dòng đã tách có chú thích "file ghi TM12". `ParsedSlRow.so_xe_raw` /
  `xe_tach_chuyen` mới.
- **SLRpt đội 0**: ứng viên = mọi chuyến của xe trong ngày (trước luôn rỗng ⇒ dòng 2 cùng xe luôn CHUYEN_NOT_FOUND).
- **Converter**: ghi `ma_nguon` ("m" khi đội 0 hoặc ghi chú TM), ghi chú trống + đội 0 ⇒ "TM"; khoá cập nhật/trùng có cả
  `ma_nguon`. Converter không đọc ghi chú từ file gốc (`output-parser.ts` luôn `ghi_chu: ""`) nên không cần kiểm danh mục.
- Tab "Hướng dẫn import" viết lại thành component `_components/output-import-guide.tsx` (InspectorCard): 2 cách nhập,
  cột sl_mau, cách ghi chuyến, SLRpt, ký hiệu KT, nguồn, bảng cảnh báo + cột "chặn lưu?", lưu & ghi ngược. Đổi logic
  import thì sửa luôn trang này.

## Duyệt sản lượng ngày — khoá cứng (GĐ8b 2026-11-30, chờ chạy migration 20261231 + test tay)
Người dùng chốt: quyền mới `output.phe_duyet` (seed admin); chỉ duyệt được ngày X khi MỌI phiếu điều xe ngày X đã duyệt; không
tự duyệt ngày có bản ghi do chính mình nhập (trừ admin); Huỷ duyệt chỉ admin + lý do.
- Bảng `output_day_approvals` (1 dòng `da_duyet` / ngày, huỷ = `da_huy`) + `output_day_approval_logs` (insert-only). RPC
  `output_approve_day(p_ngay)`, `output_unapprove_day(p_ngay, p_ly_do)`; hàm `output_day_locked(factory, ngay)`.
- Sửa lỗi 2026-11-30: chạy `20261232_output_approve_day_fix.sql` SAU 20261231 (bản cũ dùng `e.ma_dx` ⇒ "column e.ma_dx does
  not exist"). Mã phiếu ĐX chưa duyệt trong câu báo lỗi = `DX-ddmmyy/N` (N = thứ tự `created_at` trong ngày, y hệt màn Điều xe).
  Mọi `CREATE OR REPLACE output_approve_day` về sau chép từ 20261232.
- Trigger `trg_production_records_day_lock`: ngày đã duyệt ⇒ mọi thêm / sửa / xoá / import báo `OUTPUT_DAY_LOCKED: …` (mọi người,
  kể cả admin); khối lượng phiếu điều xe ngày đó cũng đứng yên (rule 19 GĐ8b).
- Thư viện `src/lib/output-approval.ts` (`loadOutputDayApprovals`, `approveOutputDay`, `unapproveOutputDay`,
  `friendlyOutputLockError`); ô duyệt `_components/output-day-approval.tsx` (badge + nút 1 hàng, dòng 2 "✓ Tên giờ") ở cột "Duyệt"
  danh sách, bảng chi tiết ngày và trang `/dashboard/output/day/[date]` (thẻ "Duyệt sản lượng ngày"). Ngày đã duyệt ẩn Thêm / Sửa /
  Xoá; import chặn trước khi ghi, nêu ngày bị khoá. Chuông `getOutputTasks`: "Ngày sản lượng chờ duyệt" (60 ngày gần nhất).
- PDF ngày (`src/lib/output-pdf.ts`): A4 NGANG, tự giảm mật độ (`DAY_DENSITY`) cho vừa 1 trang; Xe / Chuyến / Đội / Tài xế + cột số
  `cellWidth: "wrap"` (không xuống dòng); dấu "✓ Phiếu được duyệt bởi …" góc phải dưới (`drawApprovalStampPdf`), chưa duyệt ⇒
  "BẢN CHƯA DUYỆT"; số trang góc trái dưới.


## Bản cứng + dấu bảo chứng (2026-12-07, chờ chạy migration 20261249 + test tay)
Ngày đã duyệt sản lượng: PDF ngày (trang ngày + nút ở danh sách) = bản cứng toàn bộ bản ghi của ngày, dấu duyệt có link xác thực. Chi tiết: rule 29 mục K.

## Ghi ngược tách theo dây chuyền (2026-12-12)
`writeBackToDispatch` đọc thêm `dispatch_entries.day_chuyen`. Cùng ngày có dòng Mủ tạp và dòng Mủ nước cùng (xe, chuyến) ⇒
KL Mủ nước (`kl_mn/kl_mnk/drc_mn`) chỉ ghi vào dòng Mủ nước (dòng Mủ tạp bị xoá trắng 3 ô đó), KL Mủ tạp chỉ ghi vào dòng Mủ
tạp. Xe/chuyến chỉ có ở 1 dây chuyền (dữ liệu cũ) ⇒ ghi đủ như trước. Lý do: rule 32 mục "Sửa sau test 2C".

## Mủ nước — Sản lượng là gốc (2026-12-14, chờ chạy migration 20261273)
`production_records.mn_tu_ho` = số Mủ nước do hồ ghi. Nhập file / lưu tay (trình duyệt) ⇒ trigger đặt false (gốc) và gọi
`syncProductionToLatex` cập nhật hồ. Hồ không bao giờ ghi đè số gốc. Chi tiết: rule 32 mục cuối.

## Thu mua theo khách hàng + Đối soát là lối nhập DUY NHẤT (2026-12-20 → 21, test giao diện PASS, GĐ5 ĐÃ CHỐT)
Kế hoạch + bàn giao: `.claude/plans/san-luong-thu-mua-2026-12-20.md`.
- Mã xe thu mua = `TM<nn>_<TÊN KHÁCH>` (TM01_CTY, TM09_RITHY, TM06_SUMLIM), "Thuê ngoài", tài xế "Không xác định"; "TM9" = "TM09"
  = cùng khách (`src/lib/tm-vehicle-code.ts` `resolveTmVehicle`). Thu mua lưu ĐỘI 0, mã nguồn "m".
- Thu mua CHỈ ghép phiếu Điều xe chứng nhận "Không" CÙNG dây chuyền (`pickTargetDispatchEntry`); chưa có ⇒ đề xuất tự tạo phiếu đó
  (tắt đề xuất ⇒ lưu không gắn chuyến + warn `VEHICLE_NOT_FOUND`). Đội không bao giờ ghép phiếu "Không" (ngày chỉ có phiếu đó ⇒ chặn).
- Chuyến đội BẮT BUỘC Phiên (EUDR): thiếu ⇒ đề xuất "bổ sung Phiên" (giữ Phiên đang có), tắt đề xuất ⇒ chặn.
- GĐ5: "Import file" + f(x) ĐÃ GỠ, 2 file `output-import.tsx`, `output-converter-view.tsx` ĐÃ XOÁ (2026-12-21) — các mục
  "Import file Excel", "Converter", `matchRows` ở trên chỉ còn là lịch sử;
  `?action=import` mở Đối soát. Đối soát đọc thêm mẫu cũ `sl_mau_xlsx` + SLRpt TongHop; file nhiều ngày ⇒ thanh chọn ngày, lưu
  từng ngày (lưu xong tự sang ngày kế). Chặn: DRC ngoài 0–100, Mã nguồn gốc lạ (khác TM/T, không có trong `required_notes`).
  `toNum` (output-parser) hiểu "34,5" và "12,000". Quyền Đối soát = `output.import` | admin.
- Mã thu mua "trang trí" ("TM6 (2B-2895) · SUM LIM", "TM 9\nRITHY") ở file chi tiết đội / TongHop / sl_mau với đội 0 ⇒ "TM06" chuyến 1
  (`normalizeDecoratedThuMuaXe`), Đối soát đổi tiếp sang TM06_SUMLIM. Mã trơn ("TM12") giữ đường tra theo Điều xe.
