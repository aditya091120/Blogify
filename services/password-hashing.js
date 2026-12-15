const { createHmac, randomBytes, scrypt: scryptCallback, timingSafeEqual } = require("crypto");
const { promisify } = require("util");

const scrypt = promisify(scryptCallback);
const SCRYPT_PREFIX = "scrypt$";
const SCRYPT_KEY_LENGTH = 64;

async function hashPassword(password) {
    if (typeof password !== "string") {
        throw new TypeError("Password must be text.");
    }

    const salt = randomBytes(16);
    const derivedKey = await scrypt(password, salt, SCRYPT_KEY_LENGTH);
    return {
        salt: salt.toString("hex"),
        hash: `${SCRYPT_PREFIX}${derivedKey.toString("hex")}`,
    };
}

async function verifyPassword(password, salt, storedHash) {
    if (typeof password !== "string" || typeof salt !== "string" || typeof storedHash !== "string") {
        return { valid: false, needsUpgrade: false };
    }

    if (storedHash.startsWith(SCRYPT_PREFIX)) {
        const storedHashHex = storedHash.slice(SCRYPT_PREFIX.length);
        if (!/^[a-f\d]{128}$/i.test(storedHashHex) || !/^[a-f\d]{32}$/i.test(salt)) {
            return { valid: false, needsUpgrade: false };
        }

        const expected = Buffer.from(storedHashHex, "hex");
        const actual = await scrypt(password, Buffer.from(salt, "hex"), SCRYPT_KEY_LENGTH);
        return {
            valid: timingSafeEqual(expected, actual),
            needsUpgrade: false,
        };
    }

    if (/^[a-f\d]{64}$/i.test(storedHash)) {
        const expected = Buffer.from(storedHash, "hex");
        const actual = createHmac("sha256", salt).update(password).digest();
        const valid = expected.length === actual.length && timingSafeEqual(expected, actual);
        return { valid, needsUpgrade: valid };
    }

    return { valid: false, needsUpgrade: false };
}

module.exports = {
    hashPassword,
    verifyPassword,
};
