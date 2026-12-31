// Từ điển đa ngôn ngữ cho trang chủ (src/app/page.tsx).
// Bản dịch tiếng Khmer là bản dịch kỹ thuật cơ bản, chưa được người bản ngữ rà soát —
// nên kiểm tra lại thuật ngữ chuyên ngành trước khi coi là chính thức lâu dài.
// Sơ đồ tổ chức (ORG trong page.tsx) cố ý KHÔNG dịch — các chức danh nội bộ giữ nguyên
// tiếng Việt ở mọi ngôn ngữ (đã chốt với người dùng), chỉ tiêu đề/chú thích của mục đó
// nằm trong orgSection bên dưới mới được dịch.

export type Lang = "vi" | "en" | "km"

export const LANG_OPTIONS: { code: Lang; label: string }[] = [
  { code: "vi", label: "VI" },
  { code: "en", label: "EN" },
  { code: "km", label: "KM" },
]

export const DEFAULT_LANG: Lang = "vi"
export const HOMEPAGE_LANG_STORAGE_KEY = "homepage_lang"

export function loadStoredHomepageLang(): Lang {
  if (typeof window === "undefined") return DEFAULT_LANG
  try {
    const stored = window.localStorage.getItem(HOMEPAGE_LANG_STORAGE_KEY)
    if (stored === "vi" || stored === "en" || stored === "km") return stored
  } catch {
    // localStorage không khả dụng (chế độ riêng tư...) — giữ mặc định
  }
  return DEFAULT_LANG
}

export function storeHomepageLang(lang: Lang) {
  try {
    window.localStorage.setItem(HOMEPAGE_LANG_STORAGE_KEY, lang)
  } catch {
    // bỏ qua nếu không lưu được
  }
}

export type LStr = Record<Lang, string>

export const HOME_STRINGS = {
  companyName: {
    vi: "CTY TNHH PTCS PHƯỚC HÒA KAMPONG THOM-NHÀ MÁY CHẾ BIẾN",
    en: "PTCS PHUOC HOA KAMPONG THOM CO., LTD. — PROCESSING FACTORY",
    km: "PTCS PHUOC HOA KAMPONG THOM CO., LTD. — រោងចក្រកែច្នៃ",
  },
  companyNameShort: {
    vi: "PTCS Phước Hòa Kampong Thom",
    en: "PTCS Phuoc Hoa Kampong Thom",
    km: "PTCS Phuoc Hoa Kampong Thom",
  },
  nav: {
    gioiThieu: { vi: "Giới thiệu", en: "About", km: "អំពីយើង" },
    toChuc: { vi: "Tổ chức", en: "Organization", km: "រចនាសម្ព័ន្ធ" },
    tieuChuan: { vi: "Tiêu chuẩn", en: "Standards", km: "ស្តង់ដារ" },
    sanPham: { vi: "Sản phẩm", en: "Products", km: "ផលិតផល" },
    quyTrinh: { vi: "Quy trình", en: "Process", km: "ដំណើរការផលិត" },
    login: { vi: "Đăng nhập", en: "Login", km: "ចូលប្រើប្រាស់" },
  },
  hero: {
    eyebrow: { vi: "Phước Hòa Kampong Thom", en: "Phuoc Hoa Kampong Thom", km: "ភូក ហូវ៉ា កំពង់ធំ" },
    titleLine1: { vi: "Nhà máy chế biến", en: "Rubber Processing Factory", km: "រោងចក្រកែច្នៃកៅស៊ូ" },
    titleLine2: { vi: "cao su tiêu chuẩn quốc tế", en: "to international standards", km: "តាមស្តង់ដារអន្តរជាតិ" },
    subtitle: {
      vi: "Sản xuất CSR10, CSR20, CSR3L đạt chứng nhận PEFC CS — Vương Quốc Campuchia",
      en: "Producing CSR10, CSR20, CSR3L certified PEFC CS — Kingdom of Cambodia",
      km: "ផលិត CSR10, CSR20, CSR3L ទទួលបានវិញ្ញាបនបត្រ PEFC CS — ព្រះរាជាណាចក្រកម្ពុជា",
    },
    ctaTitle: { vi: "Vào quy trình sản xuất", en: "Enter Production System", km: "ចូលប្រព័ន្ធផលិតកម្ម" },
    ctaDesc: {
      vi: "Quản lý toàn bộ quy trình sản xuất — từ tiếp nhận mủ đến xuất hàng",
      en: "Manage the entire production process — from latex intake to shipment",
      km: "គ្រប់គ្រងដំណើរការផលិតកម្មទាំងមូល — ចាប់ពីទទួលទឹកកៅស៊ូរហូតដល់នាំចេញទំនិញ",
    },
    ctaButton: { vi: "Dashboard & ERP", en: "Dashboard & ERP", km: "ផ្ទាំងគ្រប់គ្រង & ERP" },
  },
  intro: {
    eyebrow: { vi: "Giới thiệu", en: "About Us", km: "អំពីយើង" },
    title: { vi: "Tổng quan nhà máy", en: "Factory Overview", km: "ទិដ្ឋភាពទូទៅរោងចក្រ" },
    subtitleLine1: {
      vi: "Nhà máy chế biến cao su Phước Hòa Kampong Thom — Xã Kroyea, huyện Santuk,",
      en: "Phuoc Hoa Kampong Thom Rubber Processing Factory — Kroyea Commune, Santuk District,",
      km: "រោងចក្រកែច្នៃកៅស៊ូភូក ហូវ៉ា កំពង់ធំ — ឃុំគ្រយា ស្រុកសន្ទុក",
    },
    subtitleLine2: {
      vi: "tỉnh Kampong Thom, Vương Quốc Campuchia",
      en: "Kampong Thom Province, Kingdom of Cambodia",
      km: "ខេត្តកំពង់ធំ ព្រះរាជាណាចក្រកម្ពុជា",
    },
    contactTitle: { vi: "📧 Liên hệ", en: "📧 Contact", km: "📧 ទំនាក់ទំនង" },
    websiteLabel: { vi: "Website: ", en: "Website: ", km: "គេហទំព័រ: " },
    addressLine: {
      vi: "Xã Kroyea, huyện Santuk, tỉnh Kampong Thom, Campuchia",
      en: "Kroyea Commune, Santuk District, Kampong Thom Province, Cambodia",
      km: "ឃុំគ្រយា ស្រុកសន្ទុក ខេត្តកំពង់ធំ កម្ពុជា",
    },
    systemTitle: { vi: "🏗️ Hệ thống sản xuất", en: "🏗️ Production System", km: "🏗️ ប្រព័ន្ធផលិតកម្ម" },
    systemLine1: { vi: "01 Dây chuyền mủ tạp", en: "01 Cup lump rubber line", km: "០១ ខ្សែសង្វាក់កៅស៊ូដុំ" },
    systemLine2: { vi: "01 Dây chuyền mủ nước", en: "01 Field latex rubber line", km: "០១ ខ្សែសង្វាក់ទឹកកៅស៊ូ" },
  },
  timelineSection: {
    eyebrow: { vi: "Hành trình", en: "Journey", km: "ដំណើររឿង" },
    title: { vi: "Phát triển qua năm tháng", en: "Growth Through the Years", km: "ការអភិវឌ្ឍតាមកាលបរិច្ឆេទ" },
  },
  orgSection: {
    eyebrow: { vi: "Tổ chức", en: "Organization", km: "រចនាសម្ព័ន្ធ" },
    title: { vi: "Sơ đồ tổ chức", en: "Organization Chart", km: "ដ្យាក្រាមរចនាសម្ព័ន្ធអង្គភាព" },
    subtitle: {
      vi: "Nhà máy chế biến cao su Phước Hòa Kampong Thom",
      en: "Phuoc Hoa Kampong Thom Rubber Processing Factory",
      km: "រោងចក្រកែច្នៃកៅស៊ូភូក ហូវ៉ា កំពង់ធំ",
    },
    hint: {
      vi: "Nhấn vào từng thẻ để mở/đóng cấp dưới",
      en: "Tap each card to expand/collapse its team",
      km: "ចុចលើកាតនីមួយៗដើម្បីបើក/បិទក្រុមរង",
    },
    legend1: { vi: "Điều hành", en: "Executive", km: "អ្នកគ្រប់គ្រង" },
    legend2: {
      vi: "PQĐ Vận hành (Đội xe · Cơ điện · Kế toán)",
      en: "Deputy Supervisor – Operations (Fleet · Electromechanical · Accounting)",
      km: "អនុប្រធានរោងចក្រ – ប្រតិបត្តិការ (កងឡាន · អគ្គិសនីមេកានិច · គណនេយ្យ)",
    },
    legend3: {
      vi: "PQĐ Chất lượng · ISO (Kỹ thuật chế biến)",
      en: "Deputy Supervisor – Quality · ISO (Processing Engineering)",
      km: "អនុប្រធានរោងចក្រ – គុណភាព · ISO (បច្ចេកទេសកែច្នៃ)",
    },
    legend4: {
      vi: "— Trực tiếp    - - Gián tiếp/Hỗ trợ",
      en: "— Direct    - - Indirect / Support",
      km: "— ផ្ទាល់    - - ប្រយោល/គាំទ្រ",
    },
  },
  certsSection: {
    eyebrow: { vi: "Chứng nhận", en: "Certifications", km: "វិញ្ញាបនបត្រ" },
    title: { vi: "Tiêu chuẩn quốc tế", en: "International Standards", km: "ស្តង់ដារអន្តរជាតិ" },
    subtitle: {
      vi: "Đảm bảo chất lượng sản phẩm đạt tiêu chuẩn quốc tế",
      en: "Ensuring product quality meets international standards",
      km: "ធានាគុណភាពផលិតផលឱ្យសមស្របតាមស្តង់ដារអន្តរជាតិ",
    },
  },
  productsSection: {
    eyebrow: { vi: "Sản phẩm", en: "Products", km: "ផលិតផល" },
    title: { vi: "Dòng sản phẩm CSR", en: "CSR Product Line", km: "ជួរផលិតផល CSR" },
    subtitle: {
      vi: "Cao su thiên nhiên tiêu chuẩn — Standard Cambodia Rubber (CSR)",
      en: "Standard natural rubber — Standard Cambodia Rubber (CSR)",
      km: "កៅស៊ូធម្មជាតិស្តង់ដារ — Standard Cambodia Rubber (CSR)",
    },
    banner1Badge: { vi: "★ Sản phẩm chủ lực", en: "★ Flagship Product", km: "★ ផលិតផលចម្បង" },
    banner1Desc: {
      vi: "Standard Cambodia Rubber 10 — Cao su tiêu chuẩn chất lượng cao",
      en: "Standard Cambodia Rubber 10 — High-quality standard rubber",
      km: "Standard Cambodia Rubber 10 — កៅស៊ូស្តង់ដារគុណភាពខ្ពស់",
    },
    banner2Title: { vi: "Dây chuyền hiện đại", en: "Modern Production Line", km: "ខ្សែសង្វាក់ផលិតកម្មទំនើប" },
    banner2Desc: {
      vi: "Quy trình sản xuất khép kín, kiểm soát chất lượng nghiêm ngặt",
      en: "Closed-loop production process with strict quality control",
      km: "ដំណើរការផលិតកម្មបិទជិត ត្រួតពិនិត្យគុណភាពយ៉ាងម៉ត់ចត់",
    },
    starBadge: { vi: "★ Chủ lực", en: "★ Flagship", km: "★ ចម្បង" },
  },
  processSection: {
    eyebrow: { vi: "15 bước", en: "15 Steps", km: "១៥ជំហាន" },
    title: { vi: "Quy trình sản xuất", en: "Production Process", km: "ដំណើរការផលិតកម្ម" },
    subtitle: {
      vi: "Từ vườn cây đến thành phẩm — quy trình chế biến cao su CSR tiêu chuẩn quốc tế",
      en: "From plantation to finished product — CSR rubber processing to international standards",
      km: "ចាប់ពីចម្ការដល់ផលិតផលសម្រេច — ដំណើរការកែច្នៃកៅស៊ូ CSR តាមស្តង់ដារអន្តរជាតិ",
    },
    cta: {
      vi: "Vào hệ thống quản lý sản xuất",
      en: "Enter Production Management System",
      km: "ចូលប្រព័ន្ធគ្រប់គ្រងផលិតកម្ម",
    },
  },
  footer: {
    about: {
      vi: "Nhà máy chế biến cao su Phước Hòa Kampong Thom — Sản xuất cao su thiên nhiên tiêu chuẩn kỹ thuật (CSR) đạt chứng nhận quốc tế.",
      en: "Phuoc Hoa Kampong Thom Rubber Processing Factory — Producing internationally certified technically specified natural rubber (CSR).",
      km: "រោងចក្រកែច្នៃកៅស៊ូភូក ហូវ៉ា កំពង់ធំ — ផលិតកៅស៊ូធម្មជាតិកំណត់លក្ខណៈបច្ចេកទេស (CSR) ដែលទទួលបានវិញ្ញាបនបត្រអន្តរជាតិ។",
    },
    infoTitle: { vi: "Thông tin", en: "Information", km: "ព័ត៌មាន" },
    info1: {
      vi: "📍 Xã Kroyea, Santuk, Kampong Thom, Campuchia",
      en: "📍 Kroyea, Santuk, Kampong Thom, Cambodia",
      km: "📍 គ្រយា សន្ទុក កំពង់ធំ កម្ពុជា",
    },
    info4: { vi: "🏗️ Diện tích: 16 Ha", en: "🏗️ Area: 16 Ha", km: "🏗️ ផ្ទៃដី: ១៦ ហិកតា" },
    info5: { vi: "📅 Thành lập: 2018", en: "📅 Established: 2018", km: "📅 បង្កើតឆ្នាំ: ២០១៨" },
    info6: {
      vi: "🌿 Tuân thủ EUDR — Truy xuất nguồn gốc minh bạch",
      en: "🌿 EUDR Compliant — Transparent Traceability",
      km: "🌿 អនុលោមតាម EUDR — តាមដានប្រភពដើមយ៉ាងច្បាស់លាស់",
    },
    linksTitle: { vi: "Liên kết", en: "Quick Links", km: "តំណភ្ជាប់" },
    loginErp: { vi: "Đăng nhập ERP", en: "Login to ERP", km: "ចូលប្រើ ERP" },
    bottom: {
      vi: "v2.0 · PTCS Phước Hòa Kampong Thom © 2018–2026 · Powered by Next.js",
      en: "v2.0 · PTCS Phuoc Hoa Kampong Thom © 2018–2026 · Powered by Next.js",
      km: "v2.0 · PTCS Phuoc Hoa Kampong Thom © 2018–2026 · Powered by Next.js",
    },
  },
  lightbox: {
    zoomIn: { vi: "Phóng to (+)", en: "Zoom In (+)", km: "ពង្រីក (+)" },
    zoomOut: { vi: "Thu nhỏ (-)", en: "Zoom Out (-)", km: "បង្រួម (-)" },
    resetZoom: { vi: "Đặt lại kích thước (0)", en: "Reset Zoom (0)", km: "កំណត់ឡើងវិញ (0)" },
    rotate: { vi: "Xoay 90° (R)", en: "Rotate 90° (R)", km: "បង្វិល ៩០° (R)" },
    fullscreen: { vi: "Toàn màn hình (F)", en: "Fullscreen (F)", km: "ពេញអេក្រង់ (F)" },
    exitFullscreen: { vi: "Thoát toàn màn hình", en: "Exit Fullscreen", km: "ចាកចេញពីពេញអេក្រង់" },
    openOriginal: { vi: "Mở ảnh gốc", en: "Open original", km: "បើករូបភាពដើម" },
    close: { vi: "Đóng (Esc)", en: "Close (Esc)", km: "បិទ (Esc)" },
    prev: { vi: "Ảnh trước (←)", en: "Previous (←)", km: "រូបមុន (←)" },
    next: { vi: "Ảnh sau (→)", en: "Next (→)", km: "រូបបន្ទាប់ (→)" },
    clickToZoom: { vi: "Click để phóng to toàn màn hình", en: "Click to zoom fullscreen", km: "ចុចដើម្បីពង្រីកពេញអេក្រង់" },
    hintZoom: { vi: "Cuộn chuột hoặc bấm đúp để zoom", en: "Scroll or double-click to zoom", km: "រំកិលកណ្ដុរ ឬចុចទ្វេដងដើម្បីពង្រីក" },
    hintNav: { vi: "Dùng phím mũi tên ← → để chuyển ảnh", en: "Use ← → arrow keys to navigate", km: "ប្រើព្រួញ ← → ដើម្បីប្ដូររូប" },
    hintClose: { vi: "Bấm Esc hoặc click ra ngoài để đóng", en: "Press Esc or click outside to close", km: "ចុច Esc ឬចុចខាងក្រៅដើម្បីបិទ" },
    badgeCert: { vi: "Chứng nhận quốc tế", en: "International Certificate", km: "វិញ្ញាបនបត្រអន្តរជាតិ" },
    badgeProduct: { vi: "Sản phẩm", en: "Product", km: "ផលិតផល" },
    badgeProductionLine: { vi: "Dây chuyền sản xuất", en: "Production Line", km: "ខ្សែសង្វាក់ផលិតកម្ម" },
    badgeFactory: { vi: "Toàn cảnh nhà máy", en: "Factory Overview", km: "ទិដ្ឋភាពទូទៅរោងចក្រ" },
  },
} as const

