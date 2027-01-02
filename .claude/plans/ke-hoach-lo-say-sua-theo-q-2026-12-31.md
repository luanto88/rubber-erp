# Kế hoạch sửa lò sấy theo Q.pdf (2026-12-31)

Trạng thái: **ĐÃ CODE trên `feature/lo-say-mu-nuoc` (2027-01-01), chưa commit.** Chờ chạy `20261294_dryer_handover.sql` rồi test localhost (mục 9). Phê duyệt mẫu: xong. Bản mẫu: `ui-prototypes/dryer-end-shift/index.html`.

## 1. Lò sấy đang ở đâu

| Nơi | Có gì |
|---|---|
| `main` / production | Lò Mủ tạp đầy đủ: F05, F13, mẫu nóng, xích, màn xem |
| Nhánh `feature/lo-say-mu-nuoc`, đã push, CHƯA vào `main` | 13 commit (đến `e903122`): lò Mủ nước 18 thùng, cán mương, F06, F13 Mủ nước, F07 cân ép 2 lò, màn quét tách dây chuyền, giờ lò bắt đầu chạy |
| Chỉ ở máy | Không có file lò sấy nào. 1 commit chưa push `105ddae` (chọn năm lô, `main` đã có bản tương đương); các file sửa dở thuộc Xuất hàng, ISO, EUDR, trang chủ |

`main` có 5 commit nhánh chưa có ⇒ gộp `main` vào nhánh trước khi đưa lên. 4 bộ kiểm engine lò PASS (2026-12-31).

## 2. Đối chiếu Q.pdf với code và số liệu thật

| # | Báo cáo | Kết luận | Nguyên nhân |
|---|---|---|---|
| 1 | Số bành/thùng bước 0,5 | Đúng, chưa có | `setBoxCap` chỉ nhận số nguyên 1–18 |
| 2 | Số hộc 28 hay 30 | Đang tính **28** | `soHoc: 28`; 30 là số THÙNG trong lò. Chưa có màn Cài đặt để sửa |
| 3 | Cho ra lò nhanh | Đúng, chưa có | `adjustTime` chỉ bù ±5 phút, tối đa nửa lượt |
| 4 | Không sửa được số sau giao ca | Đúng | Chốt ca là khoá thùng (`lockTo`) và chụp luôn F05 / F13 |
| 5 | Màn Kết thúc ca trùng, rối | Đúng | Mục "Sau khi kết thúc ca" và mục 4 cùng hỏi "lò chạy hay dừng" |
| 6 | Không có việc chia bành thùng cuối | Đúng, thiết kế cũ sai thực tế | Mốc chốt = số bành của THÙNG, trong khi trực ca biết số bành của KIỆN |

### Số liệu thật (Mủ tạp, đọc 2026-12-31)
- 30/12 Ca A: thùng #71 ra 04:52:22, chốt ca 04:52:35 — **13 giây**, chưa ép bành.
- 05:04:58 admin sửa 2391C Ca A từ **13 thành 30** bành (Q.pdf nêu ví dụ 13 → 18). Ca B chỉ còn nhận 6 bành.
- Hậu quả: F05 Ca A vẫn 2391C = 13, cả ca 1.018 bành; Thành phẩm 1.035. **Lệch 17.** F05 Ca B: #01 có 6/14, #02 có 5/14 ⇒ **17 bành trống giả**.
- Vậy: admin sửa ở Thành phẩm thì sản lượng đúng, nhưng phiếu lò của CẢ 2 ca sai và không có cách sửa.
- 30/12 Ca B: lò dừng 17:01–17:14 ("Dao ca") và 17:14–17:26 ("Thiếu kiện") trước khi chốt 17:31.
- Thùng cuối: 30/12 Ca B trống 4/15; 31/12 Ca B trống 10/15.

## 3. Giải pháp đề xuất

### A, B. Giao ca (bản gọn, chốt 2027-01-01)
Chạm thùng ⇒ **Giao ca** ⇒ banner: ca sau + Chạy tiếp | Dừng chờ | Tắt lò | Ra hết lò ⇒ nhập **kiện cuối + số bành** ⇒ Xong.

