import { createContext, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import axios from "axios";
import httpStatus from "http-status";

import { server } from "../environment";
import { clearToken, getToken, safeNextPath, setToken } from "../utils/auth";


export const AuthContext = createContext({});

const client = axios.create({
    baseURL: `${server}/api/v1/users`
})

// send the login token in a header (never in the URL, where it would end up in server logs)
client.interceptors.request.use((config) => {
    const token = getToken();
    if (token) config.headers.Authorization = `Bearer ${token}`;
    return config;
});

// What to do when the backend answers 401 (token expired / invalid). AuthProvider sets this so it can
// use React Router; the interceptor is registered here, once, so it also covers requests that pages send
// before AuthProvider's own effects have run (React runs child effects first).
let onUnauthorized = null;

client.interceptors.response.use(
    (response) => response,
    (error) => {
        const isLoginRequest = error.config?.url === "/login"; // 401 there just means wrong password
        if (error.response?.status === httpStatus.UNAUTHORIZED && !isLoginRequest) {
            clearToken();
            const from = window.location.pathname;
            // several requests can fail at once: only the first redirects, so "from" keeps the real page
            if (from !== "/auth") {
                if (onUnauthorized) onUnauthorized(from);
                else window.location.assign("/auth");
            }
        }
        return Promise.reject(error);
    }
);

export default function AuthProvider({ children }) {

    const [userData, setUserData] = useState(null);
    const navigate = useNavigate();
    const location = useLocation();

    // the backend answered 401: go to the login page, then come back to this page after logging in
    useEffect(() => {
        onUnauthorized = (from) => navigate("/auth", { replace: true, state: { from } });
        return () => { onUnauthorized = null; };
    }, [navigate]);


    // errors are passed on to the page, which shows the server's message
    const handleRegister = async (name, userName, password) => {
        const request = await client.post("/register", {
            name: name,
            username: userName,
            password: password
        });
        return request.data.message;
    }

    const handleLogin = async (userName, password) => {
        const request = await client.post("/login", {
            username: userName,
            password: password
        });

        if (request.status === httpStatus.OK) {
            setToken(request.data.token);
            // back to the page that needed the login (e.g. a meeting link), otherwise /home
            navigate(safeNextPath(location.state?.from), { replace: true });
        }
    }

    const getHistoryOfuser = async () => {
        const request = await client.get("/get_all_activity");
        return request.data;
    }

    const addToUserHistory = async (meetingCode) => {
        return client.post("/add_to_activity", {
            meeting_code: meetingCode
        });
    }

    const data = {
        userData,
        setUserData,
        addToUserHistory,
        getHistoryOfuser,
        handleRegister,
        handleLogin,
    }

    return (
        <AuthContext.Provider value={data}>
            {children}
        </AuthContext.Provider>
    )
}
