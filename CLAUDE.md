# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

---

## Lenh phat trien

```bash
# Chay dev server (Next.js App Router, port 3000)
npm run dev

# Build san pham
npm run build

# Lint (ESLint v9)
npm run lint

# Kiem tra TypeScript (khong emit)
npx tsc --noEmit
```

Khong co test suite. De kiem tra thay doi, su dung `npm run build` + `npx tsc --noEmit`.

### Scripts seed / migration

Scripts yeu cau bien moi truong trong `.env.local`:

```bash
# Seed lo vuon (forest_plots) tu file GeoJSON
node --env-file=.env.local scripts/seed-forest-plots.mjs

# Import vat tu kho tu file Excel
node --env-file=.env.local scripts/import-inventory-items.mjs

# Migration user cu (bang users cu -> profiles + auth)
node --env-file=.env.local scripts/migrate-legacy-users.mjs
```

Migration SQL chay tay trong Supabase SQL Editor (`supabase/migrations/`). Khong co Supabase CLI trong project.

### Bien moi truong bat buoc

File `.env.local` can:

```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=        # chi API routes server-side
SIGN_JWT_SECRET=                  # module ISO ky chu ky so
TELEGRAM_BOT_TOKEN=               # thong bao bao tri
TELEGRAM_CHAT_ID=
ISO_TELEGRAM_BOT_TOKEN=           # thong bao ISO (nhom rieng)
ISO_TELEGRAM_CHAT_ID=
GMAIL_USER=                       # email thong bao
GMAIL_APP_PASSWORD=
NEXT_PUBLIC_APP_URL=
```

---

## Kien truc he thong

### Routing va trang

- **Next.js App Router** — tat ca trang la Server Component mac dinh, trang client dung `"use client"`.
- Dashboard layout (`src/app/dashboard/layout.tsx`): Client component, xu ly toan bo session sync (bootstrap, SIGNED_IN, interval 60s, focus/visibility). Day la noi duy nhat cai dat `onAuthStateChange`.
- Trang in bao tri (`/dashboard/maintenance/print/`) bypass sidebar — layout kiem tra `pathname.includes("/print")` va render `{children}` thang.
- Route API (`src/app/api/`): Server-side, dung `getSupabaseAdmin()` tu `src/lib/supabase-admin.ts` de bypass RLS khi can.

### Hai Supabase client

| Client | File | Dung o dau |
|--------|------|-----------|
| Anon (browser) | `src/lib/supabase.ts` | Moi page/component client |
| Service role | `src/lib/supabase-admin.ts` | Chi API routes (`/api/*`) |

**Khong dung `supabase-admin` trong component** — chi server-side.

### Auth va session

- `src/lib/auth.ts` la noi tap trung toan bo logic auth: `getActiveFactoryId()`, `hydrateActiveSession()`, `getFreshAuthSession()`, `hasPermission()`.
- `localStorage.erp_user` va `localStorage.erp_factory` la cache UI — khong phai source of truth.
- Uu tien `getActiveFactoryId()` trong moi page, khong doc `localStorage` truc tiep.
- Supabase JS v2 **khong throw exception** khi loi DB — luon check `error` object sau moi query.

### Pattern page chuan (Client Component)

1. `useEffect([], [])` — bootstrap: chi goi `getActiveFactoryId()`, khong goi `loadData`.
2. `useEffect([factoryId, loadData])` — xu ly load dau va reload khi filter thay doi.
3. `loadData` dung `useCallback` voi `try/finally` de ha loading.
4. `setSaving(false)` luon nam trong `finally` cua ham save.

### Module ISO & Chu ky so

- PDF generation: `src/app/api/sign/generate-pdf/route.ts` — dung `pdf-lib` + `pdfjs-dist` + font `public/fonts/`.
- Ky DOCX/XLSX: `src/app/api/sign/generate-office/route.ts` — dung `jszip` (DOCX) + `exceljs` (XLSX).
- Placement chu ky (drag-and-drop): `react-draggable` + `re-resizable`, yeu cau `nodeRef` vi React 19 da xoa `findDOMNode`.
- Storage bucket `iso-documents` (public): path `{factory_id}/iso/...`, `signatures/{factory_id}/{user_id}/chu_ky.png`.

### Kho vat tu (Inventory)

- RPC Supabase (`inventory_post_*_document`, `inventory_cancel_document`) de dam bao toan ven ton kho — khong UPDATE `on_hand` truc tiep.
- Dau dung chung bon: vat tu co `uses_shared_oil_stock = true` dung pool ton theo kho, khong theo ma vat tu.

---

# CLAUDE.md - Rubber ERP · PTCS Phuoc Hoa

## Tong quan

Rubber ERP la he thong quan ly san xuat cao su cho:

- Cong ty: CONG TY TNHH PTCS PHUOC HOA KAMPONG THOM
- Deploy: https://qlsxkpt.vercel.app
- GitHub: https://github.com/luanto88/rubber-erp
- Backend: Supabase
- Stack: Next.js App Router, TypeScript, Tailwind CSS

## Vai tro cua file nay

File nay la entrypoint tong quan cho AI/dev.
Chi giu cac nguyen tac he thong, source of truth, va chi dan den rules chi tiet.
Khong lap lai business logic dai dong o day.

## Cau truc thu muc chinh

```text
src/
  app/
    page.tsx
    dashboard/
      page.tsx
      dispatch/page.tsx
      storage/page.tsx
      product/page.tsx
      quality/page.tsx
      export/page.tsx
      eudr/
      settings/page.tsx
  lib/
    supabase.ts

.claude/rules/
  01-project-overview.md
  02-safety-rules.md
  03-database-schema.md
  04-code-patterns.md
  05-ui-components.md
  06-module-production.md
  07-module-quality.md
  08-module-export.md
  09-auth-session.md
  10-roadmap.md
  11-factory-config.md
  12-settings-permissions.md
  13-inventory-module.md
  storage.md
```

## Invariants bat buoc

### 1. Multi-tenant theo nha may

- Moi query Supabase phai filter theo `factory_id`
- `factory_id` lay tu session hien tai
- Khong hien thi hoac thao tac du lieu khac nha may dang dang nhap

### 2. Day chuyen la truc loc chinh

Tat ca module nghiep vu phai filter theo:

`Nha may -> Day chuyen -> Chung loai SP -> Loai banh / Loai boc / Loai tham / Pallet`

### 3. Source of truth cho cau hinh san pham

File `cung_cap_dl/du_lieu_nha_may.xlsx` la source of truth cao nhat cho:

- `loai_banh`
- `loai_boc`
- `loai_tham`
- `loai_pallet_sx`
- `loai_pallet_xuat`

Quy tac van hanh:

- Excel la nguon chuan ban dau de seed va doi chieu spec
- Database la nguon chay thuc te cua he thong
- Cac gia tri mo rong runtime theo nha may phai luu vao database
- Khong hard-code danh sach nay rai rac trong tung page

### 4. Quy tac loc theo nha may

- `loai_pallet_xuat`: loc theo `nha may`
- `loai_banh`, `loai_boc`, `loai_tham`: loc theo `nha may + day_chuyen + chung loai SP`
- `loai_pallet_sx`: su dung matrix cau hinh theo nha may va to hop san pham tu nguon cau hinh

### 5. Quy tac lo tron

- Banh `35` va `33.33`: 4 kien, moi kien 36 banh -> lo tron `144` banh
- Banh `20`: 4 kien, moi kien 60 banh -> lo tron `240` banh

### 6. Quan he Thanh pham va Xuat hang

- Lo `Hoan thanh` duoc hien thi tai module `Xuat hang`
- Khi xuat het remaining, lo chuyen trang thai `Xuat hang`
- Khi xoa don hang, phai tinh lai remaining cua lo
- Neu lo con hang kha dung sau khi xoa don, trang thai lo quay ve `Hoan thanh`

### 6.1. Quy tac ngay thanh pham va KN

- `lots.ngay_sx`: ngay mo lo
- `lots.ngay_ht`: ngay tron lo / hoan tat lo
- `qc_results.ngay_sx` phai phan anh ngay thanh pham hoan tat:
  - uu tien `lots.ngay_ht`
  - fallback `lots.ngay_sx`
- Neu lo ke thua qua nhieu ngay, khong duoc dung ngay mo lo de dai dien cho ngay hoan tat KN

### 7. Cai dat la noi quan tri tap trung

