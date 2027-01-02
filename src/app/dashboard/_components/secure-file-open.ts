import { getFreshAuthSession } from "@/lib/auth"

// Helper client dùng chung để mở/tải file qua route "signed URL" mới (thay thế việc đọc thẳng
// cột file_*_url public rồi render <a href>) — xem src/lib/secure-file-url.ts và kế hoạch vá
// bucket iso-documents (2026-09-20). `<a href>` tĩnh không gắn được header Authorization, nên
// mọi nơi cần mở/tải file giờ phải fetch có Bearer TRƯỚC, nhận Signed URL rồi mới điều hướng —
// mirror đúng pattern `handleDownload` đã có sẵn ở iso/forms/[id]/page.tsx.

export type SecureFileOpenResult = { ok: true } | { ok: false; error: string }
export type SecureUrlResult = { ok: true; url: string } | { ok: false; error: string }

/**
 * Fetch route mint Signed URL (có Bearer), trả nguyên chuỗi URL — dùng khi cần gán vào `<img
 * src>`/`pdfjs.getDocument({url})` thay vì điều hướng ngay. TTL của URL do route quyết định
 * (thường 60–300 giây), đủ cho 1 lần render/xem, không nên cache lâu ở client.
 */
export async function fetchSecureUrl(endpoint: string): Promise<SecureUrlResult> {
  const session = await getFreshAuthSession()
  const token = session?.access_token
  if (!token) return { ok: false, error: "Phiên đăng nhập đã hết hạn, vui lòng tải lại trang." }

  try {
    const res = await fetch(endpoint, { headers: { Authorization: `Bearer ${token}` } })
    const json = (await res.json()) as { url?: string; error?: string }
    if (!res.ok || !json.url) return { ok: false, error: json.error || "Không mở được file" }
    return { ok: true, url: json.url }
  } catch {
    return { ok: false, error: "Lỗi kết nối khi mở file" }
  }
}

/**
 * Mở/tải 1 file qua route mint Signed URL. `endpoint` là URL đầy đủ tới route đó (vd
 * `/api/iso/documents/{id}/file-url?variant=main`), có thể kèm `&download=1` để server trả kèm
 * `Content-Disposition: attachment` (trình duyệt tải về thay vì mở tab xem). Lỗi hiện thành thông báo nổi;
 * nơi gọi tự hiện lỗi thì truyền `{ notify: false }`.
 */
export async function openSecureFile(endpoint: string, { notify = true }: { notify?: boolean } = {}): Promise<SecureFileOpenResult> {
  const result = await fetchSecureUrl(endpoint)
  if (!result.ok) {
    if (notify) notice(result.error)
    return result
  }
  if (/[?&]download=1(&|$)/.test(endpoint)) {
    // Link tải kèm "Content-Disposition: attachment" ⇒ bấm ngay tại trang, không mở tab mới (tab mở sau khi chờ máy chủ dễ bị trình duyệt chặn)
    const a = document.createElement("a")
    a.href = result.url
    a.rel = "noopener noreferrer"
    document.body.appendChild(a)
    a.click()
    a.remove()
    return { ok: true }
  }
  // Không dùng "noopener" trong window.open: khi đó hàm luôn trả null, không biết tab có bị chặn hay không
  const tab = window.open(result.url, "_blank")
  if (tab) tab.opener = null
  else notice("Trình duyệt đã chặn tab mới.", result.url)
  return { ok: true }
}

/** Thông báo nổi cuối màn hình, tự tắt sau 8 giây. Dùng DOM vì hàm này được gọi từ nhiều trang không có chỗ hiện lỗi. */
function notice(text: string, url?: string) {
  const id = "secure-file-notice"
  document.getElementById(id)?.remove()
  const box = document.createElement("div")
  box.id = id
  box.setAttribute("role", "alert")
  box.className = "fixed bottom-6 left-1/2 z-[200] w-max max-w-[92vw] -translate-x-1/2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white shadow-2xl"
  box.textContent = text
  if (url) {
    const a = document.createElement("a")
    a.href = url
    a.target = "_blank"
    a.rel = "noopener noreferrer"
    a.className = "ml-3 underline"
    a.textContent = "Bấm để mở"
    box.appendChild(a)
  }
  document.body.appendChild(box)
  setTimeout(() => box.remove(), 8000)
}
