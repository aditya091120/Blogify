const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { getUploadPath } = require("../services/upload-storage");

test("upload paths stay inside the selected storage directory", () => {
    const root = path.resolve("test-upload-root");
    const storedPath = getUploadPath("/uploads/author/image.jpg", root);

    assert.equal(storedPath, path.resolve(root, "author", "image.jpg"));
    assert.equal(getUploadPath("/uploads/../../outside.jpg", root), null);
    assert.equal(getUploadPath("/uploads/author\\outside.jpg", root), null);
    assert.equal(getUploadPath("/images/default.png", root), null);
});