Module `Cai dat` la noi quan tri tap trung cho:

- Xe
- Hau to
- Khach hang
- Cau hinh nha may / matrix san pham
- Cac gia tri mo rong them nhanh trong module nghiep vu
- Nguoi dung va phan quyen

Quy tac:

- Co the giu thao tac them nhanh trong module nghiep vu
- Moi du lieu them nhanh phai dong bo ve danh muc tuong ung trong `Cai dat`
- `Cai dat` duoc to chuc theo nhieu tab de admin thao tac ro rang

Mac dinh cac tab lon:

- `Cong ty`
- `Nguoi dung`
- `Phan quyen`
- `Cau hinh nha may`
- `Danh muc`

Nguyen tac xep chuc nang:

- Matrix quy tac van hanh theo nha may -> `Cau hinh nha may`
- Master data / danh muc dung chung -> `Danh muc`
- Neu mot domain lon len du nhieu bang con, co the tach thanh tab rieng sau

Vi du:

- `Bao tri` o giai doan dau dua vao `Danh muc`
- Khi module `Bao tri` du lon, co the tach tab `Bao tri` rieng trong `Cai dat`

### 8. Dang ky, duyet tai khoan, phan quyen

- He thong dang nhap dung `Supabase Auth`
- Username duoc anh xa sang email noi bo hop le theo dang `username@auth.rubber-erp.example.com`
- Khong tao tai khoan moi voi domain `.local`
- Tai khoan dang ky moi mac dinh `pending`
- Admin duyet tai khoan trong `Cai dat`
- Phan quyen theo `module + action chuan`, them mot so action dac biet
- Quyen phai duoc check o ca UI va logic thao tac
- Tai khoan `disabled` khong duoc phep vao ung dung

### 8.1. Quy tac session va loading

- `Supabase Auth session` la source of truth cho dang nhap
- `erp_user` va `erp_factory` trong `localStorage` chi la cache session cho UI
- Khi can `factory_id`, uu tien helper `getActiveFactoryId()` thay vi doc thang `localStorage`
- Khi can ca `factory_id` lan `user` (nhu settings page), dung `getActiveFactoryId()` + `hydrateActiveSession()`
- App phai chu dong refresh session neu token sap het han; `SESSION_REFRESH_LEEWAY_SECONDS = 300` (5 phut truoc khi het han)
- Dashboard layout phai tu dong dong bo lai session khi:
  - bootstrap (full hydration — fetch profile + permissions)
  - SIGNED_IN event (full hydration, chi khi `bootstrapDone = false`)
  - focus lai cua so (lightweight — chi verify token, khong DB query)
  - tab quay lai visible (lightweight)
  - heartbeat dinh ky 60 giay (lightweight)
- Bootstrap layout phai boc trong `Promise.race` voi timeout 10s de tranh spinner treo do mang cham
- Bootstrap phai set `bootstrapDone = true` trong `finally` — SIGNED_IN handler chi duoc goi full hydration khi `!bootstrapDone`, tranh double hydration (3-4 DB query thua) khi Supabase fire SIGNED_IN cho session dang co ngay luc layout mount
- Interval va focus sync phai dung lightweight (`getFreshAuthSession()` only) — goi `hydrateActiveSession()` moi 60s se lam 4-5 DB query, loi nao do co the xoa user sai
- `onAuthStateChange` SIGNED_OUT handler:
  - phai co `isLoggingOutRef.current` check — neu dang logout thu cong thi skip (handleLogout se navigate)
  - neu khong phai logout thu cong, thu `getFreshAuthSession()` truoc khi redirect — Supabase co the fire SIGNED_OUT khi network blip, gay false-positive kick user ra
- `handleLogout` phai set `isLoggingOutRef.current = true` truoc khi goi `signOutEverywhere()`
- Tat ca redirect trong `syncSession` va fallback `useEffect` phai dung `window.location.replace` thay vi `router.replace` — dam bao hard navigation ngay lap tuc
- Sau bootstrap, neu `!loading && !user`, phai redirect ve `/login` bang `useEffect` voi `window.location.replace`
- Cac ham load du lieu co bat `loading` phai co `try/finally` hoac co che ha loading tuong duong
- Ham save trong modal: `setSaving(false)` PHAI nam trong `finally`; sau save thanh cong dung `void loadData()` (fire-and-forget), KHONG `await loadData()` — neu `loadData` nam trong `try` va bi treo, `finally` khong chay, button "Dang luu..." bi treo mai mai
- Khong duoc de page roi vao trang thai gia:
  - session loi nhung hien `Khong co du lieu phu hop`
  - request loi nhung spinner treo `Dang tai...`

## Rules can doc khi lam viec

- **QUY CHUẨN GIAO DIỆN MODULE (danh sách, dòng xổ, chi tiết 70/30 + PDF nhúng, thao tác, bàn giao) — áp dụng tự động mọi module**: `.claude/rules/29-ui-standard.md`
- Tong quan: `.claude/rules/01-project-overview.md`
- An toan: `.claude/rules/02-safety-rules.md`
- Schema DB: `.claude/rules/03-database-schema.md`
- Code patterns: `.claude/rules/04-code-patterns.md`
- UI patterns: `.claude/rules/05-ui-components.md`
- San xuat: `.claude/rules/06-module-production.md`
- Kiem nghiem: `.claude/rules/07-module-quality.md`
- Xuat hang + EUDR: `.claude/rules/08-module-export.md`
- Auth + session: `.claude/rules/09-auth-session.md`
- Roadmap: `.claude/rules/10-roadmap.md`
- Factory config: `.claude/rules/11-factory-config.md`
- Settings + permissions: `.claude/rules/12-settings-permissions.md`
- Inventory: `.claude/rules/13-inventory-module.md`
- Bao tri: `.claude/rules/14-maintenance-module.md`
- San luong: `.claude/rules/15-output-module.md`
- Dieu xe: `.claude/rules/19-dispatch-module.md`
- Thuc hien ho so ISO (form instances + pgvector search): `.claude/rules/20-iso-forms-module.md`
- Kiem soat qua trinh (thong so ky thuat + do nhanh chi tieu): `.claude/rules/23-process-control-module.md`
- Chuong thong bao "Viec can lam theo module" (layout.tsx + module-tasks.ts): `.claude/rules/24-notification-bell-module-tasks.md`
- Muc tieu chat luong theo nam + Bao cao thong ke chat luong (quality_targets, lib/quality-stats.ts, 2 bao cao in): `.claude/rules/25-quality-targets-reports-module.md`
- Ghi chu nhanh (rieng tu theo nguoi tao, admin thay tat ca, co the chia se, kem anh + widget Dashboard): `.claude/rules/26-operation-notes-module.md`
- Quan ly cong viec & Danh gia KPI nhan vien (giao viec, tien do %, 5S theo QR, khung tieu chi KPI, bang diem thang): `.claude/rules/27-kpi-module.md`
- Logic ngan luu chi tiet: `.claude/rules/storage.md`
- Định mức Kinh tế Kỹ thuật (khung định mức theo dây chuyền × CSR × nguồn, ngày hiệu lực, ma trận gộp ô): `.claude/rules/30-norms-module.md`
- Đề nghị mua vật tư hàng hóa (ký số 3 bước, số ĐNMVT theo năm, gợi ý giá/trùng vật tư): `.claude/rules/28-purchase-module.md`
- ISO và hồ sơ con: đọc `.claude/rules/16-iso-vanban-module.md` và `.claude/rules/17-iso-soat-xet.md`; ưu tiên các mục "Cập nhật mới nhất (2026-05-28)" nếu có mâu thuẫn với logic cũ.
- Kho thanh pham (so do kho): `.claude/rules/18-warehouse-tp-module.md`
- Dây chuyền Mủ nước (Hồ hỗn hợp → Xe → Mương, trạng thái hồ, đổi hồ cho kiện): `.claude/rules/32-latex-line-module.md`
- Chấm công / Điểm danh (trực ca quét QR, công nhân không tài khoản, Khmer, F01/F02, sổ phép, chuyên cần cho KPI): `.claude/rules/31-attendance-module.md` + `.claude/plans/cham-cong-2026-11-19.md`
- Van ban noi bo: `.claude/rules/22-documents-module.md`
- Lich su chi tiet (khong tu nap): `.claude/history/`

## Nho ky

