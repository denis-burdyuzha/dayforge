import { CalendarDays, House, ListTodo, NotebookPen, Trophy } from "lucide-react";
import { NavLink, useLocation } from "react-router-dom";

import styles from "./BottomNavigation.module.scss";

const navigationItems = [
  { label: "Главная", to: "/app", icon: House },
  { label: "План", to: "/app/plan", icon: ListTodo },
  { label: "Календарь", to: "/app/calendar", icon: CalendarDays },
  { label: "Отчёт", to: "/app/report", icon: NotebookPen },
  { label: "Лига", to: "/app/league", icon: Trophy },
];

/** «Лига» stays active on a friend's profile (/app/friends/:userId — the «Друзья» section of the tab) */
const isLeaguePath = (path: string) =>
  path.startsWith("/app/league") || path.startsWith("/app/friends");

export function BottomNavigation() {
  const { pathname } = useLocation();
  return (
    <nav className={styles.navigation}>
      {navigationItems.map(({ label, to, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={to === "/app"}
          className={({ isActive }) =>
            isActive || (to === "/app/league" && isLeaguePath(pathname))
              ? styles.active
              : styles.link
          }
        >
          <Icon size={20} aria-hidden="true" />
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
