"use client"

import { useRef } from "react"
import type { PointerEvent as ReactPointerEvent } from "react"
import { QRCodeSVG } from "qrcode.react"
import { QrCode } from "lucide-react"
import {
  QR_MIN_MM,
  QR_MIN_PT,
  clampSquareQrInRegion,
  ptToMm,
  type QrPageDimPt,
  type QrRectPt,
} from "@/lib/signing/qr-layout"

type QrAdjustBoxProps = {
  /** Vị trí & kích thước hiện tại của mã QR (point PDF, gốc dưới-trái, luôn vuông). */
  rect: QrRectPt
  /** Vùng cho phép từ mẫu vị trí ký (point PDF, gốc dưới-trái). Nếu null → toàn trang. */
  region?: QrRectPt | null
  /** Kích thước trang PDF hiện tại (point, scale = 1). */
  pageDim: QrPageDimPt
  /** true = lượt ký đầu tiên được kéo/co giãn; false = chỉ xem. */
  editable: boolean
  /** Giá trị URL nhúng trong mã QR xem trước. */
  qrValue: string
  /** Tông màu viền — mặc định "violet" (Văn bản) hoặc "sky" (ISO). */
  tone?: "violet" | "sky"
  /** Nhãn phụ cho vùng cho phép (vd "Vùng QR"). */
  regionLabel?: string
  /** Nhãn hiển thị khi chỉ xem (editable = false). */
  readonlyLabel?: string
  /** Callback trả về toạ độ vuông mới đã kẹp trong vùng (point PDF, gốc dưới-trái). */
  onChange?: (next: QrRectPt) => void
}

/**
 * Component hiển thị & chỉnh sửa mã QR dùng chung cho cả Văn bản nội bộ, ISO Tài liệu và ISO Thực hiện.
 *
 * Dùng toạ độ % tương đối theo `parentElement` nên tương thích tự động với cả:
 * - Canvas phóng to/thu nhỏ qua `SignZoomFrame` (`getBoundingClientRect()` đã nhân sẵn tỉ lệ zoom),
 * - Trang ảnh responsive % (`iso-batch-sign-modal`).
 *
 * Bảo đảm bất biến: QR luôn là hình vuông 1:1, tối thiểu 8 mm (`QR_MIN_PT`), co giãn tối đa
 * đến trọn khung vùng cho phép (`region`).
 */
