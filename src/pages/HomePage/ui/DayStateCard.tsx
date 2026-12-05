import type { DailyState } from "@/entities/character/model/characterTypes";
import { Card } from "@/shared/ui/Card/ui/Card";

import styles from "../HomePage.module.scss";

/**
 * «Состояние сегодня»: energy / mood / fatigue / focus. Kept for the future «hard day» mechanic; it renders nothing
 * while there is no state (the home page used to show an empty stub there).
 */
export function DayStateCard({ state }: { state: DailyState | null | undefined }) {
  if (!state) return null;
  return (
    <Card className={styles.stateCard}>
      <div className={styles.stateGrid}>
        {[
          { label: "Энергия", icon: "⚡", value: state.energy },
          { label: "Настроение", icon: "😊", value: state.mood },
          { label: "Усталость", icon: "😴", value: state.fatigue },
          { label: "Фокус", icon: "🎯", value: state.focus },
        ].map(({ label, icon, value }) => (
          <div key={label} className={styles.statePill}>
            <span className={styles.stateIcon}>{icon}</span>
            <span className={styles.stateLabel}>{label}</span>
            <div className={styles.stateBarTrack}>
              <div className={styles.stateBarFill} style={{ width: `${Math.min(100, value)}%` }} />
            </div>
            <span className={styles.stateValue}>{value}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}
