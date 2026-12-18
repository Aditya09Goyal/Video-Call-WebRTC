import jwt from "jsonwebtoken";
import httpStatus from "http-status";

// One place for everything about login tokens (JWT = a signed token that says who the user is).
// The REST routes and the Socket.IO server both use it.

const TOKEN_LIFETIME = "1d";
const ALGORITHM = "HS256";

// Read lazily: ES module imports run before dotenv.config() in app.js.
const getSecret = () => {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error("JWT_SECRET is not set");
    return secret;
};

export const signToken = (user) =>
    jwt.sign(
        { sub: user._id.toString(), username: user.username, name: user.name },
        getSecret(),
        { algorithm: ALGORITHM, expiresIn: TOKEN_LIFETIME }
    );

// Returns { id, username, name }, or null when the token is missing, forged or expired.
export const verifyToken = (token) => {
    if (typeof token !== "string" || !token) return null;
    try {
        const payload = jwt.verify(token, getSecret(), { algorithms: [ALGORITHM] });
        if (!payload.sub || !payload.username) return null;
        return { id: payload.sub, username: payload.username, name: payload.name };
    } catch {
        return null;
    }
};

// Express middleware for protected routes: expects "Authorization: Bearer <token>".
export const requireAuth = (req, res, next) => {
    const [scheme, token] = (req.headers.authorization || "").split(" ");
    const user = scheme === "Bearer" ? verifyToken(token) : null;
    if (!user) {
        return res.status(httpStatus.UNAUTHORIZED).json({ message: "Please log in again" });
    }
    req.user = user;
    return next();
};
