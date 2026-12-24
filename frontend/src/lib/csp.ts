/**
 * What the page may connect to, fetch() included, in its Content Security Policy
 * (vite.config.ts): the app itself. A data: or blob: URL is not: it loads in an <img>,
 * but fetching one fails.
 */
export const CONNECT_SRC = "'self'"
