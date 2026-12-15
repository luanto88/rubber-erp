// Kiểm quy tắc thống nhất "ai xem được gì" (src/lib/doc-access/rules.ts) — CHỈ ĐỌC.
// node --experimental-strip-types --env-file=.env.local scripts/check-doc-access.mjs --user=chot1981
// In: số phiếu hệ thống / hồ sơ thực hiện / văn bản tài khoản thấy theo quy tắc CŨ và MỚI, và mục được phân phối.
import { createClient } from "@supabase/supabase-js"
import { canViewDeptRecord, canViewVanBan, isDeptLeaderTitle, isTopBoardTitle } from "../src/lib/doc-access/rules.ts"

const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1]
const username = arg("user")
if (!username) {
  console.error("Thiếu --user=<username>")
  process.exit(1)
}
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

async function fetchAll(table, cols, factoryId) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select(cols).eq("factory_id", factoryId).order("id").range(from, from + 999)
    if (error) throw error
    out.push(...data)
    if (data.length < 1000) break
  }
  return out
}

const { data: p } = await sb.from("profiles").select("id, full_name, role, department, department_id, factory_id").eq("username", username).maybeSingle()
if (!p) throw new Error("Không tìm thấy tài khoản")
const { data: depts } = await sb.from("departments").select("id, code, name")
const dept =
  depts.find((d) => d.id === p.department_id) ||
  depts.find((d) => d.name === p.department) ||
  depts.find((d) => d.code === (p.department || "").toUpperCase())
const { data: staff } = await sb.from("maintenance_staff").select("chuc_vu, chuc_vu_chinh_quyen").eq("profile_id", p.id).eq("active", true)
const titles = (staff || []).flatMap((s) => [s.chuc_vu, s.chuc_vu_chinh_quyen])
const { data: up } = await sb.from("user_permissions").select("permission_code").eq("user_id", p.id).eq("granted", true)
let perms = new Set((up || []).map((x) => x.permission_code))
if (perms.size === 0) {
  const { data: rp } = await sb.from("role_permissions").select("permission_code").eq("role", p.role)
  perms = new Set((rp || []).map((x) => x.permission_code))
}
const isAdmin = p.role === "admin"
const oldBoard = titles.some((t) => ["giám đốc", "phó giám đốc", "tổng giám đốc", "phó tổng giám đốc"].includes((t || "").trim().toLowerCase()))
const isTopBoard = titles.some(isTopBoardTitle)
const isLeader = titles.some(isDeptLeaderTitle)
const deptCode = dept?.code || null
console.log(`Tài khoản ${username} — ${p.full_name}, role ${p.role}, phòng ${deptCode}, chức vụ ${titles.filter(Boolean).join(" / ") || "—"}`)
console.log(`  Ban TGĐ: ${isTopBoard} · lãnh đạo phòng: ${isLeader} · iso.view_library: ${perms.has("iso.view_library")} · iso.forms.view_all: ${perms.has("iso.forms.view_all")}`)

const fid = p.factory_id
const isoRec = await fetchAll("iso_distribution_recipients", "recipient_user_id, iso_document_id, iso_form_instance_id, iso_generated_record_id", fid)
const mine = isoRec.filter((r) => r.recipient_user_id === p.id)
const distSys = new Set(mine.map((r) => r.iso_generated_record_id).filter(Boolean))
const distForm = new Set(mine.map((r) => r.iso_form_instance_id).filter(Boolean))
const viewer = { userId: p.id, isAdmin, deptCode, isTopBoard, hasViewAllPerm: perms.has("iso.forms.view_all") }

// Phiếu hệ thống
const sys = await fetchAll("iso_generated_records", "id, phong_ban, nguoi_lap_id, nguoi_ky_ids", fid).catch(() => [])
const oldSys = sys.filter((r) =>
  isAdmin || oldBoard || perms.has("iso.forms.view_all") || perms.has("iso.view_library") ||
  (deptCode && r.phong_ban === deptCode) || distSys.has(r.id) || r.nguoi_lap_id === p.id || (r.nguoi_ky_ids || []).includes(p.id))
const newSys = sys.filter((r) =>
  canViewDeptRecord({ phong_ban: r.phong_ban, participantIds: [r.nguoi_lap_id, ...(r.nguoi_ky_ids || [])], distributed: distSys.has(r.id) }, viewer))
console.log(`Phiếu hệ thống: tổng ${sys.length} · cũ thấy ${oldSys.length} · mới thấy ${newSys.length}`)

// Hồ sơ thực hiện
const forms = await fetchAll("iso_form_instances", "id, template_doc_id, nguoi_tao, xem_xet_user_id, phe_duyet_user_id, thu_tu_ky_json", fid)
const docs = await fetchAll("iso_documents", "id, phong_ban", fid)
const docDept = new Map(docs.map((d) => [d.id, d.phong_ban]))
const stepIds = (f) => (Array.isArray(f.thu_tu_ky_json) ? f.thu_tu_ky_json : []).map((s) => s?.user_id || s?.mat_recipient_user_id)
const participants = (f) => [f.nguoi_tao, f.xem_xet_user_id, f.phe_duyet_user_id, ...stepIds(f)]
const oldForms = forms.filter((f) =>
  isAdmin || perms.has("iso.forms.view_all") || participants(f).includes(p.id) || distForm.has(f.id) ||
  (isLeader && deptCode && docDept.get(f.template_doc_id) === deptCode))
const newForms = forms.filter((f) =>
  canViewDeptRecord({ phong_ban: docDept.get(f.template_doc_id), participantIds: participants(f), distributed: distForm.has(f.id) }, viewer))
console.log(`Hồ sơ thực hiện: tổng ${forms.length} · cũ thấy ${oldForms.length} · mới thấy ${newForms.length}`)

// Văn bản
const vbRec = await fetchAll("van_ban_distribution_recipients", "recipient_user_id, van_ban_document_id", fid)
const distVb = new Set(vbRec.filter((r) => r.recipient_user_id === p.id).map((r) => r.van_ban_document_id))
const vbs = await fetchAll("van_ban_documents", "id, phong_ban, che_do_xem, soan_thao_user_id, created_by, phe_duyet_user_id, thu_tu_ky_json", fid)
const vbPart = (v) => [v.soan_thao_user_id, v.created_by, v.phe_duyet_user_id, ...stepIds(v)]
const newVb = vbs.filter((v) => canViewVanBan({ che_do_xem: v.che_do_xem, phong_ban: v.phong_ban, participantIds: vbPart(v), distributed: distVb.has(v.id) }, viewer))
console.log(`Văn bản: tổng ${vbs.length} · mới thấy ${newVb.length} (cần documents.view: ${isAdmin || perms.has("documents.view")})`)

console.log(`Được phân phối: ISO ${mine.length} lượt (tài liệu ${mine.filter((r) => r.iso_document_id).length}, hồ sơ ${distForm.size}, phiếu ${distSys.size}) · Văn bản ${distVb.size}`)
