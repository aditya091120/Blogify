(() => {
    const widget = document.querySelector("[data-chatbot]");
    if (!widget) return;

    const launcher = widget.querySelector("[data-chat-open]");
    const panel = widget.querySelector("[data-chat-panel]");
    const messages = widget.querySelector("[data-chat-messages]");
    const welcome = widget.querySelector("[data-chat-welcome]");
    const form = widget.querySelector("[data-chat-form]");
    const input = widget.querySelector("[data-chat-input]");
    const sendButton = widget.querySelector("[data-chat-send]");
    const status = widget.querySelector("[data-chat-status]");
    const clearButton = widget.querySelector("[data-chat-clear]");
    const minimizeButton = widget.querySelector("[data-chat-minimize]");
    const closeButton = widget.querySelector("[data-chat-close]");
    let sending = false;

    function setPanelOpen(open) {
        panel.hidden = !open;
        panel.classList.remove("is-minimized");
        launcher.setAttribute("aria-expanded", String(open));
        if (open) input.focus();
    }

    function addMessage(role, content, options = {}) {
        const row = document.createElement("div");
        row.className = `chatbot-message chatbot-message-${role}`;
        if (options.error) row.classList.add("is-error");

        const bubble = document.createElement("div");
        bubble.className = "chatbot-bubble";
        bubble.textContent = content;
        row.appendChild(bubble);
        messages.appendChild(row);

        if (Array.isArray(options.recommendations) && options.recommendations.length) {
            const list = document.createElement("div");
            list.className = "chatbot-recommendations";
            const heading = document.createElement("strong");
            heading.textContent = "Stories from Blogify";
            list.appendChild(heading);

            options.recommendations.forEach((recommendation) => {
                if (!recommendation || !/^[a-f\d]{24}$/i.test(recommendation.id || "") || typeof recommendation.title !== "string") {
                    return;
                }
                const link = document.createElement("a");
                link.href = `/blog/${encodeURIComponent(recommendation.id)}`;
                link.textContent = recommendation.title;
                list.appendChild(link);
            });
            if (list.querySelector("a")) row.appendChild(list);
        }

        messages.scrollTop = messages.scrollHeight;
        return row;
    }

    function setWelcomeVisible(visible) {
        welcome.hidden = !visible;
    }

    function setBusy(busy) {
        sending = busy;
        sendButton.disabled = busy;
        clearButton.disabled = busy;
        input.disabled = busy;
        messages.setAttribute("aria-busy", String(busy));
        status.textContent = busy
            ? "Blogify AI is thinking..."
            : "AI replies may be inaccurate. Please verify important information.";
        if (busy) {
            const typing = document.createElement("div");
            typing.className = "chatbot-message chatbot-message-assistant chatbot-typing";
            typing.setAttribute("aria-label", "Blogify AI is typing");
            const bubble = document.createElement("div");
            bubble.className = "chatbot-bubble";
            for (let index = 0; index < 3; index += 1) {
                bubble.appendChild(document.createElement("span"));
            }
            typing.appendChild(bubble);
            typing.dataset.chatTyping = "true";
            messages.appendChild(typing);
            messages.scrollTop = messages.scrollHeight;
        } else {
            const typing = messages.querySelector("[data-chat-typing]");
            if (typing) typing.remove();
        }
    }

    async function sendMessage(rawMessage) {
        if (sending) return;
        const message = rawMessage.trim();
        if (!message) {
            status.textContent = "Please enter a message first.";
            input.focus();
            return;
        }
        if (message.length > 2000) {
            status.textContent = "Messages must be 2,000 characters or fewer.";
            return;
        }

        setWelcomeVisible(false);
        addMessage("user", message);
        input.value = "";
        input.style.height = "";
        setBusy(true);

        try {
            const response = await fetch("/api/chat", {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ message }),
            });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(typeof result.error === "string" ? result.error : "Blogify AI could not respond. Please try again.");
            }
            addMessage("assistant", result.reply, { recommendations: result.recommendations });
        } catch (error) {
            addMessage("assistant", error.message || "A connection problem prevented your message from sending.", { error: true });
        } finally {
            setBusy(false);
            input.focus();
        }
    }

    async function loadHistory() {
        try {
            const response = await fetch("/api/chat/history", { credentials: "same-origin" });
            if (!response.ok) throw new Error("Chat history could not be loaded.");
            const history = await response.json();
            if (!Array.isArray(history.messages) || history.messages.length === 0) return;
            setWelcomeVisible(false);
            history.messages.forEach((message) => {
                if ((message.role === "user" || message.role === "assistant") && typeof message.content === "string") {
                    addMessage(message.role, message.content);
                }
            });
        } catch (error) {
            status.textContent = error.message;
        }
    }

    launcher.addEventListener("click", () => {
        if (panel.hidden || panel.classList.contains("is-minimized")) {
            setPanelOpen(true);
        } else {
            setPanelOpen(false);
        }
    });

    closeButton.addEventListener("click", () => {
        setPanelOpen(false);
        launcher.focus();
    });

    minimizeButton.addEventListener("click", () => {
        panel.classList.add("is-minimized");
        launcher.setAttribute("aria-expanded", "false");
        launcher.focus();
    });

    clearButton.addEventListener("click", async () => {
        if (sending) return;
        clearButton.disabled = true;
        try {
            const response = await fetch("/api/chat/history", {
                method: "DELETE",
                credentials: "same-origin",
            });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(typeof result.error === "string" ? result.error : "Chat could not be cleared.");
            }
            messages.replaceChildren(welcome);
            setWelcomeVisible(true);
            status.textContent = "Chat cleared.";
            input.value = "";
        } catch (error) {
            status.textContent = error.message || "Chat could not be cleared.";
        } finally {
            clearButton.disabled = false;
        }
    });

    form.addEventListener("submit", (event) => {
        event.preventDefault();
        sendMessage(input.value);
    });

    input.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            form.requestSubmit();
        }
    });

    input.addEventListener("input", () => {
        input.style.height = "auto";
        input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
    });

    widget.querySelectorAll("[data-chat-prompt]").forEach((button) => {
        button.addEventListener("click", () => {
            input.value = button.dataset.chatPrompt || "";
            form.requestSubmit();
        });
    });

    void loadHistory();
})();
