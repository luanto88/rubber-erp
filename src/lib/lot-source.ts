// Nguồn gốc lô thành phẩm theo hậu tố mã lô (bảng `suffixes`) — module THUẦN, dùng được ở cả client và server.
// Quy tắc giữ nguyên như F12 (daily-report-actions.ts): suffixes.nguon NT/CS = Công ty, M/TM = Thu mua, GC* = Gia công,
// TL = Thanh lý; thiếu nguon thì thử chính mã hậu tố, rồi tên hậu tố.

import { nlBaseSuffix, nlLineOf } from "@/lib/ngoai-le";

export type LotSuffixRow = { code: string | null; nguon: string | null; name: string | null };

/** Ký hiệu kỹ thuật (ghi chú lô) chuẩn của lô thu mua — khớp danh mục `required_notes` và quy ước Sản lượng/Kho NL. */
export const THU_MUA_NOTE = "TM";

function nguonLabelFromCode(nguon: string): string | null {
  const n = nguon.trim().toUpperCase();
  if (!n) return null;
  if (n === "NT" || n === "CS") return "Công ty";
  if (n === "M" || n === "TM") return "Thu mua";
  if (n.startsWith("GC")) return "Gia công";
  if (n === "TL") return "Thanh lý";
  return null;
}

/** Trả hàm hậu tố → nhãn nguồn ("Công ty" / "Thu mua" / "Gia công" / "Thanh lý" / tên hậu tố). */
export function makeNguonResolver(suffixes: LotSuffixRow[]) {
  const byCode = new Map<string, LotSuffixRow>();
  for (const s of suffixes) if (s.code) byCode.set(s.code.trim().toLowerCase(), s);
  return (suffix: string | null | undefined): string => {
    const code = nlBaseSuffix(suffix).toLowerCase();
    if (!code) return "Công ty";
    const s = byCode.get(code);
    return nguonLabelFromCode(s?.nguon || "") || nguonLabelFromCode(code) || s?.name?.trim() || code;
  };
}

/** Hậu tố nguồn của mã lô "54m/26", "01mNLT/27" → "m"; "12/26" → "". Không khớp mẫu → "". */
export function suffixOfMaLo(maLo: string | null | undefined): string {
  const m = String(maLo || "").trim().match(/^\d+([^/\d][^/]*)?\/\d+$/);
  return nlBaseSuffix(m?.[1]).toLowerCase();
}

export function isThuMuaSuffix(suffix: string | null | undefined, suffixes: LotSuffixRow[]): boolean {
  return makeNguonResolver(suffixes)(suffix) === "Thu mua";
}

/** Ghi chú mặc định cho LÔ MỚI: hậu tố thu mua ⇒ "TM", ngược lại "". */
export function defaultLotNoteForMaLo(maLo: string | null | undefined, suffixes: LotSuffixRow[]): string {
  return isThuMuaSuffix(suffixOfMaLo(maLo), suffixes) ? THU_MUA_NOTE : "";
}

/**
 * Tự động suy diễn Mã nguồn gốc (`lots.ghi_chu`) theo thứ tự ưu tiên:
 *  1) Nguồn gốc của hồ Mủ nước (`latex_tanks.nguon_goc`) hoặc ngăn (`ngans.ghi_chu`);
 *  2) Hậu tố mã lô (`suffixes.nguon` / `suffixes.code`): M/TM ⇒ "TM", GC* ⇒ giữ mã GC*, TL ⇒ "TL", NT/CS ⇒ "";
 *  3) Mặc định "" (= Nông trường).
 */
export function resolveAutoOriginCode(input: {
  nganGhiChu?: string | null;
  tankNguonGoc?: string | null;
  maLo?: string | null;
  suffixes?: LotSuffixRow[];
}): string {
  // Lô ngoại lệ gom bành của nhiều ngăn / hồ ⇒ nguồn chỉ theo hậu tố
  if (nlLineOf(input.maLo)) input = { maLo: input.maLo, suffixes: input.suffixes };
  const fromTank = String(input.tankNguonGoc || "").trim();
  if (fromTank) {
    const u = fromTank.toUpperCase();
    return u === "NT" || u === "CS" ? "" : fromTank;
  }
  const fromNgan = String(input.nganGhiChu || "").trim();
  if (fromNgan) {
    const u = fromNgan.toUpperCase();
    return u === "NT" || u === "CS" ? "" : fromNgan;
  }
  const suffixes = input.suffixes || [];
  const suf = suffixOfMaLo(input.maLo);
  if (!suf) return "";
  const matched = suffixes.find((s) => (s.code || "").trim().toLowerCase() === suf);
  const rawNguon = (matched?.nguon || "").trim();
  const upperNguon = rawNguon.toUpperCase();
  if (upperNguon === "NT" || upperNguon === "CS") return "";
  if (upperNguon === "M" || upperNguon === "TM") return THU_MUA_NOTE;
  if (upperNguon.startsWith("GC") || upperNguon === "TL") return rawNguon;
  const upperSuf = suf.toUpperCase();
  if (upperSuf === "NT" || upperSuf === "CS") return "";
  if (upperSuf === "M" || upperSuf === "TM") return THU_MUA_NOTE;
  if (upperSuf.startsWith("GC") || upperSuf === "TL") return upperSuf;
  return defaultLotNoteForMaLo(input.maLo, suffixes);
}

