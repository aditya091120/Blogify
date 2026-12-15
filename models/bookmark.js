const { Schema, model } = require("mongoose");

const bookmarkSchema = new Schema({
    blogId: {
        type: Schema.Types.ObjectId,
        ref: "blog",
        required: true,
    },
    userId: {
        type: Schema.Types.ObjectId,
        ref: "user",
        required: true,
    },
}, { timestamps: true });

bookmarkSchema.index({ blogId: 1, userId: 1 }, { unique: true });
bookmarkSchema.index({ userId: 1, createdAt: -1 });

module.exports = model("bookmark", bookmarkSchema);