export const STATS_I18N: { value: string; label: LStr; icon: string }[] = [
  { value: "16 Ha", icon: "🏭", label: { vi: "Diện tích nhà máy", en: "Factory Area", km: "ផ្ទៃដីរោងចក្រ" } },
  { value: "2018", icon: "📅", label: { vi: "Năm thành lập", en: "Year Established", km: "ឆ្នាំបង្កើត" } },
  { value: "2", icon: "⚙️", label: { vi: "Dây chuyền sản xuất", en: "Production Lines", km: "ខ្សែសង្វាក់ផលិតកម្ម" } },
  { value: "CSR", icon: "📦", label: { vi: "Sản phẩm chính", en: "Main Product", km: "ផលិតផលចម្បង" } },
]

export const TIMELINE_I18N: { year: string; title: LStr; desc: LStr }[] = [
  {
    year: "2018",
    title: { vi: "Thành lập nhà máy", en: "Factory Established", km: "បង្កើតរោងចក្រ" },
    desc: {
      vi: "Thành lập nhà máy PTCS Phước Hòa Kampong Thom",
      en: "PTCS Phuoc Hoa Kampong Thom factory was established",
      km: "បង្កើតរោងចក្រ PTCS ភូក ហូវ៉ា កំពង់ធំ",
    },
  },
  {
    year: "6/2019",
    title: { vi: "Dây chuyền Mủ tạp", en: "Cup Lump Line", km: "ខ្សែសង្វាក់កៅស៊ូដុំ" },
    desc: {
      vi: "Đưa vào hoạt động dây chuyền chế biến Mủ tạp công suất 3 tấn/giờ",
      en: "Commissioned the cup lump rubber processing line with a capacity of 3 tons/hour",
      km: "ដាក់ឱ្យប្រើប្រាស់ខ្សែសង្វាក់កែច្នៃកៅស៊ូដុំ សមត្ថភាព ៣តោន/ម៉ោង",
    },
  },
  {
    year: "12/2022",
    title: { vi: "Dây chuyền Mủ nước", en: "Field Latex Line", km: "ខ្សែសង្វាក់ទឹកកៅស៊ូ" },
    desc: {
      vi: "Đưa vào hoạt động dây chuyền chế biến mủ nước 2 tấn/giờ",
      en: "Commissioned the field latex processing line with a capacity of 2 tons/hour",
      km: "ដាក់ឱ្យប្រើប្រាស់ខ្សែសង្វាក់កែច្នៃទឹកកៅស៊ូ សមត្ថភាព ២តោន/ម៉ោង",
    },
  },
  {
    year: "2023",
    title: { vi: "ISO 9001:2015", en: "ISO 9001:2015", km: "ISO 9001:2015" },
    desc: {
      vi: "Đạt chứng nhận ISO 9001:2015",
      en: "Achieved ISO 9001:2015 certification",
      km: "ទទួលបានវិញ្ញាបនបត្រ ISO 9001:2015",
    },
  },
  {
    year: "2024",
    title: { vi: "ISO 14001:2015", en: "ISO 14001:2015", km: "ISO 14001:2015" },
    desc: {
      vi: "Đạt chứng nhận ISO 14001:2015",
      en: "Achieved ISO 14001:2015 certification",
      km: "ទទួលបានវិញ្ញាបនបត្រ ISO 14001:2015",
    },
  },
  {
    year: "7/2025",
    title: { vi: "PEFC EUDR DDS", en: "PEFC EUDR DDS", km: "PEFC EUDR DDS" },
    desc: {
      vi: "Đạt chứng nhận chuỗi hành trình sản phẩm PEFC EUDR DDS tuân thủ quy định chống phá rừng của Liên minh Châu Âu, triển khai hệ thống truy xuất nguồn gốc nội bộ",
      en: "Achieved PEFC EUDR DDS chain-of-custody certification in compliance with the EU Deforestation Regulation, and deployed an internal traceability system",
      km: "ទទួលបានវិញ្ញាបនបត្រខ្សែសង្វាក់ផលិតផល PEFC EUDR DDS អនុលោមតាមបទបញ្ញត្តិប្រឆាំងការកាប់ព្រៃរបស់សហភាពអឺរ៉ុប និងដាក់ឱ្យប្រើប្រព័ន្ធតាមដានប្រភពដើមផ្ទៃក្នុង",
    },
  },
  {
    year: "2026",
    title: { vi: "Số hóa mở rộng", en: "Digital Expansion", km: "ពង្រីកឌីជីថល" },
    desc: {
      vi: "Đạt chứng nhận ISO 14067:2018 — Kiểm kê khí nhà kính sản phẩm, tiếp tục số hóa mở rộng và triển khai ERP quản lý sản xuất",
      en: "Achieved ISO 14067:2018 product carbon footprint certification — continuing digital expansion and rollout of the production management ERP",
      km: "ទទួលបានវិញ្ញាបនបត្រ ISO 14067:2018 — សារពើភ័ណ្ឌឧស្ម័នផ្ទះកញ្ចក់ផលិតផល បន្តពង្រីកឌីជីថល និងអនុវត្តប្រព័ន្ធ ERP គ្រប់គ្រងផលិតកម្ម",
    },
  },
]

