const fs = require("fs");
const path = require("path");

const PUBLIC_DIRECTORY = path.resolve(__dirname, "../public");
const DEFAULT_UPLOADS_DIRECTORY = path.resolve(PUBLIC_DIRECTORY, "uploads");
const configuredDirectory = process.env.UPLOADS_DIRECTORY && process.env.UPLOADS_DIRECTORY.trim();
const UPLOADS_DIRECTORY = configuredDirectory
    ? path.resolve(configuredDirectory)
    : DEFAULT_UPLOADS_DIRECTORY;

function getUploadPath(imageURL, uploadsDirectory = UPLOADS_DIRECTORY) {
    if (typeof imageURL !== "string" || !imageURL.startsWith("/uploads/")) {
        return null;
    }

    const relativePath = imageURL.slice("/uploads/".length);
    if (!relativePath || relativePath.includes("\\")) {
        return null;
    }

    const root = path.resolve(uploadsDirectory);
    const filePath = path.resolve(root, relativePath);
    const relative = path.relative(root, filePath);
    if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        return null;
    }

    return filePath;
}

async function findExistingUploadPath(imageURL) {
    const directories = [...new Set([DEFAULT_UPLOADS_DIRECTORY, UPLOADS_DIRECTORY])];
    for (const directory of directories) {
        const filePath = getUploadPath(imageURL, directory);
        if (!filePath) {
            return null;
        }

        try {
            const file = await fs.promises.stat(filePath);
            if (file.isFile()) {
                return filePath;
            }
        } catch (error) {
            if (error.code !== "ENOENT") {
                throw error;
            }
        }
    }

    return null;
}

module.exports = {
    DEFAULT_UPLOADS_DIRECTORY,
    UPLOADS_DIRECTORY,
    findExistingUploadPath,
    getUploadPath,
};
