import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Check, Copy, LogOut } from "lucide-react";
import SiteHeader from "../components/SiteHeader";
import MeetingList from "../components/MeetingList";
import { useJoinMeeting, useMeetingHistory } from "../hooks/useMeetings";
import { clearToken, getToken, readTokenPayload } from "../utils/auth";
import { cleanCode, randomCode } from "../utils/meetingCode";
import { initialsOf } from "../utils/initials";
import ui from "../styles/ui.module.css";
import styles from "../styles/home.module.css";

const RECENT_LIMIT = 6;

export default function HomeComponent() {
    const navigate = useNavigate();
    const joinMeeting = useJoinMeeting();
    const { meetings, status } = useMeetingHistory();

    const [meetingCode, setMeetingCode] = useState("");
    const [newCode] = useState(randomCode);
    const [copied, setCopied] = useState(false);
    const copyTimer = useRef(null);

    const payload = readTokenPayload(getToken() ?? "");
    const displayName = payload?.name?.trim() || payload?.username || "";
    const initials = displayName ? initialsOf(displayName) : "You";

    useEffect(() => () => clearTimeout(copyTimer.current), []);

    const handleJoinVideoCall = (e) => {
        e.preventDefault();
        joinMeeting(cleanCode(meetingCode));
    };

    const copyCode = async () => {
        try {
            await navigator.clipboard.writeText(newCode);
            setCopied(true);
            clearTimeout(copyTimer.current);
            copyTimer.current = setTimeout(() => setCopied(false), 2000);
        } catch {
            // clipboard blocked (e.g. not https): the code is still on screen to copy by hand
        }
    };

    const signOut = () => {
        clearToken();
        navigate("/auth");
    };

    return (
        <div className={styles.page}>
            <SiteHeader>
                <span className={styles.user}>
                    <span className={styles.avatar} aria-hidden="true">{initials}</span>
                    <span className={styles.userName}>{displayName || "You"}</span>
                </span>
                <button type="button" className={ui.link} onClick={signOut}>
                    <LogOut size={18} strokeWidth={1.8} aria-hidden="true" />
                    Sign out
                </button>
            </SiteHeader>

            <main className={styles.main}>
                <div className={styles.left}>
                    <h1 className={styles.title}>Start or join a meeting</h1>

                    <section className={styles.card} aria-labelledby="new-meeting-title">
                        <h2 id="new-meeting-title" className={styles.cardTitle}>New meeting</h2>
                        <p className={styles.cardText}>
                            We&apos;ll make a code for you. Copy it and send it to the people you want in the call.
                        </p>
                        <div className={styles.codeRow}>
                            <span className={styles.codeBox}>{newCode}</span>
                            <div className={styles.codeActions}>
                                <button type="button" className={`${ui.btn} ${ui.outline}`} onClick={copyCode}>
                                    {copied
                                        ? <Check size={18} strokeWidth={1.8} aria-hidden="true" />
                                        : <Copy size={18} strokeWidth={1.8} aria-hidden="true" />}
                                    {copied ? "Copied" : "Copy"}
                                </button>
                                <button type="button" className={`${ui.btn} ${ui.green}`} onClick={() => joinMeeting(newCode)}>
                                    Start
                                </button>
                            </div>
                        </div>
                        <span className={ui.srOnly} role="status">{copied ? "Code copied" : ""}</span>
                    </section>

                    <section className={styles.card} aria-labelledby="join-title">
                        <h2 id="join-title" className={styles.cardTitle}>Join with a code</h2>
                        <form className={styles.joinRow} onSubmit={handleJoinVideoCall}>
                            <label className={ui.srOnly} htmlFor="home-code">Meeting code</label>
                            <input
                                id="home-code"
                                className={`${ui.input} ${ui.mono}`}
                                placeholder="Enter a code"
                                autoComplete="off"
                                autoCapitalize="none"
                                spellCheck={false}
                                value={meetingCode}
                                onChange={(e) => setMeetingCode(e.target.value)}
                            />
                            <button type="submit" className={`${ui.btn} ${ui.dark}`} disabled={!cleanCode(meetingCode)}>
                                Join
                            </button>
                        </form>
                    </section>
                </div>

                <section className={styles.right} aria-labelledby="recent-title">
                    <div className={styles.recentHead}>
                        <h2 id="recent-title" className={styles.recentTitle}>Recent meetings</h2>
                        <Link className={ui.link} to="/history">See all</Link>
                    </div>
                    <MeetingList meetings={meetings} status={status} limit={RECENT_LIMIT} onRejoin={joinMeeting} />
                </section>
            </main>
        </div>
    );
}
