/**
 * Hình lò sấy trên máy tính: SVG (lò, quạt, thùng) + canvas (sương nóng, khói thải, gió nguội). Vẽ tay, không qua React, vì chạy liên tục.
 * Bản mẫu đã duyệt: ui-prototypes/dryer-desktop/index.html. Sương / khói / gió là hình minh hoạ, không phải số đo.
 */
import type { LotSegment } from "@/lib/dryer/live";

/** Vị trí đo từ ảnh lò thật, đơn vị = thùng, gốc = cửa ra, cho lò 30 thùng. Lò khác số thùng ⇒ co theo tỉ lệ. */
const SPAN = 30;
const WALLS = [1.9, 4.9, 14.87, 26.87];
const COOL = [{ x0: 0.92, x1: 1.4 }, { x0: 2.81, x1: 3.31 }, { x0: 4.3, x1: 4.96 }];
type Hood = { hood0: number; peak: number; wall: number; side: 1 | -1; zone: [number, number] };
const T2: Hood = { hood0: 8.1, peak: 13.75, wall: 14.4, side: 1, zone: [4.9, 14.87] };
const T1: Hood = { hood0: 25, peak: 19.35, wall: 18.7, side: -1, zone: [14.87, 26.87] };
const EXHAUST = { in0: 26.98, in1: 28.2, x0: 28.37, x1: 28.95, x2: 29.25 };

const FRAME_MS = 1000 / 30;
/** Thùng trôi rất chậm (1 thùng / 9,5 phút) ⇒ vẽ lại thùng thưa hơn sương */
const CARS_MS = 250;

export type SceneBox = { label: string; gate: boolean; bad: boolean };
export type SceneModel = {
  mode: "run" | "stop" | "empty";
  soThung: number;
  t1: number | null;
  t2: number | null;
  /** Vị trí lò = số thùng đã ra, có phần lẻ */
  pos: () => number;
  /** Số thùng đã ra lò */
  exited: number;
  boxes: Map<number, SceneBox>;
  segments: LotSegment[];
  selected: number | null;
  /** Thùng có mẫu nóng Po / Mo */
  sampled: Set<number>;
};
type Events = { onHover: (h: { box: number; x: number; y: number } | null) => void; onPick: (box: number) => void };

type Rgb = [number, number, number];
/** Màu mủ theo vị trí (0 = cửa ra … 30 = cửa vào): vào lò trắng ngà → nóng cam → qua quạt nguội thành nâu */
const RAMP: [number, Rgb][] = [[0, [112, 66, 32]], [1.2, [112, 66, 32]], [5.2, [214, 112, 32]], [9, [240, 130, 36]], [20, [232, 138, 52]], [26, [214, 176, 118]], [30, [226, 209, 170]]];
export function rubberColor(at: number): string {
  let i = 1;
  while (i < RAMP.length - 1 && at > RAMP[i][0]) i++;
  const [a, from] = RAMP[i - 1];
  const [b, to] = RAMP[i];
  const k = Math.max(0, Math.min(1, (at - a) / (b - a)));
  return `rgb(${from.map((v, n) => Math.round(v + (to[n] - v) * k)).join()})`;
}
/** Chỗ của thùng `box` trong lò, quy về lò 30 thùng */
export const placeOf = (box: number, pos: number, soThung: number) => ((box - 0.5 - pos) * SPAN) / soThung;

const esc = (v: string) => v.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
/** Độ đậm sương theo nhiệt độ cài */
const power = (t: number | null) => (t == null ? 0.8 : Math.max(0.35, Math.min(1.2, (t - 80) / 35)));

/* ── Khung hình tĩnh ─────────────────────────────────────────────────────── */

type Geo = {
  W: number; H: number; N: number; u: number; su: number; x0: number; X: (b: number) => number;
  /** Dòng "Cửa ra", dải tên lô, chữ kiện: khoảng cách dưới đáy lò */
  top: number; bot: number; lotY: number; ch: number; cy: number; peak: number; low: number; shaft: number; fan: Map<Hood, number>;
  stack: { x: number; y: number; from: number };
};

