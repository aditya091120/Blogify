
const { Schema, model } = require("mongoose");

const blogSchema = new Schema({
    title: {
        type: String,
        required: true,
    },
    body: {
        type: String,
        required: true,
    },
    coverImageURL: {
        type: String,
        required: false,
    },
    coverImagePublicId: {
        type: String,
        required: false,
    },
    additionalImages: {
        type: [String],
        default: [],
    },
    additionalImagePublicIds: {
        type: [String],
        default: [],
    },
    category: {
        type: String,
        trim: true,
        default: "",
        maxlength: 60,
    },
    tags: {
        type: [String],
        default: [],
    },
    viewCount: {
        type: Number,
        default: 0,
        min: 0,
    },
    createdBy: {
        type: Schema.Types.ObjectId,
        ref: "user",
    },
},
    { timestamps: true }
);

blogSchema.index({ title: "text", body: "text", tags: "text" });
blogSchema.index({ category: 1, createdAt: -1 });
blogSchema.index({ tags: 1, createdAt: -1 });

const Blog = model('blog', blogSchema);

module.exports = Blog;
