(() => {
    const app = document.querySelector("[data-learning-app]");
    if (!app) return;

    const blogId = app.dataset.blogId;
    const generateButton = app.querySelector("[data-learning-generate]");
    const status = app.querySelector("[data-learning-status]");
    const content = app.querySelector("[data-learning-content]");
    const summary = app.querySelector("[data-learning-summary]");
    const takeaways = app.querySelector("[data-learning-takeaways]");
    const terms = app.querySelector("[data-learning-terms]");
    const flashcards = app.querySelector("[data-learning-flashcards]");
    const related = app.querySelector("[data-learning-related]");
    const quizForm = app.querySelector("[data-learning-quiz-form]");
    const quizResults = app.querySelector("[data-learning-quiz-results]");
    const retryButton = app.querySelector("[data-learning-retry]");
    let learning = null;
    let sendingQuiz = false;

    function setStatus(message, kind = "") {
        status.textContent = message;
        status.classList.toggle("is-error", kind === "error");
        status.classList.toggle("is-success", kind === "success");
    }

    function appendText(parent, tagName, className, value) {
        const element = document.createElement(tagName);
        if (className) element.className = className;
        element.textContent = value;
        parent.appendChild(element);
        return element;
    }

    function renderLearning(guide) {
        learning = guide;
        summary.textContent = guide.summary;
        takeaways.replaceChildren();
        guide.takeaways.forEach((item) => appendText(takeaways, "li", "", item));

        terms.replaceChildren();
        guide.terms.forEach((item) => {
            appendText(terms, "dt", "", item.term);
            appendText(terms, "dd", "", item.definition);
        });

        flashcards.replaceChildren();
        guide.flashcards.forEach((card, index) => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "learning-flashcard";
            button.setAttribute("aria-expanded", "false");
            button.setAttribute("aria-label", `Flashcard ${index + 1}; select to reveal the answer`);
            const front = appendText(button, "span", "learning-flashcard-front", card.front);
            front.dataset.cardSide = "front";
            const back = appendText(button, "span", "learning-flashcard-back", card.back);
            back.dataset.cardSide = "back";
            button.addEventListener("click", () => {
                const flipped = button.getAttribute("aria-expanded") !== "true";
                button.setAttribute("aria-expanded", String(flipped));
                button.classList.toggle("is-flipped", flipped);
                button.setAttribute("aria-label", `Flashcard ${index + 1}; ${flipped ? "answer revealed, select to show question" : "select to reveal the answer"}`);
            });
            flashcards.appendChild(button);
        });

        related.replaceChildren();
        guide.relatedTopics.forEach((topic) => appendText(related, "li", "learning-topic-chip", topic));
        renderQuizForm();
        content.hidden = false;
        generateButton.hidden = true;
    }

    function renderQuizForm() {
        quizForm.replaceChildren();
        learning.quiz.forEach((question, questionIndex) => {
            const fieldset = document.createElement("fieldset");
            fieldset.className = "learning-question";
            appendText(fieldset, "legend", "", `${questionIndex + 1}. ${question.question}`);

            question.options.forEach((option, optionIndex) => {
                const label = document.createElement("label");
                label.className = "learning-option";
                const input = document.createElement("input");
                input.type = "radio";
                input.name = `question-${questionIndex}`;
                input.value = String(optionIndex);
                input.required = true;
                const text = document.createElement("span");
                text.textContent = option;
                label.append(input, text);
                fieldset.appendChild(label);
            });
            quizForm.appendChild(fieldset);
        });

        const submit = document.createElement("button");
        submit.className = "btn btn-brand";
        submit.type = "submit";
        submit.textContent = "Submit answers";
        quizForm.appendChild(submit);
        quizForm.hidden = false;
        quizResults.hidden = true;
        retryButton.hidden = true;
    }

    function renderResults(result) {
        quizResults.replaceChildren();
        appendText(quizResults, "p", "learning-score", `Your score: ${result.score} / ${result.total}`);
        const list = document.createElement("ol");
        list.className = "learning-answer-review";
        result.results.forEach((answer) => {
            const item = document.createElement("li");
            item.className = answer.correct ? "is-correct" : "is-incorrect";
            appendText(item, "strong", "", answer.question);
            appendText(item, "span", "learning-answer-correct", `Correct answer: ${answer.correctAnswer}`);
            appendText(item, "p", "", answer.explanation);
            list.appendChild(item);
        });
        quizResults.appendChild(list);
        quizResults.hidden = false;
        quizForm.hidden = true;
        retryButton.hidden = false;
    }

    generateButton.addEventListener("click", async () => {
        generateButton.disabled = true;
        setStatus("Preparing your learning guide…");
        try {
            const response = await fetch(`/api/learning/${encodeURIComponent(blogId)}/generate`, {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: "{}",
            });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(typeof result.error === "string" ? result.error : "The learning guide could not be generated.");
            }
            if (!result.learning || typeof result.learning.sourceHash !== "string") {
                throw new Error("Blogify AI returned an incomplete learning guide.");
            }
            renderLearning(result.learning);
            setStatus("Your learning guide is ready.", "success");
        } catch (error) {
            setStatus(error.message || "The learning guide could not be generated. Please try again.", "error");
            generateButton.disabled = false;
        }
    });

    quizForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!learning || sendingQuiz) return;

        const answers = learning.quiz.map((question, index) => {
            const selected = quizForm.querySelector(`input[name="question-${index}"]:checked`);
            return selected ? Number(selected.value) : null;
        });
        if (answers.some((answer) => answer === null)) {
            setStatus("Answer every question before submitting.", "error");
            return;
        }

        sendingQuiz = true;
        const submit = quizForm.querySelector('button[type="submit"]');
        submit.disabled = true;
        setStatus("Checking your answers…");
        try {
            const response = await fetch(`/api/learning/${encodeURIComponent(blogId)}/quiz`, {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ sourceHash: learning.sourceHash, answers }),
            });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(typeof result.error === "string" ? result.error : "Your quiz could not be scored.");
            }
            renderResults(result);
            setStatus("Quiz submitted. Review the answers and explanations below.", "success");
        } catch (error) {
            setStatus(error.message || "Your quiz could not be scored. Please try again.", "error");
            submit.disabled = false;
        } finally {
            sendingQuiz = false;
        }
    });

    retryButton.addEventListener("click", () => {
        renderQuizForm();
        setStatus("Try the quiz again.");
        quizForm.scrollIntoView({ behavior: "smooth", block: "start" });
    });
})();
