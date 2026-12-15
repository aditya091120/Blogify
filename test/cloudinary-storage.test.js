const test = require("node:test");
const assert = require("node:assert/strict");
const { Writable } = require("node:stream");
const cloudinary = require("cloudinary").v2;
const {
    CloudinaryOperationError,
    ImageStorageConfigurationError,
    deleteImage,
    getImageStorageMode,
    isCloudinaryConfigured,
    uploadBuffer,
    uploadFile,
} = require("../services/cloudinary-storage");

const configurationKeys = [
    "CLOUDINARY_CLOUD_NAME",
    "CLOUDINARY_API_KEY",
    "CLOUDINARY_API_SECRET",
];

function saveEnvironment() {
    return Object.fromEntries(configurationKeys.map((key) => [key, process.env[key]]));
}

function restoreEnvironment(previousValues) {
    for (const key of configurationKeys) {
        if (previousValues[key] === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = previousValues[key];
        }
    }
}

function configureTestCloudinary() {
    process.env.CLOUDINARY_CLOUD_NAME = "test-cloud";
    process.env.CLOUDINARY_API_KEY = "test-key";
    process.env.CLOUDINARY_API_SECRET = "test-secret";
}

test("image storage selects Cloudinary when configured and local storage only in development", () => {
    const previousEnvironment = saveEnvironment();
    const previousNodeEnv = process.env.NODE_ENV;
    try {
        for (const key of configurationKeys) {
            delete process.env[key];
        }
        process.env.NODE_ENV = "development";
        assert.equal(getImageStorageMode(), "local");
        assert.equal(isCloudinaryConfigured(), false);

        process.env.NODE_ENV = "production";
        assert.throws(getImageStorageMode, ImageStorageConfigurationError);

        process.env.NODE_ENV = "development";
        process.env.CLOUDINARY_CLOUD_NAME = "test-cloud";
        assert.throws(getImageStorageMode, ImageStorageConfigurationError);

        configureTestCloudinary();
        process.env.NODE_ENV = "production";
        assert.equal(getImageStorageMode(), "cloudinary");
        assert.equal(isCloudinaryConfigured(), true);
    } finally {
        restoreEnvironment(previousEnvironment);
        if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousNodeEnv;
    }
});

test("Cloudinary uploads, buffer streams, and deletion use sanitized SDK operations", async () => {
    const previousEnvironment = saveEnvironment();
    const originalUpload = cloudinary.uploader.upload;
    const originalUploadStream = cloudinary.uploader.upload_stream;
    const originalDestroy = cloudinary.uploader.destroy;
    const previousNodeEnv = process.env.NODE_ENV;
    const deletedAssets = [];
    try {
        process.env.NODE_ENV = "test";
        configureTestCloudinary();

        cloudinary.uploader.upload = async function (filePath, options) {
            assert.equal(arguments.length, 2, "the promise-based upload call must not include a callback");
            assert.equal(filePath, "staged-image.png");
            assert.equal(options.resource_type, "image");
            return {
                secure_url: "https://res.cloudinary.com/test-cloud/image/upload/blogify/test.png",
                public_id: "blogify/test",
            };
        };
        const uploaded = await uploadFile("staged-image.png", { folder: "blogify" });
        assert.deepEqual(uploaded, {
            secureUrl: "https://res.cloudinary.com/test-cloud/image/upload/blogify/test.png",
            publicId: "blogify/test",
        });

        cloudinary.uploader.upload_stream = (options, callback) => {
            assert.equal(options.folder, "blogify/profiles");
            assert.equal(options.resource_type, "image");
            assert.equal(typeof callback, "function");
            const stream = new Writable({
                write(chunk, encoding, done) {
                    done();
                },
            });
            stream.on("finish", () => callback(null, {
                secure_url: "https://res.cloudinary.com/test-cloud/image/upload/profile.png",
                public_id: "blogify/profile",
            }));
            return stream;
        };
        const uploadedBuffer = await uploadBuffer(Buffer.from("validated image"), {
            folder: "blogify/profiles",
        });
        assert.equal(uploadedBuffer.publicId, "blogify/profile");

        cloudinary.uploader.destroy = async (publicId, options) => {
            deletedAssets.push({ publicId, options });
            return { result: "ok" };
        };
        await deleteImage("blogify/profile");
        assert.deepEqual(deletedAssets, [{
            publicId: "blogify/profile",
            options: { invalidate: true, resource_type: "image" },
        }]);
    } finally {
        cloudinary.uploader.upload = originalUpload;
        cloudinary.uploader.upload_stream = originalUploadStream;
        cloudinary.uploader.destroy = originalDestroy;
        restoreEnvironment(previousEnvironment);
        if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousNodeEnv;
    }
});

