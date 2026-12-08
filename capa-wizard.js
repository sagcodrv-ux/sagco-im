/* ═══════════════════════════════════════════════════════════════
   SAGCO IMS — CAPA Raise Wizard (Steps 1–4)
   capa-wizard.js  |  Rev.02  |  September 2026

   Implements Steps 1–4 of the CAPA workflow directly inside
   action-register.html, matching proc-c10.html §5:

     Step 1  Raise NCR & Assign Owner   (intake + severity classification)
     Step 2  Containment                (immediate action)
     Step 3  Root Cause Analysis        (5-Why / Ishikawa, by severity)
     Step 4  Corrective Action Plan     (action, owner, due date,
                                          IMS Manager approval gate for
                                          Critical/Major)

   Rev.02 change: a CAPA does not need to be raised through all four
   steps in one sitting. "Save & Continue Later" is available at
   every step — the NC can be raised alone, with containment and the
   corrective action plan added days or weeks later by whoever picks
   it up. "Continue an Existing CAPA" reopens any not-yet-complete
   CAPA at whichever step it was left at.

   Steps 5–6 (ML-01 implementation log, F-04 effectiveness/closure)
   are a separate follow-on build.

   WRITES TO: the live CAPA Register Google Sheet tab, via SHEETS_URL
   action=write (first save, creates the row) and action=update
   (every subsequent save, patches the same row by CAPA ID — see the
   updateRowById() addition in google-apps-script.js; this action did
   not exist before this build and MUST be redeployed to Apps Script
   or every "Save & Continue Later" after the first will fail).

   REQUIRES these columns added to row 3 of the real CAPA Register
   sheet tab (writeRows/updateRowById map strictly by header name —
   anything not already a column header is silently dropped):
     Severity, Risk Score, Date Raised, Containment Date, RCA Method,
     Immediate Cause, System Contributor, CA Plan Approved, Process Stage,
     Source Incident ID
   Existing columns (Root Cause, Immediate Action, Corrective Action,
   Due Date, etc.) are reused for their existing meaning, unrenamed.

   Rev.03 — Incident Register merge: no separate Action Tracker. This
   register is now the single home for both the full CAPA lifecycle
   AND lightweight incident-sourced Actions, sharing one 'CAPA ID'
   column with two independently-numbered prefixes: CAPA-2026-0XX
   (full proc-c10.html §5 process) and ACT-2026-0XX (description/
   owner/due-date/status only — no RCA, no approval gate). Entered
   only via action-register.html?fromIncident=<id>&lane=CAPA|ACT, opened
   by the Incident Register's "Decide" panel — see openFromIncident()
   and the new buildActionRow()/persistAction() path below. A CAPA/ACT
   is never auto-raised; the Incident Register always requires a human
   click, this file just receives the already-made decision.
   The real sheet also needs: 'Decision', 'Decision Comment', 'Decision
   By', 'Decision Date', 'CAPA/ACT Reference', 'Action Completed',
   'Action Completed Date' added to the INCIDENTS tab (not this one) —
   the first five written by incident-register.html's Decide panel and
   by this file's notifySourceIncident(); the last two written by this
   file's notifyIncidentActionCompleted() once an ACT-lane record is
   saved with Status='Closed', closing the loop back onto the incident.

   Rev.04 (Issam, 2026-10-12) — Mock Drill Register hand-off. Same
   lightweight ACT-lane pattern as openFromObservation() below, entered
   via action-register.html?fromDrill=<Drill ID>&lane=ACT, opened by
   mock-drill-register.html's "⚡ Escalate to Action" button. Provenance
   is recorded in state.sourceDrillId / a new 'Source Drill ID' column
   (parallel to 'Source Observation Case ID'), and the "already
   escalated" state is written back onto the MOCK DRILL sheet tab
   directly via notifySourceDrill() (an 'Action Reference' column on
   that tab) — simpler than the Observation hand-off's obs_escalations
   detour, because the Mock Drill sheet is NOT read-only from its own
   page the way the AppSheet-driven Observation sheet is, so there is
   no need for a separate escalations tab or an upsert-based join.
   REQUIRES: 'Source Drill ID' column on this CAPA sheet tab, and an
   'Action Reference' column on the mock_drill sheet tab.

   Rev.05 (Issam, 2026-10-12) — LOTO Station Audit Log hand-off. Same
   lightweight ACT-lane pattern as the Mock Drill hand-off directly
   above, entered via action-register.html?fromLotoAudit=<Audit
   ID>&lane=ACT, opened by loto-register.html's "⚡ Escalate to Action"
   button on the Station Audit Log. One audit raises exactly ONE
   Action record — every non-conformity point from that audit is
   bundled into that single Action's description as one action plan,
   never split into several Actions. Provenance is recorded in
   state.sourceLotoAuditId / a new 'Source LOTO Audit ID' column, and
   "already escalated" is written back directly onto the loto_station_audit
   sheet tab via notifySourceLotoAudit() (an 'Action Reference' column
   there) — same direct-write reasoning as notifySourceDrill(), since
   that sheet is this app's own and already writable, same as Mock
   Drill. Additionally, once this ACT record is actually saved Closed
   (by whichever path — Save Action's Status dropdown, or Log & Close
   Action), notifyLotoAuditActionCompleted() writes the source Station
   Audit record's own Status to Closed too, so the audit never has to
   be closed manually once its one escalated Action is done.
   REQUIRES: 'Source LOTO Audit ID' column on this CAPA sheet tab, and
   an 'Action Reference' column on the loto_station_audit sheet tab
   (both parallel to the Mock Drill columns above).

   Rev.17 (Issam, 2026-11-11) — Crane Inspection hand-off. The OLDER
   Crane & Lifting Pre-Use Inspection Checklist (Rev.10, sourced from
   crane-lifting.html's own checklist section, idCol 'Entry ID' on the
   crane_checklist tab) is being retired — that checklist section
   never held real data (its tab was already in use by the newer
   crane-inspection.html, built from Issam's actual HSE-FRM-18 paper
   forms, with its OWN id column 'Inspection ID', not 'Entry ID'). This
   is a NEW, separate source type — sourceCraneInspectionId / 'Source
   Crane Inspection ID' — rather than repurposing the existing Crane
   Lifting fields, specifically to avoid the ID-column mismatch: a
   write-back keyed on 'Entry ID' would silently fail to find a row on
   a tab whose real ID column is 'Inspection ID'. The old Crane Lifting
   fields/functions (Rev.10) are left untouched and harmless — nothing
   calls them anymore now that crane-lifting.html's checklist section
   has been removed, same "leave the old one alone" reasoning already
   used throughout google-apps-script.js for retired tabs.
   REQUIRES: 'Source Crane Inspection ID' column on this CAPA sheet
   tab (new — parallel to 'Source Crane Lifting ID').

   Rev.121 (Issam, voice+text, 2026-12-04/05) — mandatory Risk Rating
   on every ACT-lane Action (see ratingFieldHTML()/onSaveAction()/
   buildActionRow() above the ACT-lane save path): a Likelihood ×
   Consequence (1-5 each) pick, required before Save, computing Risk
   Score/Severity through the SAME classify()/SEVERITY_RULES the full
   CAPA lane already uses. A Critical result fires one email (fire-
   and-forget, same pattern as every other notifyX() in this file) to
   every Safety Controller AND every Safety Manager found on the live
   Users roster — reusing the EXACT recipient lookup
   (getSafetyControllerEmails_/getPatrolManagerEmails_, both already
   deployed for the Security Patrol overdue-alert chain) rather than
   guessing new Job-Title strings.
   REQUIRES: 'Likelihood' and 'Consequence' columns added to the live
   CAPA Register sheet tab (parallel to the existing 'Risk Score'/
   'Severity' columns — writeRows/updateRowById map strictly by header
   name, so these are silently dropped on save until added). ALSO
   REQUIRES a new doPost route + function, sendCriticalActionAlert, to
   be added to SAGCO_IMS_AppsScript_UPDATED.gs and (re-)deployed to
   Apps Script — see that file's own Rev.121 entry. Until that
   redeploy happens, the Action itself still saves and nothing breaks;
   the notification call just gets back "Unknown POST action" and no
   email goes out.
   ═══════════════════════════════════════════════════════════════ */

