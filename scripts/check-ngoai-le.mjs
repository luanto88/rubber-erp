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

// CSR5 và 2 dòng Mủ nước
const { isCsr5, isThuPham, csrFamily, sameMainGrade, thuPhamOf } = await import("@/lib/ngoai-le")
const { classifyTankLotGrade } = await import("@/lib/latex/f04-model")
const { applyOp } = await import("@/lib/dryer/ops")
const { f13Rows } = await import("@/lib/dryer/pacing")
const { defaultDryerConfig } = await import("@/lib/dryer/config")
eq(["CSR5","SVR5","5","CSR50","CSRL","Ngoại lệ"].map(isCsr5),[true,true,true,false,false,false],"nhận CSR5")
eq(["CSR5","Ngoại lệ","CSR3L"].map(isThuPham),[true,true,false],"thứ phẩm")
eq(["CSRL","3L","csr5","CSRCV50","CV60","CSR10"].map(csrFamily),["L","L","L","CV","CV","10"],"2 dòng L / CV")
eq([["CSRL","CSR3L"],["CSRCV60","CSRCV50"],["CSRL","CSRCV60"],["CSRL","CSR5"],["5","L"],["CSR10","CSR20"]].map(([a,b])=>sameMainGrade(a,b)),[true,true,false,false,false,false],"chính phẩm cùng dòng")
eq([thuPhamOf("CSR5","CSR3L"),thuPhamOf("CSR5","CSRCV60"),thuPhamOf("Ngoại lệ","CSRCV60"),thuPhamOf("Ngoại lệ","CSR10"),thuPhamOf("CSR5","CSR10")],[true,false,true,true,false],"thứ phẩm của thùng")
eq(dayChuyenOfLot({ma_lo:"01/27",loai_csr:"CSR5"}),"Mủ nước","CSR5 là Mủ nước")
eq([["CSRL","CSR3L"],["CSRL","CSR5"],["CSRCV60","CSRCV50"],["CSRCV60","Ngoại lệ"],["CSRL","CSRL"]].map(([a,b])=>classifyTankLotGrade({csrDuKien:a,lotCsr:b})),["chinh_pham","ha_cap","chinh_pham","ha_cap","chinh_pham"],"cân đối F04")
const C=(csr,...a)=>({...L(...a),csr})
eq(nlPickable([C("Ngoại lệ","01NLN/27",1,"27","NLN",3),C("CSR5","01/27",1,"27","",0),C("CSR5","02/27",2,"27","",0)]).map(x=>x.maLo),["01NLN/27","01/27"],"NL và CSR5 là 2 dãy riêng")
{
  const cfg=defaultDryerConfig("Mủ tạp")
  const k={id:"n1",key:"ngoại lệ|01nlt/27",lo:"01NLT",kien:"D",banh:2,manual:true,ca:"A",shiftIdx:0,scanShiftIdx:0}
  const st={shiftIdx:0,ca:"A",closed:[],splits:[],stops:[],pins:{},caps:{},dry:[{from:0,dryMs:1,pushMs:0}],t0:0,base:0,originBox:0,lockTo:0}
  const ep={boc:"Bọc trơn 0,04",bocLo:" 9A ",tham:"Mới",thamLo:"1",dai:67,ngang:33,cao:17,nhiet:46}
  const ctx={cfg,qc:{},gates:[]}
  const r=applyOp({st,kiens:[k]},{t:"pack",kienId:"n1",by:"An",ep},ctx,1000)
  eq([r.ok,r.gates.length,r.gates[0].ep.csr,r.gates[0].ep.bocLo,r.gates[0].packOnly],[true,1,"NL","9A",true],"nhập cân ép lô NL đầy")
  eq(f13Rows(r.gates,cfg),[],"cân ép NL không lên F13")
  const r2=applyOp({st,kiens:[k]},{t:"pack",kienId:"n1",by:"An",ep:{...ep,cao:18}},{...ctx,gates:r.gates},2000)
  eq([r2.gates[0].at,r2.gates[0].fix,r2.gates[0].ep.cao],[1000,2000,18],"sửa cân ép giữ giờ cũ")
  eq(applyOp({st,kiens:[{...k,manual:false}]},{t:"pack",kienId:"n1",by:"An",ep},ctx,1000).ok,false,"lô thường vẫn phải KT thiết bị")
}
