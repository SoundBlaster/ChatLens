import type { Entity, SourceStatus, Template } from "../domain/types.js";
import { emptyEntity, extractEntity } from "./metadata.js";
import { safeFetch, type SafeFetchOptions, type SafeFetchResult } from "./safe-fetch.js";

export interface EnrichRequest {
  url: string;
  allowedDomains: readonly string[];
  template: Template;
  existingEntity?: Entity;
}

export interface EnrichResult {
  sourceStatus: SourceStatus;
  entity: Entity;
}

export interface SourceAdapter {
  enrich(request: EnrichRequest): Promise<EnrichResult>;
}

export interface SafeFetcherOptions extends Partial<SafeFetchOptions> {
  allowedDomains: readonly string[];
}

export type SafeFetcher = (url: string, options: SafeFetcherOptions) => Promise<SafeFetchResult>;

export class GenericSourceAdapter implements SourceAdapter {
  constructor(private readonly fetcher: SafeFetcher = safeFetch) {}

  async enrich(request: EnrichRequest): Promise<EnrichResult> {
    try {
      const response = await this.fetcher(request.url, {
        allowedDomains: request.allowedDomains,
      });
      if (response.status === 404 || response.status === 410) {
        return { sourceStatus: "unavailable", entity: emptyEntity(request.template) };
      }
      if (response.status < 200 || response.status >= 300) {
        return { sourceStatus: "unknown", entity: emptyEntity(request.template) };
      }
      return {
        sourceStatus: "available",
        entity: extractEntity(request.template, response.body),
      };
    } catch {
      return { sourceStatus: "unknown", entity: emptyEntity(request.template) };
    }
  }
}

export function createGenericSourceAdapter(): SourceAdapter {
  return new GenericSourceAdapter();
}
