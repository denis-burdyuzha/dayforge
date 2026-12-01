import { describe, expect, it } from "vitest";

import { buildInviteMessage } from "./inviteMessage";

describe("buildInviteMessage", () => {
  it("the exact text with line breaks", () => {
    expect(
      buildInviteMessage({
        name: "Рыжая",
        classId: "explorer",
        level: 7,
        url: "https://dayforge.app/invite/K7MX2QPA",
      }),
    ).toBe(
      "Я прокачиваю своего персонажа в Dayforge 🦊 Рыжая — Исследователь, 7 уровень.\n" +
        "Здесь реальные дела качают персонажа: пишешь план и итоги дня обычным текстом — AI превращает их в опыт, навыки и эволюцию твоего зверя.\n" +
        "Присоединяйся — будем соревноваться 👇\n" +
        "https://dayforge.app/invite/K7MX2QPA",
    );
  });

  it("every class: its animal and Russian name", () => {
    const line = (classId: "warrior" | "creator" | "strategist" | "wanderer") =>
      buildInviteMessage({ name: "Ли", classId, level: 1, url: "u" }).split("\n")[0];
    expect(line("warrior")).toBe(
      "Я прокачиваю своего персонажа в Dayforge 🐺 Ли — Воин, 1 уровень.",
    );
    expect(line("creator")).toBe(
      "Я прокачиваю своего персонажа в Dayforge 🐻 Ли — Создатель, 1 уровень.",
    );
    expect(line("strategist")).toBe(
      "Я прокачиваю своего персонажа в Dayforge 🦁 Ли — Стратег, 1 уровень.",
    );
    expect(line("wanderer")).toBe(
      "Я прокачиваю своего персонажа в Dayforge 🦌 Ли — Странник, 1 уровень.",
    );
  });
});
