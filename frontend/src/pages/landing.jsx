import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { History, MessageSquare, MonitorUp, Plus, Users } from "lucide-react";
import SiteHeader from "../components/SiteHeader";
import ui from "../styles/ui.module.css";
import styles from "../styles/landing.module.css";

const GITHUB_URL = "https://github.com/Aditya09Goyal/Video-Call-WebRTC";

// Meeting codes like "kbx-4rt-9qe". They must be hard to guess, so they come from
// crypto.getRandomValues (cryptographically secure), never Math.random.
const CODE_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
const randomPart = (n) =>
    Array.from(crypto.getRandomValues(new Uint32Array(n)), (x) => CODE_CHARS[x % CODE_CHARS.length]).join("");
const randomCode = () => `${randomPart(3)}-${randomPart(3)}-${randomPart(3)}`;

// a typed code becomes a room name: trimmed, spaces turned into dashes
const cleanCode = (value) => value.trim().replace(/\s+/g, "-");

const FEATURES = [
    { icon: Users, title: "Group calls", text: "Small group calls where everyone connects to everyone else directly." },
    { icon: MonitorUp, title: "Screen sharing", text: "Share a window or your whole screen. Your camera comes back when you stop." },
    { icon: MessageSquare, title: "Chat in the call", text: "Drop a link or a note. People who join late still see the messages." },
    { icon: History, title: "Meeting history", text: "Signed in? Your past meeting codes are saved so you can rejoin in one click." },
];

const STEPS = [
    { n: "01", title: "Pick a code", text: "Type any code to join a room, or start a new one." },
    { n: "02", title: "Check your camera", text: "See yourself first, set your name, then join." },
    { n: "03", title: "Send the code", text: "Anyone with the code can join from their browser." },
];

const PREVIEW_PEOPLE = [
    { initials: "AR", name: "Aman" },
    { initials: "NS", name: "Neha" },
    { initials: "RK", name: "Rahul" },
    { initials: "You", name: "You" },
];

export default function LandingPage() {
    const navigate = useNavigate();
    const [code, setCode] = useState("");
    const cleaned = cleanCode(code);

    const join = (e) => {
        e.preventDefault();
        if (cleaned) navigate(`/${cleaned}`);
    };

    return (
        <div className={styles.page}>
            <SiteHeader>
                <a className={ui.link} href="#how">How it works</a>
                <a className={ui.link} href={GITHUB_URL} target="_blank" rel="noreferrer">GitHub</a>
                <Link className={ui.link} to="/auth">Sign in</Link>
                <Link className={`${ui.btn} ${ui.small} ${ui.dark}`} to="/auth" state={{ mode: "register" }}>Register</Link>
            </SiteHeader>

            <main>
                <section className={`${styles.section} ${styles.hero}`} aria-labelledby="hero-title">
                    <div className={styles.heroText}>
                        <p className={styles.eyebrow}>Free · runs in your browser</p>
                        <h1 id="hero-title" className={styles.title}>
                            <span>Talk face to face.</span>
                            <span>No app to install.</span>
                        </h1>
                        <p className={styles.lead}>
                            Start a meeting, send the code to a few people, and you&apos;re talking.
                            Video and audio go straight between your browsers.
                        </p>

                        <form className={styles.joinForm} onSubmit={join}>
                            <label className={ui.label} htmlFor="landing-code">Meeting code</label>
                            <div className={styles.joinRow}>
                                <input
                                    id="landing-code"
                                    className={`${ui.input} ${ui.mono}`}
                                    placeholder="e.g. team-sync"
                                    autoComplete="off"
                                    autoCapitalize="none"
                                    spellCheck="false"
                                    value={code}
                                    onChange={(e) => setCode(e.target.value)}
                                />
                                <button type="submit" className={`${ui.btn} ${ui.green}`} disabled={!cleaned}>
                                    Join
                                </button>
                            </div>
                        </form>

                        <div className={styles.orRow}>
                            <span className={styles.or}>or</span>
                            <button
                                type="button"
                                className={`${ui.btn} ${ui.outline}`}
                                onClick={() => navigate(`/${randomCode()}`)}
                            >
                                <Plus size={18} strokeWidth={1.8} aria-hidden="true" />
                                Start a new meeting
                            </button>
                        </div>
                    </div>

                    {/* drawn with plain elements: a small picture of a call in progress */}
                    <div className={styles.preview} role="img" aria-label="A call in progress with four people: Aman, Neha, Rahul and you">
                        <div className={styles.previewTop} aria-hidden="true">
                            <span>team-sync</span>
                            <span>4 people · 12:48</span>
                        </div>
                        <div className={styles.previewGrid} aria-hidden="true">
                            {PREVIEW_PEOPLE.map((p) => (
                                <div key={p.name} className={styles.previewTile}>
                                    <span className={styles.previewFace}>{p.initials}</span>
                                    <span className={styles.previewName}>{p.name}</span>
                                </div>
                            ))}
                        </div>
                        <div className={styles.previewBar} aria-hidden="true">
                            <span className={styles.previewDot} />
                            <span className={styles.previewDot} />
                            <span className={styles.previewDot} />
                            <span className={styles.previewLeave} />
                        </div>
                    </div>
                </section>

                <section className={`${styles.section} ${styles.bordered}`} aria-labelledby="features-title">
                    <h2 id="features-title" className={styles.h2}>What you get</h2>
                    <ul className={styles.features}>
                        {FEATURES.map((f) => {
                            const Icon = f.icon;
                            return (
                                <li key={f.title} className={styles.feature}>
                                    <Icon className={styles.featureIcon} size={24} strokeWidth={1.8} aria-hidden="true" />
                                    <h3 className={styles.h3}>{f.title}</h3>
                                    <p className={styles.body}>{f.text}</p>
                                </li>
                            );
                        })}
                    </ul>
                </section>

                <section id="how" className={`${styles.section} ${styles.bordered}`} aria-labelledby="how-title">
                    <h2 id="how-title" className={styles.h2}>How it works</h2>
                    <ol className={styles.steps}>
                        {STEPS.map((s) => (
                            <li key={s.n} className={styles.step}>
                                <span className={styles.stepNumber}>{s.n}</span>
                                <h3 className={styles.h3}>{s.title}</h3>
                                <p className={styles.body}>{s.text}</p>
                            </li>
                        ))}
                    </ol>
                </section>
            </main>

            <footer className={`${styles.section} ${styles.bordered} ${styles.footer}`}>
                <p className={styles.body}>Built with React, Node.js, Socket.IO and WebRTC.</p>
                <a className={ui.link} href={GITHUB_URL} target="_blank" rel="noreferrer">Source on GitHub</a>
            </footer>
        </div>
    );
}
