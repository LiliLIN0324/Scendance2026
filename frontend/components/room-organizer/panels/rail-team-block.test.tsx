// @vitest-environment jsdom
/**
 * 左轨成员位护栏（2026-12-05 第二十四批）。
 *
 * 为什么补：这个组件同时承担三件会被静默弄错的事——未读红数字（只有真有未读才出现、超过 9
 * 写 `9+`）、读屏名（自己的那颗是「给自己留话」，别人是「给 X 发消息」）、以及成员位为空时把
 * 原因说清楚（未登录 / 出错 / 加载中 / 没团队名），而不是假装有一个空团队。数字和标签都不会
 * 抛错，错了只有用户觉得「消息好像丢了」。
 *
 * `useTeamUnread` 与 `useAvatarLookup` 走网络 / 本机存储 / 订阅，这里换成桩；`roleLabel` 用
 * 生产实现，标签文案是契约的一部分。
 */
import { fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeamSnapshot } from '../lib/team-data';
import type { BackendSession } from '@/lib/backend-session';

const unread = vi.fn<() => Map<string, number>>();
const avatarOf = vi.fn<(userId: string) => { id: string; name: string; src: string }>();

vi.mock('../lib/team-messages', () => ({ useTeamUnread: () => unread() }));
vi.mock('./account-avatars', () => ({ useAvatarLookup: () => avatarOf }));

const { RailTeamBlock } = await import('./rail-team-block');

const controller = {} as BackendSession;

function team(overrides: Partial<TeamSnapshot> = {}): TeamSnapshot {
  return {
    userId: 'u-me',
    studioId: 's-1',
    teamName: '幕景工作室',
    members: [],
    loading: false,
    error: '',
    ...overrides,
  };
}

const owner = { userId: 'u-boss', role: 'owner' as const, displayName: '老王' };
const editor = { userId: 'u-me', role: 'editor' as const, displayName: '小丁' };

beforeEach(() => {
  unread.mockReset();
  unread.mockReturnValue(new Map());
  avatarOf.mockReset();
  avatarOf.mockImplementation((userId: string) => ({ id: userId, name: userId, src: `/a/${userId}.svg` }));
});