export const CERTS_I18N: { name: string; desc: LStr; img: string; bg: string }[] = [
  {
    name: "PEFC EUDR DDS",
    desc: {
      vi: "Chuỗi hành trình sản phẩm — tuân thủ quy định chống phá rừng của Liên minh Châu Âu",
      en: "Chain of custody — compliant with the EU Deforestation Regulation",
      km: "ខ្សែសង្វាក់ផលិតផល — អនុលោមតាមបទបញ្ញត្តិប្រឆាំងការកាប់ព្រៃរបស់សហភាពអឺរ៉ុប",
    },
    img: "/images/cert_pefc_eudr.jpg",
    bg: "bg-white",
  },
  {
    name: "TCCS 112:2022",
    desc: {
      vi: "Tiêu chuẩn cơ sở Tập đoàn Công nghiệp Cao su Việt Nam — TĐCNCSVN",
      en: "Base standard of the Vietnam Rubber Group — VRG",
      km: "ស្តង់ដារមូលដ្ឋានក្រុមហ៊ុនឧស្សាហកម្មកៅស៊ូវៀតណាម — VRG",
    },
    img: "/images/cert_tccs112.png",
    bg: "bg-white",
  },
  {
    name: "ISO 9001:2015",
    desc: {
      vi: "Hệ thống quản lý chất lượng theo tiêu chuẩn quốc tế",
      en: "Quality management system to international standards",
      km: "ប្រព័ន្ធគ្រប់គ្រងគុណភាពតាមស្តង់ដារអន្តរជាតិ",
    },
    img: "/images/cert_iso9001.jpg",
    bg: "bg-white",
  },
  {
    name: "ISO 14001:2015",
    desc: {
      vi: "Hệ thống quản lý môi trường theo tiêu chuẩn quốc tế",
      en: "Environmental management system to international standards",
      km: "ប្រព័ន្ធគ្រប់គ្រងបរិស្ថានតាមស្តង់ដារអន្តរជាតិ",
    },
    img: "/images/cert_iso14001.jpg",
    bg: "bg-white",
  },
  {
    name: "VILAS 1472",
    desc: {
      vi: "Phòng kiểm nghiệm được công nhận — ISO/IEC 17025 · ilac-MRA · BoA Vietnam",
      en: "Accredited testing laboratory — ISO/IEC 17025 · ilac-MRA · BoA Vietnam",
      km: "មន្ទីរពិសោធន៍ដែលបានទទួលស្គាល់ — ISO/IEC 17025 · ilac-MRA · BoA វៀតណាម",
    },
    img: "/images/cert_vilas1472.jpg",
    bg: "bg-slate-50",
  },
  {
    name: "ISO 14067:2018",
    desc: {
      vi: "Kiểm kê khí nhà kính sản phẩm — đã đạt chứng nhận dấu vết carbon VRG CSR10",
      en: "Product carbon footprint verification — certified for VRG CSR10 (Carbon Footprint Verification Statement)",
      km: "សារពើភ័ណ្ឌឧស្ម័នផ្ទះកញ្ចក់ផលិតផល — បានទទួលវិញ្ញាបនបត្របាតុកម្មកាបូន VRG CSR10",
    },
    img: "/images/cert_iso14067.jpg",
    bg: "bg-white",
  },
]

export const PRODUCTS_I18N: { code: string; name: string; desc: LStr; star?: boolean }[] = [
  {
    code: "CSR10",
    name: "Standard Cambodia Rubber 10",
    star: true,
    desc: {
      vi: "Cao su tiêu chuẩn, độ dẻo cao, phù hợp cho sản xuất lốp xe và các sản phẩm công nghiệp",
      en: "Standard rubber with high plasticity, suitable for tire manufacturing and industrial products",
      km: "កៅស៊ូស្តង់ដារ ភាពបត់បែនខ្ពស់ សមស្របសម្រាប់ផលិតកង់រថយន្ត និងផលិតផលឧស្សាហកម្ម",
    },
  },
  {
    code: "CSR20",
    name: "Standard Cambodia Rubber 20",
    desc: {
      vi: "Cao su cấp 2, sử dụng rộng rãi trong ngành công nghiệp đa dạng",
      en: "Grade 2 rubber, widely used across diverse industries",
      km: "កៅស៊ូថ្នាក់ទី២ ប្រើប្រាស់យ៉ាងទូលំទូលាយក្នុងឧស្សាហកម្មចម្រុះ",
    },
  },
  {
    code: "CSR3L",
    name: "Standard Cambodia Rubber 3L",
    desc: {
      vi: "Cao su chất lượng cao, màu sáng, dùng cho sản phẩm y tế và tiêu dùng",
      en: "High-quality, light-colored rubber used for medical and consumer products",
      km: "កៅស៊ូគុណភាពខ្ពស់ ពណ៌ភ្លឺ ប្រើសម្រាប់ផលិតផលវេជ្ជសាស្ត្រ និងទំនិញប្រើប្រាស់",
    },
  },
  {
    code: "CSRL",
    name: "Standard Cambodia Rubber L",
    desc: {
      vi: "Cao su tiêu chuẩn L, đa dụng cho nhiều ngành công nghiệp",
      en: "Standard L-grade rubber, versatile for many industries",
      km: "កៅស៊ូស្តង់ដារ L សម្រាប់ប្រើប្រាស់ចម្រុះក្នុងឧស្សាហកម្មជាច្រើន",
    },
  },
  {
    code: "CSRCV50",
    name: "CSR CV50",
    desc: {
      vi: "Cao su xử lý đặc biệt, độ nhớt ổn định CV50",
      en: "Specially processed rubber with stabilized viscosity CV50",
      km: "កៅស៊ូកែច្នៃពិសេស ភាពស្អិតជាប់ស្ថិរភាព CV50",
    },
  },
  {
    code: "CSRCV60",
    name: "CSR CV60",
    desc: {
      vi: "Cao su xử lý đặc biệt, độ nhớt ổn định CV60",
      en: "Specially processed rubber with stabilized viscosity CV60",
      km: "កៅស៊ូកែច្នៃពិសេស ភាពស្អិតជាប់ស្ថិរភាព CV60",
    },
  },
]

export const PROCESS_STEPS_I18N: { num: number; icon: string; name: LStr; desc: LStr }[] = [
  {
    num: 1,
    icon: "🚛",
    name: { vi: "Điều xe", en: "Vehicle Dispatch", km: "រៀបចំរថយន្ត" },
    desc: {
      vi: "Điều xe qua phần mềm ra các điểm giao nhận thu gom mủ theo danh sách chỉ định",
      en: "Dispatch trucks via software to designated collection points to gather latex",
      km: "រៀបចំរថយន្តតាមកម្មវិធីទៅកាន់ចំណុចប្រមូលទឹកកៅស៊ូតាមបញ្ជីកំណត់",
    },
  },
  {
    num: 2,
    icon: "⚖️",
    name: { vi: "Tiếp nhận & Cân", en: "Intake & Weighing", km: "ទទួល & ថ្លឹង" },
    desc: {
      vi: "Xe vận chuyển về trạm cân — tiếp nhận và ghi nhận khối lượng nguyên liệu đầu vào",
      en: "Trucks arrive at the weighing station — raw material intake weight is recorded",
      km: "រថយន្តដឹកមកដល់ស្ថានីយថ្លឹង — ទទួល និងកត់ត្រាទម្ងន់វត្ថុធាតុដើម",
    },
  },
  {
    num: 3,
    icon: "✂️",
    name: { vi: "Hồ rửa 1 + Xé 1", en: "Wash Pit 1 + Shredder 1", km: "អាងលាងទី១ + ម៉ាស៊ីនកាត់ទី១" },
    desc: {
      vi: "Cho vào hồ rửa lần 1, qua máy xé 1 — xé nhỏ và rửa tạp chất ban đầu",
      en: "Placed into wash pit 1, then through shredder 1 — initial shredding and impurity removal",
      km: "ដាក់ចូលអាងលាងទី១ ហើយឆ្លងកាត់ម៉ាស៊ីនកាត់ទី១ — កាត់តូច និងលាងសម្អាតកខ្វក់ដំបូង",
    },
  },
  {
    num: 4,
    icon: "🏗️",
    name: { vi: "Hồ rửa 2 + Vào kho", en: "Wash Pit 2 + To Storage", km: "អាងលាងទី២ + ចូលឃ្លាំង" },
    desc: {
      vi: "Xuống hồ rửa lần 2, xe vận chuyển nội bộ đưa nguyên liệu đã xé vào kho lưu ủ",
      en: "Moved to wash pit 2, then internal transport moves the shredded material into the aging warehouse",
      km: "ចុះទៅអាងលាងទី២ រថយន្តដឹកជញ្ជូនក្នុងតំបន់នាំវត្ថុធាតុដើមដែលបានកាត់ចូលឃ្លាំងផ្ទុកកកកុញ",
    },
  },
  {
    num: 5,
    icon: "⏳",
    name: { vi: "Lưu ủ 21 ngày", en: "21-Day Aging", km: "ផ្ទុកកកកុញ ២១ថ្ងៃ" },
    desc: {
      vi: "Lưu ủ tối thiểu 21 ngày để ổn định các chỉ tiêu hóa lý trước khi gia công",
      en: "Aged for at least 21 days to stabilize physico-chemical properties before processing",
      km: "ផ្ទុកកកកុញយ៉ាងតិច ២១ថ្ងៃ ដើម្បីធ្វើឱ្យសូចនាករគីមីរូបវិទ្យាមានស្ថិរភាពមុនកែច្នៃ",
    },
  },
  {
    num: 6,
    icon: "🔄",
    name: { vi: "Xé 2 + Hồ rửa 3", en: "Shredder 2 + Wash Pit 3", km: "ម៉ាស៊ីនកាត់ទី២ + អាងលាងទី៣" },
    desc: {
      vi: "Xe xúc đưa nguyên liệu đã ủ vào hồ rửa lần 3, lên máy xé 2 xé nhỏ lần hai",
      en: "A loader moves the aged material into wash pit 3, then through shredder 2 for a second shredding",
      km: "រថយន្តលើកដឹកវត្ថុធាតុដើមដែលបានកកកុញចូលអាងលាងទី៣ រួចឡើងម៉ាស៊ីនកាត់ទី២ម្តងទៀត",
    },
  },
  {
    num: 7,
    icon: "⚙️",
    name: { vi: "Cán + Băm thô", en: "Rolling + Coarse Crumbling", km: "កិន + កិនគ្រើម" },
    desc: {
      vi: "Qua hồ rửa lần 4 — máy cán 3 trục 1, máy cán 1/2 và máy băm thô tạo hạt cốm thô",
      en: "Through wash pit 4 — 3-roll mill 1, mills 1/2 and the coarse crumbler produce coarse crumb",
      km: "ឆ្លងកាត់អាងលាងទី៤ — ម៉ាស៊ីនកិន៣ស្នាដៃទី១ ម៉ាស៊ីនកិន១/២ និងម៉ាស៊ីនកិនគ្រើមបង្កើតគ្រាប់គ្រើម",
    },
  },
  {
    num: 8,
    icon: "🔧",
    name: { vi: "Sàn rung + Băm tinh", en: "Vibrating Screen + Fine Crumbling", km: "ក្រឡាញ័រ + កិនម្សៅ" },
    desc: {
      vi: "Bơm hút lên sàn rung thô — qua máy cán 3 trục 2, cán 3/4/5 và máy băm tinh tạo cốm mịn",
      en: "Pumped onto the vibrating screen — through 3-roll mill 2, mills 3/4/5 and the fine crumbler to produce fine crumb",
      km: "បូមឡើងលើក្រឡាញ័រគ្រើម — ឆ្លងកាត់ម៉ាស៊ីនកិន៣ស្នាដៃទី២ ម៉ាស៊ីនកិន៣/៤/៥ និងម៉ាស៊ីនកិនម្សៅបង្កើតគ្រាប់ម្សៅ",
    },
  },
  {
    num: 9,
    icon: "🔥",
    name: { vi: "Phả thùng + Lò sấy", en: "Loading Trays + Drying Oven", km: "ចាក់ធុង + ឡសម្ងួត" },
    desc: {
      vi: "Công nhân phả cốm tinh vào thùng sấy — đẩy vào lò sấy gia nhiệt đến khi mủ cốm chín vàng",
      en: "Workers load fine crumb into drying trays — pushed into the drying oven and heated until golden ripe",
      km: "កម្មករចាក់គ្រាប់ម្សៅចូលធុងសម្ងួត — រុញចូលឡសម្ងួតកំដៅរហូតដល់កៅស៊ូឆាបពណ៌លឿង",
    },
  },
  {
    num: 10,
    icon: "📦",
    name: { vi: "Ra lò + Cân bành", en: "Unloading + Bale Weighing", km: "ចេញឡ + ថ្លឹងកញ្ចប់" },
    desc: {
      vi: "Mủ chín ra lò — cân từng bành chính xác theo yêu cầu khách hàng",
      en: "Ripe rubber comes out of the oven — each bale is weighed precisely per customer requirements",
      km: "កៅស៊ូឆាបចេញពីឡ — ថ្លឹងកញ្ចប់នីមួយៗឱ្យបានត្រឹមត្រូវតាមតម្រូវការអតិថិជន",
    },
  },
  {
    num: 11,
    icon: "🏋️",
    name: { vi: "Ép bành 150 tấn", en: "150-Ton Baling Press", km: "ចុចកញ្ចប់ ១៥០តោន" },
    desc: {
      vi: "Ép tạo hình bành bằng máy ép thủy lực 150 tấn — đạt chuẩn kích thước và khối lượng",
      en: "Bales are pressed and shaped using a 150-ton hydraulic press — meeting standard size and weight",
      km: "ចុចធ្វើរូបរាងកញ្ចប់ដោយម៉ាស៊ីនចុចធារាសាស្ត្រ ១៥០តោន — ត្រូវតាមស្តង់ដារទំហំ និងទម្ងន់",
    },
  },
  {
    num: 12,
    icon: "🔍",
    name: { vi: "Dò kim loại 100%", en: "100% Metal Detection", km: "រកលោហៈ ១០០%" },
    desc: {
      vi: "Toàn bộ bành đi qua máy dò kim loại kiểm tra 100% — đảm bảo không có tạp chất kim loại",
      en: "Every bale passes through a metal detector for 100% inspection — ensuring no metal contamination",
      km: "កញ្ចប់ទាំងអស់ឆ្លងកាត់ម៉ាស៊ីនរកលោហៈត្រួតពិនិត្យ ១០០% — ធានាមិនមានកខ្វក់លោហៈ",
    },
  },
  {
    num: 13,
    icon: "🧫",
    name: { vi: "Kiểm tạp chất", en: "Impurity Testing", km: "ត្រួតពិនិត្យកខ្វក់" },
    desc: {
      vi: "Công nhân cắt mẫu kiểm tra tạp chất tỷ lệ 10% theo TCCS 112:2022 và TCVN 3769:2016",
      en: "Workers cut samples to check impurity content at a 10% rate per TCCS 112:2022 and TCVN 3769:2016",
      km: "កម្មករកាត់គំរូត្រួតពិនិត្យកខ្វក់អត្រា ១០% តាមស្តង់ដារ TCCS 112:2022 និង TCVN 3769:2016",
    },
  },
  {
    num: 14,
    icon: "🎁",
    name: { vi: "Bao gói + Vào kiện", en: "Packaging + Palletizing", km: "វេចខ្ចប់ + ដាក់លើប៉ាឡែត" },
    desc: {
      vi: "Bọc PE dán nhãn theo tiêu chuẩn — xếp bành vào kiện pallet, xe nâng vào kho thành phẩm",
      en: "Wrapped in labeled PE film per standard — bales stacked onto pallets, forklifted into the finished-goods warehouse",
      km: "រុំដោយផ្ទាំង PE បិទស្លាកតាមស្តង់ដារ — រៀបកញ្ចប់លើប៉ាឡែត រថយន្តលើកនាំចូលឃ្លាំងផលិតផលសម្រេច",
    },
  },
  {
    num: 15,
    icon: "🚢",
    name: { vi: "Kiểm nghiệm & Xuất", en: "Testing & Shipment", km: "ត្រួតពិនិត្យគុណភាព & នាំចេញ" },
    desc: {
      vi: "Phòng KN (ISO/IEC 17025 · Vilas 1472) xếp hạng — lô đạt chuẩn xuất hàng, truy xuất nguồn gốc EUDR đầy đủ",
      en: "The lab (ISO/IEC 17025 · Vilas 1472) grades each lot — qualified batches are shipped with full EUDR traceability",
      km: "មន្ទីរពិសោធន៍ (ISO/IEC 17025 · Vilas 1472) ដាក់ចំណាត់ថ្នាក់ — បាច់ដែលមានលក្ខណៈគ្រប់គ្រាន់នាំចេញ ដោយមានការតាមដានប្រភពដើម EUDR ពេញលេញ",
    },
  },
]

