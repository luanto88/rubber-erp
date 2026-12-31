/**
 * Màn bay từ không gian xuống lô cao su: quả đất vẽ bằng WebGL2 (ảnh vệ tinh thật), ranh giới + tán cây vẽ bằng canvas 2D ở lớp trên.
 * Phép chiếu trực giao quanh tâm nhìn, tính theo góc lệch so với tâm nên phóng từ 16.000 km xuống vài chục mét không bị rung.
 * Ảnh: NASA Blue Marble, Copernicus Sentinel-2 (07/12/2025). Ranh giới: geoBoundaries (CC BY 4.0). Lô: public/geojson.
 */
const D = Math.PI / 180
const BASE = "/twin/earth/"
/** Lô E1, Đội 1 (xã Boeng Lvea) */
const TARGET = { lon: 105.47775, lat: 12.61919 }
export const TARGET_LOT = { name: "E1", team: "1" }

type Shapes = { country: number[][]; province: number[][]; district: number[][]; commune: number[][]; lots: [string, string | number, ...number[][]][] }

/** Ảnh chi tiết dần: khung [tây, nam, đông, bắc]; hiện khi nửa chiều cao khung nhìn (bán kính trái đất = 1) nhỏ dần từ `from` xuống `to` */
const TILES = [
  { src: "region.webp", box: [99, 7, 110, 18], from: 0.3, to: 0.12 },
  { src: "province.webp", box: [105.02, 12.1, 105.98, 13.06], from: 0.03, to: 0.011 },
  { src: "farm.webp", box: [105.4, 12.47, 105.64, 12.71], from: 0.005, to: 0.0024 },
  { src: "team.webp", box: [105.458, 12.599, 105.498, 12.639], from: 0.0008, to: 0.0005 },
] as const

/** [giây, nửa chiều cao khung nhìn, lệch ngang, lệch dọc (theo nửa khung)] */
const KEYS: [number, number, number, number][] = [
  [-3, 2.75, 0, 0],
  [0, 2.6, 0, 0],
  [3, 1.75, 0, 0],
  [6, 0.55, 0, 0],
  [8.2, 0.072, -0.14, 0],
  [10.2, 0.0155, -0.1, 0],
  [12.2, 0.0046, -0.02, 0],
  [14.2, 0.00125, 0.3, -0.25],
  [16, 0.000135, 0, 0],
  [17.6, 0.000026, 0, 0],
  [19.2, 0.0000065, 0, 0],
]
export const EARTH_SECONDS = 19
const SPIN_END = 6.6
const SPIN_FROM = -75

const clamp = (v: number) => Math.max(0, Math.min(1, v))
const smooth = (a: number, b: number, v: number) => {
  const k = clamp((v - a) / (b - a))
  return k * k * (3 - 2 * k)
}

// Nội suy bậc 3 đơn điệu (Fritsch–Carlson): bay liền mạch, không giật ở mốc
function spline(col: (k: (typeof KEYS)[number]) => number) {
  const xs = KEYS.map((k) => k[0])
  const ys = KEYS.map(col)
  const n = xs.length
  const d = xs.slice(1).map((x, i) => (ys[i + 1] - ys[i]) / (x - xs[i]))
  const m = xs.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])))
  return (t: number) => {
    const x = Math.max(xs[0], Math.min(xs[n - 1], t))
    let i = 0
    while (i < n - 2 && x > xs[i + 1]) i++
    const w = xs[i + 1] - xs[i]
    const u = (x - xs[i]) / w
    const u2 = u * u
    const u3 = u2 * u
    return (2 * u3 - 3 * u2 + 1) * ys[i] + (u3 - 2 * u2 + u) * w * m[i] + (3 * u2 - 2 * u3) * ys[i + 1] + (u3 - u2) * w * m[i + 1]
  }
}
const lnH = spline((k) => Math.log(k[1]))
const offX = spline((k) => k[2])
const offY = spline((k) => k[3])

function camera(t: number) {
  const h = Math.exp(lnH(t))
  const s = smooth(-4, SPIN_END, t)
  const lat = (4 + (TARGET.lat - 4) * s) * D + offY(t) * h
  const lon = (SPIN_FROM + (TARGET.lon - SPIN_FROM) * s) * D + (offX(t) * h) / Math.cos(lat)
  return { h, lat, lon }
}

