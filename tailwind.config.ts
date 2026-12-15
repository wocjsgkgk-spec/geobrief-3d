import type { Config } from "tailwindcss";
import defaultTheme from "tailwindcss/defaultTheme";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      // 고정폭 글꼴에는 한글·㎡ 글리프가 없어 OS에 따라 '□'로 나왔다: 웹 글꼴 Noto Sans KR로 대체
      fontFamily: {
        mono: [...defaultTheme.fontFamily.mono, "'Noto Sans KR'"],
      },
      aspectRatio: {
        "16/9": "16 / 9",
      },
      colors: {
        military: {
          900: "#141a15",
          800: "#1d261f",
          700: "#2a372d",
          600: "#3d4e41",
          500: "#546b5a",
          100: "#dce5de",
        },
      },
    },
  },
  plugins: [],
};
export default config;
