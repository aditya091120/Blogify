const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { createAuthRateLimiter } = require("../middlewares/authRateLimit");

function invokeLimiter(limiter, ip, body = {}) {
    let nextCalled = false;
    const response = {
        headers: {},
        set(name, value) {
            this.headers[name] = value;
            return this;
        },
        status(statusCode) {
            this.statusCode = statusCode;
            return this;
        },
        render(view, locals) {
            this.view = view;
            this.locals = locals;
            return this;
        },
    };

    limiter({ ip, socket: {}, body }, response, () => {
        nextCalled = true;
    });

    return { nextCalled, response };
}

test("sign-in rate limits repeat submissions per IP and returns retry guidance", () => {
    const limiter = createAuthRateLimiter({
        limit: 2,
        windowMs: 60_000,
        view: "signin",
        message: "Please wait before trying again.",
    });
    const ip = `signin-${randomUUID()}`;

    assert.equal(invokeLimiter(limiter, ip).nextCalled, true);
    assert.equal(invokeLimiter(limiter, ip).nextCalled, true);

    const limited = invokeLimiter(limiter, ip, { email: "person@example.com", password: "not-rendered" });
    assert.equal(limited.nextCalled, false);
    assert.equal(limited.response.statusCode, 429);
    assert.equal(limited.response.view, "signin");
    assert.equal(limited.response.locals.formData.email, "person@example.com");
    assert.equal(Object.hasOwn(limited.response.locals.formData, "password"), false);
    assert.ok(Number(limited.response.headers["Retry-After"]) > 0);
});

test("signup rate limits are independent for separate client IPs", () => {
    const limiter = createAuthRateLimiter({
        limit: 1,
        windowMs: 60_000,
        view: "signup",
        message: "Please wait before trying again.",
    });
    const firstIp = `signup-${randomUUID()}`;
    const secondIp = `signup-${randomUUID()}`;

    assert.equal(invokeLimiter(limiter, firstIp).nextCalled, true);
    assert.equal(invokeLimiter(limiter, firstIp).response.statusCode, 429);
    assert.equal(invokeLimiter(limiter, secondIp).nextCalled, true);
});
