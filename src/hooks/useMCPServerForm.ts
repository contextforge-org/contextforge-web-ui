import { useState, useCallback, useMemo, useEffect, type FormEvent } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { useQuery } from "@/hooks/useQuery";
import { useIntl } from "react-intl";
import { oauthAuthorizationErrorMessage } from "@/lib/oauthConnectionValidation";
import {
  OAuthAuthorizationError,
  OAuthCancelledError,
  OAuthPopupBlockedError,
  serversApi,
} from "@/api/servers";
import type { Visibility } from "@/types/server";
import { parseApiError } from "@/lib/errorUtils";
import { sanitizeError } from "@/utils/errors";
import {
  sanitizeString,
  sanitizeUrl,
  sanitizePassword,
  sanitizeToken,
  sanitizeQueryParam,
  sanitizeCertificate,
} from "@/lib/sanitize";

export type TransportType = "SSE" | "STREAMABLEHTTP";
export type AuthType = "none" | "basic" | "bearer" | "custom" | "oauth" | "query";

/** Seeds a freshly-opened create-mode form, e.g. from a picked Quick Add catalog entry. */
export interface MCPServerFormInitialValues {
  name?: string;
  url?: string;
  description?: string;
  transport?: TransportType;
}

export interface CustomHeader {
  id: string;
  key: string;
  value: string;
}

// Maps frontend AuthType to the API's auth_type field value.
// "none" sends "" to explicitly clear any existing auth config on update.
const AUTH_TYPE_TO_API: Record<AuthType, string> = {
  none: "",
  basic: "basic",
  bearer: "bearer",
  custom: "authheaders",
  oauth: "oauth", // pragma: allowlist secret
  query: "query_param",
};

// Maps API auth_type values back to the frontend AuthType.
const AUTH_TYPE_FROM_API: Partial<Record<string, AuthType>> = {
  basic: "basic",
  bearer: "bearer",
  authheaders: "custom",
  oauth: "oauth", // pragma: allowlist secret
  query_param: "query",
};

const oauthConfigSchema = z.object({
  grant_type: z.enum(["client_credentials", "authorization_code", "password"]).optional(),
  issuer: z.string().optional(),
  client_id: z.string().optional(),
  client_secret: z.string().optional(),
  token_url: z.string().optional(),
  authorization_url: z.string().optional(),
  redirect_uri: z.string().optional(),
  scopes: z.array(z.string()).optional(),
  resource: z
    .union([
      z.string().url("Resource must be an absolute URI"),
      z.array(z.string().url("Each resource must be an absolute URI")).min(1),
    ])
    .optional(),
  store_tokens: z.boolean().optional(),
  auto_refresh: z.boolean().optional(),
  username: z.string().optional(),
  password: z.string().optional(), // pragma: allowlist secret
});

// Zod schema for form validation with sanitization - matches API request body
// Keep a reference to the inner ZodObject so validateField can access .shape
// (ZodEffects produced by .superRefine does not expose .shape)
const mcpServerFormObjectSchema = z.object({
  name: z
    .string()
    .transform((val) => sanitizeString(val, 100))
    .pipe(z.string().min(1, "Name is required").max(100, "Name must be less than 100 characters")),
  url: z
    .string()
    .transform((val) => sanitizeUrl(val, 2000))
    .pipe(
      z
        .string()
        .min(1, "URL is required")
        .refine(
          (value) => {
            try {
              const url = new URL(value);
              return url.protocol === "http:" || url.protocol === "https:";
            } catch {
              return false;
            }
          },
          { message: "URL must start with http:// or https://" },
        ),
    ),
  description: z
    .string()
    .transform((val) => sanitizeString(val, 500))
    .pipe(z.string().max(500, "Description must be less than 500 characters"))
    .optional(),
  transport: z.enum(["SSE", "STREAMABLEHTTP"]),
  passthroughHeaders: z.array(z.string().transform((val) => sanitizeString(val, 200))).optional(),
  authType: z.string().optional(),
  authUsername: z
    .string()
    .transform((val) => sanitizeString(val, 200))
    .optional(),
  authPassword: z // pragma: allowlist secret
    .string()
    .transform((val) => sanitizePassword(val, 1000))
    .optional(),
  authToken: z
    .string()
    .transform((val) => sanitizeToken(val, 2000))
    .optional(),
  auth_headers: z.array(z.object({ key: z.string(), value: z.string() })).optional(),
  auth_query_param_key: z
    .string()
    .transform((val) => sanitizeQueryParam(val, 100))
    .optional(),
  auth_query_param_value: z
    .string()
    .transform((val) => sanitizeQueryParam(val, 500))
    .optional(),
  oneTimeAuth: z.boolean().optional(),
  visibility: z.enum(["public", "private", "team"]).optional(),
  teamId: z.string().optional(),
  caCertificate: z
    .string()
    .transform((val) => sanitizeCertificate(val, 10000))
    .optional(),
  oauth_config: oauthConfigSchema.optional(),
});

