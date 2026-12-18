import { formatMeetingDate } from "../utils/meetingCode";
import ui from "../styles/ui.module.css";
import styles from "./MeetingList.module.css";

// The list of past meetings used on Home (newest 6) and History (all).
// status: "loading" | "ready" | "error"
export default function MeetingList({ meetings, status, limit, onRejoin }) {
    if (status === "loading") {
        return (
            <div className={styles.list} aria-busy="true">
                <span className={ui.srOnly} role="status">Loading your meetings</span>
                {[0, 1, 2].map((i) => (
                    <div key={i} className={styles.row} aria-hidden="true">
                        <div className={styles.skeletonText}>
                            <span className={`${styles.skeleton} ${styles.skeletonCode}`} />
                            <span className={`${styles.skeleton} ${styles.skeletonDate}`} />
                        </div>
                        <span className={`${styles.skeleton} ${styles.skeletonButton}`} />
                    </div>
                ))}
            </div>
        );
    }

    if (status === "error") {
        return (
            <p className={`${ui.error} ${styles.message}`} role="alert">
                Couldn&apos;t load your meeting history. Refresh the page to try again.
            </p>
        );
    }

    if (meetings.length === 0) {
        return <p className={`${ui.hint} ${styles.empty}`}>No meetings yet.</p>;
    }

    const shown = limit ? meetings.slice(0, limit) : meetings;

    return (
        <ul className={styles.list}>
            {shown.map((m, i) => (
                <li key={m._id ?? `${m.meetingCode}-${i}`} className={styles.row}>
                    <div className={styles.info}>
                        <span className={styles.code}>{m.meetingCode}</span>
                        <span className={styles.date}>{formatMeetingDate(m.date)}</span>
                    </div>
                    <button
                        type="button"
                        className={`${ui.btn} ${ui.small} ${ui.outline}`}
                        aria-label={`Rejoin ${m.meetingCode}`}
                        onClick={() => onRejoin(m.meetingCode)}
                    >
                        Rejoin
                    </button>
                </li>
            ))}
        </ul>
    );
}