/** GĐ5 F09 — mã nguồn ngắn từ nhãn makeNguonResolver / ProductionCumulativeRow.nguon ("Chế biến" = hàng công ty). */
export function nguonShortCode(label: string | null | undefined): string {
  const v = (label || "").trim();
  if (v === "Công ty" || v === "Chế biến") return "NT";
  if (v === "Thu mua") return "TM";
  if (v === "Gia công") return "GC";
  if (v === "Thanh lý") return "TL";
  return v || "NT";
}

// ─── Hậu tố mã lô của HỒ Mủ nước (sau test 2026-12-13): khoá theo (nhóm nguồn hồ, chứng nhận hồ) ───
export type SuffixWithCert = { code: string | null; name?: string | null; nguon: string | null; chung_nhan?: string | null }
export type TankSuffixResult = { ok: true; code: string; name: string } | { ok: false; reason: string }

const normCert = (v: string | null | undefined) => String(v || "").trim().toUpperCase().replace(/\s+/g, " ")
const isNonCert = (v: string | null | undefined) => {
  const c = normCert(v)
  return !c || c === "KHÔNG" || c === "KHONG" || c.startsWith("NON")
}

/**
 * Hậu tố bắt buộc cho lô làm từ hồ: Mã nguồn gốc hồ TM… ⇒ hậu tố nguồn TM / Thu mua; GC… ⇒ hậu tố có mã = mã nguồn gốc
 * (vd GCTPK ⇒ gctpk); còn lại (Nông trường) ⇒ hậu tố nguồn NT có chứng nhận khớp chứng nhận hồ (PEFC CS ⇒ cs,
 * Non PEFC / Không ⇒ hậu tố NT không chứng nhận). 0 hoặc ≥ 2 mã khác nhau ⇒ lỗi (cấu hình Cài đặt → Danh mục → Hậu tố lô).
 */
export function resolveTankSuffix(nguonGoc: string | null | undefined, chungNhan: string | null | undefined, suffixes: SuffixWithCert[]): TankSuffixResult {
  const ng = String(nguonGoc || "").trim().toUpperCase()
  const nguonOf = (s: SuffixWithCert) => String(s.nguon || "").trim().toUpperCase()
  let hits: SuffixWithCert[]
  let what: string
  if (ng.startsWith("TM")) {
    hits = suffixes.filter((s) => ["TM", "M", "THU MUA"].includes(nguonOf(s)))
    what = "Thu mua"
  } else if (ng.startsWith("GC")) {
    hits = suffixes.filter((s) => String(s.code || "").trim().toUpperCase() === ng)
    what = `Gia công ${ng}`
  } else {
    const cert = chungNhan
    hits = suffixes.filter((s) => ["NT", "CS"].includes(nguonOf(s)) && (isNonCert(cert) ? isNonCert(s.chung_nhan) : normCert(s.chung_nhan) === normCert(cert)))
    what = `Nông trường · ${String(chungNhan || "").trim() || "không chứng nhận"}`
  }
  const codes = [...new Set(hits.map((s) => String(s.code ?? "").trim().toLowerCase()))]
  if (codes.length === 1) {
    const hit = hits.find((s) => String(s.code ?? "").trim().toLowerCase() === codes[0])
    return { ok: true, code: codes[0], name: String(hit?.name || "") }
  }
  if (codes.length === 0) return { ok: false, reason: `Chưa có hậu tố lô cho ${what} — thêm ở Cài đặt → Danh mục → Hậu tố lô.` }
  return { ok: false, reason: `Có ${codes.length} hậu tố lô cùng ứng với ${what} (${codes.map((c) => c || "trống").join(", ")}) — sửa Cài đặt → Danh mục → Hậu tố lô cho chỉ còn 1.` }
}
