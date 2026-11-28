// C8 — nhận diện NGHI VẤN dùng chung tài khoản từ nhật ký thiết bị (hàm THUẦN). Chỉ là tín hiệu, không kết luận.
// Rule 31 mục C8.

export type DeviceSession = {
  user_id: string
  ho_ten: string
  username: string | null
  device_id: string
  ngay: string
  first_at: string
  last_at: string
  so_lan: number
  ip: string | null
  user_agent: string | null
  may_dung_chung: string | null
}

/** "Android · Chrome", "Windows · Edge"… từ user-agent (ước lượng, chỉ để hiển thị). */
export function describeUserAgent(ua: string | null | undefined): string {
  if (!ua) return "—"
  const os = /Android/i.test(ua) ? "Android"
    : /iPhone|iPad|iPod/i.test(ua) ? "iOS"
    : /Windows/i.test(ua) ? "Windows"
    : /Mac OS X|Macintosh/i.test(ua) ? "macOS"
    : /Linux/i.test(ua) ? "Linux" : "Khác"
  const br = /Zalo/i.test(ua) ? "Zalo"
    : /Telegram/i.test(ua) ? "Telegram"
    : /Edg\//.test(ua) ? "Edge"
    : /OPR\/|Opera/.test(ua) ? "Opera"
    : /SamsungBrowser/.test(ua) ? "Samsung"
    : /CriOS|Chrome\//.test(ua) ? "Chrome"
    : /FxiOS|Firefox\//.test(ua) ? "Firefox"
    : /Safari\//.test(ua) ? "Safari" : "Trình duyệt khác"
  return `${os} · ${br}`
}

/** Mã máy rút gọn để đọc: 6 ký tự đầu. */
export function shortDeviceId(id: string): string {
  return id.replace(/-/g, "").slice(0, 6).toUpperCase()
}

export type MultiAccountFlag = { kind: "nhieu_tai_khoan"; ngay: string; device_id: string; sessions: DeviceSession[] }
export type MultiDeviceFlag = { kind: "nhieu_may"; ngay: string; user_id: string; ho_ten: string; sessions: DeviceSession[] }

/** (a) 1 máy KHÔNG đánh dấu dùng chung có ≥ 2 tài khoản trong cùng ngày. */
export function findMultiAccountDevices(rows: DeviceSession[]): MultiAccountFlag[] {
  const by = new Map<string, DeviceSession[]>()
  for (const r of rows) {
    if (r.may_dung_chung) continue
    const k = `${r.ngay}|${r.device_id}`
    const list = by.get(k)
    if (list) list.push(r)
    else by.set(k, [r])
  }
  const out: MultiAccountFlag[] = []
  for (const [k, list] of by) {
    if (new Set(list.map((s) => s.user_id)).size < 2) continue
    const [ngay, device_id] = k.split("|")
    out.push({ kind: "nhieu_tai_khoan", ngay, device_id, sessions: list })
  }
  return out.sort((a, b) => (a.ngay < b.ngay ? 1 : a.ngay > b.ngay ? -1 : a.device_id.localeCompare(b.device_id)))
}

/** 2 khoảng [đầu, cuối] chồng nhau (tính cả đúng 1 thời điểm). */
export function intervalsOverlap(a: DeviceSession, b: DeviceSession): boolean {
  return Date.parse(a.first_at) <= Date.parse(b.last_at) && Date.parse(b.first_at) <= Date.parse(a.last_at)
}

/** (b) 1 tài khoản có ≥ 2 máy mà khoảng giờ đầu – cuối chồng nhau trong cùng ngày (tín hiệu YẾU). */
export function findMultiDeviceAccounts(rows: DeviceSession[]): MultiDeviceFlag[] {
  const by = new Map<string, DeviceSession[]>()
  for (const r of rows) {
    const k = `${r.ngay}|${r.user_id}`
    const list = by.get(k)
    if (list) list.push(r)
    else by.set(k, [r])
  }
  const out: MultiDeviceFlag[] = []
  for (const [k, list] of by) {
    if (list.length < 2) continue
    const hit = new Set<DeviceSession>()
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (list[i].device_id !== list[j].device_id && intervalsOverlap(list[i], list[j])) {
          hit.add(list[i])
          hit.add(list[j])
        }
      }
    }
    if (!hit.size) continue
    const [ngay, user_id] = k.split("|")
    out.push({ kind: "nhieu_may", ngay, user_id, ho_ten: list[0].ho_ten, sessions: [...hit] })
  }
  return out.sort((a, b) => (a.ngay < b.ngay ? 1 : a.ngay > b.ngay ? -1 : a.ho_ten.localeCompare(b.ho_ten)))
}

const TIME_FMT = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hour12: false })

/** Giờ:phút theo giờ nhà máy. */
export function factoryTime(iso: string | null | undefined): string {
  if (!iso) return "—"
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? "—" : TIME_FMT.format(d)
}

export function vnDate(ngay: string): string {
  const [y, m, d] = ngay.split("-")
  return d && m && y ? `${d}/${m}/${y}` : ngay
}

export const DEVICE_LOG_NOTICE =
  "Hệ thống ghi lại thiết bị, IP và giờ dùng app mỗi ngày để phát hiện dùng chung tài khoản. Không ghi vị trí (GPS)."
