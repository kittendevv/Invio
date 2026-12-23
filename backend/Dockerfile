# Runtime with WeasyPrint-based PDF rendering
FROM debian:13-slim

ENV DEBIAN_FRONTEND=noninteractive

# Only what WeasyPrint needs. python3-munkres satisfies fonttools'
# "scipy | munkres" dependency without pulling in the SciPy/NumPy stack.
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    fontconfig \
    python3 \
    python3-munkres \
    weasyprint \
    fonts-dejavu \
    fonts-liberation \
    fonts-noto \
    fonts-noto-cjk \
    fonts-noto-color-emoji \
    libpango-1.0-0 \
    libpangoft2-1.0-0 \
    libharfbuzz0b \
    libharfbuzz-subset0 \
    libcairo2 \
    libglib2.0-0 \
    libexpat1 \
  && rm -rf /var/lib/apt/lists/*

# Install a Deno version that supports lockfile v5
COPY --from=denoland/deno:bin-2.6.8 /deno /usr/local/bin/deno

WORKDIR /app
COPY . .
# Download the backend dependencies now, so starting a container does not need
# the network. bcrypt's worker is not a static import and has to be listed.
RUN deno cache src/app.ts \
    https://deno.land/x/bcrypt@v0.4.1/src/worker.ts
RUN mkdir -p /app/data

ENV PORT=3000 \
  DATABASE_PATH=/app/data/invio.db \
  WEASYPRINT_BIN=/usr/bin/weasyprint

EXPOSE 3000
CMD ["deno", "task", "start"]