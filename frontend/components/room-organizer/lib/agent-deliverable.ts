/** 只在用户明确要求预览/暂不应用时保留草稿；普通建设请求沿用自动执行。 */
export function requestsProposalOnly(message: string): boolean {
  return /先(?:只)?(?:设计|规划|出|画|看)|(?:只|仅)(?:要|做|出|画).{0,8}(?:方案|草案|预览|分区)|(?:不要|别|暂不|先不).{0,4}(?:应用|写入|落地|执行)|预览/u.test(message);
}

/** 用户点名只做分区时，不擅自续做物料；“先分区再摆物料”仍是整版任务。 */
export function requestsZonesOnly(message: string): boolean {
  return /(?:只|仅).{0,4}(?:做|出|画|设计|规划)?分区|先.{0,4}(?:做|出|画)?分区/u.test(message)
    && !/(?:然后|再|接着).{0,8}(?:物料|摆放|布置|桌椅)/u.test(message);
}
