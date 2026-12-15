
const { Router } = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { createHash, randomBytes } = require("crypto");

const Blog = require("../models/blog");
const Comment = require("../models/comment");
const Like = require("../models/like");
const Bookmark = require("../models/bookmark");
const BlogView = require("../models/blogView");
const { normalizeTags, getReadingTimeMinutes } = require("../services/blog-content");
const { requireAuthentication } = require("../middlewares/authentication");
const {
    UPLOADS_DIRECTORY,
    findExistingUploadPath,
} = require("../services/upload-storage");
const {
    CloudinaryOperationError,
    ImageStorageConfigurationError,
    deleteImage: deleteCloudinaryImage,
    getImageStorageMode,
    uploadFile: uploadCloudinaryFile,
} = require("../services/cloudinary-storage");

const router = Router();
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const MAX_ADDITIONAL_IMAGES = 10;
const VIEWER_COOKIE = "blogify_visitor";
const IMAGE_TYPES = {
    "image/jpeg": { extension: "jpg", signature: (buffer) =>
        buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff },
    "image/png": { extension: "png", signature: (buffer) =>
        buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
    "image/webp": { extension: "webp", signature: (buffer) =>
        buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP" },
};

class UnsupportedImageError extends Error {
    constructor() {
        super("Only JPEG, PNG, and WebP images are allowed.");
        this.name = "UnsupportedImageError";
    }
}

function renderBlogForm(req, res, status, error) {
    return res.status(status).render(req.blog ? "editBlog" : "addBlog", {
        user: req.user,
        blog: req.blog,
        error,
        formData: req.body || {},
    });
}

function getUploadedFiles(req) {
    return req.files ? Object.values(req.files).flat() : [];
}

async function removeUploadedAssets(assets) {
    let firstError;
    for (const asset of assets) {
        const imageAsset = typeof asset === "string" ? { url: asset } : asset;
        if (!imageAsset) {
            continue;
        }

        if (imageAsset.publicId) {
            try {
                await deleteCloudinaryImage(imageAsset.publicId);
            } catch (error) {
                if (!firstError) {
                    firstError = error;
                }
            }
            continue;
        }

        const filePath = await findExistingUploadPath(imageAsset.url);
        if (!filePath) {
            continue;
        }

        try {
            await fs.promises.unlink(filePath);
        } catch (error) {
            if (error.code !== "ENOENT" && !firstError) {
                firstError = error;
            }
        }
    }

    if (firstError) {
        throw firstError;
    }
}

async function cleanupNewUploads(req) {
    for (const file of getUploadedFiles(req)) {
        if (file.cloudinaryAsset && file.cloudinaryAsset.publicId) {
            try {
                await deleteCloudinaryImage(file.cloudinaryAsset.publicId);
            } catch (error) {
                console.error("Could not remove an unassociated Cloudinary image:", error.name || "Error");
            }
        }
        try {
            await fs.promises.unlink(file.path);
        } catch (error) {
            if (error.code !== "ENOENT") {
                console.error("Failed to remove an unassociated blog image:", error.name || "Error");
            }
        }
    }
    req.files = {};
}

async function cleanupStagedFiles(req) {
    for (const file of getUploadedFiles(req)) {
        try {
            await fs.promises.unlink(file.path);
        } catch (error) {
            if (error.code !== "ENOENT") {
                console.error("Failed to remove a staged blog image:", error.name || "Error");
            }
        }
    }
}

function getUploadModeForRequest(req) {
    if (!req.uploadMode) {
        req.uploadMode = getImageStorageMode();
    }
    return req.uploadMode;
}

function getImageAsset(userId, file) {
    if (file.cloudinaryAsset) {
        return {
            url: file.cloudinaryAsset.secureUrl,
            publicId: file.cloudinaryAsset.publicId,
        };
    }
    return {
        url: `/uploads/${userId}/${file.filename}`,
        publicId: "",
    };
}

async function uploadBlogFilesToCloudinary(req, userId) {
    if (getUploadedFiles(req).length === 0) {
        return;
    }
    if (getUploadModeForRequest(req) !== "cloudinary") {
        return;
    }

    for (const file of getUploadedFiles(req)) {
        file.cloudinaryAsset = await uploadCloudinaryFile(file.path, {
            folder: `blogify/blogs/${userId}`,
        });
    }
}

async function restoreComments(comments) {
    if (!comments.length) {
        return;
    }

    await Comment.bulkWrite(comments.map((comment) => ({
        updateOne: {
            filter: { _id: comment._id },
            update: { $setOnInsert: comment },
            upsert: true,
        },
    })));
}

async function loadOwnedBlog(req, res, next) {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) {
        return res.status(404).render("error", {
            statusCode: 404,
            title: "Story not found",
            message: "We couldn’t find the story you were looking for.",
        });
    }

    const blog = await Blog.findById(req.params.id);
    if (!blog) {
        return res.status(404).render("error", {
            statusCode: 404,
            title: "Story not found",
            message: "We couldn’t find the story you were looking for.",
        });
    }

    if (!blog.createdBy || String(blog.createdBy) !== String(req.user._id)) {
        return res.status(403).render("error", {
            statusCode: 403,
            title: "Not your story",
            message: "Only the author can edit or delete this story.",
        });
    }

    req.blog = blog;
    return next();
}

async function findPublicOrOwnedBlog(blogId, userId) {
    if (typeof blogId !== "string" || !/^[a-f\d]{24}$/i.test(blogId)) {
        return null;
    }

    const blog = await Blog.findById(blogId).select("_id createdBy status");
    if (!blog) {
        return null;
    }

    const isPublic = !blog.status || blog.status === "PUBLISHED";
    const isOwner = userId && blog.createdBy && String(blog.createdBy) === String(userId);
    return isPublic || isOwner ? blog : null;
}

function getViewerKey(req, res) {
    if (req.user) {
        return `user:${req.user._id}`;
    }

    let visitorId = req.cookies && req.cookies[VIEWER_COOKIE];
    if (!/^[a-f\d]{32}$/i.test(visitorId || "")) {
        visitorId = randomBytes(16).toString("hex");
        res.cookie(VIEWER_COOKIE, visitorId, {
            httpOnly: true,
            sameSite: "lax",
            secure: process.env.NODE_ENV === "production",
            maxAge: 365 * 24 * 60 * 60 * 1000,
        });
    }

    return `guest:${createHash("sha256").update(visitorId).digest("hex")}`;
}

async function recordUniqueView(blog, req, res) {
    if (req.user && blog.createdBy && String(blog.createdBy._id || blog.createdBy) === String(req.user._id)) {
        return;
    }

    const viewerKey = getViewerKey(req, res);
    try {
        await BlogView.create({ blogId: blog._id, viewerKey });
    } catch (error) {
        if (error.code === 11000) {
            return;
        }
        throw error;
    }

    try {
        await Blog.updateOne({ _id: blog._id }, { $inc: { viewCount: 1 } });
    } catch (error) {
        await BlogView.deleteOne({ blogId: blog._id, viewerKey });
        throw error;
    }
}

async function respondWithEngagement(req, res, kind) {
    const blogId = req.params.id;
    if (!/^[a-f\d]{24}$/i.test(blogId)) {
        return res.status(404).json({ error: "Blog not found." });
    }

    const blog = await findPublicOrOwnedBlog(blogId, req.user._id);
    if (!blog) {
        return res.status(404).json({ error: "Blog not found." });
    }

    const action = req.body && req.body.action;
    if (action !== "add" && action !== "remove") {
        return res.status(400).json({ error: "Choose a valid engagement action." });
    }

    const Model = kind === "like" ? Like : Bookmark;
    const relationship = { blogId: blog._id, userId: req.user._id };
    if (action === "add") {
        try {
            await Model.create(relationship);
        } catch (error) {
            if (error.code !== 11000) {
                throw error;
            }
        }
    } else {
        await Model.deleteOne(relationship);
    }

    const [active, count] = await Promise.all([
        Model.exists(relationship),
        kind === "like" ? Model.countDocuments({ blogId: blog._id }) : Promise.resolve(undefined),
    ]);

    return res.json({
        active: Boolean(active),
        ...(kind === "like" ? { count } : {}),
    });
}

async function renderBlogDetail(req, res, blogId, errorMessage, commentContent, statusCode = 200) {
    if (!/^[a-f\d]{24}$/i.test(blogId)) {
        return res.status(404).render("error", {
            statusCode: 404,
            title: "Story not found",
            message: "We couldn’t find the story you were looking for.",
        });
    }

    const blog = await Blog.findById(blogId).populate("createdBy");
    if (!blog) {
        return res.status(404).render("error", {
            statusCode: 404,
            title: "Story not found",
            message: "We couldn’t find the story you were looking for.",
        });
    }

    const isOwner = req.user && blog.createdBy
        && String(req.user._id) === String(blog.createdBy._id || blog.createdBy);
    if (blog.status && blog.status !== "PUBLISHED" && !isOwner) {
        return res.status(404).render("error", {
            statusCode: 404,
            title: "Story not found",
            message: "We couldn’t find the story you were looking for.",
        });
    }

    await recordUniqueView(blog, req, res);
    const comments = await Comment.find({ blogId }).populate("createdBy");
    const [likesCount, isLiked, isBookmarked] = await Promise.all([
        Like.countDocuments({ blogId: blog._id }),
        req.user ? Like.exists({ blogId: blog._id, userId: req.user._id }) : null,
        req.user ? Bookmark.exists({ blogId: blog._id, userId: req.user._id }) : null,
    ]);

    return res.status(statusCode).render("blog", {
        user: req.user,
        blog,
        comments,
        likesCount,
        isLiked: Boolean(isLiked),
        isBookmarked: Boolean(isBookmarked),
        readingTimeMinutes: getReadingTimeMinutes(blog.body),
        error: errorMessage,
        commentContent: commentContent || "",
    });
}

// Multer Storage Configuration
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        let mode;
        try {
            mode = getUploadModeForRequest(req);
        } catch (error) {
            return cb(error);
        }

        const uploadPath = mode === "cloudinary"
            ? path.join(os.tmpdir(), "blogify-cloudinary-staging")
            : path.resolve(UPLOADS_DIRECTORY, String(req.user._id));
        fs.mkdir(uploadPath, { recursive: true }, (error) => {
            if (error) {
                return cb(error);
            }
            return cb(null, uploadPath);
        });
    },

    filename: function (req, file, cb) {
        const extension = IMAGE_TYPES[file.mimetype].extension;
        const fileName = `${Date.now()}-${randomBytes(12).toString("hex")}.${extension}`;
        cb(null, fileName);
    }
});

