import { Navigate, useLocation } from "react-router-dom";

/** Redirect to another route keeping the query string; `section` (if given) overrides ?section= */
export function RedirectKeepingSearch({ to, section }: { to: string; section?: string }) {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  if (section) params.set("section", section);
  const query = params.toString();
  return <Navigate to={query ? `${to}?${query}` : to} replace />;
}