(function (global) {
  'use strict';

  /* ── Severity classification (proc-c10.html §5) ─────────────── */
  var SEVERITY_RULES = [
    { key: 'Critical', min: 20, max: Infinity,
      trigger: 'Score ≥20 · Fatality · Regulatory non-compliance',
      initialAction: 'Immediate', closureDays: 30,
      signOff: 'CEO', ceoNotify: 'Within 24 hours' },
    { key: 'Major', min: 12, max: 19,
      trigger: 'Score 12–19 · Major NCR from audit',
      initialAction: 'Within 5 working days', closureDays: 60,
      signOff: 'IMS Manager', ceoNotify: 'Within 48 hours' },
    { key: 'Minor', min: 6, max: 11,
      trigger: 'Score 6–11 · Minor NCR from audit',
      initialAction: 'Within 14 working days', closureDays: 90,
      signOff: 'IMS Coordinator', ceoNotify: 'Weekly CAPA summary' },
  ];

  function classify(score) {
    score = Number(score) || 0;
    for (var i = 0; i < SEVERITY_RULES.length; i++) {
      var r = SEVERITY_RULES[i];
      if (score >= r.min && score <= r.max) return r;
    }
    return null;
  }
  function severityByKey(key) {
    for (var i = 0; i < SEVERITY_RULES.length; i++) if (SEVERITY_RULES[i].key === key) return SEVERITY_RULES[i];
    return null;
  }

  /* ── Risk rating matrix — ACT lane (Rev.121, Issam, voice+text,
     2026-12-04/05) ─────────────────────────────────────────────
     "build it once, use it everywhere": a mandatory Likelihood ×
     Consequence (1-5 each) pick, given by whoever is raising the
     Action (the Safety Officer escalating a checklist finding, or
     anyone else raising an Action from any source), scored on the
     SAME 1-25 scale and run through the SAME classify()/
     SEVERITY_RULES above the full CAPA lane already uses — so an
     Action's Severity always follows proc-c10.html §5 exactly like a
     CAPA's does, never a parallel scale. A score of 1-5 classifies as
     no formal tier (see classify() above) — matching action-
     register.html's own severityFromScore()/badgeForSeverity(),
     which already show "—" for anything below 6 — so riskScoreLabel_
     below gives the picker itself a plain-English "Low" read on that
     range, cosmetic only; nothing stored or displayed elsewhere
     invents a "Low" severity tier that doesn't exist in proc-c10.html
     §5. Built once, in actionFormHtml() (the ACT lane's one shared
     intake form) — every checklist/register that already escalates
     into this lane via ?...&lane=ACT picks this up automatically,
     with zero per-checklist-file change. */
  var LIKELIHOOD_LABELS = ['', 'Rare', 'Unlikely', 'Possible', 'Likely', 'Almost Certain'];
  var CONSEQUENCE_LABELS = ['', 'Negligible', 'Minor', 'Moderate', 'Major', 'Catastrophic'];
  function riskScoreLabel_(score) {
    var n = Number(score) || 0;
    if (!n) return '';
    var sev = classify(n);
    return sev ? sev.key : 'Low';
  }
  function riskScoreColor_(score) {
    var n = Number(score) || 0;
    if (!n) return '';
    var sev = classify(n);
    if (sev && sev.key === 'Critical') return '#F0685C';
    if (sev && sev.key === 'Major') return '#E8A33D';
    if (sev && sev.key === 'Minor') return '#4FCB9E';
    return '#7a869a';
  }
  function selectOptionsHTML_(current, labels) {
    var out = '<option value="">-- select --</option>';
    for (var n = 1; n <= 5; n++) {
      out += '<option value="' + n + '"' + (String(current) === String(n) ? ' selected' : '') + '>' + n + ' — ' + labels[n] + '</option>';
    }
    return out;
  }
  /* The rating block itself — inserted into actionFormHtml() below.
     Mirrors hot-work.html's wireClosureResultCompute_ pattern: a
     readonly computed display, recomputed live via wireActionRating_()
     below as each select changes, and recomputed/defended again in
     onSaveAction() before it can gate the save. */
  function ratingFieldHTML() {
    var l = state.likelihood || '';
    var c = state.consequence || '';
    var score = (l && c) ? (Number(l) * Number(c)) : '';
    var label = riskScoreLabel_(score);
    var color = riskScoreColor_(score);
    return '<div class="cw-field" id="cw-act-rating-block" style="border:1px solid #e3e8ef;border-radius:8px;padding:10px 12px;background:#fafbfc">'
      + '<label style="font-weight:700">Risk Rating <span style="font-weight:400;opacity:.7">— required before this Action can be saved</span></label>'
      + '<div style="display:flex;gap:10px;margin-top:4px;flex-wrap:wrap">'
      + '<div style="flex:1;min-width:150px"><label style="font-size:11px;font-weight:400;opacity:.75">Likelihood</label>'
      + '<select id="cw-act-likelihood">' + selectOptionsHTML_(l, LIKELIHOOD_LABELS) + '</select></div>'
      + '<div style="flex:1;min-width:150px"><label style="font-size:11px;font-weight:400;opacity:.75">Consequence</label>'
      + '<select id="cw-act-consequence">' + selectOptionsHTML_(c, CONSEQUENCE_LABELS) + '</select></div>'
      + '<div style="flex:1;min-width:130px"><label style="font-size:11px;font-weight:400;opacity:.75">Risk Score / Severity</label>'
      + '<input type="text" id="cw-act-score-display" readonly value="' + (score ? (score + ' — ' + label) : '') + '"'
      + (color ? ' style="color:' + color + ';font-weight:700;border-color:' + color + '"' : '') + '></div>'
      + '</div></div>';
  }
  /* Wires the two selects above to recompute live, same reasoning as
     hot-work.html's wireClosureResultCompute_ — nothing here blocks
     Save by itself; onSaveAction() does that. Called once per render()
     of the ACT lane, right after the form's innerHTML is set. */
  function wireActionRating_() {
    var lSel = document.getElementById('cw-act-likelihood');
    var cSel = document.getElementById('cw-act-consequence');
    var disp = document.getElementById('cw-act-score-display');
    if (!lSel || !cSel || !disp) return;
    function recompute() {
      var l = lSel.value, c = cSel.value;
      state.likelihood = l; state.consequence = c;
      var score = (l && c) ? (Number(l) * Number(c)) : '';
      state.score = score || '';
      var label = riskScoreLabel_(score);
      var color = riskScoreColor_(score);
      disp.value = score ? (score + ' — ' + label) : '';
      disp.style.color = color || '';
      disp.style.fontWeight = score ? '700' : '';
      disp.style.borderColor = color || '';
    }
    lSel.addEventListener('change', recompute);
    cSel.addEventListener('change', recompute);
  }

  /* RCA method: Critical locked to Ishikawa, Minor locked to 5-Why,
     Major gets a choice (not automatically a fatality/major-incident case). */
  function rcaOptionsFor(sev) {
    if (!sev) return { locked: null };
    if (sev.key === 'Critical') return { locked: 'ishikawa' };
    if (sev.key === 'Minor')    return { locked: 'five_why' };
    return { locked: null };
  }

  var STEP_TITLES = ['1 · Raise NCR & Assign Owner', '2 · Containment', '3 · Root Cause Analysis', '4 · Corrective Action Plan'];
  var STAGE_NAMES = ['Intake', 'Containment', 'RCA', 'CA Plan'];

  /* ── State ────────────────────────────────────────────────── */
  var state = {};
  var currentStep = 1;
  var saving = false;

  function resetState() {
    state = {
      capaId: null, /* null until first save; real ID from the live sheet, not a guess */
      createdById: '', createdByName: '', createdByEmail: '', /* set once, at first save — who created this CAPA, not who owns it */
      description: '', source: '', dateRaised: '',
      score: '', severity: null,
      containment: '', containmentDate: '',
      rcaMethod: '', rcaDetail: '', rcaImmediateCause: '', rcaSystemContributor: '',
      caAction: '', caOwner: '', caOwnerEmail: '', caDueDate: '', caApproved: false, ownerManualMode: false,
      status: 'Open',
      initialEvidenceFiles: [], /* File objects pending upload, in-memory only — can't survive a page reload/resume */
      initialEvidenceUrls: [], /* already-uploaded links — restored from the sheet when resuming a CAPA that has some */
      /* lane: 'CAPA' (default, full 4-step proc-c10.html §5 flow) or
         'ACT' (lightweight — description/owner/due/status only, no
         RCA, no approval gate). Set only via openFromIncident() below
         — never user-chosen directly, since the Incident Register is
         what decides which lane applies, by RA Level. sourceIncidentId
         links back to the Incident Register for traceability; when set,
         Source and (for the CAPA lane) Severity are system-set and
         locked, not freely re-typed. */
      lane: 'CAPA',
      sourceIncidentId: '',
      sourceObservationCaseId: '', /* Point 2 — set when this ACT record was forwarded directly from an Observation (Raw Risk Score Medium-or-below), not from an Incident. Mutually exclusive with sourceIncidentId in practice. */
      sourceDrillId: '', /* Rev.04 — set when this ACT record was forwarded from the Mock Drill Register's "Escalate to Action" button. Mutually exclusive with sourceIncidentId/sourceObservationCaseId in practice. */
      sourceLotoAuditId: '', /* Rev.05 — set when this ACT record was forwarded from the LOTO Station Audit Log's "Escalate to Action" button. Mutually exclusive with the other source-* fields in practice. */
      sourceConfinedSpaceEntryId: '', /* Rev.06 — set when this ACT record was forwarded from the Confined Space Pre-Entry / Atmospheric Test Record's "Escalate to Action" button. Mutually exclusive with the other source-* fields in practice. */
      sourceHeatStressLogId: '', /* Rev.07 — set when this ACT record was forwarded from the Heat Stress / WBGT Log's "Escalate to Action" button. Mutually exclusive with the other source-* fields in practice. */
      sourceScaffoldInspectionId: '', /* Rev.08 — set when this ACT record was forwarded from the Scaffold Inspection Register's "Escalate to Action" button. Mutually exclusive with the other source-* fields in practice. */
      sourceFirePumpLogId: '', /* Rev.09 — set when this ACT record was forwarded from the Fire Pump Test Log's "Escalate to Action" button. Mutually exclusive with the other source-* fields in practice. */
      sourceFireProtectionSystemsId: '', /* Rev.131 (Issam, text chat, 2026-12-05) — set when this ACT record was forwarded from the Fire Protection System Testing Log's "Escalate to Action" button (keyed by 'Inspection ID'). The checklist page already called window.open('action-register.html?fromFireProtectionSystems=...'), but this wizard had no handler for it at all — confirmed-missing gap, fixed to mirror Fire Pump exactly. Mutually exclusive with the other source-* fields in practice. */
      sourceEyewashShowerId: '', /* Rev.132 (Issam, voice+text, 2026-12-05 — "apply the same adjustment for all webpages on group a,b and c") — same confirmed-missing-handler gap as Fire Protection Systems: eyewash-shower-testing.html already called window.open('action-register.html?fromEyewashShower=...'), keyed by 'Inspection ID' on the eyewash_shower_testing tab. Mutually exclusive with the other source-* fields in practice. */
      sourceCompressedGasId: '', /* Rev.132 — same gap: compressed-gas-inspection.html already called window.open('action-register.html?fromCompressedGas=...'), keyed by 'Inspection ID' on the compressed_gas_inspection tab. Mutually exclusive with the other source-* fields in practice. */
      sourceMachineSafeguardingId: '', /* Rev.132 — same gap: machine-safeguarding.html already called window.open('action-register.html?fromMachineSafeguarding=...'), keyed by 'Inspection ID' on the machine_safeguarding tab. Mutually exclusive with the other source-* fields in practice. */
      sourceVehiclePreuseId: '', /* Rev.132 — same gap: vehicle-preuse-inspection.html already called window.open('action-register.html?fromVehiclePreuse=...'), keyed by 'Inspection ID' on the vehicle_preuse_inspection tab. Mutually exclusive with the other source-* fields in practice. */
      sourceFireExtinguisherInspectionId: '', /* Rev.132 — a SECOND, separate confirmed-missing gap on fire-extinguisher-log.html: its per-unit FE Inspection Log table (tab fe_inspection_log, idCol 'Inspection ID') also calls window.open('action-register.html?fromFireExtinguisher=...') — distinct from the already-wired fromFireExtinguisherRound (the grouped-round hand-off). Mutually exclusive with the other source-* fields in practice. */
      sourceSecurityPatrolId: '', /* Rev.132 — a bonus finding outside Group A/B/C proper, caught by the same sweep: security-patrol-log.html (tab security_patrol, idCol 'Patrol ID') calls window.open('action-register.html?fromSecurityPatrol=...'), which is a DIFFERENT feature from sourcePatrolId above (that one is the Security Operations Hub's Patrol Tour, security-hub.html, keyed by a different 'patrolId' ctx shape) — this register's own escalate button had no handler at all. Mutually exclusive with the other source-* fields in practice. */
      sourcePpeIssuanceId: '', /* Rev.132 (Issam, voice+text, 2026-12-05 — "apply the same adjustment... start on the 5 pages that have none yet") — Group B's PPE Issuance (ppe-issuance.html, Individual Issuance table, tab ppe_issuance_indiv, idCol 'Record ID') had no escalate button on the page at all; one was added, wired here for the first time. Mutually exclusive with the other source-* fields in practice. */
      sourceAreaInspectionId: '', /* Rev.132 — Group C's Area Shift Inspection (area-inspection.html + area-inspection-mobile.html, tab area_inspection, idCol 'Record ID') had no escalate button on either version at all; one was added to both, wired here for the first time. Mutually exclusive with the other source-* fields in practice. */
      sourceEmergencyReadinessId: '', /* Rev.133 (Issam, voice, 2026-12-05 — "build the page... monthly readiness check") — the second, previously-missing half of Group C's Emergency Preparedness item: a brand-new Monthly Readiness Check register (emergency-readiness-check.html + checklist-mobile.html's 'emergencyreadiness' type, tab emergency_readiness_check, idCol 'Check ID'), distinct from the Mock Drill Register (sourceDrillId above), which covers the periodic drill rather than this monthly equipment walk. Mutually exclusive with the other source-* fields in practice. */
      sourceCraneLiftingId: '', /* Rev.10 — set when this ACT record was forwarded from the Crane & Lifting Pre-Use Inspection Checklist's "Escalate to Action" button. Mutually exclusive with the other source-* fields in practice. */
      sourceFirstAidKitId: '', /* Rev.11 — set when this ACT record was forwarded from the First Aid Kit Monthly Inspection's "Escalate to Action" button. Mutually exclusive with the other source-* fields in practice. */
      sourceContractorComplianceId: '', /* Rev.12 (Issam, 2026-10-15) — set when this ACT record was forwarded from the Contractor Compliance Log's "Escalate to Action" button. Mutually exclusive with the other source-* fields in practice. */
      sourceOhSurveillanceId: '', /* Rev.13 (Issam, 2026-10-15) — set when this ACT record was forwarded from the OH Surveillance Log's "Escalate to Action" button. Carries only the Round ID — never a worker name or ID, matching that register's privacy-by-design. Mutually exclusive with the other source-* fields in practice. */
      sourceChemicalSdsId: '', /* Rev.14 (Issam, 2026-10-17) — set when this ACT record was forwarded from the Chemical Inventory (GHS) SDS Review Log's "Escalate to Action" button. Carries a Review Ref — this is a paperwork/compliance chase (requesting an updated or missing supplier SDS), never a physical-safety emergency. Mutually exclusive with the other source-* fields in practice. */
      sourceViolationId: '', /* Rev.15 (Issam, 2026-11-01) — set when this ACT record was forwarded from the HSE Violation Register's "Escalate to Action" button, for a repeat-offender/category-pattern case per Clause 10.2. Carries only the Violation Ref — never the employee's name — matching the Violation Register's own confidentiality notice; ctx.description is built the same privacy-conscious way. Mutually exclusive with the other source-* fields in practice. */
      sourceForkliftInspectionId: '', /* Rev.16 (Issam, 2026-11-02) — set when this ACT record was forwarded from the Forklift Inspection Register's "Escalate to Action" button. Mutually exclusive with the other source-* fields in practice. */
      sourceCraneInspectionId: '', /* Rev.17 (Issam, 2026-11-11) — set when this ACT record was forwarded from the Crane Inspection Checklist's (crane-inspection.html) "Escalate to Action" button. NOT the same as sourceCraneLiftingId above (that was the retired crane-lifting.html checklist section, keyed by 'Entry ID' — this one is keyed by 'Inspection ID'). Mutually exclusive with the other source-* fields in practice. */
      sourceLotoJobId: '', /* Rev.18 (Issam, voice, 2026-11-17) — set when this ACT record was forwarded from the LOTO Register's own Job record ('register' table, keyed by 'LOTO ID') — NOT the Station Audit (sourceLotoAuditId above). Part of the Rev.51 PTW-wide change: every PTW-linked checklist gets one Escalate button instead of its own Corrective Action fields. Mutually exclusive with the other source-* fields in practice. */
      sourceHarnessId: '', /* Rev.19 (Issam, voice, 2026-11-17) — set when this ACT record was forwarded from the Harness &amp; Fall Protection Inspection's "Escalate to Action" button (keyed by 'Inspection ID'). Mutually exclusive with the other source-* fields in practice. */
      sourceHotWorkId: '', /* Rev.20 (Issam, voice, 2026-11-17) — set when this ACT record was forwarded from the Hot Work Checklist's "Escalate to Action" button (keyed by 'Record ID'). Mutually exclusive with the other source-* fields in practice. */
      sourcePaintingId: '', /* Rev.21 (Issam, voice, 2026-11-17) — set when this ACT record was forwarded from the Painting Checklist's "Escalate to Action" button (keyed by 'Checklist ID'). Mutually exclusive with the other source-* fields in practice. */
      sourceCivilWorkId: '', /* Rev.22 (Issam, voice, 2026-11-17) — set when this ACT record was forwarded from the Civil Work Checklist's "Escalate to Action" button (keyed by 'Checklist ID'). Mutually exclusive with the other source-* fields in practice. */
      sourcePipelineId: '', /* Rev.23 (Issam, voice, 2026-11-17) — set when this ACT record was forwarded from the Pipeline (LPG / Oil) Checklist's "Escalate to Action" button (keyed by 'Checklist ID'). Mutually exclusive with the other source-* fields in practice. */
      sourceElectricalId: '', /* Rev.130 (Issam, text chat, 2026-12-05) — set when this ACT record was forwarded from the Electrical Work Checklist's "Escalate to Action" button (keyed by 'Checklist ID'), same pattern as Painting/Civil Work/Pipeline above. Mutually exclusive with the other source-* fields in practice. */
      sourcePatrolId: '', /* Rev.24 (Issam, voice, 2026-11-24) — set when this ACT record was forwarded from the Security Operations Hub's Patrol Tour "📋 Action" button (security-hub.html), keyed by the Patrol ID the item was answered on. Mutually exclusive with the other source-* fields in practice. */
      residualLevel: '', /* Point 4 — RA Residual Level, required before an incident-linked ACT/CAPA record can be set to Closed; see actionFormHtml()/onSaveAction(). */
      residualComment: '',
      likelihood: '', /* Rev.121 — ACT lane's mandatory Risk Rating pick (1-5); see ratingFieldHTML()/onSaveAction(). */
      consequence: '', /* Rev.121 — ACT lane's mandatory Risk Rating pick (1-5); see ratingFieldHTML()/onSaveAction(). */
      lockedFromIncident: false,
    };
  }

  /* ── Role gate ────────────────────────────────────────────────
     Site-wide reality check: auth.js is loaded on 26 pages but only
     2 (document-management.html, user-management.html) ever call
     IMS_AUTH.init() to show a login wall. Everywhere else — including
     this page, before this fix — getRole() silently returns 'public'
     forever, which blocked every single click since 'public' has no
     permissions. Failing open when no session exists matches how the
     rest of the portal actually behaves; it only restricts someone
     who IS logged in with a role below what's needed. If a real login
     wall gets added to this page later (IMS_AUTH.init()), these gates
     start meaning something rather than being cosmetic. ──────────── */
  function canRaise() {
    if (!global.IMS_AUTH) return true;
    if (!IMS_AUTH.getUser()) return true; /* no active session on this page — don't block by default */
    return IMS_AUTH.can('add');
  }
  function canEdit() {
    if (!global.IMS_AUTH) return true;
    if (!IMS_AUTH.getUser()) return true;
    return IMS_AUTH.can('edit');
  }
  function canClose() {
    if (!global.IMS_AUTH) return true;
    if (!IMS_AUTH.getUser()) return true; /* see note above — meaningful only once a login wall is active */
    var role = IMS_AUTH.getRole();
    return role === 'admin' || role === 'superadmin';
  }
  /* Reopening a Closed CAPA is deliberately narrower than closing it.
     "IMS Manager" in the real seeded user data (auth.js) is a job TITLE,
     at role 'editor' — not the 'admin' tier canClose() checks. So this
     can't reuse canClose(); it checks the title directly instead. */
  function canReopen() {
    if (!global.IMS_AUTH) return true;
    var session = IMS_AUTH.getUser();
    if (!session) return true;
    if (session.role === 'superadmin') return true;
    if (session.title === 'IMS Manager') return true;
    return false;
  }
  /* Step 1 (the original NC record — description, evidence, source,
     date, severity score, owner assignment) locks once a CAPA has
     been saved at least once. Only the person who CREATED it (not
     whoever's assigned as Owner — those are frequently different
     people) can still edit it afterward, plus Admin/Superadmin as a
     correction override. */
  function canEditStep1() {
    if (!global.IMS_AUTH) return true;
    var session = IMS_AUTH.getUser();
    if (!session) return true;
    if (session.role === 'superadmin') return true;
    if (state.createdById && session.userId === state.createdById) return true;
    return false;
  }
  function currentUserName() {
    return (global.IMS_AUTH && IMS_AUTH.getUser()) ? IMS_AUTH.getUser().name : 'Unknown';
  }

  /* ── Next real ID — read the live sheet, don't guess ─────────
     One register, one 'CAPA ID' column, two independent counters by
     prefix: CAPA- for the full formal lane, ACT- for the lightweight
     lane. Each prefix's sequence is scoped to itself — ACT-2026-003
     existing doesn't affect what CAPA-2026-0XX comes next, and vice
     versa — matching the one-database-two-lanes design. */
  function nextId(cb, prefix) {
    prefix = prefix || 'CAPA';
    var year = new Date().getFullYear();
    fetch(SHEETS_URL + '?tab=capa&action=read')
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var max = 0;
        (data && data.rows ? data.rows : []).forEach(function (row) {
          var idIdx = (data.headers || []).indexOf('CAPA ID');
          if (idIdx < 0) return;
          var m = String(row[idIdx] || '').match(new RegExp(prefix + '-' + year + '-(\\d+)'));
          if (m) max = Math.max(max, parseInt(m[1], 10));
        });
        cb(prefix + '-' + year + '-' + String(max + 1).padStart(3, '0'));
      })
      .catch(function () {
        /* Can't verify the live sheet from this environment — fall back to a
           timestamp-suffixed ID and flag it plainly rather than silently guess a
           sequential number that might collide. */
        cb(prefix + '-' + year + '-PENDING' + Date.now().toString().slice(-4));
      });
  }

  /* ── Styles / shell (unchanged look, extra footer button) ──── */
  function injectStyles() {
    if (document.getElementById('capa-wiz-styles')) return;
    var s = document.createElement('style');
    s.id = 'capa-wiz-styles';
    s.textContent = [
      '#capa-wiz-wrap{position:fixed;inset:0;background:rgba(10,14,24,.55);z-index:9500;display:flex;align-items:center;justify-content:center;font-family:Arial,sans-serif}',
      '#capa-wiz-box{background:#fff;border-radius:10px;box-shadow:0 20px 60px rgba(0,0,0,.4);width:640px;max-width:94vw;max-height:90vh;overflow:auto}',
      '.cw-hdr{background:#1B2A4A;color:#fff;padding:16px 22px}',
      '.cw-hdr h3{margin:0 0 4px;font-size:15px}',
      '.cw-steps{display:flex;gap:6px;margin-top:10px;flex-wrap:wrap}',
      '.cw-step-pill{font-size:9.5px;padding:3px 9px;border-radius:10px;background:rgba(255,255,255,.12);color:rgba(255,255,255,.6)}',
      '.cw-step-pill.active{background:#C9A84C;color:#1B2A4A;font-weight:700}',
      '.cw-body{padding:20px 22px}',
      '.cw-field{margin-bottom:14px}',
      '.cw-field label{display:block;font-size:11px;font-weight:700;color:#1B2A4A;margin-bottom:5px}',
      '.cw-field .cw-hint{font-size:10.5px;color:#7a869a;margin-top:3px}',
      '.cw-field input,.cw-field select,.cw-field textarea{width:100%;border:1px solid #c8d4e8;border-radius:6px;padding:8px 10px;font-size:12.5px;font-family:Arial,sans-serif;box-sizing:border-box}',
      '.cw-field textarea{min-height:64px;resize:vertical}',
      '.cw-sev-banner{border-radius:8px;padding:12px 14px;margin-bottom:14px;font-size:11.5px;line-height:1.6}',
      '.cw-sev-banner.crit{background:#fff1f2;border:1px solid #fecdd3;color:#7a1a1a}',
      '.cw-sev-banner.major{background:#fff7ed;border:1px solid #fed7aa;color:#7a4a10}',
      '.cw-sev-banner.minor{background:#fffbeb;border:1px solid #fde68a;color:#7a5800}',
      '.cw-sev-banner.neutral{background:#f3f4f6;border:1px solid #d1d5db;color:#4b5563}',
      '.cw-footer{display:flex;justify-content:space-between;align-items:center;padding:14px 22px;border-top:1px solid #eef1f6;gap:10px;flex-wrap:wrap}',
      '.cw-btn{border:none;border-radius:6px;padding:9px 16px;font-size:11.5px;font-weight:700;cursor:pointer;font-family:Arial,sans-serif}',
      '.cw-btn.primary{background:#C9A84C;color:#1B2A4A}',
      '.cw-btn.ghost{background:#eef1f6;color:#1B2A4A}',
      '.cw-btn.save-later{background:#EBF3FB;color:#1565C0}',
      '.cw-btn:disabled{opacity:.45;cursor:not-allowed}',
      '.cw-blocked{padding:40px 22px;text-align:center;color:#5A6478;font-size:12.5px}',
      '.cw-picker-row{display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border:1px solid #eef1f6;border-radius:6px;margin-bottom:8px;cursor:pointer}',
      '.cw-picker-row:hover{background:#f9fafb}',
      '.cw-picker-stage{font-size:9.5px;font-weight:700;padding:2px 8px;border-radius:8px;background:#EBF3FB;color:#1565C0}',
    ].join('\n');
    document.head.appendChild(s);
  }

  function render() {
    var mount = document.getElementById('capa-wizard-mount');
    if (!mount) return;

    if (!canRaise()) {
      mount.innerHTML = wrapShell('<div class="cw-blocked">Your current role does not have permission to raise or edit a CAPA.<br>Sign in as a contributor, editor or admin to continue.</div>'
        + '<div class="cw-footer"><span></span><button class="cw-btn ghost" id="cw-close">Close</button></div>');
      bindShellEvents();
      return;
    }

    if (state.lane === 'ACT') {
      mount.innerHTML = wrapShell(actionFormHtml() + actionFooterHTML());
      bindShellEvents();
      bindStepEvents(); /* owner-select/manual-toggle AND (Rev.157) evidence-add/remove bindings — only the #cw-score listener is a no-op here, that element isn't in this form */
      wireActionRating_(); /* Rev.121 — live Risk Score/Severity recompute as Likelihood/Consequence are picked */
      var saveBtn = document.getElementById('cw-act-save');
      if (saveBtn) saveBtn.addEventListener('click', onSaveAction);
      /* Issam, 2026-10-07 — Continuing a saved Action had no progress-
         update log or evidence trail at all, unlike a full CAPA's
         Implementation panel. Only meaningful once the Action already
         has an ID (nothing to log progress against on first raise), so
         this fetches and fills in the placeholder the form just
         rendered rather than blocking the form on the network round
         trip. Reuses the same capa_log tab and loadLog()/uploadEvidence()
         plumbing the full CAPA flow already uses — Action IDs (ACT-…)
         match on CAPA ID there exactly the same way. */
      if (state.capaId) loadLog(state.capaId, function (entries) { renderActionProgressArea(entries); });
      return;
    }

    var stepHtml = [stepIntake, stepContainment, stepRCA, stepCAPlan][currentStep - 1]();
    mount.innerHTML = wrapShell(stepsPillsHTML() + idBannerHTML() + stepHtml + footerHTML());
    bindShellEvents();
    bindStepEvents();
  }

  function wrapShell(inner) {
    var title = state.capaId ? 'Continue ' + state.capaId : (state.lane === 'ACT' ? 'Raise Action' : 'Raise New CAPA');
    var subtitle = state.lane === 'ACT'
      ? 'Lightweight lane — description, owner, due date, status. No RCA, no approval gate.'
      : 'L4-1000-R-01 · Steps follow proc-c10.html §5';
    return '<div id="capa-wiz-wrap"><div id="capa-wiz-box">'
      + '<div class="cw-hdr"><h3>' + title + '</h3>'
      + '<div style="font-size:11px;opacity:.75">' + subtitle + '</div></div>'
      + '<div class="cw-body">' + inner + '</div>'
      + '</div></div>';
  }

  /* ── Lightweight Action lane — one form, one save, no steps ──
     Only ever entered via openFromIncident() with lane='ACT' (Low/
     Moderate RA Level) — never a freestanding "Raise Action" choice
     outside the Incident Register, matching the design: plain Actions
     escalate from an incident, CAPA is raised deliberately/manually. */
  function actionFormHtml() {
    var fromHint = state.sourceIncidentId
      ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Incident <strong>' + esc(state.sourceIncidentId) + '</strong> — RA Level Low/Moderate, so this stays a plain Action: no root cause analysis, no approval gate.</div>'
      : (state.sourceDrillId
        ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Mock Drill <strong>' + esc(state.sourceDrillId) + '</strong> — a plain Action: no root cause analysis, no approval gate.</div>'
        : (state.sourceLotoAuditId
          ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from LOTO Station Audit <strong>' + esc(state.sourceLotoAuditId) + '</strong> — a plain Action covering every non-conformity found in that audit: no root cause analysis, no approval gate. Closing this Action automatically closes that audit record too.</div>'
          : (state.sourceConfinedSpaceEntryId
            ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Confined Space Entry <strong>' + esc(state.sourceConfinedSpaceEntryId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that entry record too.</div>'
            : (state.sourceHeatStressLogId
              ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Heat Stress / WBGT Log <strong>' + esc(state.sourceHeatStressLogId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that log entry too.</div>'
              : (state.sourceScaffoldInspectionId
                ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Scaffold Inspection <strong>' + esc(state.sourceScaffoldInspectionId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that inspection record too.</div>'
                : (state.sourceFirePumpLogId
                  ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Fire Pump Test Log <strong>' + esc(state.sourceFirePumpLogId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that log sheet too.</div>'
                  : (state.sourceFireProtectionSystemsId
                    ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Fire Protection System Testing <strong>' + esc(state.sourceFireProtectionSystemsId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that inspection record too.</div>'
                    : (state.sourceCraneLiftingId
                    ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Crane &amp; Lifting Inspection <strong>' + esc(state.sourceCraneLiftingId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that inspection entry too.</div>'
                    : (state.sourceCraneInspectionId
                      ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Crane Inspection <strong>' + esc(state.sourceCraneInspectionId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that inspection entry too.</div>'
                      : (state.sourceFirstAidKitId
                        ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from First Aid Kit Inspection <strong>' + esc(state.sourceFirstAidKitId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that inspection entry too.</div>'
                        : (state.sourceContractorComplianceId
                          ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Contractor Compliance Review <strong>' + esc(state.sourceContractorComplianceId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that review entry too.</div>'
                          : (state.sourceOhSurveillanceId
                            ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from OH Surveillance Round <strong>' + esc(state.sourceOhSurveillanceId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that round too.</div>'
                            : (state.sourceChemicalSdsId
                              ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Chemical Inventory SDS Review <strong>' + esc(state.sourceChemicalSdsId) + '</strong> — a plain Action chasing a supplier SDS, not a physical-safety emergency: no root cause analysis, no approval gate. Closing this Action automatically closes that review entry too.</div>'
                              : (state.sourceViolationId
                                ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from HSE Violation Register <strong>' + esc(state.sourceViolationId) + '</strong> — a repeat-offender/pattern escalation under Clause 10.2: no root cause analysis, no approval gate. The employee is not named here; see the Violation Register (Safety/Managers/CEO access) for details.</div>'
                                : (state.sourceForkliftInspectionId
                                  ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Forklift Inspection <strong>' + esc(state.sourceForkliftInspectionId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that inspection record too.</div>'
                                  : (state.sourceLotoJobId
                                    ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from LOTO Job <strong>' + esc(state.sourceLotoJobId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that job record too.</div>'
                                    : (state.sourceHarnessId
                                      ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Harness &amp; Fall Protection Inspection <strong>' + esc(state.sourceHarnessId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that inspection record too.</div>'
                                      : (state.sourceHotWorkId
                                        ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Hot Work Checklist <strong>' + esc(state.sourceHotWorkId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that checklist record too.</div>'
                                        : (state.sourcePaintingId
                                          ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Painting Checklist <strong>' + esc(state.sourcePaintingId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that checklist record too.</div>'
                                          : (state.sourceCivilWorkId
                                            ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Civil Work Checklist <strong>' + esc(state.sourceCivilWorkId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that checklist record too.</div>'
                                            : (state.sourcePipelineId
                                              ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Pipeline (LPG / Oil) Checklist <strong>' + esc(state.sourcePipelineId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that checklist record too.</div>'
                                              : (state.sourceElectricalId
                                                ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Electrical Work Checklist <strong>' + esc(state.sourceElectricalId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that checklist record too.</div>'
                                                : (state.sourcePatrolId
                                                  ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Security Patrol Tour <strong>' + esc(state.sourcePatrolId) + '</strong> — a plain Action: no root cause analysis, no approval gate.</div>'
                                                  : (state.sourceFireExtinguisherRoundId
                                                    ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Fire Extinguisher Round <strong>' + esc(state.sourceFireExtinguisherRoundId) + '</strong> — one Action covering every unit with a finding in that round (Monthly Inspection or Annual Service): no root cause analysis, no approval gate. Closing this Action automatically closes that round too.</div>'
                                                    : (state.sourceEyewashShowerId
                                                      ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Eyewash and Shower Testing <strong>' + esc(state.sourceEyewashShowerId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that inspection record too.</div>'
                                                      : (state.sourceCompressedGasId
                                                        ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Compressed Gas Inspection <strong>' + esc(state.sourceCompressedGasId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that inspection record too.</div>'
                                                        : (state.sourceMachineSafeguardingId
                                                          ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Machine Safeguarding Inspection <strong>' + esc(state.sourceMachineSafeguardingId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that inspection record too.</div>'
                                                          : (state.sourceVehiclePreuseId
                                                            ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Vehicle Pre-Use Inspection <strong>' + esc(state.sourceVehiclePreuseId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that inspection record too.</div>'
                                                            : (state.sourceFireExtinguisherInspectionId
                                                              ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Fire Extinguisher Inspection <strong>' + esc(state.sourceFireExtinguisherInspectionId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that inspection record too.</div>'
                                                              : (state.sourceSecurityPatrolId
                                                                ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Security Patrol Log <strong>' + esc(state.sourceSecurityPatrolId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that patrol record too.</div>'
                                                                : (state.sourcePpeIssuanceId
                                                                  ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from PPE Issuance <strong>' + esc(state.sourcePpeIssuanceId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that issuance record too.</div>'
                                                                  : (state.sourceAreaInspectionId
                                                                    ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Area Shift Inspection <strong>' + esc(state.sourceAreaInspectionId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that inspection record too.</div>'
                                                                    : (state.sourceEmergencyReadinessId
                                                                      ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Emergency Preparedness Monthly Readiness Check <strong>' + esc(state.sourceEmergencyReadinessId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that readiness check too.</div>'
                                                                      : '')))))))))))))))))))))))))))))))));
    /* Point 4 — RA Residual Level, required before closing an
       incident-linked Action. Shown whenever this record is linked to
       an incident (sourceIncidentId set) — not just when Status is
       currently Closed, since the person may be about to set it to
       Closed in this very save and the field needs to already be
       visible and fillable for that. Validated in onSaveAction(). */
    var residualHtml = state.sourceIncidentId
      ? '<div class="cw-field"><label>RA Residual Level <span style="font-weight:400;opacity:.7">(required to close — risk level after this action is implemented)</span></label>'
        + '<select id="cw-act-residual-level">' + ['', 'Low', 'Medium', 'High', 'Critical'].map(function (o) {
          return '<option value="' + o + '"' + (o === state.residualLevel ? ' selected' : '') + '>' + (o || '-- select --') + '</option>';
        }).join('') + '</select></div>'
        + '<div class="cw-field"><label>Residual assessment comment <span style="font-weight:400;opacity:.7">(optional)</span></label>'
        + '<textarea id="cw-act-residual-comment" placeholder="What changed since the raw assessment">' + esc(state.residualComment) + '</textarea></div>'
      : '';
    /* Progress log + evidence — only once the Action has a real ID to
       log against (i.e. this is "Continue ACT-…", not a first-time
       "Raise Action"). Filled in asynchronously right after render();
       see the loadLog() call in render(). */
    var progressHtml = state.capaId
      ? '<div class="cw-field" style="margin-top:6px"><label>Progress updates</label></div>'
        + '<div id="cw-act-progress-area"><div class="cw-hint">Loading progress log…</div></div>'
      : '';
    // Rev.157 (Issam, voice, 2026-12-06 — "the evidence field should
    // appear from the time of the starting form of the action... the
    // photo which is existing on the evidence is the photo which is
    // loaded on the checklist"): this lightweight ACT lane never showed
    // an Evidence field at all until the Action already had an ID (see
    // progressHtml above, and renderActionProgressArea's own separate
    // "Add progress update" evidence file) — so a checklist's forwarded
    // photo links (applyForwardedEvidence_()) had nowhere to appear on
    // first raise. Reuses the exact same evidenceFieldHTML() the full
    // CAPA lane's Step 1 already uses (same 📎 preview links, same "Add
    // Evidence" upload button for attaching more by hand) rather than
    // building a second, parallel evidence UI — never locked here, since
    // an Action's evidence isn't gated behind any approval step the way
    // a CAPA's Step 1 can be.
    return fromHint
      + ratingFieldHTML()
      + '<div class="cw-field"><label>Action description</label>'
      + '<textarea id="cw-act-desc" placeholder="What needs to be done">' + esc(state.caAction || state.description) + '</textarea></div>'
      + evidenceFieldHTML(false)
      + ownerFieldHTML(false)
      + '<div class="cw-field"><label>Due date</label>'
      + '<input type="date" id="cw-act-due" value="' + esc(state.caDueDate) + '"></div>'
      + '<div class="cw-field"><label>Status</label>'
      + '<select id="cw-act-status">' + ['Open', 'In Progress', 'Closed'].map(function (o) {
        return '<option' + (o === state.status ? ' selected' : '') + '>' + o + '</option>';
      }).join('') + '</select></div>'
      + residualHtml
      + progressHtml;
  }

  /* Fills in #cw-act-progress-area once loadLog() resolves — same feed
     styling as the full CAPA Implementation panel's log, plus a
     lightweight "add an update" form (note + optional evidence file).
     No status-advance buttons here (ACT lane's Status is just the
     plain select above, not a staged workflow) and no verification/
     closure gate (that's full-CAPA territory) — just the log Issam
     asked for. */
  function renderActionProgressArea(entries) {
    var area = document.getElementById('cw-act-progress-area');
    if (!area) return;
    var feed = entries.length
      ? entries.map(function (e) {
          return '<div style="border-left:3px solid #C9A84C;padding:8px 12px;margin-bottom:8px;background:#f9fafb;border-radius:0 6px 6px 0">'
            + '<div style="font-size:10.5px;color:#7a869a">' + esc(e.date) + ' · ' + esc(e.by) + '</div>'
            + '<div style="font-size:12px;margin-top:3px">' + esc(e.note) + '</div>'
            + (e.photo ? '<a href="' + esc(e.photo) + '" target="_blank" style="font-size:11px;color:#1565C0">📎 View attached evidence</a>' : '')
            + '</div>';
        }).join('')
      : '<div class="cw-hint" style="margin-bottom:12px">No progress entries yet.</div>';
    /* Point (Issam, 2026-10-10): after logging progress on an Action,
       there was no way to close it from here at all — "Log Update"
       only ever adds a note, and closing meant scrolling back up to
       the plain Status dropdown and hitting "Save Action" instead,
       which wasn't obvious next to the progress log. Mirrors the full
       CAPA Implementation panel's "Log & Mark Completed" button
       (renderImplBody/submitProgress above): one click both logs the
       closing note/evidence and flips Status to Closed. The RA
       Residual Level gate (onSaveAction's own hard requirement for any
       incident-linked Action) applies here too. */
    var addForm = state.status !== 'Closed'
      ? '<div class="cw-field"><label>Add progress update</label>'
        + '<textarea id="cw-act-note" placeholder="What was done since the last update"></textarea></div>'
        + '<div class="cw-field"><label>Evidence file (optional)</label>'
        + '<input type="file" id="cw-act-evidence-file" accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation">'
        + '<div class="cw-hint">Photo, PDF, Word, Excel, or PowerPoint — whatever the actual evidence is.</div></div>'
        + '<button class="cw-btn ghost" id="cw-act-log-btn">Log Update</button> '
        + '<button class="cw-btn primary" id="cw-act-log-close-btn">Log &amp; Close Action</button>'
      : '<div class="cw-hint">Closed — no further progress updates.</div>';
    area.innerHTML = feed + addForm;
    var logBtn = document.getElementById('cw-act-log-btn');
    if (logBtn) logBtn.addEventListener('click', submitActionProgress);
    var logCloseBtn = document.getElementById('cw-act-log-close-btn');
    if (logCloseBtn) logCloseBtn.addEventListener('click', submitActionProgressAndClose);
  }

  /* Saving-lock mirrors submitProgress()'s own guard — prevents a
     double-click writing two log rows before the first request settles. */
  var actProgressSaving = false;
  function submitActionProgress() {
    if (actProgressSaving) return;
    var note = val('cw-act-note');
    var fileInput = document.getElementById('cw-act-evidence-file');
    var file = fileInput && fileInput.files ? fileInput.files[0] : null;
    if (!note.trim()) { alert('Add a note before logging (or attach evidence alongside one).'); return; }

    actProgressSaving = true;
    var btn = document.getElementById('cw-act-log-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }

    uploadEvidence(file, state.capaId, function (evidenceLink) {
      var logRow = {
        'Log ID': 'LOG-' + state.capaId + '-' + Date.now(),
        'CAPA ID': state.capaId,
        'Date': new Date().toISOString().split('T')[0],
        'Note': note,
        'Photo URL': evidenceLink || '',
        'Logged By': currentUserName(),
        'Status Change': '',
      };
      fetch(SHEETS_URL + '?action=write&tab=' + LOG_TAB, { method: 'POST', body: JSON.stringify([logRow]) })
        .then(function (r) { return r.json(); })
        .then(function (result) {
          actProgressSaving = false;
          if (!(result && result.status === 'ok')) {
            if (btn) { btn.disabled = false; btn.textContent = 'Log Update'; }
            alert('Log entry did not confirm success: ' + JSON.stringify(result) + '\nConfirm the "' + LOG_TAB + '" tab exists on the live sheet with the right headers.');
            return;
          }
          loadLog(state.capaId, function (entries) { renderActionProgressArea(entries); });
        })
        .catch(function (err) {
          actProgressSaving = false;
          if (btn) { btn.disabled = false; btn.textContent = 'Log Update'; }
          alert('Could not reach the live sheet: ' + err);
        });
    });
  }

  /* "Log & Close Action" — one click logs the closing note/evidence
     AND flips the sheet Status to Closed, same two-step-in-one pattern
     as the full CAPA Implementation panel's submitProgress(statusChange)
     above. Pulls Status/Residual fields from the outer form into state
     first (mirrors onSaveAction()) since this button bypasses the
     separate "Save Action" button entirely, and enforces the same RA
     Residual Level gate for any incident-linked Action. */
  function submitActionProgressAndClose() {
    if (actProgressSaving) return;
    var note = val('cw-act-note');
    var fileInput = document.getElementById('cw-act-evidence-file');
    var file = fileInput && fileInput.files ? fileInput.files[0] : null;
    if (!note.trim()) { alert('Add a closing note before marking this Action Closed.'); return; }

    if (document.getElementById('cw-act-residual-level')) {
      state.residualLevel = val('cw-act-residual-level');
      state.residualComment = val('cw-act-residual-comment');
    }
    if (state.sourceIncidentId && !state.residualLevel) {
      alert('RA Residual Level is required before this Action can be closed — select the risk level as it stands after the corrective action (in the field above), then try again.');
      return;
    }

    actProgressSaving = true;
    var btn = document.getElementById('cw-act-log-close-btn');
    var logOnlyBtn = document.getElementById('cw-act-log-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    if (logOnlyBtn) logOnlyBtn.disabled = true;

    function restoreButtons() {
      actProgressSaving = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Log & Close Action'; }
      if (logOnlyBtn) logOnlyBtn.disabled = false;
    }

    uploadEvidence(file, state.capaId, function (evidenceLink) {
      var logRow = {
        'Log ID': 'LOG-' + state.capaId + '-' + Date.now(),
        'CAPA ID': state.capaId,
        'Date': new Date().toISOString().split('T')[0],
        'Note': note,
        'Photo URL': evidenceLink || '',
        'Logged By': currentUserName(),
        'Status Change': '→ Closed',
      };
      fetch(SHEETS_URL + '?action=write&tab=' + LOG_TAB, { method: 'POST', body: JSON.stringify([logRow]) })
        .then(function (r) { return r.json(); })
        .then(function (result) {
          if (!(result && result.status === 'ok')) {
            restoreButtons();
            alert('Log entry did not confirm success: ' + JSON.stringify(result) + '\nConfirm the "' + LOG_TAB + '" tab exists on the live sheet with the right headers.');
            return;
          }
          var updatePayload = { 'Status': 'Closed' };
          if (state.sourceIncidentId) {
            updatePayload['RA Residual Level'] = state.residualLevel;
            updatePayload['RA Residual Comment'] = state.residualComment || '';
          }
          fetch(SHEETS_URL + '?action=update&tab=capa&idCol=' + encodeURIComponent('CAPA ID') + '&id=' + encodeURIComponent(state.capaId), {
            method: 'POST', body: JSON.stringify(updatePayload),
          })
            .then(function (r) { return r.json(); })
            .then(function () {
              actProgressSaving = false;
              state.status = 'Closed';
              notifyIncidentActionCompleted();
              notifyIncidentResidual();
              notifyLotoAuditActionCompleted();
              notifyConfinedSpaceEntryActionCompleted();
              notifyHeatStressLogActionCompleted();
              notifyScaffoldInspectionActionCompleted();
              notifyFirePumpActionCompleted();
              notifyFireProtectionSystemsActionCompleted();
              notifyCraneLiftingActionCompleted();
              notifyCraneInspectionActionCompleted();
              notifyFirstAidKitActionCompleted();
              notifyContractorComplianceActionCompleted();
              notifyOhSurveillanceActionCompleted();
              notifyChemicalSdsActionCompleted();
              notifyForkliftInspectionActionCompleted();
              notifyLotoJobActionCompleted();
              notifyFireExtinguisherRoundActionCompleted();
              notifyEyewashShowerActionCompleted();
              notifyCompressedGasActionCompleted();
              notifyMachineSafeguardingActionCompleted();
              notifyVehiclePreuseActionCompleted();
              notifyFireExtinguisherInspectionActionCompleted();
              notifySecurityPatrolActionCompleted();
              notifyPpeIssuanceActionCompleted();
              notifyAreaInspectionActionCompleted();
              notifyEmergencyReadinessActionCompleted();
              alert(state.capaId + ' marked Closed.'); closeWizard(); if (global.reloadLive) reloadLive();
            })
            .catch(function (err) { restoreButtons(); alert('Log saved, but status update failed to reach the live sheet: ' + err); });
        })
        .catch(function (err) {
          restoreButtons();
          alert('Could not reach the live sheet: ' + err);
        });
    });
  }

  function actionFooterHTML() {
    return '<div class="cw-footer">'
      + '<div><button class="cw-btn ghost" id="cw-cancel">Cancel</button></div>'
      + '<div><button class="cw-btn primary" id="cw-act-save">' + (saving ? 'Saving…' : 'Save Action') + '</button></div>'
      + '</div>';
  }

  function onSaveAction() {
    state.caAction = val('cw-act-desc');
    state.caDueDate = val('cw-act-due');
    state.status = val('cw-act-status');
    if (document.getElementById('cw-owner')) { state.caOwner = val('cw-owner'); state.caOwnerEmail = val('cw-owner-email'); }
    if (document.getElementById('cw-act-residual-level')) {
      state.residualLevel = val('cw-act-residual-level');
      state.residualComment = val('cw-act-residual-comment');
    }
    if (!state.caAction.trim()) { alert('Enter a short action description.'); return; }
    if (!state.caOwnerEmail) { alert('Owner email is required — overdue reminders are sent there automatically.'); return; }
    /* Rev.121 (Issam, voice+text, 2026-12-04/05) — "It should be
       mandatory": Risk Rating is required on every save of an Action,
       not only the first — defended again here rather than trusted to
       wireActionRating_()'s live display alone, same reasoning as
       every other field read via val() just above. */
    state.likelihood = val('cw-act-likelihood');
    state.consequence = val('cw-act-consequence');
    if (!state.likelihood || !state.consequence) {
      alert('Risk Rating is required — pick both Likelihood and Consequence before this Action can be saved.');
      return;
    }
    state.score = Number(state.likelihood) * Number(state.consequence);
    /* Point 4 — closure is gated on a Residual Level for any Action
       linked to an incident. This is a hard requirement, not a
       reminder: closing without recording what the risk looks like
       after the fix defeats the point of tracking it at all. */
    if (state.status === 'Closed' && state.sourceIncidentId && !state.residualLevel) {
      alert('RA Residual Level is required before this Action can be closed — select the risk level as it stands after the corrective action.');
      return;
    }
    persistAction();
  }

  function idBannerHTML() {
    if (!state.capaId) {
      return '<div class="cw-sev-banner neutral">A real CAPA ID is assigned on first save (read from the live register to avoid collisions) — not shown yet.</div>';
    }
    return '<div class="cw-sev-banner neutral"><strong>' + state.capaId + '</strong> — resuming a previously saved CAPA.</div>';
  }

  function stepsPillsHTML() {
    return '<div class="cw-steps" style="margin:-6px 0 16px">' + STEP_TITLES.map(function (t, i) {
      return '<span class="cw-step-pill' + (i + 1 === currentStep ? ' active' : '') + '">' + t + '</span>';
    }).join('') + '</div>';
  }

  function footerHTML() {
    var backDisabled = currentStep === 1 ? 'disabled' : '';
    var nextLabel = currentStep === 4 ? 'Finish & Save' : 'Next →';
    var step1Locked = currentStep === 1 && !!state.capaId && !canEditStep1();
    var saveLaterBtn = step1Locked
      ? '<button class="cw-btn save-later" id="cw-save-later" disabled title="Locked — nothing to save while Step 1 is read-only">💾 Save &amp; Continue Later</button>'
      : '<button class="cw-btn save-later" id="cw-save-later">💾 Save &amp; Continue Later</button>';
    return '<div class="cw-footer">'
      + '<div><button class="cw-btn ghost" id="cw-cancel">Cancel</button> '
      + '<button class="cw-btn ghost" id="cw-back" ' + backDisabled + '>← Back</button></div>'
      + '<div>' + saveLaterBtn + ' '
      + '<button class="cw-btn primary" id="cw-next">' + nextLabel + '</button></div>'
      + '</div>';
  }

  /* Evidence attachment for Step 1 — reuses the same broad file-type
     acceptance and upload mechanism already built for the ML-01
     implementation log (any image, PDF, Word, Excel, PowerPoint).
     Shown as its own confirmation line rather than relying on the
     native file input's own label, because re-rendering the whole
     step (e.g. every keystroke in the risk-score field) recreates a
     fresh <input type="file"> that always shows "No file chosen" by
     browser design — without this, it would look like the selection
     was lost even though it's already safely captured in state. */
  function evidenceFieldHTML(locked) {
    var uploadedList = state.initialEvidenceUrls.map(function (url, i) {
      return '<a href="' + esc(url) + '" target="_blank" title="Evidence ' + (i + 1) + '" style="display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;background:#EBF3FB;color:#1565C0;border:1px solid #B5D4F4;border-radius:5px;text-decoration:none;font-size:15px;margin:2px 4px 2px 0">📎</a>';
    }).join('');

    var pendingList = state.initialEvidenceFiles.map(function (f, i) {
      return '<div style="font-size:11.5px;color:#4b5563;margin:2px 0">📎 ' + esc(f.name) + ' — will upload on save '
        + (locked ? '' : '<a href="#" class="cw-evidence-remove" data-idx="' + i + '" style="color:#B71C1C;margin-left:6px">✕ remove</a>') + '</div>';
    }).join('');

    var summary = '';
    if (uploadedList) summary += '<div class="cw-hint" style="margin-bottom:4px">' + uploadedList + '</div>';
    if (pendingList) summary += '<div class="cw-hint">' + pendingList + '</div>';

    if (locked) {
      return '<div class="cw-field"><label>Evidence</label>' + (summary || '<div class="cw-hint">No evidence was attached.</div>') + '</div>';
    }

    return '<div class="cw-field"><label>Evidence (optional — attach as many as needed)</label>'
      + '<input type="file" id="cw-evidence-file" multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation" style="display:none">'
      + '<button type="button" id="cw-evidence-add-btn" style="background:#EBF3FB;color:#1565C0;border:1px solid #B5D4F4;border-radius:5px;padding:8px 16px;font-size:12px;font-weight:700;cursor:pointer">➕ Add Evidence</button>'
      + '<div class="cw-hint">Photo, PDF, Word, Excel, or PowerPoint — select several at once, or add more later the same way.</div>'
      + summary
      + '</div>';
  }

  /* ── Step 1: Intake + Severity ───────────────────────────── */
  function stepIntake() {
    var locked = !!state.capaId && !canEditStep1();
    var lockBanner = locked
      ? '<div class="cw-sev-banner neutral" style="background:#fff7ed;border-color:#fed7aa;color:#7a4a10">🔒 Locked — the original nonconformity record can\'t be changed once a CAPA has been raised. Only ' + esc(state.createdByName || 'the CAPA creator') + ' or the Super Admin can edit this.</div>'
      : '';

    var sevBanner = '';
    if (state.severity) {
      var cls = state.severity.key === 'Critical' ? 'crit' : (state.severity.key === 'Major' ? 'major' : 'minor');
      sevBanner = '<div class="cw-sev-banner ' + cls + '">'
        + '<strong>' + state.severity.key + '</strong> — ' + state.severity.trigger + '<br>'
        + 'Initial action: <strong>' + state.severity.initialAction + '</strong> · '
        + 'Closure target: <strong>' + state.severity.closureDays + ' days</strong> · '
        + 'CEO notification: ' + state.severity.ceoNotify + ' · Final sign-off: ' + state.severity.signOff
        + '</div>';
    } else if (state.score !== '') {
      sevBanner = '<div class="cw-sev-banner neutral">Score below 6 does not meet the threshold for a formal CAPA per proc-c10.html §5. Consider a near-miss / observation entry instead.</div>';
    }
    var dis = locked ? ' disabled' : '';
    var ro = locked ? ' readonly' : '';
    /* Arrived from the Incident Register: Source and Severity are
       system-set from the incident's RA Level (see
       incident-register.html's raLevelToCapaSeverity) and locked here
       — the person decided *whether* to raise a CAPA, not what
       severity it gets. Everything else in Step 1 stays editable. */
    var fromIncidentDis = state.lockedFromIncident ? ' disabled' : '';
    var fromIncidentHint = state.lockedFromIncident
      ? '<div class="cw-hint">Set from Incident ' + esc(state.sourceIncidentId) + '\'s RA Level — not editable here.</div>'
      : '';
    return lockBanner
      + (state.lockedFromIncident ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Incident <strong>' + esc(state.sourceIncidentId) + '</strong> — Description and Source carried over automatically.</div>' : '')
      + '<div class="cw-field"><label>Description of the nonconformity</label>'
      + '<textarea id="cw-desc"' + ro + ' placeholder="What was observed, where, and when">' + esc(state.description) + '</textarea></div>'
      + evidenceFieldHTML(locked)
      + '<div class="cw-field"><label>Source</label>'
      + '<select id="cw-source"' + dis + fromIncidentDis + '>' + ['', 'Internal Audit', 'Certification Audit (TÜV)', 'Incident Investigation', 'Customer Complaint', 'Management Review', 'Other formal NC determination']
        .map(function (o) { return '<option' + (o === state.source ? ' selected' : '') + '>' + o + '</option>'; }).join('') + '</select>' + fromIncidentHint + '</div>'
      + '<div class="cw-field"><label>Date raised</label>'
      + '<input type="date" id="cw-date"' + dis + ' value="' + esc(state.dateRaised) + '"></div>'
      + '<div class="cw-field"><label>Risk score (drives severity classification automatically)</label>'
      + '<input type="number" id="cw-score"' + dis + fromIncidentDis + ' min="0" max="40" value="' + esc(state.score) + '" placeholder="e.g. 15">'
      + '<div class="cw-hint">Critical ≥20 · Major 12–19 · Minor 6–11 (proc-c10.html §5)' + (state.lockedFromIncident ? ' — derived from the incident\'s RA Level, not typed in' : '') + '</div></div>'
      + sevBanner
      + ownerFieldHTML(locked)
      + (locked ? '' : '<div class="cw-sev-banner neutral">A CAPA can be raised with only this step completed — Containment, RCA and the Corrective Action Plan can be added later by whoever picks it up. Use <strong>Save &amp; Continue Later</strong> below.</div>');
  }

  /* Owner picker — pulls from the real registered-user directory
     (auth.js's getUsers(), shared browser localStorage — the wizard
     can read this directly since it runs in the same browser, unlike
     the Apps Script backend which has no access to it at all) so the
     email is correct by construction rather than hand-typed. Falls
     back to manual name+email entry if the directory is empty (e.g.
     this browser has never visited a page that seeds it) or if the
     right person just isn't in the list yet. */
  function ownerFieldHTML(locked) {
    var users = liveUserDirectory || [];
    var dis = locked ? ' disabled' : '';

    if (!state.ownerManualMode && users.length) {
      var options = '<option value="">— Select from registered users —</option>' + users.map(function (u) {
        var sel = (state.caOwner === u.name) ? ' selected' : '';
        return '<option value="' + esc(u.name) + '" data-email="' + esc(u.email) + '"' + sel + '>' + esc(u.name) + ' — ' + esc(u.title) + '</option>';
      }).join('');
      return '<div class="cw-field"><label>Owner</label>'
        + '<select id="cw-owner-select"' + dis + '>' + options + '</select>'
        + '<div class="cw-hint">Email auto-fills from the registered user directory: '
        + (state.caOwnerEmail ? '<strong>' + esc(state.caOwnerEmail) + '</strong>' : 'not selected yet')
        + (locked ? '' : '. <a href="#" id="cw-owner-manual-toggle" style="color:#1565C0">Can\'t find them? Enter manually.</a>') + '</div></div>';
    }

    return '<div class="cw-field"><label>Owner (name)</label>'
      + '<input type="text" id="cw-owner"' + dis + ' value="' + esc(state.caOwner) + '" placeholder="e.g. Furnaces Manager"></div>'
      + '<div class="cw-field"><label>Owner email</label>'
      + '<input type="email" id="cw-owner-email"' + dis + ' value="' + esc(state.caOwnerEmail) + '" placeholder="e.g. furnaces.mgr@sagco.com.sa">'
      + '<div class="cw-hint">Required — overdue reminders are emailed here automatically until this CAPA is marked Closed. '
      + (locked ? '' : (users.length ? '<a href="#" id="cw-owner-manual-toggle" style="color:#1565C0">Choose from registered users instead.</a>' : '(No registered users found in this browser — enter manually, or visit Document Management/User Management once to load the directory.)'))
      + '</div></div>';
  }

  /* ── Step 2: Containment ─────────────────────────────────── */
  function stepContainment() {
    var deadline = state.severity
      ? (state.severity.key === 'Critical' ? 'Same shift (Critical — immediate)' : state.severity.initialAction)
      : '—';
    return ''
      + '<div class="cw-sev-banner minor" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">'
      + 'Containment deadline for this severity: <strong>' + deadline + '</strong></div>'
      + '<div class="cw-field"><label>Immediate action taken to prevent harm, environmental release, or product escape</label>'
      + '<textarea id="cw-containment" placeholder="Leave blank if containment has not started yet">' + esc(state.containment) + '</textarea></div>'
      + '<div class="cw-field"><label>Date/time containment action completed</label>'
      + '<input type="date" id="cw-cont-date" value="' + esc(state.containmentDate) + '"></div>';
  }

  /* ── Step 3: RCA ──────────────────────────────────────────── */
  function stepRCA() {
    if (!state.severity) {
      return '<div class="cw-blocked">Set a risk score in Step 1 first — the RCA method is determined by severity.</div>';
    }
    var opts = rcaOptionsFor(state.severity);
    var method = opts.locked || state.rcaMethod || 'five_why';
    var methodPicker;
    if (opts.locked) {
      methodPicker = '<div class="cw-field"><label>Root cause analysis method</label>'
        + '<input type="text" disabled value="' + (opts.locked === 'ishikawa' ? 'Ishikawa (fishbone) — locked for ' + state.severity.key : '5-Why — locked for ' + state.severity.key) + '">'
        + '<div class="cw-hint">Fixed by severity per proc-c10.html §5; not user-editable.</div></div>';
    } else {
      methodPicker = '<div class="cw-field"><label>Root cause analysis method</label>'
        + '<select id="cw-rca-method">'
        + '<option value="five_why"' + (method === 'five_why' ? ' selected' : '') + '>5-Why</option>'
        + '<option value="ishikawa"' + (method === 'ishikawa' ? ' selected' : '') + '>Ishikawa (fishbone)</option>'
        + '</select><div class="cw-hint">Major is not automatically a fatality/major-incident case — choose Ishikawa only if this one is.</div></div>';
    }
    var detailField = method === 'ishikawa'
      ? '<div class="cw-field"><label>Ishikawa categories explored (People / Process / Equipment / Materials / Environment / Management)</label>'
        + '<textarea id="cw-rca-detail" placeholder="Leave blank if RCA has not started yet">' + esc(state.rcaDetail) + '</textarea></div>'
      : '<div class="cw-field"><label>5-Why chain</label>'
        + '<textarea id="cw-rca-detail" placeholder="Why 1 / Why 2 / ... — leave blank if RCA has not started yet">' + esc(state.rcaDetail) + '</textarea></div>';
    return methodPicker + detailField
      + '<div class="cw-field"><label>Immediate cause identified</label>'
      + '<input type="text" id="cw-rca-immediate" value="' + esc(state.rcaImmediateCause) + '"></div>'
      + '<div class="cw-field"><label>Underlying management-system contributor identified</label>'
      + '<input type="text" id="cw-rca-system" value="' + esc(state.rcaSystemContributor) + '">'
      + '<div class="cw-hint">Required per proc-c10.html — both immediate and systemic causes must be captured, not just the symptom.</div></div>';
  }

  /* ── Step 4: Corrective Action Plan ──────────────────────── */
  function stepCAPlan() {
    var needsApproval = state.severity && (state.severity.key === 'Critical' || state.severity.key === 'Major');
    return ''
      + '<div class="cw-field"><label>Corrective action</label>'
      + '<textarea id="cw-ca-action" placeholder="Leave blank if not yet defined — the CAPA to date via Save & Continue Later">' + esc(state.caAction) + '</textarea></div>'
      + '<div class="cw-field"><label>Due date</label>'
      + '<input type="date" id="cw-ca-due" value="' + esc(state.caDueDate) + '">'
      + (state.severity ? '<div class="cw-hint">Closure target for ' + state.severity.key + ': ' + state.severity.closureDays + ' days from raise date.</div>' : '') + '</div>'
      + (needsApproval
        ? '<div class="cw-field"><label style="display:flex;align-items:center;gap:8px">'
          + '<input type="checkbox" id="cw-ca-approved" style="width:auto"' + (state.caApproved ? ' checked' : '') + '> '
          + 'IMS Manager has reviewed and approved this plan before implementation'
          + '</label><div class="cw-hint">Required for Critical/Major before this can move to Implementation, per proc-c10.html step 4. You can still save without it via Save &amp; Continue Later.</div></div>'
        : '');
  }

  /* ── Event binding ────────────────────────────────────────── */
  function bindShellEvents() {
    var close = document.getElementById('cw-close'); if (close) close.addEventListener('click', closeWizard);
    var cancel = document.getElementById('cw-cancel'); if (cancel) cancel.addEventListener('click', closeWizard);
    var back = document.getElementById('cw-back');
    if (back) back.addEventListener('click', function () { collectStep(); if (currentStep > 1) { currentStep--; render(); } });
    var next = document.getElementById('cw-next'); if (next) next.addEventListener('click', onNext);
    var saveLater = document.getElementById('cw-save-later'); if (saveLater) saveLater.addEventListener('click', onSaveLater);
  }

  /* Captures the Step 1 fields NOT already handled by whichever
     specific listener is about to trigger a re-render (score, owner
     select, evidence file) — without this, typing something into
     Description/Source/Date and then touching any of those three
     would silently wipe it, since a full re-render always rebuilds
     from state, and state was never updated except on Next/Save. */
  function syncStep1UntouchedFields() {
    if (document.getElementById('cw-desc')) state.description = val('cw-desc');
    if (document.getElementById('cw-source')) state.source = val('cw-source');
    if (document.getElementById('cw-date')) state.dateRaised = val('cw-date');
  }

  function bindStepEvents() {
    var score = document.getElementById('cw-score');
    if (score) score.addEventListener('input', function () {
      syncStep1UntouchedFields();
      state.score = score.value;
      state.severity = classify(score.value);
      render();
      var s2 = document.getElementById('cw-score');
      if (s2) { s2.focus(); s2.value = state.score; }
    });

    var ownerSelect = document.getElementById('cw-owner-select');
    if (ownerSelect) ownerSelect.addEventListener('change', function () {
      syncStep1UntouchedFields();
      var opt = ownerSelect.options[ownerSelect.selectedIndex];
      state.caOwner = ownerSelect.value;
      state.caOwnerEmail = ownerSelect.value ? (opt.getAttribute('data-email') || '') : '';
      render();
    });

    var evidenceInput = document.getElementById('cw-evidence-file');
    var evidenceAddBtn = document.getElementById('cw-evidence-add-btn');
    if (evidenceAddBtn && evidenceInput) evidenceAddBtn.addEventListener('click', function () { evidenceInput.click(); });
    if (evidenceInput) evidenceInput.addEventListener('change', function () {
      if (evidenceInput.files && evidenceInput.files.length) {
        syncStep1UntouchedFields();
        for (var i = 0; i < evidenceInput.files.length; i++) state.initialEvidenceFiles.push(evidenceInput.files[i]);
        render(); /* shows the persistent pending-file list immediately */
      }
    });

    document.querySelectorAll('.cw-evidence-remove').forEach(function (link) {
      link.addEventListener('click', function (ev) {
        ev.preventDefault();
        syncStep1UntouchedFields();
        state.initialEvidenceFiles.splice(parseInt(link.getAttribute('data-idx'), 10), 1);
        render();
      });
    });

    var manualToggle = document.getElementById('cw-owner-manual-toggle');
    if (manualToggle) manualToggle.addEventListener('click', function (ev) {
      ev.preventDefault();
      state.ownerManualMode = !state.ownerManualMode;
      render();
    });
  }

  function collectStep() {
    if (currentStep === 1) {
      state.description = val('cw-desc'); state.source = val('cw-source');
      state.dateRaised = val('cw-date'); state.score = val('cw-score');
      state.severity = classify(state.score);
      if (document.getElementById('cw-owner')) { state.caOwner = val('cw-owner'); state.caOwnerEmail = val('cw-owner-email'); }
    } else if (currentStep === 2) {
      state.containment = val('cw-containment'); state.containmentDate = val('cw-cont-date');
    } else if (currentStep === 3) {
      var lockedMethod = state.severity ? rcaOptionsFor(state.severity).locked : null;
      state.rcaMethod = lockedMethod || val('cw-rca-method') || 'five_why';
      state.rcaDetail = val('cw-rca-detail');
      state.rcaImmediateCause = val('cw-rca-immediate');
      state.rcaSystemContributor = val('cw-rca-system');
    } else if (currentStep === 4) {
      state.caAction = val('cw-ca-action'); state.caDueDate = val('cw-ca-due');
      var approvedBox = document.getElementById('cw-ca-approved');
      state.caApproved = approvedBox ? approvedBox.checked : state.caApproved;
    }
  }

  function val(id) { var el = document.getElementById(id); return el ? el.value : ''; }
  function esc(s) { return String(s || '').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  function onNext() {
    collectStep();
    if (currentStep === 1 && !state.severity) {
      alert('Enter a risk score of 6 or higher to classify severity before continuing (scores below 6 are not a formal CAPA per proc-c10.html §5).');
      return;
    }
    if (currentStep === 1 && !state.caOwnerEmail) {
      alert('Owner email is required — overdue reminders are sent there automatically.');
      return;
    }
    if (currentStep === 4) {
      var needsApproval = state.severity && (state.severity.key === 'Critical' || state.severity.key === 'Major');
      if (needsApproval && !state.caApproved) {
        alert('Critical/Major corrective action plans require IMS Manager approval before this can be marked finished. Use Save & Continue Later if approval is still pending.');
        return;
      }
      persist(true);
      return;
    }
    currentStep++;
    render();
  }

  function onSaveLater() {
    collectStep();
    persist(false);
  }

  function closeWizard() {
    var mount = document.getElementById('capa-wizard-mount');
    if (mount) mount.innerHTML = '';
  }

  /* ── Row construction — every field its own column, no
     concatenation, so a resumed CAPA reloads losslessly ───────── */
  function buildRow(finishing) {
    return {
      'CAPA ID': state.capaId || 'PENDING',
      'Type': 'Nonconformance',
      'Source Incident ID': state.sourceIncidentId || '',
      'RA Residual Level': state.residualLevel || '',
      'RA Residual Comment': state.residualComment || '',
      'Severity': state.severity ? state.severity.key : '',
      'Risk Score': state.score,
      'Source': state.source,
      'Description': state.description,
      'Date Raised': state.dateRaised,
      'Owner': state.caOwner,
      'Owner Email': state.caOwnerEmail,
      'Immediate Action': state.containment,
      'Containment Date': state.containmentDate,
      'RCA Method': state.rcaMethod === 'ishikawa' ? 'Ishikawa (fishbone)' : (state.rcaMethod === 'five_why' ? '5-Why' : ''),
      'Root Cause': state.rcaDetail,
      'Immediate Cause': state.rcaImmediateCause,
      'System Contributor': state.rcaSystemContributor,
      'Corrective Action': state.caAction,
      'Due Date': state.caDueDate,
      'CA Plan Approved': state.caApproved ? 'Yes' : 'No',
      'Evidence Required': 'Effectiveness verification pending',
      'Status': state.status || 'Open',
      'Verified': 'No',
      'Process Stage': STAGE_NAMES[currentStep - 1],
      'Definition Complete': finishing ? 'Yes' : 'No',
      'Created By ID': state.createdById,
      'Created By Name': state.createdByName,
      'Created By Email': state.createdByEmail,
    };
  }

  /* Lightweight Action row — deliberately far fewer columns than
     buildRow(): no Severity/Risk Score/RCA/approval fields, because
     the ACT lane never has any of that ceremony to record. Still
     shares the same 'CAPA ID' column (holding an ACT-2026-0XX value)
     and the same sheet tab, per the one-register design. */
  function buildActionRow() {
    return {
      'CAPA ID': state.capaId || 'PENDING',
      'Type': 'Action',
      'Source Incident ID': state.sourceIncidentId || '',
      'Source Observation Case ID': state.sourceObservationCaseId || '',
      'Source Drill ID': state.sourceDrillId || '',
      'Source LOTO Audit ID': state.sourceLotoAuditId || '',
      'Source Confined Space Entry ID': state.sourceConfinedSpaceEntryId || '',
      'Source Heat Stress Log ID': state.sourceHeatStressLogId || '',
      'Source Scaffold Inspection ID': state.sourceScaffoldInspectionId || '',
      'Source Fire Pump Log ID': state.sourceFirePumpLogId || '',
      'Source Fire Protection Systems ID': state.sourceFireProtectionSystemsId || '',
      'Source Eyewash Shower ID': state.sourceEyewashShowerId || '',
      'Source Compressed Gas ID': state.sourceCompressedGasId || '',
      'Source Machine Safeguarding ID': state.sourceMachineSafeguardingId || '',
      'Source Vehicle Preuse ID': state.sourceVehiclePreuseId || '',
      'Source Fire Extinguisher Inspection ID': state.sourceFireExtinguisherInspectionId || '',
      'Source Security Patrol ID': state.sourceSecurityPatrolId || '',
      'Source PPE Issuance ID': state.sourcePpeIssuanceId || '',
      'Source Area Inspection ID': state.sourceAreaInspectionId || '',
      'Source Emergency Readiness ID': state.sourceEmergencyReadinessId || '',
      'Source Crane Lifting ID': state.sourceCraneLiftingId || '',
      'Source Crane Inspection ID': state.sourceCraneInspectionId || '',
      'Source First Aid Kit ID': state.sourceFirstAidKitId || '',
      'Source Contractor Compliance ID': state.sourceContractorComplianceId || '',
      'Source OH Surveillance ID': state.sourceOhSurveillanceId || '',
      'Source Chemical SDS ID': state.sourceChemicalSdsId || '',
      'Source HSE Violation ID': state.sourceViolationId || '',
      'Source Forklift Inspection ID': state.sourceForkliftInspectionId || '',
      'Source LOTO Job ID': state.sourceLotoJobId || '',
      'Source Harness Inspection ID': state.sourceHarnessId || '',
      'Source Hot Work ID': state.sourceHotWorkId || '',
      'Source Painting Checklist ID': state.sourcePaintingId || '',
      'Source Civil Work Checklist ID': state.sourceCivilWorkId || '',
      'Source Pipeline Checklist ID': state.sourcePipelineId || '',
      'Source Electrical Checklist ID': state.sourceElectricalId || '',
      'Source Patrol ID': state.sourcePatrolId || '',
      'RA Residual Level': state.residualLevel || '',
      'RA Residual Comment': state.residualComment || '',
      /* Point (Issam, 2026-10-10): this used to be hardcoded to 'Low'
         regardless of the real score, which action-register.html's
         badgeForSeverity doesn't even recognize (hence a blank "—" on
         every Action row no matter the actual Risk Score). Derived
         from state.score via the SAME classify() used by the full CAPA
         lane just below, so Severity always follows proc-c10.html §5
         for Action records too, not just full CAPAs. */
      'Severity': (classify(state.score) || {}).key || '',
      /* Risk Score — same column name/meaning as the full CAPA lane's
         own 'Risk Score' field (see buildRow() above), so the value
         reads consistently regardless of which lane a record is in.
         Populated from state.score, which is set either from an
         Incident's RA Score (openFromIncident) or an Observation's
         Raw Risk Score (openFromObservation) — never typed in
         directly on this lightweight lane, matching the "no RCA/
         approval ceremony" design already documented above. */
      'Risk Score': (state.score !== undefined && state.score !== null) ? state.score : '',
      /* Rev.121 — the raw Likelihood/Consequence pick behind the Risk
         Score above, stored separately so resumeById() can restore the
         exact picker state on a later edit rather than trying to
         reverse-engineer two factors out of one product. */
      'Likelihood': state.likelihood || '',
      'Consequence': state.consequence || '',
      'Source': state.source || 'Incident Investigation',
      'Description': state.description,
      'Date Raised': state.dateRaised,
      'Owner': state.caOwner,
      'Owner Email': state.caOwnerEmail,
      'Corrective Action': state.caAction,
      'Due Date': state.caDueDate,
      'CA Plan Approved': 'N/A',
      'Status': state.status || 'Open',
      'Verified': 'No',
      'Process Stage': 'Action',
      'Definition Complete': 'Yes',
      'Created By ID': state.createdById,
      'Created By Name': state.createdByName,
      'Created By Email': state.createdByEmail,
    };
  }

  /* After a first-save success on either lane, if this record came
     from the Incident Register, write the new CAPA/ACT ID back onto
     that incident row — fire-and-forget, since the CAPA/Action record
     itself is already safely saved either way. */
  function notifySourceIncident() {
    if (!state.sourceIncidentId) return;
    fetch(SHEETS_URL + '?action=update&tab=incidents&idCol=' + encodeURIComponent('Incident ID') + '&id=' + encodeURIComponent(state.sourceIncidentId), {
      method: 'POST',
      body: JSON.stringify({ 'CAPA/ACT Reference': state.capaId }),
    }).catch(function () { /* silent — the incident's own Decision field already records that this was raised; a missed reference-write isn't worth blocking or alarming over */ });
  }

  /* Rev.121 (Issam, voice+text, 2026-12-04/05) — a plain-English label
     for whichever single source-* field is set, reusing the same
     mutually-exclusive-in-practice assumption actionFormHtml()'s
     fromHint banner already relies on, so the Critical alert email
     reads like "Raised From: Hot Work Checklist HW-3001" instead of a
     raw field name. Falls back to state.source (the free-text Source
     field the full CAPA lane and any freestanding Action use) when no
     source-* field is set. */
  function actionSourceRefLabel_() {
    var m = [
      [state.sourceIncidentId, 'Incident ' + state.sourceIncidentId],
      [state.sourceObservationCaseId, 'Observation Case ' + state.sourceObservationCaseId],
      [state.sourceDrillId, 'Mock Drill ' + state.sourceDrillId],
      [state.sourceLotoAuditId, 'LOTO Station Audit ' + state.sourceLotoAuditId],
      [state.sourceConfinedSpaceEntryId, 'Confined Space Entry ' + state.sourceConfinedSpaceEntryId],
      [state.sourceHeatStressLogId, 'Heat Stress / WBGT Log ' + state.sourceHeatStressLogId],
      [state.sourceScaffoldInspectionId, 'Scaffold Inspection ' + state.sourceScaffoldInspectionId],
      [state.sourceFirePumpLogId, 'Fire Pump Test Log ' + state.sourceFirePumpLogId],
      [state.sourceFireProtectionSystemsId, 'Fire Protection System Testing ' + state.sourceFireProtectionSystemsId],
      [state.sourceEyewashShowerId, 'Eyewash and Shower Testing ' + state.sourceEyewashShowerId],
      [state.sourceCompressedGasId, 'Compressed Gas Inspection ' + state.sourceCompressedGasId],
      [state.sourceMachineSafeguardingId, 'Machine Safeguarding Inspection ' + state.sourceMachineSafeguardingId],
      [state.sourceVehiclePreuseId, 'Vehicle Pre-Use Inspection ' + state.sourceVehiclePreuseId],
      [state.sourceFireExtinguisherInspectionId, 'Fire Extinguisher Inspection ' + state.sourceFireExtinguisherInspectionId],
      [state.sourceSecurityPatrolId, 'Security Patrol Log ' + state.sourceSecurityPatrolId],
      [state.sourcePpeIssuanceId, 'PPE Issuance ' + state.sourcePpeIssuanceId],
      [state.sourceAreaInspectionId, 'Area Shift Inspection ' + state.sourceAreaInspectionId],
      [state.sourceEmergencyReadinessId, 'Emergency Preparedness Monthly Readiness Check ' + state.sourceEmergencyReadinessId],
      [state.sourceCraneLiftingId, 'Crane & Lifting Inspection ' + state.sourceCraneLiftingId],
      [state.sourceCraneInspectionId, 'Crane Inspection ' + state.sourceCraneInspectionId],
      [state.sourceFirstAidKitId, 'First Aid Kit Inspection ' + state.sourceFirstAidKitId],
      [state.sourceContractorComplianceId, 'Contractor Compliance Review ' + state.sourceContractorComplianceId],
      [state.sourceOhSurveillanceId, 'OH Surveillance Round ' + state.sourceOhSurveillanceId],
      [state.sourceChemicalSdsId, 'Chemical SDS Review ' + state.sourceChemicalSdsId],
      [state.sourceViolationId, 'HSE Violation ' + state.sourceViolationId],
      [state.sourceForkliftInspectionId, 'Forklift Inspection ' + state.sourceForkliftInspectionId],
      [state.sourceLotoJobId, 'LOTO Job ' + state.sourceLotoJobId],
      [state.sourceHarnessId, 'Harness & Fall Protection Inspection ' + state.sourceHarnessId],
      [state.sourceHotWorkId, 'Hot Work Checklist ' + state.sourceHotWorkId],
      [state.sourcePaintingId, 'Painting Checklist ' + state.sourcePaintingId],
      [state.sourceCivilWorkId, 'Civil Work Checklist ' + state.sourceCivilWorkId],
      [state.sourcePipelineId, 'Pipeline (LPG / Oil) Checklist ' + state.sourcePipelineId],
      [state.sourceElectricalId, 'Electrical Work Checklist ' + state.sourceElectricalId],
      [state.sourcePatrolId, 'Security Patrol Tour ' + state.sourcePatrolId],
      [state.sourceFireExtinguisherRoundId, 'Fire Extinguisher Round ' + state.sourceFireExtinguisherRoundId],
    ];
    for (var i = 0; i < m.length; i++) if (m[i][0]) return m[i][1];
    return state.source || '';
  }

  /* Rev.121 — fires once, right after an ACT-lane save succeeds, when
     the just-saved Risk Rating classifies as Critical. Fire-and-forget,
     same reasoning as every other notifyX() in this file: the Action
     record itself is already safely saved either way, so a failed
     email here is never worth alarming the user over or blocking on.
     Hits a NEW Apps Script doPost route — sendCriticalActionAlert —
     which (server-side) reuses the SAME getSafetyControllerEmails_()/
     getPatrolManagerEmails_() two-tier recipient lookup the Security
     Patrol overdue-alert chain already uses, so "Safety Controller"
     and "Safety Manager" are matched by the SAME Job-Title/role regex
     already live in production (no new, unverified title strings
     guessed here) — see SAGCO_IMS_AppsScript_UPDATED.gs. MUST be
     redeployed to Apps Script for the email to actually send; until
     then this call simply gets back "Unknown POST action" and the
     Action itself still saves fine regardless. */
  function notifyCriticalAction_() {
    var sev = classify(state.score);
    if (!sev || sev.key !== 'Critical') return;
    fetch(SHEETS_URL + '?action=sendCriticalActionAlert', {
      method: 'POST',
      body: JSON.stringify({
        actionId: state.capaId,
        sourceRef: actionSourceRefLabel_(),
        description: state.caAction || '',
        likelihood: state.likelihood,
        consequence: state.consequence,
        score: state.score,
        owner: state.caOwner,
        dueDate: state.caDueDate,
        pageUrl: 'action-register.html',
      }),
    }).catch(function () { /* silent — same reasoning as every other notifyX() here */ });
  }

  /* Closes the loop the other direction: once a lightweight Action
     (ACT lane only — CAPAs are a separate, heavier closure with their
     own verification step and aren't in scope here) reaches Closed on
     the CAPA/Action register, write that fact back onto the incident
     it came from. Fire-and-forget, same reasoning as notifySourceIncident
     — the Action record itself is already safely saved either way, and
     this is a convenience flag for the incident view, not the record
     of truth for completion. Idempotent to call again on a later save
     of an already-closed Action (just re-writes the same values). */
  function notifyIncidentActionCompleted() {
    if (!state.sourceIncidentId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    /* Point 1 (Issam, 2026-10-08) — the incident's own Status now only
       becomes CLOSED here, at the moment its linked Action genuinely
       reaches Closed — not at decision time (see decideRaise() in
       incident-register.html, which no longer sets this). This
       function is already correctly gated on state.status === 'Closed'
       for the ACT lane, so this is the right place to close the loop
       on the incident side too. */
    fetch(SHEETS_URL + '?action=update&tab=incidents&idCol=' + encodeURIComponent('Incident ID') + '&id=' + encodeURIComponent(state.sourceIncidentId), {
      method: 'POST',
      body: JSON.stringify({
        'Action Completed': 'Yes',
        'Action Completed Date': new Date().toISOString().split('T')[0],
        'Status': 'CLOSED',
      }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.05 (Issam, 2026-10-12) — closes the loop back to the LOTO
     Station Audit Log: once this ACT-lane record reaches Closed, the
     one audit that escalated it is automatically closed too — the
     user's explicit requirement being that a LOTO audit finding
     shouldn't need a separate manual close once its corrective action
     is actually done. Fire-and-forget and idempotent, same reasoning
     as notifyIncidentActionCompleted() just above: the Action record
     itself is already safely saved either way, and re-calling this on
     a later save of an already-closed Action just re-writes the same
     value. Writes DIRECTLY onto the loto_station_audit tab's own row
     (same reasoning as notifySourceDrill() below — that sheet is this
     app's own, already-writable data, not a read-only external feed). */
  function notifyLotoAuditActionCompleted() {
    if (!state.sourceLotoAuditId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=loto_station_audit&idCol=' + encodeURIComponent('Audit ID') + '&id=' + encodeURIComponent(state.sourceLotoAuditId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Point 4 — once an incident-linked Action is actually Closed (and
     therefore has a Residual Level, enforced by onSaveAction()'s gate),
     write that Residual Level back onto the originating incident —
     same fire-and-forget reasoning and idempotency as
     notifyIncidentActionCompleted() just above it: the Action record
     itself is already safely saved either way, and this is the
     incident-side read, not the record of truth. */
  function notifyIncidentResidual() {
    if (!state.sourceIncidentId || state.status !== 'Closed' || !state.residualLevel) return;
    fetch(SHEETS_URL + '?action=update&tab=incidents&idCol=' + encodeURIComponent('Incident ID') + '&id=' + encodeURIComponent(state.sourceIncidentId), {
      method: 'POST',
      body: JSON.stringify({
        'RA Residual Level': state.residualLevel,
        'RA Residual Comment': state.residualComment || '',
      }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Issam, 2026-10-10 — once the OWNER marks a CAPA/Action Completed
     via the progress panel below, tell the APPROVER directly: both
     the IMS Manager group and this record's creator (server decides
     the exact recipient list — see notifyCapaCompleted() in
     google-apps-script.js). This fires once, immediately, in ADDITION
     to the existing daily scanAndNotifyCreatorsPendingVerification()
     reminder, which is unchanged and keeps repeating until Closed.
     Fire-and-forget, same reasoning as notifySourceIncident(): the
     Status write itself already succeeded either way by the time this
     is called, so a missed notification here isn't worth blocking or
     alarming the owner over. */
  function notifyCapaCompleted(capaId, headers, row, entries, latestEvidenceLink) {
    function col(name) { var i = headers.indexOf(name); return i >= 0 ? String(row[i] || '') : ''; }

    /* Two SEPARATE evidence sources, kept apart per Issam (2026-10-10)
       — never merged into one flat list:
       1) "Initial Evidence" column — whatever was attached at CAPA
          creation, including anything auto-carried-over from the
          source Incident (see openFromIncident()'s listFiles call).
       2) Every photo logged during implementation progress updates
          (the `entries` this panel already loaded — oldest first, so
          the email reads as a timeline) plus this very submission's
          own evidence (`latestEvidenceLink`), which isn't in `entries`
          yet since that was fetched before this save. */
    var initialEvidenceUrls = col('Initial Evidence').split('\n').filter(function (u) { return u.trim(); });
    var progressEvidenceUrls = (entries || []).slice().reverse()
      .map(function (e) { return e.photo; }).filter(Boolean);
    if (latestEvidenceLink) progressEvidenceUrls.push(latestEvidenceLink);

    fetch(SHEETS_URL, {
      method: 'POST',
      body: JSON.stringify({
        action: 'notifyCapaCompleted',
        capaId: capaId,
        ownerName: col('Owner'),
        severity: col('Severity'),
        description: col('Description'),
        creatorEmail: col('Created By Email'),
        initialEvidenceUrls: initialEvidenceUrls,
        progressEvidenceUrls: progressEvidenceUrls,
      }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Closes the loop back to the Observation Register, same fire-and-
     forget reasoning as notifySourceIncident above — the Action record
     itself is already safely saved either way, and this is just the
     durable reference the Observation side shows and hyperlinks to.
     Only fires on first save (see afterAssignId below): the reference
     is assigned once, at creation, never changes on a later resume. */
  function notifySourceObservation() {
    if (!state.sourceObservationCaseId) return;
    /* Point 2 (Issam, 2026-10-08) — when this Action/CAPA came via an
       Incident that itself traces back to this Observation case (both
       sourceIncidentId AND sourceObservationCaseId are set), the
       Observation's Outcome is already correctly 'Incident Register'
       from the original escalation — overwriting it to 'Action
       Tracker' here would be WRONG (the case wasn't forwarded
       straight to the Action Tracker, it went through an Incident
       first). Only the Action Reference should be added in that case.
       The direct Observation->ACT path (no incident in between) still
       sets both, exactly as before. */
    var updates = state.sourceIncidentId
      ? { 'Action Reference': state.capaId }
      : { 'Outcome': 'Action Tracker', 'Action Reference': state.capaId };
    /* upsert=1 (Issam, 2026-10-08) — obs_escalations may not have a row
       for this case yet if the Observation Register's own write (see
       its escalate()) hasn't landed, raced, or failed; without this,
       updateRowById() silently errors on a missing row and the
       durable "already escalated" record never gets created, which is
       exactly what let a second Incident/Action get raised against
       the same Observation case. See updateRowById's own doc comment
       in google-apps-script.js for the full reasoning. */
    fetch(SHEETS_URL + '?action=update&tab=obs_escalations&idCol=' + encodeURIComponent('Case ID') + '&id=' + encodeURIComponent(state.sourceObservationCaseId) + '&upsert=1', {
      method: 'POST',
      body: JSON.stringify(updates),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.04 (Issam, 2026-10-12) — closes the loop back to the Mock
     Drill Register, same fire-and-forget reasoning as
     notifySourceObservation/notifySourceIncident above: the Action
     record itself is already safely saved either way, and this just
     writes the durable "Action Reference" the drill row's own toolbar
     button reads to show its "✓ Escalated → ACT-…" state. Unlike
     notifySourceObservation, this writes DIRECTLY onto the mock_drill
     tab's own row — no separate escalations tab and no upsert needed,
     because (unlike the AppSheet-driven Observation sheet) the Mock
     Drill sheet is this app's own, already-writable data, so the row
     is guaranteed to already exist. Only fires on first save (see
     afterAssignId in persistAction below) — the reference is assigned
     once, at creation, never changes on a later resume. */
  function notifySourceDrill() {
    if (!state.sourceDrillId) return;
    fetch(SHEETS_URL + '?action=update&tab=mock_drill&idCol=' + encodeURIComponent('Drill ID') + '&id=' + encodeURIComponent(state.sourceDrillId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.05 (Issam, 2026-10-12) — closes the loop back to the LOTO
     Station Audit Log, same fire-and-forget reasoning and direct-write
     mechanism as notifySourceDrill() directly above (the loto_station_audit
     sheet is likewise this app's own, already-writable data — no
     separate escalations tab or upsert needed). Writes the durable
     "Action Reference" the audit row's own toolbar button reads to
     show its "✓ Escalated → ACT-…" state. Only fires on first save
     (see afterAssignId in persistAction below) — the reference is
     assigned once, at creation, never changes on a later resume. */
  function notifySourceLotoAudit() {
    if (!state.sourceLotoAuditId) return;
    fetch(SHEETS_URL + '?action=update&tab=loto_station_audit&idCol=' + encodeURIComponent('Audit ID') + '&id=' + encodeURIComponent(state.sourceLotoAuditId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.06 (Issam, 2026-10-13) — closes the loop back to the Confined
     Space Pre-Entry / Atmospheric Test Record, same fire-and-forget
     reasoning and direct-write mechanism as notifySourceLotoAudit()
     directly above (the cs_entry sheet is likewise this app's own,
     already-writable data — no separate escalations tab or upsert
     needed). Writes the durable "Action Reference" the entry row's own
     toolbar button reads to show its "✓ Escalated → ACT-…" state. Only
     fires on first save (see afterAssignId in persistAction below) —
     the reference is assigned once, at creation, never changes on a
     later resume. */
  function notifySourceConfinedSpaceEntry() {
    if (!state.sourceConfinedSpaceEntryId) return;
    fetch(SHEETS_URL + '?action=update&tab=cs_entry&idCol=' + encodeURIComponent('Entry ID') + '&id=' + encodeURIComponent(state.sourceConfinedSpaceEntryId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.06 (Issam, 2026-10-13) — mirrors notifyLotoAuditActionCompleted()
     exactly, for the Confined Space Pre-Entry / Atmospheric Test
     Record: once this ACT-lane record reaches Closed, the one entry
     that escalated it is automatically closed too. Fire-and-forget and
     idempotent, same reasoning as notifyLotoAuditActionCompleted(). */
  function notifyConfinedSpaceEntryActionCompleted() {
    if (!state.sourceConfinedSpaceEntryId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=cs_entry&idCol=' + encodeURIComponent('Entry ID') + '&id=' + encodeURIComponent(state.sourceConfinedSpaceEntryId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.07 (Issam, 2026-10-13) — closes the loop back to the Heat
     Stress / WBGT Log, same fire-and-forget reasoning and direct-write
     mechanism as notifySourceConfinedSpaceEntry() directly above (the
     heat_stress sheet is likewise this app's own, already-writable data
     — no separate escalations tab or upsert needed). Writes the durable
     "Action Reference" the log row's own toolbar button reads to show
     its "✓ Escalated → ACT-…" state. Only fires on first save (see
     afterAssignId in persistAction below) — the reference is assigned
     once, at creation, never changes on a later resume. */
  function notifySourceHeatStressLog() {
    if (!state.sourceHeatStressLogId) return;
    fetch(SHEETS_URL + '?action=update&tab=heat_stress&idCol=' + encodeURIComponent('Log ID') + '&id=' + encodeURIComponent(state.sourceHeatStressLogId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.07 (Issam, 2026-10-13) — mirrors notifyConfinedSpaceEntryActionCompleted()
     exactly, for the Heat Stress / WBGT Log: once this ACT-lane record
     reaches Closed, the one log entry that escalated it has its own
     Status set to Closed too. Fire-and-forget and idempotent, same
     reasoning as notifyLotoAuditActionCompleted(). */
  function notifyHeatStressLogActionCompleted() {
    if (!state.sourceHeatStressLogId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=heat_stress&idCol=' + encodeURIComponent('Log ID') + '&id=' + encodeURIComponent(state.sourceHeatStressLogId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.08 (Issam, 2026-10-14) — mirrors notifySourceHeatStressLog()
     exactly, for the Scaffold Inspection Register: writes the durable
     "Action Reference" back to the one inspection row that escalated
     it, so the register's own toolbar button can show its
     "✓ Escalated → ACT-…" state. Only fires on first save. */
  function notifySourceScaffoldInspection() {
    if (!state.sourceScaffoldInspectionId) return;
    fetch(SHEETS_URL + '?action=update&tab=scaffold_inspection&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceScaffoldInspectionId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.08 (Issam, 2026-10-14) — mirrors notifyHeatStressLogActionCompleted()
     exactly, for the Scaffold Inspection Register: once this ACT-lane
     record reaches Closed, the one inspection that escalated it has
     its own Status set to Closed too. Fire-and-forget and idempotent. */
  function notifyScaffoldInspectionActionCompleted() {
    if (!state.sourceScaffoldInspectionId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=scaffold_inspection&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceScaffoldInspectionId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.09 (Issam, 2026-10-14) — mirrors notifySourceScaffoldInspection()
     exactly, for the Fire Pump Test Log: writes the durable
     "Action Reference" back to the one log sheet that escalated
     it, so the register's own toolbar button can show its
     "✓ Escalated → ACT-…" state. Only fires on first save. */
  function notifySourceFirePump() {
    if (!state.sourceFirePumpLogId) return;
    fetch(SHEETS_URL + '?action=update&tab=fire_pump_log&idCol=' + encodeURIComponent('Log ID') + '&id=' + encodeURIComponent(state.sourceFirePumpLogId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.131 (Issam, text chat, 2026-12-05) — mirrors notifySourceFirePump()
     exactly, for Fire Protection System Testing: writes the durable
     "Action Reference" back to the one inspection row that escalated
     it. fire-protection-systems-log.html's own Escalate button already
     expected this hand-off to exist — it didn't, until now. */
  function notifySourceFireProtectionSystems() {
    if (!state.sourceFireProtectionSystemsId) return;
    fetch(SHEETS_URL + '?action=update&tab=fire_protection_systems&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceFireProtectionSystemsId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.132 (Issam, voice+text, 2026-12-05 — "apply the same adjustment
     for all webpages on group a,b and c") — mirrors
     notifySourceFireProtectionSystems() exactly, for Eyewash and Shower
     Testing: writes the durable "Action Reference" back to the one
     inspection row that escalated it. eyewash-shower-testing.html's own
     Escalate button already expected this hand-off to exist — it
     didn't, until now. */
  function notifySourceEyewashShower() {
    if (!state.sourceEyewashShowerId) return;
    fetch(SHEETS_URL + '?action=update&tab=eyewash_shower_testing&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceEyewashShowerId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.132 — same gap, for Compressed Gas Inspection: writes
     "Action Reference" back to the compressed_gas_inspection tab. */
  function notifySourceCompressedGas() {
    if (!state.sourceCompressedGasId) return;
    fetch(SHEETS_URL + '?action=update&tab=compressed_gas_inspection&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceCompressedGasId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.132 — same gap, for Machine Safeguarding Inspection: writes
     "Action Reference" back to the machine_safeguarding tab. */
  function notifySourceMachineSafeguarding() {
    if (!state.sourceMachineSafeguardingId) return;
    fetch(SHEETS_URL + '?action=update&tab=machine_safeguarding&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceMachineSafeguardingId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.132 — same gap, for Vehicle Pre-Use Inspection: writes
     "Action Reference" back to the vehicle_preuse_inspection tab. */
  function notifySourceVehiclePreuse() {
    if (!state.sourceVehiclePreuseId) return;
    fetch(SHEETS_URL + '?action=update&tab=vehicle_preuse_inspection&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceVehiclePreuseId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.132 — a SECOND, separate confirmed-missing gap on
     fire-extinguisher-log.html itself: its per-unit FE Inspection Log
     table (distinct from the already-wired Fire Extinguisher Round)
     also calls the escalate hand-off. Writes "Action Reference" back
     to the fe_inspection_log tab, keyed by 'Inspection ID'. */
  function notifySourceFireExtinguisherInspection() {
    if (!state.sourceFireExtinguisherInspectionId) return;
    fetch(SHEETS_URL + '?action=update&tab=fe_inspection_log&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceFireExtinguisherInspectionId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.132 — a bonus finding outside Group A/B/C proper: writes
     "Action Reference" back to the security_patrol tab (distinct from
     the Security Hub Patrol Tour's own notifySourcePatrol, which is
     a different feature keyed on a different ctx shape). */
  function notifySourceSecurityPatrol() {
    if (!state.sourceSecurityPatrolId) return;
    fetch(SHEETS_URL + '?action=update&tab=security_patrol&idCol=' + encodeURIComponent('Patrol ID') + '&id=' + encodeURIComponent(state.sourceSecurityPatrolId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.132 (Issam, voice+text, 2026-12-05) — new hand-off for Group B's
     PPE Issuance (ppe-issuance.html, Individual Issuance table): writes
     "Action Reference" back to the ppe_issuance_indiv tab, keyed by
     'Record ID'. */
  function notifySourcePpeIssuance() {
    if (!state.sourcePpeIssuanceId) return;
    fetch(SHEETS_URL + '?action=update&tab=ppe_issuance_indiv&idCol=' + encodeURIComponent('Record ID') + '&id=' + encodeURIComponent(state.sourcePpeIssuanceId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.172 (Issam, voice, 2026-12-08) — Chemical Storage Conditions
     hand-off (chemical-inventory.html, Storage Conditions table, build
     item 4): writes "Action Reference" back to the
     chemical_storage_conditions tab, keyed by 'Inspection Ref'. */
  function notifySourceChemicalStorage() {
    if (!state.sourceChemicalStorageId) return;
    fetch(SHEETS_URL + '?action=update&tab=chemical_storage_conditions&idCol=' + encodeURIComponent('Inspection Ref') + '&id=' + encodeURIComponent(state.sourceChemicalStorageId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.172 (Issam, voice, 2026-12-08) — Chemical Spill Records hand-off
     (chemical-inventory.html, Spill Records table, build item 15): writes
     "CAPA Ref" back to the chemical_spill_records tab, keyed by
     'Spill Ref'. (The Incident Register's own, separate, fromChemicalSpill
     hand-off writes "Incident Ref" back to the same row — see
     incident-register.html.) */
  function notifySourceChemicalSpill() {
    if (!state.sourceChemicalSpillId) return;
    fetch(SHEETS_URL + '?action=update&tab=chemical_spill_records&idCol=' + encodeURIComponent('Spill Ref') + '&id=' + encodeURIComponent(state.sourceChemicalSpillId), {
      method: 'POST',
      body: JSON.stringify({ 'CAPA Ref': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Water Quality Lab Register hand-off (Issam, voice, 2026-12-08):
     writes "Action Reference" back to the water_quality tab, keyed by
     'Record ID'. */
  function notifySourceWaterQuality() {
    if (!state.sourceWaterQualityId) return;
    fetch(SHEETS_URL + '?action=update&tab=water_quality&idCol=' + encodeURIComponent('Record ID') + '&id=' + encodeURIComponent(state.sourceWaterQualityId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.176 (Issam, voice, 2026-12-09) — Cooling & Process Water Treatment
     Log hand-off: writes "Action Reference" back to the
     cooling_process_water tab, keyed by 'Record ID'. Built once spec
     limits existed for this log (see water-quality.html's WQSpecLimits). */
  function notifySourceCoolingProcessWater() {
    if (!state.sourceCoolingProcessWaterId) return;
    fetch(SHEETS_URL + '?action=update&tab=cooling_process_water&idCol=' + encodeURIComponent('Record ID') + '&id=' + encodeURIComponent(state.sourceCoolingProcessWaterId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.176 (Issam, voice, 2026-12-09) — Drinking Water — REDA/ALS
     hand-off: writes "Action Reference" back to the drinking_water_reda
     tab, keyed by 'Record ID'. */
  function notifySourceDrinkingWaterReda() {
    if (!state.sourceDrinkingWaterRedaId) return;
    fetch(SHEETS_URL + '?action=update&tab=drinking_water_reda&idCol=' + encodeURIComponent('Record ID') + '&id=' + encodeURIComponent(state.sourceDrinkingWaterRedaId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.132 — new hand-off for Group C's Area Shift Inspection
     (area-inspection.html / area-inspection-mobile.html): writes
     "Action Reference" back to the area_inspection tab, keyed by
     'Record ID'. */
  function notifySourceAreaInspection() {
    if (!state.sourceAreaInspectionId) return;
    fetch(SHEETS_URL + '?action=update&tab=area_inspection&idCol=' + encodeURIComponent('Record ID') + '&id=' + encodeURIComponent(state.sourceAreaInspectionId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.133 — new hand-off for the brand-new Emergency Preparedness
     Monthly Readiness Check (emergency-readiness-check.html / the
     'emergencyreadiness' checklist-mobile.html type): writes "Action
     Reference" back to the emergency_readiness_check tab, keyed by
     'Check ID'. */
  function notifySourceEmergencyReadiness() {
    if (!state.sourceEmergencyReadinessId) return;
    fetch(SHEETS_URL + '?action=update&tab=emergency_readiness_check&idCol=' + encodeURIComponent('Check ID') + '&id=' + encodeURIComponent(state.sourceEmergencyReadinessId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.10 (Issam, 2026-10-14) — mirrors notifySourceFirePump() exactly,
     for the Crane & Lifting Pre-Use Inspection Checklist: writes the
     durable "Action Reference" back to the one checklist entry that
     escalated it, so the register's own toolbar button can show its
     "✓ Escalated → ACT-…" state. Only fires on first save. */
  function notifySourceCraneLifting() {
    if (!state.sourceCraneLiftingId) return;
    fetch(SHEETS_URL + '?action=update&tab=crane_checklist&idCol=' + encodeURIComponent('Entry ID') + '&id=' + encodeURIComponent(state.sourceCraneLiftingId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.17 (Issam, 2026-11-11) — mirrors notifySourceCraneLifting()
     above, but for the NEW crane-inspection.html page (idCol
     'Inspection ID' on the same crane_checklist tab, NOT 'Entry ID' —
     see the Rev.17 note at the top of this file for why this is a
     separate source field rather than reusing Crane Lifting's). Writes
     the durable "Action Reference" back to the one inspection row that
     escalated it, so crane-inspection.html's own Escalate to Action
     button can show its "already escalated" state. Only fires on
     first save. */
  function notifySourceCraneInspection() {
    if (!state.sourceCraneInspectionId) return;
    fetch(SHEETS_URL + '?action=update&tab=crane_checklist&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceCraneInspectionId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.11 (Issam, 2026-10-14) — mirrors notifySourceCraneLifting()
     exactly, for the First Aid Kit Monthly Inspection: writes the
     durable "Action Reference" back to the one inspection entry that
     escalated it. Only fires on first save. */
  function notifySourceFirstAidKit() {
    if (!state.sourceFirstAidKitId) return;
    fetch(SHEETS_URL + '?action=update&tab=fak_inspection&idCol=' + encodeURIComponent('Entry ID') + '&id=' + encodeURIComponent(state.sourceFirstAidKitId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.12 (Issam, 2026-10-15) — mirrors notifySourceFirstAidKit()
     exactly, for the Contractor Compliance Log: writes the durable
     "Action Reference" back to the one review entry that escalated
     it. Only fires on first save. */
  function notifySourceContractorCompliance() {
    if (!state.sourceContractorComplianceId) return;
    fetch(SHEETS_URL + '?action=update&tab=contractor_compliance&idCol=' + encodeURIComponent('Entry ID') + '&id=' + encodeURIComponent(state.sourceContractorComplianceId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.13 (Issam, 2026-10-15) — mirrors notifySourceContractorCompliance()
     exactly, for the OH Surveillance Log: writes the durable
     "Action Reference" back to the one round that escalated it. Tab
     key is 'oh_surveillance' — the pre-existing "42 – OH Surveillance
     Register" sheet, repurposed as the round-by-round log. Only fires
     on first save. */
  function notifySourceOhSurveillance() {
    if (!state.sourceOhSurveillanceId) return;
    fetch(SHEETS_URL + '?action=update&tab=oh_surveillance&idCol=' + encodeURIComponent('Round ID') + '&id=' + encodeURIComponent(state.sourceOhSurveillanceId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.14 (Issam, 2026-10-17) — mirrors notifySourceOhSurveillance()
     exactly, for the Chemical Inventory SDS Review Log: writes the
     durable "Action Reference" back to the one review that escalated
     it. Tab key is 'chemical_sds_log'. Only fires on first save. */
  function notifySourceChemicalSds() {
    if (!state.sourceChemicalSdsId) return;
    fetch(SHEETS_URL + '?action=update&tab=chemical_sds_log&idCol=' + encodeURIComponent('Review Ref') + '&id=' + encodeURIComponent(state.sourceChemicalSdsId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.15 (Issam, 2026-11-01) — mirrors notifySourceChemicalSds()
     exactly, for the HSE Violation Register: writes the durable
     "Action Reference" back to the one violation that escalated it,
     so violation-register.html's own toolbar button can show its
     "✓ Escalated → ACT-…" state and block re-escalation. Tab key is
     'hse_violations', idCol 'Violation Ref'. Only fires on first
     save. There is no matching notifyViolationActionCompleted() —
     a violation record has no open/closed workflow status to sync
     back to, unlike a log or audit entry. */
  function notifySourceViolation() {
    if (!state.sourceViolationId) return;
    fetch(SHEETS_URL + '?action=update&tab=hse_violations&idCol=' + encodeURIComponent('Violation Ref') + '&id=' + encodeURIComponent(state.sourceViolationId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.16 (Issam, 2026-11-02) — mirrors notifySourceScaffoldInspection()
     exactly, for the Forklift Inspection Register: writes the durable
     "Action Reference" back to the one inspection row that escalated
     it, so the register's own toolbar button can show its
     "✓ Escalated → ACT-…" state. Only fires on first save. */
  function notifySourceForkliftInspection() {
    if (!state.sourceForkliftInspectionId) return;
    fetch(SHEETS_URL + '?action=update&tab=forklift_inspection&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceForkliftInspectionId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.16 (Issam, 2026-11-02) — mirrors notifyScaffoldInspectionActionCompleted()
     exactly, for the Forklift Inspection Register: once this ACT-lane
     record reaches Closed, the one inspection that escalated it has
     its own Status set to Closed too. Fire-and-forget and idempotent. */
  function notifyForkliftInspectionActionCompleted() {
    if (!state.sourceForkliftInspectionId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=forklift_inspection&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceForkliftInspectionId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.110 (Issam, voice, 2026-12-01) — Fire Extinguisher ROUND
     hand-off. Option A, agreed 2026-12-01: one Action per round (not
     one per defective unit), so the source record this writes back to
     is the one 'fe_rounds' row for that round, idCol 'Round ID' — not
     any individual fe_inspection_log/fe_service_log row. Mirrors
     notifySourceForkliftInspection() exactly otherwise. Only fires on
     first save. */
  function notifySourceFireExtinguisherRound() {
    if (!state.sourceFireExtinguisherRoundId) return;
    fetch(SHEETS_URL + '?action=update&tab=fe_rounds&idCol=' + encodeURIComponent('Round ID') + '&id=' + encodeURIComponent(state.sourceFireExtinguisherRoundId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.110 (Issam, voice, 2026-12-01) — mirrors
     notifyForkliftInspectionActionCompleted() exactly: once this
     ACT-lane record reaches Closed, the fe_rounds row for that round
     has its own Status set to Closed too (it was 'Escalated' from the
     moment Close Round ran on fire-extinguisher-log.html). */
  function notifyFireExtinguisherRoundActionCompleted() {
    if (!state.sourceFireExtinguisherRoundId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=fe_rounds&idCol=' + encodeURIComponent('Round ID') + '&id=' + encodeURIComponent(state.sourceFireExtinguisherRoundId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.18–23 (Issam, voice, 2026-11-17) — the six new PTW-linked
     Source-stamp writers, same pattern as every one above: write the
     durable "Action Reference" back to the one record that escalated,
     so that page's own toolbar button can show its own
     "✓ Escalated → ACT-…" state. Only LOTO Job and Hot Work also get
     an auto-close companion — their Status column is a real Open/
     Closed workflow. Harness's Status (In Service / Removed from
     Service / Closed) and the three simple checklists' Result
     (Pass/Fail, fixed at save time) don't map cleanly onto "the
     Action is resolved", so those four only get the stamp. */
  function notifySourceLotoJob() {
    if (!state.sourceLotoJobId) return;
    fetch(SHEETS_URL + '?action=update&tab=loto_register&idCol=' + encodeURIComponent('LOTO ID') + '&id=' + encodeURIComponent(state.sourceLotoJobId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }
  function notifyLotoJobActionCompleted() {
    if (!state.sourceLotoJobId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=loto_register&idCol=' + encodeURIComponent('LOTO ID') + '&id=' + encodeURIComponent(state.sourceLotoJobId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }
  function notifySourceHarness() {
    if (!state.sourceHarnessId) return;
    fetch(SHEETS_URL + '?action=update&tab=harness_fall_protection&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceHarnessId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }
  function notifySourceHotWork() {
    if (!state.sourceHotWorkId) return;
    fetch(SHEETS_URL + '?action=update&tab=hot_work_checklist&idCol=' + encodeURIComponent('Record ID') + '&id=' + encodeURIComponent(state.sourceHotWorkId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }
  // Note: Hot Work has no Open/Closed Status column to flip — only
  // 'Closure Result' (Cleared/Failed), which is set by the job's own
  // Execution/Post stage, not by an Action closing — so there is no
  // notifyHotWorkActionCompleted() companion, same reasoning as
  // Harness/Painting/Civil Work/Pipeline below.
  function notifySourcePainting() {
    if (!state.sourcePaintingId) return;
    fetch(SHEETS_URL + '?action=update&tab=painting_checklist&idCol=' + encodeURIComponent('Checklist ID') + '&id=' + encodeURIComponent(state.sourcePaintingId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }
  function notifySourceCivilWork() {
    if (!state.sourceCivilWorkId) return;
    fetch(SHEETS_URL + '?action=update&tab=civil_work_checklist&idCol=' + encodeURIComponent('Checklist ID') + '&id=' + encodeURIComponent(state.sourceCivilWorkId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }
  function notifySourcePipeline() {
    if (!state.sourcePipelineId) return;
    fetch(SHEETS_URL + '?action=update&tab=pipeline_checklist&idCol=' + encodeURIComponent('Checklist ID') + '&id=' + encodeURIComponent(state.sourcePipelineId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }
  function notifySourceElectrical() {
    if (!state.sourceElectricalId) return;
    fetch(SHEETS_URL + '?action=update&tab=electrical_checklist&idCol=' + encodeURIComponent('Checklist ID') + '&id=' + encodeURIComponent(state.sourceElectricalId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.09 (Issam, 2026-10-14) — mirrors notifyScaffoldInspectionActionCompleted()
     exactly, for the Fire Pump Test Log: once this ACT-lane record
     reaches Closed, the one log sheet that escalated it has its own
     Status set to Closed too. Fire-and-forget and idempotent. */
  function notifyFirePumpActionCompleted() {
    if (!state.sourceFirePumpLogId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=fire_pump_log&idCol=' + encodeURIComponent('Log ID') + '&id=' + encodeURIComponent(state.sourceFirePumpLogId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.131 (Issam, text chat, 2026-12-05) — mirrors
     notifyFirePumpActionCompleted() exactly, for Fire Protection System
     Testing: once this ACT-lane record reaches Closed, the one
     inspection row that escalated it has its own Status set to Closed
     too. Fire-and-forget and idempotent. */
  function notifyFireProtectionSystemsActionCompleted() {
    if (!state.sourceFireProtectionSystemsId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=fire_protection_systems&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceFireProtectionSystemsId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.132 (Issam, voice+text, 2026-12-05) — mirrors
     notifyFireProtectionSystemsActionCompleted() exactly, for Eyewash
     and Shower Testing. Fire-and-forget and idempotent. */
  function notifyEyewashShowerActionCompleted() {
    if (!state.sourceEyewashShowerId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=eyewash_shower_testing&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceEyewashShowerId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.132 — same pattern, for Compressed Gas Inspection. */
  function notifyCompressedGasActionCompleted() {
    if (!state.sourceCompressedGasId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=compressed_gas_inspection&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceCompressedGasId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.132 — same pattern, for Machine Safeguarding Inspection. */
  function notifyMachineSafeguardingActionCompleted() {
    if (!state.sourceMachineSafeguardingId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=machine_safeguarding&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceMachineSafeguardingId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.132 — same pattern, for Vehicle Pre-Use Inspection. */
  function notifyVehiclePreuseActionCompleted() {
    if (!state.sourceVehiclePreuseId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=vehicle_preuse_inspection&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceVehiclePreuseId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.132 — same pattern, for the fe_inspection_log second gap. Note:
     this table's sheet has no formal 'Status' lifecycle column (it's a
     per-unit check table, not a pass/fail register) — this write is a
     harmless no-op there, kept only for consistency with every other
     notify*ActionCompleted() function. */
  function notifyFireExtinguisherInspectionActionCompleted() {
    if (!state.sourceFireExtinguisherInspectionId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=fe_inspection_log&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceFireExtinguisherInspectionId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.132 — same pattern, for Security Patrol Log. */
  function notifySecurityPatrolActionCompleted() {
    if (!state.sourceSecurityPatrolId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=security_patrol&idCol=' + encodeURIComponent('Patrol ID') + '&id=' + encodeURIComponent(state.sourceSecurityPatrolId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.132 — same pattern, for PPE Issuance. */
  function notifyPpeIssuanceActionCompleted() {
    if (!state.sourcePpeIssuanceId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=ppe_issuance_indiv&idCol=' + encodeURIComponent('Record ID') + '&id=' + encodeURIComponent(state.sourcePpeIssuanceId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.132 — same pattern, for Area Shift Inspection. */
  function notifyAreaInspectionActionCompleted() {
    if (!state.sourceAreaInspectionId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=area_inspection&idCol=' + encodeURIComponent('Record ID') + '&id=' + encodeURIComponent(state.sourceAreaInspectionId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.133 — same pattern, for the Emergency Preparedness Monthly
     Readiness Check. */
  function notifyEmergencyReadinessActionCompleted() {
    if (!state.sourceEmergencyReadinessId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=emergency_readiness_check&idCol=' + encodeURIComponent('Check ID') + '&id=' + encodeURIComponent(state.sourceEmergencyReadinessId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.10 (Issam, 2026-10-14) — mirrors notifyFirePumpActionCompleted()
     exactly, for the Crane & Lifting Pre-Use Inspection Checklist: once
     this ACT-lane record reaches Closed, the one checklist entry that
     escalated it has its own Status set to Closed too. Fire-and-forget
     and idempotent. */
  function notifyCraneLiftingActionCompleted() {
    if (!state.sourceCraneLiftingId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=crane_checklist&idCol=' + encodeURIComponent('Entry ID') + '&id=' + encodeURIComponent(state.sourceCraneLiftingId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.17 (Issam, 2026-11-11) — mirrors notifyCraneLiftingActionCompleted()
     above, but keyed on 'Inspection ID' for the new crane-inspection.html
     page, not 'Entry ID'. Once this ACT-lane record reaches Closed, the
     one inspection row that escalated it has its own Status set to
     Closed too. Fire-and-forget and idempotent. */
  function notifyCraneInspectionActionCompleted() {
    if (!state.sourceCraneInspectionId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=crane_checklist&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceCraneInspectionId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.11 (Issam, 2026-10-14) — mirrors notifyCraneLiftingActionCompleted()
     exactly, for the First Aid Kit Monthly Inspection: once this
     ACT-lane record reaches Closed, the one inspection entry that
     escalated it has its own Status set to Closed too. */
  function notifyFirstAidKitActionCompleted() {
    if (!state.sourceFirstAidKitId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=fak_inspection&idCol=' + encodeURIComponent('Entry ID') + '&id=' + encodeURIComponent(state.sourceFirstAidKitId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.12 (Issam, 2026-10-15) — mirrors notifyFirstAidKitActionCompleted()
     exactly, for the Contractor Compliance Log: once this ACT-lane
     record reaches Closed, the one review entry that escalated it has
     its own Status set to Closed too. */
  function notifyContractorComplianceActionCompleted() {
    if (!state.sourceContractorComplianceId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=contractor_compliance&idCol=' + encodeURIComponent('Entry ID') + '&id=' + encodeURIComponent(state.sourceContractorComplianceId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.13 (Issam, 2026-10-15) — mirrors notifyContractorComplianceActionCompleted()
     exactly, for the OH Surveillance Log: once this ACT-lane record
     reaches Closed, the one round that escalated it has its own
     Status overwritten to 'Closed' too — a terminal, non-computed
     value distinct from the Planned/Overdue/Completed states
     evaluateRound() would otherwise derive on the page itself. */
  function notifyOhSurveillanceActionCompleted() {
    if (!state.sourceOhSurveillanceId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=oh_surveillance&idCol=' + encodeURIComponent('Round ID') + '&id=' + encodeURIComponent(state.sourceOhSurveillanceId), {
      method: 'POST',
      body: JSON.stringify({ 'Status': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Rev.14 (Issam, 2026-10-17) — mirrors notifyOhSurveillanceActionCompleted()
     exactly, for the Chemical Inventory SDS Review Log: once this
     ACT-lane record reaches Closed, the one review that escalated it
     has its own Outcome overwritten to 'Closed' too — a terminal
     value, meaning the chased supplier SDS has now been received and
     reviewed. */
  function notifyChemicalSdsActionCompleted() {
    if (!state.sourceChemicalSdsId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=chemical_sds_log&idCol=' + encodeURIComponent('Review Ref') + '&id=' + encodeURIComponent(state.sourceChemicalSdsId), {
      method: 'POST',
      body: JSON.stringify({ 'Outcome': 'Closed' }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* ── Save for the lightweight Action lane — one write, no steps ── */
  function persistAction() {
    if (saving) return;
    saving = true;
    render();
    var isFirstSave = !state.capaId;
    if (isFirstSave) {
      var creator = (global.IMS_AUTH && IMS_AUTH.getUser()) ? IMS_AUTH.getUser() : null;
      state.createdById = creator ? creator.userId : '';
      state.createdByName = creator ? creator.name : '';
      state.createdByEmail = creator ? (creator.email || '') : '';
    }
    function afterAssignId(id) {
      state.capaId = id;
      var row = buildActionRow();
      row['CAPA ID'] = id;
      fetch(SHEETS_URL + '?action=write&tab=capa', { method: 'POST', body: JSON.stringify([row]) })
        .then(function (r) { return r.json(); })
        .then(function (result) {
          saving = false;
          if (result && result.status === 'ok') {
            notifyCriticalAction_();
            notifySourceIncident();
            notifySourceObservation();
            notifySourceDrill();
            notifySourceLotoAudit();
            notifySourceConfinedSpaceEntry();
            notifySourceHeatStressLog();
            notifySourceScaffoldInspection();
            notifySourceFirePump();
            notifySourceFireProtectionSystems();
            notifySourceCraneLifting();
            notifySourceCraneInspection();
            notifySourceFirstAidKit();
            notifySourceContractorCompliance();
            notifySourceOhSurveillance();
            notifySourceChemicalSds();
            notifySourceViolation();
            notifySourceForkliftInspection();
            notifySourceLotoJob();
            notifySourceHarness();
            notifySourceHotWork();
            notifySourcePainting();
            notifySourceCivilWork();
            notifySourcePipeline();
            notifySourceElectrical();
            notifySourceFireExtinguisherRound();
            notifySourceEyewashShower();
            notifySourceCompressedGas();
            notifySourceMachineSafeguarding();
            notifySourceVehiclePreuse();
            notifySourceFireExtinguisherInspection();
            notifySourceSecurityPatrol();
            notifySourcePpeIssuance();
            notifySourceChemicalStorage();
            notifySourceChemicalSpill();
            notifySourceWaterQuality();
            notifySourceCoolingProcessWater();
            notifySourceDrinkingWaterReda();
            notifySourceAreaInspection();
            notifySourceEmergencyReadiness();
            notifyIncidentActionCompleted();
            notifyIncidentResidual();
            notifyLotoAuditActionCompleted();
            notifyConfinedSpaceEntryActionCompleted();
            notifyHeatStressLogActionCompleted();
            notifyScaffoldInspectionActionCompleted();
            notifyFirePumpActionCompleted();
            notifyFireProtectionSystemsActionCompleted();
            notifyCraneLiftingActionCompleted();
            notifyCraneInspectionActionCompleted();
            notifyFirstAidKitActionCompleted();
            notifyContractorComplianceActionCompleted();
            notifyOhSurveillanceActionCompleted();
            notifyChemicalSdsActionCompleted();
            notifyForkliftInspectionActionCompleted();
            notifyLotoJobActionCompleted();
            notifyFireExtinguisherRoundActionCompleted();
            notifyEyewashShowerActionCompleted();
            notifyCompressedGasActionCompleted();
            notifyMachineSafeguardingActionCompleted();
            notifyVehiclePreuseActionCompleted();
            notifyFireExtinguisherInspectionActionCompleted();
            notifySecurityPatrolActionCompleted();
            notifyPpeIssuanceActionCompleted();
            notifyAreaInspectionActionCompleted();
            notifyEmergencyReadinessActionCompleted();
            carryOverObservationPhoto(state.capaId, state.sourceObservationCaseId);
            /* Rev.157 (Issam, voice, 2026-12-06) — persistAction() (this
               lightweight ACT lane) never called uploadInitialEvidence()
               at all before, so a checklist's forwarded photo links
               (applyForwardedEvidence_(), above) would show in the
               Evidence field while the form was open but vanish on
               save, never actually written to the 'Initial Evidence'
               column. Mirrors the full CAPA lane's own first-save call
               just above exactly. */
            function finishActSave_() {
              alert(state.capaId + ' saved.');
              closeWizard();
              if (global.reloadLive) reloadLive();
            }
            if (state.initialEvidenceFiles.length || state.initialEvidenceUrls.length) uploadInitialEvidence(finishActSave_);
            else finishActSave_();
          } else {
            alert('Save did not confirm success: ' + JSON.stringify(result));
            render();
          }
        })
        .catch(function (err) {
          saving = false;
          alert('Could not reach the live sheet: ' + err);
          render();
        });
    }
    if (isFirstSave) {
      nextId(afterAssignId, 'ACT');
    } else {
      var row2 = buildActionRow();
      fetch(SHEETS_URL + '?action=update&tab=capa&idCol=' + encodeURIComponent('CAPA ID') + '&id=' + encodeURIComponent(state.capaId), {
        method: 'POST', body: JSON.stringify(row2),
      })
        .then(function (r) { return r.json(); })
        .then(function (result) {
          saving = false;
          if (result && result.status === 'ok') {
            notifyCriticalAction_();
            notifyIncidentActionCompleted();
            notifyIncidentResidual();
            notifyLotoAuditActionCompleted();
            notifyConfinedSpaceEntryActionCompleted();
            notifyHeatStressLogActionCompleted();
            notifyScaffoldInspectionActionCompleted();
            notifyFirePumpActionCompleted();
            notifyFireProtectionSystemsActionCompleted();
            notifyCraneLiftingActionCompleted();
            notifyCraneInspectionActionCompleted();
            notifyFirstAidKitActionCompleted();
            notifyContractorComplianceActionCompleted();
            notifyOhSurveillanceActionCompleted();
            notifyChemicalSdsActionCompleted();
            notifyForkliftInspectionActionCompleted();
            notifyLotoJobActionCompleted();
            notifyFireExtinguisherRoundActionCompleted();
            notifyEyewashShowerActionCompleted();
            notifyCompressedGasActionCompleted();
            notifyMachineSafeguardingActionCompleted();
            notifyVehiclePreuseActionCompleted();
            notifyFireExtinguisherInspectionActionCompleted();
            notifySecurityPatrolActionCompleted();
            notifyPpeIssuanceActionCompleted();
            notifyAreaInspectionActionCompleted();
            notifyEmergencyReadinessActionCompleted();
            // Rev.157 — same evidence-persist call as the first-save
            // branch above, for a later update to an existing Action.
            function finishActSaveUpdate_() {
              alert(state.capaId + ' saved.');
              closeWizard();
              if (global.reloadLive) reloadLive();
            }
            if (state.initialEvidenceFiles.length || state.initialEvidenceUrls.length) uploadInitialEvidence(finishActSaveUpdate_);
            else finishActSaveUpdate_();
          } else {
            alert('Save did not confirm success: ' + JSON.stringify(result));
            render();
          }
        })
        .catch(function (err) {
          saving = false;
          alert('Could not reach the live sheet: ' + err);
          render();
        });
    }
  }

  /* ── Save: first save = write (append), every save after = update ── */
  function persist(finishing) {
    if (saving) return;
    saving = true;
    setButtonsSaving(true);
    var wasFirstSave = false;

    function doWrite() {
      var isFirstSave = !state.capaId;
      wasFirstSave = isFirstSave;
      if (isFirstSave) {
        var creator = (global.IMS_AUTH && IMS_AUTH.getUser()) ? IMS_AUTH.getUser() : null;
        state.createdById = creator ? creator.userId : '';
        state.createdByName = creator ? creator.name : '';
        state.createdByEmail = creator ? (creator.email || '') : '';
      }
      var row = buildRow(finishing);

      function afterAssignId(id) {
        state.capaId = id;
        row['CAPA ID'] = id;
        fetch(SHEETS_URL + '?action=write&tab=capa', { method: 'POST', body: JSON.stringify([row]) })
          .then(function (r) { return r.json(); })
          .then(handleResult)
          .catch(handleError);
      }

      if (isFirstSave) {
        nextId(afterAssignId);
      } else {
        fetch(SHEETS_URL + '?action=update&tab=capa&idCol=' + encodeURIComponent('CAPA ID') + '&id=' + encodeURIComponent(state.capaId), {
          method: 'POST', body: JSON.stringify(row),
        })
          .then(function (r) { return r.json(); })
          .then(handleResult)
          .catch(handleError);
      }
    }

    function handleResult(result) {
      saving = false; setButtonsSaving(false);
      if (result && result.status === 'ok') {
        if (wasFirstSave) {
          notifySourceIncident();
          /* Point 2 (Issam, 2026-10-08) — the full CAPA lane never
             called this before; a CAPA raised from an incident that
             itself came from an Observation case never wrote its
             reference back onto that observation. Only fires if
             sourceObservationCaseId is actually set (see
             openFromIncident), so this is a no-op for every CAPA that
             didn't originate from an Observation. */
          notifySourceObservation();
          /* Wait for evidence to finish uploading (if any) BEFORE
             notifying the owner, so the email can include real links
             rather than firing before the links even exist. */
          if (state.initialEvidenceFiles.length || state.initialEvidenceUrls.length) uploadInitialEvidence(notifyNewCapaOwner);
          else notifyNewCapaOwner();
        } else if (state.initialEvidenceFiles.length || state.initialEvidenceUrls.length) {
          uploadInitialEvidence(); /* not the first save — no owner-notification tied to this one */
        }
        if (finishing) {
          alert(state.capaId + ' saved as finished (all 4 steps complete). Implementation tracking (ML-01) and Effectiveness Verification (F-04) are now available via "Continue an Existing CAPA".');
        } else {
          alert(state.capaId + ' saved — ' + STAGE_NAMES[currentStep - 1] + ' recorded. You (or whoever picks this up) can continue later via "Continue an Existing CAPA".');
        }
        closeWizard();
        if (global.reloadLive) reloadLive();
      } else {
        alert('Save did not confirm success: ' + JSON.stringify(result)
          + '\nIf this is an update (not the first save), confirm updateRowById()/action=update has been redeployed to Apps Script.'
          + '\nAlso confirm all required columns exist in row 3 of the live sheet.');
      }
    }
    function handleError(err) {
      saving = false; setButtonsSaving(false);
      alert('Could not reach the live sheet: ' + err + '\nThis environment cannot verify the write live — please confirm on the deployed site.');
    }

    /* Tells the owner, right away, that a CAPA now exists with them as
       owner — email + in-portal notification, same channels as the
       overdue reminders but fired once at creation instead of daily.
       Includes evidence links (if uploadInitialEvidence ran first) and
       a direct deep link to reopen this exact CAPA on the register page. */
    function notifyNewCapaOwner() {
      if (!state.caOwnerEmail) return; /* shouldn't happen, Step 1 requires it — but never let a missing email break the save itself */
      fetch(SHEETS_URL, {
        method: 'POST',
        body: JSON.stringify({
          action: 'notifyNewCapa',
          capaId: state.capaId,
          ownerEmail: state.caOwnerEmail,
          ownerName: state.caOwner,
          description: state.description,
          severity: state.severity ? state.severity.key : '',
          dueDate: state.caDueDate,
          evidenceUrls: state.initialEvidenceUrls,
        }),
      })
        .then(function (r) { return r.json(); })
        .then(function (result) {
          if (!(result && result.status === 'ok')) {
            alert('The CAPA was saved successfully, but the new-owner notification did NOT send:\n\n' + ((result && result.message) || JSON.stringify(result)));
          }
        })
        .catch(function (err) {
          alert('The CAPA was saved successfully, but could not reach the server to notify the owner:\n\n' + err);
        });
    }

    doWrite();
  }

  /* Uploads every pending Step 1/Action evidence file (there can be
     several) using the same mechanism already built for ML-01
     evidence, one at a time — sequential, not parallel, to avoid
     hammering the Drive-upload endpoint with a burst of simultaneous
     requests. Once all succeed, writes the FULL combined list
     (whatever was already attached, plus the newly uploaded ones) to
     the sheet in a single update — never overwrites earlier evidence,
     only adds to it. Needs a real CAPA ID first, which doesn't exist
     until after the first successful save, so this always runs AFTER
     a save succeeds, never before or during it. Takes an optional
     callback, run once the sheet update completes (or immediately, if
     nothing actually uploaded) — used to sequence the owner
     notification after evidence, not before.
     Rev.157 (Issam, voice, 2026-12-06) — hoisted out of persist()'s
     own closure (where it lived alone, full-CAPA-lane only) to this
     module scope, so persistAction() (the lightweight ACT lane) can
     call it too — needed once ACT-lane Actions could also carry
     forwarded checklist evidence via applyForwardedEvidence_(). */
  function uploadInitialEvidence(cb) {
    var pending = state.initialEvidenceFiles.slice();
    var newUrls = [];

    function next() {
      if (!pending.length) {
        if (newUrls.length) state.initialEvidenceUrls = state.initialEvidenceUrls.concat(newUrls);
        state.initialEvidenceFiles = [];
        /* This used to only ever write the 'Initial Evidence' column
           when newUrls.length (i.e. a NEW file was actually uploaded
           just now). That left a silent gap: links that arrive
           already-known — openFromIncident's own async incident-photo
           carry-over, and now the mobile checklists' forwarded
           ctx.attachmentLinks via applyForwardedEvidence_() — show up
           fine in the Evidence field while the form is open (straight
           from state.initialEvidenceUrls), but were NEVER actually
           saved to the sheet unless the person also happened to attach
           one more file by hand. Checked here on
           state.initialEvidenceUrls.length instead (which already
           includes any carried-over links), so those persist on the
           very first save, not only when something new is added on
           top. */
        if (state.initialEvidenceUrls.length) {
          fetch(SHEETS_URL + '?action=update&tab=capa&idCol=' + encodeURIComponent('CAPA ID') + '&id=' + encodeURIComponent(state.capaId), {
            method: 'POST', body: JSON.stringify({ 'Initial Evidence': state.initialEvidenceUrls.join('\n') }),
          })
            .then(function () { if (global.reloadLive) reloadLive(); if (cb) cb(); })
            .catch(function (err) { console.warn('Could not attach evidence links to ' + state.capaId + ': ' + err); if (cb) cb(); });
        } else if (cb) cb();
        return;
      }
      var file = pending.shift();
      uploadEvidence(file, state.capaId, function (url) {
        if (url) newUrls.push(url);
        else console.warn('Evidence upload failed for ' + file.name + ' on ' + state.capaId + ' — CAPA itself was still saved successfully.');
        next();
      });
    }
    next();
  }

  function setButtonsSaving(isSaving) {
    ['cw-next', 'cw-save-later'].forEach(function (id) {
      var b = document.getElementById(id);
      if (b) b.disabled = isSaving;
    });
    var next = document.getElementById('cw-next');
    if (next) next.textContent = isSaving ? 'Saving…' : (currentStep === 4 ? 'Finish & Save' : 'Next →');
  }

  /* ── Resume: list existing not-yet-finished CAPAs ────────── */
  function openPicker() {
    injectStyles();
    var mount = document.getElementById('capa-wizard-mount');
    mount.innerHTML = '<div id="capa-wiz-wrap"><div id="capa-wiz-box">'
      + '<div class="cw-hdr"><h3>Continue or View a CAPA</h3><div style="font-size:11px;opacity:.75">Loading live register…</div></div>'
      + '<div class="cw-body" id="cw-picker-body"><div class="cw-blocked">Loading…</div></div>'
      + '<div class="cw-footer"><span></span><button class="cw-btn ghost" id="cw-close">Close</button></div>'
      + '</div></div>';
    bindShellEvents();

    fetch(SHEETS_URL + '?tab=capa&action=read')
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var body = document.getElementById('cw-picker-body');
        if (!body) return;
        var headers = data.headers || [];
        var idIdx = headers.indexOf('CAPA ID');
        var stageIdx = headers.indexOf('Process Stage');
        var statusIdx = headers.indexOf('Status');
        var descIdx = headers.indexOf('Description');
        var allRows = data.rows || [];
        var openRows = allRows.filter(function (row) { return String(row[statusIdx]).toLowerCase() !== 'closed'; });
        var closedRows = allRows.filter(function (row) { return String(row[statusIdx]).toLowerCase() === 'closed'; });

        function rowHTML(row, closed) {
          var id = row[idIdx] || '(no ID)';
          var stage = closed ? 'Closed' : (stageIdx >= 0 ? (row[stageIdx] || 'Intake') : 'Intake');
          var desc = descIdx >= 0 ? String(row[descIdx] || '').slice(0, 70) : '';
          return '<div class="cw-picker-row" data-id="' + esc(id) + '"' + (closed ? ' style="opacity:.7"' : '') + '>'
            + '<div><strong>' + esc(id) + '</strong><div style="font-size:11px;color:#7a869a">' + esc(desc) + '</div></div>'
            + '<span class="cw-picker-stage"' + (closed ? ' style="background:#eef1f6;color:#4b5563"' : '') + '>' + esc(stage) + '</span>'
            + '</div>';
        }

        var html = '';
        if (openRows.length) {
          html += '<div style="font-size:11px;font-weight:700;color:#1B2A4A;margin-bottom:8px">OPEN — CONTINUE WORKING</div>'
            + openRows.map(function (r) { return rowHTML(r, false); }).join('');
        } else {
          html += '<div class="cw-hint" style="margin-bottom:14px">No open CAPAs to continue. Raise a new one instead.</div>';
        }
        if (closedRows.length) {
          html += '<div style="font-size:11px;font-weight:700;color:#4b5563;margin:18px 0 8px">CLOSED — VIEW HISTORY ONLY</div>'
            + closedRows.map(function (r) { return rowHTML(r, true); }).join('');
        }
        body.innerHTML = html;
        body.querySelectorAll('.cw-picker-row').forEach(function (el) {
          el.addEventListener('click', function () { resumeById(el.getAttribute('data-id'), data); });
        });
      })
      .catch(function (err) {
        var body = document.getElementById('cw-picker-body');
        if (body) body.innerHTML = '<div class="cw-blocked">Could not reach the live sheet: ' + esc(String(err)) + '</div>';
      });
  }

  function resumeById(id, data) {
    var headers = data.headers || [];
    var idIdx = headers.indexOf('CAPA ID');
    var row = (data.rows || []).find(function (r) { return String(r[idIdx]) === String(id); });
    if (!row) { alert('Could not find that CAPA in the loaded data.'); return; }
    function col(name) { var i = headers.indexOf(name); return i >= 0 ? String(row[i] || '') : ''; }

    resetState();
    state.capaId = id;
    state.description = col('Description');
    state.source = col('Source');
    state.dateRaised = col('Date Raised');
    state.score = col('Risk Score');
    state.severity = col('Severity') ? severityByKey(col('Severity')) : classify(state.score);
    state.likelihood = col('Likelihood');
    state.consequence = col('Consequence');
    state.caOwner = col('Owner');
    state.caOwnerEmail = col('Owner Email');
    state.createdById = col('Created By ID');
    state.createdByName = col('Created By Name');
    state.createdByEmail = col('Created By Email');
    state.initialEvidenceUrls = col('Initial Evidence').split('\n').filter(function (u) { return u.trim(); });
    state.containment = col('Immediate Action');
    state.containmentDate = col('Containment Date');
    var rcaMethodLabel = col('RCA Method');
    state.rcaMethod = rcaMethodLabel.indexOf('Ishikawa') >= 0 ? 'ishikawa' : (rcaMethodLabel ? 'five_why' : '');
    state.rcaDetail = col('Root Cause');
    state.rcaImmediateCause = col('Immediate Cause');
    state.rcaSystemContributor = col('System Contributor');
    state.caAction = col('Corrective Action');
    state.caDueDate = col('Due Date');
    state.caApproved = col('CA Plan Approved') === 'Yes';
    state.status = col('Status') || 'Open';
    state.sourceIncidentId = col('Source Incident ID');
    state.sourceObservationCaseId = col('Source Observation Case ID');
    state.sourceDrillId = col('Source Drill ID');
    state.sourceLotoAuditId = col('Source LOTO Audit ID');
    state.sourceConfinedSpaceEntryId = col('Source Confined Space Entry ID');
    state.sourceHeatStressLogId = col('Source Heat Stress Log ID');
    state.sourceScaffoldInspectionId = col('Source Scaffold Inspection ID');
    state.sourceFirePumpLogId = col('Source Fire Pump Log ID');
    state.sourceFireProtectionSystemsId = col('Source Fire Protection Systems ID');
    state.sourceEyewashShowerId = col('Source Eyewash Shower ID');
    state.sourceCompressedGasId = col('Source Compressed Gas ID');
    state.sourceMachineSafeguardingId = col('Source Machine Safeguarding ID');
    state.sourceVehiclePreuseId = col('Source Vehicle Preuse ID');
    state.sourceFireExtinguisherInspectionId = col('Source Fire Extinguisher Inspection ID');
    state.sourceSecurityPatrolId = col('Source Security Patrol ID');
    state.sourcePpeIssuanceId = col('Source PPE Issuance ID');
    state.sourceAreaInspectionId = col('Source Area Inspection ID');
    state.sourceEmergencyReadinessId = col('Source Emergency Readiness ID');
    state.sourceCraneLiftingId = col('Source Crane Lifting ID');
    state.sourceCraneInspectionId = col('Source Crane Inspection ID');
    state.sourceFirstAidKitId = col('Source First Aid Kit ID');
    state.sourceContractorComplianceId = col('Source Contractor Compliance ID');
    state.sourceOhSurveillanceId = col('Source OH Surveillance ID');
    state.sourceChemicalSdsId = col('Source Chemical SDS ID');
    state.sourceViolationId = col('Source HSE Violation ID');
    state.sourceForkliftInspectionId = col('Source Forklift Inspection ID');
    state.sourceLotoJobId = col('Source LOTO Job ID');
    state.sourceHarnessId = col('Source Harness Inspection ID');
    state.sourceHotWorkId = col('Source Hot Work ID');
    state.sourcePaintingId = col('Source Painting Checklist ID');
    state.sourceCivilWorkId = col('Source Civil Work Checklist ID');
    state.sourcePipelineId = col('Source Pipeline Checklist ID');
    state.sourceElectricalId = col('Source Electrical Checklist ID');
    state.sourcePatrolId = col('Source Patrol ID');
    state.residualLevel = col('RA Residual Level');
    state.residualComment = col('RA Residual Comment');

    /* ACT-lane rows never go through the 4-step CAPA flow — reopen them
       straight into the same lightweight form used when they were first
       raised, so flipping Status to Closed (the only edit an Action
       normally needs after creation) goes through persistAction() and
       notifyIncidentActionCompleted(), not the CAPA implementation panel. */
    if (col('Type') === 'Action') {
      state.lane = 'ACT';
      loadUserDirectory(function () {
        if (!state.caOwnerEmail && state.caOwner && liveUserDirectory) {
          var matched = liveUserDirectory.find(function (u) { return u.name === state.caOwner; });
          if (matched) state.caOwnerEmail = matched.email;
        }
        render();
      });
      return;
    }

    var stage = col('Process Stage');
    var definitionComplete = col('Definition Complete') === 'Yes';

    if (definitionComplete) {
      openImplementationPanel(id, headers, row);
      return;
    }

    currentStep = Math.max(1, STAGE_NAMES.indexOf(stage) + 1) || 1;
    loadUserDirectory(function () {
      if (!state.caOwnerEmail && state.caOwner && liveUserDirectory) {
        var matched = liveUserDirectory.find(function (u) { return u.name === state.caOwner; });
        if (matched) state.caOwnerEmail = matched.email;
      }
      render();
    });
  }

  /* ══════════════════════════════════════════════════════════
     Implementation & Closure panel (ML-01 log + F-04 gate)
     Reached via "Continue an Existing CAPA" once Definition
     Complete = Yes. Separate log tab (capa_log) so multiple dated
     entries per CAPA don't get crammed into one cell.
     ══════════════════════════════════════════════════════════ */

  var LOG_TAB = 'capa_log'; /* must map to a real tab in TABS in google-apps-script.js */

  function implShell(capaId, status, severity, bodyHtml) {
    var statusColor = { 'Open': '#B71C1C', 'In Progress': '#E65100', 'Completed': '#1565C0', 'Closed': '#1B5E20' }[status] || '#4b5563';
    return '<div id="capa-wiz-wrap"><div id="capa-wiz-box">'
      + '<div class="cw-hdr"><h3>Implementation &amp; Closure — ' + esc(capaId) + '</h3>'
      + '<div style="font-size:11px;opacity:.75">Severity: ' + esc(severity || '—') + ' &nbsp;·&nbsp; '
      + '<span style="background:' + statusColor + ';padding:2px 9px;border-radius:8px;font-weight:700">' + esc(status) + '</span></div></div>'
      + '<div class="cw-body" id="cw-impl-body">' + bodyHtml + '</div>'
      + '<div class="cw-footer"><span></span><button class="cw-btn ghost" id="cw-close">Close</button></div>'
      + '</div></div>';
  }

  function openImplementationPanel(capaId, headers, row) {
    injectStyles();
    function col(name) { var i = headers.indexOf(name); return i >= 0 ? String(row[i] || '') : ''; }
    var status = col('Status') || 'Open';
    var severity = col('Severity');

    var mount = document.getElementById('capa-wizard-mount');
    mount.innerHTML = implShell(capaId, status, severity, '<div class="cw-blocked">Loading progress log…</div>');
    var closeBtn = document.getElementById('cw-close');
    if (closeBtn) closeBtn.addEventListener('click', closeWizard);

    loadLog(capaId, function (entries) {
      renderImplBody(capaId, headers, row, entries);
    });
  }

  function loadLog(capaId, cb) {
    fetch(SHEETS_URL + '?tab=' + LOG_TAB + '&action=read')
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var headers = data.headers || [];
        var idIdx = headers.indexOf('CAPA ID');
        var entries = (data.rows || []).filter(function (row) { return String(row[idIdx]) === String(capaId); })
          .map(function (row) {
            function c(name) { var i = headers.indexOf(name); return i >= 0 ? String(row[i] || '') : ''; }
            return { date: c('Date'), note: c('Note'), photo: c('Photo URL'), by: c('Logged By'), change: c('Status Change') };
          })
          .sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); });
        cb(entries);
      })
      .catch(function () { cb([]); }); /* log tab may not exist yet on the live sheet — degrade to empty, don't block the panel */
  }

  function renderImplBody(capaId, headers, row, entries) {
    function col(name) { var i = headers.indexOf(name); return i >= 0 ? String(row[i] || '') : ''; }
    var status = col('Status') || 'Open';
    var body = document.getElementById('cw-impl-body');
    if (!body) return;

    var feed = entries.length
      ? entries.map(function (e) {
          return '<div style="border-left:3px solid #C9A84C;padding:8px 12px;margin-bottom:8px;background:#f9fafb;border-radius:0 6px 6px 0">'
            + '<div style="font-size:10.5px;color:#7a869a">' + esc(e.date) + ' · ' + esc(e.by) + (e.change ? ' · <strong>' + esc(e.change) + '</strong>' : '') + '</div>'
            + '<div style="font-size:12px;margin-top:3px">' + esc(e.note) + '</div>'
            + (e.photo ? '<a href="' + esc(e.photo) + '" target="_blank" style="font-size:11px;color:#1565C0">📎 View attached evidence</a>' : '')
            + '</div>';
        }).join('')
      : '<div class="cw-hint" style="margin-bottom:12px">No progress entries yet.</div>';

    var addForm = '';
    if (canEdit() && status !== 'Closed') {
      var nextAction = status === 'Open' ? 'In Progress' : (status === 'In Progress' ? 'Completed' : null);
      addForm = '<div class="cw-field"><label>Add progress update</label>'
        + '<textarea id="impl-note" placeholder="What was done since the last update"></textarea></div>'
        + '<div class="cw-field"><label>Evidence file (optional)</label>'
        + '<input type="file" id="impl-photo" accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation">'
        + '<div class="cw-hint">Photo, PDF, Word, Excel, or PowerPoint — whatever the actual evidence is.</div></div>'
        + '<div style="display:flex;gap:8px;flex-wrap:wrap">'
        + '<button class="cw-btn ghost" id="impl-log-only">Log Update Only</button>'
        + (nextAction ? '<button class="cw-btn primary" id="impl-advance" data-next="' + nextAction + '">Log &amp; Mark ' + nextAction + '</button>' : '')
        + '</div>';
    } else if (status !== 'Closed') {
      addForm = '<div class="cw-hint">Your role does not have permission to log progress updates (requires editor role or above).</div>';
    }

    var closureForm = '';
    if (status === 'Completed') {
      if (canEdit()) {
        closureForm += '<div style="margin-top:22px;padding-top:16px;border-top:1px solid #eef1f6">'
          + '<div class="cw-field"><label>Not actually finished? Revert to In Progress</label>'
          + '<textarea id="impl-revert-reason" placeholder="Why this isn\'t actually done yet — this is logged automatically"></textarea></div>'
          + '<button class="cw-btn ghost" id="impl-revert-btn">↩ Revert to In Progress</button>'
          + '</div>';
      }
      if (canClose()) {
        /* Point 4 — RA Residual Level, required before a CAPA linked to
           an incident can actually close (result='Yes'). Only shown when
           there's an incident to write it back onto; a result of 'No'
           (reopen) never needs it since the CAPA doesn't close. */
        var residualSection = col('Source Incident ID')
          ? '<div class="cw-field"><label>RA Residual Level <span style="font-weight:400;opacity:.7">(required to close — risk level after this corrective action)</span></label>'
            + '<select id="impl-residual-level">' + ['', 'Low', 'Medium', 'High', 'Critical'].map(function (o) {
              return '<option value="' + o + '"' + (o === col('RA Residual Level') ? ' selected' : '') + '>' + (o || '-- select --') + '</option>';
            }).join('') + '</select></div>'
            + '<div class="cw-field"><label>Residual assessment comment <span style="font-weight:400;opacity:.7">(optional)</span></label>'
            + '<textarea id="impl-residual-comment">' + esc(col('RA Residual Comment')) + '</textarea></div>'
          : '';
        closureForm += '<div style="margin-top:22px;padding-top:16px;border-top:1px solid #eef1f6">'
          + '<div style="font-size:12px;font-weight:700;color:#1B2A4A;margin-bottom:10px">F-04 · Effectiveness Verification &amp; Closure</div>'
          + '<div class="cw-field"><label>Verification method</label>'
          + '<input type="text" id="impl-verif-method" placeholder="e.g. Follow-up inspection, re-audit, KPI check"></div>'
          + '<div class="cw-field"><label>Evidence reviewed</label>'
          + '<textarea id="impl-verif-evidence"></textarea></div>'
          + '<div class="cw-field"><label>Was the corrective action effective?</label>'
          + '<select id="impl-verif-result"><option value="Yes">Yes — close this CAPA</option><option value="No">No — reopen (back to In Progress)</option></select></div>'
          + residualSection
          + '<button class="cw-btn primary" id="impl-verify-submit">Submit Verification</button>'
          + '<div class="cw-hint">A "No" reopens the CAPA rather than closing it — recurrence within 12 months per proc-c10.html also reopens a closed CAPA, though that check is not yet automated here.</div>'
          + '</div>';
      }
      if (!canEdit() && !canClose()) {
        closureForm = '<div class="cw-hint" style="margin-top:16px">Marked Completed — awaiting Admin effectiveness verification before it can be closed.</div>';
      }
    }
    if (status === 'Closed') {
      closureForm = '<div class="cw-sev-banner minor" style="background:#e8f5e9;border-color:#a5d6a7;color:#1B5E20;margin-top:16px">'
        + 'Closed. Verified ' + esc(col('Verification Date')) + ' by ' + esc(col('Verified By')) + '.'
        + (canReopen()
          ? '<br><span style="font-size:10.5px;opacity:.8">You can reopen this CAPA below (IMS Manager / Super Admin only).</span>'
          : '<br><span style="font-size:10.5px;opacity:.8">Viewing history — reopening a closed CAPA is restricted to the IMS Manager or Super Admin.</span>')
        + '</div>';
      if (canReopen()) {
        closureForm += '<div style="margin-top:16px;padding-top:16px;border-top:1px solid #eef1f6">'
          + '<div class="cw-field"><label>Reason for reopening</label>'
          + '<textarea id="impl-reopen-reason" placeholder="e.g. recurrence found, verification later judged insufficient — logged automatically"></textarea></div>'
          + '<button class="cw-btn ghost" id="impl-reopen-btn">↩ Reopen (back to In Progress)</button>'
          + '</div>';
      }
    }

    body.innerHTML = feed + addForm + closureForm;

    var logOnlyBtn = document.getElementById('impl-log-only');
    if (logOnlyBtn) logOnlyBtn.addEventListener('click', function () { submitProgress(capaId, headers, row, null); });
    var advanceBtn = document.getElementById('impl-advance');
    if (advanceBtn) advanceBtn.addEventListener('click', function () { submitProgress(capaId, headers, row, advanceBtn.getAttribute('data-next'), entries); });
    var verifySubmit = document.getElementById('impl-verify-submit');
    if (verifySubmit) verifySubmit.addEventListener('click', function () { submitVerification(capaId, headers, row); });
    var revertBtn = document.getElementById('impl-revert-btn');
    if (revertBtn) revertBtn.addEventListener('click', function () { submitRevert(capaId); });
    var reopenBtn = document.getElementById('impl-reopen-btn');
    if (reopenBtn) reopenBtn.addEventListener('click', function () { submitReopen(capaId); });
  }

  /* Saving-lock for the Implementation panel — the earlier version had
     no guard here at all, so repeated clicks (whether intentional
     re-clicks during testing, or clicks made before any visual feedback
     appeared) each wrote a brand-new, undeduplicated row to the log tab.
     This disables both buttons the instant either is clicked and blocks
     re-entry until the request settles. */
  var implSaving = false;
  function setImplButtonsSaving(isSaving, activeBtnId) {
    ['impl-log-only', 'impl-advance', 'impl-verify-submit', 'impl-revert-btn', 'impl-reopen-btn'].forEach(function (id) {
      var b = document.getElementById(id);
      if (!b) return;
      b.disabled = isSaving;
      if (id === activeBtnId) b.textContent = isSaving ? 'Saving…' : b.getAttribute('data-label') || b.textContent;
    });
  }

  /* Handles any evidence file — image, PDF, Word, Excel, PowerPoint.
     The underlying sheet column is still named "Photo URL" (kept as-is
     to avoid another schema change); it now just means "evidence file
     link", whatever the file type actually is. */
  function uploadEvidence(file, capaId, cb) {
    if (!file) { cb(null); return; }
    var reader = new FileReader();
    reader.onerror = function () { cb(null); };
    reader.onload = function (ev) {
      var b64 = ev.target.result.split(',')[1];
      fetch(SHEETS_URL, {
        method: 'POST',
        body: JSON.stringify({
          action: 'uploadFilePicker', docId: capaId, username: currentUserName(),
          fileName: file.name, mimeType: file.type || 'application/octet-stream', b64: b64,
        }),
      })
        .then(function (r) { return r.json(); })
        .then(function (res) { cb(res && res.ok ? res.webViewLink : null); })
        .catch(function () { cb(null); });
    };
    reader.readAsDataURL(file);
  }

  /* Carries the originating Observation's own photo(s) through onto a
     freshly-created Action record automatically (Issam, 2026-10-08) —
     previously a photo attached to an Observation stayed visible only
     on the Observation Register itself; escalating it into the Action
     Tracker dropped it entirely, since the Action lane's initial raise
     form has no evidence field at all (only the later "Log Update"
     progress form does, and only once a real ID exists — see
     actionFormHtml()'s progressHtml comment above). This re-fetches the
     SAME getObsPhotos endpoint the Observation Register's own photo
     viewer uses, re-uploads each photo through the existing
     uploadEvidence() pipeline (this script has write access to the
     IMS's own Drive storage, unlike the external AppSheet Drive folder
     the original lives in), and logs it as a normal capa_log entry —
     exactly what a manual "Log Update" with evidence attached would
     produce, just done automatically right after the first save
     instead of waiting for someone to notice it's missing. Only ever
     called once, right after a successful FIRST save (see
     persistAction's afterAssignId) — never on a later update, so this
     can't duplicate itself on every subsequent edit. Fetched at
     save-confirmation time rather than at hand-off time specifically
     to avoid stuffing a base64 image into sessionStorage, same
     reasoning as the equivalent fix on the Incident Register. */
  function carryOverObservationPhoto(capaId, sourceCaseId) {
    if (!sourceCaseId) return;
    fetch(SHEETS_URL + '?action=getObsPhotos&caseId=' + encodeURIComponent(sourceCaseId))
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data || data.error || !data.photos || !data.photos.length) return;
        data.photos.filter(function (p) { return p.dataUrl; }).forEach(function (p) {
          fetch(p.dataUrl)
            .then(function (res) { return res.blob(); })
            .then(function (blob) {
              var file = new File([blob], p.fileName || (sourceCaseId + '-photo.jpg'), { type: blob.type || 'image/jpeg' });
              uploadEvidence(file, capaId, function (evidenceLink) {
                if (!evidenceLink) return; /* upload failed — nothing worth logging; the person can still attach it manually later */
                var logRow = {
                  'Log ID': 'LOG-' + capaId + '-' + Date.now(),
                  'CAPA ID': capaId,
                  'Date': new Date().toISOString().split('T')[0],
                  'Note': 'Photo automatically carried over from source Observation ' + sourceCaseId + '.',
                  'Photo URL': evidenceLink,
                  'Logged By': currentUserName(),
                  'Status Change': '',
                };
                fetch(SHEETS_URL + '?action=write&tab=' + LOG_TAB, { method: 'POST', body: JSON.stringify([logRow]) })
                  .catch(function () { /* silent — the Action itself is already saved; a missed auto-log entry isn't worth alarming over */ });
              });
            })
            .catch(function () { /* silent — same reasoning as above */ });
        });
      })
      .catch(function () { /* silent — a missing/unreachable source photo is not worth surfacing an error for */ });
  }

  function submitProgress(capaId, headers, row, statusChange, entries) {
    if (implSaving) return; /* ignore re-clicks while a save is already in flight */
    var note = val('impl-note');
    var fileInput = document.getElementById('impl-photo');
    var file = fileInput && fileInput.files ? fileInput.files[0] : null;

    if (!note && !statusChange) { alert('Add a note before logging (or attach a photo).'); return; }

    implSaving = true;
    setImplButtonsSaving(true, statusChange ? 'impl-advance' : 'impl-log-only');

    uploadEvidence(file, capaId, function (evidenceLink) {
      var logRow = {
        'Log ID': 'LOG-' + capaId + '-' + Date.now(),
        'CAPA ID': capaId,
        'Date': new Date().toISOString().split('T')[0],
        'Note': note,
        'Photo URL': evidenceLink || '',
        'Logged By': currentUserName(),
        'Status Change': statusChange ? ('→ ' + statusChange) : '',
      };
      fetch(SHEETS_URL + '?action=write&tab=' + LOG_TAB, { method: 'POST', body: JSON.stringify([logRow]) })
        .then(function (r) { return r.json(); })
        .then(function (result) {
          if (!(result && result.status === 'ok')) {
            implSaving = false; setImplButtonsSaving(false);
            alert('Log entry did not confirm success: ' + JSON.stringify(result) + '\nConfirm the "' + LOG_TAB + '" tab exists on the live sheet with the right headers.');
            return;
          }
          if (statusChange) {
            fetch(SHEETS_URL + '?action=update&tab=capa&idCol=' + encodeURIComponent('CAPA ID') + '&id=' + encodeURIComponent(capaId), {
              method: 'POST', body: JSON.stringify({ 'Status': statusChange }),
            })
              .then(function (r) { return r.json(); })
              .then(function () {
                implSaving = false;
                if (statusChange === 'Completed') notifyCapaCompleted(capaId, headers, row, entries, evidenceLink);
                alert(capaId + ' marked ' + statusChange + '.'); closeWizard(); if (global.reloadLive) reloadLive();
              })
              .catch(function (err) { implSaving = false; setImplButtonsSaving(false); alert('Log saved, but status update failed to reach the live sheet: ' + err); });
          } else {
            implSaving = false;
            alert('Progress logged.');
            closeWizard();
          }
        })
        .catch(function (err) { implSaving = false; setImplButtonsSaving(false); alert('Could not reach the live sheet: ' + err); });
    });
  }

  function submitRevert(capaId) {
    if (implSaving) return;
    var reason = val('impl-revert-reason');
    if (!reason) { alert('Add a short reason before reverting — this is written to the progress log automatically.'); return; }

    implSaving = true;
    setImplButtonsSaving(true, 'impl-revert-btn');

    var logRow = {
      'Log ID': 'LOG-' + capaId + '-' + Date.now(),
      'CAPA ID': capaId,
      'Date': new Date().toISOString().split('T')[0],
      'Note': reason,
      'Photo URL': '',
      'Logged By': currentUserName(),
      'Status Change': '→ In Progress (reverted from Completed)',
    };
    fetch(SHEETS_URL + '?action=write&tab=' + LOG_TAB, { method: 'POST', body: JSON.stringify([logRow]) })
      .then(function (r) { return r.json(); })
      .then(function (result) {
        if (!(result && result.status === 'ok')) {
          implSaving = false; setImplButtonsSaving(false);
          alert('Could not log the revert: ' + JSON.stringify(result));
          return;
        }
        fetch(SHEETS_URL + '?action=update&tab=capa&idCol=' + encodeURIComponent('CAPA ID') + '&id=' + encodeURIComponent(capaId), {
          method: 'POST', body: JSON.stringify({ 'Status': 'In Progress' }),
        })
          .then(function (r) { return r.json(); })
          .then(function () { implSaving = false; alert(capaId + ' reverted to In Progress.'); closeWizard(); if (global.reloadLive) reloadLive(); })
          .catch(function (err) { implSaving = false; setImplButtonsSaving(false); alert('Log saved, but the status revert failed to reach the live sheet: ' + err); });
      })
      .catch(function (err) { implSaving = false; setImplButtonsSaving(false); alert('Could not reach the live sheet: ' + err); });
  }

  function submitReopen(capaId) {
    if (implSaving) return;
    if (!canReopen()) { alert('Reopening a closed CAPA is restricted to the IMS Manager or Super Admin.'); return; }
    var reason = val('impl-reopen-reason');
    if (!reason) { alert('Add a reason before reopening — this is written to the progress log automatically.'); return; }

    implSaving = true;
    setImplButtonsSaving(true, 'impl-reopen-btn');

    var logRow = {
      'Log ID': 'LOG-' + capaId + '-' + Date.now(),
      'CAPA ID': capaId,
      'Date': new Date().toISOString().split('T')[0],
      'Note': reason,
      'Photo URL': '',
      'Logged By': currentUserName(),
      'Status Change': '→ In Progress (reopened from Closed)',
    };
    fetch(SHEETS_URL + '?action=write&tab=' + LOG_TAB, { method: 'POST', body: JSON.stringify([logRow]) })
      .then(function (r) { return r.json(); })
      .then(function (result) {
        if (!(result && result.status === 'ok')) {
          implSaving = false; setImplButtonsSaving(false);
          alert('Could not log the reopen: ' + JSON.stringify(result));
          return;
        }
        /* Verified resets to No — a reopened CAPA is no longer standing as
           verified-effective, even though its prior Effectiveness Method/
           Evidence/Result/Verified By/Verification Date fields are left
           in place as a historical record of that earlier closure. */
        fetch(SHEETS_URL + '?action=update&tab=capa&idCol=' + encodeURIComponent('CAPA ID') + '&id=' + encodeURIComponent(capaId), {
          method: 'POST', body: JSON.stringify({ 'Status': 'In Progress', 'Verified': 'No' }),
        })
          .then(function (r) { return r.json(); })
          .then(function () { implSaving = false; alert(capaId + ' reopened — back to In Progress.'); closeWizard(); if (global.reloadLive) reloadLive(); })
          .catch(function (err) { implSaving = false; setImplButtonsSaving(false); alert('Log saved, but reopening failed to reach the live sheet: ' + err); });
      })
      .catch(function (err) { implSaving = false; setImplButtonsSaving(false); alert('Could not reach the live sheet: ' + err); });
  }

  function submitVerification(capaId, headers, row) {
    if (implSaving) return;
    function col(name) { var i = headers.indexOf(name); return i >= 0 ? String(row[i] || '') : ''; }
    var method = val('impl-verif-method');
    var evidence = val('impl-verif-evidence');
    var result = val('impl-verif-result');
    if (!method || !evidence) { alert('Verification method and evidence are required before submitting.'); return; }

    var sourceIncidentId = col('Source Incident ID');
    var residualEl = document.getElementById('impl-residual-level');
    var residualLevel = residualEl ? val('impl-residual-level') : '';
    var residualComment = document.getElementById('impl-residual-comment') ? val('impl-residual-comment') : '';
    /* Point 4 — same hard gate as the lightweight Action lane: closing
       an incident-linked CAPA (result='Yes') requires a Residual Level.
       A 'No' result reopens rather than closes, so it's never gated. */
    if (result === 'Yes' && sourceIncidentId && !residualLevel) {
      alert('RA Residual Level is required before this CAPA can be closed — select the risk level as it stands after the corrective action.');
      return;
    }

    implSaving = true;
    setImplButtonsSaving(true, 'impl-verify-submit');

    var updates = {
      'Effectiveness Method': method,
      'Effectiveness Evidence': evidence,
      'Effectiveness Result': result,
      'Verified By': currentUserName(),
      'Verification Date': new Date().toISOString().split('T')[0],
      'Status': result === 'Yes' ? 'Closed' : 'In Progress',
      'Verified': result === 'Yes' ? 'Yes' : 'No',
    };
    if (residualEl) {
      updates['RA Residual Level'] = residualLevel;
      updates['RA Residual Comment'] = residualComment;
    }

    fetch(SHEETS_URL + '?action=update&tab=capa&idCol=' + encodeURIComponent('CAPA ID') + '&id=' + encodeURIComponent(capaId), {
      method: 'POST', body: JSON.stringify(updates),
    })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        implSaving = false;
        if (res && res.status === 'ok') {
          if (result === 'Yes' && sourceIncidentId && residualLevel) {
            /* Point 1 (Issam, 2026-10-08) — same principle as
               notifyIncidentActionCompleted() for the ACT lane: the
               incident's Status only becomes CLOSED here, once this
               CAPA's own effectiveness verification genuinely passes
               (result==='Yes'), not back when the CAPA was first
               raised. This block is already correctly gated on that. */
            fetch(SHEETS_URL + '?action=update&tab=incidents&idCol=' + encodeURIComponent('Incident ID') + '&id=' + encodeURIComponent(sourceIncidentId), {
              method: 'POST',
              body: JSON.stringify({ 'RA Residual Level': residualLevel, 'RA Residual Comment': residualComment, 'Status': 'CLOSED' }),
            }).catch(function () { /* fire-and-forget, same reasoning as notifyIncidentResidual() */ });
          }
          alert(result === 'Yes' ? capaId + ' verified effective and Closed.' : capaId + ' verification failed — reopened to In Progress.');
          closeWizard();
          if (global.reloadLive) reloadLive();
        } else {
          setImplButtonsSaving(false);
          alert('Verification did not confirm success: ' + JSON.stringify(res));
        }
      })
      .catch(function (err) { implSaving = false; setImplButtonsSaving(false); alert('Could not reach the live sheet: ' + err); });
  }

  /* ══════════════════════════════════════════════════════════
     Notification bell (page-local, not portal-wide)
     Shows the logged-in user's own unread overdue-CAPA notifications
     from the 'notifications' tab, written by scanAndNotifyOwners()
     in google-apps-script.js. Requires a real session (IMS_AUTH
     .getUser()) since there's no other way to know whose email to
     filter by — with no session, the bell just doesn't render.
     ══════════════════════════════════════════════════════════ */

  function initNotifBell() {
    var mount = document.getElementById('capa-notif-mount');
    if (!mount) return;
    if (!global.IMS_AUTH || !IMS_AUTH.getUser() || !IMS_AUTH.getUser().email) return; /* no session — nothing to filter by */

    var myEmail = IMS_AUTH.getUser().email;
    var unread = [];

    function load(cb) {
      fetch(SHEETS_URL + '?tab=notifications&action=read')
        .then(function (r) { return r.json(); })
        .then(function (data) {
          var headers = data.headers || [];
          var idIdx = headers.indexOf('Notification ID');
          var emailIdx = headers.indexOf('Recipient Email');
          var capaIdx = headers.indexOf('CAPA ID');
          var msgIdx = headers.indexOf('Message');
          var dateIdx = headers.indexOf('Date Created');
          var readIdx = headers.indexOf('Read');
          unread = (data.rows || [])
            .filter(function (row) {
              return String(row[emailIdx]).toLowerCase() === myEmail.toLowerCase() && String(row[readIdx]).toLowerCase() !== 'yes';
            })
            .map(function (row) {
              return { id: row[idIdx], capaId: row[capaIdx], message: row[msgIdx], date: row[dateIdx] };
            });
          cb();
        })
        .catch(function () { unread = []; cb(); }); /* Notifications tab may not exist yet — degrade quietly */
    }

    function render() {
      mount.innerHTML = '<button id="notif-bell-btn" style="background:none;border:none;cursor:pointer;font-size:20px;position:relative">🔔'
        + (unread.length ? '<span style="position:absolute;top:-4px;right:-8px;background:#B71C1C;color:#fff;font-size:9px;font-weight:700;border-radius:8px;padding:1px 5px">' + unread.length + '</span>' : '')
        + '</button>';
      document.getElementById('notif-bell-btn').addEventListener('click', toggleDropdown);
    }

    function toggleDropdown() {
      var existing = document.getElementById('notif-dropdown');
      if (existing) { existing.remove(); return; }
      var dd = document.createElement('div');
      dd.id = 'notif-dropdown';
      dd.style.cssText = 'position:absolute;top:28px;left:0;background:#fff;border:1px solid #eef1f6;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.15);width:320px;max-height:360px;overflow-y:auto;z-index:2000;font-family:Arial,sans-serif';
      dd.innerHTML = unread.length
        ? unread.map(function (n) {
            return '<div style="padding:10px 12px;border-bottom:1px solid #f3f4f6">'
              + '<div style="font-size:10.5px;color:#7a869a">' + esc(n.date) + ' · ' + esc(n.capaId) + '</div>'
              + '<div style="font-size:12px;margin:3px 0 6px">' + esc(n.message) + '</div>'
              + '<button class="notif-mark-read" data-id="' + esc(n.id) + '" style="font-size:10.5px;background:#EBF3FB;color:#1565C0;border:none;border-radius:4px;padding:3px 8px;cursor:pointer">Mark read</button>'
              + '</div>';
          }).join('')
        : '<div style="padding:16px;font-size:12px;color:#7a869a">No unread notifications.</div>';
      mount.appendChild(dd);
      dd.querySelectorAll('.notif-mark-read').forEach(function (btn) {
        btn.addEventListener('click', function () { markRead(btn.getAttribute('data-id')); });
      });
    }

    function markRead(notifId) {
      fetch(SHEETS_URL + '?action=update&tab=notifications&idCol=' + encodeURIComponent('Notification ID') + '&id=' + encodeURIComponent(notifId), {
        method: 'POST', body: JSON.stringify({ 'Read': 'Yes' }),
      })
        .then(function (r) { return r.json(); })
        .then(function () {
          var dd = document.getElementById('notif-dropdown');
          if (dd) dd.remove();
          load(render);
        })
        .catch(function (err) { alert('Could not mark as read: ' + err); });
    }

    load(render);
  }

  var liveUserDirectory = null; /* cached for the wizard session once loaded */

  function loadUserDirectory(cb) {
    if (liveUserDirectory) { cb(); return; }
    fetch(SHEETS_URL + '?tab=users&action=read')
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var headers = data.headers || [];
        var nameIdx = headers.indexOf('Full Name'), titleIdx = headers.indexOf('Job Title');
        var emailIdx = headers.indexOf('Email'), statusIdx = headers.indexOf('Account Status');
        liveUserDirectory = (data.rows || [])
          .filter(function (r) { return statusIdx < 0 || String(r[statusIdx]).toLowerCase() === 'active'; })
          .map(function (r) {
            return { name: r[nameIdx] || '', title: titleIdx >= 0 ? (r[titleIdx] || '') : '', email: emailIdx >= 0 ? (r[emailIdx] || '') : '' };
          })
          .filter(function (u) { return u.name && u.email; });
        /* Live sheet not populated yet — fall back to this browser's local
           directory rather than leave the picker empty, so nothing regresses
           before the sheet is filled in. */
        if (!liveUserDirectory.length && global.IMS_AUTH && IMS_AUTH.getUsers) {
          liveUserDirectory = IMS_AUTH.getUsers()
            .filter(function (u) { return u.status === 'Active' && u.email; })
            .map(function (u) { return { name: u.name, title: u.title, email: u.email }; });
        }
        cb();
      })
      .catch(function () {
        liveUserDirectory = (global.IMS_AUTH && IMS_AUTH.getUsers)
          ? IMS_AUTH.getUsers().filter(function (u) { return u.status === 'Active' && u.email; }).map(function (u) { return { name: u.name, title: u.title, email: u.email }; })
          : [];
        cb();
      });
  }

  /* Issam, 2026-10-13 — every from* hand-off below (openFromIncident
     through openFromHeatStress) calls loadUserDirectory() before it can
     render anything, which fetches the live 'users' tab from the Apps
     Script backend. That backend is a Google Apps Script web app, which
     can take several seconds to respond on a cold/first request after
     being idle — so on a brand-new tab (exactly how every one of these
     hand-offs opens, via window.open()), the modal can sit invisible
     for a few seconds while that fetch is still in flight. Nothing was
     actually broken (confirmed: manually re-running initPage() once the
     backend was already warm opened the wizard instantly, pre-filled
     correctly) — the dispatch logic was always correct. The only gap
     was visual: silence looks identical to "broken" from the outside.
     This renders an immediate placeholder, synchronously, the moment a
     from* URL param is recognized — before any fetch — so there's
     always visible feedback instead of an apparently-blank page while
     the slow backend call resolves. */
  function showLoadingWizard() {
    injectStyles();
    var mount = document.getElementById('capa-wizard-mount');
    if (!mount) return;
    mount.innerHTML = '<div id="capa-wiz-wrap"><div id="capa-wiz-box">'
      + '<div class="cw-hdr"><h3>Opening Action…</h3>'
      + '<div style="font-size:11px;opacity:.75">Loading the registered-user directory from the live sheet</div></div>'
      + '<div class="cw-body"><div class="cw-blocked">This can take a few seconds the first time — the live sheet is waking up.</div></div>'
      + '</div></div>';
  }

  /* ── Public entry points ──────────────────────────────────── */
  function openNew() { injectStyles(); resetState(); currentStep = 1; loadUserDirectory(render); }

  /* Rev.157 (Issam, voice, 2026-12-06 — "the evidence field should
     appear from the time of the starting form of the action... the
     photo which is existing on the evidence is the photo which is
     loaded on the checklist"): the mobile checklist hand-off (Rev.156)
     only ever put the attachment links as plain text inside
     ctx.description — useful to read, but not an actual Evidence
     entry, so the Evidence field itself stayed empty until someone
     manually attached something. checklist-mobile.html/
     vehicle-preuse-mobile.html/area-inspection-mobile.html's escalate
     hand-offs now ALSO send the raw list of already-uploaded Drive
     links as ctx.attachmentLinks (the exact same links, no re-upload —
     this only ever reads them, never writes). Folding them straight
     into state.initialEvidenceUrls (BEFORE the first render(), not via
     an async fetch like openFromIncident's own incident-photo
     carry-over above) means evidenceFieldHTML() shows them, each as a
     clickable 📎 preview link, the instant the new Action form opens —
     exactly the "visible from the start of the form" behavior asked
     for, reusing the SAME Evidence field/column every other evidence
     attachment (manual or incident-carried) already goes through, so
     nothing downstream (save, CAPA completion email, etc.) needed to
     change. Called right after resetState() (which already zeroes
     initialEvidenceUrls) in every checklist-type escalate handler
     below, so it only ever appends onto a fresh array. */
  function applyForwardedEvidence_(ctx) {
    if (ctx.attachmentLinks && ctx.attachmentLinks.length) {
      state.initialEvidenceUrls = (state.initialEvidenceUrls || []).concat(ctx.attachmentLinks);
    }
  }

  /* Raised from the Incident Register's "Decide" panel — never a
     freestanding user choice. lane is 'CAPA' or 'ACT', already decided
     over there from the incident's RA Level (isCapaEligible); this
     function just opens the right form, pre-filled, with that decision
     locked in. For the CAPA lane, severity is represented by setting
     state.score to a value inside the right band (15=Major, 20=Critical)
     so the existing classify()/severity-banner/RCA-method machinery
     works unmodified — the Risk Score field itself is rendered disabled
     by state.lockedFromIncident so it still reads as "system-set", not
     user-typed. */
  function openFromIncident(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceIncidentId = ctx.incidentId || '';
    /* Point 2 (Issam, 2026-10-08) — if the incident itself came from
       an Observation, carry that case ID through too, so this
       Action/CAPA's reference can be written back onto the ORIGINAL
       observation (see notifySourceObservation below), not just the
       incident it was raised from. */
    state.sourceObservationCaseId = ctx.sourceObservationCaseId || '';
    state.lane = ctx.lane === 'ACT' ? 'ACT' : 'CAPA';
    state.description = ctx.description || '';
    state.source = 'Incident Investigation';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    /* Risk Score — carries the incident's own actual RA Score through
       unchanged, same value the Incident Register itself shows (RA
       Score column), for BOTH lanes. This replaces the old guessed
       default (15/20 by capaSeverity) for the CAPA lane, which is kept
       ONLY as a fallback for the rare case an incident row has no RA
       Score on file yet — the real number is always preferred when
       present, so the score reads identically whether you're looking
       at the Incident, the CAPA, or (via openFromObservation) the
       Observation that originated it. */
    var hasRealScore = ctx.raScore !== undefined && ctx.raScore !== null && ctx.raScore !== '';
    if (hasRealScore) {
      state.score = ctx.raScore;
    } else if (state.lane === 'CAPA') {
      state.score = ctx.capaSeverity === 'Critical' ? '20' : '15'; /* Major default for High/LTI, Critical for Critical/fatality — fallback only when no RA Score is on file */
    }
    if (state.lane === 'CAPA') {
      state.lockedFromIncident = true;
      state.severity = classify(state.score);
    }
    loadUserDirectory(render);

    /* Carry the Incident's own attached photos through onto the new
       CAPA/Action automatically (Issam, 2026-10-09) — previously an
       Incident's photos stayed visible only on the Incident Register
       itself (via its own 📷 Photos button); raising a CAPA/Action from
       it dropped them entirely, leaving the destination record with no
       evidence unless someone manually re-attached a file. Unlike the
       Observation→Incident photo hand-off (which re-uploads, because
       that source photo lives in a separate AppSheet Drive folder this
       script can't link into), the Incident's own photos already live
       in the SAME Drive space this script manages (see Incident
       Register's loadAndRenderPhotoGrid / listFiles action) — so this
       just appends their existing links to state.initialEvidenceUrls,
       no re-upload, no duplicate file. Fetched here (at wizard-open
       time, by incidentId) rather than passed through sessionStorage,
       same reasoning as the Observation hand-off: keeps the handoff
       payload small and always reflects whatever's actually attached
       to the incident right now. Fired after loadUserDirectory(render)
       so the wizard opens immediately — the evidence list fills in a
       moment later via the second render() below, same non-blocking
       pattern used elsewhere in this handoff. */
    if (ctx.incidentId && typeof fetch === 'function') {
      try {
        fetch(SHEETS_URL + '?action=listFiles&docId=' + encodeURIComponent(ctx.incidentId))
          .then(function (r) { return r.json(); })
          .then(function (res) {
            var files = (res && res.files) || [];
            if (!files.length) return;
            var links = files.map(function (f) { return f.webViewLink; }).filter(Boolean);
            if (!links.length) return;
            state.initialEvidenceUrls = state.initialEvidenceUrls.concat(links);
            if (currentStep === 1) render();
          })
          .catch(function () {
            /* Silent — a missing/unreachable incident photo list is not
               worth blocking the CAPA/Action form over; the person can
               still attach evidence manually via Add Evidence as always. */
          });
      } catch (e) {
        /* Defensive: guards both the environment check above (belt and
           braces — e.g. a test harness that stubs a throwing fetch) and
           any synchronous throw from the fetch() call itself. Never
           worth surfacing to the person opening this form. */
      }
    }
  }

  /* Point 2 — Observation Register hand-off (Raw Risk Score Medium-or-
     below forwards straight to the ACT lane, never to CAPA and never
     via an Incident). Deliberately reuses the same lightweight-Action
     shape as openFromIncident's ACT branch — no RCA/approval ceremony —
     but records provenance in sourceObservationCaseId instead of
     sourceIncidentId, and tags Source as 'Observation' rather than
     'Incident Investigation' so the distinction is visible on the
     record itself. */
  function openFromObservation(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceObservationCaseId = ctx.caseId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Observation';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    /* Carries the Observation's Raw Risk Score through to the saved
       Action row (buildActionRow()'s 'Risk Score' field below) — same
       column name the full CAPA lane already uses for this value, so
       it reads the same whether a record arrived via Incident or
       straight from an Observation. */
    state.score = (ctx.rawRiskScore !== undefined && ctx.rawRiskScore !== null) ? ctx.rawRiskScore : '';
    loadUserDirectory(render);
  }

  /* Rev.04 (Issam, 2026-10-12) — Mock Drill Register hand-off
     (mock-drill-register.html's "⚡ Escalate to Action" button). Same
     lightweight-Action shape as openFromObservation just above — no
     RCA/approval ceremony, no risk-score gating (the Mock Drill
     Register deliberately carries no risk-assessment field of its
     own — risk assessment already lives on the CAPA/Observation side,
     by Issam's earlier explicit decision) — but records provenance in
     sourceDrillId instead, and tags Source as 'Mock Drill' so the
     record's origin is visible at a glance. */
  function openFromDrill(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceDrillId = ctx.drillId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Mock Drill';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.05 (Issam, 2026-10-12) — LOTO Station Audit Log hand-off
     (loto-register.html's "⚡ Escalate to Action" button on the Station
     Audit Log). Same lightweight-Action shape as openFromDrill just
     above — no RCA/approval ceremony, no risk-score gating — but
     records provenance in sourceLotoAuditId instead, and tags Source
     as 'LOTO Station Audit' so the record's origin is visible at a
     glance. The description carries over every non-conformity point
     already bundled by loto-register.html's escalateToAction() into
     one action-plan description, matching the one-audit-one-Action
     design — not re-derived here. */
  function openFromLotoAudit(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceLotoAuditId = ctx.auditId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'LOTO Station Audit';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.06 (Issam, 2026-10-13) — Confined Space Pre-Entry / Atmospheric
     Test Record hand-off (confined-space.html's "⚡ Escalate to Action"
     button). Same lightweight-Action shape as openFromLotoAudit just
     above — no RCA/approval ceremony, no risk-score gating — but
     records provenance in sourceConfinedSpaceEntryId instead, and tags
     Source as 'Confined Space Entry' so the record's origin is visible
     at a glance. The description carries over the Comment and Proposed
     Corrective Action already bundled by confined-space.html's
     escalateToAction() into one action-plan description — not
     re-derived here. */
  function openFromConfinedSpace(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceConfinedSpaceEntryId = ctx.entryId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Confined Space Entry';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }

  /* Rev.07 — Heat Stress / WBGT Log hand-off — action-register.html
     ?fromHeatStress=HS-2026-0XX&lane=ACT, opened by heat-stress-log.html's
     "⚡ Escalate to Action" button. Same sessionStorage-plus-URL-
     verification pattern as the Incident, Observation, Mock Drill, LOTO
     Audit and Confined Space hand-offs above. */
  function openFromHeatStress(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceHeatStressLogId = ctx.logId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Heat Stress / WBGT Log';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.08 (Issam, 2026-10-14) — Scaffold Inspection Register hand-off
     — action-register.html?fromScaffold=SCI-2026-0XX&lane=ACT, opened
     by scaffold-inspection.html's "⚡ Escalate to Action" button. Same
     sessionStorage-plus-URL-verification pattern as the Incident,
     Observation, Mock Drill, LOTO Audit, Confined Space and Heat
     Stress hand-offs above. */
  function openFromScaffold(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceScaffoldInspectionId = ctx.inspectionId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Scaffold Inspection';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }

  /* Rev.110 (Issam, voice, 2026-12-01) — Fire Extinguisher ROUND
     hand-off — action-register.html?fromFireExtinguisherRound=
     FE-R-2026-0XX&lane=ACT, opened by fire-extinguisher-log.html's
     "Close Round" button once at least one unit in the round has an
     open finding (Option A: one Action for the whole round, listing
     every defective unit — not one Action per unit). Same
     sessionStorage-plus-URL-verification pattern as every hand-off
     above, context key 'incomingFireExtinguisherRoundContext'. */
  function openFromFireExtinguisherRound(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceFireExtinguisherRoundId = ctx.roundId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Fire Extinguisher Round';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.09 (Issam, 2026-10-14) — Fire Pump Test Log hand-off —
     action-register.html?fromFirePump=FPL-2026-0XX&lane=ACT, opened
     by fire-pump.html's "⚡ Escalate to Action" button. Same
     sessionStorage-plus-URL-verification pattern as the Incident,
     Observation, Mock Drill, LOTO Audit, Confined Space, Heat Stress
     and Scaffold Inspection hand-offs above. */
  function openFromFirePump(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceFirePumpLogId = ctx.logId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Fire Pump Test Log';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.131 (Issam, text chat, 2026-12-05) — Fire Protection System
     Testing hand-off — action-register.html?fromFireProtectionSystems=
     FPS-00XX&lane=ACT, opened by fire-protection-systems-log.html's own
     escalateToAction(), which stores { inspectionId, description, date }
     in sessionStorage as incomingFireProtectionSystemsContext. Mirrors
     openFromFirePump() exactly; this handler simply didn't exist before. */
  function openFromFireProtectionSystems(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceFireProtectionSystemsId = ctx.inspectionId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Fire Protection System Testing';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }

  /* Rev.132 (Issam, voice+text, 2026-12-05) — Eyewash and Shower Testing
     hand-off — action-register.html?fromEyewashShower=<id>&lane=ACT,
     opened by eyewash-shower-testing.html's own escalateToAction(),
     which stores { inspectionId, description, date } in sessionStorage
     as incomingEyewashShowerContext. Mirrors openFromFireProtectionSystems()
     exactly; this handler simply didn't exist before. */
  function openFromEyewashShower(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceEyewashShowerId = ctx.inspectionId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Eyewash and Shower Testing';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }

  /* Rev.132 — Compressed Gas Inspection hand-off —
     action-register.html?fromCompressedGas=<id>&lane=ACT, opened by
     compressed-gas-inspection.html's escalateToAction(), storing
     incomingCompressedGasContext. Same gap, same fix. */
  function openFromCompressedGas(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceCompressedGasId = ctx.inspectionId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Compressed Gas Inspection';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }

  /* Rev.132 — Machine Safeguarding Inspection hand-off —
     action-register.html?fromMachineSafeguarding=<id>&lane=ACT, opened
     by machine-safeguarding.html's escalateToAction(), storing
     incomingMachineSafeguardingContext. Same gap, same fix. */
  function openFromMachineSafeguarding(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceMachineSafeguardingId = ctx.inspectionId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Machine Safeguarding Inspection';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }

  /* Rev.132 — Vehicle Pre-Use Inspection hand-off —
     action-register.html?fromVehiclePreuse=<id>&lane=ACT, opened by
     vehicle-preuse-inspection.html's escalateToAction(), storing
     incomingVehiclePreuseContext. Same gap, same fix. */
  function openFromVehiclePreuse(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceVehiclePreuseId = ctx.inspectionId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Vehicle Pre-Use Inspection';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }

  /* Rev.132 — a SECOND, separate hand-off on fire-extinguisher-log.html
     itself: action-register.html?fromFireExtinguisher=<id>&lane=ACT,
     opened by the per-unit FE Inspection Log table's own
     escalateToAction() (distinct from the already-wired
     fromFireExtinguisherRound grouped-round hand-off), storing
     incomingFireExtinguisherContext. */
  function openFromFireExtinguisherInspection(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceFireExtinguisherInspectionId = ctx.inspectionId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Fire Extinguisher Inspection';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.132 — a bonus finding outside Group A/B/C proper: Security
     Patrol Log hand-off — action-register.html?fromSecurityPatrol=
     <id>&lane=ACT, opened by security-patrol-log.html's own
     escalateToAction(), storing incomingSecurityPatrolContext. NOT the
     same feature as openFromPatrol() above (the Security Operations
     Hub's Patrol Tour, security-hub.html) — this is this register's
     own, separate, previously-unhandled escalate button. */
  function openFromSecurityPatrol(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceSecurityPatrolId = ctx.inspectionId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Security Patrol Log';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.132 (Issam, voice+text, 2026-12-05) — PPE Issuance hand-off —
     action-register.html?fromPpeIssuance=<id>&lane=ACT, opened by
     ppe-issuance.html's new escalateIndivSelected() button, storing
     incomingPpeIssuanceContext. No capa-wizard.js handler existed for
     this before — built fresh for the first time. */
  function openFromPpeIssuance(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourcePpeIssuanceId = ctx.recordId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'PPE Issuance';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.172 (Issam, voice, 2026-12-08) — Chemical Storage Conditions
     hand-off — action-register.html?fromChemicalStorage=<id>&lane=ACT,
     opened by chemical-inventory.html's new escalateStoSelected()
     button (build item 4), storing incomingChemicalStorageContext. */
  function openFromChemicalStorage(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceChemicalStorageId = ctx.inspectionId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Chemical Storage Inspection';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.172 (Issam, voice, 2026-12-08) — Chemical Spill Records hand-off
     — action-register.html?fromChemicalSpill=<id>&lane=ACT, opened by
     chemical-inventory.html's new escalateSplToAction() button (build
     item 15), storing incomingChemicalSpillContext. */
  function openFromChemicalSpill(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceChemicalSpillId = ctx.inspectionId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Chemical Spill Record';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Water Quality Lab Register hand-off (Issam, voice, 2026-12-08) —
     action-register.html?fromWaterQuality=<id>&lane=ACT, opened by
     water-quality.html's escalateToAction(), storing
     incomingWaterQualityContext. One action per record (not per
     out-of-spec parameter), covering every parameter the record has
     out of spec together — including a stronger note when a
     microbiological detection is among them. */
  function openFromWaterQuality(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceWaterQualityId = ctx.recordId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Water Quality Lab Register';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.176 (Issam, voice, 2026-12-09) — Cooling & Process Water
     Treatment Log hand-off — action-register.html?fromCoolingProcessWater=<id>&lane=ACT,
     opened by water-quality.html's CPW.escalateToAction(), storing
     incomingCoolingProcessWaterContext. */
  function openFromCoolingProcessWater(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceCoolingProcessWaterId = ctx.recordId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Cooling & Process Water Treatment Log';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.176 (Issam, voice, 2026-12-09) — Drinking Water — REDA/ALS
     hand-off — action-register.html?fromDrinkingWaterReda=<id>&lane=ACT,
     opened by water-quality.html's DWR.escalateToAction(), storing
     incomingDrinkingWaterRedaContext. */
  function openFromDrinkingWaterReda(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceDrinkingWaterRedaId = ctx.recordId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Drinking Water — REDA/ALS';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.132 — Area Shift Inspection hand-off —
     action-register.html?fromAreaInspection=<id>&lane=ACT, opened by
     the new escalateToAction()/escalateSaved() buttons just added to
     area-inspection.html and area-inspection-mobile.html, storing
     incomingAreaInspectionContext. No capa-wizard.js handler existed
     for this before — built fresh for the first time. */
  function openFromAreaInspection(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceAreaInspectionId = ctx.recordId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Area Shift Inspection';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }

  /* Rev.133 (Issam, voice, 2026-12-05) — Emergency Preparedness Monthly
     Readiness Check hand-off —
     action-register.html?fromEmergencyReadiness=<id>&lane=ACT, opened
     by the new escalateToAction() button on emergency-readiness-check.html
     and the generalized Save & Escalate button on checklist-mobile.html's
     'emergencyreadiness' type (both via TYPE_ESCALATE_MAP_ there),
     storing incomingEmergencyReadinessContext. Brand new — built fresh. */
  function openFromEmergencyReadiness(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceEmergencyReadinessId = ctx.checkId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Emergency Preparedness Monthly Readiness Check';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }

  /* Rev.10 (Issam, 2026-10-14) — Crane & Lifting Inspection hand-off —
     action-register.html?fromCraneLifting=CRI-2026-0XX&lane=ACT, opened
     by crane-lifting.html's "⚡ Escalate to Action" button. Same
     sessionStorage-plus-URL-verification pattern as the Incident,
     Observation, Mock Drill, LOTO Audit, Confined Space, Heat Stress,
     Scaffold Inspection and Fire Pump hand-offs above. */
  function openFromCraneLifting(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceCraneLiftingId = ctx.entryId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Crane & Lifting Inspection';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.17 (Issam, 2026-11-11) — Crane Inspection hand-off (the NEW
     crane-inspection.html page, idCol 'Inspection ID' — see the Rev.17
     note at the top of this file for why this is separate from
     openFromCraneLifting above). action-register.html?fromCraneInspection=
     CRN-2026-0XX&lane=ACT, opened by crane-inspection.html's
     "⚡ Escalate to Action" button. Same sessionStorage-plus-URL-
     verification pattern as every other hand-off above. */
  function openFromCraneInspection(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceCraneInspectionId = ctx.inspectionId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Crane Inspection';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }

  /* Rev.11 (Issam, 2026-10-14) — First Aid Kit Inspection hand-off —
     action-register.html?fromFirstAidKit=FAI-2026-0XX&lane=ACT, opened
     by first-aid-kit.html's "⚡ Escalate to Action" button. Same
     sessionStorage-plus-URL-verification pattern as every other
     hand-off above. */
  function openFromFirstAidKit(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceFirstAidKitId = ctx.entryId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'First Aid Kit Inspection';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }

  /* Rev.12 (Issam, 2026-10-15) — Contractor Compliance Log hand-off —
     action-register.html?fromContractorCompliance=CTC-2026-0XX&lane=ACT,
     opened by contractor-register.html's "⚡ Escalate to Action" button.
     Same sessionStorage-plus-URL-verification pattern as every other
     hand-off above. */
  function openFromContractorCompliance(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceContractorComplianceId = ctx.entryId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Contractor Compliance Review';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.13 (Issam, 2026-10-15) — OH Surveillance Log hand-off —
     action-register.html?fromOhSurveillance=RND-2026-0X&lane=ACT,
     opened by oh-surveillance.html's "⚡ Escalate to Action" button.
     Same sessionStorage-plus-URL-verification pattern as every other
     hand-off above. ctx.description carries only the Round ID and the
     programme line's work area/surveillance type — never a worker
     name or ID, matching that register's privacy-by-design. */
  function openFromOhSurveillance(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceOhSurveillanceId = ctx.entryId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'OH Surveillance Round';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.14 (Issam, 2026-10-17) — Chemical Inventory SDS Review Log
     hand-off — action-register.html?fromChemicalSds=CHM-REV-2026-0X&lane=ACT,
     opened by chemical-inventory.html's "⚡ Escalate to Action" button.
     Same sessionStorage-plus-URL-verification pattern as every other
     hand-off above. This chases a supplier for an updated or missing
     SDS — a paperwork/compliance gap, never a physical-safety
     emergency — so it carries a Review Ref, not a worker or incident. */
  function openFromChemicalSds(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceChemicalSdsId = ctx.entryId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Chemical Inventory SDS Review';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.15 (Issam, 2026-11-01) — HSE Violation Register hand-off —
     action-register.html?fromViolation=VIO-2026-0X&lane=ACT, opened
     by violation-register.html's "⚡ Escalate to Action" button, for
     a repeat-offender or category-pattern case under Clause 10.2.
     Same sessionStorage-plus-URL-verification pattern as every other
     hand-off above. ctx.description carries only the Violation Ref,
     category and pattern reason — never the employee's name — matching
     that register's own confidentiality notice, since the Action
     Register has no department-level access gate. */
  function openFromViolation(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceViolationId = ctx.entryId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'HSE Violation Register';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.24 (Issam, voice, 2026-11-24) — Security Operations Hub Patrol
     Tour hand-off — action-register.html?fromPatrol=<ref>&lane=ACT,
     opened by security-hub.html's "📋 Action" button next to a failed
     patrol item (the hub's sibling "⚠ Violation" button, right beside
     it, goes to violation-register.html instead — the same choice
     Issam asked for on both). The patrol round itself may not be
     saved yet when this fires (items are answered before Save), so
     ctx.patrolId is the client-generated next Patrol ID, not
     necessarily an existing row yet. Same sessionStorage-plus-URL-
     verification pattern as every other hand-off above. */
  function openFromPatrol(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourcePatrolId = ctx.patrolId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Security Patrol Tour';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Rev.16 (Issam, 2026-11-02) — Forklift Inspection Register hand-off
     — action-register.html?fromForklift=FLI-2026-0XX&lane=ACT, opened
     by forklift-inspection.html's "⚡ Escalate to Action" button. Same
     sessionStorage-plus-URL-verification pattern as every other
     hand-off above. */
  function openFromForklift(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceForkliftInspectionId = ctx.inspectionId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Forklift Inspection';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }

  /* Rev.18–23 (Issam, voice, 2026-11-17) — six PTW-linked checklists
     that previously had their own Corrective Action Required /
     Proposed Corrective Action fields instead of an Escalate button:
     LOTO Job (the register's own 'register' table, not the Station
     Audit), Harness & Fall Protection, Hot Work, Painting, Civil Work
     and Pipeline. Same sessionStorage-plus-URL-verification hand-off
     as every source above — no RCA/approval ceremony, no field to
     pre-flag before escalating. */
  function openFromLotoJob(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceLotoJobId = ctx.jobId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'LOTO Job';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }
  function openFromHarness(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceHarnessId = ctx.inspectionId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Harness & Fall Protection Inspection';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }
  function openFromHotWork(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceHotWorkId = ctx.recordId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Hot Work Checklist';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }
  function openFromPainting(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourcePaintingId = ctx.checklistId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Painting Checklist';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }
  function openFromCivilWork(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceCivilWorkId = ctx.checklistId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Civil Work Checklist';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }
  function openFromPipeline(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourcePipelineId = ctx.checklistId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Pipeline (LPG / Oil) Checklist';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }
  function openFromElectrical(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceElectricalId = ctx.checklistId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Electrical Work Checklist';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    applyForwardedEvidence_(ctx);
    loadUserDirectory(render);
  }

  /* Was previously an unconditional DOMContentLoaded listener — moved to
     an explicitly-called function, because that ran independently of
     action-register.html's own login wall (IMS_AUTH.init()). A person
     opening the page cold (no prior session, e.g. clicking the email
     deep-link fresh) would have this wire up and the deep-link
     auto-open fire regardless of whether login had actually happened
     yet. Now this only runs once action-register.html's onReady callback
     calls CAPA_WIZARD.initPage() — i.e., after a real session exists. */
  function initWizardPage() {
    var btn = document.getElementById('capa-raise-btn');
    if (btn) btn.addEventListener('click', openNew);
    var contBtn = document.getElementById('capa-continue-btn');
    if (contBtn) contBtn.addEventListener('click', openPicker);
    initNotifBell();

    /* Deep link support — e.g. action-register.html?capa=CAPA-2026-004,
       used by the new-CAPA-owner email so clicking it opens straight
       to that CAPA instead of just the general register page. */
    var deepLinkId = new URLSearchParams(window.location.search).get('capa');
    if (deepLinkId) {
      showLoadingWizard();
      fetch(SHEETS_URL + '?tab=capa&action=read')
        .then(function (r) { return r.json(); })
        .then(function (data) { resumeById(deepLinkId, data); })
        .catch(function () { /* silent — worst case, the person just uses "Continue an Existing CAPA" manually */ });
      return;
    }

    /* Incident Register hand-off — action-register.html?fromIncident=INC-2026-0XX&lane=CAPA|ACT,
       opened in a new tab by the incident's "Decide" panel. The context
       (description, RA Level, etc.) travels via sessionStorage, which a
       same-origin tab opened with window.open() inherits a copy of —
       verified against the URL param's incident ID before use, so a
       stale/unrelated sessionStorage value from an earlier tab is never
       mistaken for this one's context. */
    var params = new URLSearchParams(window.location.search);
    var fromIncident = params.get('fromIncident');
    if (fromIncident) {
      showLoadingWizard();
      var lane = params.get('lane') === 'ACT' ? 'ACT' : 'CAPA';
      var ctx = null;
      try { ctx = JSON.parse(sessionStorage.getItem('incomingCapaContext') || 'null'); } catch (e) { ctx = null; }
      if (ctx && String(ctx.incidentId) === String(fromIncident)) {
        loadUserDirectory(function () { openFromIncident(ctx); });
      } else {
        /* Context missing or didn't match (e.g. tab opened independently,
           not via the Decide panel) — still open the right lane, just
           without the pre-filled description/severity. */
        loadUserDirectory(function () { openFromIncident({ incidentId: fromIncident, lane: lane }); });
      }
      return;
    }

    /* Observation Register hand-off — action-register.html?fromObservation=CASE-...&lane=ACT,
       opened by the Observation Register's Decide-equivalent once the
       linked Risk Assessment row's Raw Risk Score has been confirmed
       Medium or below. Same sessionStorage-plus-URL-verification pattern
       as the Incident hand-off above. */
    var fromObservation = params.get('fromObservation');
    if (fromObservation) {
      showLoadingWizard();
      var obsCtx = null;
      try { obsCtx = JSON.parse(sessionStorage.getItem('incomingObservationContext') || 'null'); } catch (e) { obsCtx = null; }
      if (obsCtx && String(obsCtx.caseId) === String(fromObservation)) {
        loadUserDirectory(function () { openFromObservation(obsCtx); });
      } else {
        loadUserDirectory(function () { openFromObservation({ caseId: fromObservation }); });
      }
      return;
    }

    /* Rev.04 — Mock Drill Register hand-off —
       action-register.html?fromDrill=MD-2026-0XX&lane=ACT, opened by
       mock-drill-register.html's "⚡ Escalate to Action" button. Same
       sessionStorage-plus-URL-verification pattern as the Incident and
       Observation hand-offs above. */
    var fromDrill = params.get('fromDrill');
    if (fromDrill) {
      showLoadingWizard();
      var drillCtx = null;
      try { drillCtx = JSON.parse(sessionStorage.getItem('incomingDrillContext') || 'null'); } catch (e) { drillCtx = null; }
      if (drillCtx && String(drillCtx.drillId) === String(fromDrill)) {
        loadUserDirectory(function () { openFromDrill(drillCtx); });
      } else {
        loadUserDirectory(function () { openFromDrill({ drillId: fromDrill }); });
      }
      return;
    }

    /* Rev.05 — LOTO Station Audit Log hand-off —
       action-register.html?fromLotoAudit=LSA-2026-0XX&lane=ACT, opened
       by loto-register.html's "⚡ Escalate to Action" button on the
       Station Audit Log. Same sessionStorage-plus-URL-verification
       pattern as the Incident, Observation and Mock Drill hand-offs
       above. */
    var fromLotoAudit = params.get('fromLotoAudit');
    if (fromLotoAudit) {
      showLoadingWizard();
      var lotoCtx = null;
      try { lotoCtx = JSON.parse(sessionStorage.getItem('incomingLotoAuditContext') || 'null'); } catch (e) { lotoCtx = null; }
      if (lotoCtx && String(lotoCtx.auditId) === String(fromLotoAudit)) {
        loadUserDirectory(function () { openFromLotoAudit(lotoCtx); });
      } else {
        loadUserDirectory(function () { openFromLotoAudit({ auditId: fromLotoAudit }); });
      }
      return;
    }

    /* Rev.06 — Confined Space Pre-Entry / Atmospheric Test Record
       hand-off — action-register.html?fromConfinedSpace=CSE-2026-0XX&lane=ACT,
       opened by confined-space.html's "⚡ Escalate to Action" button.
       Same sessionStorage-plus-URL-verification pattern as the Incident,
       Observation, Mock Drill and LOTO Audit hand-offs above. */
    var fromConfinedSpace = params.get('fromConfinedSpace');
    if (fromConfinedSpace) {
      showLoadingWizard();
      var csCtx = null;
      try { csCtx = JSON.parse(sessionStorage.getItem('incomingConfinedSpaceContext') || 'null'); } catch (e) { csCtx = null; }
      if (csCtx && String(csCtx.entryId) === String(fromConfinedSpace)) {
        loadUserDirectory(function () { openFromConfinedSpace(csCtx); });
      } else {
        loadUserDirectory(function () { openFromConfinedSpace({ entryId: fromConfinedSpace }); });
      }
      return;
    }

    /* Rev.07 — Heat Stress / WBGT Log hand-off —
       action-register.html?fromHeatStress=HS-2026-0XX&lane=ACT, opened
       by heat-stress-log.html's "⚡ Escalate to Action" button. Same
       sessionStorage-plus-URL-verification pattern as the Incident,
       Observation, Mock Drill, LOTO Audit and Confined Space hand-offs
       above. */
    var fromHeatStress = params.get('fromHeatStress');
    if (fromHeatStress) {
      showLoadingWizard();
      var hsCtx = null;
      try { hsCtx = JSON.parse(sessionStorage.getItem('incomingHeatStressContext') || 'null'); } catch (e) { hsCtx = null; }
      if (hsCtx && String(hsCtx.logId) === String(fromHeatStress)) {
        loadUserDirectory(function () { openFromHeatStress(hsCtx); });
      } else {
        loadUserDirectory(function () { openFromHeatStress({ logId: fromHeatStress }); });
      }
      return;
    }

    /* Rev.08 (Issam, 2026-10-14) — Scaffold Inspection Register
       hand-off — action-register.html?fromScaffold=SCI-2026-0XX&lane=ACT,
       opened by scaffold-inspection.html's "⚡ Escalate to Action"
       button. Same sessionStorage-plus-URL-verification pattern as the
       Incident, Observation, Mock Drill, LOTO Audit, Confined Space and
       Heat Stress hand-offs above. */
    var fromScaffold = params.get('fromScaffold');
    if (fromScaffold) {
      showLoadingWizard();
      var sciCtx = null;
      try { sciCtx = JSON.parse(sessionStorage.getItem('incomingScaffoldContext') || 'null'); } catch (e) { sciCtx = null; }
      if (sciCtx && String(sciCtx.inspectionId) === String(fromScaffold)) {
        loadUserDirectory(function () { openFromScaffold(sciCtx); });
      } else {
        loadUserDirectory(function () { openFromScaffold({ inspectionId: fromScaffold }); });
      }
      return;
    }

    /* Rev.110 (Issam, voice, 2026-12-01) — Fire Extinguisher ROUND
       hand-off — action-register.html?fromFireExtinguisherRound=
       FE-R-2026-0XX&lane=ACT, opened by fire-extinguisher-log.html's
       "Close Round" button. Same sessionStorage-plus-URL-verification
       pattern as every hand-off above. */
    var fromFeRound = params.get('fromFireExtinguisherRound');
    if (fromFeRound) {
      showLoadingWizard();
      var feRoundCtx = null;
      try { feRoundCtx = JSON.parse(sessionStorage.getItem('incomingFireExtinguisherRoundContext') || 'null'); } catch (e) { feRoundCtx = null; }
      if (feRoundCtx && String(feRoundCtx.roundId) === String(fromFeRound)) {
        loadUserDirectory(function () { openFromFireExtinguisherRound(feRoundCtx); });
      } else {
        loadUserDirectory(function () { openFromFireExtinguisherRound({ roundId: fromFeRound }); });
      }
      return;
    }

    /* Rev.09 (Issam, 2026-10-14) — Fire Pump Test Log hand-off —
       action-register.html?fromFirePump=FPL-2026-0XX&lane=ACT, opened
       by fire-pump.html's "⚡ Escalate to Action" button. Same
       sessionStorage-plus-URL-verification pattern as the Incident,
       Observation, Mock Drill, LOTO Audit, Confined Space, Heat
       Stress and Scaffold Inspection hand-offs above. */
    var fromFirePump = params.get('fromFirePump');
    if (fromFirePump) {
      showLoadingWizard();
      var fplCtx = null;
      try { fplCtx = JSON.parse(sessionStorage.getItem('incomingFirePumpContext') || 'null'); } catch (e) { fplCtx = null; }
      if (fplCtx && String(fplCtx.logId) === String(fromFirePump)) {
        loadUserDirectory(function () { openFromFirePump(fplCtx); });
      } else {
        loadUserDirectory(function () { openFromFirePump({ logId: fromFirePump }); });
      }
    }

    /* Rev.131 (Issam, text chat, 2026-12-05) — Fire Protection System
       Testing hand-off — action-register.html?fromFireProtectionSystems=
       FPS-00XX&lane=ACT, opened by fire-protection-systems-log.html's
       own "Escalate to Action" button. That page already called this
       URL; this wizard simply had no handler for it until now. Same
       sessionStorage-plus-URL-verification pattern as Fire Pump above. */
    var fromFireProtectionSystems = params.get('fromFireProtectionSystems');
    if (fromFireProtectionSystems) {
      showLoadingWizard();
      var fpsCtx = null;
      try { fpsCtx = JSON.parse(sessionStorage.getItem('incomingFireProtectionSystemsContext') || 'null'); } catch (e) { fpsCtx = null; }
      if (fpsCtx && String(fpsCtx.inspectionId) === String(fromFireProtectionSystems)) {
        loadUserDirectory(function () { openFromFireProtectionSystems(fpsCtx); });
      } else {
        loadUserDirectory(function () { openFromFireProtectionSystems({ inspectionId: fromFireProtectionSystems }); });
      }
    }

    /* Rev.132 (Issam, voice+text, 2026-12-05 — "apply the same
       adjustment for all webpages on group a,b and c") — Eyewash and
       Shower Testing hand-off — action-register.html?fromEyewashShower=
       <id>&lane=ACT. Same gap, same fix, same pattern. */
    var fromEyewashShower = params.get('fromEyewashShower');
    if (fromEyewashShower) {
      showLoadingWizard();
      var ewsCtx = null;
      try { ewsCtx = JSON.parse(sessionStorage.getItem('incomingEyewashShowerContext') || 'null'); } catch (e) { ewsCtx = null; }
      if (ewsCtx && String(ewsCtx.inspectionId) === String(fromEyewashShower)) {
        loadUserDirectory(function () { openFromEyewashShower(ewsCtx); });
      } else {
        loadUserDirectory(function () { openFromEyewashShower({ inspectionId: fromEyewashShower }); });
      }
    }

    /* Rev.132 — Compressed Gas Inspection hand-off —
       action-register.html?fromCompressedGas=<id>&lane=ACT. */
    var fromCompressedGas = params.get('fromCompressedGas');
    if (fromCompressedGas) {
      showLoadingWizard();
      var cgCtx = null;
      try { cgCtx = JSON.parse(sessionStorage.getItem('incomingCompressedGasContext') || 'null'); } catch (e) { cgCtx = null; }
      if (cgCtx && String(cgCtx.inspectionId) === String(fromCompressedGas)) {
        loadUserDirectory(function () { openFromCompressedGas(cgCtx); });
      } else {
        loadUserDirectory(function () { openFromCompressedGas({ inspectionId: fromCompressedGas }); });
      }
    }

    /* Rev.132 — Machine Safeguarding Inspection hand-off —
       action-register.html?fromMachineSafeguarding=<id>&lane=ACT. */
    var fromMachineSafeguarding = params.get('fromMachineSafeguarding');
    if (fromMachineSafeguarding) {
      showLoadingWizard();
      var msCtx = null;
      try { msCtx = JSON.parse(sessionStorage.getItem('incomingMachineSafeguardingContext') || 'null'); } catch (e) { msCtx = null; }
      if (msCtx && String(msCtx.inspectionId) === String(fromMachineSafeguarding)) {
        loadUserDirectory(function () { openFromMachineSafeguarding(msCtx); });
      } else {
        loadUserDirectory(function () { openFromMachineSafeguarding({ inspectionId: fromMachineSafeguarding }); });
      }
    }

    /* Rev.132 — Vehicle Pre-Use Inspection hand-off —
       action-register.html?fromVehiclePreuse=<id>&lane=ACT. */
    var fromVehiclePreuse = params.get('fromVehiclePreuse');
    if (fromVehiclePreuse) {
      showLoadingWizard();
      var vpCtx = null;
      try { vpCtx = JSON.parse(sessionStorage.getItem('incomingVehiclePreuseContext') || 'null'); } catch (e) { vpCtx = null; }
      if (vpCtx && String(vpCtx.inspectionId) === String(fromVehiclePreuse)) {
        loadUserDirectory(function () { openFromVehiclePreuse(vpCtx); });
      } else {
        loadUserDirectory(function () { openFromVehiclePreuse({ inspectionId: fromVehiclePreuse }); });
      }
    }

    /* Rev.132 — a SECOND, separate hand-off on fire-extinguisher-log.html
       itself — action-register.html?fromFireExtinguisher=<id>&lane=ACT,
       the per-unit FE Inspection Log table's own escalate button
       (distinct from the already-wired fromFireExtinguisherRound). */
    var fromFireExtinguisher = params.get('fromFireExtinguisher');
    if (fromFireExtinguisher) {
      showLoadingWizard();
      var feiCtx = null;
      try { feiCtx = JSON.parse(sessionStorage.getItem('incomingFireExtinguisherContext') || 'null'); } catch (e) { feiCtx = null; }
      if (feiCtx && String(feiCtx.inspectionId) === String(fromFireExtinguisher)) {
        loadUserDirectory(function () { openFromFireExtinguisherInspection(feiCtx); });
      } else {
        loadUserDirectory(function () { openFromFireExtinguisherInspection({ inspectionId: fromFireExtinguisher }); });
      }
    }

    /* Rev.132 — Security Patrol Log hand-off —
       action-register.html?fromSecurityPatrol=<id>&lane=ACT. */
    var fromSecurityPatrol = params.get('fromSecurityPatrol');
    if (fromSecurityPatrol) {
      showLoadingWizard();
      var spCtx = null;
      try { spCtx = JSON.parse(sessionStorage.getItem('incomingSecurityPatrolContext') || 'null'); } catch (e) { spCtx = null; }
      if (spCtx && String(spCtx.inspectionId) === String(fromSecurityPatrol)) {
        loadUserDirectory(function () { openFromSecurityPatrol(spCtx); });
      } else {
        loadUserDirectory(function () { openFromSecurityPatrol({ inspectionId: fromSecurityPatrol }); });
      }
    }

    /* Rev.132 (Issam, voice+text, 2026-12-05) — PPE Issuance hand-off —
       action-register.html?fromPpeIssuance=<id>&lane=ACT. */
    var fromPpeIssuance = params.get('fromPpeIssuance');
    if (fromPpeIssuance) {
      showLoadingWizard();
      var ppeCtx = null;
      try { ppeCtx = JSON.parse(sessionStorage.getItem('incomingPpeIssuanceContext') || 'null'); } catch (e) { ppeCtx = null; }
      if (ppeCtx && String(ppeCtx.recordId) === String(fromPpeIssuance)) {
        loadUserDirectory(function () { openFromPpeIssuance(ppeCtx); });
      } else {
        loadUserDirectory(function () { openFromPpeIssuance({ recordId: fromPpeIssuance }); });
      }
    }

    /* Rev.172 (Issam, voice, 2026-12-08) — Chemical Storage Conditions
       hand-off — action-register.html?fromChemicalStorage=<id>&lane=ACT. */
    var fromChemicalStorage = params.get('fromChemicalStorage');
    if (fromChemicalStorage) {
      showLoadingWizard();
      var chmStoCtx = null;
      try { chmStoCtx = JSON.parse(sessionStorage.getItem('incomingChemicalStorageContext') || 'null'); } catch (e) { chmStoCtx = null; }
      if (chmStoCtx && String(chmStoCtx.inspectionId) === String(fromChemicalStorage)) {
        loadUserDirectory(function () { openFromChemicalStorage(chmStoCtx); });
      } else {
        loadUserDirectory(function () { openFromChemicalStorage({ inspectionId: fromChemicalStorage }); });
      }
    }

    /* Rev.172 (Issam, voice, 2026-12-08) — Chemical Spill Records
       hand-off — action-register.html?fromChemicalSpill=<id>&lane=ACT. */
    var fromChemicalSpill = params.get('fromChemicalSpill');
    if (fromChemicalSpill) {
      showLoadingWizard();
      var chmSplCtx = null;
      try { chmSplCtx = JSON.parse(sessionStorage.getItem('incomingChemicalSpillContext') || 'null'); } catch (e) { chmSplCtx = null; }
      if (chmSplCtx && String(chmSplCtx.inspectionId) === String(fromChemicalSpill)) {
        loadUserDirectory(function () { openFromChemicalSpill(chmSplCtx); });
      } else {
        loadUserDirectory(function () { openFromChemicalSpill({ inspectionId: fromChemicalSpill }); });
      }
    }

    /* Water Quality Lab Register hand-off —
       action-register.html?fromWaterQuality=<id>&lane=ACT. */
    var fromWaterQuality = params.get('fromWaterQuality');
    if (fromWaterQuality) {
      showLoadingWizard();
      var wqCtx = null;
      try { wqCtx = JSON.parse(sessionStorage.getItem('incomingWaterQualityContext') || 'null'); } catch (e) { wqCtx = null; }
      if (wqCtx && String(wqCtx.recordId) === String(fromWaterQuality)) {
        loadUserDirectory(function () { openFromWaterQuality(wqCtx); });
      } else {
        loadUserDirectory(function () { openFromWaterQuality({ recordId: fromWaterQuality }); });
      }
    }

    /* Rev.176 (Issam, voice, 2026-12-09) — Cooling & Process Water hand-off —
       action-register.html?fromCoolingProcessWater=<id>&lane=ACT. */
    var fromCoolingProcessWater = params.get('fromCoolingProcessWater');
    if (fromCoolingProcessWater) {
      showLoadingWizard();
      var cpwCtx = null;
      try { cpwCtx = JSON.parse(sessionStorage.getItem('incomingCoolingProcessWaterContext') || 'null'); } catch (e) { cpwCtx = null; }
      if (cpwCtx && String(cpwCtx.recordId) === String(fromCoolingProcessWater)) {
        loadUserDirectory(function () { openFromCoolingProcessWater(cpwCtx); });
      } else {
        loadUserDirectory(function () { openFromCoolingProcessWater({ recordId: fromCoolingProcessWater }); });
      }
    }

    /* Rev.176 (Issam, voice, 2026-12-09) — Drinking Water — REDA/ALS hand-off —
       action-register.html?fromDrinkingWaterReda=<id>&lane=ACT. */
    var fromDrinkingWaterReda = params.get('fromDrinkingWaterReda');
    if (fromDrinkingWaterReda) {
      showLoadingWizard();
      var dwrCtx = null;
      try { dwrCtx = JSON.parse(sessionStorage.getItem('incomingDrinkingWaterRedaContext') || 'null'); } catch (e) { dwrCtx = null; }
      if (dwrCtx && String(dwrCtx.recordId) === String(fromDrinkingWaterReda)) {
        loadUserDirectory(function () { openFromDrinkingWaterReda(dwrCtx); });
      } else {
        loadUserDirectory(function () { openFromDrinkingWaterReda({ recordId: fromDrinkingWaterReda }); });
      }
    }

    /* Rev.132 — Area Shift Inspection hand-off —
       action-register.html?fromAreaInspection=<id>&lane=ACT. */
    var fromAreaInspection = params.get('fromAreaInspection');
    if (fromAreaInspection) {
      showLoadingWizard();
      var aiCtx = null;
      try { aiCtx = JSON.parse(sessionStorage.getItem('incomingAreaInspectionContext') || 'null'); } catch (e) { aiCtx = null; }
      if (aiCtx && String(aiCtx.recordId) === String(fromAreaInspection)) {
        loadUserDirectory(function () { openFromAreaInspection(aiCtx); });
      } else {
        loadUserDirectory(function () { openFromAreaInspection({ recordId: fromAreaInspection }); });
      }
    }

    /* Rev.133 — Emergency Preparedness Monthly Readiness Check hand-off —
       action-register.html?fromEmergencyReadiness=<id>&lane=ACT. */
    var fromEmergencyReadiness = params.get('fromEmergencyReadiness');
    if (fromEmergencyReadiness) {
      showLoadingWizard();
      var ercCtx = null;
      try { ercCtx = JSON.parse(sessionStorage.getItem('incomingEmergencyReadinessContext') || 'null'); } catch (e) { ercCtx = null; }
      if (ercCtx && String(ercCtx.checkId) === String(fromEmergencyReadiness)) {
        loadUserDirectory(function () { openFromEmergencyReadiness(ercCtx); });
      } else {
        loadUserDirectory(function () { openFromEmergencyReadiness({ checkId: fromEmergencyReadiness }); });
      }
    }

    /* Rev.10 (Issam, 2026-10-14) — Crane & Lifting Inspection hand-off —
       action-register.html?fromCraneLifting=CRI-2026-0XX&lane=ACT, opened
       by crane-lifting.html's "⚡ Escalate to Action" button. Same
       sessionStorage-plus-URL-verification pattern as the Incident,
       Observation, Mock Drill, LOTO Audit, Confined Space, Heat Stress,
       Scaffold Inspection and Fire Pump hand-offs above. */
    var fromCraneLifting = params.get('fromCraneLifting');
    if (fromCraneLifting) {
      showLoadingWizard();
      var clCtx = null;
      try { clCtx = JSON.parse(sessionStorage.getItem('incomingCraneLiftingContext') || 'null'); } catch (e) { clCtx = null; }
      if (clCtx && String(clCtx.entryId) === String(fromCraneLifting)) {
        loadUserDirectory(function () { openFromCraneLifting(clCtx); });
      } else {
        loadUserDirectory(function () { openFromCraneLifting({ entryId: fromCraneLifting }); });
      }
    }

    /* Rev.17 (Issam, 2026-11-11) — Crane Inspection hand-off (the NEW
       crane-inspection.html page) — action-register.html?
       fromCraneInspection=CRN-2026-0XX&lane=ACT, opened by
       crane-inspection.html's "⚡ Escalate to Action" button. Same
       sessionStorage-plus-URL-verification pattern as every other
       hand-off above — matches crane-inspection.html's own
       sessionStorage key 'incomingCraneInspectionContext' and ctx
       shape {inspectionId, description, date} set by its
       escalateSelected() function. */
    var fromCraneInspection = params.get('fromCraneInspection');
    if (fromCraneInspection) {
      showLoadingWizard();
      var criCtx = null;
      try { criCtx = JSON.parse(sessionStorage.getItem('incomingCraneInspectionContext') || 'null'); } catch (e) { criCtx = null; }
      if (criCtx && String(criCtx.inspectionId) === String(fromCraneInspection)) {
        loadUserDirectory(function () { openFromCraneInspection(criCtx); });
      } else {
        loadUserDirectory(function () { openFromCraneInspection({ inspectionId: fromCraneInspection }); });
      }
    }

    /* Rev.11 (Issam, 2026-10-14) — First Aid Kit Inspection hand-off —
       action-register.html?fromFirstAidKit=FAI-2026-0XX&lane=ACT, opened
       by first-aid-kit.html's "⚡ Escalate to Action" button. Same
       sessionStorage-plus-URL-verification pattern as every other
       hand-off above. */
    var fromFirstAidKit = params.get('fromFirstAidKit');
    if (fromFirstAidKit) {
      showLoadingWizard();
      var fakCtx = null;
      try { fakCtx = JSON.parse(sessionStorage.getItem('incomingFirstAidKitContext') || 'null'); } catch (e) { fakCtx = null; }
      if (fakCtx && String(fakCtx.entryId) === String(fromFirstAidKit)) {
        loadUserDirectory(function () { openFromFirstAidKit(fakCtx); });
      } else {
        loadUserDirectory(function () { openFromFirstAidKit({ entryId: fromFirstAidKit }); });
      }
    }

    /* Rev.12 (Issam, 2026-10-15) — Contractor Compliance Log hand-off —
       action-register.html?fromContractorCompliance=CTC-2026-0XX&lane=ACT,
       opened by contractor-register.html's "⚡ Escalate to Action"
       button. Same sessionStorage-plus-URL-verification pattern as
       every other hand-off above. */
    var fromContractorCompliance = params.get('fromContractorCompliance');
    if (fromContractorCompliance) {
      showLoadingWizard();
      var ccCtx = null;
      try { ccCtx = JSON.parse(sessionStorage.getItem('incomingContractorComplianceContext') || 'null'); } catch (e) { ccCtx = null; }
      if (ccCtx && String(ccCtx.entryId) === String(fromContractorCompliance)) {
        loadUserDirectory(function () { openFromContractorCompliance(ccCtx); });
      } else {
        loadUserDirectory(function () { openFromContractorCompliance({ entryId: fromContractorCompliance }); });
      }
    }

    /* Rev.13 (Issam, 2026-10-15) — OH Surveillance Log hand-off —
       action-register.html?fromOhSurveillance=RND-2026-0X&lane=ACT,
       opened by oh-surveillance.html's "⚡ Escalate to Action" button.
       Same sessionStorage-plus-URL-verification pattern as every
       other hand-off above. */
    var fromOhSurveillance = params.get('fromOhSurveillance');
    if (fromOhSurveillance) {
      showLoadingWizard();
      var ohsCtx = null;
      try { ohsCtx = JSON.parse(sessionStorage.getItem('incomingOhSurveillanceContext') || 'null'); } catch (e) { ohsCtx = null; }
      if (ohsCtx && String(ohsCtx.entryId) === String(fromOhSurveillance)) {
        loadUserDirectory(function () { openFromOhSurveillance(ohsCtx); });
      } else {
        loadUserDirectory(function () { openFromOhSurveillance({ entryId: fromOhSurveillance }); });
      }
    }

    /* Rev.14 (Issam, 2026-10-17) — Chemical Inventory SDS Review Log
       hand-off — action-register.html?fromChemicalSds=CHM-REV-2026-0X&lane=ACT,
       opened by chemical-inventory.html's "⚡ Escalate to Action"
       button. Same sessionStorage-plus-URL-verification pattern as
       every other hand-off above. */
    var fromChemicalSds = params.get('fromChemicalSds');
    if (fromChemicalSds) {
      showLoadingWizard();
      var chmCtx = null;
      try { chmCtx = JSON.parse(sessionStorage.getItem('incomingChemicalSdsContext') || 'null'); } catch (e) { chmCtx = null; }
      if (chmCtx && String(chmCtx.entryId) === String(fromChemicalSds)) {
        loadUserDirectory(function () { openFromChemicalSds(chmCtx); });
      } else {
        loadUserDirectory(function () { openFromChemicalSds({ entryId: fromChemicalSds }); });
      }
    }

    /* Rev.15 (Issam, 2026-11-01) — HSE Violation Register hand-off —
       action-register.html?fromViolation=VIO-2026-0X&lane=ACT, opened
       by violation-register.html's "⚡ Escalate to Action" button.
       Same sessionStorage-plus-URL-verification pattern as every
       other hand-off above. */
    var fromViolation = params.get('fromViolation');
    if (fromViolation) {
      showLoadingWizard();
      var vioCtx = null;
      try { vioCtx = JSON.parse(sessionStorage.getItem('incomingViolationContext') || 'null'); } catch (e) { vioCtx = null; }
      if (vioCtx && String(vioCtx.entryId) === String(fromViolation)) {
        loadUserDirectory(function () { openFromViolation(vioCtx); });
      } else {
        loadUserDirectory(function () { openFromViolation({ entryId: fromViolation }); });
      }
    }

    /* Rev.16 (Issam, 2026-11-02) — Forklift Inspection Register
       hand-off — action-register.html?fromForklift=FLI-2026-0XX&lane=ACT,
       opened by forklift-inspection.html's "⚡ Escalate to Action"
       button. Same sessionStorage-plus-URL-verification pattern as
       every other hand-off above. */
    var fromForklift = params.get('fromForklift');
    if (fromForklift) {
      showLoadingWizard();
      var fliCtx = null;
      try { fliCtx = JSON.parse(sessionStorage.getItem('incomingForkliftContext') || 'null'); } catch (e) { fliCtx = null; }
      if (fliCtx && String(fliCtx.inspectionId) === String(fromForklift)) {
        loadUserDirectory(function () { openFromForklift(fliCtx); });
      } else {
        loadUserDirectory(function () { openFromForklift({ inspectionId: fromForklift }); });
      }
    }

    // Rev.18–23 (Issam, voice, 2026-11-17) — the six new PTW-linked
    // hand-offs, same sessionStorage-plus-URL-verification pattern.
    var fromLotoJob = params.get('fromLotoJob');
    if (fromLotoJob) {
      showLoadingWizard();
      var ljCtx = null;
      try { ljCtx = JSON.parse(sessionStorage.getItem('incomingLotoJobContext') || 'null'); } catch (e) { ljCtx = null; }
      if (ljCtx && String(ljCtx.jobId) === String(fromLotoJob)) {
        loadUserDirectory(function () { openFromLotoJob(ljCtx); });
      } else {
        loadUserDirectory(function () { openFromLotoJob({ jobId: fromLotoJob }); });
      }
    }
    var fromHarness = params.get('fromHarness');
    if (fromHarness) {
      showLoadingWizard();
      var harCtx = null;
      try { harCtx = JSON.parse(sessionStorage.getItem('incomingHarnessContext') || 'null'); } catch (e) { harCtx = null; }
      if (harCtx && String(harCtx.inspectionId) === String(fromHarness)) {
        loadUserDirectory(function () { openFromHarness(harCtx); });
      } else {
        loadUserDirectory(function () { openFromHarness({ inspectionId: fromHarness }); });
      }
    }
    var fromHotWork = params.get('fromHotWork');
    if (fromHotWork) {
      showLoadingWizard();
      var hwCtx = null;
      try { hwCtx = JSON.parse(sessionStorage.getItem('incomingHotWorkContext') || 'null'); } catch (e) { hwCtx = null; }
      if (hwCtx && String(hwCtx.recordId) === String(fromHotWork)) {
        loadUserDirectory(function () { openFromHotWork(hwCtx); });
      } else {
        loadUserDirectory(function () { openFromHotWork({ recordId: fromHotWork }); });
      }
    }
    var fromPainting = params.get('fromPainting');
    if (fromPainting) {
      showLoadingWizard();
      var pntCtx = null;
      try { pntCtx = JSON.parse(sessionStorage.getItem('incomingPaintingContext') || 'null'); } catch (e) { pntCtx = null; }
      if (pntCtx && String(pntCtx.checklistId) === String(fromPainting)) {
        loadUserDirectory(function () { openFromPainting(pntCtx); });
      } else {
        loadUserDirectory(function () { openFromPainting({ checklistId: fromPainting }); });
      }
    }
    var fromCivilWork = params.get('fromCivilWork');
    if (fromCivilWork) {
      showLoadingWizard();
      var cwCtx = null;
      try { cwCtx = JSON.parse(sessionStorage.getItem('incomingCivilWorkContext') || 'null'); } catch (e) { cwCtx = null; }
      if (cwCtx && String(cwCtx.checklistId) === String(fromCivilWork)) {
        loadUserDirectory(function () { openFromCivilWork(cwCtx); });
      } else {
        loadUserDirectory(function () { openFromCivilWork({ checklistId: fromCivilWork }); });
      }
    }
    var fromPipeline = params.get('fromPipeline');
    if (fromPipeline) {
      showLoadingWizard();
      var plCtx = null;
      try { plCtx = JSON.parse(sessionStorage.getItem('incomingPipelineContext') || 'null'); } catch (e) { plCtx = null; }
      if (plCtx && String(plCtx.checklistId) === String(fromPipeline)) {
        loadUserDirectory(function () { openFromPipeline(plCtx); });
      } else {
        loadUserDirectory(function () { openFromPipeline({ checklistId: fromPipeline }); });
      }
    }
    // Rev.130 (Issam, text chat, 2026-12-05) — Electrical Work
    // Checklist's "⚡ Save & Escalate to Action" hand-off, same
    // sessionStorage-plus-URL-verification pattern as Painting/Civil
    // Work/Pipeline above.
    var fromElectrical = params.get('fromElectrical');
    if (fromElectrical) {
      showLoadingWizard();
      var elCtx = null;
      try { elCtx = JSON.parse(sessionStorage.getItem('incomingElectricalContext') || 'null'); } catch (e) { elCtx = null; }
      if (elCtx && String(elCtx.checklistId) === String(fromElectrical)) {
        loadUserDirectory(function () { openFromElectrical(elCtx); });
      } else {
        loadUserDirectory(function () { openFromElectrical({ checklistId: fromElectrical }); });
      }
    }

    /* Rev.24 (Issam, voice, 2026-11-24) — Security Operations Hub
       Patrol Tour hand-off — action-register.html?fromPatrol=<ref>&lane=ACT,
       opened by security-hub.html's "📋 Action" button. Same
       sessionStorage-plus-URL-verification pattern as every other
       hand-off above. */
    var fromPatrol = params.get('fromPatrol');
    if (fromPatrol) {
      showLoadingWizard();
      var ptCtx = null;
      try { ptCtx = JSON.parse(sessionStorage.getItem('incomingPatrolContext') || 'null'); } catch (e) { ptCtx = null; }
      if (ptCtx && String(ptCtx.patrolId) === String(fromPatrol)) {
        loadUserDirectory(function () { openFromPatrol(ptCtx); });
      } else {
        loadUserDirectory(function () { openFromPatrol({ patrolId: fromPatrol }); });
      }
    }
  }

  /* resumeById exposed directly (Action Module page, 2026-10-08) — the
     Action Module's own table has its own row-select UI (click a row,
     then Continue), so it calls straight into the same resume logic
     openPicker()'s modal rows already use, rather than going through
     that modal at all. Signature unchanged: resumeById(id, data) where
     data is the already-fetched {headers, rows} for the 'capa' tab. */
  global.CAPA_WIZARD = { open: openNew, openPicker: openPicker, initPage: initWizardPage, resume: resumeById };

})(window);
