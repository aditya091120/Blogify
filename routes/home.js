const { Router } = require("express");

const Blog = require("../models/blog");
const Bookmark = require("../models/bookmark");
const Like = require("../models/like");
const User = require("../models/user");
const { getReadingTimeMinutes } = require("../services/blog-content");

const router = Router();
const PAGE_SIZE = 9;
const MAX_PAGE = 10000;

function renderInvalidSearch(res, message) {
    return res.status(400).render("error", {
        statusCode: 400,
        title: "Check your search",
        message,
    });
}

router.get("/", async (req, res) => {
    const rawPage = req.query.page;
    if (rawPage !== undefined && (
        typeof rawPage !== "string"
        || !/^\d+$/.test(rawPage)
        || Number(rawPage) < 1
        || Number(rawPage) > MAX_PAGE
    )) {
        return renderInvalidSearch(res, "The page number is invalid. Update your search and try again.");
    }

    const rawSearch = req.query.q;
    const rawAuthor = req.query.author;
    const rawCategory = req.query.category;
    const rawTag = req.query.tag;
    if (
        (rawSearch !== undefined && (typeof rawSearch !== "string" || rawSearch.length > 100))
        || (rawAuthor !== undefined && (typeof rawAuthor !== "string" || rawAuthor.length > 100))
        || (rawCategory !== undefined && (typeof rawCategory !== "string" || rawCategory.length > 60))
        || (rawTag !== undefined && (typeof rawTag !== "string" || rawTag.length > 30))
    ) {
        return renderInvalidSearch(res, "One or more search filters are invalid. Update them and try again.");
    }

    const rawSort = req.query.sort;
    if (rawSort !== undefined && (typeof rawSort !== "string" || !["newest", "oldest", "popular"].includes(rawSort))) {
        return renderInvalidSearch(res, "Choose a valid story sort option.");
    }

    const search = rawSearch ? rawSearch.trim() : "";
    const author = rawAuthor ? rawAuthor.trim() : "";
    const category = rawCategory ? rawCategory.trim() : "";
    const tag = rawTag ? rawTag.trim().toLowerCase() : "";
    const sort = rawSort || "newest";
    const requestedPage = rawPage === undefined ? 1 : Number(rawPage);
    const publicVisibilityFilter = { status: { $in: ["PUBLISHED", null] } };
    const publicFilter = { ...publicVisibilityFilter };

    if (category) {
        publicFilter.category = category;
    }
    if (tag) {
        publicFilter.tags = tag;
    }
    if (search) {
        const searchTerms = search.match(/[\p{L}\p{N}_-]+/gu) || [];
        if (searchTerms.length) {
            publicFilter.$text = { $search: searchTerms.join(" ") };
        } else {
            publicFilter._id = { $exists: false };
        }
    }
    if (author) {
        const authorPattern = author.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const authors = await User.find(
            { fullName: { $regex: authorPattern, $options: "i" } },
            { _id: 1 }
        ).limit(100).lean();
        publicFilter.createdBy = { $in: authors.map((item) => item._id) };
    }

    const totalBlogs = await Blog.countDocuments(publicFilter);
    const totalPages = Math.max(1, Math.ceil(totalBlogs / PAGE_SIZE));
    const page = Math.min(requestedPage, totalPages);
    let blogs;

    if (sort === "popular") {
        const results = await Blog.aggregate([
            { $match: publicFilter },
            {
                $lookup: {
                    from: Like.collection.name,
                    localField: "_id",
                    foreignField: "blogId",
                    as: "likes",
                },
            },
            { $addFields: { likesCount: { $size: "$likes" } } },
            { $sort: { likesCount: -1, createdAt: -1, _id: 1 } },
            { $skip: (page - 1) * PAGE_SIZE },
            { $limit: PAGE_SIZE },
            { $project: { likes: 0 } },
        ]);
        blogs = await Blog.populate(results, { path: "createdBy" });
    } else {
        const order = sort === "oldest" ? 1 : -1;
        blogs = await Blog.find(publicFilter)
            .populate("createdBy")
            .sort({ createdAt: order, _id: 1 })
            .skip((page - 1) * PAGE_SIZE)
            .limit(PAGE_SIZE);
    }

    const blogIds = blogs.map((blog) => blog._id);
    const [likeCounts, viewerLikes, viewerBookmarks, categories, tags] = await Promise.all([
        Like.aggregate([
            { $match: { blogId: { $in: blogIds } } },
            { $group: { _id: "$blogId", count: { $sum: 1 } } },
        ]),
        req.user
            ? Like.find({ blogId: { $in: blogIds }, userId: req.user._id }).select("blogId").lean()
            : [],
        req.user
            ? Bookmark.find({ blogId: { $in: blogIds }, userId: req.user._id }).select("blogId").lean()
            : [],
        Blog.distinct("category", publicVisibilityFilter),
        Blog.distinct("tags", publicVisibilityFilter),
    ]);

    const countsByBlog = new Map(likeCounts.map((item) => [String(item._id), item.count]));
    const likedBlogIds = new Set(viewerLikes.map((item) => String(item.blogId)));
    const bookmarkedBlogIds = new Set(viewerBookmarks.map((item) => String(item.blogId)));
    const stories = blogs.map((blog) => ({
        ...(typeof blog.toObject === "function" ? blog.toObject() : blog),
        likesCount: countsByBlog.get(String(blog._id)) || 0,
        isLiked: likedBlogIds.has(String(blog._id)),
        isBookmarked: bookmarkedBlogIds.has(String(blog._id)),
        readingTimeMinutes: getReadingTimeMinutes(blog.body),
    }));

    const query = new URLSearchParams();
    if (search) query.set("q", search);
    if (author) query.set("author", author);
    if (category) query.set("category", category);
    if (tag) query.set("tag", tag);
    if (sort !== "newest") query.set("sort", sort);

    return res.render("home", {
        user: req.user,
        blogs: stories,
        filters: { search, author, category, tag, sort },
        hasActiveFilters: Boolean(search || author || category || tag),
        categories: categories.filter(Boolean).sort(),
        tags: tags.filter(Boolean).sort(),
        pagination: {
            page,
            totalPages,
            totalBlogs,
            query: query.toString(),
        },
    });
});

module.exports = router;
