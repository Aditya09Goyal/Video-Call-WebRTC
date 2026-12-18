import { createContext, useContext } from "react";

// The four themes, in menu order. "id" is the value of data-theme on <html>.
export const THEMES = [
    { id: "light", label: "Light" },
    { id: "dark", label: "Dark" },
    { id: "grey", label: "Grey" },
    { id: "contrast", label: "High contrast" },
];

export const THEME_STORAGE_KEY = "vc-theme";

const isTheme = (value) => THEMES.some((t) => t.id === value);

// Same rules as the inline script in index.html (which runs before React, so the page never flashes):
// a saved choice wins; otherwise high contrast, then dark, from the system settings; otherwise light.
export const getInitialTheme = () => {
    const current = document.documentElement.getAttribute("data-theme");
    if (isTheme(current)) return current;

    try {
        const saved = localStorage.getItem(THEME_STORAGE_KEY);
        if (isTheme(saved)) return saved;
    } catch { /* storage blocked */ }

    const media = window.matchMedia;
    if (media?.("(prefers-contrast: more)").matches) return "contrast";
    if (media?.("(prefers-color-scheme: dark)").matches) return "dark";
    return "light";
};

export const saveTheme = (theme) => {
    try {
        localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch { /* storage blocked: the theme still applies for this visit */ }
};

export { isTheme };

export const ThemeContext = createContext({ theme: "light", setTheme: () => {} });

export const useTheme = () => useContext(ThemeContext);
