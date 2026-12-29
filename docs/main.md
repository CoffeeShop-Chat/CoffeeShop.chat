# GeoWhisper Knowledge Base

This knowledge base is the working handbook for GeoWhisper, a location-based anonymous chat application. It is intended for:

- web developers maintaining or extending the React/Express application
- mobile developers working on the React Native app (bare RN, not Expo)
- hosting and operations staff running the service day to day
- future team members who need a reliable starting point for setup, operations, and moderation work

This documentation is written as docs-as-code. Keep it versioned with the repository, update it in the same pull request that changes the system, and never store secrets in git.

## Start Here

- **New web developer:** [01 Local Setup](./01_development/01_local_setup.md) → [02 Repository Structure](./01_development/02_repo_structure.md) → [03 Backend](./01_development/03_backend.md) → [04 Frontend](./01_development/04_frontend.md) → [01 Database Overview](./04_database/01_database_overview.md)
- **Mobile developer:** [01 Local Setup](./01_development/01_local_setup.md) → [05 Mobile App](./01_development/05_mobile_app.md) → [06 API and WebSocket Reference](./01_development/06_api_and_websocket.md)
- **Hosting or operations staff:** [02 Install and Run](./02_installation/02_install_and_run.md) → [02 Current Hosting](./03_hosting/02_current_hosting.md) → [01 Daily Operations](./05_operations/01_daily_operations.md) → [01 Common Issues](./09_troubleshooting/01_common_issues.md)

## Table of Contents

### 00 Overview

- [01 Project Summary](./00_overview/01_project_summary.md)
- [02 System Architecture](./00_overview/02_system_architecture.md)
- [03 Feature Overview](./00_overview/03_feature_overview.md)
- [04 Roadmap](./00_overview/04_roadmap.md)

### 01 Development

- [01 Local Setup](./01_development/01_local_setup.md)
- [02 Repository Structure](./01_development/02_repo_structure.md)
- [03 Backend](./01_development/03_backend.md)
- [04 Frontend](./01_development/04_frontend.md)
- [05 Mobile App](./01_development/05_mobile_app.md)
- [06 API and WebSocket Reference](./01_development/06_api_and_websocket.md)
- [07 Development Workflow](./01_development/07_development_workflow.md)
- [08 CI and Branch Protection](./01_development/08_ci_and_branch_protection.md)
- [09 Play Store Release](./01_development/09_play_store_release.md)
- [10 Store Submission](./01_development/10_store_submission.md)

### 02 Installation

- [01 Prerequisites and Environment](./02_installation/01_prerequisites_and_environment.md)
- [02 Install and Run](./02_installation/02_install_and_run.md)
- [03 Build and Release Process](./02_installation/03_build_and_release_process.md)

### 03 Hosting

- [01 Hosting Overview](./03_hosting/01_hosting_overview.md)
- [02 Current Hosting](./03_hosting/02_current_hosting.md)
- [03 Domains, SSL, and Networking](./03_hosting/03_domains_ssl_and_networking.md)
- [04 Future Hosting and Migration](./03_hosting/04_future_hosting_and_migration.md)
- [05 Running with Docker](./03_hosting/05_running_with_docker.md)
- [06 Hetzner Deployment](./03_hosting/06_hetzner_deployment.md)
- [08 Run Your Own Server](./03_hosting/08_run_your_own_server.md)

### 04 Database

- [01 Database Overview](./04_database/01_database_overview.md)
- [02 Schema and Tables](./04_database/02_schema_and_tables.md)
- [03 Migrations and Seeding](./04_database/03_migrations_and_seeding.md)
- [04 Backup and Restore](./04_database/04_backup_restore.md)

### 05 Operations

- [01 Daily Operations](./05_operations/01_daily_operations.md)
- [02 Runbooks](./05_operations/02_runbooks.md)
- [03 Monitoring and Logging](./05_operations/03_monitoring_and_logging.md)
- [04 Incident Response](./05_operations/04_incident_response.md)
- [05 Bot Operations](./05_operations/05_bot_operations.md)
- [07 Load Test 2026-12-16](./05_operations/07_load_test_2026-12-16.md)
- [08 Launch capacity and signup controls](./05_operations/08_launch_capacity.md)

### 06 Analytics

- [01 Product and Usage Analytics](./06_analytics/01_product_and_usage_analytics.md)
- [02 Technical and Operational Metrics](./06_analytics/02_technical_and_operational_metrics.md)
- [03 Comparing a Local Model with Moderator Decisions](./06_analytics/03_moderation_observation.md)
- [04 Independent Bengali and Banglish Moderation Review](./06_analytics/04_independent_moderation_review.md)
- [05 Context Review Pilot for Direct Messages](./06_analytics/05_moderation_pilot.md)
- [06 Bengali and Banglish Context Evaluation](./06_analytics/06_bangla_evaluation.md)

### 07 Business Process

- [01 Moderation Workflow](./07_business_process/01_moderation_workflow.md)
- [02 User and Admin Management](./07_business_process/02_user_and_admin_management.md)

### 08 Security

- [01 Security Baseline](./08_security/01_security_baseline.md)
- [02 Secrets and Access Management](./08_security/02_secrets_and_access_management.md)
- [03 Authentication and Authorization](./08_security/03_authentication_and_authorization.md)
- [04 Privacy and GDPR](./08_security/04_privacy_and_gdpr.md)
- [05 Content Moderation](./08_security/05_content_moderation.md)
- [06 Moderation Readiness](./08_security/06_moderation_readiness.md)
- [07 Fair Play and Contact Safety](./08_security/07_fair_play_and_contact_safety.md)

### 09 Troubleshooting

- [01 Common Issues](./09_troubleshooting/01_common_issues.md)
- [02 Recovery Checklist](./09_troubleshooting/02_recovery_checklist.md)

### 10 Governance

- [01 Documentation Ownership](./10_governance/01_documentation_ownership.md)
- [02 Documentation Update Process](./10_governance/02_documentation_update_process.md)
- [03 Glossary](./10_governance/03_glossary.md)
- [04 Terms of Service](./10_governance/04_terms_of_service.md)

## Rules for Maintaining This Knowledge Base

- Do not commit passwords, tokens, private keys, session secrets, or production connection strings.
- Use placeholders such as `<DATABASE_URL>`, `<SESSION_SECRET>`, or `<FIREBASE_PROJECT_ID>`.
- When a code change alters behavior, update the relevant document in the same pull request.
- Prefer linking to a single source-of-truth page instead of repeating long instructions in multiple places.
- Keep this file as the top-level table of contents.
