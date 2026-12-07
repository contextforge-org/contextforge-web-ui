import { useCallback, useState, type ReactNode } from "react";
import { useIntl } from "react-intl";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { InlineNotification } from "@/components/ui/inline-notification";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MCPIcon } from "@/components/icons/MCPIcon";
import { AdvancedSettings } from "@/components/mcp-servers/AdvancedSettings";
import { QuickAddServerDialog } from "@/components/mcp-servers/QuickAddServerDialog";
import { MCPServerMetadataProbe } from "@/components/mcp-servers/MCPServerMetadataProbe";
import { ExposeComponentsForm } from "@/components/gateways/ExposeComponentsForm";
import { useRouter } from "@/router";
import {
  useMCPServerForm,
  type MCPServerFormInitialValues,
  type TransportType,
} from "@/hooks/useMCPServerForm";
import type { CatalogServer } from "@/generated/types";

// QuickAddServerDialog only surfaces entries with SSE, STREAMABLEHTTP, or no
// transport set, so anything else here defaults to STREAMABLEHTTP.
function mapCatalogTransport(transport: string | null | undefined): TransportType {
  return transport === "SSE" ? "SSE" : "STREAMABLEHTTP";
}

interface MCPServerFormProps {
  isOpen: boolean;
  onToggle: () => void;
  serverId?: string;
  onSuccess?: () => void;
}

interface CreatedGatewayInfo {
  id: string;
  name: string;
}

