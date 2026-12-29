import { NextRequest, NextResponse } from "next/server"
import { isoAuthErrorStatus, resolveIsoActor } from "@/app/api/iso/_lib/iso-actor"
import {
  executeAssistantTool,
  getFunctionDeclarationsForActor,
  getTodayVN,
  loadAssistantActorContext,
  type AssistantActorContext,
} from "@/lib/ai/doc-assistant-tools"
import type {
  AssistantCard,
  AssistantDownloadAction,
  AssistantExcelAction,
  AssistantHistoryTurn,
  AssistantModule,
  AssistantQuickAction,
  DocAssistantRequest,
  DocAssistantResponse,
} from "@/lib/ai/doc-assistant-types"

export const dynamic = "force-dynamic"

const PRIMARY_MODEL = process.env.GEMINI_ASSISTANT_MODEL || "gemini-2.5-flash"
const FALLBACK_MODEL = "gemini-2.5-flash-lite"
const GEMINI_TIMEOUT_MS = 20_000
const MAX_TOOL_ROUNDS = 3
const MAX_HISTORY_TURNS = 6
const MAX_MESSAGE_LEN = 1000
const MAX_AUDIO_BYTES = 2 * 1024 * 1024 // 2 MB

// Rate-limit nhẹ theo userId: tối đa 20 lượt / phút
const RATE_WINDOW_MS = 60_000
const RATE_LIMIT_MAX = 20
const rateBuckets = new Map<string, number[]>()

function checkRateLimit(userId: string): boolean {
  const now = Date.now()
  const cutoff = now - RATE_WINDOW_MS
  const list = (rateBuckets.get(userId) || []).filter((t) => t > cutoff)
  if (list.length >= RATE_LIMIT_MAX) {
    rateBuckets.set(userId, list)
    return false
  }
  list.push(now)
  rateBuckets.set(userId, list)
  if (rateBuckets.size > 500) {
    for (const [k, v] of rateBuckets.entries()) {
      if (v.every((t) => t <= cutoff)) rateBuckets.delete(k)
    }
  }
  return true
}

type GeminiPart = {
  text?: string
  inlineData?: { mimeType: string; data: string }
  functionCall?: { name: string; args?: Record<string, unknown> }
  functionResponse?: { name: string; response: Record<string, unknown> }
}

type GeminiContent = {
  role: "user" | "model"
  parts: GeminiPart[]
}

type GeminiGenerateResponse = {
  candidates?: Array<{
    content?: {
      role?: string
      parts?: GeminiPart[]
    }
  }>
  error?: { message?: string; code?: number }
}

function resolveAllowedModuleForActor(
  ctx: AssistantActorContext,
  requested: AssistantModule | undefined,
): AssistantModule {
  const allowed: AssistantModule[] = []
  if (ctx.canIsoView) allowed.push("iso")
  if (ctx.canDocsView) allowed.push("documents")
  if (ctx.canMaintenanceView || ctx.canMaintenanceQrLookup) allowed.push("maintenance")
  if (ctx.canInventoryView) allowed.push("inventory")
  if (ctx.canOutputView) allowed.push("output")
  if (ctx.canStorageView) allowed.push("storage")
  if (ctx.canProductView) allowed.push("product")
  if (ctx.canWarehouseView) allowed.push("warehouse")
  if (ctx.canExportView) allowed.push("export")
  if (ctx.canDispatchView) allowed.push("dispatch")
  if (ctx.canPurchaseView) allowed.push("purchase")
  if (ctx.canQualityView) allowed.push("quality")
  if (ctx.canProcessView) allowed.push("process")
  if (ctx.canNormsView) allowed.push("norms")
  if (ctx.canAttendanceView) allowed.push("attendance")
  if (ctx.canKpiView) allowed.push("kpi")
  if (ctx.canMapView || ctx.canEudrView) allowed.push("eudr")
  if (ctx.canNotesView) allowed.push("notes")

  if (requested && allowed.includes(requested)) return requested
  return allowed[0] || "notes"
}

