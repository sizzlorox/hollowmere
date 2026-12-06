/** Small HTML helpers shared by the observer panels. */

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
}

/** Add a <style> element once (by id). No-op without a DOM. */
export function injectStyle(id: string, css: string): void {
  if (typeof document === 'undefined' || !document.head || document.getElementById(id)) return;
  const style = document.createElement('style');
  style.id = id;
  style.textContent = css;
  document.head.appendChild(style);
}
