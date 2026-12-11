import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#f5f7f8",
        surface: "#ffffff",
        ink: "#14232b",
        muted: "#5b6b74",
        line: "#dde4e8",
        brand: {
          DEFAULT: "#0f5f6b",
          hover: "#0b4b54",
          ink: "#ffffff",
          soft: "#e3f1f3",
          focus: "#5aa9b5",
        },
        risk: {
          high: "#b4420f",
          "high-soft": "#fbe9df",
          mid: "#9a6b00",
          "mid-soft": "#fbf0d3",
          low: "#1f7a56",
          "low-soft": "#dff2e8",
        },
        shap: {
          pos: "#c2501d",
          neg: "#1f7a8c",
        },
      },
      fontFamily: {
        sans: [
          '"Segoe UI"',
          "system-ui",
          "-apple-system",
          "Roboto",
          '"Helvetica Neue"',
          "Arial",
          "sans-serif",
        ],
      },
      borderRadius: {
        card: "12px",
      },
    },
  },
  plugins: [],
};

export default config;
