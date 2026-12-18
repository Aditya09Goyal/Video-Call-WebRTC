// Meeting codes like "kbx-4rt-9qe". They must be hard to guess, so they come from
// crypto.getRandomValues (cryptographically secure), never Math.random.
const CODE_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

const randomPart = (n) =>
    Array.from(crypto.getRandomValues(new Uint32Array(n)), (x) => CODE_CHARS[x % CODE_CHARS.length]).join("");

export const randomCode = () => `${randomPart(3)}-${randomPart(3)}-${randomPart(3)}`;

// a typed code becomes a room name: trimmed, spaces turned into dashes
export const cleanCode = (value) => value.trim().replace(/\s+/g, "-");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

// "Today, 4:10 pm" / "Yesterday, 9:30 pm" / "15 Dec, 11:00 am" (the year is added if it isn't this year)
export const formatMeetingDate = (value, now = new Date()) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";

    const hours = date.getHours() % 12 || 12;
    const minutes = String(date.getMinutes()).padStart(2, "0");
    const time = `${hours}:${minutes} ${date.getHours() < 12 ? "am" : "pm"}`;

    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);

    if (sameDay(date, now)) return `Today, ${time}`;
    if (sameDay(date, yesterday)) return `Yesterday, ${time}`;

    const year = date.getFullYear() === now.getFullYear() ? "" : ` ${date.getFullYear()}`;
    return `${date.getDate()} ${MONTHS[date.getMonth()]}${year}, ${time}`;
};
