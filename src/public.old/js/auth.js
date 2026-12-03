import { api } from "./api.js";

export function renderAuth(app, mode = "login") {
    const isRegister = mode === "register";

    app.innerHTML = `
        <main class="auth-screen">
            <section class="auth-card">
                <div class="brand">
                    <div class="brand-mark">S</div>
                    <span>studly</span>
                </div>

                <h1>${isRegister ? "Create your space." : "Welcome back."}</h1>

                <p class="auth-subtitle">
                    ${
        isRegister
            ? "Build better study habits and keep everything in one calm place."
            : "Your subjects, homework and progress — all in one calm place."
    }
                </p>

                <form id="auth-form">
                    <div id="auth-message" class="hidden"></div>

                    <div class="field">
                        <label for="name">Username</label>
                        <input
                            id="name"
                            name="name"
                            minlength="4"
                            required
                            autocomplete="username"
                            placeholder="alexsmith"
                        >
                    </div>

                    ${
        isRegister
            ? `
                                <div class="field">
                                    <label for="email">Email address</label>
                                    <input
                                        id="email"
                                        name="email"
                                        type="email"
                                        required
                                        autocomplete="email"
                                        placeholder="you@example.com"
                                    >
                                </div>
                            `
            : ""
    }

                    <div class="field">
                        <label for="password">Password</label>
                        <input
                            id="password"
                            name="password"
                            type="password"
                            minlength="6"
                            required
                            autocomplete="${isRegister ? "new-password" : "current-password"}"
                            placeholder="At least 6 characters"
                        >
                    </div>

                    <button class="primary-button" type="submit">
                        ${isRegister ? "Create account" : "Log in"}
                    </button>
                </form>

                <p class="auth-switch">
                    ${
        isRegister
            ? "Already have an account?"
            : "New to Studly?"
    }
                    <button id="auth-switch-button" type="button">
                        ${isRegister ? "Log in" : "Create an account"}
                    </button>
                </p>
            </section>
        </main>
    `;

    document.querySelector("#auth-switch-button").addEventListener("click", () => {
        renderAuth(app, isRegister ? "login" : "register");
    });

    document.querySelector("#auth-form").addEventListener("submit", async (event) => {
        event.preventDefault();

        const form = new FormData(event.currentTarget);
        const payload = Object.fromEntries(form.entries());
        const submitButton = event.currentTarget.querySelector("button[type=submit]");
        const message = document.querySelector("#auth-message");

        submitButton.disabled = true;
        submitButton.textContent = isRegister
            ? "Creating account..."
            : "Signing in...";

        try {
            if (isRegister) {
                await api.register(payload);

                showMessage(
                    message,
                    "Account created. You can now log in.",
                    "success-message"
                );

                setTimeout(() => renderAuth(app, "login"), 800);
                return;
            }

            const result = await api.login(payload);
            const token = result?.token;

            if (!token) {
                throw new Error("The server did not return an access token.");
            }

            localStorage.setItem("studly_token", token);
            localStorage.setItem("studly_user", payload.name);

            window.dispatchEvent(new Event("studly:authenticated"));
        } catch (error) {
            showMessage(message, error.message, "error-message");
            submitButton.disabled = false;
            submitButton.textContent = isRegister
                ? "Create account"
                : "Log in";
        }
    });
}

function showMessage(element, text, className) {
    element.textContent = text;
    element.className = className;
}