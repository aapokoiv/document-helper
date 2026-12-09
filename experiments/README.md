# Document Helper experiments

The runner supports the full-pipeline smoke check, **P0: broker outage**, and **P1: slow summary consumer**.

## Set up the experiment stack

Run the commands below from `document-helper/`, using Node 24, Git, and Docker with the Compose plugin. Use a dedicated local project; the example name is `dochelper-exp`. Project names isolate containers and volumes, but not host ports. Make sure the configured API and Postgres ports and RustFS ports 9000/9001 are free. Use the base `compose.yaml` only and do not send other jobs while the experiment runs.

1. Install the existing dependencies and prepare the local environment:

   ```sh
   npm ci
   cp -n .env.example .env
   docker compose -f compose.yaml -p dochelper-exp up -d --wait postgres rustfs
   ```

   If `.env` already exists, compare it with `.env.example`. `DATABASE_URL` must use the host Postgres address and `POSTGRES_PORT`, not the Compose hostname `postgres`. If set, `API_BASE_URL` must match the published API port. Use the host RustFS URL for `S3_PUBLIC_ENDPOINT`, matching the access keys in `RUSTFS_*` and `S3_*`. Leave `RABBITMQ_URL` pointing to the project broker on the default vhost (`amqp://rabbitmq:5672`). Prefer the example defaults for a first run.
2. Open the RustFS console at <http://localhost:9001> and sign in with `RUSTFS_ACCESS_KEY` and `RUSTFS_SECRET_KEY`. Create the bucket named by `S3_BUCKET` (default: `documents`) if it doesn't exist. The API checks for it at startup.
3. Migrate the database from the host, then start the whole stack:

   ```sh
   npx --no-install drizzle-kit migrate
   docker compose -f compose.yaml -p dochelper-exp up -d --build --wait --wait-timeout 180
   ```

   The first image build may take a while. If the smoke check reports zero consumers or missing queues just after startup, check `docker compose -f compose.yaml -p dochelper-exp ps -a` and the service logs before retrying.

## Run

```sh
npx --no-install tsx experiments/run.ts smoke --input tests/small-test.pdf --project dochelper-exp
npx --no-install tsx experiments/run.ts p0 --input tests/small-test.pdf --project dochelper-exp --allow-broker-stop
```

- Start with `smoke`: it verifies the full pipeline, including the mock `summary.json` and matching `docling.json`. Each invocation starts with an unmeasured warm-up. Warm-up may take longer on a cold Docling cache. Use `--timeout-seconds` to adjust the warm-up/control summary wait (default 360 s).
- P0 submits a healthy control, lets the queues drain, then prepares a fresh upload and PUTs the same PDF **before** stopping RabbitMQ. It confirms the upload while the broker is stopped, samples the database immediately and again about five seconds after reading the confirmation response, and starts the same broker container. The result and broker-health observations use `--recovery-seconds` (default 180 s) from the start command. Artifact reads have a separate deadline.
- The preflight requires zero ready/unacknowledged messages and one consumer on each of `documents.pdf-validation`, `documents.pdf-extraction`, and `documents.post-extraction`, plus no unpublished outbox rows. `documents.summary-completed` has no consumer and is excluded. The script does not purge messages. Run commands sequentially.

### P1: slow summary consumer

Start with this pilot:

```sh
npx --no-install tsx experiments/run.ts p1 --project dochelper-exp --batch 5 --normal-ms 1500 --slow-ms 15000 --input tests/small-test.pdf
```

P1 defaults to `experiments/fixtures/p1.pdf`, a one-page text PDF, so serial Docling extraction is less likely to dominate the run. Use `--input` to override it. The larger `tests/test.pdf` can hit Docling's per-document timeout; raising the runner's batch deadline does not change that worker limit.

The runner recreates only `summary-worker` for each condition, verifies the effective delay and the consumer, then prepares and PUTs the whole batch before confirming it concurrently. It samples the work queues about every two seconds and polls the batch's database rows about once a second. `--timeout-seconds` also sets the per-burst deadline for observing results and drain; summary artifact checks have a separate deadline. If drain cannot be confirmed after a submitted burst, the next condition isn't started.

If the pilot shows no queue buildup, you can retry it with a longer `--slow-ms` (up to 60000) or a smaller PDF. A zero sampled backlog is a valid outcome. Keep the fixture, burst size, and delays identical for the comparison runs. Use `--reverse` to run a second pair with the slow condition first:

```sh
npx --no-install tsx experiments/run.ts p1 --project dochelper-exp --batch 5 --normal-ms 1500 --slow-ms 15000 --reverse
```

Each invocation prints an `experiments/results/…` directory with `run.json`, `events.jsonl`, `results.csv`, and `summary.md`. Events are written as the run progresses; CSV and Markdown are generated when it exits. Use the same CLI for smoke, pilots, and comparison runs.

### If something fails

If P1 times out, already accepted documents can still be queued or processing. Check `compose.log` in the run directory for worker errors. Before retrying, wait for the three active queues to have zero ready and zero unacknowledged messages (ignore completed and dead-letter queues):

```sh
docker compose -f compose.yaml -p dochelper-exp exec -T rabbitmq rabbitmqctl -q list_queues name messages_ready messages_unacknowledged consumers
```

Don't restart services while the runner is observing the experiment. Workers may exit and be restarted by the stack's `unless-stopped` policy during P0. On a handled failure or Ctrl+C, the runner attempts to restore RabbitMQ for P0 or the original summary worker setting for P1. If the runner is killed or cleanup fails, restore the affected service yourself:

```sh
docker compose -f compose.yaml -p dochelper-exp start rabbitmq
```

For P1, replace `1500` below with the pre-run delay (`runtime.summaryMockDelayMs` in `run.json`):

```sh
SUMMARY_MOCK_DELAY_MS=1500 docker compose -f compose.yaml -p dochelper-exp up -d --no-deps --force-recreate --no-build summary-worker
docker compose -f compose.yaml -p dochelper-exp ps -a
```

When finished, `docker compose -f compose.yaml -p dochelper-exp down` stops and removes the containers but preserves the volumes and local evidence.
