import { Moon, Sun } from "lucide-react";
import { useTheme } from "../context/ThemeContext";

export default function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const next = theme === "light" ? "dark" : "light";
  return <button type="button" className="theme-toggle" onClick={toggleTheme}
    aria-label={`Switch to ${next} mode`} title={`Switch to ${next} mode`}>
    {theme === "light" ? <Moon size={17}/> : <Sun size={17}/>}
    <span>{theme === "light" ? "Dark" : "Light"}</span>
  </button>;
}
