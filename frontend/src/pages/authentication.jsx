import { useContext, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { AlertCircle, ArrowLeft, CheckCircle2 } from "lucide-react";
import { AuthContext } from "../contexts/AuthContext.jsx";
import SiteHeader from "../components/SiteHeader";
import ui from "../styles/ui.module.css";
import styles from "../styles/auth.module.css";

// formState: 0 = sign in, 1 = create account (same values as before)
const TABS = [
    { state: 0, id: "auth-tab-signin", label: "Sign in" },
    { state: 1, id: "auth-tab-register", label: "Create account" },
];

export default function AuthenticationPage() {
    const location = useLocation();
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [name, setName] = useState("");
    const [error, setError] = useState("");
    const [messages, setMessages] = useState(""); // success text after creating an account
    const [submitting, setSubmitting] = useState(false);

    // the Register button on the landing page opens the "Create account" tab
    const [formState, setFormState] = useState(location.state?.mode === "register" ? 1 : 0);
    const { handleRegister, handleLogin } = useContext(AuthContext);
    const tabRefs = useRef([]);

    const handleAuth = async () => {
        try {
            // Clear previous errors
            setError("");
            setSubmitting(true);

            if (formState === 0) { // login
                await handleLogin(username, password);
            }

            if (formState === 1) { // register
                if (password.length < 8) { // same rule as the server
                    setError("Password must be at least 8 characters long");
                    return;
                }
                const result = await handleRegister(name, username, password);
                setMessages(result);
                setError(""); // Clear error on success
                setFormState(0);
                setPassword("");
                setUsername("");
            }
        }
        catch (err) {
            const message = err.response?.data?.message || err.message || "An error occurred";
            setError(message);
            setMessages(""); // hide the success box if an error occurs
        }
        finally {
            setSubmitting(false);
        }
    };

    const onSubmit = (e) => {
        e.preventDefault();
        if (!submitting) handleAuth();
    };

    const switchTo = (state) => {
        setFormState(state);
        setError("");
        setMessages("");
    };

    // arrow keys move between the two tabs (standard tabs keyboard pattern)
    const onTabKeyDown = (e, index) => {
        let next = null;
        if (e.key === "ArrowRight") next = (index + 1) % TABS.length;
        if (e.key === "ArrowLeft") next = (index - 1 + TABS.length) % TABS.length;
        if (e.key === "Home") next = 0;
        if (e.key === "End") next = TABS.length - 1;
        if (next === null) return;
        e.preventDefault();
        switchTo(TABS[next].state);
        tabRefs.current[next]?.focus();
    };

    const isRegister = formState === 1;
    const activeTab = TABS.find((t) => t.state === formState);

    return (
        <div className={styles.page}>
            <SiteHeader>
                <Link className={ui.link} to="/">
                    <ArrowLeft size={18} strokeWidth={1.8} aria-hidden="true" />
                    Back to home
                </Link>
            </SiteHeader>

            <main className={styles.main}>
                <h1 className={styles.title}>{isRegister ? "Create account" : "Sign in"}</h1>
                <p className={styles.subtitle}>
                    Sign in to start or join meetings. Your meeting history is saved.
                </p>

                <div className={styles.tabs} role="tablist" aria-label="Sign in or create an account">
                    {TABS.map((tab, index) => {
                        const selected = tab.state === formState;
                        return (
                            <button
                                key={tab.id}
                                ref={(el) => { tabRefs.current[index] = el; }}
                                id={tab.id}
                                type="button"
                                role="tab"
                                aria-selected={selected}
                                aria-controls="auth-form"
                                tabIndex={selected ? 0 : -1}
                                className={`${styles.tab} ${selected ? styles.tabActive : ""}`}
                                onClick={() => switchTo(tab.state)}
                                onKeyDown={(e) => onTabKeyDown(e, index)}
                            >
                                {tab.label}
                            </button>
                        );
                    })}
                </div>

                <form
                    id="auth-form"
                    role="tabpanel"
                    aria-labelledby={activeTab.id}
                    className={styles.form}
                    onSubmit={onSubmit}
                    noValidate
                >
                    {isRegister && (
                        <div>
                            <label className={ui.label} htmlFor="fullName">Full name</label>
                            <input
                                id="fullName"
                                name="fullName"
                                type="text"
                                className={ui.input}
                                autoComplete="name"
                                required
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                            />
                        </div>
                    )}

                    <div>
                        <label className={ui.label} htmlFor="username">Username</label>
                        <input
                            id="username"
                            name="username"
                            type="text"
                            className={ui.input}
                            autoComplete="username"
                            autoCapitalize="none"
                            spellCheck={false}
                            required
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                        />
                    </div>

                    <div>
                        <div className={styles.labelRow}>
                            <label className={ui.label} htmlFor="password">Password</label>
                            {isRegister && (
                                <span id="password-hint" className={ui.hint}>At least 8 characters</span>
                            )}
                        </div>
                        <input
                            id="password"
                            name="password"
                            type="password"
                            className={ui.input}
                            autoComplete={isRegister ? "new-password" : "current-password"}
                            aria-describedby={isRegister ? "password-hint" : undefined}
                            required
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                        />
                    </div>

                    {error && (
                        <div className={ui.error} role="alert">
                            <AlertCircle size={18} strokeWidth={1.8} aria-hidden="true" className={styles.boxIcon} />
                            <span>{error}</span>
                        </div>
                    )}

                    {messages && !error && (
                        <div className={ui.success} role="status">
                            <CheckCircle2 size={18} strokeWidth={1.8} aria-hidden="true" className={styles.boxIcon} />
                            <span>{messages}. You can sign in now.</span>
                        </div>
                    )}

                    <button
                        type="submit"
                        className={`${ui.btn} ${ui.dark} ${ui.full}`}
                        disabled={submitting}
                    >
                        {isRegister ? "Create account" : "Sign in"}
                    </button>
                </form>
            </main>
        </div>
    );
}
