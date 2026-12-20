import assert from "node:assert/strict";
import test from "node:test";
import { health } from "../src/index.mjs";

test("health reports ok", () => {
  assert.equal(health().ok, true);
});
