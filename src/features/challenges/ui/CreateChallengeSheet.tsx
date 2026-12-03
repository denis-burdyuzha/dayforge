import { useQueryClient } from "@tanstack/react-query";
import { Link2 } from "lucide-react";
import { useState } from "react";

import { useAppState } from "@/entities/auth/model/useAppState";
import {
  challengeKeys,
  type ChallengeMetric,
  challengePhrase,
  challengeRepository,
  daysWord,
  METRIC_HINTS,
  METRIC_LABELS,
} from "@/entities/challenge";
import { characterClasses } from "@/entities/character/model/classes";
import { displaySkillName } from "@/entities/character/model/skillPresentation";
import { useCharacterData } from "@/entities/character/model/useCharacterData";
import { useFriends } from "@/features/friends/model/useFriends";
import { useNotifications } from "@/shared/lib/notifications/context";
import { Button } from "@/shared/ui/Button/ui/Button";
import { Drawer } from "@/shared/ui/Drawer/ui/Drawer";
import { Input } from "@/shared/ui/Input/ui/Input";

import { challengeErrorMessage } from "../model/challengeErrors";
import { shareChallengeLink } from "../model/shareChallenge";
import { PlayerAvatar } from "./ChallengeParts";
import styles from "./Challenges.module.scss";

const LINK = "__link__";
const METRICS: ChallengeMetric[] = ["skill_hours", "plan_days", "league_points"];

/** «Бросить вызов»: 1 — opponent (a friend or a link), 2 — what we measure, 3 — how long */
export function CreateChallengeSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { session } = useAppState();
  const { character, characterSkills } = useCharacterData(session?.user?.id);
  const friends = useFriends(open);
  const queryClient = useQueryClient();
  const { notify } = useNotifications();

  const [step, setStep] = useState(1);
  const [opponent, setOpponent] = useState<string | null>(null);
  const [metric, setMetric] = useState<ChallengeMetric>("skill_hours");
  const [skill, setSkill] = useState("");
  const [days, setDays] = useState<3 | 7>(7);
  const [busy, setBusy] = useState(false);

  const friend = friends.data?.find((f) => f.userId === opponent) ?? null;
  const skills = characterSkills
    .slice()
    .sort((a, b) => b.totalHours - a.totalHours)
    .slice(0, 8)
    .map((s) => displaySkillName(s.name));
  const skillName = skill.trim();
  const canNext =
    (step === 1 && opponent !== null) ||
    (step === 2 && (metric !== "skill_hours" || skillName.length >= 2));

  function reset() {
    setStep(1);
    setOpponent(null);
    setMetric("skill_hours");
    setSkill("");
    setDays(7);
  }

  function close() {
    onClose();
    reset();
  }

  async function submit() {
    if (!character || opponent === null) return;
    setBusy(true);
    try {
      const byLink = opponent === LINK;
      const r = await challengeRepository.createChallenge({
        opponentId: byLink ? null : opponent,
        metric,
        skill: metric === "skill_hours" ? skillName : null,
        durationDays: days,
      });
      void queryClient.invalidateQueries({ queryKey: challengeKeys.all });
      if (byLink) {
        const outcome = await shareChallengeLink({
          token: r.inviteToken,
          classId: character.class,
          metric,
          skill: metric === "skill_hours" ? skillName : null,
          durationDays: days,
        });
        if (outcome === "copied")
          notify("Текст вызова со ссылкой скопирован — отправь его", "success");
        else if (outcome === "failed")
          notify("Вызов создан, но ссылку не удалось скопировать", "error");
        else notify("Вызов создан", "success");
      } else {
        notify(`Вызов отправлен: ${friend?.name ?? "другу"}`, "success");
      }
      close();
    } catch (err) {
      notify(challengeErrorMessage(err), "error");
    }
    setBusy(false);
  }

  const opponentName = opponent === LINK ? "соперника" : (friend?.name ?? null);

  return (
    <Drawer open={open} onClose={close} title="Бросить вызов" side="bottom">
      <div className={styles.sheet} data-testid="create-challenge-sheet">
        <p className={styles.steps}>Шаг {step} из 3</p>

        {step === 1 && (
          <ul className={styles.options} aria-label="Соперник">
            {(friends.data ?? []).map((f) => {
              const cls = characterClasses.find((c) => c.id === f.classId);
              return (
                <li key={f.userId}>
                  <button
                    type="button"
                    className={opponent === f.userId ? styles.optionActive : styles.option}
                    onClick={() => setOpponent(f.userId)}
                    aria-pressed={opponent === f.userId}
                    data-testid="challenge-friend"
                  >
                    <PlayerAvatar player={f} size={40} />
                    <span className={styles.optionText}>
                      <span className={styles.optionTitle}>{f.name}</span>
                      <span className={styles.optionHint}>
                        {cls ? `${cls.name} · ` : ""}ур. {f.level}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
            {friends.data && friends.data.length === 0 && (
              <li className={styles.optionHint}>Друзей пока нет — брось вызов по ссылке.</li>
            )}
            <li>
              <button
                type="button"
                className={opponent === LINK ? styles.optionActive : styles.option}
                onClick={() => setOpponent(LINK)}
                aria-pressed={opponent === LINK}
                data-testid="challenge-by-link"
              >
                <Link2 size={24} aria-hidden="true" />
                <span className={styles.optionText}>
                  <span className={styles.optionTitle}>По ссылке — для любого</span>
                  <span className={styles.optionHint}>
                    Отправь ссылку — кто примет, станет соперником и другом
                  </span>
                </span>
              </button>
            </li>
          </ul>
        )}

        {step === 2 && (
          <>
            <ul className={styles.options} aria-label="Что меряем">
              {METRICS.map((m) => (
                <li key={m}>
                  <button
                    type="button"
                    className={metric === m ? styles.optionActive : styles.option}
                    onClick={() => setMetric(m)}
                    aria-pressed={metric === m}
                    data-testid={`challenge-metric-${m}`}
                  >
                    <span className={styles.optionText}>
                      <span className={styles.optionTitle}>{METRIC_LABELS[m]}</span>
                      <span className={styles.optionHint}>{METRIC_HINTS[m]}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {metric === "skill_hours" && (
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
                  data-testid="challenge-skill-input"
                />
              </div>
            )}
          </>
        )}

        {step === 3 && (
          <>
            <div className={styles.duration} role="group" aria-label="Срок">
              {([3, 7] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  className={days === d ? styles.optionActive : styles.option}
                  onClick={() => setDays(d)}
                  aria-pressed={days === d}
                  data-testid={`challenge-days-${d}`}
                >
                  <span className={styles.optionTitle}>{daysWord(d)}</span>
                </button>
              ))}
            </div>
            <p className={styles.phrase} data-testid="challenge-phrase">
              {challengePhrase(
                character?.name ?? "Ты",
                opponentName,
                metric,
                metric === "skill_hours" ? skillName : null,
                days,
              )}
            </p>
            <p className={styles.optionHint}>Старт — завтра, когда соперник примет вызов.</p>
          </>
        )}

        <div className={styles.sheetNav}>
          {step > 1 && (
            <Button variant="ghost" onClick={() => setStep(step - 1)} disabled={busy}>
              Назад
            </Button>
          )}
          {step < 3 ? (
            <Button
              onClick={() => setStep(step + 1)}
              disabled={!canNext}
              data-testid="challenge-next"
            >
              Дальше
            </Button>
          ) : (
            <Button onClick={() => void submit()} disabled={busy} data-testid="challenge-submit">
              Бросить вызов
            </Button>
          )}
        </div>
      </div>
    </Drawer>
  );
}
