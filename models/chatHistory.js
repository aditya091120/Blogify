const { Schema, model } = require("mongoose");

const messageSchema = new Schema({
    role: {
        type: String,
        enum: ["user", "assistant"],
        required: true,
    },
    content: {
        type: String,
        required: true,
        maxlength: 5000,
    },
}, { _id: false, timestamps: { createdAt: true, updatedAt: false } });

const chatHistorySchema = new Schema({
    userId: {
        type: Schema.Types.ObjectId,
        ref: "user",
        required: true,
        unique: true,
    },
    messages: {
        type: [messageSchema],
        default: [],
    },
}, { timestamps: true });

module.exports = model("chatHistory", chatHistorySchema);
