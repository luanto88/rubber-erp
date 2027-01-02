// Từ điển & bộ lưu trữ song ngữ Việt – Khmer cho màn "Chọn module làm việc" (mặc định Tiếng Việt).
// Đồng bộ qua CustomEvent giữa Top Header (dashboard/layout.tsx) và ModuleLauncherFallback.

export type LauncherLang = "vi" | "km"

const LAUNCHER_LANG_EVENT = "erp-launcher:lang-change"

function langStorageKey(userId?: string | null): string {
  return userId ? `erp_launcher_lang_v1:${userId}` : "erp_launcher_lang_v1:anon"
}

export function getStoredLauncherLang(userId?: string | null): LauncherLang {
  if (typeof window === "undefined") return "vi"
  try {
    return localStorage.getItem(langStorageKey(userId)) === "km" ? "km" : "vi"
  } catch {
    return "vi"
  }
}

export function setStoredLauncherLang(lang: LauncherLang, userId?: string | null) {
  if (typeof window === "undefined") return
  try {
    localStorage.setItem(langStorageKey(userId), lang)
  } catch {
    // WebView chặn storage
  }
  window.dispatchEvent(new CustomEvent<LauncherLang>(LAUNCHER_LANG_EVENT, { detail: lang }))
}

export function onLauncherLangChange(cb: (lang: LauncherLang) => void): () => void {
  if (typeof window === "undefined") return () => {}
  const handler = (ev: Event) => {
    const custom = ev as CustomEvent<LauncherLang>
    cb(custom.detail === "km" ? "km" : "vi")
  }
  window.addEventListener(LAUNCHER_LANG_EVENT, handler)
  return () => window.removeEventListener(LAUNCHER_LANG_EVENT, handler)
}

