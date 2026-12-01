import { ScrollText, Sparkles, Trophy } from "lucide-react";

import styles from "./InviteBenefits.module.scss";

const BENEFITS = [
  { Icon: ScrollText, text: "Пишешь план и итоги дня обычным текстом" },
  { Icon: Sparkles, text: "Персонаж растёт от твоих реальных дел" },
  { Icon: Trophy, text: "Соревнуйся с друзьями в лиге" },
] as const;

/** Why join: three lines with icons — the invite card image and the /invite/:code screen */
export function InviteBenefits({ className }: { className?: string | undefined }) {
  return (
    <ul className={[styles.list, className ?? ""].join(" ")} data-testid="invite-benefits">
      {BENEFITS.map(({ Icon, text }) => (
        <li key={text} className={styles.item}>
          <span className={styles.icon} aria-hidden="true">
            <Icon size={18} />
          </span>
          <span>{text}</span>
        </li>
      ))}
    </ul>
  );
}
