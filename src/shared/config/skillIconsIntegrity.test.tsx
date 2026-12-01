import * as Lucide from "lucide-react";
import { Sparkles } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import list from "../../../supabase/functions/_shared/skillIcons.json" with { type: "json" };
import { MAPPED_LUCIDE_NAMES, SKILL_ICON_OPTIONS, skillIconForKey } from "./skillIcons";

const exports = Lucide as unknown as Record<string, unknown>;

describe("skill icons — integrity", () => {
  it("every lucide name of the shared list is a real lucide-react export and is mapped here", () => {
    const missing = list.filter((i) => !exports[i.lucide]).map((i) => `${i.key}:${i.lucide}`);
    expect(missing).toEqual([]);
    const unmapped = list.filter((i) => !MAPPED_LUCIDE_NAMES.includes(i.lucide)).map((i) => i.key);
    expect(unmapped).toEqual([]);
  });

  it("every icon renders an svg without errors", () => {
    for (const option of SKILL_ICON_OPTIONS) {
      const html = renderToStaticMarkup(<option.Icon size={20} />);
      expect(html, option.key).toMatch(/^<svg[\s\S]*<\/svg>$/);
    }
  });

  it("every key has a Russian name", () => {
    const bad = list
      .filter((i) => !/^[А-ЯЁ][а-яёА-ЯЁ ,.\-—()]+$/.test(i.label))
      .map((i) => `${i.key}:${i.label}`);
    expect(bad).toEqual([]);
  });

  it("unknown key and null → misc", () => {
    expect(skillIconForKey("dragon").key).toBe("misc");
    expect(skillIconForKey(null).key).toBe("misc");
    expect(skillIconForKey(undefined).key).toBe("misc");
    expect(skillIconForKey("").key).toBe("misc");
    expect(skillIconForKey("misc").Icon).toBe(Sparkles);
    expect(skillIconForKey("languages").key).toBe("languages");
  });
});
