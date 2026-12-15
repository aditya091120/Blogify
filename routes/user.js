
const { Router } = require("express");
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const { randomBytes } = require("crypto");
const User = require("../models/user");
const Blog = require("../models/blog");
const Like = require("../models/like");
const Bookmark = require("../models/bookmark");
const { requireAuthentication } = require("../middlewares/authentication");
const { signinRateLimit, signupRateLimit } = require("../middlewares/authRateLimit");
const { getReadingTimeMinutes } = require("../services/blog-content");
const {
    AuthenticationError,
    createTokenForUser,
    getAuthCookieClearOptions,
    getAuthCookieOptions,
} = require("../services/authentication");
const {
    DEFAULT_UPLOADS_DIRECTORY,
    UPLOADS_DIRECTORY,
    findExistingUploadPath,
    getUploadPath,
} = require("../services/upload-storage");
const {
    CloudinaryOperationError,
    ImageStorageConfigurationError,
    deleteImage: deleteCloudinaryImage,
    getImageStorageMode,
    uploadBuffer: uploadCloudinaryBuffer,
} = require("../services/cloudinary-storage");

const router = Router();
const MAX_PROFILE_IMAGE_SIZE = 5 * 1024 * 1024;
const DEFAULT_PROFILE_IMAGE = "/images/default.png";
const PROFILE_UPLOAD_DIRECTORY = path.resolve(UPLOADS_DIRECTORY, "profiles");
const PROFILE_IMAGE_TYPES = {
    "image/jpeg": {
        extension: "jpg",
        signature: (buffer) => buffer.length >= 3
            && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
    },
    "image/png": {
        extension: "png",
        signature: (buffer) => buffer.length >= 8
            && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    },
    "image/webp": {
        extension: "webp",
        signature: (buffer) => buffer.length >= 12
            && buffer.toString("ascii", 0, 4) === "RIFF"
            && buffer.toString("ascii", 8, 12) === "WEBP",
    },
};

class UnsupportedProfileImageError extends Error {
    constructor() {
        super("Choose a JPG, PNG, or WEBP image.");
        this.name = "UnsupportedProfileImageError";
    }
}

const profilePictureUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PROFILE_IMAGE_SIZE, files: 1, fields: 0, parts: 1 },
    fileFilter: (req, file, callback) => {
        if (!Object.prototype.hasOwnProperty.call(PROFILE_IMAGE_TYPES, file.mimetype)) {
            return callback(new UnsupportedProfileImageError());
        }
        return callback(null, true);
    },
});

function refreshUserCookie(res, user) {
    return res.cookie("token", createTokenForUser(user), getAuthCookieOptions());
}

function renderMissingAccount(res) {
    return res.status(404).render("error", {
        statusCode: 404,
        title: "Account not found",
        message: "This account is no longer available.",
    });
}

function getOwnedProfileImagePath(imageURL, userId) {
    const prefix = `/uploads/profiles/${String(userId)}/`;
    if (typeof imageURL !== "string" || !imageURL.startsWith(prefix)) {
        return null;
    }

    const filename = imageURL.slice(prefix.length);
    if (!/^\d+-[a-f\d]{24}\.(?:jpg|png|webp)$/i.test(filename)) {
        return null;
    }

    const uploadDirectories = [...new Set([DEFAULT_UPLOADS_DIRECTORY, UPLOADS_DIRECTORY])];
    for (const uploadDirectory of uploadDirectories) {
        const userDirectory = path.resolve(uploadDirectory, "profiles", String(userId));
        const imagePath = getUploadPath(imageURL, uploadDirectory);
        if (imagePath && path.dirname(imagePath) === userDirectory) {
            return imagePath;
        }
    }
    return null;
}

