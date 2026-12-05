import { describe, expect, it } from "vitest";

import { FORM_NAMES, formName } from "./formNames";

describe("form names", () => {
  it("5 forms for each of the 5 classes", () => {
    expect(Object.keys(FORM_NAMES).sort()).toEqual([
      "creator",
      "explorer",
      "strategist",
      "wanderer",
      "warrior",
    ]);
    for (const names of Object.values(FORM_NAMES)) expect(names).toHaveLength(5);
  });

  it("the names of the task", () => {
    expect(formName("explorer", 1)).toBe("Лисёнок");
    expect(formName("explorer", 3)).toBe("Взрослая лиса");
    expect(formName("warrior", 3)).toBe("Вожак стаи");
    expect(formName("creator", 5)).toBe("Велес");
    expect(formName("strategist", 5)).toBe("Сфинкс");
    expect(formName("wanderer", 4)).toBe("Лесной страж");
  });

  it("clamps the tier, no class", () => {
    expect(formName("warrior", 0)).toBe("Волчонок");
    expect(formName("warrior", 9)).toBe("Ульфхеднар");
    expect(formName(null, 2)).toBe("Форма 2");
  });
});
