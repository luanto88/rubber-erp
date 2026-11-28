"use client"

// Tab "Chấm điểm chuyên môn" (Phase 3) — nộp kpi_daily_evaluations theo (người, ngày, nhóm) +
// xem lịch sử chấm điểm trong ngày. Xem đầy đủ .claude/rules/27-kpi-module.md mục "D — Điểm
// chuyên môn" + "Database Schema" ("Nhóm & Chuyên môn (D)").
//
// Nộp/sửa lại đều đi qua RPC atomic kpi_submit_daily_evaluation (upsert theo
// factory_id+user_id+ngay+group_id, tự tính `loai` chính/choàng server-side) — trang này chỉ thu
// thập input, không tự tính `loai` để hiển thị chính thức (chỉ preview tham khảo trước khi lưu).

import { useCallback, useEffect, useMemo, useState } from "react"
import { ClipboardCheck, Save } from "lucide-react"
import { getActiveFactoryId, hasPermission, hydrateActiveSession, type SessionUser } from "@/lib/auth"
import { getTodayISODate } from "@/lib/date-utils"
import { PageHeaderBanner } from "@/app/dashboard/_components/page-header-banner"
import { ResponsiveTableWrapper } from "@/app/dashboard/_components/responsive-table-wrapper"
import { StatusBadge } from "@/app/dashboard/_components/doc-ui/status-badge"
import { ListState } from "@/app/dashboard/_components/doc-ui/list-state"
import { RowAction } from "@/app/dashboard/_components/doc-ui/row-action"
import { IconActionGroup } from "@/app/dashboard/_components/doc-ui/icon-action"
import { TONE_CLASSES, resolveStatus } from "@/app/dashboard/_components/doc-ui/status-registry"
import { kpiProgressColor } from "@/app/dashboard/kpi/_components/kpi-progress-bar"
import { ModalShell } from "@/app/dashboard/_components/modal-shell"
import { KpiShell } from "@/app/dashboard/kpi/_components/kpi-shell"
import { getKpiErrorMessage, loadKpiTaskCandidates, type KpiTaskCandidate } from "@/lib/kpi-tasks"
import { loadAllPersonnelGroups, type KpiGroupOption } from "@/lib/kpi-templates"
import { fetchKpiCriteriaTemplatesByGroup, type KpiCriteriaTemplate } from "@/lib/kpi-criteria"
import {
  computeDailyPercent,
  deleteKpiDailyEvaluation,
  fetchKpiDailyEvaluationOne,
  fetchKpiDailyEvaluationsForDay,
  submitKpiDailyEvaluation,
  KPI_DAILY_RESULT_LABEL,
  type KpiDailyEvaluationWithItems,
  type KpiDailyResult,
} from "@/lib/kpi-daily-evaluations"

const RESULT_OPTIONS: KpiDailyResult[] = ["dat", "tuong_doi", "chua_dat"]

