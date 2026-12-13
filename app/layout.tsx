import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "白日梦",
  description: "以作者为导演的 AI 长篇小说工作台",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
