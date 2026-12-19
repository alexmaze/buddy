import { CharacterExpressionSchema, type CharacterExpression } from '@buddy/shared';

const prefix = '[expr:';
const tag = /\[expr:([a-z_]{1,24})\]/gi;

/** Only hold back a possible tag at the chunk boundary. Speech can start
 * immediately, even when the provider emits two tags or skips one. */
export class SpokenText {
  private pending = '';
  private started = false;
  private foundExpression = false;

  constructor(private readonly onExpression: (expression: CharacterExpression) => void) {}

  push(delta: string, end = false): string {
    let text = this.pending + delta.replace(/`/g, '');
    this.pending = '';
    const offset = text.lastIndexOf('[');
    if (offset !== -1) {
      const tail = text.slice(offset).toLowerCase();
      if (prefix.startsWith(tail) || /^\[expr:[a-z_]{0,24}$/.test(tail)) {
        if (!end) this.pending = text.slice(offset);
        if (!end || tail.startsWith(prefix)) text = text.slice(0, offset);
      }
    }
    text = text.replace(tag, (_, name: string, index: number) => {
      if (!this.foundExpression && !this.started && !text.slice(0, index).trim()) {
        const expression = CharacterExpressionSchema.safeParse(name.toLowerCase());
        if (expression.success) {
          this.foundExpression = true;
          this.onExpression(expression.data);
        }
      }
      return '';
    });
    if (!this.started) text = text.trimStart();
    if (text) this.started = true;
    return text;
  }
}