test("Cloudinary stream failures reject with a sanitized operation error", async () => {
    const previousEnvironment = saveEnvironment();
    const originalUploadStream = cloudinary.uploader.upload_stream;
    const originalConsoleError = console.error;
    const previousNodeEnv = process.env.NODE_ENV;
    const diagnosticLogs = [];
    try {
        process.env.NODE_ENV = "test";
        configureTestCloudinary();
        cloudinary.uploader.upload_stream = (options, callback) => {
            assert.equal(options.resource_type, "image");
            assert.equal(typeof callback, "function");
            const stream = new Writable({
                write(chunk, encoding, done) {
                    done();
                },
            });
            const providerError = new Error("Cloudinary stream rejected this upload.");
            providerError.name = "CloudinaryStreamError";
            providerError.http_code = 429;
            providerError.code = "rate_limited";
            stream.on("finish", () => callback(providerError));
            return stream;
        };
        console.error = (...args) => diagnosticLogs.push(args);

        await assert.rejects(uploadBuffer(Buffer.from("validated image")), (error) => {
            assert.ok(error instanceof CloudinaryOperationError);
            assert.equal(error.statusCode, 502);
            return true;
        });
        assert.equal(diagnosticLogs.length, 1);
        assert.equal(diagnosticLogs[0][1].operation, "upload_stream");
        assert.equal(diagnosticLogs[0][1].name, "CloudinaryStreamError");
        assert.equal(diagnosticLogs[0][1].httpStatusCode, 429);
        assert.equal(diagnosticLogs[0][1].message, "Cloudinary stream rejected this upload.");
        assert.equal(diagnosticLogs[0][1].code, "rate_limited");
    } finally {
        cloudinary.uploader.upload_stream = originalUploadStream;
        console.error = originalConsoleError;
        restoreEnvironment(previousEnvironment);
        if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousNodeEnv;
    }
});

test("Cloudinary diagnostics preserve safe provider details and redact credentials and tokens", async () => {
    const previousEnvironment = saveEnvironment();
    const originalUpload = cloudinary.uploader.upload;
    const originalConsoleError = console.error;
    const previousNodeEnv = process.env.NODE_ENV;
    const diagnosticLogs = [];
    const token = "eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyIjoidGVzdCJ9.signature123";
    try {
        process.env.NODE_ENV = "test";
        configureTestCloudinary();
        const providerError = new Error([
            `Invalid api_key=${process.env.CLOUDINARY_API_KEY}`,
            `api_secret=${process.env.CLOUDINARY_API_SECRET}`,
            "Bearer bearer-token-value",
            `token=${token}`,
            `payload=data:image/png;base64,${"A".repeat(100)}`,
        ].join("; "));
        providerError.name = "CloudinaryApiError";
        providerError.http_code = 401;
        providerError.code = "invalid_credentials";
        cloudinary.uploader.upload = async () => {
            throw providerError;
        };
        console.error = (...args) => diagnosticLogs.push(args);

        await assert.rejects(uploadFile("staged-image.png"), (error) => {
            assert.ok(error instanceof CloudinaryOperationError);
            assert.equal(error.statusCode, 502);
            assert.doesNotMatch(error.message, /api_key|api_secret|bearer-token-value/i);
            return true;
        });

        assert.equal(diagnosticLogs.length, 1);
        assert.equal(diagnosticLogs[0][0], "Cloudinary operation failed:");
        const details = diagnosticLogs[0][1];
        assert.equal(details.operation, "upload");
        assert.equal(details.name, "CloudinaryApiError");
        assert.equal(details.httpStatusCode, 401);
        assert.equal(details.code, "invalid_credentials");
        assert.match(details.message, /Invalid/);
        for (const sensitiveValue of [
            process.env.CLOUDINARY_API_KEY,
            process.env.CLOUDINARY_API_SECRET,
            "bearer-token-value",
            token,
            "A".repeat(100),
        ]) {
            assert.doesNotMatch(details.message, new RegExp(sensitiveValue.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
        }
    } finally {
        cloudinary.uploader.upload = originalUpload;
        console.error = originalConsoleError;
        restoreEnvironment(previousEnvironment);
        if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousNodeEnv;
    }
});
