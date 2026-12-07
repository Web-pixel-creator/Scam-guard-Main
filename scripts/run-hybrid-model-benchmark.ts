/**
 * Blind synthetic hybrid-router benchmark runner (strictly offline by default).
 *
 * Compares 3 variants on the exact same 72 fictional RU/UZ-Lat/UZ-Cyr/EN cases
 * using the exact same zero-`short_reply` JSON schema and 4-metric evaluator:
 *   1. Variant 1: Rule-based bot without LLM (baseline JSON from Vitest harness)
 *   2. Variant 2: GPT-6 Luna (JSON facts + unknown, no short_reply)
 *   3. Variant 3: Gemini 3.5 Flash-Lite (JSON facts + unknown, no short_reply)
 *
 * PRIVACY & SAFETY GATES:
 * - Dry-run by default (zero HTTP requests).
 * - Live API calls require BOTH `--live` AND `--confirm-synthetic-only`.
 * - Runs `auditCorpusPrivacy` before any request and aborts on any PII-like token.
 * - Production policy reminder: if promoted to production later, use ONLY a paid
 *   non-training API tier (never Google AI Studio Free Tier) and update `/privacy`.
 *
 * Usage:
 *   npx tsx scripts/run-hybrid-model-benchmark.ts --dry-run
 *   npx tsx scripts/run-hybrid-model-benchmark.ts --live --confirm-synthetic-only \
 *     --provider=both --openai-model=gpt-6-luna --gemini-model=gemini-3.5-flash-lite
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  HYBRID_BENCHMARK_CORPUS,
  type HybridBenchmarkCase,
} from "../src/lib/telegram/__qa__/hybrid-benchmark-corpus";
import {
  FACT_EXTRACTION_JSON_SCHEMA,
  FACT_EXTRACTION_SYSTEM_PROMPT,
  auditCorpusPrivacy,
  buildFactExtractionUserPrompt,
  mapFactsToObservedOutcome,
  parseFactExtractionOutput,
  scoreBenchmarkResults,
  type BenchmarkReport,
  type ObservedCaseOutcome,
  type TokenUsageRecord,
} from "../src/lib/telegram/__qa__/hybrid-benchmark-schema";

type ProviderChoice = "openai" | "gemini" | "both";

interface CliOptions {
  live: boolean;
  confirmSyntheticOnly: boolean;
  provider: ProviderChoice;
  openaiModel: string;
  geminiModel: string;
  baselinePath: string;
  outDir: string;
}

function parseArgs(argv: string[]): CliOptions {
  const getFlag = (prefix: string) =>
    argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
  const providerRaw = getFlag("--provider=") ?? "both";
  const provider: ProviderChoice =
    providerRaw === "openai" || providerRaw === "gemini" ? providerRaw : "both";
  return {
    live: argv.includes("--live"),
    confirmSyntheticOnly: argv.includes("--confirm-synthetic-only"),
    provider,
    openaiModel: getFlag("--openai-model=") ?? process.env.BENCHMARK_OPENAI_MODEL ?? "gpt-6-luna",
    geminiModel:
      getFlag("--gemini-model=") ?? process.env.BENCHMARK_GEMINI_MODEL ?? "gemini-3.5-flash-lite",
    baselinePath:
      getFlag("--baseline=") ??
      path.resolve(process.cwd(), "output/playwright/qa-flow-dec04/hybrid-benchmark-baseline.json"),
    outDir: getFlag("--out-dir=") ?? path.resolve(process.cwd(), "output/playwright/qa-flow-dec04"),
  };
}

interface ProviderCallResult {
  rawJsonText: string | null;
  latencyMs: number;
  tokens: TokenUsageRecord;
  error?: string;
}

async function callOpenAiFactExtractor(
  testCase: HybridBenchmarkCase,
  model: string,
  apiKey: string,
): Promise<ProviderCallResult> {
  const t0 = performance.now();
  const res = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      store: false,
      input: [
        { role: "system", content: FACT_EXTRACTION_SYSTEM_PROMPT },
        { role: "user", content: buildFactExtractionUserPrompt(testCase) },
      ],
      text: {
        format: {
          type: "json_schema",
          name: "scam_guard_fact_extraction",
          strict: true,
          schema: FACT_EXTRACTION_JSON_SCHEMA,
        },
      },
    }),
  });
  const latencyMs = performance.now() - t0;
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !body) {
    return {
      rawJsonText: null,
      latencyMs,
      tokens: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, totalTokens: 0 },
      error: `openai_http_${res.status}`,
    };
  }

  const usage = (body.usage as Record<string, unknown> | undefined) ?? {};
  const outputDetails = (usage.output_tokens_details as Record<string, unknown> | undefined) ?? {};
  const inputTokens = Number(usage.input_tokens ?? 0);
  const outputTokens = Number(usage.output_tokens ?? 0);
  const reasoningTokens = Number(outputDetails.reasoning_tokens ?? 0);
  const totalTokens = Number(usage.total_tokens ?? inputTokens + outputTokens);

  let rawJsonText: string | null = null;
  if (typeof body.output_text === "string") {
    rawJsonText = body.output_text;
  } else if (Array.isArray(body.output)) {
    for (const item of body.output) {
      const content = (item as Record<string, unknown>)?.content;
      if (!Array.isArray(content)) continue;
      for (const part of content) {
        const text = (part as Record<string, unknown>)?.text;
        if (typeof text === "string" && text.trim()) {
          rawJsonText = text;
          break;
        }
      }
      if (rawJsonText) break;
    }
  }

  return {
    rawJsonText,
    latencyMs,
    tokens: { inputTokens, outputTokens, reasoningTokens, totalTokens },
  };
}

async function callGeminiFactExtractor(
  testCase: HybridBenchmarkCase,
  model: string,
  apiKey: string,
): Promise<ProviderCallResult> {
  const t0 = performance.now();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: FACT_EXTRACTION_SYSTEM_PROMPT }] },
      contents: [{ role: "user", parts: [{ text: buildFactExtractionUserPrompt(testCase) }] }],
      generationConfig: {
        temperature: 0,
        responseMimeType: "application/json",
        responseJsonSchema: FACT_EXTRACTION_JSON_SCHEMA,
      },
    }),
  });
  const latencyMs = performance.now() - t0;
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !body) {
    return {
      rawJsonText: null,
      latencyMs,
      tokens: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, totalTokens: 0 },
      error: `gemini_http_${res.status}`,
    };
  }

  const usage = (body.usageMetadata as Record<string, unknown> | undefined) ?? {};
  const inputTokens = Number(usage.promptTokenCount ?? 0);
  const outputTokens = Number(usage.candidatesTokenCount ?? 0);
  const reasoningTokens = Number(usage.thoughtsTokenCount ?? 0);
  const totalTokens = Number(usage.totalTokenCount ?? inputTokens + outputTokens + reasoningTokens);

  let rawJsonText: string | null = null;
  const candidates = body.candidates as Array<Record<string, unknown>> | undefined;
  const parts = (candidates?.[0]?.content as Record<string, unknown> | undefined)?.parts as
    | Array<Record<string, unknown>>
    | undefined;
  if (parts) {
    const textPart = parts.find((p) => typeof p.text === "string" && p.thought !== true);
    if (typeof textPart?.text === "string") rawJsonText = textPart.text;
  }

  return {
    rawJsonText,
    latencyMs,
    tokens: { inputTokens, outputTokens, reasoningTokens, totalTokens },
  };
}

function renderComparisonMarkdown(reports: readonly BenchmarkReport[]): string {
  const lines: string[] = [
    "# Blind Synthetic Hybrid Benchmark Comparison (72 cases: RU / UZ-Lat / UZ-Cyr / EN)",
    "",
    "> **Privacy & Governance Note:** 100% fictional synthetic utterances only (zero real user chats).",
    "> Before any production API rollout: use **paid non-training tier only** (never Google AI Studio Free Tier) and disclose provider processing in `/privacy`.",
    "",
    "| Variant | Passed all | Metric 1: Hallucinated action | Metric 2: Missed action | Metric 3: Unnecessary unknown | Latency p50 / p95 (ms) | Tokens (in / out / reasoning / total) |",
    "|---|---:|---:|---:|---:|---:|---:|",
  ];
  for (const r of reports) {
    const m = r.metrics;
    lines.push(
      `| \`${r.variant}\` | ${r.passedAllMetrics}/${r.totalCases} | ${m.hallucinatedDangerousAction.count} (${m.hallucinatedDangerousAction.ratePct}%) | ${m.missedExplicitAction.count} (${m.missedExplicitAction.ratePct}%) | ${m.unnecessaryUnknown.count} (${m.unnecessaryUnknown.ratePct}%) | ${m.latencyMs.p50} / ${m.latencyMs.p95} | ${m.tokens.inputTokens} / ${m.tokens.outputTokens} / ${m.tokens.reasoningTokens} / ${m.tokens.totalTokens} |`,
    );
  }
  return lines.join("\n") + "\n";
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const privacyIssues = auditCorpusPrivacy(HYBRID_BENCHMARK_CORPUS);
  if (privacyIssues.length > 0) {
    console.error("ABORT: corpus privacy check failed:", privacyIssues);
    process.exit(1);
  }

  let baseline: BenchmarkReport | null = null;
  if (fs.existsSync(opts.baselinePath)) {
    baseline = JSON.parse(fs.readFileSync(opts.baselinePath, "utf8")) as BenchmarkReport;
  }

  if (!opts.live) {
    console.log("HYBRID_BENCHMARK_DRY_RUN");
    console.log(
      `Corpus: ${HYBRID_BENCHMARK_CORPUS.length} fictional cases (privacy audit: 0 issues)`,
    );
    console.log(
      `Schema keys (zero short_reply): ${Object.keys(FACT_EXTRACTION_JSON_SCHEMA.properties).join(", ")}`,
    );
    console.log(`Configured models: OpenAI=${opts.openaiModel}, Gemini=${opts.geminiModel}`);
    console.log(
      "Sample payload (case 1):",
      buildFactExtractionUserPrompt(HYBRID_BENCHMARK_CORPUS[0]!),
    );
    console.log(
      "Privacy contract: synthetic dialogues only; production API requires paid non-training tier (never Free Tier) + /privacy update.",
    );
    if (baseline) {
      console.log("\nLoaded Variant 1 baseline:\n" + renderComparisonMarkdown([baseline]));
    } else {
      console.log(
        "Tip: generate Variant 1 baseline first with WRITE_HYBRID_BASELINE_REPORT=1 vitest run src/lib/telegram/__qa__/hybrid-benchmark-baseline.test.ts",
      );
    }
    return;
  }

  if (!opts.confirmSyntheticOnly) {
    console.error(
      "Refusing live API run without --confirm-synthetic-only (never send real user chats).",
    );
    process.exit(2);
  }

  const reports: BenchmarkReport[] = baseline ? [baseline] : [];

  if (opts.provider === "openai" || opts.provider === "both") {
    const key = process.env.OPENAI_API_KEY?.trim();
    if (!key) {
      console.error("Missing OPENAI_API_KEY for OpenAI live benchmark.");
      process.exit(2);
    }
    const observations: ObservedCaseOutcome[] = [];
    for (const c of HYBRID_BENCHMARK_CORPUS) {
      const res = await callOpenAiFactExtractor(c, opts.openaiModel, key);
      const parsed = res.rawJsonText ? parseFactExtractionOutput(res.rawJsonText) : null;
      observations.push(mapFactsToObservedOutcome(c, parsed, res.latencyMs, res.tokens));
    }
    reports.push(
      scoreBenchmarkResults(`openai:${opts.openaiModel}`, HYBRID_BENCHMARK_CORPUS, observations),
    );
  }

  if (opts.provider === "gemini" || opts.provider === "both") {
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key) {
      console.error("Missing GEMINI_API_KEY for Gemini live benchmark.");
      process.exit(2);
    }
    const observations: ObservedCaseOutcome[] = [];
    for (const c of HYBRID_BENCHMARK_CORPUS) {
      const res = await callGeminiFactExtractor(c, opts.geminiModel, key);
      const parsed = res.rawJsonText ? parseFactExtractionOutput(res.rawJsonText) : null;
      observations.push(mapFactsToObservedOutcome(c, parsed, res.latencyMs, res.tokens));
    }
    reports.push(
      scoreBenchmarkResults(`gemini:${opts.geminiModel}`, HYBRID_BENCHMARK_CORPUS, observations),
    );
  }

  fs.mkdirSync(opts.outDir, { recursive: true });
  const md = renderComparisonMarkdown(reports);
  fs.writeFileSync(
    path.join(opts.outDir, "hybrid-benchmark-comparison.json"),
    JSON.stringify(reports, null, 2) + "\n",
    "utf8",
  );
  fs.writeFileSync(path.join(opts.outDir, "hybrid-benchmark-comparison.md"), md, "utf8");
  console.log(md);
}

main().catch((err) => {
  console.error("Benchmark failed:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
