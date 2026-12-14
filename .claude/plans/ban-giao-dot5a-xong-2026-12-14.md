# Bàn giao 2026-12-14 — TSC trên PDF hồ/F04 + Đợt 5A bước 4–8 (đối soát tách nguồn)

## Đã push
`b48616f` — sửa sau test F09 / Hành chính / T1–T10, TSC→DRC, NH3 dư theo xe, Đợt 5A bước 1–3 (migration 20261268 → 20261272).

## Đã code (CHƯA commit, tsc + eslint sạch, KHÔNG migration mới)
- PDF phiếu hồ (`src/lib/latex-tank-pdf.ts`) + F04 (`src/lib/latex-f04-pdf.ts`, `f04-model.ts`, `storage/latex-actions.ts`): cột TSC (g).
- Đợt 5A bước 4–8 — chi tiết rule 30 mục "Bước 4–8":
  `src/lib/norms/compute.ts` (`computeReconciliationScopes`), `reconcile-loader.ts` (nhóm nguồn mọi dòng, tag, `recomputeWithTag`,
  `saveExportTag`), `client.ts` (`allocation_mode`), `norms-reconcile.tsx` (tab phạm vi + sửa Mã nguồn gốc), `report-types.ts` /
  `report-loader.ts` / `report-templates.ts` / `report-pdf.ts` (8A 4.x / 6.x), `norms/report/[id]/page.tsx` (hash báo cáo cũ),
  `inventory-document-pdf.ts` + trang chi tiết phiếu kho, script `scripts/check-norms-group-split.mjs` (+ `_norms-service-hook.mjs`,
  `_service-supabase.mjs`).
- Kiểm bằng code thật 2026-12-14: T10 / T11 / T12 Σ 4 phạm vi = toàn NM. T10 toàn NM: TP 1.485,19 t, Dầu CS 135 / 148,519
  (NT 133,626 · TM 1,374), Bọc 2.100 / 2.227,785, Xe nâng 558 / 668,336 (Chung), Isuzu 1.030 / 1.100,176.

## Test tay
1. Mở phiếu hồ (Kho NL → Mủ nước → chi tiết hồ có TSC) ⇒ PDF có cột "TSC (g)" và "DRC hồ (%)" kèm "(TSC … g)"; hồ cũ ô trống.
2. F04 ngày có hồ nhập TSC (chưa duyệt) ⇒ bảng Xe mủ có cột "TSC (g)", không tràn trang ngang; dòng Tổng tươi gộp 3 ô.
3. Định mức → Đối soát T11/2026 → "Tính đối soát": tab "Toàn nhà máy" giống hệt trước; tab NT / TM / GC / Chung; Xe nâng, Điện, Nước,
   PAC… chỉ ở Chung; Dầu CS, Sút ở NT + TM với ghi chú "Phân bổ theo định mức"; không có dải đỏ "Tổng các phạm vi lệch".
4. Xổ 1 chỉ tiêu kho (vd Bọc 0,04) ⇒ cột "Mã nguồn gốc · Dây chuyền"; bấm bút, chọn TM, lý do ⇒ dòng mang "(đã sửa)", tab TM tăng
   thực tế, tab Toàn NM không đổi; ngày đã nằm trong báo cáo đã ký ⇒ báo lỗi khoá ngày.
5. Báo cáo → Lập bộ báo cáo kỳ T11 (Nháp) ⇒ PDF 8A mục 4 có "4.1 Chế biến (NT) — thành phẩm … tấn", "4.2 Thu mua (TM)…", mục 6 có
   "6.x Chỉ tiêu chung — toàn nhà máy" (Dầu xe nâng).
6. Mở 1 báo cáo 8A ĐÃ KÝ cũ ⇒ KHÔNG hiện "Đã ký — dữ liệu đã đổi" (nếu số liệu nguồn thật sự không đổi); PDF in kiểu cũ.
7. Kho vật tư → phiếu xuất có dòng ghi Mã nguồn gốc ⇒ PDF A5 có cột "Nguồn gốc · DC".
8. `node --env-file=.env.local scripts/check-norms-group-split.mjs --month=2026-11` ⇒ "✓ Σ 4 phạm vi = toàn nhà máy".

## Còn lại
- `theo_ho_mu_nuoc` (Formic, NH3, HAS, LP152, Meta) đang tính như theo phiếu xuất — sổ hồ + tồn Tổ đánh đông + Mẫu 4b = Pha 2B
  (`src/lib/norms/latex-batches.ts`, thiết kế `cung_cap_dl/plan-dinh-muc-mu-nuoc-va-tach-nguon-2026-12-08.md` Phần III 6.4, IV 8).
- `split_by_csr` (LP152 CV50 / CV60 tách dòng) chưa dùng trong compute.
- Khung Nháp `DM2026-TACH-NGUON` chưa áp dụng — áp dụng ở Cấu hình định mức khi sẵn sàng (script `--draft` chỉ dùng khi kỳ không có khung).

## Prompt mở đầu phiên sau
```
Đọc CLAUDE.md, .claude/rules/30-norms-module.md (mục "Đợt 5A" + "Bước 4–8"), .claude/plans/ban-giao-dot5a-xong-2026-12-14.md.
Báo kết quả test 1–8 nếu tôi gửi; PASS thì commit + push. Sau đó lập kế hoạch Pha 2B (sổ hồ hóa chất theo_ho_mu_nuoc, LP152 tách
CV50/CV60, Mẫu 4b) theo cung_cap_dl/plan-dinh-muc-mu-nuoc-va-tach-nguon-2026-12-08.md.
```
