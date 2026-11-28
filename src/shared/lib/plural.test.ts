import { describe, expect, it } from "vitest";

import { countRu, DAYS, HOURS, pluralRu, SKILLS } from "./plural";

describe("pluralRu", () => {
  it("день / дня / дней", () => {
    const cases: Array<[number, string]> = [
      [0, "дней"],
      [1, "день"],
      [2, "дня"],
      [4, "дня"],
      [5, "дней"],
      [11, "дней"],
      [12, "дней"],
      [14, "дней"],
      [21, "день"],
      [22, "дня"],
      [25, "дней"],
      [101, "день"],
      [111, "дней"],
      [112, "дней"],
      [122, "дня"],
    ];
    for (const [n, form] of cases) expect(pluralRu(n, DAYS)).toBe(form);
  });

  it("hours and skills", () => {
    expect(countRu(1, HOURS)).toBe("1 час");
    expect(countRu(3, HOURS)).toBe("3 часа");
    expect(countRu(48, HOURS)).toBe("48 часов");
    expect(countRu(1, SKILLS)).toBe("1 навык");
    expect(countRu(13, SKILLS)).toBe("13 навыков");
    expect(countRu(23, SKILLS)).toBe("23 навыка");
  });
});
