require("dotenv").config();

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Writable } = require("node:stream");
const cookieParser = require("cookie-parser");
const express = require("express");
const mongoose = require("mongoose");
const cloudinary = require("cloudinary").v2;

const Blog = require("../models/blog");
const User = require("../models/user");
const userRoutes = require("../routes/user");
const { checkForAuthenticationCookie } = require("../middlewares/authentication");
const { createTokenForUser, validateToken } = require("../services/authentication");

const testDatabaseUri = process.env.MONGODB_TEST_URI;

test("profile routes validate, upload, replace, and remove only the authenticated user's picture", {
    skip: testDatabaseUri ? false : "MONGODB_TEST_URI is not configured for isolated database integration tests.",
}, async () => {
    const databaseName = new URL(testDatabaseUri).pathname.slice(1);
    assert.match(databaseName, /_test$/i, "MONGODB_TEST_URI must target a database ending in _test");

    await mongoose.connect(testDatabaseUri);
    await Promise.all([User.init(), Blog.init()]);

    const owner = await User.create({
        fullName: "Profile Test Owner",
        email: `${new mongoose.Types.ObjectId()}@test.invalid`,
        password: "profile-test-password",
    });
    const otherUser = await User.create({
        fullName: "Other Profile User",
        email: `${new mongoose.Types.ObjectId()}@test.invalid`,
        password: "profile-test-password",
    });
    const blog = await Blog.create({
        title: "Profile-owned published story",
        body: "A test story visible on the profile page.",
        createdBy: owner._id,
    });
    const ownerToken = createTokenForUser(owner);
    const otherToken = createTokenForUser(otherUser);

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
    app.use("/user", userRoutes);
    app.use((error, req, res, next) => {
        if (res.headersSent) return next(error);
        return res.status(500).json({ error: error.message });
    });

    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}/user`;
    const cookieHeaders = (token) => ({ Cookie: `token=${token}` });
    const pictureForm = (bytes, type, filename = "picture.png") => {
        const form = new FormData();
        form.append("profilePicture", new Blob([bytes], { type }), filename);
        return form;
    };
    const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const createdProfileFiles = [];
    const cloudinaryKeys = [
        "CLOUDINARY_CLOUD_NAME",
        "CLOUDINARY_API_KEY",
        "CLOUDINARY_API_SECRET",
    ];
    const previousCloudinaryValues = Object.fromEntries(
        cloudinaryKeys.map((key) => [key, process.env[key]])
    );
    const originalCloudinaryUploadStream = cloudinary.uploader.upload_stream;
    const originalCloudinaryDestroy = cloudinary.uploader.destroy;

    try {
        const anonymousProfile = await fetch(`${baseUrl}/profile`, { redirect: "manual" });
        assert.equal(anonymousProfile.status, 302);
        assert.equal(anonymousProfile.headers.get("location"), "/user/signin");

        const anonymousUpload = await fetch(`${baseUrl}/profile/picture`, {
            method: "POST",
            body: pictureForm(pngSignature, "image/png"),
        });
        assert.equal(anonymousUpload.status, 401);

        const profileResponse = await fetch(`${baseUrl}/profile`, { headers: cookieHeaders(ownerToken) });
        assert.equal(profileResponse.status, 200);
        const profileHtml = await profileResponse.text();
        assert.match(profileHtml, /Profile-owned published story/);
        assert.match(profileHtml, /Upload Profile Picture/);
        assert.match(profileHtml, /Account Settings/);

        const otherProfile = await fetch(`${baseUrl}/profile`, { headers: cookieHeaders(otherToken) });
        assert.doesNotMatch(await otherProfile.text(), /Profile-owned published story/);

        const updateProfile = await fetch(`${baseUrl}/profile`, {
            method: "POST",
            headers: { ...cookieHeaders(ownerToken), "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ fullName: "Updated Profile Owner", bio: "A concise profile bio." }),
            redirect: "manual",
        });
        assert.equal(updateProfile.status, 302);
        const updatedOwner = await User.findById(owner._id);
        assert.equal(updatedOwner.fullName, "Updated Profile Owner");
        assert.equal(updatedOwner.bio, "A concise profile bio.");
        const invalidName = await fetch(`${baseUrl}/profile`, {
            method: "POST",
            headers: { ...cookieHeaders(ownerToken), "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ fullName: " ", bio: "" }),
        });
        assert.equal(invalidName.status, 400);
        const invalidBio = await fetch(`${baseUrl}/profile`, {
            method: "POST",
            headers: { ...cookieHeaders(ownerToken), "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ fullName: "Updated Profile Owner", bio: "x".repeat(501) }),
        });
        assert.equal(invalidBio.status, 400);
        const otherProfileUpdate = await fetch(`${baseUrl}/profile`, {
            method: "POST",
            headers: { ...cookieHeaders(otherToken), "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ fullName: "Changed Other User", bio: "" }),
            redirect: "manual",
        });
        assert.equal(otherProfileUpdate.status, 302);
        assert.equal((await User.findById(owner._id)).fullName, "Updated Profile Owner");

        const unsupportedMime = await fetch(`${baseUrl}/profile/picture`, {
            method: "POST",
            headers: cookieHeaders(ownerToken),
            body: pictureForm(Buffer.from("not an image"), "text/plain", "notes.txt"),
        });
        assert.equal(unsupportedMime.status, 400);
        assert.match(await unsupportedMime.text(), /JPG, PNG, or WEBP/);

        const invalidSignature = await fetch(`${baseUrl}/profile/picture`, {
            method: "POST",
            headers: cookieHeaders(ownerToken),
            body: pictureForm(Buffer.from("not a png"), "image/png"),
        });
        assert.equal(invalidSignature.status, 400);
        assert.match(await invalidSignature.text(), /not a valid JPG, PNG, or WEBP/);

        const tooLarge = await fetch(`${baseUrl}/profile/picture`, {
            method: "POST",
            headers: cookieHeaders(ownerToken),
            body: pictureForm(Buffer.alloc(5 * 1024 * 1024 + 1, 0), "image/png"),
        });
        assert.equal(tooLarge.status, 413);
        assert.match(await tooLarge.text(), /5 MB or smaller/);

        const firstUpload = await fetch(`${baseUrl}/profile/picture`, {
            method: "POST",
            headers: cookieHeaders(ownerToken),
            body: pictureForm(pngSignature, "image/png"),
            redirect: "manual",
        });
        assert.equal(firstUpload.status, 302);
        const ownerAfterFirstUpload = await User.findById(owner._id);
        const firstImagePath = path.resolve("public", `.${ownerAfterFirstUpload.profileImageURL}`);
        createdProfileFiles.push(firstImagePath);
        assert.match(ownerAfterFirstUpload.profileImageURL, new RegExp(`^/uploads/profiles/${owner._id}/\\d+-[a-f\\d]{24}\\.png$`, "i"));
        assert.equal(await fs.stat(firstImagePath).then(() => true), true);
        const firstUploadCookie = firstUpload.headers.get("set-cookie").match(/token=([^;]+)/)[1];
        assert.equal(validateToken(firstUploadCookie).profileImageURL, ownerAfterFirstUpload.profileImageURL);
        const navbarAfterUpload = await fetch(`${baseUrl}/profile`, { headers: cookieHeaders(firstUploadCookie) });
        assert.match(await navbarAfterUpload.text(), new RegExp(`src="${ownerAfterFirstUpload.profileImageURL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));

        const jpegSignature = Buffer.from([0xff, 0xd8, 0xff]);
        const replacement = await fetch(`${baseUrl}/profile/picture`, {
            method: "POST",
            headers: cookieHeaders(ownerToken),
            body: pictureForm(jpegSignature, "image/jpeg", "replacement.jpg"),
            redirect: "manual",
        });
        assert.equal(replacement.status, 302);
        const ownerAfterReplacement = await User.findById(owner._id);
        const replacementPath = path.resolve("public", `.${ownerAfterReplacement.profileImageURL}`);
        createdProfileFiles.push(replacementPath);
        assert.match(ownerAfterReplacement.profileImageURL, /\.jpg$/);
        await assert.rejects(fs.stat(firstImagePath), { code: "ENOENT" });
        assert.equal(await fs.stat(replacementPath).then(() => true), true);

        const webpSignature = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
        const webpUpload = await fetch(`${baseUrl}/profile/picture`, {
            method: "POST",
            headers: cookieHeaders(ownerToken),
            body: pictureForm(webpSignature, "image/webp", "profile.webp"),
            redirect: "manual",
        });
        assert.equal(webpUpload.status, 302);
        const ownerAfterWebp = await User.findById(owner._id);
        const webpPath = path.resolve("public", `.${ownerAfterWebp.profileImageURL}`);
        createdProfileFiles.push(webpPath);
        assert.match(ownerAfterWebp.profileImageURL, /\.webp$/);
        await assert.rejects(fs.stat(replacementPath), { code: "ENOENT" });

        const anonymousRemoval = await fetch(`${baseUrl}/profile/picture/remove`, {
            method: "POST",
        });
        assert.equal(anonymousRemoval.status, 401);

        const removePicture = await fetch(`${baseUrl}/profile/picture/remove`, {
            method: "POST",
            headers: cookieHeaders(ownerToken),
            redirect: "manual",
        });
        assert.equal(removePicture.status, 302);
        assert.equal((await User.findById(owner._id)).profileImageURL, "/images/default.png");
        await assert.rejects(fs.stat(webpPath), { code: "ENOENT" });

        process.env.CLOUDINARY_CLOUD_NAME = "test-cloud";
        process.env.CLOUDINARY_API_KEY = "test-key";
        process.env.CLOUDINARY_API_SECRET = "test-secret";
        const deletedCloudinaryIds = [];
        let cloudinaryUploadCount = 0;
        cloudinary.uploader.upload_stream = (options, callback) => {
            assert.equal(typeof callback, "function");
            const stream = new Writable({
                write(chunk, encoding, done) {
                    done();
                },
            });
            stream.on("finish", () => callback(new Error("private provider response")));
            return stream;
        };
        const failedCloudProfileUpload = await fetch(`${baseUrl}/profile/picture`, {
            method: "POST",
            headers: cookieHeaders(ownerToken),
            body: pictureForm(pngSignature, "image/png"),
        });
        const failedCloudProfileHtml = await failedCloudProfileUpload.text();
        assert.equal(failedCloudProfileUpload.status, 502);
        assert.match(failedCloudProfileHtml, /Cloud image storage could not complete/);
        assert.doesNotMatch(failedCloudProfileHtml, /private provider response/);
        assert.equal((await User.findById(owner._id)).profileImageURL, "/images/default.png");

        cloudinary.uploader.upload_stream = (options, callback) => {
            assert.equal(options.folder, `blogify/profiles/${owner._id}`);
            assert.equal(options.resource_type, "image");
            assert.equal(typeof callback, "function");
            cloudinaryUploadCount += 1;
            const publicId = `blogify/profiles/${owner._id}/${cloudinaryUploadCount}`;
            const stream = new Writable({
                write(chunk, encoding, done) {
                    done();
                },
            });
            stream.on("finish", () => callback(null, {
                secure_url: `https://res.cloudinary.com/test-cloud/image/upload/${cloudinaryUploadCount}.png`,
                public_id: publicId,
            }));
            return stream;
        };
        cloudinary.uploader.destroy = async (publicId) => {
            deletedCloudinaryIds.push(publicId);
            return { result: "ok" };
        };

        const cloudProfileUpload = await fetch(`${baseUrl}/profile/picture`, {
            method: "POST",
            headers: cookieHeaders(ownerToken),
            body: pictureForm(pngSignature, "image/png"),
            redirect: "manual",
        });
        assert.equal(cloudProfileUpload.status, 302);
        const ownerAfterCloudUpload = await User.findById(owner._id);
        assert.equal(ownerAfterCloudUpload.profileImageURL, "https://res.cloudinary.com/test-cloud/image/upload/1.png");
        assert.equal(ownerAfterCloudUpload.profileImagePublicId, `blogify/profiles/${owner._id}/1`);

        const cloudProfileReplacement = await fetch(`${baseUrl}/profile/picture`, {
            method: "POST",
            headers: cookieHeaders(ownerToken),
            body: pictureForm(Buffer.from([0xff, 0xd8, 0xff]), "image/jpeg", "replacement.jpg"),
            redirect: "manual",
        });
        assert.equal(cloudProfileReplacement.status, 302);
        const ownerAfterCloudReplacement = await User.findById(owner._id);
        assert.equal(ownerAfterCloudReplacement.profileImagePublicId, `blogify/profiles/${owner._id}/2`);
        assert.deepEqual(deletedCloudinaryIds, [`blogify/profiles/${owner._id}/1`]);

        const removeCloudProfilePicture = await fetch(`${baseUrl}/profile/picture/remove`, {
            method: "POST",
            headers: cookieHeaders(ownerToken),
            redirect: "manual",
        });
        assert.equal(removeCloudProfilePicture.status, 302);
        assert.equal((await User.findById(owner._id)).profileImageURL, "/images/default.png");
        assert.deepEqual(deletedCloudinaryIds, [
            `blogify/profiles/${owner._id}/1`,
            `blogify/profiles/${owner._id}/2`,
        ]);
    } finally {
        cloudinary.uploader.upload_stream = originalCloudinaryUploadStream;
        cloudinary.uploader.destroy = originalCloudinaryDestroy;
        for (const [key, value] of Object.entries(previousCloudinaryValues)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
        await Promise.all(createdProfileFiles.map((filePath) => fs.unlink(filePath).catch((error) => {
            if (error.code !== "ENOENT") throw error;
        })));
        await fs.rm(path.resolve("public", "uploads", "profiles", String(owner._id)), { recursive: true, force: true });
        await Promise.all([
            Blog.deleteOne({ _id: blog._id }),
            User.deleteMany({ _id: { $in: [owner._id, otherUser._id] } }),
        ]);
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
        await mongoose.disconnect();
    }
});
