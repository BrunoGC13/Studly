import { renderAuth } from "./auth.js";
import { renderDashboard } from "./dashboard.js";

const app = document.querySelector("#app");

function hasSession() {
    return Boolean(localStorage.getItem("studly_token"));
}

async function start() {
    if (hasSession()) {
        try {
            await renderDashboard(app);
        } catch (error) {
            localStorage.removeItem("studly_token");
            localStorage.removeItem("studly_user");
            renderAuth(app);
        }

        return;
    }

    renderAuth(app);
}

window.addEventListener("studly:authenticated", () => {
    renderDashboard(app);
});

window.addEventListener("studly:logged-out", () => {
    renderAuth(app);
});

window.addEventListener("studly:unauthorized", () => {
    renderAuth(app);
});

start();