const upload = multer({
    storage,
    limits: {
        fileSize: MAX_IMAGE_SIZE,
        files: MAX_ADDITIONAL_IMAGES + 1,
        fields: MAX_ADDITIONAL_IMAGES + 2,
        parts: MAX_ADDITIONAL_IMAGES * 2 + 3,
        fieldSize: 256 * 1024,
    },
    fileFilter: (req, file, cb) => {
        if (!Object.prototype.hasOwnProperty.call(IMAGE_TYPES, file.mimetype)) {
            return cb(new UnsupportedImageError());
        }
        return cb(null, true);
    },
});

function handleBlogUpload(req, res, next) {
    upload.fields([
        { name: "coverImage", maxCount: 1 },
        { name: "additionalImages", maxCount: MAX_ADDITIONAL_IMAGES },
    ])(req, res, async (error) => {
        if (!error) {
            return next();
        }

        await cleanupNewUploads(req);

        if (error instanceof multer.MulterError) {
            const tooLarge = error.code === "LIMIT_FILE_SIZE";
            return renderBlogForm(
                req,
                res,
                tooLarge ? 413 : 400,
                tooLarge
                    ? "Each uploaded image must be 5 MB or smaller."
                    : error.code === "LIMIT_FIELD_VALUE"
                        ? "The story form fields are too large."
                        : error.code === "LIMIT_UNEXPECTED_FILE" || error.code === "LIMIT_FILE_COUNT"
                            ? "Upload one cover image and no more than 10 additional images."
                            : "The image upload could not be processed."
            );
        }

        if (error instanceof UnsupportedImageError) {
            return renderBlogForm(req, res, 400, error.message);
        }
        if (error instanceof ImageStorageConfigurationError) {
            return renderBlogForm(req, res, error.statusCode, error.publicMessage);
        }

        return next(error);
    });
}

