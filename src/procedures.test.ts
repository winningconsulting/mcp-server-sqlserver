import assert from "node:assert/strict";
import { test } from "node:test";
import { isProcedureObject, mentionsProcedures } from "./procedures.ts";

test("a statement that names the procedures view is refused", () => {
  assert.equal(mentionsProcedures("SELECT * FROM W_Procedures"), true);
  assert.equal(mentionsProcedures("select Nome from [w_procedures]"), true);
  assert.equal(mentionsProcedures("SELECT * FROM W_CurrentWorkers"), false);
});

test("only the procedures object is hidden from the catalog", () => {
  assert.equal(isProcedureObject("W_Procedures"), true);
  assert.equal(isProcedureObject("w_procedures"), true);
  assert.equal(isProcedureObject("W_CurrentWorkers"), false);
});
