#!/bin/bash

# Coffeeshop Production Deployment Script
# Usage: ./deploy.sh [environment]
# Example: ./deploy.sh production

set -e  # Exit on error

ENVIRONMENT=${1:-production}
ENV_FILE=".env.${ENVIRONMENT}"

echo "🚀 Starting deployment for ${ENVIRONMENT} environment..."

# Check if environment file exists
if [ ! -f "$ENV_FILE" ]; then
    echo "❌ Error: Environment file $ENV_FILE not found!"
    echo "   Please create it from .env.${ENVIRONMENT}.example"
    exit 1
fi

# Check if DATABASE_URL is set
if ! grep -q "^DATABASE_URL=" "$ENV_FILE" || grep -q "^DATABASE_URL=$" "$ENV_FILE"; then
    echo "❌ Error: DATABASE_URL not configured in $ENV_FILE"
    exit 1
fi

# Check Node version
NODE_VERSION=$(node -v | cut -d'v' -f2 | cut -d'.' -f1)
if [ "$NODE_VERSION" -lt 18 ]; then
    echo "❌ Error: Node.js 18 or higher required (current: $(node -v))"
    exit 1
fi

echo "✅ Pre-flight checks passed"

# Install dependencies
echo "📦 Installing dependencies..."
npm ci --only=production

# Run type checking
echo "🔍 Running type checks..."
npm run check

# Run database migrations
echo "🗄️  Running database migrations..."
export $(cat "$ENV_FILE" | grep -v '^#' | xargs)
npm run db:push

# Build application
echo "🔨 Building application..."
npm run build

# Verify build output
if [ ! -f "dist/index.js" ]; then
    echo "❌ Error: Build failed - dist/index.js not found"
    exit 1
fi

if [ ! -d "dist/public" ]; then
    echo "❌ Error: Build failed - dist/public not found"
    exit 1
fi

echo "✅ Build successful"

# Create logs directory
mkdir -p logs

# Check if PM2 is installed
if ! command -v pm2 &> /dev/null; then
    echo "⚠️  PM2 not found. Install with: npm install -g pm2"
    echo "   For now, you can start manually with: NODE_ENV=${ENVIRONMENT} node dist/index.js"
else
    # Stop existing process if running
    if pm2 describe coffeeshop > /dev/null 2>&1; then
        echo "🔄 Stopping existing application..."
        pm2 stop coffeeshop
    fi

    # Start/restart application with PM2
    echo "🚀 Starting application with PM2..."
    pm2 start ecosystem.config.js --env ${ENVIRONMENT}
    pm2 save

    # Show status
    echo ""
    pm2 list
    echo ""
    echo "📊 View logs with: pm2 logs coffeeshop"
    echo "📊 Monitor with: pm2 monit"
fi

echo ""
echo "✅ Deployment complete!"
echo ""
echo "Next steps:"
echo "  1. Configure your reverse proxy (Nginx/Apache)"
echo "  2. Set up SSL certificate (Let's Encrypt)"
echo "  3. Configure firewall rules"
echo "  4. Set up monitoring and backups"
echo ""
echo "See PRODUCTION_DEPLOYMENT.md for detailed instructions"