function fanBlades(x: number, y: number, r: number, cls: string) {
  const blade = `M${x} ${y}c${r * 0.1} ${-r * 0.55} ${r * 0.75} ${-r * 0.75} ${r * 0.62} ${-r * 0.28}s${-r * 0.3} ${r * 0.3} ${-r * 0.62} ${r * 0.28}z`;
  return `<g class="fan ${cls}"><circle cx="${x}" cy="${y}" r="${r}" fill="none"/>${[0, 90, 180, 270].map((a) => `<path d="${blade}" transform="rotate(${a} ${x} ${y})" fill="#cbd5e1"/>`).join("")}<circle cx="${x}" cy="${y}" r="${r * 0.16}" fill="#f8fafc"/></g>`;
}

/**
 * Quạt ly tâm kéo bằng dây đai (cung_cap_dl/quat.webp): vỏ tròn, bích bu-lông, giá chữ A; motor nằm thấp trên cùng khung đế; hộp che đai nghiêng.
 * Quạt ở `cx`, motor ở `mx`, `R` = bán kính vỏ, `skid` = chiều cao khung đế, `roof` = nóc lò.
 */
function beltFan(cx: number, mx: number, R: number, skid: number, roof: number, cls: "main" | "cool") {
  const y = roof - skid * 0.55 - R;
  const base = roof - skid;
  const mr = R * 0.34;
  const my = base - mr * 1.12;
  const p = (n: number) => (n * R) / 46;
  const fl = R * 0.62;
  const x0 = Math.min(cx - R * 0.72, mx - mr * 1.25);
  const x1 = Math.max(cx + R * 0.72, mx + mr * 1.25);
  const line = `stroke="#94a3b8" stroke-width="${Math.max(0.8, p(1.4))}"`;
  // Hộp che đai: 2 cung tròn nối bằng tiếp tuyến ngoài
  const ra = R * 0.26;
  const rb = mr * 0.92;
  const th = Math.atan2(my - y, mx - cx);
  const al = Math.acos((ra - rb) / Math.hypot(mx - cx, my - y));
  const pt = (x: number, yy: number, q: number, a: number) => `${x + q * Math.cos(a)} ${yy + q * Math.sin(a)}`;
  const guard = `M${pt(cx, y, ra, th + al)}A${ra} ${ra} 0 1 1 ${pt(cx, y, ra, th - al)}L${pt(mx, my, rb, th - al)}A${rb} ${rb} 0 0 1 ${pt(mx, my, rb, th + al)}z`;
  const bolts = Array.from({ length: 12 }, (_, q) => `<circle cx="${cx + (fl + p(3)) * Math.cos((q * Math.PI) / 6)}" cy="${y + (fl + p(3)) * Math.sin((q * Math.PI) / 6)}" r="${Math.max(0.6, p(1.3))}" fill="#cbd5e1"/>`).join("");
  const glow = cls === "main" ? `<circle cx="${cx}" cy="${y}" r="${fl * 0.62}" fill="none" stroke="#fb923c" stroke-opacity=".3" stroke-width="${fl * 0.5}"/>` : "";
  return `<rect x="${x0}" y="${base}" width="${x1 - x0}" height="${skid}" rx="1" fill="#475569" ${line}/>
    <circle cx="${cx}" cy="${y}" r="${R}" fill="#1b2942" stroke="#94a3b8" stroke-width="${Math.max(1.2, p(2.4))}"/><circle cx="${cx}" cy="${y}" r="${R - p(4)}" fill="none" stroke="#64748b" stroke-width="${p(1)}"/>
    <circle cx="${cx}" cy="${y}" r="${fl}" fill="#0b1220" ${line}/>${glow}${fanBlades(cx, y, fl * 0.92, cls)}
    <circle cx="${cx}" cy="${y}" r="${fl + p(3)}" fill="none" stroke="#3b4d69" stroke-width="${p(6)}"/><circle cx="${cx}" cy="${y}" r="${fl + p(6)}" fill="none" ${line}/>${bolts}
    <path d="M${cx - R * 0.5} ${base}L${cx - R * 0.2} ${y + R * 0.16}H${cx + R * 0.2}L${cx + R * 0.5} ${base}" fill="none" stroke="#7f8ea6" stroke-width="${p(6)}" stroke-linejoin="round"/>
    <path d="M${mx - mr * 1.05} ${base}l${mr * 0.3} ${-mr * 0.5}h${mr * 1.5}l${mr * 0.3} ${mr * 0.5}z" fill="#334155" ${line}/>
    <rect x="${mx - mr * 0.5}" y="${my - mr * 1.34}" width="${mr}" height="${mr * 0.5}" rx="${p(1.5)}" fill="#3f536f" ${line}/>
    <circle cx="${mx}" cy="${my}" r="${mr}" fill="url(#dl-motor)" ${line}/><circle cx="${mx}" cy="${my}" r="${mr * 0.93}" fill="none" stroke="#0f2a4a" stroke-width="${mr * 0.13}" stroke-dasharray="${mr * 0.07} ${mr * 0.11}"/>
    <path d="${guard}" fill="#5b6f8d" fill-opacity=".9" ${line}/><circle cx="${cx}" cy="${y}" r="${ra * 0.42}" fill="#cbd5e1"/><circle cx="${mx}" cy="${my}" r="${rb * 0.3}" fill="#cbd5e1"/>`;
}

