const RATE_LIMIT = 6;
const WINDOW_MS = 60 * 1000;
const MAX_BUCKETS = 5000;
const buckets = new Map();

function learningRateLimit(req, res, next) {
    const now = Date.now();
    const key = req.user
        ? `user:${req.user._id}`
        : `ip:${req.ip || req.socket.remoteAddress || "unknown"}`;

    for (const [bucketKey, bucket] of buckets) {
        if (now >= bucket.resetAt) {
            buckets.delete(bucketKey);
        }
    }

    let bucket = buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
        bucket = { count: 0, resetAt: now + WINDOW_MS };
        buckets.set(key, bucket);
    }

    if (bucket.count >= RATE_LIMIT) {
        res.set("Retry-After", String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
        return res.status(429).json({ error: "Learning guide generation is rate limited. Please try again in a minute." });
    }

    bucket.count += 1;
    if (buckets.size > MAX_BUCKETS) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey) {
            buckets.delete(oldestKey);
        }
    }
    return next();
}

module.exports = learningRateLimit;
