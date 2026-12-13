// Avatar Trợ lý AI (2026-12-12): người đeo tai nghe trong vòng tròn, cùng phong cách icon người ở màn điểm danh
// (gender-icon.tsx: viewBox 48, nét #334155 mảnh, da #fef3c7). Giới tính NGƯỢC với người dùng (người dùng chốt):
// người dùng nam ⇒ trợ lý nữ (tóc dài, áo hồng), người dùng nữ ⇒ trợ lý nam (áo xanh), chưa khai ⇒ trợ lý nữ.

export type AiAvatarKind = "nam" | "nu"

/** Giới tính trợ lý theo giới tính người dùng (maintenance_staff.gioi_tinh). */
export function assistantKindForUser(userGender: "nam" | "nu" | "khac"): AiAvatarKind {
  return userGender === "nu" ? "nam" : "nu"
}

const PALETTE = {
  nu: { bg1: "#fdf2f8", bg2: "#fbcfe8", ring: "#db2777", shirt: "#f472b6", hair: "#4a2c2a" },
  nam: { bg1: "#eff6ff", bg2: "#bfdbfe", ring: "#2563eb", shirt: "#60a5fa", hair: "#1f2937" },
} as const

export function AiAssistantAvatar({ kind, size = 56, busy = false }: { kind: AiAvatarKind; size?: number; busy?: boolean }) {
  const c = PALETTE[kind]
  const gid = `ai-av-${kind}`
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      aria-hidden
      fill="none"
      stroke="#334155"
      strokeWidth={1.1}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={c.bg1} />
          <stop offset="1" stopColor={c.bg2} />
        </linearGradient>
        <clipPath id={`${gid}-clip`}>
          <circle cx="24" cy="24" r="22.4" />
        </clipPath>
      </defs>
      <circle cx="24" cy="24" r="22.5" fill={`url(#${gid})`} stroke={c.ring} strokeWidth={1.6} />
      <g clipPath={`url(#${gid}-clip)`}>
        {/* Tóc phía sau (nữ: dài qua vai) */}
        {kind === "nu" ? (
          <path d="M14.6 21c-.6 6.8.4 11.6 3.4 14.6h12c3-3 4-7.8 3.4-14.6-.8-5.4-4.4-8.6-9.4-8.6s-8.6 3.2-9.4 8.6z" fill={c.hair} stroke="none" />
        ) : null}
        {/* Áo */}
        <path d="M10.5 46c.6-7.4 6.2-12.2 13.5-12.2S36.9 38.6 37.5 46" fill={c.shirt} />
        <path d="M20.4 34.4l3.6 4.4 3.6-4.4" stroke="#ffffff" strokeWidth={1.2} />
        {/* Cổ + mặt */}
        <path d="M21.6 30.4v3.4h4.8v-3.4" fill="#fde7c4" />
        <circle cx="24" cy="22.6" r="7.4" fill="#fef3c7" />
        {/* Tóc phía trước */}
        {kind === "nu" ? (
          <path d="M16.6 21.6c.4-5 3.4-7.8 7.4-7.8s7 2.8 7.4 7.8c-2.6-.4-5.4-1.8-7-3.8-1.6 2-4.6 3.4-7.8 3.8z" fill={c.hair} stroke="none" />
        ) : (
          <path d="M16.8 20.6c.2-4.6 3.2-7.2 7.2-7.2s7 2.6 7.2 7.2c-1.4-1.4-3.6-2.4-7.2-2.4s-5.8 1-7.2 2.4z" fill={c.hair} stroke="none" />
        )}
        {/* Mắt + miệng cười */}
        <circle cx="21.2" cy="23" r="0.75" fill="#334155" stroke="none" />
        <circle cx="26.8" cy="23" r="0.75" fill="#334155" stroke="none" />
        <path d="M21.8 26.2c1.3 1.1 3.1 1.1 4.4 0" strokeWidth={1} />
        {/* Tai nghe + mic */}
        <path d="M15.6 22.8c0-5 3.8-8.8 8.4-8.8s8.4 3.8 8.4 8.8" stroke="#0f172a" strokeWidth={1.5} />
        <rect x="14" y="21.2" width="3.2" height="5.2" rx="1.4" fill="#0f172a" stroke="none" />
        <rect x="30.8" y="21.2" width="3.2" height="5.2" rx="1.4" fill="#0f172a" stroke="none" />
        <path d="M31.8 26.2c0 2.6-2 3.8-4.6 3.8" stroke="#0f172a" strokeWidth={1.1} />
        <circle cx="26.8" cy="30" r="0.9" fill="#0f172a" stroke="none" />
      </g>
      {/* Chấm sáng AI góc phải trên */}
      <g transform="translate(36.5 9.5)">
        <path
          d="M0 -4.2 L1.1 -1.1 L4.2 0 L1.1 1.1 L0 4.2 L-1.1 1.1 L-4.2 0 L-1.1 -1.1 Z"
          fill="#fbbf24"
          stroke="#ffffff"
          strokeWidth={0.8}
          className={busy ? "animate-pulse" : undefined}
        />
      </g>
    </svg>
  )
}
