# Multi-stage build for Node.js backend
FROM node:20-alpine AS builder

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install dependencies
RUN npm install

# Copy all source including Prisma schema
COPY . .

# Generate Prisma client (required before tsc - controllers import its types)
RUN npx prisma generate

# Build TypeScript
RUN npm run build

# Production stage
FROM node:20-alpine

WORKDIR /app

# dumb-init handles signals properly. Chromium renders documents to PDF
# (payslips, reports, Form 16) and qpdf password-protects them; the fonts
# are what those documents are drawn with.
RUN apk add --no-cache dumb-init chromium qpdf ttf-liberation ttf-dejavu font-noto font-noto-tamil font-noto-devanagari
ENV CHROMIUM_PATH=/usr/bin/chromium

# Copy node_modules from builder (which has all dependencies including Prisma)
COPY --from=builder /app/node_modules ./node_modules

# Copy package files
COPY package*.json ./

# Copy built application from builder
COPY --from=builder /app/dist ./dist

# Copy Prisma schema and migrations
COPY prisma ./prisma

# Clean up unnecessary files to reduce image size
RUN npm prune --omit=dev

# Re-copy generated Prisma client AFTER prune (prune treats .prisma as extraneous)
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma

# Create non-root user
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001

USER nodejs

# Expose port
EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
    CMD node -e "require('http').get('http://localhost:3000/health', (r) => {if (r.statusCode !== 200) throw new Error(r.statusCode)})"

# Use dumb-init to run the app; apply pending migrations first so the image
# is self-sufficient on platforms that don't use docker-compose (Railway etc.)
ENTRYPOINT ["dumb-init", "--"]
# If a prior migration is stuck in the failed state (P3009), clear it so the
# corrected, idempotent migration re-applies; harmless once it's applied.
CMD ["sh", "-c", "npx prisma migrate resolve --rolled-back 20261025090000_org_client_logos || true; npx prisma migrate resolve --rolled-back 20261202090000_student_placement || true; npx prisma migrate deploy && node dist/server.js"]
