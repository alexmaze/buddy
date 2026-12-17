import type { ResolvedTheme } from '@/contexts/ThemeContext';

/**
 * Injects `data-theme="light" | "dark"` onto the root `<html>` tag of a sandboxed
 * canvas HTML document so its CSS custom properties stay in sync with the app's
 * theme setting (including manual Light/Dark overrides, not just OS preference).
 */
export function applyCanvasTheme(html: string, resolvedTheme: ResolvedTheme): string {
  if (!html) return html;
  if (/<html\b[^>]*\bdata-theme=/i.test(html)) {
    return html.replace(/(<html\b[^>]*\bdata-theme=)(["'])(?:light|dark)\2/i, `$1"${resolvedTheme}"`);
  }
  return html.replace(/<html(\b[^>]*)>/i, `<html$1 data-theme="${resolvedTheme}">`);
}