async function removeOwnedProfileImage(imageURL, publicId, userId) {
    if (publicId) {
        try {
            await deleteCloudinaryImage(publicId);
        } catch (error) {
            console.error("Could not remove a replaced Cloudinary profile image:", error.name || "Error");
        }
        return;
    }

    const imagePath = getOwnedProfileImagePath(imageURL, userId);
    if (!imagePath) {
        return;
    }

    try {
        const existingImagePath = await findExistingUploadPath(imageURL);
        if (existingImagePath) {
            await fs.promises.unlink(existingImagePath);
        }
    } catch (error) {
        if (error.code !== "ENOENT") {
            console.error("Could not remove a replaced profile image:", error.name || "Error");
        }
    }
}

async function renderProfileEdit(req, res, statusCode, errorMessage, next) {
    try {
        const profileUser = await User.findById(req.user._id).select("fullName email bio profileImageURL");
        if (!profileUser) {
            return renderMissingAccount(res);
        }
        return res.status(statusCode).render("profileEdit", {
            profileUser,
            error: errorMessage,
        });
    } catch (error) {
        return next(error);
    }
}

function handleProfilePictureUpload(req, res, next) {
    profilePictureUpload.single("profilePicture")(req, res, (error) => {
        if (!error) {
            return next();
        }
        if (error instanceof multer.MulterError) {
            const tooLarge = error.code === "LIMIT_FILE_SIZE";
            return renderProfileEdit(
                req,
                res,
                tooLarge ? 413 : 400,
                tooLarge
                    ? "Profile pictures must be 5 MB or smaller."
                    : "Choose one JPG, PNG, or WEBP image.",
                next
            );
        }
        if (error instanceof UnsupportedProfileImageError) {
            return renderProfileEdit(req, res, 400, error.message, next);
        }
        return next(error);
    });
}

router.get("/profile", requireAuthentication, async (req, res, next) => {
    try {
        const profileUser = await User.findById(req.user._id)
            .select("fullName email bio profileImageURL")
            .lean();
        if (!profileUser) {
            return renderMissingAccount(res);
        }

        const blogs = await Blog.find({
            createdBy: profileUser._id,
            $or: [{ status: "PUBLISHED" }, { status: { $exists: false } }],
        })
            .select("title body coverImageURL createdAt")
            .sort({ createdAt: -1 })
            .lean();

        return res.render("profile", {
            profileUser,
            blogs: blogs.map((blog) => ({
                ...blog,
                readingTimeMinutes: getReadingTimeMinutes(blog.body),
            })),
        });
    } catch (error) {
        return next(error);
    }
});

router.get("/profile/edit", requireAuthentication, async (req, res, next) => {
    try {
        const profileUser = await User.findById(req.user._id)
            .select("fullName email bio profileImageURL")
            .lean();
        if (!profileUser) {
            return renderMissingAccount(res);
        }
        return res.render("profileEdit", { profileUser });
    } catch (error) {
        return next(error);
    }
});

router.get("/settings", requireAuthentication, (req, res) => {
    return res.redirect("/user/profile/edit#profile-details");
});

router.post("/profile", requireAuthentication, async (req, res, next) => {
    const formData = req.body && typeof req.body === "object" ? req.body : {};
    const fullName = typeof formData.fullName === "string" ? formData.fullName.trim() : "";
    const bio = typeof formData.bio === "string" ? formData.bio.trim() : "";
    if (fullName.length < 2 || fullName.length > 80) {
        return renderProfileEdit(req, res, 400, "Your name must be between 2 and 80 characters.", next);
    }
    if (bio.length > 500) {
        return renderProfileEdit(req, res, 400, "Your bio must be 500 characters or fewer.", next);
    }

    try {
        const user = await User.findById(req.user._id);
        if (!user) {
            return renderMissingAccount(res);
        }
        user.fullName = fullName;
        user.bio = bio;
        await user.save();
        refreshUserCookie(res, user);
        return res.redirect("/user/profile");
    } catch (error) {
        return next(error);
    }
});

