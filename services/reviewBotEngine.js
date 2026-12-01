const crypto = require('crypto');

const BOT_VERDICTS = Object.freeze(['pass', 'fail', 'unclear']);

const BOT_PROFILES = Object.freeze({
    sow_completeness: {
        id: 'sow_completeness',
        name: 'SOW Completeness & Consistency Bot',
        checklist_version: '1.0.0',
        description: 'Checks a draft Statement of Work for scope boundaries, deliverables, acceptance criteria, schedule, roles, and exclusions.',
        checks: [
            {
                key: 'scope_defined',
                label: 'Scope of work & objectives clearly defined',
                pattern: /\b(scope of work|statement of work|objective|background|purpose)\b/i,
                recommendation: 'Add a dedicated Scope / Objective section defining exact work boundaries.'
            },
            {
                key: 'deliverables_listed',
                label: 'Concrete deliverables and outputs enumerated',
                pattern: /\b(deliverable|deliverables|output|milestone|report|work product)\b/i,
                recommendation: 'List measurable deliverables with due dates or milestones.'
            },
            {
                key: 'acceptance_criteria',
                label: 'Acceptance criteria & inspection/deficiency process present',
                pattern: /\b(acceptance criteria|inspection|deficienc|verification|sign[- ]off|technical authority)\b/i,
                recommendation: 'Define objective acceptance criteria and deficiency correction timelines.'
            },
            {
                key: 'schedule_period',
                label: 'Period of work / schedule / completion dates specified',
                pattern: /\b(schedule|period of contract|completion date|timeline|duration|business days)\b/i,
                recommendation: 'Specify contract period, start/completion milestones, and response windows.'
            },
            {
                key: 'roles_responsibilities',
                label: 'Client vs Contractor responsibilities separated',
                pattern: /\b(contractor (shall|must|will)|responsibilit|client|project authority|contracting authority)\b/i,
                recommendation: 'Explicitly separate Contractor obligations from Client/Owner obligations.'
            },
            {
                key: 'exclusions_change_control',
                label: 'Exclusions & written change-authorization boundary stated',
                pattern: /\b(exclud|out of scope|written authorization|change order|amendment)\b/i,
                recommendation: 'State explicit exclusions and require written Contracting Authority approval for additional work.'
            }
        ]
    },
    solicitation_alignment: {
        id: 'solicitation_alignment',
        name: 'Solicitation & Evaluation Alignment Bot',
        checklist_version: '1.0.0',
        description: 'Verifies alignment between SOW requirements, mandatory/rated evaluation criteria, and basis of selection.',
        checks: [
            {
                key: 'basis_of_selection',
                label: 'Basis of selection explicitly stated',
                pattern: /\b(basis of selection|lowest price|highest combined rating|lowest price per point)\b/i,
                recommendation: 'State the exact basis of selection matching the file configuration.'
            },
            {
                key: 'mandatory_criteria',
                label: 'Mandatory technical criteria clearly distinguished',
                pattern: /\b(mandatory|pass\/fail|minimum requirement|must demonstrate)\b/i,
                recommendation: 'Clearly separate mandatory pass/fail criteria from point-rated criteria.'
            },
            {
                key: 'rated_weights_threshold',
                label: 'Point-rated weights and minimum pass mark specified',
                pattern: /\b(minimum pass mark|threshold|maximum points|weight|technical score|financial score)\b/i,
                recommendation: 'Confirm technical/price weights sum to 100% and state minimum pass thresholds.'
            },
            {
                key: 'bid_submission_rules',
                label: 'Bid closing date, format, and enquiry deadline specified',
                pattern: /\b(closing date|submission|enquir|question deadline|addendum|validity period)\b/i,
                recommendation: 'Verify closing date/time, timezone, bid validity period, and enquiry cutoff.'
            }
        ]
    },
    insurance_cgl: {
        id: 'insurance_cgl',
        name: 'Insurance & Liability (CGL) Review Bot',
        checklist_version: '1.0.0',
        description: 'Screens insurance certificates and supplier liability clauses for coverage minimums, additional insured wording, and improper risk-transfer red flags.',
        checks: [
            {
                key: 'cgl_coverage_limit',
                label: 'Commercial General Liability coverage & dollar limit stated',
                pattern: /\b(commercial general liability|cgl|\$2,000,000|\$5,000,000|per occurrence)\b/i,
                recommendation: 'Confirm CGL policy limit meets or exceeds contract minimum per occurrence.'
            },
            {
                key: 'additional_insured',
                label: 'Additional insured & notice-of-cancellation wording present',
                pattern: /\b(additional insured|notice of cancellation|30 days|certificate of insurance)\b/i,
                recommendation: 'Require Additional Insured endorsement and 30-day cancellation notice.'
            },
            {
                key: 'no_improper_waiver',
                label: 'No blanket "as-is / sole risk / negligence release" transfer detected',
                antiPattern: /\b(as[- ]is|sole risk|release.*negligence|hold harmless.*ordinary negligence)\b/i,
                recommendation: 'Flag supplier liability-shift wording ("as-is", "sole risk", negligence release) for legal/contracting review.'
            },
            {
                key: 'exclusions_reviewed',
                label: 'Relevant operational exclusions (pollution, lead, professional, subcontractors) addressed',
                pattern: /\b(exclusion|pollution|subcontractor|professional liability|workers.? compensation|wsib|worksafe)\b/i,
                recommendation: 'Verify policy exclusions do not carve out core contracted activities.'
            }
        ]
    },
    policy_compliance: {
        id: 'policy_compliance',
        name: 'Policy & Integrity Compliance Bot',
        checklist_version: '1.0.0',
        description: 'Checks solicitation/award packages for integrity clauses, conflict-of-interest attestations, security/privacy, and delegated authority references.',
        checks: [
            {
                key: 'integrity_clauses',
                label: 'Integrity, anti-collusion, and conflict-of-interest provisions referenced',
                pattern: /\b(integrity|conflict of interest|collusion|code of conduct|ineligib)\b/i,
                recommendation: 'Include standard integrity and conflict-of-interest certification requirements.'
            },
            {
                key: 'security_privacy',
                label: 'Security clearance, confidentiality, or privacy obligations addressed',
                pattern: /\b(security|confidential|privacy|personal information|access control|protected)\b/i,
                recommendation: 'Confirm whether personnel security screening or confidentiality clauses apply.'
            },
            {
                key: 'trade_policy_controls',
                label: 'Applicable trade-agreement / socio-economic / policy controls referenced',
                pattern: /\b(trade agreement|threshold|indigenous|sustainability|accessibility|policy)\b/i,
                recommendation: 'Confirm applicable trade-agreement and policy controls are documented.'
            }
        ]
    }
});

