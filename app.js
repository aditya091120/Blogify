const path = require("path");
const express = require("express");
const cookieParser = require("cookie-parser");
const mongoose = require("mongoose");

const homeRoute = require("./routes/home");
const userRoute = require("./routes/user");
const blogRoute = require("./routes/blog");
const chatRoute = require("./routes/chat");
const learningRoute = require("./routes/learning");
const pagesRoute = require("./routes/pages");
const { checkForAuthenticationCookie } = require("./middlewares/authentication");
const { DEFAULT_UPLOADS_DIRECTORY, UPLOADS_DIRECTORY } = require("./services/upload-storage");

const app = express();
const PUBLIC_DIRECTORY = path.resolve(__dirname, "public");

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.set("view engine", "ejs");
app.set("views", path.resolve(__dirname, "views"));

app.use(express.urlencoded({ extended: false, limit: "256kb" }));
app.use(express.json({ limit: "16kb" }));
app.use(express.static(PUBLIC_DIRECTORY));
if (UPLOADS_DIRECTORY !== DEFAULT_UPLOADS_DIRECTORY) {
    app.use("/uploads", express.static(UPLOADS_DIRECTORY));
}
app.use(cookieParser());
app.use(checkForAuthenticationCookie("token"));
app.use((req, res, next) => {
    res.locals.user = req.user;
    next();
});

app.get("/health", (req, res) => {
    const connected = mongoose.connection.readyState === 1;
    return res.status(connected ? 200 : 503).json({
        status: connected ? "ok" : "unavailable",
    });
});

app.use("/", pagesRoute);
app.use("/", homeRoute);
app.use("/user", userRoute);
app.use("/blog", blogRoute);
app.use("/", learningRoute);
app.use("/api/chat", chatRoute);

app.use((req, res) => {
    if (req.accepts("json") && !req.accepts("html")) {
        return res.status(404).json({ error: "The requested resource was not found." });
    }

    return res.status(404).render("error", {
        statusCode: 404,
        title: "Page not found",
        message: "We couldn’t find the page you were looking for.",
    });
});

app.use((error, req, res, next) => {
    if (res.headersSent) {
        return next(error);
    }

    const requestedStatus = error.statusCode || error.status;
    const isClientError = Number.isInteger(requestedStatus)
        && requestedStatus >= 400
        && requestedStatus < 500;
    const databaseUnavailable = mongoose.connection.readyState !== 1;
    const statusCode = isClientError ? requestedStatus : databaseUnavailable ? 503 : 500;
    const title = statusCode === 503
        ? "Temporarily unavailable"
        : statusCode === 413
            ? "Request too large"
            : statusCode === 400
                ? "Check your request"
                : "Something went wrong";
    const message = statusCode === 503
        ? "Blogify is temporarily unavailable while a service connection is restored. Please try again soon."
        : statusCode === 413
            ? "The submitted content or upload is too large. Please reduce it and try again."
            : statusCode === 400
                ? "Please check your entries and try again."
                : "We couldn’t complete that request. Please try again.";

    console.error("Request failed:", error.name || "Error", statusCode);

    if (req.accepts("json") && !req.accepts("html")) {
        return res.status(statusCode).json({ error: message });
    }

    return res.status(statusCode).render("error", {
        statusCode,
        title,
        message,
    }, (renderError, html) => {
        if (renderError) {
            console.error("Error page rendering failed:", renderError.name || "Error");
            return res.type("text/plain").send(message);
        }
        return res.send(html);
    });
});

module.exports = app;
