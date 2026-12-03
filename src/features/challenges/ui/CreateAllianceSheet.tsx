import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useAppState } from "@/entities/auth/model/useAppState";
import {
  allianceDefaultTitle,
  type AllianceMetric,
  challengeKeys,
  challengeRepository,
  suggestedTarget,
} from "@/entities/challenge";
import { ATTRIBUTE_LABELS_RU, ATTRIBUTE_ORDER } from "@/entities/character/model/aspect";
import { displaySkillName } from "@/entities/character/model/skillPresentation";
import { useCharacterData } from "@/entities/character/model/useCharacterData";
import { AttributeRune } from "@/entities/character/ui/AttributeRuneRing";
import { useFriends } from "@/features/friends/model/useFriends";
import { useNotifications } from "@/shared/lib/notifications/context";
import { Button } from "@/shared/ui/Button/ui/Button";
import { Drawer } from "@/shared/ui/Drawer/ui/Drawer";
import { Input } from "@/shared/ui/Input/ui/Input";

import { challengeErrorMessage } from "../model/challengeErrors";
import { PlayerAvatar } from "./ChallengeParts";
import styles from "./Challenges.module.scss";

const MAX_FRIENDS = 4;

/** «Собрать союз»: what to gather (a skill or an attribute), 1–4 friends, the goal in hours, the name */
export function CreateAllianceSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { session } = useAppState();
  const { characterSkills } = useCharacterData(session?.user?.id);
  const friends = useFriends(open);
  const queryClient = useQueryClient();
  const { notify } = useNotifications();

  const [metric, setMetric] = useState<AllianceMetric>("skill_hours");
  const [skill, setSkill] = useState("");
  const [attribute, setAttribute] = useState<string>("endurance");
  const [picked, setPicked] = useState<string[]>([]);
  const [target, setTarget] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const skills = characterSkills
    .slice()
    .sort((a, b) => b.totalHours - a.totalHours)
    .slice(0, 8)
    .map((s) => displaySkillName(s.name));
  const skillName = skill.trim();
  const autoTitle = allianceDefaultTitle(metric, skillName, attribute);
  const autoTarget = suggestedTarget(picked.length + 1);
  const targetValue = target === null ? autoTarget : Number(target.replace(",", "."));
  const titleValue = (title ?? autoTitle).trim();
  const valid =
    picked.length >= 1 &&
    (metric === "attribute_hours" || skillName.length >= 2) &&
    Number.isFinite(targetValue) &&
    targetValue >= 5 &&
    targetValue <= 300 &&
    titleValue.length >= 2;

  function toggle(id: string) {
    setPicked((p) =>
      p.includes(id) ? p.filter((x) => x !== id) : p.length < MAX_FRIENDS ? [...p, id] : p,
    );
  }

  function close() {
    onClose();
    setMetric("skill_hours");
    setSkill("");
    setPicked([]);
    setTarget(null);
    setTitle(null);
  }

  async function submit() {
    setBusy(true);
    try {
      await challengeRepository.createAlliance({
        title: titleValue,
        metric,
        skill: metric === "skill_hours" ? skillName : null,
        attributeCode: metric === "attribute_hours" ? attribute : null,
        targetHours: targetValue,
        friendIds: picked,
      });
      void queryClient.invalidateQueries({ queryKey: challengeKeys.all });
      notify("Союз собран — ждём, кто присоединится", "success");
      close();
    } catch (err) {
      notify(challengeErrorMessage(err), "error");
    }
    setBusy(false);
  }

  return (
    <Drawer open={open} onClose={close} title="Собрать союз" side="bottom">
      <div className={styles.sheet} data-testid="create-alliance-sheet">
        <div>
          <p className={styles.fieldLabel}>Что копим вместе</p>
          <div className={styles.duration} role="group" aria-label="Метрика">
            <button
              type="button"
              className={metric === "skill_hours" ? styles.optionActive : styles.option}
              onClick={() => setMetric("skill_hours")}
              aria-pressed={metric === "skill_hours"}
              data-testid="alliance-metric-skill"
            >
              <span className={styles.optionTitle}>Часы навыка</span>
            </button>
            <button
              type="button"
              className={metric === "attribute_hours" ? styles.optionActive : styles.option}
              onClick={() => setMetric("attribute_hours")}
              aria-pressed={metric === "attribute_hours"}
              data-testid="alliance-metric-attribute"
            >
              <span className={styles.optionTitle}>Характеристика</span>
            </button>
          </div>
        </div>

        {metric === "skill_hours" ? (
          <div>
            {skills.length > 0 && (
              <div className={styles.chips} style={{ marginBottom: 8 }}>
                {skills.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={skillName === s ? styles.chipActive : styles.chip}
                    onClick={() => setSkill(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
            <Input
              label="Навык"
              value={skill}
              maxLength={40}
              placeholder="Например, Английский"
              onChange={(e) => setSkill(e.target.value)}
              data-testid="alliance-skill-input"
            />
          </div>
        ) : (
          <div className={styles.runes} role="group" aria-label="Характеристика">
            {ATTRIBUTE_ORDER.map((a) => (
              <button
                key={a}
                type="button"
                className={attribute === a ? styles.runeActive : styles.rune}
                onClick={() => setAttribute(a)}
                aria-pressed={attribute === a}
                data-testid={`alliance-attr-${a}`}
              >
                <AttributeRune attribute={a} value={attribute === a ? 10 : 3} size={28} />
                {ATTRIBUTE_LABELS_RU[a]}
              </button>
            ))}
          </div>
        )}

        <div>
          <p className={styles.fieldLabel}>Друзья в союзе (1–{MAX_FRIENDS})</p>
          <ul className={styles.options} aria-label="Друзья">
            {(friends.data ?? []).map((f) => (
              <li key={f.userId}>
                <label className={picked.includes(f.userId) ? styles.optionActive : styles.option}>
                  <input
                    type="checkbox"
                    className={styles.check}
                    checked={picked.includes(f.userId)}
                    onChange={() => toggle(f.userId)}
                    disabled={!picked.includes(f.userId) && picked.length >= MAX_FRIENDS}
                    data-testid="alliance-friend"
                  />
                  <PlayerAvatar player={f} size={36} />
                  <span className={styles.optionTitle}>{f.name}</span>
                </label>
              </li>
            ))}
            {friends.data && friends.data.length === 0 && (
              <li className={styles.optionHint}>
                Союз собирают с друзьями — сначала пригласи кого-нибудь в разделе «Друзья».
              </li>
            )}
          </ul>
        </div>

        <Input
          label={`Цель, часов (подсказка: 5 ч × ${picked.length + 1})`}
          inputMode="decimal"
          value={target ?? String(autoTarget)}
          onChange={(e) => setTarget(e.target.value)}
          data-testid="alliance-target"
        />
        <Input
          label="Название"
          value={title ?? autoTitle}
          maxLength={60}
          onChange={(e) => setTitle(e.target.value)}
          data-testid="alliance-title"
        />
        <p className={styles.optionHint}>
          Союз стартует завтра, как только присоединится хотя бы один друг, и длится 7 дней.
        </p>

        <Button
          onClick={() => void submit()}
          disabled={!valid || busy}
          data-testid="alliance-submit"
        >
          Собрать союз
        </Button>
      </div>
    </Drawer>
  );
}