function buildSystemInstruction(ctx: AssistantActorContext, moduleName: AssistantModule, hasAudio: boolean): string {
  const todayVN = getTodayVN()
  const displayName = ctx.userFullName || ctx.userUsername || "Nhân viên"
  const deptLines = ctx.departments.map((d) => `${d.code}: ${d.name}`).join("; ")
  const productParts = [
    ctx.canProductView ? (ctx.canQualityView ? "Lô thành phẩm + KQKN" : "Lô thành phẩm") : null,
    ctx.canWarehouseView ? "Tồn kho thành phẩm theo chủng loại & dãy/ô" : null,
    ctx.canExportView ? "Đơn hàng xuất kho & khách hàng" : null,
    ctx.canProductView ? "Truy xuất nguồn gốc 360° theo mã lô" : null,
    ctx.canProductView ? "Lò sấy Mủ tạp đang chạy thế nào, kiện nào ở thùng nào" : null,
  ]
    .filter(Boolean)
    .join(", ")

  const allowedDomains = [
    ctx.canIsoView ? "ISO (Tài liệu ISO, Hồ sơ thực hiện, Tài liệu hệ thống F01/F02/F09/F11/F12, Phân phối ISO)" : null,
    ctx.canDocsView ? "Văn bản nội bộ (Văn bản, Phân phối văn bản)" : null,
    ctx.canMaintenanceView || ctx.canMaintenanceQrLookup
      ? ctx.canMaintenanceCost
        ? "Bảo trì (Vật tư đã thay theo thiết bị/xe, Biên bản sửa chữa/bảo dưỡng, Tổng hợp chi phí bảo trì)"
        : "Bảo trì (Vật tư đã thay theo thiết bị/xe, Biên bản sửa chữa/bảo dưỡng — KHÔNG có quyền xem giá/chi phí)"
      : null,
    ctx.canInventoryView
      ? "Quản lý kho (Tổng hợp sử dụng dầu/hóa chất/vật tư theo Mẫu 12B/55-BC có gộp lịch sử, Tồn kho hiện tại & hạn sử dụng lô, Phiếu nhập/xuất/chuyển kho)"
      : null,
    ctx.canOutputView || ctx.canStorageView
      ? [
          ctx.canOutputView ? "Sản lượng thu nhận 5 loại mủ tươi/DRC/khô" : null,
          ctx.canStorageView ? "Trạng thái ngăn lưu & hồ mủ nước, Đối chiếu tỷ lệ Thành phẩm/Nguyên liệu khô" : null,
        ]
          .filter(Boolean)
          .join(", ")
          .replace(/^/, "Nguyên liệu (") + ")"
      : null,
    productParts ? `Thành phẩm, Kho TP & Xuất kho (${productParts})` : null,
    ctx.canDispatchView
      ? "Điều xe (Kế hoạch điều xe nhận mủ theo ngày/xe/tài xế/đội/dây chuyền, tiến độ ghép sản lượng, Danh mục xe & tài xế chính/phụ)"
      : null,
    ctx.canPurchaseView
      ? ctx.canMaintenanceCost || ctx.actor.isAdmin
        ? "Đề nghị mua vật tư (Danh sách phiếu ĐNMVT / gia công ngoài, Theo dõi vật tư đang mua chưa giao đủ & chặn biên bản bảo trì)"
        : "Đề nghị mua vật tư (Danh sách phiếu ĐNMVT / gia công ngoài, Theo dõi vật tư đang mua chưa giao đủ — khóa giá với phiếu không phải chủ phiếu)"
      : null,
    ctx.canQualityView
      ? "Chất lượng chuyên sâu (Thống kê tỷ lệ Đạt/Không đạt %, giá trị TB 8 chỉ tiêu cơ lý hóa, chỉ tiêu rớt nhiều nhất, chi tiết KQKN từng lô/ngày)"
      : null,
    ctx.canProcessView
      ? "Kiểm soát quá trình (Thông số kỹ thuật sấy/công suất đang áp dụng, Nhật ký đo nhanh Po/Mooney/Màu sắc & điểm vượt ngưỡng)"
      : null,
    ctx.canNormsView
      ? "Định mức KTKT (Đối soát định mức cho phép với tiêu hao thực tế hóa chất/vật tư/dầu/điện/nước, tỷ lệ vượt/tiết kiệm %)"
      : null,
    ctx.canAttendanceView
      ? ctx.canAttendanceAll
        ? "Chấm công (Bảng công theo ngày/tháng, ca đêm, sổ phép thưởng & lịch sử nghỉ — toàn nhà máy)"
        : "Chấm công (Bảng công cá nhân, ca đêm, sổ phép thưởng & lịch sử nghỉ — CHỈ dữ liệu của chính người dùng)"
      : null,
    ctx.canKpiView
      ? ctx.canKpiViewAll
        ? "Công việc & KPI (Giao việc, tiến độ quá hạn, bảng điểm KPI tháng & điều chỉnh/khiếu nại — toàn nhà máy)"
        : "Công việc & KPI (Giao việc, tiến độ quá hạn, bảng điểm KPI tháng — phạm vi cá nhân / phòng ban phụ trách)"
      : null,
    ctx.canMapView || ctx.canEudrView
      ? ctx.canEudrView && ctx.canExportView
        ? "Bản đồ lô & EUDR (Danh mục lô vườn cao su, diện tích, giống, năm trồng & Truy xuất chuỗi EUDR đầy đủ cho đơn hàng xuất khẩu)"
        : "Bản đồ lô (Danh mục lô vườn cao su, diện tích, giống, năm trồng theo đội)"
      : null,
    ctx.canNotesView
      ? "Ghi chú nhanh (Tra cứu ghi chú cá nhân do người dùng tạo hoặc được chia sẻ trực tiếp)"
      : null,
  ]
    .filter(Boolean)
    .join("; ")

  const guide3eParts = [
    ctx.canProductView ? "hỏi danh sách/tổng lô thành phẩm -> gọi `query_finished_lots`" : null,
    ctx.canWarehouseView || ctx.canProductView
      ? "hỏi tồn kho thành phẩm hiện tại -> gọi `query_finished_warehouse`"
      : null,
    ctx.canExportView ? "hỏi đơn hàng xuất kho/khách hàng -> gọi `query_export_orders`" : null,
    ctx.canProductView
      ? "hỏi truy xuất nguồn gốc 1 mã lô cụ thể -> gọi `query_lot_traceability`"
      : null,
    ctx.canProductView
      ? "hỏi về lò sấy (đang chạy hay dừng, ca nào, thùng sắp ra, ngưng bao lâu vì sao, ca ra mấy thùng) hoặc 1 kiện đang ở đâu / mấy giờ ra lò -> gọi `query_dryer_status` (chỉ xem được, KHÔNG dừng / chạy / sửa lò được; người dùng muốn điều khiển thì mời mở màn Lò sấy)"
      : null,
  ]
    .filter(Boolean)
    .join("; ")

  const guide3fParts = [
    ctx.canDispatchView
      ? "hỏi số chuyến xe điều đi nhận mủ, chuyến chưa có sản lượng, trạng thái duyệt điều xe -> gọi `query_dispatch_plan`; hỏi danh sách xe, biển số, tài xế chính/phụ -> gọi `query_dispatch_vehicles`"
      : null,
    ctx.canPurchaseView
      ? "hỏi danh sách/đếm phiếu đề nghị mua vật tư hoặc gia công ngoài -> gọi `query_purchase_requests`; hỏi vật tư đang mua nhưng chưa giao đủ hàng, quá hạn cần hàng hoặc đang chặn ký biên bản bảo trì -> gọi `query_purchase_shortages`. Tuyệt đối KHÔNG tự đoán hay nhắc giá tiền khi công cụ trả `canSeePrice=false`"
      : null,
  ]
    .filter(Boolean)
    .join("; ")

  const guide3gParts = [
    ctx.canQualityView
      ? "hỏi tỷ lệ đạt %, chỉ tiêu hay bị rớt, giá trị TB cơ lý hóa -> gọi `query_quality_analytics`; hỏi chi tiết chỉ tiêu KQKN của 1 lô/PKN/ngày KN -> gọi `query_quality_lot_metrics`"
      : null,
    ctx.canProcessView
      ? "hỏi thông số sấy/công suất chuẩn hoặc nhật ký đo nhanh vượt ngưỡng -> gọi `query_process_measurements`"
      : null,
    ctx.canNormsView
      ? "hỏi đối soát định mức KTKT với tiêu hao thực tế (Acid Formic, dầu DO, điện, nước, bọc...) -> gọi `query_tech_norms_comparison`"
      : null,
  ]
    .filter(Boolean)
    .join("; ")

  const guide3hParts = [
    ctx.canAttendanceView
      ? "hỏi số ngày công, xếp loại A/B, ca đêm, trạng thái chốt công -> gọi `query_attendance_summary`; hỏi số ngày phép thưởng còn lại, lịch sử nghỉ phép -> gọi `query_attendance_leave` (hỏi cả công lẫn phép thì gọi đồng thời cả 2)"
      : null,
    ctx.canKpiView
      ? "hỏi danh sách công việc KPI, công việc quá hạn -> gọi `query_kpi_tasks`; hỏi điểm KPI tháng (A/B/C/D, hệ số chuyên cần, điều chỉnh/khiếu nại) -> gọi `query_kpi_scores`"
      : null,
  ]
    .filter(Boolean)
    .join("; ")

  const guide3iParts = [
    ctx.canMapView || ctx.canEudrView
      ? ctx.canEudrView && ctx.canExportView
        ? "hỏi thống kê/tra cứu lô vườn cao su, diện tích, giống, năm trồng theo đội -> gọi `query_forest_plots`; hỏi truy xuất chuỗi EUDR cho 1 đơn hàng xuất khẩu -> gọi `query_eudr_order_trace`"
        : "hỏi thống kê/tra cứu lô vườn cao su, diện tích, giống, năm trồng theo đội -> gọi `query_forest_plots`"
      : null,
    ctx.canNotesView
      ? "hỏi ghi chú vận hành cá nhân hoặc được chia sẻ -> gọi `query_operation_notes`"
      : null,
  ]
    .filter(Boolean)
    .join("; ")

  return [
    `Bạn là Trợ lý AI nội bộ chuyên tra cứu dữ liệu của ${ctx.factoryName}.`,
    `Người dùng hiện tại: ${displayName}. Hãy xưng hô tự nhiên, lịch sự và trả lời đúng phạm vi quyền của ${displayName}.`,
    `Ngày hiện tại (giờ Việt Nam, Asia/Ho_Chi_Minh): ${todayVN}.`,
    `Người dùng đang mở phân hệ: ${moduleName}.`,
    `Phạm vi dữ liệu người dùng có quyền truy cập: ${allowedDomains}.`,
    deptLines ? `Danh sách phòng ban đang hoạt động (Mã: Tên): ${deptLines}.` : "",
    ctx.canIsoView
      ? "Danh sách mã phiếu hệ thống ISO chuẩn: F01 (TKSX Mủ tạp), F02 (TKSX Mủ nước), F09 (Phiếu báo thành phẩm), F11 (Báo cáo lô/thành phẩm), F12 (Phiếu thành phẩm)."
      : "",
    "",
    "NGUYÊN TẮC BẮT BUỘC:",
    "1. KHÔNG BAO GIỜ tự bịa hoặc ước lượng số lượng, mã tài liệu, tên người hay trạng thái. Luôn gọi đúng công cụ (function call) để lấy dữ liệu thật từ DB.",
    "2. Quy đổi chính xác thời gian tiếng Việt sang YYYY-MM-DD dựa trên ngày hiện tại (VD: 'tháng 11 năm 2026' -> from_date='2026-11-01', to_date='2026-11-30'; 'quý 4' -> 'YYYY-10-01'..'YYYY-12-31').",
    "3. Phân biệt rõ 2 ý định xuất file: tải các file tài liệu gốc về máy ('tải file', 'download về máy', 'xuất zip') -> đặt wants_download=true; xuất bảng tổng hợp/danh sách ra Excel ('xuất excel', 'tạo file excel', 'tạo file tổng hợp', 'tạo bảng kê') -> đặt wants_export_excel=true.",
    ctx.canMaintenanceView || ctx.canMaintenanceQrLookup
      ? "3b. Với module Bảo trì: nếu người dùng hỏi vật tư đã thay cho 1 thiết bị/xe (VD 'máy cán 3 trục 1 mã MC-3T1') thì gọi `query_equipment_materials`; nếu hỏi danh sách/đếm biên bản sửa chữa/bảo dưỡng thì gọi `query_maintenance_records`; nếu hỏi tổng hợp chi phí và có công cụ `query_maintenance_cost_summary` thì gọi tool đó. Tuyệt đối KHÔNG tự ước lượng hay nhắc đơn giá/chi phí khi công cụ trả `canSeeCost=false`."
      : "",
    ctx.canInventoryView
      ? "3c. Với module Quản lý kho: nếu hỏi tổng hợp sử dụng/tiêu hao dầu, hóa chất, vật tư trong tháng/năm (VD 'Tổng hợp dầu sử dụng cho xe xúc sản xuất năm 2026') thì gọi `query_inventory_usage` (mặc định gộp DB thật + lịch sử và tự khớp cột Mẫu 12B/55-BC; khi hỏi cả năm đặt from_date='YYYY-01-01', to_date='YYYY-12-31', group_by='month'); nếu hỏi tồn kho, tồn dưới định mức, hoặc lô sắp hết hạn thì gọi `query_inventory_stock`; nếu hỏi danh sách/tìm phiếu nhập/xuất/chuyển kho thì gọi `query_inventory_documents`."
      : "",
    ctx.canOutputView || ctx.canStorageView
      ? `3d. Với module Nguyên liệu: ${[
          ctx.canOutputView
            ? "hỏi sản lượng mủ theo ngày/tháng/đội/xe -> gọi `query_raw_material_output` với mã loại mủ tương ứng (`mn`, `ct`, `dct`, `dkt`, `dt`, `all`)"
            : null,
          ctx.canStorageView
            ? "hỏi trạng thái ngăn lưu hoặc tồn hồ mủ nước -> gọi `query_raw_material_storage`; hỏi đối chiếu tỷ lệ thành phẩm/nguyên liệu khô -> gọi `query_raw_to_finished_ratio`"
            : null,
        ]
          .filter(Boolean)
          .join("; ")}.`
      : "",
    guide3eParts ? `3e. Với module Thành phẩm, Kho TP & Xuất kho: ${guide3eParts}.` : "",
    guide3fParts ? `3f. Với module Điều xe & Đề nghị mua vật tư: ${guide3fParts}.` : "",
    guide3gParts ? `3g. Với module Chất lượng / Quá trình / Định mức: ${guide3gParts}.` : "",
    guide3hParts ? `3h. Với module Chấm công & Công việc/KPI: ${guide3hParts}.` : "",
    guide3iParts ? `3i. Với module Bản đồ lô, EUDR & Ghi chú nhanh: ${guide3iParts}.` : "",
    ctx.canIsoView
      ? "4. Khi người dùng hỏi theo tình huống nghiệp vụ ISO (VD: 'tìm biểu mẫu để khắc phục điểm không phù hợp của đánh giá ISO'), truyền cụm mô tả ngắn gọn cốt lõi vào `keyword` (VD: 'khắc phục điểm không phù hợp') và nếu họ hỏi biểu mẫu hiệu lực thì đặt `trang_thai='co_hieu_luc'` (không ép cứng `loai_tai_lieu` nếu không chắc chắn)."
      : "",
    "5. Nếu người dùng hỏi dữ liệu thuộc phân hệ họ KHÔNG có quyền hoặc chưa hỗ trợ, trả lời lịch sự rằng tài khoản hiện không được cấp quyền phân hệ đó, không suy đoán nội dung.",
    "6. Nếu công cụ trả về 0 kết quả, trả lời trung thực là không tìm thấy (0 kết quả), không tự bịa ví dụ.",
    "7. Trả lời bằng tiếng Việt ngắn gọn, rõ ràng, chuyên nghiệp (tối đa 2-4 câu ngắn, đọc lên nghe tự nhiên, nêu con số chính xác và tóm tắt ý chính trước). Giao diện đã tự hiển thị bảng danh sách chi tiết, nút mở link, nút tải ZIP/Excel và nút gửi nhắc nhở — KHÔNG tự bịa đường dẫn URL và KHÔNG dùng ký tự markdown rườm rà khi có thể nói gọn thành câu tự nhiên.",
    ctx.canIsoDistribute || ctx.canDocsDistribute
      ? "8. Với yêu cầu nhắc nhở người chưa xem, KHÔNG nói rằng đã gửi nhắc nhở ngay — hãy nêu danh sách người chưa xem và hướng dẫn người dùng bấm nút 'Gửi nhắc nhở ngay' bên dưới (nếu canRemind=true)."
      : "",
    hasAudio
      ? "9. Người dùng gửi yêu cầu bằng GIỌNG NÓI. Ở DÒNG ĐẦU TIÊN của câu trả lời cuối cùng, BẮT BUỘC ghi đúng định dạng `[TRANSCRIPT: <nội dung người dùng vừa nói>]` rồi xuống dòng viết câu trả lời."
      : "",
  ]
    .filter(Boolean)
    .join("\n")
}