export default function KpiEvaluatePage() {
  const [factoryId, setFactoryId] = useState<string | null>(null)
  const [user, setUser] = useState<SessionUser | null>(null)
  const [loading, setLoading] = useState(true)

  const [candidates, setCandidates] = useState<KpiTaskCandidate[]>([])
  const [groups, setGroups] = useState<KpiGroupOption[]>([])
  const [dayHistory, setDayHistory] = useState<KpiDailyEvaluationWithItems[]>([])
  const [dataLoading, setDataLoading] = useState(true)
  const [dataError, setDataError] = useState<string | null>(null)

  const [ngay, setNgay] = useState(getTodayISODate())
  const [selectedUserId, setSelectedUserId] = useState("")
  const [selectedGroupId, setSelectedGroupId] = useState("")
  const [criteria, setCriteria] = useState<KpiCriteriaTemplate[]>([])
  const [ketQuaByCriteria, setKetQuaByCriteria] = useState<Record<string, KpiDailyResult>>({})
  const [ghiChu, setGhiChu] = useState("")
  const [existingEvalId, setExistingEvalId] = useState<string | null>(null)
  const [formLoading, setFormLoading] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState<string | null>(null)

  const [deleteTarget, setDeleteTarget] = useState<KpiDailyEvaluationWithItems | null>(null)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    const bootstrap = async () => {
      const cachedUser = JSON.parse(localStorage.getItem("erp_user") || "null") as SessionUser | null
      if (!hasPermission(cachedUser, "kpi.view")) {
        setLoading(false)
        window.location.replace("/dashboard")
        return
      }
      try {
        const fid = await getActiveFactoryId()
        if (!fid) { setLoading(false); return }
        const { user: sessionUser } = await hydrateActiveSession()
        if (!sessionUser) { setLoading(false); return }
        setFactoryId(fid)
        setUser(sessionUser)
      } finally {
        setLoading(false)
      }
    }
    void bootstrap()
  }, [])

  const loadCandidatesAndGroups = useCallback(async (fid: string) => {
    const [candidateData, groupRows] = await Promise.all([loadKpiTaskCandidates(fid), loadAllPersonnelGroups(fid)])
    setCandidates(candidateData.people)
    setGroups(groupRows)
  }, [])

  const loadDayHistory = useCallback(async (fid: string, day: string) => {
    setDataLoading(true)
    setDataError(null)
    try {
      setDayHistory(await fetchKpiDailyEvaluationsForDay(fid, day))
    } catch (err) {
      setDataError(getKpiErrorMessage(err, "Không tải được lịch sử chấm điểm."))
    } finally {
      setDataLoading(false)
    }
  }, [])

  useEffect(() => {
    if (factoryId) void loadCandidatesAndGroups(factoryId)
  }, [factoryId, loadCandidatesAndGroups])

  useEffect(() => {
    if (factoryId) void loadDayHistory(factoryId, ngay)
  }, [factoryId, ngay, loadDayHistory])

  const nameByUserId = useMemo(() => {
    const map: Record<string, string> = Object.fromEntries(candidates.map((c) => [c.userId, c.ten]))
    if (user) map[user.id] = user.full_name || user.username || map[user.id] || "Bạn"
    return map
  }, [candidates, user])
  const resolveName = useCallback((uid: string) => nameByUserId[uid] || `Người dùng ${uid.slice(0, 8)}`, [nameByUserId])
  const groupNameById = useMemo(() => Object.fromEntries(groups.map((g) => [g.id, g.name])), [groups])

  const selectedCandidate = useMemo(() => candidates.find((c) => c.userId === selectedUserId) || null, [candidates, selectedUserId])
  // Lọc 2 chiều — chọn Nhóm trước thì Người bị thu hẹp theo đúng nhóm đó, chọn Người trước thì
  // Nhóm bị thu hẹp theo đúng người đó; chưa chọn bên nào thì bên còn lại hiện đầy đủ. Trước đây
  // chỉ lọc 1 chiều (Người → Nhóm) và khoá cứng dropdown Nhóm cho tới khi chọn Người, khiến chọn
  // Nhóm không có tác dụng gì với danh sách Người (bug thật đã xác nhận).
  const candidatesForGroup = useMemo(
    () => (selectedGroupId ? candidates.filter((c) => c.groupIds.includes(selectedGroupId)) : candidates),
    [candidates, selectedGroupId],
  )
  const groupOptionsForUser = useMemo(
    () => (selectedCandidate ? groups.filter((g) => selectedCandidate.groupIds.includes(g.id)) : groups),
    [selectedCandidate, groups],
  )
  const previewLoai = selectedCandidate && selectedGroupId && selectedCandidate.primaryGroupId === selectedGroupId ? "chinh" : "choang"

  // Khi đổi người: nhóm đã chọn có thể không còn hợp lệ (người mới không thuộc nhóm đó) — tự gỡ.
  // CHỈ phụ thuộc `selectedUserId` (không phải `selectedGroupId`) — nếu liệt kê cả `selectedGroupId`
  // vào deps, effect này sẽ tự kích hoạt ngay khi người dùng đổi Nhóm và xoá luôn giá trị Nhóm vừa
  // chọn (do người hiện tại chưa chắc thuộc nhóm mới), phá vỡ chiều lọc "chọn Nhóm trước" vừa thêm.
  useEffect(() => {
    if (selectedGroupId && selectedCandidate && !selectedCandidate.groupIds.includes(selectedGroupId)) {
      setSelectedGroupId("")
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cố ý chỉ phản ứng khi đổi Người, xem comment trên
  }, [selectedUserId])

  // Đối xứng chiều ngược lại: khi đổi nhóm, người đang chọn có thể không còn thuộc nhóm mới — tự
  // gỡ. CHỈ phụ thuộc `selectedGroupId`, cùng lý do đối xứng với effect trên — 2 effect tách biệt
  // theo đúng field kích hoạt, không effect nào tự xoá giá trị vừa được người dùng chọn.
  useEffect(() => {
    if (selectedGroupId && selectedCandidate && !selectedCandidate.groupIds.includes(selectedGroupId)) {
      setSelectedUserId("")
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cố ý chỉ phản ứng khi đổi Nhóm, xem comment trên
  }, [selectedGroupId])

  // Tải tiêu chí + lượt chấm đã có (nếu có) mỗi khi đủ 3 điều kiện (ngày + người + nhóm).
  useEffect(() => {
    if (!factoryId || !selectedUserId || !selectedGroupId) {
      setCriteria([])
      setKetQuaByCriteria({})
      setGhiChu("")
      setExistingEvalId(null)
      return
    }
    let alive = true
    setFormLoading(true)
    setFormError(null)
    void (async () => {
      try {
        const [criteriaRows, existing] = await Promise.all([
          fetchKpiCriteriaTemplatesByGroup(factoryId, selectedGroupId),
          fetchKpiDailyEvaluationOne(factoryId, selectedUserId, ngay, selectedGroupId),
        ])
        if (!alive) return
        setCriteria(criteriaRows)
        if (existing) {
          setKetQuaByCriteria(Object.fromEntries(existing.items.map((it) => [it.criteria_id, it.ket_qua])))
          setGhiChu(existing.ghi_chu || "")
          setExistingEvalId(existing.id)
        } else {
          setKetQuaByCriteria({})
          setGhiChu("")
          setExistingEvalId(null)
        }
      } catch (err) {
        if (alive) setFormError(getKpiErrorMessage(err, "Không tải được tiêu chí/lượt chấm."))
      } finally {
        if (alive) setFormLoading(false)
      }
    })()
    return () => { alive = false }
  }, [factoryId, selectedUserId, selectedGroupId, ngay])

  const scoredItems = useMemo(
    () => Object.entries(ketQuaByCriteria).map(([criteriaId, ketQua]) => ({ criteriaId, ketQua })),
    [ketQuaByCriteria],
  )
  const livePercent = useMemo(() => computeDailyPercent(scoredItems.map((it) => ({ ket_qua: it.ketQua }))), [scoredItems])

  const isAdmin = user?.role === "admin"
  const canEvaluate = isAdmin || hasPermission(user, "kpi.evaluate")

  const handleSelectResult = (criteriaId: string, ketQua: KpiDailyResult) => {
    setKetQuaByCriteria((prev) => ({ ...prev, [criteriaId]: ketQua }))
  }

  const handleSave = async () => {
    if (!factoryId || !selectedUserId || !selectedGroupId) return
    if (scoredItems.length === 0) {
      setFormError("Vui lòng chấm ít nhất 1 tiêu chí.")
      return
    }
    setSaving(true)
    setFormError(null)
    setSaveMessage(null)
    try {
      await submitKpiDailyEvaluation({
        userId: selectedUserId,
        ngay,
        groupId: selectedGroupId,
        ghiChu,
        items: scoredItems,
      })
      setSaveMessage(`Đã lưu — ${resolveName(selectedUserId)} · ${groupNameById[selectedGroupId] || "—"} · ${ngay}`)
      void loadDayHistory(factoryId, ngay)
    } catch (err) {
      setFormError(getKpiErrorMessage(err, "Không lưu được lượt chấm điểm."))
    } finally {
      setSaving(false)
      setTimeout(() => setSaveMessage(null), 5000)
    }
  }

  const openEditFromHistory = (row: KpiDailyEvaluationWithItems) => {
    setNgay(row.ngay)
    setSelectedUserId(row.user_id)
    setSelectedGroupId(row.group_id)
    setSaveMessage(null)
    setFormError(null)
  }

  const handleDelete = async () => {
    if (!deleteTarget || !factoryId) return
    setDeleting(true)
    try {
      await deleteKpiDailyEvaluation(deleteTarget.id)
      setDeleteTarget(null)
      if (existingEvalId === deleteTarget.id) {
        setKetQuaByCriteria({})
        setGhiChu("")
        setExistingEvalId(null)
      }
      void loadDayHistory(factoryId, ngay)
    } catch (err) {
      setDataError(getKpiErrorMessage(err, "Không xóa được lượt chấm điểm."))
      setDeleteTarget(null)
    } finally {
      setDeleting(false)
    }
  }

  if (loading) return <div className="p-12 text-center text-slate-400">Đang tải...</div>

  const fieldCls = "h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-mod-600"

  return (
    <KpiShell
      banner={
        <PageHeaderBanner
          title="Chấm điểm chuyên môn"
          subtitle="Chấm theo từng nhóm chuyên môn, mỗi ngày — khung tiêu chí quản trị ở Cài đặt → KPI & 5S"
          theme="violet"
          icon={ClipboardCheck}
        />
      }
    >
      <div className="space-y-4">
        {canEvaluate ? (
          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600">Ngày *</label>
                <input type="date" value={ngay} onChange={(e) => setNgay(e.target.value)} className={fieldCls} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600">Người được chấm *</label>
                <select value={selectedUserId} onChange={(e) => setSelectedUserId(e.target.value)} className={fieldCls}>
                  <option value="">-- Chọn người --</option>
                  {candidatesForGroup.map((c) => (
                    <option key={c.userId} value={c.userId}>{c.ten}</option>
                  ))}
                </select>
                {selectedGroupId && candidatesForGroup.length === 0 && (
                  <p className="mt-1 text-[11px] text-amber-600">Nhóm này chưa có ai.</p>
                )}
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600">Nhóm chuyên môn *</label>
                <select value={selectedGroupId} onChange={(e) => setSelectedGroupId(e.target.value)} className={fieldCls}>
                  <option value="">-- Chọn nhóm --</option>
                  {groupOptionsForUser.map((g) => (
                    <option key={g.id} value={g.id}>{g.name}</option>
                  ))}
                </select>
                {selectedUserId && groupOptionsForUser.length === 0 && (
                  <p className="mt-1 text-[11px] text-amber-600">Người này chưa thuộc nhóm chuyên môn nào.</p>
                )}
              </div>
            </div>

            {(formError || saveMessage) && (
              <div className="space-y-2 px-4 pb-3">
                {formError && <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-2 text-sm font-semibold text-red-600">{formError}</div>}
                {saveMessage && <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2 text-sm font-semibold text-emerald-700">{saveMessage}</div>}
              </div>
            )}

            {selectedUserId && selectedGroupId && (
              formLoading ? (
                <div className="border-t border-slate-100"><ListState kind="loading" message="Đang tải tiêu chí..." /></div>
              ) : criteria.length === 0 ? (
                <div className="border-t border-slate-100 p-6 text-center text-sm text-slate-400">
                  Nhóm này chưa có tiêu chí nào đang áp dụng — vào Cài đặt → KPI &amp; 5S → Khung tiêu chí KPI để thêm.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-2.5">
                    <span className="text-[13px] font-extrabold text-slate-700">
                      {existingEvalId ? "Đang sửa lượt chấm đã có" : "Lượt chấm mới"} · {groupNameById[selectedGroupId] || "—"}
                    </span>
                    {previewLoai === "chinh" ? (
                      <StatusBadge tone="accent" label="Chính (×10)" />
                    ) : (
                      <StatusBadge tone="info" label="Choàng (×5)" />
                    )}
                  </div>
                  <div className="divide-y divide-slate-100 border-t border-slate-100">
                    {criteria.map((c, i) => (
                      <div key={c.id} className="flex flex-col gap-2 px-4 py-3 md:flex-row md:items-center md:justify-between">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-800">{i + 1}. {c.ten_tieu_chi}</div>
                          {c.mo_ta && <div className="mt-0.5 text-xs text-slate-500">{c.mo_ta}</div>}
                        </div>
                        <div className="grid shrink-0 grid-cols-3 gap-1.5 md:w-[330px]">
                          {RESULT_OPTIONS.map((opt) => {
                            const active = ketQuaByCriteria[c.id] === opt
                            const tone = resolveStatus("kpi_result", opt).tone
                            return (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => handleSelectResult(c.id, opt)}
                                className={`h-10 rounded-xl border text-[13px] font-bold transition-colors ${
                                  active ? TONE_CLASSES[tone].badge : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                                }`}
                              >
                                {KPI_DAILY_RESULT_LABEL[opt]}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="border-t border-slate-100 px-4 py-3">
                    <label className="mb-1 block text-xs font-bold text-slate-600">Ghi chú</label>
                    <textarea
                      value={ghiChu}
                      onChange={(e) => setGhiChu(e.target.value)}
                      rows={2}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-mod-600"
                      placeholder="Tuỳ chọn — ghi chú thêm cho lượt chấm này"
                    />
                  </div>

                  {/* Thanh tóm tắt dính đáy: %đạt + Lưu — dễ bấm trên điện thoại khi danh sách tiêu chí dài */}
                  <div className="sticky bottom-0 z-10 flex items-center gap-3 rounded-b-2xl border-t border-slate-200 bg-white/95 px-4 py-3 shadow-[0_-4px_12px_rgba(15,23,42,0.06)]">
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-bold text-slate-400">
                        % đạt · {scoredItems.length}/{criteria.length} tiêu chí đã chấm
                      </div>
                      <div className="text-lg font-extrabold" style={{ color: scoredItems.length > 0 ? kpiProgressColor(livePercent).solid : "#94a3b8" }}>
                        {scoredItems.length > 0 ? `${livePercent}%` : "—"}
                      </div>
                    </div>
                    <button
                      onClick={() => void handleSave()}
                      disabled={saving || scoredItems.length === 0}
                      className="flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-4 text-[13px] font-bold text-white hover:bg-brand-700 disabled:opacity-60"
                    >
                      <Save size={15} /> {saving ? "Đang lưu..." : existingEvalId ? "Cập nhật lượt chấm" : "Lưu lượt chấm"}
                    </button>
                  </div>
                </>
              )
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-500">
            Bạn không có quyền chấm điểm chuyên môn — chỉ xem được lịch sử bên dưới.
          </div>
        )}

        <div className="text-[13px] font-extrabold text-slate-700">Đã chấm ngày {ngay} ({dayHistory.length})</div>
        {dataLoading ? (
          <ListState kind="loading" message="Đang tải lượt chấm..." />
        ) : dataError ? (
          <ListState kind="error" message={dataError} onRetry={() => { if (factoryId) void loadDayHistory(factoryId, ngay) }} />
        ) : dayHistory.length === 0 ? (
          <ListState kind="empty" message="Chưa có lượt chấm nào trong ngày này." />
        ) : (
          <ResponsiveTableWrapper>
            <table className="enterprise-table dense min-w-[720px]">
              <thead>
                <tr>
                  <th>Người được chấm</th>
                  <th>Nhóm</th>
                  <th>Loại</th>
                  <th className="text-right">Tiêu chí</th>
                  <th className="text-right">% đạt</th>
                  <th>Người chấm</th>
                  {canEvaluate && <th className="text-right">Thao tác</th>}
                </tr>
              </thead>
              <tbody>
                {dayHistory.map((row) => {
                  const percent = computeDailyPercent(row.items)
                  return (
                    <tr key={row.id}>
                      <td>
                        <div className="font-semibold text-slate-800">{resolveName(row.user_id)}</div>
                        {row.ghi_chu && <div className="text-[11.5px] italic text-slate-400">&quot;{row.ghi_chu}&quot;</div>}
                      </td>
                      <td>{groupNameById[row.group_id] || "—"}</td>
                      <td>
                        {row.loai === "chinh" ? <StatusBadge tone="accent" label="Chính ×10" size="xs" /> : <StatusBadge tone="info" label="Choàng ×5" size="xs" />}
                      </td>
                      <td className="text-right tabular-nums">{row.items.length}</td>
                      <td className="text-right font-extrabold tabular-nums" style={{ color: kpiProgressColor(percent).solid }}>{percent}%</td>
                      <td className="whitespace-nowrap">{resolveName(row.nguoi_cham_id)}</td>
                      {canEvaluate && (
                        <td className="w-px whitespace-nowrap text-right">
                          <IconActionGroup>
                            <RowAction kind="edit" label="Sửa lượt chấm" onClick={() => openEditFromHistory(row)} />
                            <RowAction kind="delete" label="Xóa lượt chấm" onClick={() => setDeleteTarget(row)} />
                          </IconActionGroup>
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </ResponsiveTableWrapper>
        )}
      </div>

      {deleteTarget && (
        <ModalShell
          title="Xóa lượt chấm điểm"
          onClose={() => setDeleteTarget(null)}
          maxWidth="sm"
          footer={
            <>
              <button onClick={() => setDeleteTarget(null)} className="px-5 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 rounded-xl">
                Không
              </button>
              <button
                onClick={() => void handleDelete()}
                disabled={deleting}
                className="px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl shadow-md disabled:opacity-60"
              >
                {deleting ? "Đang xóa..." : "Xác nhận xóa"}
              </button>
            </>
          }
        >
          <p className="text-sm text-slate-600">
            Xóa lượt chấm của <strong>{resolveName(deleteTarget.user_id)}</strong> — nhóm{" "}
            <strong>{groupNameById[deleteTarget.group_id] || "—"}</strong>, ngày{" "}
            <strong>{deleteTarget.ngay}</strong>? Toàn bộ kết quả từng tiêu chí của lượt này sẽ bị
            xóa theo. Bạn có chắc chắn?
          </p>
        </ModalShell>
      )}
    </KpiShell>
  )
}
