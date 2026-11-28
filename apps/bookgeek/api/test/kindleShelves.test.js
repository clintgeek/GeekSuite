/**
 * The Kindle page's shelf picker and filter (src/kindleShelves.js) against
 * the real shelf list and the gateway's "unread" rule.
 *
 * Until 2026-11-28 the page had its own list without "on-reader" (so the
 * Kindle could not show what is on the Kindle), and its "unread" let a
 * finished book with no shelf through, which the web app's Unread excludes.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { KINDLE_SHELVES, kindleShelfMatch } from "../src/kindleShelves.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../..");

/** Just enough of a Mongo filter: equality, null, $exists, $ne, $gt, $and, $or, $nor. */
function matches(doc, filter) {
  return Object.entries(filter).every(([key, cond]) => {
    if (key === "$and") return cond.every((f) => matches(doc, f));
    if (key === "$or") return cond.some((f) => matches(doc, f));
    if (key === "$nor") return !cond.some((f) => matches(doc, f));
    const has = Object.prototype.hasOwnProperty.call(doc, key);
    const v = doc[key];
    if (cond === null) return v == null;
    if (typeof cond !== "object") return v === cond;
    return Object.entries(cond).every(([op, arg]) => {
      if (op === "$exists") return has === arg;
      if (op === "$ne") return arg === null ? v != null : v !== arg;
      if (op === "$gt") return typeof v === "number" && v > arg;
      throw new Error(`unsupported operator ${op}`);
    });
  });
}

const onShelf = (book, shelf) => {
  const cond = kindleShelfMatch(shelf);
  return cond === null ? true : matches(book, cond);
};

describe("Kindle shelves", () => {
  test("the picker offers every built-in shelf the web app has", () => {
    const src = fs.readFileSync(path.join(repo, "apps/bookgeek/web/src/hooks/useProfile.js"), "utf8");
    const block = src.slice(src.indexOf("BUILT_IN_SHELVES = ["), src.indexOf("];", src.indexOf("BUILT_IN_SHELVES = [")));
    const webIds = [...block.matchAll(/id: "([^"]+)"/g)].map((m) => m[1]);
    assert.ok(webIds.includes("on-reader"), "fixture sanity: the web list was read");
    assert.deepEqual([...KINDLE_SHELVES].sort(), [...webIds].sort());
  });

  test("the picker offers every shelf the gateway counts", () => {
    const src = fs.readFileSync(
      path.join(repo, "apps/basegeek/packages/api/src/graphql/bookgeek/filters.js"),
      "utf8"
    );
    const names = JSON.parse(src.match(/SHELF_NAMES = (\[[^\]]+\])/)[1].replace(/'/g, '"'));
    for (const name of names) assert.ok(KINDLE_SHELVES.includes(name), `missing ${name}`);
  });

  test("on-reader lists exactly the books on it", () => {
    assert.equal(onShelf({ shelf: "on-reader" }, "on-reader"), true);
    assert.equal(onShelf({ shelf: "reading" }, "on-reader"), false);
  });

  test("unread is unread or no shelf, and not finished (the gateway's shelfMatch)", () => {
    assert.equal(onShelf({ shelf: "unread", readCount: 0, dateFinished: null }, "unread"), true);
    assert.equal(onShelf({ shelf: null, readCount: 0, dateFinished: null }, "unread"), true);
    assert.equal(onShelf({ shelf: "", readCount: 0 }, "unread"), true);
    assert.equal(onShelf({ readCount: 0 }, "unread"), true);
    // Finished books with no shelf are on no shelf, not Unread.
    assert.equal(onShelf({ shelf: null, readCount: 0, dateFinished: new Date("2024-03-01") }, "unread"), false);
    assert.equal(onShelf({ shelf: "", readCount: 2, dateFinished: null }, "unread"), false);
    assert.equal(onShelf({ shelf: "reading", readCount: 0 }, "unread"), false);
  });

  test("all is no condition", () => {
    assert.equal(kindleShelfMatch("all"), null);
    assert.equal(kindleShelfMatch(""), null);
  });
});
