import { heliusUsageDto, toHeliusUsage } from "./dto/helius-usage";
import type { HeliusUsage } from "../domain/helius-usage";

export const HELIUS_ADMIN_URL = "https://admin-api.helius.xyz";

export type AdminFetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type HeliusAdminClientOptions = {
  apiKey: string;
  projectId: string;
  fetch: AdminFetchLike;
  baseUrl?: string;
};

export type HeliusAdminClient = {
  getUsage(): Promise<HeliusUsage>;
};

/**
 * Helius' Admin API, project usage (docs: helius.dev/docs/api-reference/admin/get-project-usage).
 * The key rides in the X-Api-Key header; errors name the status or the issue paths only, never the key or a response value.
 */
export function createHeliusAdminClient(options: HeliusAdminClientOptions): HeliusAdminClient {
  const baseUrl = options.baseUrl ?? HELIUS_ADMIN_URL;
  return {
    async getUsage() {
      const url = `${baseUrl}/v0/admin/projects/${encodeURIComponent(options.projectId)}/usage`;
      let response: Response;
      try {
        response = await options.fetch(url, { headers: { accept: "application/json", "X-Api-Key": options.apiKey } });
      } catch {
        throw new Error("Helius admin usage request failed (network)");
      }
      if (!response.ok) throw new Error(`Helius admin usage returned HTTP ${response.status}`);

      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new Error("Helius admin usage reply is not JSON");
      }
      const parsed = heliusUsageDto.safeParse(body);
      if (!parsed.success) {
        throw new Error(`Helius admin usage reply has an unexpected shape: ${parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.code}`).join("; ")}`);
      }
      return toHeliusUsage(parsed.data);
    },
  };
}
