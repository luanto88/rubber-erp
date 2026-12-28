"use server";

// Phiếu đo nhanh quét tem kiện: tra kiện + thùng, đồng bộ số thùng theo lò sấy. Quy tắc suy thùng: src/lib/dryer/sample-plan.ts.
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { assertProductAccess, resolveProductActor } from "@/app/dashboard/product/confirm/report-access";
import { resolveKienForConfirm } from "@/app/dashboard/product/confirm/actions";
import { bareCsr } from "@/lib/process-latest";
import { DRYER_LINE } from "@/lib/dryer/config";
import { exitedCount, lotKey, stripYear } from "@/lib/dryer/pacing";
import { samplesOfKien, type SampleKien } from "@/lib/dryer/sample-plan";
import { findSampleBox, loadOvenFacts, syncSamples, type BoxChange } from "@/lib/dryer/sample-server";

export type SampleBoxInfo = { nguon: "that" | "du_kien"; sessionId: string; box: number; thung: string; ca: string; ra: number | null };
export type MeasuredSample = { mau: number; po: number | null; mo: number | null };
export type SampleKienInfo = {
  loKey: string; maLo: string; lo: string; kien: SampleKien; csr: string; dayChuyen: string; perKien: number | null;
  ngan: { id: string; ma_ngan: string; ten_ngan: string; ngay_bd: string } | null;
  /** Thùng theo số mẫu; Mủ nước / không suy được ⇒ không có */
  boxes: Record<number, SampleBoxInfo>;
  measured: MeasuredSample[];
};
export type SampleLookup = { ok: true; info: SampleKienInfo } | { ok: false; error: string; choices?: string[] };

const message = (e: unknown, d: string) => (e instanceof Error ? e.message : d);

export async function lookupSampleKien(token: string | null, factoryId: string, p: { maLo: string; kien: SampleKien; csr?: string | null }): Promise<SampleLookup> {
  try {
    await assertProductAccess(token, factoryId, ["process.create", "process.edit"], "lập phiếu đo nhanh");
    const k = await resolveKienForConfirm(factoryId, p.maLo, p.kien, p.csr);
    if (k.status === "ambiguous") {
      return { ok: false, error: `Mã ${p.maLo} có ở nhiều chủng loại.`, choices: (k.ambiguousCandidates ?? []).map((c) => c.loaiCsr) };
    }
    if (k.status === "not_found" || !k.loaiCsr || !k.dayChuyen) return { ok: false, error: `Không tìm thấy lô ${p.maLo} trong hệ thống.` };
    const db = getSupabaseAdmin();
    const loKey = lotKey(k.loaiCsr, k.maLo);
    const inOven = k.dayChuyen === DRYER_LINE && !!k.maxPerKien;
    const [nganR, oldR, facts] = await Promise.all([
      k.nganId ? db.from("ngans").select("id, ma_ngan, ten_ngan, ngay_bd").eq("factory_id", factoryId).eq("id", k.nganId).maybeSingle() : null,
      db.from("quick_measurement_rows").select("mau_so, ket_qua").eq("factory_id", factoryId).eq("lo_key", loKey).order("do_luc").limit(200),
      inOven ? loadOvenFacts(db, factoryId, [loKey]) : null,
    ]);
    if (oldR.error) throw new Error(/lo_key/.test(oldR.error.message) ? "Chưa bật quét tem — cần chạy migration 20261287." : oldR.error.message);
    const boxes: SampleKienInfo["boxes"] = {};
    if (facts) {
      const now = Date.now();
      const ex = facts.oven ? exitedCount(facts.oven.st, now) : 0;
      for (const { mau } of samplesOfKien(p.kien, k.maxPerKien)) {
        const x = findSampleBox(facts, { key: loKey, kien: p.kien, mau, perKien: k.maxPerKien!, forecast: k.status !== "produced" }, now);
        if (x) boxes[mau] = { nguon: x.nguon, sessionId: x.at.sessionId, box: x.at.box, thung: String(x.at.so), ca: x.at.ca, ra: x.at.ra };
        // Không nối được với kiện nào ở lò ⇒ gợi ý thùng vừa ra
        else if (facts.oven && k.status !== "produced" && ex > facts.oven.st.base) {
          boxes[mau] = { nguon: "du_kien", sessionId: facts.oven.id, box: ex, thung: String(ex - facts.oven.st.base), ca: facts.oven.st.ca, ra: null };
        }
      }
    }
    const num = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
    return {
      ok: true,
      info: {
        loKey, maLo: k.maLo, lo: stripYear(k.maLo), kien: p.kien, csr: bareCsr(k.loaiCsr), dayChuyen: k.dayChuyen, perKien: k.maxPerKien,
        ngan: (nganR?.data as SampleKienInfo["ngan"]) ?? null, boxes,
        measured: ((oldR.data ?? []) as { mau_so: number; ket_qua: Record<string, unknown> | null }[])
          .map((r) => ({ mau: r.mau_so, po: num(r.ket_qua?.Po), mo: num(r.ket_qua?.Mo) })),
      },
    };
  } catch (e) {
    return { ok: false, error: message(e, "Không tra được kiện.") };
  }
}

/** Tính lại số thùng theo lò. `useReal` (đưa dòng sửa tay về thùng thật): người tạo phiếu có quyền sửa, hoặc quản trị viên. */
export async function syncSampleBoxes(
  token: string | null, factoryId: string, p: { sheetId?: string; useReal?: string[] } = {},
): Promise<{ ok: true; changes: BoxChange[] } | { ok: false; error: string }> {
  try {
    await assertProductAccess(token, factoryId, ["process.view", "process.create", "process.edit"], "xem phiếu đo nhanh");
    const db = getSupabaseAdmin();
    if (p.useReal?.length) {
      const { userId, isAdmin } = await resolveProductActor(token, factoryId);
      if (!isAdmin) {
        await assertProductAccess(token, factoryId, ["process.edit"], "sửa phiếu đo nhanh");
        const { data } = await db.from("quick_measurements").select("created_by").eq("factory_id", factoryId).eq("id", p.sheetId ?? "").maybeSingle();
        if (!data || data.created_by !== userId) throw new Error("Chỉ người tạo phiếu hoặc quản trị viên đổi được dòng sửa tay.");
      } else if (!p.sheetId) throw new Error("Thiếu phiếu.");
    }
    return { ok: true, changes: await syncSamples(db, factoryId, p) };
  } catch (e) {
    return { ok: false, error: message(e, "Không đồng bộ được số thùng.") };
  }
}
