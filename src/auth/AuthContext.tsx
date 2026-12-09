import {
  createContext,
  useCallback,
  useContext,
  useState,
  useEffect,
  useMemo,
  useRef,
} from "react";
import type { ReactNode } from "react";
import { api, ApiError, setCsrfToken } from "../api/client";
import { featuresApi } from "../api/features";
import { permissionsApi } from "../api/permissions";
import type { FeatureFlags } from "../generated/types";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface User {
  email: string;
  full_name: string | null;
  is_admin: boolean;
  is_active: boolean;
  auth_provider: string;
  email_verified: boolean;
  password_change_required: boolean;
}

// BFF's GET /auth/session — always 200, never 401 (see client/server/src/routes/auth/session.ts).
interface SessionResponse {
  authenticated: boolean;
  user?: User;
  csrfToken?: string;
  ssoEnabled: boolean;
  providerName?: string;
}

interface LoginResponse {
  user: User;
  csrfToken: string;
}

interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  selectedTeamId: string | null;
}

interface AuthContextValue extends AuthState {
  login: (email: string, password: string) => Promise<void>; // pragma: allowlist secret
  /**
   * Completes the "password change required" flow: BFF re-authenticates with
   * the old password, changes it, then logs in again with the new one and
   * establishes a real session — same response shape as login(), so this
   * updates auth state identically. See PasswordChangeRequired.tsx.
   */
  completePasswordChangeRequired: (
    email: string,
    oldPassword: string, // pragma: allowlist secret
    newPassword: string, // pragma: allowlist secret
  ) => Promise<void>;
  logout: () => Promise<void>;
  setSelectedTeamId: (teamId: string | null) => void;
  /** Caller's effective permissions from GET /rbac/my/permissions (in-memory only). */
  permissions: string[];
  permissionsLoading: boolean;
  /** True when the permissions fetch failed; gates fail closed (deny). */
  permissionsError: boolean;
  /**
   * Presentational gate: true when the caller holds `perm` (or the `*` wildcard).
   * NOT a security boundary — endpoints enforce RBAC server-side. Fails closed
   * on error and on an empty permission set.
   *
   * Contract caveat: GET /rbac/my/permissions returns role-derived grants only;
   * the backend's is_admin bypass (allow_admin_bypass in permission_service) is
   * not reflected here. A DB is_admin user without the wildcard platform_admin
   * role therefore fails these gates even though the API would serve the data.
   * Bootstrap keeps role and flag in sync, so the gap only appears when that
   * sync is bypassed (direct DB promotion, an SSO admin mapping, a failed
   * bootstrap role assignment). It fails closed and is invisible to the
   * 403-based PermissionDenied layer, since a fetch-gated card never fires the
   * request. If a card is unexpectedly hidden for an admin, inspect
   * GET /rbac/my/permissions before suspecting the gate.
   */
  hasPermission: (perm: string) => boolean;
  /** Deployment flags from GET /v1/auth/email/me; null before they land and on error. */
  features?: FeatureFlags | null;
  featuresLoading?: boolean;
  /**
   * Reads the flags again when they are unknown and no read is in flight, so a failed or
   * timed-out read doesn't hold a gate shut for the rest of the session. A no-op once they
   * are known, so callers can ask whenever they need them.
   */
  refreshFeatures?: () => void;
  /**
   * From GET /auth/session -- static per-deployment config, not per-user auth
   * state. Optional (not just possibly-false) so the many hand-built
   * AuthContextValue mocks elsewhere don't all need updating for a field only
   * the login page reads; the real provider always supplies a real boolean.
   */
  ssoEnabled?: boolean;
  ssoProviderName?: string;
}

interface PermissionsState {
  permissions: string[];
  loading: boolean;
  error: boolean;
}

interface FeaturesState {
  features: FeatureFlags | null;
  loading: boolean;
  /** Bumped to ask for another read; the only field the read effect keys on. */
  attempt: number;
}