export type ProductionAnimScene = {
  id: string
  step: string
  durationMs: number
  title: LStr
  caption: LStr
}

export const PRODUCTION_ANIM_SCENES: ProductionAnimScene[] = [
  {
    id: "harvest",
    step: "01",
    durationMs: 54000,
    title: { vi: "Thu hoạch mủ", en: "Rubber Harvest", km: "ប្រមូលជ័រកៅស៊ូ" },
    caption: {
      vi: "Cạo mủ, để mủ đông trong chén, bóc vào xô, gom sọt sắt chở về nhà đội rồi cân và ghi nhận trên điện thoại",
      en: "Tap the tree, let latex set in the cup, collect it into baskets, bring it to the team house, then weigh and record it by phone",
      km: "ចៀរជ័រ ទុកឱ្យកកក្នុងចាន ប្រមូលដាក់កន្ត្រក ដឹកទៅផ្ទះក្រុម រួចថ្លឹង និងកត់ត្រាតាមទូរស័ព្ទ",
    },
  },
  {
    id: "dispatch",
    step: "02",
    durationMs: 41000,
    title: { vi: "Điều xe NMCB", en: "NMCB Dispatch", km: "បញ្ជូនឡាន NMCB" },
    caption: {
      vi: "Nguyên liệu đã tập kết, nhà máy điều xe 15B chạy theo đường lô đến điểm E1, chất mủ từ sọt sắt lên đầy xe",
      en: "Once the material is gathered, the factory sends truck 15B along the plantation roads to Point E1 to load the baskets",
      km: "ពេលវត្ថុធាតុដើមប្រមូលរួច រោងចក្របញ្ជូនឡាន 15B តាមផ្លូវចម្ការទៅចំណុច E1 ដើម្បីផ្ទុកជ័រពីកន្ត្រក",
    },
  },
  {
    id: "intake",
    step: "03",
    durationMs: 13500,
    title: {
      vi: "Tiếp nhận & Cân xe",
      en: "Intake & Weighing",
      km: "ទទួលជ័រ & ថ្លឹងឡាន",
    },
    caption: {
      vi: "Xe 15B chở đầy mủ về nhà máy → qua trạm cân điện tử 80T (8.000 kg LED đỏ) → ben đổ vơi dần hết sạch vào bãi tiếp nhận",
      en: "Truck 15B returns fully loaded → crosses the 80T weighbridge (8,000 kg red LED) → tip and empty fully into the receiving bay",
      km: "ឡាន 15B ដឹកជ័រពេញមករោងចក្រ → ជញ្ជីង 80T (8.000 kg LED ក្រហម) → ចាក់ឱ្យអស់ចូលទីលានទទួល",
    },
  },
  {
    id: "shred1",
    step: "04",
    durationMs: 12500,
    title: {
      vi: "Xé 1 & Lưu kho ủ",
      en: "1st Shred & Storage",
      km: "កាត់ទី១ & ឃ្លាំងផ្ទុក",
    },
    caption: {
      vi: "Xe xúc đổ vào hồ R1 → lên phễu máy xé X1 → máng xuống hồ R2 (mở rộng 50%) → vít xoắn đưa mủ lên xe nội bộ → ben vơi hết vào ngăn lưu ủ 10",
      en: "Loader dumps into tank R1 → top hopper of Shredder X1 → chute into widened tank R2 (+50%) → screw conveyor into truck 1B → tips empty into Aging Bay 10",
      km: "រថយន្តចាក់អាង R1 → ឡើងម៉ាស៊ីនកាត់ X1 → ទរចុះអាង R2 (ពង្រីក 50%) → ឡាន 1B ចាក់អស់ចូលឃ្លាំង 10",
    },
  },
  {
    id: "shred2",
    step: "05",
    durationMs: 7600,
    title: {
      vi: "Xé rửa lần 2",
      en: "2nd Wash & Shred",
      km: "លាង & កាត់ទី២",
    },
    caption: {
      vi: "Xe xúc từ ngăn 12 vào hồ R3 (dài +50%, không cánh khuấy) → phễu máy xé X2 → máng inox xuống hồ R4 (1 cánh khuấy lớn) → vít xoắn lên MC-3T1",
      en: "Loader moves aged rubber from Bay 12 into extended tank R3 (+50%, no agitator) → Shredder X2 → chute into R4 (1 central agitator) → screw auger to MC-3T1",
      km: "រថយន្តលើកពីឃ្លាំង 12 ចូលអាង R3 (+50%) → ម៉ាស៊ីនកាត់ X2 → ទរចុះ R4 (កូរ 1) → វីសរមូរឡើង MC-3T1",
    },
  },
  {
    id: "coarse",
    step: "06",
    durationMs: 11000,
    title: {
      vi: "Cán thô & Băm thô",
      en: "Coarse Mill & Crumb",
      km: "កិនគ្រើម & កិនដុំ",
    },
    caption: {
      vi: "Tờ mủ qua MC-3T1 (3 trục tách rời) → MC-1, MC-2 (2 trục đặt xéo) → Băm thô có lưỡi thép cắt → bơm lên SR-1 (nước hồi lưu về hồ)",
      en: "Rubber sheet runs through spaced 3-roll MC-3T1 → diagonal mills MC-1, MC-2 → coarse crumbler with cutter blade → pump to SR-1 with water return loop",
      km: "សន្លឹកកៅស៊ូឆ្លង MC-3T1 → MC-1, MC-2 (បញ្ឆិត) → កិនគ្រើមមានកាំបិត → បូមឡើង SR-1 (ទឹកវិលត្រឡប់)",
    },
  },
  {
    id: "fine",
    step: "07",
    durationMs: 11000,
    title: {
      vi: "Cán tinh & Thùng sấy",
      en: "Fine Mill & Boxes",
      km: "កិនម្សៅ & ធុងសម្ងួត",
    },
    caption: {
      vi: "Tờ mủ qua MC-3T2 → MC-3, MC-4, MC-5 (trục xéo) → Băm tinh có tấm sắt cắt → bơm cốm lên SR-2 (nước hồi lưu về hồ) → thùng sấy inox",
      en: "Sheet runs through MC-3T2 → diagonal mills MC-3, MC-4, MC-5 → fine crumbler with cutter blade → crumb pump to SR-2 (water return loop) → drying box",
      km: "ឆ្លង MC-3T2 → MC-3, MC-4, MC-5 → កិនម្សៅមានកាំបិត → បូមឡើង SR-2 (ទឹកវិលត្រឡប់) → ធុងសម្ងួតអ៊ីណុក",
    },
  },
  {
    id: "drying",
    step: "08",
    durationMs: 14000,
    title: {
      vi: "Lò sấy & Ép bành 150T",
      en: "Oven & 150T Press",
      km: "ឡសម្ងួត & ចុច 150T",
    },
    caption: {
      vi: "Đẩy thùng mủ vào lò sấy 30 thùng → ra lò để nguội trên bàn xoay rulo (2 vĩ chồng nhau) → ép thủy lực 150T thành 1 bành 35 kg",
      en: "Push trays into 30-box tunnel dryer → cool on oval roller turntable (2 stacked slabs) → 150T hydraulic press fuses into one 35 kg bale",
      km: "រុញចូលឡ 30 ធុង → ត្រជាក់លើតុរំកិល (2 ស្រទាប់) → ចុច 150T ជាកញ្ចប់ 35 kg",
    },
  },
  {
    id: "qcpack",
    step: "09",
    durationMs: 8400,
    title: {
      vi: "Dò KL, Cắt KT & Vô kiện",
      en: "Detect, Cut QC & Pack",
      km: "រកលោហៈ កាត់KT & ដាក់ប៉ាឡែត",
    },
    caption: {
      vi: "Dò kim loại 100% → cắt mở hở kiểm tra 10% → bọc PE → băng tải rớt từng bành xếp đủ 6 lớp → dán QR khi đủ kiện ABCD",
      en: "100% metal detection → 10% open-slit QC check → PE wrap → conveyor drops bales filling layers 1–6 → apply QR across ABCD lot pallets",
      km: "រកលោហៈ 100% → កាត់បើក 10% → រុំ PE → ទម្លាក់កញ្ចប់ 6 ជាន់ → បិទ QR គ្រប់ ABCD",
    },
  },
  {
    id: "pallet",
    step: "10",
    durationMs: 8000,
    title: {
      vi: "Dán QR & Xếp kho TP",
      en: "QR Label & Warehouse",
      km: "បិទ QR & ឃ្លាំងផលិតផល",
    },
    caption: {
      vi: "Xếp đầy kiện theo quy định → dán nhãn vòng đời kiện → xe nâng nâng kiện đặt lên tầng 2 trong kho thành phẩm",
      en: "Complete pallet specs → apply lifecycle QR label → forklift lifts and places the pallet cleanly onto tier 2 in the warehouse",
      km: "រៀបពេញប៉ាឡែត → បិទស្លាក QR → ឡានលើកដាក់ឡើងជាន់ទី 2 ក្នុងឃ្លាំង",
    },
  },
  {
    id: "export",
    step: "11",
    durationMs: 20300,
    title: {
      vi: "Xuất hàng Container",
      en: "Container Export",
      km: "នាំចេញកុងតឺន័រ",
    },
    caption: {
      vi: "Xe nâng lấy kiện tầng 2 xếp vào xe đầu kéo container → đóng cửa → xe chạy qua trạm cân xuất (45.320 kg LED đỏ) rời nhà máy",
      en: "Forklift unloads tier-2 pallet into tractor-container → closes door → truck crosses exit weighbridge (45,320 kg red LED) and departs",
      km: "ឡានលើកយកពីជាន់ទី 2 ដាក់កុងតឺន័រ → បិទទ្វារ → ឆ្លងជញ្ជីងចេញ (45.320 kg LED ក្រហម) ចាកចេញ",
    },
  },
  {
    id: "eudr",
    step: "12",
    durationMs: 8600,
    title: {
      vi: "Truy xuất EUDR",
      en: "EUDR Traceability",
      km: "តាមដានប្រភព EUDR",
    },
    caption: {
      vi: "Quét QR đơn hàng → bản đồ GIS sáng lên, vẽ viền định vị và phóng to lô E1 kèm thông tin diện tích, giống cây và tọa độ GPS",
      en: "Scan order QR → GIS map highlights, draws boundary outline, and zooms into Plot E1 with area, clone, and GPS details",
      km: "ស្កេន QR → ផែនទី GIS ភ្លឺឡើង គូសព្រំប្រទល់ និងពង្រីកឡូត៍ E1 ជាមួយព័ត៌មាន GPS",
    },
  },
  {
    id: "whisp",
    step: "13",
    durationMs: 9400,
    title: {
      vi: "Kiểm tra GeoJSON · Whisp",
      en: "GeoJSON Check · Whisp",
      km: "ពិនិត្យ GeoJSON · Whisp",
    },
    caption: {
      vi: "Khách hàng tải file .geojson từ đơn hàng, tải lên hệ thống Whisp phân tích tự động — xác nhận 434/434 lô hợp lệ, 0 mất rừng, sẵn sàng nộp DDS.",
      en: "Customers download the order .geojson and upload it to Whisp — confirming 434/434 valid plots, zero deforestation, ready for DDS filing.",
      km: "អតិថិជនទាញយក .geojson ពីការបញ្ជាទិញ ផ្ទុកឡើង Whisp ផ្ទៀងផ្ទាត់ 434/434 ឡូត៍ត្រឹមត្រូវ 0 កាប់ព្រៃ សម្រាប់ DDS។",
    },
  },
]

