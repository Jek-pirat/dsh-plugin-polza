// Каталог Пользы: разбор GET /v1/models, цены и стартовый белый список.
// Перенесено из bb-plugin-polza (src/polza/contract.ts).
import { z } from "zod";
import { declaredReasoningLevels } from './reasoning.ts';
import type { ReasoningLevel } from './reasoning.ts';

export const POLZA_PROVIDER_ID = "polza";
export const POLZA_DEFAULT_BASE_URL = "https://polza.ai/api";
export const POLZA_DASHBOARD_URL = "https://polza.ai/dashboard";

/** Стартовый список моделей — пресет «Популярные» (src/presets.ts). */
export { STARTER_MODELS as POLZA_STARTER_MODELS } from './presets.ts';

export const polzaModelSlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/iu, "Expected a <vendor>/<model> slug");

/** Per-million-token prices in rubles, as the catalog reports them. */
export interface PolzaModelPricing {
  promptPerMillion: number;
  completionPerMillion: number;
  cacheReadPerMillion: number | null;
  cacheWritePerMillion: number | null;
}

/** Base input and output prices in rubles per million tokens. */
export interface PolzaProviderPrice {
  promptPerMillion: number | null;
  completionPerMillion: number | null;
  cacheReadPerMillion?: number | null;
  cacheWritePerMillion?: number | null;
}

export interface PolzaModelProvider {
  name: string;
  contextLength?: number;
  maxCompletionTokens?: number;
  price: PolzaProviderPrice | null;
  unofficial: boolean;
  hasRequestPrice?: boolean;
  reasoningLevels: ReasoningLevel[];
  supportsReasoning: boolean;
}

export interface PolzaCatalogModel {
  id: string;
  name: string;
  shortDescription: string | null;
  vendor: string;
  contextLength: number | null;
  maxCompletionTokens: number | null;
  supportsReasoning: boolean;
  /** Effort ids the catalog lists for the model, in its own order. */
  reasoningEfforts: string[] | null;
  /** Модель всегда рассуждает: выключить reasoning нельзя. */
  reasoningMandatory: boolean;
  reasoningDefaultEffort?: string;
  reasoningDefaultEnabled?: boolean;
  pricing: PolzaModelPricing | null;
  inputModalities: string[];
  hasExplicitTextIO?: boolean;
  hasRequestPrice?: boolean;
  supportsTools: boolean;
  fz152Compliant: boolean;
  /** Слаг иконки провайдера на icons.polza.ai. */
  iconSlug: string | null;
  /** Данные обрабатываются в РФ (модель или её основной провайдер). */
  storesInRussia: boolean;
}

const decimalStringSchema = z
  .union([z.string(), z.number()])
  .transform((value) => {
    const parsed = typeof value === "number" ? value : Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : null;
  });

const pricingSchema = z
  .object({
    prompt_per_million: decimalStringSchema.nullish(),
    completion_per_million: decimalStringSchema.nullish(),
    input_cache_read_per_million: decimalStringSchema.nullish(),
    input_cache_write_per_million: decimalStringSchema.nullish(),
    currency: z.string().nullish(),
    per_request: decimalStringSchema.nullish(),
    request: decimalStringSchema.nullish(),
  })
  .passthrough();

const reasoningSchema = z.object({
  mandatory: z.boolean().nullish(),
  default_effort: z.string().nullish().catch(null),
  default_enabled: z.boolean().nullish().catch(null),
  supported_efforts: z.array(z.string()).nullish(),
}).nullish();

const reasoningCapabilitiesSchema = z.object({
  reasoning_effort: z.object({
    status: z.string().nullish(),
    values: z.array(z.string()).nullish(),
  }).nullish().catch(null),
}).nullish().catch(null);

function reasoningFromProvider(
  reasoning: z.infer<typeof reasoningSchema>,
  capabilities: z.infer<typeof reasoningCapabilitiesSchema>,
  supportedParameters: readonly string[],
) {
  const effort = capabilities?.reasoning_effort;
  const listed = reasoning?.supported_efforts;
  const capabilityValues = effort?.status === 'supported' ? effort.values ?? [] : [];
  // The separate boolean toggle and the effort value "none" are independent.
  const efforts = listed?.length
    ? [...listed, ...capabilityValues.filter(value => value.trim().toLowerCase() === 'none')]
    : capabilityValues;
  const mandatory = reasoning?.mandatory === true;
  return {
    efforts,
    mandatory,
    supported: mandatory || reasoning?.default_enabled === true || reasoning?.default_effort != null || effort?.status === 'supported' ||
      supportedParameters.includes('reasoning') || supportedParameters.includes('reasoning_effort'),
  };
}

const tokenLimit = z.number().int().positive().nullish().catch(null);

