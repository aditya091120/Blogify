require("dotenv").config();

const test = require("node:test");
const assert = require("node:assert/strict");
const cookieParser = require("cookie-parser");
const express = require("express");
const mongoose = require("mongoose");
const path = require("path");

const Blog = require("../models/blog");
const Bookmark = require("../models/bookmark");
const BlogView = require("../models/blogView");
const Comment = require("../models/comment");
const Like = require("../models/like");
const User = require("../models/user");
const userRoutes = require("../routes/user");
const blogRoutes = require("../routes/blog");
const homeRoute = require("../routes/home");
const { checkForAuthenticationCookie } = require("../middlewares/authentication");
const { createTokenForUser } = require("../services/authentication");

const testDatabaseUri = process.env.MONGODB_TEST_URI;

test("engagement routes enforce authentication, uniqueness, privacy, and unique views", {
    skip: testDatabaseUri ? false : "MONGODB_TEST_URI is not configured for isolated database integration tests.",
}, async (t) => {
    const databaseName = new URL(testDatabaseUri).pathname.slice(1);
    assert.match(databaseName, /_test$/i, "MONGODB_TEST_URI must target a database ending in _test");

    await mongoose.connect(testDatabaseUri);
    await Promise.all([Blog.init(), Bookmark.init(), BlogView.init(), Comment.init(), Like.init()]);

    const owner = await User.create({
        fullName: "Test Owner",
        email: `${new mongoose.Types.ObjectId()}@test.invalid`,
        password: "test-password",
    });
    const ownerId = owner._id;
    const readerId = new mongoose.Types.ObjectId();
    const blog = await Blog.create({
        title: "Engagement route test story",
        body: "A test story long enough to satisfy all validation requirements.",
        category: "Engineering",
        tags: ["testing"],
        createdBy: ownerId,
    });
    const paginationBlogs = await Blog.insertMany(Array.from({ length: 9 }, (_, index) => ({
        title: `Pagination fixture ${index + 1}`,
        body: "A test-only story used to exercise the page size and ordering.",
        category: "Engineering",
        tags: ["testing"],
        createdBy: ownerId,
    })));
    const testBlogIds = [blog._id, ...paginationBlogs.map((item) => item._id)];
    const ownerToken = createTokenForUser(owner);
    const readerToken = createTokenForUser({ _id: readerId, fullName: "Reader", email: "reader@test.invalid", role: "USER" });

    const app = express();
    app.set("view engine", "ejs");
    app.set("views", path.resolve("views"));
    app.use(express.urlencoded({ extended: false }));
    app.use(cookieParser());
    app.use(checkForAuthenticationCookie("token"));
    app.use((req, res, next) => {
        res.locals.user = req.user;
        next();
    });
    app.use("/", homeRoute);
    app.use("/user", userRoutes);
    app.use("/blog", blogRoutes);
    app.use((error, req, res, next) => {
        if (res.headersSent) return next(error);
        return res.status(500).json({ error: error.message });
    });

    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const authHeaders = (token) => ({
        Accept: "application/json",
        Cookie: `token=${token}`,
        "Content-Type": "application/x-www-form-urlencoded",
    });

    try {
        const anonymousSaved = await fetch(`${baseUrl}/user/saved`, { redirect: "manual" });
        assert.equal(anonymousSaved.status, 302);
        assert.equal(anonymousSaved.headers.get("location"), "/user/signin");

        const unauthorizedLike = await fetch(`${baseUrl}/blog/${blog._id}/like`, {
            method: "POST",
            headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
            body: "action=add",
        });
        assert.equal(unauthorizedLike.status, 401);
        const invalidBlogId = await fetch(`${baseUrl}/blog/invalid/like`, {
            method: "POST",
            headers: authHeaders(readerToken),
            body: new URLSearchParams({ action: "add" }),
        });
        assert.equal(invalidBlogId.status, 404);

        const addLike = async (action) => fetch(`${baseUrl}/blog/${blog._id}/like`, {
            method: "POST",
            headers: authHeaders(readerToken),
            body: new URLSearchParams({ action }),
        });
        assert.equal((await addLike("add")).status, 200);
        const repeatedLike = await addLike("add");
        assert.deepEqual(await repeatedLike.json(), { active: true, count: 1 });
        assert.equal(await Like.countDocuments({ blogId: blog._id }), 1);
        assert.deepEqual(await (await addLike("remove")).json(), { active: false, count: 0 });

        const bookmark = await fetch(`${baseUrl}/blog/${blog._id}/bookmark`, {
            method: "POST",
            headers: authHeaders(readerToken),
            body: new URLSearchParams({ action: "add" }),
        });
        assert.deepEqual(await bookmark.json(), { active: true });
        const duplicateBookmark = await fetch(`${baseUrl}/blog/${blog._id}/bookmark`, {
            method: "POST",
            headers: authHeaders(readerToken),
            body: new URLSearchParams({ action: "add" }),
        });
        assert.deepEqual(await duplicateBookmark.json(), { active: true });
        assert.equal(await Bookmark.countDocuments({ blogId: blog._id }), 1);

        const savedResponse = await fetch(`${baseUrl}/user/saved`, { headers: { Cookie: `token=${readerToken}` } });
        assert.equal(savedResponse.status, 200);
        assert.match(await savedResponse.text(), /Engagement route test story/);

        const anotherReadersSaved = await fetch(`${baseUrl}/user/saved`, { headers: { Cookie: `token=${ownerToken}` } });
        assert.doesNotMatch(await anotherReadersSaved.text(), /Engagement route test story/);
        const removeBookmark = await fetch(`${baseUrl}/blog/${blog._id}/bookmark`, {
            method: "POST",
            headers: authHeaders(readerToken),
            body: new URLSearchParams({ action: "remove" }),
        });
        assert.deepEqual(await removeBookmark.json(), { active: false });

        const searchResponse = await fetch(`${baseUrl}/?q=engagement`);
        const searchHtml = await searchResponse.text();
        assert.equal(searchResponse.status, 200, searchHtml);
        assert.match(searchHtml, /Engagement route test story/);
        const tagFilterResponse = await fetch(`${baseUrl}/?category=Engineering&tag=testing&sort=popular`);
        assert.equal(tagFilterResponse.status, 200);
        assert.match(await tagFilterResponse.text(), /Pagination fixture/);
        const combinedFilterResponse = await fetch(`${baseUrl}/?q=engagement&category=Engineering&tag=testing`);
        assert.equal(combinedFilterResponse.status, 200);
        assert.match(await combinedFilterResponse.text(), /Engagement route test story/);
        const authorFilterResponse = await fetch(`${baseUrl}/?author=Test+Owner`);
        assert.equal(authorFilterResponse.status, 200);
        assert.match(await authorFilterResponse.text(), /Pagination fixture/);
        const contentAndAuthorResponse = await fetch(`${baseUrl}/?q=engagement&author=Test+Owner`);
        assert.equal(contentAndAuthorResponse.status, 200);
        assert.match(await contentAndAuthorResponse.text(), /Engagement route test story/);
        const nextPage = await fetch(`${baseUrl}/?page=2`);
        assert.equal(nextPage.status, 200);
        assert.match(await nextPage.text(), /Page 2 of/);
        assert.equal((await fetch(`${baseUrl}/?page=not-a-number`)).status, 400);
        assert.equal((await fetch(`${baseUrl}/?q=${"a".repeat(101)}`)).status, 400);

        const firstView = await fetch(`${baseUrl}/blog/${blog._id}`);
        assert.equal(firstView.status, 200);
        const visitorCookie = firstView.headers.get("set-cookie").split(";")[0];
        const repeatedView = await fetch(`${baseUrl}/blog/${blog._id}`, { headers: { Cookie: visitorCookie } });
        assert.equal(repeatedView.status, 200);
        const ownerView = await fetch(`${baseUrl}/blog/${blog._id}`, { headers: { Cookie: `token=${ownerToken}` } });
        assert.equal(ownerView.status, 200);
        const updatedBlog = await Blog.findById(blog._id);
        assert.equal(updatedBlog.viewCount, 1);
    } finally {
        await Promise.all([
            Like.deleteMany({ blogId: { $in: testBlogIds } }),
            Bookmark.deleteMany({ blogId: { $in: testBlogIds } }),
            BlogView.deleteMany({ blogId: { $in: testBlogIds } }),
            Comment.deleteMany({ blogId: { $in: testBlogIds } }),
            Blog.deleteMany({ _id: { $in: testBlogIds } }),
            User.deleteOne({ _id: ownerId }),
        ]);
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
        await mongoose.disconnect();
    }
});
