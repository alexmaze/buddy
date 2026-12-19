import { expect, it } from 'vitest';
import { SpokenText } from '../agent/spokenText.js';

it('drops repeated expressions at every possible stream boundary', () => {
  const input = ' [expr:happy]\n[expr:thinking]好呀，我来出题。[expr:idle]听好啦。';
  for (let i = 0; i <= input.length; i++) {
    const expressions: string[] = [];
    const output = new SpokenText((expr) => expressions.push(expr));
    expect(output.push(input.slice(0, i)) + output.push(input.slice(i), true)).toBe(
      '好呀，我来出题。听好啦。',
    );
    expect(expressions).toEqual(['happy']);
  }
});

it('preserves ordinary brackets, emits speech immediately and drops truncated metadata', () => {
  const output = new SpokenText(() => {
    throw new Error('no expression expected');
  });
  expect(output.push('你好[')).toBe('你好');
  expect(output.push('小熊]，有`个故事。')).toBe('[小熊]，有个故事。');
  expect(output.push('[expr:hap', true)).toBe('');
});