const mcpServerFormSchema = mcpServerFormObjectSchema.superRefine((data, ctx) => {
  const config = data.oauth_config;
  if (data.authType === "oauth" && config?.grant_type === "password") {
    if (!config.username) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Username is required for password grant",
        path: ["oauthUsername"],
      });
    }
    if (!config.password) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Password is required for password grant",
        path: ["oauthPassword"],
      });
    }
  }
  // Require teamId when visibility is "team"
  if (data.visibility === "team" && !data.teamId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Team selection is required when visibility is set to team",
      path: ["teamId"],
    });
  }
});

export type MCPServerFormData = z.infer<typeof mcpServerFormSchema>;

export interface FormErrors {
  name?: string;
  url?: string;
  description?: string;
  transport?: string;
  passthroughHeaders?: string;
  authType?: string;
  authUsername?: string;
  authPassword?: string;
  authToken?: string;
  oneTimeAuth?: string;
  visibility?: string;
  teamId?: string;
  caCertificate?: string;
  oauthUsername?: string;
  oauthPassword?: string;
  oauthResource?: string;
  submit?: string;
}

export interface UseMCPServerFormReturn {
  // Form state
  fetchError: string | undefined;
  name: string;
  url: string;
  description: string;
  transport: TransportType;
  advancedOpen: boolean;
  visibility: Visibility;
  teamId: string;
  /**
   * The team the server being edited already belongs to. Undefined while
   * creating, and until the server has loaded.
   */
  initialTeamId?: string;
  authType: AuthType;
  oneTimeAuth: boolean; // pragma: allowlist secret
  passthroughHeaders: string;
  authUsername: string;
  authPassword: string; // pragma: allowlist secret
  authToken: string;
  caCertificate: string;
  // OAuth fields
  bearerToken: string;
  customHeaders: CustomHeader[];
  oauthClientId: string;
  oauthClientSecret: string;
  oauthTokenUrl: string;
  oauthGrantType: string;
  oauthIssuerUrl: string;
  oauthRedirectUri: string;
  isOAuthRedirectUriLoading: boolean;
  oauthRedirectUriError: string | undefined;
  retryOAuthRedirectUri: () => Promise<unknown>;
  oauthAuthorizationUrl: string;
  oauthScopes: string;
  oauthResource: string;
  oauthStoreTokens: boolean;
  oauthAutoRefresh: boolean;
  oauthUsername: string;
  oauthPassword: string; // pragma: allowlist secret
  queryParamName: string;
  queryParamApiKey: string;
  errors: FormErrors;
  isValid: boolean;
  isSubmitting: boolean;
  oauthPending: boolean;
  discoveryPending: boolean;
  oauthNotification: { type: "error"; message: string } | null;
  clearOAuthNotification: () => void;
  fetchToolsNotification: { type: "success" | "error"; message: string } | null;
  clearFetchToolsNotification: () => void;

  // Setters
  setName: (value: string) => void;
  setUrl: (value: string) => void;
  setDescription: (value: string) => void;
  setTransport: (value: TransportType) => void;
  setAdvancedOpen: (value: boolean | ((prev: boolean) => boolean)) => void;
  setVisibility: (value: Visibility) => void;
  setTeamId: (value: string) => void;
  setAuthType: (value: AuthType) => void;
  setOneTimeAuth: (value: boolean) => void; // pragma: allowlist secret
  setPassthroughHeaders: (value: string) => void;
  setAuthUsername: (value: string) => void;
  setAuthPassword: (value: string) => void; // pragma: allowlist secret
  setAuthToken: (value: string) => void;
  setCaCertificate: (value: string) => void;
  // OAuth setters
  setBearerToken: (value: string) => void;
  setCustomHeaders: (headers: CustomHeader[]) => void;
  setOAuthClientId: (value: string) => void;
  setOAuthClientSecret: (value: string) => void; // pragma: allowlist secret
  setOAuthTokenUrl: (value: string) => void;
  setOAuthGrantType: (value: string) => void;
  setOAuthIssuerUrl: (value: string) => void;
  setOAuthRedirectUri: (value: string) => void;
  setOAuthAuthorizationUrl: (value: string) => void;
  setOAuthScopes: (value: string) => void;
  setOAuthResource: (value: string) => void;
  setOAuthStoreTokens: (checked: boolean) => void;
  setOAuthAutoRefresh: (checked: boolean) => void;
  setOAuthUsername: (value: string) => void;
  setOAuthPassword: (value: string) => void; // pragma: allowlist secret
  setQueryParamName: (value: string) => void;
  setQueryParamApiKey: (value: string) => void; // pragma: allowlist secret

