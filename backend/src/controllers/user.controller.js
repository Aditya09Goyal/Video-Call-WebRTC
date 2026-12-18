import { User } from "../models/user.model.js";
import httpStatus from "http-status";
import bcrypt from 'bcrypt';
import { Meeting } from "../models/meeting.model.js";
import { signToken } from "../middleware/auth.js";

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_BYTES = 72;   // bcrypt silently ignores everything after 72 bytes
const MAX_MEETING_CODE_LENGTH = 100; // same limit as the socket server's room names

// Same answer for "no such user" and "wrong password", so nobody can find out which usernames exist.
const INVALID_LOGIN = "Invalid username or password";

// Compared against when the user does not exist, so both cases take about the same time.
const DUMMY_HASH = bcrypt.hashSync("timing-equaliser-not-a-real-password", 10);

const isNonEmptyString = (value) => typeof value === "string" && value.trim().length > 0;

const login = async (req, res) => {
    const { username, password } = req.body ?? {};

    // must be plain strings: an object like { "$ne": null } would become a MongoDB query operator
    if (!isNonEmptyString(username) || typeof password !== "string" || !password) {
        return res.status(httpStatus.BAD_REQUEST).json({ message: "Username and password are required" });
    }

    try {
        const user = await User.findOne({ username });
        const passwordMatches = await bcrypt.compare(password, user ? user.password : DUMMY_HASH);

        if (!user || !passwordMatches) {
            return res.status(httpStatus.UNAUTHORIZED).json({ message: INVALID_LOGIN });
        }

        const token = signToken(user);
        return res.status(httpStatus.OK).json({ message: "User logged in successfully", token });
    } catch (e) {
        console.error("login failed:", e);
        return res.status(httpStatus.INTERNAL_SERVER_ERROR).json({ message: "Internal Server Error" });
    }
}

const register = async (req, res) => {
    const { name, username, password } = req.body ?? {};

    // Validate required fields
    if (!isNonEmptyString(name) || !isNonEmptyString(username) || typeof password !== "string" || !password) {
        return res.status(httpStatus.BAD_REQUEST).json({ message: "Name, username, and password are required" });
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
        return res.status(httpStatus.BAD_REQUEST).json({ message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long` });
    }
    if (Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) {
        return res.status(httpStatus.BAD_REQUEST).json({ message: `Password must be at most ${MAX_PASSWORD_BYTES} characters long` });
    }

    try {
        const existingUser = await User.findOne({ username });
        if (existingUser) {
            return res.status(httpStatus.CONFLICT).json({ message: "Username already taken" });
        }

        // register new user
        const hashedPassword = await bcrypt.hash(password, 10);

        const newUser = new User({
            name: name,
            username: username,
            password: hashedPassword
        });

        await newUser.save(); // saves new user to database
        return res.status(httpStatus.CREATED).json({ message: "User registered successfully" });
    } catch (e) {
        if (e?.code === 11000) { // two sign-ups with the same username at the same moment
            return res.status(httpStatus.CONFLICT).json({ message: "Username already taken" });
        }
        console.error("register failed:", e);
        return res.status(httpStatus.INTERNAL_SERVER_ERROR).json({ message: "Internal Server Error" });
    }
}

// req.user is set by the requireAuth middleware (see routes/users.routes.js)
const getuserHistory = async (req, res) => {
    try {
        const meetings = await Meeting.find({ user_id: req.user.username });
        return res.status(httpStatus.OK).json(meetings);
    } catch (e) {
        console.error("get history failed:", e);
        return res.status(httpStatus.INTERNAL_SERVER_ERROR).json({ message: "Could not load meeting history" });
    }
}

const addToHistory = async (req, res) => {
    const { meeting_code } = req.body ?? {};

    if (!isNonEmptyString(meeting_code) || meeting_code.trim().length > MAX_MEETING_CODE_LENGTH) {
        return res.status(httpStatus.BAD_REQUEST).json({ message: "A valid meeting code is required" });
    }

    try {
        const newMeeting = new Meeting({
            user_id: req.user.username,
            meetingCode: meeting_code.trim()
        });

        await newMeeting.save(); // saves new meeting to database
        return res.status(httpStatus.CREATED).json({ message: "Meeting added to history successfully" });
    } catch (e) {
        console.error("add to history failed:", e);
        return res.status(httpStatus.INTERNAL_SERVER_ERROR).json({ message: "Could not save meeting to history" });
    }
}

export { login, register, getuserHistory, addToHistory };
