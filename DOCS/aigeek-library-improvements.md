# aiGeek Model Library and Portfolio Improvements

**Status:** Proposal / implementation brief  
**Created:** 2026-11-06  
**Scope:** Model discovery, evaluation, curated selection, capability routing, quota/usage visibility

## 1. Problem and principle

aiGeek currently discovers and stores a large provider catalog. The catalog is useful as inventory, but hundreds of model IDs are not a useful model chooser. Discovery alone does not establish that a model is suitable, reliable, affordable, or available for a particular workload.

The desired experience is a curated library of known-good models, with clear capabilities and operational state. The system should retain broad discovery without exposing the entire inventory as the normal selection surface.

**Core principle: discovery informs the production portfolio; discovery must not directly control production routing.**

This is an incremental evolution of the existing aiGeek architecture, not a rewrite.

## 2. Goals

1. Keep the complete discovered provider catalog as inventory.
2. Evaluate a smaller candidate set using availability, capability, quality, latency, reliability, pricing, and quota information.
3. Maintain a deliberately curated production portfolio (the “stable”) with explicit lifecycle and promotion decisions.
4. Route requests by declared workload need, using only eligible portfolio members.
5. Make model selection understandable: why a model is active, preferred, constrained, cooling, or retired.
6. Track usage and quota honestly, distinguishing measured facts from estimates and unknowns.
7. Avoid surprise production changes when discovery finds a new model or a provider changes its catalog.
8. Preserve explicit administrative pins as deliberate overrides, subject to authorization, safety, and spend governance.

## 3. Non-goals

- Do not expose all discovered models in the normal application chooser.
- Do not infer capabilities solely from model names or provider marketing descriptions.
- Do not automatically promote a newly discovered model into production.
- Do not automatically replace a stable model for a tiny or statistically insignificant benchmark improvement.
- Do not assume every provider exposes remaining quota or consistent rate-limit headers.
- Do not redesign provider adapters or rewrite the routing core as part of this work.
- Do not make paid models eligible merely because they score well. Paid eligibility remains governed by app policy and the spend governor.

## 4. Three distinct layers

### 4.1 Discovered inventory

All models reported by configured providers, including models that are not currently suitable for production.

This layer answers: “What exists upstream?” It should retain provider/model identity, discovery timestamps, provider-reported metadata, pricing observations where available, and lifecycle/deactivation state. Discovery refreshes inventory; it does not implicitly activate a model.

### 4.2 Evaluated candidates

A filtered subset that passes baseline checks and is worth evaluating for one or more workload classes.

Candidate qualification can include:
- Provider configured and credentials valid.
- Model identifier is present and callable.
- Modality/API compatibility is known.
- Pricing is known or explicitly classified as unknown.
- Basic health probe succeeds.
- Required request parameters and structured-output behavior are supported.
- Golden-set evaluation is available for relevant capabilities.

Candidates should carry evaluation timestamps and evidence. A model can be a candidate for one capability and unsuitable for another.

### 4.3 Curated production portfolio (“stable”)

A deliberately small set of models approved for normal routing. A starting target might be 6–10 models overall, but this is a usability target, not a hard-coded limit.

A portfolio entry should identify:
- Exact provider and upstream model ID.
- Stable internal alias or role.
- Supported workload capabilities.
- Primary/backup preference where applicable.
- Lifecycle state (candidate, active, constrained, cooling, retired).
- Evaluation evidence and last verification time.
- Any explicit operator decision or override.
- Eligibility constraints such as free/paid status, app policy, modality, and provider configuration.

The portfolio should be independently manageable from the raw catalog. Do not overload AIFreeTier with portfolio ownership if that creates ambiguous semantics.

## 5. Capability and workload taxonomy

Organize the chooser around demonstrated workload suitability rather than provider names.

