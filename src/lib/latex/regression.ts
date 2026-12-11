// Hồi quy tuyến tính OLS cho LP152 theo Mooney (giữ nguyên điểm 0 vì điểm 0 dao động vùng 60–64). Thuần.

export type Lp152CsrCode = "CV50" | "CV60"
export type Lp152NguonCode = "NT" | "TM"
export type VisChemCode = "LP152" | "PR0015"

/** Chuẩn hoá mã hóa chất ổn định độ nhớt: PR0015* ⇒ PR0015, còn lại ⇒ LP152. */
export function visChemCode(code: string | null | undefined): VisChemCode {
  return String(code || "").trim().toUpperCase().startsWith("PR0015") ? "PR0015" : "LP152"
}

export type RegressionPoint = { x: number; y: number }

export type LinearRegression = {
  /** Hệ số góc a (y = a*x + b) */
  a: number
  /** Hệ số chặn b (y = a*x + b) */
  b: number
  /** Hệ số xác định R² (0..1) */
  r2: number
  n: number
  minX: number
  maxX: number
  /** Dự đoán liều LP152 (g/tấn), kẹp ≥ 0 và làm tròn 1 số lẻ */
  predict: (x: number) => number
  /** Chuỗi phương trình hiển thị tiếng Việt, vd "y = 14,62x − 855,4" */
  equation: string
}

/** Chuẩn hoá CSR về CV50 / CV60 (còn lại ⇒ null). */
export function lp152CsrCode(csr: string | null | undefined): Lp152CsrCode | null {
  const s = String(csr || "").trim()
  if (/CV\s*50/i.test(s)) return "CV50"
  if (/CV\s*60/i.test(s)) return "CV60"
  return null
}

/** Chuẩn hoá nguồn cho bảng LP152: TM* ⇒ TM; NT và GC (gia công) ⇒ NT. */
export function lp152NguonCode(nguon: string | null | undefined): Lp152NguonCode {
  return String(nguon || "").trim().toUpperCase().startsWith("TM") ? "TM" : "NT"
}

const fmtNum = (n: number, digits: number) =>
  n.toLocaleString("vi-VN", { minimumFractionDigits: digits, maximumFractionDigits: digits })

/**
 * Hồi quy tuyến tính OLS y = a*x + b trên tập điểm (x = Mooney, y = LP152 g/tấn).
 * Yêu cầu tối thiểu 3 điểm và có biến thiên Mooney (Sxx > 0). Giữ cả điểm y = 0.
 */
export function fitLinearRegression(points: RegressionPoint[]): LinearRegression | null {
  const valid = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
  const n = valid.length
  if (n < 3) return null

  let sumX = 0
  let sumY = 0
  let minX = Infinity
  let maxX = -Infinity
  for (const p of valid) {
    sumX += p.x
    sumY += p.y
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
  }
  const meanX = sumX / n
  const meanY = sumY / n

  let sxx = 0
  let sxy = 0
  let syy = 0
  for (const p of valid) {
    const dx = p.x - meanX
    const dy = p.y - meanY
    sxx += dx * dx
    sxy += dx * dy
    syy += dy * dy
  }
  if (sxx <= 1e-12) return null

  const a = sxy / sxx
  const b = meanY - a * meanX
  let r2 = 1
  if (syy > 1e-12) {
    let ssRes = 0
    for (const p of valid) {
      const err = p.y - (a * p.x + b)
      ssRes += err * err
    }
    r2 = Math.max(0, Math.min(1, 1 - ssRes / syy))
  }

  const predict = (x: number) => Math.max(0, Math.round((a * x + b) * 10) / 10)
  const sign = b >= 0 ? "+" : "−"
  const equation = `y = ${fmtNum(a, 2)}x ${sign} ${fmtNum(Math.abs(b), 1)}`

  return { a, b, r2, n, minX, maxX, predict, equation }
}
