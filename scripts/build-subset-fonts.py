"""Tạo font RÚT GỌN cho PDF (2026-12-15) — chạy 1 lần khi đổi font gốc.

    pip install fonttools
    python scripts/build-subset-fonts.py

Vì sao: jsPDF nhúng NGUYÊN NotoSans-Regular.ttf (~1 MB, 2 lần normal + bold) và pdf-lib nhúng NGUYÊN
TimesNewRoman.ttf (~1,18 MB) mỗi lượt ký ⇒ phiếu 1–2 trang nặng 2–4 MB, màn ký tải chậm. Không dùng được
`subset: true` của pdf-lib (lỗi @cantoo/pdf-lib + fontkit — ghi chú trong src/lib/signing/requests.ts), nên rút gọn
font TRƯỚC, nhúng nguyên bản rút gọn.

Giữ: Latin, Latin-1, Latin mở rộng A/B (+ IPA nhỏ), dấu kết hợp, Hy Lạp cơ bản, Latin mở rộng bổ sung (toàn bộ chữ Việt),
dấu câu chung, chỉ số trên/dưới, tiền tệ, ký hiệu chữ, số, mũi tên, toán, khung kẻ, hình học, ký hiệu khác, dingbats.
Script tự kiểm đủ mọi chữ Việt có dấu (cả dựng sẵn lẫn dạng tổ hợp) trước khi ghi.
"""
import os
import sys
import unicodedata

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = os.path.join(os.path.dirname(__file__), "..", "public", "fonts")
FONTS = [
    ("NotoSans-Regular.ttf", "NotoSans-VN.ttf"),
    ("TimesNewRoman.ttf", "TimesNewRoman-VN.ttf"),
]
RANGES = [
    (0x0020, 0x007E), (0x00A0, 0x00FF), (0x0100, 0x024F), (0x0250, 0x02FF), (0x0300, 0x036F),
    (0x0370, 0x03FF), (0x1E00, 0x1EFF), (0x2000, 0x206F), (0x2070, 0x209F), (0x20A0, 0x20CF),
    (0x2100, 0x214F), (0x2150, 0x218F), (0x2190, 0x21FF), (0x2200, 0x22FF), (0x2500, 0x257F),
    (0x25A0, 0x25FF), (0x2600, 0x26FF), (0x2700, 0x27BF), (0xFB00, 0xFB06), (0xFFFD, 0xFFFD),
]

VI_LETTERS = "aăâbcdđeêghiklmnoôơpqrstuưvxy"
VI_TONES = ["", "̀", "́", "̃", "̉", "̣"]


def vietnamese_chars() -> set[str]:
    out = set()
    for base in VI_LETTERS + VI_LETTERS.upper():
        for tone in VI_TONES:
            out.add(unicodedata.normalize("NFC", base + tone))
    return {c for c in out if len(c) == 1}


def main() -> int:
    unicodes = [cp for lo, hi in RANGES for cp in range(lo, hi + 1)]
    for src_name, dst_name in FONTS:
        src = os.path.join(ROOT, src_name)
        dst = os.path.join(ROOT, dst_name)
        cmap = TTFont(src).getBestCmap()
        missing_in_source = [c for c in vietnamese_chars() if ord(c) not in cmap]
        if missing_in_source:
            print(f"{src_name}: font gốc thiếu {''.join(sorted(missing_in_source))}", file=sys.stderr)
            return 1
        opts = subset.Options()
        opts.name_IDs = ["*"]
        opts.name_languages = ["*"]
        opts.glyph_names = True
        opts.notdef_outline = True
        opts.recalc_bounds = True
        opts.hinting = False
        opts.layout_features = ["*"]
        font = TTFont(src)
        sub = subset.Subsetter(opts)
        sub.populate(unicodes=[u for u in unicodes if u in cmap])
        sub.subset(font)
        font.save(dst)
        new_cmap = TTFont(dst).getBestCmap()
        lost = [c for c in vietnamese_chars() if ord(c) not in new_cmap]
        if lost:
            print(f"{dst_name}: thiếu {''.join(sorted(lost))}", file=sys.stderr)
            return 1
        print(f"{src_name} {os.path.getsize(src) // 1024} KB -> {dst_name} {os.path.getsize(dst) // 1024} KB "
              f"({len(new_cmap)} ký tự)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
