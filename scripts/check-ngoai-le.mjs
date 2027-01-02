// Kiểm quy tắc mủ ngoại lệ (src/lib/ngoai-le.ts). Chạy tại gốc repo: node scripts/check-ngoai-le.mjs
import { register } from "node:module"
register("./_ts-alias-hook.mjs", import.meta.url)
const { nlPickable, nlOpenKien, nlSuffix, nlBaseSuffix, nlLineOf, nlTotal } = await import("@/lib/ngoai-le")
const { suffixOfMaLo, makeNguonResolver, resolveAutoOriginCode } = await import("@/lib/lot-source")
const { dayChuyenOfLot, getLoaiBanhConfig } = await import("@/lib/product-lot-config")
const { DEFAULT_PACKAGING, resolveBocOptions } = await import("@/lib/product-packaging")
const { hangOf } = await import("@/lib/dryer/pack")
const { lotKey } = await import("@/lib/dryer/pacing")
import assert from "node:assert/strict"
const eq=(a,b,m)=>{assert.deepEqual(a,b,m);console.log("ok",m)}
const S=[{code:"m",nguon:"M",name:"Thu mua"},{code:"cs",nguon:"CS",name:"EUDR"}]
eq([nlSuffix("m","Mủ nước"),nlBaseSuffix("mNLT"),nlBaseSuffix("NLN"),nlBaseSuffix("cs")],["mNLN","m","","cs"],"hậu tố")
eq(["01NLT/27","01mNLN/27","NLT","13cs/27",null].map(nlLineOf),["Mủ tạp","Mủ nước","Mủ tạp",null,null],"dây chuyền từ mã")
eq(["01NLT/27","01mNLT/27","54m/26","12/26"].map(suffixOfMaLo),["","m","m",""],"hậu tố nguồn")
const n=makeNguonResolver(S); eq([n("mNLT"),n("NLT"),n("csNLN"),n("m")],["Thu mua","Công ty","Công ty","Thu mua"],"nguồn")
eq(resolveAutoOriginCode({nganGhiChu:"TM",maLo:"01NLT/27",suffixes:S}),"","mã nguồn gốc không theo ngăn")
eq(resolveAutoOriginCode({maLo:"01mNLT/27",suffixes:S}),"TM","thu mua")
eq([dayChuyenOfLot({ma_lo:"01NLN/27",loai_csr:"Ngoại lệ"}),dayChuyenOfLot({suffix:"mNLT",loai_csr:"Ngoại lệ"}),dayChuyenOfLot({ma_lo:"1cs/27",loai_csr:"CSRCV60"})],["Mủ nước","Mủ tạp","Mủ nước"],"dayChuyenOfLot")
eq(getLoaiBanhConfig("Ngoại lệ",35).max_per_kien,36,"36 bành/kiện")
eq(resolveBocOptions(DEFAULT_PACKAGING,"Mủ tạp","Ngoại lệ"),["Bọc trơn 0,04"],"bọc không nhãn")
eq([hangOf(lotKey("Ngoại lệ","01NLT/27")),hangOf(lotKey("CSR10","1cs/27"))],["NL","10"],"cột CSR")
const L=(maLo,num,year,suffix,A,B=0,C=0,D=0)=>({maLo,num,year,suffix,boc:"",tham:"",so:{A,B,C,D}})
const lots=[L("01NLT/27",1,"27","NLT",36,36,36,36),L("02NLT/27",2,"27","NLT",36,21),L("03NLT/27",3,"27","NLT",0),L("01mNLT/27",1,"27","mNLT",0),L("02mNLT/27",2,"27","mNLT",0),L("01NLT/28",1,"28","NLT",0)]
eq(nlPickable(lots).map(x=>x.maLo+nlOpenKien(x).kien+nlOpenKien(x).con),["02NLT/27B15","01mNLT/27A36"],"lô đầy ẩn, lô dở trước")
eq(nlTotal(lots[1]),57,"57 bành")
