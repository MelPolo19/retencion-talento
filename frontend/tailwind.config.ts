import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#f6f5f3",
        surface: "#ffffff",
        ink: "#101828",
        muted: "#475467",
        line: "#e4e2dc",
        brand: {
          50: "#f0f4fa",
          100: "#e8eef7",
          200: "#c9d8ec",
          300: "#9ab5db",
          400: "#6b93c9",
          500: "#4a6fa5",
          600: "#274f8a",
          700: "#1c3d6e",
          800: "#142e54",
          900: "#0f1f3a",
          DEFAULT: "#1c3d6e",
          hover: "#142e54",
          ink: "#ffffff",
          soft: "#e8eef7",
          focus: "#6b93c9",
          accent: "#4a6fa5",
        },
        sidebar: {
          DEFAULT: "#0f1f3a",
          surface: "#152847",
          hover: "#172d50",
          active: "#1a335a",
          border: "#1f365c",
          ink: "#f1f4f9",
          muted: "#a9b8cf",
          accent: "#6b93c9",
        },
        risk: {
          high: "#b42318",
          "high-soft": "#fef3f2",
          mid: "#b54708",
          "mid-soft": "#fef4e6",
          low: "#067647",
          "low-soft": "#ecfdf3",
        },
        shap: {
          pos: "#c2410c",
          neg: "#1d4f91",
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
        card: "8px",
        control: "6px",
        badge: "4px",
      },
      boxShadow: {
        card: "none",
        topbar: "none",
      },
    },
  },
  plugins: [],
};

export default config;
