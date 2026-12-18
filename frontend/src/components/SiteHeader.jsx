import { Link } from "react-router-dom";
import { Video } from "lucide-react";
import ThemeSwitcher from "./ThemeSwitcher";
import styles from "./SiteHeader.module.css";

// Shared header for the light pages:  [cam icon] Video Call ........ [Theme] [page links...]
// Pages pass their own links/buttons as children.
export default function SiteHeader({ children }) {
    return (
        <header className={styles.header}>
            <div className={styles.inner}>
                <Link to="/" className={styles.brand}>
                    <Video size={22} strokeWidth={1.8} aria-hidden="true" />
                    <span>Video Call</span>
                </Link>
                <div className={styles.right}>
                    <ThemeSwitcher />
                    {children}
                </div>
            </div>
        </header>
    );
}
