import { NextRequest, NextResponse } from "next/server"
import { requireAuthUser, supabaseAdmin } from "@/app/api/account/_lib/security"

export const dynamic = "force-dynamic"

// "Hồ sơ tôi có tên trong luồng ký" (mọi trạng thái ký, kể cả đã ký xong) — phục vụ lọc danh sách
// "Của tôi" (GĐ9). Trả về ban_ghi_id của các yêu cầu ký chưa huỷ.
//
// Service role vì RLS `yeu_cau_ky_select` không bảo đảm người ký đọc được mọi yêu cầu cũ; chỉ trả id
// bản ghi của CHÍNH người gọi, factory lấy từ profile (không tin client).

const CHUNK = 200

export async function GET(req: NextRequest) {
  try {
    const authUser = await requireAuthUser(req)
    const modun = req.nextUrl.searchParams.get("modun")

    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("factory_id")
      .eq("id", authUser.id)
      .single()
    const factoryId = profile?.factory_id as string | undefined
    if (!factoryId) {
      return NextResponse.json({ error: "Tài khoản chưa gán nhà máy" }, { status: 403 })
    }

    const yeuCauIds = new Set<string>()
    const PAGE = 1000
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabaseAdmin
        .from("nguoi_ky")
        .select("yeu_cau_id")
        .eq("user_id", authUser.id)
        .eq("factory_id", factoryId)
        .order("yeu_cau_id", { ascending: true })
        .range(from, from + PAGE - 1)
      if (error) throw error
      for (const r of (data || []) as { yeu_cau_id: string }[]) yeuCauIds.add(r.yeu_cau_id)
      if (!data || data.length < PAGE) break
    }

    const banGhiIds = new Set<string>()
    const ids = [...yeuCauIds]
    for (let i = 0; i < ids.length; i += CHUNK) {
      let q = supabaseAdmin
        .from("yeu_cau_ky")
        .select("ban_ghi_id")
        .in("id", ids.slice(i, i + CHUNK))
        .eq("factory_id", factoryId)
        .neq("trang_thai", "huy")
      if (modun) q = q.eq("modun", modun)
      const { data, error } = await q
      if (error) throw error
      for (const r of (data || []) as { ban_ghi_id: string | null }[]) {
        if (r.ban_ghi_id) banGhiIds.add(r.ban_ghi_id)
      }
    }

    return NextResponse.json({ banGhiIds: [...banGhiIds] })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Lỗi server" }, { status: 400 })
  }
}
