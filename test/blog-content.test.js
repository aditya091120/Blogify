const test = require("node:test");
const assert = require("node:assert/strict");
const { getReadingTimeMinutes, normalizeTags } = require("../services/blog-content");

test("reading time is calculated from readable content", () => {
    assert.equal(getReadingTimeMinutes(""), 1);
    assert.equal(getReadingTimeMinutes("<p>one two three</p>"), 1);
    assert.equal(getReadingTimeMinutes(Array(221).fill("word").join(" ")), 2);
});

test("tags are trimmed, normalized, deduplicated, and capped", () => {
    assert.deepEqual(normalizeTags(" Node.js, Testing, node.js, , "), ["node.js", "testing"]);
    assert.equal(normalizeTags(Array(12).fill("tagname")).length, 1);
    assert.deepEqual(normalizeTags(["valid", 4, ""]), ["valid"]);
});
