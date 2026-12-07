import type { Metadata } from "next"
import { SnapshotVerifyClient } from "./_components/snapshot-verify-client"

// Trang xác thực CÔNG KHAI bản cứng có dấu bảo chứng (F09, F01/F02) — 2026-12-06. Không cần đăng nhập, như /sign-verify.
export const metadata: Metadata = { title: "Xác thực bản cứng", robots: { index: false, follow: false } }

export default async function SnapshotVerifyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return (
    <div className="min-h-screen bg-slate-100 px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-lg">
        <div className="mb-5">
          <h1 className="text-2xl font-extrabold text-slate-900">Xác thực bản cứng</h1>
          <p className="mt-1 text-sm text-slate-500">
            Kiểm tra dấu xác nhận bảo chứng trên phiếu và đối chiếu file PDF đang giữ với bản gốc đã lưu.
          </p>
        </div>
        <SnapshotVerifyClient token={token} />
      </div>
    </div>
  )
}
