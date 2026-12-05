import { CalendarDays, House, ListTodo, NotebookPen, Swords } from "lucide-react";
import { NavLink, useLocation } from "react-router-dom";

import { useChallengeAttention } from "@/entities/challenge";

import styles from "./BottomNavigation.module.scss";

const navigationItems = [
  { label: "Главная", to: "/app", icon: House },
  { label: "План", to: "/app/plan", icon: ListTodo },
  { label: "Календарь", to: "/app/calendar", icon: CalendarDays },
  { label: "Отчёт", to: "/app/report", icon: NotebookPen },
  { label: "Соперники", to: "/app/rivals", icon: Swords },
];

/** «Соперники» stays active on a friend's profile and on a challenge / an alliance (sections of the tab) */
const isRivalsPath = (path: string) =>
  path.startsWith("/app/rivals") ||
  path.startsWith("/app/friends") ||
  path.startsWith("/app/challenges") ||
  path.startsWith("/app/alliances");

export function BottomNavigation() {
  const { pathname } = useLocation();
  const attention = useChallengeAttention();
  return (
    <nav className={styles.navigation}>
      {navigationItems.map(({ label, to, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={to === "/app"}
          className={({ isActive }) =>
            isActive || (to === "/app/rivals" && isRivalsPath(pathname))
              ? styles.active
              : styles.link
          }
        >
          <span className={styles.iconWrap}>
            <Icon size={20} aria-hidden="true" />
            {to === "/app/rivals" && attention > 0 && (
              <span
                className={styles.dot}
                data-testid="nav-rivals-dot"
                aria-label="Есть новое в вызовах"
              />
            )}
          </span>
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
