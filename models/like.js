const { Schema, model } = require("mongoose");

const likeSchema = new Schema({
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

likeSchema.index({ blogId: 1, userId: 1 }, { unique: true });
likeSchema.index({ userId: 1, createdAt: -1 });

module.exports = model("like", likeSchema);
