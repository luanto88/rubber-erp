# Bàn giao U11 — giao diện KPI theo rule 29 (2026-11-28)

## Trạng thái khi bàn giao
- Chấm công C6 (Bảng công tháng + Thi đua năm, migration 20261226) và C8 (nhật ký thiết bị, phân tích thao tác, độ khó việc
  KPI, migration 20261227) đã test PASS localhost và ĐÃ COMMIT chung, CHƯA push.
- Production phải chạy theo thứ tự 20261224 → 20261225 → 20261226 → 20261227 TRƯỚC khi deploy (mỗi file chạy tay trong
  Supabase SQL Editor; 20261227 idempotent).
- Thứ tự việc người dùng chốt: **C = U11 (KPI)** → D = rà soát Đề nghị mua ↔ Biên bản (CHỈ làm khi người dùng gửi file quyết
  định `../rubber-erp-backups/rasoat-de-nghi-bien-ban-2026-11-18.xlsx` đã điền; chạy `scripts/apply-audit-decisions.mjs` KHÔNG
  `--apply` trước, người dùng duyệt kế hoạch rồi mới `--apply` — rule 28 mục cuối).

## Hiện trạng module KPI (đo 2026-11-28)
| Trang | Dòng | Ghi chú |
|---|---|---|
| `kpi/page.tsx` (trang chủ "Cần bạn LÀM / DUYỆT") | 215 | Có `PageHeaderBanner`, các route con KHÔNG có |
| `kpi/tasks/page.tsx` | 514 | Badge trạng thái span tay; 4 view (Hôm nay / Của tôi / Tất cả / Lịch sử) + lịch tháng |
| `kpi/tasks/[id]/page.tsx` | 1404 | Chi tiết việc, timeline log, nhiều nút theo vai trò |
| `kpi/templates/page.tsx` | 575 | Việc định kỳ + sub-tab Người thay thế tạm thời |
| `kpi/5s/page.tsx` + `5s/location/[id]/page.tsx` | 467 + 1054 | Đánh giá 5S, trang vị trí (QR) |
| `kpi/evaluate/page.tsx` | 489 | Chấm điểm chuyên môn theo ngày |
| `kpi/appeals/page.tsx` | 618 | Khiếu nại 3 loại |
| `kpi/scores/page.tsx` | 1245 | Điểm của bạn / Toàn nhà máy / Chi tiết cách tính / Xếp hạng; nút Tính điểm / Khoá / Mở khoá |
| `_components/kpi-shell.tsx` | — | Tab tự viết (dòng ~47–71), chưa dùng `SegmentedTabs` |

Lộ trình chung: `.claude/plans/ke-hoach-dong-bo-ui-toan-app.md` dòng U11.

## Phạm vi U11 (CHỈ đổi trình bày)
1. `kpi-shell.tsx`: bọc `moduleThemeClass("violet")` / `ModuleThemeScope`; tab → `SegmentedTabs` có `href` (giữ badge số
   theo `ModuleTaskItem.role/tab` của chuông); nhận prop `banner` để mỗi route con có `PageHeaderBanner theme="violet"`
   (nút chính trên banner nền trắng chữ violet-700, giữ nguyên điều kiện quyền của từng nút).
2. Trạng thái: thêm domain `kpi_task` (moi_giao, dang_thuc_hien, cho_nghiem_thu, hoan_thanh, tra_ve, huy) và nếu cần
   `kpi_appeal` (cho_xu_ly, cho_duyet_sua, da_giai_quyet, tu_choi), `kpi_score` (nhap, da_khoa) vào
   `doc-ui/status-registry.ts`; thay span tay bằng `StatusBadge`. Nhãn độ khó giữ `KpiDoKhoBadge`.
3. Danh sách: bảng → `enterprise-table dense` trong `ResponsiveTableWrapper` (`min-w-[…]` hợp lý, KHÔNG ghim cột thao tác);
   thao tác → `IconActionGroup` + `RowAction` (view `Eye` mở trang chi tiết; edit `Pencil`; delete `Trash2`); bộ lọc →
   `FilterBar layout="grid"`; KPI → `StatGrid`/`StatCard`; tải/rỗng/lỗi → `ListState`.
4. `scores/page.tsx`: 4 khu → `SegmentedTabs`; bảng "Toàn nhà máy" / xếp hạng / chi tiết A-B-C-D → `enterprise-table dense`,
   số căn phải; StatGrid cho "Điểm của bạn".
