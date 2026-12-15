const test = require("node:test");
const assert = require("node:assert/strict");
const { createHmac, randomBytes } = require("node:crypto");

const { hashPassword, verifyPassword } = require("../services/password-hashing");

test("new passwords use salted scrypt hashes and verify without exposing plaintext", async () => {
    const password = "a-long-test-password";
    const first = await hashPassword(password);
    const second = await hashPassword(password);

    assert.match(first.hash, /^scrypt\$[a-f\d]{128}$/);
    assert.notEqual(first.salt, second.salt);
    assert.notEqual(first.hash, second.hash);
    assert.deepEqual(await verifyPassword(password, first.salt, first.hash), {
        valid: true,
        needsUpgrade: false,
    });
    assert.deepEqual(await verifyPassword("incorrect-password", first.salt, first.hash), {
        valid: false,
        needsUpgrade: false,
    });
});

test("legacy salted HMAC hashes verify once and are marked for upgrade", async () => {
    const password = "legacy-test-password";
    const salt = randomBytes(16).toString("hex");
    const hash = createHmac("sha256", salt).update(password).digest("hex");

    assert.deepEqual(await verifyPassword(password, salt, hash), {
        valid: true,
        needsUpgrade: true,
    });
    assert.deepEqual(await verifyPassword("incorrect-password", salt, hash), {
        valid: false,
        needsUpgrade: false,
    });
});
