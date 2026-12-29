// Dựng ảnh mẫu lò sấy Mủ nước bằng số liệu tính từ engine thật. Chạy tại gốc repo:
// node --experimental-strip-types ui-prototypes/dryer-latex/tao-mau.mjs
import { readFileSync, writeFileSync } from "node:fs"
import { register } from "node:module"
import { createElement as h } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import * as L from "lucide-react"

register("../../scripts/_ts-alias-hook.mjs", import.meta.url)
const E = await import("../../src/lib/dryer/pacing.ts")
const T = await import("../../src/lib/dryer/trough.ts")

const css = readFileSync("src/app/dashboard/product/confirm/dryer/dryer.module.css", "utf8")
const ic = (n, size = 18) => renderToStaticMarkup(h(L[n], { size }))
const dec = (v, d = 2) => v.toFixed(d).replace(".", ",")
const HM = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" })
const hm = (t) => HM.format(t)
const at = (s) => Date.parse(`2026-12-30T${s}:00+07:00`)
const MIN = 60_000

/* ── Kịch bản: ca A nhận lò 05:00, lô 05cs bành 35 kg hết thì sang lô 06cs bành 20 kg ── */
const cfg = { ...E.DEFAULT_DRYER_CONFIG, soThung: 18, capByBale: { 35: 14, 33.33: 15, 20: 24 } }
const DRY = 10 * MIN
const T0 = at("05:00")
const kien = (lo, k, loaiBanh, banh) => ({ id: lo + k, key: `csrcv60|${lo}/26`, lo, kien: k, banh, loaiBanh, ca: "A", shiftIdx: 1, scanShiftIdx: 1, gateAt: T0 })
const kiens = [kien("05cs", "D", 35, 36), ...["A", "B", "C", "D"].map((k) => kien("06cs", k, 20, 60)), kien("07cs", "A", 20, 60), kien("07cs", "B", 20, 60)]
let st = E.startState({ firstExit: T0 + DRY, dryMs: DRY, ca: "A", prevCa: "C" })
const must = (r) => { if (!r.ok) throw new Error(r.error); return r }
st = must(E.stopNow(st, at("06:12"))).st
st = must(E.setStopReason(st, { reason: "hu_may", assetId: "mc3", assetName: "Máy cán 3" })).st
st = must(E.resume(st, kiens, cfg, at("06:27"))).st
const tr = (ho, muong, gio, mu, mc3, rao = 15) => ({ id: ho + muong, troughId: ho + muong, ho, muong, at: at(gio), mu, mc3, raoMs: rao * MIN })
const troughs = [tr("H11", "M3", "01:40", 1, 9), tr("H11", "M4", "02:35", 1, 9), tr("H11", "M5", "03:30", 2, 9.5), tr("H11", "Bọt", "04:25", 3, 8.5, 20)]
const now = at("08:16")
const qc = {}
const rows0 = E.f05Rows(st, kiens, cfg, qc, E.currentShift(st, now), now)
qc[7] = { ...E.defaultQc(7, cfg, 20), cut: false, cutN: 1 }
qc[9] = { ...E.defaultQc(9, cfg, 20), com: 3 }
qc[4] = { ...E.defaultQc(4, cfg, 20), kg: 20.1, kgManual: true }
const rows = T.f06Rows(E.f05Rows(st, kiens, cfg, qc, E.currentShift(st, now), now), troughs)
if (rows0.length !== rows.length) throw new Error("lệch số thùng")

/* ── Màn điện thoại ── */
const stp = (v, bad) => `<span class="stp"><button>−</button><b class="num ${bad ? "bad" : ""}">${v}</b><button>+</button></span>`
const row = (icon, label, note, right, extra = "") => `<div class="cr"><span class="ci">${ic(icon)}</span><span class="cl">${label}${note ? `<small class="num">${note}</small>` : ""}</span>${right}${extra}</div>`
const sheet = (title, sub, body, foot) => `<div class="scrim on"></div><div class="sheet on"><div class="sh"><div><h2>${title}</h2><p class="num">${sub}</p></div><button class="x">${ic("X")}</button></div><div class="sbody">${body}</div><div class="sfoot">${foot}</div></div>`
const phone = (cap, html) => `<figure><figcaption>${cap}</figcaption><div class="phone"><div class="root">${html}</div></div></figure>`
const top = `<div class="top"><button class="ib">${ic("ChevronLeft")}</button><button class="pill">Ca A ${ic("ChevronDown", 14)}</button><span class="pill fire num">${ic("Flame", 14)}<span>125°/123° · 10′</span></span><span class="sp"></span><span class="clock num">05:21</span><button class="ib">KM</button></div>`
const MU = ["", "Vừa", "Mềm", "Cháo", "Cứng"]

