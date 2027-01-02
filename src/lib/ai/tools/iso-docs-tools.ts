// Domain Tools: Module ISO & Văn bản nội bộ (GĐ 1 — bổ sung Hybrid Search + Xuất Excel bảng kê).
// Tuân thủ Rule 33: Zero Hallucination, Zero Raw SQL, Strict Permission Parity, Read-Only mặc định.

import { getSupabaseAdmin } from "@/lib/supabase-admin"
import { isIsoFormApprover } from "@/app/api/iso/distribute/_auth"
import {
  canSeeGeneratedRow,
  decorateGeneratedRows,
  isMissingGeneratedTable,
  resolveGeneratedAccess,
} from "@/app/api/iso/generated-records/_lib"
import {
  GENERATED_RECORD_TABLE,
  GENERATED_STATUS_LABEL,
  GENERATED_STATUS_TONE,
  formatIsoDayVN,
  generatedFileBaseName,
  type GeneratedRecordLoai,
  type GeneratedRecordModun,
  type GeneratedRecordRow,
  type GeneratedRecordStatus,
} from "@/lib/iso/generated-record-types"
import {
  DOC_STATUS,
  FORM_STATUS,
  ISO_STATUS,
  type StatusTone,
} from "@/app/dashboard/_components/doc-ui/status-registry"
import {
  canSignStep,
  stepSignerUserId,
  type ThuTuKyStep,
} from "@/app/dashboard/documents/_components/documents-types"
import {
  ISO_DIST_ROLE_LABEL,
  normalizeDistRole as normalizeIsoDistRole,
  type IsoDistItemType,
} from "@/lib/iso-distribution"
import {
  VAN_BAN_DIST_ROLE_LABEL,
  normalizeDistRole as normalizeVbDistRole,
} from "@/lib/documents-distribution"
import {
  MAX_SAFE_ZIP_FILES,
  type AssistantCard,
  type AssistantCardItem,
  type AssistantDownloadAction,
  type AssistantDownloadItem,
  type AssistantExcelAction,
  type AssistantQuickAction,
} from "@/lib/ai/doc-assistant-types"
import {
  buildSignedExcelAction,
  embedTextForHybridSearch,
  fmtDateShort,
  getTodayVN,
  normalizeVi,
  resolveDepartmentFilter,
  sanitizeBool,
  sanitizeDate,
  sanitizeFileSegment,
  sanitizeStr,
  scoreHybridKeywordMatch,
  toVnDay,
  type AssistantActorContext,
  type ToolExecutionOutput,
} from "./shared"

const VALID_SYS_LOAI = new Set<GeneratedRecordLoai>(["F01", "F02", "F04", "F05", "F06", "F07", "F09", "F11", "F12", "F13", "F14"])
const VALID_SYS_MODUN = new Set<GeneratedRecordModun>(["product", "attendance", "storage"])
const VALID_SYS_STATUS = new Set<GeneratedRecordStatus>([
  "chua_gui_ky",
  "cho_ky",
  "tra_ve",
  "da_phe_duyet",
  "het_hieu_luc",
])
const VALID_ISO_STATUS = new Set([
  "draft",
  "cho_xem_xet",
  "cho_phe_duyet",
  "co_hieu_luc",
  "het_hieu_luc",
  "tra_ve",
  "bi_tu_choi_phe_duyet",
])
const VALID_FORM_STATUS = new Set([
  "draft",
  "cho_xem_xet",
  "cho_phe_duyet",
  "da_phe_duyet",
  "tra_ve",
  "tu_choi",
])
const VALID_VB_STATUS = new Set([
  "draft",
  "cho_ky_phong_ban",
  "cho_phe_duyet",
  "da_phe_duyet",
  "tra_ve",
])
const VALID_DIST_ROLE = new Set(["xu_ly_chinh", "phoi_hop", "xem_de_biet"])

// ─── Declarations ────────────────────────────────────────────────────────────

export function getIsoDocsFunctionDeclarations(ctx: AssistantActorContext): Array<Record<string, unknown>> {
  const decls: Array<Record<string, unknown>> = []

  if (ctx.canIsoView) {
    decls.push(
      {
        name: "query_system_records",
        description:
          "Lọc, đếm, xuất Excel bảng kê và chuẩn bị tải ZIP Tài liệu hệ thống ISO (iso_generated_records: F01, F02, F05 theo dõi cán sấy Mủ tạp, F06 theo dõi cán sấy Mủ nước, F07 cân ép bao gói, F09, F11, F12, F13 kiểm tra thiết bị đo từ Thành phẩm & Chấm công).",
        parameters: {
          type: "OBJECT",
          properties: {
            loai: { type: "STRING", enum: ["F01", "F02", "F05", "F06", "F07", "F09", "F11", "F12", "F13"], description: "Loại phiếu hệ thống." },
            ma_tai_lieu: { type: "STRING", description: "Mã tài liệu đầy đủ hoặc một phần (vd: NMCB-QT01-F11 hoặc F11)." },
            modun: { type: "STRING", enum: ["product", "attendance"], description: "Phân hệ nguồn." },
            phong_ban: { type: "STRING", description: "Tên hoặc mã phòng ban (vd: NMCB, nhà máy chế biến)." },
            from_date: { type: "STRING", description: "Ngày bắt đầu YYYY-MM-DD." },
            to_date: { type: "STRING", description: "Ngày kết thúc YYYY-MM-DD." },
            trang_thai: {
              type: "STRING",
              enum: ["chua_gui_ky", "cho_ky", "tra_ve", "da_phe_duyet", "het_hieu_luc"],
              description: "Trạng thái phiếu.",
            },
            keyword: { type: "STRING", description: "Từ khóa tìm trong tiêu đề, dây chuyền, mã tài liệu." },
            only_my_turn: { type: "BOOLEAN", description: "True nếu chỉ hỏi phiếu đang tới lượt người dùng ký." },
            wants_download: { type: "BOOLEAN", description: "True nếu muốn tải file PDF gốc (ZIP) về máy." },
            wants_export_excel: { type: "BOOLEAN", description: "True nếu muốn xuất file Excel (.xlsx) tổng hợp danh sách." },
          },
        },
      },
      {
        name: "query_iso_documents",
        description:
          "Tìm kiếm thông minh (Hybrid Search: từ khóa + mô tả + ngữ nghĩa vector), lọc, đếm, tải ZIP hoặc xuất Excel Tài liệu ISO (Quy trình QT, Hướng dẫn HD, Biểu mẫu F, Phụ lục PL...). Rất phù hợp cho câu hỏi tình huống như 'tìm biểu mẫu khắc phục điểm không phù hợp đánh giá ISO', 'tài liệu NMCB hết hiệu lực'.",
        parameters: {
          type: "OBJECT",
          properties: {
            phong_ban: { type: "STRING", description: "Tên hoặc mã phòng ban (vd: NMCB, QLCL)." },
            loai_tai_lieu: { type: "STRING", description: "Mã loại tài liệu (QT, HD, F, PL, CS, ST, MT, QD)." },
            trang_thai: {
              type: "STRING",
              enum: [
                "draft",
                "cho_xem_xet",
                "cho_phe_duyet",
                "co_hieu_luc",
                "het_hieu_luc",
                "tra_ve",
                "bi_tu_choi_phe_duyet",
              ],
              description: "Trạng thái tài liệu ISO.",
            },
            cap_tl: { type: "STRING", description: "Cấp tài liệu (Cấp 1, Cấp 2)." },
            standard: { type: "STRING", description: "Tiêu chuẩn ISO (9001, 14001, 45001, EUDR)." },
            keyword: {
              type: "STRING",
              description: "Từ khóa hoặc mô tả tình huống cần tìm (hỗ trợ tìm theo ngữ nghĩa và mô tả tìm kiếm).",
            },
            only_parent: { type: "BOOLEAN", description: "True nếu chỉ lấy tài liệu cha." },
            only_my_turn: { type: "BOOLEAN", description: "True nếu hỏi tài liệu đang chờ chính họ duyệt/xử lý." },
            wants_download: { type: "BOOLEAN", description: "True nếu muốn tải các file tài liệu gốc (ZIP)." },
            wants_export_excel: { type: "BOOLEAN", description: "True nếu muốn xuất file Excel (.xlsx) bảng kê danh sách." },
          },
        },
      },
      {
        name: "query_iso_forms",
        description:
          "Lọc, đếm, xuất Excel hoặc tải ZIP Hồ sơ thực hiện ISO lập tay (iso_form_instances).",
        parameters: {
          type: "OBJECT",
          properties: {
            ma_tai_lieu: { type: "STRING", description: "Mã biểu mẫu gốc." },
            phong_ban: { type: "STRING", description: "Tên hoặc mã phòng ban." },
            trang_thai: {
              type: "STRING",
              enum: ["draft", "cho_xem_xet", "cho_phe_duyet", "da_phe_duyet", "tra_ve", "tu_choi"],
              description: "Trạng thái hồ sơ thực hiện.",
            },
            from_date: { type: "STRING", description: "Ngày tạo bắt đầu YYYY-MM-DD." },
            to_date: { type: "STRING", description: "Ngày tạo kết thúc YYYY-MM-DD." },
            keyword: { type: "STRING", description: "Từ khóa trong tiêu đề hoặc mã biểu mẫu." },
            only_my_turn: { type: "BOOLEAN", description: "True nếu chỉ lấy hồ sơ đang tới lượt người dùng ký/duyệt." },
            wants_download: { type: "BOOLEAN", description: "True nếu muốn tải file hồ sơ gốc (ZIP)." },
            wants_export_excel: { type: "BOOLEAN", description: "True nếu muốn xuất file Excel (.xlsx) danh sách." },
          },
        },
      },
    )
  }

  if (ctx.canDocsView) {
    decls.push({
      name: "query_van_ban",
      description:
        "Tìm kiếm thông minh (Hybrid Search: từ khóa + mô tả + ngữ nghĩa vector), lọc, đếm, tải ZIP hoặc xuất Excel Văn bản nội bộ (van_ban_documents). Tuân thủ tuyệt đối quyền xem giới hạn/công khai.",
      parameters: {
        type: "OBJECT",
        properties: {
          loai_van_ban: { type: "STRING", description: "Loại văn bản (Tờ trình, Công văn, Quyết định, Thông báo...)." },
          phong_ban: { type: "STRING", description: "Tên hoặc mã phòng ban (KHXD, TCHC, NMCB...)." },
          trang_thai: {
            type: "STRING",
            enum: ["draft", "cho_ky_phong_ban", "cho_phe_duyet", "da_phe_duyet", "tra_ve"],
            description: "Trạng thái văn bản.",
          },
          from_date: { type: "STRING", description: "Ngày bắt đầu YYYY-MM-DD." },
          to_date: { type: "STRING", description: "Ngày kết thúc YYYY-MM-DD." },
          keyword: { type: "STRING", description: "Từ khóa hoặc nội dung/chủ đề văn bản cần tìm." },
          only_my_turn: { type: "BOOLEAN", description: "True nếu hỏi văn bản đang chờ chính họ ký/duyệt." },
          wants_download: { type: "BOOLEAN", description: "True nếu muốn tải các file văn bản gốc (ZIP)." },
          wants_export_excel: { type: "BOOLEAN", description: "True nếu muốn xuất file Excel (.xlsx) tổng hợp danh sách." },
        },
      },
    })
  }

  if (ctx.canIsoView || ctx.canDocsView) {
    decls.push({
      name: "query_distribution_status",
      description:
        "Tra cứu tiến độ phân phối (ai đã xem, ai chưa xem, ai đã tải, quá hạn xử lý) cho tài liệu ISO / hồ sơ / văn bản; hoặc danh sách phân phối cho chính người hỏi mà họ chưa xem.",
      parameters: {
        type: "OBJECT",
        properties: {
          domain: { type: "STRING", enum: ["iso", "documents", "all"], description: "Miền cần tra cứu." },
          code_or_keyword: { type: "STRING", description: "Mã tài liệu/văn bản hoặc từ khóa tên." },
          filter_mode: {
            type: "STRING",
            enum: ["unviewed", "viewed", "overdue", "all", "my_unviewed", "my_receipts"],
            description: "Chế độ lọc người nhận.",
          },
          vai_tro: {
            type: "STRING",
            enum: ["xu_ly_chinh", "phoi_hop", "xem_de_biet"],
            description: "Lọc theo vai trò phân phối.",
          },
        },
      },
    })
  }

  return decls
}

