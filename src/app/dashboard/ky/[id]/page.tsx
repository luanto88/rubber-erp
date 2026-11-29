"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { BarChart3, ChevronDown, ChevronUp, Loader2, X } from "lucide-react"
import { supabase } from "@/lib/supabase"
import { hydrateActiveSession, type SessionUser } from "@/lib/auth"
import { modunLabel, loaiTaiLieuLabel, formatMaHoSoDisplay, isUuid, buildMaintenanceDocLabel } from "@/lib/signing/labels"
import { fetchSecureUrl } from "@/app/dashboard/_components/secure-file-open"
import { authFetch } from "@/lib/auth-fetch"
import { pdfCanvasPlan } from "@/lib/pdf-render-scale"
import { insightWarnings, type PurchaseLineRow } from "@/lib/purchase/types"
import { PurchaseInsightPanel } from "@/app/dashboard/purchase/_components/purchase-insight-panel"

// Bề rộng hiển thị 1 trang PDF theo KHỔ GIẤY THẬT: A4 dọc (595pt) giữ đúng 672px như trước
// (max-w-2xl), khổ nhỏ hơn (A5 420pt ≈ 474px) hiện nhỏ hơn đúng tỉ lệ; khổ ngang vẫn kẹp 672px
// nên module Kiểm nghiệm (ngang) / Bảo trì (A4) không đổi. Khung ký dùng % theo wrapper ⇒ không lệch.
const PAGE_MAX_PX = 672
const PX_PER_PT = PAGE_MAX_PX / 595.28



// Màn hình ký dùng chung cho MỌI module (Giai đoạn 3 — Hệ thống ký số dùng chung).
// Bám sát mockup đã duyệt cung_cap_dl/thiet_ke_man_hinh_ky.html, thu gọn 1 điểm so
// với mockup: mỗi người ký có thể có NHIỀU truong_ky (nhiều trang/vị trí) nhưng CHỈ
// ký 1 LẦN duy nhất cho TOÀN BỘ các khung của mình (khớp thiết kế backend
// src/lib/signing/requests.ts's signField() — stamp hết 1 lượt, không ký từng khung
// riêng lẻ) — nút "Bắt đầu/Tiếp theo" dùng để CUỘN XEM TRƯỚC từng khung, không phải
// từng bước ký riêng; PIN chỉ xác thực 1 lần cho cả lượt ký.

type YeuCauKy = {
  id: string
  factory_id: string
  ma_ho_so: string | null
  ban_ghi_id: string | null
  modun: string
  loai_tai_lieu: string
  file_hien_tai: string | null
  trang_thai: "dang_luan_chuyen" | "hoan_tat" | "tu_choi" | "huy"
  nguoi_tao: string
  tao_luc: string
  hoan_tat_luc: string | null
  tra_ve_ly_do: string | null
  tra_ve_boi: string | null
  tra_ve_luc: string | null
}
type NguoiKy = {
  id: string
  yeu_cau_id: string
  user_id: string
  thu_tu: number
  vai_tro: "ky" | "phe_duyet" | "nhan_ban_sao"
  trang_thai: "cho" | "dang_mo" | "da_ky" | "tu_choi"
  ky_luc: string | null
}
type TruongKy = {
  id: string
  nguoi_ky_id: string
  trang: number
  x_pt: number
  y_pt: number
  w_pt: number
  h_pt: number
  loai: string
  nhan: string | null
}
type ProfileLite = { id: string; full_name: string | null; username: string | null }

// MODUN_LABEL / LOAI_TAI_LIEU_LABEL đã tách sang @/lib/signing/labels để phần thông báo
// server-side (src/lib/signing/notify.ts) dùng chung đúng một nguồn nhãn với màn hình này.

function roleLabelOf(vaiTro: NguoiKy["vai_tro"]): string {
  if (vaiTro === "phe_duyet") return "Phê duyệt"
  if (vaiTro === "nhan_ban_sao") return "Nhận bản sao"
  return "Ký"
}

// Nhãn vai trò ĐẦY ĐỦ (bao gồm "(ký thay bởi...)" nếu có — bake sẵn trong truong_ky.nhan lúc
// tạo yêu cầu ký, xem buildXxxSigningRoles() trong src/lib/maintenance-pdf.ts) cho 1 người ký —
// LẤY TẤT CẢ nhãn khác nhau trong số các khung 'chu_ky' của họ, không chỉ khung đầu tiên. Cần
// thiết vì 1 người có thể gộp ký thay NHIỀU vai trò cùng lúc (vd Nhân viên phụ trách vừa ký vai
// trò chính vừa ký thay "Tổ trưởng cơ điện") — chỉ lấy field đầu tiên sẽ làm mất label của vai
// trò ký thay thứ 2 (bug đã báo 2026-09-01: text ký thay chỉ có ở modal tạo yêu cầu ký, không
// hiện ở SignScreen — nơi người ký thật sự nhìn thấy).
function distinctRoleLabelsOf(fields: TruongKy[], nguoiKyId: string, fallback: string): string[] {
  const labels = fields
    .filter((f) => f.nguoi_ky_id === nguoiKyId && f.loai === "chu_ky")
    .map((f) => f.nhan?.trim())
    .filter((v): v is string => !!v)
  const unique = Array.from(new Set(labels))
  return unique.length ? unique : [fallback]
}

function fmtDateTime(iso: string | null): string {
  if (!iso) return ""
  const d = new Date(iso)
  const dd = String(d.getDate()).padStart(2, "0")
  const mm = String(d.getMonth() + 1).padStart(2, "0")
  const hh = String(d.getHours()).padStart(2, "0")
  const mi = String(d.getMinutes()).padStart(2, "0")
  return `${dd}/${mm}/${d.getFullYear()} ${hh}:${mi}`
}