export const LAUNCHER_UI = {
  vi: {
    backToLauncher: "Chọn phân hệ",
    greetingMorning: "Chào buổi sáng",
    greetingAfternoon: "Chào buổi chiều",
    greetingEvening: "Chào buổi tối",
    defaultHeading: "Chọn module làm việc",
    heroSubtitle:
      "Không gian làm việc cá nhân · Chọn phân hệ hoặc thao tác nhanh bên dưới để bắt đầu xử lý công việc trong ca.",
    countSuffix: "phân hệ được cấp",
    searchPlaceholder: "Tìm nhanh phân hệ...",
    clearSearch: "Xóa tìm kiếm",
    customize: "Tùy chỉnh",
    done: "Xong",
    resetLayout: "Khôi phục mặc định",
    iconSizeLabel: "Kích thước icon",
    customizeHint:
      "Kéo thả hoặc bấm mũi tên để sắp xếp thứ tự thẻ · Kéo góc phải dưới của thẻ để phóng to / thu nhỏ icon.",
    openModule: "Mở phân hệ",
    unsentOne: "1 phiếu chưa gửi văn phòng",
    unsentMany: "{n} phiếu chưa gửi văn phòng",
    noModules:
      "Tài khoản của bạn hiện chưa được cấp quyền truy cập module nào. Vui lòng liên hệ quản trị viên.",
    noSearchMatch: "Không tìm thấy phân hệ nào khớp với “{q}”.",
    accountTitle: "Tài khoản & Cài đặt nhanh",
    accountDesc: "Quản lý chữ ký cá nhân, mã PIN và thiết bị đăng nhập.",
    accountBtn: "Cài đặt chữ ký & PIN",
    aiTitle: "Trợ lý AI cá nhân hóa",
    aiDesc: "Hỗ trợ tra cứu nhanh bằng chat hoặc giọng nói trong các phân hệ bạn được cấp:",
    aiBtn: "Mở Trợ lý AI",
    dragHandleTitle: "Kéo để đổi vị trí thẻ",
    moveLeftTitle: "Chuyển lên trước",
    moveRightTitle: "Chuyển ra sau",
    resizeHandleTitle: "Kéo để co giãn thẻ & chữ",
    editModeHint: "Nhấn kéo thẻ để đổi vị trí · Kéo góc dưới phải hoặc bấm +/- để co giãn thẻ & chữ",
  },
  km: {
    backToLauncher: "ជ្រើសរើសផ្នែក",
    greetingMorning: "អរុណសួស្តី",
    greetingAfternoon: "ទិវាសួស្តី",
    greetingEvening: "សាយ័ណ្ហសួស្តី",
    defaultHeading: "ជ្រើសរើសផ្នែកការងារ",
    heroSubtitle:
      "កន្លែងធ្វើការផ្ទាល់ខ្លួន · ជ្រើសរើសផ្នែក ឬសកម្មភាពរហ័សខាងក្រោមដើម្បីចាប់ផ្តើមការងារក្នុងវេន។",
    countSuffix: "ផ្នែកដែលបានអនុញ្ញាត",
    searchPlaceholder: "ស្វែងរកផ្នែករហ័ស...",
    clearSearch: "សម្អាតការស្វែងរក",
    customize: "កែសម្រួល",
    done: "រួចរាល់",
    resetLayout: "កំណត់ឡើងវិញ",
    iconSizeLabel: "ទំហំរូបតំណាង",
    customizeHint:
      "អូសទម្លាក់ ឬចុចព្រួញដើម្បីរៀបចំលំដាប់កាត · អូសជ្រុងខាងស្តាំខាងក្រោមនៃកាតដើម្បីពង្រីក/បង្រួមរូបតំណាង។",
    openModule: "បើកផ្នែក",
    unsentOne: "មាន ១ សន្លឹកមិនទាន់ផ្ញើការិយាល័យ",
    unsentMany: "មាន {n} សន្លឹកមិនទាន់ផ្ញើការិយាល័យ",
    noModules:
      "គណនីរបស់អ្នកមិនទាន់ត្រូវបានអនុញ្ញាតឱ្យចូលប្រើផ្នែកណាមួយទេ។ សូមទាក់ទងអ្នកគ្រប់គ្រង។",
    noSearchMatch: "រកមិនឃើញផ្នែកដែលត្រូវនឹង “{q}” ទេ។",
    accountTitle: "គណនី និងការកំណត់រហ័ស",
    accountDesc: "គ្រប់គ្រងហត្ថលេខាផ្ទាល់ខ្លួន លេខកូដ PIN និងឧបករណ៍ចូលប្រើ។",
    accountBtn: "កំណត់ហត្ថលេខា & PIN",
    aiTitle: "ជំនួយការ AI ផ្ទាល់ខ្លួន",
    aiDesc: "ជួយស្វែងរកទិន្នន័យរហ័សតាមសារ ឬសំឡេងក្នុងផ្នែកដែលអ្នកមានសិទ្ធិ៖",
    aiBtn: "បើកជំនួយការ AI",
    dragHandleTitle: "អូសដើម្បីប្តូរទីតាំងកាត",
    moveLeftTitle: "រំកិលទៅមុខ",
    moveRightTitle: "រំកិលទៅក្រោយ",
    resizeHandleTitle: "អូសដើម្បីពង្រីក/បង្រួមកាត និងអក្សរ",
    editModeHint: "អូសកាតដើម្បីប្តូរទីតាំង · អូសជ្រុងខាងស្តាំក្រោម ឬចុច +/- ដើម្បីកែទំហំ",
  },
} as const

export type ModuleKmCopy = {
  label: string
  group: string
  description: string
  quickActions: Record<string, string>
}

