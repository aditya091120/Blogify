
const { getAuthCookieClearOptions, validateToken } = require("../services/authentication");

function checkForAuthenticationCookie(cookieName) {
    return (req, res, next) => {
        req.user = null;

        const tokenCookieValue = req.cookies?.[cookieName];

        if (!tokenCookieValue) {
            return next();
        }

        try {
            const userPayload = validateToken(tokenCookieValue);
            req.user = userPayload;
        } catch {
            req.user = null;
            res.clearCookie(cookieName, getAuthCookieClearOptions());
        }

        return next();
    };
}

function requireAuthentication(req, res, next) {
    if (req.user) {
        return next();
    }

    if (req.method === "GET" || req.method === "HEAD") {
        return res.redirect("/user/signin");
    }

    if (req.accepts("json")) {
        return res.status(401).json({ error: "Please sign in to continue." });
    }

    return res.status(401).send("Please sign in to continue.");
}

module.exports = {
    checkForAuthenticationCookie,
    requireAuthentication,
};
