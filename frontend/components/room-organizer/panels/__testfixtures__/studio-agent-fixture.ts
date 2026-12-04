/**
 * 探针/浏览器夹具用的 Studio Agent 形状。
 *
 * 存在的理由：`frontend/scripts/local-agent-browser-probe.cjs` 过去把 `useStudioAgent()`
 * 的返回值写成一份手抄的对象字面量，产品接口每长一个成员它都不会报错，只会在真实浏览器里
 * 以 `xxx is not a function` 崩掉（2026-11-30 已发生：`discardPreviewForHistoryReview`）。
 *
 * 这里用 `ReturnType<typeof useStudioAgent>` 作为唯一真值：
 * - 产品新增/删除成员，本文件立刻 `tsc` 报错（`npm run typecheck` 就是护栏）；
 * - 探针运行时只从这份夹具取值，不再另抄一套。
 */
import type { BackendSession } from '../../../../lib/backend-session';
import { INITIAL_BRIEF } from '../../lib/creative-brief';
import type { useStudioAgent } from '../creative-studio';

export type StudioAgentFixture = NonNullable<ReturnType<typeof useStudioAgent>>;

/** 确定性空夹具：不生成、不落盘、不发网络请求；需要预览的用例自己覆盖 `generate`/`preview`。 */
export function createStudioAgentFixture(
  controller: BackendSession,
  overrides: Partial<StudioAgentFixture> = {},
): StudioAgentFixture {
  return {
    controller,
    brief: { ...INITIAL_BRIEF },
    setBrief() {},
    hasSavedBrief: false,
    chatProviders: null,
    activeProvider: 'default',
    setActiveProvider() {},
    activeModel: null,
    setActiveModel() {},
    refreshChatProviders: async () => {},
    generate: async () => {},
    busy: false,
    run: null,
    connection: '离线引导',
    notice: '',
    preview: null,
    stale: false,
    expired: false,
    recoverable: false,
    selectCandidate() {},
    applyPreview: async () => {},
    discardPreview() {},
    discardPreviewForHistoryReview: () => true,
    cancelRun: async () => {},
    exportActivity: async () => {},
    exportCloudMaterialDraft: async () => {},
    cloudMaterialDraftAvailable: false,
    candidateRequirementError: () => null,
    candidateAnnotationAdvisory: () => null,
    setCandidateInventory: () => true,
    getBoundCandidateInventory: () => undefined,
    getSessionInventory: () => undefined,
    rememberSessionInventory() {},
    canRememberSessionInventory: () => false,
    applyRecovery: null,
    applyRecoveryReview: null,
    reviewingApplyRecovery: false,
    reviewApplyRecovery: async () => {},
    acknowledgeApplyRecovery: async () => {},
    ...overrides,
  };
}