// ─── Tool 1: query_system_records ────────────────────────────────────────────

async function execQuerySystemRecords(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canIsoView) {
    return {
      toolName: "query_system_records",
      modelResponse: { error: "Người dùng không có quyền xem module ISO (iso.view)." },
      cards: [],
      quickActions: [],
    }
  }

  const rawLoai = sanitizeStr(args.loai, 10).toUpperCase() as GeneratedRecordLoai
  const loai = VALID_SYS_LOAI.has(rawLoai) ? rawLoai : ""
  const maTaiLieu = sanitizeStr(args.ma_tai_lieu, 60)
  const rawModun = sanitizeStr(args.modun, 20) as GeneratedRecordModun
  const modun = VALID_SYS_MODUN.has(rawModun) ? rawModun : ""
  const pbCode = resolveDepartmentFilter(sanitizeStr(args.phong_ban, 80), ctx.departments)
  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const rawStatus = sanitizeStr(args.trang_thai, 30) as GeneratedRecordStatus
  const trangThai = VALID_SYS_STATUS.has(rawStatus) ? rawStatus : ""
  const keyword = sanitizeStr(args.keyword, 100)
  const onlyMyTurn = sanitizeBool(args.only_my_turn)
  const wantsDownload = sanitizeBool(args.wants_download)
  const wantsExportExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const access = await resolveGeneratedAccess(ctx.actor, "all")
  const hasRange = Boolean(fromDate || toDate)

  const rawRows: GeneratedRecordRow[] = []
  const PAGE = 1000
  const MAX_FETCH = hasRange ? 3000 : 1000

  for (let offset = 0; offset < MAX_FETCH; offset += PAGE) {
    let q = sb
      .from(GENERATED_RECORD_TABLE)
      .select("*")
      .eq("factory_id", ctx.actor.factoryId)
      .order("ngay", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })

    if (fromDate) q = q.gte("ngay", fromDate)
    if (toDate) q = q.lte("ngay", toDate)
    if (trangThai) q = q.eq("trang_thai", trangThai)
    if (loai) q = q.eq("loai", loai)
    if (modun) q = q.eq("modun", modun)
    if (pbCode) q = q.eq("phong_ban", pbCode)

    if (!access.seeAll) {
      const conds = [`nguoi_lap_id.eq.${ctx.actor.userId}`, `nguoi_ky_ids.cs.{${ctx.actor.userId}}`]
      if (access.deptCode && /^[A-Za-z0-9_]+$/.test(access.deptCode)) {
        conds.push(`phong_ban.eq.${access.deptCode}`)
      }
      if (access.leaderDeptCode && access.leaderDeptCode !== access.deptCode && /^[A-Za-z0-9_]+$/.test(access.leaderDeptCode)) {
        conds.push(`phong_ban.eq.${access.leaderDeptCode}`)
      }
      if (access.distributedIds.size > 0) {
        conds.push(`id.in.(${[...access.distributedIds].join(",")})`)
      }
      q = q.or(conds.join(","))
    }

    const limit = Math.min(PAGE, MAX_FETCH - rawRows.length)
    const { data, error } = await q.range(offset, offset + limit - 1)
    if (error) {
      if (isMissingGeneratedTable(error)) {
        return {
          toolName: "query_system_records",
          modelResponse: { totalCount: 0, note: "Chưa có dữ liệu bảng tài liệu hệ thống." },
          cards: [],
          quickActions: [],
        }
      }
      throw new Error(error.message)
    }
    rawRows.push(...((data || []) as GeneratedRecordRow[]))
    if (!data || data.length < limit) break
  }

  const maNorm = maTaiLieu ? normalizeVi(maTaiLieu) : ""
  const kwNorm = keyword ? normalizeVi(keyword) : ""
  let filtered = rawRows.filter((r) => {
    if (!canSeeGeneratedRow(r, ctx.actor, access)) return false
    if (maNorm) {
      const rMa = normalizeVi(r.ma_tai_lieu || "")
      const rLoai = normalizeVi(r.loai || "")
      if (!rMa.includes(maNorm) && rLoai !== maNorm) return false
    }
    if (kwNorm) {
      const hay = normalizeVi(`${r.ma_tai_lieu} ${r.tieu_de} ${r.day_chuyen || ""} ${r.phong_ban || ""}`)
      if (!hay.includes(kwNorm)) return false
    }
    return true
  })

  if (onlyMyTurn) {
    const decoratedAll = await decorateGeneratedRows(filtered, ctx.actor)
    filtered = decoratedAll.filter((r) => r.toi_luot_ky)
  }

  const qs = new URLSearchParams({ tab: "system" })
  if (loai) qs.set("ma", loai)
  else if (maTaiLieu) qs.set("ma", maTaiLieu)
  if (modun) qs.set("modun", modun)
  if (pbCode) qs.set("pb", pbCode)
  if (fromDate) qs.set("from", fromDate)
  if (toDate) qs.set("to", toDate)
  if (trangThai) qs.set("status", trangThai)
  if (keyword) qs.set("q", keyword)
  const moreHref = `/dashboard/iso/forms?${qs.toString()}`

  const byStatus: Record<string, number> = {}
  const byCode: Record<string, number> = {}
  for (const r of filtered) {
    const stLabel = GENERATED_STATUS_LABEL[r.trang_thai] || r.trang_thai
    byStatus[stLabel] = (byStatus[stLabel] || 0) + 1
    byCode[r.ma_tai_lieu] = (byCode[r.ma_tai_lieu] || 0) + 1
  }

  const items: AssistantCardItem[] = filtered.slice(0, 8).map((r) => ({
    id: r.id,
    code: r.ma_tai_lieu,
    title: r.tieu_de,
    subtitle: r.day_chuyen ? `Dây chuyền: ${r.day_chuyen}` : null,
    department: r.phong_ban,
    date: formatIsoDayVN(r.ngay),
    statusLabel: GENERATED_STATUS_LABEL[r.trang_thai] || r.trang_thai,
    statusTone: GENERATED_STATUS_TONE[r.trang_thai] || "draft",
    href: `/dashboard/iso/forms/he-thong/${r.id}`,
  }))

  const labelParts = [
    loai || maTaiLieu || "Tài liệu hệ thống",
    pbCode ? `(${pbCode})` : "",
    fromDate && toDate
      ? `${formatIsoDayVN(fromDate)} – ${formatIsoDayVN(toDate)}`
      : fromDate
        ? `từ ${formatIsoDayVN(fromDate)}`
        : toDate
          ? `đến ${formatIsoDayVN(toDate)}`
          : "",
  ].filter(Boolean)

  const cards: AssistantCard[] =
    filtered.length > 0
      ? [
          {
            id: `sys-${Date.now()}`,
            title: labelParts.join(" · "),
            kpiLabel: `${filtered.length} phiếu hệ thống`,
            totalCount: filtered.length,
            items,
            moreHref,
            moreLabel: filtered.length > 8 ? `Xem tất cả ${filtered.length} phiếu trên trang` : "Mở danh sách đã lọc",
          },
        ]
      : []

  const rangeSuffix =
    fromDate && toDate
      ? `${fromDate}_den_${toDate}`
      : fromDate
        ? `tu_${fromDate}`
        : toDate
          ? `den_${toDate}`
          : getTodayVN()

  let downloadAction: AssistantDownloadAction | null = null
  if (wantsDownload && filtered.length > 0) {
    const codePart = sanitizeFileSegment(loai || maTaiLieu || "Tai_lieu_he_thong", "Tai_lieu_he_thong")
    const suggestedFileName = `${codePart}_${rangeSuffix}.zip`

    if (filtered.length > MAX_SAFE_ZIP_FILES) {
      downloadAction = {
        kind: "zip_system_records",
        label: `Tìm thấy ${filtered.length} phiếu (vượt giới hạn ${MAX_SAFE_ZIP_FILES} file/lần ZIP)`,
        totalCount: filtered.length,
        maxSafeCount: MAX_SAFE_ZIP_FILES,
        autoDownload: false,
        suggestedFileName,
        items: [],
        exceededLimit: true,
        fallbackHref: moreHref,
      }
    } else {
      const dlItems: AssistantDownloadItem[] = filtered.map((r) => ({
        id: r.id,
        fileUrlEndpoint: `/api/iso/generated-records/${r.id}/file-url?download=1`,
        folderName: sanitizeFileSegment(r.ma_tai_lieu || r.loai || "Khac", "Khac"),
        fileBaseName: sanitizeFileSegment(generatedFileBaseName(r), r.id),
      }))
      downloadAction = {
        kind: "zip_system_records",
        label: `Tải ${dlItems.length} phiếu hệ thống (ZIP)`,
        totalCount: dlItems.length,
        maxSafeCount: MAX_SAFE_ZIP_FILES,
        autoDownload: true,
        suggestedFileName,
        items: dlItems,
      }
    }
  }

  let excelAction: AssistantExcelAction | null = null
  if (wantsExportExcel && filtered.length > 0) {
    const fileName = `Bang_ke_Tai_lieu_he_thong_${rangeSuffix}.xlsx`
    excelAction = buildSignedExcelAction(ctx, {
      label: `Xuất Excel bảng kê (${filtered.length} phiếu)`,
      spec: {
        fileName,
        sheets: [
          {
            name: "Tong hop",
            title: `TỔNG HỢP TÀI LIỆU HỆ THỐNG ISO (${labelParts.join(" · ")})`,
            subtitle: `Tổng số: ${filtered.length} phiếu`,
            columns: [
              { key: "stt", header: "STT", width: 8, align: "center" },
              { key: "ma", header: "Mã biểu mẫu", width: 22 },
              { key: "so_luong", header: "Số lượng phiếu", width: 18, align: "right", numFmt: "#,##0" },
            ],
            rows: Object.entries(byCode).map(([ma, count], idx) => ({
              stt: idx + 1,
              ma,
              so_luong: count,
            })),
            totalsRow: { stt: "", ma: "TỔNG CỘNG", so_luong: filtered.length },
          },
          {
            name: "Chi tiet",
            title: `DANH SÁCH CHI TIẾT (${labelParts.join(" · ")})`,
            columns: [
              { key: "stt", header: "STT", width: 8, align: "center" },
              { key: "ngay", header: "Ngày", width: 14, align: "center" },
              { key: "ma", header: "Mã biểu mẫu", width: 20 },
              { key: "tieu_de", header: "Tiêu đề", width: 42 },
              { key: "phong_ban", header: "Phòng ban", width: 14, align: "center" },
              { key: "day_chuyen", header: "Dây chuyền", width: 16 },
              { key: "trang_thai", header: "Trạng thái", width: 18 },
            ],
            rows: filtered.slice(0, 1000).map((r, idx) => ({
              stt: idx + 1,
              ngay: formatIsoDayVN(r.ngay),
              ma: r.ma_tai_lieu,
              tieu_de: r.tieu_de,
              phong_ban: r.phong_ban || "",
              day_chuyen: r.day_chuyen || "",
              trang_thai: GENERATED_STATUS_LABEL[r.trang_thai] || r.trang_thai,
            })),
          },
        ],
      },
    })
  }

  const quickActions: AssistantQuickAction[] =
    filtered.length > 0 ? [{ type: "link", label: "Mở danh sách Tài liệu hệ thống", href: moreHref }] : []

  return {
    toolName: "query_system_records",
    modelResponse: {
      totalCount: filtered.length,
      filtersApplied: { loai, maTaiLieu, modun, phongBan: pbCode, fromDate, toDate, trangThai, keyword, onlyMyTurn },
      byStatus,
      byCode,
      downloadPrepared: downloadAction
        ? { count: downloadAction.totalCount, autoDownload: downloadAction.autoDownload, exceededLimit: !!downloadAction.exceededLimit }
        : null,
      excelPrepared: excelAction ? { fileName: excelAction.fileName, rowCount: excelAction.rowCount } : null,
      sampleItems: filtered.slice(0, 8).map((r) => ({
        ma_tai_lieu: r.ma_tai_lieu,
        tieu_de: r.tieu_de,
        ngay: r.ngay,
        phong_ban: r.phong_ban,
        trang_thai: GENERATED_STATUS_LABEL[r.trang_thai] || r.trang_thai,
      })),
    },
    cards,
    downloadAction,
    excelAction,
    quickActions,
  }
}