| Workload class | Evaluation emphasis |
| --- | --- |
| Fast general | Useful quality, low latency, reliable availability |
| Structured output | Schema adherence, parse success, semantic correctness |
| Reasoning | Multi-step correctness and consistency |
| Coding | Code generation, debugging, and change quality |
| Vision | Image interpretation and extraction accuracy |
| Prose | Writing quality, instruction following, context handling |
| Backup/general fallback | Provider independence, availability, predictable behavior |

A model may qualify for multiple classes. A class may have a primary and one or more backups. Avoid forcing every model into exactly one category.

The existing need grammar and resolver are a starting point, but the 2026-11-06 audit found that some needs are not meaningfully filtered and HTTP /api/ai/feature handling loses candidate fallback behavior. Portfolio routing should not be considered complete until capability eligibility is enforced consistently across entry points.

Capability claims must be evidence-based. If a capability has not been evaluated, represent it as unknown/unverified rather than assuming it works.

## 6. Model record: operational and evaluation data

The library should expose a useful per-model view. Map these to existing models where possible; avoid duplicating data unnecessarily.

### Identity and lifecycle
- Provider and exact model ID.
- Human-readable display name, if reliable.
- Stable alias/portfolio role.
- Inventory/candidate/active/constrained/cooling/retired state.
- First discovered, last discovered, last successful probe, last evaluated.
- Provider deprecation/retirement signals, if available.

### Capabilities and quality
- Capability eligibility by workload class.
- Golden-set score by class, with sample count and evaluation date.
- Structured-output/schema pass rate.
- Vision compatibility and test status.
- Context window and supported parameters only when verified.
- Evidence source and confidence/verification status.

### Performance and reliability
- Request count and success/failure rate over a defined window.
- p50 and p95 latency, with sample count.
- Timeout and 429 rates.
- Recent failure reasons and cooldown state.
- Last successful request.

### Pricing and usage
- Input/output pricing and currency/unit.
- Pricing source and last verification time.
- Calls, input/output tokens, and cost by day/provider/model/app/feature.
- Cache hits tracked separately from upstream calls.
- Paid/free/unknown classification.

Unknown pricing must never be silently treated as free or booked as zero-cost. A paid attempt with unknown pricing should be refused unless an explicit, separately governed policy is introduced.

### Quota and capacity
Record only what the provider actually exposes:
- Requests/tokens remaining where available.
- Reset timestamp and quota window.
- Rate-limit headers and observed Retry-After.
- Exhausted/cooling/constrained state.
- Observation timestamp and source.

Distinguish:
- **Measured:** directly returned by provider or authoritative configuration.
- **Observed:** inferred from actual 429/limit responses.
- **Estimated:** derived from usage and a known quota.
- **Unknown:** provider does not expose enough information.

Do not display fabricated “remaining quota” values. For providers that expose no quota telemetry, show usage and recent throttling, with quota marked unknown.

## 7. Promotion, demotion, and retirement

Promotion should be an explicit lifecycle transition, not a side effect of discovery.

Suggested candidate lifecycle:
1. Discovered.
2. Baseline validation.
3. Candidate evaluation.
4. Eligible for portfolio review.
5. Active in stable after explicit policy/administrator approval.
6. Constrained or cooling on temporary health/quota issues.
7. Retired when deprecated or persistently unusable.

Promotion criteria should include:
- Successful probes and real request compatibility.
- Relevant golden-set results with sufficient sample count.
- Pricing understood and spend policy satisfied.
- Acceptable latency/reliability.
- A clear reason to add it (fills a capability gap, improves a primary, or provides provider diversity).

Do not promote based on a small score delta. Define minimum sample counts, evaluation windows, and a meaningful improvement threshold. Keep a human approval step for production promotion initially.

Demotion should be reversible for transient failures. Retirement should be reserved for strong evidence such as explicit provider deprecation or repeated definitive not-found responses. Status-less authentication/configuration errors must not be interpreted as proof that a model no longer exists.