async function verifyBlogImages(req, res, next) {
    const files = getUploadedFiles(req);
    for (const file of files) {
        const type = IMAGE_TYPES[file.mimetype];
        let header;
        try {
            const handle = await fs.promises.open(file.path, "r");
            try {
                header = Buffer.alloc(12);
                const { bytesRead } = await handle.read(header, 0, header.length, 0);
                header = header.subarray(0, bytesRead);
            } finally {
                await handle.close();
            }
        } catch (error) {
            await cleanupNewUploads(req);
            return next(error);
        }

        if (!type || !type.signature(header)) {
            await cleanupNewUploads(req);
            return renderBlogForm(req, res, 400, "An uploaded file is not a valid JPEG, PNG, or WebP image.");
        }
    }

    return next();
}

async function rejectInvalidBlogInput(req, res, message) {
    await cleanupNewUploads(req);
    return renderBlogForm(req, res, 400, message);
}

async function validateBlogInput(req, res, next) {
    const formData = req.body && typeof req.body === "object" ? req.body : {};
    const title = typeof formData.title === "string" ? formData.title.trim() : "";
    const body = typeof formData.body === "string" ? formData.body.trim() : "";
    const category = typeof formData.category === "string" ? formData.category.trim() : "";
    const rawTags = typeof formData.tags === "string" ? formData.tags : "";
    const tagValues = rawTags.split(",").map((tag) => tag.trim()).filter(Boolean);
    const tags = normalizeTags(rawTags);

    if (title.length < 3 || title.length > 160) {
        return rejectInvalidBlogInput(req, res, "The title must be between 3 and 160 characters.");
    }

    if (body.length < 20 || body.length > 50000) {
        return rejectInvalidBlogInput(req, res, "The story must be between 20 and 50,000 characters.");
    }

    if (category.length > 60) {
        return rejectInvalidBlogInput(req, res, "A category cannot be longer than 60 characters.");
    }

    if (
        rawTags.length > 400
        || tagValues.length > 10
        || tagValues.some((tag) => tag.length < 2 || tag.length > 30)
    ) {
        return rejectInvalidBlogInput(req, res, "Use up to 10 tags, with each tag no longer than 30 characters.");
    }

    const existingImages = req.blog && Array.isArray(req.blog.additionalImages)
        ? req.blog.additionalImages
        : [];
    const rawRemovals = formData.removeAdditionalImages;
    const removals = rawRemovals === undefined
        ? []
        : Array.isArray(rawRemovals) ? rawRemovals : [rawRemovals];
    const uniqueRemovals = new Set(removals);
    if (
        removals.some((imageURL) => typeof imageURL !== "string" || !existingImages.includes(imageURL))
        || uniqueRemovals.size !== removals.length
    ) {
        return rejectInvalidBlogInput(req, res, "The selected images could not be verified. Reload the page and try again.");
    }

    const additionalFiles = (req.files && req.files.additionalImages) || [];
    if (existingImages.length - removals.length + additionalFiles.length > MAX_ADDITIONAL_IMAGES) {
        return rejectInvalidBlogInput(req, res, "A story can have no more than 10 additional images.");
    }

    req.body.title = title;
    req.body.body = body;
    req.body.category = category;
    req.body.tags = tags;
    req.removeAdditionalImages = removals;
    return next();
}

