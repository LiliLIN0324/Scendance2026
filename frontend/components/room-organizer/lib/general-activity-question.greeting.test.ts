import { describe, expect, it } from 'vitest';
import { isPureGreeting } from './general-activity-question';

describe('isPureGreeting：整条消息必须全是问候，夹带需求即不命中', () => {
  it('纯问候命中（含语气词、标点、大小写）', () => {
    for (const raw of [
      '你好', '您好', '嗨', '哈喽', 'hello', 'hi', '早上好', '中午好',
      '下午好', '晚上好', '晚安', '谢谢', '谢谢你', '多谢', '感谢',
      '再见', '拜拜', 'bye', '你好呀！', 'Hello.', 'HI?',
    ]) {
      expect(isPureGreeting(raw), raw).toBe(true);
    }
  });

  it('空串 / 纯空白不命中', () => {
    expect(isPureGreeting('')).toBe(false);
    expect(isPureGreeting('   ')).toBe(false);
  });

  it('问候后夹带需求不命中——整句必须被问候消费掉', () => {
    expect(isPureGreeting('你好，帮我摆十张桌')).toBe(false);
    expect(isPureGreeting('你好请问有多少座位')).toBe(false);
    expect(isPureGreeting('谢谢，导出方案')).toBe(false);
    expect(isPureGreeting('hello world')).toBe(false);
  });
});