function drawFrame(W: number, H: number, N: number): { geo: Geo; html: string } {
  const u = W / (N + 3);
  const x0 = u * 1.35;
  const su = (u * N) / SPAN;
  const X = (b: number) => x0 + b * su;
  const short = H < 420; // điện thoại nằm ngang: dồn lại cho dải tên lô không bị cắt đáy
  const top = H * (short ? 0.45 : 0.48);
  const bh = Math.min(H * (short ? 0.31 : 0.34), 270);
  const bot = top + bh;
  const lotY = bot + (short ? 19 : 30);
  const ch = Math.min(bh * 0.36, u * 1.15);
  const cy = top + bh * 0.37;
  const peak = Math.max(58, top - H * 0.33);
  const low = top - (top - peak) * 0.34;
  const roof = top - 3.5;
  const ringR = 3 * Math.max(9, Math.min(0.65 * su * 0.42, (top - peak) * 0.115)) + 11;
  const skid = Math.max(5, su * 0.1);
  const fan = new Map([T1, T2].map((g) => [g, g.wall - (g.side * (ringR + 7)) / su]));
  const metal = `fill="#263449" stroke="#94a3b8" stroke-width="1.5" stroke-linejoin="round"`;
  const up = (n: number) => top - n * su;

  const hood = (g: Hood) => `<path d="M${X(g.hood0)} ${top}V${low}L${X(g.peak)} ${peak}H${X(g.wall)}V${top}z" fill="url(#dl-hood)" stroke="#64748b" stroke-width="1.5"/>`;
  // Quạt chính nằm trong buồng, motor ngoài vách buồng, dây đai xuyên vách
  const room = (g: Hood, name: string) => `${beltFan(X(fan.get(g)!), X(g.wall) + g.side * 0.62 * su, ringR, skid, roof, "main")}<text class="lbl t" x="${X(fan.get(g)!)}" y="${Math.min(peak - 10, roof - skid * 0.55 - 2 * ringR - 6)}" text-anchor="middle">${name}</text>`;
  const sR = 0.37 * su;
  const sSkid = Math.max(2.5, su * 0.05);
  const cool = (cx: number, mx: number) => beltFan(X(cx), X(mx), sR, sSkid, roof, "cool");
  const cools = `<path d="M${X(0.06)} ${top}V${up(0.88)}Q${X(0.06)} ${up(1.03)} ${X(0.21)} ${up(1.03)}H${X(0.6)}V${up(0.71)}H${X(0.4)}V${top}z" ${metal}/>${cool(1.24, 0.66)}
    <path d="M${X(2.08)} ${top}V${up(0.41)}Q${X(2.08)} ${up(0.51)} ${X(2.18)} ${up(0.51)}H${X(2.75)}V${top}z" ${metal}/>${cool(3.02, 3.6)}${cool(4.55, 5.13)}`;

  const e = EXHAUST;
  const sw = Math.max(12, X(e.x2) - X(e.x1));
  const stack = { x: X(e.x1) + sw / 2, y: peak - 14, from: (X(e.in0) + X(e.in1)) / 2 };
  const bw = X(e.x1) - X(e.x0);
  const hh = 0.9 * su;
  const rr = Math.min(bw * 0.36, hh * 0.36);
  const thai = `<path d="M${X(e.x1)} ${top}V${stack.y}h${sw}V${top}z" ${metal}/><path d="M${X(e.in0)} ${top}V${up(0.2)}L${X(e.in1)} ${up(0.7)}V${top}z" ${metal}/>
    <rect x="${X(e.in1)}" y="${up(0.72)}" width="${X(e.x0) - X(e.in1)}" height="${0.72 * su}" ${metal}/><rect x="${X(e.x0)}" y="${top - hh}" width="${bw}" height="${hh}" rx="2" ${metal}/>
    <circle cx="${X(e.x0) + bw / 2}" cy="${top - hh / 2}" r="${rr + 3}" fill="#0b1220" stroke="#64748b" stroke-width="2"/>${fanBlades(X(e.x0) + bw / 2, top - hh / 2, rr, "ex")}`;

  const doorY = cy - 24;
  const right = x0 + N * u;
  const w = u * 0.88;
  const wr = Math.min(6, u * 0.14);
  const car = `<g class="car"><rect y="-20" width="${u}" height="${ch + 40}" fill="transparent"/><text class="tag" x="${u / 2}" y="-6"${short ? ` style="font-size:${Math.min(12, u * 0.5)}px"` : ""}></text>
    <path class="bin" d="M${(u - w) / 2} 0V${ch - 5}q0 5 5 5h${w - 10}q5 0 5 -5V0"/><rect class="rub" x="${(u - w) / 2 + 2.5}" y="${ch * 0.3}" width="${w - 5}" height="${ch * 0.7 - 3}" rx="2"/><path class="mid" d="M${u / 2} 3V${ch}"/><circle class="smp" cx="${u / 2}" cy="${ch * 0.16}" r="4"/>
    <circle class="wh" cx="${u * 0.27}" cy="${ch + 8}" r="${wr}"/><circle class="wh" cx="${u * 0.73}" cy="${ch + 8}" r="${wr}"/></g>`;

  const html = `<defs>
      <linearGradient id="dl-hood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b3b58"/><stop offset="1" stop-color="#1a2740"/></linearGradient>
      <linearGradient id="dl-motor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6f93c0"/><stop offset=".45" stop-color="#3f6797"/><stop offset="1" stop-color="#23405f"/></linearGradient>
      <linearGradient id="dl-body" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#12304a"/><stop offset=".17" stop-color="#1b2338"/><stop offset=".33" stop-color="#3b2222"/><stop offset=".55" stop-color="#4a2618"/><stop offset=".78" stop-color="#3b2222"/><stop offset="1" stop-color="#1b2338"/></linearGradient>
    </defs>
    ${hood(T2)}${hood(T1)}${cools}${thai}
    <rect x="${x0}" y="${top}" width="${N * u}" height="${bh}" fill="#141d30"/><rect class="heat" x="${x0}" y="${top}" width="${N * u}" height="${bh}" fill="url(#dl-body)"/>
    <path d="M${x0} ${doorY}V${top}H${right}V${doorY}M${x0} ${cy + ch + 21}V${bot}H${right}V${cy + ch + 21}" fill="none" stroke="#a8b5c8" stroke-width="7" stroke-linejoin="round"/>
    <path d="${WALLS.map((b) => `M${X(b)} ${top}V${doorY}`).join("")}" stroke="#a8b5c8" stroke-width="7"/>
    ${room(T2, "T2")}${room(T1, "T1")}
    <path d="M0 ${cy + ch + 18}H${W}" stroke="#64748b" stroke-width="4"/>
    <g class="cars">${car.repeat(N + 4)}</g>
    <text class="lbl d" x="${X(2.6)}" y="${up(1.03) - 12}" text-anchor="middle">Quạt nguội + hồi lưu</text>
    <text class="lbl d" x="${X(e.in1) - 4}" y="${up(1.03) - 12}" text-anchor="end">Quạt thải</text>
    <text class="lbl" x="${x0 + 2}" y="${bot + (short ? 14 : 20)}">◄ Cửa ra</text><text class="lbl" x="${right - 2}" y="${bot + (short ? 14 : 20)}" text-anchor="end">Cửa vào ◄</text>
    <g class="lots"></g>`;
  return { html, geo: { W, H, N, u, su, x0, X, top, bot, lotY, ch, cy, peak, low, shaft: roof - skid * 0.55 - ringR, fan, stack } };
}