- Khong xoa file hay xoa du lieu khi chua duoc xac nhan
- Supabase JS v2 khong throw DB error -> luon check `error`
- Khong dung `localStorage` de luu data nghiep vu
- Tai lieu chi tiet uu tien nam trong `rules`, khong nhan ban day lai vao file nay
- Mac dinh giao dien va noi dung trong app phai viet bang tieng Viet co dau
- Tren web, luon dam bao tieng Viet co dau, dung chinh ta, ngoai tru khi nguoi dung yeu cau khac
- Chi thay doi ngon ngu hien thi khi nguoi dung yeu cau ro rang
- Với module ISO, tài liệu cha và hồ sơ con `parent_doc_id` là một bộ tài liệu khi xem xét/phê duyệt; không tách thành nhiều đầu việc riêng lẻ trong `Việc của tôi`.
- Hồ sơ con PDF phải có footer trạng thái trên tất cả trang; hồ sơ con DOCX/XLSX chỉ chặn khi có tag `{{...}}` sai/gần giống, còn tag đúng nhưng thiếu thì bỏ qua.
- QR DOCX hồ sơ con dùng khoảng 12mm x 12mm và phải thay được cả khi `{{QR}}` đứng độc lập hoặc nằm chung dòng với tiêu đề trong header.
- Trong `/dashboard/product`, canh bao `lo do dang` dang hien thi theo tat ca lo do dang cung day chuyen, khong phu thuoc nam thanh pham
- Neu doi rule loc `lo do dang`, phai cap nhat dong bo ca canh bao ngoai list va canh bao trong form tao moi
- Trong `/dashboard/export`, bo loc lo va cac query theo `trang_thai` phai dung chuoi tieng Viet chuan (`Hoan thanh`, `Xuat hang` theo gia tri nghiep vu), tranh mojibake lam mat lo kha dung

## Ghi chú Permission Guard

- Mọi trang dashboard có guard trong bootstrap: `hasPermission(user, "module.view")` ngay sau khi có user, trước khi tải dữ liệu; thiếu quyền ⇒ `setLoading(false); window.location.replace("/dashboard"); return`.
- `inventory/layout.tsx`, `iso/layout.tsx` là client layout guard cho toàn bộ route con.
- Chi tiết: `.claude/rules/12-settings-permissions.md` mục "Permission guard theo trang".

## Bài học kỹ thuật cốt lõi (rút từ nhật ký — đọc trước khi code)

**Môi trường & kiểm tra**
- Chỉ tự kiểm bằng `npx tsc --noEmit` + `npx eslint <file>`. KHÔNG `npm run build` khi chưa chắc dev server đang tắt (chung thư mục `.next/`, làm vỡ CSS/HMR).
- Dev load vô hạn / "unexpected Turbopack error" ⇒ tắt dev, xoá `.next/dev/cache/turbopack`, chạy lại + hard refresh. Lỗi tsc trỏ `.next/types/validator.ts` tới file đã xoá là cache cũ, không phải lỗi code.
- Không chạy `sed`/`cat` trên `.env.local` (đã từng lộ private key). PEM dán lên Vercel phải đủ dòng `-----BEGIN/END-----`.
- Script test gọi code thật: `node --experimental-strip-types`, cwd = gốc repo (sai cwd ⇒ font không nạp, test "pass" giả).

**Dữ liệu & Supabase**
- PostgREST cắt im lặng ở 1000 dòng ⇒ bảng lớn bắt buộc `.range()` + `.order()` ổn định; `.in()` chia lô ~200 id.
- Supabase JS không throw ⇒ luôn kiểm `error`. Mọi query lọc `factory_id`.
- `dispatch_entries.rows` (JSONB) là NGUỒN THẬT; bảng `dispatch_entry_rows` đóng băng từ 2026-06-12. Cột `ngay` của điều xe có thể là text dd/mm/yyyy ⇒ không `.gte/.lte`, không `.order("ngay")` (dùng `created_at`).
- Nhân bản dòng `DxRow` phải reset cả `uid` lẫn `row_id`.
- Thành phẩm: bọc/pallet lấy theo GIAO DỊCH/KIỆN, `lots.boc`/`lots.pallet` chỉ là snapshot. Mọi lô `tong_banh > 0` phải có `lot_transactions`. Không import CSV thẳng vào `lots`.
- PL/pgSQL có `RETURNS TABLE`: mọi cột trùng tên cột trả về phải có alias bảng. `CREATE OR REPLACE submit_confirm_draft_batch` phải chép từ migration MỚI NHẤT (giữ vòng `v_touched_ngans`).
- RLS 2 bảng tham chiếu chéo ⇒ bọc 1 chiều bằng hàm `SECURITY DEFINER` (tránh infinite recursion). Policy mới dùng `current_profile_has_permission()`, không hard-code role. Drop policy `FOR ALL` cũ khi tách (PERMISSIVE cộng dồn bằng OR).
- Bảng `profiles`: chỉ admin đọc được cả nhà máy ⇒ danh sách người dùng lấy qua API route service role.
- Route server không dùng `getFreshAuthSession()` (chỉ chạy trình duyệt) — dùng `requireAuthUser(req)` / `resolveIsoActor`; client gọi qua `authFetch()` có Bearer.
- Ngày nghiệp vụ: `getFactoryTodayISO()` / `formatFactoryDateVN()` (`src/lib/date-utils.ts`). KHÔNG `toISOString().slice(0,10)` (UTC, lệch 00:00–06:59). `getTodayISODate()` cũng là UTC.

**Ký số & PDF**
- `src/lib/signing/`: client chỉ được import module thuần (`template-layout.ts`, `template-colors.ts`, `placement-preview.ts`); `stamp-pdf.ts`, `apply-template.ts`, `pades.ts`, `requests.ts` là server-only (fs/forge/admin). tsc không bắt được lỗi này.
- Ký nhiều lượt: `@cantoo/pdf-lib` `forIncrementalUpdate` + `commit()` trên CÙNG 1 doc sống; không `save()` rồi reload (bug 74.8MB, mất chữ ký người trước).
- node-forge: `commonName` ép `valueTagClass: UTF8`; `emailAddress` phải ASCII.
- Font nhúng bằng pdf-lib (đóng dấu ký) PHẢI là bản rút gọn `public/fonts/*-VN.ttf` (`scripts/build-subset-fonts.py`) — bản gốc
  1,15 MB nhúng lại mỗi lượt ký làm file 2–4 MB, màn ký chậm. jsPDF tự rút gọn, không cần.
- jsPDF chỉ chắc JPEG/PNG; nhận diện ảnh theo magic bytes (`src/lib/image-format.ts`), không tin `file.type` (HEIC đội lốt .jpg). Font NotoSans chỉ có regular (bold/italic là giả) — không dùng ký tự ✓ ⚠ ៛.
- Mọi phiếu PDF có URL riêng: QR góc phải trên. Xem file đã ký qua route token `/api/files/view/...`, không href thẳng Storage.

**UI**
- Chuẩn giao diện: `.claude/rules/29-ui-standard.md` (nguồn duy nhất) + component ở rule 05.
- Không `filter/backdrop-filter/transform/will-change` trên ancestor của overlay `position: fixed` (đổi containing block). Overlay/QR scanner render qua `createPortal` ra `document.body`.
- Không `var(--color-x)` trong style inline — dùng literal hex hoặc class Tailwind.
- Thư viện cần `window` (leaflet, html5-qrcode, pdfjs) ⇒ `next/dynamic({ ssr:false })`; pdfjs worker local (`ensurePdfjsWorker`).
- `re-resizable`: truyền đủ `handleComponent` + `handleClasses` + `handleStyles`; `cancel` của Draggable là `.resize-handle`.
- Đọc `localStorage/sessionStorage` lúc khởi động luôn bọc try/catch (WebView Telegram/Zalo ném SecurityError).
- Gemini Vision/OCR chỉ dùng `gemini-2.5-flash-lite` + `thinkingBudget: 0`.

## Việc còn treo (cập nhật 2026-10-27)