// ─── Tool 2: query_iso_documents (Hybrid Search: Keyword + mo_ta_tim_kiem + Vector) ───

type IsoDocRow = {
  id: string
  ma_tai_lieu: string | null
  ten_tai_lieu: string
  loai_tai_lieu: string | null
  phong_ban: string | null
  cap_tl: string | null
  lan_ban_hanh: string | null
  trang_thai: string
  mo_ta_tim_kiem: string | null
  ngay_hieu_luc: string | null
  ngay_het_hieu_luc: string | null
  parent_doc_id: string | null
  created_by: string | null
  soan_thao_user_id: string | null
  xem_xet_user_id: string | null
  phe_duyet_user_id: string | null
  file_signed_pdf_url: string | null
  file_signed_office_url: string | null
  file_goc_url: string | null
  updated_at: string | null
}

function isIsoDocParticipantServer(doc: IsoDocRow, uid: string): boolean {
  return (
    doc.created_by === uid ||
    doc.soan_thao_user_id === uid ||
    doc.xem_xet_user_id === uid ||
    doc.phe_duyet_user_id === uid
  )
}

function canSeeIsoDocServer(
  doc: IsoDocRow,
  ctx: AssistantActorContext,
  participantDocIds: Set<string>,
  distributedDocIds: Set<string>,
): boolean {
  if (ctx.actor.isAdmin) return true
  const isPart =
    isIsoDocParticipantServer(doc, ctx.actor.userId) ||
    (!!doc.parent_doc_id && participantDocIds.has(doc.parent_doc_id))
  if (isPart) return true
  if (!ctx.canIsoLibrary) {
    if (!distributedDocIds.has(doc.id)) return false
    if (doc.trang_thai === "het_hieu_luc") return ctx.canIsoExpired
    return doc.trang_thai === "co_hieu_luc"
  }
  if (doc.trang_thai === "co_hieu_luc") return true
  if (doc.trang_thai === "het_hieu_luc") return ctx.canIsoExpired
  return false
}

function canOpenIsoDocFileServer(doc: IsoDocRow, ctx: AssistantActorContext): boolean {
  if (ctx.actor.isAdmin) return true
  if (doc.trang_thai !== "het_hieu_luc") return true
  if (ctx.canIsoExpired) return true
  return isIsoDocParticipantServer(doc, ctx.actor.userId)
}

async function execQueryIsoDocuments(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canIsoView) {
    return {
      toolName: "query_iso_documents",
      modelResponse: { error: "Người dùng không có quyền xem module ISO (iso.view)." },
      cards: [],
      quickActions: [],
    }
  }

  const pbCode = resolveDepartmentFilter(sanitizeStr(args.phong_ban, 80), ctx.departments)
  const loai = sanitizeStr(args.loai_tai_lieu, 20).toUpperCase()
  const rawStatus = sanitizeStr(args.trang_thai, 30)
  const trangThai = VALID_ISO_STATUS.has(rawStatus) ? rawStatus : ""
  const capTl = sanitizeStr(args.cap_tl, 20)
  const standard = sanitizeStr(args.standard, 40)
  const keyword = sanitizeStr(args.keyword, 150)
  const onlyParent = sanitizeBool(args.only_parent)
  const onlyMyTurn = sanitizeBool(args.only_my_turn)
  const wantsDownload = sanitizeBool(args.wants_download)
  const wantsExportExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const [docsRes, distRes, stdRes, queryEmbedding] = await Promise.all([
    sb
      .from("iso_documents")
      .select(
        "id, ma_tai_lieu, ten_tai_lieu, loai_tai_lieu, phong_ban, cap_tl, lan_ban_hanh, trang_thai, mo_ta_tim_kiem, ngay_hieu_luc, ngay_het_hieu_luc, parent_doc_id, created_by, soan_thao_user_id, xem_xet_user_id, phe_duyet_user_id, file_signed_pdf_url, file_signed_office_url, file_goc_url, updated_at",
      )
      .eq("factory_id", ctx.actor.factoryId)
      .order("updated_at", { ascending: false }),
    !ctx.canIsoLibrary
      ? sb
          .from("iso_distribution_recipients")
          .select("iso_document_id")
          .eq("factory_id", ctx.actor.factoryId)
          .eq("recipient_user_id", ctx.actor.userId)
          .not("iso_document_id", "is", null)
      : Promise.resolve({ data: [] as Array<{ iso_document_id: string | null }> }),
    standard
      ? Promise.all([
          sb.from("iso_standards").select("id, tieu_chuan, ten_tieu_chuan").eq("is_active", true),
          sb.from("iso_document_standards").select("doc_id, standard_id").eq("factory_id", ctx.actor.factoryId),
        ])
      : Promise.resolve(null),
    keyword ? embedTextForHybridSearch(keyword) : Promise.resolve(null),
  ])

  if (docsRes.error) throw new Error(docsRes.error.message)
  const allRows = (docsRes.data || []) as IsoDocRow[]
  const uid = ctx.actor.userId
  const participantDocIds = new Set(allRows.filter((d) => isIsoDocParticipantServer(d, uid)).map((d) => d.id))
  const distributedDocIds = new Set(
    ((distRes.data || []) as Array<{ iso_document_id: string | null }>)
      .map((r) => r.iso_document_id)
      .filter((v): v is string => !!v),
  )

  // Hybrid Vector Search (match_iso_templates) nếu có embedding
  const vectorScoreById = new Map<string, number>()
  if (queryEmbedding) {
    try {
      const { data: vecData } = await sb.rpc("match_iso_templates", {
        query_embedding: queryEmbedding,
        p_factory_id: ctx.actor.factoryId,
        match_count: 20,
      })
      for (const row of (vecData || []) as Array<{ id: string; similarity: number }>) {
        if (row.id && typeof row.similarity === "number" && row.similarity >= 0.45) {
          vectorScoreById.set(row.id, row.similarity)
        }
      }
    } catch {
      // Không chặn nếu RPC chưa có/lỗi — fallback về keyword scoring
    }
  }

  let matchedStdDocIds: Set<string> | null = null
  if (stdRes) {
    const stdNorm = normalizeVi(standard)
    const stdRows = (stdRes[0].data || []) as Array<{ id: number; tieu_chuan: string; ten_tieu_chuan: string }>
    const matchedStdIds = new Set(
      stdRows
        .filter((s) => normalizeVi(`${s.tieu_chuan} ${s.ten_tieu_chuan}`).includes(stdNorm))
        .map((s) => s.id),
    )
    const linkRows = (stdRes[1].data || []) as Array<{ doc_id: string; standard_id: number }>
    matchedStdDocIds = new Set(linkRows.filter((l) => matchedStdIds.has(l.standard_id)).map((l) => l.doc_id))
  }

  const capNorm = capTl ? normalizeVi(capTl) : ""

  const scored: Array<{ doc: IsoDocRow; score: number }> = []
  for (const d of allRows) {
    if (!canSeeIsoDocServer(d, ctx, participantDocIds, distributedDocIds)) continue
    if (pbCode && (d.phong_ban || "").toUpperCase() !== pbCode.toUpperCase()) continue
    if (loai && (d.loai_tai_lieu || "").toUpperCase() !== loai) continue
    if (trangThai && d.trang_thai !== trangThai) continue
    if (onlyParent && d.parent_doc_id) continue
    if (capNorm && !normalizeVi(d.cap_tl || "").includes(capNorm)) continue
    if (matchedStdDocIds && !matchedStdDocIds.has(d.id)) continue
    if (onlyMyTurn) {
      const myTurn =
        (d.trang_thai === "cho_xem_xet" && d.xem_xet_user_id === uid) ||
        (d.trang_thai === "cho_phe_duyet" && d.phe_duyet_user_id === uid) ||
        (d.trang_thai === "bi_tu_choi_phe_duyet" && d.xem_xet_user_id === uid) ||
        (d.trang_thai === "tra_ve" && d.soan_thao_user_id === uid)
      if (!myTurn) continue
    }

    if (keyword) {
      const kwScore = scoreHybridKeywordMatch(keyword, {
        code: d.ma_tai_lieu,
        title: d.ten_tai_lieu,
        desc: d.mo_ta_tim_kiem,
        extra: `${d.phong_ban || ""} ${d.loai_tai_lieu || ""}`,
      })
      const vecScore = vectorScoreById.get(d.id) || 0
      if (kwScore <= 0 && vecScore <= 0) continue
      const finalScore =
        kwScore > 0 && vecScore > 0
          ? Math.min(0.99, Math.max(kwScore, vecScore) + 0.04)
          : Math.max(kwScore, vecScore)
      scored.push({ doc: d, score: finalScore })
    } else {
      scored.push({ doc: d, score: 1 })
    }
  }

  if (keyword) {
    scored.sort((a, b) => b.score - a.score)
  }
  const visible = scored.map((s) => s.doc)

  const qs = new URLSearchParams()
  if (pbCode) qs.set("pb", pbCode)
  if (trangThai) qs.set("status", trangThai)
  if (loai) qs.set("loai", loai)
  if (capTl) qs.set("cap", capTl)
  if (keyword) qs.set("q", keyword)
  if (onlyMyTurn) qs.set("status", "cho_ban")
  const moreHref = `/dashboard/iso/documents${qs.toString() ? `?${qs.toString()}` : ""}`

  const byStatus: Record<string, number> = {}
  for (const d of visible) {
    const label = ISO_STATUS[d.trang_thai]?.label || d.trang_thai
    byStatus[label] = (byStatus[label] || 0) + 1
  }

  const items: AssistantCardItem[] = visible.slice(0, 8).map((d) => {
    const st = ISO_STATUS[d.trang_thai] || { label: d.trang_thai, tone: "draft" as StatusTone }
    return {
      id: d.id,
      code: d.ma_tai_lieu,
      title: d.ten_tai_lieu,
      subtitle: [d.loai_tai_lieu, d.lan_ban_hanh ? `LBH ${d.lan_ban_hanh}` : ""].filter(Boolean).join(" · ") || null,
      department: d.phong_ban,
      date: fmtDateShort(d.ngay_hieu_luc || d.updated_at),
      statusLabel: st.label,
      statusTone: st.tone,
      href: `/dashboard/iso/documents/${d.id}`,
    }
  })

  const titleParts = [
    "Tài liệu ISO",
    pbCode || "",
    trangThai ? ISO_STATUS[trangThai]?.label || trangThai : "",
    loai || "",
  ].filter(Boolean)

  const cards: AssistantCard[] =
    visible.length > 0
      ? [
          {
            id: `isodoc-${Date.now()}`,
            title: titleParts.join(" · "),
            kpiLabel: `${visible.length} tài liệu ISO${keyword && vectorScoreById.size > 0 ? " (Hybrid AI)" : ""}`,
            totalCount: visible.length,
            items,
            moreHref,
            moreLabel: visible.length > 8 ? `Xem tất cả ${visible.length} tài liệu trên trang` : "Mở trang Tài liệu ISO",
          },
        ]
      : []

  let downloadAction: AssistantDownloadAction | null = null
  if (wantsDownload && visible.length > 0) {
    const downloadable = visible.filter(
      (d) =>
        Boolean(d.file_signed_pdf_url || d.file_signed_office_url || d.file_goc_url) &&
        canOpenIsoDocFileServer(d, ctx),
    )
    if (downloadable.length > 0) {
      const suffix = sanitizeFileSegment([pbCode, trangThai, loai].filter(Boolean).join("_") || getTodayVN(), getTodayVN())
      const suggestedFileName = `Tai_lieu_ISO_${suffix}.zip`
      if (downloadable.length > MAX_SAFE_ZIP_FILES) {
        downloadAction = {
          kind: "zip_iso_documents",
          label: `Tìm thấy ${downloadable.length} tài liệu có file (vượt giới hạn ${MAX_SAFE_ZIP_FILES} file/lần ZIP)`,
          totalCount: downloadable.length,
          maxSafeCount: MAX_SAFE_ZIP_FILES,
          autoDownload: false,
          suggestedFileName,
          items: [],
          exceededLimit: true,
          fallbackHref: moreHref,
        }
      } else {
        const dlItems: AssistantDownloadItem[] = downloadable.map((d) => ({
          id: d.id,
          fileUrlEndpoint: `/api/iso/documents/${d.id}/file-url?variant=main&download=1`,
          folderName: sanitizeFileSegment(d.phong_ban || d.loai_tai_lieu || "ISO", "ISO"),
          fileBaseName: sanitizeFileSegment(
            d.ma_tai_lieu ? `${d.ma_tai_lieu} - ${d.ten_tai_lieu}` : d.ten_tai_lieu,
            d.id,
          ),
        }))
        downloadAction = {
          kind: "zip_iso_documents",
          label: `Tải ${dlItems.length} tài liệu ISO (ZIP)`,
          totalCount: dlItems.length,
          maxSafeCount: MAX_SAFE_ZIP_FILES,
          autoDownload: true,
          suggestedFileName,
          items: dlItems,
        }
      }
    }
  }

  let excelAction: AssistantExcelAction | null = null
  if (wantsExportExcel && visible.length > 0) {
    const suffix = sanitizeFileSegment([pbCode, trangThai, loai].filter(Boolean).join("_") || getTodayVN(), getTodayVN())
    excelAction = buildSignedExcelAction(ctx, {
      label: `Xuất Excel danh mục (${visible.length} tài liệu ISO)`,
      spec: {
        fileName: `Danh_muc_Tai_lieu_ISO_${suffix}.xlsx`,
        sheets: [
          {
            name: "Danh muc ISO",
            title: `DANH MỤC TÀI LIỆU ISO (${titleParts.join(" · ")})`,
            subtitle: `Tổng số: ${visible.length} tài liệu`,
            columns: [
              { key: "stt", header: "STT", width: 8, align: "center" },
              { key: "ma", header: "Mã tài liệu", width: 20 },
              { key: "ten", header: "Tên tài liệu", width: 44 },
              { key: "loai", header: "Loại", width: 10, align: "center" },
              { key: "pb", header: "Phòng ban", width: 14, align: "center" },
              { key: "lbh", header: "LBH", width: 10, align: "center" },
              { key: "ngay_hl", header: "Ngày hiệu lực", width: 14, align: "center" },
              { key: "trang_thai", header: "Trạng thái", width: 18 },
            ],
            rows: visible.slice(0, 1000).map((d, idx) => ({
              stt: idx + 1,
              ma: d.ma_tai_lieu || "",
              ten: d.ten_tai_lieu,
              loai: d.loai_tai_lieu || "",
              pb: d.phong_ban || "",
              lbh: d.lan_ban_hanh || "",
              ngay_hl: fmtDateShort(d.ngay_hieu_luc),
              trang_thai: ISO_STATUS[d.trang_thai]?.label || d.trang_thai,
            })),
          },
        ],
      },
    })
  }

  const quickActions: AssistantQuickAction[] = []
  if (visible.length > 0) {
    quickActions.push({ type: "link", label: "Mở trang Tài liệu ISO đã lọc", href: moreHref })
    if (visible.some((d) => d.trang_thai === "co_hieu_luc" && (d.loai_tai_lieu === "F" || loai === "F"))) {
      quickActions.push({ type: "link", label: "Tới Thực hiện hồ sơ ISO", href: "/dashboard/iso/forms" })
    }
  }

  return {
    toolName: "query_iso_documents",
    modelResponse: {
      totalCount: visible.length,
      usedHybridSemanticSearch: Boolean(keyword && vectorScoreById.size > 0),
      hasExpiredPermission: ctx.canIsoExpired,
      hasLibraryPermission: ctx.canIsoLibrary,
      filtersApplied: { phongBan: pbCode, loai, trangThai, capTl, standard, keyword, onlyParent, onlyMyTurn },
      byStatus,
      downloadPrepared: downloadAction
        ? { count: downloadAction.totalCount, autoDownload: downloadAction.autoDownload, exceededLimit: !!downloadAction.exceededLimit }
        : null,
      excelPrepared: excelAction ? { fileName: excelAction.fileName, rowCount: excelAction.rowCount } : null,
      sampleItems: visible.slice(0, 8).map((d) => ({
        ma_tai_lieu: d.ma_tai_lieu,
        ten_tai_lieu: d.ten_tai_lieu,
        loai_tai_lieu: d.loai_tai_lieu,
        phong_ban: d.phong_ban,
        trang_thai: ISO_STATUS[d.trang_thai]?.label || d.trang_thai,
        ngay_hieu_luc: d.ngay_hieu_luc,
      })),
    },
    cards,
    downloadAction,
    excelAction,
    quickActions,
  }
}

