# Procurement Tracking System — 100X Product Roadmap

## Vision
Evolve the Procurement Tracking System from a passive internal file ledger into an **Open-Source, Audit-Ready Procurement Governance & Assurance Platform** for small-to-mid public-sector, construction, and institutional procurement teams.

### Core Guardrails
- **Organization-neutral:** No employer-specific templates, labels, or proprietary data in source control.
- **Boring, self-hostable core:** PostgreSQL + Node/Express + Docker Compose; optional worker container for document/AI review so the core works 100% offline/air-gapped.
- **Human-in-the-loop authority:** Automated checks assist completeness and compliance verification; humans retain all approval and award authority.
- **Incremental delivery:** Every horizon ships tested, backward-compatible migrations with rollback.

---

## Horizon 1: Foundation & Connected Gates (Weeks 1–4)
- **Security & Correctness (Batch 1):**
  - Enforce `canAccessFile` team-scoping across all file and contract routes in `routes/files.js`.
  - Reverse-proxy trust (`trust proxy`), security headers, refresh rate limiting, and `DISABLE_OUTBOUND_EMAIL` dev safety guard.
  - Escape all dynamic values in HTML email templates (`services/emailService.js`).
  - Unify SLA weekend-rollover calculation across `slaChecker.js`, file detail, and step advancement (`services/slaDeadline.js`).
  - Zero production `npm audit` vulnerabilities; serve SheetJS `0.20.3` locally (remove external jsDelivr CDN).
  - Clean DB-optional test skipping in `tests/securityAuth.test.js`.
- **Connected PG-5 Workflow Polish (Batch 2):**
  - Allow resolving `conditionally cleared` and `escalated` reviews.
  - Display `submission_note` and `decision_note` in the review queue; replace `window.prompt()` with a modal dialog.
  - Surface PG-5 reviews directly in File Detail with quick submit/action controls and advancement warnings for open/returned reviews.
  - In-app notifications on review submit, return, conditional clearance, and clearance.
  - UI filters on reviews and business-owner actions, optional `file_id` linking on owner actions, and PG-5 fields in Triage Excel export.
- **Attachment Vault & Frontend Modularization (Batch 3):**
  - Versioned file attachments with SHA-256 checksums.
  - Split `public/js/app.js` monolith into focused modules.

## Horizon 2: Active Policy Engine & Audit Dossiers (Months 2–3)
- Versioned JSON/YAML policy rulepacks (thresholds, mandatory checklists, required review gates, delegated authority rules).
- Automated missing-document and option-year chasing workflows (scheduled reminders + webhook triggers for n8n/email).
- **One-Click Audit-Ready File Dossier** export (PDF/ZIP bundle with intake, triage rationale, timeline, gate reviews, bid evaluation, contract, amendments, and audit log).
- Richer management & monthly business-owner briefing exports.

## Horizon 3: Embedded Completeness-Review Bots & Post-Award (Months 4–6)
- Optional review-bot worker container integrated directly into review gates (SOW/RFP completeness, evaluation alignment, insurance/CGL checks, policy controls).
- Immutable run records storing document SHA-256, checklist version, and Pass/Fail/Unclear findings with page citations.
- Expanded contract administration: change orders, extensions of time, holdbacks, insurance/bonding expiry tracking.
- Closed-loop Supplier Performance integration feeding delivery scores back into vendor risk visibility.

## Horizon 4: Decision Intelligence & Open-Core Productization (Months 7–12)
- Workload & bottleneck forecasting by officer level, complexity, and historical step duration.
- Auto-generated Weekly 1:1, Monthly Business-Owner, and Executive Portfolio packs.
- Bilingual EN/FR i18n, OIDC/SSO, multi-organization workspaces, tamper-evident hash-chained audit logs, and installable rulepack bundles.
