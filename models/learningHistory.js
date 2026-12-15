const { Schema, model } = require("mongoose");

const quizAttemptSchema = new Schema({
    score: { type: Number, required: true, min: 0 },
    total: { type: Number, required: true, min: 1 },
    attemptedAt: { type: Date, required: true, default: Date.now },
}, { _id: false });

const learningHistorySchema = new Schema({
    userId: {
        type: Schema.Types.ObjectId,
        ref: "user",
        required: true,
    },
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
    articleTitle: {
        type: String,
        required: true,
        maxlength: 160,
    },
    studiedAt: {
        type: Date,
        required: true,
        default: Date.now,
    },
    attempts: {
        type: [quizAttemptSchema],
        default: [],
    },
}, { timestamps: true });

learningHistorySchema.index(
    { userId: 1, blogId: 1, sourceHash: 1 },
    { unique: true }
);
learningHistorySchema.index({ userId: 1, studiedAt: -1 });

module.exports = model("learningHistory", learningHistorySchema);
