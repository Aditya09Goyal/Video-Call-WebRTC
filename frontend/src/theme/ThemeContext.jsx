import { useCallback, useEffect, useMemo, useState } from "react";
import { getInitialTheme, isTheme, saveTheme, ThemeContext } from "./theme";

// Provides { theme, setTheme }. The theme lives on <html data-theme="...">, so every CSS variable
// in tokens.css switches at once: the whole app recolours instantly, no reload.
export default function ThemeProvider({ children }) {
    const [theme, setThemeState] = useState(getInitialTheme);

    useEffect(() => {
        document.documentElement.setAttribute("data-theme", theme);
    }, [theme]);

    // only a choice the user makes is saved; until then the system setting decides on every visit
    const setTheme = useCallback((next) => {
        if (!isTheme(next)) return;
        setThemeState(next);
        saveTheme(next);
    }, []);

    const value = useMemo(() => ({ theme, setTheme }), [theme, setTheme]);

    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
