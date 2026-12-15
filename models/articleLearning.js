const { Schema, model } = require("mongoose");

const termSchema = new Schema({
    term: { type: String, required: true, maxlength: 80 },
    definition: { type: String, required: true, maxlength: 500 },
}, { _id: false });

const flashcardSchema = new Schema({
    front: { type: String, required: true, maxlength: 500 },
    back: { type: String, required: true, maxlength: 500 },
}, { _id: false });

const questionSchema = new Schema({
    question: { type: String, required: true, maxlength: 500 },
    options: {
        type: [{ type: String, required: true, maxlength: 200 }],
        validate: {
            validator: (options) => Array.isArray(options) && options.length === 4,
            message: "Each quiz question must have four options.",
        },
        required: true,
    },
    correctIndex: { type: Number, required: true, min: 0, max: 3 },
    explanation: { type: String, required: true, maxlength: 700 },
}, { _id: false });

const articleLearningSchema = new Schema({
    blogId: {
        type: Schema.Types.ObjectId,
        ref: "blog",
        required: true,
    },
    sourceHash: {
        type: String,
        required: true,
        match: /^[a-f\d]{64}$/i,
    },
    promptVersion: {
        type: Number,
        required: true,
    },
    articleTitle: {
        type: String,
        required: true,
        maxlength: 160,
    },
    summary: {
        type: String,
        required: true,
        maxlength: 1600,
    },
    takeaways: {
        type: [{ type: String, required: true, maxlength: 500 }],
        validate: {
            validator: (items) => Array.isArray(items) && items.length === 5,
            message: "A learning guide must contain five key takeaways.",
        },
        required: true,
    },
    terms: {
        type: [termSchema],
        validate: {
            validator: (items) => Array.isArray(items) && items.length >= 3 && items.length <= 8,
            message: "A learning guide must contain three to eight terms.",
        },
        required: true,
    },
    flashcards: {
        type: [flashcardSchema],
        validate: {
            validator: (items) => Array.isArray(items) && items.length >= 3 && items.length <= 5,
            message: "A learning guide must contain three to five flashcards.",
        },
        required: true,
    },
    relatedTopics: {
        type: [{ type: String, required: true, maxlength: 100 }],
        validate: {
            validator: (items) => Array.isArray(items) && items.length >= 3 && items.length <= 6,
            message: "A learning guide must contain three to six related topics.",
        },
        required: true,
    },
    quiz: {
        type: [questionSchema],
        validate: {
            validator: (items) => Array.isArray(items) && items.length >= 3 && items.length <= 5,
            message: "A quiz must contain three to five questions.",
        },
        required: true,
    },
}, { timestamps: true });

articleLearningSchema.index({ blogId: 1, sourceHash: 1 }, { unique: true });
articleLearningSchema.index({ sourceHash: 1 });

module.exports = model("articleLearning", articleLearningSchema);
