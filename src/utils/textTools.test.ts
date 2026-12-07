import assert from "node:assert/strict";
import test from "node:test";
import {
  base64DecodeUtf8,
  base64EncodeUtf8,
  computeTextStats,
  dedupeLines,
  formatJson,
  minifyJson,
  toCamelCase,
  toLower,
  toSingleLine,
  toSnakeCase,
  toTitleCase,
  toUpper,
  trimAndClean,
  urlDecode,
  urlEncode,
} from "./textTools.ts";

test("case transforms and stats handle standard and compound strings", () => {
  assert.equal(toUpper("glass island"), "GLASS ISLAND");
  assert.equal(toLower("Glass ISLAND"), "glass island");
  assert.equal(toTitleCase("hello GLASS world"), "Hello Glass World");
  assert.equal(toCamelCase("glass_island-music app"), "glassIslandMusicApp");
  assert.equal(toSnakeCase("glassIslandMusic"), "glass_island_music");

  assert.deepEqual(computeTextStats("hello world\nsecond line"), {
    chars: 23,
    words: 4,
    lines: 2,
  });
});

test("JSON format/minify and UTF-8 Base64 (Vietnamese) + URL encode/decode work cleanly", () => {
  const formatted = formatJson('{"a":1,"b":[2,3]}');
  assert.equal(formatted.ok, true);
  if (formatted.ok) {
    assert.ok(formatted.output.includes('\n  "a": 1'));
  }

  const minified = minifyJson('{ "a": 1,\n "b": 2 }');
  assert.deepEqual(minified, { ok: true, output: '{"a":1,"b":2}' });

  const invalid = formatJson("{bad json");
  assert.equal(invalid.ok, false);

  // UTF-8 Base64 round-trip with Vietnamese diacritics
  const vietnamese = "Xin chào Việt Nam";
  const encoded = base64EncodeUtf8(vietnamese);
  assert.equal(encoded.ok, true);
  if (encoded.ok) {
    const decoded = base64DecodeUtf8(encoded.output);
    assert.deepEqual(decoded, { ok: true, output: vietnamese });
  }

  const uEnc = urlEncode("a b&c=1");
  assert.deepEqual(uEnc, { ok: true, output: "a%20b%26c%3D1" });
  if (uEnc.ok) {
    assert.deepEqual(urlDecode(uEnc.output), { ok: true, output: "a b&c=1" });
  }
});

test("line cleanup and deduplication preserve first-seen order", () => {
  assert.equal(trimAndClean("  hello   world \n\n\n  foo  bar  "), "hello world\n\nfoo bar");
  assert.equal(toSingleLine("line one\n  line two\tline three"), "line one line two line three");
  assert.equal(dedupeLines("a\nb\na\nc\nb"), "a\nb\nc");
});
