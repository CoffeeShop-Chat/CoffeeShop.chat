#!/bin/bash

# Production Environment Setup Script
# Run this to help configure your production environment variables
# NOTE: This app uses custom session-token auth (httpOnly cookie). There is NO SESSION_SECRET.

echo "═══════════════════════════════════════════════════════════"
echo "CoffeeShop Chat - Production Environment Setup"
echo "═══════════════════════════════════════════════════════════"
echo ""

# Display template
echo "Step 1: Copy this template to your hosting platform's environment variables:"
echo ""
echo "─────────────────────────────────────────────────────────────"
cat << EOF
# REQUIRED ENVIRONMENT VARIABLES FOR PRODUCTION

# Database (REQUIRED)
DATABASE_URL=postgresql://username:password@host:5432/database

# Environment (REQUIRED)
NODE_ENV=production

# CORS - Your production domains (REQUIRED)
ALLOWED_ORIGINS=https://coffeeshop.chat,https://www.coffeeshop.chat

# Proxy Trust (optional — the app already sets `trust proxy` in code)
TRUST_PROXY=1

# Optional
PORT=5000
VITE_GA4_MEASUREMENT_ID=G-6KY5D87MX3
LOG_LEVEL=info
EOF
echo "─────────────────────────────────────────────────────────────"
echo ""

# Save to file option
echo "Step 2: Save configuration?"
echo ""
read -p "Do you want to save this to .env.production? (y/N) " -n 1 -r
echo ""

if [[ $REPLY =~ ^[Yy]$ ]]
then
    cat > .env.production << EOF
# Production Environment Configuration
# Generated on: $(date)
# ⚠️  DO NOT COMMIT THIS FILE TO VERSION CONTROL!

# REQUIRED: Database connection string
# Get this from your PostgreSQL hosting provider
DATABASE_URL=postgresql://username:password@host:5432/database

# REQUIRED: Must be "production"
NODE_ENV=production

# REQUIRED: Your production domain(s) - comma-separated, no spaces
ALLOWED_ORIGINS=https://coffeeshop.chat,https://www.coffeeshop.chat

# Optional: trust-proxy is already set in code; this env var is not read
TRUST_PROXY=1

# Optional settings
PORT=5000
VITE_GA4_MEASUREMENT_ID=G-6KY5D87MX3
LOG_LEVEL=info
EOF
    echo "✅ Created .env.production"
    echo "⚠️  IMPORTANT: Update DATABASE_URL and ALLOWED_ORIGINS with your actual values!"
    echo "⚠️  NEVER commit .env.production to git!"
else
    echo "ℹ️  Configuration not saved. Copy the template above manually."
fi

echo ""
echo "═══════════════════════════════════════════════════════════"
echo "Next Steps:"
echo "═══════════════════════════════════════════════════════════"
echo "1. Update DATABASE_URL with your PostgreSQL connection string"
echo "2. Update ALLOWED_ORIGINS with your actual domain(s)"
echo "3. Run: npm run db:push (to apply database migrations)"
echo "4. Run: npm run build (to build for production)"
echo "5. Run: npm start (to start production server)"
echo ""
echo "📚 Documentation:"
echo "   - Full deployment guide: PRODUCTION_DEPLOYMENT.md"
echo "   - Security details: SECURITY_REMEDIATION.md"
echo "   - CSRF integration: CSRF_INTEGRATION_GUIDE.md"
echo "═══════════════════════════════════════════════════════════"
