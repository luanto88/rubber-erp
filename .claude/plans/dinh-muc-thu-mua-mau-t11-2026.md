# Mẫu báo cáo định mức tách nguồn — tháng 11/2026 (giả định, người dùng tự chỉnh)

Kế hoạch gốc: `C:/Users/Software/.claude/plans/k-ho-ch-claude-plans-dinh-muc-floofy-jellyfish-of-14897fd4-c212-40f0-bdba-67385e9e6c75.md` (Đợt 5).

Nguồn số: DB thật ngày 08/12/2026 (khung "Định mức KTKT 2026" đang áp dụng), trừ phần đánh dấu **[giả định]**.
- TP: NT (hậu tố cs) 809,445 t · TM (hậu tố m, ký hiệu TM) 98,280 t · **GC CPK 200,480 t [giả định]** · tổng Mủ tạp 1.108,205 t.
- NL khô (Sản lượng): NT 1.508,340 t (gồm 104,648 t ghi ký hiệu "T") · TM 262,302 t · GC: chưa có trong Sản lượng.
- Xuất kho: hiện CHƯA dòng nào gắn ký hiệu ⇒ toàn bộ vào NT. **[giả định]** thêm 2 dòng gắn GC: DOXUNL 4.000 l, bọc trơn
  không nhãn (B004K) 300 kg. Mủ nước tháng 11 không sản xuất.

### 4.1 Chế biến (NT) — cơ sở: TP 809,445 t · NL khô 1.508,340 t
| Chỉ tiêu | ĐM | Cho phép | Thực tế | Chênh |
|---|---|---|---|---|
| Bọc 0,04 (kg/t TP) | 1,5 | 1.214,17 | 1.360 | +12,01% |
| Dầu CS (kg/t TP) | 0,1 | 80,94 | 50 | −38,2% |
| Thảm trong (kg/t TP) | 1,9 | 1.537,95 | 100 | −93,5% |
| Dầu xe xúc SX DOXU12 (l/t TP) | 1,3 | 1.052,28 | 2.397 | +127,8% ⚑ |
| Dầu xe xúc NL DOXUNL (l/t NL khô) | 0,7 | 1.055,84 | 180 | −83,0% |
| Dầu Cozon nội bộ (l/t NL khô) | 0,47 | 708,92 | 326 | −54,0% |
| Nhớt các loại (kg/t TP) | 0,2 | 161,89 | 412 | +154,5% ⚑ |
| Mỡ thường (kg/t TP) | 0,01 | 8,09 | 33 | +307,7% ⚑ |

⚑ = vượt vì xuất kho chưa gắn ký hiệu nên dồn hết vào NT — đúng vấn đề tính năng này giải quyết; gắn TM/GC xong số sẽ chia lại.

### 4.2 Thu mua (TM) — cơ sở: TP 98,280 t · NL khô 262,302 t
| Chỉ tiêu | ĐM | Cho phép | Thực tế | Chênh |
|---|---|---|---|---|
| Bọc 0,04 | 1,5 | 147,42 | 0 (chưa gắn) | — |
| Dầu CS | 0,1 | 9,83 | 0 | — |
| Thảm trong | 1,9 | 186,73 | 0 | — |
| Dầu xe xúc SX | 1,3 | 127,76 | 0 | — |
| Dầu xe xúc NL | 0,7 | 183,61 | 0 | — |
| Dầu Cozon nội bộ | 0,47 | 123,28 | 0 | — |
| Nhớt các loại | 0,2 | 19,66 | 0 | — |
Bảng hiện cảnh báo vàng "Kỳ có TP Thu mua nhưng chưa có dòng xuất kho nào gắn ký hiệu TM".

### 4.3 Gia công (GC) — cơ sở: TP 200,480 t · **NL khô 200,480 t [giả định = TP]**
| Chỉ tiêu | ĐM | Cho phép | Thực tế | Chênh | Ghi chú |
|---|---|---|---|---|---|
| Bọc 0,04 | 1,5 | 300,72 | 300 | −0,24% | Bọc trơn không nhãn cho CSR10 GC CPK |
| Dầu xe xúc NL DOXUNL (l/t NL khô) | 0,7 | 140,34 | 4.000 | +2.750% ⚑ | Dầu xúc NL cho GC CPK |
| Dầu Cozon nội bộ (l/t NL khô) | 0,47 | 94,23 | 0 | — | |
| Dầu CS / Thảm / Xúc SX / Nhớt | như NT | 20,05 / 380,91 / 260,62 / 40,10 | 0 | — | |

### 4.x Chỉ tiêu chung toàn nhà máy (theo dây chuyền, tấn TP mọi nguồn)
| Chỉ tiêu · dây chuyền | Cơ sở | ĐM | Cho phép | Thực tế | Chênh |
|---|---|---|---|---|---|
| Điện · Mủ tạp (ĐH-01+02+05) | 1.108,205 t | 160 kWh/t | 177.312,8 | 190.294 | +7,32% |
| Điện XLNT (ĐH-06) | 1.108,205 t | 36 kWh/t | 39.895,4 | 19.338 | −51,5% |
| Nước · Mủ tạp (ĐHN-01) | 1.108,205 t | 16 m³/t | 17.731,3 | 11.173 | −37,0% |
| Dầu xe nâng DON · Mủ tạp | 1.108,205 t | 0,45 l/t | 498,7 | 448 | −10,2% |
| Điện · Mủ nước (ĐH-03+04) | 0 t | 95 kWh/t | 0 | 48 | ngoài định mức |
| Dầu Isuzu / Cozon vận chuyển | km Điều xe | 28 / 26 l/100 km | (như 8A hiện nay) | 1.355 / 1.180 | — |
| PAC / Polymer anion / Polymer cation | 1.108,205 t | 0,35 / 0,08 / 0,08 kg/t | 387,87 / 88,66 / 88,66 | 0 / 0 / 0 | — |
(Kỳ đồng hồ 27/10 → 27/11. Đã chốt: hoá chất + điện xử lý nước thải thuộc bảng Chung ⇒ seed `tach_nguon = false` cho DIEN,
NUOC, DIEN_XLNT, PAC, POLYA, POLYCA, XE_NANG, DAU_ISUZU_VC, DAU_COZON_VC.)

### Đã chốt từ mẫu
- GC CPK 200,480 t = tấn thành phẩm.
- GC chưa có NL khô thật: trong MẪU giả định NL khô = TP. Khi làm thật, NL khô GC lấy từ Sản lượng (ma_nguon gctpk/gccpk hoặc
  ký hiệu GC); thiếu ⇒ cho phép theo NL = 0, dòng xuất GC vào "Phát sinh ngoài định mức" của bảng GC.

