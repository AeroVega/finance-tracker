// The first-generation dashboard (js/app.js, opened from prototype/local-preview.html)
// read raw CSV files with its own parser outside the ledger. The supported import
// replaced it, and it was removed on 2026-11-29. This guarded test now keeps it from
// coming back: no page loads a second parser that bypasses the verified ledger.
// The file keeps its name because the guarded-code policy lists it.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const retired = ["js/app.js", "js/workspace-navigation.js", "styles.css", "prototype/local-preview.html"];

test("the first-generation dashboard and its raw CSV preview stay removed", () => {
  for (const path of retired) assert.equal(existsSync(new URL(path, root)), false, path);
  const pages = ["index.html", ...readdirSync(new URL("prototype/", root)).filter(name => name.endsWith(".html")).map(name => "prototype/" + name)];
  for (const page of pages) {
    const html = readFileSync(new URL(page, root), "utf8");
    assert.doesNotMatch(html, /local-preview\.html|js\/app\.js|workspace-navigation\.js|styles\.css/, page);
  }
});