// ─── Tool 3: query_iso_forms ─────────────────────────────────────────────────

type IsoFormRow = {
  id: string
  tieu_de: string | null
  trang_thai: string
  template_doc_id: string | null
  nguoi_tao: string | null
  xem_xet_user_id: string | null
  phe_duyet_user_id: string | null
  so_buoc_tong: number | null
  buoc_hien_tai: number | null
  thu_tu_ky_json: ThuTuKyStep[] | null
  draft_file_url: string | null
  final_pdf_url: string | null
  final_office_url: string | null
  soan_thao_signed_url: string | null
  ky_phe_duyet_at: string | null
  created_at: string
}

function isFormRelatedServer(inst: IsoFormRow, uid: string): boolean {
  if (inst.nguoi_tao === uid || inst.xem_xet_user_id === uid || inst.phe_duyet_user_id === uid) return true
  const steps = Array.isArray(inst.thu_tu_ky_json) ? inst.thu_tu_ky_json : []
  return steps.some((s) => s && typeof s === "object" && stepSignerUserId(s) === uid)
}

function isMyTurnOnForm(inst: IsoFormRow, uid: string): boolean {
  if ((inst.so_buoc_tong ?? 0) > 0 && Array.isArray(inst.thu_tu_ky_json)) {
    const firstUid = inst.thu_tu_ky_json[0] ? stepSignerUserId(inst.thu_tu_ky_json[0]) : null
    if (inst.trang_thai === "tra_ve" || inst.trang_thai === "draft") {
      return inst.nguoi_tao === uid || firstUid === uid
    }
    if (inst.trang_thai === "cho_xem_xet" || inst.trang_thai === "cho_phe_duyet") {
      const curStep = inst.thu_tu_ky_json[inst.buoc_hien_tai ?? 0]
      return !!curStep && stepSignerUserId(curStep) === uid
    }
    return false
  }
  if (inst.trang_thai === "draft" || inst.trang_thai === "tra_ve") return inst.nguoi_tao === uid
  if (inst.trang_thai === "cho_xem_xet") return inst.xem_xet_user_id === uid
  if (inst.trang_thai === "cho_phe_duyet") return inst.phe_duyet_user_id === uid
  return false
}