  // Field-level validation
  validateField: (field: keyof FormErrors, value: string) => void;

  // Actions
  resetForm: () => void;
  validateForm: () => boolean;
  handleSubmit: (
    event: FormEvent<HTMLFormElement>,
    onSuccess?: (response?: unknown) => void,
  ) => Promise<void>;
  getFormData: () => MCPServerFormData;
}

const initialState = {
  name: "",
  url: "",
  description: "",
  transport: "STREAMABLEHTTP" as TransportType,
  advancedOpen: false,
  visibility: "public" as Visibility,
  teamId: "",
  authType: "none" as AuthType,
  oneTimeAuth: false,
  passthroughHeaders: "",
  authUsername: "",
  authPassword: "", // pragma: allowlist secret
  authToken: "",
  caCertificate: "",
  bearerToken: "",
  customHeaders: [] as CustomHeader[],
  oauthClientId: "",
  oauthClientSecret: "", // pragma: allowlist secret
  oauthTokenUrl: "",
  oauthGrantType: "authorization_code",
  oauthIssuerUrl: "",
  oauthRedirectUri: "",
  oauthAuthorizationUrl: "",
  oauthScopes: "",
  oauthResource: "",
  oauthStoreTokens: true,
  oauthAutoRefresh: true,
  oauthUsername: "",
  oauthPassword: "", // pragma: allowlist secret
  queryParamName: "",
  queryParamApiKey: "", // pragma: allowlist secret
};