// Display Add Blog Page
router.get("/add-new", requireAuthentication, (req, res) => {
    return res.render("addBlog", {
        user: req.user,
    });
});

// Display Edit Blog Page
router.get("/:id/edit", requireAuthentication, loadOwnedBlog, (req, res) => {
    return res.render("editBlog", {
        user: req.user,
        blog: req.blog,
    });
});

// Display Single Blog with Comments
router.get("/:id", async (req, res) => {
    return renderBlogDetail(req, res, req.params.id);
});

router.post("/:id/like", requireAuthentication, async (req, res) => {
    return respondWithEngagement(req, res, "like");
});

router.post("/:id/bookmark", requireAuthentication, async (req, res) => {
    return respondWithEngagement(req, res, "bookmark");
});

// Handle Add Blog Form
router.post(
    "/add-new",
    requireAuthentication,
    handleBlogUpload,
    verifyBlogImages,
    validateBlogInput,
    async (req, res, next) => {
        const { title, body } = req.body;
        const coverImage = (req.files && req.files.coverImage && req.files.coverImage[0]) || null;
        const additionalImages = (req.files && req.files.additionalImages) || [];

        let blog;
        try {
            await uploadBlogFilesToCloudinary(req, req.user._id);
            const coverAsset = coverImage ? getImageAsset(req.user._id, coverImage) : null;
            const additionalAssets = additionalImages.map((file) => getImageAsset(req.user._id, file));
            blog = await Blog.create({
                body,
                title,
                category: req.body.category,
                tags: req.body.tags,
                createdBy: req.user._id,
                coverImageURL: coverAsset ? coverAsset.url : undefined,
                coverImagePublicId: coverAsset && coverAsset.publicId ? coverAsset.publicId : undefined,
                additionalImages: additionalAssets.map((asset) => asset.url),
                additionalImagePublicIds: additionalAssets.map((asset) => asset.publicId),
            });
        } catch (error) {
            await cleanupNewUploads(req);
            if (error instanceof CloudinaryOperationError || error instanceof ImageStorageConfigurationError) {
                return renderBlogForm(req, res, error.statusCode, error.publicMessage);
            }
            return next(error);
        }

        if (req.uploadMode === "cloudinary") {
            await cleanupStagedFiles(req);
        }
        return res.redirect(`/blog/${blog._id}`);
    }
);

