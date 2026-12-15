import { NextRequest, NextResponse } from "next/server"
import * as XLSX from "xlsx"
import { requireAuthUser, supabaseAdmin } from "@/app/api/account/_lib/security"
import {
  normalizeVehicleBase,
  parseDoiOrDoiNho,
  type AddedWeightRow,
} from "@/lib/output-reconcile"

export const dynamic = "force-dynamic"

const PRIMARY_MODEL = process.env.GEMINI_ASSISTANT_MODEL || "gemini-2.5-flash"
const FALLBACK_MODEL = "gemini-2.5-flash-lite"
const GEMINI_TIMEOUT_MS = 28_000
const MAX_IMAGES = 10

function toNum(v: unknown): number {
  if (v === null || v === undefined || v === "") return 0
  const n = parseFloat(String(v).replace(/\s/g, "").replace(/,/g, "."))
  return isNaN(n) ? 0 : Math.round(n * 100) / 100
}

function normalizeDateToken(raw: unknown): string {
  if (typeof raw === "number" && raw > 1000) {
    const utcDays = Math.floor(raw - 25569)
    const d = new Date(utcDays * 86400 * 1000)
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10)
  }
  const s = String(raw ?? "").trim()
  if (!s) return ""
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`
  const vn = s.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/)
  if (vn) return `${vn[3]}-${vn[2].padStart(2, "0")}-${vn[1].padStart(2, "0")}`
  return ""
}

function parseAddedExcel(buffer: Buffer): { detectedDate: string; rows: AddedWeightRow[] } {
  const wb = XLSX.read(buffer, { type: "buffer" })
  const ws = wb.Sheets[wb.SheetNames[0]]
  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" })

  // Tìm dòng tiêu đề có cột Xe & Đội
  let headerIdx = -1
  for (let i = 0; i < Math.min(12, grid.length); i++) {
    const line = (grid[i] || []).map((c) => String(c ?? "").trim().toLowerCase())
    if (line.some((c) => c === "xe" || c.includes("số xe")) && line.some((c) => c.includes("đội"))) {
      headerIdx = i
      break
    }
  }
  if (headerIdx === -1) return { detectedDate: "", rows: [] }

  const groupRow = headerIdx > 0 ? (grid[headerIdx - 1] || []).map((c) => String(c ?? "").trim().toLowerCase()) : []
  const colRow = (grid[headerIdx] || []).map((c) => String(c ?? "").trim().toLowerCase())

  // Carry-forward merged group header ("số thực tế cân tại đội" vs "số thêm vô")
  let currentGroup = ""
  const colGroups = colRow.map((_, idx) => {
    const g = groupRow[idx] || ""
    if (g) currentGroup = g
    return currentGroup
  })

  const colNgay = colRow.findIndex((c) => c.includes("ngày"))
  const colXe = colRow.findIndex((c) => c === "xe" || c.includes("số xe"))
  const colDoi = colRow.findIndex((c) => c.includes("đội"))

  const findMatCols = (groupKeyword: string) => {
    const out = { mn: -1, ct: -1, dct: -1, dkt: -1, dt: -1 }
    colRow.forEach((c, idx) => {
      const g = colGroups[idx] || ""
      if (groupKeyword && !g.includes(groupKeyword)) return
      if (c.includes("nước")) out.mn = idx
      else if (c.includes("đông chén")) out.dct = idx
      else if (c.includes("đông khối")) out.dkt = idx
      else if (c.includes("chén")) out.ct = idx
      else if (c.includes("dây")) out.dt = idx
    })
    return out
  }

  let addCols = findMatCols("thêm")
  if (Object.values(addCols).every((v) => v === -1)) {
    // Fallback nếu file Excel chỉ có cột thêm vô mà không có header tầng trên
    addCols = findMatCols("")
  }
  const refCols = findMatCols("thực tế")

  let lastDate = ""
  const results: AddedWeightRow[] = []

  for (let i = headerIdx + 1; i < grid.length; i++) {
    const r = grid[i] || []
    const rawXe = colXe >= 0 ? String(r[colXe] ?? "").trim() : ""
    const rawDoi = colDoi >= 0 ? String(r[colDoi] ?? "").trim() : ""
    const dStr = colNgay >= 0 ? normalizeDateToken(r[colNgay]) : ""
    if (dStr) lastDate = dStr

    if (!rawXe) continue
    const base_xe = normalizeVehicleBase(rawXe)
    const { doi, doi_nho } = parseDoiOrDoiNho(rawDoi)

    const add_mn_tuoi = addCols.mn >= 0 ? toNum(r[addCols.mn]) : 0
    const add_ct_tuoi = addCols.ct >= 0 ? toNum(r[addCols.ct]) : 0
    const add_dct_tuoi = addCols.dct >= 0 ? toNum(r[addCols.dct]) : 0
    const add_dkt_tuoi = addCols.dkt >= 0 ? toNum(r[addCols.dkt]) : 0
    const add_dt_tuoi = addCols.dt >= 0 ? toNum(r[addCols.dt]) : 0

    results.push({
      id: `excel_${i}_${Date.now()}`,
      ngay: lastDate,
      raw_xe: rawXe,
      base_xe,
      doi_raw: rawDoi,
      doi,
      doi_nho,
      ref_dct_tuoi: refCols.dct >= 0 ? toNum(r[refCols.dct]) : 0,
      ref_dt_tuoi: refCols.dt >= 0 ? toNum(r[refCols.dt]) : 0,
      add_mn_tuoi,
      add_ct_tuoi,
      add_dct_tuoi,
      add_dkt_tuoi,
      add_dt_tuoi,
      source: "excel",
    })
  }

  return { detectedDate: lastDate, rows: results }
}

async function callGeminiExtractAdded(
  apiKey: string,
  images: Array<{ mimeType: string; data: string }>,
): Promise<{ detectedDate: string; rows: AddedWeightRow[] }> {
  const prompt = `Bạn là bộ bóc tách dữ liệu bảng "Số thêm vô" từ ảnh chụp bảng cân mủ cao su của phòng QLCL.