export function useMCPServerForm(
  gatewayId?: string,
  initialValues?: MCPServerFormInitialValues,
): UseMCPServerFormReturn {
  const intl = useIntl();
  const [name, setName] = useState(initialState.name);
  const [url, setUrl] = useState(initialState.url);
  const [description, setDescription] = useState(initialState.description);
  const [transport, setTransport] = useState<TransportType>(initialState.transport);
  const [advancedOpen, setAdvancedOpen] = useState(initialState.advancedOpen);
  const [visibility, setVisibility] = useState(initialState.visibility);
  const [teamId, setTeamId] = useState(initialState.teamId);
  const [authType, setAuthType] = useState<AuthType>(initialState.authType);
  const [oneTimeAuth, setOneTimeAuth] = useState(initialState.oneTimeAuth);
  const [passthroughHeaders, setPassthroughHeaders] = useState(initialState.passthroughHeaders);
  const [authUsername, setAuthUsername] = useState(initialState.authUsername);
  const [authPassword, setAuthPassword] = useState(initialState.authPassword);
  const [authToken, setAuthToken] = useState(initialState.authToken);
  const [caCertificate, setCaCertificate] = useState(initialState.caCertificate);
  const [bearerToken, setBearerToken] = useState(initialState.bearerToken);
  const [customHeaders, setCustomHeaders] = useState<CustomHeader[]>(initialState.customHeaders);
  const [oauthClientId, setOAuthClientId] = useState(initialState.oauthClientId);
  const [oauthClientSecret, setOAuthClientSecret] = useState(initialState.oauthClientSecret);
  const [oauthTokenUrl, setOAuthTokenUrl] = useState(initialState.oauthTokenUrl);
  const [oauthGrantType, setOAuthGrantType] = useState(initialState.oauthGrantType);
  const [oauthIssuerUrl, setOAuthIssuerUrl] = useState(initialState.oauthIssuerUrl);
  const [oauthRedirectUri, setOAuthRedirectUri] = useState(initialState.oauthRedirectUri);
  const [oauthAuthorizationUrl, setOAuthAuthorizationUrl] = useState(
    initialState.oauthAuthorizationUrl,
  );
  const [oauthScopes, setOAuthScopes] = useState(initialState.oauthScopes);
  const [oauthResource, setOAuthResource] = useState(initialState.oauthResource);
  const [oauthStoreTokens, setOAuthStoreTokens] = useState(initialState.oauthStoreTokens);
  const [oauthAutoRefresh, setOAuthAutoRefresh] = useState(initialState.oauthAutoRefresh);
  const [oauthUsername, setOAuthUsername] = useState(initialState.oauthUsername);
  const [oauthPassword, setOAuthPassword] = useState(initialState.oauthPassword);
  const [queryParamName, setQueryParamName] = useState(initialState.queryParamName);
  const [queryParamApiKey, setQueryParamApiKey] = useState(initialState.queryParamApiKey);
  const [errors, setErrors] = useState<FormErrors>({});

  const [oauthPending, setOAuthPending] = useState(false);
  const [discoveryPending, setDiscoveryPending] = useState(false);
  const [oauthNotification, setOAuthNotification] = useState<{
    type: "error";
    message: string;
  } | null>(null);
  const [fetchToolsNotification, setFetchToolsNotification] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  // Tracks gateway created during a failed OAuth attempt so retries reuse it instead of creating a duplicate.
  const [pendingOAuthGatewayId, setPendingOAuthGatewayId] = useState<string | undefined>(undefined);

  const isEditMode = Boolean(gatewayId);

  // Defaults oauthRedirectUri to this deployment's own /oauth/callback proxy
  // (server/src/routes/proxy/oauth-callback-url.ts) rather than leaving the
  // field unset. Unset relies on mcpgateway's own APP_DOMAIN-based default,
  // which only works when the gateway is independently browser-reachable —
  // not the case in a split deployment where only this web UI is
  // public-facing. Fetched (not derived from window.location.origin) for the
  // same reason redirect_uri stopped being guessed client-side in the first
  // place: behind a reverse proxy the browser's own address isn't reliably
  // this deployment's public one (see oauth-callback-url.ts).
  const oauthRedirectUriNeeded = authType === "oauth" && oauthGrantType === "authorization_code";

  const {
    data: defaultOAuthRedirectUri,
    isLoading: isOAuthRedirectUriLoading,
    error: oauthRedirectUriFetchError,
    refetch: retryOAuthRedirectUri,
  } = useQuery<{ redirectUri: string }>("/oauth/callback-url", {
    enabled: oauthRedirectUriNeeded,
  });

  useEffect(() => {
    // Only fills a genuinely empty field — a value already loaded from a
    // stored gateway (the effect below) or restored some other way always
    // wins, and this never overwrites it.
    if (defaultOAuthRedirectUri?.redirectUri && !oauthRedirectUri) {
      setOAuthRedirectUri(defaultOAuthRedirectUri.redirectUri);
    }
  }, [defaultOAuthRedirectUri, oauthRedirectUri]);

  // True while the field this deployment's own redirect_uri belongs in is
  // still empty for a reason the user hasn't chosen -- the fetch above is
  // in flight or failed. Submitting in that window would send redirect_uri:
  // undefined and silently fall back to mcpgateway's APP_DOMAIN default,
  // reintroducing the split-deployment failure this fetch exists to fix.
  const oauthRedirectUriUnresolved =
    oauthRedirectUriNeeded &&
    !oauthRedirectUri &&
    (isOAuthRedirectUriLoading || Boolean(oauthRedirectUriFetchError));

  // Fetch server data when in edit mode
  // API response uses camelCase outer keys (via alias_generator), but oauth_config dict stays snake_case
  const { data: serverData, error: serverFetchError } = useQuery<{
    name?: string;
    url?: string;
    description?: string;
    transport?: string;
    visibility?: string;
    teamId?: string;
    authType?: string;
    authUsername?: string;
    authPassword?: string;
    authToken?: string;
    authHeaders?: Array<{ key: string; value: string }>;
    authHeaderKey?: string;
    authHeaderValue?: string;
    authQueryParamKey?: string;
    authQueryParamValueMasked?: string;
    passthroughHeaders?: string[];
    oneTimeAuth?: boolean;
    caCertificate?: string;
    oauthConfig?: {
      grant_type?: string;
      client_id?: string;
      client_secret?: string;
      token_url?: string;
      issuer?: string;
      redirect_uri?: string;
      authorization_url?: string;
      scopes?: string | string[];
      resource?: string | string[];
      username?: string;
      password?: string;
      store_tokens?: boolean;
      auto_refresh?: boolean;
    };
  }>(`/v1/mcp-servers/${gatewayId}`, {
    enabled: Boolean(gatewayId),
  });

  // Populate form when server data is loaded
  useEffect(() => {
    if (serverData && gatewayId) {
      // Basic fields
      setName(serverData.name || "");
      setUrl(serverData.url || "");
      setDescription(serverData.description || "");
      setTransport((serverData.transport as TransportType) || "STREAMABLEHTTP");
      setVisibility((serverData.visibility as Visibility) || "public");
      if (serverData.teamId) setTeamId(serverData.teamId);

      // Auth fields — open advanced panel when any auth is configured
      if (serverData.authType) {
        setAuthType(AUTH_TYPE_FROM_API[serverData.authType] ?? (serverData.authType as AuthType));
        setAdvancedOpen(true);
      }
      if (serverData.authUsername) setAuthUsername(serverData.authUsername);
      if (serverData.authPassword) setAuthPassword(serverData.authPassword);
      // bearer token: API returns authToken, which maps to the bearer token UI field
      if (serverData.authToken) setBearerToken(serverData.authToken);
      // custom headers: show existing headers (values will be masked by the server).
      // The getFormData() filter skips masked values so unchanged headers are never sent back.
      if (serverData.authHeaders && serverData.authHeaders.length > 0) {
        setCustomHeaders(
          serverData.authHeaders.map((h, i) => ({ id: String(i + 1), key: h.key, value: h.value })),
        );
      } else if (serverData.authHeaderKey) {
        setCustomHeaders([
          { id: "1", key: serverData.authHeaderKey, value: serverData.authHeaderValue || "" },
        ]);
      }
      // query param auth
      if (serverData.authQueryParamKey) setQueryParamName(serverData.authQueryParamKey);
      if (serverData.authQueryParamValueMasked)
        setQueryParamApiKey(serverData.authQueryParamValueMasked);

      // Advanced settings
      if (serverData.passthroughHeaders && Array.isArray(serverData.passthroughHeaders)) {
        setPassthroughHeaders(serverData.passthroughHeaders.join(", "));
      }
      if (serverData.oneTimeAuth !== undefined) setOneTimeAuth(serverData.oneTimeAuth);
      if (serverData.caCertificate) setCaCertificate(serverData.caCertificate);

      // OAuth config — outer key is camelCase (oauthConfig), inner dict keys are snake_case
      if (serverData.oauthConfig) {
        const oauthConfig = serverData.oauthConfig;
        if (oauthConfig.grant_type) setOAuthGrantType(oauthConfig.grant_type);
        if (oauthConfig.client_id) setOAuthClientId(oauthConfig.client_id);
        if (oauthConfig.client_secret) setOAuthClientSecret(oauthConfig.client_secret);
        if (oauthConfig.token_url) setOAuthTokenUrl(oauthConfig.token_url);
        if (oauthConfig.issuer) setOAuthIssuerUrl(oauthConfig.issuer);
        if (oauthConfig.redirect_uri) setOAuthRedirectUri(oauthConfig.redirect_uri);
        if (oauthConfig.authorization_url) setOAuthAuthorizationUrl(oauthConfig.authorization_url);
        if (oauthConfig.scopes) {
          setOAuthScopes(
            Array.isArray(oauthConfig.scopes) ? oauthConfig.scopes.join(" ") : oauthConfig.scopes,
          );
        }
        if (oauthConfig.resource) {
          setOAuthResource(
            Array.isArray(oauthConfig.resource)
              ? oauthConfig.resource.join("\n")
              : oauthConfig.resource,
          );
        }
        if (oauthConfig.username) setOAuthUsername(oauthConfig.username);
        if (oauthConfig.password) setOAuthPassword(oauthConfig.password);
        setOAuthStoreTokens(Boolean(oauthConfig.store_tokens));
        setOAuthAutoRefresh(Boolean(oauthConfig.auto_refresh));
      }
    }
  }, [serverData, gatewayId]);

  // Seeds a freshly-opened create-mode form from caller-supplied defaults (e.g. a
  // picked Quick Add catalog entry). Runs once per new initialValues reference —
  // the caller is expected to hand in a new object only when a fresh pick is made,
  // not on every render. Edit mode owns its own prefill via the effect above.
  useEffect(() => {
    if (!initialValues || gatewayId) return;
    if (initialValues.name !== undefined) setName(initialValues.name);
    if (initialValues.url !== undefined) setUrl(initialValues.url);
    if (initialValues.description !== undefined) setDescription(initialValues.description);
    if (initialValues.transport !== undefined) setTransport(initialValues.transport);
  }, [initialValues, gatewayId]);

  // Use useQuery for POST request to create MCP gateway
  const { execute: createGateway, isLoading: isCreating } = useQuery<unknown, MCPServerFormData>(
    "/v1/mcp-servers",
    {
      method: "POST",
      enabled: false, // Don't execute immediately
    },
  );

  // handleSubmit guards against a missing gatewayId before calling updateGateway,
  // so this URL is only ever used when gatewayId is defined.
  const { execute: updateGateway, isLoading: isUpdating } = useQuery<unknown, MCPServerFormData>(
    `/v1/mcp-servers/${gatewayId}`,
    {
      method: "PUT",
      enabled: false, // Don't execute immediately
    },
  );

  const clearOAuthNotification = useCallback(() => setOAuthNotification(null), []);
  const clearFetchToolsNotification = useCallback(() => setFetchToolsNotification(null), []);

  const isSubmitting = isCreating || isUpdating;

  const getFormData = useCallback((): MCPServerFormData => {
    // Convert passthroughHeaders string to array
    const headersArray = passthroughHeaders
      .split(",")
      .map((h) => h.trim())
      .filter((h) => h.length > 0);

    let oauthConfig: z.infer<typeof oauthConfigSchema> | undefined;
    if (authType === "oauth") {
      const scopesArray = oauthScopes ? oauthScopes.split(/\s+/).filter(Boolean) : undefined;
      const resourceValues = oauthResource
        .split(/\r?\n/)
        .map((value) => sanitizeUrl(value, 2000))
        .filter(Boolean);
      const base = {
        issuer: oauthIssuerUrl || undefined,
        scopes: scopesArray,
        resource:
          resourceValues.length === 0
            ? undefined
            : resourceValues.length === 1
              ? resourceValues[0]
              : resourceValues,
        store_tokens: oauthStoreTokens,
        auto_refresh: oauthAutoRefresh,
      };

      if (oauthGrantType === "client_credentials") {
        oauthConfig = {
          ...base,
          grant_type: "client_credentials",
          client_id: oauthClientId || undefined,
          client_secret: oauthClientSecret || undefined, // pragma: allowlist secret
          token_url: oauthTokenUrl || undefined,
        };
      } else if (oauthGrantType === "authorization_code") {
        oauthConfig = {
          ...base,
          grant_type: "authorization_code",
          client_id: oauthClientId || undefined,
          client_secret: oauthClientSecret || undefined, // pragma: allowlist secret
          token_url: oauthTokenUrl || undefined,
          authorization_url: oauthAuthorizationUrl || undefined,
          redirect_uri: oauthRedirectUri || undefined,
        };
      } else if (oauthGrantType === "password") {
        oauthConfig = {
          ...base,
          grant_type: "password",
          client_id: oauthClientId || undefined,
          client_secret: oauthClientSecret || undefined, // pragma: allowlist secret
          token_url: oauthTokenUrl || undefined,
          username: oauthUsername || undefined,
          password: oauthPassword || undefined, // pragma: allowlist secret
        };
      }
    }

    return {
      name,
      url,
      description: description || undefined,
      transport,
      passthroughHeaders: headersArray.length > 0 ? headersArray : undefined,
      authType: AUTH_TYPE_TO_API[authType],
      authUsername: authType === "basic" ? authUsername || undefined : undefined,
      authPassword: authType === "basic" ? authPassword || undefined : undefined, // pragma: allowlist secret
      authToken: authType === "bearer" ? bearerToken || undefined : undefined,
      auth_headers: (() => {
        if (authType !== "custom") return undefined;
        const headers = customHeaders
          .filter((h) => h.key)
          .map((h) => ({ key: h.key, value: h.value }));
        return headers.length > 0 ? headers : undefined;
      })(),
      auth_query_param_key: authType === "query" ? queryParamName || undefined : undefined,
      auth_query_param_value: authType === "query" ? queryParamApiKey || undefined : undefined,
      oneTimeAuth: oneTimeAuth || undefined, // pragma: allowlist secret
      visibility: visibility || undefined,
      teamId: visibility === "team" ? teamId || undefined : undefined,
      caCertificate: caCertificate || undefined,
      oauth_config: oauthConfig,
    };
  }, [
    name,
    url,
    description,
    transport,
    passthroughHeaders,
    authType,
    authUsername,
    authPassword,
    bearerToken,
    customHeaders,
    queryParamName,
    queryParamApiKey,
    oneTimeAuth,
    visibility,
    teamId,
    caCertificate,
    oauthGrantType,
    oauthClientId,
    oauthClientSecret,
    oauthTokenUrl,
    oauthIssuerUrl,
    oauthRedirectUri,
    oauthAuthorizationUrl,
    oauthScopes,
    oauthResource,
    oauthStoreTokens,
    oauthAutoRefresh,
    oauthUsername,
    oauthPassword,
  ]);

  const validateField = useCallback((field: keyof FormErrors, value: string) => {
    try {
      const fieldSchema =
        mcpServerFormObjectSchema.shape[field as keyof typeof mcpServerFormObjectSchema.shape];
      if (fieldSchema) {
        // passthroughHeaders is stored as a comma-separated string in form state
        // but the Zod schema expects an array; convert before validating
        const parseValue =
          field === "passthroughHeaders"
            ? value
                .split(",")
                .map((h) => h.trim())
                .filter((h) => h.length > 0)
            : value;
        fieldSchema.parse(parseValue);
        setErrors((prev) => {
          const newErrors = { ...prev };
          delete newErrors[field];
          return newErrors;
        });
      }
    } catch (error) {
      if (error instanceof z.ZodError) {
        setErrors((prev) => ({
          ...prev,
          [field]: error.issues[0]?.message || "Invalid value",
        }));
      }
    }
  }, []);

  const validateForm = useCallback((): boolean => {
    try {
      const formData = getFormData();
      mcpServerFormSchema.parse(formData);
      setErrors({});
      return true;
    } catch (error) {
      if (error instanceof z.ZodError) {
        const newErrors: FormErrors = {};
        error.issues.forEach((issue) => {
          const path = issue.path.includes("resource")
            ? "oauthResource"
            : (issue.path[0] as keyof FormErrors);
          newErrors[path] = issue.message;
        });
        setErrors(newErrors);
      }
      return false;
    }
  }, [getFormData]);

  const resetForm = useCallback(() => {
    setName(initialState.name);
    setUrl(initialState.url);
    setDescription(initialState.description);
    setTransport(initialState.transport);
    setAdvancedOpen(initialState.advancedOpen);
    setVisibility(initialState.visibility);
    setTeamId(initialState.teamId);
    setAuthType(initialState.authType);
    setOneTimeAuth(initialState.oneTimeAuth);
    setPassthroughHeaders(initialState.passthroughHeaders);
    setAuthUsername(initialState.authUsername);
    setAuthPassword(initialState.authPassword);
    setAuthToken(initialState.authToken);
    setCaCertificate(initialState.caCertificate);
    setBearerToken(initialState.bearerToken);
    setCustomHeaders(initialState.customHeaders);
    setOAuthClientId(initialState.oauthClientId);
    setOAuthClientSecret(initialState.oauthClientSecret);
    setOAuthTokenUrl(initialState.oauthTokenUrl);
    setOAuthGrantType(initialState.oauthGrantType);
    setOAuthIssuerUrl(initialState.oauthIssuerUrl);
    setOAuthRedirectUri(initialState.oauthRedirectUri);
    setOAuthAuthorizationUrl(initialState.oauthAuthorizationUrl);
    setOAuthScopes(initialState.oauthScopes);
    setOAuthResource(initialState.oauthResource);
    setOAuthStoreTokens(initialState.oauthStoreTokens);
    setOAuthAutoRefresh(initialState.oauthAutoRefresh);
    setOAuthUsername(initialState.oauthUsername);
    setOAuthPassword(initialState.oauthPassword);
    setQueryParamName(initialState.queryParamName);
    setQueryParamApiKey(initialState.queryParamApiKey);
    setErrors({});
    setPendingOAuthGatewayId(undefined);
  }, []);

  // Handles the OAuth popup flow after a gateway has been saved.
  // Keep the form pending until authorization and component discovery finish.
  const handleOAuthFlow = useCallback(
    async (
      responseGatewayId: string,
      response: unknown,
      onSuccess?: (response?: unknown) => void,
    ) => {
      setOAuthPending(true);
      setOAuthNotification(null);
      setFetchToolsNotification(null);
      try {
        await serversApi.triggerOAuthAuthorization(responseGatewayId);

        setDiscoveryPending(true);

        // Auto-activate the gateway after successful OAuth authorization
        try {
          await serversApi.toggleEnabled(responseGatewayId, true);
        } catch (activateError) {
          // TODO: raise a toast notification for this error when the toast component is implemented
          console.error("Failed to activate gateway after OAuth:", sanitizeError(activateError)); // pragma: allowlist secret
          // Don't fail the OAuth flow if activation fails - user can manually activate later
        }

        // Keep discovery feedback available even when edit completion unmounts the form.
        let discoveryNotification: { type: "success" | "error"; message: string };
        try {
          const fetchResult = await serversApi.fetchToolsAfterOAuth(responseGatewayId);
          const reason = fetchResult.message?.trim();
          discoveryNotification = {
            type: fetchResult.success ? "success" : "error",
            message: intl.formatMessage(
              {
                id: fetchResult.success
                  ? "mcpServer.form.discovery.success"
                  : reason
                    ? "mcpServer.form.discovery.failureReason"
                    : "mcpServer.form.discovery.failure",
              },
              { reason },
            ),
          };
        } catch (fetchError) {
          const reason = parseApiError(fetchError, "");
          discoveryNotification = {
            type: "error",
            message: intl.formatMessage(
              {
                id: reason
                  ? "mcpServer.form.discovery.failureReason"
                  : "mcpServer.form.discovery.failure",
              },
              { reason },
            ),
          };
        }
        setFetchToolsNotification(discoveryNotification);
        if (isEditMode && discoveryNotification.type === "error") {
          toast.error(discoveryNotification.message);
        }

        // The expose step mounts after discovery, so its initial queries see the new components.
        onSuccess?.(response);
        resetForm();
      } catch (oauthError) {
        if (oauthError instanceof OAuthCancelledError) return;
        setOAuthNotification({
          type: "error",
          message:
            oauthError instanceof OAuthAuthorizationError
              ? oauthAuthorizationErrorMessage(intl, oauthError, "setup")
              : intl.formatMessage({
                  id:
                    oauthError instanceof OAuthPopupBlockedError
                      ? "mcpServer.catalog.oauth.popupBlocked"
                      : "mcpServer.catalog.oauth.authorizationError",
                }),
        });
        // Do not call onSuccess — leave the form open so the user can see the error.
      } finally {
        setOAuthPending(false);
        setDiscoveryPending(false);
      }
    },
    [intl, isEditMode, resetForm],
  );

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>, onSuccess?: (response?: unknown) => void) => {
      event.preventDefault();

      // Backstop for the isValid gate the submit button already applies --
      // an implicit form submit (Enter in a text field) isn't blocked by a
      // disabled button, and this field going empty here would silently
      // fall back to mcpgateway's APP_DOMAIN default (see
      // oauthRedirectUriUnresolved above).
      if (oauthRedirectUriUnresolved) {
        setErrors({
          submit: "Still determining this deployment's OAuth redirect URI. Please try again.",
        });
        return;
      }

      const formValid = validateForm();

      if (formValid) {
        try {
          const formData = getFormData();

          // Call the appropriate API based on mode (create or update)
          let responseGatewayId: string | undefined;
          let response: unknown;
          if (isEditMode) {
            if (!gatewayId) {
              setErrors({ submit: "Cannot update: gateway ID is missing." });
              return;
            }
            response = await updateGateway(formData);
            responseGatewayId = gatewayId;
          } else if (authType === "oauth" && pendingOAuthGatewayId) {
            // Reuse the gateway created in a previous OAuth attempt to avoid duplicates.
            responseGatewayId = pendingOAuthGatewayId;
            // Create a response object with the pending gateway ID so the expose step works
            response = { id: pendingOAuthGatewayId };
          } else {
            response = await createGateway(formData);
            // Extract gateway ID from response
            responseGatewayId = (response as { id?: string })?.id;
            if (authType === "oauth" && responseGatewayId) {
              setPendingOAuthGatewayId(responseGatewayId);
            }
          }

          if (authType === "oauth" && responseGatewayId) {
            await handleOAuthFlow(responseGatewayId, response, onSuccess);
          } else {
            if (onSuccess) {
              onSuccess(response);
            }
            resetForm();
          }
        } catch (error) {
          const action = isEditMode ? "update" : "create";
          setErrors({
            submit: parseApiError(error, `Failed to ${action} MCP gateway. Please try again.`),
          });
        }
      }
    },
    [
      validateForm,
      getFormData,
      createGateway,
      updateGateway,
      resetForm,
      isEditMode,
      gatewayId,
      authType,
      pendingOAuthGatewayId,
      handleOAuthFlow,
      oauthRedirectUriUnresolved,
    ],
  );

  const isValid = useMemo(() => {
    if (!name.trim() || !url.trim()) return false;
    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    } catch {
      return false;
    }
    if (authType === "oauth" && oauthGrantType === "password") {
      if (!oauthUsername.trim()) return false;
      if (!oauthPassword.trim()) return false;
    }
    // Require teamId when visibility is "team"
    if (visibility === "team" && (!teamId || !teamId.trim())) {
      return false;
    }
    if (oauthRedirectUriUnresolved) return false;
    return true;
  }, [
    name,
    url,
    authType,
    oauthGrantType,
    oauthUsername,
    oauthPassword,
    visibility,
    teamId,
    oauthRedirectUriUnresolved,
  ]);

  return {
    // State
    fetchError: serverFetchError?.message,
    name,
    url,
    description,
    transport,
    advancedOpen,
    visibility,
    teamId,
    initialTeamId: serverData?.teamId,
    authType,
    oneTimeAuth,
    passthroughHeaders,
    authUsername,
    authPassword,
    authToken,
    caCertificate,
    bearerToken,
    customHeaders,
    oauthClientId,
    oauthClientSecret,
    oauthTokenUrl,
    oauthGrantType,
    oauthIssuerUrl,
    oauthRedirectUri,
    oauthAuthorizationUrl,
    oauthScopes,
    oauthResource,
    oauthStoreTokens,
    oauthAutoRefresh,
    oauthUsername,
    oauthPassword,
    queryParamName,
    queryParamApiKey,
    errors,
    isValid,
    isSubmitting,
    oauthPending,
    discoveryPending,
    oauthNotification,
    clearOAuthNotification,
    fetchToolsNotification,
    clearFetchToolsNotification,
    isOAuthRedirectUriLoading,
    oauthRedirectUriError: oauthRedirectUriFetchError?.message,
    retryOAuthRedirectUri,

    // Setters
    setName,
    setUrl,
    setDescription,
    setTransport,
    setAdvancedOpen,
    setVisibility,
    setTeamId,
    setAuthType,
    setOneTimeAuth,
    setPassthroughHeaders,
    setAuthUsername,
    setAuthPassword,
    setAuthToken,
    setCaCertificate,
    setBearerToken,
    setCustomHeaders,
    setOAuthClientId,
    setOAuthClientSecret,
    setOAuthTokenUrl,
    setOAuthGrantType,
    setOAuthIssuerUrl,
    setOAuthRedirectUri,
    setOAuthAuthorizationUrl,
    setOAuthScopes,
    setOAuthResource,
    setOAuthStoreTokens,
    setOAuthAutoRefresh,
    setOAuthUsername,
    setOAuthPassword,
    setQueryParamName,
    setQueryParamApiKey,

    // Actions
    resetForm,
    validateForm,
    validateField,
    handleSubmit,
    getFormData,
  };
}
