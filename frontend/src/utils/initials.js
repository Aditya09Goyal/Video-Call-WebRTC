// "Priyanshu Shekhar" -> "PS", "neha" -> "N", "" -> ""
export const initialsOf = (name) =>
    String(name ?? "")
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0].toUpperCase())
        .join("");