async function execQueryIsoForms(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canIsoView) {
    return {
      toolName: "query_iso_forms",
      modelResponse: { error: "Người dùng không có quyền xem module ISO (iso.view)." },
      cards: [],
      quickActions: [],
    }
  }

  const maTaiLieu = sanitizeStr(args.ma_tai_lieu, 60)
  const pbCode = resolveDepartmentFilter(sanitizeStr(args.phong_ban, 80), ctx.departments)
  const rawStatus = sanitizeStr(args.trang_thai, 30)
  const trangThai = VALID_FORM_STATUS.has(rawStatus) ? rawStatus : ""
  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const keyword = sanitizeStr(args.keyword, 100)
  const onlyMyTurn = sanitizeBool(args.only_my_turn)
  const wantsDownload = sanitizeBool(args.wants_download)
  const wantsExportExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const seeAll = ctx.actor.isAdmin || ctx.canIsoFormsAll || ctx.viewer.isBoardLeader

  const [formsRes, sharesRes] = await Promise.all([
    sb
      .from("iso_form_instances")
      .select(
        "id, tieu_de, trang_thai, template_doc_id, nguoi_tao, xem_xet_user_id, phe_duyet_user_id, so_buoc_tong, buoc_hien_tai, thu_tu_ky_json, draft_file_url, final_pdf_url, final_office_url, soan_thao_signed_url, ky_phe_duyet_at, created_at",
      )
      .eq("factory_id", ctx.actor.factoryId)
      .order("created_at", { ascending: false })
      .limit(1000),
    !seeAll
      ? sb
          .from("iso_distribution_recipients")
          .select("iso_form_instance_id")
          .eq("factory_id", ctx.actor.factoryId)
          .eq("recipient_user_id", ctx.actor.userId)
          .not("iso_form_instance_id", "is", null)
      : Promise.resolve({ data: [] as Array<{ iso_form_instance_id: string | null }> }),
  ])

  if (formsRes.error) throw new Error(formsRes.error.message)
  const allForms = (formsRes.data || []) as IsoFormRow[]
  const sharedFormIds = new Set(
    ((sharesRes.data || []) as Array<{ iso_form_instance_id: string | null }>)
      .map((r) => r.iso_form_instance_id)
      .filter((v): v is string => !!v),
  )

  const tmplIds = [...new Set(allForms.map((f) => f.template_doc_id).filter((v): v is string => !!v))]
  const tmplMap = new Map<string, { ma_tai_lieu: string | null; ten_tai_lieu: string | null; phong_ban: string | null }>()
  for (let i = 0; i < tmplIds.length; i += 200) {
    const { data: tData } = await sb
      .from("iso_documents")
      .select("id, ma_tai_lieu, ten_tai_lieu, phong_ban")
      .in("id", tmplIds.slice(i, i + 200))
    for (const t of (tData || []) as Array<{
      id: string
      ma_tai_lieu: string | null
      ten_tai_lieu: string | null
      phong_ban: string | null
    }>) {
      tmplMap.set(t.id, t)
    }
  }

  const maNorm = maTaiLieu ? normalizeVi(maTaiLieu) : ""
  const uid = ctx.actor.userId

  const visible = allForms.filter((inst) => {
    const tmpl = inst.template_doc_id ? tmplMap.get(inst.template_doc_id) : undefined
    if (!seeAll) {
      const isRelated = isFormRelatedServer(inst, uid)
      const isShared = sharedFormIds.has(inst.id)
      // Quy tắc thống nhất (src/lib/doc-access/rules.ts): cả phòng thấy hồ sơ của phòng (không chỉ lãnh đạo).
      const isSameDept =
        !!ctx.viewer.deptCode && !!tmpl?.phong_ban && tmpl.phong_ban.toUpperCase() === ctx.viewer.deptCode.toUpperCase()
      if (!isRelated && !isShared && !isSameDept) return false
    }

    if (trangThai && inst.trang_thai !== trangThai) return false
    if (pbCode && (tmpl?.phong_ban || "").toUpperCase() !== pbCode.toUpperCase()) return false
    if (maNorm && !normalizeVi(tmpl?.ma_tai_lieu || "").includes(maNorm)) return false
    const day = toVnDay(inst.created_at)
    if (fromDate && day && day < fromDate) return false
    if (toDate && day && day > toDate) return false
    if (onlyMyTurn && !isMyTurnOnForm(inst, uid)) return false
    if (keyword) {
      const score = scoreHybridKeywordMatch(keyword, {
        code: tmpl?.ma_tai_lieu,
        title: inst.tieu_de || tmpl?.ten_tai_lieu,
        extra: tmpl?.phong_ban,
      })
      if (score <= 0) return false
    }
    return true
  })

  const qs = new URLSearchParams({ tab: "forms" })
  if (maTaiLieu) qs.set("ma", maTaiLieu)
  if (pbCode) qs.set("pb", pbCode)
  if (fromDate) qs.set("from", fromDate)
  if (toDate) qs.set("to", toDate)
  if (trangThai) qs.set("status", trangThai)
  if (keyword) qs.set("q", keyword)
  const moreHref = `/dashboard/iso/forms?${qs.toString()}`

  const byStatus: Record<string, number> = {}
  for (const f of visible) {
    const label = FORM_STATUS[f.trang_thai]?.label || f.trang_thai
    byStatus[label] = (byStatus[label] || 0) + 1
  }

  const items: AssistantCardItem[] = visible.slice(0, 8).map((f) => {
    const tmpl = f.template_doc_id ? tmplMap.get(f.template_doc_id) : undefined
    const st = FORM_STATUS[f.trang_thai] || { label: f.trang_thai, tone: "draft" as StatusTone }
    return {
      id: f.id,
      code: tmpl?.ma_tai_lieu || "Hồ sơ",
      title: f.tieu_de || tmpl?.ten_tai_lieu || "Hồ sơ thực hiện",
      department: tmpl?.phong_ban || null,
      date: fmtDateShort(f.created_at),
      statusLabel: st.label,
      statusTone: st.tone,
      href: `/dashboard/iso/forms/${f.id}`,
    }
  })

  const cards: AssistantCard[] =
    visible.length > 0
      ? [
          {
            id: `isoform-${Date.now()}`,
            title: ["Hồ sơ thực hiện ISO", pbCode || "", maTaiLieu || ""].filter(Boolean).join(" · "),
            kpiLabel: `${visible.length} hồ sơ thực hiện`,
            totalCount: visible.length,
            items,
            moreHref,
            moreLabel: visible.length > 8 ? `Xem tất cả ${visible.length} hồ sơ trên trang` : "Mở trang Thực hiện hồ sơ",
          },
        ]
      : []

  const rangeSuffix =
    fromDate && toDate ? `${fromDate}_den_${toDate}` : fromDate || toDate || getTodayVN()

  let downloadAction: AssistantDownloadAction | null = null
  if (wantsDownload && visible.length > 0) {
    const downloadable = visible.filter((f) =>
      Boolean(f.final_pdf_url || f.final_office_url || f.soan_thao_signed_url || f.draft_file_url),
    )
    if (downloadable.length > 0) {
      const suggestedFileName = `Ho_so_thuc_hien_ISO_${rangeSuffix}.zip`
      if (downloadable.length > MAX_SAFE_ZIP_FILES) {
        downloadAction = {
          kind: "zip_iso_forms",
          label: `Tìm thấy ${downloadable.length} hồ sơ có file (vượt giới hạn ${MAX_SAFE_ZIP_FILES} file/lần ZIP)`,
          totalCount: downloadable.length,
          maxSafeCount: MAX_SAFE_ZIP_FILES,
          autoDownload: false,
          suggestedFileName,
          items: [],
          exceededLimit: true,
          fallbackHref: moreHref,
        }
      } else {
        const dlItems: AssistantDownloadItem[] = downloadable.map((f) => {
          const tmpl = f.template_doc_id ? tmplMap.get(f.template_doc_id) : undefined
          const code = tmpl?.ma_tai_lieu || "Ho_so_ISO"
          return {
            id: f.id,
            fileUrlEndpoint: `/api/iso/forms/${f.id}/file-url?download=1`,
            folderName: sanitizeFileSegment(code, "Ho_so_ISO"),
            fileBaseName: sanitizeFileSegment(`${code} - ${f.tieu_de || "ho_so"}`, f.id),
          }
        })
        downloadAction = {
          kind: "zip_iso_forms",
          label: `Tải ${dlItems.length} hồ sơ thực hiện (ZIP)`,
          totalCount: dlItems.length,
          maxSafeCount: MAX_SAFE_ZIP_FILES,
          autoDownload: true,
          suggestedFileName,
          items: dlItems,
        }
      }
    }
  }

  let excelAction: AssistantExcelAction | null = null
  if (wantsExportExcel && visible.length > 0) {
    excelAction = buildSignedExcelAction(ctx, {
      label: `Xuất Excel danh sách (${visible.length} hồ sơ thực hiện)`,
      spec: {
        fileName: `Ho_so_thuc_hien_ISO_${rangeSuffix}.xlsx`,
        sheets: [
          {
            name: "Ho so thuc hien",
            title: "DANH SÁCH HỒ SƠ THỰC HIỆN ISO",
            subtitle: `Tổng số: ${visible.length} hồ sơ`,
            columns: [
              { key: "stt", header: "STT", width: 8, align: "center" },
              { key: "ngay", header: "Ngày tạo", width: 14, align: "center" },
              { key: "ma", header: "Mã biểu mẫu", width: 20 },
              { key: "tieu_de", header: "Tiêu đề hồ sơ", width: 42 },
              { key: "pb", header: "Phòng ban", width: 14, align: "center" },
              { key: "trang_thai", header: "Trạng thái", width: 18 },
            ],
            rows: visible.slice(0, 1000).map((f, idx) => {
              const tmpl = f.template_doc_id ? tmplMap.get(f.template_doc_id) : undefined
              return {
                stt: idx + 1,
                ngay: fmtDateShort(f.created_at),
                ma: tmpl?.ma_tai_lieu || "",
                tieu_de: f.tieu_de || tmpl?.ten_tai_lieu || "",
                pb: tmpl?.phong_ban || "",
                trang_thai: FORM_STATUS[f.trang_thai]?.label || f.trang_thai,
              }
            }),
          },
        ],
      },
    })
  }

  const quickActions: AssistantQuickAction[] =
    visible.length > 0 ? [{ type: "link", label: "Mở danh sách Hồ sơ thực hiện", href: moreHref }] : []

  return {
    toolName: "query_iso_forms",
    modelResponse: {
      totalCount: visible.length,
      filtersApplied: { maTaiLieu, phongBan: pbCode, trangThai, fromDate, toDate, keyword, onlyMyTurn },
      byStatus,
      downloadPrepared: downloadAction
        ? { count: downloadAction.totalCount, autoDownload: downloadAction.autoDownload, exceededLimit: !!downloadAction.exceededLimit }
        : null,
      excelPrepared: excelAction ? { fileName: excelAction.fileName, rowCount: excelAction.rowCount } : null,
      sampleItems: visible.slice(0, 8).map((f) => {
        const tmpl = f.template_doc_id ? tmplMap.get(f.template_doc_id) : undefined
        return {
          ma_tai_lieu: tmpl?.ma_tai_lieu || null,
          tieu_de: f.tieu_de,
          phong_ban: tmpl?.phong_ban || null,
          ngay_tao: toVnDay(f.created_at),
          trang_thai: FORM_STATUS[f.trang_thai]?.label || f.trang_thai,
        }
      }),
    },
    cards,
    downloadAction,
    excelAction,
    quickActions,
  }
}

// ─── Tool 4: query_van_ban (Hybrid Search: Keyword + mo_ta_tim_kiem + Vector) ───

type VanBanRow = {
  id: string
  ma_van_ban: string | null
  ten_van_ban: string
  loai_van_ban: string | null
  phong_ban: string | null
  trang_thai: string
  che_do_xem: string | null
  mo_ta_tim_kiem: string | null
  ngay_phe_duyet: string | null
  ky_phe_duyet_at: string | null
  soan_thao_user_id: string | null
  created_by: string | null
  phe_duyet_user_id: string | null
  thu_tu_ky_json: ThuTuKyStep[] | null
  buoc_hien_tai: number | null
  file_signed_pdf_url: string | null
  file_signed_office_url: string | null
  file_goc_url: string | null
  created_at: string
  updated_at: string | null
}

function isVanBanParticipantServer(
  doc: VanBanRow,
  uid: string,
  userDeptCode: string | null,
  distributedDocIds: Set<string>,
): boolean {
  if (doc.soan_thao_user_id === uid || doc.created_by === uid || doc.phe_duyet_user_id === uid) return true
  if (distributedDocIds.has(doc.id)) return true
  const steps = Array.isArray(doc.thu_tu_ky_json) ? doc.thu_tu_ky_json : []
  const uidLower = uid.toLowerCase()
  for (const s of steps) {
    if (!s || typeof s !== "object") continue
    if (s.user_id && s.user_id.toLowerCase() === uidLower) return true
    if (s.mat_recipient_user_id && s.mat_recipient_user_id.toLowerCase() === uidLower) return true
    if (!s.user_id && s.phong_ban_code && userDeptCode && s.phong_ban_code === userDeptCode) return true
  }
  return false
}

function isMyTurnOnVanBan(doc: VanBanRow, uid: string, userDeptCode: string | null, isAdmin: boolean): boolean {
  if (doc.trang_thai === "draft" || doc.trang_thai === "tra_ve") {
    return doc.soan_thao_user_id === uid
  }
  if (doc.trang_thai === "cho_ky_phong_ban") {
    const step = Array.isArray(doc.thu_tu_ky_json) ? doc.thu_tu_ky_json[doc.buoc_hien_tai ?? 0] : undefined
    return canSignStep(step, uid, userDeptCode, isAdmin)
  }
  if (doc.trang_thai === "cho_phe_duyet") {
    return doc.phe_duyet_user_id === uid
  }
  return false
}