describe('RailTeamBlock 左轨成员位', () => {
  it('外层是带读屏名的导航区', () => {
    const { container } = render(
      <RailTeamBlock controller={controller} team={team()} onOpenChat={vi.fn()} onOpenTeam={vi.fn()} />,
    );
    const nav = container.querySelector('nav') as HTMLElement;
    expect(nav.className).toBe('sc-rail-team');
    expect(nav.getAttribute('aria-label')).toBe('团队成员');
  });

  it('每个成员一颗按钮，头像走同一套圆片类，图片对读屏隐藏', () => {
    const { container } = render(
      <RailTeamBlock controller={controller} team={team({ members: [owner, editor] })} onOpenChat={vi.fn()} onOpenTeam={vi.fn()} />,
    );
    const buttons = Array.from(container.querySelectorAll('button.sc-rail-member'));
    expect(buttons).toHaveLength(2);
    const avatar = buttons[0].querySelector('span.sc-settings-avatar') as HTMLElement;
    expect(avatar.className).toBe('sc-settings-avatar is-rail is-image');
    expect(avatar.getAttribute('aria-hidden')).toBe('true');
    const img = avatar.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('/a/u-boss.svg');
    expect(img.getAttribute('alt')).toBe('');
  });

  it('悬停提示是「名字 · 角色」，角色文案用生产 roleLabel', () => {
    const { container } = render(
      <RailTeamBlock controller={controller} team={team({ members: [owner, editor] })} onOpenChat={vi.fn()} onOpenTeam={vi.fn()} />,
    );
    const tips = Array.from(container.querySelectorAll('button.sc-rail-member')).map(b => b.getAttribute('data-tip'));
    expect(tips).toEqual(['老王 · 负责人', '小丁 · 编辑成员']);
  });

  it('没有未读时不出红数字，也不提未读', () => {
    const { container } = render(
      <RailTeamBlock controller={controller} team={team({ members: [owner] })} onOpenChat={vi.fn()} onOpenTeam={vi.fn()} />,
    );
    const button = container.querySelector('button.sc-rail-member') as HTMLElement;
    expect(container.querySelector('.sc-rail-member-badge')).toBeNull();
    expect(button.getAttribute('data-tip')).not.toContain('未读');
    expect(button.getAttribute('aria-label')).not.toContain('未读');
  });

  it('有未读时红数字与提示、读屏名三处一致', () => {
    unread.mockReturnValue(new Map([['u-boss', 3]]));
    const { container } = render(
      <RailTeamBlock controller={controller} team={team({ members: [owner] })} onOpenChat={vi.fn()} onOpenTeam={vi.fn()} />,
    );
    const badge = container.querySelector('.sc-rail-member-badge') as HTMLElement;
    expect(badge.textContent).toBe('3');
    expect(badge.getAttribute('aria-hidden')).toBe('true');
    const button = container.querySelector('button.sc-rail-member') as HTMLElement;
    expect(button.getAttribute('data-tip')).toBe('老王 · 负责人 · 3 条未读');
    expect(button.getAttribute('aria-label')).toBe('给 老王 发消息，3 条未读');
  });

  it('未读超过 9 只显示 9+，但读屏名与提示仍是真数字', () => {
    unread.mockReturnValue(new Map([['u-boss', 12]]));
    const { container } = render(
      <RailTeamBlock controller={controller} team={team({ members: [owner] })} onOpenChat={vi.fn()} onOpenTeam={vi.fn()} />,
    );
    expect(container.querySelector('.sc-rail-member-badge')?.textContent).toBe('9+');
    const button = container.querySelector('button.sc-rail-member') as HTMLElement;
    expect(button.getAttribute('data-tip')).toContain('12 条未读');
    expect(button.getAttribute('aria-label')).toContain('12 条未读');
  });

  it('边界：恰好 9 条显示 9，不加号', () => {
    unread.mockReturnValue(new Map([['u-boss', 9]]));
    const { container } = render(
      <RailTeamBlock controller={controller} team={team({ members: [owner] })} onOpenChat={vi.fn()} onOpenTeam={vi.fn()} />,
    );
    expect(container.querySelector('.sc-rail-member-badge')?.textContent).toBe('9');
  });

  it('自己的那颗读屏名是「给自己留话」，别人是「给 X 发消息」', () => {
    const { container } = render(
      <RailTeamBlock controller={controller} team={team({ members: [owner, editor] })} onOpenChat={vi.fn()} onOpenTeam={vi.fn()} />,
    );
    const labels = Array.from(container.querySelectorAll('button.sc-rail-member')).map(b => b.getAttribute('aria-label'));
    expect(labels).toEqual(['给 老王 发消息', '给自己留话']);
  });

  it('点谁就把哪个成员原对象交给 onOpenChat（自己那颗也是同一个回调）', () => {
    const onOpenChat = vi.fn();
    const { container } = render(
      <RailTeamBlock controller={controller} team={team({ members: [owner, editor] })} onOpenChat={onOpenChat} onOpenTeam={vi.fn()} />,
    );
    const buttons = Array.from(container.querySelectorAll('button.sc-rail-member'));
    fireEvent.click(buttons[1]);
    expect(onOpenChat).toHaveBeenCalledTimes(1);
    expect(onOpenChat.mock.calls[0][0]).toBe(editor);
    fireEvent.click(buttons[0]);
    expect(onOpenChat.mock.calls[1][0]).toBe(owner);
  });

  it('成员位为空时把原因说出来：未登录 / 出错 / 加载中 / 没有团队名', () => {
    const cases: Array<[Partial<TeamSnapshot>, string]> = [
      [{ userId: '' }, '登录后查看团队成员'],
      [{ userId: '', error: '网络不通' }, '登录后查看团队成员'],
      [{ error: '网络不通' }, '网络不通'],
      [{ loading: true }, '正在加载团队…'],
      [{ teamName: '' }, '团队加载中…'],
    ];
    for (const [overrides, text] of cases) {
      const { container, unmount } = render(
        <RailTeamBlock controller={controller} team={team(overrides)} onOpenChat={vi.fn()} onOpenTeam={vi.fn()} />,
      );
      const placeholder = container.querySelector('button.sc-rail-member.is-placeholder') as HTMLElement;
      expect(placeholder).not.toBeNull();
      expect(placeholder.getAttribute('data-tip')).toBe(text);
      expect(placeholder.getAttribute('aria-label')).toBe(text);
      expect(container.querySelectorAll('button.sc-rail-member:not(.is-placeholder)')).toHaveLength(0);
      unmount();
    }
  });

  it('加载中有缓存成员时不出占位颗（不为「正在加载」抹掉已有人）', () => {
    const { container } = render(
      <RailTeamBlock controller={controller} team={team({ loading: true, members: [owner] })} onOpenChat={vi.fn()} onOpenTeam={vi.fn()} />,
    );
    expect(container.querySelector('.is-placeholder')).toBeNull();
    expect(container.querySelectorAll('button.sc-rail-member')).toHaveLength(1);
  });

  it('占位颗点了是去团队页，不是发消息', () => {
    const onOpenChat = vi.fn();
    const onOpenTeam = vi.fn();
    const { container } = render(
      <RailTeamBlock controller={controller} team={team({ userId: '' })} onOpenChat={onOpenChat} onOpenTeam={onOpenTeam} />,
    );
    fireEvent.click(container.querySelector('button.is-placeholder') as HTMLElement);
    expect(onOpenTeam).toHaveBeenCalledTimes(1);
    expect(onOpenChat).not.toHaveBeenCalled();
  });

  it('占位圆片在加载时显示省略号，否则一个点；它对读屏隐藏', () => {
    const loading = render(
      <RailTeamBlock controller={controller} team={team({ loading: true })} onOpenChat={vi.fn()} onOpenTeam={vi.fn()} />,
    );
    const dot = loading.container.querySelector('.sc-rail-member.is-placeholder span') as HTMLElement;
    expect(dot.textContent).toBe('…');
    expect(dot.getAttribute('aria-hidden')).toBe('true');
    const idle = render(
      <RailTeamBlock controller={controller} team={team({ userId: '' })} onOpenChat={vi.fn()} onOpenTeam={vi.fn()} />,
    );
    expect(idle.container.querySelector('.sc-rail-member.is-placeholder span')?.textContent).toBe('·');
  });
});
