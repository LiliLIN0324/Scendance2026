/**
 * 看图重排（2026-12-01 用户拍板做 ②「VLM 扩到能触发重排，但几何仍由引擎算，安全门不放宽」）。
 *
 * 现状：附图会随理解请求发给模型（`assistant-chat.ts` 追加 `OUTDOOR_VISION_PROMPT`），
 * 但视觉提示词的口径是「只给建议、不量尺寸」——模型回一句 ask 建议之后，工作台就停在追问，
 * 一圈下来画布没动。这里补最小的一步：**图 + 明确的改/重排要求**直接进设计路径，
 * 几何、避让、落点仍由引擎与安全门负责；模型若给了 placeSteps，逐条过门，被拒如实报。
 *
 * 刻意保持保守：必须同时出现「视觉对象」与「改动动词」，避免把普通附图提问
 * （「这张图里这是什么」）当成重排指令。
 */

/** 图里在看什么。 */
const VISUAL_NOUN = /(图片|照片|截图|现场图|这张|这图|附图|实景)/u;
/** 要改动。 */
const CHANGE_ACTION = /(重排|重新排|重做|重新设计|照着|照这张|照这个|按这张|按这个|改成|调成|布置|排一版|来一版|改一下|调整)/u;

export function isImageLedDesignRequest(message: string, imageCount: number): boolean {
  if (imageCount <= 0) return false;
  const text = message.trim();
  if (!text || text.length > 120) return false;
  return VISUAL_NOUN.test(text) && CHANGE_ACTION.test(text);
}