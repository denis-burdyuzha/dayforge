import { forwardRef, useRef, useState } from "react";

import { ATTRIBUTE_COLORS, ATTRIBUTE_ORDER, getAspect } from "@/entities/character/model/aspect";
import { computeAvatarParams } from "@/entities/character/model/avatarEngine";
import { characterClasses } from "@/entities/character/model/classes";
import type { Relic, RelicTier } from "@/entities/character/model/relics";
import type { SkillView } from "@/entities/character/model/skillPresentation";
import type { CharacterClassId } from "@/entities/character/model/types";
import { ModularAvatar } from "@/entities/character/ui/ModularAvatar";
import { OG_HEIGHT, OG_WIDTH, OgCharacterCard, OgInviteCard } from "@/features/og/ui/OgCards";
import { renderNodeImage } from "@/shared/lib/shareImage";

/**
 * Dev only: /dev/og?class=warrior&level=35&name=…&strength=70&relics=3 — both og cards in the page flow and, after
 * «PNG», the real 1200×630 images from the same pipeline the app uploads (renderNodeImage).
 */
export function OgPreviewPage() {
  const params = new URLSearchParams(window.location.search);
  const classId = (params.get("class") ?? "warrior") as CharacterClassId;
  const level = Number(params.get("level")) || 12;
  const name = params.get("name") ?? "Альфа";
  const relicCount = Math.min(3, Number(params.get("relics") ?? 2));
  const attrs = ATTRIBUTE_ORDER.map((code) => ({ code, value: Number(params.get(code)) || 1 }));

  // the URL is read once per load
  const [avatarParams] = useState(() =>
    computeAvatarParams(
      { id: "og", profileId: "og", name, class: classId, level, totalXp: 0, createdAt: "" },
      attrs,
    ),
  );
  const aspect = getAspect(avatarParams.attributeValues);
  const aspectColor = aspect ? ATTRIBUTE_COLORS[aspect] : null;
  const charClass = characterClasses.find((c) => c.id === classId);
  const relics: Relic[] = [
    { skillName: "Английский", icon: "language", primaryAttribute: "intelligence", tier: 3 },
    { skillName: "Бег", icon: "running", primaryAttribute: "endurance", tier: 2 },
    { skillName: "Гитара", icon: "music", primaryAttribute: "creativity", tier: 1 },
  ]
    .slice(0, relicCount)
    .map((r, i) => ({ ...r, skillId: `og-${i}`, tier: r.tier as RelicTier, hours: null }));
  const titleSkill: SkillView = {
    id: "og:title",
    name: "Английский",
    level: 7,
    rank: "Адепт",
    totalXp: 0,
    lastPracticedAt: null,
    form: 100,
    primaryAttribute: "intelligence",
    attributes: ["intelligence"],
    iconKey: "language",
  };

  const characterRef = useRef<HTMLDivElement>(null);
  const inviteRef = useRef<HTMLDivElement>(null);
  const defaultRef = useRef<HTMLDivElement>(null);
  const [pngs, setPngs] = useState<string[]>([]);
  const [status, setStatus] = useState("");

  async function renderPng() {
    setStatus("…");
    try {
      const size = { width: OG_WIDTH, height: OG_HEIGHT };
      const a = await renderNodeImage(characterRef.current!, size);
      const b = await renderNodeImage(inviteRef.current!, size);
      const c = await renderNodeImage(defaultRef.current!, size);
      setPngs([URL.createObjectURL(a), URL.createObjectURL(b), URL.createObjectURL(c)]);
      setStatus(`ok ${a.size} / ${b.size} / ${c.size} bytes`);
    } catch (e) {
      setStatus(`error ${(e as Error).message}`);
    }
  }

  const classLabel = charClass ? `${charClass.avatarIcon} ${charClass.name}` : null;
  const common = { name, avatarParams, aspectColor };
  return (
    <div style={{ padding: 16, background: "#000", minHeight: "100vh", color: "#fff" }}>
      <button type="button" onClick={() => void renderPng()} data-testid="og-render">
        PNG
      </button>{" "}
      <span data-testid="og-status">{status}</span>
      <div style={{ display: "grid", gap: 16, marginTop: 16 }}>
        <OgCharacterCard
          {...common}
          preview
          classLabel={classLabel}
          level={level}
          titleSkill={titleSkill}
          relics={relics}
        />
        <OgInviteCard {...common} preview />
        <OgDefaultCard preview />
        {pngs.map((src, i) => (
          <img
            key={src}
            src={src}
            alt=""
            width={OG_WIDTH}
            height={OG_HEIGHT}
            data-testid={`og-png-${i}`}
          />
        ))}
      </div>
      {/* the off-screen copies the PNGs are drawn from (as in the app) */}
      <OgCharacterCard
        ref={characterRef}
        {...common}
        classLabel={classLabel}
        level={level}
        titleSkill={titleSkill}
        relics={relics}
      />
      <OgInviteCard ref={inviteRef} {...common} />
      <OgDefaultCard ref={defaultRef} />
    </div>
  );
}

const TOTEMS: CharacterClassId[] = ["explorer", "warrior", "creator", "strategist", "wanderer"];

/**
 * public/og-default.png (made once from here, «PNG» → the third image): the text logo and the five totems as
 * silhouettes — the preview of links without a character image.
 */
const OgDefaultCard = forwardRef<HTMLDivElement, { preview?: boolean }>(function OgDefaultCard(
  { preview },
  ref,
) {
  const [avatars] = useState(() =>
    TOTEMS.map((cls) =>
      computeAvatarParams(
        { id: cls, profileId: cls, name: cls, class: cls, level: 35, totalXp: 0, createdAt: "" },
        [],
      ),
    ),
  );
  return (
    <div
      ref={ref}
      data-testid="og-default"
      style={{
        position: preview ? "relative" : "fixed",
        left: preview ? 0 : -14000,
        top: 0,
        width: OG_WIDTH,
        height: OG_HEIGHT,
        overflow: "hidden",
        fontFamily: "var(--font-family)",
        color: "#fff",
        background:
          "radial-gradient(ellipse 80% 70% at 50% 100%, rgb(255 170 80 / 22%), transparent 70%), " +
          "linear-gradient(180deg, #0b0d14 0%, #151826 100%)",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "70px 0 40px",
        boxSizing: "border-box",
      }}
    >
      <div style={{ textAlign: "center" }}>
        <div style={{ fontSize: 112, fontWeight: 800, letterSpacing: "0.06em", lineHeight: 1 }}>
          Dayforge
        </div>
        <div
          style={{ marginTop: 20, fontSize: 34, fontWeight: 600, color: "rgb(255 255 255 / 75%)" }}
        >
          Персонаж растёт от реальных дел
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: 28 }}>
        {avatars.map((p, i) => (
          <div
            key={TOTEMS[i]}
            style={{
              filter:
                "brightness(0) invert(1) opacity(0.9) drop-shadow(0 0 18px rgb(255 190 120 / 55%))",
            }}
          >
            <ModularAvatar params={p} size={i === 2 ? 210 : 180} />
          </div>
        ))}
      </div>
    </div>
  );
});
