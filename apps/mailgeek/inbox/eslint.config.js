import node from "@geeksuite/eslint-config/node";

// public/ is the built PWA (gitignored, written by apps/mailgeek/web).
export default [{ ignores: ["public/"] }, ...(Array.isArray(node) ? node : [node])];
