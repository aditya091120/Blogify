(() => {
    const themeKey = "blogify-theme";
    const root = document.documentElement;
    const themeColorMeta = document.querySelector("#theme-color-meta");
    const themeMedia = typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    let followsSystemTheme = root.dataset.themeSource !== "saved";

    const applyTheme = (theme, persist = false) => {
        root.dataset.theme = theme;
        root.dataset.bsTheme = theme;
        root.style.colorScheme = theme;
        if (persist) {
            root.dataset.themeSource = "saved";
        } else if (followsSystemTheme) {
            root.dataset.themeSource = "system";
        }
        if (themeColorMeta) {
            themeColorMeta.content = theme === "dark" ? "#0F172A" : "#F8FAFC";
        }

        document.querySelectorAll("[data-theme-toggle]").forEach((button) => {
            const nextTheme = theme === "dark" ? "light" : "dark";
            const label = `Switch to ${nextTheme} mode`;
            button.setAttribute("aria-label", label);
            button.setAttribute("title", label);
            button.setAttribute("aria-pressed", String(theme === "dark"));
        });

        if (persist) {
            followsSystemTheme = false;
            try {
                localStorage.setItem(themeKey, theme);
            } catch (error) {
                console.warn("Blogify could not save the theme preference.", error);
            }
        }
    };

    document.querySelectorAll("[data-theme-toggle]").forEach((button) => {
        button.addEventListener("click", () => {
            const nextTheme = root.dataset.theme === "dark" ? "light" : "dark";
            applyTheme(nextTheme, true);
        });
    });

    if (themeMedia) {
        const syncSystemTheme = (event) => {
            if (followsSystemTheme) {
                applyTheme(event.matches ? "dark" : "light");
            }
        };
        if (typeof themeMedia.addEventListener === "function") {
            themeMedia.addEventListener("change", syncSystemTheme);
        } else if (typeof themeMedia.addListener === "function") {
            themeMedia.addListener(syncSystemTheme);
        }
    }

    applyTheme(root.dataset.theme === "dark" ? "dark" : "light");

    const renderMarkdown = (source) => {
        const escapeHtml = (value) => value
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
        const renderInline = (value) => escapeHtml(value)
            .replace(/`([^`]+)`/g, "<code>$1</code>")
            .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
            .replace(/\*([^*]+)\*/g, "<em>$1</em>");
        const output = [];
        const paragraphs = [];
        const quoteLines = [];
        let listItems = [];
        let listTag = "";
        let codeLines = [];
        let inCodeBlock = false;

        const flushParagraph = () => {
            if (paragraphs.length) {
                output.push(`<p>${renderInline(paragraphs.join(" "))}</p>`);
                paragraphs.length = 0;
            }
        };
        const flushList = () => {
            if (listItems.length) {
                output.push(`<${listTag}>${listItems.map((item) => `<li>${renderInline(item)}</li>`).join("")}</${listTag}>`);
                listItems = [];
                listTag = "";
            }
        };
        const flushQuote = () => {
            if (quoteLines.length) {
                output.push(`<blockquote><p>${renderInline(quoteLines.join(" "))}</p></blockquote>`);
                quoteLines.length = 0;
            }
        };

        source.split(/\r?\n/).forEach((line) => {
            const fence = line.match(/^```([a-z0-9+-]*)\s*$/i);
            if (fence) {
                flushParagraph();
                flushList();
                flushQuote();
                if (inCodeBlock) {
                    output.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
                    codeLines = [];
                    inCodeBlock = false;
                } else {
                    inCodeBlock = true;
                }
                return;
            }

            if (inCodeBlock) {
                codeLines.push(line);
                return;
            }

            const heading = line.match(/^#{1,3}\s+(.+)$/);
            if (heading) {
                flushParagraph();
                flushList();
                flushQuote();
                const level = line.match(/^#+/)[0].length === 3 ? 3 : 2;
                output.push(`<h${level}>${renderInline(heading[1])}</h${level}>`);
                return;
            }

            const quote = line.match(/^\s*>\s?(.*)$/);
            if (quote) {
                flushParagraph();
                flushList();
                quoteLines.push(quote[1]);
                return;
            }

            const unorderedItem = line.match(/^\s*[-*]\s+(.+)$/);
            const orderedItem = line.match(/^\s*\d+\.\s+(.+)$/);
            if (unorderedItem || orderedItem) {
                flushParagraph();
                flushQuote();
                const nextTag = unorderedItem ? "ul" : "ol";
                if (listTag && listTag !== nextTag) {
                    flushList();
                }
                listTag = nextTag;
                listItems.push((unorderedItem || orderedItem)[1]);
                return;
            }

            if (!line.trim()) {
                flushParagraph();
                flushList();
                flushQuote();
                return;
            }

            flushList();
            flushQuote();
            if (/^\s*---+\s*$/.test(line)) {
                flushParagraph();
                output.push("<hr>");
                return;
            }
            paragraphs.push(line.trim());
        });

        if (inCodeBlock) {
            output.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
        }
        flushParagraph();
        flushList();
        flushQuote();
        return output.join("");
    };

    document.querySelectorAll("[data-markdown-body]").forEach((articleBody) => {
        articleBody.innerHTML = renderMarkdown(articleBody.textContent);
    });

    document.querySelectorAll("[data-password-toggle]").forEach((button) => {
        const field = button.closest(".password-field");
        const input = field && field.querySelector("input");
        if (!input) {
            return;
        }

        button.addEventListener("click", () => {
            const isVisible = input.type === "text";
            input.type = isVisible ? "password" : "text";
            button.textContent = isVisible ? "Show" : "Hide";
            button.setAttribute("aria-label", isVisible ? "Show password" : "Hide password");
            button.setAttribute("aria-pressed", String(!isVisible));
        });
    });

    const defaultImage = "/images/default.png";
    const handleImageError = (image) => {
        if (image.dataset.fallbackAttempted || image.getAttribute("src") === defaultImage) {
            return;
        }

        image.dataset.fallbackAttempted = "true";
        image.src = defaultImage;
    };

    document.querySelectorAll("img:not([data-lightbox-image])").forEach((image) => {
        image.addEventListener("error", () => handleImageError(image));
        if (image.complete && image.naturalWidth === 0) {
            handleImageError(image);
        }
    });

    const lightbox = document.querySelector("[data-gallery-lightbox]");
    const lightboxImage = lightbox && lightbox.querySelector("[data-lightbox-image]");
    if (lightbox && lightboxImage) {
        lightboxImage.addEventListener("error", () => handleImageError(lightboxImage));
        document.querySelectorAll("[data-gallery-open]").forEach((button) => {
            button.addEventListener("click", () => {
                lightboxImage.src = button.dataset.gallerySrc;
                lightboxImage.alt = button.dataset.galleryAlt || "";
                if (typeof lightbox.showModal === "function") {
                    lightbox.showModal();
                } else {
                    lightbox.setAttribute("open", "");
                }
            });
        });

        const closeLightbox = () => {
            if (typeof lightbox.close === "function" && lightbox.open) {
                lightbox.close();
            } else {
                lightbox.removeAttribute("open");
            }
            lightboxImage.removeAttribute("src");
        };
        const closeButton = lightbox.querySelector("[data-lightbox-close]");
        if (closeButton) {
            closeButton.addEventListener("click", closeLightbox);
        }
        lightbox.addEventListener("cancel", (event) => {
            event.preventDefault();
            closeLightbox();
        });
        document.addEventListener("keydown", (event) => {
            if (event.key === "Escape" && lightbox.open) {
                event.preventDefault();
                closeLightbox();
            }
        });
        lightbox.addEventListener("click", (event) => {
            if (event.target === lightbox) {
                closeLightbox();
            }
        });
        lightbox.addEventListener("close", () => lightboxImage.removeAttribute("src"));
    }

    const imageUploader = document.querySelector("[data-gallery-upload]");
    const additionalInput = imageUploader && imageUploader.querySelector("#additionalImages");
    if (imageUploader && additionalInput) {
        const previewList = imageUploader.querySelector("[data-image-preview-list]");
        const feedback = imageUploader.querySelector("[data-image-feedback]");
        const countLabel = imageUploader.querySelector("[data-image-count]");
        const dropzone = imageUploader.querySelector("[data-image-dropzone]");
        const imageLimit = 10;
        const fileSizeLimit = 5 * 1024 * 1024;
        const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
        const existingCount = Number(imageUploader.dataset.existingCount) || 0;
        const removeCheckboxes = [...imageUploader.querySelectorAll('input[name="removeAdditionalImages"]')];
        let selectedFiles = [];
        let previewUrls = [];

        const setFeedback = (message, success = false) => {
            if (!feedback) {
                return;
            }
            feedback.textContent = message;
            feedback.hidden = !message;
            feedback.classList.toggle("is-success", Boolean(message) && success);
        };
        const getRetainedCount = () => existingCount - removeCheckboxes.filter((checkbox) => checkbox.checked).length;
        const updateImageCount = () => {
            if (countLabel) {
                countLabel.textContent = `${getRetainedCount() + selectedFiles.length} / ${imageLimit} images`;
            }
        };
        const syncFileInput = () => {
            const transfer = new DataTransfer();
            selectedFiles.forEach((file) => transfer.items.add(file));
            additionalInput.files = transfer.files;
        };
        const renderPreviews = () => {
            previewUrls.forEach((url) => URL.revokeObjectURL(url));
            previewUrls = [];
            if (!previewList) {
                return;
            }
            previewList.replaceChildren();

            selectedFiles.forEach((file, index) => {
                const url = URL.createObjectURL(file);
                previewUrls.push(url);

                const card = document.createElement("figure");
                card.className = "image-preview-card";
                const image = document.createElement("img");
                image.src = url;
                image.alt = `Preview of ${file.name}`;
                const caption = document.createElement("figcaption");
                caption.textContent = file.name;
                const removeButton = document.createElement("button");
                removeButton.className = "image-preview-remove";
                removeButton.type = "button";
                removeButton.textContent = "×";
                removeButton.setAttribute("aria-label", `Remove ${file.name}`);
                removeButton.addEventListener("click", () => {
                    selectedFiles = selectedFiles.filter((_, fileIndex) => fileIndex !== index);
                    syncFileInput();
                    renderPreviews();
                    updateImageCount();
                    setFeedback("");
                });

                card.append(image, caption, removeButton);
                previewList.append(card);
            });
        };
        const addFiles = (files) => {
            const fileList = [...files];
            const accepted = [];
            const messages = [];
            let available = imageLimit - getRetainedCount() - selectedFiles.length;

            fileList.forEach((file) => {
                if (!allowedTypes.has(file.type)) {
                    messages.push(`${file.name}: choose a JPG, JPEG, PNG or WebP image.`);
                    return;
                }
                if (file.size > fileSizeLimit) {
                    messages.push(`${file.name}: each image must be 5 MB or smaller.`);
                    return;
                }
                const duplicate = selectedFiles.concat(accepted).some((selected) =>
                    selected.name === file.name
                    && selected.size === file.size
                    && selected.lastModified === file.lastModified
                );
                if (duplicate) {
                    return;
                }
                if (available <= 0) {
                    messages.push("A story can have no more than 10 additional images.");
                    return;
                }
                accepted.push(file);
                available -= 1;
            });

            selectedFiles = selectedFiles.concat(accepted);
            syncFileInput();
            renderPreviews();
            updateImageCount();
            setFeedback(
                messages.join(" ") || (accepted.length
                    ? `${selectedFiles.length} image${selectedFiles.length === 1 ? "" : "s"} ready to upload.`
                    : ""),
                messages.length === 0 && accepted.length > 0
            );
        };

        additionalInput.addEventListener("change", () => addFiles(additionalInput.files));
        imageUploader.querySelectorAll("[data-image-picker]").forEach((button) => {
            button.addEventListener("click", () => additionalInput.click());
        });
        if (dropzone) {
            dropzone.addEventListener("click", (event) => {
                if (!event.target.closest("[data-image-picker]")) {
                    additionalInput.click();
                }
            });
            dropzone.addEventListener("keydown", (event) => {
                if (event.target === dropzone && (event.key === "Enter" || event.key === " ")) {
                    event.preventDefault();
                    additionalInput.click();
                }
            });
            dropzone.addEventListener("dragover", (event) => {
                event.preventDefault();
                dropzone.classList.add("is-dragover");
            });
            dropzone.addEventListener("dragleave", () => dropzone.classList.remove("is-dragover"));
            dropzone.addEventListener("drop", (event) => {
                event.preventDefault();
                dropzone.classList.remove("is-dragover");
                addFiles(event.dataTransfer.files);
            });
        }
        removeCheckboxes.forEach((checkbox) => {
            checkbox.addEventListener("change", () => {
                const card = checkbox.closest("[data-existing-image-card]");
                const status = card && card.querySelector(".existing-image-status");
                if (card) {
                    card.classList.toggle("is-removing", checkbox.checked);
                }
                if (status) {
                    status.textContent = checkbox.checked ? "Will be removed" : "Keep image";
                }
                updateImageCount();
                if (getRetainedCount() + selectedFiles.length <= imageLimit) {
                    setFeedback("");
                }
            });
        });
        const form = imageUploader.closest("form");
        if (form) {
            form.addEventListener("submit", (event) => {
                const totalImages = getRetainedCount() + selectedFiles.length;
                if (totalImages > imageLimit) {
                    event.preventDefault();
                    setFeedback("A story can have no more than 10 additional images. Remove an image before saving.");
                    additionalInput.focus();
                }
            });
        }

        updateImageCount();
        window.addEventListener("pagehide", () => previewUrls.forEach((url) => URL.revokeObjectURL(url)));
    }

    document.querySelectorAll("[data-engagement]").forEach((container) => {
        const blogId = container.dataset.blogId;
        const feedback = container.querySelector("[data-engagement-feedback]");

        container.querySelectorAll("[data-engagement-action]").forEach((button) => {
            button.addEventListener("click", async () => {
                const actionType = button.dataset.engagementAction;
                const currentlyActive = button.getAttribute("aria-pressed") === "true";
                button.disabled = true;
                if (feedback) {
                    feedback.textContent = "";
                }

                try {
                    const response = await fetch(`/blog/${encodeURIComponent(blogId)}/${actionType}`, {
                        method: "POST",
                        headers: {
                            "Accept": "application/json",
                            "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
                        },
                        body: new URLSearchParams({ action: currentlyActive ? "remove" : "add" }),
                    });
                    const result = await response.json();
                    if (!response.ok) {
                        throw new Error(result.error || "That action could not be saved.");
                    }

                    button.setAttribute("aria-pressed", String(result.active));
                    if (actionType === "like") {
                        button.setAttribute("aria-label", result.active ? "Unlike story" : "Like story");
                        const count = button.querySelector("[data-engagement-count]");
                        if (count) {
                            count.textContent = String(result.count);
                        }
                    } else {
                        button.setAttribute("aria-label", result.active ? "Remove bookmark" : "Bookmark story");
                        const label = button.querySelector("[data-engagement-label]");
                        const icon = button.querySelector("span[aria-hidden='true']");
                        if (label) {
                            label.textContent = result.active ? "Saved" : "Save";
                        }
                        if (icon) {
                            icon.textContent = result.active ? "▣" : "▢";
                        }

                        if (!result.active && window.location.pathname === "/user/saved") {
                            const card = container.closest(".story-card");
                            const grid = card && card.parentElement;
                            if (card) {
                                card.remove();
                            }
                            if (grid && !grid.querySelector(".story-card")) {
                                const empty = document.createElement("div");
                                empty.className = "empty-state";
                                empty.innerHTML = '<span class="empty-state-mark" aria-hidden="true">▢</span><p class="eyebrow">A place for later</p><h2>No saved stories yet</h2><p>Save a story that you want to come back to, and it will appear here.</p><a class="btn btn-brand" href="/">Explore stories</a>';
                                grid.replaceWith(empty);
                            }
                        }
                    }
                } catch (error) {
                    if (feedback) {
                        feedback.textContent = error.message || "Connection error. Please try again.";
                    }
                } finally {
                    button.disabled = false;
                }
            });
        });
    });

    const input = document.getElementById("coverImage");
    const preview = document.getElementById("cover-preview");
    const fileName = document.querySelector("[data-upload-name]");

    if (!input || !preview || !fileName) {
        return;
    }

    let previewUrl = null;

    input.addEventListener("change", () => {
        const file = input.files && input.files[0];
        if (!file || !file.type.startsWith("image/")) {
            return;
        }

        if (previewUrl) {
            URL.revokeObjectURL(previewUrl);
        }

        previewUrl = URL.createObjectURL(file);
        preview.src = previewUrl;
        preview.alt = `${file.name} cover image preview`;
        fileName.textContent = file.name;
    });

    window.addEventListener("pagehide", () => {
        if (previewUrl) {
            URL.revokeObjectURL(previewUrl);
        }
    });
})();
