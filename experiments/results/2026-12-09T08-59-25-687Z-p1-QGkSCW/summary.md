# P1 — passed

Project: dochelper-exp. Run started: 2026-12-09T08:59:25.687Z.

Execution order: normal → slow.

| Metric | normal | slow |
| --- | --- | --- |
| Effective summary delay (ms) | 1500 | 15000 |
| Confirmation requests started / planned | 5/5 | 5/5 |
| Accepted / submitted | 5/5 | 5/5 |
| Confirmation latency: median [min, max] (ms) | 19.1 [17.4, 20.0] (n=5) | 21.1 [17.3, 21.4] (n=5) |
| Summary rows observed / planned | 5/5 | 5/5 |
| Verified summaries / submitted | 5/5 | 5/5 |
| Observed time to result: median [min, max] (ms) | 23003.9 [9002.8, 37005.5] (n=5) | 53003.0 [23006.0, 83000.8] (n=5) |
| Batch time to observed results (ms) | 37006.4 | 83002.1 |
| Summary queue peak sampled ready | 0 | 3 |
| Summary queue peak sampled unacknowledged | 1 | 1 |
| Extraction queue peak sampled ready | 4 | 4 |
| Extraction queue peak sampled unacknowledged | 1 | 1 |
| Queue samples / gaps | 19 after burst start; 0 failed attempts | 44 after burst start; 0 failed attempts |
| Longest interval between successful queue samples (ms) | 2673.0 | 3170.5 |
| DB poll failures | 0 | 0 |
| Batch drain | confirmed | confirmed |
| Outcome | passed | passed |

Confirmation latency includes all response bodies read; result latency includes only observed summaries. Artifact reads are separate.
Queue peaks use successful post-burst samples only (nominally every 2 s). Ready counts are waiting work; unacknowledged counts are in flight. A missing sample is not zero.

Summary delay restoration (1500 ms): restored.

See `run.json`, `events.jsonl`, and `results.csv` for details. Any manual intervention after the run is outside this record.