interface SsoState {
  enabled: boolean;
  providerName?: string;
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

// Upper bound on the feature flag read, since gates hold their content back while it is in flight.
const FEATURES_READ_TIMEOUT_MS = 10_000;

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const authVersion = useRef(0);
  const [state, setState] = useState<AuthState>({
    user: null,
    isAuthenticated: false,
    isLoading: true,
    selectedTeamId: null,
  });
  // Effective permissions are kept in a separate slice (in memory only, never
  // persisted) so the existing auth setState calls are untouched.
  const [perms, setPerms] = useState<PermissionsState>({
    permissions: [],
    loading: false,
    error: false,
  });
  const [features, setFeatures] = useState<FeaturesState>({
    features: null,
    loading: false,
    attempt: 0,
  });
  // Kept separate from AuthState -- SSO config doesn't change on login/logout,
  // so it must not be wiped by their wholesale setState({...}) calls.
  const [sso, setSso] = useState<SsoState>({ enabled: false });

  const setSelectedTeamId = useCallback((teamId: string | null) => {
    setState((prev) => ({ ...prev, selectedTeamId: teamId }));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const version = authVersion.current;

    api
      .get<SessionResponse>("/auth/session")
      .then((data) => {
        if (cancelled) return;
        setSso({ enabled: data.ssoEnabled, providerName: data.providerName });
        if (version !== authVersion.current) return;
        setCsrfToken(data.csrfToken ?? null);
        if (data.authenticated && data.user) {
          setState({
            user: data.user,
            isAuthenticated: true,
            isLoading: false,
            selectedTeamId: null,
          });
        } else {
          setState({ user: null, isAuthenticated: false, isLoading: false, selectedTeamId: null });
        }
      })
      .catch(() => {
        if (!cancelled && version === authVersion.current) {
          setState({ user: null, isAuthenticated: false, isLoading: false, selectedTeamId: null });
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(
    async (
      email: string,
      password: string, // pragma: allowlist secret
    ): Promise<void> => {
      try {
        const data = await api.post<LoginResponse>(
          "/auth/login",
          { email, password },
          { authenticated: false },
        );

        setCsrfToken(data.csrfToken);
        authVersion.current += 1;
        setState({
          user: data.user,
          isAuthenticated: true,
          isLoading: false,
          selectedTeamId: null,
        });
      } catch (err) {
        // A failed login must not leave a stale CSRF token or a previously
        // "authenticated" state around — otherwise a still-mounted protected
        // form (e.g. Connect MCP server) can fire its mutating request on
        // whatever session state cookies currently hold, never having gone
        // through a confirmed login. Every mutating call is gated on this
        // state (via AuthGuard / setCsrfToken), so clearing it here is what
        // actually blocks the reuse rather than relying on incidental redirects.
        setCsrfToken(null);
        authVersion.current += 1;
        setState({ user: null, isAuthenticated: false, isLoading: false, selectedTeamId: null });
        throw err;
      }
    },
    [],
  );

  const completePasswordChangeRequired = useCallback(
    async (
      email: string,
      oldPassword: string, // pragma: allowlist secret
      newPassword: string, // pragma: allowlist secret
    ): Promise<void> => {
      try {
        const data = await api.post<LoginResponse>(
          "/auth/change-password-required",
          { email, oldPassword, newPassword },
          { authenticated: false },
        );

        setCsrfToken(data.csrfToken);
        authVersion.current += 1;
        setState({
          user: data.user,
          isAuthenticated: true,
          isLoading: false,
          selectedTeamId: null,
        });
      } catch (err) {
        // Same reasoning as login()'s catch: don't leave a stale CSRF token
        // or a previously "authenticated" state around on failure — a user
        // who lands on this pre-auth page with an existing session (bookmark,
        // still-open tab) must not keep that state if the BFF call fails.
        setCsrfToken(null);
        authVersion.current += 1;
        setState({ user: null, isAuthenticated: false, isLoading: false, selectedTeamId: null });
        throw err;
      }
    },
    [],
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      // Empty body would still send Content-Type: application/json, which Fastify's
      // default JSON parser 400s on — send {} to keep the header/body honest.
      await api.post<{ ok: boolean }>("/auth/logout", {});
    } catch {
      // Client-side logout should still complete if the server-side session is already gone
      // or the CSRF token has expired.
    } finally {
      setCsrfToken(null);
      authVersion.current += 1;
      setState({ user: null, isAuthenticated: false, isLoading: false, selectedTeamId: null });
      window.location.href = "/app/login";
    }
  }, []);

  // Load effective permissions after authentication, and refetch on team
  // change (permissions are team-scoped). Fail closed on error.
  useEffect(() => {
    if (!state.isAuthenticated || !state.user) {
      setPerms({ permissions: [], loading: false, error: false });
      return;
    }

    const controller = new AbortController();
    setPerms((prev) => ({ ...prev, loading: true, error: false }));

    permissionsApi
      .listMine({ teamId: state.selectedTeamId ?? undefined, signal: controller.signal })
      .then((permissions) => {
        setPerms({ permissions, loading: false, error: false });
      })
      .catch((err) => {
        if (err instanceof Error && err.name === "AbortError") return;
        // Fail closed: empty permission set + error flag (gates deny).
        setPerms({ permissions: [], loading: false, error: true });
      });

    return () => controller.abort();
  }, [state.isAuthenticated, state.user, state.selectedTeamId]);

  // Load deployment feature flags after authentication, and again on each attempt bump from
  // refreshFeatures. Not team-scoped, so no refetch on a team change. Fail closed on error
  // and on the deadline. Only `attempt` is a dependency, so the setFeatures calls below
  // cannot re-trigger the effect.
  useEffect(() => {
    if (!state.isAuthenticated || !state.user) {
      setFeatures({ features: null, loading: false, attempt: 0 });
      return;
    }

    const controller = new AbortController();
    let settled = false;
    setFeatures((prev) => ({ ...prev, features: null, loading: true }));

    const deadline = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      controller.abort();
      setFeatures((prev) => ({ ...prev, features: null, loading: false }));
    }, FEATURES_READ_TIMEOUT_MS);

    featuresApi
      .get({ signal: controller.signal })
      .then((flags) => {
        if (settled) return;
        settled = true;
        setFeatures((prev) => ({ ...prev, features: flags, loading: false }));
      })
      .catch((err) => {
        if (settled) return;
        settled = true;
        if (err instanceof Error && err.name === "AbortError") return;
        setFeatures((prev) => ({ ...prev, features: null, loading: false }));
      })
      .finally(() => {
        window.clearTimeout(deadline);
      });

    return () => {
      window.clearTimeout(deadline);
      controller.abort();
    };
  }, [state.isAuthenticated, state.user, features.attempt]);

  // The functional update reads the current state, so the callback stays stable and a caller
  // that asks on every render (or on every drawer open) cannot stack requests or loop.
  const refreshFeatures = useCallback(() => {
    setFeatures((prev) =>
      prev.features !== null || prev.loading ? prev : { ...prev, attempt: prev.attempt + 1 },
    );
  }, []);

  const hasPermission = useCallback(
    (perm: string): boolean => {
      // Fail closed while permissions are (re)loading or on error, so a team
      // switch never briefly grants a permission carried over from the previous
      // team (which could fire admin-only probes or flash gated UI).
      if (perms.loading || perms.error) return false;
      return perms.permissions.includes("*") || perms.permissions.includes(perm);
    },
    [perms],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      login,
      completePasswordChangeRequired,
      logout,
      setSelectedTeamId,
      permissions: perms.permissions,
      permissionsLoading: perms.loading,
      permissionsError: perms.error,
      hasPermission,
      features: features.features,
      featuresLoading: features.loading,
      refreshFeatures,
      ssoEnabled: sso.enabled,
      ssoProviderName: sso.providerName,
    }),
    [
      state,
      login,
      completePasswordChangeRequired,
      logout,
      setSelectedTeamId,
      perms,
      hasPermission,
      features,
      refreshFeatures,
      sso,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useAuthContext(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuthContext must be used inside <AuthProvider>");
  return ctx;
}

// Re-export ApiError so auth callers can catch login errors without importing client
export { ApiError };
