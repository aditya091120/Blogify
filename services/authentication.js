
const JWT = require("jsonwebtoken");

const secret = process.env.JWT_SECRET;
const SESSION_LIFETIME = "90d";
const SESSION_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;

if (!secret) {
    throw new Error("JWT_SECRET must be configured in the environment.");
}

class AuthenticationError extends Error {
    constructor() {
        super("Invalid email or password.");
        this.name = "AuthenticationError";
    }
}

function createTokenForUser(user) {
    const payload = {
        _id: user._id,
        fullName: user.fullName,
        email: user.email,
        profileImageURL: user.profileImageURL,
        role: user.role,
    };

    return JWT.sign(payload, secret, { expiresIn: SESSION_LIFETIME });
}

function validateToken(token) {
    return JWT.verify(token, secret, { maxAge: SESSION_LIFETIME });
}

function getAuthCookieOptions() {
    return {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: SESSION_LIFETIME_MS,
        path: "/",
    };
}

function getAuthCookieClearOptions() {
    const { httpOnly, sameSite, secure, path } = getAuthCookieOptions();
    return { httpOnly, sameSite, secure, path };
}

module.exports = {
    AuthenticationError,
    createTokenForUser,
    getAuthCookieClearOptions,
    getAuthCookieOptions,
    validateToken,
};