| Trường hợp | Code xử lý |
|---|---|
| Đúng kiện, đúng số | Ghi luôn |
| Đúng kiện, số khác | Ít hơn: bớt ở #71, hết thì lùi dần. Nhiều hơn: #71 tới 18, rải ngược. Không hỏi |
| Tăng kiện, đã quét (2391D, 5 bành) | 2391C tự thành 36, 2391D = 5, phần chênh rải ngược |
| Tăng kiện, chưa quét | "Quét kiện khác": quét tem, lấy bọc / pallet / chỉ thị của kiện trước, ngày + ca của ca A, chỉ nhập số bành |
| Lùi kiện (thật chỉ tới 2391B) | 2391C thành kiện dư |
| Kiện dư đã quét | Ca A chốt xong thì chuyển sang hàng chờ ca B, đứng tên trực ca B; ca B xoá được |
| Kiện dở (2391C ca A 18) | Chốt xong phần còn lại 18 tự sang ca B, không quét lại |
| Lệch trên 36 bành | Hỏi lại 1 lần: THỪA / THIẾU bao nhiêu bành, khoảng mấy thùng, bảng từng kiện (lò đếm · bạn nhập · lệch) |
| Chạm thùng chưa ra | Chỉ thùng kế tiếp, hỏi "Lò thật đã đẩy ra chưa?". Chưa ⇒ giao tại thùng vừa ra. Đã ra và còn ≤ 5 phút (tối đa nửa lượt, như `ADJUST_MAX_MS`) ⇒ giờ ra = lúc bấm, #01 ca sau đếm từ đó, F05 ghi "sớm hơn app N phút". Còn hơn ⇒ chặn; lò đã cho ra sớm thì qua "Cho ra ngay" kèm lý do. KHÔNG chia ngược giờ vào các thùng đã ra |
| Ca A chưa nhập số | Ca B chạy lò bình thường, thấy "2391C: chờ Ca A nhập số"; quét 2391C thì app nhắc, không nhận. Kiện ca B chưa gửi vào Thành phẩm tới khi ca A nhập |
| Ca A quên hẳn | Nhắc ở màn lò 2 ca; Giám đốc / Phó giám đốc / admin nhập thay. Ca B chưa kết thúc ca được |
| Giao ca muộn (#72 đã ra) | Chạm #71 để giao, #72 thành #01 của ca B |
| Chạm nhầm thùng / nhầm ca | Hoàn tác được khi ca B chưa nhận lò |
| Chưa KT thiết bị | Không chặn giao ca; nhắc ở màn nhập số |
| Tắt lò / ra hết | Kiện dở thành lô dở dang, kiện dư về danh sách chưa vào lò |
| Kiện lô khác chen trong thùng | Giữ đúng thùng đã gán, không bị rải |
| Mất mạng | Giao ca và nhập số cần mạng, lò trên máy vẫn đếm |

### C. Cho ra ngay (Q3)
Nút cạnh Dừng lò. Mỗi lần bấm xác nhận = 1 thùng ra; lý do Nhão / Quá nhiệt / Khác. Nhịp tính lại từ lúc bấm, nên các thùng còn trong lò đều ra sớm theo. F05 ghi giờ ra thật + ghi chú. Bấm nhầm hoàn tác được tới khi thùng kế ra.

### D. Bước 0,5 (Q1) và số hộc (Q2)
Bành trong kiện luôn nguyên. Số hộc đưa vào Cài đặt theo ngày áp dụng; phiếu cũ giữ số cũ.

## 4. Vấn đề khác tự phát hiện

| # | Vấn đề | Đề xuất | Phương án khác |
|---|---|---|---|
| P1 | Trực ca đổi giây xích **hơn 80 lần** trong 2 ngày (90″ rồi 1″ rồi 45″), nhiều khả năng để kéo đồng hồ app khớp lò. Nút "vừa ra NGAY BÂY GIỜ" dùng 0 lần. Giờ ra và giây xích trên phiếu vì vậy không đáng tin | Nút to "Thùng vừa ra" ở màn chính, giây xích chỉ còn trong cài đặt | Giữ nút cũ, hướng dẫn lại |
| P2 | Admin sửa Thành phẩm sau chốt không đổi phiếu lò (lệch 17 ở trên) | Sửa số bành kiện đã qua lò thì phiếu lò dựng lại, giữ bản cũ làm lịch sử | Chỉ hiện cảnh báo "phiếu lò lệch Thành phẩm N bành" |
| P3 | Số cân lại do máy điền sẵn: **210/213** thùng không ai nhập. Phiếu in nghiêng, nhưng vẫn là số không đo trong hồ sơ ISO | Để trống, bắt buộc nhập mỗi N thùng | Giữ, chú thích rõ "số mặc định, chưa đo" |
| P4 | Chưa KT thiết bị thì không giao ca được, lò vẫn chạy | Cho giao lò, chặn ở bước chốt số | Giữ như cũ |
| P5 | Sửa số bành chỉ tới khi thùng kế ra (~10 phút), ép có thể xong sau đó | Sửa được tới khi chốt số nếu kiện chưa gửi | Nới thêm 1–2 thùng |
| P6 | Ca trước quên chốt số thì kiện dở nằm chờ | Nhắc trên màn lò của cả 2 ca + chuông | Tự chốt theo số dự kiến |

## 5. Đã chốt với người dùng (2027-01-01)
Mục này thay phần đề xuất ở mục 3, 4 nếu khác nhau.
- Bước 0,5 = bành vắt 2 thùng; F05 ghi đúng 14,5. Bành của kiện vẫn nguyên.
- Mủ tạp **28 hộc**, giữ nguyên.
- Dư quá 18: rải ngược các thùng trước (mỗi thùng tối đa 18), F05 ghi chú.
- Kiện dở và kiện quét dư tự sang ca B khi ca A nhập xong, ca B không quét lại. Quy tắc "ca nào ghi trước giữ phần đó" đã BỎ.
- Kiện chưa quét: quét tem ngay lúc nhập. Lệch trên 36 bành: hỏi lại 1 lần.
- Nút "Thùng vừa ra" ở màn chính.
- Admin sửa Thành phẩm sau chốt ⇒ phiếu lò tự lập lại, giữ bản cũ.
- Cân lại: GIỮ điền sẵn, in nghiêng. Tỷ lệ số in nghiêng dùng để đánh giá trực ca.

## 5b. Báo thêm 2027-01-01 (ảnh `cung_cap_dl/bug`)

| Lỗi | Nguyên nhân | Sửa |
|---|---|---|
| N1. Chốt ca xong trực ca không nhập thêm được sản lượng | Ô Ngày SX khoá với người không phải admin; Mủ tạp chỉ gửi qua lò; ca đã đóng. 31/12 Ca A: F05 982 bành, Thành phẩm 1.060, **lệch đúng 78 bành** admin nhập tay | Nút "Thêm kiện" ở bước chốt số, ngày + ca lấy theo ca đó. Đã chốt rồi thì admin |
| N2. Sửa ngày 31/1/2027 báo "không còn lô nào sửa được (đã Xuất hàng)" | Danh sách nhóm theo ngày GIAO DỊCH, còn nút Sửa tìm theo ngày MỞ LÔ (`lots.ngay_sx`). Lô 2406 mở 31/12, giao dịch 31/1 ⇒ không khớp, câu báo sai lý do | Sửa theo giao dịch của ngày đó (`page.tsx` + `saveDateHeaderEdits`), chỉ đổi `lots.ngay_sx` khi trùng; chặn nhập ngày tương lai |
| N3. `window.open is not a function` | `main` còn bản cũ; đã sửa ở `e903122` trên nhánh lò Mủ nước | Đưa riêng bản sửa này lên `main` |

Chưa tái hiện được: "sửa ngày thành 31/12 ở màn xác nhận nhưng màn lưu tạm vẫn hiện 01/01". Nháp 01cs/27-A lưu đúng ngày 31/12 đã sửa, nên lỗi có thể chỉ ở chỗ hiển thị. Kiện vào lò đang chạy thì lúc gửi luôn lấy ngày của ca ở lò.

## 6. Các bước làm
0. N2 + N3: ĐÃ SỬA, push `main` `284a10c` (2027-01-01), chờ test production. Sửa ở dòng ngày nay theo giao dịch của ngày đó; lô mở ngày khác chỉ đổi ngày giao dịch.
1. (đã có) Bản mẫu `ui-prototypes/dryer-end-shift/index.html`: bấm thử được, giải thích từng nút, 14 tình huống, 2 máy Ca A / Ca B.
2. Viết ca kiểm cho từng dòng của bảng ở mục 3 trong `scripts/check-dryer-pacing.mjs` trước, rồi sửa engine: `applyEndShift` (`pacing.ts`) tách thành giao lò (mốc trọn thùng, ca chờ nhập số) và nhập số; `ops.ts` thêm 2 thao tác.
3. Migration mới (`dryer_commit` chép từ `20261291_dryer_latex.sql`): trạng thái "ca chờ nhập số", chụp F05 / F13 ở bước nhập số, chuyển nháp kiện dở / dư sang ca sau.
4. Màn lò, F05 / F06, màn xem, trợ lý AI (cùng engine).
5. Áp cho cả 2 lò. tsc + eslint + 4 bộ kiểm, rồi test tay trên Preview.

## 7. Rủi ro
- 1 lò có 2 ca cùng mở (ca trước chốt số, ca sau chạy): thao tác phải ghi rõ thuộc ca nào.
- Kiện dở gửi 2 lần hoặc quá 36 bành: máy chủ kiểm tổng 2 ca ≤ số bành/kiện.
- Phiên lò đang chạy lúc cập nhật: trạng thái cũ phải đọc được; đưa lên lúc vừa giao ca.
- Preview dùng chung dữ liệu với production: thử xong phải dọn.
- Phê duyệt ca ở Thành phẩm phải chờ chốt số xong.

## 8. Test tay (sau khi code)
1. Giao lò ngay khi #71 ra ⇒ ca B ra #01 đúng giờ.
2. Nhập 2391C 18 ⇒ F05 A = 18, ca B tự có 2391C 18, tổng 36.
3. Thiếu / thừa / thêm kiện / lùi kiện ⇒ tổng F05 = tổng Thành phẩm.
4. Ca B có kiện ra đủ khi ca A chưa nhập ⇒ chưa gửi; ca A nhập xong thì tự gửi.
5. Cho ra ngay 2 thùng ⇒ giờ các thùng sau dời đúng, F05 có lý do.

## 9. Test localhost
Cơ sở dữ liệu dùng CHUNG với production. Test bằng lò Mủ nước; không giao ca thử ở lò Mủ tạp khi nhà máy đang chạy (bản app production chưa hiểu "ca chờ nhập số").

Chưa làm: trực ca tự "Sửa lại" sau khi đã bấm Xong (nay sửa ở Thành phẩm). Chữ Khmer mới là máy dịch. RPC và server action mới chưa chạy thử với cơ sở dữ liệu thật.