/** Màn mở đầu / kết thúc của mô phỏng — chứng nhận lấy đúng theo MILESTONES / CERTS_I18N */
/** 10 cảnh ngoài vườn (6 cảnh Thu hoạch + 4 cảnh Điều xe) — `seconds` phải khớp `d` trong harvest-scenes.mjs */
export const HARVEST_SCENES: { name: LStr; seconds: number }[] = [
  { name: { vi: "Cạo mủ", en: "Tapping the tree", km: "ចៀរជ័រ" }, seconds: 15 },
  { name: { vi: "Mủ đông trong chén", en: "Latex sets in the cup", km: "ជ័រកកក្នុងចាន" }, seconds: 9 },
  { name: { vi: "Bóc chén vào xô nhựa", en: "Emptying cups into the bucket", km: "ប្រមូលជ័រពីចានដាក់ធុង" }, seconds: 10 },
  { name: { vi: "Đổ xô vào sọt sắt", en: "Filling the steel baskets", km: "ចាក់ពីធុងទៅកន្ត្រកដែក" }, seconds: 8 },
  { name: { vi: "Chở về nhà đội", en: "Hauling to the team house", km: "ដឹកទៅផ្ទះក្រុម" }, seconds: 10 },
  { name: { vi: "Cân và ghi số trên điện thoại", en: "Weighing and recording by phone", km: "ថ្លឹង និងកត់ត្រាតាមទូរស័ព្ទ" }, seconds: 15 },
  { name: { vi: "Nhà máy gửi lệnh điều xe", en: "Factory sends the truck", km: "រោងចក្របញ្ជូនឡាន" }, seconds: 16 },
  { name: { vi: "Xe 15B vào điểm E1", en: "Truck 15B reaches Point E1", km: "ឡាន 15B មកដល់ចំណុច E1" }, seconds: 8 },
  { name: { vi: "Chất từng sọt lên xe", en: "Loading the baskets", km: "លើកកន្ត្រកដាក់ឡាន" }, seconds: 19 },
  { name: { vi: "Xe trùm bạt chở mủ về nhà máy", en: "Covered truck returns to the factory", km: "ឡានគ្របតង់ដឹកជ័រត្រឡប់រោងចក្រ" }, seconds: 7 },
]

/** Chữ địa danh của màn bay từ không gian xuống lô cao su (giây) */
export const EARTH_CAPTIONS: { from: number; to: number; kicker?: LStr; name: LStr }[] = [
  { from: 7.2, to: 9.5, name: { vi: "Vương quốc Campuchia", en: "Kingdom of Cambodia", km: "ព្រះរាជាណាចក្រកម្ពុជា" } },
  { from: 9.5, to: 11.1, name: { vi: "Tỉnh Kampong Thom", en: "Kampong Thom Province", km: "ខេត្តកំពង់ធំ" } },
  { from: 11.1, to: 12.5, kicker: { vi: "Huyện Santuk", en: "Santuk District", km: "ស្រុកសន្ទុក" }, name: { vi: "Xã Kroyea và xã Boeng Lvea", en: "Kroyea and Boeng Lvea Communes", km: "ឃុំក្រយា និងឃុំបឹងល្វា" } },
  { from: 12.7, to: 15, kicker: { vi: "Phước Hòa Kampong Thom", en: "Phuoc Hoa Kampong Thom", km: "ភឿក ហ្វា កំពង់ធំ" }, name: { vi: "Rừng cao su", en: "Rubber plantation", km: "ចម្ការកៅស៊ូ" } },
  { from: 15.1, to: 17.4, kicker: { vi: "Đội 1", en: "Team 1", km: "ក្រុមទី ១" }, name: { vi: "Lô E1", en: "Plot E1", km: "ឡូត៍ E1" } },
]

/** Ghi nguồn ảnh vệ tinh và ranh giới (điều kiện sử dụng) */
export const EARTH_CREDIT = "NASA Blue Marble · Copernicus Sentinel-2 (2025) · geoBoundaries CC BY 4.0"

export const PRODUCTION_BOOKENDS: {
  introTitle: LStr
  introText: LStr
  outroTitle: LStr
  outroText: LStr
  proofs: { name: string; desc: LStr }[]
} = {
  introTitle: {
    vi: "Chất lượng được kiểm chứng. Nguồn gốc minh bạch.",
    en: "Proven quality. Transparent origin.",
    km: "គុណភាពបានផ្ទៀងផ្ទាត់ ប្រភពដើមមានតម្លាភាព។",
  },
  introText: {
    vi: "Từ gốc cây cao su đến kiện hàng xuất khẩu, mỗi lô đều có kết quả kiểm nghiệm và truy xuất được về lô vườn.",
    en: "From the rubber tree to the export pallet, every lot has its test results and can be traced back to the plantation plot.",
    km: "ចាប់ពីដើមកៅស៊ូរហូតដល់កញ្ចប់នាំចេញ គ្រប់ឡូត៍មានលទ្ធផលពិសោធន៍ និងអាចតាមដានដល់ដីឡូត៍ចម្ការ។",
  },
  outroTitle: {
    vi: "Khẳng định bằng minh chứng",
    en: "Our word, backed by evidence",
    km: "ការអះអាងដោយភស្តុតាង",
  },
  outroText: {
    vi: "Chúng tôi tiếp tục thích nghi để đáp ứng ngày càng nhiều yêu cầu và tiêu chuẩn quốc tế, vì sự phát triển bền vững.",
    en: "We keep adapting to meet ever more international requirements and standards, for sustainable development.",
    km: "យើងបន្តសម្របខ្លួន ដើម្បីបំពេញតម្រូវការ និងស្តង់ដារអន្តរជាតិកាន់តែច្រើនឡើង ដើម្បីការអភិវឌ្ឍប្រកបដោយចីរភាព។",
  },
  proofs: [
    { name: "ISO 9001:2015", desc: { vi: "Quản lý chất lượng", en: "Quality management", km: "គ្រប់គ្រងគុណភាព" } },
    { name: "ISO 14001:2015", desc: { vi: "Quản lý môi trường", en: "Environmental management", km: "គ្រប់គ្រងបរិស្ថាន" } },
    { name: "VILAS 1472", desc: { vi: "Phòng kiểm nghiệm ISO/IEC 17025", en: "ISO/IEC 17025 laboratory", km: "មន្ទីរពិសោធន៍ ISO/IEC 17025" } },
    { name: "PEFC EUDR DDS", desc: { vi: "Chuỗi hành trình sản phẩm", en: "Chain of custody", km: "ខ្សែសង្វាក់ផលិតផល" } },
    { name: "ISO 14067:2018", desc: { vi: "Dấu vết carbon sản phẩm", en: "Product carbon footprint", km: "បាតុកម្មកាបូនផលិតផល" } },
    { name: "TCCS 112:2022", desc: { vi: "Tiêu chuẩn cao su của VRG", en: "VRG rubber standard", km: "ស្តង់ដារកៅស៊ូ VRG" } },
  ],
}

