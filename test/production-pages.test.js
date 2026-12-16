require("dotenv").config();

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const JWT = require("jsonwebtoken");
const mongoose = require("mongoose");

const app = require("../app");
const {
    createTokenForUser,
    getAuthCookieOptions,
    validateToken,
} = require("../services/authentication");

test("public pages, contact validation, health, and friendly 404s respond safely", async () => {
    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
        for (const page of ["/about", "/contact", "/privacy"]) {
            const response = await fetch(`${baseUrl}${page}`);
            assert.equal(response.status, 200);
            const html = await response.text();
            assert.match(html, /Blogify/);
            assert.match(html, /https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-KJGM9R2XN1/);
            assert.match(html, /gtag\('config', 'G-KJGM9R2XN1'\)/);
            assert.equal((html.match(/G-KJGM9R2XN1/g) || []).length, 2);
            if (page === "/privacy") {
                assert.match(html, /sent to Groq/i);
                assert.match(html, /cached in MongoDB/i);
                assert.match(html, /up to 20 attempts/i);
                assert.match(html, /does not set an automatic expiry/i);
            }
        }

        const favicon = await fetch(`${baseUrl}/images/favicon.svg`);
        assert.equal(favicon.status, 200);
        assert.match(favicon.headers.get("content-type"), /image\/svg\+xml/);

        const invalidContact = await fetch(`${baseUrl}/contact`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ name: "A", email: "not-an-email", message: "Short" }),
        });
        assert.equal(invalidContact.status, 400);
        assert.match(await invalidContact.text(), /name must be between 2 and 80 characters/i);

        const validContact = await fetch(`${baseUrl}/contact`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                name: "Test Sender",
                email: "sender@example.com",
                message: "This valid message is not delivered.",
            }),
        });
        assert.equal(validContact.status, 501);
        assert.match(await validContact.text(), /Nothing was sent or saved/);

        const missingPage = await fetch(`${baseUrl}/page-that-does-not-exist`);
        assert.equal(missingPage.status, 404);
        assert.match(await missingPage.text(), /Page not found/);

        const invalidStory = await fetch(`${baseUrl}/blog/not-an-object-id`);
        assert.equal(invalidStory.status, 404);
        assert.match(await invalidStory.text(), /Story not found/);

        const health = await fetch(`${baseUrl}/health`);
        assert.equal(health.status, 503);
        assert.deepEqual(await health.json(), { status: "unavailable" });
        assert.notEqual(mongoose.connection.readyState, 1);
    } finally {
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
});

test("authentication pages validate inputs and expired JWTs lose access", async () => {
    const lifetimeSeconds = 90 * 24 * 60 * 60;
    const token = createTokenForUser({
        _id: "507f1f77bcf86cd799439011",
        fullName: "Cookie Test",
        email: "cookie@example.com",
        role: "USER",
    });
    const claims = JWT.decode(token);
    assert.equal(claims.exp - claims.iat, lifetimeSeconds);

    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
        const cookieOptions = getAuthCookieOptions();
        assert.equal(cookieOptions.httpOnly, true);
        assert.equal(cookieOptions.secure, true);
        assert.equal(cookieOptions.sameSite, "lax");
        assert.equal(cookieOptions.maxAge, lifetimeSeconds * 1000);
    } finally {
        if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousNodeEnv;
    }

    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
        for (const page of ["/user/signin", "/user/signup"]) {
            const response = await fetch(`${baseUrl}${page}`);
            assert.equal(response.status, 200);
            const html = await response.text();
            assert.match(html, /https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-KJGM9R2XN1/);
            assert.match(html, /gtag\('config', 'G-KJGM9R2XN1'\)/);
            assert.equal((html.match(/G-KJGM9R2XN1/g) || []).length, 2);
        }

        const invalidSignup = await fetch(`${baseUrl}/user/signup`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ fullName: "A", email: "bad", password: "short" }),
        });
        assert.equal(invalidSignup.status, 400);

        const invalidSignin = await fetch(`${baseUrl}/user/signin`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ email: "bad", password: "x" }),
        });
        assert.equal(invalidSignin.status, 400);

        const expiredToken = JWT.sign({
            _id: "507f1f77bcf86cd799439011",
            iat: Math.floor(Date.now() / 1000) - 91 * 24 * 60 * 60,
        }, process.env.JWT_SECRET);
        assert.throws(() => validateToken(expiredToken));

        const expiredSession = await fetch(`${baseUrl}/user/profile`, {
            headers: { Cookie: `token=${expiredToken}` },
            redirect: "manual",
        });
        assert.equal(expiredSession.status, 302);
        assert.equal(expiredSession.headers.get("location"), "/user/signin");
        assert.match(expiredSession.headers.get("set-cookie"), /token=;/);

        const unauthenticated = await fetch(`${baseUrl}/user/profile`, { redirect: "manual" });
        assert.equal(unauthenticated.status, 302);
        assert.equal(unauthenticated.headers.get("location"), "/user/signin");
    } finally {
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
});

test("production image uploads require Cloudinary credentials", async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    const previousCloudinaryValues = {
        CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
        CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY,
        CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET,
    };
    process.env.NODE_ENV = "production";
    delete process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.CLOUDINARY_API_KEY;
    delete process.env.CLOUDINARY_API_SECRET;
    const ownerId = new mongoose.Types.ObjectId();
    const uploadDirectory = path.resolve("public", "uploads", String(ownerId));
    const ownerToken = createTokenForUser({
        _id: ownerId,
        fullName: "Upload Test",
        email: "upload@example.com",
        role: "USER",
    });
    let server;

    try {
        await assert.rejects(fs.stat(uploadDirectory), { code: "ENOENT" });
        server = app.listen(0);
        await new Promise((resolve) => server.once("listening", resolve));
        const baseUrl = `http://127.0.0.1:${server.address().port}`;
        const form = new FormData();
        form.append("title", "Upload persistence test story");
        form.append("body", "A test story body with enough detail for a production upload check.");
        form.append("coverImage", new Blob([
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        ], { type: "image/png" }), "cover.png");

        const response = await fetch(`${baseUrl}/blog/add-new`, {
            method: "POST",
            headers: { Cookie: `token=${ownerToken}` },
            body: form,
        });
        assert.equal(response.status, 503);
        assert.match(await response.text(), /Cloudinary image storage is not configured/);
        await assert.rejects(fs.stat(uploadDirectory), { code: "ENOENT" });
    } finally {
        if (server) {
            await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
        }
        if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousNodeEnv;
        for (const [key, value] of Object.entries(previousCloudinaryValues)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
});
