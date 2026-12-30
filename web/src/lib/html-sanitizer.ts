/**
 * Sanitizes untrusted email HTML before rendering in a sandboxed iframe.
 * - Strips active/dangerous tags (<script>, <iframe>, <object>, <embed>, <form>, <base>, <meta>, <link>, <style>)
 * - Removes all inline on* event handlers
 * - Blocks javascript:, vbscript:, and data:text/html URLs
 * - Blocks remote images by default unless allowRemoteImages is true
 */
export function sanitizeEmailHtml(
  rawHtml: string,
  options: { allowRemoteImages?: boolean } = {}
): string {
  let html = rawHtml;

  // Remove dangerous block tags and their inner contents.
  const blockedWithBody = ["script", "style", "iframe", "object", "embed", "noscript"];
  for (const tag of blockedWithBody) {
    const re = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi");
    html = html.replace(re, "");
  }

  // Remove remaining self-closing/unclosed dangerous tags.
  html = html.replace(/<\/?(script|style|iframe|object|embed|form|base|meta|link)\b[^>]*>/gi, "");

  // Remove inline event handlers (onClick=..., onload=..., etc.).
  html = html.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");

  // Block unsafe URL schemes in href/src/action attributes.
  html = html.replace(
    /(\s(?:href|src|action)\s*=\s*["']?)\s*(?:javascript:|vbscript:|data:text\/html)/gi,
    "$1#blocked-"
  );

  // Block remote images by default to prevent tracking pixels and SSRF/leakage.
  if (!options.allowRemoteImages) {
    html = html.replace(
      /(<img\b[^>]*?)\ssrc\s*=\s*(["'])(https?:\/\/[^"']*)\2/gi,
      '$1 data-blocked-src="$3" src="" alt="[Remote image blocked]"'
    );
  }

  return html;
}
