const API_BASE = "/api/v1";

function getToken() {
    return localStorage.getItem("studly_token");
}

function clearSession() {
    localStorage.removeItem("studly_token");
    localStorage.removeItem("studly_user");
}

function getPayload(result) {
    return result?.data?.data ?? result?.data ?? result;
}

async function request(path, options = {}) {
    const token = getToken();

    const headers = {
        ...(options.body instanceof FormData
            ? {}
            : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {})
    };

    const response = await fetch(`${API_BASE}${path}`, {
        ...options,
        headers
    });

    const contentType = response.headers.get("content-type") || "";
    const result = contentType.includes("application/json")
        ? await response.json()
        : null;

    if (response.status === 401 || response.status === 403) {
        clearSession();
        window.dispatchEvent(new Event("studly:unauthorized"));
    }

    if (!response.ok) {
        throw new Error(
            result?.msg ||
            result?.message ||
            result?.error ||
            "The request could not be completed."
        );
    }

    return getPayload(result);
}

export const api = {
    register(payload) {
        return request("/user/register", {
            method: "POST",
            body: JSON.stringify(payload)
        });
    },

    login(payload) {
        return request("/user/login", {
            method: "POST",
            body: JSON.stringify(payload)
        });
    },

    getSubjects() {
        return request("/subjects/get", {
            method: "POST"
        }).catch((error) => {
            if (error.message.toLowerCase().includes("no subjects")) {
                return [];
            }

            throw error;
        });
    },

    createSubject(payload) {
        return request("/subjects/create", {
            method: "POST",
            body: JSON.stringify(payload)
        });
    },

    editSubject(payload) {
        return request("/subjects/edit", {
            method: "PUT",
            body: JSON.stringify(payload)
        });
    },

    removeSubject(id) {
        return request("/subjects/remove", {
            method: "DELETE",
            body: JSON.stringify({ id })
        });
    },

    getHomework() {
        return request("/homework/get", {
            method: "POST"
        }).catch((error) => {
            if (error.message.toLowerCase().includes("no homework")) {
                return [];
            }

            throw error;
        });
    },

    createHomework(payload) {
        return request("/homework/create", {
            method: "POST",
            body: JSON.stringify(payload)
        });
    },

    editHomework(payload) {
        return request("/homework/edit", {
            method: "PUT",
            body: JSON.stringify(payload)
        });
    },

    removeHomework(homeworkId) {
        return request("/homework/remove", {
            method: "DELETE",
            body: JSON.stringify({ homeworkId })
        });
    },

    getExams() {
        return request("/exams/get", {
            method: "POST"
        }).catch((error) => {
            if (error.message.toLowerCase().includes("no exam")) {
                return [];
            }

            throw error;
        });
    },

    createExam(payload) {
        return request("/exams/create", {
            method: "POST",
            body: JSON.stringify(payload)
        });
    },

    removeExam(examId) {
        return request("/exams/delete", {
            method: "DELETE",
            body: JSON.stringify({ examId })
        });
    },

    getHabits() {
        return request("/habits/get", {
            method: "POST"
        }).catch((error) => {
            if (error.message.toLowerCase().includes("no habit")) {
                return [];
            }

            throw error;
        });
    }
};

export { clearSession };