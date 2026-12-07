import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyFileExtension,
  formatFileSize,
  mergeUniqueShelfFiles,
  rgbToHex,
  rgbToHsl,
} from "./captureShelfLogic.ts";

test("rgbToHex and rgbToHsl format colors accurately", () => {
  assert.equal(rgbToHex(56, 189, 248), "#38BDF8");
  assert.equal(rgbToHex(0, 0, 0), "#000000");
  assert.equal(rgbToHex(255, 59, 92), "#FF3B5C");
  assert.equal(rgbToHsl(255, 0, 0), "hsl(0, 100%, 50%)");
  assert.equal(rgbToHsl(0, 255, 0), "hsl(120, 100%, 50%)");
  assert.equal(rgbToHsl(128, 128, 128), "hsl(0, 0%, 50%)");
});

test("formatFileSize and classifyFileExtension handle all ranges and types", () => {
  assert.equal(formatFileSize(512), "512 B");
  assert.equal(formatFileSize(1536), "1.5 KB");
  assert.equal(formatFileSize(5 * 1024 * 1024), "5.0 MB");
  assert.equal(formatFileSize(2 * 1024 * 1024 * 1024), "2.00 GB");

  assert.equal(classifyFileExtension(".png"), "image");
  assert.equal(classifyFileExtension("tsx"), "code");
  assert.equal(classifyFileExtension("pdf"), "document");
  assert.equal(classifyFileExtension("zip"), "archive");
  assert.equal(classifyFileExtension("", true), "folder");
  assert.equal(classifyFileExtension("unknown"), "other");
});

test("mergeUniqueShelfFiles deduplicates case-insensitively and prepends new files", () => {
  const existing = [
    { path: "C:\\Demo\\A.png", name: "A.png", extension: "png", size_bytes: 10, is_dir: false, category: "image" },
  ];
  const incoming = [
    { path: "c:\\demo\\a.png", name: "A.png", extension: "png", size_bytes: 10, is_dir: false, category: "image" },
    { path: "C:\\Demo\\B.pdf", name: "B.pdf", extension: "pdf", size_bytes: 20, is_dir: false, category: "document" },
  ];
  const merged = mergeUniqueShelfFiles(existing, incoming);
  assert.equal(merged.length, 2);
  assert.equal(merged[0]?.name, "A.png");
  assert.equal(merged[1]?.name, "B.pdf");
});
