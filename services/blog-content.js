function getReadingTimeMinutes(content) {
    const text = String(content || "")
        .replace(/<[^>]*>/g, " ")
        .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/[`*_>#~]/g, " ");
    const wordCount = text.match(/\S+/g)?.length || 0;

    return Math.max(1, Math.ceil(wordCount / 220));
}

function normalizeTags(input) {
    const values = Array.isArray(input) ? input : typeof input === "string" ? input.split(",") : [];

    return [...new Set(values
        .map((tag) => typeof tag === "string" ? tag.trim().toLowerCase() : "")
        .filter((tag) => tag.length >= 2 && tag.length <= 30))]
        .slice(0, 10);
}

module.exports = {
    getReadingTimeMinutes,
    normalizeTags,
};