const VERT = `#version 300 es
in vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`
const FRAG = `#version 300 es
precision highp float;precision highp sampler2D;
uniform vec2 R;uniform float H,F,T;uniform vec2 C;uniform sampler2D W,S0,S1,S2,S3;uniform vec4 B[4];uniform float A[4];out vec4 o;
float hs(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float ns(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(mix(hs(i),hs(i+vec3(1,0,0)),f.x),mix(hs(i+vec3(0,1,0)),hs(i+vec3(1,1,0)),f.x),f.y),mix(mix(hs(i+vec3(0,0,1)),hs(i+vec3(1,0,1)),f.x),mix(hs(i+vec3(0,1,1)),hs(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fb(vec3 p){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*ns(p);p=p*2.07+3.1;a*=.52;}return s;}
vec3 lay(vec3 c,sampler2D s,vec4 b,float a,vec2 d){vec2 u=(d-b.xy)/b.zw;vec2 e=min(u,1.-u);float m=smoothstep(0.,.12,min(e.x,e.y))*a;return m>0.?mix(c,texture(s,vec2(u.x,1.-u.y)).rgb,m):c;}
void main(){vec2 q=(gl_FragCoord.xy-.5*R)/(.5*R.y);vec2 p=q*H;float r=length(p);vec3 L=normalize(vec3(-.55,.5,.75));
 vec2 g=floor(gl_FragCoord.xy/3.);float k=hs(vec3(g,1.));vec3 sky=vec3(.008,.016,.045)+vec3(.02,.04,.09)*(1.-length(q)*.45);
 sky+=step(.9965,k)*vec3(.75,.85,1.)*(.35+.65*hs(vec3(g,7.)))*(.75+.25*sin(T*2.+k*900.));
 float lit=.55+.45*dot(normalize(p+1e-6),normalize(L.xy));sky+=vec3(.22,.5,1.)*exp(-max(r-1.,0.)/.045)*.75*lit+vec3(.1,.28,.7)*exp(-max(r-1.,0.)/.16)*.35*lit;
 if(r>=1.){o=vec4(sky,1.);return;}
 float z=sqrt(1.-r*r),sc=sin(C.y),cc=cos(C.y),Z=cc*z-p.y*sc,Y=p.y*cc+z*sc,X=sqrt(p.x*p.x+Z*Z);
 vec2 d=vec2(atan(p.x,Z),atan(Y*cc-X*sc,X*cc+Y*sc));vec2 w=vec2((C.x+d.x)/6.2831853+.5,.5-(C.y+d.y)/3.14159265);
 vec3 c=textureGrad(W,vec2(fract(w.x),w.y),dFdx(w),dFdy(w)).rgb;
 c=lay(c,S0,B[0],A[0],d);c=lay(c,S1,B[1],A[1],d);c=lay(c,S2,B[2],A[2],d);c=lay(c,S3,B[3],A[3],d);
 if(F>0.){float la=C.y+d.y,lo=C.x+d.x;vec3 n=vec3(cos(la)*cos(lo),cos(la)*sin(lo),sin(la));float f=fb(n*vec3(3.2,3.2,5.)+fb(n*4.+T*.01)*1.6);float cl=smoothstep(.5,.74,f)*F;
  c=mix(c,vec3(.97,.98,1.),cl*.85);vec3 N=vec3(p,z);float df=clamp(dot(N,L),0.,1.);c*=mix(1.,.28+1.05*df,F);c+=vec3(.16,.4,.85)*pow(1.-z,2.6)*F*(.35+.75*df);
  c=mix(c,sky,smoothstep(1.-2.*H/R.y,1.,r)*F);}
 o=vec4(c,1.);}`

let assets: Promise<{ world: ImageBitmap; tiles: ImageBitmap[]; shapes: Shapes }> | null = null
export function loadEarth() {
  assets ??= (async () => {
    const get = async (f: string) => {
      const r = await fetch(BASE + f)
      if (!r.ok) throw new Error(f)
      return r
    }
    const bmp = async (f: string) => createImageBitmap(await (await get(f)).blob())
    const [world, shapes, ...tiles] = await Promise.all([bmp("world.webp"), get("shapes.json").then((r) => r.json() as Promise<Shapes>), ...TILES.map((t) => bmp(t.src))])
    return { world, tiles, shapes }
  })().catch((e) => {
    assets = null
    throw e
  })
  return assets
}

