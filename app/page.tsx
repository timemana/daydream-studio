import type { Metadata } from "next";
import { DaydreamStudio } from "./DaydreamStudio";

export const metadata: Metadata = {
  title: "白日梦 · AI 长篇小说工作台",
  description: "与点子王讨论，用动态世界百科和上下文编译器保持长篇小说一致。",
};

export default function Home() {
  return <DaydreamStudio />;
}