/** Dải tên lô dưới lò: in 1 lần cho cả đoạn thùng cùng lô */
function lotsHtml(g: Geo, segments: LotSegment[], pos: number): string {
  const right = g.x0 + g.N * g.u;
  const px = (b: number) => g.x0 + (b - pos) * g.u;
  const y = g.lotY;
  const colors = new Map<string, string>();
  return segments.map((s) => {
    if (s.kind === "kien" && !colors.has(s.key)) colors.set(s.key, colors.size % 2 ? "#334863" : "#24507a");
    const a = Math.max(px(s.from), g.x0 - g.u);
    const z = Math.min(px(s.to), right);
    if (z - a < 4) return "";
    const solid = s.kind === "kien";
    const box = solid ? `fill="${s.red ? "#b91c1c" : colors.get(s.key)}"` : `fill="none" stroke="${s.kind === "held" ? "#fbbf24" : "#475569"}" stroke-dasharray="5 4"`;
    const name = solid ? `${s.lo}${s.red ? " · chờ KT" : ""}` : s.kind === "held" ? `${s.lo} · chờ quét lại` : s.kind === "drop" ? "bỏ trống" : "chưa quét kiện";
    const short = solid || s.kind === "held" ? s.lo : "";
    const text = z - a > name.length * 7.4 + 12 ? name : z - a > short.length * 7.4 + 8 ? short : "";
    const color = solid ? "" : ` style="fill:${s.kind === "held" ? "#fbbf24" : "#94a3b8"}"`;
    const kiens = s.kiens.map((k) => {
      const ka = Math.max(px(k.from), a);
      const kz = Math.min(px(k.to), z);
      return kz - ka > 14 ? `<text class="k" x="${(ka + kz) / 2}" y="${y + (g.H < 420 ? 32 : 36)}">${esc(k.kien)}</text>` : "";
    }).join("");
    return `<g class="lot"><rect x="${a + 1}" y="${y}" width="${z - a - 2}" height="21" rx="4" ${box}/>${text ? `<text x="${(a + z) / 2}" y="${y + 15}"${color}>${esc(text)}</text>` : ""}${kiens}</g>`;
  }).join("");
}