Mỗi ảnh có thể gồm nhiều dòng với các cột: Ngày | XE | Đội | Số thực tế cân tại đội (Mủ đông chén, Mủ dây, ...) | Số thêm vô (Mủ đông chén, Mủ dây, ...).

Yêu cầu BẮT BUỘC:
1. Bóc tách TẤT CẢ các dòng xuất hiện trong tất cả các ảnh theo đúng thứ tự từ trên xuống dưới.
2. Cột "Đội": giữ NGUYÊN VĂN chuỗi hiển thị trong ảnh (ví dụ: "1", "2", "3,4", "7,5", "10"). KHÔNG tự làm tròn "3,4" thành "3" hay "7,5" thành "7".
3. Cột "XE": giữ nguyên mã xe (ví dụ: "18A", "8B", "7B", "2A").
4. Phân biệt rõ 2 nhóm cột:
   - "Số thực tế cân tại đội" -> ref_dct_tuoi, ref_dt_tuoi
   - "Số thêm vô" -> add_mn_tuoi, add_ct_tuoi, add_dct_tuoi, add_dkt_tuoi, add_dt_tuoi (ô trống = 0).
5. Cột Ngày: nếu dòng dưới để trống ngày thì kế thừa ngày ở dòng trên cùng bảng; chuẩn hóa dạng YYYY-MM-DD (nếu ảnh ghi 7/12/2026 thì trả "2026-12-07").