export function MCPServerForm({ isOpen, onToggle, serverId, onSuccess }: MCPServerFormProps) {
  const intl = useIntl();
  const { navigate } = useRouter();
  const [createdGateway, setCreatedGateway] = useState<CreatedGatewayInfo | null>(null);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [prefill, setPrefill] = useState<MCPServerFormInitialValues | undefined>();
  const {
    fetchError,
    name,
    url,
    description,
    transport,
    advancedOpen,
    visibility,
    teamId,
    initialTeamId,
    authType,
    oneTimeAuth,
    passthroughHeaders,
    authUsername,
    authPassword,
    errors,
    isValid,
    isSubmitting,
    oauthPending,
    discoveryPending,
    oauthNotification,
    clearOAuthNotification,
    fetchToolsNotification,
    clearFetchToolsNotification,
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
    handleSubmit,
    bearerToken,
    setBearerToken,
    customHeaders,
    setCustomHeaders,
    oauthClientId,
    setOAuthClientId,
    oauthClientSecret,
    setOAuthClientSecret,
    oauthTokenUrl,
    setOAuthTokenUrl,
    oauthGrantType,
    setOAuthGrantType,
    oauthIssuerUrl,
    setOAuthIssuerUrl,
    oauthRedirectUri,
    isOAuthRedirectUriLoading,
    oauthRedirectUriError,
    retryOAuthRedirectUri,
    oauthAuthorizationUrl,
    setOAuthAuthorizationUrl,
    oauthScopes,
    setOAuthScopes,
    oauthResource,
    setOAuthResource,
    oauthStoreTokens,
    setOAuthStoreTokens,
    oauthAutoRefresh,
    setOAuthAutoRefresh,
    oauthUsername,
    setOAuthUsername,
    oauthPassword,
    setOAuthPassword,
    queryParamName,
    setQueryParamName,
    queryParamApiKey,
    setQueryParamApiKey,
  } = useMCPServerForm(serverId, prefill);

  const handleCancel = () => {
    setCreatedGateway(null);
    onToggle();
  };

  const handleQuickAddSelect = useCallback((server: CatalogServer) => {
    setPrefill({
      name: server.name,
      url: server.url,
      description: server.description,
      transport: mapCatalogTransport(server.transport),
    });
    setQuickAddOpen(false);
  }, []);

  const handleBrowseCatalog = useCallback(() => {
    setQuickAddOpen(false);
    onToggle();
    navigate("/app/server-catalog");
  }, [onToggle, navigate]);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    handleSubmit(event, (response) => {
      // After successful creation, show the expose components form
      if (!serverId && response) {
        const gatewayId = (response as { id?: string })?.id;
        if (!gatewayId) {
          // Gateway ID is missing - this should not happen, but guard against it
          console.error("Gateway created but ID is missing from response");
          onToggle();
          return;
        }
        const gatewayInfo: CreatedGatewayInfo = {
          id: gatewayId,
          name: name,
        };
        setCreatedGateway(gatewayInfo);
      } else {
        // For edit mode, just close the form
        if (onSuccess) {
          onSuccess();
        } else {
          onToggle();
        }
      }
    });
  };

  if (!isOpen) return null;

  // Show expose components form after successful creation
  if (createdGateway) {
    return (
      <ExposeComponentsForm
        gatewayId={createdGateway.id}
        gatewayName={createdGateway.name}
        visibility={visibility}
        teamId={teamId}
        fetchToolsNotification={fetchToolsNotification}
        clearFetchToolsNotification={clearFetchToolsNotification}
      />
    );
  }

  return (
    <>
      <div className="mx-auto mt-6 w-full max-w-3xl rounded-xl border border-neutral-200 bg-inherit p-0 shadow-[0_12px_40px_rgba(15,23,42,0.12)] dark:border-neutral-800">
        <div className="flex flex-col gap-8 p-6 sm:p-8">
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-sm bg-orange-500 text-neutral-950 shadow-sm">
                <MCPIcon className="h-4 w-4" />
              </div>
              <h2 className="text-lg font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
                {intl.formatMessage({
                  id: serverId ? "mcpServer.form.editTitle" : "mcpServer.form.connectTitle",
                })}
              </h2>
            </div>

            <p className="text-sm leading-6 text-neutral-600 dark:text-neutral-400">
              {intl.formatMessage(
                { id: "mcpServer.form.intro" },
                {
                  catalog: (chunks: ReactNode) => (
                    <Button
                      type="button"
                      variant="link"
                      onClick={() => {
                        if (serverId) {
                          onToggle();
                          navigate("/app/server-catalog");
                        } else {
                          setQuickAddOpen(true);
                        }
                      }}
                      className="inline h-auto p-0 font-medium text-cyan-700 decoration-cyan-300 underline-offset-4 transition hover:text-cyan-800 hover:no-underline dark:text-cyan-400 dark:decoration-cyan-700 dark:hover:text-cyan-300"
                    >
                      {chunks}
                    </Button>
                  ),
                },
              )}
            </p>
          </div>

          {fetchError && serverId && (
            <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3">
              <p className="text-sm text-destructive">
                {intl.formatMessage({ id: "mcpServer.form.fetchError" }, { error: fetchError })}
              </p>
            </div>
          )}

          <form className="space-y-6" onSubmit={onSubmit}>
            <div className="space-y-3">
              <Label className="text-neutral-950 dark:text-white">
                {intl.formatMessage({ id: "mcpServer.form.transportLabel" })}
              </Label>
              <div
                role="radiogroup"
                aria-label={intl.formatMessage({ id: "mcpServer.form.transportLabel" })}
                className="flex gap-2 rounded-md bg-neutral-100 p-1 dark:bg-neutral-800"
              >
                {(["STREAMABLEHTTP", "SSE"] as TransportType[]).map((type) => {
                  const label = type === "STREAMABLEHTTP" ? "Streamable HTTP" : "SSE";
                  return (
                    <div key={type} className="flex-1">
                      <input
                        type="radio"
                        id={`transport-${type}`}
                        name="transport"
                        value={type}
                        checked={transport === type}
                        onChange={(e) => setTransport(e.target.value as TransportType)}
                        className="sr-only peer"
                      />
                      <label
                        htmlFor={`transport-${type}`}
                        className="flex cursor-pointer items-center justify-center rounded-md px-4 py-2 text-sm font-medium text-neutral-500 transition hover:bg-neutral-200 hover:text-neutral-700 peer-checked:bg-neutral-800 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 dark:text-neutral-400 dark:hover:bg-neutral-900 dark:hover:text-neutral-300 dark:peer-checked:bg-neutral-950 dark:peer-checked:text-white"
                      >
                        {label}
                      </label>
                    </div>
                  );
                })}
              </div>
            </div>

            <Field
              id="server-name"
              required
              error={errors.name}
              labelProps={{
                className:
                  "inline-flex items-center gap-0.5 text-neutral-900 dark:text-neutral-100",
              }}
              label={intl.formatMessage({ id: "mcpServer.form.nameLabel" })}
            >
              {(controlProps) => (
                <Input
                  {...controlProps}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={intl.formatMessage({ id: "mcpServer.form.namePlaceholder" })}
                  className="rounded-md border-neutral-300 px-4 text-sm text-neutral-900 shadow-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-0 placeholder:text-neutral-400 dark:border-neutral-700 dark:text-neutral-100 dark:placeholder:text-neutral-500"
                />
              )}
            </Field>

            {/* The old label carried a decorative STATUS_ICON.info with no
                tooltip/title content, so there's nothing to restore via
                Field's `info` prop. */}
            <Field
              id="server-url"
              required
              error={errors.url}
              labelProps={{
                className:
                  "inline-flex items-center gap-0.5 text-neutral-900 dark:text-neutral-100",
              }}
              label={intl.formatMessage({ id: "mcpServer.form.urlLabel" })}
            >
              {(controlProps) => (
                <Input
                  {...controlProps}
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder={intl.formatMessage({ id: "mcpServer.form.urlPlaceholder" })}
                  className="rounded-md border-neutral-300 px-4 text-sm text-neutral-900 shadow-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-0 placeholder:text-neutral-400 dark:border-neutral-700 dark:text-neutral-100 dark:placeholder:text-neutral-500"
                />
              )}
            </Field>

            <MCPServerMetadataProbe
              serverUrl={url}
              name={name}
              description={description}
              onNameChange={setName}
              onDescriptionChange={setDescription}
            />

            <div className="space-y-1">
              <label htmlFor="server-description" className="sr-only">
                {intl.formatMessage({ id: "mcpServer.form.descriptionLabel" })}
              </label>
              <Textarea
                id="server-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder={intl.formatMessage({ id: "mcpServer.form.descriptionPlaceholder" })}
                className="min-h-28 focus-visible:ring-1 focus-visible:ring-offset-0"
                aria-invalid={!!errors.description}
                aria-describedby={errors.description ? "description-error" : undefined}
              />
              {errors.description && (
                <p id="description-error" className="text-sm text-destructive">
                  {errors.description}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-5 pt-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setAdvancedOpen((current) => !current)}
                className="inline-flex w-full items-center gap-2 rounded-md border border-neutral-200 px-3 py-2 text-sm font-medium text-neutral-600 transition hover:text-neutral-950 dark:border-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-300"
                aria-expanded={advancedOpen}
              >
                <ChevronDown className={`h-4 w-4 transition ${advancedOpen ? "rotate-180" : ""}`} />
                {intl.formatMessage({ id: "mcpServer.form.advancedSettings" })}
              </Button>

              {advancedOpen && (
                <AdvancedSettings
                  visibility={visibility}
                  onVisibilityChange={setVisibility}
                  teamId={teamId}
                  onTeamIdChange={setTeamId}
                  teamError={errors.teamId}
                  initialTeamId={initialTeamId}
                  authType={authType}
                  onAuthTypeChange={setAuthType}
                  basicAuthUsername={authUsername}
                  basicAuthPassword={authPassword}
                  onBasicAuthUsernameChange={setAuthUsername}
                  onBasicAuthPasswordChange={setAuthPassword}
                  bearerToken={bearerToken}
                  onBearerTokenChange={setBearerToken}
                  customHeaders={customHeaders}
                  onCustomHeadersChange={setCustomHeaders}
                  oauthClientId={oauthClientId}
                  oauthClientSecret={oauthClientSecret}
                  oauthTokenUrl={oauthTokenUrl}
                  oauthGrantType={oauthGrantType}
                  oauthIssuerUrl={oauthIssuerUrl}
                  oauthRedirectUri={oauthRedirectUri}
                  isOAuthRedirectUriLoading={isOAuthRedirectUriLoading}
                  oauthRedirectUriError={oauthRedirectUriError}
                  onRetryOAuthRedirectUri={() => {
                    // useQuery's execute() rejects on failure in addition to
                    // setting its own error state (which this component
                    // reads back as oauthRedirectUriError) -- swallow the
                    // rejection here so a repeat failure doesn't surface as
                    // an unhandled promise rejection.
                    retryOAuthRedirectUri().catch(() => {});
                  }}
                  oauthAuthorizationUrl={oauthAuthorizationUrl}
                  oauthScopes={oauthScopes}
                  oauthResource={oauthResource}
                  oauthStoreTokens={oauthStoreTokens}
                  oauthAutoRefresh={oauthAutoRefresh}
                  oauthUsername={oauthUsername}
                  oauthPassword={oauthPassword}
                  onOAuthClientIdChange={setOAuthClientId}
                  onOAuthClientSecretChange={setOAuthClientSecret}
                  onOAuthTokenUrlChange={setOAuthTokenUrl}
                  onOAuthGrantTypeChange={setOAuthGrantType}
                  onOAuthIssuerUrlChange={setOAuthIssuerUrl}
                  onOAuthAuthorizationUrlChange={setOAuthAuthorizationUrl}
                  onOAuthScopesChange={setOAuthScopes}
                  onOAuthResourceChange={setOAuthResource}
                  onOAuthStoreTokensChange={setOAuthStoreTokens}
                  onOAuthAutoRefreshChange={setOAuthAutoRefresh}
                  onOAuthUsernameChange={setOAuthUsername}
                  onOAuthPasswordChange={setOAuthPassword}
                  queryParamName={queryParamName}
                  queryParamApiKey={queryParamApiKey}
                  onQueryParamNameChange={setQueryParamName}
                  onQueryParamApiKeyChange={setQueryParamApiKey}
                  oneTimeAuth={oneTimeAuth}
                  onOneTimeAuthChange={setOneTimeAuth}
                  passthroughHeaders={passthroughHeaders}
                  onPassthroughHeadersChange={setPassthroughHeaders}
                  onCACertificateFilesSelected={() => {
                    // CA certificate file selection handled by AdvancedSettings
                  }}
                  oauthErrors={{
                    username: errors.oauthUsername,
                    password: errors.oauthPassword, // pragma: allowlist secret
                    resource: errors.oauthResource,
                  }}
                />
              )}

              {errors.submit && (
                <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3">
                  <p className="text-sm text-destructive">{errors.submit}</p>
                </div>
              )}

              {oauthPending && (
                <div
                  role="status"
                  className="rounded-md border border-blue-200 bg-blue-50 p-3 dark:border-blue-900/50 dark:bg-blue-950/50"
                >
                  <p className="text-sm text-blue-700 dark:text-blue-300">
                    {intl.formatMessage({
                      id: discoveryPending
                        ? "mcpServer.form.discovery.pending"
                        : "mcpServer.form.oauthPending",
                    })}
                  </p>
                </div>
              )}

              {oauthNotification && (
                <InlineNotification
                  type={oauthNotification.type}
                  message={oauthNotification.message}
                  onDismiss={clearOAuthNotification}
                  dismissLabel={intl.formatMessage({ id: "mcpServer.form.dismissOAuth" })}
                />
              )}

              {fetchToolsNotification && (
                <InlineNotification
                  type={fetchToolsNotification.type}
                  message={fetchToolsNotification.message}
                  onDismiss={clearFetchToolsNotification}
                  dismissLabel={intl.formatMessage({ id: "mcpServer.form.dismissFetchTools" })}
                />
              )}

              <div className="flex items-center justify-end gap-3 pt-6">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => handleCancel()}
                  disabled={isSubmitting || oauthPending}
                  className="h-10 rounded-md px-3 text-sm font-medium text-neutral-700 hover:bg-neutral-100 hover:text-neutral-950 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                >
                  {intl.formatMessage({ id: "common.button.cancel" })}
                </Button>
                <Button
                  type="submit"
                  disabled={!isValid || isSubmitting || oauthPending}
                  className="h-10 rounded-md bg-neutral-950 px-4 text-sm font-medium text-white hover:enabled:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-950 dark:hover:enabled:bg-neutral-200"
                >
                  {intl.formatMessage({
                    id: isSubmitting
                      ? "mcpServer.form.connecting"
                      : discoveryPending
                        ? "mcpServer.form.discovery.pending"
                        : oauthPending
                          ? "mcpServer.form.waitingOAuth"
                          : serverId
                            ? "mcpServer.form.saveChanges"
                            : "mcpServer.form.connectServer",
                  })}
                </Button>
              </div>
            </div>
          </form>
        </div>
      </div>

      <QuickAddServerDialog
        open={quickAddOpen}
        onOpenChange={setQuickAddOpen}
        onSelect={handleQuickAddSelect}
        onBrowseCatalog={handleBrowseCatalog}
      />
    </>
  );
}