/* ── Sương nóng, khói thải, gió nguội ────────────────────────────────────── */

const SPRITES = { hot: "251,146,60", glow: "253,196,130", white: "255,240,220", smoke: "176,186,200", cool: "125,211,252" };
type Sprite = keyof typeof SPRITES;
function sprite(rgb: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const x = c.getContext("2d")!;
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, `rgba(${rgb},1)`);
  g.addColorStop(0.45, `rgba(${rgb},.42)`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  return c;
}

/** `peak` … `x1`: khí nóng chảy dọc chụp dốc tới `x1` rồi đi xuống lớp trên / dưới thùng */
const newDuct = (g: Hood) => ({ g, at: 0, x1: g.peak + (g.hood0 - g.peak) * 0.9 * Math.sqrt(Math.random()), v: rnd(0.5, 1), r: rnd(0.55, 1.05), j: rnd(0, 1), under: Math.random() < 0.5 });
const newSmoke = () => ({ at: 0, b: rnd(WALLS[3] + 0.2, 29.9), y: rnd(0.05, 0.95), v: rnd(0.7, 1.2), r: rnd(0.35, 0.6), w: rnd(-1, 1) });
const newWind = () => {
  const c = COOL[Math.floor(rnd(0, 3))];
  return { at: 0, b: rnd(c.x0 - 0.15, c.x1 + 0.15), v: rnd(0.8, 1.4), w: rnd(-0.35, 0.35) };
};
const started = <T extends { at: number }>(p: T): T => ({ ...p, at: Math.random() });

