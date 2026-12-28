import { LayoutDashboard, FilePlus2, Files, AudioLines, BarChart3, BookOpen, ListChecks, Settings2 } from "lucide-react";
import type { Page } from "../types";

export function pageFromLocation(hash: string, role?: string): Page | null {
  const page = hash.replace(/^#\//, "") as Page;
  if (!navigation.some(item => item.page === page) ||
    ((page === "supervisor" || page === "analytics") && role !== "supervisor" && role !== "admin")) return null;
  return page;
}

export const navigation = [
  { page: "overview" as Page, label: "Overview", icon: LayoutDashboard },
  { page: "analysis" as Page, label: "New analysis", icon: FilePlus2 },
  { page: "claims" as Page, label: "Claims", icon: Files },
  { page: "agent" as Page, label: "Audio intelligence", icon: AudioLines },
  { page: "analytics" as Page, label: "Analytics", icon: BarChart3, supervisor: true },
  { page: "knowledge" as Page, label: "Knowledge base", icon: BookOpen },
  { page: "supervisor" as Page, label: "Review queue", icon: ListChecks, supervisor: true },
  { page: "settings" as Page, label: "Settings", icon: Settings2 },
];
