import {useState} from "react";
import {useI18n} from "./i18n/Language";
import {ToolbarSelect} from "./components/ToolbarSelect";

const themes = {
  ink: "Eclipse",
  cobalt: "Orbit",
  iris: "Nebula",
  sage: "Aurora",
} as const;
type Theme = keyof typeof themes;

function savedTheme(): Theme {
  try {
    const value = localStorage.getItem("mes.theme");
    if (value && Object.hasOwn(themes, value)) return value as Theme;
  } catch { /* The default remains available when storage is blocked. */ }
  return "ink";
}

type Appearance = "light" | "dark";

function savedAppearance(): Appearance {
  try { return localStorage.getItem("mes.appearance") === "dark" ? "dark" : "light"; }
  catch { return "light"; }
}

function applyAppearance(appearance: Appearance) {
  document.documentElement.dataset.appearance = appearance;
  document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.setAttribute("content", appearance);
}

document.documentElement.dataset.theme = savedTheme();
applyAppearance(savedAppearance());

export function ThemePicker() {
  const {t}=useI18n();
  const [theme, setTheme] = useState(savedTheme);
  const [appearance, setAppearance] = useState(savedAppearance);
  function change(next: Theme) {
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("mes.theme", next); }
    catch { /* Keep the choice for the active session. */ }
  }
  function changeAppearance(next: Appearance) {
    setAppearance(next);
    applyAppearance(next);
    try { localStorage.setItem("mes.appearance", next); }
    catch { /* The choice remains active for this session. */ }
  }
  return <><ToolbarSelect label={t("Tema tampilan")} icon="palette" value={theme} current={themes[theme]} onChange={next=>change(next as Theme)}>
      {Object.entries(themes).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
    </ToolbarSelect><ToolbarSelect label={t("Mode tampilan")} icon={appearance==="dark"?"moon":"sun"}
      value={appearance} current={t(appearance==="dark"?"Gelap":"Terang")} onChange={next=>changeAppearance(next as Appearance)}>
      <option value="light">{t("Terang")}</option><option value="dark">{t("Gelap")}</option>
    </ToolbarSelect></>;
}
