// Mã xe THU MUA theo khách hàng (người dùng chốt 20/12/2026, kế hoạch .claude/plans/san-luong-thu-mua-2026-12-20.md).
// Quy tắc mã: `TM<nn>_<TÊN NGẮN KHÁCH HÀNG>` (vd TM01_CTY, TM09_RITHY, TM06_SUMLIM). Xe thuê ngoài ⇒ không dùng biển số / tài xế.
// Trong file Excel / ghi chép: "TM9", "TM09", "TM 9", "TM09_1106", "TM 9 (3A-1106)" … đều là CÙNG khách số 9.
// Thuần (không import server) — dùng được ở trình duyệt, API route và script. Script gộp dữ liệu cũ
// scripts/merge-tm-vehicles.mjs có bản chép quy tắc này — sửa thì sửa cả hai.

/** Mã cũ không theo mẫu TM (biển số đặt làm mã thời gian đầu) → số khách TM. */
const LEGACY_PLATE_ALIASES: Record<string, number> = {
  "3A1064": 1,
}

/** Chuẩn hoá mã xe để so khớp: hoa, bỏ khoảng trắng, bỏ số 0 đầu ("01A" → "1A"). */
export function normalizeVehicleKey(raw: string): string {
  return String(raw ?? "").trim().toUpperCase().replace(/\s+/g, "").replace(/^0+(\d)/, "$1")
}

/** Số khách thu mua của 1 chuỗi mã ("TM09_RITHY" → 9, "TM 9 (3A-1106)" → 9, "3A1064" → 1), không phải mã TM ⇒ null. */
export function tmNumberOf(raw: string): number | null {
  const s = normalizeVehicleKey(raw)
  if (!s) return null
  const legacy = LEGACY_PLATE_ALIASES[s.replace(/[-.]/g, "")]
  if (legacy) return legacy
  const m = /^TM0*(\d{1,3})(?:[_\-(].*)?$/.exec(s)
  return m ? parseInt(m[1], 10) : null
}

export function isTmVehicleCode(raw: string): boolean {
  return tmNumberOf(raw) !== null
}

/**
 * Tách ô "Tên xe" của báo cáo thu mua QLCL: "TM 9 (3A-1106)\nOCNHA-RENG RITHY"
 * ⇒ { tmNo: 9, plate: "3A1106", supplier: "OCNHA-RENG RITHY" }.
 */
export function parseThuMuaVehicleName(raw: string): { tmNo: number | null; plate: string; supplier: string; head: string } {
  // Dòng thứ 2 (tên khách) có thể nối bằng xuống dòng hoặc "·" (ô đã gộp 1 dòng: "TM6 (2B-2895) · SUM LIM").
  const text = String(raw ?? "").replace(/\r/g, "").replace(/\s*·\s*/g, "\n")
  const [first = "", ...rest] = text.split("\n").map((s) => s.trim()).filter(Boolean)
  const plateMatch = /\(([^)]*)\)/.exec(first)
  const head = first.replace(/\([^)]*\)/g, "").trim()
  return {
    tmNo: tmNumberOf(head),
    plate: plateMatch ? plateMatch[1].replace(/[\s-]/g, "").toUpperCase() : "",
    supplier: rest.join(" ").trim(),
    head,
  }
}

/**
 * Tìm mã xe thu mua trong danh sách mã đang có (Điều xe của ngày / danh mục xe) cho 1 chuỗi bất kỳ:
 *  - Cùng số khách TM ⇒ mã đó ("TM9" → "TM09_RITHY").
 *  - "TM12" mà không có khách 12 nhưng có khách 1 ⇒ khách 1 chuyến 2 (cách ghi dính đuôi cũ).
 * Nhiều mã cùng số khách ⇒ null (không đoán).
 */
export function resolveTmVehicle(
  raw: string,
  knownCodes: Iterable<string>,
): { code: string; chuyen: number | null } | null {
  const n = tmNumberOf(parseThuMuaVehicleName(raw).head || raw)
  if (n === null) return null
  const byNo = new Map<number, string[]>()
  for (const c of knownCodes) {
    const k = tmNumberOf(c)
    if (k === null) continue
    const list = byNo.get(k) ?? []
    if (!list.includes(c)) list.push(c)
    byNo.set(k, list)
  }
  const pick = (k: number) => {
    const list = byNo.get(k)
    return list && list.length === 1 ? list[0] : null
  }
  const exact = pick(n)
  if (exact) return { code: exact, chuyen: null }
  if (n >= 10) {
    const head = pick(Math.floor(n / 10))
    const ch = n % 10
    if (head && ch >= 1) return { code: head, chuyen: ch }
  }
  return null
}

/** Gợi ý mã cho khách thu mua MỚI: số TM kế tiếp + tên ngắn viết hoa không dấu ("Sum Lim" → "TM07_SUMLIM"). */
export function suggestTmVehicleCode(customerName: string, existingCodes: Iterable<string>): string {
  let max = 0
  for (const c of existingCodes) {
    const n = tmNumberOf(c)
    if (n !== null && n > max) max = n
  }
  const short = String(customerName ?? "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "D")
    .toUpperCase().replace(/^(OKNHA|OCNHA|ONG|BA|CTY|CONG TY)\s+/, "")
    .replace(/[^A-Z0-9]+/g, "")
    .slice(0, 12)
  return `TM${String(max + 1).padStart(2, "0")}_${short || "KH"}`
}

/** Mã đúng mẫu `TM<nn>_<TÊN>` (chữ hoa, số, gạch dưới). */
export function isValidTmCode(code: string): boolean {
  return /^TM\d{2,3}_[A-Z0-9]{2,16}$/.test(String(code ?? "").trim())
}

/** Loại xe "Thuê ngoài" (xe thu mua của khách hàng). */
export function isThueNgoaiType(vehicleType: string | null | undefined): boolean {
  return String(vehicleType ?? "").trim().toLowerCase() === "thuê ngoài"
}