const T1 = at("05:21")
const nowT = T.currentTrough(troughs)
const firstBox = (t) => { let b = 1; while (E.inAt(st, cfg, b, T1) < t.at + t.raoMs) b++; return b }
const next = tr("H12", "M1", "05:21", 1, 9)
const fill3 = E.boxFill(3, kiens, st, cfg)
const box3 = E.kiensInBox(3, kiens, st, cfg)
const no = (b) => `#${String(b).padStart(2, "0")}`

const main = `<div class="wrap">${top}
  <div class="line2"><button>Mủ tạp<small class="num">Ca B · đang chạy</small></button><button class="on">Mủ nước<small class="num">Ca A · đang chạy</small></button></div>
  <div class="ovenbox">Hình lò 18 thùng<br><small>giống lò Mủ tạp đang dùng</small></div>
  <button class="muong"><span class="mi">${ic("Waves", 20)}</span><span><small>Đang cán</small><b class="num">${nowT.ho} · ${nowT.muong} · ${hm(nowT.at)}</b></span><span class="mb">${ic("Plus", 16)} Cán mương</span></button>
  <div class="qh"><span>${ic("Package", 15)} Kiện</span><span class="num">6/12</span></div>
  ${kiens.slice(0, 2).map((k, i) => `<div class="kien"><div class="krow"><button class="kcode">${k.lo}·${k.kien} ${ic("Pencil", 13)}</button><span class="kb num">${k.banh}b</span><span class="kb num">${k.loaiBanh} kg</span><span class="kt num">${hm(E.exitAt(st, E.allocate(kiens, st, cfg)[i].at(-1).box, T1))}</span></div><div class="chips">${E.allocate(kiens, st, cfg)[i].map((x) => `<button class="chip num ${x.box <= 2 ? "out" : ""}">${no(x.box)}:${x.banh}b</button>`).join("")}</div></div>`).join("")}
</div><div class="dock"><div class="in"><button class="main stop">${ic("Pause", 20)}Dừng lò</button><button class="scan">${ic("QrCode", 28)}</button></div></div>`

const canMuong = sheet("Cán mương", `Hồ H12 · CV60`, `
  <div class="hero"><div class="hl">${ic("Waves", 12)} Mương kế</div><div class="mbig num">H12 · M1</div>
    <div class="mpick num"><button class="done">H11·Bọt ✓</button><button class="sel">H12·M1</button><button>H12·M2</button><button>H12·M3</button><button>H12·Bọt</button></div></div>
  <div class="lb"></div>
  <div class="group">
    ${row("Clock", "Giờ cán", "", stp(hm(next.at)))}
    ${row("Droplets", "Mủ đông", "", "", `<div class="chk3 pick3 pick4 full">${[1, 2, 3, 4].map((v) => `<button class="${v === 1 ? "" : "dim"}"><b>${v} ${MU[v]}</b></button>`).join("")}</div>`)}
    ${row("Ruler", "MC3 (mm)", "7,5–10,5", stp("9,0"))}
    ${row("Hourglass", "Để ráo", "lần trước 15′", stp("15′"))}
  </div>
  <div class="warnline info num" style="margin-top:10px"><span>Vào lò từ thùng ${no(firstBox(next))} (${hm(E.inAt(st, cfg, firstBox(next), T1))})</span></div>
  <div class="lb">${ic("History", 13)}Đã cán</div>
  <div class="group">${[...troughs].reverse().slice(0, 3).map((t) => `<div class="old num"><b>${t.ho} · ${t.muong}</b><span>${hm(t.at)} · ${MU[t.mu]} · ${dec(t.mc3, 1)}</span>${ic("Pencil", 14)}</div>`).join("")}</div>`,
  `<button class="act green">${ic("Save")}Lưu</button>`)

