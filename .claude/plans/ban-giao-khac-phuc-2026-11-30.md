# Bàn giao kế hoạch khắc phục 8 báo cáo — sau GĐ1 + GĐ4 + GĐ2 (2026-11-30)

Kế hoạch gốc (đã duyệt): `C:\Users\Software\.claude\plans\l-n-k-ho-ch-kh-c-twinkly-tower-of-7ffb5a93-b9ec-4b12-8191-0c0f56ccf9b5.md`
(bản sao trong repo: `.claude/plans/ke-hoach-khac-phuc-2026-11-29.md`).

## Đã xong
- GĐ1 (Quét TP ↔ Điểm danh, #1 #2 #3) — test localhost PASS 2026-11-30. Rule 31 mục "Quét TP ↔ Điểm danh".
- GĐ4 (PDF mờ trên mobile, mọi module) — đã code, CHỜ test trên điện thoại thật (production). Rule 05 mục cuối.
- GĐ2 (mark_all = toàn đơn vị, #5) — đã code, CHỜ chạy migration `20261228_attendance_mark_all_unit_scope.sql` + test.
  Rule 31 mục cuối.

## Còn lại (theo thứ tự đã chốt)
GĐ3 (TKSX người thay nghiêng / tên tạm nghiêng + gạch; xe bắt buộc cho việc có loai_xe) → GĐ5 (F09 tách nguồn NT/TM mỗi ca +
bảng tổng hợp mẫu `cung_cap_dl/tp.png`, cột GC/TL chỉ khi có) → GĐ8 (Điều xe: bỏ ký số, luồng phê duyệt + dấu "Phiếu được duyệt
bởi" + chia sẻ PNG; HỎI người dùng: có bước "Gửi duyệt" hay duyệt thẳng) → GĐ6 (Bảo trì: hết nháy nút + mở khoá khi Trả về +
"Gửi ký lại" huỷ luồng cũ ký từ bước 1) → GĐ9 (Bảo trì / Đề nghị mua / Kho chỉ hiện dòng của mình, quyền view_all) → GĐ7 (nút
Trả về ở 5 trang chi tiết, công chuẩn Lịch công theo tua tháng, Văn bản chỉ Lãnh đạo ký ⇒ Lãnh đạo đặt QR).

## Prompt phiên sau
Đọc `.claude/plans/ban-giao-khac-phuc-2026-11-30.md`, kế hoạch gốc `.claude/plans/ke-hoach-khac-phuc-2026-11-29.md`, rule 31
(mục cuối), rule 05 (mục cuối), rule 29. Hỏi kết quả test GĐ4 (mobile) + GĐ2 trước; sửa nếu lỗi. Sau đó làm GĐ3 theo kế hoạch
(đọc `src/lib/attendance/{f01-sheet,f01-model,section-people,shift,diagram}.ts`, `attendance/shift/_components/job-sheet.tsx`;
server chặn gửi thiếu xe trong `attendance_submit_section` — chép bản mới nhất 20261225). Mỗi GĐ: `npx tsc --noEmit` + eslint,
bàn giao test tay, cập nhật rule.
