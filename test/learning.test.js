require("dotenv").config();

const test = require("node:test");
const assert = require("node:assert/strict");
const cookieParser = require("cookie-parser");
const express = require("express");
const http = require("node:http");
const mongoose = require("mongoose");
const path = require("path");

const ArticleLearning = require("../models/articleLearning");
const Blog = require("../models/blog");
const LearningHistory = require("../models/learningHistory");
const User = require("../models/user");
const { checkForAuthenticationCookie } = require("../middlewares/authentication");
const learningRoutes = require("../routes/learning");
const { createTokenForUser } = require("../services/authentication");

const testDatabaseUri = process.env.MONGODB_TEST_URI;

test("learning routes cache article guides, refresh edits, score quizzes securely, and isolate history", {
    skip: testDatabaseUri ? false : "MONGODB_TEST_URI is not configured for isolated database integration tests.",
}, async () => {
    const databaseName = new URL(testDatabaseUri).pathname.slice(1);
    assert.match(databaseName, /_test$/i, "MONGODB_TEST_URI must target a database ending in _test");

    await mongoose.connect(testDatabaseUri);
    await Promise.all([ArticleLearning.init(), Blog.init(), LearningHistory.init(), User.init()]);

    const owner = await User.create({
        fullName: "Learning Test Owner",
        email: `${new mongoose.Types.ObjectId()}@test.invalid`,
        password: "learning-test-password",
    });
    const anotherUser = await User.create({
        fullName: "Learning Other User",
        email: `${new mongoose.Types.ObjectId()}@test.invalid`,
        password: "learning-test-password",
    });
    const ownerToken = createTokenForUser(owner);
    const anotherUserToken = createTokenForUser(anotherUser);
    const blog = await Blog.create({
        title: "Test article for learning mode",
        body: "A test-only article body explaining important learning concepts and study methods.",
        category: "Education",
        tags: ["learning", "testing"],
        createdBy: owner._id,
    });
    const missingConfigBlog = await Blog.create({
        title: "Missing Groq configuration fixture",
        body: "This article verifies that missing provider configuration fails safely.",
        createdBy: owner._id,
    });
    const providerErrorBlog = await Blog.create({
        title: "Groq provider error fixture",
        body: "This article verifies that provider errors are reported without caching invalid content.",
        createdBy: owner._id,
    });
    const privateDraftId = new mongoose.Types.ObjectId();
    await Blog.collection.insertOne({
        _id: privateDraftId,
        title: "Private learning draft",
        body: "This private draft must remain visible to its owner only.",
        status: "DRAFT",
        createdBy: owner._id,
    });
    const fixtureBlogIds = [blog._id, missingConfigBlog._id, providerErrorBlog._id, privateDraftId];

    const guide = {
        summary: "A concise summary based on the test article.",
        takeaways: [
            "First key idea.",
            "Second key idea.",
            "Third key idea.",
            "Fourth key idea.",
            "Fifth key idea.",
        ],
        terms: [
            { term: "Cache", definition: "A saved result that can be reused." },
            { term: "Hash", definition: "A fingerprint used to detect content changes." },
            { term: "Quiz", definition: "A set of questions for checking understanding." },
        ],
        flashcards: [
            { front: "What is a cache?", back: "A reusable saved result." },
            { front: "What does a hash detect?", back: "Whether source content has changed." },
            { front: "What is a quiz for?", back: "Checking understanding of material." },
        ],
        relatedTopics: ["Active recall", "Spaced repetition", "Learning design"],
        quiz: [
            { question: "Which index is correct for question one?", options: ["A", "B", "C", "D"], correctIndex: 0, explanation: "The first option is correct." },
            { question: "Which index is correct for question two?", options: ["A", "B", "C", "D"], correctIndex: 1, explanation: "The second option is correct." },
            { question: "Which index is correct for question three?", options: ["A", "B", "C", "D"], correctIndex: 2, explanation: "The third option is correct." },
        ],
    };
    const originalFetch = global.fetch;
    const previousKey = process.env.GROQ_API_KEY;
    const previousModel = process.env.GROQ_MODEL;
    const providerRequests = [];
    let providerStatus = 200;
    process.env.GROQ_API_KEY = "test-learning-key";
    process.env.GROQ_MODEL = "test-learning-model";
    global.fetch = async (url, options) => {
        providerRequests.push({
            url,
            authorization: options.headers.Authorization,
            request: JSON.parse(options.body),
        });
        if (providerStatus !== 200) {
            return { ok: false, status: providerStatus, json: async () => ({}) };
        }
        return {
            ok: true,
            status: 200,
            json: async () => ({
                choices: [{ message: { content: JSON.stringify(guide) } }],
            }),
        };
    };

    const app = express();
    app.set("view engine", "ejs");
    app.set("views", path.resolve("views"));
    app.use(express.json({ limit: "16kb" }));
    app.use(cookieParser());
    app.use(checkForAuthenticationCookie("token"));
    app.use((req, res, next) => {
        res.locals.user = req.user;
        next();
    });
    app.use("/", learningRoutes);
    app.use((error, req, res, next) => {
        if (res.headersSent) return next(error);
        return res.status(500).json({ error: error.message });
    });

    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const cookieHeaders = (token) => ({ Cookie: `token=${token}` });
    const request = (url, options = {}) => new Promise((resolve, reject) => {
        const target = new URL(url);
        const outgoing = http.request(target, {
            method: options.method || "GET",
            headers: options.headers || {},
        }, (incoming) => {
            const chunks = [];
            incoming.on("data", (chunk) => chunks.push(chunk));
            incoming.on("end", () => {
                const text = Buffer.concat(chunks).toString();
                resolve({
                    status: incoming.statusCode,
                    headers: incoming.headers,
                    text,
                    json: () => JSON.parse(text),
                });
            });
        });
        outgoing.on("error", reject);
        if (options.body) outgoing.write(options.body);
        outgoing.end();
    });
    const generateGuide = (blogId, token, body = "{}") => request(`${baseUrl}/api/learning/${blogId}/generate`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...(token ? cookieHeaders(token) : {}),
        },
        body,
    });
    const submitQuiz = (blogId, sourceHash, answers, token) => request(`${baseUrl}/api/learning/${blogId}/quiz`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...(token ? cookieHeaders(token) : {}),
        },
        body: JSON.stringify({ sourceHash, answers }),
    });

    try {
        const invalidId = await request(`${baseUrl}/learn/not-an-object-id`);
        assert.equal(invalidId.status, 404);
        const invalidGenerate = await generateGuide("not-an-object-id", ownerToken);
        assert.equal(invalidGenerate.status, 404);

        const learnPage = await request(`${baseUrl}/learn/${blog._id}`);
        assert.equal(learnPage.status, 200);
        assert.match(learnPage.text, /Generate learning guide/);
        assert.match(learnPage.text, /Your article is sent to Groq only after you choose/);
        const privateDraftForOwner = await request(`${baseUrl}/learn/${privateDraftId}`, { headers: cookieHeaders(ownerToken) });
        assert.equal(privateDraftForOwner.status, 200);
        const privateDraftForOtherUser = await request(`${baseUrl}/learn/${privateDraftId}`, { headers: cookieHeaders(anotherUserToken) });
        assert.equal(privateDraftForOtherUser.status, 404);
        const privateDraftGenerationForOtherUser = await generateGuide(privateDraftId, anotherUserToken);
        assert.equal(privateDraftGenerationForOtherUser.status, 404);

        const unauthorizedHistory = await request(`${baseUrl}/learning/history`);
        assert.equal(unauthorizedHistory.status, 302);
        assert.equal(unauthorizedHistory.headers.location, "/user/signin");

        const firstResponse = await generateGuide(blog._id, ownerToken);
        assert.equal(firstResponse.status, 200, firstResponse.text);
        const firstGuide = firstResponse.json().learning;
        const initialHash = firstGuide.sourceHash;
        assert.equal(firstGuide.takeaways.length, 5);
        assert.equal(firstGuide.quiz.length, 3);
        assert.ok(firstGuide.quiz.every((question) => question.options.length === 4));
        assert.ok(firstGuide.quiz.every((question) => !("correctIndex" in question) && !("explanation" in question)));
        assert.equal(providerRequests.length, 1);
        assert.equal(providerRequests[0].authorization, "Bearer test-learning-key");
        assert.equal(providerRequests[0].request.max_tokens, 1800);
        assert.equal(await ArticleLearning.countDocuments({ blogId: blog._id }), 1);
        assert.equal(await LearningHistory.countDocuments({ userId: owner._id, blogId: blog._id }), 1);
        assert.deepEqual((await LearningHistory.findOne({ userId: owner._id, blogId: blog._id }).lean()).attempts, []);

        const cachedResponse = await generateGuide(blog._id, ownerToken);
        assert.equal(cachedResponse.status, 200);
        assert.equal(providerRequests.length, 1);

        const invalidQuizPayload = await request(`${baseUrl}/api/learning/${blog._id}/quiz`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...cookieHeaders(ownerToken) },
            body: JSON.stringify({ sourceHash: firstGuide.sourceHash, answers: [0, 1, 2], correctIndex: [0, 1, 2] }),
        });
        assert.equal(invalidQuizPayload.status, 400);

        const invalidAnswer = await submitQuiz(blog._id, firstGuide.sourceHash, [0, 1, 7], ownerToken);
        assert.equal(invalidAnswer.status, 400);
        const incompleteAnswers = await submitQuiz(blog._id, firstGuide.sourceHash, [0, 1], ownerToken);
        assert.equal(incompleteAnswers.status, 400);

        await Blog.updateOne(
            { _id: blog._id },
            { $set: { body: "The edited article has new material and should receive a fresh study guide." } }
        );
        const refreshedResponse = await generateGuide(blog._id, ownerToken);
        assert.equal(refreshedResponse.status, 200);
        const refreshedGuide = refreshedResponse.json().learning;
        assert.notEqual(refreshedGuide.sourceHash, initialHash);
        assert.equal(providerRequests.length, 2);
        assert.equal(await ArticleLearning.countDocuments({ blogId: blog._id }), 2);
        assert.equal(await LearningHistory.countDocuments({ userId: owner._id, blogId: blog._id }), 2);

        const staleQuiz = await submitQuiz(blog._id, initialHash, [0, 1, 2], ownerToken);
        assert.equal(staleQuiz.status, 409);

        const scoredQuiz = await submitQuiz(blog._id, refreshedGuide.sourceHash, [0, 1, 2], ownerToken);
        assert.equal(scoredQuiz.status, 200, scoredQuiz.text);
        const scoreResult = scoredQuiz.json();
        assert.equal(scoreResult.score, 3);
        assert.equal(scoreResult.total, 3);
        assert.equal(scoreResult.results[0].correctIndex, 0);
        assert.equal(scoreResult.results[0].explanation, guide.quiz[0].explanation);
        const recordedHistory = await LearningHistory.findOne({
            userId: owner._id,
            blogId: blog._id,
            sourceHash: refreshedGuide.sourceHash,
        }).lean();
        assert.equal(recordedHistory.attempts.length, 1);
        assert.equal(recordedHistory.attempts[0].score, 3);

        const historyResponse = await request(`${baseUrl}/learning/history`, { headers: cookieHeaders(ownerToken) });
        assert.equal(historyResponse.status, 200);
        assert.match(historyResponse.text, /Test article for learning mode/);
        assert.match(historyResponse.text, /3 \/ 3/);
        const isolatedHistory = await request(`${baseUrl}/learning/history`, { headers: cookieHeaders(anotherUserToken) });
        assert.equal(isolatedHistory.status, 200);
        assert.doesNotMatch(isolatedHistory.text, /Test article for learning mode/);

        const guestGuide = await generateGuide(blog._id, null);
        assert.equal(guestGuide.status, 200);
        assert.equal(providerRequests.length, 2);
        assert.equal(await LearningHistory.countDocuments({ blogId: blog._id }), 2);

        delete process.env.GROQ_API_KEY;
        const missingKey = await generateGuide(missingConfigBlog._id, ownerToken);
        assert.equal(missingKey.status, 503);
        assert.match(missingKey.text, /GROQ_API_KEY/);
        assert.equal(await ArticleLearning.countDocuments({ blogId: missingConfigBlog._id }), 0);

        process.env.GROQ_API_KEY = "test-learning-key";
        delete process.env.GROQ_MODEL;
        const missingModel = await generateGuide(missingConfigBlog._id, ownerToken);
        assert.equal(missingModel.status, 503);
        assert.match(missingModel.text, /GROQ_MODEL/);

        process.env.GROQ_MODEL = "test-learning-model";
        providerStatus = 500;
        const providerError = await generateGuide(providerErrorBlog._id, null);
        assert.equal(providerError.status, 503);
        assert.match(providerError.text, /temporarily unavailable/i);
        assert.equal(await ArticleLearning.countDocuments({ blogId: providerErrorBlog._id }), 0);
    } finally {
        global.fetch = originalFetch;
        if (previousKey === undefined) delete process.env.GROQ_API_KEY;
        else process.env.GROQ_API_KEY = previousKey;
        if (previousModel === undefined) delete process.env.GROQ_MODEL;
        else process.env.GROQ_MODEL = previousModel;
        await Promise.all([
            ArticleLearning.deleteMany({ blogId: { $in: fixtureBlogIds } }),
            LearningHistory.deleteMany({ blogId: { $in: fixtureBlogIds } }),
            Blog.deleteMany({ _id: { $in: fixtureBlogIds } }),
            User.deleteMany({ _id: { $in: [owner._id, anotherUser._id] } }),
        ]);
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
        await mongoose.disconnect();
    }
});
