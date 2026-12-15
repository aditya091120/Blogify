
const { Schema, model } = require("mongoose");
const { AuthenticationError, createTokenForUser } = require("../services/authentication");
const { hashPassword, verifyPassword } = require("../services/password-hashing");

const userSchema = new Schema({
    fullName: {
        type: String,
        required: true,
        trim: true,
    },
    email: {
        type: String,
        required: true,
        unique: true,
    },
    salt: {
        type: String,
    },
    password: {
        type: String,
        required: true,
    },
    profileImageURL: {
        type: String,
        default: "/images/default.png",
    },
    profileImagePublicId: {
        type: String,
        required: false,
    },
    bio: {
        type: String,
        default: "",
        maxlength: 500,
    },
    role: {
        type: String,
        enum: ["USER", "ADMIN"],
        default: "USER",
    },
}, { timestamps: true });

userSchema.pre("save", async function () {
    const user = this;

    if (!user.isModified("password")) {
        return;
    }

    const hashedPassword = await hashPassword(user.password);
    user.salt = hashedPassword.salt;
    user.password = hashedPassword.hash;
});

userSchema.statics.matchPasswordAndGenerateToken =
    async function (email, password) {
        if (typeof email !== "string") {
            throw new AuthenticationError();
        }

        const user = await this.findOne({ email })
            || (email.trim() !== email ? await this.findOne({ email: email.trim() }) : null);

        if (!user || typeof password !== "string" || !user.salt) {
            throw new AuthenticationError();
        }

        const verification = await verifyPassword(password, user.salt, user.password);
        if (!verification.valid) {
            throw new AuthenticationError();
        }

        if (verification.needsUpgrade) {
            user.password = password;
            await user.save();
        }

        return createTokenForUser(user);
    };

const User = model("user", userSchema);

module.exports = User;