export default function SignScreenPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const yeuCauId = params.id

  const [me, setMe] = useState<SessionUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  const [yeuCau, setYeuCau] = useState<YeuCauKy | null>(null)
  const [nguoiKyList, setNguoiKyList] = useState<NguoiKy[]>([])
  const [truongKyList, setTruongKyList] = useState<TruongKy[]>([])
  const [profiles, setProfiles] = useState<Record<string, ProfileLite>>({})

  const [numPages, setNumPages] = useState(0)
  const [pageDims, setPageDims] = useState<Record<number, { w: number; h: number }>>({})
  const [pageImages, setPageImages] = useState<Record<number, string>>({})
  const [pdfLoadError, setPdfLoadError] = useState("")
  const pageWrapRefs = useRef<Record<number, HTMLDivElement | null>>({})

  const [previewPage, setPreviewPage] = useState(-1)

  // Giai đoạn "xem trước & điều chỉnh chữ ký ngay trên trang" — vị trí MẶC ĐỊNH của khung
  // chu_ky vẫn tính sẵn trong code sinh PDF (không đổi), state này chỉ giữ phần NGƯỜI KÝ tự
  // kéo/resize thêm trên nền đó trước khi xác nhận ký. Key = truong_ky.id (chỉ khung
  // loai='chu_ky'), value = box tuyệt đối theo % trang. Rỗng nếu người ký không chỉnh gì.
  type PctBox = { leftPct: number; topPct: number; widthPct: number; heightPct: number }
  const [adjust, setAdjust] = useState<Record<string, PctBox>>({})
  const dragStateRef = useRef<{ id: string; startX: number; startY: number; startLeft: number; startTop: number; rectW: number; rectH: number } | null>(null)
  const resizeStateRef = useRef<{ id: string; startX: number; startY: number; startW: number; startH: number; left: number; top: number; rectW: number; rectH: number } | null>(null)

  const [confirmOpen, setConfirmOpen] = useState(false)
  const [pin, setPin] = useState("")
  const [pinError, setPinError] = useState("")
  const [signing, setSigning] = useState(false)
  const [mobileFlowOpen, setMobileFlowOpen] = useState(false)
  const [toast, setToast] = useState("")

  // "Trả về" — chỉ có ý nghĩa khi có (các) người ký TRƯỚC mình đã ký xong; nếu mình là người
  // đầu tiên thì không có gì để trả về (dùng "Hủy yêu cầu" ở màn danh sách module thay thế).
  const [returnOpen, setReturnOpen] = useState(false)
  const [returnReason, setReturnReason] = useState("")
  const [returnError, setReturnError] = useState("")
  const [returning, setReturning] = useState(false)

  const [mySigUrl, setMySigUrl] = useState("")
  // Chỉ module Đề nghị mua: bằng chứng tồn kho/tiêu hao chụp lúc gửi ký, cho người duyệt xem.
  const [purchaseLines, setPurchaseLines] = useState<PurchaseLineRow[] | null>(null)
  const [purchaseError, setPurchaseError] = useState("")
  const [evidenceOpen, setEvidenceOpen] = useState(false)
  const [evidenceExpanded, setEvidenceExpanded] = useState<Record<string, boolean>>({})

  const loadData = useCallback(async (uid: string) => {
    // Tải signed URL chữ ký của người ký hiện tại (chỉ để preview trong khung ký) — chạy SONG
    // SONG, không chặn phần còn lại. Trước đây await tuần tự ở đầu hàm, cộng thêm 1 round-trip
    // vào thời gian mở màn ký (đặc biệt chậm khi mở từ link Telegram, bug báo 2026-09-26).
    void fetchSecureUrl(`/api/account/signature-url?userId=${encodeURIComponent(uid)}`)
      .then((sigRes) => { if (sigRes.ok && sigRes.url) setMySigUrl(sigRes.url) })
      .catch(() => { /* Chưa có chữ ký hoặc lỗi mạng — fallback hiển thị nhãn */ })

    const { data: ycData, error: ycErr } = await supabase
      .from("yeu_cau_ky")
      .select("*")
      .eq("id", yeuCauId)
      .single()
    if (ycErr || !ycData) {
      setError("Không tìm thấy hồ sơ ký này, hoặc bạn không có quyền xem.")
      setLoading(false)
      return
    }

    // Nếu ma_ho_so đang là UUID (do bản ghi cũ hoặc lưu id kỹ thuật), tự động phân giải sang nhãn nghiệp vụ
    const resolveMaHoSo = async (): Promise<string | null> => {
      let currentMaHoSo = ycData.ma_ho_so as string | null
      if (!currentMaHoSo || !isUuid(currentMaHoSo)) return currentMaHoSo
      const targetId = (ycData.ban_ghi_id as string | null) || currentMaHoSo
      if (ycData.modun === "maintenance" && targetId) {
        try {
          const { data: rec } = await supabase
            .from("maintenance_records")
            .select("id, ma_bb, ngay, bo_phan, maintenance_record_lines(ma_tb)")
            .eq("id", targetId)
            .maybeSingle()
          if (rec) {
            const lines = (rec.maintenance_record_lines || []) as { ma_tb?: string | null }[]
            const label = buildMaintenanceDocLabel({
              ma_bb: rec.ma_bb,
              ngay: rec.ngay,
              bo_phan: rec.bo_phan,
              lines,
            })
            if (label) currentMaHoSo = label
          }
        } catch { /* fallback */ }
      } else if (ycData.modun === "dispatch" && targetId) {
        try {
          const { data: entry } = await supabase
            .from("dispatch_entries")
            .select("id, ngay")
            .eq("id", targetId)
            .maybeSingle()
          if (entry?.ngay) {
            currentMaHoSo = formatMaHoSoDisplay(entry.ngay)
          }
        } catch { /* fallback */ }
      }
      return currentMaHoSo && isUuid(currentMaHoSo) ? null : currentMaHoSo
    }

    // Nhãn hồ sơ và danh sách người ký độc lập nhau → chạy song song.
    const [resolvedMaHoSo, nkRes] = await Promise.all([
      resolveMaHoSo(),
      supabase
        .from("nguoi_ky")
        .select("*")
        .eq("yeu_cau_id", yeuCauId)
        .order("thu_tu", { ascending: true }),
    ])
    ycData.ma_ho_so = resolvedMaHoSo
    setYeuCau(ycData as YeuCauKy)

    const signers = (nkRes.data || []) as NguoiKy[]
    setNguoiKyList(signers)

    if (signers.length) {
      // `profiles` RLS chỉ cho đọc đúng dòng của chính mình — không query trực tiếp
      // được tên của những người ký KHÁC, phải qua route service-role riêng (đã xác
      // thực người gọi thật sự liên quan tới đúng yeu_cau_id).
      const loadParticipants = async () => {
        try {
          const { data: sessionData } = await supabase.auth.getSession()
          const accessToken = sessionData.session?.access_token
          if (!accessToken) return
          const res = await fetch(`/api/signing/participants?yeuCauId=${yeuCauId}`, {
            headers: { Authorization: `Bearer ${accessToken}` },
          })
          const json = await res.json()
          if (res.ok) {
            const list = (Array.isArray(json) ? json : json.profiles) as ProfileLite[]
            if (Array.isArray(list)) {
              const map: Record<string, ProfileLite> = {}
              for (const p of list) map[p.id] = p
              setProfiles(map)
            }
            if (!Array.isArray(json) && json?.maHoSo) {
              setYeuCau((prev) => (prev ? { ...prev, ma_ho_so: json.maHoSo } : null))
            }
          }
        } catch { /* tên hiển thị "—" nếu route lỗi — không chặn xem/ký */ }
      }
      const [tkRes] = await Promise.all([
        supabase
          .from("truong_ky")
          .select("*")
          .in("nguoi_ky_id", signers.map((s) => s.id))
          .order("trang", { ascending: true }),
        loadParticipants(),
      ])
      setTruongKyList((tkRes.data || []) as TruongKy[])
    }
    setLoading(false)
  }, [yeuCauId])

  useEffect(() => {
    let cancelled = false
    const bootstrap = async () => {
      // Layout dashboard vừa hydrate xong phiên và ghi `erp_user` trước khi mount trang này
      // (trang ký chỉ render khi layout đã có user) — đọc lại cache thay vì hydrate LẦN 2 (4-5
      // truy vấn thừa nối tiếp, nguyên nhân chính làm mở link từ Telegram chậm). Chỉ fallback
      // hydrate đầy đủ khi cache thiếu/hỏng.
      let user: SessionUser | null = null
      try {
        const raw = window.localStorage.getItem("erp_user")
        const parsed = raw ? (JSON.parse(raw) as SessionUser) : null
        if (parsed?.id) user = parsed
      } catch { /* cache hỏng → hydrate */ }
      if (!user) user = (await hydrateActiveSession()).user
      if (cancelled) return
      if (!user) {
        setError("Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.")
        setLoading(false)
        return
      }
      setMe(user)
      await loadData(user.id)
    }
    void bootstrap()
    return () => { cancelled = true }
  }, [loadData])

  // Mạng chậm/treo: sau 15s vẫn đang tải thì hiện nút "Tải lại" thay vì spinner vô hạn (trước
  // đây người dùng phải tự thoát ra rồi bấm lại link Telegram).
  const [slowLoad, setSlowLoad] = useState(false)
  useEffect(() => {
    if (!loading) return
    const t = window.setTimeout(() => setSlowLoad(true), 15_000)
    return () => window.clearTimeout(t)
  }, [loading])

  const myNguoiKy = useMemo(
    () => (me ? nguoiKyList.find((n) => n.user_id === me.id) ?? null : null),
    [nguoiKyList, me],
  )
  const myFields = useMemo(
    () => (myNguoiKy ? truongKyList.filter((f) => f.nguoi_ky_id === myNguoiKy.id) : []),
    [truongKyList, myNguoiKy],
  )
  // Mỗi VỊ TRÍ KÝ thật trên PDF gồm 2 dòng truong_ky riêng biệt (loai='chu_ky' + loai='ten' đi
  // kèm, không phải khung riêng) — myFields.length đếm gộp cả 2 nên gấp đôi số vị trí ký thật.
  // Dùng biến này ở MỌI chỗ hiển thị "N khung" cho người dùng (bug đã báo 2026-09-01: modal xác
  // nhận ký hiện "2 khung" dù chỉ có đúng 1 khối preview chữ ký).
  const mySignaturePositions = useMemo(() => myFields.filter((f) => f.loai === "chu_ky"), [myFields])
  const otherFields = useMemo(
    () => (myNguoiKy ? truongKyList.filter((f) => f.nguoi_ky_id !== myNguoiKy.id) : truongKyList),
    [truongKyList, myNguoiKy],
  )
  // Tra trạng thái đã ký hay chưa của CHỦ mỗi khung trong otherFields — khung 'chu_ky' của
  // người ĐÃ ký không được vẽ đè khung/nhãn giả nữa, vì ảnh trang PDF lúc đó đã được tải lại
  // với chữ ký thật của họ đã stamp sẵn (bug đã báo 2026-09-04: nhãn "Lập biểu" hiện chồng lên
  // đúng chữ ký thật của Lập biểu khi Trưởng phòng QLCL xem để ký phê duyệt).
  const nguoiKyStatusById = useMemo(
    () => new Map(nguoiKyList.map((n) => [n.id, n.trang_thai])),
    [nguoiKyList],
  )
  const iAlreadySigned = myNguoiKy?.trang_thai === "da_ky"
  const roleLabelForMe = myNguoiKy
    ? distinctRoleLabelsOf(truongKyList, myNguoiKy.id, roleLabelOf(myNguoiKy.vai_tro)).join(", ")
    : ""
  // Chỉ tới lượt tôi khi TẤT CẢ người có thu_tu nhỏ hơn đã ký xong — mirror đúng chặn cứng
  // phía server trong signField() (src/lib/signing/requests.ts). Không có gate này, sau khi
  // mình vừa "Trả về" (predecessor bị reset về 'cho'), UI vẫn hiện nút "Ký xác nhận" cho
  // chính mình dù predecessor chưa sửa & ký lại — phi logic (bug đã báo 2026-09-08).
  const myTurn = useMemo(
    () => !myNguoiKy || nguoiKyList.every((n) => n.thu_tu >= myNguoiKy.thu_tu || n.trang_thai === "da_ky"),
    [nguoiKyList, myNguoiKy],
  )
  const canReturn = useMemo(
    () =>
      !!myNguoiKy &&
      !iAlreadySigned &&
      nguoiKyList.some((n) => n.thu_tu < myNguoiKy.thu_tu && n.trang_thai === "da_ky"),
    [myNguoiKy, iAlreadySigned, nguoiKyList],
  )
  const traVeByName = useMemo(() => {
    if (!yeuCau?.tra_ve_boi) return ""
    const p = profiles[yeuCau.tra_ve_boi]
    return p?.full_name || p?.username || ""
  }, [yeuCau?.tra_ve_boi, profiles])
  // Danh sách TRANG (không phải từng khung riêng lẻ) có khung của tôi — "Khung tiếp
  // theo" nhảy theo trang, vì trên 1 trang khung chu_ky/ten của cùng 1 người luôn
  // nằm sát nhau (không có giá trị điều hướng khi nhảy giữa 2 khung đó).
  const myPages = useMemo(
    () => [...new Set(myFields.map((f) => f.trang))].sort((a, b) => a - b),
    [myFields],
  )

  // ── Render toàn bộ trang PDF thành ẢNH (data URL) — 1 lần khi có file_hien_tai ──
  // Cố ý KHÔNG dùng <canvas> sống gắn ref React: bản đầu (2026-08-29) render trực
  // tiếp vào <canvas> qua ref bị lỗi race — canvas mount cùng lúc setNumPages nên
  // page.render() nhiều khả năng chạy trước khi canvas kịp có trong DOM (hoặc bị
  // React Strict Mode chạy effect 2 lần đè lẫn nhau), kết quả là trang trắng hoàn
  // toàn dù khung ký vẫn định vị đúng. Vẽ vào canvas TẠM (không gắn DOM, tự tạo
  // bằng document.createElement) rồi xuất `toDataURL()` để render bằng thẻ `<img>`
  // loại bỏ hẳn race này — ảnh chỉ set vào DOM sau khi đã vẽ xong hoàn toàn.
  useEffect(() => {
    if (!yeuCau?.file_hien_tai) return
    let cancelled = false
    const createdUrls: string[] = []

    const run = async () => {
      try {
        const pdfjsLib = await import("pdfjs-dist")
        if ((globalThis as Record<string, unknown>).pdfjsWorker) {
          pdfjsLib.GlobalWorkerOptions.workerSrc = ""
        } else {
          pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
            "pdfjs-dist/build/pdf.worker.mjs",
            import.meta.url,
          ).toString()
        }
        const pdf = await pdfjsLib.getDocument(yeuCau.file_hien_tai as string).promise
        if (cancelled) return
        setNumPages(pdf.numPages)

        // Render DẦN từng trang: ảnh trang nào xong hiện ngay trang đó (trước đây đợi render hết
        // mọi trang ở scale 2 mới hiện 1 lần — PDF nhiều trang trên điện thoại rất lâu mới thấy
        // gì). Scale bám theo mật độ điểm ảnh thật, trần 2; màn hẹp dùng 1.5 cho nhẹ bộ nhớ.
        // Sửa 2026-11-30 (PDF mờ trên mobile): vẽ theo BỀ RỘNG HIỂN THỊ THẬT × DPR (tới 3) — trước đây cố định 1.5 trên
        // màn hẹp ⇒ điện thoại DPR 3 bị phóng ảnh ~1.3 lần. Xuất PNG (chữ, nét bảng không nhoè như JPEG); ảnh giữ trong
        // blob URL để đỡ tốn bộ nhớ hơn data URL.
        const viewportW = typeof window !== "undefined" ? window.innerWidth - 16 : PAGE_MAX_PX
        for (let p = 1; p <= pdf.numPages; p++) {
          if (cancelled) return
          const page = await pdf.getPage(p)
          const dimVp = page.getViewport({ scale: 1 })
          const dim = { w: dimVp.width, h: dimVp.height }
          setPageDims((prev) => ({ ...prev, [p]: dim }))
          const displayW = Math.max(200, Math.min(dim.w * PX_PER_PT, PAGE_MAX_PX, viewportW))
          const plan = pdfCanvasPlan(dim.w, dim.h, displayW / dim.w, 1.5)
          const viewport = page.getViewport({ scale: plan.renderScale })
          const canvas = document.createElement("canvas")
          canvas.width = Math.round(viewport.width)
          canvas.height = Math.round(viewport.height)
          const ctx = canvas.getContext("2d")
          if (!ctx) continue
          // Tô nền trắng trước (canvas mặc định trong suốt).
          ctx.fillStyle = "#ffffff"
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await page.render({ canvasContext: ctx, viewport } as any).promise
          if (cancelled) return
          const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
          canvas.width = 1
          canvas.height = 1
          if (cancelled || !blob) continue
          const url = URL.createObjectURL(blob)
          createdUrls.push(url)
          setPageImages((prev) => ({ ...prev, [p]: url }))
        }
      } catch {
        if (!cancelled) setPdfLoadError("Không hiển thị được nội dung file — vẫn có thể ký bình thường.")
      }
    }
    void run()
    return () => {
      cancelled = true
      // Giải phóng ảnh trang sau khi đã thay bằng bản mới (chờ 1 nhịp để <img> đang hiện kịp đổi nguồn).
      window.setTimeout(() => createdUrls.forEach((u) => URL.revokeObjectURL(u)), 30_000)
    }
  }, [yeuCau?.file_hien_tai])

  // Đề nghị mua: tải chi tiết phiếu (người ký là participant ⇒ API cho xem) để lấy bản chụp
  // bằng chứng từng dòng. Module khác không gọi gì.
  const purchaseBanGhiId = yeuCau?.modun === "purchase" ? yeuCau.ban_ghi_id : null
  useEffect(() => {
    if (!purchaseBanGhiId) return
    let cancelled = false
    void (async () => {
      try {
        const res = await authFetch(`/api/purchase/requests/${purchaseBanGhiId}`)
        const json = (await res.json().catch(() => ({}))) as { lines?: PurchaseLineRow[]; error?: string }
        if (cancelled) return
        if (!res.ok) { setPurchaseError(json.error || `Lỗi ${res.status}`); return }
        setPurchaseLines(json.lines || [])
      } catch (err) {
        if (!cancelled) setPurchaseError(err instanceof Error ? err.message : "Không tải được bằng chứng")
      }
    })()
    return () => { cancelled = true }
  }, [purchaseBanGhiId])

  // Quy đổi toạ độ pdf-lib (point, gốc dưới-trái) sang % trong khung trang — dùng %
  // (không phải pixel cố định) để khung luôn khớp đúng vị trí trên ảnh trang bất kể
  // ảnh hiển thị to/nhỏ thế nào (ảnh + khung luôn cùng kích thước hiển thị, vì cùng
  // nằm trong `.page` và ảnh luôn `w-full`).
  const pxBoxFor = (f: TruongKy) => {
    const dim = pageDims[f.trang]
    if (!dim) return null
    return {
      left: `${(f.x_pt / dim.w) * 100}%`,
      top: `${((dim.h - f.y_pt - f.h_pt) / dim.h) * 100}%`,
      width: `${(f.w_pt / dim.w) * 100}%`,
      height: `${(f.h_pt / dim.h) * 100}%`,
    }
  }

  // Bản số (không phải chuỗi "%") của cùng công thức pxBoxFor — dùng làm điểm khởi đầu cho
  // kéo/resize và làm mốc so sánh "đã chỉnh hay chưa" (dxPct/dyPct = 0 nghĩa là chưa đụng).
  const numBoxFromDefault = (f: TruongKy, dim: { w: number; h: number }): PctBox => ({
    leftPct: (f.x_pt / dim.w) * 100,
    topPct: ((dim.h - f.y_pt - f.h_pt) / dim.h) * 100,
    widthPct: (f.w_pt / dim.w) * 100,
    heightPct: (f.h_pt / dim.h) * 100,
  })

  // Chiều ngược lại — quy đổi 1 box % (đã điều chỉnh) về point theo đúng gốc toạ độ pdf-lib
  // (dưới-trái), khớp công thức trong pxBoxFor nhưng đảo chiều.
  const boxNumToPt = (box: PctBox, dim: { w: number; h: number }) => {
    const w_pt = (box.widthPct / 100) * dim.w
    const h_pt = (box.heightPct / 100) * dim.h
    const x_pt = (box.leftPct / 100) * dim.w
    const y_pt = dim.h - (box.topPct / 100) * dim.h - h_pt
    return { x_pt, y_pt, w_pt, h_pt }
  }

  const MIN_SIG_SIZE_PCT = 3

  const handleSigDragStart = (e: React.PointerEvent<HTMLDivElement>, f: TruongKy, box: PctBox) => {
    if (iAlreadySigned) return
    const wrap = pageWrapRefs.current[f.trang]
    if (!wrap) return
    const rect = wrap.getBoundingClientRect()
    dragStateRef.current = {
      id: f.id, startX: e.clientX, startY: e.clientY,
      startLeft: box.leftPct, startTop: box.topPct, rectW: rect.width, rectH: rect.height,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const handleSigDragMove = (e: React.PointerEvent<HTMLDivElement>, f: TruongKy, box: PctBox) => {
    const st = dragStateRef.current
    if (!st || st.id !== f.id) return
    const dxPct = ((e.clientX - st.startX) / st.rectW) * 100
    const dyPct = ((e.clientY - st.startY) / st.rectH) * 100
    const leftPct = Math.min(Math.max(st.startLeft + dxPct, 0), 100 - box.widthPct)
    const topPct = Math.min(Math.max(st.startTop + dyPct, 0), 100 - box.heightPct)
    setAdjust((prev) => ({ ...prev, [f.id]: { leftPct, topPct, widthPct: box.widthPct, heightPct: box.heightPct } }))
  }
  const handleSigDragEnd = () => { dragStateRef.current = null }

  const handleSigResizeStart = (e: React.PointerEvent<HTMLDivElement>, f: TruongKy, box: PctBox) => {
    if (iAlreadySigned) return
    e.stopPropagation()
    const wrap = pageWrapRefs.current[f.trang]
    if (!wrap) return
    const rect = wrap.getBoundingClientRect()
    resizeStateRef.current = {
      id: f.id, startX: e.clientX, startY: e.clientY,
      startW: box.widthPct, startH: box.heightPct, left: box.leftPct, top: box.topPct,
      rectW: rect.width, rectH: rect.height,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const handleSigResizeMove = (e: React.PointerEvent<HTMLDivElement>, f: TruongKy) => {
    const st = resizeStateRef.current
    if (!st || st.id !== f.id) return
    const dwPct = ((e.clientX - st.startX) / st.rectW) * 100
    const dhPct = ((e.clientY - st.startY) / st.rectH) * 100
    const widthPct = Math.min(Math.max(st.startW + dwPct, MIN_SIG_SIZE_PCT), 100 - st.left)
    const heightPct = Math.min(Math.max(st.startH + dhPct, MIN_SIG_SIZE_PCT), 100 - st.top)
    setAdjust((prev) => ({ ...prev, [f.id]: { leftPct: st.left, topPct: st.top, widthPct, heightPct } }))
  }
  const handleSigResizeEnd = () => { resizeStateRef.current = null }

  const scrollToPage = (p: number) => {
    pageWrapRefs.current[p]?.scrollIntoView({ behavior: "smooth", block: "center" })
  }

  const showToast = (msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast(""), 2500)
  }

  const onPreviewNext = () => {
    if (!myPages.length) return
    const curIdx = myPages.indexOf(previewPage)
    const next = curIdx === -1 || curIdx + 1 >= myPages.length ? myPages[0] : myPages[curIdx + 1]
    setPreviewPage(next)
    scrollToPage(next)
  }

  const openConfirm = () => {
    setPin("")
    setPinError("")
    setConfirmOpen(true)
  }

  const handleConfirmSign = async () => {
    if (!me || !yeuCau || !myNguoiKy) return
    if (!pin || pin.length < 4) {
      setPinError("Vui lòng nhập PIN ký duyệt")
      return
    }
    setSigning(true)
    setPinError("")
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const accessToken = sessionData.session?.access_token
      if (!accessToken) {
        setPinError("Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại")
        return
      }
      const verifyRes = await fetch("/api/sign/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ userId: me.id, pin, docId: yeuCau.id, docType: "yeu_cau_ky" }),
      })
      const verifyJson = (await verifyRes.json()) as { token?: string; error?: string }
      if (!verifyRes.ok || !verifyJson.token) {
        setPinError(verifyJson.error || "PIN không đúng")
        return
      }

      // Gửi kèm vị trí đã kéo/resize (nếu có) — chỉ cho khung chu_ky người dùng thực sự đụng
      // tới, cộng khung "ten" đi kèm (cùng nguoi_ky_id + cùng trang) dịch cùng độ lệch để tên
      // vẫn nằm ngay dưới chữ ký như layout mẫu in gốc. Không gửi gì nếu không chỉnh gì cả —
      // signField() sẽ dùng nguyên toạ độ mặc định trong DB như trước.
      const placementOverrides: Array<{ truongKyId: string; xPt: number; yPt: number; wPt: number; hPt: number }> = []
      for (const [fieldId, box] of Object.entries(adjust)) {
        const f = myFields.find((x) => x.id === fieldId)
        const dim = f ? pageDims[f.trang] : undefined
        if (!f || !dim) continue
        const pt = boxNumToPt(box, dim)
        placementOverrides.push({ truongKyId: f.id, xPt: pt.x_pt, yPt: pt.y_pt, wPt: pt.w_pt, hPt: pt.h_pt })

        const defaultBox = numBoxFromDefault(f, dim)
        const dxPct = box.leftPct - defaultBox.leftPct
        const dyPct = box.topPct - defaultBox.topPct
        if (dxPct === 0 && dyPct === 0) continue
        const tenField = myFields.find((x) => x.loai === "ten" && x.nguoi_ky_id === f.nguoi_ky_id && x.trang === f.trang)
        const tenDim = tenField ? pageDims[tenField.trang] : undefined
        if (!tenField || !tenDim) continue
        const tenDefaultBox = numBoxFromDefault(tenField, tenDim)
        const tenBox: PctBox = {
          leftPct: tenDefaultBox.leftPct + dxPct,
          topPct: tenDefaultBox.topPct + dyPct,
          widthPct: tenDefaultBox.widthPct,
          heightPct: tenDefaultBox.heightPct,
        }
        const tenPt = boxNumToPt(tenBox, tenDim)
        placementOverrides.push({ truongKyId: tenField.id, xPt: tenPt.x_pt, yPt: tenPt.y_pt, wPt: tenPt.w_pt, hPt: tenPt.h_pt })
      }

      const signRes = await fetch("/api/signing/sign-field", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: verifyJson.token,
          yeuCauId: yeuCau.id,
          ...(placementOverrides.length ? { placementOverrides } : {}),
        }),
      })
      const signJson = (await signRes.json()) as {
        error?: string
        trangThaiYeuCau?: string
        maintenanceIssueError?: string | null
      }
      if (!signRes.ok) {
        setPinError(signJson.error || "Ký thất bại, vui lòng thử lại")
        return
      }

      setConfirmOpen(false)
      // Chữ ký đã ghi nhận thành công dù bước tự động xuất kho (Bảo trì) có lỗi hay không —
      // chỉ cảnh báo thêm, không phải lỗi ký.
      showToast(
        signJson.maintenanceIssueError
          ? `Đã ký thành công, nhưng tự động xuất kho vật tư lỗi: ${signJson.maintenanceIssueError} — cần admin xử lý tay trong Bảo trì.`
          : "Đã ký thành công.",
      )
      await loadData(me.id)
    } catch {
      setPinError("Không thể kết nối máy chủ, vui lòng thử lại")
    } finally {
      setSigning(false)
    }
  }

  const openReturn = () => {
    setReturnReason("")
    setReturnError("")
    setReturnOpen(true)
  }

  const handleConfirmReturn = async () => {
    if (!me || !yeuCau) return
    if (!returnReason.trim()) {
      setReturnError("Vui lòng nhập lý do trả về")
      return
    }
    setReturning(true)
    setReturnError("")
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      const accessToken = sessionData.session?.access_token
      if (!accessToken) {
        setReturnError("Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại")
        return
      }
      const res = await fetch("/api/signing/return-request", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ yeuCauId: yeuCau.id, lyDo: returnReason.trim() }),
      })
      const json = (await res.json()) as { error?: string }
      if (!res.ok) {
        setReturnError(json.error || "Không trả về được yêu cầu ký, vui lòng thử lại")
        return
      }
      setReturnOpen(false)
      showToast("Đã trả về — người ký trước cần sửa & ký lại.")
      await loadData(me.id)
    } catch {
      setReturnError("Không thể kết nối máy chủ, vui lòng thử lại")
    } finally {
      setReturning(false)
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-slate-50 px-4 text-center">
        <Loader2 className="animate-spin text-emerald-600" size={32} />
        {slowLoad && (
          <>
            <p className="text-sm text-slate-500">Tải hồ sơ đang lâu hơn bình thường (mạng chậm?).</p>
            <button
              onClick={() => window.location.reload()}
              className="rounded-xl bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700"
            >
              Tải lại
            </button>
          </>
        )}
      </div>
    )
  }
  if (error || !yeuCau) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-slate-50 px-4 text-center">
        <p className="text-slate-600">{error || "Không tìm thấy hồ sơ."}</p>
        <button
          onClick={() => router.push("/dashboard")}
          className="rounded-xl bg-slate-800 px-5 py-2 text-sm font-bold text-white"
        >
          Về Dashboard
        </button>
      </div>
    )
  }

  // "Đóng": router.back() chỉ chạy được khi có trang trước CÙNG app (vào từ badge/chuông). Mở từ
  // link Telegram/email/tab mới thì không có lịch sử → back() không làm gì (bug báo 2026-09-26).
  // Khi đó điều hướng thẳng về màn nghiệp vụ của đúng module.
  const handleClose = () => {
    let sameOriginReferrer = false
    try {
      sameOriginReferrer =
        !!document.referrer && new URL(document.referrer).origin === window.location.origin
    } catch { /* referrer dị dạng */ }
    if (sameOriginReferrer && window.history.length > 1) {
      router.back()
      return
    }
    const banGhiId = yeuCau.ban_ghi_id
    const returnUrl =
      yeuCau.modun === "maintenance"
        ? (banGhiId ? `/dashboard/maintenance/records/${banGhiId}` : "/dashboard/maintenance/records")
        : yeuCau.modun === "dispatch"
          ? "/dashboard/dispatch"
          : yeuCau.modun === "quality"
            ? "/dashboard/quality"
            : yeuCau.modun === "purchase"
              ? (banGhiId ? `/dashboard/purchase/${banGhiId}` : "/dashboard/purchase")
              : yeuCau.modun === "norms"
                ? (banGhiId ? `/dashboard/norms/report/${banGhiId}` : "/dashboard/norms?tab=reports")
                : yeuCau.modun === "inventory_report"
                  ? (banGhiId ? `/dashboard/inventory/daily-reports/${banGhiId}` : "/dashboard/inventory/daily-reports")
                  : "/dashboard"
    router.push(returnUrl)
  }

  const statusBadge =
    yeuCau.trang_thai === "hoan_tat"
      ? "Đã hoàn tất"
      : iAlreadySigned
        ? "Đã ký phần của bạn — chờ người khác"
        : myNguoiKy
          ? (myTurn ? "Đang chờ bạn ký" : "Chưa tới lượt bạn")
          : "Xem hồ sơ"

  const purchaseWarnCount = (purchaseLines || []).filter((l) => l.insight_snapshot && insightWarnings(l.insight_snapshot).length > 0).length

  return (
    <div className="flex h-screen flex-col bg-[#f2f8f5]">
      {/* Topbar — 3 dòng: module · loại tài liệu + mã · [badge (+ Bằng chứng)] ... [Đóng]. Nút Đóng
          cùng dòng badge, góc phải, để trên mobile (360–430px) không rớt xuống dòng riêng. */}
      <div className="flex flex-col gap-1 bg-gradient-to-r from-[#3f7f6f] via-[#4a917f] to-[#5fa593] px-4 py-3 text-white shadow-sm sm:px-5">
        <div className="text-[11px] opacity-75">
          Hệ thống ký số dùng chung · {modunLabel(yeuCau.modun)}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-base font-bold">
          {loaiTaiLieuLabel(yeuCau.loai_tai_lieu)}
          {formatMaHoSoDisplay(yeuCau.ma_ho_so) && (
            <span className="rounded-md bg-white/15 px-2 py-0.5 font-mono text-xs font-semibold">
              {formatMaHoSoDisplay(yeuCau.ma_ho_so)}
            </span>
          )}
        </div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="rounded-full border border-white/30 bg-white/15 px-2.5 py-1 text-[11px] font-bold">
              {statusBadge}
            </span>
            {purchaseBanGhiId && (
              <button
                type="button"
                onClick={() => setEvidenceOpen(true)}
                className="inline-flex items-center gap-1 rounded-full border border-white/40 bg-white/20 px-2.5 py-1 text-[11px] font-bold hover:bg-white/30"
              >
                <BarChart3 size={12} /> Bằng chứng tồn kho
                {purchaseWarnCount > 0 && (
                  <span className="ml-0.5 rounded-full bg-red-500 px-1.5 text-[10px] leading-4 text-white">{purchaseWarnCount}</span>
                )}
              </button>
            )}
          </div>
          <button
            onClick={handleClose}
            className="shrink-0 rounded-full border border-white bg-white px-3 py-1 text-[11px] font-bold text-teal-700 shadow-sm hover:bg-teal-50"
          >
            Đóng
          </button>
        </div>
      </div>

      {pdfLoadError && (
        <div className="bg-amber-50 px-5 py-2 text-xs text-amber-700">{pdfLoadError}</div>
      )}

      {/* Lý do trả về — hiển thị rõ ràng ngay khi mở màn hình, không chỉ nằm trong tooltip
          ở badge danh sách (bug đã báo 2026-09-08: người Lập bảng không thấy nội dung trả
          về là gì). Chỉ hiện khi hồ sơ còn đang xử lý và đang thực sự có 1 lượt trả về chưa
          xử lý xong (tra_ve_ly_do bị xoá ngay khi ký lại thành công — xem signField()). */}
      {yeuCau.trang_thai === "dang_luan_chuyen" && yeuCau.tra_ve_ly_do && (
        <div className="border-b border-rose-200 bg-rose-50 px-5 py-3 text-sm text-rose-800">
          <p className="font-bold">
            Hồ sơ đã bị trả về{traVeByName ? ` bởi ${traVeByName}` : ""}
            {yeuCau.tra_ve_luc ? ` lúc ${fmtDateTime(yeuCau.tra_ve_luc)}` : ""}:
          </p>
          <p className="mt-0.5">{yeuCau.tra_ve_ly_do}</p>
        </div>
      )}

      {/* Workspace */}
      <div className="relative flex flex-1 overflow-hidden">
        <div className="flex-1 overflow-y-auto px-4 pb-32 pt-6">
          <div className="mx-auto flex max-w-2xl flex-col items-center gap-5">
            {Array.from({ length: numPages }, (_, i) => i + 1).map((p) => (
              <div
                key={p}
                ref={(el) => { pageWrapRefs.current[p] = el }}
                className="relative w-full rounded border border-slate-200 bg-white shadow-sm"
                style={pageDims[p] ? { maxWidth: `${Math.min(pageDims[p].w * PX_PER_PT, PAGE_MAX_PX)}px` } : undefined}
              >
                {pageImages[p] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={pageImages[p]} alt={`Trang ${p}`} className="block w-full rounded" />
                ) : (
                  <div
                    className="flex aspect-[210/297] w-full items-center justify-center rounded bg-slate-50"
                    style={pageDims[p] ? { aspectRatio: `${pageDims[p].w} / ${pageDims[p].h}` } : undefined}
                  >
                    <Loader2 className="animate-spin text-slate-300" size={24} />
                  </div>
                )}
                {/* Chỉ hiện nhãn trên khung 'chu_ky' (khung to hơn, đủ chỗ chữ) — khung
                    'ten' đi kèm ngay dưới không lặp lại nhãn để tránh chồng/vỡ dòng.
                    Viền/nền cũng CHỈ vẽ cho khung 'chu_ky' — khung 'ten' không có viền/nền
                    riêng (chỉ giữ vùng click/tọa độ) để tránh hiện thành 1 khung trống dư
                    thừa bên dưới khung 'chu_ky' đã có nhãn (bug đã báo 2026-09-03).
                    Nếu chủ khung ĐÃ ký (trang_thai='da_ky'), KHÔNG vẽ viền/nhãn giả nữa —
                    ảnh trang lúc này đã là bản PDF mới nhất, chữ ký thật của họ đã nằm sẵn
                    trong ảnh, vẽ đè lên sẽ che/chồng lên đúng chữ ký thật (bug đã báo
                    2026-09-04). */}
                {otherFields.filter((f) => f.trang === p).map((f) => {
                  const box = pxBoxFor(f)
                  if (!box) return null
                  const ownerSigned = nguoiKyStatusById.get(f.nguoi_ky_id) === "da_ky"
                  return (
                    <div
                      key={f.id}
                      title={f.nhan || f.loai}
                      className={`absolute overflow-hidden rounded-md opacity-70 ${
                        f.loai === "chu_ky" && !ownerSigned ? "border border-slate-300 bg-slate-100/70" : ""
                      }`}
                      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
                    >
                      {f.loai === "chu_ky" && !ownerSigned && (
                        <span className="block truncate px-1 text-center text-[9px] font-bold leading-tight text-slate-500">
                          {f.nhan || f.loai}
                        </span>
                      )}
                    </div>
                  )
                })}
                {myFields.filter((f) => f.trang === p).map((f) => {
                  const dim = pageDims[f.trang]
                  if (!dim) return null

                  // ten/ngay_ky/qr — giữ nguyên hành vi cũ: không hiển thị nội dung gì (chỉ giữ
                  // vùng toạ độ để không lệch layout), không tương tác. Vị trí cuối của "ten" đi
                  // kèm 1 chữ ký đã kéo/resize được tính lại ở handleConfirmSign, không cần hiện
                  // ở đây.
                  if (f.loai !== "chu_ky") {
                    const box = pxBoxFor(f)
                    if (!box) return null
                    return (
                      <div
                        key={f.id}
                        className="absolute"
                        style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
                      />
                    )
                  }

                  const isActivePreview = previewPage === p

                  // Sau khi đã ký, ảnh trang đã được tải lại từ file MỚI (đã có chữ ký thật
                  // stamp sẵn) — không được vẽ khối nền đặc màu đè lên, chỉ viền mảnh + 1 badge
                  // nhỏ góc trên-phải để không che chữ ký thật (bug đã báo 2026-09-08).
                  if (iAlreadySigned) {
                    const box = pxBoxFor(f)
                    if (!box) return null
                    return (
                      <div
                        key={f.id}
                        title={f.nhan || f.loai}
                        className="absolute rounded-md border-[1.5px] border-emerald-400"
                        style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
                      >
                        <span className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-[9px] font-bold text-white shadow">
                          ✓
                        </span>
                      </div>
                    )
                  }

                  // Chưa ký: hiện NGAY chữ ký thật của người đang xem tại đúng khung, cho phép
                  // kéo/resize trước khi xác nhận (thay vì chỉ thấy kết quả sau khi đã ký).
                  const box = adjust[f.id] ?? numBoxFromDefault(f, dim)
                  const sigUrl = mySigUrl
                  return (
                    <div
                      key={f.id}
                      title={f.nhan || f.loai}
                      className={`absolute touch-none select-none rounded-md border-[1.5px] transition-shadow ${
                        isActivePreview
                          ? "cursor-move border-emerald-600 bg-emerald-50/70 shadow-[0_0_0_3px_rgba(16,185,129,0.3)]"
                          : "cursor-move border-dashed border-sky-400 bg-sky-50/70"
                      }`}
                      style={{ left: `${box.leftPct}%`, top: `${box.topPct}%`, width: `${box.widthPct}%`, height: `${box.heightPct}%` }}
                      onPointerDown={(e) => handleSigDragStart(e, f, box)}
                      onPointerMove={(e) => handleSigDragMove(e, f, box)}
                      onPointerUp={handleSigDragEnd}
                      onPointerCancel={handleSigDragEnd}
                      onClick={() => { setPreviewPage(p); scrollToPage(p) }}
                    >
                      {sigUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={sigUrl}
                          alt="Chữ ký"
                          className="pointer-events-none h-full w-full object-contain"
                          onError={(e) => {
                            const target = e.currentTarget as HTMLImageElement
                            target.style.display = "none"
                            const sibling = target.nextElementSibling as HTMLElement | null
                            if (sibling) sibling.style.display = "block"
                          }}
                        />
                      ) : null}
                      <span
                        className="truncate px-1 text-center text-[9px] font-bold leading-tight text-sky-700"
                        style={{ display: sigUrl ? "none" : "block" }}
                      >
                        {f.nhan || f.loai}
                      </span>
                      <div
                        title="Kéo để đổi kích thước"
                        className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize touch-none rounded-sm border border-white bg-emerald-600 shadow"
                        onPointerDown={(e) => handleSigResizeStart(e, f, box)}
                        onPointerMove={(e) => handleSigResizeMove(e, f)}
                        onPointerUp={handleSigResizeEnd}
                        onPointerCancel={handleSigResizeEnd}
                      />
                    </div>
                  )
                })}
                <div className="absolute right-2 top-1.5 text-[10px] font-bold text-slate-300">
                  Trang {p}/{numPages}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Side panel desktop */}
        <div className="hidden w-64 shrink-0 overflow-y-auto border-l border-slate-200 bg-white p-4 pb-32 lg:block">
          <FlowList nguoiKyList={nguoiKyList} truongKyList={truongKyList} profiles={profiles} me={me} />
        </div>

        {/* Action bar */}
        <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-3.5 shadow-[0_-4px_12px_rgba(15,23,42,0.06)] lg:right-64">
          <div className="text-[12.5px] font-semibold text-slate-500">
            {!myNguoiKy
              ? "Bạn không có phần ký trên hồ sơ này — chỉ xem."
              : iAlreadySigned
                ? <>Bạn đã ký đủ <b className="text-slate-800">{mySignaturePositions.length}</b> khung trên hồ sơ này.</>
                : !myTurn
                  ? "Chưa tới lượt bạn — đang chờ người ký trước hoàn tất."
                  : <>Có <b className="text-slate-800">{mySignaturePositions.length}</b> khung cần ký — không cần đọc hết tài liệu.</>}
          </div>
          {myNguoiKy && !iAlreadySigned && myTurn && (
            <div className="flex gap-2.5">
              {canReturn && (
                <button
                  onClick={openReturn}
                  className="rounded-xl border border-rose-300 bg-white px-4 py-2 text-[13px] font-bold text-rose-600 hover:bg-rose-50"
                >
                  Trả về
                </button>
              )}
              <button
                onClick={onPreviewNext}
                disabled={!myFields.length}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-[13px] font-bold text-slate-700 hover:bg-slate-50"
              >
                {previewPage === -1 ? "Xem khung của tôi" : "Khung tiếp theo"}
              </button>
              <button
                onClick={openConfirm}
                className="rounded-xl bg-[#2f5d52] px-4 py-2 text-[13px] font-bold text-white hover:bg-[#1c3a32]"
              >
                Ký xác nhận
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Mobile flow bar */}
      <button
        onClick={() => setMobileFlowOpen((v) => !v)}
        className="flex items-center justify-between gap-2 border-t border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 lg:hidden"
      >
        <span>{nguoiKyList.length} người tham gia</span>
        {mobileFlowOpen ? <ChevronDown size={14} className="text-slate-400" /> : <ChevronUp size={14} className="text-slate-400" />}
      </button>

      {(mobileFlowOpen || confirmOpen || returnOpen) && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/35"
          onClick={() => {
            setMobileFlowOpen(false)
            if (!signing) setConfirmOpen(false)
            if (!returning) setReturnOpen(false)
          }}
        />
      )}

      {mobileFlowOpen && (
        <div className="fixed inset-x-0 bottom-0 z-50 max-h-[60vh] overflow-y-auto rounded-t-2xl bg-white p-4 shadow-[0_-12px_32px_rgba(15,23,42,0.25)] lg:hidden">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-extrabold uppercase tracking-wide text-slate-400">Luồng ký hồ sơ</h3>
            <button
              onClick={() => setMobileFlowOpen(false)}
              className="rounded-lg bg-slate-100 px-3 py-1 text-xs font-bold text-slate-500"
            >
              Đóng
            </button>
          </div>
          <FlowList nguoiKyList={nguoiKyList} truongKyList={truongKyList} profiles={profiles} me={me} />
        </div>
      )}

      {/* Confirm-sign sheet — mobile: bám đáy; từ sm: modal giữa màn hình.
          Lớp bọc `fixed inset-0 flex` là cách canh giữa DUY NHẤT an toàn ở đây: bản cũ đặt
          `inset-x-0` (left:0 + right:0) rồi ghi đè `left-1/2`, nhưng `right:0` vẫn còn hiệu lực
          nên hộp bị dồn về nửa phải — mép phải luôn rơi đúng 75% bề rộng màn hình, màn càng rộng
          càng lệch. */}
      {confirmOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
        <div className="w-full max-w-[420px] max-h-[85dvh] overflow-y-auto rounded-t-2xl bg-white p-5 shadow-[0_-12px_32px_rgba(15,23,42,0.25)] sm:rounded-2xl sm:shadow-2xl">
          <div className="mx-auto mb-3.5 h-1 w-10 rounded-full bg-slate-200 sm:hidden" />
          <div className="mb-1 flex items-start justify-between">
            <h4 className="text-[15px] font-extrabold text-slate-800">
              Xác nhận ký {mySignaturePositions.length} khung
            </h4>
            <button onClick={() => !signing && setConfirmOpen(false)} className="text-slate-400 hover:text-slate-600">
              <X size={18} />
            </button>
          </div>
          <p className="mb-4 text-xs text-slate-500">
            Chữ ký lấy từ hồ sơ của bạn — đã xem trực tiếp trên trang, chỉ cần nhập PIN để xác
            nhận, không vẽ tay.
          </p>
          <div className="mb-4 grid grid-cols-2 gap-2.5">
            <ReadonlyField label="Họ tên" value={me?.full_name || me?.username || ""} />
            <ReadonlyField label="Vai trò" value={roleLabelForMe} />
            <ReadonlyField label="Ngày ký" value={fmtDateTime(new Date().toISOString())} full />
            <div className="col-span-2">
              <label className="mb-1 block text-[10.5px] font-bold uppercase tracking-wide text-slate-400">
                PIN ký duyệt
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                // Enter = "Xác nhận ký" (cả phím Đi/Enter bàn phím số mobile), Esc = "Để sau".
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === "Enter") {
                    e.preventDefault()
                    if (!signing && pin.length > 0) void handleConfirmSign()
                  } else if (e.key === "Escape") {
                    e.preventDefault()
                    if (!signing) setConfirmOpen(false)
                  }
                }}
                enterKeyHint="done"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold tracking-widest outline-none focus:border-emerald-500"
                placeholder="••••"
                autoFocus
              />
              {pinError && <p className="mt-1 text-xs font-semibold text-red-600">{pinError}</p>}
            </div>
          </div>
          <div className="flex gap-2.5">
            <button
              onClick={() => setConfirmOpen(false)}
              disabled={signing}
              className="flex-1 rounded-xl border border-slate-300 bg-white py-2.5 text-sm font-bold text-slate-700 disabled:opacity-50"
            >
              Để sau
            </button>
            <button
              onClick={handleConfirmSign}
              disabled={signing}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#2f5d52] py-2.5 text-sm font-bold text-white disabled:opacity-60"
            >
              {signing && <Loader2 size={14} className="animate-spin" />}
              Xác nhận ký
            </button>
          </div>
        </div>
        </div>
      )}

      {/* Return-request sheet — cùng cơ chế canh giữa với sheet xác nhận ký ở trên. */}
      {returnOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
        <div className="w-full max-w-[420px] max-h-[85dvh] overflow-y-auto rounded-t-2xl bg-white p-5 shadow-[0_-12px_32px_rgba(15,23,42,0.25)] sm:rounded-2xl sm:shadow-2xl">
          <div className="mx-auto mb-3.5 h-1 w-10 rounded-full bg-slate-200 sm:hidden" />
          <div className="mb-1 flex items-start justify-between">
            <h4 className="text-[15px] font-extrabold text-slate-800">Trả về hồ sơ</h4>
            <button onClick={() => !returning && setReturnOpen(false)} className="text-slate-400 hover:text-slate-600">
              <X size={18} />
            </button>
          </div>
          <p className="mb-4 text-xs text-slate-500">
            Khung ký của người ký trước sẽ được đặt lại về &quot;chưa ký&quot; để họ sửa & ký lại.
            Chỉ dùng khi cần sửa vị trí ký/chọn nhầm người — nếu cần sửa nội dung/số liệu trên
            file, hãy dùng &quot;Hủy yêu cầu&quot; ở màn danh sách rồi tạo lại từ đầu.
          </p>
          <div className="mb-4">
            <label className="mb-1 block text-[10.5px] font-bold uppercase tracking-wide text-slate-400">
              Lý do trả về <span className="text-rose-500">*</span>
            </label>
            <textarea
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              rows={3}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-rose-500"
              placeholder="Vd: đặt sai vị trí ký, cần đổi người phê duyệt..."
              autoFocus
            />
            {returnError && <p className="mt-1 text-xs font-semibold text-red-600">{returnError}</p>}
          </div>
          <div className="flex gap-2.5">
            <button
              onClick={() => setReturnOpen(false)}
              disabled={returning}
              className="flex-1 rounded-xl border border-slate-300 bg-white py-2.5 text-sm font-bold text-slate-700 disabled:opacity-50"
            >
              Để sau
            </button>
            <button
              onClick={handleConfirmReturn}
              disabled={returning}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 py-2.5 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-60"
            >
              {returning && <Loader2 size={14} className="animate-spin" />}
              Trả về
            </button>
          </div>
        </div>
        </div>
      )}

      {/* Ngăn kéo "Bằng chứng tồn kho" — chỉ module Đề nghị mua. Số liệu là BẢN CHỤP lúc gửi ký. */}
      {purchaseBanGhiId && evidenceOpen && (
        <>
          <div className="fixed inset-0 z-40 bg-black/40" onClick={() => setEvidenceOpen(false)} />
          <div className="fixed inset-y-0 right-0 z-50 flex w-full flex-col bg-white shadow-2xl sm:w-[560px]">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <div>
                <p className="text-sm font-extrabold text-slate-800">Bằng chứng đề nghị mua</p>
                <p className="text-[11px] text-slate-500">Tồn kho, tiêu hao, lần mua trước — số liệu lúc người đề nghị gửi ký</p>
              </div>
              <button
                type="button"
                onClick={() => setEvidenceOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                aria-label="Đóng"
              >
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {purchaseError ? (
                <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{purchaseError}</p>
              ) : !purchaseLines ? (
                <p className="flex items-center gap-2 text-xs text-slate-500"><Loader2 size={14} className="animate-spin" /> Đang tải...</p>
              ) : purchaseLines.length === 0 ? (
                <p className="text-xs text-slate-500">Phiếu không có dòng vật tư.</p>
              ) : (
                purchaseLines.map((l, i) => {
                  const snap = l.insight_snapshot || null
                  const warns = snap ? insightWarnings(snap) : []
                  const open = evidenceExpanded[l.id] ?? true
                  return (
                    <div key={l.id} className="overflow-hidden rounded-lg border border-slate-200">
                      <button
                        type="button"
                        onClick={() => setEvidenceExpanded((prev) => ({ ...prev, [l.id]: !open }))}
                        aria-expanded={open}
                        className="flex w-full items-center gap-2 bg-slate-50 px-3 py-2 text-left hover:bg-slate-100"
                      >
                        <span className="text-xs font-bold text-slate-400">{i + 1}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-bold text-slate-800">{l.item_name}</span>
                          <span className="block text-[11px] text-slate-500">{l.item_code} · SL đề nghị {l.so_luong} {l.unit || ""}</span>
                        </span>
                        {warns.length > 0 && (
                          <span className="shrink-0 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">{warns.length} cảnh báo</span>
                        )}
                        {open ? <ChevronUp size={16} className="shrink-0 text-slate-400" /> : <ChevronDown size={16} className="shrink-0 text-slate-400" />}
                      </button>
                      {open && (snap ? (
                        <PurchaseInsightPanel insight={snap} unit={l.unit} capturedAt={snap.capturedAt} compact />
                      ) : (
                        <p className="px-3 py-2 text-xs text-slate-500">Phiếu gửi ký trước khi có tính năng chụp số liệu — không có bằng chứng.</p>
                      ))}
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </>
      )}

      {toast && (
        <div className="fixed left-1/2 top-4 z-[60] -translate-x-1/2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  )
}

function ReadonlyField({ label, value, full }: { label: string; value: string; full?: boolean }) {
  return (
    <div className={full ? "col-span-2" : ""}>
      <label className="mb-1 block text-[10.5px] font-bold uppercase tracking-wide text-slate-400">{label}</label>
      <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[13px] font-semibold text-slate-700">
        {value || "—"}
      </div>
    </div>
  )
}

function FlowList({
  nguoiKyList,
  truongKyList,
  profiles,
  me,
}: {
  nguoiKyList: NguoiKy[]
  truongKyList: TruongKy[]
  profiles: Record<string, ProfileLite>
  me: SessionUser | null
}) {
  return (
    <div className="flex flex-col gap-0">
      {nguoiKyList.map((n) => {
        const prof = profiles[n.user_id]
        const name = prof?.full_name || prof?.username || (n.user_id === me?.id ? "Bạn" : "—")
        const isMe = n.user_id === me?.id
        const dotClass =
          n.trang_thai === "da_ky"
            ? "bg-emerald-100 text-emerald-600"
            : isMe
              ? "bg-sky-100 text-sky-600"
              : "bg-slate-100 text-slate-400"
        // Tất cả vai trò của người này (có thể >1 nếu họ ký thay thêm vai trò khác) — mỗi vai
        // trò 1 dòng, giữ nguyên đầy đủ "(ký thay bởi...)" nếu có trong nhãn gốc.
        const roleLabels = distinctRoleLabelsOf(truongKyList, n.id, roleLabelOf(n.vai_tro))
        return (
          <div key={n.id} className="flex gap-2.5 border-b border-dashed border-slate-200 py-2.5 last:border-none">
            <div className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ${dotClass}`}>
              {n.trang_thai === "da_ky" ? "✓" : "·"}
            </div>
            <div>
              {roleLabels.map((label, i) => (
                <div key={i} className="text-[12.5px] font-bold text-slate-800">
                  {label}
                </div>
              ))}
              <div className="mt-0.5 text-xs text-slate-600">{name}{isMe ? " (bạn)" : ""}</div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {n.trang_thai === "da_ky" ? `Đã ký · ${fmtDateTime(n.ky_luc)}` : "Đang chờ"}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
