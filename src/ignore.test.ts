import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isIgnoredObject,
  mentionsIgnoredObject,
  parseIgnoredObjects,
} from "./ignore.ts";

test("parses bare and schema-qualified names", () => {
  assert.deepEqual(parseIgnoredObjects(undefined), []);
  assert.deepEqual(parseIgnoredObjects("  "), []);
  assert.deepEqual(parseIgnoredObjects("Orders, dbo.Payroll"), [
    { name: "Orders" },
    { schema: "dbo", name: "Payroll" },
  ]);
});

test("hides an ignored object from the catalog", () => {
  const ignored = parseIgnoredObjects("Orders, hr.Payroll");
  assert.equal(isIgnoredObject("dbo", "Orders", ignored), true);
  assert.equal(isIgnoredObject("sales", "orders", ignored), true);
  assert.equal(isIgnoredObject("hr", "Payroll", ignored), true);
  assert.equal(isIgnoredObject("dbo", "Payroll", ignored), false);
  assert.equal(isIgnoredObject("dbo", "Customers", ignored), false);
});

test("refuses a statement that names an ignored object", () => {
  const ignored = parseIgnoredObjects("Orders");
  assert.equal(mentionsIgnoredObject("SELECT * FROM Orders", ignored), true);
  assert.equal(mentionsIgnoredObject("select Nome from [orders]", ignored), true);
  assert.equal(
    mentionsIgnoredObject('SELECT * FROM "dbo"."Orders"', ignored),
    true,
  );
  assert.equal(mentionsIgnoredObject("SELECT * FROM Customers", ignored), false);
  assert.equal(
    mentionsIgnoredObject("SELECT * FROM OrdersArchive", ignored),
    false,
  );
});
