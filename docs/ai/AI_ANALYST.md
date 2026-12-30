# AI Analyst

The AI Analyst is an evidence-grounded research interface, not a trading bot.

## Offline implementation

- `POST /api/ai/analyst` is protected by the existing admin request authentication.
- The service retrieves a bounded recent evidence set from the append-only `evidence_events` ledger, the latest token market/risk context when a mint is supplied, and locally indexed knowledge-base passages.
- `POST /api/knowledge` ingests text into overlapping chunks; `GET /api/knowledge/search` performs transparent local lexical retrieval. No embedding API or external vector database is required.
- Every evidence item includes provider, observed time, source event time, quality, confidence and payload.
- The system prompt requires separation of observed facts, inference and unknowns, and asks the model to cite evidence IDs.
- The model adapter uses an OpenAI-compatible chat-completions API and includes retrieved knowledge chunk IDs for citation. Groq is the default base URL, but it makes no requests unless both `AI_API_KEY` and `AI_MODEL` are configured.
- The `/analyst` workspace exposes the feature without adding provider credentials to the browser bundle.

## Guardrails

- No model call occurs when the key or model is missing; the endpoint returns retrieved evidence context only.
- No private keys, wallet signing or trade execution are exposed to the model.
- The model is instructed not to invent data, equate shared funding with common ownership, treat same-slot activity as proof of control, or present probabilities as calibrated.
- Outcomes are unbounded; total loss and no-exit scenarios remain possible.
- The model output is advisory text and is not a verified risk assessment or trading signal.

## Runtime requirements

Set `AI_BASE_URL`, `AI_API_KEY` and `AI_MODEL` as Worker configuration only when a provider is intentionally selected. The model endpoint has not been called during offline CI. Provider availability, rate limits, costs and retention must be reviewed before enabling a hosted provider.
