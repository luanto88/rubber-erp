/** Dựng các cảnh vào thẻ svg, trả về hàm vẽ tại mốc giây bất kỳ */
export function createHarvestPlayer(svg: SVGSVGElement): (time: number) => void

/** Xe container quẹo trái vào đường lô rồi chạy khuất (giây tính từ lúc xe vào khung) */
export function createExportPlayer(svg: SVGSVGElement): (time: number) => void
