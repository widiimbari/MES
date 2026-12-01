import ruleTypes from "../../../../services/runtime/reference/pims-rule-types.json" with { type: "json" };

// PIMS BASE_CODEMX, catalog 3700. Single source: services/runtime/reference/pims-rule-types.json.
// Catalog membership does not imply driver support.
export const protocolCatalog = ruleTypes.items.map(({ code, name, english_name }) => ({
  code,
  english: english_name,
  local: name,
}));

export function protocolLabel(
  entry: (typeof protocolCatalog)[number],
  language: string,
): string {
  return language === "zh-CN"
    ? (entry.local || entry.english)
    : (entry.english || entry.local);
}

export function protocolCode(value: string): string | undefined {
  const key = value.trim();
  if (!key) return undefined;
  const matches = protocolCatalog.filter(p => p.code === key || p.english === key || p.local === key);
  return matches.length === 1 ? matches[0].code : undefined;
}