const COL = { "05cs": "#059669", "06cs": "#2563eb" }
const m3 = T.troughOfBox(st, cfg, troughs, 3, T1)
const thung = sheet(`Thùng sấy ${no(3)}`, `${hm(E.inAt(st, cfg, 3, T1))} → ${hm(E.exitAt(st, 3, T1))} · Mương ${m3.ho}·${m3.muong} · KL/vỉ ${dec(fill3.kgVi, 1)} kg`, `
  <div class="hero"><div class="hl">${ic("Package", 12)} Số bành</div><div class="hstep"><button>−</button><span class="num">${fill3.banh}</span><button>+</button></div>
    <div class="hh num" style="font-size:14px;font-weight:600">${fill3.bales.map((b) => `${b.banh} × ${b.loai} kg`).join(" + ")} = ${fill3.bales.reduce((n, b) => n + b.banh * b.loai, 0)} kg</div></div>
  <div class="lb">${ic("Layers", 13)}Kiện trong thùng</div>
  <div class="kbox"><div class="kbar">${box3.flatMap((p) => { const k = kiens.find((x) => x.id === p.id); return Array.from({ length: p.banh }, () => `<i style="background:${COL[k.lo]};flex:${24 / cfg.capByBale[k.loaiBanh]}"></i>`) }).join("")}</div>
    ${box3.map((p) => { const k = kiens.find((x) => x.id === p.id); return `<div class="kr"><span class="dot" style="background:${COL[k.lo]}"></span><button class="nmBtn">${k.lo}·${k.kien} ${ic("Pencil", 13)}</button><span class="bale num">${k.loaiBanh} kg</span>${stp(`${p.banh}b`)}</div>` }).join("")}
    <div class="kadd"><button>${ic("Plus", 16)} Chọn kiện</button><button class="qr">${ic("QrCode")} Lô khác</button></div></div>
  <div class="lb">${ic("Scissors", 13)}Kiểm tra chất lượng <span class="soon">hiện khi thùng đã ra</span></div>
  <div class="group">
    ${row("Scissors", "Cắt kiểm", `${E.boxCheckCount(st, cfg, 3, undefined, kiens)}/${fill3.banh} bành`, `<button class="pill2">Đạt</button>`)}
    ${row("Scale", "Cân lại", `${fill3.loai} kg: ${dec(fill3.loai + cfg.bocKg)} ±${dec(cfg.canDungSai)}`, stp(dec(rows[2].canLai)))}
  </div>`, `<button class="act green">${ic("Save")}Lưu</button>`)

