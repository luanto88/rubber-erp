import type { Lang } from "@/app/dashboard/product/confirm/i18n";

/** Chữ màn Lò sấy. Khmer máy dịch — cần người bản ngữ duyệt. */
const T: Record<Lang, Record<string, string>> = {
  vi: {
    run: "Chạy lò", stop: "Dừng lò", resume: "Chạy tiếp", check: "Kiểm tra", out: "Ra", box: "Thùng sấy", ca: "Ca",
    kg: "KL/vỉ", banh: "bành", caPha: "Phả", ok: "Đạt", loi: "Bành lỗi", stopHere: "Lò ngưng sau thùng này", save: "Lưu",
    hu_may: "Hư máy", mat_dien: "Mất điện", cho_nl: "Chờ NL", cho_ca: "Chờ giao ca", doi_ca: "Đổi ca", khac: "Khác", held: "{k} còn {n} bành — quét lại tem", waitScan: "chờ quét lại", rescan: "quét lại", why: "Lý do dừng", needReason: "Chọn lý do",
    note: "Ghi chú", noteReq: "Nhập nội dung *", findTb: "Tìm mã / tên thiết bị", pickTb: "Chọn thiết bị hư *", noTb: "Không tìm thấy",
    metal: "Máy dò", mauChuan: "Mẫu chuẩn", scale: "Cân", dry: "Chế độ sấy", gate: "KT thiết bị",
    com: "Cốm", com1: "Cứng", com2: "Vừa", com3: "Mềm",
    cut: "Cắt kiểm tra", reweigh: "Cân lại", metalBox: "Dò kim loại", metalBanh: "Bành có kim loại",
    unsaved: "Chưa lưu — bấm Lưu, hoặc ✕ lần nữa để bỏ", other: "Lô khác", free: "chưa có kiện",
    pickKien: "Chọn kiện", wholeBox: "Cả thùng", noOtherKien: "Không còn kiện nào khác đã quét trong ca.",
    emptyOut: "{n} ra lò chưa có kiện — quét QR", emptySoon: "{n} sắp ra chưa có kiện",
    del: "Xoá kiện", delQ: "Xoá kiện quét dư? Kiện chưa có bành nào ra lò.",
    endShift: "Kết thúc ca", lastBox: "Thùng cuối của", banhOfCa: "Bành thùng {b} thuộc", nextCa: "Ca sau", kienFull: "kiện trọn", drop: "Xoá",
    missing: "{n} bành đã ra lò chưa có kiện", missingOk: "Đúng, bỏ trống {n} bành", noBox: "Ca này chưa có thùng nào ra lò.",
    afterEnd: "Sau khi kết thúc ca", toNext: "Giao ca sau", swap: "Đổi ca, tắt lò", closeOven: "Ra hết thùng, tắt lò", again: "Bấm lần nữa: {x}",
    swapHint: "Chốt trọn tới thùng {b} rồi tắt lò, chạy nguội. {n} thùng mủ nằm lại trong lò, ca sau bấm Chạy lò, số thùng bắt đầu lại từ #01.", closeHint: "Dùng khi ngưng lò lâu hoặc hết mùa: mọi thùng mủ đã ra hết. Lần chạy tới là lò trống.", leftOf: "Còn {n} thùng: {list}", runCa: "Chạy lò Ca {c}", inOven: "Trong lò", hasLeft: "Còn mủ", emptyOven: "Lò trống", moc: "Mốc giờ", since: "Lò chạy từ {s} · thùng #01 ra {o}", startAt: "Lò bắt đầu chạy", startLoad: "Lò chạy, đẩy thùng #01 vào", startNote: "Giờ thật, bấm trễ thì sửa lại", firstOut: "Thùng #01 ra lò", outTurn: "Tự tính: sau 1 lượt {d}′ sấy + {s}″ xích", outLate: "Đủ 1 lượt là {t} · trễ {n}′", outEarly: "Đủ 1 lượt là {t} · sớm {n}′", outEmpty: "Tự tính: đi hết lò {n} lượt", outBefore: "Thùng #01 phải ra sau giờ lò bắt đầu chạy.", outNow: "Tới {t} đã ra {n} thùng. Thùng kế {b} ra lúc {x}.", firstCast: "Mương cán đầu", castNow: "Ghi luôn mương {m}", castFlow: "{m} vào lò từ thùng {b} lúc {x}, ra lò {o}.", raoSoon: "{m} ráo xong lúc {t}, nhưng thùng {b} vào lò lúc {x}: chưa đủ thời gian để ráo.", changeCa: "Sai ca? Về màn quét chọn lại ca.",
    savedRun: "Đã lưu {k}. Bấm Chạy lò để đưa vào lò.", more: "{k} và {n} kiện khác",
    updating: "Đang cập nhật…",
    prevCa: "Mủ trong lò của",
    offline: "Mất mạng", needNet: "Kết thúc ca cần có mạng", queued: "{n} thao tác chờ gửi", savedLocal: "Đã ghi trên máy, có mạng sẽ tự gửi.", loose: "{n} kiện chưa vào lò", looseHint: "Kiện của ca đang chạy tự vào lò. Kiện ca khác chờ tới ca đó. Lò tắt thì bấm Chạy lò.", sendNow: "Gửi thẳng", sendQ: "Bấm lần nữa: gửi không qua lò", delQ2: "Bấm lần nữa để xoá",
    push: "Thời gian xích quay", pushing: "Xích đang quay", pushFrom: "Áp dụng từ thùng {n}: 1 thùng = {d}′ sấy + {s} giây xích.", sec: "giây", adjNow: "{n} vừa ra NGAY BÂY GIỜ", adjHint: "App lệch với lò thật thì bấm đúng lúc thùng ra. Các thùng sau dời theo.",
    cancelCa: "Huỷ ca, tắt lò", cancelCa2: "Bấm lần nữa để huỷ Ca {c}", cancelOut: "Huỷ ca, không lưu F05", cancelOut2: "Bấm lần nữa: bỏ {n} thùng đã ra, không có trong F05", cancelHint: "Bật nhầm ca / nhầm giờ: huỷ rồi bấm Chạy lò lại. Kiện đã quét không mất, trở lại danh sách chưa vào lò.", canceled: "Đã huỷ ca, lò tắt.",
    capRest: "Áp dụng {n} bành cho các thùng sau", capHint: "Tối đa {n}", lockIn: "khoá sau {n} phút", capDefault: "{n} bành/thùng", kienIn: "Kiện trong thùng", qcTitle: "Kiểm tra chất lượng", edited: "đã chỉnh",
    atHandover: "Lò trong lúc giao ca", keepRun: "Vẫn chạy", stopWait: "Dừng chờ ca sau", stoppedAlready: "Lò đang dừng. Ca sau nhận lò rồi bấm chạy tiếp.",
    waiting: "Chờ Ca {c} nhận lò", waitRun: "Lò vẫn chạy · đã ra {n} thùng trong lúc chờ", waitStop: "Lò đang dừng", receive: "Nhận ca {c}", receiveHint: "Kiểm tra máy móc, dụng cụ, điểm danh xong rồi nhận lò. Thùng ra trong lúc chờ thuộc ca nhận.", receiver: "Ca nhận lò", halted: "Lò trong lúc chờ", ranAll: "Chạy suốt", haltAll: "Ngưng, chưa thùng nào ra", haltFrom: "Hoặc ngưng sau khi thùng này ra", haltHint: "Chọn khi lò đã ngưng mà chưa ai bấm Dừng. Thùng chưa ra quay lại trong lò.", haltNext: "Chạy tiếp bây giờ thì {n} ra lúc {t}.", receiveRun: "Nhận ca và chạy tiếp", receiveOnly: "Nhận ca, lò vẫn dừng", received: "Ca {c} đã nhận lò.",
    kienInfo: "Thông tin kiện", soLo: "Số lô", kien: "Kiện", soBanh: "Số bành", boc: "Bọc", pallet: "Loại pallet", nap: "Nắp pallet", noNap: "Không nắp", chiThi: "Số chỉ thị", tham: "Thảm", ngan: "Ngăn nguồn", scanBy: "Người quét", bocHint: "Đổi bọc / thảm áp dụng cho cả lô.", sentBanh: "Kiện đã gửi vào Thành phẩm, số bành đã khoá.", kienSaved: "Đã lưu thông tin kiện.", needNetEdit: "Sửa thông tin kiện cần có mạng.",
    power: "Có điện lại", pwRan: "Đã sấy", pwOff: "Cúp điện", pwSum: "Tổng", pwReady: "Thùng {n} đã đủ thời gian. Bấm cho ra lò bằng tay trên máy rồi bấm nút dưới.", pwDone: "{n} đã ra lò, chạy tiếp", pwLeft: "Thùng {n} còn {t} nữa mới đủ. Bộ đếm của máy đã về 0: tới giờ phải bấm cho ra bằng tay.", pwNow: "{n} đã đủ giờ — có điện thì cho ra bằng tay", pwHand: "Bấm tay cho {n} ra sau", voidBox: "Thùng trống",
    viewOnly: "Chỉ xem — người trực ca {c}, Giám đốc / Phó giám đốc nhà máy, quản trị viên mới thao tác được",
    sent: "Đã gửi", retry: "Tải lại", loading: "Đang tải lò…", back: "Về",
    samples: "Mẫu nóng", lastSample: "Mẫu gần nhất", sampleNo: "mẫu {n}", planned: "thùng dự kiến", wrote: "người đo ghi #{n}", noSample: "Ca này chưa đo mẫu nào.",
    gateEdit: "Sửa KT thiết bị", tabTb: "1. Thiết bị", tabEp: "2. Cân ép, bao gói", toPack: "Tiếp: Cân ép, bao gói", nhietEp: "Nhiệt độ trước ép", maxTemp: "Điền sẵn, đo rồi chỉnh. Không quá {n}°", cao: "Chiều cao (cm)", caoNote: "Điền sẵn, đo rồi chỉnh. Yêu cầu: {n} ±0,5", daiNgang: "Dài × ngang (cm)", dai: "Dài", ngang: "Ngang", bocLo: "Số lô bọc", thamLo: "Số lô thảm", lotReq: "Nhập số lô *", noKind: "Kiện chưa ghi loại", miss_bocLo: "Chưa nhập số lô bọc.", miss_thamLo: "Chưa nhập số lô thảm.", miss_nhiet: "Chưa nhập nhiệt độ trước ép.", miss_size: "Kích thước bành không hợp lệ.", 
    lineTap: "Lò Mủ tạp", lineNuoc: "Lò Mủ nước", hoNguon: "Hồ nguồn", trough: "Cán mương", troughNow: "Đang cán", troughNone: "Chưa ghi mương", troughNext: "Mương kế", troughEdit: "Sửa mương đã cán", troughAt: "Giờ cán", mu: "Mủ đông", mu1: "Vừa", mu2: "Mềm", mu3: "Cháo", mu4: "Cứng", rao: "Để ráo", raoRange: "{a}–{b} phút", troughFrom: "Vào lò từ thùng {n} ({t})", troughDone: "Đã cán", troughEmpty: "Không còn mương nào chờ cán: chưa có hồ đang sản xuất, hoặc đã ghi hết.", troughDel: "Xoá lần ghi này", troughSaved: "Đã ghi {n}.", muong: "Mương", noTrough: "{n} thùng chưa có mương, cột mương trên phiếu F06 sẽ trống.",
  },
  km: {
    run: "ដំណើរការ", stop: "ឈប់", resume: "បន្ត", check: "ពិនិត្យ", out: "ចេញ", box: "ធុងសម្ងួត", ca: "វេន",
    kg: "ទម្ងន់/ថាស", banh: "ដុំ", caPha: "វេនរៀប", ok: "ឆ្លង", loi: "ដុំខូច", stopHere: "ឡឈប់ក្រោយធុងនេះចេញ", save: "រក្សាទុក",
    hu_may: "ម៉ាស៊ីនខូច", mat_dien: "ដាច់ភ្លើង", cho_nl: "រង់ចាំវត្ថុធាតុ", cho_ca: "រង់ចាំប្រគល់វេន", doi_ca: "ប្តូរវេន", khac: "ផ្សេងៗ", held: "{k} នៅសល់ {n} ដុំ — ស្កេនស្លាកម្តងទៀត", waitScan: "រង់ចាំស្កេនម្តងទៀត", rescan: "ស្កេនម្តងទៀត", why: "មូលហេតុឈប់", needReason: "ជ្រើសមូលហេតុ",
    note: "កំណត់ចំណាំ", noteReq: "សូមបញ្ចូលខ្លឹមសារ *", findTb: "ស្វែងរកលេខ / ឈ្មោះឧបករណ៍", pickTb: "ជ្រើសឧបករណ៍ខូច *", noTb: "រកមិនឃើញ",
    metal: "ម៉ាស៊ីនរកដែក", mauChuan: "គំរូស្តង់ដារ", scale: "ជញ្ជីង", dry: "របៀបសម្ងួត", gate: "ត្រួតពិនិត្យឧបករណ៍",
    com: "ជ័រជិញ្ច្រាំ", com1: "រឹង", com2: "មធ្យម", com3: "ទន់",
    cut: "កាត់ពិនិត្យ", reweigh: "ថ្លឹងឡើងវិញ", metalBox: "រកលោហៈ", metalBanh: "ដុំមានលោហៈ",
    unsaved: "មិនទាន់រក្សាទុក — ចុច រក្សាទុក ឬ ✕ ម្តងទៀតដើម្បីបោះបង់", other: "ឡូផ្សេង", free: "គ្មានឡាំង",
    pickKien: "ជ្រើសឡាំង", wholeBox: "ទាំងធុង", noOtherKien: "មិនមានឡាំងផ្សេងទៀតក្នុងវេននេះទេ។",
    emptyOut: "{n} ចេញឡគ្មានឡាំង — ស្កេន QR", emptySoon: "{n} ជិតចេញគ្មានឡាំង",
    del: "លុបឡាំង", delQ: "លុបឡាំងដែលស្កេនលើស? មិនទាន់មានដុំចេញឡ។",
    endShift: "បញ្ចប់វេន", lastBox: "ធុងចុងក្រោយរបស់", banhOfCa: "ដុំធុង {b} របស់", nextCa: "វេនបន្ទាប់", kienFull: "ឡាំងពេញ", drop: "លុប",
    missing: "{n} ដុំចេញឡហើយគ្មានឡាំង", missingOk: "ត្រូវហើយ ទុកទំនេរ {n} ដុំ", noBox: "វេននេះមិនទាន់មានធុងចេញឡទេ។",
    afterEnd: "ក្រោយបញ្ចប់វេន", toNext: "ប្រគល់វេនបន្ទាប់", swap: "ប្តូរវេន បិទឡ", closeOven: "ធុងចេញអស់ បិទឡ", again: "ចុចម្តងទៀត៖ {x}",
    swapHint: "បញ្ចប់ត្រឹមធុង {b} រួចបិទឡ ឱ្យត្រជាក់។ ជ័រ {n} ធុងនៅក្នុងឡ វេនបន្ទាប់ចុចដំណើរការ លេខធុងចាប់ផ្តើមពី #01 វិញ។", closeHint: "ប្រើពេលឈប់ឡយូរ ឬចប់រដូវ៖ ធុងជ័រចេញអស់ហើយ។ ពេលដំណើរការលើកក្រោយ ឡទទេ។", leftOf: "នៅសល់ {n} ធុង៖ {list}", runCa: "ដំណើរការ វេន {c}", inOven: "ក្នុងឡ", hasLeft: "នៅមានជ័រ", emptyOven: "ឡទទេ", moc: "ម៉ោងសំខាន់", since: "ឡដំណើរការពី {s} · ធុង #01 ចេញ {o}", startAt: "ឡចាប់ផ្តើមដំណើរការ", startLoad: "ឡដំណើរការ រុញធុង #01 ចូល", startNote: "ម៉ោងពិត ចុចយឺតសូមកែ", firstOut: "ធុង #01 ចេញពីឡ", outTurn: "គណនាស្វ័យប្រវត្តិ៖ សម្ងួត {d}′ + ច្រវាក់ {s}″", outLate: "គ្រប់ 1 ជុំគឺ {t} · យឺត {n}′", outEarly: "គ្រប់ 1 ជុំគឺ {t} · លឿន {n}′", outEmpty: "គណនាស្វ័យប្រវត្តិ៖ {n} ជុំ", outBefore: "ធុង #01 ត្រូវចេញក្រោយម៉ោងឡចាប់ផ្តើម។", outNow: "ដល់ {t} ចេញបាន {n} ធុង។ ធុងបន្ទាប់ {b} ចេញម៉ោង {x}។", firstCast: "ប្រឡាយកិនដំបូង", castNow: "កត់ប្រឡាយ {m} ភ្លាម", castFlow: "{m} ចូលឡចាប់ពីធុង {b} ម៉ោង {x} ចេញម៉ោង {o}។", raoSoon: "{m} សម្រក់ទឹករួចម៉ោង {t} តែធុង {b} ចូលឡម៉ោង {x}៖ មិនទាន់គ្រប់ពេល។", changeCa: "ខុសវេន? ត្រឡប់ទៅទំព័រស្កេន ជ្រើសវេនម្តងទៀត។",
    savedRun: "បានរក្សាទុក {k}។ ចុចដំណើរការដើម្បីដាក់ចូលឡ។", more: "{k} និង {n} ឡាំងទៀត",
    updating: "កំពុងធ្វើបច្ចុប្បន្នភាព…",
    prevCa: "ជ័រក្នុងឡរបស់",
    offline: "ដាច់អ៊ីនធឺណិត", needNet: "បញ្ចប់វេនត្រូវការអ៊ីនធឺណិត", queued: "{n} ប្រតិបត្តិការរង់ចាំផ្ញើ", savedLocal: "បានកត់ត្រាលើទូរស័ព្ទ នឹងផ្ញើពេលមានអ៊ីនធឺណិត។", loose: "{n} ឡាំងមិនទាន់ចូលឡ", looseHint: "ឡាំងរបស់វេនកំពុងធ្វើការចូលឡដោយស្វ័យប្រវត្តិ។ ឡាំងវេនផ្សេងរង់ចាំដល់វេននោះ។ បើឡបិទ សូមចុចដំណើរការ។", sendNow: "ផ្ញើផ្ទាល់", sendQ: "ចុចម្តងទៀត៖ ផ្ញើមិនឆ្លងឡ", delQ2: "ចុចម្តងទៀតដើម្បីលុប",
    push: "រយៈពេលច្រវាក់វិល", pushing: "ច្រវាក់កំពុងវិល", pushFrom: "ចាប់ពីធុង {n}៖ 1 ធុង = សម្ងួត {d}′ + ច្រវាក់ {s} វិនាទី។", sec: "វិនាទី", adjNow: "{n} ទើបចេញឥឡូវនេះ", adjHint: "បើកម្មវិធីខុសពីឡពិត សូមចុចពេលធុងចេញ។ ធុងបន្ទាប់ប្តូរម៉ោងតាម។",
    cancelCa: "បោះបង់វេន បិទឡ", cancelCa2: "ចុចម្តងទៀតដើម្បីបោះបង់វេន {c}", cancelOut: "បោះបង់វេន មិនរក្សា F05", cancelOut2: "ចុចម្តងទៀត៖ បោះបង់ {n} ធុងដែលចេញហើយ មិនមានក្នុង F05", cancelHint: "បើកខុសវេន / ខុសម៉ោង៖ បោះបង់រួចចុចដំណើរការម្តងទៀត។ ឡាំងដែលស្កេនហើយមិនបាត់ទេ ត្រឡប់ទៅបញ្ជីមិនទាន់ចូលឡ។", canceled: "បានបោះបង់វេន ឡបិទ។",
    capRest: "ប្រើ {n} ដុំសម្រាប់ធុងបន្ទាប់", capHint: "អតិបរមា {n}", lockIn: "ចាក់សោក្នុង {n} នាទី", capDefault: "{n} ដុំ/ធុង", kienIn: "ឡាំងក្នុងធុង", qcTitle: "ពិនិត្យគុណភាព", edited: "បានកែ",
    atHandover: "ឡពេលប្តូរវេន", keepRun: "នៅដំណើរការ", stopWait: "ឈប់រង់ចាំវេនបន្ទាប់", stoppedAlready: "ឡកំពុងឈប់។ វេនបន្ទាប់ទទួលឡរួចចុចបន្ត។",
    waiting: "រង់ចាំវេន {c} ទទួលឡ", waitRun: "ឡនៅដំណើរការ · ចេញ {n} ធុងពេលរង់ចាំ", waitStop: "ឡកំពុងឈប់", receive: "ទទួលវេន {c}", receiveHint: "ពិនិត្យម៉ាស៊ីន ឧបករណ៍ ស្រង់វត្តមានរួច ទើបទទួលឡ។ ធុងដែលចេញពេលរង់ចាំជារបស់វេនទទួល។", receiver: "វេនទទួលឡ", halted: "ឡពេលរង់ចាំ", ranAll: "ដំណើរការរហូត", haltAll: "ឈប់ មិនទាន់មានធុងចេញ", haltFrom: "ឬឈប់ក្រោយធុងនេះចេញ", haltHint: "ជ្រើសពេលឡបានឈប់តែគ្មាននរណាចុចឈប់។ ធុងដែលមិនទាន់ចេញត្រឡប់ទៅក្នុងឡវិញ។", haltNext: "បើបន្តឥឡូវ {n} នឹងចេញម៉ោង {t}។", receiveRun: "ទទួលវេន ហើយបន្ត", receiveOnly: "ទទួលវេន ឡនៅតែឈប់", received: "វេន {c} បានទទួលឡ។",
    kienInfo: "ព័ត៌មានឡាំង", soLo: "លេខឡូ", kien: "ឡាំង", soBanh: "ចំនួនដុំ", boc: "ស្រោម", pallet: "ប្រភេទប៉ាឡែត", nap: "គម្របប៉ាឡែត", noNap: "គ្មានគម្រប", chiThi: "លេខបញ្ជា", tham: "កម្រាល", ngan: "ផ្លង់ប្រភព", scanBy: "អ្នកស្កេន", bocHint: "ប្តូរស្រោម / កម្រាល អនុវត្តលើឡូទាំងមូល។", sentBanh: "ឡាំងបានផ្ញើហើយ ចំនួនដុំត្រូវបានចាក់សោ។", kienSaved: "បានរក្សាទុកព័ត៌មានឡាំង។", needNetEdit: "ការកែព័ត៌មានឡាំងត្រូវការអ៊ីនធឺណិត។",
    power: "មានភ្លើងវិញ", pwRan: "បានសម្ងួត", pwOff: "ដាច់ភ្លើង", pwSum: "សរុប", pwReady: "ធុង {n} គ្រប់ពេលហើយ។ សូមចុចឱ្យចេញឡដោយដៃលើម៉ាស៊ីន រួចចុចប៊ូតុងខាងក្រោម។", pwDone: "{n} ចេញឡហើយ បន្ត", pwLeft: "ធុង {n} នៅខ្វះ {t} ទៀត។ កម្មវិធីរាប់របស់ម៉ាស៊ីនត្រឡប់ទៅ 0៖ ដល់ម៉ោងត្រូវចុចឱ្យចេញដោយដៃ។", pwNow: "{n} គ្រប់ពេលហើយ — មានភ្លើងសូមឱ្យចេញដោយដៃ", pwHand: "ចុចដៃឱ្យ {n} ចេញក្នុង", voidBox: "ធុងទទេ",
    viewOnly: "មើលប៉ុណ្ណោះ — អ្នកប្រចាំវេន {c} នាយក / នាយករងរោងចក្រ ឬអ្នកគ្រប់គ្រង ទើបអាចប្រតិបត្តិបាន",
    sent: "បានផ្ញើ", retry: "ផ្ទុកឡើងវិញ", loading: "កំពុងផ្ទុកឡ…", back: "ត្រឡប់",
    samples: "គំរូក្តៅ", lastSample: "គំរូចុងក្រោយ", sampleNo: "គំរូ {n}", planned: "ធុងប៉ាន់ស្មាន", wrote: "អ្នកវាស់កត់ #{n}", noSample: "វេននេះមិនទាន់វាស់គំរូទេ។",
    gateEdit: "កែការត្រួតពិនិត្យ", tabTb: "1. ឧបករណ៍", tabEp: "2. គាបថ្លឹង វេចខ្ចប់", toPack: "បន្ត៖ គាបថ្លឹង វេចខ្ចប់", nhietEp: "កម្ដៅមុនគាប", maxTemp: "បំពេញជាមុន សូមវាស់ហើយកែ។ មិនលើស {n}°", cao: "កម្ពស់ (cm)", caoNote: "បំពេញជាមុន សូមវាស់ហើយកែ។ តម្រូវ៖ {n} ±0,5", daiNgang: "បណ្តោយ × ទទឹង (cm)", dai: "បណ្តោយ", ngang: "ទទឹង", bocLo: "លេខឡូស្រោម", thamLo: "លេខឡូកម្រាល", lotReq: "បញ្ចូលលេខឡូ *", noKind: "ឡាំងមិនទាន់កត់ប្រភេទ", miss_bocLo: "មិនទាន់បញ្ចូលលេខឡូស្រោម។", miss_thamLo: "មិនទាន់បញ្ចូលលេខឡូកម្រាល។", miss_nhiet: "មិនទាន់បញ្ចូលកម្ដៅមុនគាប។", miss_size: "ទំហំដុំមិនត្រឹមត្រូវ។", 
    lineTap: "ឡជ័រកក", lineNuoc: "ឡជ័រទឹក", hoNguon: "អាងប្រភព", trough: "កិនប្រឡាយ", troughNow: "កំពុងកិន", troughNone: "មិនទាន់កត់ប្រឡាយ", troughNext: "ប្រឡាយបន្ទាប់", troughEdit: "កែប្រឡាយដែលបានកិន", troughAt: "ម៉ោងកិន", mu: "ជ័រកក", mu1: "មធ្យម", mu2: "ទន់", mu3: "បបរ", mu4: "រឹង", rao: "សម្រក់ទឹក", raoRange: "{a}–{b} នាទី", troughFrom: "ចូលឡចាប់ពីធុង {n} ({t})", troughDone: "បានកិន", troughEmpty: "គ្មានប្រឡាយរង់ចាំកិនទេ៖ មិនទាន់មានអាងកំពុងផលិត ឬកត់អស់ហើយ។", troughDel: "លុបការកត់នេះ", troughSaved: "បានកត់ {n}។", muong: "ប្រឡាយ", noTrough: "{n} ធុងមិនមានប្រឡាយ ជួរប្រឡាយលើ F06 នឹងទទេ។",
  },
};

export type DryerText = (key: string, vars?: Record<string, string | number>) => string;
/** Lò Mủ nước: phiếu F06 thay F05, nguồn là hồ */
export const dryerText = (lang: Lang, latex = false): DryerText => (key, vars = {}) => {
  const k = latex && key === "ngan" ? "hoNguon" : key;
  const text = T[lang][k] ?? T.vi[k] ?? k;
  return (latex ? text.replaceAll("F05", "F06") : text).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
};
