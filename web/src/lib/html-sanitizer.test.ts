import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeEmailHtml } from "./html-sanitizer.ts";

test("strips scripts, event handlers, and unsafe URLs", () => {
  const dirty =
    '<p onclick="alert(1)">Hi</p><script>steal()</script><a href="javascript:evil()">Click</a>';
  const clean = sanitizeEmailHtml(dirty);
  assert.equal(clean.includes("<script"), false);
  assert.equal(clean.includes("onclick"), false);
  assert.equal(clean.includes("javascript:"), false);
  assert.ok(clean.includes("<p>Hi</p>"));
});

test("blocks remote images by default and allows when opted in", () => {
  const html = '<img src="https://tracker.example.com/pixel.png" />';
  const blocked = sanitizeEmailHtml(html);
  assert.equal(/\ssrc=["']https?:\/\//i.test(blocked), false);
  assert.ok(blocked.includes("data-blocked-src"));

  const allowed = sanitizeEmailHtml(html, { allowRemoteImages: true });
  assert.ok(allowed.includes('src="https://tracker.example.com/pixel.png"'));
});