Chỉ trả về JSON hợp lệ theo đúng cấu trúc:
{
  "detectedDate": "YYYY-MM-DD hoặc rỗng",
  "rows": [
    {
      "ngay": "YYYY-MM-DD hoặc rỗng",
      "xe": "18A",
      "doi": "3,4",
      "ref_dct_tuoi": 0,
      "ref_dt_tuoi": 0,
      "add_mn_tuoi": 0,
      "add_ct_tuoi": 0,
      "add_dct_tuoi": 480,
      "add_dkt_tuoi": 0,
      "add_dt_tuoi": 0
    }
  ]
}`

  const parts: Array<Record<string, unknown>> = [{ text: prompt }]
  for (const img of images) {
    parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } })
  }

  const invokeModel = async (model: string) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS)
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts }],
            generationConfig: {
              temperature: 0,
              responseMimeType: "application/json",
            },
          }),
          signal: controller.signal,
        },
      )
      const json = await res.json()
      if (!res.ok) {
        throw new Error(json?.error?.message || `Gemini HTTP ${res.status}`)
      }
      const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || ""
      return JSON.parse(text) as {
        detectedDate?: string
        rows?: Array<Record<string, unknown>>
      }
    } finally {
      clearTimeout(timer)
    }
  }

  let parsed: { detectedDate?: string; rows?: Array<Record<string, unknown>> }
  try {
    parsed = await invokeModel(PRIMARY_MODEL)
  } catch {
    parsed = await invokeModel(FALLBACK_MODEL)
  }

  let lastDate = normalizeDateToken(parsed.detectedDate)
  const rawRows = Array.isArray(parsed.rows) ? parsed.rows : []
  const rows: AddedWeightRow[] = rawRows
    .map((r, idx): AddedWeightRow | null => {
      const rawXe = String(r.xe ?? "").trim()
      if (!rawXe) return null
      const base_xe = normalizeVehicleBase(rawXe)
      const doiRaw = String(r.doi ?? "").trim()
      const { doi, doi_nho } = parseDoiOrDoiNho(doiRaw)
      const rowDate = normalizeDateToken(r.ngay) || lastDate
      if (rowDate) lastDate = rowDate
      return {
        id: `ocr_${Date.now()}_${idx}`,
        ngay: rowDate,
        raw_xe: rawXe,
        base_xe,
        doi_raw: doiRaw,
        doi,
        doi_nho,
        ref_dct_tuoi: toNum(r.ref_dct_tuoi),
        ref_dt_tuoi: toNum(r.ref_dt_tuoi),
        add_mn_tuoi: toNum(r.add_mn_tuoi),
        add_ct_tuoi: toNum(r.add_ct_tuoi),
        add_dct_tuoi: toNum(r.add_dct_tuoi),
        add_dkt_tuoi: toNum(r.add_dkt_tuoi),
        add_dt_tuoi: toNum(r.add_dt_tuoi),
        source: "ocr",
      }
    })
    .filter((x): x is AddedWeightRow => x !== null)

  return { detectedDate: lastDate, rows }
}

export async function POST(req: NextRequest) {
  try {
    const authUser = await requireAuthUser(req)

    const { data: profile, error: profileErr } = await supabaseAdmin
      .from("profiles")
      .select("id, role, factory_id")
      .eq("id", authUser.id)
      .single()

    if (profileErr || !profile) {
      return NextResponse.json({ success: false, error: "Không tìm thấy hồ sơ người dùng" }, { status: 401 })
    }

    if (profile.role !== "admin") {
      const { data: userPerms } = await supabaseAdmin
        .from("user_permissions")
        .select("permission_code, granted")
        .eq("user_id", authUser.id)

      let hasPerm = false
      if (userPerms && userPerms.length > 0) {
        hasPerm = userPerms.some(
          (p: { permission_code: string; granted: boolean }) =>
            (p.permission_code === "output.tech_support" || p.permission_code === "output.import") &&
            p.granted === true,
        )
      } else {
        const { data: rolePerms } = await supabaseAdmin
          .from("role_permissions")
          .select("permission_code")
          .eq("role", profile.role)

        hasPerm = (rolePerms || []).some(
          (p: { permission_code: string }) =>
            p.permission_code === "output.tech_support" || p.permission_code === "output.import",
        )
      }

      if (!hasPerm) {
        return NextResponse.json(
          { success: false, error: "Bạn không có quyền đọc bảng số thêm vô" },
          { status: 403 },
        )
      }
    }

    const formData = await req.formData()
    const files = formData.getAll("files").filter((f): f is File => f instanceof File)
    if (files.length === 0) {
      const single = formData.get("file")
      if (single instanceof File) files.push(single)
    }

    if (files.length === 0) {
      return NextResponse.json({ success: false, error: "Chưa chọn ảnh hoặc file Excel" }, { status: 400 })
    }

    const excelFiles = files.filter((f) => /\.(xlsx|xls)$/i.test(f.name))
    const imageFiles = files.filter((f) => !/\.(xlsx|xls)$/i.test(f.name))

    const allRows: AddedWeightRow[] = []
    let detectedDate = ""

    for (const xf of excelFiles) {
      const buf = Buffer.from(await xf.arrayBuffer())
      const res = parseAddedExcel(buf)
      if (!detectedDate && res.detectedDate) detectedDate = res.detectedDate
      allRows.push(...res.rows)
    }

    if (imageFiles.length > 0) {
      if (imageFiles.length > MAX_IMAGES) {
        return NextResponse.json(
          { success: false, error: `Tối đa ${MAX_IMAGES} ảnh mỗi lần tải lên.` },
          { status: 400 },
        )
      }
      const apiKey = process.env.GEMINI_API_KEY || ""
      if (!apiKey) {
        return NextResponse.json(
          {
            success: false,
            error: "Máy chủ chưa cấu hình GEMINI_API_KEY để đọc ảnh. Vui lòng nhập tay trên lưới hoặc tải file Excel.",
          },
          { status: 500 },
        )
      }
      const images = await Promise.all(
        imageFiles.map(async (f) => ({
          mimeType: f.type && f.type.startsWith("image/") ? f.type : "image/jpeg",
          data: Buffer.from(await f.arrayBuffer()).toString("base64"),
        })),
      )
      const aiRes = await callGeminiExtractAdded(apiKey, images)
      if (!detectedDate && aiRes.detectedDate) detectedDate = aiRes.detectedDate
      allRows.push(...aiRes.rows)
    }

    return NextResponse.json({
      success: true,
      detectedDate,
      rows: allRows,
    })
  } catch (err) {
    console.error("Lỗi parse-added:", err)
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "Đã xảy ra lỗi khi bóc tách bảng Số thêm vô",
      },
      { status: 500 },
    )
  }
}
