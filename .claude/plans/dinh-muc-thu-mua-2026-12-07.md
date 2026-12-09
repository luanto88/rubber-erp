## D. Kế hoạch phiên riêng — Định mức tách Thu mua (TM)

### Hiện trạng (đã khảo sát)
- Lọc Ký hiệu KT chỉ áp `production_records` (`reconcile-loader.ts:218-225`); TP, Thay bọc, km, xuất kho, kiểm kê, đồng hồ không lọc.
- Cho phép đã tính theo nguồn (`compute.ts:241,264,285`; ma trận đã có dòng TM `20261121:436-444`) nhưng cộng chung 1 dòng/chỉ tiêu (`accFor` `:216-224`); thực tế xuất kho cộng theo mã vật tư, không có nguồn (`ExportMovement` `:35-44`); `build8a` không tách nguồn (`report-templates.ts:43-92`).

### Thiết kế đề xuất
1. **Gắn nguồn cho dòng xuất kho**: bảng `tech_norm_export_tags` (`movement_id` UNIQUE, `legacy_id`, `nguon` cong_ty|thu_mua|gia_cong, `loai_csr`, `ghi_chu` — vd "Bọc trơn 0,04 cho CSR10 TM", "30 lít DO cho DOXNL thu mua"), mirror `tech_norm_export_exclusions` (khoá theo `tech_norm_entry_locked`, quyền `norms.report`). Chưa gắn = cong_ty. Gợi ý tự động khi `line_notes`/`notes` chứa "TM"/"thu mua" (chỉ gợi ý, người dùng xác nhận). Ô gắn ở dòng xổ phiếu xuất trong tab Đối soát (cạnh "Tính ĐM"). Cân nhắc thêm ô "Dùng cho: Chế biến / Thu mua + CSR" ngay ở form Xuất kho để gắn từ nguồn.
2. **Tính theo phạm vi**: `computeReconciliation(input, { scope })` lọc tp / nl / thayBoc / exports theo nguồn trước khi cộng; loader gọi 2 lần: NT (cong_ty + gia_cong) và TM. Đồng hồ, km, kiểm kê tồn xưởng: mặc định chỉ thuộc NT (cần chốt).
3. **Bộ định mức TM riêng**: dòng TM trong khung đã có; rà lại số TM (đang chép từ NT) — UI ma trận cho lọc xem riêng dòng TM.
4. **Snapshot + 8A**: thêm `linesTm`, `outsideTm`, `exportTags` CHỈ khi có (giữ hash snapshot cũ); `build8a` thêm "4-TM / 6-TM" thành bảng riêng sau bảng NT; mỗi dòng TM in cột "Ghi chú" = các ghi chú gắn của xuất kho (gom theo chỉ tiêu). Mục 1 (NL theo Đội) giữ nguyên.
5. **Bộ lọc báo cáo**: Ký hiệu KT chỉ còn tác dụng tấn NL; thêm tuỳ chọn "Tách bảng Thu mua" (mặc định bật khi kỳ có TP/NL TM).

### Câu hỏi cần chốt đầu phiên đó
- Đồng hồ điện/nước, xe nâng, km Isuzu có phân bổ cho TM không hay chỉ NT?
- DOXUNL (dầu xe xúc cào xé NL) tính theo tấn NL TM hay toàn bộ?
- Số định mức TM khác NT ở những chỉ tiêu nào?
- Thay bọc lô TM tính vào bảng TM?

### File chính
`src/lib/norms/{compute.ts, reconcile-loader.ts, report-loader.ts, report-types.ts, report-templates.ts, report-pdf.ts}`, `norms/_components/{norms-reconcile.tsx, norms-report-batch-form.tsx}`, migration mới `20261250_tech_norm_export_tags.sql`.


> 2026-12-08: kế hoạch đã chốt chuyển sang `C:/Users/Software/.claude/plans/k-ho-ch-claude-plans-dinh-muc-floofy-jellyfish-of-14897fd4-c212-40f0-bdba-67385e9e6c75.md` (làm dây chuyền Mủ nước trước, định mức tách nguồn = Đợt 5); mẫu T11: `.claude/plans/dinh-muc-thu-mua-mau-t11-2026.md`.
