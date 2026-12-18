import { Router } from "express";
import { login, register, getuserHistory, addToHistory} from "../controllers/user.controller.js";
import { requireAuth } from "../middleware/auth.js";
import { loginLimiter, registerLimiter } from "../middleware/rateLimit.js";


const router = Router(); // creating a new router instance

router.route("/login").post(loginLimiter, login); // defining POST route for /login (max 5 failed tries / minute)
router.route("/register").post(registerLimiter, register); // defining POST route for /register
router.route("/add_to_activity").post(requireAuth, addToHistory); // logged-in users only
router.route("/get_all_activity").get(requireAuth, getuserHistory); // logged-in users only


export default router;