// Update an existing blog
router.post(
    "/:id/edit",
    requireAuthentication,
    loadOwnedBlog,
    handleBlogUpload,
    verifyBlogImages,
    validateBlogInput,
    async (req, res, next) => {
        const previousCoverAsset = {
            url: req.blog.coverImageURL,
            publicId: req.blog.coverImagePublicId,
        };
        const previousAdditionalImages = Array.isArray(req.blog.additionalImages)
            ? req.blog.additionalImages
            : [];
        const previousAdditionalImagePublicIds = Array.isArray(req.blog.additionalImagePublicIds)
            ? req.blog.additionalImagePublicIds
            : [];
        const previousAdditionalAssets = previousAdditionalImages.map((url, index) => ({
            url,
            publicId: previousAdditionalImagePublicIds[index] || "",
        }));
        const coverImage = (req.files && req.files.coverImage && req.files.coverImage[0]) || null;
        const additionalImages = (req.files && req.files.additionalImages) || [];
        const removedImages = req.removeAdditionalImages || [];

        try {
            await uploadBlogFilesToCloudinary(req, req.user._id);
        } catch (error) {
            await cleanupNewUploads(req);
            if (error instanceof CloudinaryOperationError || error instanceof ImageStorageConfigurationError) {
                return renderBlogForm(req, res, error.statusCode, error.publicMessage);
            }
            return next(error);
        }

        const newAdditionalAssets = additionalImages.map((file) => getImageAsset(req.user._id, file));
        const keptAdditionalAssets = previousAdditionalAssets.filter((asset) => !removedImages.includes(asset.url));
        req.blog.title = req.body.title;
        req.blog.body = req.body.body;
        req.blog.category = req.body.category;
        req.blog.tags = req.body.tags;
        req.blog.additionalImages = [
            ...keptAdditionalAssets.map((asset) => asset.url),
            ...newAdditionalAssets.map((asset) => asset.url),
        ];
        if (
            previousAdditionalImagePublicIds.some(Boolean)
            || removedImages.length > 0
            || additionalImages.length > 0
        ) {
            req.blog.additionalImagePublicIds = [
                ...keptAdditionalAssets.map((asset) => asset.publicId),
                ...newAdditionalAssets.map((asset) => asset.publicId),
            ];
        }
        if (coverImage) {
            const coverAsset = getImageAsset(req.user._id, coverImage);
            req.blog.coverImageURL = coverAsset.url;
            req.blog.coverImagePublicId = coverAsset.publicId || null;
        }

        try {
            await req.blog.save();
        } catch (error) {
            await cleanupNewUploads(req);
            return next(error);
        }

        if (req.uploadMode === "cloudinary") {
            await cleanupStagedFiles(req);
        }

        const removedAssets = previousAdditionalAssets.filter((asset) => removedImages.includes(asset.url));
        if (coverImage && previousCoverAsset.url !== req.blog.coverImageURL) {
            removedAssets.push(previousCoverAsset);
        }
        if (removedAssets.length) {
            try {
                await removeUploadedAssets(removedAssets);
            } catch (error) {
                console.error("Blog updated, but one or more previous images could not be removed:", error.name || "Error");
                return res.status(500).render("error", {
                    statusCode: 500,
                    title: "Story updated",
                    message: "Your story was saved, but an older image could not be cleaned up.",
                });
            }
        }

        return res.redirect(`/blog/${req.blog._id}`);
    }
);