router.post(
    "/profile/picture",
    requireAuthentication,
    handleProfilePictureUpload,
    async (req, res, next) => {
        if (!req.file) {
            return renderProfileEdit(req, res, 400, "Choose a profile picture to upload.", next);
        }

        const imageType = PROFILE_IMAGE_TYPES[req.file.mimetype];
        if (!imageType || !imageType.signature(req.file.buffer)) {
            return renderProfileEdit(req, res, 400, "The selected file is not a valid JPG, PNG, or WEBP image.", next);
        }

        let uploadMode;
        try {
            uploadMode = getImageStorageMode();
        } catch (error) {
            if (error instanceof ImageStorageConfigurationError) {
                return renderProfileEdit(req, res, error.statusCode, error.publicMessage, next);
            }
            return next(error);
        }

        let newImagePath;
        let newCloudinaryAsset;
        let imageSaved = false;
        try {
            const user = await User.findById(req.user._id);
            if (!user) {
                return renderMissingAccount(res);
            }

            const previousImageURL = user.profileImageURL;
            const previousImagePublicId = user.profileImagePublicId;
            if (uploadMode === "cloudinary") {
                newCloudinaryAsset = await uploadCloudinaryBuffer(req.file.buffer, {
                    folder: `blogify/profiles/${user._id}`,
                });
                user.profileImageURL = newCloudinaryAsset.secureUrl;
                user.profileImagePublicId = newCloudinaryAsset.publicId;
            } else {
                const userDirectory = path.resolve(PROFILE_UPLOAD_DIRECTORY, String(user._id));
                await fs.promises.mkdir(userDirectory, { recursive: true });
                const filename = `${Date.now()}-${randomBytes(12).toString("hex")}.${imageType.extension}`;
                newImagePath = path.resolve(userDirectory, filename);
                await fs.promises.writeFile(newImagePath, req.file.buffer, { flag: "wx" });
                user.profileImageURL = `/uploads/profiles/${user._id}/${filename}`;
                user.profileImagePublicId = null;
            }
            await user.save();
            imageSaved = true;

            await removeOwnedProfileImage(previousImageURL, previousImagePublicId, user._id);
            refreshUserCookie(res, user);
            return res.redirect("/user/profile");
        } catch (error) {
            if (newCloudinaryAsset && !imageSaved) {
                try {
                    await deleteCloudinaryImage(newCloudinaryAsset.publicId);
                } catch (cleanupError) {
                    console.error("Could not clean up an unassociated Cloudinary profile image:", cleanupError.name || "Error");
                }
            }
            if (newImagePath && !imageSaved) {
                try {
                    await fs.promises.unlink(newImagePath);
                } catch (cleanupError) {
                    if (cleanupError.code !== "ENOENT") {
                        console.error("Could not clean up an unassociated profile image:", cleanupError.name || "Error");
                    }
                }
            }
            if (error instanceof CloudinaryOperationError || error instanceof ImageStorageConfigurationError) {
                return renderProfileEdit(req, res, error.statusCode, error.publicMessage, next);
            }
            return next(error);
        }
    }
);

router.post("/profile/picture/remove", requireAuthentication, async (req, res, next) => {
    try {
        const user = await User.findById(req.user._id);
        if (!user) {
            return renderMissingAccount(res);
        }

        const previousImageURL = user.profileImageURL;
        const previousImagePublicId = user.profileImagePublicId;
        user.profileImageURL = DEFAULT_PROFILE_IMAGE;
        user.profileImagePublicId = null;
        await user.save();
        await removeOwnedProfileImage(previousImageURL, previousImagePublicId, user._id);
        refreshUserCookie(res, user);
        return res.redirect("/user/profile");
    } catch (error) {
        return next(error);
    }
});

// ================= SIGNIN PAGE =================
router.get("/signin", (req, res) => {
    return res.render("signin");
});

// ================= SIGNUP PAGE =================
router.get("/signup", (req, res) => {
    return res.render("signup");
});

