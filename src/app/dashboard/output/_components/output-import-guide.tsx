"use client"

import { BookOpen, CalendarDays, FileSpreadsheet, RefreshCcw, ShieldAlert, Sparkles, Truck } from "lucide-react"
import { InspectorCard } from "@/app/dashboard/_components/doc-ui/inspector-card"

// Tab "Hướng dẫn" — mô tả ĐÚNG hành vi màn Đối soát hiện tại (output-reconcile-view.tsx,
// output-reconcile.ts, output-parser.ts, writeBackToDispatch). Đổi logic đối soát thì cập nhật cả trang này.

const FILE_TYPES: [string, string][] = [
  ["Chi tiết đội / xe (SLRpt_SanLuongNgay)", "Phiếu báo cáo sản lượng mủ của 1 ngày, có Tên xe theo từng đội."],
  ["SLRpt_SanLuongNgay_TongHop", "STT | Đội | Số xe | Ngày | 5 bộ Tươi/DRC/Khô | Tổng | Ghi chú — được nhiều ngày."],
  ["sl_mau (mẫu cũ)", "A Ngày · B Đội (thu mua ghi TM / 0 / trống) · C Số xe (1A, 1A2…) · D–R 5 bộ Tươi/DRC/Khô · S Mã nguồn gốc — được nhiều ngày."],
  ["Báo cáo sản lượng thu mua", "Mỗi lần cân của khách thu mua (đội 0, mã nguồn TM)."],
  ["Toàn công ty (SLRpt_SLToanCongTy)", "Chỉ để đối chiếu tổng theo đội và dòng Thu mua — không lưu."],
  ["PDF", "Bản PDF của các báo cáo trên (đọc lớp chữ)."],
]

const BLOCKS: string[] = [
  "Tất cả khối lượng tươi và khô bằng 0.",
  "DRC ngoài 0–100 (ô DRC gõ \"34,5\" vẫn đọc đúng).",
  "Mã nguồn gốc (ghi chú) chưa có trong Cài đặt → Danh mục → Ghi chú bắt buộc (TM, T luôn hợp lệ).",
  "Chuyến đội chưa có Phiên thu hoạch (bắt buộc cho EUDR) — chọn Phiên ngay trên đề xuất.",
  "Ngày chưa có phiếu Điều xe nông trường mà file có sản lượng đội.",
  "Đội nhỏ trong bảng \"Số thêm vô\" không thuộc đội lớn.",
  "Ngày đã \"Duyệt sản lượng\" (khóa cả ngày) hoặc phiếu Điều xe đã duyệt mà cần sửa chuyến (trừ admin).",
]

export function OutputImportGuide({
  canReconcile,
  onOpenReconcile,
}: {
  canReconcile: boolean
  onOpenReconcile: () => void
}) {
  return (
    <div className="space-y-4 text-sm text-slate-700">
      <InspectorCard title="Đưa sản lượng vào hệ thống: Đối soát" icon={BookOpen}>
        <ul className="list-disc space-y-1 pl-5 text-slate-600">
          <li>Nạp file báo cáo QLCL → hệ thống ghép từng xe / chuyến với phiếu Điều xe cùng ngày, đề xuất sửa Điều xe
            (thêm chuyến, đổi xe, bổ sung Phiên, tách thêm “T”), xem trước rồi mới lưu.</li>
          <li>Lưu = ghi Sản lượng (trùng khóa ngày · đội · xe · chuyến thì cập nhật) + sửa Điều xe đã chọn + ghi ngược khối
            lượng về Điều xe và ngăn lưu.</li>
          <li>Quyền: <b>Import sản lượng</b> (hoặc admin). Sửa Điều xe cần thêm quyền sửa Điều xe.</li>
          <li>Nhập tay từng dòng: nút <b>Thêm mới</b> trên banner.</li>
        </ul>
        {canReconcile && (
          <button
            type="button"
            onClick={onOpenReconcile}
            className="mt-3 inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-brand-700"
          >
            <Sparkles size={15} /> Mở Đối soát
          </button>
        )}
      </InspectorCard>

      <InspectorCard title="Các loại file đọc được" icon={FileSpreadsheet}>
        <table className="enterprise-table dense w-full">
          <thead><tr><th>Loại file</th><th>Nội dung</th></tr></thead>
          <tbody>
            {FILE_TYPES.map(([k, v]) => (
              <tr key={k}><td className="font-semibold whitespace-nowrap">{k}</td><td>{v}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-slate-500">Chọn nhiều file cùng lúc — hệ thống tự phân loại. Số xe ghi dính chuyến
          (“1A2” = xe 1A chuyến 2, “TM12” = TM1 chuyến 2 nếu Điều xe ngày đó có TM1).</p>
      </InspectorCard>

      <InspectorCard title="File nhiều ngày" icon={CalendarDays}>
        <ul className="list-disc space-y-1 pl-5 text-slate-600">
          <li>Thanh chọn ngày hiện các ngày có trong file kèm số dòng. Mỗi lần chỉ đối soát và lưu <b>1 ngày</b>.</li>
          <li>Lưu xong một ngày ⇒ tự chuyển sang ngày kế tiếp chưa lưu (ngày đã lưu có dấu tích). Lưu ngày cuối ⇒ về danh sách.</li>
          <li>File Toàn công ty chỉ đối chiếu với đúng ngày của nó.</li>
        </ul>
      </InspectorCard>

      <InspectorCard title="Thu mua" icon={Truck}>
        <ul className="list-disc space-y-1 pl-5 text-slate-600">
          <li>Mã xe theo khách hàng <b>TM&lt;số&gt;_&lt;TÊN&gt;</b> (TM01_CTY, TM09_RITHY…); “TM9”, “TM09” là cùng một khách.</li>
          <li>Chỉ ghép vào phiếu Điều xe chứng nhận <b>“Không”</b> cùng dây chuyền; chưa có ⇒ hệ thống đề xuất tự tạo phiếu đó.
            Không bao giờ ghép vào phiếu PEFC CS của nông trường.</li>
          <li>Lưu đội 0, mã nguồn “m”, ghi chú “TM”, tài xế “Không xác định”.</li>
        </ul>
      </InspectorCard>

      <InspectorCard title="Chặn lưu khi" icon={ShieldAlert}>
        <ul className="list-disc space-y-1 pl-5 text-slate-600">
          {BLOCKS.map((b) => <li key={b}>{b}</li>)}
        </ul>
      </InspectorCard>

      <InspectorCard title="Sau khi lưu" icon={RefreshCcw}>
        <p className="text-slate-600">Khối lượng ghi ngược vào phiếu Điều xe (tách theo dây chuyền) và tính lại KL các ngăn
          lưu có chuyến của ngày đó. Ngày đã Duyệt sản lượng không sửa được — Hủy duyệt trước (admin).</p>
      </InspectorCard>
    </div>
  )
}
