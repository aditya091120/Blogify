const cloudinary = require("cloudinary").v2;

const configurationKeys = [
    "CLOUDINARY_CLOUD_NAME",
    "CLOUDINARY_API_KEY",
    "CLOUDINARY_API_SECRET",
];

class ImageStorageConfigurationError extends Error {
    constructor() {
        super("Cloudinary image storage is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.");
        this.name = "ImageStorageConfigurationError";
        this.statusCode = 503;
        this.publicMessage = this.message;
    }
}

class CloudinaryOperationError extends Error {
    constructor() {
        super("Cloud image storage could not complete the request. Please try again.");
        this.name = "CloudinaryOperationError";
        this.statusCode = 502;
        this.publicMessage = this.message;
    }
}

function getImageStorageMode() {
    const values = configurationKeys.map((key) => process.env[key]);
    const configuredCount = values.filter((value) => typeof value === "string" && value.trim()).length;

    if (configuredCount === configurationKeys.length) {
        return "cloudinary";
    }
    if (configuredCount > 0 || process.env.NODE_ENV === "production") {
        throw new ImageStorageConfigurationError();
    }
    return "local";
}

function isCloudinaryConfigured() {
    return configurationKeys.every((key) => (
        typeof process.env[key] === "string" && Boolean(process.env[key].trim())
    ));
}

function getConfiguredClient() {
    if (getImageStorageMode() !== "cloudinary") {
        throw new ImageStorageConfigurationError();
    }

    try {
        cloudinary.config({
            cloud_name: process.env.CLOUDINARY_CLOUD_NAME.trim(),
            api_key: process.env.CLOUDINARY_API_KEY.trim(),
            api_secret: process.env.CLOUDINARY_API_SECRET.trim(),
            secure: true,
        });
    } catch (error) {
        throw new CloudinaryOperationError();
    }
    return cloudinary;
}

function validateUploadResult(result) {
    if (
        !result
        || typeof result.secure_url !== "string"
        || !result.secure_url.startsWith("https://")
        || typeof result.public_id !== "string"
        || !result.public_id
    ) {
        throw new CloudinaryOperationError();
    }

    return {
        secureUrl: result.secure_url,
        publicId: result.public_id,
    };
}

async function uploadFile(filePath, options = {}) {
    const client = getConfiguredClient();
    try {
        const result = await client.uploader.upload(filePath, {
            ...options,
            resource_type: "image",
        });
        return validateUploadResult(result);
    } catch (error) {
        if (error instanceof ImageStorageConfigurationError) {
            throw error;
        }
        throw new CloudinaryOperationError();
    }
}

function uploadBuffer(buffer, options = {}) {
    const client = getConfiguredClient();

    return new Promise((resolve, reject) => {
        try {
            const stream = client.uploader.upload_stream({
                ...options,
                resource_type: "image",
            }, (error, result) => {
                if (error) {
                    return reject(new CloudinaryOperationError());
                }
                try {
                    return resolve(validateUploadResult(result));
                } catch (validationError) {
                    return reject(validationError);
                }
            });

            stream.on("error", () => reject(new CloudinaryOperationError()));
            stream.end(buffer);
        } catch (error) {
            reject(new CloudinaryOperationError());
        }
    });
}

async function deleteImage(publicId) {
    if (!publicId) {
        return;
    }

    const client = getConfiguredClient();
    try {
        const result = await client.uploader.destroy(publicId, {
            invalidate: true,
            resource_type: "image",
        });
        if (!result || !["ok", "not found"].includes(result.result)) {
            throw new CloudinaryOperationError();
        }
    } catch (error) {
        if (error instanceof ImageStorageConfigurationError) {
            throw error;
        }
        throw new CloudinaryOperationError();
    }
}

module.exports = {
    CloudinaryOperationError,
    ImageStorageConfigurationError,
    deleteImage,
    getImageStorageMode,
    isCloudinaryConfigured,
    uploadBuffer,
    uploadFile,
};