5. Ô tìm có Quét QR ở trang 5S (QR vị trí `/dashboard/kpi/5s/location/{id}` ⇒ mở trang vị trí) — chỉ khi đơn giản; không
   bắt buộc.
6. KHÔNG đụng: quyền, query, RPC, công thức điểm (rule 27, kể cả độ khó C8 B3), nội dung modal giao việc / chấm điểm.
   Trang chi tiết việc chưa cần 70/30 (không có PDF) — chỉ đồng bộ header (`DetailPageHeader`) + badge.

## Cách làm
- Đọc lại đúng file trước khi sửa; lên PLAN liệt kê từng trang + thay đổi để người dùng duyệt trước khi code.
- Chia 2–3 đợt (vd: U11a shell + tasks + templates; U11b 5S + evaluate + appeals; U11c scores), mỗi đợt `npx tsc --noEmit` +
  `npx eslint <file>`, hướng dẫn test tay (desktop + mobile 360/390/430 px), dừng cho người dùng test.
- Không `npm run build`. Lỗi Turbopack ở dev ⇒ tắt dev, xoá `.next/dev/cache/turbopack`, chạy lại.
- Hỏi trước khi commit / push. Cuối mỗi đợt cập nhật rule 29 mục F (dòng KPI) + rule 27 nếu có thay đổi đáng ghi.

## Prompt phiên sau (copy nguyên văn)
```
Đọc CLAUDE.md, rule 05, rule 29, rule 27 và .claude/plans/ban-giao-u11-kpi-2026-11-28.md.
Trạng thái: Chấm công C6 + C8 đã commit chung (chưa push), test PASS. Production cần chạy migration
20261224 → 20261225 → 20261226 → 20261227 trước deploy — nhắc tôi khi tôi hỏi push/deploy.
Việc lần này: C = U11 giao diện KPI (kpi/**) theo phạm vi trong file bàn giao — banner violet mọi route con,
ModuleThemeScope, SegmentedTabs ở kpi-shell, StatusBadge domain kpi_task (+ kpi_appeal / kpi_score nếu cần),
bảng → enterprise-table dense, FilterBar grid, StatGrid, ListState, RowAction.
CHỈ đổi trình bày: giữ nguyên quyền, query, RPC, công thức điểm (kể cả độ khó Dễ/Vừa/Khó).
Đọc đúng từng file trước, lên plan liệt kê từng trang + thay đổi để tôi duyệt, chia 2–3 đợt, mỗi đợt tsc + eslint,
hướng dẫn test tay (cả mobile 360/390/430 px), dừng cho tôi test. Hỏi tôi trước khi commit/push.
Việc treo KHÔNG làm khi tôi chưa nhắc: D rà soát Đề nghị mua ↔ Biên bản (chờ tôi gửi file quyết định;
chạy scripts/apply-audit-decisions.mjs KHÔNG --apply trước, tôi duyệt rồi mới --apply).
Chỉ dùng npx tsc --noEmit + npx eslint, không npm run build.
```

## Kết quả (2026-11-28, cùng ngày)
- Mockup duyệt: `cung_cap_dl/kpi_ui_mockup.html` (người dùng yêu cầu màu dịu + thanh tiến độ gradient + hoa văn banner).
- U11a (vỏ, trang chủ, Công việc, chi tiết việc 3:2, Việc định kỳ gọn) + U11b (5S + Quét QR, vị trí 5S 3:2, Chấm điểm thanh dính đáy, Khiếu nại bảng + tab lọc): test PASS.
- U11c (Bảng điểm: tab chuẩn, hero, bảng toàn nhà máy số căn phải + ô Tổng tô màu, chi tiết A-B-C-D + xếp hạng thành enterprise-table): test PASS (2026-11-29).
- 2026-11-29: production đã chạy 20261224 → 20261227; C6 + C8 + U11 ĐÃ push main. Kế tiếp: D (chỉ khi người dùng gửi file quyết định).

## Prompt phiên sau (D)
```
Đọc CLAUDE.md, rule 14, rule 28 (mục "Huỷ / Đóng phiếu dùng chung + rà soát dữ liệu").
Việc: D rà soát Đề nghị mua ↔ Biên bản. Tôi đã điền cột "Quyết định" trong
../rubber-erp-backups/rasoat-de-nghi-bien-ban-2026-11-18.xlsx.
Chạy scripts/apply-audit-decisions.mjs <file> --actor=<uuid admin> KHÔNG --apply, in kế hoạch cho tôi duyệt;
chỉ --apply khi tôi đồng ý. Sau khi chạy, chạy lại scripts/audit-purchase-maintenance.mjs để đối chiếu.
```