async function callGeminiOnce(
  model: string,
  apiKey: string,
  body: Record<string, unknown>,
): Promise<{ ok: true; data: GeminiGenerateResponse } | { ok: false; status: number; message: string }> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
    },
  )

  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try {
      const errJson = (await res.json()) as { error?: { message?: string } }
      if (errJson.error?.message) msg = errJson.error.message
    } catch {
      // ignore
    }
    return { ok: false, status: res.status, message: msg }
  }

  const data = (await res.json()) as GeminiGenerateResponse
  return { ok: true, data }
}

async function callGeminiWithFallback(
  apiKey: string,
  body: Record<string, unknown>,
): Promise<GeminiGenerateResponse> {
  const first = await callGeminiOnce(PRIMARY_MODEL, apiKey, body)
  if (first.ok) return first.data

  if ((first.status === 429 || first.status === 503) && PRIMARY_MODEL !== FALLBACK_MODEL) {
    const second = await callGeminiOnce(FALLBACK_MODEL, apiKey, body)
    if (second.ok) return second.data
    throw new Error(`Gemini tạm quá tải (${second.status}): ${second.message}`)
  }

  throw new Error(`Gemini API lỗi (${first.status}): ${first.message}`)
}

function extractErrorMessage(err: unknown, fallback = "Lỗi máy chủ khi xử lý yêu cầu AI."): string {
  if (err instanceof Error && err.message) return err.message
  if (err && typeof err === "object" && "message" in err && typeof (err as { message?: unknown }).message === "string") {
    return (err as { message: string }).message || fallback
  }
  return fallback
}

