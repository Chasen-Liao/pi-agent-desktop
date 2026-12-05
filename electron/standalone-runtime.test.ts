import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { prepareWritableStandalone } from "./standalone-runtime.ts";

test("AppImage standalone keeps packaged assets read-only and the Next cache writable", () => {
  const root = mkdtempSync(path.join(tmpdir(), "pi-agent-standalone-test-"));
  try {
    const source = path.join(root, "source");
    const target = path.join(root, "target");
    mkdirSync(path.join(source, ".next", "server"), { recursive: true });
    mkdirSync(path.join(source, "node_modules"));
    writeFileSync(path.join(source, "server.js"), "module.exports = __dirname;");
    writeFileSync(path.join(source, ".next", "BUILD_ID"), "build-id");
    writeFileSync(path.join(source, ".next", "server", "page.js"), "page");
    prepareWritableStandalone(source, target);
    assert.equal(readFileSync(path.join(target, ".next", "BUILD_ID"), "utf8"), "build-id");
    assert.equal(readlinkSync(path.join(target, "node_modules")), path.join(source, "node_modules"));
    assert.equal(readFileSync(path.join(target, "server.js"), "utf8"), "module.exports = __dirname;");
    writeFileSync(path.join(target, ".next", "cache", "test"), "cached");
    prepareWritableStandalone(source, target);
    assert.equal(readFileSync(path.join(target, ".next", "cache", "test"), "utf8"), "cached");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
