import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  classifyPickerAction, DashboardSyntheticStorage
} from "../js/dashboard-synthetic-storage.mjs";

test("Google Picker load event waits for the user's folder choice instead of treating it as cancellation", () => {
  const actions = { LOADED: "loaded", PICKED: "picked", CANCEL: "cancel" };
  assert.equal(classifyPickerAction(actions.LOADED, actions), "pending");
  assert.equal(classifyPickerAction("unknown-event", actions), "pending");
  assert.equal(classifyPickerAction(actions.PICKED, actions), "picked");
  assert.equal(classifyPickerAction(actions.CANCEL, actions), "cancelled");
});

test("dashboard supplies a synchronous token provider to the Drive session adapter", () => {
  const source = readFileSync(new URL("../js/dashboard-synthetic-storage.mjs", import.meta.url), "utf8");
  assert.match(source, /accessToken:\s*\(\)\s*=>\s*this\.token\(\)/);
  assert.doesNotMatch(source, /accessToken: async \(\) => this\.token\(\)/);
});

 test("dashboard refuses obsolete layout selection before authorization",async()=>{const storage=new DashboardSyntheticStorage();await assert.rejects(storage.connect({canonicalLayout:"partitions-v5"}),{code:"unsupported-canonical-layout"});assert.equal(storage.lifecycle,null);});
