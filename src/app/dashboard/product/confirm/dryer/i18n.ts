import type { Lang } from "@/app/dashboard/product/confirm/i18n";

/** Chữ màn Lò sấy. Khmer máy dịch — cần người bản ngữ duyệt. */
const T: Record<Lang, Record<string, string>> = {
  vi: {
    run: "Chạy lò", stop: "Dừng lò", resume: "Chạy tiếp", check: "Kiểm tra", out: "Ra", box: "Thùng sấy", ca: "Ca",
    kg: "KL/vỉ", banh: "bành", caPha: "Phả", ok: "Đạt", loi: "Bành lỗi", stopHere: "Lò ngưng từ thùng này", save: "Lưu",
    hu_may: "Hư máy", mat_dien: "Mất điện", cho_nl: "Chờ NL", doi_ca: "Đổi ca", khac: "Khác", held: "{k} còn {n} bành — quét lại tem", waitScan: "chờ quét lại", rescan: "quét lại", why: "Lý do dừng", needReason: "Chọn lý do",
    note: "Ghi chú", noteReq: "Nhập nội dung *", findTb: "Tìm mã / tên thiết bị", pickTb: "Chọn thiết bị hư *", noTb: "Không tìm thấy",
    doiCaHint: "Lưu xong sẽ mở Kết thúc ca.", saveToShift: "Lưu → Kết thúc ca",
    metal: "Máy dò", mauChuan: "Mẫu chuẩn", scale: "Cân", dry: "Chế độ sấy", gate: "KT thiết bị",
    cut: "Cắt kiểm tra", reweigh: "Cân lại", metalBox: "Dò kim loại", metalBanh: "Bành có kim loại",
    unsaved: "Chưa lưu — bấm Lưu, hoặc ✕ lần nữa để bỏ", other: "Lô khác", free: "chưa có kiện",
    pickKien: "Chọn kiện", wholeBox: "Cả thùng", noOtherKien: "Không còn kiện nào khác đã quét trong ca.",
    emptyOut: "{n} ra lò chưa có kiện — quét QR", emptySoon: "{n} sắp ra chưa có kiện",
    del: "Xoá kiện", delQ: "Xoá kiện quét dư? Kiện chưa có bành nào ra lò.",
    endShift: "Kết thúc ca", lastBox: "Thùng cuối của", banhOfCa: "Bành thùng {b} thuộc", nextCa: "Ca sau", kienFull: "kiện trọn", drop: "Xoá",
    missing: "{n} bành đã ra lò chưa có kiện", missingOk: "Đúng, bỏ trống {n} bành", noBox: "Ca này chưa có thùng nào ra lò.",
    closeOven: "Tắt lò (hết mùa)", closeOven2: "Bấm lần nữa để tắt lò hết mùa",
    empty: "Lò trống (đầu mùa)", firstOut: "#01 ra lò lúc", firstIn: "#01 vào lò lúc", prevCa: "Mủ trong lò của", nowCa: "Ca đang trực",
    offline: "Mất mạng", needNet: "Kết thúc ca cần có mạng", queued: "{n} thao tác chờ gửi", savedLocal: "Đã ghi trên máy, có mạng sẽ tự gửi.", loose: "{n} kiện chưa vào lò", looseHint: "Kiện của ca đang chạy tự vào lò. Kiện ca khác chờ tới ca đó. Lò tắt thì bấm Chạy lò.", sendNow: "Gửi thẳng", sendQ: "Bấm lần nữa: gửi không qua lò", delQ2: "Bấm lần nữa để xoá",
    adjust: "Bù giờ", adjBox: "Bắt đầu bù từ thùng", adjJustOut: "vừa ra", adjNext: "sắp ra", adjNow: "{n} vừa ra ngay bây giờ", adjHint: "Thùng này và các thùng sau dời theo. Thùng trước giữ nguyên.",
    cancelCa: "Huỷ ca, tắt lò", cancelCa2: "Bấm lần nữa để huỷ Ca {c}", cancelHint: "Bật nhầm ca / nhầm giờ: huỷ rồi bấm Chạy lò lại. Kiện đã quét không mất, trở lại danh sách chưa vào lò.", canceled: "Đã huỷ ca, lò tắt.",
    capRest: "Áp dụng {n} bành cho các thùng sau", capHint: "Tối đa {n}", lockIn: "khoá sau {n} phút", capDefault: "{n} bành/thùng", kienIn: "Kiện trong thùng", qcTitle: "Kiểm tra chất lượng", edited: "đã chỉnh",
    atHandover: "Lò trong lúc giao ca", keepRun: "Vẫn chạy", stopWait: "Dừng chờ ca sau", stoppedAlready: "Lò đang dừng. Ca sau nhận lò rồi bấm chạy tiếp.",
    waiting: "Chờ Ca {c} nhận lò", waitRun: "Lò vẫn chạy · đã ra {n} thùng trong lúc chờ", waitStop: "Lò đang dừng", receive: "Nhận ca {c}", receiveHint: "Kiểm tra máy móc, dụng cụ, điểm danh xong rồi nhận lò. Thùng ra trong lúc chờ thuộc ca nhận.", receiver: "Ca nhận lò", halted: "Lò trong lúc chờ", ranAll: "Chạy suốt", haltAll: "Dừng suốt", haltFrom: "Dừng từ thùng", haltHint: "Chọn khi lò đã ngưng mà chưa ai bấm Dừng. Giờ ra lò tính lại theo đó.", receiveRun: "Nhận ca và chạy tiếp", receiveOnly: "Nhận ca, chưa chạy", received: "Ca {c} đã nhận lò.",
    kienInfo: "Thông tin kiện", soLo: "Số lô", kien: "Kiện", soBanh: "Số bành", boc: "Bọc", pallet: "Loại pallet", nap: "Nắp pallet", noNap: "Không nắp", chiThi: "Số chỉ thị", tham: "Thảm", ngan: "Ngăn nguồn", scanBy: "Người quét", bocHint: "Đổi bọc / thảm áp dụng cho cả lô.", sentBanh: "Kiện đã gửi vào Thành phẩm, số bành đã khoá.", kienSaved: "Đã lưu thông tin kiện.", needNetEdit: "Sửa thông tin kiện cần có mạng.",
    sent: "Đã gửi", retry: "Tải lại", loading: "Đang tải lò…", back: "Về",
  },
  km: {
    run: "ដំណើរការ", stop: "ឈប់", resume: "បន្ត", check: "ពិនិត្យ", out: "ចេញ", box: "ធុងសម្ងួត", ca: "វេន",
    kg: "ទម្ងន់/ថាស", banh: "ដុំ", caPha: "វេនរៀប", ok: "ឆ្លង", loi: "ដុំខូច", stopHere: "ឡឈប់ពីធុងនេះ", save: "រក្សាទុក",
    hu_may: "ម៉ាស៊ីនខូច", mat_dien: "ដាច់ភ្លើង", cho_nl: "រង់ចាំវត្ថុធាតុ", doi_ca: "ប្តូរវេន", khac: "ផ្សេងៗ", held: "{k} នៅសល់ {n} ដុំ — ស្កេនស្លាកម្តងទៀត", waitScan: "រង់ចាំស្កេនម្តងទៀត", rescan: "ស្កេនម្តងទៀត", why: "មូលហេតុឈប់", needReason: "ជ្រើសមូលហេតុ",
    note: "កំណត់ចំណាំ", noteReq: "សូមបញ្ចូលខ្លឹមសារ *", findTb: "ស្វែងរកលេខ / ឈ្មោះឧបករណ៍", pickTb: "ជ្រើសឧបករណ៍ខូច *", noTb: "រកមិនឃើញ",
    doiCaHint: "រក្សាទុករួចនឹងបើកការបញ្ចប់វេន។", saveToShift: "រក្សាទុក → បញ្ចប់វេន",
    metal: "ម៉ាស៊ីនរកដែក", mauChuan: "គំរូស្តង់ដារ", scale: "ជញ្ជីង", dry: "របៀបសម្ងួត", gate: "ត្រួតពិនិត្យឧបករណ៍",
    cut: "កាត់ពិនិត្យ", reweigh: "ថ្លឹងឡើងវិញ", metalBox: "រកលោហៈ", metalBanh: "ដុំមានលោហៈ",
    unsaved: "មិនទាន់រក្សាទុក — ចុច រក្សាទុក ឬ ✕ ម្តងទៀតដើម្បីបោះបង់", other: "ឡូផ្សេង", free: "គ្មានឡាំង",
    pickKien: "ជ្រើសឡាំង", wholeBox: "ទាំងធុង", noOtherKien: "មិនមានឡាំងផ្សេងទៀតក្នុងវេននេះទេ។",
    emptyOut: "{n} ចេញឡគ្មានឡាំង — ស្កេន QR", emptySoon: "{n} ជិតចេញគ្មានឡាំង",
    del: "លុបឡាំង", delQ: "លុបឡាំងដែលស្កេនលើស? មិនទាន់មានដុំចេញឡ។",
    endShift: "បញ្ចប់វេន", lastBox: "ធុងចុងក្រោយរបស់", banhOfCa: "ដុំធុង {b} របស់", nextCa: "វេនបន្ទាប់", kienFull: "ឡាំងពេញ", drop: "លុប",
    missing: "{n} ដុំចេញឡហើយគ្មានឡាំង", missingOk: "ត្រូវហើយ ទុកទំនេរ {n} ដុំ", noBox: "វេននេះមិនទាន់មានធុងចេញឡទេ។",
    closeOven: "បិទឡ (ចប់រដូវ)", closeOven2: "ចុចម្តងទៀតដើម្បីបិទឡ",
    empty: "ឡទទេ (ដើមរដូវ)", firstOut: "#01 ចេញឡម៉ោង", firstIn: "#01 ចូលឡម៉ោង", prevCa: "ជ័រក្នុងឡរបស់", nowCa: "វេនកំពុងធ្វើការ",
    offline: "ដាច់អ៊ីនធឺណិត", needNet: "បញ្ចប់វេនត្រូវការអ៊ីនធឺណិត", queued: "{n} ប្រតិបត្តិការរង់ចាំផ្ញើ", savedLocal: "បានកត់ត្រាលើទូរស័ព្ទ នឹងផ្ញើពេលមានអ៊ីនធឺណិត។", loose: "{n} ឡាំងមិនទាន់ចូលឡ", looseHint: "ឡាំងរបស់វេនកំពុងធ្វើការចូលឡដោយស្វ័យប្រវត្តិ។ ឡាំងវេនផ្សេងរង់ចាំដល់វេននោះ។ បើឡបិទ សូមចុចដំណើរការ។", sendNow: "ផ្ញើផ្ទាល់", sendQ: "ចុចម្តងទៀត៖ ផ្ញើមិនឆ្លងឡ", delQ2: "ចុចម្តងទៀតដើម្បីលុប",
    adjust: "កែម៉ោង", adjBox: "ចាប់ផ្តើមកែពីធុង", adjJustOut: "ទើបចេញ", adjNext: "ជិតចេញ", adjNow: "{n} ទើបចេញឥឡូវនេះ", adjHint: "ធុងនេះ និងធុងបន្ទាប់ប្តូរម៉ោងតាម។ ធុងមុននៅដដែល។",
    cancelCa: "បោះបង់វេន បិទឡ", cancelCa2: "ចុចម្តងទៀតដើម្បីបោះបង់វេន {c}", cancelHint: "បើកខុសវេន / ខុសម៉ោង៖ បោះបង់រួចចុចដំណើរការម្តងទៀត។ ឡាំងដែលស្កេនហើយមិនបាត់ទេ ត្រឡប់ទៅបញ្ជីមិនទាន់ចូលឡ។", canceled: "បានបោះបង់វេន ឡបិទ។",
    capRest: "ប្រើ {n} ដុំសម្រាប់ធុងបន្ទាប់", capHint: "អតិបរមា {n}", lockIn: "ចាក់សោក្នុង {n} នាទី", capDefault: "{n} ដុំ/ធុង", kienIn: "ឡាំងក្នុងធុង", qcTitle: "ពិនិត្យគុណភាព", edited: "បានកែ",
    atHandover: "ឡពេលប្តូរវេន", keepRun: "នៅដំណើរការ", stopWait: "ឈប់រង់ចាំវេនបន្ទាប់", stoppedAlready: "ឡកំពុងឈប់។ វេនបន្ទាប់ទទួលឡរួចចុចបន្ត។",
    waiting: "រង់ចាំវេន {c} ទទួលឡ", waitRun: "ឡនៅដំណើរការ · ចេញ {n} ធុងពេលរង់ចាំ", waitStop: "ឡកំពុងឈប់", receive: "ទទួលវេន {c}", receiveHint: "ពិនិត្យម៉ាស៊ីន ឧបករណ៍ ស្រង់វត្តមានរួច ទើបទទួលឡ។ ធុងដែលចេញពេលរង់ចាំជារបស់វេនទទួល។", receiver: "វេនទទួលឡ", halted: "ឡពេលរង់ចាំ", ranAll: "ដំណើរការរហូត", haltAll: "ឈប់រហូត", haltFrom: "ឈប់ពីធុង", haltHint: "ជ្រើសពេលឡបានឈប់តែគ្មាននរណាចុចឈប់។ ម៉ោងចេញឡនឹងគណនាឡើងវិញ។", receiveRun: "ទទួលវេន ហើយបន្ត", receiveOnly: "ទទួលវេន មិនទាន់ដំណើរការ", received: "វេន {c} បានទទួលឡ។",
    kienInfo: "ព័ត៌មានឡាំង", soLo: "លេខឡូ", kien: "ឡាំង", soBanh: "ចំនួនដុំ", boc: "ស្រោម", pallet: "ប្រភេទប៉ាឡែត", nap: "គម្របប៉ាឡែត", noNap: "គ្មានគម្រប", chiThi: "លេខបញ្ជា", tham: "កម្រាល", ngan: "ផ្លង់ប្រភព", scanBy: "អ្នកស្កេន", bocHint: "ប្តូរស្រោម / កម្រាល អនុវត្តលើឡូទាំងមូល។", sentBanh: "ឡាំងបានផ្ញើហើយ ចំនួនដុំត្រូវបានចាក់សោ។", kienSaved: "បានរក្សាទុកព័ត៌មានឡាំង។", needNetEdit: "ការកែព័ត៌មានឡាំងត្រូវការអ៊ីនធឺណិត។",
    sent: "បានផ្ញើ", retry: "ផ្ទុកឡើងវិញ", loading: "កំពុងផ្ទុកឡ…", back: "ត្រឡប់",
  },
};

export type DryerText = (key: string, vars?: Record<string, string | number>) => string;
export const dryerText = (lang: Lang): DryerText => (key, vars = {}) =>
  (T[lang][key] ?? T.vi[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
