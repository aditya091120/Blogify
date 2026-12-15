const { Router } = require("express");

const router = Router();
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.get("/about", (req, res) => {
    return res.render("about");
});

router.get("/contact", (req, res) => {
    return res.render("contact", { formData: {} });
});

router.post("/contact", (req, res) => {
    const formData = req.body && typeof req.body === "object" ? req.body : {};
    const name = typeof formData.name === "string" ? formData.name.trim() : "";
    const email = typeof formData.email === "string" ? formData.email.trim() : "";
    const message = typeof formData.message === "string" ? formData.message.trim() : "";
    const values = { name, email, message };

    if (name.length < 2 || name.length > 80) {
        return res.status(400).render("contact", {
            formData: values,
            error: "Your name must be between 2 and 80 characters.",
        });
    }
    if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
        return res.status(400).render("contact", {
            formData: values,
            error: "Enter a valid email address.",
        });
    }
    if (message.length < 10 || message.length > 5000) {
        return res.status(400).render("contact", {
            formData: values,
            error: "Your message must be between 10 and 5,000 characters.",
        });
    }

    return res.status(501).render("contact", {
        formData: values,
        notice: "Your message passed validation, but contact delivery is not configured. Nothing was sent or saved.",
    });
});

router.get("/privacy", (req, res) => {
    return res.render("privacy");
});

module.exports = router;