- Xác minh migration đã chạy: `20261023_maintenance_service_items`, `20261027_export_pallet_types` (người dùng báo test production PASS 2026-10-27).
- Bug chờ sửa Kiểm soát quá trình (P1–P10) và Sản lượng (S1–S10): `.claude/plans/ke-hoach-dong-bo-ui-toan-app.md` mục "Bug chờ sửa (2026-10-27)".
- Lộ trình đồng bộ UI U8–U14: cùng file kế hoạch trên.
- RLS UPDATE/DELETE `qc_results`/`dispatch_entries` theo trạng thái ký (hiện chặn ở UI).
- Root CA PAdES cần xoay vòng theo kế hoạch Multi-Root CA (xem memory `security_pades_root_ca_key_exposure`).
- Định mức KTKT GĐ4 (báo cáo Mẫu 8A + Mẫu 09 + ký số): code xong 2026-11-15 — chạy migration `20261124_tech_norms_reports.sql`
  rồi test tay (rule 30 mục GĐ4) — test PASS 2026-11-15 (kèm sửa header/QR/thành phần/nhảy trang/nhấp nháy).
- Báo cáo sử dụng theo ngày 55-BC / 46-BC (Kho vật tư, ký số): code xong 2026-11-15 — chạy migration
  `20261125_inventory_daily_reports.sql`, cấp quyền `inventory.daily_report`, `import-inventory-legacy-nxt.mjs --apply` (khi
  được phép), test tay (rule 13 mục cuối). Lô chốt tồn 24/07/2026 = "phiếu điều chỉnh tồn" (migration
  `20261126_inventory_adjustment_documents.sql`, chạy sau 20261125) — không tính báo cáo / định mức, KHÔNG xoá.
  2026-11-15: 2 migration ĐÃ CHẠY, import lịch sử 771 dòng ĐÃ CHẠY, test tay PASS; phiếu cũ T1–7 đã lồng tab Nhập/Xuất +
  đối soát định mức (rule 13/30), test tay PASS. Sản lượng T3–T6 "trống" là đúng thực tế (không thu gom T3–T4, sản xuất lại
  từ T6). Còn: kho rà soát tài liệu tháng 7 (dòng "Trùng" ⇒ thêm EXCLUDE).
- Định mức 8A mục 3 "Xuất kho bù" (lô 2025 ngoài hệ thống, bảng `tech_norm_export_extra`): code xong 2026-11-16 —
  migration ĐÃ CHẠY, đã nhập số bù, test PASS 2026-11-16 (rule 30). 2026-11-16 (sau): chuyển sang Cài đặt → Thành phẩm →
  "Xuất bù kho" (nhập theo ngày, đủ trường như Tồn đầu kỳ); migration 20261128 ĐÃ CHẠY, test PASS, đã push 2026-11-17.
- Chỉ số đồng hồ T1–T10/2026 nhập từ file M9 (`scripts/import-norm-meter-readings-m9.mjs`) 2026-11-16: đủ 165 lần ghi
  (28 dòng 27/09 + 27/10 ghi sau khi xoá báo cáo test 56); Mẫu 09 T5/T9/T10 khớp giấy.
  Bàn giao: `.claude/plans/ban-giao-dinh-muc-2026-11-17.md`.
- Quy cách thành phẩm theo nhà máy: GĐ1 (bọc/pallet SX/thảm, `product_packaging_types`) test PASS 2026-11-08.
  GĐ2 (chủng loại × loại bành, lô tròn = 4 × bành/kiện, `product_grade_types`) đã code 2026-11-08 — chạy migration
  `20261116_product_grade_types.sql` TRƯỚC deploy + test tay; GĐ3 (pallet → mã vật tư) — `.claude/plans/quy-cach-thanh-pham-gd2.md`.
  GĐ3A (thành phần pallet) test PASS 2026-11-08. GĐ3B (nắp theo kiện + Xuất kèm nắp + lũy kế F09) test localhost PASS,
  deploy 2026-11-09 (migration `20261118_lot_nap.sql` đã chạy). Còn: lệch lũy kế năm 22 bành + phần C — prompt phiên sau ở
  `.claude/plans/quy-cach-thanh-pham-gd3-nap.md` mục "Prompt phiên sau".

- Gắn phiếu đề nghị ĐÃ DUYỆT (lập riêng) cho biên bản bảo trì theo SL (gia công + vật tư): code xong 2026-11-17 — chạy
  migration `20261129_purchase_line_record_allocations.sql` TRƯỚC deploy rồi test tay (rule 28 mục cuối).
- Vá liên kết Biên bản ↔ Kho ↔ Ký số (huỷ/xoá biên bản ở server, chặn ký biên bản đã huỷ, Kho không huỷ được X-BT): code
  xong 2026-11-17 — chạy migration `20261130_maintenance_issue_doc_cancel_guard.sql` rồi test tay (rule 14 mục cuối).
  Migration 20261129 + 20261130 ĐÃ CHẠY (2026-11-18).
- Khoá sửa biên bản khi đang ký (cả admin) + dấu vân tay dữ liệu chặn ký + "Huỷ yêu cầu ký để sửa" (admin) + huỷ/xoá
  biên bản huỷ kèm phiếu đề nghị: đã push main `d8f7afd`, test tay 4 bước PASS 2026-11-19 (rule 14 mục cuối). CÒN TREO
  (người dùng để sau): rà soát dữ liệu — file `../rubber-erp-backups/rasoat-de-nghi-bien-ban-2026-11-18.xlsx` chờ người
  dùng điền "Quyết định", rồi chạy `scripts/apply-audit-decisions.mjs` (xem trước → `--apply`) — rule 28 mục cuối.

- Cải tiến đánh giá KPI & 5S (2026-11-19): lộ trình K1–K6 đã duyệt, CHƯA code — `.claude/plans/kpi-5s-cai-tien-2026-11-19.md`
  (đã chốt: chuyên cần suy từ hoạt động app, KPI dùng tính thưởng, độ khó việc 3 mức, 5S checklist từng S thang 1–5).
  U11 (giao diện KPI) hoãn tới sau K1–K4.