async function execQueryVanBan(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  if (!ctx.canDocsView) {
    return {
      toolName: "query_van_ban",
      modelResponse: { error: "Người dùng không có quyền xem module Văn bản nội bộ (documents.view)." },
      cards: [],
      quickActions: [],
    }
  }

  const loaiVb = sanitizeStr(args.loai_van_ban, 60)
  const pbCode = resolveDepartmentFilter(sanitizeStr(args.phong_ban, 80), ctx.departments)
  const rawStatus = sanitizeStr(args.trang_thai, 30)
  const trangThai = VALID_VB_STATUS.has(rawStatus) ? rawStatus : ""
  const fromDate = sanitizeDate(args.from_date)
  const toDate = sanitizeDate(args.to_date)
  const keyword = sanitizeStr(args.keyword, 150)
  const onlyMyTurn = sanitizeBool(args.only_my_turn)
  const wantsDownload = sanitizeBool(args.wants_download)
  const wantsExportExcel = sanitizeBool(args.wants_export_excel)

  const sb = getSupabaseAdmin()
  const [docsRes, distRes, typesRes, queryEmbedding] = await Promise.all([
    sb
      .from("van_ban_documents")
      .select(
        "id, ma_van_ban, ten_van_ban, loai_van_ban, phong_ban, trang_thai, che_do_xem, mo_ta_tim_kiem, ngay_phe_duyet, ky_phe_duyet_at, soan_thao_user_id, created_by, phe_duyet_user_id, thu_tu_ky_json, buoc_hien_tai, file_signed_pdf_url, file_signed_office_url, file_goc_url, created_at, updated_at",
      )
      .eq("factory_id", ctx.actor.factoryId)
      .order("updated_at", { ascending: false })
      .limit(1000),
    !ctx.actor.isAdmin
      ? sb
          .from("van_ban_distribution_recipients")
          .select("van_ban_document_id")
          .eq("factory_id", ctx.actor.factoryId)
          .eq("recipient_user_id", ctx.actor.userId)
      : Promise.resolve({ data: [] as Array<{ van_ban_document_id: string }> }),
    loaiVb
      ? sb.from("van_ban_types").select("code, name, ky_hieu").eq("is_active", true)
      : Promise.resolve({ data: [] as Array<{ code: string; name: string; ky_hieu: string | null }> }),
    keyword ? embedTextForHybridSearch(keyword) : Promise.resolve(null),
  ])

  if (docsRes.error) throw new Error(docsRes.error.message)
  const allDocs = (docsRes.data || []) as VanBanRow[]
  const distributedIds = new Set(
    ((distRes.data || []) as Array<{ van_ban_document_id: string }>).map((r) => r.van_ban_document_id),
  )

  // Hybrid Vector Search (match_van_ban_documents) nếu có embedding
  const vectorScoreById = new Map<string, number>()
  if (queryEmbedding) {
    try {
      const { data: vecData } = await sb.rpc("match_van_ban_documents", {
        query_embedding: JSON.stringify(queryEmbedding),
        match_threshold: 0.42,
        match_count: 20,
        p_factory_id: ctx.actor.factoryId,
      })
      for (const row of (vecData || []) as Array<{ id: string; similarity: number }>) {
        if (row.id && typeof row.similarity === "number") {
          vectorScoreById.set(row.id, row.similarity)
        }
      }
    } catch {
      // Fallback sang keyword scoring
    }
  }

  let resolvedLoaiCode: string | null = null
  const loaiNorm = loaiVb ? normalizeVi(loaiVb) : ""
  if (loaiNorm) {
    const vbTypes = (typesRes.data || []) as Array<{ code: string; name: string; ky_hieu: string | null }>
    const match = vbTypes.find(
      (t) =>
        normalizeVi(t.code) === loaiNorm ||
        normalizeVi(t.name) === loaiNorm ||
        normalizeVi(t.name).includes(loaiNorm) ||
        (t.ky_hieu && normalizeVi(t.ky_hieu) === loaiNorm),
    )
    if (match) resolvedLoaiCode = match.code
  }

  const uid = ctx.actor.userId
  const userDeptCode = ctx.viewer.deptCode

  const scored: Array<{ doc: VanBanRow; score: number }> = []
  for (const d of allDocs) {
    // 1. Strict RLS parity (20260915 + 20261253 + 20261277: Ban TGĐ xem tất cả)
    if (!ctx.actor.isAdmin && !ctx.viewer.isBoardLeader) {
      const isPart = isVanBanParticipantServer(d, uid, userDeptCode, distributedIds)
      if (d.che_do_xem === "gioi_han") {
        if (!isPart) continue
      } else {
        const isSameDept = !!userDeptCode && !!d.phong_ban && d.phong_ban === userDeptCode
        if (!isPart && !isSameDept) continue
      }
    }

    // 2. Bộ lọc nghiệp vụ
    if (pbCode && (d.phong_ban || "").toUpperCase() !== pbCode.toUpperCase()) continue
    if (trangThai && d.trang_thai !== trangThai) continue
    if (loaiNorm) {
      const docLoaiNorm = normalizeVi(d.loai_van_ban || "")
      const matched =
        (resolvedLoaiCode && d.loai_van_ban === resolvedLoaiCode) ||
        docLoaiNorm === loaiNorm ||
        docLoaiNorm.includes(loaiNorm)
      if (!matched) continue
    }
    if (fromDate || toDate) {
      const effectiveDay =
        trangThai === "da_phe_duyet"
          ? toVnDay(d.ngay_phe_duyet || d.ky_phe_duyet_at || d.created_at)
          : toVnDay(d.ngay_phe_duyet || d.created_at)
      if (fromDate && effectiveDay && effectiveDay < fromDate) continue
      if (toDate && effectiveDay && effectiveDay > toDate) continue
    }
    if (onlyMyTurn && !isMyTurnOnVanBan(d, uid, userDeptCode, ctx.actor.isAdmin)) continue

    if (keyword) {
      const kwScore = scoreHybridKeywordMatch(keyword, {
        code: d.ma_van_ban,
        title: d.ten_van_ban,
        desc: d.mo_ta_tim_kiem,
        extra: `${d.loai_van_ban || ""} ${d.phong_ban || ""}`,
      })
      const vecScore = vectorScoreById.get(d.id) || 0
      if (kwScore <= 0 && vecScore <= 0) continue
      const finalScore =
        kwScore > 0 && vecScore > 0
          ? Math.min(0.99, Math.max(kwScore, vecScore) + 0.04)
          : Math.max(kwScore, vecScore)
      scored.push({ doc: d, score: finalScore })
    } else {
      scored.push({ doc: d, score: 1 })
    }
  }

  if (keyword) scored.sort((a, b) => b.score - a.score)
  const visible = scored.map((s) => s.doc)

  const qs = new URLSearchParams()
  if (pbCode) qs.set("pb", pbCode)
  if (trangThai) qs.set("status", trangThai)
  if (resolvedLoaiCode) qs.set("loai", resolvedLoaiCode)
  if (keyword) qs.set("q", keyword)
  const moreHref = `/dashboard/documents${qs.toString() ? `?${qs.toString()}` : ""}`

  const byStatus: Record<string, number> = {}
  for (const d of visible) {
    const label = DOC_STATUS[d.trang_thai]?.label || d.trang_thai
    byStatus[label] = (byStatus[label] || 0) + 1
  }

  const items: AssistantCardItem[] = visible.slice(0, 8).map((d) => {
    const st = DOC_STATUS[d.trang_thai] || { label: d.trang_thai, tone: "draft" as StatusTone }
    return {
      id: d.id,
      code: d.ma_van_ban || "Chưa cấp số",
      title: d.ten_van_ban,
      subtitle: d.loai_van_ban || null,
      department: d.phong_ban,
      date: fmtDateShort(d.ngay_phe_duyet || d.created_at),
      statusLabel: st.label,
      statusTone: st.tone,
      href: `/dashboard/documents/${d.id}`,
    }
  })

  const cards: AssistantCard[] =
    visible.length > 0
      ? [
          {
            id: `vanban-${Date.now()}`,
            title: ["Văn bản nội bộ", pbCode || "", loaiVb || "", trangThai ? DOC_STATUS[trangThai]?.label : ""]
              .filter(Boolean)
              .join(" · "),
            kpiLabel: `${visible.length} văn bản${keyword && vectorScoreById.size > 0 ? " (Hybrid AI)" : ""}`,
            totalCount: visible.length,
            items,
            moreHref,
            moreLabel: visible.length > 8 ? `Xem tất cả ${visible.length} văn bản trên trang` : "Mở trang Văn bản nội bộ",
          },
        ]
      : []

  const suffix = sanitizeFileSegment([pbCode, fromDate, toDate].filter(Boolean).join("_") || getTodayVN(), getTodayVN())

  let downloadAction: AssistantDownloadAction | null = null
  if (wantsDownload && visible.length > 0) {
    const downloadable = visible.filter((d) =>
      Boolean(d.file_signed_pdf_url || d.file_signed_office_url || d.file_goc_url),
    )
    if (downloadable.length > 0) {
      const suggestedFileName = `Van_ban_noi_bo_${suffix}.zip`
      if (downloadable.length > MAX_SAFE_ZIP_FILES) {
        downloadAction = {
          kind: "zip_van_ban",
          label: `Tìm thấy ${downloadable.length} văn bản có file (vượt giới hạn ${MAX_SAFE_ZIP_FILES} file/lần ZIP)`,
          totalCount: downloadable.length,
          maxSafeCount: MAX_SAFE_ZIP_FILES,
          autoDownload: false,
          suggestedFileName,
          items: [],
          exceededLimit: true,
          fallbackHref: moreHref,
        }
      } else {
        const dlItems: AssistantDownloadItem[] = downloadable.map((d) => ({
          id: d.id,
          fileUrlEndpoint: `/api/documents/${d.id}/file-url?download=1`,
          folderName: sanitizeFileSegment(d.phong_ban || "Van_ban", "Van_ban"),
          fileBaseName: sanitizeFileSegment(
            d.ma_van_ban ? `${d.ma_van_ban} - ${d.ten_van_ban}` : d.ten_van_ban,
            d.id,
          ),
        }))
        downloadAction = {
          kind: "zip_van_ban",
          label: `Tải ${dlItems.length} văn bản nội bộ (ZIP)`,
          totalCount: dlItems.length,
          maxSafeCount: MAX_SAFE_ZIP_FILES,
          autoDownload: true,
          suggestedFileName,
          items: dlItems,
        }
      }
    }
  }

  let excelAction: AssistantExcelAction | null = null
  if (wantsExportExcel && visible.length > 0) {
    excelAction = buildSignedExcelAction(ctx, {
      label: `Xuất Excel danh sách (${visible.length} văn bản)`,
      spec: {
        fileName: `Danh_sach_Van_ban_${suffix}.xlsx`,
        sheets: [
          {
            name: "Van ban noi bo",
            title: "DANH SÁCH VĂN BẢN NỘI BỘ",
            subtitle: `Tổng số: ${visible.length} văn bản`,
            columns: [
              { key: "stt", header: "STT", width: 8, align: "center" },
              { key: "ma", header: "Số / Mã văn bản", width: 20 },
              { key: "ten", header: "Trích yếu / Tên văn bản", width: 44 },
              { key: "loai", header: "Loại", width: 16 },
              { key: "pb", header: "Phòng ban", width: 14, align: "center" },
              { key: "ngay", header: "Ngày duyệt / tạo", width: 15, align: "center" },
              { key: "trang_thai", header: "Trạng thái", width: 18 },
            ],
            rows: visible.slice(0, 1000).map((d, idx) => ({
              stt: idx + 1,
              ma: d.ma_van_ban || "",
              ten: d.ten_van_ban,
              loai: d.loai_van_ban || "",
              pb: d.phong_ban || "",
              ngay: fmtDateShort(d.ngay_phe_duyet || d.created_at),
              trang_thai: DOC_STATUS[d.trang_thai]?.label || d.trang_thai,
            })),
          },
        ],
      },
    })
  }

  const quickActions: AssistantQuickAction[] =
    visible.length > 0 ? [{ type: "link", label: "Mở danh sách Văn bản đã lọc", href: moreHref }] : []

  return {
    toolName: "query_van_ban",
    modelResponse: {
      totalCount: visible.length,
      usedHybridSemanticSearch: Boolean(keyword && vectorScoreById.size > 0),
      filtersApplied: { loaiVb, phongBan: pbCode, trangThai, fromDate, toDate, keyword, onlyMyTurn },
      byStatus,
      downloadPrepared: downloadAction
        ? { count: downloadAction.totalCount, autoDownload: downloadAction.autoDownload, exceededLimit: !!downloadAction.exceededLimit }
        : null,
      excelPrepared: excelAction ? { fileName: excelAction.fileName, rowCount: excelAction.rowCount } : null,
      sampleItems: visible.slice(0, 8).map((d) => ({
        ma_van_ban: d.ma_van_ban,
        ten_van_ban: d.ten_van_ban,
        phong_ban: d.phong_ban,
        trang_thai: DOC_STATUS[d.trang_thai]?.label || d.trang_thai,
        ngay_phe_duyet: d.ngay_phe_duyet,
      })),
    },
    cards,
    downloadAction,
    excelAction,
    quickActions,
  }
}

// ─── Tool 5: query_distribution_status ───────────────────────────────────────

type UnifiedDistRecipient = {
  id: string
  recipientUserId: string
  fullName: string
  departmentCode: string
  vaiTro: string
  vaiTroLabel: string
  hanXuLy: string | null
  firstViewedAt: string | null
  firstDownloadedAt: string | null
  isOverdue: boolean
}

type UnifiedDistGroup = {
  domain: "iso" | "documents"
  itemId: string
  itemType: "document" | "form" | "system" | "van_ban"
  code: string
  title: string
  department: string | null
  href: string
  canManage: boolean
  isMyReceipt: boolean
  recipients: UnifiedDistRecipient[]
}

