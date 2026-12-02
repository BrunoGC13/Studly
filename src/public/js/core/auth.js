/**
 * Session handling. The backend issues a JWT ({ userId }) on login;
 * we keep it in localStorage and attach it as a Bearer token.
 */

import { storage } from "./storage.js";

const TOKEN_KEY = "token";
const NAME_KEY = "username";
const listeners = new Set();
let expiryTimer = null;

function decode(token) {
    try {
        const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
        return JSON.parse(atob(payload.padEnd(payload.length + ((4 - (payload.length % 4)) % 4), "=")));
    } catch {
        return null;
    }
}

function scheduleExpiry(payload) {
    clearTimeout(expiryTimer);
    if (!payload?.exp) return;
    const ms = payload.exp * 1000 - Date.now();
    // setTimeout overflows after ~24.8 days; long sessions are checked on next load.
    if (ms > 0 && ms < 2 ** 31 - 1) expiryTimer = setTimeout(() => auth.logout("expired"), ms);
}

export const auth = {
    get token() {
        return storage.get(TOKEN_KEY);
    },

    get user() {
        const token = this.token;
        const payload = token ? decode(token) : null;
        if (!payload) return null;
        return { id: payload.userId, name: storage.get(NAME_KEY, "Student") };
    },

    isAuthenticated() {
        const token = this.token;
        if (!token) return false;
        const payload = decode(token);
        if (!payload) return false;
        if (payload.exp && payload.exp * 1000 <= Date.now()) {
            this.logout("expired", { silent: true });
            return false;
        }
        scheduleExpiry(payload);
        return true;
    },

    login(token, name) {
        storage.set(TOKEN_KEY, token);
        storage.set(NAME_KEY, name);
        scheduleExpiry(decode(token));
        listeners.forEach((fn) => fn("login"));
    },

    logout(reason = "logout", { silent = false } = {}) {
        storage.remove(TOKEN_KEY);
        clearTimeout(expiryTimer);
        if (!silent) listeners.forEach((fn) => fn(reason));
    },

    onChange(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
    },
};
