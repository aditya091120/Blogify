const { Router } = require("express");

const Blog = require("../models/blog");
const ArticleLearning = require("../models/articleLearning");
const LearningHistory = require("../models/learningHistory");
const { requireAuthentication } = require("../middlewares/authentication");
const learningRateLimit = require("../middlewares/learningRateLimit");
const { ChatProviderError } = require("../services/groq-chat");
const {
    getArticleSourceHash,
    getOrCreateArticleLearning,
    toPublicLearning,
} = require("../services/article-learning");

const router = Router();
const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
});

async function findAccessibleBlog(blogId, userId) {
    if (!OBJECT_ID_PATTERN.test(blogId)) {
        return null;
    }

    const blog = await Blog.findById(blogId).lean();
    if (!blog) {
        return null;
    }

    const isPublic = !blog.status || blog.status === "PUBLISHED";
    const isOwner = userId && blog.createdBy && String(blog.createdBy) === String(userId);
    return isPublic || isOwner ? blog : null;
}

function isPlainObject(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return false;
    }
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

async function recordStudy(userId, blog, sourceHash) {
    const filter = { userId, blogId: blog._id, sourceHash };
    const update = {
        $set: {
            articleTitle: blog.title.slice(0, 160),
            studiedAt: new Date(),
        },
        $setOnInsert: filter,
    };

    try {
        await LearningHistory.findOneAndUpdate(filter, update, {
            upsert: true,
            returnDocument: "after",
            setDefaultsOnInsert: true,
            runValidators: true,
        });
    } catch (error) {
        if (error.code !== 11000) {
            throw error;
        }
        await LearningHistory.updateOne(filter, update, { runValidators: true });
    }
}

async function recordQuizAttempt(userId, blog, learning, score, total) {
    const filter = {
        userId,
        blogId: blog._id,
        sourceHash: learning.sourceHash,
    };
    const now = new Date();
    const update = {
        $set: {
            articleTitle: blog.title.slice(0, 160),
            studiedAt: now,
        },
        $setOnInsert: filter,
        $push: {
            attempts: {
                $each: [{ score, total, attemptedAt: now }],
                $slice: -20,
            },
        },
    };

    try {
        await LearningHistory.findOneAndUpdate(filter, update, {
            upsert: true,
            returnDocument: "after",
            setDefaultsOnInsert: true,
            runValidators: true,
        });
    } catch (error) {
        if (error.code !== 11000) {
            throw error;
        }
        await LearningHistory.updateOne(filter, update, { runValidators: true });
    }
}

router.get("/learn/:blogId", async (req, res, next) => {
    try {
        const blog = await findAccessibleBlog(req.params.blogId, req.user && req.user._id);
        if (!blog) {
            return res.status(404).render("error", {
                statusCode: 404,
                title: "Article not found",
                message: "We couldn’t find the article you were looking for.",
            });
        }
        return res.render("learn", {
            blog: {
                _id: blog._id,
                title: blog.title,
            },
        });
    } catch (error) {
        return next(error);
    }
});

router.post("/api/learning/:blogId/generate", learningRateLimit, async (req, res, next) => {
    if (req.body !== undefined && (!isPlainObject(req.body) || Object.keys(req.body).length !== 0)) {
        return res.status(400).json({ error: "This endpoint does not accept a request body." });
    }

    try {
        const blog = await findAccessibleBlog(req.params.blogId, req.user && req.user._id);
        if (!blog) {
            return res.status(404).json({ error: "Article not found." });
        }

        const learning = await getOrCreateArticleLearning(blog);
        if (req.user) {
            await recordStudy(req.user._id, blog, learning.sourceHash);
        }
        return res.json({ learning: toPublicLearning(learning) });
    } catch (error) {
        if (error instanceof ChatProviderError) {
            return res.status(error.statusCode).json({ error: error.message });
        }
        return next(error);
    }
});

router.post("/api/learning/:blogId/quiz", async (req, res, next) => {
    const body = req.body;
    if (!isPlainObject(body)
        || Object.keys(body).some((key) => key !== "sourceHash" && key !== "answers")
        || typeof body.sourceHash !== "string"
        || !/^[a-f\d]{64}$/i.test(body.sourceHash)
        || !Array.isArray(body.answers)) {
        return res.status(400).json({ error: "Submit a valid learning quiz answer set." });
    }

    try {
        const blog = await findAccessibleBlog(req.params.blogId, req.user && req.user._id);
        if (!blog) {
            return res.status(404).json({ error: "Article not found." });
        }

        const currentHash = getArticleSourceHash(blog);
        if (body.sourceHash !== currentHash) {
            return res.status(409).json({ error: "This article changed after the quiz was created. Generate a fresh learning guide." });
        }

        const learning = await ArticleLearning.findOne({
            blogId: blog._id,
            sourceHash: currentHash,
        }).lean();
        if (!learning) {
            return res.status(409).json({ error: "Generate a learning guide before submitting a quiz." });
        }
        if (body.answers.length !== learning.quiz.length
            || body.answers.some((answer) => !Number.isInteger(answer) || answer < 0 || answer > 3)) {
            return res.status(400).json({ error: "Answer every quiz question with one valid option." });
        }

        const results = learning.quiz.map((question, index) => {
            const selectedIndex = body.answers[index];
            return {
                question: question.question,
                selectedIndex,
                correctIndex: question.correctIndex,
                correct: selectedIndex === question.correctIndex,
                correctAnswer: question.options[question.correctIndex],
                explanation: question.explanation,
            };
        });
        const score = results.filter((result) => result.correct).length;
        if (req.user) {
            await recordQuizAttempt(req.user._id, blog, learning, score, results.length);
        }

        return res.json({ score, total: results.length, results });
    } catch (error) {
        return next(error);
    }
});

router.get("/learning/history", requireAuthentication, async (req, res, next) => {
    try {
        const entries = await LearningHistory.find({ userId: req.user._id })
            .sort({ studiedAt: -1 })
            .limit(50)
            .populate({ path: "blogId", select: "title status createdBy" })
            .lean();

        const history = entries.map((entry) => {
            const blog = entry.blogId;
            const isPublic = blog && (!blog.status || blog.status === "PUBLISHED");
            const isOwner = blog && blog.createdBy
                && String(blog.createdBy._id || blog.createdBy) === String(req.user._id);
            return {
                articleTitle: entry.articleTitle,
                articleURL: blog && (isPublic || isOwner) ? `/blog/${blog._id}` : null,
                studiedAt: entry.studiedAt,
                attempts: entry.attempts,
            };
        });

        return res.render("learningHistory", { history });
    } catch (error) {
        return next(error);
    }
});

module.exports = router;