export const PRODUCTION_ANIM_UI = {
  badge: {
    vi: "Dây chuyền trực quan",
    en: "Live Process Flow",
    km: "ដំណើរការផលិតផ្ទាល់",
  },
  branchCupLump: {
    vi: "Mủ tạp · CSR10",
    en: "Cup Lump · CSR10",
    km: "ជ័រកក · CSR10",
  },
  branchLatex: {
    vi: "Nhánh mủ nước · CSRL/3L-CSRCV50/60",
    en: "Field Latex · CSRL/3L-CSRCV50/60",
    km: "ទឹកកៅស៊ូ · CSRL/3L-CSRCV50/60",
  },
  play: { vi: "Phát", en: "Play", km: "ចាក់" },
  pause: { vi: "Tạm dừng", en: "Pause", km: "ផ្អាក" },
  expand: { vi: "Phóng to", en: "Expand", km: "ពង្រីក" },
  close: { vi: "Đóng", en: "Close", km: "បិទ" },
  qrBtn: { vi: "Mẫu QR EUDR", en: "EUDR QR Demo", km: "គំរូ QR EUDR" },
  tapQrHint: {
    vi: "Bấm vào thẻ QR để xem hồ sơ truy xuất mẫu",
    en: "Click QR card to inspect sample traceability record",
    km: "ចុចលើកាត QR ដើម្បីមើលកំណត់ត្រាគំរូ",
  },
  modalTitle: {
    vi: "Hồ sơ Truy xuất Nguồn gốc EUDR (Mẫu tham khảo)",
    en: "EUDR Traceability Dossier (Reference Sample)",
    km: "ឯកសារតាមដានប្រភព EUDR (គំរូយោង)",
  },
  modalSubtitle: {
    vi: "Số lô tham khảo minh họa khả năng truy xuất từ kiện thành phẩm về từng lô rừng",
    en: "Reference lot codes illustrating full pallet-to-forest-plot traceability",
    km: "លេខឡូត៍យោងបង្ហាញការតាមដានពីកញ្ចប់ផលិតផលទៅដីឡូត៍ព្រៃ",
  },
  sampleCupLump: {
    vi: "Mủ tạp · 1086CS/26",
    en: "Cup Lump · 1086CS/26",
    km: "ជ័រកក · 1086CS/26",
  },
  sampleLatex: {
    vi: "Mủ nước · 2045CS/26",
    en: "Field Latex · 2045CS/26",
    km: "ទឹកកៅស៊ូ · 2045CS/26",
  },
  eudrVerified: {
    vi: "100% Tuân thủ EUDR · Không gây mất rừng",
    en: "100% EUDR Compliant · Deforestation-Free",
    km: "អនុលោម EUDR 100% · គ្មានការកាប់បំផ្លាញព្រៃ",
  },
  cutoffNote: {
    vi: "Xác minh ảnh vệ tinh: không mất rừng sau ngày 31/12/2020",
    en: "Satellite verified: zero deforestation after 31 Dec 2020",
    km: "ផ្ទៀងផ្ទាត់ផ្កាយរណប៖ គ្មានការកាប់ព្រៃក្រោយ 31/12/2020",
  },
  openErpLookup: {
    vi: "Tra cứu lô thực tế trong ERP",
    en: "Open Real Lot Lookup in ERP",
    km: "ស្វែងរកឡូត៍ពិតក្នុង ERP",
  },
  traceChainTitle: {
    vi: "Chuỗi hành trình truy xuất",
    en: "Traceability Chain",
    km: "ខ្សែសង្វាក់តាមដាន",
  },
  labelLot: { vi: "Số lô tham khảo", en: "Reference Lot", km: "លេខឡូត៍យោង" },
  labelGrade: { vi: "Chủng loại", en: "Grade", km: "ប្រភេទ" },
  labelSpec: { vi: "Quy cách kiện", en: "Pallet Spec", km: "លក្ខណៈប៉ាឡែត" },
  labelPlot: { vi: "Lô rừng / Đội", en: "Forest Plot / Team", km: "ឡូត៍ព្រៃ / ក្រុម" },
  labelArea: { vi: "Diện tích lô", en: "Plot Area", km: "ផ្ទៃដីឡូត៍" },
  labelGps: { vi: "Tọa độ GPS", en: "GPS Coordinates", km: "កូអរដោនេ GPS" },
  labelLab: { vi: "Kiểm nghiệm", en: "Lab Result", km: "លទ្ធផលពិសោធន៍" },
  headerTitle: {
    vi: "QUY TRÌNH SẢN XUẤT",
    en: "PRODUCTION PROCESS",
    km: "ដំណើរការផលិតកម្ម",
  },
  headerSubtitle: {
    vi: "Từ tiếp nhận nguyên liệu đến thành phẩm",
    en: "From raw material intake to finished product",
    km: "ចាប់ពីទទួលវត្ថុធាតុដើមដល់ផលិតផលសម្រេច",
  },
  dashboardBtn: {
    vi: "Dashboard ERP",
    en: "ERP Dashboard",
    km: "ផ្ទាំងគ្រប់គ្រង ERP",
  },
  modeCupLump: {
    vi: "Mủ tạp · CSR10",
    en: "Cup Lump · CSR10",
    km: "ជ័រកក · CSR10",
  },
  modeLatex: {
    vi: "Mủ nước · CSRL/3L/CV50/60",
    en: "Field Latex · CSRL/3L/CV50/60",
    km: "ទឹកកៅស៊ូ · CSRL/3L/CV50/60",
  },
  equipmentLabel: {
    vi: "Thiết bị",
    en: "Equipment",
    km: "ឧបករណ៍",
  },
  specLabel: {
    vi: "Thông số",
    en: "Spec",
    km: "លក្ខណៈបច្ចេកទេស",
  },
  statusLabel: {
    vi: "Trạng thái",
    en: "Status",
    km: "ស្ថានភាព",
  },
  statusSimulating: {
    vi: "Đang mô phỏng",
    en: "Simulating",
    km: "កំពុងដំណើរការ",
  },
  statusPaused: {
    vi: "Tạm dừng",
    en: "Paused",
    km: "បានផ្អាក",
  },
  zoomIn: {
    vi: "Phóng to",
    en: "Zoom in",
    km: "ពង្រីក",
  },
  zoomOut: {
    vi: "Thu nhỏ",
    en: "Zoom out",
    km: "បង្រួម",
  },
  resetCamera: {
    vi: "Đặt lại góc nhìn",
    en: "Reset view",
    km: "កំណត់ឡើងវិញ",
  },
  fullscreen: {
    vi: "Toàn màn hình",
    en: "Fullscreen",
    km: "ពេញអេក្រង់",
  },
  exitFullscreen: {
    vi: "Thoát toàn màn hình",
    en: "Exit fullscreen",
    km: "ចាកចេញពីពេញអេក្រង់",
  },
  panHint: {
    vi: "Nhấp để dừng / phát · Kéo để di chuyển",
    en: "Click to pause / play · Drag to pan",
    km: "ចុចដើម្បីផ្អាក / ចាក់ · អូសដើម្បីរំកិល",
  },
  prevStep: {
    vi: "Công đoạn trước",
    en: "Previous step",
    km: "ជំហានមុន",
  },
  nextStep: {
    vi: "Công đoạn sau",
    en: "Next step",
    km: "ជំហានបន្ទាប់",
  },
} as const

export type ProductionStepMeta = {
  equipment: LStr
  spec: LStr
  zoneTag: LStr
}

