const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";
const MAX_REPLY_LENGTH = 5000;

class ChatProviderError extends Error {
    constructor(message, statusCode = 502) {
        super(message);
        this.name = "ChatProviderError";
        this.statusCode = statusCode;
    }
}

async function generateChatReply(messages, fetchImpl = globalThis.fetch, options = {}) {
    const apiKey = process.env.GROQ_API_KEY?.trim();
    const model = process.env.GROQ_MODEL?.trim();
    if (!apiKey) {
        throw new ChatProviderError("Blogify AI is missing its GROQ_API_KEY server configuration.", 503);
    }
    if (!model) {
        throw new ChatProviderError("Blogify AI is missing its GROQ_MODEL server configuration.", 503);
    }
    if (typeof fetchImpl !== "function") {
        throw new ChatProviderError("This Node.js runtime does not provide fetch for the AI provider.", 503);
    }
    const maxTokens = Number.isInteger(options.maxTokens) && options.maxTokens > 0
        ? Math.min(options.maxTokens, 4096)
        : 800;
    const maxReplyLength = Number.isInteger(options.maxReplyLength) && options.maxReplyLength > 0
        ? Math.min(options.maxReplyLength, 20000)
        : MAX_REPLY_LENGTH;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let response;
    try {
        response = await fetchImpl(GROQ_CHAT_URL, {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${apiKey}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                model,
                messages,
                temperature: 0.6,
                max_tokens: maxTokens,
            }),
            signal: controller.signal,
        });
    } catch (error) {
        if (error.name === "AbortError") {
            throw new ChatProviderError("Blogify AI timed out. Please try again.", 504);
        }
        throw new ChatProviderError("Blogify AI could not be reached. Please try again.", 502);
    } finally {
        clearTimeout(timeout);
    }

    if (!response.ok) {
        if (response.status === 429) {
            throw new ChatProviderError("Blogify AI is busy. Please wait a moment and try again.", 503);
        }
        if (response.status === 401) {
            throw new ChatProviderError("Groq rejected the configured API key. Check GROQ_API_KEY on the server.", 502);
        }
        if (response.status === 403) {
            throw new ChatProviderError("Groq denied access to the configured model. Check your API key permissions and model access.", 502);
        }
        if (response.status === 404) {
            throw new ChatProviderError("The configured Groq model was not found or is unavailable. Check GROQ_MODEL.", 502);
        }
        if (response.status === 400) {
            throw new ChatProviderError("Groq rejected the request. Check the configured model and try again.", 502);
        }
        if (response.status >= 500) {
            throw new ChatProviderError("Groq is temporarily unavailable. Please try again.", 503);
        }
        throw new ChatProviderError("Blogify AI could not complete that request. Please try again.", 502);
    }

    let result;
    try {
        result = await response.json();
    } catch {
        throw new ChatProviderError("Blogify AI returned an unreadable response.", 502);
    }

    const content = result
        && result.choices
        && result.choices[0]
        && result.choices[0].message
        && result.choices[0].message.content;
    if (typeof content !== "string" || !content.trim()) {
        throw new ChatProviderError("Blogify AI returned an empty response.", 502);
    }

    const reply = content.trim();
    if (options.truncateReply === false && reply.length > maxReplyLength) {
        throw new ChatProviderError("Blogify AI returned a response that exceeded the learning guide size limit.", 502);
    }
    return reply.slice(0, maxReplyLength);
}

module.exports = {
    ChatProviderError,
    generateChatReply,
};
