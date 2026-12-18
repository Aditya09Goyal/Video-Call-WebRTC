import path from "path";
import express from 'express';
import { createServer } from  "node:http";
import dotenv from 'dotenv';
import dns from 'node:dns';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

dotenv.config({ path: join(__dirname, '../../.env') });

// Optional: on some Windows / campus networks Node's own DNS lookup for MongoDB (SRV record) times out,
// even though the system DNS works. Put DNS_SERVERS=8.8.8.8,1.1.1.1 in .env to make Node use those.
if (process.env.DNS_SERVERS) {
    dns.setServers(process.env.DNS_SERVERS.split(',').map((s) => s.trim()).filter(Boolean));
}

import mongoose from 'mongoose';
import cors from 'cors';

import userRoutes from './routes/users.routes.js';
import { getIceServers } from './controllers/turn.controller.js';
import { requireAuth } from './middleware/auth.js';

// Only these websites may call the API / open a socket from a browser.
// Set CORS_ORIGIN in .env (comma-separated) to override, e.g. CORS_ORIGIN=https://your-app.vercel.app
const DEFAULT_ORIGINS = [
    "http://localhost:5173",                        // vite dev
    "http://localhost:4173",                        // vite preview
    "https://video-call-web-rtc-roan.vercel.app",   // production frontend
];
const allowedOrigins = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean)
    : DEFAULT_ORIGINS;

const app = express();

import { connectToSocket } from './controllers/socketManager.js';

const server = createServer(app);
const io = connectToSocket(server, { allowedOrigins });


app.set("port", (process.env.PORT || 8080));
// Render puts one proxy in front of the app. Without this every visitor has the proxy's IP,
// so the login rate limit would be shared by all users. Override with TRUST_PROXY if needed.
app.set("trust proxy", Number(process.env.TRUST_PROXY ?? 1));
app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: '40kb' }));
app.use(express.urlencoded({ limit: '40kb', extended: true }));

app.use("/api/v1/users", userRoutes);
app.get("/api/v1/ice-servers", requireAuth, getIceServers); // TURN credentials for WebRTC (logged-in users only)

// unknown API URLs get a real 404 instead of being redirected to the home page
app.use("/api", (req, res) => {
    res.status(404).json({ message: "Not found" });
});

app.get("/home", (req, res) => {
    return res.json({"hello": "world"});
})

app.use(express.static(path.join(__dirname, "../../frontend/dist")));

app.get(/.*/, (req, res) => {
    res.redirect("/");
});

const start = async () => {
    if (!process.env.JWT_SECRET) {
        console.error("JWT_SECRET is missing. Add a long random value to .env (see README) and restart.");
        process.exit(1);
    }

    const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASSWORD}@${process.env.DB_CLUSTER}`;
    await mongoose.connect(uri);
    console.log(`MongoDB connected: ${mongoose.connection.host}`); // Tells us the host name to which the mongoDb is connected
    server.listen(app.get("port"), () => {
        console.log(`Server is running on port ${app.get("port")}`);
        console.log(`Allowed origins: ${allowedOrigins.join(', ')}`);
    })
}
start();
