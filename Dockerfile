# Output is static, so build natively and only the nginx stage varies per arch
FROM --platform=$BUILDPLATFORM node:26-alpine AS builder
RUN npm install -g pnpm@11.24.0
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml* ./
# The just-published sdk packages are younger than pnpm's release-age policy; drop these once they are a day old.
ENV pnpm_config_verify_deps_before_run=false
# Validation builds in CI (CI_RESOLVED=1) install the graph that the check job
# resolved, from a store staged beside it, with no network. They carry
# .ci-deps/ (tarballs and store) and the resolved lockfile. The release-age and
# trust policies use the metadata cached by the staging fetch. The check and
# online store fetch enforce them before this offline install. Any other build
# ignores that directory.
ARG CI_RESOLVED=
COPY .ci-dep[s]/ ./.ci-deps/
RUN --network=none if [ -n "$CI_RESOLVED" ]; then \
        XDG_CACHE_HOME=/app/.ci-deps/cache \
            pnpm install --frozen-lockfile --offline --ignore-scripts --store-dir .ci-deps/store \
            '--config.minimumReleaseAgeExclude=@tessellatepos/*'; \
    fi
RUN if [ -z "$CI_RESOLVED" ]; then \
        pnpm install --frozen-lockfile --ignore-scripts '--config.minimumReleaseAgeExclude=@tessellatepos/*'; \
    fi
# Nightly images (PRs, main) swap in exact nightly @tessellatepos builds from
# GitHub Packages; release images keep package.json's pins. The token is a
# build secret and the .npmrc is removed in the same layer.
ARG TESSELLATE_NIGHTLY=
RUN --mount=type=secret,id=npm_token \
    if [ -n "$TESSELLATE_NIGHTLY" ]; then \
        echo '@tessellatepos:registry=https://npm.pkg.github.com' > .npmrc && \
        printf '//npm.pkg.github.com/:_authToken=%s\n' "$(cat /run/secrets/npm_token)" > "$HOME/.npmrc" && \
        pnpm add -E $TESSELLATE_NIGHTLY --ignore-scripts '--config.minimumReleaseAgeExclude=@tessellatepos/*' && \
        rm .npmrc "$HOME/.npmrc"; \
    fi

COPY . .
RUN --network=none pnpm run build

# Serve the static SPA (react-router ssr:false emits build/client)
FROM nginx:stable-alpine AS production
RUN rm -rf /usr/share/nginx/html/*
COPY --from=builder /app/build/client /usr/share/nginx/html

# envsubst renders this at startup; only BACKEND_URL and the resolver are substituted
COPY nginx.conf /etc/nginx/templates/default.conf.template
ENV BACKEND_URL=http://backend:3000
# Docker's embedded DNS; override for other orchestrators (e.g. kube-dns)
ENV DNS_RESOLVER=127.0.0.11
ENV NGINX_ENVSUBST_FILTER="BACKEND_URL|DNS_RESOLVER"

EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1/ || exit 1
