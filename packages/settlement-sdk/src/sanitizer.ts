const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeNoticeText(input: string): string {
  return String(input).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] || ch);
}
