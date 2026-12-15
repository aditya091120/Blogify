(() => {
    const form = document.querySelector("[data-profile-picture-form]");
    if (!form) return;

    const input = form.querySelector("[data-profile-picture-input]");
    const preview = form.closest(".profile-picture-settings").querySelector("[data-profile-preview]");
    const fileName = form.querySelector("[data-profile-file-name]");
    const feedback = form.querySelector("[data-profile-upload-feedback]");
    const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
    const maxFileSize = 5 * 1024 * 1024;
    let previewUrl = null;

    input.addEventListener("change", () => {
        const file = input.files && input.files[0];
        feedback.textContent = "";
        feedback.classList.remove("is-error", "is-success");

        if (!file) {
            fileName.textContent = "No new image selected";
            return;
        }

        if (!allowedTypes.has(file.type)) {
            input.value = "";
            fileName.textContent = "No new image selected";
            feedback.textContent = "Choose a JPG, PNG, or WEBP image.";
            feedback.classList.add("is-error");
            return;
        }
        if (file.size > maxFileSize) {
            input.value = "";
            fileName.textContent = "No new image selected";
            feedback.textContent = "Profile pictures must be 5 MB or smaller.";
            feedback.classList.add("is-error");
            return;
        }

        if (previewUrl) URL.revokeObjectURL(previewUrl);
        previewUrl = URL.createObjectURL(file);
        preview.src = previewUrl;
        fileName.textContent = file.name;
        feedback.textContent = "Preview ready. Upload to save your new picture.";
        feedback.classList.add("is-success");
    });

    form.addEventListener("submit", (event) => {
        if (!input.files || !input.files.length) {
            event.preventDefault();
            feedback.textContent = "Choose a picture before uploading.";
            feedback.classList.add("is-error");
        }
    });

    window.addEventListener("beforeunload", () => {
        if (previewUrl) URL.revokeObjectURL(previewUrl);
    }, { once: true });
})();
