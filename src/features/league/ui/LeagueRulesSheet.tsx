import { Drawer } from "@/shared/ui/Drawer/ui/Drawer";

import styles from "./League.module.scss";

/** «Как считаются очки» */
export function LeagueRulesSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Drawer open={open} onClose={onClose} title="Как считаются очки" side="bottom">
      <div className={styles.rules} data-testid="league-rules">
        <ul>
          <li>+5 за сданный вечерний отчёт.</li>
          <li>
            До +10 за выполнение плана — только квесты, добавленные заранее (за час до начала или до
            14:00 для квестов без времени); полный балл за план — при плане от 2 часов.
          </li>
          <li>Максимум 15 в день.</li>
        </ul>
        <p>Неделя — пн–вс, итоги во вторник утром.</p>
        <p>
          Топ-5 поднимаются в дивизион выше, последние 5 — опускаются (в группах от 10 человек).
        </p>
      </div>
    </Drawer>
  );
}