/** 1 ô tán cây nhìn từ trên: 10 hàng × 12 cây, khoảng cách 6,5 × 4 m */
const TREE_PX = 14
const TILE_M = [65, 48]
function canopyTile() {
  const c = document.createElement("canvas")
  c.width = TILE_M[0] * TREE_PX
  c.height = TILE_M[1] * TREE_PX
  const x = c.getContext("2d")!
  const rnd = (n: number) => {
    const v = Math.sin(n * 127.1 + 311.7) * 43758.5453
    return v - Math.floor(v)
  }
  x.fillStyle = "#3b4a22"
  x.fillRect(0, 0, c.width, c.height)
  x.fillStyle = "#7a5a34"
  for (let i = 0; i < 10; i++) x.fillRect((i * 6.5 + 6.5 - 0.7) * TREE_PX, 0, 1.4 * TREE_PX, c.height)
  const trees = Array.from({ length: 120 }, (_, i) => ({ cx: ((i % 10) + 0.5) * 6.5 + (rnd(i) - 0.5) * 0.7, cy: (Math.floor(i / 10) + 0.5) * 4 + (rnd(i + 200) - 0.5) * 0.7, r: 2.7 + rnd(i + 400) * 0.6, i }))
  const each = (fn: (cx: number, cy: number, r: number, i: number) => void) => {
    // Vẽ lặp qua mép để ghép ô không lộ đường nối
    for (const t of trees) for (const dx of [-65, 0, 65]) for (const dy of [-48, 0, 48]) if (t.cx + dx > -5 && t.cx + dx < 70 && t.cy + dy > -5 && t.cy + dy < 53) fn((t.cx + dx) * TREE_PX, (t.cy + dy) * TREE_PX, t.r * TREE_PX, t.i)
  }
  x.fillStyle = "rgba(10,24,8,.45)"
  each((cx, cy, r) => {
    x.beginPath()
    x.arc(cx + r * 0.35, cy + r * 0.4, r, 0, 7)
    x.fill()
  })
  each((cx, cy, r, i) => {
    const g = 0.85 + rnd(i + 900) * 0.3
    const tone = (a: number, b: number, d: number) => `rgb(${Math.round(a * g)},${Math.round(b * g)},${Math.round(d * g)})`
    const puff = (n: number, spread: number, size: number, dx: number, col: string) => {
      x.fillStyle = col
      for (let k = 0; k < n; k++) {
        const a = rnd(i * 31 + k * 7 + n) * 6.283
        const q = Math.sqrt(rnd(i * 17 + k * 13 + n)) * spread * r
        x.beginPath()
        x.arc(cx + Math.cos(a) * q - dx * r, cy + Math.sin(a) * q - dx * r, r * size * (0.7 + rnd(i + k * 3) * 0.6), 0, 7)
        x.fill()
      }
    }
    puff(16, 0.72, 0.3, 0, tone(30, 92, 42))
    puff(18, 0.68, 0.22, 0.05, tone(47, 125, 56))
    puff(16, 0.6, 0.14, 0.14, tone(86, 165, 78))
    puff(9, 0.5, 0.08, 0.22, tone(150, 208, 116))
  })
  return c
}

export type EarthPlayer = { draw: (t: number) => void; dispose: () => void }