export const CUP_LUMP_STEP_META: Record<string, ProductionStepMeta> = {
  harvest: {
    equipment: {
      vi: "Dao cạo · Chén, kiềng · Sọt sắt · Cân điện tử",
      en: "Tapping knife · Cup and hanger · Steel basket · Digital scale",
      km: "កាំបិតចៀរ · ចាន · កន្ត្រកដែក · ជញ្ជីងអេឡិចត្រូនិក",
    },
    spec: {
      vi: "Ghi số theo từng công nhân, từng ngày",
      en: "Recorded per worker, per day",
      km: "កត់ត្រាតាមកម្មករ និងតាមថ្ងៃ",
    },
    zoneTag: {
      vi: "BƯỚC 01 · THU HOẠCH",
      en: "STEP 01 · HARVEST",
      km: "ជំហាន 01 · ប្រមូលជ័រ",
    },
  },
  dispatch: {
    equipment: {
      vi: "Hệ thống điều xe ERP · Xe 15B",
      en: "ERP Dispatch · Truck 15B",
      km: "ប្រព័ន្ធបញ្ជូន ERP · ឡាន 15B",
    },
    spec: {
      vi: "Phiên A · Lô A1–B3 · Điểm E1",
      en: "Session A · Plots A1–B3 · Point E1",
      km: "វេន A · ឡូត៍ A1–B3 · ចំណុច E1",
    },
    zoneTag: {
      vi: "BƯỚC 02 · ĐIỀU XE",
      en: "STEP 02 · DISPATCH",
      km: "ជំហាន 02 · បញ្ជូន",
    },
  },
  intake: {
    equipment: {
      vi: "Trạm cân điện tử 80T · Bãi tiếp nhận",
      en: "80T Weighbridge · Intake Bay",
      km: "ជញ្ជីង 80T · ទីលានទទួល",
    },
    spec: {
      vi: "Cân xe 8.000 kg · Phân loại riêng theo nguồn gốc",
      en: "Truck weight 8,000 kg · Segregated by source",
      km: "ទម្ងន់ឡាន 8.000 kg · បែងចែកតាមប្រភព",
    },
    zoneTag: {
      vi: "BƯỚC 03 · TIẾP NHẬN",
      en: "STEP 03 · INTAKE",
      km: "ជំហាន 03 · ទទួល",
    },
  },
  shred1: {
    equipment: {
      vi: "Hồ R1 · Máy xé X1 · Hồ R2 · Xe nội bộ 1B",
      en: "Tank R1 · Shredder X1 · Tank R2 · Truck 1B",
      km: "អាង R1 · កាត់ X1 · អាង R2 · ឡាន 1B",
    },
    spec: {
      vi: "Ngăn lưu ủ 10 · Đông chén · Lưu ủ ≥ 21 ngày",
      en: "Aging Bay 10 · Cup Lump · Aged ≥ 21 days",
      km: "ឃ្លាំង 10 · ជ័រកក · រក្សាទុក ≥ 21 ថ្ងៃ",
    },
    zoneTag: {
      vi: "BƯỚC 04 · XÉ 1 & LƯU Ủ",
      en: "STEP 04 · SHRED 1 & AGING",
      km: "ជំហាន 04 · កាត់ 1 & រក្សាទុក",
    },
  },
  shred2: {
    equipment: {
      vi: "Máy xé X2 · Hồ R3 · Hồ trộn rửa R4",
      en: "Shredder X2 · Tank R3 · Wash Tank R4",
      km: "ម៉ាស៊ីនកាត់ X2 · អាង R3 · អាង R4",
    },
    spec: {
      vi: "Từ ngăn lưu ủ 12 → Máng inox → Hồ trộn rửa R4",
      en: "From Aging Bay 12 → Stainless chute → Tank R4",
      km: "ពីឃ្លាំង 12 → ទរអ៊ីណុក → អាងលាង R4",
    },
    zoneTag: {
      vi: "BƯỚC 05 · XÉ RỬA 2",
      en: "STEP 05 · 2ND SHRED",
      km: "ជំហាន 05 · កាត់លាង 2",
    },
  },
  coarse: {
    equipment: {
      vi: "MC-3T1 · MC-1 · MC-2 · Băm thô · Bơm · SR-1",
      en: "MC-3T1 · MC-1 · MC-2 · Coarse Crumbler · SR-1",
      km: "MC-3T1 · MC-1 · MC-2 · កិនគ្រើម · SR-1",
    },
    spec: {
      vi: "Hạt cốm thô đồng đều · Tách nước tại sàn rung SR-1",
      en: "Uniform coarse crumb · Dewatered on screen SR-1",
      km: "គ្រាប់គ្រើមស្មើ · បំបែកទឹកលើ SR-1",
    },
    zoneTag: {
      vi: "BƯỚC 06 · CÁN & BĂM THÔ",
      en: "STEP 06 · COARSE MILL",
      km: "ជំហាន 06 · កិនគ្រើម",
    },
  },
  fine: {
    equipment: {
      vi: "MC-3T2 · MC-3/4/5 · Băm tinh · SR-2 · Thùng sấy",
      en: "MC-3T2 · MC-3/4/5 · Fine Crumbler · SR-2 · Box",
      km: "MC-3T2 · MC-3/4/5 · កិនម្សៅ · SR-2 · ធុង",
    },
    spec: {
      vi: "Tờ mỏng tinh → Cốm mịn vào thùng sấy inox 14 ngăn",
      en: "Fine sheet → Micro-crumb into 14-cell drying box",
      km: "សន្លឹកស្តើង → គ្រាប់ម្សៅចូលធុងសម្ងួត 14 ប្រអប់",
    },
    zoneTag: {
      vi: "BƯỚC 07 · CÁN & BĂM TINH",
      en: "STEP 07 · FINE MILL",
      km: "ជំហាន 07 · កិនម្សៅ",
    },
  },
  drying: {
    equipment: {
      vi: "Lò sấy 30 thùng · Bàn xoay rulo inox · Máy ép 150T",
      en: "30-Box Tunnel Dryer · Rotary Table · 150T Press",
      km: "ឡ 30 ធុង · តុបង្វិល · ម៉ាស៊ីនចុច 150T",
    },
    spec: {
      vi: "Lò sấy 30 thùng · Bàn xoay rulo · Ép 2 vĩ → 1 bành 35 kg",
      en: "30-box tunnel dryer · Roller table · 2 slabs → 1 bale (35 kg)",
      km: "ឡ 30 ធុង · តុរំកិល · ចុច 2 ស្រទាប់ → 1 កញ្ចប់ 35 kg",
    },
    zoneTag: {
      vi: "BƯỚC 08 · LÒ SẤY & ÉP",
      en: "STEP 08 · DRY & PRESS",
      km: "ជំហាន 08 · សម្ងួត & ចុច",
    },
  },
  qcpack: {
    equipment: {
      vi: "Máy dò KL 100% · Bàn cắt KCS · Bọc PE · Vô kiện",
      en: "100% Metal Detector · QC Bench · PE Wrap · Pallet",
      km: "រកលោហៈ 100% · កាត់ KCS · រុំ PE · ប៉ាឡែត",
    },
    spec: {
      vi: "Cắt KT 10% (2 đường 1/3, sâu 3/4) · Xếp 6 lớp",
      en: "10% cut check (1/3 spacing, 3/4 depth) · 6 layers",
      km: "កាត់ 10% (ចន្លោះ 1/3, ជម្រៅ 3/4) · 6 ជាន់",
    },
    zoneTag: {
      vi: "BƯỚC 09 · KIỂM TRA & ĐÓNG GÓI",
      en: "STEP 09 · QC & PACK",
      km: "ជំហាន 09 · ត្រួតពិនិត្យ",
    },
  },
  pallet: {
    equipment: {
      vi: "Máy in tem QR vòng đời · Xe nâng hàng · Kho TP",
      en: "QR Lifecycle Labeler · Forklift · Warehouse",
      km: "ស្លាក QR · ឡានលើក · ឃ្លាំងផលិតផល",
    },
    spec: {
      vi: "36 bành (35 / 33,33 kg) hoặc 60 bành (20 kg) · Xếp 2 tầng",
      en: "36 bales (35/33.33 kg) or 60 bales (20 kg) · 2 tiers",
      km: "36 កញ្ចប់ (35/33,33 kg) ឬ 60 កញ្ចប់ (20 kg)",
    },
    zoneTag: {
      vi: "BƯỚC 10 · KHO THÀNH PHẨM",
      en: "STEP 10 · WAREHOUSE",
      km: "ជំហាន 10 · ឃ្លាំង TP",
    },
  },
  export: {
    equipment: {
      vi: "Kho TP · Xe nâng · Bãi xuất hàng · Container",
      en: "Warehouse · Forklift · Loading Yard · Container",
      km: "ឃ្លាំង · ឡានលើក · ទីលាន · កុងតឺន័រ",
    },
    spec: {
      vi: "Đơn XH-KH-161226/1 · KUMHO TIRES · 24 lô · 4 xe",
      en: "Order XH-KH-161226/1 · KUMHO TIRES · 24 lots",
      km: "បញ្ជា XH-KH-161226/1 · KUMHO · 24 ឡូត៍",
    },
    zoneTag: {
      vi: "BƯỚC 11 · XUẤT HÀNG",
      en: "STEP 11 · EXPORT",
      km: "ជំហាន 11 · នាំចេញ",
    },
  },
  eudr: {
    equipment: {
      vi: "Cổng QR EUDR · Bản đồ GIS 434 lô · Hồ sơ DDS",
      en: "EUDR QR Portal · 434-Plot GIS Map · DDS File",
      km: "QR EUDR · ផែនទី GIS 434 ឡូត៍ · DDS",
    },
    spec: {
      vi: "Lô E1 (5.14PH.01.09.010) · 17,80 ha · Vilas 1472",
      en: "Plot E1 (5.14PH.01.09.010) · 17.80 ha · Vilas 1472",
      km: "ឡូត៍ E1 (5.14PH.01.09.010) · 17,80 ha · Vilas 1472",
    },
    zoneTag: {
      vi: "BƯỚC 12 · TRUY XUẤT EUDR",
      en: "STEP 12 · EUDR TRACE",
      km: "ជំហាន 12 · តាមដាន EUDR",
    },
  },
  whisp: {
    equipment: {
      vi: "Cổng tải .geojson · Hệ thống Whisp · Bản đồ Kampong Thom",
      en: ".geojson Portal · Whisp System · Kampong Thom Map",
      km: "ច្រក .geojson · ប្រព័ន្ធ Whisp · ផែនទី Kampong Thom",
    },
    spec: {
      vi: "434/434 lô hợp lệ · 0 lỗi hình học · 0 mất rừng · Đạt EUDR 100%",
      en: "434/434 valid plots · 0 geometry errors · 0 deforestation · EUDR 100%",
      km: "434/434 ឡូត៍ត្រឹមត្រូវ · 0 កំហុស · 0 កាប់ព្រៃ · EUDR 100%",
    },
    zoneTag: {
      vi: "BƯỚC 13 · KIỂM TRA WHISP",
      en: "STEP 13 · WHISP CHECK",
      km: "ជំហាន 13 · ពិនិត្យ WHISP",
    },
  },
}

export type LatexAnimScene = ProductionAnimScene & ProductionStepMeta