- Module Chấm công (thay K1 chuyên cần): kế hoạch C0–C8 đã duyệt 2026-11-19 (`.claude/plans/cham-cong-2026-11-19.md`). C0 code
  xong 2026-11-19 — chạy migration `20261201_attendance_c0_foundation.sql`, 3 script (xem trước → `--apply`), test tay (rule 31).
  File dịch Khmer cho chuyên gia: `cung_cap_dl/dich_khmer_cham_cong.xlsx`.
  C0 test PASS 2026-11-20. C1 (lịch công tháng + chấm tay) code xong 2026-11-20 — chạy migration
  `20261202_attendance_c1_records.sql` + `assign-workers-department.mjs --apply`, test tay (rule 31). Bàn giao C2:
  `.claude/plans/ban-giao-cham-cong-c2.md`.
  2026-11-20: C1 test PASS; migration 20261202 + 20261203 (Có mặt A không bắt buộc lý do) + 20261204 (công nhân không có
  nghỉ tua) ĐÃ CHẠY, test PASS; ô Tháng rộng hơn 20% + cột ngày xen kẽ đậm/nhạt test PASS.
  C2 "Điểm danh ca" code xong 2026-11-20 (kế hoạch mục 10 đã duyệt; duyệt xong ⇒ khoá) — chạy migration
  `20261205_attendance_c2_shift_sheets.sql` TRƯỚC deploy, test tay (rule 31 mục GĐ C2). Bàn giao C2b/C3:
  `.claude/plans/ban-giao-cham-cong-c2b-c3.md`.
  2026-11-23: C2 LÀM LẠI dạng lưới ô người (người dùng test thấy rối) — GĐ1 (migration 20261206 + danh mục mẫu F01/F02 mới +
  giới tính / tổ trưởng + thẻ nhóm) ĐÃ CHẠY, test PASS. GĐ2 (màn lưới) + GĐ3 (đơn xuất, giờ kết thúc ca, phiếu F01/F02 Canvas):
  `.claude/plans/ban-giao-cham-cong-c2-luoi.md` (thay file bàn giao c2b-c3 cho phần C2).
  2026-11-23: GĐ2 màn lưới + sửa sau test (thẻ ↔ loại việc, Tổ tiếp nhận, ẩn Trực xuất hàng, tóm tắt trước khi gửi, chặn người
  chưa phân công ca, Khmer, nam trước nữ sau, header + Tải PNG / xoá điểm QR) — migration 20261207 ĐÃ CHẠY, test PASS, đã commit
  (chưa push). GĐ3 + dấu duyệt / bản cứng F01/F02 + F09 + vị trí Ca trưởng / Tổ trưởng: `.claude/plans/ban-giao-cham-cong-c2-gd3.md`.
  2026-11-24: GĐ3 mục 1–5 ĐÃ CODE (tsc + eslint sạch, CHƯA commit) — chạy migration `20261208_attendance_section_positions.sql`
  TRƯỚC khi mở màn chấm công, rồi test tay (rule 31 mục GĐ3).
  2026-11-24: 20261208 + 20261209 ĐÃ CHẠY, test PASS. Danh mục Ca/Tổ (`attendance_units`, XLNT / CD / TN_MT như Ca A/B/C),
  trưởng/phó theo Ca/Tổ, mã phiếu TKSXMT/TKSXMN, tab "Phiếu TKSX" ĐÃ CODE (CHƯA commit) — chạy migration
  `20261210_attendance_units.sql` TRƯỚC khi mở màn chấm công, rồi test tay (rule 31 mục "Ca/Tổ điểm danh").
  2026-11-24 (sau test): bỏ thẻ nhóm ở màn điểm danh, việc gắn theo Ca/Tổ, thêm Tổ tiếp nhận mủ nước + Đội xe cơ khí —
  chạy 20261211_attendance_unit_jobs.sql sau 20261210 (rule 31 cuối mục Ca/Tổ).
  2026-11-25: test production PASS 1–7; sửa sau test (phiếu ca trống, Bỏ phiếu ca, Gửi tất cả, số người/việc, tải PDF mobile,
  thao tác inline, Cài đặt Nhân sự / Phân công gọn) — chạy 20261212_attendance_empty_sections.sql (rule 31 mục cuối).
  2026-11-25 (chiều): test A–H PASS; thẻ việc hiện tên, Ca/Tổ được phân công ★, tự điền "Trực ca", giờ kết thúc ca = kiện quét
  cuối (`lot_transactions.quet_luc`), duyệt phiếu ca sau khi phê duyệt ca Thành phẩm, ngăn TKSX mã đầy đủ — chạy
  20261213_attendance_shift_end_by_scan.sql, test tay (bàn giao mục 7).
  2026-11-25 (tối): mục 6–7 test PASS, đã push `fcaa324`. C2b Truy vết (tab "Nhân sự ca" ở chi tiết lô, không migration)
  test PASS, commit `2baf33b`. C3 Có mặt tự động (nhân viên): migration 20261214 ĐÃ CHẠY, test 1–7 PASS, sửa sau test
  (thẻ lọc rõ hơn, lọc mặc định phòng ban + Nhân viên, TKSX ca không kiện ⇒ giờ trống) — đã push main; chờ test lại 3 điểm
  trên production (bàn giao mục 10). Kế tiếp: C4 Sổ phép + chuỗi 3 tháng.
  2026-11-25 (phiên sau): sửa thẻ lọc + bộ lọc Lịch công; C4 Sổ phép thưởng migration 20261215 ĐÃ CHẠY,
  test PASS, đã commit (bàn giao mục 12). Kế tiếp: C5 KPI dùng chuyên cần mới.
  2026-11-26: C5 (migration 20261216, rule 27 "Hệ số chuyên cần", rule 31 "C5") test PASS, đã commit `ef099a4`. A1 header
  màn điểm danh 2 dòng + thẻ người + đổi tên "Vệ sinh dây chuyền" (migration 20261217 ĐÃ CHẠY) test PASS, đã commit; CHƯA push.
  Kế tiếp (bàn giao mục 14, đã chốt): A2 việc tổ chọn ca → A3 sơ đồ dây chuyền kéo-thả → B tua chuẩn theo tháng + Chuyên cần.
  2026-11-27: A2 (tổ ghi giờ làm / theo giờ giao việc, QR chọn Ca/Tổ, phải điểm danh Ca trước khi quét TP) + A2b + sửa
  PDF TKSX 0 byte + người thay cùng ca — test PASS, ĐÃ push main. Production chạy 20261215 → 20261220 TRƯỚC deploy (rule 31,
  bàn giao mục 16). Kế tiếp: A3 → B.
  2026-11-27 (sau): A3 sơ đồ dây chuyền Mủ tạp (+ gỡ người bằng X / kéo ra khoảng trống) test PASS localhost, ĐÃ push main —
  production chạy 20261221_attendance_job_diagram.sql (rule 31 mục A3, bàn giao mục 17). Kế tiếp: B.
  2026-11-27 (phiên sau A3): production đã chạy 20261221. A4 Tổ cơ điện phân ca + phiếu Tổ không khoá cứng + icon thẻ người
  (migration 20261222) và A4b giữ chỗ theo người giao (20261223) đã code + commit, CHƯA push, A4b chưa test — production chạy
  20261222 → 20261223 TRƯỚC deploy (rule 31 mục A4/A4b, bàn giao mục 19). Kế tiếp: test A4b → B.
  2026-11-27 (sau): A4 + A4b test PASS, production đã chạy 20261222 → 20261223, ĐÃ push `4de2de2`. B (tua chuẩn theo tháng +
  thẻ Chuyên cần / Mâu thuẫn + tie-break xếp hạng KPI) ĐÃ CODE, CHƯA commit — chạy `20261224_kpi_attendance_month_config.sql`
  rồi test tay (rule 27/31 mục B, bàn giao mục 20).
  2026-11-28: B test localhost PASS 1–7, CHƯA commit, production CHƯA chạy 20261224. Lỗi sau test (mở khoá sổ KPI, quyền
  Duyệt của mark_all, đã gửi vẫn sửa được, giữ chỗ chưa khoá ở tấm chọn việc, trùng giờ chưa báo tức thì, gợi ý theo người chấm,
  người thay mobile, Lịch công gọn): bàn giao mục 21.
  2026-11-28 (sau): đã code hết 7 mục (K1 mở khoá sổ KPI, L4 duyệt chỉ approve, L5 đã gửi khoá trừ admin, L1 ẩn phần người khác
  chấm, L3 trùng báo đỏ tức thì, L2 gợi ý theo người chấm, L6, UI1) — test localhost PASS 1–8, ĐÃ commit + push main.
  Production PHẢI chạy 20261224 → `20261225_attendance_review_lock_kpi_unlock.sql` (bàn giao mục 22, rule 27/31 mục cuối).
  2026-11-28 (sau): C6 Bảng công tháng (chốt / khoá cả nhà máy, quyền attendance.close_month, mở lại chỉ admin, Excel 3 sheet) +
  Thi đua năm công nhân (migration 20261226) — test PASS 1–7. C8 bổ sung (migration 20261227: B1 nhật ký thiết bị + máy dùng
  chung + nghi vấn, B2 phân tích thao tác dồn cuối tháng / nhập trễ, B3 độ khó việc KPI, quyền attendance.audit) — test PASS
  B1–B3. ĐÃ commit chung C6 + C8.
  2026-11-28 (sau): U11 KPI code xong 3 đợt — kết quả ở `.claude/plans/ban-giao-u11-kpi-2026-11-28.md` mục cuối; rule 27 mục
  UI, rule 29 mục F.
  2026-11-29: U11 cả 3 đợt test PASS. Production ĐÃ chạy 20261224 → 20261225 → 20261226 → 20261227; C6 + C8 + U11 ĐÃ push main.
  Kế tiếp: D (rà soát Đề nghị mua ↔ Biên bản) — CHỈ khi người dùng gửi file quyết định.
