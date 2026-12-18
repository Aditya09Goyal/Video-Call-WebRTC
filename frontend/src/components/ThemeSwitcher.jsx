import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Check, Palette } from "lucide-react";
import { THEMES, useTheme } from "../theme/theme";
import styles from "./ThemeSwitcher.module.css";

// variant: "page" (light pages) | "room" (meeting control bar)
// placement: "down" | "up" — where the menu opens; align: "end" | "start" — which edge it lines up with
export default function ThemeSwitcher({ variant = "page", placement = "down", align = "end" }) {
    const { theme, setTheme } = useTheme();
    const [open, setOpen] = useState(false);
    const wrapRef = useRef(null);
    const buttonRef = useRef(null);
    const menuRef = useRef(null);
    const itemRefs = useRef([]);
    const menuId = useId();

    // Before the menu is drawn: line it up with the preferred edge, but flip to the other edge if it
    // would go off-screen (on narrow screens the header wraps and the button can end up on the left).
    useLayoutEffect(() => {
        const menu = menuRef.current;
        if (!open || !menu) return;
        menu.dataset.align = align;
        const rect = menu.getBoundingClientRect();
        if (rect.left < 8) menu.dataset.align = "start";
        else if (rect.right > window.innerWidth - 8) menu.dataset.align = "end";
    }, [open, align]);

    // on open: focus the active option, and close when the user clicks anywhere else
    useEffect(() => {
        if (!open) return undefined;
        const active = Math.max(0, THEMES.findIndex((t) => t.id === theme));
        itemRefs.current[active]?.focus();

        const onPointerDown = (e) => {
            if (!wrapRef.current?.contains(e.target)) setOpen(false);
        };
        document.addEventListener("pointerdown", onPointerDown);
        return () => document.removeEventListener("pointerdown", onPointerDown);
    }, [open, theme]);

    const closeAndFocusButton = () => {
        setOpen(false);
        buttonRef.current?.focus();
    };

    const choose = (id) => {
        setTheme(id);
        closeAndFocusButton();
    };

    const onTriggerKeyDown = (e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
        }
    };

    const onMenuKeyDown = (e) => {
        const items = itemRefs.current.filter(Boolean);
        const index = items.indexOf(document.activeElement);
        const focusAt = (i) => items[(i + items.length) % items.length]?.focus();

        switch (e.key) {
            case "ArrowDown":
                e.preventDefault();
                focusAt(index + 1);
                break;
            case "ArrowUp":
                e.preventDefault();
                focusAt(index - 1);
                break;
            case "Home":
                e.preventDefault();
                focusAt(0);
                break;
            case "End":
                e.preventDefault();
                focusAt(items.length - 1);
                break;
            case "Escape":
                e.preventDefault();
                closeAndFocusButton();
                break;
            case "Tab":
                setOpen(false); // let focus move on normally
                break;
            default:
                break;
        }
    };

    return (
        <div className={styles.wrap} ref={wrapRef} data-variant={variant}>
            <button
                ref={buttonRef}
                type="button"
                className={styles.trigger}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-controls={open ? menuId : undefined}
                onClick={() => setOpen((o) => !o)}
                onKeyDown={onTriggerKeyDown}
            >
                <Palette size={18} strokeWidth={1.8} aria-hidden="true" />
                <span>Theme</span>
            </button>

            {open ? (
                <div
                    ref={menuRef}
                    id={menuId}
                    role="menu"
                    aria-label="Theme"
                    className={styles.menu}
                    data-placement={placement}
                    onKeyDown={onMenuKeyDown}
                >
                    {THEMES.map((t, i) => {
                        const checked = theme === t.id;
                        return (
                            <button
                                key={t.id}
                                ref={(el) => { itemRefs.current[i] = el; }}
                                type="button"
                                role="menuitemradio"
                                aria-checked={checked}
                                tabIndex={-1}
                                className={styles.item}
                                onClick={() => choose(t.id)}
                            >
                                {/* the dot takes that theme's own --paper colour */}
                                <span className={styles.dot} data-theme={t.id} aria-hidden="true" />
                                <span className={styles.label}>{t.label}</span>
                                {checked ? (
                                    <Check className={styles.check} size={16} strokeWidth={1.8} aria-hidden="true" />
                                ) : (
                                    <span className={styles.check} aria-hidden="true" />
                                )}
                            </button>
                        );
                    })}
                </div>
            ) : null}
        </div>
    );
}
