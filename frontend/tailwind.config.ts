import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "rgb(var(--color-canvas) / <alpha-value>)",
        surface: "rgb(var(--color-surface) / <alpha-value>)",
        ink: "rgb(var(--color-ink) / <alpha-value>)",
        muted: "rgb(var(--color-muted) / <alpha-value>)",
        line: "rgb(var(--color-line) / <alpha-value>)",
        brand: {
          50: "rgb(var(--color-brand-50) / <alpha-value>)",
          100: "rgb(var(--color-brand-100) / <alpha-value>)",
          200: "#c2d7f0",
          300: "#94b8e4",
          400: "#5f91d1",
          500: "#356bb5",
          600: "#224e8d",
          700: "#193c6e",
          800: "#122c52",
          900: "#0b1c36",
          DEFAULT: "#193c6e",
          hover: "#122c52",
          ink: "#ffffff",
          soft: "rgb(var(--color-brand-soft) / <alpha-value>)",
          focus: "#5f91d1",
          accent: "#356bb5",
        },
        sidebar: {
          DEFAULT: "#0b172c",
          surface: "#122340",
          hover: "#172c4f",
          active: "#1e3a66",
          border: "#1d3257",
          ink: "#f1f5f9",
          muted: "#9fb2cc",
          accent: "#60a5fa",
        },
        risk: {
          high: "rgb(var(--color-risk-high) / <alpha-value>)",
          "high-soft": "rgb(var(--color-risk-high-soft) / <alpha-value>)",
          mid: "rgb(var(--color-risk-mid) / <alpha-value>)",
          "mid-soft": "rgb(var(--color-risk-mid-soft) / <alpha-value>)",
          low: "rgb(var(--color-risk-low) / <alpha-value>)",
          "low-soft": "rgb(var(--color-risk-low-soft) / <alpha-value>)",
        },
        shap: {
          pos: "rgb(var(--color-shap-pos) / <alpha-value>)",
          neg: "rgb(var(--color-shap-neg) / <alpha-value>)",
        },
      },
      fontFamily: {
        sans: [
          '"Inter Variable"',
          '"Inter"',
          "system-ui",
          "-apple-system",
          '"Segoe UI"',
          "Roboto",
          '"Helvetica Neue"',
          "Arial",
          "sans-serif",
        ],
        serif: [
          '"Source Serif 4 Variable"',
          '"Source Serif 4"',
          "Georgia",
          '"Times New Roman"',
          "serif",
        ],
      },
      fontSize: {
        "page-title": [
          "1.75rem",
          { lineHeight: "1.25", letterSpacing: "-0.01em", fontWeight: "600" },
        ],
        "section-title": ["1.0625rem", { lineHeight: "1.4", fontWeight: "600" }],
        subtitle: ["0.9375rem", { lineHeight: "1.55", fontWeight: "400" }],
        body: ["0.9375rem", { lineHeight: "1.6", fontWeight: "400" }],
        label: ["0.8125rem", { lineHeight: "1.4", fontWeight: "500" }],
        helper: ["0.8125rem", { lineHeight: "1.45", fontWeight: "400" }],
      },
      borderRadius: {
        card: "14px",
        control: "9px",
        badge: "9999px",
      },
      boxShadow: {
        card: "0 1px 2px 0 rgb(15 23 42 / 0.04), 0 1px 3px 0 rgb(15 23 42 / 0.05)",
        "card-hover":
          "0 10px 26px -8px rgb(15 23 42 / 0.10), 0 4px 10px -4px rgb(15 23 42 / 0.05)",
        topbar: "0 1px 3px 0 rgb(15 23 42 / 0.04)",
        tooltip:
          "0 12px 28px -6px rgb(15 23 42 / 0.14), 0 4px 12px -4px rgb(15 23 42 / 0.06)",
        button: "0 1px 2px 0 rgb(15 23 42 / 0.08)",
      },
    },
  },
  plugins: [],
};

export default config;
