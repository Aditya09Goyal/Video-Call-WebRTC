// Small helpers for the login token (a JWT) kept in localStorage.

const TOKEN_KEY = "token";

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (token) => localStorage.setItem(TOKEN_KEY, token);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

// Reads the token's payload ({ sub, username, name, exp }).
// This does NOT prove the token is genuine — only the server can check the signature.
// The UI uses it to skip pages when the token is clearly missing, broken or expired.
export const readTokenPayload = (token) => {
    try {
        const part = token.split(".")[1];
        const base64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
        return null;
    }
};

export const isLoggedIn = () => {
    const token = getToken();
    if (!token) return false;
    const payload = readTokenPayload(token);
    return Boolean(payload && typeof payload.exp === "number" && payload.exp * 1000 > Date.now());
};

// Where to go after logging in. Only paths inside this app are allowed (no "//other-site.com").
export const safeNextPath = (path) =>
    typeof path === "string" && path.startsWith("/") && !path.startsWith("//") && !path.startsWith("/auth")
        ? path
        : "/home";
