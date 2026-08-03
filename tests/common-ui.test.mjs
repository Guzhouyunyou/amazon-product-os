import assert from "node:assert/strict";
import test from "node:test";
import { emptyTableCell, sortTableRows } from "../src/components/dataTableUtils.js";

test("DataTable column configuration sorts locally and keeps missing values last", () => {
  const rows = [{ id: 1, units: 12 }, { id: 2, units: null }, { id: 3, units: 4 }];
  const columns = [{ key: "units", sortable: true }];
  assert.deepEqual(sortTableRows(rows, columns, { key: "units", direction: "asc" }).map((row) => row.id), [3, 1, 2]);
  assert.deepEqual(sortTableRows(rows, columns, { key: "units", direction: "desc" }).map((row) => row.id), [1, 3, 2]);
});

test("DataTable uses a consistent em dash for empty values", () => {
  assert.equal(emptyTableCell(null), "—");
  assert.equal(emptyTableCell(""), "—");
  assert.equal(emptyTableCell(0), 0);
});
