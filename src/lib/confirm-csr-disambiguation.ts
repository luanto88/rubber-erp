// Logic thuần phân giải trùng mã lô (ma_lo) giữa nhiều chủng loại CSR (sau migration 20261263).
// Không dùng import alias `@/` để script kiểm thử `node --experimental-strip-types` chạy trực tiếp được.

export type DisambiguationStatus =
  | "predicted"
  | "partial"
  | "partial_kien"
  | "drafted_full"
  | "produced"
  | "ambiguous"
  | "not_found"
  | "offline_unknown";

export type AmbiguousCsrCandidate = {
  loaiCsr: string;
  status: DisambiguationStatus;
  nganMa: string | null;
  dayChuyen: string | null;
};

export type DisambiguationCandidate = {
  status: DisambiguationStatus;
  loaiCsr: string | null;
  nganMa: string | null;
  dayChuyen: string | null;
};

/** Khóa duy nhất (loai_csr, ma_lo) dùng cho gói offline — tránh 2 chủng loại trùng ma_lo ghi đè nhau. */
export function makeOfflineSourceKey(loaiCsr: string | null | undefined, maLo: string): string {
  const csr = (loaiCsr || "").trim().toUpperCase();
  const code = maLo.trim().toLowerCase();
  return csr ? `${csr}::${code}` : code;
}

export function isActionableConfirmStatus(status: DisambiguationStatus): boolean {
  return status === "predicted" || status === "partial" || status === "partial_kien";
}

/**
 * Chọn kết quả tra cứu khi QR không mang `&csr=` nhưng cùng `ma_lo` tồn tại ở nhiều chủng loại CSR.
 * - Nếu chỉ có đúng 1 chủng loại còn quét được (predicted / partial / partial_kien) ⇒ tự chọn chủng loại đó
 *   (ví dụ: CSR10 1cs/26 đã hoàn thành, CSRCV60 1cs/26 đang dự kiến ⇒ tự mở CSRCV60).
 * - Nếu ≥ 2 chủng loại đều còn quét được ⇒ trả trạng thái "ambiguous" để người dùng chọn đúng chủng loại.
 * - Nếu tất cả đều đã hoàn thành / đủ nháp ⇒ ưu tiên drafted_full rồi đến bản ghi đầu tiên.
 */
export function pickCsrCandidate<T extends DisambiguationCandidate>(
  candidates: T[],
  buildNotFound: () => T,
  buildAmbiguous: (ambiguousCandidates: AmbiguousCsrCandidate[]) => T,
): T {
  const valid = candidates.filter((c) => c.status !== "not_found");
  if (valid.length === 0) return buildNotFound();
  if (valid.length === 1) return valid[0];

  const actionable = valid.filter((c) => isActionableConfirmStatus(c.status));
  if (actionable.length === 1) return actionable[0];
  if (actionable.length > 1) {
    return buildAmbiguous(
      actionable.map((c) => ({
        loaiCsr: c.loaiCsr || "",
        status: c.status,
        nganMa: c.nganMa,
        dayChuyen: c.dayChuyen,
      })),
    );
  }

  return valid.find((c) => c.status === "drafted_full") || valid[0];
}
