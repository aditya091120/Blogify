require("dotenv").config();

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { createHmac, randomBytes } = require("node:crypto");
const cookieParser = require("cookie-parser");
const express = require("express");
const mongoose = require("mongoose");
const cloudinary = require("cloudinary").v2;

const app = require("../app");
const Blog = require("../models/blog");
const BlogView = require("../models/blogView");
const Bookmark = require("../models/bookmark");
const Comment = require("../models/comment");
const Like = require("../models/like");
const User = require("../models/user");
const { createTokenForUser } = require("../services/authentication");

const testDatabaseUri = process.env.MONGODB_TEST_URI;

test("signup, signin, logout, blog ownership, comments, and image validation work together", {
    skip: testDatabaseUri ? false : "MONGODB_TEST_URI is not configured for isolated database integration tests.",
}, async () => {
    const databaseName = new URL(testDatabaseUri).pathname.slice(1);
    assert.match(databaseName, /_test$/i, "MONGODB_TEST_URI must target a database ending in _test");

    await mongoose.connect(testDatabaseUri);
    await Promise.all([
        Blog.init(),
        BlogView.init(),
        Bookmark.init(),
        Comment.init(),
        Like.init(),
        User.init(),
    ]);

    const suffix = new mongoose.Types.ObjectId().toString();
    const email = `blogify-${suffix}@test.invalid`;
    const createdUserIds = [];
    const createdBlogIds = [];
    const appServer = app.listen(0);
    await new Promise((resolve) => appServer.once("listening", resolve));
    const baseUrl = `http://127.0.0.1:${appServer.address().port}`;
    const formHeaders = (token) => ({
        "Content-Type": "application/x-www-form-urlencoded",
        ...(token ? { Cookie: `token=${token}` } : {}),
    });
    const submit = (url, values, token) => fetch(`${baseUrl}${url}`, {
        method: "POST",
        headers: formHeaders(token),
        body: new URLSearchParams(values),
        redirect: "manual",
    });

    try {
        const invalidSignup = await submit("/user/signup", {
            fullName: "Test User",
            email,
            password: "short",
        });
        assert.equal(invalidSignup.status, 400);

        const signup = await submit("/user/signup", {
            fullName: "  Blogify Test User  ",
            email,
            password: "valid-test-password",
        });
        assert.equal(signup.status, 302);
        assert.equal(signup.headers.get("location"), "/user/signin");

        const owner = await User.findOne({ email });
        assert.ok(owner);
        createdUserIds.push(owner._id);
        assert.match(owner.password, /^scrypt\$/);
        assert.notEqual(owner.password, "valid-test-password");

        const duplicateSignup = await submit("/user/signup", {
            fullName: "Another Name",
            email,
            password: "valid-test-password",
        });
        assert.equal(duplicateSignup.status, 409);

        const invalidCredentials = await submit("/user/signin", {
            email,
            password: "incorrect-password",
        });
        assert.equal(invalidCredentials.status, 401);
        assert.match(await invalidCredentials.text(), /Email or password is incorrect/);

        const signin = await submit("/user/signin", {
            email,
            password: "valid-test-password",
        });
        assert.equal(signin.status, 302);
        const authCookie = signin.headers.get("set-cookie");
        assert.match(authCookie, /HttpOnly/i);
        assert.match(authCookie, /SameSite=Lax/i);
        assert.match(authCookie, /Max-Age=7776000/i);
        if (process.env.NODE_ENV === "production") {
            assert.match(authCookie, /Secure/i);
        }
        const token = authCookie.match(/token=([^;]+)/)[1];

        const legacyEmail = `legacy-${suffix}@test.invalid`;
        const legacyPassword = "legacy-test-password";
        const legacySalt = randomBytes(16).toString("hex");
        const legacyUserId = new mongoose.Types.ObjectId();
        await User.collection.insertOne({
            _id: legacyUserId,
            fullName: "Legacy Test User",
            email: legacyEmail,
            salt: legacySalt,
            password: createHmac("sha256", legacySalt).update(legacyPassword).digest("hex"),
            profileImageURL: "/images/default.png",
            bio: "",
            role: "USER",
            createdAt: new Date(),
            updatedAt: new Date(),
        });
        createdUserIds.push(legacyUserId);
        const legacySignin = await submit("/user/signin", {
            email: legacyEmail,
            password: legacyPassword,
        });
        assert.equal(legacySignin.status, 302);
        assert.match((await User.findById(legacyUserId)).password, /^scrypt\$/);

        const logout = await fetch(`${baseUrl}/user/logout`, {
            method: "POST",
            headers: { Cookie: `token=${token}` },
            redirect: "manual",
        });
        assert.equal(logout.status, 302);
        assert.match(logout.headers.get("set-cookie"), /token=;/);

        const otherUser = await User.create({
            fullName: "Blogify Other User",
            email: `other-${suffix}@test.invalid`,
            password: "another-test-password",
        });
        createdUserIds.push(otherUser._id);
        const otherToken = createTokenForUser(otherUser);

        const createBlog = await submit("/blog/add-new", {
            title: "Production readiness test story",
            body: "A test story body with enough detail to exercise Blogify publishing.",
            category: "Testing",
            tags: "production, testing",
        }, token);
        assert.equal(createBlog.status, 302);
        const blogId = createBlog.headers.get("location").split("/").pop();
        createdBlogIds.push(new mongoose.Types.ObjectId(blogId));

        const details = await fetch(`${baseUrl}/blog/${blogId}`, {
            headers: { Cookie: `token=${token}` },
        });
        assert.equal(details.status, 200);
        assert.match(await details.text(), /Production readiness test story/);

        const unauthorizedEdit = await fetch(`${baseUrl}/blog/${blogId}/edit`, {
            headers: { Cookie: `token=${otherToken}` },
        });
        assert.equal(unauthorizedEdit.status, 403);

        const unauthorizedDelete = await fetch(`${baseUrl}/blog/${blogId}/delete`, {
            method: "POST",
            headers: { Cookie: `token=${otherToken}` },
            redirect: "manual",
        });
        assert.equal(unauthorizedDelete.status, 403);
        assert.ok(await Blog.exists({ _id: blogId }));

        const invalidComment = await submit(`/blog/comment/${blogId}`, { content: "  " }, token);
        assert.equal(invalidComment.status, 400);
        assert.match(await invalidComment.text(), /comment must be between 1 and 2,000 characters/i);
        assert.equal(await Comment.countDocuments({ blogId }), 0);

        const comment = await submit(`/blog/comment/${blogId}`, {
            content: "A valid test comment.",
        }, token);
        assert.equal(comment.status, 302);
        assert.equal(await Comment.countDocuments({ blogId }), 1);

        const editBlog = await submit(`/blog/${blogId}/edit`, {
            title: "Updated production readiness test story",
            body: "The updated test story remains long enough to satisfy blog validation.",
            category: "Testing",
            tags: "",
        }, token);
        assert.equal(editBlog.status, 302);
        assert.equal((await Blog.findById(blogId)).title, "Updated production readiness test story");

        const badUpload = new FormData();
        badUpload.append("title", "Upload validation test story");
        badUpload.append("body", "This is a test story body with enough detail for upload validation.");
        badUpload.append("coverImage", new Blob(["not an image"], { type: "text/plain" }), "notes.txt");
        const invalidUpload = await fetch(`${baseUrl}/blog/add-new`, {
            method: "POST",
            headers: { Cookie: `token=${token}` },
            body: badUpload,
        });
        assert.equal(invalidUpload.status, 400);
        assert.match(await invalidUpload.text(), /Only JPEG, PNG, and WebP/);

        const cloudinaryKeys = [
            "CLOUDINARY_CLOUD_NAME",
            "CLOUDINARY_API_KEY",
            "CLOUDINARY_API_SECRET",
        ];
        const previousCloudinaryValues = Object.fromEntries(
            cloudinaryKeys.map((key) => [key, process.env[key]])
        );
        const originalCloudinaryUpload = cloudinary.uploader.upload;
        const originalCloudinaryDestroy = cloudinary.uploader.destroy;
        const uploadedAssets = [];
        const deletedPublicIds = [];
        try {
            process.env.CLOUDINARY_CLOUD_NAME = "test-cloud";
            process.env.CLOUDINARY_API_KEY = "test-key";
            process.env.CLOUDINARY_API_SECRET = "test-secret";
            let failedUploadPath;
            cloudinary.uploader.upload = async function (filePath) {
                failedUploadPath = filePath;
                throw new Error("private provider response");
            };
            const failedCloudForm = new FormData();
            failedCloudForm.append("title", "Cloudinary failure test story");
            failedCloudForm.append("body", "A test story body with enough detail to verify safe upload failure handling.");
            failedCloudForm.append("coverImage", new Blob([
                Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            ], { type: "image/png" }), "cover.png");
            const failedCloudUpload = await fetch(`${baseUrl}/blog/add-new`, {
                method: "POST",
                headers: { Cookie: `token=${token}` },
                body: failedCloudForm,
            });
            const failedCloudHtml = await failedCloudUpload.text();
            assert.equal(failedCloudUpload.status, 502);
            assert.match(failedCloudHtml, /Cloud image storage could not complete/);
            assert.doesNotMatch(failedCloudHtml, /private provider response/);
            assert.equal(await Blog.exists({ title: "Cloudinary failure test story" }), null);
            await assert.rejects(fs.stat(failedUploadPath), { code: "ENOENT" });

            cloudinary.uploader.upload = async function (filePath, options) {
                assert.equal(arguments.length, 2);
                const publicId = `blogify/test/${suffix}/${uploadedAssets.length + 1}`;
                uploadedAssets.push({ filePath, folder: options.folder, publicId });
                return {
                    secure_url: `https://res.cloudinary.com/test-cloud/image/upload/${publicId}.png`,
                    public_id: publicId,
                };
            };
            cloudinary.uploader.destroy = async (publicId) => {
                deletedPublicIds.push(publicId);
                return { result: "ok" };
            };

            const cloudUploadForm = new FormData();
            cloudUploadForm.append("title", "Cloudinary storage test story");
            cloudUploadForm.append("body", "A test story body with enough detail to verify cloud image handling.");
            cloudUploadForm.append("coverImage", new Blob([
                Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            ], { type: "image/png" }), "cover.png");
            cloudUploadForm.append("additionalImages", new Blob([
                Buffer.from([0xff, 0xd8, 0xff]),
            ], { type: "image/jpeg" }), "additional.jpg");
            const cloudUpload = await fetch(`${baseUrl}/blog/add-new`, {
                method: "POST",
                headers: { Cookie: `token=${token}` },
                body: cloudUploadForm,
                redirect: "manual",
            });
            const cloudBlog = await Blog.findOne({ title: "Cloudinary storage test story" });
            if (cloudBlog) {
                createdBlogIds.push(cloudBlog._id);
            }
            assert.equal(cloudUpload.status, 302);
            assert.ok(cloudBlog);
            assert.match(cloudBlog.coverImageURL, /^https:\/\/res\.cloudinary\.com\//);
            assert.equal(cloudBlog.coverImagePublicId, uploadedAssets[0].publicId);
            assert.match(cloudBlog.additionalImages[0], /^https:\/\/res\.cloudinary\.com\//);
            assert.deepEqual(cloudBlog.additionalImagePublicIds, [uploadedAssets[1].publicId]);
            assert.equal(uploadedAssets.length, 2);
            assert.ok(uploadedAssets.every((asset) => asset.folder === `blogify/blogs/${owner._id}`));
            for (const asset of uploadedAssets) {
                await assert.rejects(fs.stat(asset.filePath), { code: "ENOENT" });
            }

            const editCloudForm = new FormData();
            editCloudForm.append("title", "Cloudinary storage test story updated");
            editCloudForm.append("body", "The updated story verifies Cloudinary image replacement and removal.");
            editCloudForm.append("category", "Testing");
            editCloudForm.append("tags", "");
            editCloudForm.append("removeAdditionalImages", cloudBlog.additionalImages[0]);
            editCloudForm.append("coverImage", new Blob([
                Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            ], { type: "image/png" }), "replacement-cover.png");
            editCloudForm.append("additionalImages", new Blob([
                Buffer.from([0xff, 0xd8, 0xff]),
            ], { type: "image/jpeg" }), "replacement-additional.jpg");
            const cloudEdit = await fetch(`${baseUrl}/blog/${cloudBlog._id}/edit`, {
                method: "POST",
                headers: { Cookie: `token=${token}` },
                body: editCloudForm,
                redirect: "manual",
            });
            assert.equal(cloudEdit.status, 302);
            const updatedCloudBlog = await Blog.findById(cloudBlog._id);
            assert.equal(updatedCloudBlog.coverImagePublicId, uploadedAssets[2].publicId);
            assert.deepEqual(updatedCloudBlog.additionalImagePublicIds, [uploadedAssets[3].publicId]);
            assert.deepEqual(deletedPublicIds, [
                uploadedAssets[1].publicId,
                uploadedAssets[0].publicId,
            ]);
            for (const asset of uploadedAssets.slice(2)) {
                await assert.rejects(fs.stat(asset.filePath), { code: "ENOENT" });
            }

            const cloudDelete = await fetch(`${baseUrl}/blog/${cloudBlog._id}/delete`, {
                method: "POST",
                headers: { Cookie: `token=${token}` },
                redirect: "manual",
            });
            assert.equal(cloudDelete.status, 302);
            assert.deepEqual(deletedPublicIds, [
                uploadedAssets[1].publicId,
                uploadedAssets[0].publicId,
                uploadedAssets[2].publicId,
                uploadedAssets[3].publicId,
            ]);
        } finally {
            cloudinary.uploader.upload = originalCloudinaryUpload;
            cloudinary.uploader.destroy = originalCloudinaryDestroy;
            for (const [key, value] of Object.entries(previousCloudinaryValues)) {
                if (value === undefined) delete process.env[key];
                else process.env[key] = value;
            }
        }

        const deleteBlog = await fetch(`${baseUrl}/blog/${blogId}/delete`, {
            method: "POST",
            headers: { Cookie: `token=${token}` },
            redirect: "manual",
        });
        assert.equal(deleteBlog.status, 302);
        assert.equal(await Blog.exists({ _id: blogId }), null);
        assert.equal(await Comment.countDocuments({ blogId }), 0);

        for (let attempt = 0; attempt < 2; attempt += 1) {
            const duplicateAttempt = await submit("/user/signup", {
                fullName: "Another Name",
                email,
                password: "valid-test-password",
            });
            assert.equal(duplicateAttempt.status, 409);
        }
        const limitedSignup = await submit("/user/signup", {
            fullName: "Another Name",
            email,
            password: "valid-test-password",
        });
        assert.equal(limitedSignup.status, 429);
        assert.ok(Number(limitedSignup.headers.get("retry-after")) > 0);
    } finally {
        await Promise.all([
            Comment.deleteMany({ blogId: { $in: createdBlogIds } }),
            BlogView.deleteMany({ blogId: { $in: createdBlogIds } }),
            Bookmark.deleteMany({ blogId: { $in: createdBlogIds } }),
            Like.deleteMany({ blogId: { $in: createdBlogIds } }),
            Blog.deleteMany({ _id: { $in: createdBlogIds } }),
            User.deleteMany({ _id: { $in: createdUserIds } }),
        ]);
        await new Promise((resolve, reject) => appServer.close((error) => error ? reject(error) : resolve()));
        await mongoose.disconnect();
    }
});
