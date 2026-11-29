'use client';

import { useRef, useState, type KeyboardEvent } from 'react';
import {
  DEFAULT_AISLE_CLEAR_M,
  DEFAULT_BOOTH_SPACING_M,
  type CurrencyCode,
  type StudioSettings,
  type StudioSettingsPatch,
} from '../../../../supabase/functions/_shared/plan-editor';
import type { BackendSession } from '@/lib/backend-session';
import { compressedLogoUrl } from '../lib/logo-image';
import { AccountTeamPanel } from './account-team-panel';
import { CURRENCY_OPTIONS } from './settings-page';

type TeamField = 'companyName' | 'quoteContact' | 'currency' | 'defaultUnit' | 'defaultAisleClearM' | 'defaultBoothSpacingM';

/**
 * 账户弹窗的一级「团队」分区（2026-11-22 用户拍板，按 11-18 对标结论「不把成员管理搬进设置页」落）：
 * 成员名单 + 团队默认 + 删除团队，三块都在这里；设置里只留个人与本方案。
 * 报价抬头拆成两半：本方案覆盖行在设置的「本方案」页，团队默认行在这里——
 * 同一块抬头此前两种作用域混在一页，来源徽标和输入框谁覆盖谁都看不清。
 *
 * 2026-11-29 用户拍板 B 方案：默认态显示文本，点一下才变控件。原先 7 个字段各占一行
 * 「标签 / 11px 提示 / 控件」三层竖叠，一页 1000px 只为 5 个值；现在 label 左、值右、
 * 两列排布，默认值写进值本身（默认 2.4 m / 人民币（默认）），不再额外占一行小字。
 */
