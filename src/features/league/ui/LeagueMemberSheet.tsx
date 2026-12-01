import { Flag } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { characterClasses } from "@/entities/character/model/classes";
import { AttributeRuneRing } from "@/entities/character/ui/AttributeRuneRing";
import { ModularAvatar } from "@/entities/character/ui/ModularAvatar";
import { StreakBadge } from "@/entities/character/ui/Streak";
import {
  type LeagueMember,
  type LeagueReportReason,
  leagueRepository,
  memberAvatarParams,
  pointsLabel,
  REPORT_REASONS,
} from "@/entities/league";
import { useNotifications } from "@/shared/lib/notifications/context";
import { Button } from "@/shared/ui/Button/ui/Button";
import { Drawer } from "@/shared/ui/Drawer/ui/Drawer";
import { Textarea } from "@/shared/ui/Textarea/ui/Textarea";

import { buildReportReason, reportErrorMessage } from "../model/leagueReport";
import styles from "./League.module.scss";

/** A member of the group: character with the rune ring, class, level, streak, points; a report form */
export function LeagueMemberSheet({
  member,
  onClose,
}: {
  member: LeagueMember | null;
  onClose: () => void;
}) {
  return (
    <Drawer open={member !== null} onClose={onClose} title="Участник группы" side="bottom">
      {member && <MemberSheetBody key={member.userId} member={member} onClose={onClose} />}
    </Drawer>
  );
}

function MemberSheetBody({ member, onClose }: { member: LeagueMember; onClose: () => void }) {
  const { notify } = useNotifications();
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState<LeagueReportReason | null>(null);
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);
  const params = memberAvatarParams(member);
  const charClass = characterClasses.find((c) => c.id === member.classId);

  async function send() {
    if (!reason) return;
    setSending(true);
    try {
      await leagueRepository.reportMember(member.userId, buildReportReason(reason, comment));
      notify("Спасибо, мы проверим", "success");
      onClose();
    } catch (err) {
      notify(reportErrorMessage(err), "error");
      setSending(false);
    }
  }

  return (
    <div className={styles.member} data-testid="league-member-sheet">
      <AttributeRuneRing attributes={params.attributeValues} size={200} showAspectSigil>
        <ModularAvatar params={params} size={100} />
      </AttributeRuneRing>
      <p className={styles.memberName}>{member.name}</p>
      <p className={styles.memberMeta}>
        {charClass ? `${charClass.avatarIcon} ${charClass.name} · ` : ""}уровень {member.level}
      </p>
      <div className={styles.memberStats}>
        <StreakBadge value={member.streak} active={false} />
        <span data-testid="league-member-points">
          {member.rank} место · {pointsLabel(member.points)} за неделю
        </span>
      </div>

      {member.isFriend && (
        <Link to={`/app/friends/${member.userId}`} className={styles.friendLink}>
          Открыть профиль друга
        </Link>
      )}

      {!member.isMe && !reporting && (
        <button
          type="button"
          className={styles.reportLink}
          onClick={() => setReporting(true)}
          data-testid="league-report-open"
        >
          <Flag size={14} aria-hidden="true" /> Пожаловаться
        </button>
      )}

      {reporting && (
        <div className={styles.reportForm} data-testid="league-report-form">
          <p className={styles.reportTitle}>Что не так?</p>
          <div className={styles.reasons} role="radiogroup" aria-label="Причина жалобы">
            {REPORT_REASONS.map((r) => (
              <label key={r.id} className={styles.reason}>
                <input
                  type="radio"
                  name="league-report-reason"
                  value={r.id}
                  checked={reason === r.id}
                  onChange={() => setReason(r.id)}
                />
                {r.label}
              </label>
            ))}
          </div>
          <Textarea
            id="league-report-comment"
            placeholder="Комментарий (необязательно)"
            value={comment}
            maxLength={150}
            rows={2}
            onChange={(e) => setComment(e.target.value)}
          />
          <div className={styles.reportActions}>
            <Button variant="secondary" onClick={() => setReporting(false)} disabled={sending}>
              Отмена
            </Button>
            <Button
              onClick={() => void send()}
              disabled={!reason || sending}
              data-testid="league-report-send"
            >
              {sending ? "Отправляю…" : "Отправить"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
