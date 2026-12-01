import { describe, expect, it } from 'vitest';
import { agentRunRequestSchema } from '../supabase/functions/_shared/agent-contract';
import { agentUserMessage } from '../supabase/functions/_shared/agent-runner';
import { scene } from './fixtures.ts';

const base = {
  sessionId: '11111111-1111-4111-8111-111111111111',
  generation: 1,
  expectedRevision: 0,
  requestId: '22222222-2222-4222-8222-222222222222',
  localRevision: 0,
  scene: scene(),
  selectedIds: [],
  instruction: '照这张照片摆',
};

describe('A1 看图进工具循环：契约只加不改', () => {
  it('旧客户端不发 images 时解析结果与原来一致', () => {
    const parsed = agentRunRequestSchema.parse(base);
    expect(parsed.images).toBeUndefined();
    expect(parsed.executionMode).toBe('preview');
  });

  it('接受 data:image 与 https 两种图片地址', () => {
    const parsed = agentRunRequestSchema.parse({
      ...base,
      images: ['data:image/png;base64,AAAA', 'https://example.com/a.jpg'],
    });
    expect(parsed.images).toHaveLength(2);
  });

  it('拒收非图片地址与超过 4 张', () => {
    expect(agentRunRequestSchema.safeParse({ ...base, images: ['file:///tmp/a.png'] }).success).toBe(false);
    expect(agentRunRequestSchema.safeParse({ ...base, images: ['javascript:alert(1)'] }).success).toBe(false);
    expect(agentRunRequestSchema.safeParse({
      ...base,
      images: Array.from({ length: 5 }, () => 'data:image/png;base64,AAAA'),
    }).success).toBe(false);
  });
});

describe('A1 首条 user 消息的形状', () => {
  it('没有图片时逐字保持字符串载荷', () => {
    const message = agentUserMessage('{"instruction":"搬椅子"}', undefined);
    expect(message).toEqual({ role: 'user', content: '{"instruction":"搬椅子"}' });
    expect(agentUserMessage('x', [])).toEqual({ role: 'user', content: 'x' });
  });

  it('有图片时文字在前、图片在后，且文字逐字不变', () => {
    const payload = '{"instruction":"照这张照片摆"}';
    const message = agentUserMessage(payload, ['data:image/jpeg;base64,AAAA', 'https://example.com/b.png']);
    expect(message).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: payload },
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } },
        { type: 'image_url', image_url: { url: 'https://example.com/b.png' } },
      ],
    });
  });
});