export async function createEarth(host: HTMLElement): Promise<EarthPlayer> {
  const { world, tiles, shapes } = await loadEarth()
  // Khung vẽ tạo mới mỗi lần: khung đã trả bộ nhớ đồ hoạ thì không dùng lại được
  const [glCanvas, overlay] = [0, 1].map(() => {
    const c = document.createElement("canvas")
    c.style.cssText = "position:absolute;inset:0;width:100%;height:100%"
    return c
  })
  const gl = glCanvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: true })
  const ctx = overlay.getContext("2d")
  if (!gl || !ctx) throw new Error("webgl2")
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader")
    return s
  }
  const prog = gl.createProgram()!
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT))
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG))
  gl.linkProgram(prog)
  gl.useProgram(prog)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, "a")
  gl.enableVertexAttribArray(loc)
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  const u = (n: string) => gl.getUniformLocation(prog, n)
  const aniso = gl.getExtension("EXT_texture_filter_anisotropic")
  ;[world, ...tiles].forEach((img, i) => {
    gl.activeTexture(gl.TEXTURE0 + i)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, i ? gl.CLAMP_TO_EDGE : gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4)
    gl.uniform1i(u(i ? `S${i - 1}` : "W"), i)
  })
  const U = { R: u("R"), H: u("H"), F: u("F"), T: u("T"), C: u("C"), B: u("B"), A: u("A") }
  host.append(glCanvas, overlay)
  const tree = ctx.createPattern(canopyTile(), "repeat")!

  const draw = (t: number) => {
    const box = glCanvas.getBoundingClientRect()
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5, 1920 / Math.max(1, box.width))
    const w = Math.max(2, Math.round(box.width * dpr))
    const h = Math.max(2, Math.round(box.height * dpr))
    for (const c of [glCanvas, overlay]) {
      if (c.width !== w || c.height !== h) {
        c.width = w
        c.height = h
      }
    }
    const cam = camera(t)
    const H = cam.h
    gl.viewport(0, 0, w, h)
    gl.uniform2f(U.R, w, h)
    gl.uniform1f(U.H, H)
    gl.uniform1f(U.F, smooth(0.1, 0.5, H))
    gl.uniform1f(U.T, t)
    gl.uniform2f(U.C, cam.lon, cam.lat)
    const lnFade = (from: number, to: number) => smooth(Math.log(1 / from), Math.log(1 / to), Math.log(1 / H))
    gl.uniform4fv(U.B, TILES.flatMap(({ box: b }) => [b[0] * D - cam.lon, b[1] * D - cam.lat, (b[2] - b[0]) * D, (b[3] - b[1]) * D]))
    gl.uniform1fv(U.A, TILES.map((s) => lnFade(s.from, s.to)))
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, w, h)
    const k = h / 2 / H
    const sinC = Math.sin(cam.lat)
    const cosC = Math.cos(cam.lat)
    const trace = (ring: number[]) => {
      for (let i = 0; i < ring.length; i += 2) {
        const la = ring[i + 1] * D
        const dl = ring[i] * D - cam.lon
        const x = w / 2 + Math.cos(la) * Math.sin(dl) * k
        // sin(la − lat) + phần cong: viết theo hiệu góc để không mất số lẻ khi phóng sâu
        const y = h / 2 - (Math.sin(la - cam.lat) + sinC * Math.cos(la) * 2 * Math.sin(dl / 2) ** 2) * k
        if (i) ctx.lineTo(x, y)
        else ctx.moveTo(x, y)
      }
      ctx.closePath()
    }
    const area = (rings: number[][], a: number, stroke: string, width: number, fill?: string) => {
      if (a <= 0.004) return
      ctx.globalAlpha = a
      ctx.beginPath()
      rings.forEach(trace)
      if (fill) {
        ctx.fillStyle = fill
        ctx.fill()
      }
      ctx.lineJoin = "round"
      ctx.lineWidth = width * (h / 700)
      ctx.strokeStyle = stroke
      ctx.stroke()
    }
    const band = (a: number, b: number, c: number, d: number) => lnFade(a, b) * (1 - lnFade(c, d))
    area(shapes.country, band(0.35, 0.13, 0.03, 0.017), "#ffe08a", 3, "rgba(255,214,102,.14)")
    area(shapes.province, band(0.06, 0.03, 0.01, 0.006), "#ffffff", 2.6, "rgba(255,255,255,.12)")
    area(shapes.district, band(0.022, 0.014, 0.006, 0.004), "#8fe3c0", 2.4, "rgba(143,227,192,.14)")
    area(shapes.commune, band(0.009, 0.0058, 0.0024, 0.0014), "#ffd24a", 3, "rgba(255,210,74,.14)")
    const lotA = band(0.0028, 0.0014, 0.00006, 0.00003)
    const near = lnFade(0.00033, 0.00012)
    if (H < 0.003) {
      const reach = (H * 3.2) / D
      const seen = shapes.lots.filter(([, , ...rings]) => rings.some((r) => Math.abs(r[0] - cam.lon / D) < reach + 0.012 && Math.abs(r[1] - cam.lat / D) < reach + 0.012))
      if (near > 0) {
        ctx.save()
        ctx.globalAlpha = near
        ctx.beginPath()
        seen.forEach(([, , ...rings]) => rings.forEach(trace))
        ctx.clip()
        const s = (k / 6371000) * (1 / TREE_PX)
        const m = 1 / 6371000
        const ox = w / 2 + (TARGET.lon * D - cam.lon) * cosC * k - 3.2 * m * k
        const oy = h / 2 - (TARGET.lat * D - cam.lat) * k - 2 * m * k
        tree.setTransform(new DOMMatrix([s, 0, 0, s, ox, oy]))
        ctx.fillStyle = tree
        ctx.imageSmoothingQuality = "high"
        ctx.fillRect(0, 0, w, h)
        ctx.restore()
      }
      area(seen.flatMap(([, , ...rings]) => rings), lotA * 0.8, "#eafff2", 1.2)
      const own = seen.filter(([n]) => n === TARGET_LOT.name).flatMap(([, , ...rings]) => rings)
      area(own, band(0.0011, 0.0006, 0.00007, 0.00004), "#ffd24a", 4, `rgba(255,210,74,${0.28 * (1 - near)})`)
    }
    ctx.globalAlpha = 1
  }
  return {
    draw,
    dispose: () => {
      glCanvas.remove()
      overlay.remove()
      gl.getExtension("WEBGL_lose_context")?.loseContext()
    },
  }
}