function listBotProfiles() {
    return Object.values(BOT_PROFILES).map(p => ({
        id: p.id,
        name: p.name,
        checklist_version: p.checklist_version,
        description: p.description,
        check_count: p.checks.length
    }));
}

function findLineCitation(lines, regex) {
    for (let i = 0; i < lines.length; i++) {
        if (regex.test(lines[i])) {
            return {
                reference: `Line ${i + 1}`,
                excerpt: lines[i].trim().slice(0, 180)
            };
        }
    }
    return null;
}

function extractReadableText(buffer, filename = '', mimeType = '') {
    if (!buffer || !buffer.length) return { readable: false, text: '' };
    const lowerName = String(filename).toLowerCase();
    const isTextLike = mimeType.startsWith('text/')
        || ['.txt', '.md', '.csv', '.json', '.xml'].some(ext => lowerName.endsWith(ext));
    if (isTextLike) {
        return { readable: true, text: buffer.toString('utf8') };
    }
    // Best-effort printable ASCII extraction for binary docs when running in offline deterministic mode
    const raw = buffer.toString('latin1');
    const printable = raw.replace(/[^\x20-\x7E\r\n]+/g, ' ').replace(/[ \t]{2,}/g, ' ').trim();
    return {
        readable: printable.length >= 40,
        text: printable
    };
}