export function TeamSection({
  controller,
  studioId,
  studioName,
  owner,
  signedIn,
  studioSettings,
  studioStatus,
  studioError,
  onSaveStudioSettings,
  onStudioRenamed,
  onDeleteStudio,
}: {
  controller: BackendSession;
  /** 左栏当前选中的团队：成员名单与默认跟着这个上下文走，不再自己按项目/记忆猜。 */
  studioId: string;
  studioName?: string;
  owner: boolean;
  signedIn: boolean;
  studioSettings: StudioSettings | null;
  studioStatus: 'idle' | 'loading' | 'ready' | 'error' | 'signed-out';
  studioError?: string;
  onSaveStudioSettings?: (patch: StudioSettingsPatch) => Promise<void>;
  onStudioRenamed?(studioId: string, name: string): void;
  onDeleteStudio?: () => void;
}): JSX.Element {
  const [teamDraft, setTeamDraft] = useState<StudioSettingsPatch>({});
  const [teamMessage, setTeamMessage] = useState('');
  /** 当前展开成控件的字段；草稿是唯一真值，展开态只是显示模式。 */
  const [editing, setEditing] = useState<TeamField | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const patch = (next: StudioSettingsPatch) => setTeamDraft(state => ({ ...state, ...next }));
  const close = () => setEditing(null);
  const revert = (key: TeamField) => setTeamDraft(state => {
    if (!(key in state)) return state;
    const next = { ...state };
    delete next[key];
    return next;
  });
  /** Enter 提交进草稿，Esc 撤回这一项；失焦等同提交——都没有直接落库，落库还是「保存」。 */
  const keyHandler = (key: TeamField) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      close();
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      revert(key);
      close();
    }
  };

  /** 草稿里有这个键就用草稿（含显式清空成 null），否则回落到服务端值。 */
  const company = ('companyName' in teamDraft ? teamDraft.companyName : studioSettings?.companyName) ?? '';
  const contact = ('quoteContact' in teamDraft ? teamDraft.quoteContact : studioSettings?.quoteContact) ?? '';
  const currency = ('currency' in teamDraft ? teamDraft.currency : studioSettings?.currency) ?? null;
  const unit = ('defaultUnit' in teamDraft ? teamDraft.defaultUnit : studioSettings?.defaultUnit) ?? null;
  const aisle = ('defaultAisleClearM' in teamDraft ? teamDraft.defaultAisleClearM : studioSettings?.defaultAisleClearM) ?? null;
  const booth = ('defaultBoothSpacingM' in teamDraft ? teamDraft.defaultBoothSpacingM : studioSettings?.defaultBoothSpacingM) ?? null;
  const logo = ('logoUrl' in teamDraft ? teamDraft.logoUrl : studioSettings?.logoUrl) ?? '';
  const currencyLabel = currency
    ? CURRENCY_OPTIONS.find(option => option.value === currency)?.label ?? currency
    : '人民币（默认）';

  const saveTeam = async (patchValue: StudioSettingsPatch) => {
    if (!onSaveStudioSettings) return;
    setTeamMessage('');
    try {
      await onSaveStudioSettings(patchValue);
      setTeamDraft({});
      setTeamMessage('已保存，旧方案不变。');
    } catch (error) {
      setTeamMessage(error instanceof Error ? error.message : '团队默认没有写上。');
    }
  };

  /** 标志按显示尺寸压缩后入草稿：80,000 字符上限由 compressedLogoUrl 自己卡，不再按文件字节拦。 */
  const applyLogo = async (file: File) => {
    const url = await compressedLogoUrl(file);
    if (!url) {
      setTeamMessage('图片没读进来，换 PNG 或 JPG。');
      return;
    }
    setTeamMessage('');
    patch({ logoUrl: url });
  };

  const removeTeam = () => {
    if (!onDeleteStudio) return;
    if (!window.confirm(`删除团队「${studioName ?? ''}」？\n\n· 团队里还有项目时会拦下，先把项目移入「最近删除」\n· 删除后成员立即失去访问权，需要重新邀请`)) return;
    onDeleteStudio();
  };

  const defaultsVisible = signedIn && !!studioId;
  /** 没改动时保存按钮置灰：避免常亮一个「黑色按钮」，看着像没存上。 */
  const dirty = Object.keys(teamDraft).length > 0;
  const valueClass = (filled: boolean) => `sc-inline-value${filled ? '' : ' is-empty'}`;

  return <div className="sc-settings-main">
    <div className="sc-settings-main-head">
      <h2 id="sc-team-title">团队</h2>
    </div>
    <AccountTeamPanel controller={controller} studioId={studioId} {...(onStudioRenamed ? { onStudioRenamed } : {})} />
    {!signedIn ? <p className="sc-account-footnote">登录后可读写。</p> : null}
    {studioStatus === 'loading' ? <p className="sc-account-footnote">读取中…</p> : null}
    {studioStatus === 'error' ? <p className="sc-account-error" role="alert">{studioError || '没读到，画布不受影响。'}</p> : null}
    {signedIn && !owner && studioStatus === 'ready' ? <p className="sc-account-footnote">只读：负责人能改。</p> : null}
    {defaultsVisible ? <div className="sc-settings-group sc-inline-grid sc-team-defaults">
      <div className="sc-settings-row">
        <span className="sc-settings-row-main">
          <strong>公司名</strong>
          {editing === 'companyName'
            ? <input aria-label="公司名" type="text" autoFocus disabled={!owner} value={company} onChange={event => patch({ companyName: event.target.value })} onKeyDown={keyHandler('companyName')} onBlur={close} />
            : <button type="button" className={valueClass(!!company)} aria-label="公司名" disabled={!owner} onClick={() => setEditing('companyName')}>{company || '未填'}</button>}
        </span>
      </div>
      <div className="sc-settings-row">
        <span className="sc-settings-row-main">
          <strong>报价人</strong>
          {editing === 'quoteContact'
            ? <input aria-label="报价人" type="text" autoFocus disabled={!owner} value={contact} onChange={event => patch({ quoteContact: event.target.value })} onKeyDown={keyHandler('quoteContact')} onBlur={close} />
            : <button type="button" className={valueClass(!!contact)} aria-label="报价人" disabled={!owner} onClick={() => setEditing('quoteContact')}>{contact || '未填'}</button>}
        </span>
      </div>
      <div className="sc-settings-row">
        <span className="sc-settings-row-main">
          <strong>货币</strong>
          {editing === 'currency'
            ? <select aria-label="货币" autoFocus disabled={!owner} value={currency ?? ''} onChange={event => {
                patch({ currency: (event.target.value || null) as CurrencyCode | null });
                close();
              }} onBlur={close}>
                <option value="">默认</option>
                {CURRENCY_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            : <button type="button" className={valueClass(!!currency)} aria-label="货币" disabled={!owner} onClick={() => setEditing('currency')}>{currencyLabel}</button>}
        </span>
      </div>
      <div className="sc-settings-row">
        <span className="sc-settings-row-main">
          <strong>单位</strong>
          {editing === 'defaultUnit'
            ? <select aria-label="单位" autoFocus disabled={!owner} value={unit ?? ''} onChange={event => {
                patch({ defaultUnit: (event.target.value || null) as 'm' | 'ft' | null });
                close();
              }} onBlur={close}>
                <option value="">默认</option>
                <option value="m">米</option>
                <option value="ft">英尺</option>
              </select>
            : <button type="button" className={valueClass(!!unit)} aria-label="单位" disabled={!owner} onClick={() => setEditing('defaultUnit')}>{unit === 'ft' ? '英尺' : unit === 'm' ? '米' : '跟随个人'}</button>}
        </span>
      </div>
      <div className="sc-settings-row">
        <span className="sc-settings-row-main">
          <strong>通道净宽</strong>
          {editing === 'defaultAisleClearM'
            ? <input aria-label="通道净宽" type="number" min={0.6} max={12} step={0.1} autoFocus disabled={!owner} value={aisle ?? ''} placeholder={`${DEFAULT_AISLE_CLEAR_M}`} onChange={event => patch({ defaultAisleClearM: event.target.value === '' ? null : Number(event.target.value) })} onKeyDown={keyHandler('defaultAisleClearM')} onBlur={close} />
            : <button type="button" className={valueClass(aisle !== null)} aria-label="通道净宽" disabled={!owner} onClick={() => setEditing('defaultAisleClearM')}>{aisle !== null ? `${aisle} m` : `默认 ${DEFAULT_AISLE_CLEAR_M} m`}</button>}
        </span>
      </div>
      <div className="sc-settings-row">
        <span className="sc-settings-row-main">
          <strong>摊位间距</strong>
          {editing === 'defaultBoothSpacingM'
            ? <input aria-label="摊位间距" type="number" min={0} max={5} step={0.1} autoFocus disabled={!owner} value={booth ?? ''} placeholder={`${DEFAULT_BOOTH_SPACING_M}`} onChange={event => patch({ defaultBoothSpacingM: event.target.value === '' ? null : Number(event.target.value) })} onKeyDown={keyHandler('defaultBoothSpacingM')} onBlur={close} />
            : <button type="button" className={valueClass(booth !== null)} aria-label="摊位间距" disabled={!owner} onClick={() => setEditing('defaultBoothSpacingM')}>{booth !== null ? `${booth} m` : `默认 ${DEFAULT_BOOTH_SPACING_M} m`}</button>}
        </span>
      </div>
      <div className="sc-settings-row is-wide">
        <span className="sc-settings-row-main">
          <strong>标志</strong>
          <span className="sc-inline-logo">
            {logo ? <img src={logo} alt="团队标志" /> : <span className="sc-inline-logo-empty" aria-hidden="true" />}
            <button type="button" className="sc-settings-outline" aria-label="上传标志" disabled={!owner} onClick={() => fileRef.current?.click()}>{logo ? '替换' : '上传'}</button>
          </span>
        </span>
        <input ref={fileRef} className="sc-inline-file" type="file" accept="image/png,image/jpeg,image/webp" disabled={!owner} onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void applyLogo(file);
        }} />
      </div>
      <div className="sc-settings-row is-wide sc-inline-actions">
        <span className="sc-settings-row-main">{teamMessage ? <small role="status">{teamMessage}</small> : null}</span>
        <button type="button" className="sc-settings-outline" disabled={!owner || studioStatus === 'loading' || !dirty} onClick={() => { void saveTeam(teamDraft); }}>保存</button>
      </div>
    </div> : null}
    {owner && onDeleteStudio ? <div className="sc-settings-group sc-team-danger">
      <div className="sc-settings-row">
        <div className="sc-settings-row-main"><strong>删除团队</strong><small>先移走项目，删除后成员立即失权。</small></div>
        <button type="button" className="sc-settings-outline" aria-label={`删除团队${studioName ?? ''}`} onClick={removeTeam}>删除团队</button>
      </div>
    </div> : null}
  </div>;
}
