// "Đã điền đủ thông tin hồ" (2026-12-12, người dùng chốt) — hàm THUẦN dùng chung form hồ + danh sách hồ.
// Đủ = điều kiện RPC latex_tank_close (≥ 1 xe, CSR, giờ rót, số mương, giờ cán M1, pH đđ mọi mương thường)
//   + TSC (⇒ DRC NM) & DRC QLCL mọi xe + thể tích + TSC hồ + pH đầu (CV: pH có HAS + Mooney) + C% formic
//   + số mương thực tế mọi mương (trừ Bọt) + lượng hóa chất Acid formic (CV thêm HAS).
// Vẫn cho LƯU khi chưa đủ; chỉ nút Đóng hồ / "Lưu & đóng hồ" mới cần đủ.

export type TankCompletenessInput = {
  csr: string | null | undefined
  isCv: boolean
  trucks: Array<{ so_xe: string; chuyen: number; kl: number | null; nm: number | null; qc: number | null }>
  batDauRot: string | null | undefined
  soMuong: number | null | undefined
  gioCan1: string | null | undefined
  theTich: number | null | undefined
  drcHo: number | null | undefined
  /** true ⇒ chưa nhập TSC hồ (hồ cũ có DRC thẳng thì false) */
  tscHoMissing?: boolean
  phDau: number | null | undefined
  phHas: number | null | undefined
  mooney: number | null | undefined
  cFormic: number | null | undefined
  /** Mương thường (không Bọt): mã M1.. + số mương thực tế */
  troughs: Array<{ so_muong: string; ma: string | null | undefined; la_bot?: boolean | null; ph?: number | null }>
  /** kg hóa chất theo khe; null = chưa biết (vd danh sách chưa tải được) ⇒ bỏ qua kiểm hóa chất */
  chemKg: { acid_formic: number; has: number } | null
}

const has = (v: number | null | undefined) => v != null && Number.isFinite(v) && v > 0

/** Danh sách mục còn thiếu (rỗng ⇒ đủ). Chữ ngắn để hiện ở chân form / tooltip danh sách. */
export function tankMissingFields(i: TankCompletenessInput): string[] {
  const miss: string[] = []
  if (i.trucks.length === 0) miss.push("xe mủ")
  if (!String(i.csr || "").trim()) miss.push("chủng loại")
  for (const t of i.trucks) {
    const label = `xe ${t.so_xe} c${t.chuyen}`
    if (!has(t.kl)) miss.push(`KL tươi ${label}`)
    if (!has(t.nm)) miss.push(`TSC ${label}`)
    if (!has(t.qc)) miss.push(`DRC QLCL ${label}`)
  }
  if (!i.batDauRot) miss.push("giờ bắt đầu rót")
  if (!has(i.soMuong)) miss.push("số mương")
  if (!i.gioCan1) miss.push("giờ cán mương 1")
  if (!has(i.theTich)) miss.push("thể tích hồ")
  if (i.tscHoMissing || !has(i.drcHo)) miss.push("TSC hồ")
  if (!has(i.phDau)) miss.push("pH đầu")
  if (i.isCv) {
    if (!has(i.phHas)) miss.push("pH có HAS")
    if (!has(i.mooney)) miss.push("Mooney test nhanh")
  }
  if (!has(i.cFormic)) miss.push("C% acid formic")
  const noMa = i.troughs.filter((t) => !t.la_bot && !String(t.ma || "").trim()).map((t) => t.so_muong)
  if (noMa.length > 0) miss.push(`số mương thực tế ${noMa.join(", ")}`)
  const noPh = i.troughs.filter((t) => !t.la_bot && "ph" in t && !has(t.ph)).map((t) => t.so_muong)
  if (noPh.length > 0) miss.push(`pH đđ ${noPh.join(", ")}`)
  if (i.chemKg) {
    if (!(i.chemKg.acid_formic > 0)) miss.push("lượng Acid formic")
    if (i.isCv && !(i.chemKg.has > 0)) miss.push("lượng HAS")
  }
  return miss
}

/** Câu tóm tắt: tối đa `max` mục + "và N mục khác". */
export function summarizeMissing(miss: string[], max = 4): string {
  if (miss.length <= max) return miss.join(", ")
  return `${miss.slice(0, max).join(", ")} và ${miss.length - max} mục khác`
}