function smallerLimit(a: number | undefined, b: number | null | undefined) {
  return b == null ? a : a === undefined ? b : Math.min(a, b);
}

const modelProviderSchema = z.object({
  name: z.string().min(1),
  context_length: tokenLimit,
  max_completion_tokens: tokenLimit,
  is_unofficial: z.boolean().nullish().catch(null),
  pricing: pricingSchema.pick({ prompt_per_million: true, completion_per_million: true, input_cache_read_per_million: true, input_cache_write_per_million: true, currency: true, per_request: true, request: true }).nullish().catch(null),
  reasoning: reasoningSchema.catch(null),
  capabilities: reasoningCapabilitiesSchema,
  supported_parameters: z.array(z.string()).nullish().catch(null),
});

export function parsePolzaModelProviders(raw: unknown): PolzaModelProvider[] {
  if (!Array.isArray(raw)) return [];
  const providers = new Map<string, PolzaModelProvider>();
  for (const entry of raw) {
    const parsed = modelProviderSchema.safeParse(entry);
    if (!parsed.success) continue;
    const { name, pricing, reasoning, capabilities, is_unofficial, supported_parameters } = parsed.data;
    const previous = providers.get(name);
    const rubles = pricing?.currency == null || pricing.currency.toUpperCase() === "RUB";
    const prompt = rubles ? pricing?.prompt_per_million : null;
    const completion = rubles ? pricing?.completion_per_million : null;
    const promptPerMillion = prompt != null && prompt >= 0 ? prompt : null;
    const completionPerMillion = completion != null && completion >= 0 ? completion : null;
    const cacheRead = rubles ? pricing?.input_cache_read_per_million : null;
    const cacheWrite = rubles ? pricing?.input_cache_write_per_million : null;
    const price = promptPerMillion === null && completionPerMillion === null ? null : {
      promptPerMillion, completionPerMillion,
      ...(cacheRead != null && cacheRead >= 0 ? { cacheReadPerMillion: cacheRead } : {}),
      ...(cacheWrite != null && cacheWrite >= 0 ? { cacheWritePerMillion: cacheWrite } : {}),
    };
    const { efforts, mandatory, supported } = reasoningFromProvider(reasoning, capabilities, supported_parameters ?? []);
    const reasoningLevels = declaredReasoningLevels(efforts, mandatory);
    providers.set(name, {
      name, price: previous?.price ?? price,
      contextLength: smallerLimit(previous?.contextLength, parsed.data.context_length),
      maxCompletionTokens: smallerLimit(previous?.maxCompletionTokens, parsed.data.max_completion_tokens),
      unofficial: previous?.unofficial === true || is_unofficial === true,
      reasoningLevels: previous?.reasoningLevels.length ? previous.reasoningLevels : reasoningLevels,
      ...((pricing?.per_request ?? 0) > 0 || (pricing?.request ?? 0) > 0 || previous?.hasRequestPrice === true ? { hasRequestPrice: true } : {}),
      supportsReasoning: previous?.supportsReasoning === true || supported || reasoningLevels.length > 0,
    });
  }
  return [...providers.values()];
}

