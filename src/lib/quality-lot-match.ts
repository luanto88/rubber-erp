// Helper thuần đối soát mã lô đa năm cho Kiểm nghiệm (client + server + script kiểm tra).
// Quy tắc:
// - Chuẩn hóa số 0 dẫn đầu cho mục đích SO KHỚP ("01cs/27" ≡ "1cs/27", "01cs/26" ≡ "1cs/26").
// - Nghiêm ngặt về NĂM: nếu cả 2 mã đều có đuôi năm (/26, /27) và khác năm ⇒ KHÔNG BAO GIỜ khớp.
// - Chỉ fallback bỏ năm khi 1 bên không ghi /yy (vd PDF/Excel chỉ ghi "01cs" hoặc dữ liệu legacy).

export function normalizeQualityLotCode(maLo: string | null | undefined): string {
  return String(maLo || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/\\/g, "/")
}

/** Chuẩn hóa khóa so khớp: bỏ số 0 dẫn đầu phần số lô nhưng GIỮ NGUYÊN đuôi /yy nếu có. */
export function canonicalLotKey(maLo: string | null | undefined): string {
  const norm = normalizeQualityLotCode(maLo)
  if (!norm) return ""
  return norm.replace(/^0+(?=\d)/, "")
}

/** Lấy 2 chữ số năm cuối sau "/" (vd "01cs/27" → "27", "01cs/2027" → "27", không có → ""). */
export function extractLotYearPart(maLo: string | null | undefined): string {
  const norm = normalizeQualityLotCode(maLo)
  const m = norm.match(/\/(\d{2,4})$/)
  if (!m) return ""
  const y = m[1]
  return y.length >= 2 ? y.slice(-2) : y
}

/** Bỏ đuôi /yy và chuẩn hóa số 0 dẫn đầu ("01cs/27" → "1cs", "01cs" → "1cs"). */
export function stripYearCanonical(maLo: string | null | undefined): string {
  return canonicalLotKey(maLo).replace(/\/\d{2,4}$/, "")
}

/** Khóa tra cứu của 1 mã lô: giữ nguyên năm nếu có; gồm cả khóa chuẩn hóa lẫn chuỗi gốc đã lowercase. */
export function getStrictLotLookupKeys(maLo: string | null | undefined): string[] {
  const norm = normalizeQualityLotCode(maLo)
  const key = canonicalLotKey(norm)
  if (!key) return []
  return norm === key ? [key] : [key, norm]
}

/** So khớp 2 mã lô nghiêm ngặt theo năm: cùng có năm mà khác năm ⇒ false. */
export function matchesLotCodeStrict(a: string | null | undefined, b: string | null | undefined): boolean {
  const keyA = canonicalLotKey(a)
  const keyB = canonicalLotKey(b)
  if (!keyA || !keyB) return false
  const yearA = extractLotYearPart(keyA)
  const yearB = extractLotYearPart(keyB)
  if (yearA && yearB && yearA !== yearB) return false
  return stripYearCanonical(keyA) === stripYearCanonical(keyB)
}

export type MatchableFactoryLot = {
  id: string
  ma_lo: string
  loai_csr?: string | null
  ngay_sx?: string | null
  ngay_ht?: string | null
}

function normCsr(v?: string | null): string {
  return String(v || "").trim().toUpperCase().replace(/^SVR/, "CSR")
}

function qcDateOf(lot: MatchableFactoryLot): string {
  return String(lot.ngay_ht || lot.ngay_sx || "").slice(0, 10)
}

/**
 * Tìm lô kho khớp với mã lô từ PDF/Excel:
 * - Nếu `inputMaLo` có đuôi năm tường minh (/yy): CHỈ khớp đúng năm đó (canonicalLotKey), không fallback sang năm khác.
 * - Nếu `inputMaLo` không có /yy (vd "01cs", "2064cs"): lọc theo stripYearCanonical rồi xếp ưu tiên:
 *     1) khớp loaiCsr (chuẩn hóa SVR→CSR)
 *     2) khớp ngaySx (so với ngay_ht || ngay_sx)
 *     3) chưa có phiếu KN (!testedLotIds.has(id))
 *     4) khớp preferYear (nếu có)
 *     5) ngày hoàn thành / sản xuất mới nhất.
 */
export function findMatchingFactoryLot<T extends MatchableFactoryLot>(
  inputMaLo: string,
  candidates: T[],
  opts: {
    loaiCsr?: string | null
    ngaySx?: string | null
    testedLotIds?: Set<string>
    preferYear?: string | null
  } = {},
): T | null {
  const inputKey = canonicalLotKey(inputMaLo)
  if (!inputKey) return null

  const explicitYear = extractLotYearPart(inputKey)
  const targetCsr = normCsr(opts.loaiCsr)
  const targetDate = String(opts.ngaySx || "").slice(0, 10)
  const preferYear = String(opts.preferYear || "").replace(/\D/g, "").slice(-2)
  const tested = opts.testedLotIds

  const score = (lot: T) => {
    const csrMatch = targetCsr && normCsr(lot.loai_csr) === targetCsr ? 1 : 0
    const dateVal = qcDateOf(lot)
    const dateMatch = targetDate && dateVal === targetDate ? 1 : 0
    const untested = tested ? (!tested.has(lot.id) ? 1 : 0) : 0
    const yearMatch = preferYear && extractLotYearPart(lot.ma_lo) === preferYear ? 1 : 0
    return { csrMatch, dateMatch, untested, yearMatch, dateVal }
  }

  const compare = (a: T, b: T) => {
    const sa = score(a)
    const sb = score(b)
    return (
      sb.csrMatch - sa.csrMatch ||
      sb.dateMatch - sa.dateMatch ||
      sb.untested - sa.untested ||
      sb.yearMatch - sa.yearMatch ||
      sb.dateVal.localeCompare(sa.dateVal)
    )
  }

  if (explicitYear) {
    const exactMatches = candidates.filter((lot) => canonicalLotKey(lot.ma_lo) === inputKey)
    if (exactMatches.length === 0) return null
    return exactMatches.length === 1 ? exactMatches[0] : [...exactMatches].sort(compare)[0]
  }

  const targetBase = stripYearCanonical(inputKey)
  const baseMatches = candidates.filter((lot) => stripYearCanonical(lot.ma_lo) === targetBase)
  if (baseMatches.length === 0) return null
  return baseMatches.length === 1 ? baseMatches[0] : [...baseMatches].sort(compare)[0]
}
