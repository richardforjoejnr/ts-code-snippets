# Local sandbox

A working example of a local sandbox: one small CLI that runs a whole product on your laptop. Copy it, swap in your own services, and keep the ideas.

The demo product is a list of items:

```
browser ─→ web (React) ─→ api (public HTTP) ─→ backend ─→ postgres
                                                  └─────→ mailpit (fake mail provider)
```

## Run it

`web` is the frontend, `api` is the backend the browser talks to, and `backend` is an internal microservice that owns the data.

You need Docker with Compose, git, and Node 22.18 or later. The CLI has no runtime dependencies.

```bash
cd src/sandbox
npm run sandbox -- start     # build, start, wait until healthy
npm run sandbox -- seed      # load sample data
```

Open the app at http://localhost:18080 and the mails it sends at http://localhost:18025.

| Command | What it does |
| --- | --- |
| `start [service...]` | Launches the chosen versions, and waits until healthy |
| `start --ref api=my-branch` | Launches a service at a branch, tag or commit SHA. Repeat it for more services |
| `start --config my.env` | Launches the versions listed in a file |
| `start --dev api,web` | Runs those services from source with live reload, and the rest from images |
| `start --build` | Rebuilds the `local` images first. Needed after a source change |
| `stop` | Removes the containers and keeps the data |
| `status` | State, source (image or dev), version and drift of each service |
| `logs [service...]` | The last 200 lines of each container |
| `seed` | Loads `seed/*.sql`. Safe to repeat |
| `reset --yes` | Deletes all data, then starts and seeds again |
| `versions`, `versions set api=v1`, `versions reset` | Shows or changes the versions without starting |
| `versions export` | Prints the exact versions as a config file |
| `ports`, `ports --alloc` | Shows the host ports, or finds a free window |
| `doctor` | Checks Docker, the Compose files and the ports |

Add `--json` to any command for scripts. Each kind of failure has its own exit code, listed in `cli/errors.mts`.

## Choose versions

By default every service runs `local`: the code in this folder, committed or not. To launch something else, pass a branch, a tag or a SHA:

```bash
npm run sandbox -- start --ref api=feat/login --ref web=3f2a91c
```

Or list them in a file, like `versions.example.env`:

```bash
BACKEND_VERSION=main
API_VERSION=feat/login
WEB_VERSION=3f2a91c
```

```bash
npm run sandbox -- start --config my.env
```

- The choice is saved, so a plain `start` launches the same versions again. `versions reset` goes back to `local`.
- A branch is turned into its commit when you pass it. Pass it again to move to the newest commit.
- `--config` describes the whole stack: a service left out runs `local`. `--ref` changes only the service it names.
- Your own checkout is never touched. The CLI fetches into `.sandbox/` and builds from there.
- To share the exact stack, for example in a bug report, send the output of `npm run -s sandbox -- versions export`.
- The commit must contain the service, so this works once the folder is committed.

## Test it

```bash
npm install
npm run typecheck
npm test            # no Docker needed
npm run test:e2e    # tests whatever is running, and never starts or stops anything
```

## Layout

```
services.json        the list of services: ports, images, source repositories, dev overlays
cli/                 the CLI
compose/services/    one Compose file per service
compose/dev/         overlays that run a service from source
services/            the demo app: web, api, backend
seed/                sample data
tests/               unit tests and the smoke test
```

## The ideas worth keeping

1. **One list of services.** `services.json` drives the CLI, and `tests/compose.test.mts` fails if a Compose file disagrees with it.
2. **Start means "match the chosen versions".** Change one, run `start`, and only that service is replaced. A version is always one exact commit, even when you asked for a branch.
3. **Image or source, per service.** Work on one service from source while the rest run the versions you ship. `API_DEV_SRC`, `BACKEND_DEV_SRC` and `WEB_DEV_SRC` point at another checkout, such as a git worktree. A plain `start` goes back to images.
4. **Migrations run once, in their own container.** A bad migration is one failed container with a clear log, not a service in a crash loop.
5. **Health checks decide "ready".** Nothing sleeps for a fixed time.
6. **No fixed ports.** Two sandboxes can run side by side:

   ```bash
   export SANDBOX_NAME=second
   eval "$(npm run -s sandbox -- ports --alloc)"
   npm run sandbox -- start
   ```

7. **The browser gets its config at run time.** `/config.js` holds the API address, so one web build works on any port and in any environment. CORS follows the same ports.
8. **Third parties are faked.** Mailpit accepts the mail and shows it, so no test can mail a real person.
9. **Failures are typed.** Expected errors carry a tag, a hint and an exit code. Anything else is a bug and keeps its stack trace.
10. **Local only.** Ports bind to `127.0.0.1`, and seeding runs inside the database container, so it cannot reach another environment.

## Add a service

For example, Redis:

1. Create `compose/services/redis.yml` with a health check, and publish the port as `"127.0.0.1:${REDIS_HOST_PORT:-16379}:6379"`.
2. Add `- services/redis.yml` to `compose/docker-compose.yml`.
3. Add this to the end of `services.json`:

   ```json
   { "name": "redis", "description": "Cache", "ports": [{ "env": "REDIS_HOST_PORT", "default": 16379 }] }
   ```

4. Run `npm test`. It tells you if the two disagree.

## Use it for a real product

- Set `source` in `services.json` to each service's own repository: `repo` is a git URL or a path relative to this folder, and `path` is the folder inside it (`.` for the root). The CLI uses your normal git login.
- If you copy this folder elsewhere, update `source` first. It points at this repository.
- Point `image` at your registry in `services.json` and the Compose files, for example `ghcr.io/me/api`. The CLI then pulls the image tagged with the full commit SHA, and builds from source only when there is none. Run `docker login` first.
- Point the `*_DEV_SRC` defaults at your repositories.
- The passwords here are throwaway values for a local database. Keep real secrets in your OS keychain or a secret manager, and pass them as environment variables.

## Things that will catch you out

- A `local` image is not rebuilt when your code changes. Use `start --build`, or `--dev`.
- An older backend refuses a database that a newer one migrated. Run `reset --yes`.
- `node --watch` misses edits made through Docker Desktop file sharing, so dev mode polls for changes.
- `docker compose up --wait` can report a finished one-shot container as a failure, so the CLI names the services it waits for.
- Running `docker compose` directly fails, because the CLI supplies the versions.
- A new major version of Postgres cannot read the old data. Run `reset --yes` after changing it.