export const LATEX_ANIM_SCENES: LatexAnimScene[] = [
  {
    id: "lx-dispatch",
    step: "01",
    durationMs: 6500,
    title: {
      vi: "Điều xe bồn NMCB",
      en: "Tanker Dispatch",
      km: "បញ្ជូនឡានស៊ីទែន",
    },
    caption: {
      vi: "Điều phối xe bồn từ nhà máy đến điểm giao nhận mủ nước theo lịch khai thác ngày.",
      en: "Dispatch tanker trucks from the factory to assigned field-latex pickup stations.",
      km: "បញ្ជូនឡានស៊ីទែនពីរោងចក្រទៅចំណុចទទួលទឹកកៅស៊ូ។",
    },
    equipment: {
      vi: "Hệ thống điều xe ERP · Xe bồn 15B",
      en: "ERP Dispatch · Tanker 15B",
      km: "ប្រព័ន្ធបញ្ជូន ERP · ឡានស៊ីទែន 15B",
    },
    spec: {
      vi: "Đội 4 · Điểm E4 · Cấp NH3 ổn định mủ",
      en: "Team 4 · Point E4 · NH3 stabilization",
      km: "ក្រុម 4 · ចំណុច E4 · NH3",
    },
    zoneTag: {
      vi: "BƯỚC 01 · ĐIỀU XE BỒN",
      en: "STEP 01 · TANKER DISPATCH",
      km: "ជំហាន 01 · បញ្ជូន",
    },
  },
  {
    id: "lx-intake",
    step: "02",
    durationMs: 6800,
    title: {
      vi: "Tiếp nhận, Cân & Kiểm DRC",
      en: "Intake, Weigh & DRC Check",
      km: "ទទួល ថ្លឹង & ពិនិត្យ DRC",
    },
    caption: {
      vi: "Xe bồn qua trạm cân điện tử 80T, xả mủ qua lưới lọc inox và kiểm tra hàm lượng DRC / NH3.",
      en: "Tanker crosses the 80T weighbridge, discharges through stainless mesh filters for DRC/NH3 testing.",
      km: "ឡានឆ្លងជញ្ជីង 80T ច្រោះតាមសំណាញ់អ៊ីណុក ពិនិត្យ DRC/NH3។",
    },
    equipment: {
      vi: "Trạm cân 80T · Lưới lọc inox · Thiết bị DRC",
      en: "80T Weighbridge · Mesh Filter · DRC Lab",
      km: "ជញ្ជីង 80T · តម្រង · ពិសោធន៍ DRC",
    },
    spec: {
      vi: "Quy đổi NH3 chuẩn 10% · Loại sạch tạp chất thô",
      en: "NH3 normalized to 10% · Coarse debris removed",
      km: "NH3 ស្តង់ដារ 10% · ដកកខ្វក់គ្រើម",
    },
    zoneTag: {
      vi: "BƯỚC 02 · TIẾP NHẬN & DRC",
      en: "STEP 02 · INTAKE & DRC",
      km: "ជំហាន 02 · ទទួល & DRC",
    },
  },
  {
    id: "lx-blend",
    step: "03",
    durationMs: 7000,
    title: {
      vi: "Hồ hỗn hợp H03 & Hóa chất",
      en: "Blending Tank H03 & Dosing",
      km: "អាងលាយ H03 & គីមី",
    },
    caption: {
      vi: "Đồng nhất mủ nước tại hồ hỗn hợp H03 và định lượng hóa chất theo đúng chủng loại (Meta 10%, HAS, LP152).",
      en: "Homogenize field latex in tank H03 and dose chemicals by grade (Meta 10%, HAS, LP152).",
      km: "លាយទឹកកៅស៊ូក្នុងអាង H03 និងដាក់គីមី (Meta 10%, HAS, LP152)។",
    },
    equipment: {
      vi: "Hồ hỗn hợp H03 · Cánh khuấy · Bơm định lượng",
      en: "Mixing Tank H03 · Agitator · Dosing Pumps",
      km: "អាងលាយ H03 · ម៉ាស៊ីនកូរ · ម៉ាស៊ីនបូមគីមី",
    },
    spec: {
      vi: "Meta 10% (sáng màu) · HAS & LP152 (CV50/CV60)",
      en: "Meta 10% (color) · HAS & LP152 (CV50/CV60)",
      km: "Meta 10% · HAS & LP152 (CV50/CV60)",
    },
    zoneTag: {
      vi: "BƯỚC 03 · HỒ HỖN HỢP H03",
      en: "STEP 03 · BLEND H03",
      km: "ជំហាន 03 · អាង H03",
    },
  },
  {
    id: "lx-coagulate",
    step: "04",
    durationMs: 7000,
    title: {
      vi: "Mương đánh đông Acid Formic",
      en: "Formic Acid Coagulation",
      km: "ប្រឡាយកក Acid Formic",
    },
    caption: {
      vi: "Chuyển mủ từ H03 vào mương inox ngăn vách, châm Acid Formic định mức tạo khối đông trắng đồng nhất.",
      en: "Transfer latex into partitioned stainless troughs with formic acid to form uniform white coagulum.",
      km: "បង្ហូរចូលប្រឡាយអ៊ីណុក ដាក់ Acid Formic បង្កើតដុំកៅស៊ូស។",
    },
    equipment: {
      vi: "Mương đánh đông inox · Vách ngăn · Hệ thống Acid",
      en: "Stainless Troughs · Partitions · Acid System",
      km: "ប្រឡាយអ៊ីណុក · ជញ្ជាំងខ័ណ្ឌ · ប្រព័ន្ធ Acid",
    },
    spec: {
      vi: "Acid Formic định mức · Tách serum sạch",
      en: "Metered formic acid · Clean serum separation",
      km: "Acid Formic តាមកម្រិត · បំបែកទឹកស",
    },
    zoneTag: {
      vi: "BƯỚC 04 · ĐÁNH ĐÔNG",
      en: "STEP 04 · COAGULATION",
      km: "ជំហាន 04 · កក",
    },
  },
  {
    id: "lx-crepe",
    step: "05",
    durationMs: 6800,
    title: {
      vi: "Cán kéo liên hoàn MC-1 → MC-3",
      en: "Creping Mills MC-1 to MC-3",
      km: "កិនសន្លឹក MC-1 → MC-3",
    },
    caption: {
      vi: "Khối đông đi qua tổ hợp máy cán kéo MC-1, MC-2, MC-3 để ép tách nước và kiểm soát độ dày chuẩn.",
      en: "Coagulum passes through creping mills MC-1 to MC-3 for dewatering and precision sheet thickness.",
      km: "ដុំកៅស៊ូឆ្លងកាត់ MC-1, MC-2, MC-3 ដើម្បីច្របាច់ទឹក និងវាស់កម្រាស់។",
    },
    equipment: {
      vi: "Máy cán kéo MC-1 · MC-2 · MC-3 · Thước đo dày",
      en: "Creping Mills MC-1 · MC-2 · MC-3 · Gauge",
      km: "ម៉ាស៊ីនកិន MC-1 · MC-2 · MC-3",
    },
    spec: {
      vi: "Bề dày sau MC-3 đạt chuẩn 7,5 – 10,5 mm",
      en: "Sheet thickness after MC-3: 7.5 – 10.5 mm",
      km: "កម្រាស់ក្រោយ MC-3: 7,5 – 10,5 mm",
    },
    zoneTag: {
      vi: "BƯỚC 05 · CÁN KÉO",
      en: "STEP 05 · CREPING",
      km: "ជំហាន 05 · កិនសន្លឹក",
    },
  },
  {
    id: "lx-crumb",
    step: "06",
    durationMs: 6800,
    title: {
      vi: "Băm cốm trắng & Để ráo",
      en: "White Crumb & Draining",
      km: "កិនគ្រាប់ស & សម្រក់ទឹក",
    },
    caption: {
      vi: "Tờ mủ trắng qua máy băm cốm, bơm lên sàn rung rửa sạch và để ráo nước trong thùng sấy inox.",
      en: "White crepe enters the crumbler, pumps to the vibrating screen, and drains in stainless drying boxes.",
      km: "សន្លឹកសឆ្លងកិនគ្រាប់ បូមឡើងក្រឡាញ័រ និងសម្រក់ទឹកក្នុងធុងអ៊ីណុក។",
    },
    equipment: {
      vi: "Máy băm cốm · Bơm cốm · Sàn rung · Thùng sấy inox",
      en: "Crumbler · Pump · Vibrating Screen · Stainless Box",
      km: "កិនគ្រាប់ · បូម · ក្រឡាញ័រ · ធុងអ៊ីណុក",
    },
    spec: {
      vi: "Để ráo tối đa ≤ 60 phút trước khi đẩy vào lò sấy",
      en: "Drain time ≤ 60 min before entering tunnel dryer",
      km: "សម្រក់ទឹក ≤ 60 នាទី មុនចូលឡ",
    },
    zoneTag: {
      vi: "BƯỚC 06 · BĂM CỐM & RÁO",
      en: "STEP 06 · CRUMB & DRAIN",
      km: "ជំហាន 06 · កិនគ្រាប់",
    },
  },
  {
    id: "lx-drying",
    step: "07",
    durationMs: 7200,
    title: {
      vi: "Lò sấy 18 thùng & Ép 150T",
      en: "18-Box Dryer & 150T Press",
      km: "ឡ 18 ធុង & ចុច 150T",
    },
    caption: {
      vi: "Sấy kiểm soát màu trong lò 18 thùng, làm nguội trên bàn xoay rulo, cân chính xác và ép bành 150 tấn.",
      en: "Color-controlled drying in the 18-box oven, rotary cooling, precision weighing, and 150T baling.",
      km: "សម្ងួតក្នុងឡ 18 ធុង ត្រជាក់លើតុបង្វិល ថ្លឹង និងចុច 150T។",
    },
    equipment: {
      vi: "Lò sấy 18 thùng · Bàn xoay inox · Máy ép 150T",
      en: "18-Box Dryer · Cooling Table · 150T Press",
      km: "ឡ 18 ធុង · តុត្រជាក់ · ចុច 150T",
    },
    spec: {
      vi: "Bành 35/33,33 kg (±20 g) · 20 kg (±10 g) · ≤ 45°C",
      en: "35/33.33 kg (±20 g) · 20 kg (±10 g) · ≤ 45°C",
      km: "35/33,33 kg (±20 g) · 20 kg (±10 g) · ≤ 45°C",
    },
    zoneTag: {
      vi: "BƯỚC 07 · LÒ SẤY & ÉP",
      en: "STEP 07 · DRY & PRESS",
      km: "ជំហាន 07 · សម្ងួត & ចុច",
    },
  },
  {
    id: "lx-qc",
    step: "08",
    durationMs: 6800,
    title: {
      vi: "Dò KL, Kiểm màu & Bọc PE",
      en: "Detect, Color QC & PE Wrap",
      km: "រកលោហៈ ពិនិត្យពណ៌ & PE",
    },
    caption: {
      vi: "Kiểm tra dò kim loại 100%, cắt kiểm tra 10%, lấy mẫu đo màu Lovibond / Po-Mo rồi bọc PE đúng quy cách.",
      en: "100% metal detection, 10% cut check, Lovibond color / Po-Mo sampling, and specification PE wrap.",
      km: "រកលោហៈ 100% កាត់ 10% ពិនិត្យពណ៌ Lovibond / Po-Mo និងរុំ PE។",
    },
    equipment: {
      vi: "Máy dò KL 100% · KCS Lovibond · Bọc màng PE",
      en: "100% Metal Detector · Lovibond QC · PE Wrapper",
      km: "រកលោហៈ 100% · Lovibond · រុំ PE",
    },
    spec: {
      vi: "Đạt chuẩn CSRL / CSR3L / CV50 / CV60 · Vilas 1472",
      en: "Meets CSRL / CSR3L / CV50 / CV60 · Vilas 1472",
      km: "ស្តង់ដារ CSRL / CSR3L / CV50 / CV60 · Vilas 1472",
    },
    zoneTag: {
      vi: "BƯỚC 08 · KIỂM TRA & BỌC PE",
      en: "STEP 08 · QC & WRAP",
      km: "ជំហាន 08 · ពិនិត្យ & PE",
    },
  },
  {
    id: "lx-warehouse",
    step: "09",
    durationMs: 6500,
    title: {
      vi: "Dán QR & Xếp kho TP",
      en: "QR Label & Warehouse",
      km: "បិទ QR & ឃ្លាំង TP",
    },
    caption: {
      vi: "Đóng kiện pallet 14/15/24 bành hoặc kiện tiêu chuẩn 36/60 bành, dán tem QR vòng đời và nhập kho thành phẩm.",
      en: "Stack pallets per spec, apply lifecycle QR labels, and move finished goods into the warehouse.",
      km: "រៀបប៉ាឡែត បិទស្លាក QR និងដឹកចូលឃ្លាំងផលិតផល។",
    },
    equipment: {
      vi: "Trạm dán nhãn QR · Xe nâng · Kho thành phẩm",
      en: "QR Label Station · Forklift · Warehouse",
      km: "ស្ថានីយ QR · ឡានលើក · ឃ្លាំង TP",
    },
    spec: {
      vi: "Lô mẫu CSR3L · 2045CS/26 · 36 bành × 35 kg",
      en: "Sample CSR3L · 2045CS/26 · 36 × 35 kg bales",
      km: "គំរូ CSR3L · 2045CS/26 · 36 × 35 kg",
    },
    zoneTag: {
      vi: "BƯỚC 09 · KHO TP",
      en: "STEP 09 · WAREHOUSE",
      km: "ជំហាន 09 · ឃ្លាំង TP",
    },
  },
  {
    id: "lx-eudr",
    step: "10",
    durationMs: 7800,
    title: {
      vi: "Xuất hàng & Truy xuất EUDR",
      en: "Export & EUDR Traceability",
      km: "នាំចេញ & តាមដាន EUDR",
    },
    caption: {
      vi: "Mỗi kiện CSR3L / CV50 / CV60 mang mã QR truy xuất ngược về lô vườn mủ nước và chứng nhận phòng Lab.",
      en: "Each CSR3L / CV50 / CV60 pallet carries an EUDR QR linking back to the latex plot and lab dossier.",
      km: "ប៉ាឡែតនីមួយៗមាន QR តាមដានដល់ឡូត៍ទឹកកៅស៊ូ និងវិញ្ញាបនបត្រ Lab។",
    },
    equipment: {
      vi: "Cổng QR EUDR · Bản đồ GIS · Container xuất khẩu",
      en: "EUDR QR Portal · GIS Map · Export Container",
      km: "QR EUDR · ផែនទី GIS · កុងតឺន័រ",
    },
    spec: {
      vi: "Đội 4 · Điểm E4 · Lô 08B · 19,2 ha · Vilas 1472",
      en: "Team 4 · Point E4 · Plot 08B · 19.2 ha · Vilas 1472",
      km: "ក្រុម 4 · E4 · ឡូត៍ 08B · 19,2 ha · Vilas 1472",
    },
    zoneTag: {
      vi: "BƯỚC 10 · XUẤT & EUDR",
      en: "STEP 10 · EXPORT & EUDR",
      km: "ជំហាន 10 · នាំចេញ & EUDR",
    },
  },
]