function createAir(ctx: CanvasRenderingContext2D) {
  const img = Object.fromEntries(Object.entries(SPRITES).map(([k, rgb]) => [k, sprite(rgb)])) as Record<Sprite, HTMLCanvasElement>;
  const haze = Array.from({ length: 132 }, (_, i) => ({
    g: i < 60 ? T2 : T1, home: 5.6 + ((i + Math.random()) * 20.6) / 132, top: i % 2 === 0, sway: rnd(0.5, 1.6), v: rnd(0.12, 0.3), r: rnd(1, 2), ph: rnd(0, 7),
    k: (i % 5 === 0 ? "white" : i % 3 ? "hot" : "glow") as Sprite,
  }));
  const duct = Array.from({ length: 120 }, (_, i) => started(newDuct(i % 2 ? T1 : T2)));
  const smoke = Array.from({ length: 46 }, () => started(newSmoke()));
  const wind = Array.from({ length: 64 }, () => started(newWind()));
  let level = 0;

  const puff = (k: Sprite, x: number, y: number, rx: number, ry: number, a: number) => {
    if (a < 0.008) return;
    ctx.globalAlpha = Math.min(1, a);
    ctx.drawImage(img[k], x - rx, y - ry, rx * 2, ry * 2);
  };

  return (G: Geo, m: SceneModel, dt: number, settle: boolean) => {
    ctx.clearRect(0, 0, G.W, G.H);
    const goal = m.mode === "run" ? 1 : m.mode === "stop" ? 0.3 : 0;
    level = settle ? goal : level + (goal - level) * Math.min(1, dt * 1.2);
    const { X, su, top, bot, cy, ch } = G;
    const flow = m.mode === "run" ? 1 : 0.25;
    const heat = (g: Hood) => power(g === T1 ? m.t1 : m.t2);
    ctx.globalCompositeOperation = "lighter";
    if (level > 0.01) {
      for (const h of haze) {
        h.ph += dt * 1.3 * Math.max(0.4, flow); // đưa qua lại quanh chỗ của mình ⇒ sương phủ đều, không vón
        const [a, z] = h.g.zone;
        const b = Math.max(a + 0.7, Math.min(z - 0.7, h.home + Math.sin(h.ph * h.v) * h.sway)); // không vượt vách
        const y = (h.top ? (top + cy) / 2 - 8 : (cy + ch + bot) / 2 + 4) + Math.sin(h.ph) * 5;
        const ry = (h.top ? (cy - top) * 0.55 : (bot - cy - ch) * 0.62) * (0.85 + 0.2 * Math.sin(h.ph * 0.7));
        const w = (z - a) / 4;
        const dense = heat(h.g) * (0.42 + 0.62 * Math.exp(-((b - (a + z) / 2) ** 2) / (2 * w * w)));
        puff(h.k, X(b), y, h.r * su * 1.25, ry, dense * level * (h.k === "white" ? 0.07 : 0.15));
      }
      duct.forEach((d, i) => {
        d.at += dt * 0.42 * d.v * flow;
        if (d.at >= 1) d = duct[i] = newDuct(d.g);
        const { g } = d;
        const from = G.fan.get(g)!;
        const t = Math.min(1, d.at / 0.6);
        const b = from + (d.x1 - from) * t;
        const roof = G.peak + (G.low - G.peak) * Math.max(0, (b - g.peak) / (g.hood0 - g.peak));
        const y0 = G.shaft + (roof + (top - roof) * (0.2 + 0.6 * d.j) - G.shaft) * Math.min(1, t * 2);
        const down = Math.max(0, (d.at - 0.6) / 0.4);
        const y = y0 + ((d.under ? bot - 22 : top + 20) - y0) * down;
        const behind = d.under && y > cy && y < cy + ch ? 0.35 : 1; // bị thùng che
        puff("hot", X(b), y, d.r * su, d.r * su * (down ? 1 : 0.5), Math.sin(Math.PI * Math.min(1, d.at * 1.04)) * level * 0.2 * heat(g) * behind);
      });
    }
    if (m.mode !== "empty") {
      wind.forEach((w, i) => {
        w.at += dt * 0.85 * w.v;
        if (w.at >= 1) w = wind[i] = newWind();
        puff("cool", X(w.b) + w.w * su * w.at, top + 4 + (bot - top - 12) * w.at, su * 0.12 + 2, 20, Math.sin(Math.PI * w.at) * 0.55);
      });
      ctx.globalCompositeOperation = "source-over";
      smoke.forEach((p, i) => { // bị hút về quạt thải → ống khói → ra ngoài
        p.at += dt * 0.2 * p.v;
        if (p.at >= 1) p = smoke[i] = newSmoke();
        const { x: sx, y: sy, from } = G.stack;
        const inY = top - su * 0.4;
        let x: number, y: number, a: number, r = p.r * su * 0.6;
        if (p.at < 0.4) {
          const t = p.at / 0.4;
          const y0 = top + (cy - top) * p.y;
          x = X(p.b) + (from - X(p.b)) * t * t;
          y = y0 + (inY - y0) * t * t;
          a = 0.3 * Math.min(1, t * 3);
        } else if (p.at < 0.55) {
          const t = (p.at - 0.4) / 0.15;
          x = from + (sx - from) * Math.min(1, t / 0.4);
          y = inY + (sy - inY) * Math.max(0, (t - 0.4) / 0.6);
          a = 0.34;
          r *= 0.5;
        } else {
          const t = (p.at - 0.55) / 0.45;
          x = sx + t * t * su * 1.5 + p.w * su * 0.5 * t;
          y = sy - t * (sy + 26);
          a = 0.5 * (1 - t);
          r = su * (0.22 + t * 0.85);
        }
        puff("smoke", x, y, r, r, a * (0.45 + 0.55 * level));
      });
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  };
}

/* ── Vòng vẽ ─────────────────────────────────────────────────────────────── */

export type Scene = { set: (m: SceneModel) => void; dispose: () => void };

/** Vẽ vào `stage` (đã có sẵn thẻ svg + canvas). Tối đa 30 hình/giây, ngừng khi ẩn tab; máy cài "giảm chuyển động" ⇒ hình tĩnh. */
export function createScene(stage: HTMLElement, svg: SVGSVGElement, canvas: HTMLCanvasElement, first: SceneModel, on: Events): Scene {
  const ctx = canvas.getContext("2d")!;
  const calm = window.matchMedia("(prefers-reduced-motion:reduce)");
  const air = createAir(ctx);
  let model = first;
  let geo: Geo | null = null;
  let cars: { el: SVGGElement; tag: Element; rub: Element }[] = [];
  let lots: Element | null = null;
  let last = performance.now();
  let carsAt = 0;
  let raf = 0;

  const drawCars = () => {
    if (!geo) return;
    const { boxes, exited, selected, soThung } = model;
    const pos = model.pos();
    const from = Math.floor(pos) - 1;
    cars.forEach((c, i) => {
      const box = from + i;
      const b = boxes.get(box);
      const place = placeOf(box, pos, soThung);
      c.el.setAttribute("transform", `translate(${(geo!.x0 + (box - 1 - pos) * geo!.u).toFixed(2)} ${geo!.cy})`);
      c.el.style.display = model.mode === "empty" ? "none" : "";
      c.el.dataset.box = String(box);
      c.tag.textContent = b?.label.replace("#", "") ?? "";
      c.el.setAttribute("class", ["car", box < 1 && "void", box === exited + 1 && "next", box <= exited && "out", b?.gate && "gate", b?.bad && "bad", model.sampled.has(box) && "sampled", box === selected && "sel"].filter(Boolean).join(" "));
      c.rub.setAttribute("fill", rubberColor(place));
    });
    lots!.innerHTML = model.mode === "empty" ? "" : lotsHtml(geo, model.segments, pos);
  };

  const build = () => {
    const W = stage.clientWidth;
    const H = stage.clientHeight;
    if (!W || !H) { geo = null; return; }
    const f = drawFrame(W, H, model.soThung);
    geo = f.geo;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.innerHTML = f.html;
    lots = svg.querySelector(".lots");
    cars = [...svg.querySelectorAll<SVGGElement>(".car")].map((el) => ({ el, tag: el.querySelector(".tag")!, rub: el.querySelector(".rub")! }));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawCars();
    if (calm.matches) air(geo, model, 0, true);
  };

  const frame = (t: number) => {
    raf = requestAnimationFrame(frame);
    if (!geo || t - last < FRAME_MS - 2) return;
    const dt = Math.min(0.1, (t - last) / 1000);
    last = t;
    if (t - carsAt > (calm.matches ? 1000 : CARS_MS)) {
      carsAt = t;
      drawCars();
    }
    if (!calm.matches) air(geo, model, dt, false);
  };

  const boxAt = (e: Event) => {
    const box = Number((e.target as Element).closest?.<SVGGElement>(".car")?.dataset.box ?? 0);
    return box > 0 ? box : null;
  };
  const move = (e: PointerEvent) => {
    if (e.pointerType === "touch") return; // chạm là mở bảng chi tiết, không cần chú thích
    const box = boxAt(e);
    if (!box || !geo) return on.onHover(null);
    on.onHover({ box, x: geo.x0 + (box - 0.5 - model.pos()) * geo.u, y: geo.cy - 26 });
  };
  const leave = () => on.onHover(null);
  const click = (e: MouseEvent) => {
    const box = boxAt(e);
    if (box) on.onPick(box);
  };
  svg.addEventListener("pointermove", move);
  svg.addEventListener("pointerleave", leave);
  svg.addEventListener("click", click);
  const size = new ResizeObserver(build);
  size.observe(stage);
  raf = requestAnimationFrame(frame);

  return {
    set: (m) => {
      const resized = m.soThung !== model.soThung;
      const switched = m.mode !== model.mode;
      model = m;
      if (resized) return build();
      drawCars();
      if (switched && geo && calm.matches) air(geo, model, 0, true);
    },
    dispose: () => {
      cancelAnimationFrame(raf);
      size.disconnect();
      svg.removeEventListener("pointermove", move);
      svg.removeEventListener("pointerleave", leave);
      svg.removeEventListener("click", click);
    },
  };
}
