# Tessellate frontend

The web app for Tessellate, an open source point-of-sale platform. One site
holds the till, where staff take orders and payments, and the admin pages for
the catalog, orders, devices, users and plugins.

It needs a running
[Tessellate backend](https://github.com/tessellatepos/backend). To take cards on
a tablet, use the [mobile app](https://github.com/tessellatepos/mobile-app),
which shows this same till.

Tessellate is in alpha, so any release can change. Run the same version of the
frontend and the backend.

## Run it with Docker

Images are published to `ghcr.io/tessellatepos/frontend`. Use a version tag such
as `0.0.3-alpha` for a store. `latest` is the newest release and `nightly` is
the newest build of `main`.

Run it on the same Docker network as the backend:

```sh
docker run -p 8080:80 --network tessellate_default \
  -e BACKEND_URL=http://backend:3000 ghcr.io/tessellatepos/frontend:latest
```

The [backend README](https://github.com/tessellatepos/backend#run-it-with-docker)
has a Compose file that runs the whole store.

| Variable       | Default               | What it is                                                                                        |
| -------------- | --------------------- | ------------------------------------------------------------------------------------------------- |
| `BACKEND_URL`  | `http://backend:3000` | Address of the backend, as seen from this container                                               |
| `DNS_RESOLVER` | `127.0.0.11`          | DNS server used to look up the backend. The default is Docker's; set your cluster's on Kubernetes |

The image is nginx serving static files on port 80. It passes `/api`, `/auth`,
`/gateway`, `/webhooks`, `/ws` and plugin requests on to the backend, so the
browser only ever talks to one address.

## Pages

| Path                    | What it is                                                   |
| ----------------------- | ------------------------------------------------------------ |
| `/setup`                | First-run wizard: owner account, store and payment provider  |
| `/login`                | Staff sign-in                                                |
| `/pair`                 | Pairs this browser as a till                                 |
| `/storefront/:deviceId` | The till                                                     |
| `/dashboard`            | Sales summary                                                |
| `/catalog`              | Items for sale                                               |
| `/orders`               | Orders and refunds                                           |
| `/transactions`         | Payments                                                     |
| `/settings`             | Store, devices, users, sign-in methods, credentials, plugins |
| `/plugins/:name`        | Pages a plugin adds                                          |

## Develop

You need Node.js 26, pnpm, and a backend on port 3000. The
[backend README](https://github.com/tessellatepos/backend#develop) shows how to
start one with demo data.

```sh
pnpm install --ignore-scripts
pnpm dev
```

Open <http://localhost:5173> and sign in as `admin` / `password`. To use a
backend at another address, set `VITE_BACKEND_PROXY`:

```sh
VITE_BACKEND_PROXY=http://localhost:3400 pnpm dev
```

Between releases, `main` can use SDK features that are not on npm yet. Type
checking then fails and parts of the till don't work. Check out the newest release
tag to avoid that, or install the SDK nightlies from GitHub Packages, as CI does.

| Command            | What it does                                           |
| ------------------ | ------------------------------------------------------ |
| `pnpm build`       | Checks types and builds the site to `build/client/`    |
| `pnpm test:unit`   | Runs the component and unit tests                      |
| `pnpm test:e2e:ci` | Runs the browser tests against a real backend          |
| `pnpm lint`        | Checks formatting, lint, accessibility and React rules |

The browser tests need Playwright's Chromium
(`pnpm exec playwright install chromium`), the backend, SDK, plugin SDK and example plugin checked
out and built, plus Docker or your own PostgreSQL and Redis. They drop and
recreate their databases. The top of
[e2e/scripts/e2e-ci.sh](e2e/scripts/e2e-ci.sh) lists the settings and how to run
one part.

| Folder             | What is in it                                         |
| ------------------ | ----------------------------------------------------- |
| `src/app/`         | Pages. `src/routes.ts` maps them to paths             |
| `src/components/`  | Shared components, such as the cart and payment panel |
| `src/stores/`      | Zustand stores. Cart and order changes belong here    |
| `src/plugin-host/` | Finds, loads and places plugins                       |
| `e2e/`             | Playwright tests                                      |

## License

[AGPL-3.0-only](LICENSE)
