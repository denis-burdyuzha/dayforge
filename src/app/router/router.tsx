import { createBrowserRouter, Navigate } from "react-router-dom";

import { CalendarPage } from "@/features/calendar/ui/CalendarPage";
import { AllianceScreen } from "@/features/challenges/ui/AllianceScreen";
import { ChallengeInvitePage } from "@/features/challenges/ui/ChallengeInvitePage";
import { ChallengeScreen } from "@/features/challenges/ui/ChallengeScreen";
import { DailyPlanPage } from "@/features/daily-plan/ui/DailyPlanPage";
import { DailyReportPage } from "@/features/daily-report/ui/DailyReportPage";
import { MyEvolutionPage, PublicEvolutionPage } from "@/features/evolution/ui/EvolutionPage";
import { FriendProfilePage } from "@/features/friends/ui/FriendProfilePage";
import { OnboardingPage } from "@/features/onboarding/ui/OnboardingPage";
import { ShowcasePage } from "@/features/showcase/ui/ShowcasePage";
import { AuthCallbackPage } from "@/pages/AuthCallbackPage/AuthCallbackPage";
import { AvatarPlaygroundPage } from "@/pages/AvatarPlaygroundPage/AvatarPlaygroundPage";
import HomePage from "@/pages/HomePage/HomePage";
import { InvitePage } from "@/pages/InvitePage/InvitePage";
import { LandingPage } from "@/pages/LandingPage/LandingPage";
import { LeaguePage } from "@/pages/LeaguePage/LeaguePage";
import { LoginPage } from "@/pages/LoginPage/LoginPage";
import { OgPreviewPage } from "@/pages/OgPreviewPage/OgPreviewPage";
import { PublicCharacterPage } from "@/pages/PublicCharacterPage/PublicCharacterPage";
import { SettingsPage } from "@/pages/SettingsPage/SettingsPage";
import { WeekReviewDetailPage, WeekReviewsPage } from "@/pages/WeekReviewsPage/WeekReviewsPage";

import { AppShell } from "../layouts/AppShell";
import { GuestLayout } from "../layouts/GuestLayout";
import { ProtectedLayout } from "../layouts/ProtectedLayout";

export const appRouter = createBrowserRouter([
  // Dev-only Playground Route
  {
    path: "/dev/avatar",
    element: <AvatarPlaygroundPage />,
  },
  // Dev-only: the og images (1200×630) on any class / name
  {
    path: "/dev/og",
    element: <OgPreviewPage />,
  },
  // Guest accessible routes
  {
    element: <GuestLayout />,
    children: [
      {
        path: "/",
        element: <LandingPage />,
      },
      {
        path: "/onboarding",
        element: <OnboardingPage />,
      },
      {
        path: "/login",
        element: <LoginPage />,
      },
    ],
  },
  // Invite link: public, works signed in and out (see InvitePage)
  {
    path: "/invite/:code",
    element: <InvitePage />,
  },
  // Public character page: works signed in and out; private / unknown → «скрыт или не найден»
  {
    path: "/c/:handle",
    element: <PublicCharacterPage />,
  },
  // «Мой путь» of a public character (same access as /c/:handle)
  {
    path: "/c/:handle/path",
    element: <PublicEvolutionPage />,
  },
  // Challenge link: public, works signed in and out (see ChallengeInvitePage)
  {
    path: "/challenge/:token",
    element: <ChallengeInvitePage />,
  },
  // OAuth Callback Route
  {
    path: "/auth/callback",
    element: <AuthCallbackPage />,
  },
  // Protected App Routes (/app/*)
  {
    path: "/app",
    element: <ProtectedLayout />,
    children: [
      // full screen, outside AppShell (no header / tabs)
      {
        path: "showcase",
        element: <ShowcasePage />,
      },
      {
        path: "path",
        element: <MyEvolutionPage />,
      },
      {
        element: <AppShell />,
        children: [
          {
            path: "",
            element: <HomePage />,
          },
          {
            path: "plan",
            element: <DailyPlanPage />,
          },
          {
            path: "calendar",
            element: <CalendarPage />,
          },
          {
            path: "report",
            element: <DailyReportPage />,
          },
          {
            path: "league",
            element: <LeaguePage />,
          },
          // the old «Друзья» tab: now a section of «Лига» (invite links and bookmarks still land here)
          {
            path: "friends",
            element: <Navigate to="/app/league?section=friends" replace />,
          },
          {
            path: "challenges",
            element: <Navigate to="/app/league?section=challenges" replace />,
          },
          {
            path: "challenges/:id",
            element: <ChallengeScreen />,
          },
          {
            path: "alliances/:id",
            element: <AllianceScreen />,
          },
          {
            path: "friends/:userId",
            element: <FriendProfilePage />,
          },
          {
            path: "report/review",
            element: <div>👀 Report Review Page </div>,
          },
          {
            path: "character",
            element: <div>🦸 Character Stats Page </div>,
          },
          {
            path: "settings",
            element: <SettingsPage />,
          },
          {
            path: "settings/reviews",
            element: <WeekReviewsPage />,
          },
          {
            path: "settings/reviews/:weekStart",
            element: <WeekReviewDetailPage />,
          },
        ],
      },
    ],
  },
  {
    path: "*",
    element: <Navigate to="/" replace />,
  },
]);
