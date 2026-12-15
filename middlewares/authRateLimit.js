const MAX_BUCKETS = 5000;

function createAuthRateLimiter({ limit, windowMs, view, message }) {
    const buckets = new Map();

    return function authRateLimit(req, res, next) {
        const now = Date.now();
        const ip = req.ip || req.socket.remoteAddress || "unknown";

        for (const [key, bucket] of buckets) {
            if (now >= bucket.resetAt) {
                buckets.delete(key);
            }
        }

        let bucket = buckets.get(ip);
        if (!bucket || now >= bucket.resetAt) {
            bucket = { count: 0, resetAt: now + windowMs };
            buckets.set(ip, bucket);
        }

        if (bucket.count >= limit) {
            const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
            const formData = req.body && typeof req.body === "object" ? req.body : {};
            res.set("Retry-After", String(retryAfter));
            return res.status(429).render(view, {
                error: message,
                formData: {
                    fullName: typeof formData.fullName === "string" ? formData.fullName : "",
                    email: typeof formData.email === "string" ? formData.email.trim() : "",
                },
            });
        }

        bucket.count += 1;
        if (buckets.size > MAX_BUCKETS) {
            const oldestKey = buckets.keys().next().value;
            if (oldestKey) {
                buckets.delete(oldestKey);
            }
        }

        return next();
    };
}

const signinRateLimit = createAuthRateLimiter({
    limit: 10,
    windowMs: 15 * 60 * 1000,
    view: "signin",
    message: "Too many sign-in attempts. Please wait before trying again.",
});

const signupRateLimit = createAuthRateLimiter({
    limit: 5,
    windowMs: 60 * 60 * 1000,
    view: "signup",
    message: "Too many sign-up attempts. Please wait before trying again.",
});

module.exports = {
    createAuthRateLimiter,
    signinRateLimit,
    signupRateLimit,
};
