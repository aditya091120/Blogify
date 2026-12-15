const { Schema, model } = require("mongoose");

const blogViewSchema = new Schema({
    blogId: {
        type: Schema.Types.ObjectId,
        ref: "blog",
        required: true,
    },
    viewerKey: {
        type: String,
        required: true,
    },
}, { timestamps: true });

blogViewSchema.index({ blogId: 1, viewerKey: 1 }, { unique: true });

module.exports = model("blogView", blogViewSchema);