router.get("/saved", requireAuthentication, async (req, res) => {
    const bookmarks = await Bookmark.find({ userId: req.user._id })
        .sort({ createdAt: -1 })
        .populate({
            path: "blogId",
            match: { $or: [{ status: "PUBLISHED" }, { status: { $exists: false } }] },
            populate: { path: "createdBy", select: "fullName profileImageURL" },
        });
    const savedBlogs = bookmarks.map((bookmark) => bookmark.blogId).filter(Boolean);
    const blogIds = savedBlogs.map((blog) => blog._id);
    const [likeCounts, viewerLikes] = await Promise.all([
        Like.aggregate([
            { $match: { blogId: { $in: blogIds } } },
            { $group: { _id: "$blogId", count: { $sum: 1 } } },
        ]),
        Like.find({ blogId: { $in: blogIds }, userId: req.user._id }).select("blogId").lean(),
    ]);
    const countsByBlog = new Map(likeCounts.map((item) => [String(item._id), item.count]));
    const likedBlogIds = new Set(viewerLikes.map((item) => String(item.blogId)));

    return res.render("saved", {
        user: req.user,
        blogs: savedBlogs.map((blog) => ({
            ...blog.toObject(),
            likesCount: countsByBlog.get(String(blog._id)) || 0,
            isLiked: likedBlogIds.has(String(blog._id)),
            isBookmarked: true,
            readingTimeMinutes: getReadingTimeMinutes(blog.body),
        })),
    });
});

// ================= SIGNIN POST ROUTE =================
router.post("/signin", signinRateLimit, async (req, res, next) => {
    const formData = req.body && typeof req.body === "object" ? req.body : {};
    const rawEmail = typeof formData.email === "string" ? formData.email : "";
    const email = rawEmail.trim();
    const password = typeof formData.password === "string" ? formData.password : "";

    if (!email || rawEmail.length > 254 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        || !password || password.length > 1024) {
        return res.status(400).render("signin", {
            error: "Enter a valid email address and password.",
            formData: { email },
        });
    }

    try {
        const token = await User.matchPasswordAndGenerateToken(
            rawEmail,
            password
        );

        return res.cookie("token", token, getAuthCookieOptions()).redirect("/");
    } catch (error) {
        if (error instanceof AuthenticationError) {
            return res.status(401).render("signin", {
                error: "Email or password is incorrect.",
                formData: { email },
            });
        }
        return next(error);
    }
});

function logout(req, res) {
    return res.clearCookie("token", getAuthCookieClearOptions()).redirect("/");
}

router.get("/logout", logout);
router.post("/logout", logout);

router.post("/signup", signupRateLimit, async (req, res, next) => {
    const formData = req.body && typeof req.body === "object" ? req.body : {};
    const fullName = typeof formData.fullName === "string" ? formData.fullName.trim() : "";
    const email = typeof formData.email === "string" ? formData.email.trim() : "";
    const password = typeof formData.password === "string" ? formData.password : "";
    const signupFormData = { fullName, email };

    if (fullName.length < 2 || fullName.length > 80) {
        return res.status(400).render("signup", {
            error: "Your name must be between 2 and 80 characters.",
            formData: signupFormData,
        });
    }
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).render("signup", {
            error: "Enter a valid email address.",
            formData: signupFormData,
        });
    }
    if (password.length < 8 || password.length > 128) {
        return res.status(400).render("signup", {
            error: "Your password must be between 8 and 128 characters.",
            formData: signupFormData,
        });
    }

    try {
        if (await User.findOne({ email })) {
            return res.status(409).render("signup", {
                error: "That email is already registered. Please sign in.",
                formData: signupFormData,
            });
        }

        await User.create({
            fullName,
            email,
            password,
        });

        return res.redirect("/user/signin");
    } catch (error) {
        if (error && error.code === 11000) {
            return res.status(409).render("signup", {
                error: "That email is already registered. Please sign in.",
                formData: signupFormData,
            });
        }
        if (error && error.name === "ValidationError") {
            return res.status(400).render("signup", {
                error: "Check your name, email address, and password and try again.",
                formData: signupFormData,
            });
        }
        return next(error);
    }
});

module.exports = router;
