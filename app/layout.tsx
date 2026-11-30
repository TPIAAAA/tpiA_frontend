import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Plan2Sim｜活動規劃與風險分析",
  description:
    "上傳活動企劃，由 AI 整理活動內容、逐事件分析資源與風險，並確認模擬時程。",
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-Hant">
      <body>{children}</body>
    </html>
  );
}