function runDeterministicReview({ botProfileId, text, readable, inputLabel, inputSha256 }) {
    const profile = BOT_PROFILES[botProfileId];
    if (!profile) {
        throw new Error(`Unknown bot_profile "${botProfileId}"`);
    }

    const lines = readable ? String(text || '').split(/\r?\n/) : [];
    const findings = profile.checks.map(check => {
        if (!readable || !lines.length) {
            return {
                item_key: check.key,
                label: check.label,
                verdict: 'unclear',
                reference: 'Document text not directly extractable in offline mode',
                evidence: null,
                recommendation: `${check.recommendation} (Upload text/markdown or enable external document-parsing worker for deep PDF/DOCX extraction.)`
            };
        }

        if (check.antiPattern) {
            const hit = findLineCitation(lines, check.antiPattern);
            if (hit) {
                return {
                    item_key: check.key,
                    label: check.label,
                    verdict: 'fail',
                    reference: hit.reference,
                    evidence: hit.excerpt,
                    recommendation: check.recommendation
                };
            }
            return {
                item_key: check.key,
                label: check.label,
                verdict: 'pass',
                reference: 'Full text scan',
                evidence: 'No prohibited risk-transfer pattern detected',
                recommendation: null
            };
        }

        const hit = findLineCitation(lines, check.pattern);
        if (hit) {
            return {
                item_key: check.key,
                label: check.label,
                verdict: 'pass',
                reference: hit.reference,
                evidence: hit.excerpt,
                recommendation: null
            };
        }

        return {
            item_key: check.key,
            label: check.label,
            verdict: 'unclear',
            reference: 'Not found in scanned text',
            evidence: null,
            recommendation: check.recommendation
        };
    });

    return finalizeRunRecord({
        bot_profile: profile.id,
        checklist_version: profile.checklist_version,
        engine_mode: 'deterministic_offline',
        model_id: 'deterministic-rules-v1',
        input_label: inputLabel,
        input_sha256: inputSha256,
        findings
    });
}

function validateFindings(findings) {
    if (!Array.isArray(findings) || !findings.length) {
        throw new Error('findings must be a non-empty array');
    }
    return findings.map((f, idx) => {
        const item_key = String(f?.item_key || `item_${idx + 1}`).trim().slice(0, 80);
        const label = String(f?.label || '').trim();
        const verdict = String(f?.verdict || '').trim().toLowerCase();
        if (!label) throw new Error(`Finding #${idx + 1} is missing label`);
        if (!BOT_VERDICTS.includes(verdict)) {
            throw new Error(`Finding #${idx + 1} verdict must be one of: ${BOT_VERDICTS.join(', ')}`);
        }
        return {
            item_key,
            label,
            verdict,
            reference: f?.reference ? String(f.reference).trim().slice(0, 200) : null,
            evidence: f?.evidence ? String(f.evidence).trim().slice(0, 400) : null,
            recommendation: f?.recommendation ? String(f.recommendation).trim().slice(0, 400) : null
        };
    });
}

function finalizeRunRecord({ bot_profile, checklist_version, engine_mode, model_id, input_label, input_sha256, findings }) {
    if (!BOT_PROFILES[bot_profile]) throw new Error(`Invalid bot_profile "${bot_profile}"`);
    const cleanFindings = validateFindings(findings);
    const pass_count = cleanFindings.filter(f => f.verdict === 'pass').length;
    const fail_count = cleanFindings.filter(f => f.verdict === 'fail').length;
    const unclear_count = cleanFindings.filter(f => f.verdict === 'unclear').length;

    const summary_verdict = fail_count > 0
        ? 'fail'
        : (unclear_count > 0 ? 'needs_human_review' : 'pass');

    const canonical = {
        bot_profile,
        checklist_version,
        engine_mode,
        model_id: model_id || null,
        input_label,
        input_sha256,
        summary_verdict,
        pass_count,
        fail_count,
        unclear_count,
        findings: cleanFindings
    };

    const run_hash_sha256 = crypto
        .createHash('sha256')
        .update(JSON.stringify(canonical))
        .digest('hex');

    return { ...canonical, run_hash_sha256 };
}

module.exports = {
    BOT_PROFILES,
    BOT_VERDICTS,
    listBotProfiles,
    extractReadableText,
    runDeterministicReview,
    validateFindings,
    finalizeRunRecord
};
