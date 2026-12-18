import { useContext, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AuthContext } from "../contexts/AuthContext";

// Loads the signed-in user's meeting history, newest first.
// status: "loading" | "ready" | "error"
export function useMeetingHistory() {
    const { getHistoryOfuser } = useContext(AuthContext);
    const [meetings, setMeetings] = useState([]);
    const [status, setStatus] = useState("loading");

    useEffect(() => {
        let cancelled = false;
        const fetchHistory = async () => {
            try {
                const history = await getHistoryOfuser();
                if (cancelled) return;
                const list = Array.isArray(history) ? [...history] : [];
                list.sort((a, b) => new Date(b.date) - new Date(a.date));
                setMeetings(list);
                setStatus("ready");
            } catch (err) {
                // a 401 already sent the user to the login page (AuthContext)
                if (!cancelled && err.response?.status !== 401) setStatus("error");
            }
        };
        fetchHistory();
        return () => { cancelled = true; };
        // load once when the page opens
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return { meetings, status };
}

// Saves the code to the history, then opens the meeting.
export function useJoinMeeting() {
    const navigate = useNavigate();
    const { addToUserHistory } = useContext(AuthContext);

    return async (code) => {
        if (!code) return;
        try {
            await addToUserHistory(code);
        } catch (e) {
            // history is a nice-to-have: still join the meeting (a 401 is handled by AuthContext)
            console.log("Could not save meeting to history:", e);
        }
        navigate(`/${code}`);
    };
}