// Delete a blog and its comments
router.post("/:id/delete", requireAuthentication, loadOwnedBlog, async (req, res, next) => {
    const comments = await Comment.find({ blogId: req.blog._id }).lean();

    try {
        await Comment.deleteMany({ blogId: req.blog._id });
        const deletedBlog = await Blog.findOneAndDelete({
            _id: req.blog._id,
            createdBy: req.user._id,
        });

        if (!deletedBlog) {
            await restoreComments(comments);
            return res.status(404).render("error", {
                statusCode: 404,
                title: "Story not found",
                message: "We couldn’t find the story you were looking for.",
            });
        }
    } catch (error) {
        try {
            await restoreComments(comments);
        } catch (restoreError) {
            console.error("Failed to restore comments after blog deletion failed:", restoreError);
        }
        return next(error);
    }

    try {
        const additionalImageURLs = Array.isArray(req.blog.additionalImages)
            ? req.blog.additionalImages
            : [];
        const additionalImagePublicIds = Array.isArray(req.blog.additionalImagePublicIds)
            ? req.blog.additionalImagePublicIds
            : [];
        await removeUploadedAssets([
            {
                url: req.blog.coverImageURL,
                publicId: req.blog.coverImagePublicId,
            },
            ...additionalImageURLs.map((url, index) => ({
                url,
                publicId: additionalImagePublicIds[index] || "",
            })),
        ]);
    } catch (error) {
        console.error("Blog deleted, but one or more images could not be removed:", error.name || "Error");
        return res.status(500).render("error", {
            statusCode: 500,
            title: "Story deleted",
            message: "Your story was deleted, but one or more images could not be cleaned up.",
        });
    }

    return res.redirect("/");
});

// Handle Add Comment
router.post("/comment/:blogId", requireAuthentication, async (req, res) => {
    const formData = req.body && typeof req.body === "object" ? req.body : {};
    const content = typeof formData.content === "string" ? formData.content.trim() : "";
    if (content.length < 1 || content.length > 2000) {
        return renderBlogDetail(
            req,
            res,
            req.params.blogId,
            "A comment must be between 1 and 2,000 characters.",
            content,
            400
        );
    }

    const blog = await findPublicOrOwnedBlog(req.params.blogId, req.user._id);
    if (!blog) {
        return res.status(404).render("error", {
            statusCode: 404,
            title: "Story not found",
            message: "We couldn’t find the story you were looking for.",
        });
    }

    await Comment.create({
        content,
        blogId: blog._id,
        createdBy: req.user._id,
    });

    return res.redirect(`/blog/${blog._id}`);
});

module.exports = router;
