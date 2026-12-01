import { useEffect, useRef, useState, type CSSProperties } from 'react';

/** Keep spaces while typing; a completed edit is one plan/undo operation. Key by project + zone. */
export function ZoneEventInput({ name, value, onCommit, style }: {
  name: string; value?: string | undefined; onCommit(value: string | undefined): void; style?: CSSProperties;
}) {
  const [draft, setDraft] = useState(value ?? '');
  const last = useRef(value ?? '');
  useEffect(() => { last.current = value ?? ''; setDraft(value ?? ''); }, [value]);
  function commit() {
    const next = draft.trim();
    if (next !== last.current) { last.current = next; onCommit(next || undefined); }
    setDraft(next);
  }
  return <input aria-label={`分区「${name}」事件`} data-testid="zone-event-input" value={draft} maxLength={120}
    onChange={event => setDraft(event.target.value)} onBlur={commit}
    onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); commit(); event.currentTarget.blur(); } }}
    // 2026-12-01 夜间适配：原来完全不写背景色，暗色卡上是一枚 UA 白底黑字，最亮的一块。
    // 底色/字色/描边跟随规划面板的 CSS 变量，浅色下观感与其它输入井一致。
    style={{
      boxSizing: 'border-box',
      height: 22,
      padding: '0 6px',
      borderRadius: 6,
      border: '1px solid var(--hair, #e4e4e7)',
      background: 'var(--plan-field, #f4f5f7)',
      color: 'var(--ink, #141416)',
      font: 'inherit',
      outline: 'none',
      ...style,
    }} />;
}