A provider disabling or key/decryption problem must not destructively delete catalog, override, pricing, or quality history.

## 8. Routing behavior

Normal routing should use the curated portfolio, not raw inventory.

For each request:
1. Resolve trusted caller/app identity and declared need.
2. Resolve eligible portfolio members for the workload and modality.
3. Apply app policy, provider configuration, paid/free policy, quota/health state, and spend governance.
4. Rank eligible models using measured quality, latency, reliability, and configured preference.
5. Attempt primary and bounded backups according to explicit retry policy.
6. Record the selected model, skipped candidates, fallback reason, and provenance.

The routing policy should be consistent across in-process calls, suite-native HTTP /api/ai/feature, and the OpenAI-compatible endpoint where the contract supports it. Explicit pins remain explicit pins, but must still obey authorization, pricing classification, app paid policy, and spend limits.

Provider diversity matters: a backup on the same provider may be unavailable during a provider-wide outage or quota event. Prefer independent-provider fallback where reasonable.

Do not silently fall back to a model that does not meet a hard capability requirement. If no eligible model exists, return a clear unavailable result with a useful reason.

## 9. Admin and caller experience

### Normal chooser

The normal chooser should present a small set of workload choices (or automatic selection), not hundreds of model IDs. Most callers should select a capability such as structured output, reasoning, vision, prose, or fast general.

### Admin portfolio view

Provide a concise portfolio view with:
- Active stable entries and their roles.
- Primary/backup relationships.
- Health, latency, quality, pricing, usage, and quota status.
- Last verified/evaluated timestamps.
- Why each entry is eligible.
- Why candidates were rejected or constrained.
- Promotion/demotion/retirement controls with confirmation and audit history.

### Inventory/candidate view

Keep full inventory available behind an administrative discovery/evaluation view, with search and filters. It should not be the default chooser.

## 10. Existing aiGeek building blocks and gaps

The 2026-11-06 read-only audit identified existing pieces that can be reused:
- AIModel, AIFreeTier, and AIPricing hold catalog, health, and pricing-related data.
- AICatalogRun records catalog job history.
- aiCatalogDiscovery discovers and probes provider models.
- aiGoldenSet provides the beginnings of quality evaluation.
- aiNeedResolver parses and ranks capability needs.
- aiFeatureRunner provides a feature-oriented execution path.
- The /aigeek admin UI is an existing management surface.

Important gaps identified by that audit:
- The catalog currently contains far more choices than are useful to callers.
- Capability hard filters are incomplete: structured and vision have hard filters, while reasoning/prose/code do not meaningfully filter candidates.
- HTTP /api/ai/feature currently collapses a need to a single selected model and loses the in-process candidate fallback behavior.
- The golden set is small and does not evaluate all capability classes; some model classes remain effectively unscored.
- Provider quota visibility varies; only some providers expose useful limit headers.
- Discovery and health lifecycle have correctness risks, including probe starvation and destructive pruning on provider configuration/decryption problems.
- Existing audit findings also identify spend-governor, request-isolation, identity, and cancellation defects. Those are correctness/security prerequisites and should be addressed independently of the portfolio UI.

These are findings from the 2026-11-06 audit, not a claim that the current code has remained unchanged. Re-verify against the repository before implementation.

## 11. Suggested implementation phases

### Phase 0 — Make the existing control plane safe

Before relying on model selection:
- Close paid-pin and unpriced-model spend-governance gaps.
- Fix caller identity and API-key authorization boundaries.
- Remove cross-request mutable provider metadata.
- Make paid spend reservation safe under concurrency.
- Ensure cancellation stops retries and paid fallback.
- Prevent sensitive context from being sent to an unintended provider.
- Fix destructive catalog pruning and discovery/probe starvation.
- Make capability routing consistent across entry points.

These are prerequisites because a curated portfolio is not useful if a pin bypasses spend policy or requests can cross-contaminate.

