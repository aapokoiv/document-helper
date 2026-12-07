# Document Helper experiments

This runner implements the full-pipeline smoke check and **P0: RabbitMQ stopped before upload confirmation**.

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

## Run and record

```sh
npx --no-install tsx experiments/run.ts smoke --input tests/test.pdf --project dochelper-exp
npx --no-install tsx experiments/run.ts p0 --input tests/test.pdf --project dochelper-exp --allow-broker-stop
```

- Start with `smoke`: it verifies the full pipeline, including the mock `summary.json` and matching `docling.json`. P0 also runs its own unmeasured warm-up. Warm-up may take longer on a cold Docling cache. Use `--timeout-seconds` to adjust the warm-up/control summary wait (default 360 s).
- P0 submits a healthy control, lets the queues drain, then prepares a fresh upload and PUTs the same PDF **before** stopping RabbitMQ. It confirms the upload while the broker is stopped, samples the database immediately and again about five seconds after reading the confirmation response, and starts the same broker container. The result and broker-health observations use `--recovery-seconds` (default 180 s) from the start command. Artifact reads have a separate deadline.
- The preflight requires zero ready/unacknowledged messages and one consumer on each of `documents.pdf-validation`, `documents.pdf-extraction`, and `documents.post-extraction`, plus no unpublished outbox rows. `documents.summary-completed` has no consumer and is excluded. The script does not purge messages. Run commands sequentially; if feasible, run P0 once more with identical settings and keep both outputs.

### If something fails

Keep the evidence directory before retrying. Don't restart workers during the recovery window. Workers may exit and be restarted by the stack's `unless-stopped` policy; that is part of the tested deployment. If you have to restart anything yourself, record the UTC time, command, and what happened afterward as a manual intervention. On a handled failure or Ctrl+C the runner attempts to start RabbitMQ if it may still be stopped. If the runner is killed or cleanup fails, restore the broker yourself and check status:

```sh
docker compose -f compose.yaml -p dochelper-exp start rabbitmq
docker compose -f compose.yaml -p dochelper-exp ps -a
```

Review logs before sharing them and keep `.env` private. When finished, `docker compose -f compose.yaml -p dochelper-exp down` stops and removes the containers but preserves the volumes and local evidence.
