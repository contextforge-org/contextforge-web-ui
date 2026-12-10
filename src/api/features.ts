/**
 * Deployment feature flags API service.
 *
 * Wraps `GET /v1/auth/email/me`, which any authenticated user may read. The
 * response also carries the caller's profile; the UI takes that from the BFF's
 * `/auth/session` instead, so only the flags are read here.
 */

import { api } from "./client";
import type { CurrentUserResponse, FeatureFlags } from "../generated/types";

export const featuresApi = {
  /** Read the deployment's feature flags. */
  get: async (params?: { signal?: AbortSignal }): Promise<FeatureFlags> => {
    const response = await api.get<CurrentUserResponse>(
      "/v1/auth/email/me",
      undefined,
      params?.signal,
    );
    return response.features;
  },
};