/* ── Phiếu F06 ── */
const COM = ["", "Cứng", "Vừa", "Mềm"]
const cols = [
  ["ម៉ោងកិន", "Giờ cán", 4.6], ["លេខប្រឡាយ", "Mương số", 6.6], ["ស្ថានភាពកៅស៊ូកក", "Tình trạng mủ đông", 5.4], ["កម្រាស់សន្លឹកកៅស៊ូ", "Bề dày tờ mủ MC3 (mm)", 5.6],
  ["ស្ថានភាពជ័រជិញ្ច្រាំ", "Tình trạng cốm", 5.2], ["រយៈពេលសម្រក់ទឹក", "Thời gian để ráo", 5], ["ឡាំងលេខ", "Thùng số", 4.2], ["ម៉ោងចូលឡ", "Giờ vào lò", 4.6], ["ម៉ោងចេញឡ", "Giờ ra lò", 4.6],
  ["ទម្ងន់", "Khối lượng /vỉ mủ", 5], ["ចំនួនដុំ/ធុង", "SL bành/ thùng", 9], ["ថ្លឹងសាថ្មី", "Cân lại bành mủ", 5], ["កាត់ត្រួតពិនិត្យ", "Cắt kiểm tra bành mủ", 5.4], ["ទំនិញគ្រោងទុក", "Hạng dự kiến CSR", 5.2], ["ឡូ", "Lô TP", 13], ["កំណត់សម្គាល់", "Ghi chú", 11.6],
]
let last = null
const body = rows.map((r) => {
  const m = r.muong
  const same = m && last === m.ho + m.muong
  last = m && m.ho + m.muong
  const q = (v) => (same ? "&quot;" : v)
  const mix = r.bales && r.bales.length > 1
  const c = [
    m ? q(hm(m.at)) : "—", m ? q(`<b>${m.ho}·${m.muong}</b>`) : "—", m ? q(MU[m.mu]) : "—", m ? q(dec(m.mc3, 1)) : "—",
    r.com && r.com !== 2 ? `<i>${COM[r.com]}</i>` : COM[2], m ? q(`${m.raoMs / MIN}′`) : "—", String(r.so).padStart(2, "0"), hm(r.vao), hm(r.ra),
    dec(r.kgVi, 1), mix ? `<b>${r.bales.map((b) => `${b.banh}×${b.loai}`).join(" + ")}</b>` : r.banh, r.canLech ? `<em>${dec(r.canLai)}</em>` : r.canDienSan ? dec(r.canLai) : `<i>${dec(r.canLai)}</i>`,
    r.catLoi ? `<em><i>${r.catLoi} lỗi</i></em>` : "Đạt", "CV60", r.lots.length === 1 ? r.lots[0].lo : r.lots.map((l) => `${l.lo} (${l.banh})`).join(", "),
    r.stops.map((s) => `Ngưng ${hm(s.from)}–${hm(s.to)} (${Math.round((s.to - s.from) / MIN)}′): Hư máy · ${s.assetName}`).join("; "),
  ]
  return `<tr>${c.map((x, i) => `<td class="${i >= 14 ? "l" : ""}">${x}</td>`).join("")}</tr>`
}).join("")
const tong = rows.reduce((n, r) => n + r.banh, 0)
const kg = rows.reduce((n, r) => n + (r.kg ?? r.banh * 35), 0)
const f06 = `<div class="a4"><div class="fh"><div>ក្រុមហ៊ុន …<br><b>NHÀ MÁY CHẾ BIẾN CAO SU PHƯỚC HÒA KAMPONG THOM</b></div><div class="qrbox">QR</div></div>
  <div class="ft">តាមដានអនុវត្តការងារកិននឹងសម្ងួត<br><b>THEO DÕI CÁN SẤY CSR L, 3L, 5, CV50, 60</b></div>
  <div class="fi"><span>ថ្ងៃផលិត/ Ngày SX: <b>30/12/2026</b></span><span>សីតុណ្ហភាព/ Nhiệt độ sấy: <b>T1 125° · T2 123°</b></span><span>រយៈពេលសម្ងួត/ Thời gian sấy: <b>10′</b></span><span>ធុង/ Số thùng: <b>${rows.length}</b></span></div>
  <table><colgroup>${cols.map((c) => `<col style="width:${c[2]}%">`).join("")}</colgroup><thead><tr>${cols.map((c) => `<th>${c[0]}<br>${c[1]}</th>`).join("")}</tr><tr class="n">${cols.map((_, i) => `<th>${i + 1}</th>`).join("")}</tr></thead>
  <tbody><tr class="band"><td colspan="16" class="l"><b>វេន/ Ca A – (tên ca trưởng) · ${hm(rows[0].ra)}–${hm(rows.at(-1).ra)} · ធុង/ Số thùng: ${rows.length} · ដុំ/ Số bành: ${tong} · ${Math.round(kg).toLocaleString("vi-VN")} kg</b></td></tr>${body}</tbody></table>
  <div class="fn">Tình trạng mủ đông: 1 vừa, 2 mềm, 3 cháo, 4 cứng. Tình trạng cốm: 1 cứng, 2 vừa, 3 mềm. Bề dày tờ mủ MC3: 7,5–10,5 mm. Dấu " = cùng mương dòng trên. Chữ nghiêng = trực ca nhập hoặc chỉnh.</div>
  <div class="fz"><span>NMCB-QT01-F06</span><span>1/1</span></div></div>`