### Phase 1 — Define the portfolio data model

- Decide whether a dedicated portfolio model/collection is needed or whether a clearly separated set of fields/relations can be added to existing models.
- Define stable aliases, capability membership, lifecycle states, primary/backup ordering, and operator decisions.
- Preserve catalog inventory and historical evaluation data when providers/models are disabled or disappear.
- Add migrations/defaults that do not accidentally activate existing inventory.

### Phase 2 — Evaluation and evidence

- Build capability-specific golden sets with meaningful sample counts.
- Record per-class scores and evaluation provenance.
- Collect latency, success, timeout, throttling, and pricing observations.
- Represent unknown/unverified data explicitly.
- Compare candidates to active stable entries and explain the result.

### Phase 3 — Admin portfolio UI

- Add active stable, candidate, and full inventory views.
- Show why a model is eligible or rejected.
- Add explicit promote, constrain, retire, and restore actions.
- Record operator actions and reasons.
- Keep the normal chooser focused on capabilities and automatic selection.

### Phase 4 — Portfolio-based routing

- Route normal requests only through eligible stable entries.
- Support primary/backup selection with bounded attempts and provider diversity.
- Apply paid policy and spend governance uniformly.
- Preserve explicit administrative pins under the same safety controls.
- Record routing provenance and skip/fallback reasons.

### Phase 5 — Operational refinement

- Add periodic re-evaluation and alerting for meaningful regressions.
- Keep automatic demotion for strong operational signals, but require human approval for production promotion initially.
- Tune sample counts and thresholds using real workload data.
- Review whether the stable size and capability taxonomy are actually useful.

## 12. Acceptance criteria

The improvement is successful when:
1. Normal users no longer need to browse the full provider catalog.
2. Administrators can identify the small active stable and understand why each model is there.
3. Every active model has verified capability evidence, a current health observation, and an explicit pricing/quota classification (including unknown).
4. Discovery cannot silently add a model to production routing.
5. A candidate cannot become active solely because its provider listed it.
6. Routing uses capability eligibility consistently across supported entry points.
7. Backups are bounded, observable, and preferably provider-independent.
8. Paid/unknown-price models cannot bypass app policy or spend governance through pins or aliases.
9. Quota displays distinguish measured, observed, estimated, and unknown values.
10. Promotion and retirement preserve history and are auditable.
11. A provider outage, key problem, or discovery failure cannot erase the model library or its operator decisions.
12. Tests cover lifecycle transitions, capability eligibility, promotion safeguards, fallback behavior, quota uncertainty, and the prohibition on discovery-driven activation.

## 13. Questions to resolve during implementation

Do not guess these; inspect existing data and discuss tradeoffs before locking the design:
- Should the stable be global, per app, or global with per-app eligibility/overrides?
- Which workload classes are actually used by current callers, and which are aspirational?
- Should paid models be allowed in the stable at all, or only through separately governed app policy?
- What provider quota data is available from current configured accounts?
- What minimum golden-set sample count is practical without excessive cost?
- Should promotion remain manual indefinitely, or can high-confidence changes be automated later?
- Which model metadata belongs on AIModel, and which belongs in a separate evaluation/portfolio record?
- What historical retention is useful for usage and evaluation data?

## 14. Implementation guidance for Claude

When this document is used as an implementation brief:
- Re-read the current code and current git status; this proposal may be older than the implementation.
- Preserve unrelated working-tree changes.
- Start with a plan and small vertical slices.
- Write regression tests that fail before each behavior change.
- Do not combine the portfolio work with unrelated refactors.
- Keep discovery, evaluation, portfolio membership, and runtime routing as distinct concepts.
- Do not invent provider quota data or capability claims.
- Do not auto-promote newly discovered models.
- Run focused tests after each slice and relevant full suites before reporting completion.
- Report exact files changed, tests actually run, unresolved design questions, and remaining risks.
