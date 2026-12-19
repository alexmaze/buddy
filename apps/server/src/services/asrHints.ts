import type { AsrStreamSessionOptions } from '../voice/interfaces.js';

// Keep only this session's last three completed exchanges, newest line first.
// Use the end of long replies, where the companion usually asks its question.
export function rememberAsrTurn(previous: string[], child: string, reply: string): string[] {
  return [shortLine(reply), shortLine(child), ...previous.slice(0, 4)];
}

function shortLine(text: string) {
  return Array.from(text.trim()).slice(-64).join('');
}

export function asrHints(
  name: string,
  recent: string[],
  opening?: string,
  title?: string,
): AsrStreamSessionOptions {
  const context = opening ? [shortLine(opening)] : recent;
  const words = new Set<string>();
  function add(word?: string) {
    if (word && /^[\p{L}\d]{2,8}$/u.test(word) && words.size < 6) words.add(word);
  }
  add(name);
  if (opening) add(title);
  // Bias toward names and choices the companion actually offered. Never promote
  // an unconfirmed child transcript (possibly a mishearing) into a hotword.
  for (let i = 0; i < context.length; i += 2) {
    const line = context[i]!;
    for (const match of line.matchAll(/[《「“"]([\p{L}\d]{2,8})[》」”"]/gu)) add(match[1]);
    const choice = line.match(
      /(?:喜欢|选|想要|想听|想看|想聊|是|^(?!你|我们))([\p{L}\d]{2,6})[，,]?还是([\p{L}\d]{2,6}?)[呀呢啊吗]?[？?！!。]/u,
    );
    if (choice) {
      add(choice[1]);
      add(choice[2]);
    }
  }
  return { hotwords: [...words], context };
}
