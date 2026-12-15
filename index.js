const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, ".env") });

const mongoose = require("mongoose");
const app = require("./app");
const { UPLOADS_DIRECTORY, DEFAULT_UPLOADS_DIRECTORY } = require("./services/upload-storage");

const PORT = Number(process.env.PORT) || 8000;
const MONGODB_URI = process.env.MONGODB_URI;

if (!MONGODB_URI) {
    throw new Error("MONGODB_URI must be configured in the environment.");
}

if (process.env.NODE_ENV === "production" && UPLOADS_DIRECTORY === DEFAULT_UPLOADS_DIRECTORY) {
    console.error("Warning: production uploads use local disk. Configure UPLOADS_DIRECTORY on a persistent Render disk.");
}

mongoose.connection.on("disconnected", () => {
    console.error("MongoDB disconnected.");
});
mongoose.connection.on("error", (error) => {
    console.error("MongoDB connection error:", error.name || "Error");
});

let server;
let shutdownStarted = false;

async function startServer() {
    try {
        await mongoose.connect(MONGODB_URI);
        console.log("MongoDB Connected");
        server = app.listen(PORT, () => {
            console.log(`Server Started at PORT: ${PORT}`);
        });
        server.on("error", (error) => {
            console.error("Server failed to listen:", error.name || "Error");
            process.exitCode = 1;
            void mongoose.disconnect().catch((disconnectError) => {
                console.error("MongoDB disconnect failed:", disconnectError.name || "Error");
            });
        });
    } catch (error) {
        console.error("MongoDB startup failed:", error.name || "Error");
        try {
            await mongoose.disconnect();
        } catch (disconnectError) {
            console.error("MongoDB disconnect failed:", disconnectError.name || "Error");
        }
        process.exitCode = 1;
    }
}

async function shutdown(signal) {
    if (shutdownStarted) {
        return;
    }
    shutdownStarted = true;
    console.log(`Received ${signal}; shutting down.`);

    try {
        if (server) {
            await new Promise((resolve, reject) => {
                server.close((error) => error ? reject(error) : resolve());
            });
        }
        await mongoose.disconnect();
    } catch (error) {
        console.error("Graceful shutdown failed:", error.name || "Error");
        process.exitCode = 1;
    }
}

process.once("SIGINT", () => { void shutdown("SIGINT"); });
process.once("SIGTERM", () => { void shutdown("SIGTERM"); });

void startServer();