- Kế hoạch khắc phục 8 báo cáo (2026-11-29): `.claude/plans/ke-hoach-khac-phuc-2026-11-29.md`. GĐ1 (quét TP ↔ điểm danh)
  test PASS; GĐ4 (PDF nét trên mobile) + GĐ2 (mark_all = toàn đơn vị, migration 20261228 — chạy TRƯỚC deploy) đã push
  2026-11-30, chờ test production. Bàn giao: `.claude/plans/ban-giao-khac-phuc-2026-11-30.md`.
  2026-11-30 (phiên 2): GĐ2 (trừ mục 5) + GĐ4 test PASS; mục 5 (Văn bản chỉ Lãnh đạo ký + cây bút không đổi người phê duyệt)
  gộp vào GĐ7. GĐ3 (TKSX người thay / tên tạm, xe bắt buộc, người trực xuất hàng bắt buộc) ĐÃ CODE, CHƯA commit — chạy
  `20261229_attendance_submit_require_vehicle.sql` TRƯỚC deploy rồi test tay (bàn giao mục "Cập nhật phiên 2").
  2026-11-30 (phiên 3): GĐ3 test PASS trừ mục 2 (đã sửa: tên tạm nghiêng + gạch dưới). GĐ5 F09 tách nguồn NT/TM + bảng tổng hợp
  mẫu tp.png ĐÃ CODE, CHƯA commit, không migration — test tay (bàn giao "Cập nhật phiên 3", rule 06 mục 4.29).
  2026-11-30 (phiên 4): GĐ3 + GĐ5 test PASS; F09 tổng ca tách theo tổ hợp CSR · bọc · bành · nguồn. GĐ8 Điều xe bỏ ký số → phê
  duyệt inline (Gửi duyệt / Duyệt / Trả về, dấu "Phiếu được duyệt bởi" + chia sẻ PNG) ĐÃ CODE, CHƯA commit — chạy
  `20261230_dispatch_approval.sql` TRƯỚC deploy rồi test tay (bàn giao "Cập nhật phiên 4", rule 19 mục GĐ8).
  2026-11-30 (phiên 5): GĐ8 test PASS 1–8 (20261230 ĐÃ CHẠY localhost). GĐ8b ĐÃ CODE, CHƯA commit: F09 dòng Tổng 1 tổ hợp + bỏ "–",
  ô Duyệt ĐX 1 hàng, khoá cứng chuyến ĐX đã duyệt + "Duyệt sản lượng ngày" (quyền `output.phe_duyet`), PDF sản lượng ngày A4 ngang
  1 trang có dấu duyệt — chạy `20261231_dispatch_output_approval_lock.sql` sau 20261230, TRƯỚC deploy, rồi test tay (bàn giao
  "Cập nhật phiên 5", rule 15 + 19 GĐ8b).
  2026-11-30 (phiên 6): 20261230 → 20261231 ĐÃ CHẠY localhost, test GĐ8b 1–3 PASS; bước 4 "Duyệt SL" lỗi `column e.ma_dx does
  not exist` (ma_dx chỉ tính ở client) — đã sửa: chạy `20261232_output_approve_day_fix.sql` rồi test lại từ bước 4. Thêm GĐ10
  (Kho nguyên liệu: báo cáo kỳ theo bộ lọc + FilterBar 1 dòng, `cung_cap_dl/ngan_nl_bug.md`) vào kế hoạch khắc phục.
  2026-11-30 (phiên 7): 20261232 ĐÃ CHẠY, GĐ8b test PASS (chưa commit). GĐ6 Bảo trì (hết nháy nút, mở khoá khi Trả về, "Gửi ký lại"
  qua route mới `api/maintenance/records/[id]/resend`) ĐÃ CODE, CHƯA commit, không migration — test tay (bàn giao "Cập nhật phiên 7",
  rule 14 mục "GĐ6 khắc phục").
  2026-11-30 (phiên 8): GĐ6 test PASS 9/9. GĐ9 (Bảo trì / Đề nghị mua / Kho mặc định "Của tôi", quyền `maintenance.view_all` /
  `inventory.view_all`, toggle "Của tôi | Tất cả") ĐÃ CODE, CHƯA commit — chạy `20261233_view_all_permissions.sql` TRƯỚC deploy
  rồi test tay (bàn giao "Cập nhật phiên 8"). Kế tiếp: GĐ7 → GĐ10.
  2026-11-30 (phiên 9): GĐ9 test PASS. GĐ7 (Trả về ở 5 trang chi tiết, công chuẩn Lịch công / Bảng công theo tua tháng, Văn bản
  chỉ Lãnh đạo ký + đổi người phê duyệt) ĐÃ CODE, CHƯA commit — chạy `20261234_attendance_tua_for_month.sql` TRƯỚC deploy rồi test
  tay (bàn giao "Cập nhật phiên 9"). Kế tiếp: GĐ10.
  2026-11-30 (phiên 10): GĐ10 Kho nguyên liệu (báo cáo kỳ = đúng danh sách tab đang xem + mọi bộ lọc, Loại NL chọn nhiều, FilterBar 1
  hàng, prop `gridCols`) ĐÃ CODE, CHƯA commit, không migration — test tay (bàn giao "Cập nhật phiên 10", rule storage.md mục 19).
