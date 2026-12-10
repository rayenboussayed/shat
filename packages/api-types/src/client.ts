import createClient, { type Client } from "openapi-fetch";
import type { paths } from "./api.js";

/**
 * Creates the typed SHAT API client shared by the web, dashboard and mobile apps.
 *
 * Each app resolves its own base URL from its environment and passes it in, so
 * this factory reads no configuration. It adds no headers or auth, which keeps
 * request behaviour identical to the per-app clients it replaces.
 *
 * @param baseUrl - Origin of the SHAT API, for example `http://localhost:3000`.
 * @returns An openapi-fetch client whose requests are typed by the generated `paths`.
 */
export function createApiClient(baseUrl: string): Client<paths> {
  return createClient<paths>({ baseUrl });
}