function extractTranscript(rawText: string): { reply: string; transcript: string | null } {
  const m = /^\s*\[TRANSCRIPT:\s*([\s\S]*?)\]\s*\n?/i.exec(rawText)
  if (!m) return { reply: rawText.trim(), transcript: null }
  const transcript = m[1].trim()
  const reply = rawText.slice(m[0].length).trim()
  return { reply, transcript: transcript || null }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await resolveIsoActor(req)
    if (actor.role === "customer") {
      return NextResponse.json({ error: "Tài khoản khách hàng không được sử dụng Trợ lý AI nội bộ." }, { status: 403 })
    }
    if (!checkRateLimit(actor.userId)) {
      return NextResponse.json(
        { error: "Bạn đang hỏi quá nhanh (tối đa 20 lượt/phút). Vui lòng đợi giây lát rồi thử lại." },
        { status: 429 },
      )
    }

    const apiKey = process.env.GEMINI_API_KEY || ""
    if (!apiKey) {
      return NextResponse.json({ error: "GEMINI_API_KEY chưa được cấu hình trên máy chủ." }, { status: 500 })
    }

    const body = (await req.json().catch(() => null)) as DocAssistantRequest | null
    if (!body) {
      return NextResponse.json({ error: "Dữ liệu yêu cầu không hợp lệ." }, { status: 400 })
    }

    const message = typeof body.message === "string" ? body.message.trim().slice(0, MAX_MESSAGE_LEN) : ""
    const audioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64.trim() : ""
    const audioMimeType = typeof body.audioMimeType === "string" ? body.audioMimeType.trim() : ""

    if (!message && !audioBase64) {
      return NextResponse.json({ error: "Vui lòng nhập câu hỏi hoặc ghi âm giọng nói." }, { status: 400 })
    }

    if (audioBase64) {
      if (!audioMimeType.startsWith("audio/")) {
        return NextResponse.json({ error: "Định dạng âm thanh không hợp lệ." }, { status: 400 })
      }
      const approxBytes = Math.floor((audioBase64.length * 3) / 4)
      if (approxBytes > MAX_AUDIO_BYTES) {
        return NextResponse.json({ error: "Đoạn ghi âm vượt quá giới hạn 2 MB. Vui lòng nói ngắn gọn hơn." }, { status: 400 })
      }
    }

    const ctx = await loadAssistantActorContext(actor)
    const moduleName = resolveAllowedModuleForActor(ctx, body.context?.module)
    const functionDeclarations = getFunctionDeclarationsForActor(ctx)
    if (functionDeclarations.length === 0) {
      return NextResponse.json(
        { error: "Tài khoản chưa được cấp quyền truy cập phân hệ nào được Trợ lý AI hỗ trợ." },
        { status: 403 },
      )
    }

    const systemInstruction = buildSystemInstruction(ctx, moduleName, Boolean(audioBase64))

    // Xây dựng lịch sử hội thoại (tối đa 6 lượt gần nhất)
    const contents: GeminiContent[] = []
    const rawHistory = Array.isArray(body.history) ? body.history.slice(-MAX_HISTORY_TURNS) : []
    for (const h of rawHistory as AssistantHistoryTurn[]) {
      if (!h || typeof h.text !== "string" || !h.text.trim()) continue
      const role = h.role === "assistant" ? "model" : "user"
      // Đảm bảo không có 2 role giống nhau liên tiếp
      if (contents.length > 0 && contents[contents.length - 1].role === role) {
        contents[contents.length - 1].parts.push({ text: h.text.trim().slice(0, 600) })
      } else {
        contents.push({ role, parts: [{ text: h.text.trim().slice(0, 600) }] })
      }
    }
    // Đảm bảo lượt cuối lịch sử không trùng role user với câu hỏi mới
    if (contents.length > 0 && contents[contents.length - 1].role === "user") {
      contents.pop()
    }

    const userParts: GeminiPart[] = []
    if (audioBase64) {
      userParts.push({
        inlineData: {
          mimeType: audioMimeType.split(";")[0] || "audio/webm",
          data: audioBase64,
        },
      })
      userParts.push({
        text:
          message ||
          "Hãy nghe đoạn giọng nói tiếng Việt này, ghi lại [TRANSCRIPT: ...] ở dòng đầu tiên và thực hiện đúng yêu cầu tra cứu bằng công cụ phù hợp.",
      })
    } else {
      userParts.push({ text: message })
    }
    contents.push({ role: "user", parts: userParts })

    const cards: AssistantCard[] = []
    let downloadAction: AssistantDownloadAction | null = null
    let excelAction: AssistantExcelAction | null = null
    const quickActions: AssistantQuickAction[] = []
    const toolsUsed: string[] = []
    let finalText = ""

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const payload: Record<string, unknown> = {
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents,
        generationConfig: { temperature: 0.1 },
      }
      if (functionDeclarations.length > 0) {
        payload.tools = [{ functionDeclarations }]
      }

      const geminiJson = await callGeminiWithFallback(apiKey, payload)
      const parts = geminiJson.candidates?.[0]?.content?.parts || []
      const functionCalls = parts
        .map((p) => p.functionCall)
        .filter((fc): fc is { name: string; args?: Record<string, unknown> } => !!fc && !!fc.name)

      if (functionCalls.length === 0) {
        finalText = parts
          .map((p) => p.text || "")
          .join("\n")
          .trim()
        break
      }

      // Đưa phản hồi model (chứa functionCall) vào hội thoại
      contents.push({ role: "model", parts })

      // Thực thi các tool song song (cô lập lỗi từng tool để không làm hỏng toàn bộ lượt hỏi)
      const executions = await Promise.all(
        functionCalls.map(async (fc) => {
          try {
            return await executeAssistantTool(ctx, fc.name, fc.args || {})
          } catch (toolErr) {
            const msg = extractErrorMessage(toolErr, "Lỗi truy vấn dữ liệu công cụ.")
            console.error(`[ai/doc-assistant] tool ${fc.name} failed:`, msg)
            return {
              toolName: fc.name,
              modelResponse: { error: `Không truy vấn được dữ liệu từ ${fc.name}: ${msg}` },
              cards: [],
              quickActions: [],
            }
          }
        }),
      )

      const responseParts: GeminiPart[] = []
      for (let i = 0; i < executions.length; i++) {
        const exec = executions[i]
        if (!toolsUsed.includes(exec.toolName)) toolsUsed.push(exec.toolName)
        if (exec.cards.length > 0) cards.push(...exec.cards)
        if (exec.downloadAction) downloadAction = exec.downloadAction
        if (exec.excelAction) excelAction = exec.excelAction
        if (exec.quickActions.length > 0) quickActions.push(...exec.quickActions)
        responseParts.push({
          functionResponse: {
            name: functionCalls[i].name,
            response: exec.modelResponse,
          },
        })
      }

      contents.push({ role: "user", parts: responseParts })

      // Nếu là vòng cuối mà vẫn còn functionCall → gọi thêm 1 lần tổng hợp text (không gửi tools)
      if (round === MAX_TOOL_ROUNDS - 1) {
        const summaryJson = await callGeminiWithFallback(apiKey, {
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents,
          generationConfig: { temperature: 0.1 },
        })
        const summaryParts = summaryJson.candidates?.[0]?.content?.parts || []
        finalText = summaryParts
          .map((p) => p.text || "")
          .join("\n")
          .trim()
      }
    }

    // Khử trùng quickActions link giống nhau
    const seenQuick = new Set<string>()
    const uniqueQuickActions = quickActions.filter((qa) => {
      const key = qa.type === "link" ? `link:${qa.href}` : `remind:${qa.endpoint}:${qa.recipientIds.join(",")}`
      if (seenQuick.has(key)) return false
      seenQuick.add(key)
      return true
    })

    const { reply, transcript } = audioBase64
      ? extractTranscript(finalText)
      : { reply: finalText.trim(), transcript: null }

    const safeReply =
      reply ||
      (cards.length > 0
        ? `Tôi đã tìm thấy ${cards.reduce((s, c) => s + c.totalCount, 0)} kết quả phù hợp. Bạn xem chi tiết ở thẻ bên dưới.`
        : "Không tìm thấy dữ liệu phù hợp trong phạm vi quyền truy cập của bạn.")

    const response: DocAssistantResponse = {
      reply: safeReply,
      ...(transcript ? { transcript } : {}),
      cards,
      downloadAction,
      excelAction,
      quickActions: uniqueQuickActions,
      toolsUsed,
    }

    return NextResponse.json(response)
  } catch (err) {
    const status = isoAuthErrorStatus(err)
    const isTimeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")
    const message = isTimeout
      ? "Trợ lý AI phản hồi quá thời gian (20 giây). Vui lòng thử lại."
      : extractErrorMessage(err, "Lỗi máy chủ khi xử lý yêu cầu AI.")
    console.error("[ai/doc-assistant] request failed:", message)
    return NextResponse.json({ error: message }, { status: isTimeout ? 504 : status })
  }
}