const page = `<!doctype html><html lang="vi"><meta charset="utf-8"><title>Mẫu lò sấy Mủ nước</title><meta name="viewport" content="width=device-width"><style>
@font-face{font-family:KM;src:url(../../public/fonts/NotoSansKhmer-Regular.ttf)}
@font-face{font-family:"Plus Jakarta Sans";src:local("Plus Jakarta Sans")}
*{box-sizing:border-box}body{margin:0;background:#cbd5e1;font-family:"Plus Jakarta Sans","Segoe UI",sans-serif}button{border:0;background:none;color:inherit;padding:0}
.phones{display:flex;gap:28px;padding:24px;flex-wrap:wrap}figure{margin:0}figcaption{font-weight:700;margin-bottom:8px;color:#1e293b}
.phone{width:360px;height:800px;overflow:hidden;position:relative;transform:translate(0);border-radius:22px;box-shadow:0 8px 30px rgba(15,23,42,.3)}
${css}
.phone .root{min-height:800px}.phone .sheet{max-height:94%}
.line2{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:8px}.line2 button{height:46px;border-radius:12px;background:#fff;border:1px solid var(--line);font-weight:700;font-size:14px;color:var(--mute)}.line2 small{display:block;font-weight:500;font-size:11px}.line2 .on{background:#0d9488;border-color:#0d9488;color:#fff}
.ovenbox{height:190px;margin:0 -10px;background:var(--oven);color:#94a3b8;display:flex;flex-direction:column;align-items:center;justify-content:center;font-weight:600}
.muong{display:flex;align-items:center;gap:10px;width:100%;margin-top:8px;padding:9px 10px;border-radius:12px;background:#ecfeff;border:1px solid #a5f3fc;color:#155e75;text-align:left}.muong small{display:block;font-size:11.5px}.muong b{font-size:15px}.muong .mi{display:flex}.mb{margin-left:auto;display:flex;align-items:center;gap:4px;height:38px;padding:0 12px;border-radius:10px;background:#0d9488;color:#fff;font-weight:700;font-size:13.5px;white-space:nowrap}
.mbig{text-align:center;font-size:28px;font-weight:700;margin:2px 0 10px}.mpick{display:flex;gap:6px;overflow-x:auto;margin:0 -16px;padding:0 16px;scrollbar-width:none}.mpick button{flex:0 0 auto;height:36px;padding:0 11px;border-radius:999px;background:rgba(255,255,255,.18);font-weight:600;font-size:13px}.mpick .sel{background:#fff;color:#047857}.mpick .done{opacity:.6}
.chk3.pick4{grid-template-columns:repeat(4,1fr)}.old{display:flex;align-items:center;gap:8px;padding:10px 12px;font-size:14px;color:var(--mute)}.old+.old{border-top:1px solid #f1f5f9}.old b{color:var(--ink);font-weight:600}.old span{margin-left:auto}
.bale{font-size:12px;font-weight:600;color:#475569;background:#f1f5f9;border-radius:999px;padding:2px 8px;white-space:nowrap}.soon{font-weight:500;color:#94a3b8;margin-left:auto}
.a4{width:1123px;height:794px;background:#fff;margin:0 24px 24px;padding:26px 36px;position:relative;font-family:"Times New Roman",KM,serif;font-size:12px;color:#000}
.fh{display:flex;justify-content:space-between}.qrbox{width:54px;height:54px;border:2px solid #000;display:flex;align-items:center;justify-content:center}.ft{text-align:center;font-size:16px;line-height:1.5;margin:-18px 0 8px}.fi{display:flex;justify-content:space-between;margin-bottom:6px}
.a4 table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:11px}.a4 th,.a4 td{border:1px solid #334155;text-align:center;padding:3px 2px;height:21px}.a4 th{background:#f1f5f9;font-size:9.5px;line-height:1.35;vertical-align:middle}.a4 .n th{height:auto;padding:0;font-weight:400}.a4 td.l{text-align:left;padding-left:4px}.a4 .band td{background:#e2e8f0}.a4 em{color:#dc2626;font-style:normal;font-weight:700}.fn{margin-top:8px;font-size:10.5px}.fz{position:absolute;left:36px;right:36px;bottom:22px;display:flex;justify-content:space-between}
</style><div class="phones" id="p">${phone("1. Màn lò Mủ nước", main)}${phone("2. Tấm Cán mương", canMuong)}${phone("3. Thùng lẫn 2 loại bành", thung)}</div><div id="f">${f06}</div><script>if(location.hash)document.getElementById(location.hash==="#p"?"f":"p").remove()</script></html>`
writeFileSync("ui-prototypes/dryer-latex/index.html", page)
console.log(rows.map((r) => `${r.so} ${hm(r.vao)}→${hm(r.ra)} ${r.muong?.muong} ${JSON.stringify(r.bales)} ${dec(r.kgVi, 1)} ${r.canLai}${r.canLech ? "!" : ""} ${r.lots.map((l) => l.lo)}`).join("\n"))
