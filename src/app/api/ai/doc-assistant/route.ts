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

function buildSystemInstruction(ctx: AssistantActorContext, moduleName: AssistantModule, hasAudio: boolean): string {
  const todayVN = getTodayVN()
  const deptLines = ctx.departments.map((d) => `${d.code}: ${d.name}`).join("; ")
  const allowedDomains = [
    ctx.canIsoView ? "ISO (Tài liệu ISO, Hồ sơ thực hiện, Tài liệu hệ thống F01/F02/F09/F11/F12, Phân phối ISO)" : null,
    ctx.canDocsView ? "Văn bản nội bộ (Văn bản, Phân phối văn bản)" : null,
  ]
    .filter(Boolean)
    .join(" và ")

  return [
    `Bạn là Trợ lý AI nội bộ chuyên tra cứu dữ liệu của ${ctx.factoryName}.`,
    `Ngày hiện tại (giờ Việt Nam, Asia/Ho_Chi_Minh): ${todayVN}.`,
    `Người dùng đang mở phân hệ: ${moduleName}.`,
    `Phạm vi dữ liệu người dùng có quyền truy cập: ${allowedDomains}.`,
    deptLines ? `Danh sách phòng ban đang hoạt động (Mã: Tên): ${deptLines}.` : "",
    "Danh sách mã phiếu hệ thống ISO chuẩn: F01 (TKSX Mủ tạp), F02 (TKSX Mủ nước), F09 (Phiếu báo thành phẩm), F11 (Báo cáo lô/thành phẩm), F12 (Phiếu thành phẩm).",
    "",
    "NGUYÊN TẮC BẮT BUỘC:",
    "1. KHÔNG BAO GIỜ tự bịa hoặc ước lượng số lượng, mã tài liệu, tên người hay trạng thái. Luôn gọi đúng công cụ (function call) để lấy dữ liệu thật từ DB.",
    "2. Quy đổi chính xác thời gian tiếng Việt sang YYYY-MM-DD dựa trên ngày hiện tại (VD: 'tháng 11 năm 2026' -> from_date='2026-11-01', to_date='2026-11-30'; 'quý 4' -> 'YYYY-10-01'..'YYYY-12-31').",
    "3. Phân biệt rõ 2 ý định xuất file: tải các file tài liệu gốc về máy ('tải file', 'download về máy', 'xuất zip') -> đặt wants_download=true; xuất bảng tổng hợp/danh sách ra Excel ('xuất excel', 'tạo file excel', 'tạo bảng kê') -> đặt wants_export_excel=true.",
    "4. Khi người dùng hỏi theo tình huống nghiệp vụ (VD: 'tìm biểu mẫu để khắc phục điểm không phù hợp của đánh giá ISO'), truyền cụm mô tả ngắn gọn cốt lõi vào `keyword` (VD: 'khắc phục điểm không phù hợp') và nếu họ hỏi biểu mẫu hiệu lực thì đặt `trang_thai='co_hieu_luc'` (không ép cứng `loai_tai_lieu` nếu không chắc chắn, để Hybrid Search tìm cả QT/F/HD liên quan).",
    "5. Nếu người dùng hỏi dữ liệu thuộc phân hệ họ KHÔNG có quyền hoặc chưa hỗ trợ, trả lời lịch sự theo đúng quyền hiện có.",
    "6. Nếu công cụ trả về 0 kết quả, trả lời trung thực là không tìm thấy (0 kết quả), không tự bịa ví dụ.",
    "7. Trả lời bằng tiếng Việt ngắn gọn, rõ ràng, chuyên nghiệp (tối đa 3-5 dòng, nêu con số chính xác và tóm tắt ngắn). Giao diện đã tự hiển thị bảng danh sách chi tiết, nút mở link, nút tải ZIP/Excel và nút gửi nhắc nhở — KHÔNG tự bịa đường dẫn URL.",
    "8. Với yêu cầu nhắc nhở người chưa xem, KHÔNG nói rằng đã gửi nhắc nhở ngay — hãy nêu danh sách người chưa xem và hướng dẫn người dùng bấm nút 'Gửi nhắc nhở ngay' bên dưới (nếu canRemind=true).",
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
    const moduleName: AssistantModule = body.context?.module || "iso"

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
    if (!ctx.canIsoView && !ctx.canDocsView) {
      return NextResponse.json(
        { error: "Tài khoản chưa được cấp quyền truy cập phân hệ ISO hoặc Văn bản nội bộ." },
        { status: 403 },
      )
    }

    const functionDeclarations = getFunctionDeclarationsForActor(ctx)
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

      // Thực thi các tool song song
      const executions = await Promise.all(
        functionCalls.map((fc) => executeAssistantTool(ctx, fc.name, fc.args || {})),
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
      : err instanceof Error
        ? err.message
        : "Lỗi máy chủ khi xử lý yêu cầu AI."
    return NextResponse.json({ error: message }, { status: isTimeout ? 504 : status })
  }
}