- Đợt 2 (`cung_cap_dl/sua_bug_2.md`, kế hoạch `C:\Users\Software\.claude\plans\c-cung-cap-dl-sua-bug-2-md-l-lively-squid-of-0be0f11b-67a9-44e0-93c5-e84f592ee38d.md`):
  2026-12-02 GĐ1 Chấm công ("Để sau" / "Báo nghỉ", điểm QR điểm danh + cảnh báo thiếu Ca/Tổ, làm rõ "chưa duyệt đủ", chặn quét TP khi
  Ca báo nghỉ) ĐÃ CODE, CHƯA commit — chạy `20261235_attendance_section_off_status.sql` TRƯỚC deploy rồi test tay (rule 31 mục "Đợt 2
  GĐ1"). Kế tiếp: GĐ2 Dự đoán thành phẩm → GĐ3 Đề nghị mua + Biên bản bảo trì.
  2026-12-02: GĐ1 test PASS 1–10. GĐ2 (chuyển ngăn dự kiến, vá quyền màn Dự đoán / quét QR, UI màn Dự đoán) ĐÃ CODE, CHƯA commit —
  chạy `20261236_lot_prediction_bulk_transfer.sql` TRƯỚC deploy, rồi `scripts/check-prediction-capacity.mjs`, test tay (rule 06 mục 4.30).
  2026-12-02: GĐ2 đã chạy migration 20261236, test PASS phần UI (bước 4/5/7/8 người dùng test sau); sửa thêm 4 file predict (phiên hết
  hạn tự làm mới token, tràn ngang 360px, lọc Ngăn đã đóng) — CHƯA commit. GĐ3 (Thống kê ĐNMVT + PDF/Excel, tìm biên bản bảo trì,
  điều chỉnh phiếu đã ký: admin / phiếu Đóng / tăng SL / đổi mã sau nhập kho bằng cặp phiếu điều chỉnh tồn, lập phiếu lùi ngày) ĐÃ CODE,
  CHƯA commit — chạy `20261237_purchase_stats_and_adjust_item.sql` TRƯỚC deploy rồi test tay (rule 28 + 14 mục "Đợt 2 GĐ3").

- 2026-12-05/06: Chấm công tổ dùng chung 2 dây chuyền (chặn trùng giờ / ca giữa TKSXMT–TKSXMN, "Xoá hết việc" chỉ dòng của mình,
  rule 31 mục cuối) + Nguồn chi theo phòng ban Bảo trì ↔ Đề nghị mua (rule 14 + 28 "Nguồn chi", 1 nút lập mọi phiếu theo nguồn,
  PDF "Gia công ngoài · PHK chi trả", tách nguồn ở thống kê chu kỳ thiết bị): test localhost PASS, ĐÃ push main 2026-12-06.
  Migration 20261243 ĐÃ CHẠY. CHƯA chạy `20261244_fix_lpad_so_truncation.sql` (số phiếu ≥ 100 bị cắt "177" → "17", rule 28 mục
  cuối). Đã dọn dữ liệu test (phiếu 138, 139, 176–178, 181, 182, 01-PHK; biên bản DX-061226/001–003, DX-181126/002; 8 phiếu kho
  test; mã TEST_CODE*), sao lưu `../rubber-erp-backups/cleanup-test-2026-12-06-*.json`. Bàn giao:
  `.claude/plans/ban-giao-diem-danh-hanh-chinh-va-nguon-chi-2026-12-05.md` mục "Prompt phiên sau (2026-12-06)".

- Ký số ISO / Văn bản (2026-12-06): GĐ1–GĐ3 (cài đặt vị trí cả bộ, QR bắt buộc, xác nhận vị trí theo tài liệu — migration
  20261245 ĐÃ CHẠY; Văn bản bỏ qua QR; chuẩn màn ký đọc trước–PIN sau, Trả về/Từ chối trong màn ký, mobile 1 hàng) đã push
  `e7b68b5`, desktop PASS, mobile đang test production. Kế tiếp GĐ4 (F11/F12 tách + ký số) → GĐ5 (phiếu hệ thống trong Thực hiện
  hồ sơ ISO): `.claude/plans/ban-giao-ky-so-gd4-gd5-2026-12-06.md` mục "Prompt mở đầu phiên sau".
  2026-12-06 (sau): sửa màn ký mobile (tab mặc định Tài liệu, 3 nút đều, phóng to, bàn phím, Thực hiện ISO không bắt xem mẫu lại,
  Văn bản nhớ vị trí) + GĐ4 (F11/F12 ký số Người lập → Giám đốc, F09/F01/F02 dấu bảo chứng) ĐÃ CODE, CHƯA commit — chạy
  `20261246_product_report_signing.sql` TRƯỚC deploy rồi test tay: `.claude/plans/ban-giao-ky-so-mobile-gd4-2026-12-06.md`.
  2026-12-06 (sau test): 20261246 ĐÃ CHẠY. Sửa 6 lỗi (chỉ người ký bước 1 ký Thực hiện ISO, vị trí ký riêng từng hồ sơ, QR mất /
  tên lệch khung ở màn ký, bỏ thanh zoom, lối vào trang ngày F11/F12, trang xác thực công khai bản cứng) ĐÃ CODE, CHƯA commit — chạy
  `20261247_iso_form_instance_sign_position.sql` TRƯỚC deploy, test theo `.claude/plans/ke-hoach-sua-sau-test-gd4-2026-12-06.md`.
  2026-12-07: 20261247 ĐÃ CHẠY localhost, test 1–6 PASS. Mục 8–9 (link `/xac-thuc-ban-cung/…` 404) = trang chưa deploy, không phải
  lỗi code. Mục 7 đã sửa: trang ngày Thành phẩm xem bản cứng F09 với `product.view`, tab F11/F12 có bản xem trước + lập Báo cáo
  ngày tại tab (rule 06 mục 4.32). GĐ5 "Phiếu hệ thống" trong Thực hiện hồ sơ ISO ĐÃ CODE, CHƯA commit — chạy
  `20261248_iso_generated_records.sql` TRƯỚC deploy, rồi `scripts/backfill-iso-generated-records.mjs` (xem trước → `--apply`),
  test tay (rule 20 mục GĐ5).
  2026-12-07 (sau test GĐ5 1–5): 1–3, 5 PASS; lỗi "Giám đốc ký trước" là nhầm (máy chủ chặn đúng). Đã sửa (chưa commit, không
  migration): phạm vi xem Thực hiện hồ sơ ISO theo phòng ban + lãnh đạo phòng + hồ sơ được chia sẻ, Phòng ban mặc định, ô tick chỉ
  hiện ở chế độ "Tải ZIP" (rule 20 cuối mục GĐ5); Tải PDF / Chia sẻ ảnh theo tab ở trang ngày Thành phẩm (rule 06 mục 4.32).

- Bản cứng + dấu bảo chứng cho Điều xe / Sản lượng ngày / Xuất hàng / Kho vật tư (2026-12-07): ĐÃ CODE, CHƯA commit — chạy
  `20261249_approval_snapshots.sql` TRƯỚC deploy rồi test tay (rule 29 mục K). Hộp Báo cáo ngày F11/F12 gửi ký tại chỗ + người lập
  chỉ nhân viên / BGĐ (rule 06 mục 4.33). Kế hoạch phiên riêng định mức tách Thu mua: `.claude/plans/dinh-muc-thu-mua-2026-12-07.md`.
  2026-12-08: test localhost — 20261249 CHƯA CHẠY nên PDF không có link xác thực (đã thêm link dự phòng tới trang chi tiết + toast
  báo chưa bật bản cứng); thêm "Lập lại bản cứng có khung ký" cho F11/F12 cũ (rule 06 mục 4.33). CHƯA commit.

- Dây chuyền Mủ nước Đợt 1 (2026-12-08): công suất ở Kiểm soát quá trình + Hồ / Xe / Mương + Dự đoán theo dây chuyền + đổi hồ kiện
  đã quét ĐÃ CODE, CHƯA commit — chạy `20261250_process_params_capacity.sql` → `20261251_latex_tanks.sql` TRƯỚC deploy rồi test tay
  (rule 32). Định mức tách nguồn NT/TM/GC + Mẫu 4b = Đợt 5 (cùng file kế hoạch; mẫu T11 `.claude/plans/dinh-muc-thu-mua-mau-t11-2026.md`).
  2026-12-09: Đợt 1b (sửa sau test: DRC "34,5" nhập file, ô DRC gõ dấu chấm, TGTT âm; QLCL nhập KL tươi + DRC QLCL tại hồ ⇒ trả về
  Sản lượng + Điều xe; DRC NM ↔ QLCL lệch > 0,50 chặn lưu; DRC hồ + hệ số 0,8820; số mương thực tế; Parem cấp 1; C% acid formic; LP152
  bí mật quyền `latex.lp152`; Cài đặt "Dây chuyền Mủ nước") test localhost PASS 1–10.
  2026-12-10: Đợt 2A (ngưỡng kiểm hồ + pH đầu/HAS theo phiên bản ngày áp dụng, Cài đặt dạng danh sách dòng xổ, phím ↓/↑, bảng tham khảo
  LP152 CV50/CV60 × NT/TM + hồi quy tuyến tính giữ điểm 0 + GC dùng bảng NT, mất mạng lấy lại KL+DRC từ Sản lượng, tab Độ nhớt CV vào vs
  KQKN ra) test localhost PASS (2026-12-11).
  2026-12-11: Sửa 4 góp ý 2A (pH 1–14, pH sau ≤ pH đầu, tự điền gợi ý LP152 vào ô & cho sửa, biểu đồ LP152/PR005 đủ bước 0,5 + phương
  trình hồi quy) + Đợt 2B (NH3 cấp xe trên Điều xe Mủ nước + C% quy 10% → Hồ gợi ý & chặn vượt → báo cáo Excel lượng trả lại; Hóa chất
  tổ đánh đông kho KDD + tự lập/huỷ phiếu xuất X-HO + chặn huỷ tay X-HO ở Kho + tab Hóa chất) ĐÃ CODE, CHƯA commit — chạy
  `20261256_latex_tank_chemicals.sql` → `20261257_latex_2b_fixes_and_msds.sql` → `20261258_latex_2b_pr0015_lots.sql` → `20261260_latex_2b_chung_nhan_and_slots.sql` test localhost PASS.
  2026-12-11 (2C + HAS): Đợt 2C (định mức HAS theo mùa `has_kg_per_tan = 1,5 kg/tấn` cho CV50/CV60 ở Ngưỡng kiểm hồ + tự điền form hồ; Phiếu F04 `NMCB-QT01-F04` A4 ngang theo mẫu `F04.png` + Cân đối thành phẩm + Duyệt 2 lần quyền `storage.latex_f04_approve` + Bản cứng `approval_snapshots` & đẩy ISO `iso_generated_records` + trang `/dashboard/storage/f04/[ngay]` + chuông thông báo) ĐÃ CODE, CHƯA commit — chạy `20261261_latex_f04.sql` TRƯỚC deploy, rồi test tay (rule 32 mục "Đợt 2C").
  2026-12-12: sửa sau test 2C (NH3 cấp xe / ghi ngược Sản lượng tách dây chuyền / chặn trùng chuyến / form hồ "Lưu & đóng hồ" /
  phân rã dự đoán / ảnh phiếu điều xe song ngữ) — migration 20261265 → 20261267 ĐÃ CHẠY, dữ liệu 10/12 đã sửa, ĐÃ push main.
  Việc còn treo + Đợt 5 (định mức tách nguồn NT/TM/GC + Mẫu 4b): `.claude/plans/ban-giao-mu-nuoc-sau-2c-2026-12-12.md`.

- 2026-12-12 (phiên sau 2C): test 3–5 ĐẠT, dữ liệu test 10/12 đã xoá. ĐÃ CODE, CHƯA commit: F09 tách 2 phiếu Mủ tạp / Mủ nước
  (rule 06 mục 4.34, migration `20261268`), việc giờ cố định "Hành chính" ở Tổ cơ điện — Bảo dưỡng máy móc định kỳ 07:30–17:00
  (rule 31 mục cuối, migration `20261269`), nút Trợ lý AI tròn kéo được + avatar giới tính ngược (rule 34 mục 5), ảnh phiếu điều
  xe dòng dây chuyền song ngữ. Chạy 20261268 → 20261269 TRƯỚC deploy, test tay theo
  `.claude/plans/ban-giao-f09-hanh-chinh-ai-va-dot5a-2026-12-12.md`. Kế tiếp: Đợt 5A định mức tách nguồn (cùng file, đã chốt).

- 2026-12-13 (sửa sau test F09 / Hành chính / nút AI, test 1–5 ĐẠT): 2 tab Mủ tạp | Mủ nước ở Thành phẩm + Phiếu điểm danh, màn quét
  Mủ nước chữ "Hồ", ô Ghi chú nhớ 5 mục, nhãn "Mã nguồn gốc" ở PDF / Excel AI, nút AI Sparkles kéo tự do + thu gọn, ca trưởng chọn từ
  nhân sự (chuyển sang Cài đặt → Nhân sự), hồ Mủ nước trần 105% QK, Bảo dưỡng định kỳ không còn chip ca + giờ sửa được — ĐÃ CODE, CHƯA
  commit; chạy `20261270_fixes_after_test_f09.sql` (sau 20261268 → 20261269) TRƯỚC deploy rồi test tay (rule 06 mục 4.35, 31 / 32 / 34
  mục cuối). Đợt 5A bước 1–3 (migration `20261271_tech_norms_group_split.sql`, cột Mã nguồn gốc / Dây chuyền ở dòng xuất kho, khung
  Nháp tách nguồn) ĐÃ CODE, CHƯA commit; bước 4–8 + test: `.claude/plans/ban-giao-dot5a-buoc4-8-2026-12-13.md`.

- 2026-12-13 (sau test T1–T10): ĐÃ CODE, CHƯA commit — TSC → DRC (hệ số NT/TM/GC × xe/hồ theo mùa), form hồ sắp lại + pH đđ tự điền
  Parem & bắt buộc, NH3 cấp xe 30 lít trừ dư theo xe + nút "Đã trả", Dự đoán hồ khoá CSR + hậu tố, chặn ngày SX trước ngày đánh đông,
  F09 theo tab — chạy `20261272_latex_tsc_nh3_carry.sql` (sau 20261271) TRƯỚC deploy, test tay (rule 32 mục cuối). Kế tiếp (sau khi test
  PASS): Đợt 5A bước 4–8 `.claude/plans/ban-giao-dot5a-buoc4-8-2026-12-13.md`.

- 2026-12-14: đã push `b48616f` (sửa sau test F09 / Hành chính / T1–T10 + Đợt 5A bước 1–3, migration 20261268 → 20261272 đã chạy).
  ĐÃ CODE, CHƯA commit (không migration): PDF phiếu hồ + F04 in TSC (g) (rule 32); Đợt 5A bước 4–8 — đối soát tách NT / TM / GC / Chung,
  sửa Mã nguồn gốc dòng xuất ở Đối soát, 8A mục 4 / 6 tách phạm vi, phiếu xuất A5 in nguồn gốc, script kiểm Σ (rule 30 mục "Bước 4–8").
  Test tay: `.claude/plans/ban-giao-dot5a-xong-2026-12-14.md`.
- 2026-12-14 (sau test): PDF TSC PASS; Định mức KTKT người dùng test sau. CHƯA CODE: định dạng TSC / DRC / pH luôn xx,xx, Thông số hồ 1
  hàng, bảng Xe không cuộn ngang, TSC > 10 chặn tại ô, Meta = 0,1 kg/tấn QK hồ, QK hồ = thể tích × DRC (bỏ nhân hệ số lần 2), BUG đồng bộ
  Hồ ↔ Sản lượng (chốt: Sản lượng là gốc; migration 20261273) — `.claude/plans/ban-giao-latex-dong-bo-san-luong-2026-12-14.md`.

- 2026-12-14 (sau test 4 bước): ĐÃ CODE, CHƯA commit — định dạng xx,xx hoàn tất, gọn form hồ (1 hàng thông số, bảng Xe không cuộn,
  TSC > 10 chặn tại ô), QK hồ = lít × DRC, Meta tự điền, Sản lượng là gốc 2 chiều (rule 32 mục cuối) — chạy
  `20261273_latex_production_source.sql` (sau 20261272) TRƯỚC deploy, rồi tải lại file Sản lượng ngày 16, test tay theo
  `.claude/plans/ban-giao-latex-dong-bo-san-luong-2026-12-14.md` mục "Test tay đợt 2026-12-14".

- 2026-12-14 (sau test 20261273): sửa NH3 hồ thứ 2 / sửa hồ đã lưu (RPC bể NH3 theo xe/ngày), DRC QLCL khoá sau khi nhập file trùng
  số hồ, dòng hồ cũ về 0 khi có Sản lượng gốc — chạy `20261274_latex_fixes_after_test.sql` rồi test lại (rule 32 mục cuối). CHƯA commit.
- 2026-12-14 (cuối ngày): 20261271 → 20261274 ĐÃ CHẠY, test PASS (Mủ nước đồng bộ Sản lượng, định dạng, Meta / QK hồ, PDF TSC, Định
  mức 5A bước 3,4,5,7,8 — bước 6 N/A); sửa chớp form Sửa hồ lúc đang tải. ĐÃ commit chung (CHƯA push) — production chạy 20261268 →
  20261274 TRƯỚC deploy.
- 2026-12-14 (cải tiến sau test): chặn trùng mã hồ / mương còn bận ngay khi nhập, Enter sang ô kế tiếp, điền TSC dữ liệu cũ (ĐÃ
  `--apply`) — ĐÃ push main; production chạy `20261275_latex_trough_busy.sql` rồi test tay:
  `.claude/plans/ban-giao-latex-cai-tien-2026-12-14.md`.

- 2026-12-15: Hợp nhất quy tắc xem ISO + Văn bản (`src/lib/doc-access/rules.ts`; Ban TGĐ xem toàn NM, GĐ nhà máy = lãnh đạo
  phòng; iso.view_library không mở hồ sơ; cả phòng thấy hồ sơ của phòng) + tab "Được phân phối cho tôi" (ISO + Văn bản) — ĐÃ CODE,
  CHƯA commit; chạy `20261277_doc_access_unified.sql` TRƯỚC deploy rồi test tay (rule 16 mục cuối). 20261277 ĐÃ CHẠY, test PASS.
  Sau đó (cùng ngày): route tải file ISO / Văn bản khớp quy tắc, Ban TGĐ ở tìm kiếm VB, font rút gọn cho ký số (file ký giảm ~80%),
  modal ký ISO tải song song — ĐÃ CODE, CHƯA commit, không migration (rule 16 mục "Sửa sau test 20261277").

- 2026-12-15 (sau): Dấu "HẾT HIỆU LỰC" mới (khung đỏ 38×13 mm chéo, mờ 45 % Multiply, giữa mọi trang; header chỉ thay giá trị trong ô;
  chân trang bỏ chữ trạng thái — rule 17 mục cuối) + thẻ "Tệp tài liệu" dùng chung 4 màn (rule 29 mục L) — ĐÃ CODE, CHƯA commit,
  không migration, test tay theo rule 17 / 29.

- 2026-12-15 (sau test): dấu hết hiệu lực lặp dọc đường chéo (cách 2 cm, căn giữa), chữ ký mặc định màn ký ISO phủ khung,
  văn bản chỉ Lãnh đạo ký không bắt người soạn thảo đặt khung Ký bước — ĐÃ CODE, CHƯA commit, không migration.

## Nhật ký các phiên cũ

Toàn bộ nhật ký từng phiên (2026-05 → 2026-10-27) đã chuyển nguyên văn sang
`.claude/history/claude-md-session-log-2026.md` — KHÔNG tự nạp, chỉ tra khi cần biết lý do một quyết định.

## Prompt mở đầu phiên sau

Ưu tiên: Mủ nước cải tiến sau test — "Prompt mở đầu phiên sau" trong `.claude/plans/ban-giao-latex-cai-tien-2026-12-14.md`.
Định mức Đợt 5A tiếp theo (Pha 2B Mẫu 4b): "Prompt mở đầu phiên sau" trong
`.claude/plans/ban-giao-dot5a-xong-2026-12-14.md`.
Dùng "Prompt phiên sau" trong `.claude/plans/ban-giao-khac-phuc-2026-11-30.md` (kế hoạch khắc phục: test GĐ7 + GĐ10 → commit). Rà soát D:
"Prompt phiên sau (D)" trong `.claude/plans/ban-giao-u11-kpi-2026-11-28.md` (chỉ khi đã có file quyết định rà soát).
