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

function redactDiagnosticText(value) {
    if (typeof value !== "string") {
        return null;
    }

    let message = value;
    for (const key of [
        "CLOUDINARY_API_KEY",
        "CLOUDINARY_API_SECRET",
        "JWT_SECRET",
        "MONGODB_URI",
    ]) {
        const secret = process.env[key];
        if (typeof secret === "string" && secret.length >= 4) {
            message = message.split(secret).join("[REDACTED]");
        }
    }

    return message
        .replace(/cloudinary:\/\/[^@\s]+@/gi, "cloudinary://[REDACTED]@")
        .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
        .replace(/\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[REDACTED_TOKEN]")
        .replace(/\b(api[_-]?key|api[_-]?secret|access[_-]?token|refresh[_-]?token|token|authorization|password)\s*([=:])\s*("[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1$2[REDACTED]")
        .replace(/data:[^\s,;]+;base64,[A-Za-z0-9+/=]+/gi, "[REDACTED_IMAGE_DATA]")
        .replace(/[A-Za-z0-9+/=]{80,}/g, "[REDACTED_DATA]")
        .slice(0, 512);
}

function getCloudinaryErrorDetails(error) {
    const source = error && typeof error === "object" ? error : {};
    const rawStatus = source.http_code !== undefined
        ? source.http_code
        : source.httpCode !== undefined
            ? source.httpCode
            : source.statusCode !== undefined
                ? source.statusCode
                : source.status !== undefined
                    ? source.status
                    : source.response && (source.response.statusCode || source.response.status);
    const parsedStatus = Number(rawStatus);
    const rawMessage = typeof error === "string" ? error : source.message;
    const rawCode = source.code;

    return {
        name: redactDiagnosticText(source.name) || "Error",
        httpStatusCode: Number.isInteger(parsedStatus) && parsedStatus >= 100 && parsedStatus <= 599
            ? parsedStatus
            : null,
        message: redactDiagnosticText(rawMessage) || "No provider message was supplied.",
        code: typeof rawCode === "string" || typeof rawCode === "number"
            ? redactDiagnosticText(String(rawCode))
            : null,
    };
}

function logCloudinaryError(operation, error) {
    console.error("Cloudinary operation failed:", {
        operation,
        ...getCloudinaryErrorDetails(error),
    });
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
        logCloudinaryError("configure", error);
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
        logCloudinaryError("upload", error);
        throw new CloudinaryOperationError();
    }
}

function uploadBuffer(buffer, options = {}) {
    const client = getConfiguredClient();

    return new Promise((resolve, reject) => {
        let failureLogged = false;
        const logFailureOnce = (error) => {
            if (!failureLogged) {
                failureLogged = true;
                logCloudinaryError("upload_stream", error);
            }
        };

        try {
            const stream = client.uploader.upload_stream({
                ...options,
                resource_type: "image",
            }, (error, result) => {
                if (error) {
                    logFailureOnce(error);
                    return reject(new CloudinaryOperationError());
                }
                try {
                    return resolve(validateUploadResult(result));
                } catch (validationError) {
                    logFailureOnce(validationError);
                    return reject(validationError);
                }
            });

            stream.on("error", (error) => {
                logFailureOnce(error);
                reject(new CloudinaryOperationError());
            });
            stream.end(buffer);
        } catch (error) {
            logFailureOnce(error);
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
        logCloudinaryError("delete", error);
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