async function loadIsoDistGroups(ctx: AssistantActorContext, todayVN: string): Promise<UnifiedDistGroup[]> {
  if (!ctx.canIsoView) return []
  const sb = getSupabaseAdmin()
  const factoryId = ctx.actor.factoryId
  const uid = ctx.actor.userId

  const fullCols =
    "id, batch_id, iso_document_id, iso_form_instance_id, iso_generated_record_id, item_type, recipient_user_id, vai_tro, han_xu_ly, first_viewed_at, first_downloaded_at, created_at"
  const baseCols =
    "id, batch_id, iso_document_id, iso_form_instance_id, item_type, recipient_user_id, first_viewed_at, first_downloaded_at, created_at"

  type RawRec = {
    id: string
    batch_id: string
    iso_document_id: string | null
    iso_form_instance_id: string | null
    iso_generated_record_id?: string | null
    item_type: string | null
    recipient_user_id: string
    vai_tro?: string | null
    han_xu_ly?: string | null
    first_viewed_at: string | null
    first_downloaded_at: string | null
    created_at: string
  }

  let rawRecs: RawRec[] = []
  const resFull = await sb
    .from("iso_distribution_recipients")
    .select(fullCols)
    .eq("factory_id", factoryId)
    .order("created_at", { ascending: false })
    .limit(2000)

  if (!resFull.error) {
    rawRecs = ((resFull.data || []) as unknown) as RawRec[]
  } else {
    const resFb = await sb
      .from("iso_distribution_recipients")
      .select(baseCols)
      .eq("factory_id", factoryId)
      .order("created_at", { ascending: false })
      .limit(2000)
    if (resFb.error) return []
    rawRecs = ((resFb.data || []) as unknown) as RawRec[]
  }
  if (rawRecs.length === 0) return []

  const grouped = new Map<string, { itemId: string; itemType: IsoDistItemType; rows: RawRec[] }>()
  const docIds = new Set<string>()
  const formIds = new Set<string>()
  const sysIds = new Set<string>()
  const batchIds = new Set<string>()

  for (const r of rawRecs) {
    let itemType: IsoDistItemType
    let itemId: string | null = null
    if (r.item_type === "system" || r.iso_generated_record_id) {
      itemType = "system"
      itemId = r.iso_generated_record_id || null
    } else if (r.item_type === "form" || (r.iso_form_instance_id && !r.iso_document_id)) {
      itemType = "form"
      itemId = r.iso_form_instance_id
    } else {
      itemType = "document"
      itemId = r.iso_document_id
    }
    if (!itemId) continue
    batchIds.add(r.batch_id)
    if (itemType === "document") docIds.add(itemId)
    else if (itemType === "form") formIds.add(itemId)
    else sysIds.add(itemId)
    const key = `${itemType}:${itemId}`
    const existing = grouped.get(key)
    if (existing) existing.rows.push(r)
    else grouped.set(key, { itemId, itemType, rows: [r] })
  }

  const [docsRes, formsRes, sysRes, batchesRes, profilesRes] = await Promise.all([
    docIds.size
      ? sb
          .from("iso_documents")
          .select("id, ma_tai_lieu, ten_tai_lieu, phong_ban, created_by, soan_thao_user_id, xem_xet_user_id, phe_duyet_user_id")
          .eq("factory_id", factoryId)
          .in("id", [...docIds])
      : Promise.resolve({ data: [] }),
    formIds.size
      ? sb
          .from("iso_form_instances")
          .select("id, tieu_de, template_doc_id, nguoi_tao, xem_xet_user_id, phe_duyet_user_id, so_buoc_tong, thu_tu_ky_json")
          .eq("factory_id", factoryId)
          .in("id", [...formIds])
      : Promise.resolve({ data: [] }),
    sysIds.size
      ? sb
          .from(GENERATED_RECORD_TABLE)
          .select("id, ma_tai_lieu, tieu_de, phong_ban, nguoi_lap_id, nguoi_ky_ids")
          .eq("factory_id", factoryId)
          .in("id", [...sysIds])
      : Promise.resolve({ data: [] }),
    batchIds.size
      ? sb.from("iso_distribution_batches").select("id, distributed_by").eq("factory_id", factoryId).in("id", [...batchIds])
      : Promise.resolve({ data: [] }),
    sb
      .from("profiles")
      .select("id, full_name, username, department, department_id")
      .in("id", [...new Set(rawRecs.map((r) => r.recipient_user_id))]),
  ])

  const docsMap = new Map(
    ((docsRes.data || []) as Array<{
      id: string
      ma_tai_lieu: string | null
      ten_tai_lieu: string
      phong_ban: string | null
      created_by: string | null
      soan_thao_user_id: string | null
      xem_xet_user_id: string | null
      phe_duyet_user_id: string | null
    }>).map((d) => [d.id, d]),
  )
  const formsList = (formsRes.data || []) as Array<{
    id: string
    tieu_de: string | null
    template_doc_id: string | null
    nguoi_tao: string | null
    xem_xet_user_id: string | null
    phe_duyet_user_id: string | null
    so_buoc_tong: number | null
    thu_tu_ky_json: ThuTuKyStep[] | null
  }>
  const formsMap = new Map(formsList.map((f) => [f.id, f]))
  const tmplIds = [...new Set(formsList.map((f) => f.template_doc_id).filter((v): v is string => !!v))]
  const tmplRes = tmplIds.length
    ? await sb.from("iso_documents").select("id, ma_tai_lieu, ten_tai_lieu, phong_ban").in("id", tmplIds)
    : { data: [] }
  const tmplMap = new Map(
    ((tmplRes.data || []) as Array<{ id: string; ma_tai_lieu: string | null; ten_tai_lieu: string | null; phong_ban: string | null }>).map(
      (t) => [t.id, t],
    ),
  )
  const sysMap = new Map(
    ((sysRes.data || []) as Array<{
      id: string
      ma_tai_lieu: string
      tieu_de: string
      phong_ban: string | null
      nguoi_lap_id: string | null
      nguoi_ky_ids: string[] | null
    }>).map((s) => [s.id, s]),
  )
  const batchBy = new Map(
    ((batchesRes.data || []) as Array<{ id: string; distributed_by: string | null }>).map((b) => [b.id, b.distributed_by]),
  )

  const deptById = new Map(ctx.departments.map((d) => [d.id, d.code]))
  const deptByName = new Map(ctx.departments.map((d) => [d.name.trim().toLowerCase(), d.code]))
  const profMap = new Map<string, { fullName: string; deptCode: string }>()
  for (const p of (profilesRes.data || []) as Array<{
    id: string
    full_name: string | null
    username: string | null
    department: string | null
    department_id: string | null
  }>) {
    const rawD = (p.department || "").trim()
    const deptCode =
      (p.department_id ? deptById.get(p.department_id) : undefined) ||
      (rawD ? deptByName.get(rawD.toLowerCase()) : undefined) ||
      rawD
    profMap.set(p.id, { fullName: p.full_name || p.username || p.id, deptCode })
  }

  const out: UnifiedDistGroup[] = []
  for (const { itemId, itemType, rows } of grouped.values()) {
    const isMyReceipt = rows.some((r) => r.recipient_user_id === uid)
    const isDistributor = rows.some((r) => batchBy.get(r.batch_id) === uid)
    let canSee = ctx.canIsoDistribute || isMyReceipt || isDistributor
    let canManage = ctx.canIsoDistribute
    let code = ""
    let title = ""
    let department: string | null = null
    let href = ""

    if (itemType === "document") {
      const doc = docsMap.get(itemId)
      if (!doc) continue
      if (
        doc.created_by === uid ||
        doc.soan_thao_user_id === uid ||
        doc.xem_xet_user_id === uid ||
        doc.phe_duyet_user_id === uid
      ) {
        canSee = true
      }
      if (doc.phe_duyet_user_id === uid) canManage = true
      code = doc.ma_tai_lieu || "ISO"
      title = doc.ten_tai_lieu
      department = doc.phong_ban
      href = `/dashboard/iso/documents/${doc.id}`
    } else if (itemType === "form") {
      const form = formsMap.get(itemId)
      if (!form) continue
      const steps = Array.isArray(form.thu_tu_ky_json) ? form.thu_tu_ky_json : []
      if (
        form.nguoi_tao === uid ||
        form.xem_xet_user_id === uid ||
        form.phe_duyet_user_id === uid ||
        steps.some((s) => s && stepSignerUserId(s) === uid)
      ) {
        canSee = true
      }
      if (isIsoFormApprover(form, uid)) canManage = true
      const tmpl = form.template_doc_id ? tmplMap.get(form.template_doc_id) : undefined
      code = tmpl?.ma_tai_lieu || "Hồ sơ ISO"
      title = form.tieu_de || tmpl?.ten_tai_lieu || "Hồ sơ thực hiện"
      department = tmpl?.phong_ban || null
      href = `/dashboard/iso/forms/${form.id}`
    } else {
      const sys = sysMap.get(itemId)
      if (!sys) continue
      const isPart = sys.nguoi_lap_id === uid || (Array.isArray(sys.nguoi_ky_ids) && sys.nguoi_ky_ids.includes(uid))
      const isSameDept = !!ctx.viewer.deptCode && sys.phong_ban === ctx.viewer.deptCode
      const isLeader = ctx.viewer.isBoardLeader || (!!ctx.viewer.leaderDeptCode && sys.phong_ban === ctx.viewer.leaderDeptCode)
      if (isPart || isSameDept || ctx.viewer.isBoardLeader) canSee = true
      if (isLeader || isPart) canManage = true
      code = sys.ma_tai_lieu
      title = sys.tieu_de
      department = sys.phong_ban
      href = `/dashboard/iso/forms/he-thong/${sys.id}`
    }

    if (!canSee) continue

    out.push({
      domain: "iso",
      itemId,
      itemType,
      code,
      title,
      department,
      href,
      canManage,
      isMyReceipt,
      recipients: rows.map((r) => {
        const prof = profMap.get(r.recipient_user_id)
        const role = normalizeIsoDistRole(r.vai_tro)
        const han = r.han_xu_ly || null
        return {
          id: r.id,
          recipientUserId: r.recipient_user_id,
          fullName: prof?.fullName || r.recipient_user_id,
          departmentCode: prof?.deptCode || "",
          vaiTro: role,
          vaiTroLabel: ISO_DIST_ROLE_LABEL[role],
          hanXuLy: han,
          firstViewedAt: r.first_viewed_at,
          firstDownloadedAt: r.first_downloaded_at,
          isOverdue: !r.first_viewed_at && !!han && han < todayVN,
        }
      }),
    })
  }
  return out
}

async function loadVanBanDistGroups(ctx: AssistantActorContext, todayVN: string): Promise<UnifiedDistGroup[]> {
  if (!ctx.canDocsView) return []
  const sb = getSupabaseAdmin()
  const factoryId = ctx.actor.factoryId
  const uid = ctx.actor.userId

  const { data: recData, error: recErr } = await sb
    .from("van_ban_distribution_recipients")
    .select("id, batch_id, van_ban_document_id, recipient_user_id, vai_tro, han_xu_ly, first_viewed_at, first_downloaded_at, created_at")
    .eq("factory_id", factoryId)
    .order("created_at", { ascending: false })
    .limit(2000)

  if (recErr || !recData || recData.length === 0) return []
  type RawRec = {
    id: string
    batch_id: string
    van_ban_document_id: string
    recipient_user_id: string
    vai_tro?: string | null
    han_xu_ly?: string | null
    first_viewed_at: string | null
    first_downloaded_at: string | null
    created_at: string
  }
  const rawRecs = (recData || []) as RawRec[]
  const docIds = [...new Set(rawRecs.map((r) => r.van_ban_document_id))]

  const [docsRes, profilesRes] = await Promise.all([
    sb
      .from("van_ban_documents")
      .select("id, ma_van_ban, ten_van_ban, phong_ban, soan_thao_user_id, created_by, phe_duyet_user_id, thu_tu_ky_json")
      .eq("factory_id", factoryId)
      .in("id", docIds),
    sb
      .from("profiles")
      .select("id, full_name, username, department, department_id")
      .in("id", [...new Set(rawRecs.map((r) => r.recipient_user_id))]),
  ])

  const docsMap = new Map(
    ((docsRes.data || []) as Array<{
      id: string
      ma_van_ban: string | null
      ten_van_ban: string
      phong_ban: string | null
      soan_thao_user_id: string | null
      created_by: string | null
      phe_duyet_user_id: string | null
      thu_tu_ky_json: Array<{ user_id?: string; mat_recipient_user_id?: string }> | null
    }>).map((d) => [d.id, d]),
  )

  const deptById = new Map(ctx.departments.map((d) => [d.id, d.code]))
  const deptByName = new Map(ctx.departments.map((d) => [d.name.trim().toLowerCase(), d.code]))
  const profMap = new Map<string, { fullName: string; deptCode: string }>()
  for (const p of (profilesRes.data || []) as Array<{
    id: string
    full_name: string | null
    username: string | null
    department: string | null
    department_id: string | null
  }>) {
    const rawD = (p.department || "").trim()
    const deptCode =
      (p.department_id ? deptById.get(p.department_id) : undefined) ||
      (rawD ? deptByName.get(rawD.toLowerCase()) : undefined) ||
      rawD
    profMap.set(p.id, { fullName: p.full_name || p.username || p.id, deptCode })
  }

  const grouped = new Map<string, RawRec[]>()
  for (const r of rawRecs) {
    const arr = grouped.get(r.van_ban_document_id) || []
    arr.push(r)
    grouped.set(r.van_ban_document_id, arr)
  }

  const out: UnifiedDistGroup[] = []
  for (const [docId, rows] of grouped.entries()) {
    const doc = docsMap.get(docId)
    if (!doc) continue
    const isMyReceipt = rows.some((r) => r.recipient_user_id === uid)
    const isParticipant =
      doc.soan_thao_user_id === uid ||
      doc.created_by === uid ||
      doc.phe_duyet_user_id === uid ||
      (Array.isArray(doc.thu_tu_ky_json) &&
        doc.thu_tu_ky_json.some((s) => s.user_id === uid || s.mat_recipient_user_id === uid))
    const canSee = ctx.actor.isAdmin || ctx.canDocsDistribute || isParticipant || isMyReceipt
    if (!canSee) continue
    const canManage = ctx.actor.isAdmin || ctx.canDocsDistribute || doc.phe_duyet_user_id === uid

    out.push({
      domain: "documents",
      itemId: docId,
      itemType: "van_ban",
      code: doc.ma_van_ban || "Văn bản",
      title: doc.ten_van_ban,
      department: doc.phong_ban,
      href: `/dashboard/documents/${docId}`,
      canManage,
      isMyReceipt,
      recipients: rows.map((r) => {
        const prof = profMap.get(r.recipient_user_id)
        const role = normalizeVbDistRole(r.vai_tro)
        const han = r.han_xu_ly || null
        return {
          id: r.id,
          recipientUserId: r.recipient_user_id,
          fullName: prof?.fullName || r.recipient_user_id,
          departmentCode: prof?.deptCode || "",
          vaiTro: role,
          vaiTroLabel: VAN_BAN_DIST_ROLE_LABEL[role],
          hanXuLy: han,
          firstViewedAt: r.first_viewed_at,
          firstDownloadedAt: r.first_downloaded_at,
          isOverdue: !r.first_viewed_at && !!han && han < todayVN,
        }
      }),
    })
  }
  return out
}