const catalogEntrySchema = z
  .object({
    id: polzaModelSlugSchema,
    name: z.string().catch(""),
    type: z.string().catch("chat"),
    short_description: z.string().nullish(),
    context_length: tokenLimit,
    max_completion_tokens: tokenLimit,
    is_fz152_compliant: z.boolean().catch(false),
    stores_data_in_russia: z.boolean().catch(false),
    icon_provider_slug: z.string().nullish(),
    reasoning: reasoningSchema.catch(null),
    architecture: z
      .object({ input_modalities: z.array(z.string()).nullish(), output_modalities: z.array(z.string()).nullish() })
      .passthrough()
      .nullish(),
    top_provider: z
      .object({
        pricing: pricingSchema.nullish(),
        reasoning: reasoningSchema.catch(null),
        capabilities: reasoningCapabilitiesSchema,
        supported_parameters: z.array(z.string()).nullish(),
        context_length: tokenLimit,
        max_completion_tokens: tokenLimit,
        is_fz152_compliant: z.boolean().nullish(),
        stores_data_in_russia: z.boolean().nullish(),
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();

export const polzaCatalogResponseSchema = z
  .object({ data: z.array(z.unknown()) })
  .passthrough();

function toPricing(
  raw: z.infer<typeof pricingSchema> | null | undefined,
): PolzaModelPricing | null {
  if (!raw || (raw.currency != null && raw.currency.toUpperCase() !== "RUB")) return null;
  const prompt = raw.prompt_per_million ?? null;
  const completion = raw.completion_per_million ?? null;
  if (prompt === null || completion === null || prompt < 0 || completion < 0) return null;
  return {
    promptPerMillion: prompt,
    completionPerMillion: completion,
    cacheReadPerMillion: raw.input_cache_read_per_million ?? null,
    cacheWritePerMillion: raw.input_cache_write_per_million ?? null,
  };
}

/** Parses one catalog entry (`GET /v1/models/{slug}` or an item of the list); null when malformed or not a chat model. */
export function parsePolzaCatalogEntry(raw: unknown): PolzaCatalogModel | null {
  const parsed = catalogEntrySchema.safeParse(raw);
  if (!parsed.success || parsed.data.type !== "chat") return null;
  const model = parsed.data;
  const rootReasoning = model.reasoning;
  const supportedParameters = model.top_provider?.supported_parameters ?? [];
  const reasoning = reasoningFromProvider(
    rootReasoning?.supported_efforts?.length ? rootReasoning : model.top_provider?.reasoning ?? rootReasoning,
    model.top_provider?.capabilities,
    supportedParameters,
  );
  const efforts = reasoning.efforts.filter(
    (effort) => effort.trim().length > 0,
  );
  const reasoningMandatory = rootReasoning?.mandatory === true || reasoning.mandatory;
  const defaultEffort = rootReasoning?.default_effort ?? model.top_provider?.reasoning?.default_effort;
  const defaultEnabled = rootReasoning?.default_enabled ?? model.top_provider?.reasoning?.default_enabled;
  return {
    id: model.id,
    ...(defaultEffort == null ? {} : { reasoningDefaultEffort: defaultEffort }),
    ...(defaultEnabled == null ? {} : { reasoningDefaultEnabled: defaultEnabled }),
    name: model.name || model.id,
    shortDescription: model.short_description?.trim() || null,
    vendor: model.id.split("/")[0] ?? "",
    contextLength: model.context_length ?? model.top_provider?.context_length ?? null,
    maxCompletionTokens:
      model.max_completion_tokens ?? model.top_provider?.max_completion_tokens ?? null,
    supportsReasoning: efforts.length > 0 || reasoning.supported || reasoningMandatory || defaultEffort != null || defaultEnabled === true,
    reasoningEfforts: efforts.length > 0 ? efforts : null,
    reasoningMandatory,
    pricing: toPricing(model.top_provider?.pricing),
    inputModalities: model.architecture?.input_modalities ?? ["text"],
    hasExplicitTextIO: model.architecture?.input_modalities?.includes('text') === true && model.architecture.output_modalities?.includes('text') === true,
    ...((model.top_provider?.pricing?.request ?? 0) > 0 || (model.top_provider?.pricing?.per_request ?? 0) > 0 ? { hasRequestPrice: true } : {}),
    supportsTools: supportedParameters.includes("tools"),
    fz152Compliant: model.is_fz152_compliant || model.top_provider?.is_fz152_compliant === true,
    storesInRussia: model.stores_data_in_russia || model.top_provider?.stores_data_in_russia === true,
    iconSlug: model.icon_provider_slug ?? null,
  };
}

/** Parses one `GET /v1/models` response; malformed entries are dropped. */
export function parsePolzaCatalog(raw: unknown): PolzaCatalogModel[] {
  const envelope = polzaCatalogResponseSchema.safeParse(raw);
  if (!envelope.success) return [];
  const models: PolzaCatalogModel[] = [];
  for (const entry of envelope.data.data) {
    const model = parsePolzaCatalogEntry(entry);
    if (model !== null) models.push(model);
  }
  return models;
}

export interface PolzaTokenCounts {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

/** Rubles for one request's token counts; null when the model has no price. */
export function estimatePolzaCostRub(
  pricing: PolzaModelPricing | null,
  tokens: PolzaTokenCounts,
): number | null {
  if (pricing === null) return null;
  const perToken = (perMillion: number | null, fallback: number) =>
    (perMillion ?? fallback) / 1_000_000;
  return (
    tokens.input * perToken(pricing.promptPerMillion, 0) +
    tokens.cacheRead * perToken(pricing.cacheReadPerMillion, pricing.promptPerMillion) +
    tokens.cacheWrite * perToken(pricing.cacheWritePerMillion, pricing.promptPerMillion) +
    tokens.output * perToken(pricing.completionPerMillion, 0)
  );
}

/** "190 ₽ / 954 ₽ за Mtok" style price label; null without a price. */
export function formatPolzaPriceLabel(pricing: PolzaModelPricing | null): string | null {
  if (pricing === null) return null;
  return `${formatRub(pricing.promptPerMillion)} / ${formatRub(pricing.completionPerMillion)} за Mtok`;
}

export function formatRub(amount: number): string {
  const abs = Math.abs(amount);
  const digits = abs >= 100 ? 0 : abs >= 1 ? 1 : 2;
  const text = amount.toLocaleString("ru-RU", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return `${text} ₽`;
}