export function QrAdjustBox({
  rect,
  region,
  pageDim,
  editable,
  qrValue,
  tone = "violet",
  regionLabel,
  readonlyLabel,
  onChange,
}: QrAdjustBoxProps) {
  const boxRef = useRef<HTMLDivElement>(null)
  const pageW = pageDim.w > 0 ? pageDim.w : 595.28
  const pageH = pageDim.h > 0 ? pageDim.h : 841.89

  const effectiveRegion: QrRectPt = region ?? { x: 0, y: 0, width: pageW, height: pageH }
  const sq = clampSquareQrInRegion(rect, effectiveRegion)
  const sideMm = ptToMm(sq.width)
  const maxSideMm = ptToMm(Math.min(effectiveRegion.width, effectiveRegion.height))

  const toPct = (r: QrRectPt) => ({
    left: `${(r.x / pageW) * 100}%`,
    top: `${((pageH - r.y - r.height) / pageH) * 100}%`,
    width: `${(r.width / pageW) * 100}%`,
    height: `${(r.height / pageH) * 100}%`,
  })

  const startDrag = (e: ReactPointerEvent, mode: "move" | "resize") => {
    if (!editable || !onChange) return
    e.preventDefault()
    e.stopPropagation()

    const pageEl = boxRef.current?.parentElement
    const pageBox = pageEl?.getBoundingClientRect()
    if (!pageBox || pageBox.width <= 0 || pageBox.height <= 0) return

    const ptPerPxX = pageW / pageBox.width
    const ptPerPxY = pageH / pageBox.height
    const startClientX = e.clientX
    const startClientY = e.clientY
    const start = { x: sq.x, y: sq.y, side: sq.width }
    const reg = effectiveRegion

    const onMove = (ev: PointerEvent) => {
      const dxPt = (ev.clientX - startClientX) * ptPerPxX
      const dyPt = (ev.clientY - startClientY) * ptPerPxY
      if (mode === "move") {
        // Màn hình: y tăng xuống dưới; PDF: y tăng lên trên ⇒ trừ dyPt
        onChange(
          clampSquareQrInRegion(
            { x: start.x + dxPt, y: start.y - dyPt, width: start.side, height: start.side },
            reg,
          ),
        )
      } else {
        // Co giãn từ góc phải dưới, giữ cố định góc trên-trái (top = start.y + start.side)
        const delta = Math.abs(dxPt) > Math.abs(dyPt) ? dxPt : dyPt
        const maxFromAnchor = Math.min(
          reg.width,
          reg.height,
          reg.x + reg.width - start.x,
          start.y + start.side - reg.y,
        )
        const minSide = Math.min(QR_MIN_PT, maxFromAnchor)
        const side = Math.min(maxFromAnchor, Math.max(minSide, start.side + delta))
        const nextY = start.y + start.side - side
        onChange(clampSquareQrInRegion({ x: start.x, y: nextY, width: side, height: side }, reg))
      }
    }

    const onUp = () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
    }

    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
  }

  const palette =
    tone === "sky"
      ? {
          regionOn: "border-sky-300 bg-sky-50/30",
          regionOff: "border-slate-300/80",
          regionTag: "text-sky-700",
          boxOn: "border-sky-500",
          boxOff: "border-sky-400",
          badge: "bg-sky-600",
          handle: "bg-sky-600",
        }
      : {
          regionOn: "border-violet-400 bg-violet-50/25",
          regionOff: "border-slate-400/70",
          regionTag: "text-violet-700",
          boxOn: "border-violet-600",
          boxOff: "border-slate-400",
          badge: "bg-violet-600",
          handle: "bg-violet-600",
        }

  return (
    <>
      {region && (
        <div
          className={`pointer-events-none absolute z-[9] rounded border-2 border-dashed ${
            editable ? palette.regionOn : palette.regionOff
          }`}
          style={toPct(region)}
        >
          {(editable ? regionLabel : readonlyLabel) && (
            <span
              className={`absolute -top-5 left-0 whitespace-nowrap rounded bg-white/90 px-1 text-[10px] font-bold ${palette.regionTag}`}
            >
              {editable ? regionLabel : readonlyLabel}
            </span>
          )}
        </div>
      )}

      <div
        ref={boxRef}
        onPointerDown={(e) => startDrag(e, "move")}
        className={`absolute z-12 rounded-md border-2 bg-white/95 p-0.5 shadow-xs touch-none select-none ${
          editable
            ? `${palette.boxOn} cursor-move`
            : `pointer-events-none border-dashed ${palette.boxOff} opacity-85`
        }`}
        style={toPct(sq)}
        title={
          editable
            ? `Kéo để di chuyển trong vùng nét đứt, kéo góc phải dưới để đổi cỡ vuông (${QR_MIN_MM}–${Math.max(QR_MIN_MM, maxSideMm)} mm, hiện ${sideMm} mm)`
            : readonlyLabel || "Mã QR tra cứu"
        }
      >
        <QRCodeSVG value={qrValue} level="L" style={{ width: "100%", height: "100%" }} />
        {editable && (
          <>
            <span
              className={`pointer-events-none absolute -top-5 left-0 whitespace-nowrap rounded px-1 py-0.5 text-[9px] font-bold text-white shadow-xs ${palette.badge}`}
            >
              QR · {sideMm} mm
            </span>
            <span
              onPointerDown={(e) => startDrag(e, "resize")}
              className={`absolute -bottom-3 -right-3 flex h-6 w-6 cursor-nwse-resize items-center justify-center rounded-full border-2 border-white shadow ${palette.handle}`}
              title={`Kéo để co giãn QR vuông (${QR_MIN_MM}–${Math.max(QR_MIN_MM, maxSideMm)} mm)`}
            >
              <QrCode size={11} className="text-white" />
            </span>
          </>
        )}
      </div>
    </>
  )
}