async function execQueryDistributionStatus(
  ctx: AssistantActorContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  const rawDomain = sanitizeStr(args.domain, 20)
  const domain = rawDomain === "iso" || rawDomain === "documents" ? rawDomain : "all"
  const codeOrKeyword = sanitizeStr(args.code_or_keyword, 100)
  const rawMode = sanitizeStr(args.filter_mode, 20)
  const filterMode = ["unviewed", "viewed", "overdue", "all", "my_unviewed", "my_receipts"].includes(rawMode)
    ? (rawMode as "unviewed" | "viewed" | "overdue" | "all" | "my_unviewed" | "my_receipts")
    : "unviewed"
  const rawRole = sanitizeStr(args.vai_tro, 20)
  const vaiTro = VALID_DIST_ROLE.has(rawRole) ? rawRole : ""

  const wantIso = (domain === "iso" || domain === "all") && ctx.canIsoView
  const wantDocs = (domain === "documents" || domain === "all") && ctx.canDocsView
  if (!wantIso && !wantDocs) {
    return {
      toolName: "query_distribution_status",
      modelResponse: { error: "Người dùng không có quyền xem phân phối trong miền được yêu cầu." },
      cards: [],
      quickActions: [],
    }
  }

  const todayVN = getTodayVN()
  const [isoGroups, vbGroups] = await Promise.all([
    wantIso ? loadIsoDistGroups(ctx, todayVN) : Promise.resolve([]),
    wantDocs ? loadVanBanDistGroups(ctx, todayVN) : Promise.resolve([]),
  ])
  let groups = [...isoGroups, ...vbGroups]

  const kwNorm = codeOrKeyword ? normalizeVi(codeOrKeyword) : ""
  if (kwNorm) {
    groups = groups.filter((g) => normalizeVi(`${g.code} ${g.title} ${g.department || ""}`).includes(kwNorm))
  }

  const uid = ctx.actor.userId
  const cards: AssistantCard[] = []
  const quickActions: AssistantQuickAction[] = []

  if (filterMode === "my_unviewed" || filterMode === "my_receipts") {
    const myItems: Array<{ group: UnifiedDistGroup; receipt: UnifiedDistRecipient }> = []
    for (const g of groups) {
      const mine = g.recipients.filter((r) => {
        if (r.recipientUserId !== uid) return false
        if (vaiTro && r.vaiTro !== vaiTro) return false
        if (filterMode === "my_unviewed" && r.firstViewedAt) return false
        return true
      })
      for (const rec of mine) myItems.push({ group: g, receipt: rec })
    }

    if (myItems.length > 0) {
      cards.push({
        id: `dist-mine-${Date.now()}`,
        title: filterMode === "my_unviewed" ? "Phân phối cho tôi · Chưa xem" : "Tất cả phân phối cho tôi",
        kpiLabel: `${myItems.length} tài liệu`,
        totalCount: myItems.length,
        items: myItems.slice(0, 8).map(({ group, receipt }) => ({
          id: `${group.itemId}-${receipt.id}`,
          code: group.code,
          title: group.title,
          subtitle: [receipt.vaiTroLabel, receipt.hanXuLy ? `Hạn: ${formatIsoDayVN(receipt.hanXuLy)}` : ""]
            .filter(Boolean)
            .join(" · "),
          department: group.department,
          statusLabel: receipt.firstViewedAt ? "Đã xem" : receipt.isOverdue ? "Quá hạn chưa xem" : "Chưa xem",
          statusTone: receipt.firstViewedAt ? "valid" : receipt.isOverdue ? "danger" : "pending",
          href: group.href,
        })),
        moreHref: wantIso && !wantDocs ? "/dashboard/iso/documents?tab=distribution&mine=1" : "/dashboard/documents?tab=distribution",
        moreLabel: "Mở tab Phân phối",
      })
    }

    return {
      toolName: "query_distribution_status",
      modelResponse: {
        mode: filterMode,
        totalCount: myItems.length,
        items: myItems.slice(0, 12).map(({ group, receipt }) => ({
          domain: group.domain,
          code: group.code,
          title: group.title,
          vai_tro: receipt.vaiTroLabel,
          han_xu_ly: receipt.hanXuLy,
          da_xem: !!receipt.firstViewedAt,
          qua_han: receipt.isOverdue,
        })),
      },
      cards,
      quickActions,
    }
  }

  const matchedEntries: Array<{
    group: UnifiedDistGroup
    matchingRecipients: UnifiedDistRecipient[]
    unviewedCount: number
    viewedCount: number
  }> = []

  for (const g of groups) {
    const roleFiltered = vaiTro ? g.recipients.filter((r) => r.vaiTro === vaiTro) : g.recipients
    const unviewedCount = roleFiltered.filter((r) => !r.firstViewedAt).length
    const viewedCount = roleFiltered.length - unviewedCount
    const matchingRecipients = roleFiltered.filter((r) => {
      if (filterMode === "unviewed") return !r.firstViewedAt
      if (filterMode === "viewed") return !!r.firstViewedAt
      if (filterMode === "overdue") return r.isOverdue
      return true
    })
    if (matchingRecipients.length > 0 || (kwNorm && roleFiltered.length > 0)) {
      matchedEntries.push({ group: g, matchingRecipients, unviewedCount, viewedCount })
    }
  }

  if (matchedEntries.length === 1) {
    const { group, matchingRecipients, unviewedCount, viewedCount } = matchedEntries[0]
    cards.push({
      id: `dist-doc-${group.itemId}`,
      title: `Phân phối: ${group.code} — ${group.title}`,
      kpiLabel: `${unviewedCount} chưa xem / ${viewedCount + unviewedCount} người nhận`,
      totalCount: matchingRecipients.length,
      items: matchingRecipients.slice(0, 8).map((r) => ({
        id: r.id,
        code: r.departmentCode || null,
        title: r.fullName,
        subtitle: [
          r.vaiTroLabel,
          r.hanXuLy ? `Hạn: ${formatIsoDayVN(r.hanXuLy)}` : "",
          r.firstDownloadedAt ? "Đã tải" : "",
        ]
          .filter(Boolean)
          .join(" · "),
        statusLabel: r.firstViewedAt ? "Đã xem" : r.isOverdue ? "Quá hạn" : "Chưa xem",
        statusTone: r.firstViewedAt ? "valid" : r.isOverdue ? "danger" : "pending",
        href: group.href,
      })),
      moreHref: group.href,
      moreLabel: "Mở chi tiết tài liệu",
    })

    const unviewedRecIds = group.recipients
      .filter((r) => !r.firstViewedAt && (!vaiTro || r.vaiTro === vaiTro))
      .map((r) => r.id)
    if (group.canManage && unviewedRecIds.length > 0) {
      quickActions.push({
        type: "remind",
        label: `Gửi nhắc nhở ngay (${unviewedRecIds.length} người chưa xem)`,
        endpoint: group.domain === "iso" ? "/api/iso/distribute/remind" : "/api/documents/distribute/remind",
        recipientIds: unviewedRecIds,
        targetSummary: `${group.code} (${unviewedRecIds.length} người chưa xem)`,
      })
    }
  } else if (matchedEntries.length > 1) {
    const totalMatchingRecs = matchedEntries.reduce((sum, e) => sum + e.matchingRecipients.length, 0)
    cards.push({
      id: `dist-multi-${Date.now()}`,
      title: `Tiến độ phân phối (${matchedEntries.length} tài liệu)`,
      kpiLabel: `${totalMatchingRecs} lượt nhận khớp điều kiện`,
      totalCount: matchedEntries.length,
      items: matchedEntries.slice(0, 8).map(({ group, unviewedCount, viewedCount }) => ({
        id: group.itemId,
        code: group.code,
        title: group.title,
        subtitle: `Đã xem ${viewedCount}/${viewedCount + unviewedCount} · Chưa xem: ${unviewedCount}`,
        department: group.department,
        statusLabel: unviewedCount > 0 ? `${unviewedCount} chưa xem` : "Đã xem đủ",
        statusTone: unviewedCount > 0 ? "pending" : "valid",
        href: group.href,
      })),
      moreHref: wantIso && !wantDocs ? "/dashboard/iso/documents?tab=distribution" : "/dashboard/documents?tab=distribution",
      moreLabel: "Mở tab Phân phối",
    })

    const isoRemindIds = matchedEntries
      .filter((e) => e.group.domain === "iso" && e.group.canManage)
      .flatMap((e) => e.matchingRecipients.filter((r) => !r.firstViewedAt).map((r) => r.id))
    const vbRemindIds = matchedEntries
      .filter((e) => e.group.domain === "documents" && e.group.canManage)
      .flatMap((e) => e.matchingRecipients.filter((r) => !r.firstViewedAt).map((r) => r.id))

    if (isoRemindIds.length > 0 && isoRemindIds.length <= 50) {
      quickActions.push({
        type: "remind",
        label: `Nhắc nhở ISO (${isoRemindIds.length} lượt chưa xem)`,
        endpoint: "/api/iso/distribute/remind",
        recipientIds: isoRemindIds,
        targetSummary: `${isoRemindIds.length} lượt nhận ISO chưa xem`,
      })
    }
    if (vbRemindIds.length > 0 && vbRemindIds.length <= 50) {
      quickActions.push({
        type: "remind",
        label: `Nhắc nhở Văn bản (${vbRemindIds.length} lượt chưa xem)`,
        endpoint: "/api/documents/distribute/remind",
        recipientIds: vbRemindIds,
        targetSummary: `${vbRemindIds.length} lượt nhận Văn bản chưa xem`,
      })
    }
  }

  return {
    toolName: "query_distribution_status",
    modelResponse: {
      filterMode,
      matchedDocumentCount: matchedEntries.length,
      documents: matchedEntries.slice(0, 6).map(({ group, matchingRecipients, unviewedCount, viewedCount }) => ({
        domain: group.domain,
        code: group.code,
        title: group.title,
        canRemind: group.canManage && unviewedCount > 0,
        viewedCount,
        unviewedCount,
        totalRecipients: viewedCount + unviewedCount,
        matchingRecipients: matchingRecipients.slice(0, 15).map((r) => ({
          ho_ten: r.fullName,
          phong_ban: r.departmentCode,
          vai_tro: r.vaiTroLabel,
          da_xem: !!r.firstViewedAt,
          da_tai: !!r.firstDownloadedAt,
          han_xu_ly: r.hanXuLy,
          qua_han: r.isOverdue,
        })),
      })),
    },
    cards,
    quickActions,
  }
}

// ─── Domain Dispatcher ───────────────────────────────────────────────────────

export const ISO_DOCS_TOOL_NAMES = new Set([
  "query_system_records",
  "query_iso_documents",
  "query_iso_forms",
  "query_van_ban",
  "query_distribution_status",
])

export async function executeIsoDocsTool(
  ctx: AssistantActorContext,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutput> {
  switch (toolName) {
    case "query_system_records":
      return execQuerySystemRecords(ctx, args)
    case "query_iso_documents":
      return execQueryIsoDocuments(ctx, args)
    case "query_iso_forms":
      return execQueryIsoForms(ctx, args)
    case "query_van_ban":
      return execQueryVanBan(ctx, args)
    case "query_distribution_status":
      return execQueryDistributionStatus(ctx, args)
    default:
      return {
        toolName,
        modelResponse: { error: `Tool ISO/Văn bản không tồn tại: ${toolName}` },
        cards: [],
        quickActions: [],
      }
  }
}
