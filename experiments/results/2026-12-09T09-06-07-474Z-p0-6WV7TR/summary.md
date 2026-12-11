# P0 — passed

Project: dochelper-exp. Run started: 2026-12-09T09:06:07.474Z.

Outage document: ace3eeb8-7f43-4308-b920-4f8d8465f9a8. Upload event: d7ecfdd0-00d9-4bbc-8018-a2a335c5915a.

1. Broker confirmed stopped: 2026-12-09T09:06:33.851Z.
2. Confirmation body read: 2026-12-09T09:06:33.866Z (HTTP 200, status uploaded).
3. Immediate sample: 2026-12-09T09:06:33.868Z: document uploaded, upload publication NULL. Hold sample: 2026-12-09T09:06:38.868Z: document uploaded, upload publication NULL. Broker still stopped: true.
4. Start issued: 2026-12-09T09:06:38.884Z. Original event publication first observed: 2026-12-09T09:06:42.894Z. Broker ready observed: 2026-12-09T09:06:44.907Z.
5. Summary row first observed: 2026-12-09T09:06:54.896Z. Summary verified: 2026-12-09T09:06:54.901Z.

| Phase | HTTP / returned status | Confirmation (ms) | Observed time to result (ms) | Both artifacts verified |
| --- | --- | --- | --- | --- |
| healthy | 200 / uploaded | 12.8 | 9013.4 | yes |
| outage | 200 / uploaded | 15.1 | 21045.6 | yes |

Summaries observed: 2/2. Both artifacts verified: 2/2.
Broker start to observed result (ms): 16012.0. Cleanup start: not needed.

See `run.json`, `events.jsonl`, and `results.csv` for details. Any manual intervention after the run is outside this record.
