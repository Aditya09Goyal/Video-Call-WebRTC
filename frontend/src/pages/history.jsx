import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import SiteHeader from "../components/SiteHeader";
import MeetingList from "../components/MeetingList";
import { useJoinMeeting, useMeetingHistory } from "../hooks/useMeetings";
import ui from "../styles/ui.module.css";
import styles from "../styles/history.module.css";

export default function History() {
    const joinMeeting = useJoinMeeting();
    const { meetings, status } = useMeetingHistory();

    return (
        <div className={styles.page}>
            <SiteHeader>
                <Link className={ui.link} to="/home">
                    <ArrowLeft size={18} strokeWidth={1.8} aria-hidden="true" />
                    Back to home
                </Link>
            </SiteHeader>

            <main className={styles.main}>
                <h1 className={styles.title}>Meeting history</h1>
                <p className={styles.subtitle}>
                    {status === "ready" && meetings.length > 0
                        ? `${meetings.length} ${meetings.length === 1 ? "meeting" : "meetings"}, newest first.`
                        : "Meetings you start or join from Home are saved here."}
                </p>
                <MeetingList meetings={meetings} status={status} onRejoin={joinMeeting} />
            </main>
        </div>
    );
}
