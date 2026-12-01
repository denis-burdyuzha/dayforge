import { ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";

import styles from "../SettingsPage.module.scss";
import { SettingsSection } from "./SettingsSection";

/** «История»: the archive of the weekly reviews */
export function HistorySection() {
  return (
    <SettingsSection id="history" title="История">
      <Link
        to="/app/settings/reviews"
        className={styles.linkRow}
        data-testid="settings-reviews-link"
      >
        <span>Недельные обзоры</span>
        <ChevronRight size={18} aria-hidden="true" />
      </Link>
    </SettingsSection>
  );
}
