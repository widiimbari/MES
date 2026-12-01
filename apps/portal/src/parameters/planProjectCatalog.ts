import planProjects from "../../../../services/runtime/reference/pims-plan-projects.json" with { type: "json" };

// PIMS BASE_CODEMX, catalog 3800 (FunPlanItemInfoList.js ITEMNAME: valueField=CODENAME).
// Single source: services/runtime/reference/pims-plan-projects.json.
export const planProjectCatalog = planProjects.items.map(({ code, name, english_name }) => ({
  code,
  local: name,
  english: english_name,
}));

export type PlanProjectOption = {
  value: string;
  codes: string[];
};

export type PlanProjectEntry = {
  code: string;
  local: string;
  english: string;
  label: string;
  optionLabel: string;
};

export function planProjectEntries(language: string): PlanProjectEntry[] {
  return planProjectCatalog.map(item => {
    const label = language === "zh-CN"
      ? (item.local || item.english || item.code)
      : (item.english || item.local || item.code);
    const secondary = language === "zh-CN" ? item.english : item.local;
    const suffix = secondary && secondary !== label ? ` (${secondary})` : "";
    return {
      ...item,
      label,
      optionLabel: `${item.code} · ${label}${suffix}`,
    };
  });
}

export function findPlanProjectByCode(code: string): (typeof planProjectCatalog)[number] | undefined {
  return planProjectCatalog.find(item => item.code === code);
}

export function planProjectOptions(language: string): PlanProjectOption[] {
  const grouped = new Map<string, string[]>();
  for (const item of planProjectCatalog) {
    const value = language === "zh-CN" ? (item.local || item.english) : (item.english || item.local);
    if (!value) continue;
    const codes = grouped.get(value);
    if (codes) codes.push(item.code);
    else grouped.set(value, [item.code]);
  }
  return Array.from(grouped, ([value, codes]) => ({ value, codes }));
}

export function matchPlanProject(raw: string): {
  kind: "empty" | "unique" | "ambiguous" | "custom";
  codes: string[];
} {
  if (!raw.trim()) return { kind: "empty", codes: [] };
  const matches = planProjectCatalog
    .filter(item => item.english === raw || item.local === raw || item.code === raw)
    .map(item => item.code);
  if (matches.length === 1) return { kind: "unique", codes: matches };
  if (matches.length > 1) return { kind: "ambiguous", codes: matches };
  return { kind: "custom", codes: [] };
}