export const MODULE_KM_TRANSLATIONS: Record<string, ModuleKmCopy> = {
  "/dashboard/dispatch": {
    label: "ចាត់ចែងយានយន្ត",
    group: "ប្រមូលទិញ & ដឹកជញ្ជូន",
    description: "ចាត់ចែងរថយន្ត ជើងដឹកជញ្ជូន និងទីតាំងប្រគល់ទទួល",
    quickActions: { "Lập bảng phân xe": "បង្កើតតារាងចាត់រថយន្ត" },
  },
  "/dashboard/output": {
    label: "ទិន្នផលជ័រ",
    group: "វត្ថុធាតុដើម",
    description: "ទទួលជ័រស្រស់ DRC និងសរុបបរិមាណស្ងួត",
    quickActions: { "Upload file": "បញ្ចូលឯកសារ", "Thêm mới": "បន្ថែមថ្មី" },
  },
  "/dashboard/storage": {
    label: "ឃ្លាំងវត្ថុធាតុដើម",
    group: "វត្ថុធាតុដើម",
    description: "បន្ទប់ស្តុកជ័រកក និងអាងល្បាយទឹកជ័រ",
    quickActions: { "Thêm ngăn / hồ": "បន្ថែមបន្ទប់ / អាង" },
  },
  "/dashboard/inventory": {
    label: "គ្រប់គ្រងឃ្លាំង",
    group: "សម្ភារៈ & ឃ្លាំង",
    description: "នាំចូល នាំចេញ ផ្ទេរឃ្លាំង និងស្តុកសម្ភារៈ",
    quickActions: { "Phiếu xuất kho": "ប័ណ្ណបញ្ចេញឃ្លាំង", "Tồn kho": "ស្តុកនៅសល់" },
  },
  "/dashboard/product": {
    label: "ផលិតផលសម្រេច",
    group: "ផលិតកម្ម & វេចខ្ចប់",
    description: "បញ្ចូលឡូត៍ ស្កេនបញ្ជាក់ និងរបាយការណ៍ F09/F11/F12",
    quickActions: { "Quét xác nhận": "ស្កេនបញ្ជាក់", "In nhãn lô": "បោះពុម្ពស្លាកឡូត៍", "Lò Mủ tạp": "ឡជ័រកក", "Lò Mủ nước": "ឡជ័រទឹក" },
  },
  "/dashboard/warehouse": {
    label: "ឃ្លាំងផលិតផល",
    group: "សម្ភារៈ & ឃ្លាំង",
    description: "ប្លង់ឃ្លាំង ទីតាំងកញ្ចប់ និងស្តុកផលិតផលសម្រេច",
    quickActions: { "Mở sơ đồ kho": "បើកប្លង់ឃ្លាំង" },
  },
  "/dashboard/quality": {
    label: "គុណភាព",
    group: "ពិសោធន៍ & KCS",
    description: "លទ្ធផលពិសោធន៍ KQKN និងការវិភាគសន្ទស្សន៍",
    quickActions: { "Nhập KQKN": "បញ្ចូល KQKN", "Báo cáo CL": "របាយការណ៍គុណភាព" },
  },
  "/dashboard/export": {
    label: "ការនាំចេញ",
    group: "អាជីវកម្ម & ដឹកជញ្ជូន",
    description: "បញ្ជាទិញនាំចេញ កំណត់កញ្ចប់ និងឯកសារដឹកជញ្ជូន",
    quickActions: { "Tạo đơn xuất": "បង្កើតបញ្ជាទិញនាំចេញ" },
  },
  "/dashboard/maintenance": {
    label: "ថែទាំ និងជួសជុល",
    group: "គ្រឿងចក្រ & បច្ចេកទេស",
    description: "ប្រវត្តិគ្រឿងចក្រ កាលវិភាគថែទាំ និងជួសជុល",
    quickActions: { "Tạo phiếu bảo trì": "បង្កើតសន្លឹកថែទាំ" },
  },
  "/dashboard/purchase": {
    label: "ស្នើសុំទិញសម្ភារៈ",
    group: "លទ្ធកម្ម",
    description: "បង្កើតសំណើទិញសម្ភារៈ និងតាមដានការអនុម័ត",
    quickActions: { "Tạo đề nghị mua": "បង្កើតសំណើទិញ" },
  },
  "/dashboard/process": {
    label: "ត្រួតពិនិត្យដំណើរការ",
    group: "ផលិតកម្ម & បច្ចេកទេស",
    description: "របបសម្ងួត និងវាស់រហ័ស Po, Mo, ពណ៌",
    quickActions: { "Đo nhanh chỉ tiêu": "វាស់រហ័ស", "Chế độ sấy": "របបសម្ងួត" },
  },
  "/dashboard/attendance": {
    label: "ស្រង់វត្តមាន",
    group: "បុគ្គលិក & វេនផលិតកម្ម",
    description: "ស្រង់វត្តមានវេន តារាងម៉ោងប្រចាំខែ និងសន្លឹក F02",
    quickActions: { "Điểm danh ca": "ស្រង់វត្តមានវេន" },
  },
  "/dashboard/norms": {
    label: "កម្រិតបច្ចេកទេស KTKT",
    group: "បច្ចេកទេស & សម្ភារៈ",
    description: "កម្រិតសារធាតុគីមី សម្ភារៈ និងរបាយការណ៍គំរូ 8A",
    quickActions: { "Đối soát định mức": "ផ្ទៀងផ្ទាត់កម្រិត" },
  },
  "/dashboard/kpi": {
    label: "ការងារ & KPI",
    group: "បុគ្គលិក & ប្រតិបត្តិការ",
    description: "ចាត់តាំងការងារ ត្រួតពិនិត្យ 5S និងវាយតម្លៃ KPI",
    quickActions: { "Việc của tôi": "ការងាររបស់ខ្ញុំ" },
  },
  "/dashboard/iso": {
    label: "គ្រប់គ្រង ISO",
    group: "ISO & ឯកសារ",
    description: "ឯកសារ ISO ទម្រង់បែបបទ និងការចុះហត្ថលេខាឌីជីថល",
    quickActions: { "Tạo tài liệu ISO": "បង្កើតឯកសារ ISO", "Thực hiện hồ sơ": "អនុវត្តទម្រង់" },
  },
  "/dashboard/documents": {
    label: "ឯកសារផ្ទៃក្នុង",
    group: "ISO & ឯកសារ",
    description: "រៀបចំ ដាក់ឆ្លងហត្ថលេខា និងចេញផ្សាយឯកសារ",
    quickActions: { "Soạn văn bản mới": "រៀបចំឯកសារថ្មី" },
  },
  "/dashboard/notes": {
    label: "កំណត់ចំណាំរហ័ស",
    group: "ផ្ទាល់ខ្លួន",
    description: "កត់ត្រាការងារ និងរំលឹកប្រចាំថ្ងៃ",
    quickActions: { "Tạo ghi chú": "បង្កើតកំណត់ចំណាំ" },
  },
  "/dashboard/map": {
    label: "ផែនទីឡូត៍ដាំ",
    group: "តំបន់វត្ថុធាតុដើម",
    description: "ផែនទីចម្ការកៅស៊ូ ឡូត៍ និងព័ត៌មានកូអរដោនេ",
    quickActions: { "Mở bản đồ lô": "បើកផែនទីឡូត៍" },
  },
  "/dashboard/eudr": {
    label: "EUDR / តាមដានប្រភព",
    group: "តំបន់វត្ថុធាតុដើម",
    description: "តាមដានប្រភពដើមឡូត៍ចម្ការ និងឯកសារ DDS",
    quickActions: { "Tra cứu EUDR": "ស្វែងរក EUDR" },
  },
  "/dashboard/settings": {
    label: "ការកំណត់",
    group: "ប្រព័ន្ធ",
    description: "កំណត់រចនាសម្ព័ន្ធរោងចក្រ សិទ្ធិ និងបញ្ជីឈ្មោះ",
    quickActions: { "Mở cài đặt": "បើកការកំណត់" },
  },
}
