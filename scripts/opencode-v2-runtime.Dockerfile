# Both images are pulled by immutable digest before the offline test container
# starts. The upstream image is the official OpenCode v2.0.6 Linux image.
ARG OPENCODE_V2_IMAGE
ARG NODE_FIXTURE_IMAGE

FROM ${OPENCODE_V2_IMAGE} AS opencode
FROM ${NODE_FIXTURE_IMAGE}

# OpenCode's image supplies its pinned musl CLI and ripgrep; the official Node
# image supplies Node plus libstdc++/libgcc before the test is network-isolated.
COPY --from=opencode /usr/local/bin/opencode /usr/local/bin/opencode
COPY --from=opencode /usr/bin/rg /usr/bin/rg

ENV OPENCODE_BIN=/usr/local/bin/opencode
WORKDIR /workspace
USER node
