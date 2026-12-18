import { rateLimit } from "express-rate-limit";

// Limits are counted per IP address. On Render the real IP comes from the proxy,
// which is why app.js sets "trust proxy".

// 5 failed logins per minute; a successful login does not count against the limit.
export const loginLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 5,
    skipSuccessfulRequests: true,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { message: "Too many login attempts. Please wait a minute and try again." },
});

// Stops one IP from creating accounts in bulk.
export const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { message: "Too many accounts created from this network. Please try again later." },
});
