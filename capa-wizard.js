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

   Rev.122 (Issam, voice, 2026-12-17) — "the score decides, not the
   officer": an Action whose Rev.121 Risk Rating classifies as Major or
   Critical can no longer be saved as a plain Action — see
   autoCapaSeverity_()/persistAction()/overlayAutoCapaFields_() above.
   It's saved as a full CAPA instead (CAPA-2026-0XX, not ACT-2026-0XX),
   with no extra approval needed to raise it — the existing CA-Plan-
   Approval gate (Step 4) is the only check, same as any other CAPA.
   Three more pieces, all in this file: (1) a new "Auto-Escalated From
   Action" marker column so the register can find these; (2) a
   Downgrade-to-Action control (downgradeBlockHTML()/submitDowngrade())
   shown only to the Safety Manager/Super Admin, only before CA Plan
   Approved, requiring a written reason; (3) an owner-assigned email
   for a genuine (non-switched) Action too — see notifyNewActionOwner_()
   — which never existed before this change.
   REQUIRES these columns added to the live CAPA Register sheet tab:
   'Auto-Escalated From Action', 'Downgraded From CAPA', 'Downgrade
   Reason', 'Downgraded By', 'Downgrade Date' (writeRows/updateRowById
   map strictly by header name — silently dropped until added). ALSO
   REQUIRES a new doPost route + function, notifyNewAction, added to
   SAGCO_IMS_AppsScript_UPDATED.gs and (re-)deployed — see that file's
   own Rev.122 entry. Until redeployed, Actions still save fine; that
   one notification call just gets back "Unknown POST action".
   ALSO REQUIRES auth.js's session object to actually carry `title`/
   `department` (canDowngrade()'s isSafetyManager_() check, and the
   PRE-EXISTING canReopen() check just above it, both read
   session.title — neither field was ever actually being set on the
   session object until this same change; see auth.js's own note).

   ALSO this same revision (Issam, voice, 2026-12-17, added later in
   the same conversation): a plain Action overdue past its own Due
   Date now gets a daily reminder email to its owner — same rule as
   the long-standing CAPA one (scanAndNotifyOwners/
   getOverdueCapaRows_), counted from Due Date, stopping only at
   Closed — plus a ONE-TIME CC to the Safety Manager once an Action
   hits exactly 14 days overdue. This is entirely server-side
   (scanAndNotifyOverdueActionOwners(), new daily trigger in
   installTriggers()) — nothing in this file changed for it. See that
   function's own header comment in SAGCO_IMS_AppsScript_UPDATED.gs.
   ═══════════════════════════════════════════════════════════════ */

(function (global) {
  'use strict';
  // Diagnostic marker (2026-12-24) — bumped every time this file
  // changes, so a stale copy on GitHub Pages or a cached browser
  // fetch can be told apart from the real thing in seconds: open
  // DevTools Console on the live Action wizard page and look for this
  // line. If it's missing or shows an older date, the browser/GitHub
  // Pages is still serving an old capa-wizard.js — that alone explains
  // a feature added in a newer file (like the Mock Drill photo
  // carry-over) silently not happening.
  console.log('capa-wizard.js build: 2026-12-24-drill-photo-carryover');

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

  /* Rev.122 (Issam, voice, 2026-12-17) — "the score decides, not the
     officer": a plain Action whose mandatory Risk Rating (Rev.121)
     classifies as Major or Critical can't stay a plain Action — it
     needs root cause analysis and an approved corrective action plan,
     same as any other serious nonconformity. Minor (or no formal tier)
     stays a lightweight Action exactly as before. Used by onSaveAction/
     persistAction at the moment of FIRST save only — an already-saved
     ACT-/CAPA- record's ID and lane are never changed later just
     because its score is edited; see persistAction()'s own comment. */
  function autoCapaSeverity_() {
    var sev = classify(state.score);
    return (sev && (sev.key === 'Major' || sev.key === 'Critical')) ? sev : null;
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
  /* Point (Issam, voice, 2026-12-22) — "Major shows as High, Minor
     shows as Medium" on the Action/CAPA side, so the same risk doesn't
     read two different names depending which page it's viewed on
     (proc-c10.html §5's real tier names — Critical/Major/Minor — and
     everything SAVED under them, stay exactly as they are; option 1,
     confirmed: display-only). This is the one place to do it: every
     riskScoreLabel_() caller is a label the user reads (the live
     Risk Rating badge in ratingFieldHTML_()/wireActionRating_() below,
     and the Action owner-email's severity text) — never a value that
     gets saved. classify()/SEVERITY_RULES' own .key, sev.key
     comparisons (riskScoreColor_(), autoCapaSeverity_(), the RCA-method
     lock, the CAPA-approval gate) and the stored 'Severity' column are
     all untouched on purpose. */
  function displaySeverityLabel_(key) {
    if (key === 'Major') return 'High';
    if (key === 'Minor') return 'Medium';
    return key;
  }
  function riskScoreLabel_(score) {
    var n = Number(score) || 0;
    if (!n) return '';
    var sev = classify(n);
    return displaySeverityLabel_(sev ? sev.key : 'Low');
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
  /* Point (Issam, voice, 2026-12-20) — residual risk used to be a free
     Low/Medium/High/Critical pick with no definition, and it was only
     ever asked on an Action/CAPA linked to an incident — nothing
     raised from a checklist or an Observation asked for it at all.
     Rebuilt to mirror the SAME Likelihood x Consequence pick used at
     intake (ratingFieldHTML()/classify() above): pick both again at
     closure, the residual score/level are DERIVED through the same
     classify() (never typed in), shown side by side with the starting
     score, and a written reason is required whenever the residual
     score has not actually gone down. Every closure path below now
     calls this — not only ones with a sourceIncidentId.
     REQUIRES two new columns on the live CAPA Register sheet tab: 'RA
     Residual Likelihood', 'RA Residual Consequence' (the existing 'RA
     Residual Level' / 'RA Residual Comment' columns are reused — Level
     now always holds the DERIVED classify() key, never a free pick). */
  function residualFieldHTML_(prefix, savedLikelihood, savedConsequence, savedComment) {
    return '<div class="cw-field" style="margin-top:6px"><label style="font-weight:700">Residual Risk Rating <span style="font-weight:400;opacity:.7">(required to close — assess the risk again, after the fix)</span></label></div>'
      + '<div class="cw-field"><label>Residual Likelihood</label><select id="' + prefix + '-residual-likelihood">' + selectOptionsHTML_(savedLikelihood || '', LIKELIHOOD_LABELS) + '</select></div>'
      + '<div class="cw-field"><label>Residual Consequence</label><select id="' + prefix + '-residual-consequence">' + selectOptionsHTML_(savedConsequence || '', CONSEQUENCE_LABELS) + '</select></div>'
      + '<div id="' + prefix + '-residual-compare" class="cw-hint"></div>'
      + '<div class="cw-field"><label>Residual assessment comment <span style="font-weight:400;opacity:.7">(required if the residual score has not gone down)</span></label>'
      + '<textarea id="' + prefix + '-residual-comment" placeholder="What changed since the raw assessment">' + esc(savedComment || '') + '</textarea></div>';
  }
  /* Live-recomputes the comparison line as either select changes — call
     once right after render() inserts residualFieldHTML_()'s markup.
     startScore is the record's OWN initial Likelihood x Consequence
     score (state.score for the ACT lane; the row's 'Score' column for
     a full CAPA), so "no reduction" is judged against the right
     starting point even when editing an older record. */
  function wireResidualCompare_(prefix, startScore) {
    var lEl = document.getElementById(prefix + '-residual-likelihood');
    var cEl = document.getElementById(prefix + '-residual-consequence');
    var box = document.getElementById(prefix + '-residual-compare');
    if (!lEl || !cEl || !box) return;
    var sScore = Number(startScore) || 0;
    var sLabelFixed = sScore ? (riskScoreLabel_(sScore) || 'Low') : '—';
    function recompute() {
      var l = Number(lEl.value), c = Number(cEl.value);
      /* Rev.272 (Issam, voice, 2026-12-31) — "could you show on the form
         what is the raw risk score, to compare" — the starting (raw)
         score used to be hidden until BOTH residual fields were picked,
         so there was nothing to compare against while still deciding.
         Now shown immediately, before either select has a value. */
      if (!l || !c) { box.innerHTML = 'Starting score ' + (sScore || '—') + ' (' + esc(sLabelFixed) + ') — pick both residual fields to compare.'; return; }
      var rScore = l * c;
      var rLabel = riskScoreLabel_(rScore) || 'Low';
      var sLabel = sScore ? (riskScoreLabel_(sScore) || 'Low') : '—';
      var improved = sScore ? rScore < sScore : true;
      box.innerHTML = 'Starting score ' + (sScore || '—') + ' (' + esc(sLabel) + ') &rarr; Residual score ' + rScore + ' (' + esc(rLabel) + ')'
        + (improved ? '' : ' — <strong style="color:#B71C1C">no reduction — a written reason is required below</strong>');
    }
    lEl.addEventListener('change', recompute);
    cEl.addEventListener('change', recompute);
    recompute();
  }
  /* Reads + validates the residual fields rendered by residualFieldHTML_
     for the given prefix. Returns false (and alerts) when invalid,
     null when the fields aren't present in this render at all (caller
     should treat that as "nothing to validate here"), or the parsed
     result otherwise. startScore is the initial Likelihood x
     Consequence score to compare against. */
  function readResidual_(prefix, startScore) {
    var lEl = document.getElementById(prefix + '-residual-likelihood');
    if (!lEl) return null;
    var l = val(prefix + '-residual-likelihood');
    var c = val(prefix + '-residual-consequence');
    var comment = val(prefix + '-residual-comment');
    if (!l || !c) {
      alert('Residual Likelihood and Consequence are required before this can be closed — assess the risk again, as it stands after the corrective action.');
      return false;
    }
    var score = Number(l) * Number(c);
    var sScore = Number(startScore) || 0;
    var improved = sScore ? score < sScore : true;
    if (!improved && !comment.trim()) {
      alert('The residual score has not gone down from the starting score (' + (sScore || '—') + ') — a written reason is required in the comment field before this can be closed.');
      return false;
    }
    return { likelihood: l, consequence: c, score: score, level: riskScoreLabel_(score) || 'Low', comment: comment };
  }
  /* Rev.122 — the live "this will become a CAPA" banner shown under
     the rating block once the picked Likelihood/Consequence classify
     as Major or Critical. Only shown before the record has ever been
     saved (state.capaId not yet assigned) — the switch is a first-
     save-only decision (see autoCapaSeverity_()'s own comment), so
     showing this on an EXISTING ACT-xxx record being edited later
     would promise something that won't actually happen. */
  function switchBannerHTML_(score) {
    if (state.capaId) return '';
    var sev = classify(score);
    if (!sev || (sev.key !== 'Major' && sev.key !== 'Critical')) return '';
    var cls = sev.key === 'Critical' ? 'crit' : 'major';
    return '<div class="cw-sev-banner ' + cls + '" id="cw-act-switch-banner">'
      + 'This is <strong>' + displaySeverityLabel_(sev.key) + '</strong> (score ' + score + ') — it can\'t be saved as a plain Action. '
      + 'Saving will raise it as a full CAPA instead, with root cause analysis and an approved corrective action plan required. '
      + 'No extra approval is needed right now to raise it.</div>';
  }
  /* The rating block itself — inserted into actionFormHtml() below.
     Mirrors hot-work.html's wireClosureResultCompute_ pattern: a
     readonly computed display, recomputed live via wireActionRating_()
     below as each select changes, and recomputed/defended again in
     onSaveAction() before it can gate the save. */
  /* Point (Issam, voice, 2026-12-22) — locked once this Action's
     starting rating came from a safety-side assessment (Observation
     Accept or Incident RA Level), same reasoning as the full-CAPA
     lane's lockedFromIncident fields above; see canEditActionRating_(). */
  function actionRatingLocked_() {
    return !!(state.sourceObservationCaseId || state.sourceIncidentId) && !canEditActionRating_();
  }
  function ratingFieldHTML() {
    var l = state.likelihood || '';
    var c = state.consequence || '';
    var score = (l && c) ? (Number(l) * Number(c)) : '';
    var label = riskScoreLabel_(score);
    var color = riskScoreColor_(score);
    var locked = actionRatingLocked_();
    var dis = locked ? ' disabled' : '';
    var lockHint = locked
      ? '<div class="cw-hint">Set by the safety department when this case was accepted — not editable here. Only the Safety Manager or Super Admin can change it.</div>'
      : '';
    return '<div class="cw-field" id="cw-act-rating-block" style="border:1px solid #e3e8ef;border-radius:8px;padding:10px 12px;background:#fafbfc">'
      + '<label style="font-weight:700">Risk Rating <span style="font-weight:400;opacity:.7">— required before this Action can be saved</span></label>'
      + '<div style="display:flex;gap:10px;margin-top:4px;flex-wrap:wrap">'
      + '<div style="flex:1;min-width:150px"><label style="font-size:11px;font-weight:400;opacity:.75">Likelihood</label>'
      + '<select id="cw-act-likelihood"' + dis + '>' + selectOptionsHTML_(l, LIKELIHOOD_LABELS) + '</select></div>'
      + '<div style="flex:1;min-width:150px"><label style="font-size:11px;font-weight:400;opacity:.75">Consequence</label>'
      + '<select id="cw-act-consequence"' + dis + '>' + selectOptionsHTML_(c, CONSEQUENCE_LABELS) + '</select></div>'
      + '<div style="flex:1;min-width:130px"><label style="font-size:11px;font-weight:400;opacity:.75">Risk Score / Severity</label>'
      + '<input type="text" id="cw-act-score-display" readonly value="' + (score ? (score + ' — ' + label) : '') + '"'
      + (color ? ' style="color:' + color + ';font-weight:700;border-color:' + color + '"' : '') + '></div>'
      + '</div>' + lockHint + '</div>'
      + switchBannerHTML_(score);
  }
  /* Wires the two selects above to recompute live, same reasoning as
     hot-work.html's wireClosureResultCompute_ — nothing here blocks
     Save by itself; onSaveAction() does that. Called once per render()
     of the ACT lane, right after the form's innerHTML is set. No-ops
     entirely when actionRatingLocked_() — the selects are disabled, so
     nothing can change them, and state.likelihood/consequence/score
     stay exactly as carried over from the source. */
  function wireActionRating_() {
    if (actionRatingLocked_()) return;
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
      /* Rev.122 — keep the switch banner in sync without a full
         render() (which would wipe whatever's mid-typed in Description/
         Due Date elsewhere on this form, same reasoning documented on
         every other live-patch in this file). Insert/update/remove the
         banner right after the rating block. */
      var ratingBlock = document.getElementById('cw-act-rating-block');
      var banner = document.getElementById('cw-act-switch-banner');
      var newBannerHtml = switchBannerHTML_(score);
      if (newBannerHtml) {
        if (banner) {
          banner.outerHTML = newBannerHtml;
        } else if (ratingBlock) {
          ratingBlock.insertAdjacentHTML('afterend', newBannerHtml);
        }
      } else if (banner) {
        banner.remove();
      }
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
      caAction: '', caOwner: '', caOwnerEmail: '', caDueDate: '', ownerManualMode: false,
      /* Rev.233 (Issam, voice, 2026-12-29) — replaces Rev.231's plan-
         approval checkbox (caApproved/approvalRequested, reverted):
         for Critical/Major, the owner names a manager — not
         themselves — who will later confirm this CAPA's closure. See
         closureApproverFieldHTML(), and closureApprovalRequested below
         for the one-time-email gate at F-04, not at the plan step. */
      closureApprover: '', closureApproverEmail: '', closureApproverManualMode: false,
      closureApprovalRequested: false,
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
      sourcePpeDeptRecordId: '', /* Point (Issam, voice, 2026-12-22/23) — set when this ACT record was forwarded from the PPE Issuance (Department/Bulk) log's "Escalate to Action" button. Mutually exclusive with the other source-* fields in practice. */
      sourcePpeStockItemCode: '', /* Point (Issam, voice, 2026-12-22/23) — set when this ACT record was forwarded from a low-stock PPE Shoes Stock row's "Escalate to Action" button (not from Individual Issuance — that button was removed as conceptually misplaced; nothing is wrong with a pair of shoes already handed out). Mutually exclusive with the other source-* fields in practice. */
      sourceLotoAuditId: '', /* Rev.05 — set when this ACT record was forwarded from the LOTO Station Audit Log's "Escalate to Action" button. Mutually exclusive with the other source-* fields in practice. */
      sourceConfinedSpaceEntryId: '', /* Rev.06 — set when this ACT record was forwarded from the Confined Space Pre-Entry / Atmospheric Test Record's "Escalate to Action" button. Mutually exclusive with the other source-* fields in practice. */
      sourceHeatStressLogId: '', /* Rev.07 — set when this ACT record was forwarded from the Heat Stress / WBGT Log's "Escalate to Action" button. Mutually exclusive with the other source-* fields in practice. */
      sourceScaffoldInspectionId: '', /* Rev.08 — set when this ACT record was forwarded from the Scaffold Inspection Register's "Escalate to Action" button. Mutually exclusive with the other source-* fields in practice. */
      sourceFirePumpLogId: '', /* Rev.09 — set when this ACT record was forwarded from the Fire Pump Test Log's "Escalate to Action" button. Mutually exclusive with the other source-* fields in practice. */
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
      sourceElectricalId: '', /* Rev.123 (Issam, voice, 2026-12-17) — set when this ACT record was forwarded from the Electrical Work Checklist's new optional "Escalate to Action" button on checklist-mobile.html (keyed by 'Checklist ID'), same pattern as Painting/Civil Work/Pipeline just below. Mutually exclusive with the other source-* fields in practice. */
      sourcePaintingId: '', /* Rev.21 (Issam, voice, 2026-11-17) — set when this ACT record was forwarded from the Painting Checklist's "Escalate to Action" button (keyed by 'Checklist ID'). Mutually exclusive with the other source-* fields in practice. */
      sourceCivilWorkId: '', /* Rev.22 (Issam, voice, 2026-11-17) — set when this ACT record was forwarded from the Civil Work Checklist's "Escalate to Action" button (keyed by 'Checklist ID'). Mutually exclusive with the other source-* fields in practice. */
      sourcePipelineId: '', /* Rev.23 (Issam, voice, 2026-11-17) — set when this ACT record was forwarded from the Pipeline (LPG / Oil) Checklist's "Escalate to Action" button (keyed by 'Checklist ID'). Mutually exclusive with the other source-* fields in practice. */
      sourcePatrolId: '', /* Rev.24 (Issam, voice, 2026-11-24) — set when this ACT record was forwarded from the Security Operations Hub's Patrol Tour "📋 Action" button (security-hub.html), keyed by the Patrol ID the item was answered on. Mutually exclusive with the other source-* fields in practice. */
      sourceFireProtectionId: '', /* Rev.118 (Issam, voice, 2026-12-16) — set when this ACT record was forwarded from checklist-mobile.html's Fire Protection Systems Testing "Save and Escalate to Action" button, keyed by its Inspection ID. Mutually exclusive with the other source-* fields in practice. */
      sourceEyewashShowerId: '', /* Rev.118 — same, for Eyewash & Shower Flush Testing. */
      sourceMachineSafeguardId: '', /* Rev.118 — same, for Machine Safeguarding Inspection. */
      sourceCompressedGasId: '', /* Rev.118 — same, for Compressed Gas Inspection. */
      sourceEmergencyReadinessId: '', /* Rev.118 — same, for the new Emergency Preparedness Monthly Readiness Check (checklist-mobile.html's own emergencyreadiness type, previously missing entirely). */
      // Rev.119 (Issam, voice, 2026-12-16) — set when forwarded from
      // fire-pump-mobile.html's own "Save and Escalate to Action"
      // button (the page was rebuilt this round with a records list +
      // live banner + escalate mechanism). Named ...MobileId, NOT
      // sourceFirePumpId/fromFirePump/incomingFirePumpContext, because
      // Rev.09 already used those exact names for the older, separate
      // "⚡ Escalate to Action" button on desktop fire-pump.html (see
      // sourceFirePumpLogId below) — reusing them would have silently
      // overwritten that function with this one.
      sourceFirePumpMobileId: '',
      sourceAreaInspectionId: '', /* Rev.119 — same, for area-inspection-mobile.html's own "Save and Escalate to Action" button (also standalone). */
      // Rev.119 — vehicle-preuse-inspection.html's manual "⚡ Escalate
      // to Action" toolbar button (Rev.68) already built this hand-off
      // on its own (fromVehiclePreuse / incomingVehiclePreuseContext /
      // {inspectionId, ...}) but this file had no matching handler at
      // all, so it silently opened the plain register with no wizard
      // — same bug class as the 4 routine-checklist types fixed
      // earlier this session. Wired up now, and the page's Save button
      // also calls it automatically once Overall Result is FAIL.
      sourceVehiclePreuseId: '',
      residualLevel: '', /* Point (2026-12-20) — DERIVED key from classify(residualScore), stored for backward-compat with the sheet column; never typed in directly. Required before ANY ACT/CAPA record can be set to Closed; see residualFieldHTML_()/readResidual_(). */
      residualComment: '',
      residualLikelihood: '', /* Point (2026-12-20) — residual Risk Rating re-pick at closure (1-5); see residualFieldHTML_()/readResidual_(). */
      residualConsequence: '',
      likelihood: '', /* Rev.121 — ACT lane's mandatory Risk Rating pick (1-5); see ratingFieldHTML()/onSaveAction(). */
      consequence: '', /* Rev.121 — ACT lane's mandatory Risk Rating pick (1-5); see ratingFieldHTML()/onSaveAction(). */
      lockedFromIncident: false,
      lockedFromObservation: false, /* Rev.262 — set only via openFromObservation() below, same meaning as lockedFromIncident but for the Observation/High-Risk Observation hand-off: Source is system-set and locked there too. */
      // Rev.122 (Issam, voice, 2026-12-17) — "the action should be
      // directly considered as a CAPA" once its Risk Rating scores
      // Major or Critical: see autoCapaSeverity_()/persistAction() for
      // the actual switch, done once at first save only (an existing
      // ACT-/CAPA- record's ID/lane is never changed after the fact).
      // This flag marks a CAPA that WAS switched this way (as opposed
      // to one deliberately raised as a CAPA from the start), so the
      // register's "open CAPAs from Actions" card can find it and the
      // Downgrade-to-Action control knows it applies.
      autoEscalatedFromAction: false,
      downgradeOpen: false, /* Rev.122 — true once "⬇ Downgrade" is clicked, showing the reason box */
      downgradeReasonDraft: '',
      pendingClosureConfirmation: false, /* Point (2026-12-22) — true once a Critical Action's owner has logged a close but a Safety Manager/Super Admin hasn't confirmed it yet; see submitActionProgressAndClose(). */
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
  /* Rev.170 (Issam, voice, 2026-12-24) — a plain Action (ACT lane) had
     no closed-lock at all: "Continue Selected" on an already-Closed
     Action reopened the exact same editable form, Save button
     included, so anyone could keep changing a closed record with no
     trace. Mirrors canReopen() above, but gated to Safety Manager/
     Super Admin rather than IMS Manager/Super Admin — same
     isSafetyManager_() check canDowngrade()/canEditActionRating_()
     already use for "the safety side only" on this ACT lane. See
     render()'s state.lane === 'ACT' branch and submitReopenAction(). */
  function canReopenAction_() {
    if (!global.IMS_AUTH) return true;
    var session = IMS_AUTH.getUser();
    if (!session) return true;
    if (session.role === 'superadmin') return true;
    return isSafetyManager_(session);
  }
  /* Rev.122 (Issam, voice, 2026-12-17) — "only for him [the Safety
     Manager] and the superadmin": who may downgrade an auto-escalated
     CAPA back to a plain Action (see submitDowngrade() below). No
     seeded account actually has the literal title "Safety Manager", so
     this mirrors google-apps-script.js's getPatrolManagerEmails_() —
     the SAME manager-tier/safety-department pattern already used
     server-side to find "the Safety Manager" for the Security Patrol
     and Critical-Action alert chains — applied here to the CURRENT
     session instead of the whole roster. Requires session.title/
     .department, added to auth.js's session object as part of this
     same change (they were being read by canReopen() above and by
     isSafetyManager_() here, but had never actually been included in
     the session object at all — the same "calls something that
     doesn't exist" bug class as the Checked By fix on fire-pump-
     mobile.html, just one layer further in). */
  function isSafetyManager_(session) {
    if (!session) return false;
    var title = session.title || '', dept = session.department || '', role = session.role || '';
    if (!/manager/i.test(title)) return false;
    return /safety|hse|shee/i.test(dept) || /safety|hse/i.test(role) || /safety|hse|shee/i.test(title);
  }
  function canDowngrade() {
    if (!global.IMS_AUTH) return true;
    var session = IMS_AUTH.getUser();
    if (!session) return true;
    if (session.role === 'superadmin') return true;
    return isSafetyManager_(session);
  }
  /* Point (Issam, voice, 2026-12-22) — "once the raw risk score is
     done [by the safety department], the owner... should not have
     the ability to change it." Same role gate as canDowngrade() above
     (superadmin or Safety Manager), applied to the ACT lane's starting
     Likelihood/Consequence pick — but ONLY when that pick came from a
     safety-side assessment in the first place (an Observation's Accept
     decision, or an Incident's RA Level), never on a plain Action
     raised directly by anyone else (a checklist escalation, a Mock
     Drill, etc.), where Rev.121's "whoever is raising it" rating still
     applies unchanged. See ratingFieldHTML(). */
  function canEditActionRating_() {
    if (!global.IMS_AUTH) return true;
    var session = IMS_AUTH.getUser();
    if (!session) return true;
    if (session.role === 'superadmin') return true;
    return isSafetyManager_(session);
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
  /* Rev. (Issam, voice, 2026-12-30) — "the person who escalates...
     should just create and initiate the CAPA... for progress it
     should be defined by the owner of the CAPA. And for the admin
     and for the super admin, he is the person that can edit or see
     what the owner did." Mirrors canEditStep1()'s creator-only gate,
     but for the OPPOSITE three steps: Containment (Step 2), RCA
     (Step 3), the Corrective Action Plan (Step 4), and the post-raise
     Implementation/progress-log panel. Matched by email against the
     Owner named in Step 1 (not userId — the owner is picked from the
     registered-user directory by name/email, not logged in as
     themself when the CAPA is raised, so there's no ownerId to
     compare the way canEditStep1() compares createdById). Same
     fail-open-when-no-session pattern as every other gate here —
     meaningful only once a real login wall is active. */
  /* Rev.264 (Issam, voice, 2026-12-31) — "restrict the ability to check
     or adjust all fields... to Super Admin only" — narrowed from
     admin-or-superadmin to superadmin-only, matching canEditStep1()'s
     own rule just above (which was already Super Admin only). Plain
     'admin'-role accounts no longer get a blanket bypass of the Owner
     gate on Steps 2-4 or the Implementation/progress-log panel — only
     the actual named Owner, or a Super Admin, can act there now. */
  function isOwnerOrAdmin_(ownerEmail) {
    if (!global.IMS_AUTH) return true;
    var session = IMS_AUTH.getUser();
    if (!session) return true;
    if (session.role === 'superadmin') return true;
    return !!(ownerEmail && session.email && session.email.trim().toLowerCase() === String(ownerEmail).trim().toLowerCase());
  }
  function currentUserName() {
    return (global.IMS_AUTH && IMS_AUTH.getUser()) ? IMS_AUTH.getUser().name : 'Unknown';
  }
  /* Rev.291 (Issam, voice, 2027-01-01) — needed so notifyActionReturnedToOwner_()
     can also email the approver their own confirmation copy, not just
     the Owner — currentUserName() alone never carried an email. */
  function currentUserEmail() {
    return (global.IMS_AUTH && IMS_AUTH.getUser()) ? (IMS_AUTH.getUser().email || '') : '';
  }
  /* Rev.233 (Issam, voice, 2026-12-29) — "at least once the user
     specify the person [who closes it]... because perhaps it can be
     the safety manager, perhaps it can be... the plant manager...
     or anybody else": closure approval for a Critical/Major CAPA is
     gated to the SPECIFIC named manager the owner picked at Step 4
     (closureApproverFieldHTML()), matched by email — not to a fixed
     role like Safety Manager/HSEEM, since not every CAPA is a safety
     matter. Superadmin can always confirm, same as every other
     closing/reopening gate in this file. */
  function isClosureApprover_(approverEmail) {
    if (!global.IMS_AUTH) return true;
    var session = IMS_AUTH.getUser();
    if (!session) return true;
    if (session.role === 'superadmin') return true;
    return !!(approverEmail && session.email && session.email.trim().toLowerCase() === String(approverEmail).trim().toLowerCase());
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

    /* Rev.283 (Issam, voice, 2027-01-01) — "I enter to Romao Matias
       account... I cannot raise the kappa" — canRaise() (IMS_AUTH.can
       ('add')) was gating EVERY render(), not just a brand-new record,
       so the named Closure Approver — whose account may carry no
       blanket "add" permission at all, only the specific
       isClosureApprover_() match on this one record — got hard-blocked
       from even OPENING an existing Action/CAPA to confirm its closure.
       That directly contradicts the design action-register.html's own
       Rev.266 already settled on ("Continue now opens... the wizard's
       own per-step checks... are the real, per-record gate once
       inside; a true viewer sees everything read-only there"). Scoped
       now to only block genuinely raising something brand new —
       continuing/resuming an existing record (state.capaId already
       set by resumeById() before render() is ever called) always
       opens; canEditStep1()/isOwnerOrAdmin_()/isClosureApprover_()
       still lock down the parts that specific person shouldn't touch. */
    if (!state.capaId && !canRaise()) {
      mount.innerHTML = wrapShell('<div class="cw-blocked">Your current role does not have permission to raise a new CAPA or Action.<br>Sign in as a contributor, editor or admin to continue.</div>'
        + '<div class="cw-footer"><span></span><button class="cw-btn ghost" id="cw-close">Close</button></div>');
      bindShellEvents();
      return;
    }

    if (state.lane === 'ACT') {
      /* Rev.170 (Issam, voice, 2026-12-24) — once a plain Action is
         Closed, the whole form (description, owner, due date, status,
         rating) and the Save button all lock read-only, the same way a
         full CAPA already locks at implShell's status === 'Closed'
         branch. Reopening is gated to canReopenAction_() (Safety
         Manager/Super Admin), with a required written reason logged
         automatically — see submitReopenAction(). Rev.275 — the
         residual risk now only ever appears as read-only recap text
         (actionFormHtml()'s residualRecap) or as live input fields in
         the progress-log area's own confirm-closure step
         (renderActionProgressArea()), never here, so there's nothing
         of that kind left to wire up at this level. */
      var closedLocked = !!state.capaId && state.status === 'Closed';
      mount.innerHTML = wrapShell(actionFormHtml() + actionFooterHTML() + (closedLocked ? actionReopenBlockHTML_() : ''));
      bindShellEvents();
      bindStepEvents(); /* owner-select/manual-toggle bindings, now including closure-approver-select/manual-toggle too — score/evidence listeners no-op, those elements aren't in this form */
      wireActionRating_(); /* Rev.121 — live Risk Score/Severity recompute as Likelihood/Consequence are picked */
      wireActionStatus_();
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
      if (closedLocked) {
        lockActionFormUI_();
        var reopenBtn = document.getElementById('cw-act-reopen-btn');
        if (reopenBtn) reopenBtn.addEventListener('click', function () { submitReopenAction(state.capaId); });
      }
      return;
    }

    /* Rev. (Issam, voice, 2026-12-30; narrowed to Super Admin only per
       Rev.264) — Steps 2-4 lock to the named Owner (+ Super Admin)
       once a CAPA has been saved at least once, same trigger as Step
       1's own canEditStep1() lock just inverted to the opposite
       person. Needed here (not just in onNext()'s hand-off) because
       resumeById() can land currentStep
       directly on 2/3/4 — a CAPA reopened mid-progress by someone
       other than its Owner must render those fields read-only, not
       just be stopped from advancing into them. */
    var progressLocked = currentStep > 1 && !!state.capaId && !isOwnerOrAdmin_(state.caOwnerEmail);
    var stepHtml = currentStep === 1 ? stepIntake() : [null, stepContainment, stepRCA, stepCAPlan][currentStep - 1](progressLocked);
    mount.innerHTML = wrapShell(stepsPillsHTML() + idBannerHTML() + downgradeBlockHTML() + stepHtml + footerHTML(progressLocked));
    bindShellEvents();
    bindStepEvents();
    wireDowngradeBlock_(); /* Rev.122 */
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
                                              : (state.sourcePatrolId
                                                ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Security Patrol Tour <strong>' + esc(state.sourcePatrolId) + '</strong> — a plain Action: no root cause analysis, no approval gate.</div>'
                                                : (state.sourceFireExtinguisherRoundId
                                                  ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Fire Extinguisher Round <strong>' + esc(state.sourceFireExtinguisherRoundId) + '</strong> — one Action covering every unit with a finding in that round (Monthly Inspection or Annual Service): no root cause analysis, no approval gate. Closing this Action automatically closes that round too.</div>'
                                                  /* Rev.118 (Issam, voice, 2026-12-16) — the 4 routine checklists'
                                                     own "Save and Escalate to Action" button on checklist-mobile.html
                                                     (fireprotection/eyewashshower/machinesafeguard/compressedgas)
                                                     had no matching hand-off here at all, so the wizard never
                                                     opened and Issam just saw the plain register. Same neutral
                                                     banner/no-RCA/no-approval-gate pattern as every other routine
                                                     checklist above. */
                                                  : (state.sourceFireProtectionId
                                                    ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Fire Protection Systems Testing <strong>' + esc(state.sourceFireProtectionId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that test record too.</div>'
                                                    : (state.sourceEyewashShowerId
                                                      ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Eyewash &amp; Shower Flush Testing <strong>' + esc(state.sourceEyewashShowerId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that test record too.</div>'
                                                      : (state.sourceMachineSafeguardId
                                                        ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Machine Safeguarding Inspection <strong>' + esc(state.sourceMachineSafeguardId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that inspection record too.</div>'
                                                        : (state.sourceCompressedGasId
                                                          ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Compressed Gas Inspection <strong>' + esc(state.sourceCompressedGasId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that inspection record too.</div>'
                                                          : (state.sourceEmergencyReadinessId
                                                            ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Emergency Preparedness Monthly Readiness Check <strong>' + esc(state.sourceEmergencyReadinessId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that checklist record too.</div>'
                                                            : (state.sourceFirePumpMobileId
                                                              ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Fire Pump Test Log <strong>' + esc(state.sourceFirePumpMobileId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that test record too.</div>'
                                                              : (state.sourceAreaInspectionId
                                                                ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Shift Area Safety Inspection <strong>' + esc(state.sourceAreaInspectionId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that inspection record too.</div>'
                                                                : (state.sourceVehiclePreuseId
                                                                  ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Vehicle &amp; Mobile Equipment Pre-Use Inspection <strong>' + esc(state.sourceVehiclePreuseId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that inspection record too.</div>'
                                                                  /* Rev.123 (Issam, voice, 2026-12-17) — Electrical Work
                                                                     Checklist's new optional "Escalate to Action" button
                                                                     on checklist-mobile.html, same neutral/no-RCA/no-
                                                                     approval-gate banner as Painting/Civil Work/Pipeline
                                                                     above (keyed by 'Checklist ID' the same way). */
                                                                  : (state.sourceElectricalId
                                                                    ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Electrical Work Checklist <strong>' + esc(state.sourceElectricalId) + '</strong> — a plain Action: no root cause analysis, no approval gate. Closing this Action automatically closes that checklist record too.</div>'
                                                                    : (state.sourcePpeDeptRecordId
                                                                      ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from PPE Issuance (Department/Bulk) <strong>' + esc(state.sourcePpeDeptRecordId) + '</strong> — a plain Action: no root cause analysis, no approval gate.</div>'
                                                                      : (state.sourcePpeStockItemCode
                                                                        ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from PPE Shoes Stock <strong>' + esc(state.sourcePpeStockItemCode) + '</strong> — a low-stock reorder request: a plain Action, no root cause analysis, no approval gate.</div>'
                                                                        : '')))))))))))))))))))))))))))))))));
    /* Read-only recap of the residual risk once this Action is actually
       Closed — the approver entered it at confirmActionClosure() time
       (see Rev.275 below), never the Owner, so this form itself never
       collects it; this is display only. */
    var residualRecap = (state.status === 'Closed' && state.residualLevel)
      ? '<div class="cw-field"><label>Residual Risk Rating (recorded at closure)</label>'
        + '<div style="font-size:12px;color:#1B2A4A;padding:4px 0">' + esc(state.residualLevel)
        + (state.residualComment ? ' — ' + esc(state.residualComment) : '') + '</div></div>'
      : '';
    /* Rev.275 (Issam, voice, 2027-01-01) — plain Actions now close the
       same way a full CAPA does: the initiator names a Closure Approver
       alongside the Owner (closureApproverFieldHTML() just below), the
       Owner can no longer flip Status straight to Closed themselves,
       and the residual risk is recorded by the approver at the moment
       they confirm closure (see confirmActionClosure()), not by the
       Owner beforehand. So 'Closed' is no longer a choice in this
       dropdown — it only ever appears, disabled, on an Action that is
       already Closed (render()'s closedLocked branch locks the whole
       form in that case anyway). The residual block that used to live
       here, keyed off the dropdown, moved into the progress-log area's
       own confirm-closure step — see renderActionProgressArea(). */
    /* Rev.280 (Issam, voice, 2027-01-01) — "the status open or in
       progress... should not be changed [manually]... if there is any
       log update, it will be considered as in progress." Mirrors the
       full CAPA lane's own submitProgress() behavior (Rev.271 — "once
       I add any progress text, status in progress will be automatic"),
       which Actions never got: Status here is no longer a dropdown the
       Owner picks at all — it's a plain read-only display, driven
       entirely by whether a progress entry has been logged yet (see
       submitActionProgress()/submitActionProgressAndClose() below,
       which now PATCH Status to 'In Progress' server-side themselves,
       the same way submitProgress() already does for the CAPA lane). */
    var statusDisplay = '<div class="cw-field"><label>Status</label>'
      + '<div style="font-size:12px;color:#1B2A4A;padding:4px 0"><strong>' + esc(state.status || 'Open') + '</strong></div>'
      + '<div class="cw-hint">Set automatically — Open until the first progress update, In Progress while work continues, Completed once marked ready for closure, Closed only once ' + esc(state.closureApprover || 'the named closure approver') + ' (or a Super Admin) confirms. Not a status you pick here.</div></div>';
    /* Rev.276 (Issam, voice, 2027-01-01) — "the owner can have the
       ability to change the basic data that is done by the initiator...
       could the manager or the owner do this one?" Step-1-equivalent
       fields (description, Owner, Closure Approver, Due date) on a
       plain Action were never locked down after first save — unlike
       the full CAPA lane, which has always gated these same fields
       behind canEditStep1() (stepIntake(), ~line 1586). Mirrored here:
       once an Action has a real ID, only its creator (or Super Admin)
       can still change who owns it, who approves its closure, what it
       actually asks for, or when it's due — exactly the same gate, same
       reasoning, as the CAPA lane. Everyone else (the Owner included)
       still sees these fields, just disabled/read-only. */
    var locked = !!state.capaId && !canEditStep1();
    var lockBanner = locked
      ? '<div class="cw-sev-banner neutral" style="background:#fff7ed;border-color:#fed7aa;color:#7a4a10">🔒 Locked — the action description, owner, closure approver and due date can\'t be changed once this Action has been raised. Only ' + esc(state.createdByName || 'whoever raised it') + ' or the Super Admin can edit them.</div>'
      : '';
    var actDis = locked ? ' disabled' : '';
    var actRo = locked ? ' readonly' : '';
    /* Progress log + evidence — only once the Action has a real ID to
       log against (i.e. this is "Continue ACT-…", not a first-time
       "Raise Action"). Filled in asynchronously right after render();
       see the loadLog() call in render(). */
    var progressHtml = state.capaId
      ? '<div class="cw-field" style="margin-top:6px"><label>Progress updates</label></div>'
        + '<div id="cw-act-progress-area"><div class="cw-hint">Loading progress log…</div></div>'
      : '';
    return fromHint
      + lockBanner
      + ratingFieldHTML()
      + '<div class="cw-field"><label>Action description</label>'
      + '<textarea id="cw-act-desc"' + actRo + ' placeholder="What needs to be done">' + esc(state.caAction || state.description) + '</textarea></div>'
      + ownerFieldHTML(locked)
      + closureApproverFieldHTML(locked)
      + '<div class="cw-field"><label>Due date</label>'
      + '<input type="date" id="cw-act-due"' + actDis + ' value="' + esc(state.caDueDate) + '"></div>'
      + statusDisplay
      + residualRecap
      + progressHtml;
  }
  /* Rev.280 (Issam, voice, 2027-01-01) — Status is no longer a
     dropdown at all (see statusDisplay above — it's a plain read-only
     div now), so there's nothing left to wire a change listener to.
     Kept as a no-op so the one call site (render()) doesn't need its
     own special-casing if this is ever reintroduced. */
  function wireActionStatus_() {}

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
    /* Rev.281 (Issam, voice, 2027-01-01) — "the progress text is not
       showing once we confirm log update": this note div never had an
       explicit text color, unlike its CAPA-lane twin in renderImplBody()
       (fixed back at Rev.271/273) — on a dark-themed page it could
       inherit a light color and become invisible against this card's
       light (#f9fafb) background, which is exactly what "not showing"
       looks like even though the entry really did save. Also added the
       Status Change annotation renderImplBody() already shows, since
       Rev.280 just below now actually produces one ("→ In Progress"). */
    var feed = entries.length
      ? entries.map(function (e) {
          return '<div style="border-left:3px solid #C9A84C;padding:8px 12px;margin-bottom:8px;background:#f9fafb;border-radius:0 6px 6px 0">'
            + '<div style="font-size:10.5px;color:#7a869a">' + esc(e.date) + ' · ' + esc(e.by) + (e.change ? ' · <strong>' + esc(e.change) + '</strong>' : '') + '</div>'
            + '<div style="font-size:12px;margin-top:3px;color:#1B2A4A">' + esc(e.note) + '</div>'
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
       (renderImplBody/submitProgress above).
       Rev.275 (Issam, voice, 2027-01-01) — "the owner should log
       progress... the closure approver should proceed the approval and
       closure" — this used to skip straight to Closed for every
       Minor/Major Action (only a Critical one detoured through a
       confirmation step, gated by role — canEditActionRating_(), a
       fixed Safety Manager/Super Admin check). Now every Action, any
       severity, ALWAYS detours through confirmActionClosure() — gated
       by isClosureApprover_(state.closureApproverEmail), the specific
       named person from this Action's own Step 1, not a fixed role —
       and the residual risk is recorded THERE, by that approver, never
       by the Owner beforehand. See submitActionProgressAndClose() and
       confirmActionClosure() below. */
    var confirmBanner = '';
    /* Rev.289 (Issam, voice, 2027-01-01) — "there is no any indication
       for mark and ready for completed": the only signal that "Log &
       Mark Ready for Closure" actually worked was a transient alert()
       popup plus the statusDisplay line up near the top of the form,
       out of view once you're down here at the log/buttons area. Add
       an unmissable green "Status: Completed" badge right where the
       person is already looking — directly above the existing
       orange "waiting for confirmation" banner — the moment Status
       actually reaches Completed, not just a one-off alert. */
    if (state.status === 'Completed') {
      confirmBanner += '<div class="cw-sev-banner" style="background:#ecfdf5;border-color:#6ee7b7;color:#065f46;font-weight:700">&#9989; Status: Completed</div>';
    }
    if (state.pendingClosureConfirmation) {
      /* Rev.287 (Issam, voice, 2027-01-01) — "entering by Issam as the
         approver... mark it as not confirmed... cancel it... return
         it": the approver previously had only one option here, Confirm
         & Close — no way to send a Completed Action back to the Owner
         if the work genuinely isn't done. Mirrors the CAPA lane's own
         Owner-side "Revert to In Progress" (submitRevert()) in spirit
         — a short required reason, logged — but this one is the
         APPROVER rejecting someone else's work, not the Owner
         self-correcting, so it's its own function: returnActionToOwner_(). */
      confirmBanner = isClosureApprover_(state.closureApproverEmail)
        ? '<div class="cw-sev-banner" style="background:#fff7ed;border-color:#fed7aa;color:#7a4a10">⚠ This Action has been logged as done and is waiting for your confirmation before it can close.</div>'
          + residualFieldHTML_('cw-act', state.residualLikelihood, state.residualConsequence, state.residualComment)
          + '<button class="cw-btn primary" id="cw-act-confirm-close-btn">Confirm &amp; Close Action</button> '
          + '<div class="cw-field" style="margin-top:14px"><label>Not actually finished? Return to owner</label>'
          + '<textarea id="cw-act-return-reason" placeholder="What still needs to be done — this is logged automatically and the Action goes back to In Progress"></textarea></div>'
          + '<button class="cw-btn ghost" id="cw-act-return-btn">↩ Return to Owner</button>'
        : '<div class="cw-sev-banner" style="background:#fff7ed;border-color:#fed7aa;color:#7a4a10">⚠ Logged as done — waiting for '
          + (state.closureApprover ? '<strong>' + esc(state.closureApprover) + '</strong>' : 'the named closure approver') + ' or a Super Admin to confirm before this Action can close.</div>';
    }
    var addForm = state.status !== 'Closed'
      ? confirmBanner
        + '<div class="cw-field"><label>Add progress update</label>'
        + '<textarea id="cw-act-note" placeholder="What was done since the last update"></textarea></div>'
        + '<div class="cw-field"><label>Evidence file (optional)</label>'
        + '<input type="file" id="cw-act-evidence-file" accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation">'
        /* Rev.282 (Issam, voice, 2027-01-01) — "on the evidence file...
           the name of the file should show within that rectangle" —
           same gap the CAPA Implementation panel already solved
           (impl-photo-name, Rev.269): the browser gives no obvious
           confirmation once a file is picked. Mirrors that fix here. */
        + '<div class="cw-hint" id="cw-act-evidence-name" style="margin-top:4px"></div>'
        + '<div class="cw-hint">Photo, PDF, Word, Excel, or PowerPoint — whatever the actual evidence is.</div></div>'
        + '<button class="cw-btn ghost" id="cw-act-log-btn">Log Update</button> '
        + (state.pendingClosureConfirmation
          ? '' /* already logged as ready once — the button above just adds another note, Confirm & Close above is the only path to Closed now */
          : '<button class="cw-btn primary" id="cw-act-log-close-btn">Log &amp; Mark Ready for Closure</button>')
      : '<div class="cw-hint">Closed — no further progress updates.</div>';
    area.innerHTML = feed + addForm;
    var logBtn = document.getElementById('cw-act-log-btn');
    if (logBtn) logBtn.addEventListener('click', submitActionProgress);
    var logCloseBtn = document.getElementById('cw-act-log-close-btn');
    if (logCloseBtn) logCloseBtn.addEventListener('click', submitActionProgressAndClose);
    /* Rev.282 — see cw-act-evidence-name above; mirrors impl-photo's own wiring exactly. */
    var actEvidenceInput = document.getElementById('cw-act-evidence-file');
    var actEvidenceNameEl = document.getElementById('cw-act-evidence-name');
    if (actEvidenceInput && actEvidenceNameEl) actEvidenceInput.addEventListener('change', function () {
      var f = actEvidenceInput.files && actEvidenceInput.files[0];
      actEvidenceNameEl.textContent = f ? ('📎 ' + f.name + ' — ready to upload') : '';
    });
    if (state.pendingClosureConfirmation && isClosureApprover_(state.closureApproverEmail)) {
      wireResidualCompare_('cw-act', state.score);
    }
    var confirmCloseBtn = document.getElementById('cw-act-confirm-close-btn');
    if (confirmCloseBtn) confirmCloseBtn.addEventListener('click', confirmActionClosure);
    var returnBtn = document.getElementById('cw-act-return-btn');
    if (returnBtn) returnBtn.addEventListener('click', returnActionToOwner_);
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
      /* Rev.280 (Issam, voice, 2027-01-01) — "if there is any log
         update directly, it will be considered as in progress": mirrors
         submitProgress()'s effectiveStatusChange (the CAPA lane's own
         Rev.271 fix) — the FIRST log entry on a still-Open Action
         flips it to In Progress by itself, server-side; every log
         entry after that leaves Status alone (only confirmActionClosure()
         ever sets Closed). */
      var flipToInProgress = state.status === 'Open';
      var logRow = {
        'Log ID': 'LOG-' + state.capaId + '-' + Date.now(),
        'CAPA ID': state.capaId,
        'Date': new Date().toISOString().split('T')[0],
        'Note': note,
        'Photo URL': evidenceLink || '',
        'Logged By': currentUserName(),
        'Status Change': flipToInProgress ? '→ In Progress' : '',
      };
      fetch(SHEETS_URL + '?action=write&tab=' + LOG_TAB, { method: 'POST', body: JSON.stringify([logRow]) })
        .then(function (r) { return r.json(); })
        .then(function (result) {
          if (!(result && result.status === 'ok')) {
            actProgressSaving = false;
            if (btn) { btn.disabled = false; btn.textContent = 'Log Update'; }
            alert('Log entry did not confirm success: ' + JSON.stringify(result) + '\nConfirm the "' + LOG_TAB + '" tab exists on the live sheet with the right headers.');
            return;
          }
          function finish() {
            actProgressSaving = false;
            if (btn) { btn.disabled = false; btn.textContent = 'Log Update'; }
            render();
            loadLog(state.capaId, function (entries) { renderActionProgressArea(entries); });
          }
          if (flipToInProgress) {
            fetch(SHEETS_URL + '?action=update&tab=capa&idCol=' + encodeURIComponent('CAPA ID') + '&id=' + encodeURIComponent(state.capaId), {
              method: 'POST', body: JSON.stringify({ 'Status': 'In Progress' }),
            })
              .then(function (r) { return r.json(); })
              .then(function () { state.status = 'In Progress'; finish(); if (global.reloadLive) reloadLive(); })
              .catch(function (err) { finish(); alert('Log saved, but the automatic status update failed to reach the live sheet: ' + err); });
          } else {
            finish();
          }
        })
        .catch(function (err) {
          actProgressSaving = false;
          if (btn) { btn.disabled = false; btn.textContent = 'Log Update'; }
          alert('Could not reach the live sheet: ' + err);
        });
    });
  }

  /* "Log & Mark Ready for Closure" — logs the closing note/evidence and
     sets Pending Closure Confirmation, never Status itself (Rev.275 —
     see this function's own fuller comment further down, and
     confirmActionClosure() below, which is the only place Status
     actually becomes Closed). */
  function submitActionProgressAndClose() {
    if (actProgressSaving) return;
    var note = val('cw-act-note');
    var fileInput = document.getElementById('cw-act-evidence-file');
    var file = fileInput && fileInput.files ? fileInput.files[0] : null;
    if (!note.trim()) { alert('Add a closing note before marking this Action ready for closure.'); return; }

    actProgressSaving = true;
    var btn = document.getElementById('cw-act-log-close-btn');
    var logOnlyBtn = document.getElementById('cw-act-log-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    if (logOnlyBtn) logOnlyBtn.disabled = true;

    function restoreButtons() {
      actProgressSaving = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Log & Mark Ready for Closure'; }
      if (logOnlyBtn) logOnlyBtn.disabled = false;
    }

    /* Rev.275 (Issam, voice, 2027-01-01) — "the owner logs progress...
       the closure approver should proceed the approval and closure":
       this button NEVER closes the Action directly anymore, whatever
       the severity or who clicks it — it only proposes the closure.
       The named Closure Approver (isClosureApprover_(), confirmed at
       Step 1 — never a fixed role, and never the Owner) is the only
       one who can actually flip Status to Closed, at
       confirmActionClosure() below, where they also record the
       residual risk themselves — the Owner is never asked for it
       here. */
    /* Rev.286 (Issam, voice, 2027-01-01) — "it should be mentioned as
       completed... it should reach the level of completed" — corrects
       Rev.280/285: while the Owner is still working, a plain log
       entry (submitActionProgress()) still just flips Open→In
       Progress. But THIS button — "Log & Mark Ready for Closure" — is
       the Owner saying the work itself is done, exactly like the full
       CAPA lane's own Open→In Progress→Completed→Closed ladder
       (renderImplBody()/submitProgress()'s 'nextAction' advancing to
       Completed). So Status now always moves to 'Completed' here,
       never just 'In Progress' — Completed is what "done, awaiting the
       named approver" actually means on this register, matching the
       CAPA lane's own convention; only confirmActionClosure() (the
       approver's own confirm step) ever moves it on from there, to
       Closed. */
    uploadEvidence(file, state.capaId, function (evidenceLink) {
      var logRow = {
        'Log ID': 'LOG-' + state.capaId + '-' + Date.now(),
        'CAPA ID': state.capaId,
        'Date': new Date().toISOString().split('T')[0],
        'Note': note,
        'Photo URL': evidenceLink || '',
        'Logged By': currentUserName(),
        'Status Change': '→ Completed',
      };
      fetch(SHEETS_URL + '?action=write&tab=' + LOG_TAB, { method: 'POST', body: JSON.stringify([logRow]) })
        .then(function (r) { return r.json(); })
        .then(function (result) {
          if (!(result && result.status === 'ok')) {
            restoreButtons();
            alert('Log entry did not confirm success: ' + JSON.stringify(result) + '\nConfirm the "' + LOG_TAB + '" tab exists on the live sheet with the right headers.');
            return;
          }
          /* Status moves to Completed here (never straight to Closed)
             — the Pending Closure Confirmation flag alongside it is
             what the register's own needsApprovalBadge() actually
             keys off, and confirmActionClosure() is the only place
             Status ever becomes Closed — so every other part of the
             system (overdue scans, the register's own open/closed
             filters) keeps treating this Action as not yet done, which
             is correct: it isn't, until the named approver confirms. */
          fetch(SHEETS_URL + '?action=update&tab=capa&idCol=' + encodeURIComponent('CAPA ID') + '&id=' + encodeURIComponent(state.capaId), {
            method: 'POST', body: JSON.stringify({ 'Pending Closure Confirmation': 'Yes', 'Status': 'Completed' }),
          })
            .then(function (r) { return r.json(); })
            .then(function () {
              actProgressSaving = false;
              state.pendingClosureConfirmation = true;
              state.status = 'Completed';
              notifyActionReadyForApproval_();
              alert(state.capaId + ' marked Completed — waiting for ' + (state.closureApprover || 'the named closure approver') + ' to confirm closure.');
              render();
              if (state.capaId) loadLog(state.capaId, function (entries) { renderActionProgressArea(entries); });
              if (global.reloadLive) reloadLive();
            })
            .catch(function (err) { restoreButtons(); alert('Log saved, but status update failed to reach the live sheet: ' + err); });
        })
        .catch(function (err) {
          restoreButtons();
          alert('Could not reach the live sheet: ' + err);
        });
    });
  }

  /* Rev.276 (Issam, voice, 2027-01-01) — "add this action ready for
     closure email" — the ACT lane's equivalent of the full CAPA lane's
     own notifyClosureReadyForApproval_() (below), which the Critical-
     Action-only flow this replaced never had at all (that one only
     ever showed an in-app banner, nobody was emailed). Reuses the SAME
     server action, 'notifyCapaReadyForApproval' — already generic
     (keyed only by capaId/approverEmail/etc., nothing CAPA-specific in
     its payload or its handler), so no backend change was needed for
     this half of the fix. Fires once per Action, right after
     submitActionProgressAndClose() first sets Pending Closure
     Confirmation — the "Log & Mark Ready for Closure" button itself
     only ever renders before that happens (see
     renderActionProgressArea()), so there's no separate "already
     requested" flag to guard against a second send the way the CAPA
     lane's 'Closure Approval Requested' column does. */
  function notifyActionReadyForApproval_() {
    if (!state.closureApproverEmail) return; /* shouldn't happen — required at save time (Rev.275) — but never let a missing email break the save itself */
    /* Rev.294 (Issam, voice, 2027-01-01) — "once the action is
       completed... the email should go to the approver, CC to the
       owner... with the owner [CC'd], don't forget the others" — the
       approver stays the main (To:) recipient, since they're the one
       who has to act; now also passes ownerEmail/creatorEmail so the
       server can CC the Owner + whoever raised the Action, alongside
       the Safety Controllers + HSEEM it already CCs. */
    fetch(SHEETS_URL, {
      method: 'POST',
      body: JSON.stringify({
        action: 'notifyCapaReadyForApproval',
        capaId: state.capaId,
        approverEmail: state.closureApproverEmail,
        approverName: state.closureApprover,
        ownerEmail: state.caOwnerEmail,
        ownerName: state.caOwner,
        creatorEmail: state.createdByEmail,
        description: state.caAction || state.description,
        severity: state.severity ? displaySeverityLabel_(state.severity.key) : '',
        dueDate: state.caDueDate,
      }),
    })
      .then(function (r) { return r.json(); })
      .then(function (result) {
        if (!(result && result.status === 'ok')) {
          alert('Logged as ready for closure successfully, but the notification to the closure approver did NOT send:\n\n' + ((result && result.message) || JSON.stringify(result)));
        }
      })
      .catch(function (err) {
        alert('Logged as ready for closure successfully, but could not reach the server to notify the closure approver:\n\n' + err);
      });
  }

  /* Rev.275 (Issam, voice, 2027-01-01) — the named Closure Approver's
     own confirmation step for an Action already logged as done by
     submitActionProgressAndClose() above (state.pendingClosureConfirmation
     true). Gated by isClosureApprover_(state.closureApproverEmail) —
     that specific person (named at this Action's own Step 1) or a
     Super Admin, never a fixed role — mirrors the full CAPA lane's own
     confirmCapaClosure_(). Unlike the old Critical-Action-only
     confirmation this replaces, the residual risk is read and
     validated HERE, from the fields renderActionProgressArea() renders
     alongside the Confirm button — the Owner is never asked for it. */
  function confirmActionClosure() {
    if (actProgressSaving) return;
    if (!isClosureApprover_(state.closureApproverEmail)) { alert('Only ' + (state.closureApprover || 'the named closure approver') + ' or a Super Admin can confirm this closure.'); return; }
    var residual = readResidual_('cw-act', state.score);
    if (residual === false) return;
    if (!residual) { alert('Record the residual risk before confirming closure.'); return; }
    state.residualLikelihood = residual.likelihood;
    state.residualConsequence = residual.consequence;
    state.residualLevel = residual.level;
    state.residualComment = residual.comment;
    actProgressSaving = true;
    var btn = document.getElementById('cw-act-confirm-close-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Confirming…'; }
    var logRow = {
      'Log ID': 'LOG-' + state.capaId + '-' + Date.now(),
      'CAPA ID': state.capaId,
      'Date': new Date().toISOString().split('T')[0],
      'Note': 'Closure confirmed by ' + currentUserName() + '.',
      'Photo URL': '',
      'Logged By': currentUserName(),
      'Status Change': '→ Closed',
    };
    fetch(SHEETS_URL + '?action=write&tab=' + LOG_TAB, { method: 'POST', body: JSON.stringify([logRow]) })
      .then(function (r) { return r.json(); })
      .then(function () {
        return fetch(SHEETS_URL + '?action=update&tab=capa&idCol=' + encodeURIComponent('CAPA ID') + '&id=' + encodeURIComponent(state.capaId), {
          method: 'POST', body: JSON.stringify({
            'Status': 'Closed',
            'Pending Closure Confirmation': '',
            'RA Residual Level': state.residualLevel || '',
            'RA Residual Comment': state.residualComment || '',
            'RA Residual Likelihood': state.residualLikelihood || '',
            'RA Residual Consequence': state.residualConsequence || '',
          }),
        });
      })
      .then(function (r) { return r.json(); })
      .then(function () {
        actProgressSaving = false;
        state.status = 'Closed';
        state.pendingClosureConfirmation = false;
        notifyIncidentActionCompleted();
        notifyIncidentResidual();
        notifyLotoAuditActionCompleted();
        notifyDrillActionCompleted();
        notifyConfinedSpaceEntryActionCompleted();
        notifyHeatStressLogActionCompleted();
        notifyScaffoldInspectionActionCompleted();
        notifyFirePumpActionCompleted();
        notifyCraneLiftingActionCompleted();
        notifyCraneInspectionActionCompleted();
        notifyFirstAidKitActionCompleted();
        notifyContractorComplianceActionCompleted();
        notifyOhSurveillanceActionCompleted();
        notifyChemicalSdsActionCompleted();
        notifyForkliftInspectionActionCompleted();
        notifyLotoJobActionCompleted();
        notifyFireExtinguisherRoundActionCompleted();
        notifyActionClosed_();
        alert(state.capaId + ' closure confirmed — marked Closed.'); closeWizard(); if (global.reloadLive) reloadLive();
      })
      .catch(function (err) {
        actProgressSaving = false;
        if (btn) { btn.disabled = false; btn.textContent = 'Confirm & Close Action'; }
        alert('Could not reach the live sheet: ' + err);
      });
  }

  /* Rev.290 (Issam, voice, 2027-01-01) — "is there any email for the
     owner that the approver closed the action or not?" — there wasn't;
     confirmActionClosure() notified every source register (incident,
     drill, LOTO audit, etc.) but never told the Owner or whoever
     raised the Action that the approver actually closed it out.
     Rev.293 (Issam, voice, 2027-01-01) — "to the owner, CC to the
     initiator or the raiser, CC to the approver and to the HSE
     manager": refines Rev.290's To:[owner,creator] into To: Owner
     only; CC: creator + the Approver's own confirmation copy + HSEEM
     (getHseemEmail_() via the server, same lookup already used for
     the Critical-Action alert, Rev.121). */
  function notifyActionClosed_() {
    if (!state.caOwnerEmail && !state.createdByEmail) return; /* nobody to tell */
    fetch(SHEETS_URL, {
      method: 'POST',
      body: JSON.stringify({
        action: 'notifyActionClosed',
        actionId: state.capaId,
        ownerEmail: state.caOwnerEmail,
        ownerName: state.caOwner,
        creatorEmail: state.createdByEmail,
        approverEmail: currentUserEmail(),
        approverName: currentUserName(),
        description: state.caAction || state.description,
      }),
    })
      .then(function (r) { return r.json(); })
      .then(function (result) {
        if (!(result && result.status === 'ok')) {
          alert('Closure confirmed successfully, but the closure email did NOT send:\n\n' + ((result && result.message) || JSON.stringify(result)));
        }
      })
      .catch(function (err) {
        alert('Closure confirmed successfully, but could not reach the server to send the closure email:\n\n' + err);
      });
  }

  /* Rev.287 (Issam, voice, 2027-01-01) — "entering by Issam as the
     approver... mark it as not confirmed... return it": the named
     Closure Approver's second option alongside Confirm & Close Action
     — the work genuinely isn't done, so it goes back to the Owner
     instead of closing. Same gate as confirmActionClosure()
     (isClosureApprover_(), never the Owner themselves), but instead of
     recording residual risk and closing, it logs the approver's
     reason, clears Pending Closure Confirmation, and drops Status
     back to In Progress — exactly where it sits while the Owner is
     still working, per Rev.286 above. */
  function returnActionToOwner_() {
    if (actProgressSaving) return;
    if (!isClosureApprover_(state.closureApproverEmail)) { alert('Only ' + (state.closureApprover || 'the named closure approver') + ' or a Super Admin can return this Action.'); return; }
    var reason = val('cw-act-return-reason');
    if (!reason.trim()) { alert('Add a short reason before returning this to the Owner — this is written to the progress log automatically.'); return; }
    actProgressSaving = true;
    var btn = document.getElementById('cw-act-return-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Returning…'; }
    var logRow = {
      'Log ID': 'LOG-' + state.capaId + '-' + Date.now(),
      'CAPA ID': state.capaId,
      'Date': new Date().toISOString().split('T')[0],
      'Note': 'Returned to owner by ' + currentUserName() + ' — not yet confirmed: ' + reason,
      'Photo URL': '',
      'Logged By': currentUserName(),
      'Status Change': '→ In Progress',
    };
    fetch(SHEETS_URL + '?action=write&tab=' + LOG_TAB, { method: 'POST', body: JSON.stringify([logRow]) })
      .then(function (r) { return r.json(); })
      .then(function () {
        return fetch(SHEETS_URL + '?action=update&tab=capa&idCol=' + encodeURIComponent('CAPA ID') + '&id=' + encodeURIComponent(state.capaId), {
          method: 'POST', body: JSON.stringify({ 'Status': 'In Progress', 'Pending Closure Confirmation': '' }),
        });
      })
      .then(function (r) { return r.json(); })
      .then(function () {
        actProgressSaving = false;
        state.status = 'In Progress';
        state.pendingClosureConfirmation = false;
        notifyActionReturnedToOwner_(reason);
        alert(state.capaId + ' returned to ' + (state.caOwner || 'the Owner') + ' — back to In Progress.');
        render();
        if (state.capaId) loadLog(state.capaId, function (entries) { renderActionProgressArea(entries); });
        if (global.reloadLive) reloadLive();
      })
      .catch(function (err) {
        actProgressSaving = false;
        if (btn) { btn.disabled = false; btn.textContent = '↩ Return to Owner'; }
        alert('Could not reach the live sheet: ' + err);
      });
  }

  /* Rev.288 (Issam, voice, 2027-01-01) — "it should be one email that
     it should be sent to the owner to continue his work": the email
     twin of returnActionToOwner_() above, same fire-and-forget pattern
     as notifyActionReadyForApproval_() — the write to the sheet has
     already succeeded by the time this is called, so a failure here
     only means the email didn't go out, never that the return itself
     failed. */
  function notifyActionReturnedToOwner_(reason) {
    if (!state.caOwnerEmail) return; /* shouldn't happen — Owner email is required at save time — but never let a missing email break the return itself */
    /* Rev.292 (Issam, voice, 2027-01-01) — "it should be sent to the
       owner, CC to the issuer, and the approver with the HSE
       manager": refines Rev.291 — To: Owner only now; CC: whoever
       raised the Action (Created By Email), the Approver's own
       confirmation copy, and the HSEEM (server adds that CC the same
       way notifyActionClosed() already does). */
    fetch(SHEETS_URL, {
      method: 'POST',
      body: JSON.stringify({
        action: 'notifyActionReturnedToOwner',
        actionId: state.capaId,
        ownerEmail: state.caOwnerEmail,
        ownerName: state.caOwner,
        creatorEmail: state.createdByEmail,
        approverEmail: currentUserEmail(),
        approverName: currentUserName(),
        description: state.caAction || state.description,
        reason: reason,
      }),
    })
      .then(function (r) { return r.json(); })
      .then(function (result) {
        if (!(result && result.status === 'ok')) {
          alert('Returned to owner successfully, but the email to ' + (state.caOwner || 'the owner') + ' did NOT send:\n\n' + ((result && result.message) || JSON.stringify(result)));
        }
      })
      .catch(function (err) {
        alert('Returned to owner successfully, but could not reach the server to email ' + (state.caOwner || 'the owner') + ':\n\n' + err);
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
    /* Rev.280 — Status is no longer a field on this form at all (see
       actionFormHtml()'s statusDisplay) — whatever's already in
       state.status (Open, or In Progress once a log entry exists)
       passes through unchanged on save. Reading a 'cw-act-status'
       element that no longer exists would silently blank it out. */
    if (document.getElementById('cw-owner')) { state.caOwner = val('cw-owner'); state.caOwnerEmail = val('cw-owner-email'); }
    /* Rev.275 (Issam, voice, 2027-01-01) — closure approver, named by
       whoever raises/edits this Action, same select-vs-manual-entry
       fallback as the full CAPA lane's collectStep() (currentStep===1
       branch) — see closureApproverFieldHTML(). */
    if (document.getElementById('cw-closure-approver-select')) {
      var caSelEl = document.getElementById('cw-closure-approver-select');
      state.closureApprover = caSelEl.value;
      var caOpt = caSelEl.options[caSelEl.selectedIndex];
      state.closureApproverEmail = state.closureApprover ? (caOpt.getAttribute('data-email') || '') : '';
    } else if (document.getElementById('cw-closure-approver')) {
      state.closureApprover = val('cw-closure-approver');
      state.closureApproverEmail = val('cw-closure-approver-email');
    }
    if (!state.caAction.trim()) { alert('Enter a short action description.'); return; }
    if (!state.caOwnerEmail) { alert('Owner email is required — overdue reminders are sent there automatically.'); return; }
    /* Rev.275 — required for every Action now, same reasoning as the
       full CAPA lane: whoever names the Owner also names a separate
       Closure Approver, so the Owner can never sign off their own
       work. See closureApproverFieldHTML()'s own comment. */
    if (!state.closureApproverEmail) {
      alert('A closure approver — a named manager, not the owner — is required before this Action can be saved. They\'ll confirm the work was really done before it can close.');
      return;
    }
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
    /* Rev.275 — Status can no longer be set to Closed from this form at
       all (see actionFormHtml()'s statusOptions) — closing only ever
       happens through confirmActionClosure(), where the named Closure
       Approver records the residual risk themselves. Nothing left to
       validate here for Closed. */
    persistAction();
  }

  /* Rev.263 (Issam, voice, 2026-12-31) — "there is the issuer and there
     is the owner... once it's raised, the issuer should be known."
     createdByName was always SAVED ('Created By Name' column, set once
     at first save — see buildCapaRow()/buildActionRow()) but never
     actually SHOWN anywhere in the wizard itself — only mentioned in
     passing inside the Step 1 lock banner's wording, and only once
     someone other than the creator views Step 1 specifically. This
     banner is rendered on every step via render(), so it now names the
     issuer persistently wherever the CAPA is open, distinct from
     Owner (which keeps its own separate field throughout Steps 1-4). */
  function idBannerHTML() {
    if (!state.capaId) {
      return '<div class="cw-sev-banner neutral">A real CAPA ID is assigned on first save (read from the live register to avoid collisions) — not shown yet.</div>';
    }
    var raisedBy = state.createdByName
      ? ' &nbsp;·&nbsp; Raised by: <strong>' + esc(state.createdByName) + '</strong>'
      : '';
    return '<div class="cw-sev-banner neutral"><strong>' + state.capaId + '</strong> — resuming a previously saved CAPA.' + raisedBy + '</div>';
  }

  /* Rev.122 (Issam, voice, 2026-12-17) — "the safety manager would
     have the button to downgrade the CAPA to be a simple action":
     shown only on a CAPA that was auto-switched from an Action (never
     on one deliberately raised as a CAPA from the start — there's no
     "Action" to go back to for those), only to the Safety Manager or
     Super Admin. A two-step reveal (banner with a button → reason box
     with Confirm/Cancel), matching this file's existing Revert/Reopen
     pattern of a required, logged reason rather than a bare confirm().
     Rev.233 (Issam, voice, 2026-12-29) — the old cutoff was "before
     the CA Plan is approved" (Rev.231's plan-approval checkbox, since
     reverted). This function is only ever rendered from the 4-step
     wizard's own render() (see the one call site above it), never from
     openImplementationPanel()'s separate screen — so once a CAPA's
     Definition Complete flips to Yes and it reopens straight into
     Implementation & Closure instead, this block is already
     unreachable by construction. No explicit stage check is needed. */
  function downgradeBlockHTML() {
    if (!state.capaId || !state.autoEscalatedFromAction) return '';
    if (!canDowngrade()) return '';
    if (!state.downgradeOpen) {
      return '<div class="cw-sev-banner neutral" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">'
        + '<span>This CAPA was automatically raised from an Action (Risk Rating scored High or Critical). If that score was too high, you can downgrade it back to a plain Action.</span>'
        + '<button type="button" class="cw-btn ghost" id="cw-downgrade-open" style="white-space:nowrap;color:#B71C1C">⬇ Downgrade to Action</button>'
        + '</div>';
    }
    return '<div class="cw-field" style="border:1px solid #fecdd3;border-radius:8px;padding:10px 12px;background:#fff1f2">'
      + '<label style="font-weight:700;color:#7a1a1a">Reason for downgrading to a plain Action — required, kept on the record for audit</label>'
      + '<textarea id="cw-downgrade-reason" placeholder="e.g. Scored too high on review — actual risk is Low/Moderate">' + esc(state.downgradeReasonDraft || '') + '</textarea>'
      + '<div style="display:flex;gap:8px;margin-top:8px">'
      + '<button type="button" class="cw-btn primary" id="cw-downgrade-confirm" style="background:#B71C1C;color:#fff">Confirm Downgrade</button>'
      + '<button type="button" class="cw-btn ghost" id="cw-downgrade-cancel">Cancel</button>'
      + '</div></div>';
  }
  function wireDowngradeBlock_() {
    var openBtn = document.getElementById('cw-downgrade-open');
    if (openBtn) openBtn.addEventListener('click', function () { state.downgradeOpen = true; render(); });
    var cancelBtn = document.getElementById('cw-downgrade-cancel');
    if (cancelBtn) cancelBtn.addEventListener('click', function () { state.downgradeOpen = false; state.downgradeReasonDraft = ''; render(); });
    var reasonEl = document.getElementById('cw-downgrade-reason');
    if (reasonEl) reasonEl.addEventListener('input', function () { state.downgradeReasonDraft = this.value; });
    var confirmBtn = document.getElementById('cw-downgrade-confirm');
    if (confirmBtn) confirmBtn.addEventListener('click', submitDowngrade);
  }
  function submitDowngrade() {
    if (saving) return;
    if (!canDowngrade()) { alert('Downgrading a CAPA back to a plain Action is restricted to the Safety Manager or Super Admin.'); return; }
    var reasonEl = document.getElementById('cw-downgrade-reason');
    var reason = (reasonEl ? reasonEl.value : state.downgradeReasonDraft || '').trim();
    if (!reason) { alert('A reason is required to downgrade this CAPA.'); return; }
    var capaId = state.capaId;
    saving = true;
    render();
    fetch(SHEETS_URL + '?action=update&tab=capa&idCol=' + encodeURIComponent('CAPA ID') + '&id=' + encodeURIComponent(capaId), {
      method: 'POST',
      body: JSON.stringify({
        'Type': 'Action',
        'Process Stage': 'Action',
        'Auto-Escalated From Action': 'No', /* no longer a CAPA at all — nothing left for the register's card to count */
        'Downgraded From CAPA': 'Yes',
        'Downgrade Reason': reason,
        'Downgraded By': currentUserName(),
        'Downgrade Date': new Date().toISOString().split('T')[0],
      }),
    })
      .then(function (r) { return r.json(); })
      .then(function (result) {
        saving = false;
        if (result && result.status === 'ok') {
          alert(capaId + ' downgraded to a plain Action.');
          closeWizard();
          if (global.reloadLive) reloadLive();
        } else {
          alert('Downgrade did not confirm success: ' + JSON.stringify(result));
          render();
        }
      })
      .catch(function (err) {
        saving = false;
        alert('Could not reach the live sheet: ' + err);
        render();
      });
  }

  function stepsPillsHTML() {
    return '<div class="cw-steps" style="margin:-6px 0 16px">' + STEP_TITLES.map(function (t, i) {
      return '<span class="cw-step-pill' + (i + 1 === currentStep ? ' active' : '') + '">' + t + '</span>';
    }).join('') + '</div>';
  }

  function footerHTML(progressLocked) {
    var backDisabled = currentStep === 1 ? 'disabled' : '';
    var nextLabel = currentStep === 4 ? 'Finish & Save' : 'Next →';
    var step1Locked = currentStep === 1 && !!state.capaId && !canEditStep1();
    var locked = step1Locked || !!progressLocked;
    var saveLaterBtn = locked
      ? '<button class="cw-btn save-later" id="cw-save-later" disabled title="Locked — nothing to save while this step is read-only">💾 Save &amp; Continue Later</button>'
      : '<button class="cw-btn save-later" id="cw-save-later">💾 Save &amp; Continue Later</button>';
    /* Finish & Save (Step 4) actually writes, so it locks the same as
       Save & Continue Later for a non-Owner/Admin viewer; Next on
       Steps 2-3 never persists anything (only collects into state
       for display), so it stays clickable for read-only browsing. */
    var nextBtn = (locked && currentStep === 4)
      ? '<button class="cw-btn primary" id="cw-next" disabled title="Locked — only the Owner or a Super Admin can finish and save">' + nextLabel + '</button>'
      : '<button class="cw-btn primary" id="cw-next">' + nextLabel + '</button>';
    return '<div class="cw-footer">'
      + '<div><button class="cw-btn ghost" id="cw-cancel">Cancel</button> '
      + '<button class="cw-btn ghost" id="cw-back" ' + backDisabled + '>← Back</button></div>'
      + '<div>' + saveLaterBtn + ' '
      + nextBtn + '</div>'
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
        + '<strong>' + displaySeverityLabel_(state.severity.key) + '</strong> — ' + state.severity.trigger + '<br>'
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
    /* Rev.262 (Issam, voice, 2026-12-31) — "once the CAPA is ready,
       please define the source as coming from Observation or from
       High-Risk Observation... this is the first of all" — same
       system-set, locked-Source pattern as the Incident hand-off just
       above, now also applied to a CAPA raised straight from an
       Observation (openFromObservation() sets state.source to
       'Observation' or 'High-Risk Observation' and this flag, per
       which register's Decide step actually raised it — see that
       function's own doc comment). Separate flag/banner from
       lockedFromIncident since the two are mutually exclusive in
       practice (sourceIncidentId vs sourceObservationCaseId) but kept
       distinct rather than merged, so each hand-off's wording stays
       accurate to its own register. */
    var fromObsDis = state.lockedFromObservation ? ' disabled' : '';
    var fromObsHint = state.lockedFromObservation
      ? '<div class="cw-hint">Set from ' + esc(state.source) + ' ' + esc(state.sourceObservationCaseId) + ' — not editable here.</div>'
      : '';
    return lockBanner
      + (state.lockedFromIncident ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from Incident <strong>' + esc(state.sourceIncidentId) + '</strong> — Description and Source carried over automatically.</div>' : '')
      + (state.lockedFromObservation ? '<div class="cw-sev-banner neutral" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">Raised from ' + esc(state.source) + ' <strong>' + esc(state.sourceObservationCaseId) + '</strong> — Description and Source carried over automatically.</div>' : '')
      + '<div class="cw-field"><label>Description of the nonconformity</label>'
      + '<textarea id="cw-desc"' + ro + ' placeholder="What was observed, where, and when">' + esc(state.description) + '</textarea></div>'
      + evidenceFieldHTML(locked)
      + '<div class="cw-field"><label>Source</label>'
      + '<select id="cw-source"' + dis + fromIncidentDis + fromObsDis + '>' + ['', 'Internal Audit', 'Certification Audit (TÜV)', 'Incident Investigation', 'Observation', 'High-Risk Observation', 'Customer Complaint', 'Management Review', 'Other formal NC determination']
        .map(function (o) { return '<option' + (o === state.source ? ' selected' : '') + '>' + o + '</option>'; }).join('') + '</select>' + fromIncidentHint + fromObsHint + '</div>'
      + '<div class="cw-field"><label>Date raised</label>'
      + '<input type="date" id="cw-date"' + dis + ' value="' + esc(state.dateRaised) + '"></div>'
      + '<div class="cw-field"><label>Risk score (drives severity classification automatically)</label>'
      + '<input type="number" id="cw-score"' + dis + fromIncidentDis + ' min="0" max="40" value="' + esc(state.score) + '" placeholder="e.g. 15">'
      + '<div class="cw-hint">Critical ≥20 · Major 12–19 · Minor 6–11 (proc-c10.html §5)' + (state.lockedFromIncident ? ' — derived from the incident\'s RA Level, not typed in' : '') + '</div></div>'
      + sevBanner
      + ownerFieldHTML(locked)
      /* Rev.274 (Issam, voice, 2026-12-31) — "what do you think better?
         I'd have the initiator pick the approver, at Step 1... if the
         owner picks who verifies their own work, they could choose
         someone easy" — moved here from Step 4 (stepCAPlan()), where
         the OWNER used to name their own Closure Approver. Step 1 is
         editable only by the creator/initiator (canEditStep1(), same
         lock as every other field above), so this now puts the
         approver choice in the initiator's hands, alongside the Owner
         choice, before the CAPA is ever handed off. Step 4 now only
         shows who was already named, read-only — see stepCAPlan(). */
      + closureApproverFieldHTML(locked)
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

  /* Shared lock banner for Steps 2-4 — see isOwnerOrAdmin_(). */
  function progressLockBanner_(locked) {
    if (!locked) return '';
    return '<div class="cw-sev-banner neutral" style="background:#fff7ed;border-color:#fed7aa;color:#7a4a10">🔒 Locked — Containment, RCA and the Corrective Action Plan can only be filled in by the CAPA Owner'
      + (state.caOwner ? ' (<strong>' + esc(state.caOwner) + '</strong>)' : '') + ' or a Super Admin. You can view this CAPA, but changes here won\'t be saved.</div>';
  }

  /* ── Step 2: Containment ─────────────────────────────────── */
  function stepContainment(locked) {
    var deadline = state.severity
      ? (state.severity.key === 'Critical' ? 'Same shift (Critical — immediate)' : state.severity.initialAction)
      : '—';
    var dis = locked ? ' disabled' : '';
    var ro = locked ? ' readonly' : '';
    return progressLockBanner_(locked)
      + '<div class="cw-sev-banner minor" style="background:#EBF3FB;border-color:#B5D4F4;color:#1565C0">'
      + 'Containment deadline for this severity: <strong>' + deadline + '</strong></div>'
      + '<div class="cw-field"><label>Immediate action taken to prevent harm, environmental release, or product escape</label>'
      + '<textarea id="cw-containment"' + ro + ' placeholder="Leave blank if containment has not started yet">' + esc(state.containment) + '</textarea></div>'
      + '<div class="cw-field"><label>Date/time containment action completed</label>'
      + '<input type="date" id="cw-cont-date"' + dis + ' value="' + esc(state.containmentDate) + '"></div>';
  }

  /* ── Step 3: RCA ──────────────────────────────────────────── */
  function stepRCA(locked) {
    if (!state.severity) {
      return '<div class="cw-blocked">Set a risk score in Step 1 first — the RCA method is determined by severity.</div>';
    }
    var opts = rcaOptionsFor(state.severity);
    var method = opts.locked || state.rcaMethod || 'five_why';
    var dis = locked ? ' disabled' : '';
    var ro = locked ? ' readonly' : '';
    var methodPicker;
    if (opts.locked) {
      methodPicker = '<div class="cw-field"><label>Root cause analysis method</label>'
        + '<input type="text" disabled value="' + (opts.locked === 'ishikawa' ? 'Ishikawa (fishbone) — locked for ' + displaySeverityLabel_(state.severity.key) : '5-Why — locked for ' + displaySeverityLabel_(state.severity.key)) + '">'
        + '<div class="cw-hint">Fixed by severity per proc-c10.html §5; not user-editable.</div></div>';
    } else {
      methodPicker = '<div class="cw-field"><label>Root cause analysis method</label>'
        + '<select id="cw-rca-method"' + dis + '>'
        + '<option value="five_why"' + (method === 'five_why' ? ' selected' : '') + '>5-Why</option>'
        + '<option value="ishikawa"' + (method === 'ishikawa' ? ' selected' : '') + '>Ishikawa (fishbone)</option>'
        + '</select><div class="cw-hint">This tier is not automatically a fatality/major-incident case — choose Ishikawa only if this one is.</div></div>';
    }
    var detailField = method === 'ishikawa'
      ? '<div class="cw-field"><label>Ishikawa categories explored (People / Process / Equipment / Materials / Environment / Management)</label>'
        + '<textarea id="cw-rca-detail"' + ro + ' placeholder="Leave blank if RCA has not started yet">' + esc(state.rcaDetail) + '</textarea></div>'
      : '<div class="cw-field"><label>5-Why chain</label>'
        + '<textarea id="cw-rca-detail"' + ro + ' placeholder="Why 1 / Why 2 / ... — leave blank if RCA has not started yet">' + esc(state.rcaDetail) + '</textarea></div>';
    return progressLockBanner_(locked) + methodPicker + detailField
      + '<div class="cw-field"><label>Immediate cause identified</label>'
      + '<input type="text" id="cw-rca-immediate"' + dis + ' value="' + esc(state.rcaImmediateCause) + '"></div>'
      + '<div class="cw-field"><label>Underlying management-system contributor identified</label>'
      + '<input type="text" id="cw-rca-system"' + dis + ' value="' + esc(state.rcaSystemContributor) + '">'
      + '<div class="cw-hint">Required per proc-c10.html — both immediate and systemic causes must be captured, not just the symptom.</div></div>';
  }

  /* ── Step 4: Corrective Action Plan ──────────────────────── */
  // Rev.233 (Issam, voice, 2026-12-29) — reverted the Rev.231 plan-
  // approval gate ("the incident form will be filled only by one
  // person... approve this is not in this time, this is after
  // executing the CAPA and after finishing the CAPA"): a Critical/
  // Major CAPA has no execution step yet at THIS point (Step 4 is
  // still just the plan), so approving here was approving nothing
  // real — the actual approval that matters is at F-04 Effectiveness
  // Verification & Closure, once the work is actually done. See
  // submitVerification()/renderImplBody()'s Pending Closure
  // Confirmation branch below. What Critical/Major still needs here
  // is naming WHO that closure approver will be — "the owner should
  // define who's the person that will close it... it's a
  // responsibility" — not approving anything yet.
  function stepCAPlan(locked) {
    var dis = locked ? ' disabled' : '';
    var ro = locked ? ' readonly' : '';
    /* Rev.274 (Issam, voice, 2026-12-31) — the Closure Approver field
       itself moved to Step 1 (stepIntake()), chosen by the initiator,
       not the Owner — see that function's own comment. This step now
       only shows who was already named, read-only: the Owner can see
       it but never change it here, same principle as the rest of the
       approval chain (the person doing the work doesn't pick who
       checks it). */
    var closureApproverSummary = state.closureApprover
      ? '<div class="cw-field"><label>Closure approver</label><div style="font-size:12px;color:#1B2A4A;padding:4px 0">'
        + esc(state.closureApprover) + (state.closureApproverEmail ? ' (' + esc(state.closureApproverEmail) + ')' : '')
        + '</div><div class="cw-hint">Named by the initiator at Step 1 — not editable here.</div></div>'
      : '<div class="cw-hint" style="color:#B71C1C">No closure approver was named at Step 1 — go back to Step 1 to fix this before finishing.</div>';
    return progressLockBanner_(locked)
      + '<div class="cw-field"><label>Corrective action</label>'
      + '<textarea id="cw-ca-action"' + ro + ' placeholder="Leave blank if not yet defined — the CAPA to date via Save & Continue Later">' + esc(state.caAction) + '</textarea></div>'
      + '<div class="cw-field"><label>Due date</label>'
      + '<input type="date" id="cw-ca-due"' + dis + ' value="' + esc(state.caDueDate) + '">'
      + (state.severity ? '<div class="cw-hint">Closure target for ' + displaySeverityLabel_(state.severity.key) + ': ' + state.severity.closureDays + ' days from raise date.</div>' : '') + '</div>'
      + closureApproverSummary;
  }

  /* Rev.233 (Issam, voice, 2026-12-29) — "let's put the dropdown... it
     should be on the manager position" and "the closer shouldn't be
     the same person as the owner" (so an independent person checks
     the work was really done, not the person who did it). Mirrors
     ownerFieldHTML()'s registered-users/manual-entry pattern, but the
     list is filtered to Job Title containing "Manager" and the CAPA's
     own owner is left out of it.
     Rev.277 (Issam, voice, 2027-01-01) — "on the list of the approver,
     the super admin, please." isClosureApprover_() already lets a
     Super Admin confirm closure on ANY record regardless of who's
     named (the existing role-based bypass), but that's not the same
     as being able to formally NAME one as the closure approver at
     intake — the picker only ever listed Job-Title-"Manager" users.
     Rev.278 (Issam, voice, 2027-01-01) — Rev.277 matched "admin"
     against Job Title, which never worked: the User Register sheet
     keeps Role (superadmin/admin/editor/contributor/viewer) and Job
     Title (e.g. "IMS Coordinator") as two separate columns, and
     loadUserDirectory() didn't even read Role before now. Fixed for
     real: match on the user's actual Role (admin/superadmin) OR Job
     Title containing "manager" — so Issam (Role=superadmin, Job
     Title="IMS Coordinator") now shows up by Role even though his
     title never said "admin" anywhere. Same owner-exclusion rule
     either way. */
  function closureApproverFieldHTML(locked) {
    var dis = locked ? ' disabled' : '';
    var users = (liveUserDirectory || []).filter(function (u) {
      if (/manager/i.test(u.title || '') || /^(admin|superadmin)$/i.test(u.role || '')) {
        return !(state.caOwnerEmail && u.email && u.email.toLowerCase() === state.caOwnerEmail.toLowerCase())
          && !(state.caOwner && u.name === state.caOwner);
      }
      return false;
    });

    if (!state.closureApproverManualMode && users.length) {
      var options = '<option value="">— Select a manager —</option>' + users.map(function (u) {
        var sel = (state.closureApprover === u.name) ? ' selected' : '';
        return '<option value="' + esc(u.name) + '" data-email="' + esc(u.email) + '"' + sel + '>' + esc(u.name) + ' — ' + esc(u.title) + '</option>';
      }).join('');
      return '<div class="cw-field"><label>Who will approve closure?</label>'
        + '<select id="cw-closure-approver-select"' + dis + '>' + options + '</select>'
        + '<div class="cw-hint">Required for every CAPA — a named manager, not the owner, confirms the work was really done before this CAPA can close. '
        + (state.closureApproverEmail ? '<strong>' + esc(state.closureApproverEmail) + '</strong>' : 'Not selected yet.')
        + (locked ? '' : ' <a href="#" id="cw-closure-approver-manual-toggle" style="color:#1565C0">Can\'t find them? Enter manually.</a>') + '</div></div>';
    }

    return '<div class="cw-field"><label>Closure approver (name)</label>'
      + '<input type="text" id="cw-closure-approver"' + dis + ' value="' + esc(state.closureApprover) + '" placeholder="A manager, not the owner"></div>'
      + '<div class="cw-field"><label>Closure approver email</label>'
      + '<input type="email" id="cw-closure-approver-email"' + dis + ' value="' + esc(state.closureApproverEmail) + '">'
      + '<div class="cw-hint">Required for every CAPA — emailed once the corrective action is verified effective, to confirm closure. '
      + (locked ? '' : (users.length ? '<a href="#" id="cw-closure-approver-manual-toggle" style="color:#1565C0">Choose from registered managers instead.</a>' : '(No other manager-position user found in the registered directory — enter manually.)'))
      + '</div></div>';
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
     from state, and state was never updated except on Next/Save.
     Rev.274 (Issam, voice, 2026-12-31) — now also covers the Owner's
     and Closure Approver's own manual-entry text fields (when either
     is in manual mode rather than picked from the directory select),
     since moving Closure Approver onto this same, busier Step 1 screen
     made this exact wipe-on-unrelated-re-render risk more likely to
     actually hit, not just theoretical. */
  function syncStep1UntouchedFields() {
    if (document.getElementById('cw-desc')) state.description = val('cw-desc');
    if (document.getElementById('cw-source')) state.source = val('cw-source');
    if (document.getElementById('cw-date')) state.dateRaised = val('cw-date');
    if (document.getElementById('cw-owner')) { state.caOwner = val('cw-owner'); state.caOwnerEmail = val('cw-owner-email'); }
    if (document.getElementById('cw-closure-approver')) { state.closureApprover = val('cw-closure-approver'); state.closureApproverEmail = val('cw-closure-approver-email'); }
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

    var closureApproverSelect = document.getElementById('cw-closure-approver-select');
    if (closureApproverSelect) closureApproverSelect.addEventListener('change', function () {
      var opt = closureApproverSelect.options[closureApproverSelect.selectedIndex];
      state.closureApprover = closureApproverSelect.value;
      state.closureApproverEmail = closureApproverSelect.value ? (opt.getAttribute('data-email') || '') : '';
      render();
    });
    var closureApproverManualToggle = document.getElementById('cw-closure-approver-manual-toggle');
    if (closureApproverManualToggle) closureApproverManualToggle.addEventListener('click', function (ev) {
      ev.preventDefault();
      state.closureApproverManualMode = !state.closureApproverManualMode;
      render();
    });
  }

  function collectStep() {
    if (currentStep === 1) {
      state.description = val('cw-desc'); state.source = val('cw-source');
      state.dateRaised = val('cw-date'); state.score = val('cw-score');
      state.severity = classify(state.score);
      if (document.getElementById('cw-owner')) { state.caOwner = val('cw-owner'); state.caOwnerEmail = val('cw-owner-email'); }
      /* Rev.274 — Closure Approver fields moved here from Step 4, same
         collection logic (select vs. manual-entry fallback), since the
         initiator now names the approver alongside the Owner. */
      if (document.getElementById('cw-closure-approver-select')) {
        state.closureApprover = val('cw-closure-approver-select');
        var caOpt = document.getElementById('cw-closure-approver-select');
        var caSel = caOpt.options[caOpt.selectedIndex];
        state.closureApproverEmail = state.closureApprover ? (caSel.getAttribute('data-email') || '') : '';
      } else if (document.getElementById('cw-closure-approver')) {
        state.closureApprover = val('cw-closure-approver');
        state.closureApproverEmail = val('cw-closure-approver-email');
      }
    } else if (currentStep === 2) {
      state.containment = val('cw-containment'); state.containmentDate = val('cw-cont-date');
    } else if (currentStep === 3) {
      var lockedMethod = state.severity ? rcaOptionsFor(state.severity).locked : null;
      state.rcaMethod = lockedMethod || val('cw-rca-method') || 'five_why';
      state.rcaDetail = val('cw-rca-detail');
      state.rcaImmediateCause = val('cw-rca-immediate');
      state.rcaSystemContributor = val('cw-rca-system');
    } else if (currentStep === 4) {
      /* Rev.274 — Closure Approver is read-only here now; nothing to
         collect, it's already in state from Step 1. */
      state.caAction = val('cw-ca-action'); state.caDueDate = val('cw-ca-due');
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
    /* Rev.274 (Issam, voice, 2026-12-31) — Closure Approver moved here
       from Step 4: named by the initiator, at intake, alongside the
       Owner — not by the Owner later (see stepIntake()'s own comment
       for why). Required before Step 1 can even be left, same as
       Owner email just above. */
    if (currentStep === 1 && !state.closureApproverEmail) {
      alert('A closure approver — a named manager, not the owner — is required before continuing. They\'ll confirm the work was really done before this CAPA can close.');
      return;
    }
    /* Rev. (Issam, voice, 2026-12-30) — "the person who escalates...
       should just create and initiate the CAPA, and that's it...
       progress should be defined by the owner." Whoever is at Step 1
       and isn't themself the named Owner (or a Super Admin) is
       done here — auto-save Step 1 (same write Save & Continue Later
       would make) and hand off, rather than letting them continue
       into Containment/RCA/CA Plan at all. Covers both a brand-new
       CAPA and one resumed back at Step 1 (still Intake stage). */
    if (currentStep === 1 && !isOwnerOrAdmin_(state.caOwnerEmail)) {
      persist(false, true);
      return;
    }
    /* Steps 2-4: a non-Owner/non-Admin viewer can still step forward
       to look (Next never writes anything except at Step 4), but
       can't actually finish and save — see progressLocked's use in
       footerHTML() for the disabled "Finish & Save" button, and this
       as a defensive second check in case that button is ever reached
       regardless. */
    var progressLocked = currentStep > 1 && !!state.capaId && !isOwnerOrAdmin_(state.caOwnerEmail);
    if (currentStep === 4) {
      if (progressLocked) {
        alert('Only ' + (state.caOwner || 'the assigned Owner') + ' or a Super Admin can finish and save this CAPA.');
        return;
      }
      /* Rev.274 — the Closure Approver requirement now lives at Step 1
         (see above), where the initiator names one before the CAPA is
         ever handed to the Owner, so by the time anyone reaches Step 4
         it's already guaranteed set. No separate check needed here. */
      persist(true);
      return;
    }
    currentStep++;
    render();
  }

  function onSaveLater() {
    collectStep();
    if (currentStep > 1 && !!state.capaId && !isOwnerOrAdmin_(state.caOwnerEmail)) {
      alert('Only ' + (state.caOwner || 'the assigned Owner') + ' or a Super Admin can save changes to Containment, RCA or the Corrective Action Plan.');
      return;
    }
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
      /* Rev.235 (Issam, voice, 2026-12-29) — same bug class as the
         Likelihood/Consequence fix above: buildActionRow() (the ACT
         lane, below) has always carried every one of these "Source X
         ID" columns through to the sheet; this full-CAPA buildRow()
         only ever carried 'Source Incident ID'. A CAPA (not a
         lightweight Action) raised from an Observation, Drill, PPE
         record, LOTO audit, OH Surveillance round, etc. had its own
         resumeById() happily read state.sourceObservationCaseId/etc.
         back OUT on reopen (see above) — but there was never anything
         in the sheet for it to read, because buildRow() silently
         dropped it on every save. Needed now specifically so a
         Critical/High Observation escalated as a full CAPA (not just
         an Action) keeps its link back to the originating Observation
         Case ID — see observations-register.html's own decideRaise(). */
      'Source Observation Case ID': state.sourceObservationCaseId || '',
      'Source Drill ID': state.sourceDrillId || '',
      'Source PPE Dept Record ID': state.sourcePpeDeptRecordId || '',
      'Source PPE Stock Item Code': state.sourcePpeStockItemCode || '',
      'Source LOTO Audit ID': state.sourceLotoAuditId || '',
      'Source Confined Space Entry ID': state.sourceConfinedSpaceEntryId || '',
      'Source Heat Stress Log ID': state.sourceHeatStressLogId || '',
      'Source Scaffold Inspection ID': state.sourceScaffoldInspectionId || '',
      'Source Fire Pump Log ID': state.sourceFirePumpLogId || '',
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
      'Source Electrical Checklist ID': state.sourceElectricalId || '',
      'Source Painting Checklist ID': state.sourcePaintingId || '',
      'Source Civil Work Checklist ID': state.sourceCivilWorkId || '',
      'Source Pipeline Checklist ID': state.sourcePipelineId || '',
      'Source Patrol ID': state.sourcePatrolId || '',
      'Source Fire Protection ID': state.sourceFireProtectionId || '',
      'Source Eyewash Shower ID': state.sourceEyewashShowerId || '',
      'Source Machine Safeguard ID': state.sourceMachineSafeguardId || '',
      'Source Compressed Gas ID': state.sourceCompressedGasId || '',
      'Source Emergency Readiness ID': state.sourceEmergencyReadinessId || '',
      'Source Fire Pump Mobile ID': state.sourceFirePumpMobileId || '',
      'Source Area Inspection ID': state.sourceAreaInspectionId || '',
      'Source Vehicle Preuse ID': state.sourceVehiclePreuseId || '',
      /* Rev.237 (Issam, voice, 2026-12-29) — "make sure all the fields
         are already registered on the Google datasheet and the Google
         App Script... I don't find the continuity of the remaining
         data." Audited every Source-* field end to end (write here ->
         sheet column -> resumeById() restore) and these two were the
         one genuine gap found: openFromFireExtinguisherRound()/
         openFromVehicleGatePass() (below) both set
         state.sourceFireExtinguisherRoundId/state.sourceVehicleGatePassId
         on first raise, used immediately for the one-time notify-back-
         to-source call, but NEVER written to this row and NEVER
         restored on reopen — so an Action raised from either of those
         two specific sources silently lost that one link (not its
         description/owner/due date/status, which were already fine).
         Every other Source-* field already round-trips correctly. */
      'Source Fire Extinguisher Round ID': state.sourceFireExtinguisherRoundId || '',
      'Source Vehicle Gate Pass ID': state.sourceVehicleGatePassId || '',
      'RA Residual Level': state.residualLevel || '',
      'RA Residual Comment': state.residualComment || '',
      'RA Residual Likelihood': state.residualLikelihood || '',
      'RA Residual Consequence': state.residualConsequence || '',
      'Severity': state.severity ? state.severity.key : '',
      'Risk Score': state.score,
      /* Rev.235 (Issam, voice, 2026-12-29) — buildActionRow() (the ACT
         lane, below) has always written these two; this full-CAPA
         buildRow() never did, even though a CAPA raised from an
         Incident/Observation DOES carry a real Likelihood/Consequence
         in state (see the context-loading functions that set
         state.likelihood/state.consequence on open). Risk Score itself
         was still saved and restored correctly — only its two
         components were silently dropped on every save, so they read
         back blank every time the CAPA was reopened. */
      'Likelihood': state.likelihood || '',
      'Consequence': state.consequence || '',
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
      'Closure Approver': state.closureApprover,
      'Closure Approver Email': state.closureApproverEmail,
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
      'Source PPE Dept Record ID': state.sourcePpeDeptRecordId || '',
      'Source PPE Stock Item Code': state.sourcePpeStockItemCode || '',
      'Source LOTO Audit ID': state.sourceLotoAuditId || '',
      'Source Confined Space Entry ID': state.sourceConfinedSpaceEntryId || '',
      'Source Heat Stress Log ID': state.sourceHeatStressLogId || '',
      'Source Scaffold Inspection ID': state.sourceScaffoldInspectionId || '',
      'Source Fire Pump Log ID': state.sourceFirePumpLogId || '',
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
      'Source Electrical Checklist ID': state.sourceElectricalId || '',
      'Source Painting Checklist ID': state.sourcePaintingId || '',
      'Source Civil Work Checklist ID': state.sourceCivilWorkId || '',
      'Source Pipeline Checklist ID': state.sourcePipelineId || '',
      'Source Patrol ID': state.sourcePatrolId || '',
      'Source Fire Protection ID': state.sourceFireProtectionId || '',
      'Source Eyewash Shower ID': state.sourceEyewashShowerId || '',
      'Source Machine Safeguard ID': state.sourceMachineSafeguardId || '',
      'Source Compressed Gas ID': state.sourceCompressedGasId || '',
      'Source Emergency Readiness ID': state.sourceEmergencyReadinessId || '',
      'Source Fire Pump Mobile ID': state.sourceFirePumpMobileId || '',
      'Source Area Inspection ID': state.sourceAreaInspectionId || '',
      'Source Vehicle Preuse ID': state.sourceVehiclePreuseId || '',
      /* Rev.237 (Issam, voice, 2026-12-29) — "make sure all the fields
         are already registered on the Google datasheet and the Google
         App Script... I don't find the continuity of the remaining
         data." Audited every Source-* field end to end (write here ->
         sheet column -> resumeById() restore) and these two were the
         one genuine gap found: openFromFireExtinguisherRound()/
         openFromVehicleGatePass() (below) both set
         state.sourceFireExtinguisherRoundId/state.sourceVehicleGatePassId
         on first raise, used immediately for the one-time notify-back-
         to-source call, but NEVER written to this row and NEVER
         restored on reopen — so an Action raised from either of those
         two specific sources silently lost that one link (not its
         description/owner/due date/status, which were already fine).
         Every other Source-* field already round-trips correctly. */
      'Source Fire Extinguisher Round ID': state.sourceFireExtinguisherRoundId || '',
      'Source Vehicle Gate Pass ID': state.sourceVehicleGatePassId || '',
      'RA Residual Level': state.residualLevel || '',
      'RA Residual Comment': state.residualComment || '',
      'RA Residual Likelihood': state.residualLikelihood || '',
      'RA Residual Consequence': state.residualConsequence || '',
      'Pending Closure Confirmation': state.pendingClosureConfirmation ? 'Yes' : '',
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
      /* Rev.275 (Issam, voice, 2027-01-01) — plain Actions now name a
         Closure Approver too, same column the full CAPA lane already
         writes (ensureAutoCapaColumns() already added it to the live
         sheet for CAPAs — it's the same 'capa' tab/row shape, so no
         further sheet change is needed here). */
      'Closure Approver': state.closureApprover || '',
      'Closure Approver Email': state.closureApproverEmail || '',
      'Corrective Action': state.caAction,
      'Due Date': state.caDueDate,
      'Status': state.status || 'Open',
      'Verified': 'No',
      'Process Stage': 'Action',
      'Definition Complete': 'Yes',
      'Created By ID': state.createdById,
      'Created By Name': state.createdByName,
      'Created By Email': state.createdByEmail,
    };
  }

  /* Rev.122 — turns a just-built ACT-lane row (buildActionRow()'s
     output) into a proper CAPA-lane row in place, for the Major/
     Critical auto-switch. Every Source-* hand-off field, the owner,
     the description and the officer's own action text all carry over
     unchanged (so the originating checklist's "already escalated"
     write-back still has the right ID/context to reference) — only
     the fields that distinguish a CAPA row from an Action row change:
     Type (so resumeById() opens the real 4-step flow, not the
     lightweight form), Severity, Process Stage (back to the start —
     only the intake fields have been filled so far), Definition
     Complete ('No' — the 4-step plan has yet to be filled in; closure
     approval, if this severity needs it, only comes up much later at
     F-04), and the new marker column the register's card and the
     Downgrade button both key off. The officer's original action text
     travels into 'Corrective Action' — a starting point for Step 4's
     plan, not the finished plan itself. */
  function overlayAutoCapaFields_(row, sev) {
    row['Type'] = 'Nonconformance';
    row['Severity'] = sev.key;
    row['Process Stage'] = STAGE_NAMES[0];
    row['Definition Complete'] = 'No';
    row['Auto-Escalated From Action'] = 'Yes';
    var originLabel = actionSourceRefLabel_();
    if (originLabel) row['Description'] = '[Auto-escalated from Action — ' + originLabel + '] ' + (row['Description'] || '');
    return row;
  }

  /* Rev.122 — same server action ('notifyNewCapa') and email as the
     full CAPA lane's own notifyNewCapaOwner() (nested inside persist()
     further below), used here for an Action that just got auto-
     switched to a CAPA by its Risk Rating — it's genuinely a CAPA now,
     so its owner gets the same "New CAPA Assigned" email a manually-
     raised CAPA's owner already gets, not a generic Action one. A
     standalone copy rather than hoisting the existing nested function
     out of persist(), so that already-working path is never touched. */
  function notifyAutoCapaOwner_() {
    if (!state.caOwnerEmail) return;
    fetch(SHEETS_URL, {
      method: 'POST',
      body: JSON.stringify({
        action: 'notifyNewCapa',
        capaId: state.capaId,
        ownerEmail: state.caOwnerEmail,
        ownerName: state.caOwner,
        description: state.description,
        severity: state.severity ? displaySeverityLabel_(state.severity.key) : '',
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

  /* Rev.122 — the plain-Action equivalent of notifyAutoCapaOwner_()/
     notifyNewCapaOwner() above: tells the owner, right away, that a
     lightweight Action now exists with them as owner. Hits a NEW Apps
     Script doPost route, notifyNewAction (see that file's own Rev.122
     entry) — until that's redeployed, this just gets back "Unknown
     POST action" and the Action itself still saves fine regardless,
     same fail-soft reasoning as every other notifyX() in this file. */
  /* Point (Issam, voice, 2026-12-22) — "could we apply the same
     concept, the same structure done for CAPA, to apply it even for
     the Action?" The CAPA owner email (notifyNewCapaOwner, server
     side) includes the risk level in its message line and an evidence-
     attached block with clickable icons; this one sent neither, even
     though the Action lane carries both (state.score via
     riskScoreLabel_(), and state.initialEvidenceUrls — the same
     array the CAPA lane's own evidence step populates). Only the
     payload changes here; the HTML layout itself is built server-side
     in notifyNewActionOwner() to match notifyNewCapaOwner()'s. */
  function notifyNewActionOwner_() {
    if (!state.caOwnerEmail) return;
    /* Rev.294 (Issam, voice, 2027-01-01) — "whatever emails that it
       should be sent to the matter of the action... the main person
       that should be [the] two is the owner, CC to the issuer, CC to
       the approver... all safety controllers... with a safety manager
       the HSEEM": now passes creatorEmail/approverEmail so the server
       can apply the same standard CC set (buildActionCcList_()) every
       other Action-lifecycle email uses, replacing the old Patrol-
       Manager-only CC this one had. */
    fetch(SHEETS_URL, {
      method: 'POST',
      body: JSON.stringify({
        action: 'notifyNewAction',
        actionId: state.capaId,
        ownerEmail: state.caOwnerEmail,
        ownerName: state.caOwner,
        creatorEmail: state.createdByEmail,
        approverEmail: state.closureApproverEmail,
        description: state.caAction,
        sourceRef: actionSourceRefLabel_(),
        severity: riskScoreLabel_(state.score) || '',
        dueDate: state.caDueDate,
        evidenceUrls: state.initialEvidenceUrls,
      }),
    })
      .then(function (r) { return r.json(); })
      .then(function (result) {
        if (!(result && result.status === 'ok')) {
          alert('The Action was saved successfully, but the new-owner notification did NOT send:\n\n' + ((result && result.message) || JSON.stringify(result)));
        }
      })
      .catch(function (err) {
        alert('The Action was saved successfully, but could not reach the server to notify the owner:\n\n' + err);
      });
  }

  /* After a first-save success on either lane, if this record came
     from the Incident Register, write the new CAPA/ACT ID back onto
     that incident row — fire-and-forget, since the CAPA/Action record
     itself is already safely saved either way.

     Rev.213 (Issam, voice, 2026-12-25) — this call now ALSO marks the
     incident's own Decision/Decision By/Decision Date, moved here from
     incident-register.html's decideRaise(). That function used to
     write Decision the moment "Raise Action"/"Raise CAPA" was clicked,
     before this wizard tab had even opened — so an abandoned tab, a
     closed window, or a failed save (e.g. the earlier empty-Risk-
     Rating bug) left the incident permanently marked "Decision: Action
     Raised" with no Action row to back it up. Decision is recorded
     here instead, only once this first save has actually succeeded —
     same moment the CAPA/ACT Reference write below already fires at. */
  function notifySourceIncident() {
    if (!state.sourceIncidentId) return;
    fetch(SHEETS_URL + '?action=update&tab=incidents&idCol=' + encodeURIComponent('Incident ID') + '&id=' + encodeURIComponent(state.sourceIncidentId), {
      method: 'POST',
      body: JSON.stringify({
        'CAPA/ACT Reference': state.capaId,
        'Decision': state.lane === 'CAPA' ? 'CAPA Raised' : 'Action Raised',
        'Decision By': currentUserName(),
        'Decision Date': new Date().toISOString().slice(0, 10)
      }),
    }).catch(function () { /* silent — the incident's own Decision field recording is best-effort here; the CAPA/Action record itself is already safely saved either way */ });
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
      [state.sourceElectricalId, 'Electrical Work Checklist ' + state.sourceElectricalId],
      [state.sourcePaintingId, 'Painting Checklist ' + state.sourcePaintingId],
      [state.sourceCivilWorkId, 'Civil Work Checklist ' + state.sourceCivilWorkId],
      [state.sourcePipelineId, 'Pipeline (LPG / Oil) Checklist ' + state.sourcePipelineId],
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

  /* Point (Issam, voice, 2026-12-23) — "does the drill's corrective
     action stop counting as open once the Action is closed?" Checked:
     no. mock-drill-register.html's "Open Corrective Actions" card
     (hasOpenActions()) reads the drill record's OWN 'Status' column,
     not this Action's live status — and nothing anywhere wrote that
     column back when the Action closed, so a drill escalated once
     would show "open" forever even after the real Action was done.
     notifySourceDrill() only ever wrote 'Action Reference', at first
     save. This closes that loop, mirroring the LOTO Station Audit
     fix directly above it exactly (same tab-is-this-app's-own-data
     reasoning, same idempotent fire-and-forget). */
  function notifyDrillActionCompleted() {
    if (!state.sourceDrillId || state.lane !== 'ACT' || state.status !== 'Closed') return;
    fetch(SHEETS_URL + '?action=update&tab=mock_drill&idCol=' + encodeURIComponent('Drill ID') + '&id=' + encodeURIComponent(state.sourceDrillId), {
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
        'RA Residual Likelihood': state.residualLikelihood || '',
        'RA Residual Consequence': state.residualConsequence || '',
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

    /* Rev.276 (Issam, voice, 2027-01-01) — this used to be a true
       fire-and-forget silent catch, same as notifySourceIncident's
       reasoning (a merely-informational cross-reference where nobody
       needs to know if it fails). That reasoning doesn't hold here —
       this is the one email that tells whoever raised the CAPA that
       the owner actually finished the work, and auditing every CAPA-
       lifecycle email end to end found that the server had NO handler
       at all for this action (every call silently failed as "Unknown
       POST action"). Now fixed server-side (notifyCapaCompleted() in
       google-apps-script.js) — and surfaced here too, same alert-on-
       failure pattern as notifyNewCapaOwner()/
       notifyClosureReadyForApproval_(), so a future regression like
       that one doesn't go unnoticed again. */
    fetch(SHEETS_URL, {
      method: 'POST',
      body: JSON.stringify({
        action: 'notifyCapaCompleted',
        capaId: capaId,
        ownerEmail: col('Owner Email'),
        ownerName: col('Owner'),
        approverEmail: col('Closure Approver Email'),
        approverName: col('Closure Approver'),
        severity: col('Severity'),
        description: col('Description'),
        creatorEmail: col('Created By Email'),
        initialEvidenceUrls: initialEvidenceUrls,
        progressEvidenceUrls: progressEvidenceUrls,
      }),
    })
      .then(function (r) { return r.json(); })
      .then(function (result) {
        if (!(result && result.status === 'ok')) {
          alert('The CAPA was marked Completed successfully, but the notification to whoever raised it did NOT send:\n\n' + ((result && result.message) || JSON.stringify(result)));
        }
      })
      .catch(function (err) {
        alert('The CAPA was marked Completed successfully, but could not reach the server to notify whoever raised it:\n\n' + err);
      });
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

  /* Point (Issam, voice, 2026-12-22/23) — closes the loop back to the
     PPE Issuance (Department/Bulk) log, same fire-and-forget reasoning
     and direct-write mechanism as notifySourceDrill()/notifySourceLotoAudit()
     above (the ppe_issuance_dept sheet is likewise this app's own,
     already-writable data — no separate escalations tab or upsert
     needed). Writes the durable "Action Reference" ppe-issuance.html's
     own escalateDeptSelected()/updateDeptButtons() read to show
     "✓ Escalated → ACT-…" and disable the button from firing twice. */
  function notifySourcePpeDept() {
    if (!state.sourcePpeDeptRecordId) return;
    fetch(SHEETS_URL + '?action=update&tab=ppe_issuance_dept&idCol=' + encodeURIComponent('Record ID') + '&id=' + encodeURIComponent(state.sourcePpeDeptRecordId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }

  /* Point (Issam, voice, 2026-12-22/23) — closes the loop back to the
     PPE Shoes Stock table, same fire-and-forget reasoning and direct-
     write mechanism as notifySourceDrill()/notifySourceLotoAudit() above
     (the ppe_shoes_stock sheet is likewise this app's own, already-
     writable data — no separate escalations tab or upsert needed).
     Writes the durable "Action Reference" ppe-issuance.html's own
     escalateStockSelected() reads to show "✓ Escalated → ACT-…" on
     that stock row and disable the button until the Action is closed
     and the reference cleared (see notifyPpeStockActionCompleted()
     below, mirroring the LOTO/Drill "closes when the Action closes"
     pattern — a low-stock flag should keep showing "escalated", not
     silently invite a second Action, until the first is actually
     resolved). */
  function notifySourcePpeStock() {
    if (!state.sourcePpeStockItemCode) return;
    fetch(SHEETS_URL + '?action=update&tab=ppe_shoes_stock&idCol=' + encodeURIComponent('Item Code') + '&id=' + encodeURIComponent(state.sourcePpeStockItemCode), {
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

  /* Rev.171 (Issam, voice, 2026-12-18) — mirrors
     notifySourceScaffoldInspection() exactly, for the new Vehicle Gate
     Pass register: writes the durable "Action Reference" back to the
     one gate-pass row that escalated it, so the register's own
     toolbar button can show its "✓ Escalated → ACT-…" state. Only
     fires on first save. */
  function notifySourceVehicleGatePass() {
    if (!state.sourceVehicleGatePassId) return;
    fetch(SHEETS_URL + '?action=update&tab=gate_pass&idCol=' + encodeURIComponent('Pass ID') + '&id=' + encodeURIComponent(state.sourceVehicleGatePassId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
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

  /* Rev.118 (Issam, voice, 2026-12-16) — mirrors notifySourceForkliftInspection()
     exactly, for the 4 routine checklists whose checklist-mobile.html
     "Save and Escalate to Action" hand-off had no matching code here at
     all (see the banner block and openFromX functions below for the
     same fix). Writes the durable "Action Reference" back to the one
     checklist entry that escalated it. Only fires on first save. */
  function notifySourceFireProtection() {
    if (!state.sourceFireProtectionId) return;
    fetch(SHEETS_URL + '?action=update&tab=fire_protection_systems&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceFireProtectionId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }
  function notifySourceEyewashShower() {
    if (!state.sourceEyewashShowerId) return;
    fetch(SHEETS_URL + '?action=update&tab=eyewash_shower_testing&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceEyewashShowerId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }
  function notifySourceMachineSafeguard() {
    if (!state.sourceMachineSafeguardId) return;
    fetch(SHEETS_URL + '?action=update&tab=machine_safeguarding&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceMachineSafeguardId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }
  function notifySourceCompressedGas() {
    if (!state.sourceCompressedGasId) return;
    fetch(SHEETS_URL + '?action=update&tab=compressed_gas_inspection&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceCompressedGasId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }
  function notifySourceEmergencyReadiness() {
    if (!state.sourceEmergencyReadinessId) return;
    fetch(SHEETS_URL + '?action=update&tab=emergency_readiness&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceEmergencyReadinessId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }
  function notifySourceFirePumpMobile() {
    if (!state.sourceFirePumpMobileId) return;
    fetch(SHEETS_URL + '?action=update&tab=fire_pump_log&idCol=' + encodeURIComponent('Log ID') + '&id=' + encodeURIComponent(state.sourceFirePumpMobileId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }
  function notifySourceAreaInspection() {
    if (!state.sourceAreaInspectionId) return;
    fetch(SHEETS_URL + '?action=update&tab=area_inspection&idCol=' + encodeURIComponent('Record ID') + '&id=' + encodeURIComponent(state.sourceAreaInspectionId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }
  function notifySourceVehiclePreuse() {
    if (!state.sourceVehiclePreuseId) return;
    fetch(SHEETS_URL + '?action=update&tab=vehicle_preuse_inspection&idCol=' + encodeURIComponent('Inspection ID') + '&id=' + encodeURIComponent(state.sourceVehiclePreuseId), {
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
  // Rev.123 (Issam, voice, 2026-12-17) — same pattern as Painting/Civil
  // Work/Pipeline just below: no Open/Closed Status column on the
  // Electrical Work Checklist either (only the computed Result field,
  // set by the checklist itself, not by an Action closing), so this
  // just stamps the Action Reference back onto the checklist record —
  // no notifyElectricalActionCompleted() companion needed.
  function notifySourceElectrical() {
    if (!state.sourceElectricalId) return;
    fetch(SHEETS_URL + '?action=update&tab=electrical_checklist&idCol=' + encodeURIComponent('Checklist ID') + '&id=' + encodeURIComponent(state.sourceElectricalId), {
      method: 'POST',
      body: JSON.stringify({ 'Action Reference': state.capaId }),
    }).catch(function () { /* silent, same reasoning as notifySourceIncident */ });
  }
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
     Status used to be overwritten to 'Closed' here, replacing whatever
     Planned/Overdue/Completed/"Completed – next due passed" state
     evaluateRound() had worked out for the round itself. Rev.170
     (Issam, voice, 2026-12-24): closing the Action should not touch
     the round's status at all — the round's own computed status is
     the real record of whether the surveillance was done, and the
     Action Reference (written once, on first save, by
     notifySourceOhSurveillance() above) is enough of a record that a
     follow-up was raised. So this function is now deliberately a
     no-op; it is left in place (and its call sites untouched) only so
     a future change has one place to make it, rather than hunting
     down every call site again. */
  function notifyOhSurveillanceActionCompleted() {
    return;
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
    /* Rev.122 — the auto-switch only ever applies at the moment of
       first save. Once a record exists as ACT-xxx (Type='Action'), it
       keeps that ID and lane for life, even if someone later edits it
       and the score happens to change — relabeling an already-live ID
       from ACT- to CAPA- after other pages/tabs may already hold a
       write-back reference to it (e.g. a checklist's "Action
       Reference" column) would silently break that cross-reference.
       See autoCapaSeverity_()'s own comment for the same reasoning. */
    var autoSev = isFirstSave ? autoCapaSeverity_() : null;
    if (autoSev) state.severity = autoSev;
    function afterAssignId(id) {
      state.capaId = id;
      var row = buildActionRow();
      if (autoSev) overlayAutoCapaFields_(row, autoSev);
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
            notifySourceCraneLifting();
            notifySourceCraneInspection();
            notifySourceFirstAidKit();
            notifySourceContractorCompliance();
            notifySourceOhSurveillance();
            notifySourceChemicalSds();
            notifySourceViolation();
            notifySourceForkliftInspection();
            notifySourceFireProtection();
            notifySourceEyewashShower();
            notifySourceMachineSafeguard();
            notifySourceCompressedGas();
            notifySourceEmergencyReadiness();
            notifySourceFirePumpMobile();
            notifySourceAreaInspection();
            notifySourceVehiclePreuse();
            notifySourceLotoJob();
            notifySourceHarness();
            notifySourceHotWork();
            notifySourceElectrical();
            notifySourcePainting();
            notifySourceCivilWork();
            notifySourcePipeline();
            notifySourceFireExtinguisherRound();
            notifySourceVehicleGatePass();
            notifySourcePpeDept();
            notifySourcePpeStock();
            notifyIncidentActionCompleted();
            notifyIncidentResidual();
            notifyLotoAuditActionCompleted();
            notifyDrillActionCompleted();
            notifyConfinedSpaceEntryActionCompleted();
            notifyHeatStressLogActionCompleted();
            notifyScaffoldInspectionActionCompleted();
            notifyFirePumpActionCompleted();
            notifyCraneLiftingActionCompleted();
            notifyCraneInspectionActionCompleted();
            notifyFirstAidKitActionCompleted();
            notifyContractorComplianceActionCompleted();
            notifyOhSurveillanceActionCompleted();
            notifyChemicalSdsActionCompleted();
            notifyForkliftInspectionActionCompleted();
            notifyLotoJobActionCompleted();
            notifyFireExtinguisherRoundActionCompleted();
            carryOverChecklistPhotos(state.capaId);
            carryOverDrillPhotos(state.capaId, state.sourceDrillId);
            /* Rev.122 (Issam, voice, 2026-12-17) — "once you specify
               the owner and confirm the action... should be sent to
               the concerned person": a full CAPA already emails its
               owner on first save (notifyNewCapaOwner(), nested in
               persist() above); a plain Action never did. Fixed here —
               an auto-switched record gets the CAPA-style email
               (genuinely a CAPA now), a genuine Action gets its own. */
            /* Rev.2026-12-22 (Issam, voice) — the owner email now needs
               a carried-over Observation photo's URL in its own
               evidenceUrls payload (see carryOverObservationPhoto()'s
               doc comment below), so it can no longer fire in the same
               tick the carry-over merely starts — it waits for
               carryOverObservationPhoto's done callback instead
               (fires immediately, same as before, when there's no
               sourceObservationCaseId to carry a photo from at all). */
            carryOverObservationPhoto(state.capaId, state.sourceObservationCaseId, function () {
              if (autoSev) {
                state.lane = 'CAPA';
                notifyAutoCapaOwner_();
              } else {
                notifyNewActionOwner_();
              }
            });
            if (autoSev) {
              alert(state.capaId + ' saved as a CAPA — this scored ' + autoSev.key + ' (' + state.score + '), so it needs root cause analysis and an approved corrective action plan, not just a plain Action. No extra approval was needed to raise it; continue it anytime from "Continue a CAPA."');
            } else {
              alert(state.capaId + ' saved.');
            }
            closeWizard();
            if (global.reloadLive) reloadLive();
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
      nextId(afterAssignId, autoSev ? 'CAPA' : 'ACT');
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
            notifyDrillActionCompleted();
            notifyConfinedSpaceEntryActionCompleted();
            notifyHeatStressLogActionCompleted();
            notifyScaffoldInspectionActionCompleted();
            notifyFirePumpActionCompleted();
            notifyCraneLiftingActionCompleted();
            notifyCraneInspectionActionCompleted();
            notifyFirstAidKitActionCompleted();
            notifyContractorComplianceActionCompleted();
            notifyOhSurveillanceActionCompleted();
            notifyChemicalSdsActionCompleted();
            notifyForkliftInspectionActionCompleted();
            notifyLotoJobActionCompleted();
            notifyFireExtinguisherRoundActionCompleted();
            alert(state.capaId + ' saved.');
            closeWizard();
            if (global.reloadLive) reloadLive();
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
  function persist(finishing, isOwnerHandoff) {
    if (saving) return;
    saving = true;
    setButtonsSaving(true);
    var wasFirstSave = false;
    /* Rev.233 (Issam, voice, 2026-12-29) — Rev.231's sendApprovalEmailNow
       (emailed the Safety Manager when the PLAN was saved) is reverted:
       approval now happens at F-04 closure, not here — see
       submitVerification()/notifyClosureReadyForApproval_() below. */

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
          if (state.initialEvidenceFiles.length) uploadInitialEvidence(notifyNewCapaOwner);
          else notifyNewCapaOwner();
        } else if (state.initialEvidenceFiles.length) {
          uploadInitialEvidence(); /* not the first save — no owner-notification tied to this one */
        }
        if (finishing) {
          alert(state.capaId + ' saved as finished (all 4 steps complete). Implementation tracking (ML-01) and Effectiveness Verification (F-04) are now available via "Continue an Existing CAPA".');
        } else if (isOwnerHandoff) {
          alert(state.capaId + ' saved — Step 1 (Intake) recorded. Containment, RCA and the Corrective Action Plan are the Owner\'s to fill in — ' + (state.caOwner || 'the assigned owner') + ' has been notified and can pick it up via "Continue an Existing CAPA".');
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
          creatorEmail: state.createdByEmail,
          description: state.description,
          severity: state.severity ? displaySeverityLabel_(state.severity.key) : '',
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

    /* Uploads every pending Step 1 evidence file (there can be several)
       using the same mechanism already built for ML-01 evidence, one
       at a time — sequential, not parallel, to avoid hammering the
       Drive-upload endpoint with a burst of simultaneous requests.
       Once all succeed, writes the FULL combined list (whatever was
       already attached, plus the newly uploaded ones) to the sheet in
       a single update — never overwrites earlier evidence, only adds
       to it. Needs a real CAPA ID first, which doesn't exist until
       after the first successful save, so this always runs AFTER
       doWrite() succeeds, never before or during it. Takes an optional
       callback, run once the sheet update completes (or immediately,
       if nothing actually uploaded) — used to sequence the owner
       notification after evidence, not before. */
    function uploadInitialEvidence(cb) {
      var pending = state.initialEvidenceFiles.slice();
      var newUrls = [];

      function next() {
        if (!pending.length) {
          if (newUrls.length) {
            state.initialEvidenceUrls = state.initialEvidenceUrls.concat(newUrls);
            state.initialEvidenceFiles = [];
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

    doWrite();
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

  /* Rev.285 (Issam, voice, 2027-01-01) — found the real cause of the
     garbled "Continue ACT-2027-001" screenshot: injectStyles() is
     called from openNew()/openPicker() and (buried inside it, at its
     own top) openImplementationPanel() — but action-register.html's
     "Continue Selected" button calls CAPA_WIZARD.resume (= this
     function) DIRECTLY, and resumeById() itself never called
     injectStyles() anywhere in its own body. The whole '#capa-wiz-
     styles' sheet — every .cw-field/.cw-hdr/.cw-body/modal-overlay
     rule — was simply never added to <head> on a fresh page load
     where Continue is the very first wizard interaction (exactly what
     raising ACT-2027-001 and immediately continuing it does). What
     DID still look "boxed" in the screenshot (the risk-rating selects,
     the textarea, the date input) was only the browser's own native
     default control styling plus a couple of inline style="..."
     banners — never the wizard's actual stylesheet, which wasn't
     there at all. The CAPA-Implementation-panel resume path happened
     to work by accident, since openImplementationPanel() calls
     injectStyles() near its own top; the plain ACT-lane path (straight
     through render()) had no such call anywhere in its chain. Fixed by
     calling it here too — injectStyles() already guards against
     double-injection, so this is harmless even when something earlier
     on the page already added the sheet. */
  function resumeById(id, data) {
    injectStyles();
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
    state.closureApprover = col('Closure Approver');
    state.closureApproverEmail = col('Closure Approver Email');
    state.closureApprovalRequested = col('Closure Approval Requested') === 'Yes';
    state.status = col('Status') || 'Open';
    state.sourceIncidentId = col('Source Incident ID');
    state.sourceObservationCaseId = col('Source Observation Case ID');
    state.sourceDrillId = col('Source Drill ID');
    state.sourcePpeDeptRecordId = col('Source PPE Dept Record ID');
    state.sourcePpeStockItemCode = col('Source PPE Stock Item Code');
    state.sourceLotoAuditId = col('Source LOTO Audit ID');
    state.sourceConfinedSpaceEntryId = col('Source Confined Space Entry ID');
    state.sourceHeatStressLogId = col('Source Heat Stress Log ID');
    state.sourceScaffoldInspectionId = col('Source Scaffold Inspection ID');
    state.sourceFirePumpLogId = col('Source Fire Pump Log ID');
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
    state.sourceElectricalId = col('Source Electrical Checklist ID');
    state.sourcePaintingId = col('Source Painting Checklist ID');
    state.sourceCivilWorkId = col('Source Civil Work Checklist ID');
    state.sourcePipelineId = col('Source Pipeline Checklist ID');
    state.sourcePatrolId = col('Source Patrol ID');
    state.sourceFireProtectionId = col('Source Fire Protection ID');
    state.sourceEyewashShowerId = col('Source Eyewash Shower ID');
    state.sourceMachineSafeguardId = col('Source Machine Safeguard ID');
    state.sourceCompressedGasId = col('Source Compressed Gas ID');
    state.sourceEmergencyReadinessId = col('Source Emergency Readiness ID');
    state.sourceFirePumpMobileId = col('Source Fire Pump Mobile ID');
    state.sourceAreaInspectionId = col('Source Area Inspection ID');
    state.sourceVehiclePreuseId = col('Source Vehicle Preuse ID');
    state.sourceFireExtinguisherRoundId = col('Source Fire Extinguisher Round ID'); /* Rev.237 */
    state.sourceVehicleGatePassId = col('Source Vehicle Gate Pass ID'); /* Rev.237 */
    state.residualLevel = col('RA Residual Level');
    state.residualComment = col('RA Residual Comment');
    state.residualLikelihood = col('RA Residual Likelihood');
    state.residualConsequence = col('RA Residual Consequence');
    state.autoEscalatedFromAction = col('Auto-Escalated From Action') === 'Yes'; /* Rev.122 */
    /* Rev.275 (Issam, voice, 2027-01-01) — every Action now works this
       way, not just Critical ones: the Owner logs it as done, the named
       Closure Approver (state.closureApprover/closureApproverEmail,
       restored just above) confirms and records the residual risk. See
       submitActionProgressAndClose() and confirmActionClosure() below.
       Column requirement unchanged: 'Pending Closure Confirmation'
       (Yes / blank) on the live CAPA/Action register sheet. */
    state.pendingClosureConfirmation = col('Pending Closure Confirmation') === 'Yes';
    state.downgradeOpen = false;
    state.downgradeReasonDraft = '';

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

  /* Rev.263 (Issam, voice, 2026-12-31) — same "issuer should be known"
     fix as idBannerHTML() above, for the Owner's own Implementation &
     Closure screen (the one place the Owner actually spends most of
     their time — the 4-step wizard's own banner never shows here,
     this panel has its own separate header). */
  function implShell(capaId, status, severity, bodyHtml, createdByName) {
    var statusColor = { 'Open': '#B71C1C', 'In Progress': '#E65100', 'Completed': '#1565C0', 'Closed': '#1B5E20' }[status] || '#4b5563';
    var raisedBy = createdByName ? (' &nbsp;·&nbsp; Raised by: <strong>' + esc(createdByName) + '</strong>') : '';
    return '<div id="capa-wiz-wrap"><div id="capa-wiz-box">'
      + '<div class="cw-hdr"><h3>Implementation &amp; Closure — ' + esc(capaId) + '</h3>'
      + '<div style="font-size:11px;opacity:.75">Severity: ' + esc(severity || '—') + ' &nbsp;·&nbsp; '
      + '<span style="background:' + statusColor + ';padding:2px 9px;border-radius:8px;font-weight:700">' + esc(status) + '</span>' + raisedBy + '</div></div>'
      + '<div class="cw-body" id="cw-impl-body">' + bodyHtml + '</div>'
      + '<div class="cw-footer"><span></span><button class="cw-btn ghost" id="cw-close">Close</button></div>'
      + '</div></div>';
  }

  function openImplementationPanel(capaId, headers, row) {
    injectStyles();
    function col(name) { var i = headers.indexOf(name); return i >= 0 ? String(row[i] || '') : ''; }
    var status = col('Status') || 'Open';
    var severity = col('Severity');
    var createdByName = col('Created By Name');

    var mount = document.getElementById('capa-wizard-mount');
    mount.innerHTML = implShell(capaId, status, severity, '<div class="cw-blocked">Loading progress log…</div>', createdByName);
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

  /* Rev.235 (Issam, voice, 2026-12-29) — "once you return back to the
     CAPA, you find that there is no details, the record are not
     there": once "Finish & Save" (Definition Complete) is clicked,
     reopening a CAPA routes straight into this Implementation &
     Closure panel — which, until now, showed only the progress log
     and the F-04 closure form. Everything actually DEFINED about the
     CAPA across the 4-step raise wizard (description, containment,
     root cause, corrective action, due date, closure approver…) is
     written to the sheet correctly, but was never read back and shown
     here — so it looked like the record had vanished, when it was
     really just never displayed on this screen. This read-only
     summary fixes that; it is never editable here (that stays in the
     4-step wizard, which this panel is never routed back to once
     Definition Complete='Yes' — see resumeById() above). */
  function capaDetailsSummaryHtml_(col) {
    /* Rev.273 (Issam, voice, 2026-12-31) — the Rev.268 fix scoped the
       page's dark row-striping CSS away from this table, but to make
       absolutely sure nothing else on the page can paint these cells
       dark again, each <td> now sets its own white background directly
       (with !important, so no external rule — however it's scoped —
       can win over it), on top of the container's own white background
       below. "No need to make the background dark" either way now. */
    function row_(label, value) {
      if (!value) return '';
      return '<tr><td style="padding:4px 10px 4px 0;font-size:10.5px;font-weight:700;color:#7a869a;white-space:nowrap;vertical-align:top;background:#ffffff !important">' + esc(label) + '</td>'
        + '<td style="padding:4px 0;font-size:12px;color:#1B2A4A;white-space:pre-wrap;background:#ffffff !important">' + esc(value) + '</td></tr>';
    }
    var rcaMethod = col('RCA Method');
    var rows = [
      row_('Description', col('Description')),
      row_('Source', col('Source')),
      row_('Owner', col('Owner') + (col('Owner Email') ? ' (' + col('Owner Email') + ')' : '')),
      row_('Severity / Score', [col('Severity'), col('Risk Score')].filter(function (v) { return v; }).join(' — ')),
      row_('Immediate action', col('Immediate Action')),
      row_('Containment date', col('Containment Date')),
      row_('RCA method', rcaMethod),
      row_('Root cause', col('Root Cause')),
      row_('Immediate cause', col('Immediate Cause')),
      row_('System contributor', col('System Contributor')),
      row_('Corrective action', col('Corrective Action')),
      row_('Due date', col('Due Date')),
      row_('Closure approver', col('Closure Approver') + (col('Closure Approver Email') ? ' (' + col('Closure Approver Email') + ')' : '')),
    ].join('');
    return '<div style="margin-bottom:16px;padding:12px 14px;background:#ffffff;border:1px solid #eef1f6;border-radius:8px">'
      + '<div style="font-size:11px;font-weight:700;color:#1B2A4A;margin-bottom:8px;text-transform:uppercase;letter-spacing:.03em">CAPA details</div>'
      + '<table style="border-collapse:collapse;width:100%">' + rows + '</table>'
      + '</div>';
  }
  function renderImplBody(capaId, headers, row, entries) {
    function col(name) { var i = headers.indexOf(name); return i >= 0 ? String(row[i] || '') : ''; }
    var status = col('Status') || 'Open';
    var body = document.getElementById('cw-impl-body');
    if (!body) return;

    var detailsSummary = capaDetailsSummaryHtml_(col);

    var feed = entries.length
      ? entries.map(function (e) {
          return '<div style="border-left:3px solid #C9A84C;padding:8px 12px;margin-bottom:8px;background:#f9fafb;border-radius:0 6px 6px 0">'
            + '<div style="font-size:10.5px;color:#7a869a">' + esc(e.date) + ' · ' + esc(e.by) + (e.change ? ' · <strong>' + esc(e.change) + '</strong>' : '') + '</div>'
            /* Rev.271 — this div had no explicit text color, so on a
               dark page theme it could inherit a light/white color and
               become unreadable against this card's light background
               (same family of bug as the CAPA-details table fix). Give
               it the same dark navy used throughout this panel. */
            + '<div style="font-size:12px;margin-top:3px;color:#1B2A4A">' + esc(e.note) + '</div>'
            + (e.photo ? '<a href="' + esc(e.photo) + '" target="_blank" style="font-size:11px;color:#1565C0">📎 View attached evidence</a>' : '')
            + '</div>';
        }).join('')
      : '<div class="cw-hint" style="margin-bottom:12px">No progress entries yet.</div>';

    /* Rev. (Issam, voice, 2026-12-30) — progress on a raised CAPA
       (logging updates, reverting a premature Completed) is the named
       Owner's to do, not anyone with editor rights — same change as
       Steps 2-4 of the wizard itself (isOwnerOrAdmin_()).
       Rev.265 (Issam, voice, 2026-12-31) — F-04 Effectiveness
       Verification & Closure used to be its own separate
       Admin/Super-Admin-tier check (canClose()), deliberately distinct
       from the Owner's own progress. "The form related to the approval
       form, it will not be available just only by the Super Admin or
       by the approver by himself" — a plain Admin account no longer
       gets that bypass either: the WHOLE F-04 form (not just the final
       Confirm Closure click, see the Rev.233 branch just below) is now
       gated by isClosureApprover_(), same named-approver-or-Super-Admin
       check used everywhere else closure is decided. */
    var ownerOrAdmin = isOwnerOrAdmin_(col('Owner Email'));
    var ownerName = col('Owner') || 'the assigned Owner';
    var addForm = '';
    if (ownerOrAdmin && status !== 'Closed') {
      /* Rev.271 (Issam, voice, 2026-12-31) — "once I add any progress
         text, status in progress will be [automatic]... the button
         should be Log and Mark Completed, not in progress": logging
         ANY update (even "Log Update Only") now auto-flips Open ->
         In Progress itself (see submitProgress()), so there's no longer
         a separate "Mark In Progress" step to offer here — the one
         primary button only ever needs to offer the NEXT real
         milestone, which is Completed. */
      var nextAction = (status === 'Open' || status === 'In Progress') ? 'Completed' : null;
      addForm = '<div class="cw-field"><label>Add progress update</label>'
        + '<textarea id="impl-note" placeholder="What was done since the last update"></textarea></div>'
        + '<div class="cw-field"><label>Evidence file (optional)</label>'
        + '<input type="file" id="impl-photo" accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation">'
        /* Rev.269 (Issam, voice, 2026-12-31) — "when I choose a file...
           it's not showed that there is one file already selected" —
           same gap Step 1's evidenceFieldHTML() already solves there
           (see its own comment): the browser's native file input gives
           no obvious confirmation once a file is picked. This mirrors
           that fix for the progress-update form's own evidence input —
           an explicit "📎 filename — ready to upload" line, wired below. */
        + '<div class="cw-hint" id="impl-photo-name" style="margin-top:4px"></div>'
        + '<div class="cw-hint">Photo, PDF, Word, Excel, or PowerPoint — whatever the actual evidence is.</div></div>'
        + '<div style="display:flex;gap:8px;flex-wrap:wrap">'
        + '<button class="cw-btn ghost" id="impl-log-only">Log Update Only</button>'
        + (nextAction ? '<button class="cw-btn primary" id="impl-advance" data-next="' + nextAction + '">Log &amp; Mark ' + nextAction + '</button>' : '')
        + '</div>';
    } else if (status !== 'Closed') {
      addForm = '<div class="cw-hint">Only ' + esc(ownerName) + ' or a Super Admin can log progress updates on this CAPA.</div>';
    }

    var closureForm = '';
    /* Rev.233 (Issam, voice, 2026-12-29; every severity per Rev.265) —
       a CAPA whose F-04 verification already passed (submitVerification()
       set 'Pending Closure Confirmation'='Yes', Status stays
       'Completed' rather than jumping to 'Closed') waits here for the
       named Closure Approver, not for anyone with canClose(). See
       isClosureApprover_()/confirmCapaClosure_(). */
    var pendingClosureConfirmation = col('Pending Closure Confirmation') === 'Yes';
    if (status === 'Completed' && pendingClosureConfirmation) {
      var closureApproverName = col('Closure Approver') || 'the named closure approver';
      closureForm += '<div class="cw-sev-banner major" style="margin-top:16px">'
        + 'Verified effective (' + esc(col('Verification Date')) + ' by ' + esc(col('Verified By')) + ') — awaiting <strong>' + esc(closureApproverName) + '</strong>\'s approval to close.'
        + '</div>';
      if (isClosureApprover_(col('Closure Approver Email'))) {
        closureForm += '<div style="margin-top:12px"><button class="cw-btn primary" id="cw-confirm-closure-btn">Confirm Closure</button></div>';
      } else {
        closureForm += '<div class="cw-hint" style="margin-top:8px">Only ' + esc(closureApproverName) + ' or a Super Admin can confirm this closure.</div>';
      }
      if (ownerOrAdmin) {
        closureForm += '<div style="margin-top:22px;padding-top:16px;border-top:1px solid #eef1f6">'
          + '<div class="cw-field"><label>Not actually finished? Revert to In Progress</label>'
          + '<textarea id="impl-revert-reason" placeholder="Why this isn\'t actually done yet — this is logged automatically"></textarea></div>'
          + '<button class="cw-btn ghost" id="impl-revert-btn">↩ Revert to In Progress</button>'
          + '</div>';
      }
    } else if (status === 'Completed') {
      if (ownerOrAdmin) {
        closureForm += '<div style="margin-top:22px;padding-top:16px;border-top:1px solid #eef1f6">'
          + '<div class="cw-field"><label>Not actually finished? Revert to In Progress</label>'
          + '<textarea id="impl-revert-reason" placeholder="Why this isn\'t actually done yet — this is logged automatically"></textarea></div>'
          + '<button class="cw-btn ghost" id="impl-revert-btn">↩ Revert to In Progress</button>'
          + '</div>';
      }
      /* Rev.265 (Issam, voice, 2026-12-31) — this used to be canClose()
         (any plain Admin or Super Admin). Now it's the SAME named
         Closure Approver (or Super Admin) who confirms closure further
         below — one person owns verification through closure for every
         CAPA, not an open Admin tier. */
      var closureApproverForVerify = isClosureApprover_(col('Closure Approver Email'));
      if (closureApproverForVerify) {
        /* Point (2026-12-20) — RA Residual Risk Rating, required before
           ANY CAPA can actually close (result='Yes'), not only
           incident-linked ones. A result of 'No' (reopen) never needs
           it since the CAPA doesn't close. */
        var residualSection = residualFieldHTML_('impl', col('RA Residual Likelihood'), col('RA Residual Consequence'), col('RA Residual Comment'));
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
          + '<div class="cw-hint">A "No" reopens the CAPA rather than closing it — recurrence within 12 months per proc-c10.html also reopens a closed CAPA, though that check is not yet automated here. A "Yes" does not close immediately — it waits for the named Closure Approver\'s confirmation.</div>'
          + '</div>';
      }
      if (!ownerOrAdmin && !closureApproverForVerify) {
        var pendingApproverName = col('Closure Approver') || 'the named Closure Approver';
        closureForm = '<div class="cw-hint" style="margin-top:16px">Marked Completed — awaiting ' + esc(pendingApproverName) + ' or a Super Admin to verify effectiveness before it can be closed.</div>';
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

    body.innerHTML = detailsSummary + feed + addForm + closureForm;

    var logOnlyBtn = document.getElementById('impl-log-only');
    if (logOnlyBtn) logOnlyBtn.addEventListener('click', function () { submitProgress(capaId, headers, row, null); });
    var advanceBtn = document.getElementById('impl-advance');
    if (advanceBtn) advanceBtn.addEventListener('click', function () { submitProgress(capaId, headers, row, advanceBtn.getAttribute('data-next'), entries); });
    /* Rev.269 — confirm the chosen evidence file by name, same as Step 1. */
    var photoInput = document.getElementById('impl-photo');
    var photoNameEl = document.getElementById('impl-photo-name');
    if (photoInput && photoNameEl) photoInput.addEventListener('change', function () {
      var f = photoInput.files && photoInput.files[0];
      photoNameEl.textContent = f ? ('📎 ' + f.name + ' — ready to upload') : '';
    });
    wireResidualCompare_('impl', col('Risk Score')); /* Point (2026-12-20) — live residual-vs-starting-score comparison */
    var verifySubmit = document.getElementById('impl-verify-submit');
    if (verifySubmit) verifySubmit.addEventListener('click', function () { submitVerification(capaId, headers, row); });
    var revertBtn = document.getElementById('impl-revert-btn');
    if (revertBtn) revertBtn.addEventListener('click', function () { submitRevert(capaId); });
    var reopenBtn = document.getElementById('impl-reopen-btn');
    if (reopenBtn) reopenBtn.addEventListener('click', function () { submitReopen(capaId); });
    var confirmClosureBtn = document.getElementById('cw-confirm-closure-btn');
    if (confirmClosureBtn) confirmClosureBtn.addEventListener('click', function () { confirmCapaClosure_(capaId, headers, row); });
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
  /* Point (Issam, voice, 2026-12-20) — "whatever document that is, or
     let's say whatever photo picked from the checklist, that one
     should be moved to the action related on the action register":
     mirrors carryOverObservationPhoto() just below, but for every
     checklist type checklist-mobile.html itself owns. Unlike an
     Observation's photos (fetched via the separate getObsPhotos Apps
     Script action, since those live in Drive), a checklist's photos
     already sit directly in its own sheet row's 'Photo Evidence' cell
     — as a JSON array of data URLs (checklist-mobile.html's
     photoArrayToCell_()), or, for a record saved before that Rev, one
     bare data-URL string (photoEvidenceToArray_() below reads both).
     Only covers the checklist types checklist-mobile.html itself owns
     (CHECKLIST_PHOTO_SOURCES_); a checklist escalated from a different
     mobile page (Patrol, Fire Pump, Area Inspection, Vehicle Pre-Use,
     Mock Drill, LOTO Audit, Heat Stress, Contractor Compliance, OH
     Surveillance, Chemical SDS — each already has its own separate
     escalation/photo story, untouched here) isn't in this map and is
     silently skipped, same as carryOverObservationPhoto() silently
     no-ops with no sourceObservationCaseId. */
  var CHECKLIST_PHOTO_SOURCES_ = [
    { stateKey: 'sourceHotWorkId', tabKey: 'hotwork_checklist', idCol: 'Record ID' },
    { stateKey: 'sourceElectricalId', tabKey: 'electrical_checklist', idCol: 'Checklist ID' },
    { stateKey: 'sourcePaintingId', tabKey: 'painting_checklist', idCol: 'Checklist ID' },
    { stateKey: 'sourceCivilWorkId', tabKey: 'civil_work_checklist', idCol: 'Checklist ID' },
    { stateKey: 'sourcePipelineId', tabKey: 'pipeline_checklist', idCol: 'Checklist ID' },
    { stateKey: 'sourceCraneInspectionId', tabKey: 'crane_checklist', idCol: 'Inspection ID' },
    { stateKey: 'sourceScaffoldInspectionId', tabKey: 'scaffold_inspection', idCol: 'Inspection ID' },
    { stateKey: 'sourceHarnessId', tabKey: 'harness_fall_protection', idCol: 'Inspection ID' },
    { stateKey: 'sourceLotoJobId', tabKey: 'loto_register', idCol: 'LOTO ID' },
    { stateKey: 'sourceConfinedSpaceEntryId', tabKey: 'cs_entry', idCol: 'Entry ID' },
    { stateKey: 'sourceFireProtectionId', tabKey: 'fire_protection_systems', idCol: 'Inspection ID' },
    { stateKey: 'sourceEyewashShowerId', tabKey: 'eyewash_shower_testing', idCol: 'Inspection ID' },
    { stateKey: 'sourceMachineSafeguardId', tabKey: 'machine_safeguarding', idCol: 'Inspection ID' },
    { stateKey: 'sourceCompressedGasId', tabKey: 'compressed_gas_inspection', idCol: 'Inspection ID' },
    { stateKey: 'sourceForkliftInspectionId', tabKey: 'forklift_inspection', idCol: 'Inspection ID' },
    { stateKey: 'sourceFirstAidKitId', tabKey: 'fak_inspection', idCol: 'Entry ID' },
    { stateKey: 'sourceEmergencyReadinessId', tabKey: 'emergency_readiness', idCol: 'Inspection ID' },
    { stateKey: 'sourceViolationId', tabKey: 'hse_violations', idCol: 'Violation Ref' },
  ];
  /* Same two on-disk shapes checklist-mobile.html's own
     photoEvidenceToArray_() reads — kept in sync by hand since these
     are two separate pages with no shared module between them. */
  function photoEvidenceToArray_(raw) {
    if (!raw) return [];
    if (typeof raw === 'string' && raw.charAt(0) === '[') {
      try { var arr = JSON.parse(raw); return Array.isArray(arr) ? arr : []; } catch (e) { /* fall through to legacy */ }
    }
    return [raw];
  }
  function carryOverChecklistPhotos(capaId) {
    var src = null;
    for (var i = 0; i < CHECKLIST_PHOTO_SOURCES_.length; i++) {
      if (state[CHECKLIST_PHOTO_SOURCES_[i].stateKey]) { src = CHECKLIST_PHOTO_SOURCES_[i]; break; }
    }
    if (!src) return;
    var recordId = state[src.stateKey];
    fetch(SHEETS_URL + '?tab=' + src.tabKey + '&action=read')
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data || !data.headers || !data.rows) return;
        var idIdx = data.headers.indexOf(src.idCol);
        var photoIdx = data.headers.indexOf('Photo Evidence');
        if (idIdx < 0 || photoIdx < 0) return;
        var row = null;
        for (var r = 0; r < data.rows.length; r++) {
          if (String(data.rows[r][idIdx]) === String(recordId)) { row = data.rows[r]; break; }
        }
        if (!row) return;
        var urls = photoEvidenceToArray_(row[photoIdx]);
        urls.forEach(function (dataUrl, i) {
          fetch(dataUrl)
            .then(function (res) { return res.blob(); })
            .then(function (blob) {
              var file = new File([blob], recordId + '-photo' + (i + 1) + '.jpg', { type: blob.type || 'image/jpeg' });
              uploadEvidence(file, capaId, function (evidenceLink) {
                if (!evidenceLink) return; /* upload failed — nothing worth logging; the person can still attach it manually later */
                var logRow = {
                  'Log ID': 'LOG-' + capaId + '-' + Date.now() + '-' + i,
                  'CAPA ID': capaId,
                  'Date': new Date().toISOString().split('T')[0],
                  'Note': 'Photo automatically carried over from source checklist ' + recordId + '.',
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
      .catch(function () { /* silent — a missing/unreachable source checklist row is not worth surfacing an error for */ });
  }

  /* Point (Issam, voice, 2026-12-22) — "there is no photo link, as
     well as what is existing on the CAPA email... the evidence
     attached, you get my idea." This carry-over only ever logged the
     carried photo into the Implementation Log's own 'Photo URL' cell
     — it never reached state.initialEvidenceUrls, the array
     notifyNewActionOwner_() actually reads for its evidenceUrls
     payload (see that function above). So the owner email's "Evidence
     attached" block was always empty for a photo that arrived this
     way, even though the record itself shows the photo fine. Fixed by
     (1) pushing each uploaded evidenceLink onto
     state.initialEvidenceUrls too, and (2) accepting an optional done
     callback so the caller (persistAction's save handler) can hold
     off sending the owner email until every carried photo has
     actually finished uploading, instead of firing the email in the
     same tick the upload merely starts. */
  function carryOverObservationPhoto(capaId, sourceCaseId, done) {
    done = done || function () {};
    if (!sourceCaseId) { done(); return; }
    fetch(SHEETS_URL + '?action=getObsPhotos&caseId=' + encodeURIComponent(sourceCaseId))
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data || data.error || !data.photos || !data.photos.length) { done(); return; }
        var toUpload = data.photos.filter(function (p) { return p.dataUrl; });
        if (!toUpload.length) { done(); return; }
        var remaining = toUpload.length;
        function oneDone() { remaining--; if (remaining <= 0) done(); }
        toUpload.forEach(function (p) {
          fetch(p.dataUrl)
            .then(function (res) { return res.blob(); })
            .then(function (blob) {
              var file = new File([blob], p.fileName || (sourceCaseId + '-photo.jpg'), { type: blob.type || 'image/jpeg' });
              uploadEvidence(file, capaId, function (evidenceLink) {
                if (!evidenceLink) { oneDone(); return; } /* upload failed — nothing worth logging; the person can still attach it manually later */
                state.initialEvidenceUrls.push(evidenceLink);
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
                  .catch(function () { /* silent — the Action itself is already saved; a missed auto-log entry isn't worth alarming over */ })
                  .then(oneDone, oneDone);
              });
            })
            .catch(function () { oneDone(); /* silent — same reasoning as above */ });
        });
      })
      .catch(function () { done(); /* silent — a missing/unreachable source photo is not worth surfacing an error for */ });
  }

  /* Point (Issam, voice, 2026-12-23) — "the photos on the mock drill
     can be conveyed on the Action... whatever photos is not defined
     on the list of photos on the form itself, it should not be
     considered." Carries over only the drill's REAL uploaded photos
     (mock-drill-register.html's own 📷 Photos grid — listFiles against
     the drill's own Drill ID), each with its own comment and date
     intact — never the legacy free-text "Photos" log field (removed
     from that form already, and never read here either way), so a
     stale typed entry with no real file behind it can never show up
     as a phantom photo on the Action. Re-fetches each file's bytes
     through the existing getPtwAttachmentFile route (fully generic —
     reads any Drive file by ID, not PTW-specific despite its name) and
     re-uploads through the same uploadFilePicker action every other
     photo on this portal goes through, onto the new Action's own
     docId — carrying the caption (revNote) and date along via the
     Rev.2026-12-23 caption/capturedAt params. Fire-and-forget per
     file; done() fires once every file has settled either way. */
  function carryOverDrillPhotos(capaId, sourceDrillId, done) {
    done = done || function () {};
    // Diagnostic logging (2026-12-24) — this whole carry-over is
    // fire-and-forget by design (a failed photo copy shouldn't block
    // the Action save or alert the user), but entirely silent made it
    // impossible to tell "nothing to carry over" from "something
    // failed" when Issam reported no photo showing up on the Action.
    // These console.warn calls change nothing about behavior — open
    // DevTools Console during an escalate+save to see which stage, if
    // any, is failing.
    console.log('carryOverDrillPhotos: capaId=' + capaId + ' sourceDrillId=' + sourceDrillId);
    if (!sourceDrillId) { console.warn('carryOverDrillPhotos: no sourceDrillId — nothing to carry over'); done(); return; }
    fetch(SHEETS_URL + '?action=listFiles&docId=' + encodeURIComponent(sourceDrillId))
      .then(function (r) { return r.json(); })
      .then(function (res) {
        var files = (res && res.files) || [];
        console.log('carryOverDrillPhotos: listFiles returned ' + files.length + ' file(s) for docId=' + sourceDrillId, res);
        if (!files.length) { done(); return; }
        var remaining = files.length;
        function oneDone() { remaining--; if (remaining <= 0) done(); }
        files.forEach(function (f) {
          fetch(SHEETS_URL + '?action=getPtwAttachmentFile&fileId=' + encodeURIComponent(f.fileId))
            .then(function (r) { return r.json(); })
            .then(function (fileRes) {
              if (!fileRes || fileRes.status !== 'ok' || !fileRes.dataBase64) {
                console.warn('carryOverDrillPhotos: getPtwAttachmentFile failed for fileId=' + f.fileId, fileRes);
                oneDone(); return;
              }
              fetch(SHEETS_URL, {
                method: 'POST',
                body: JSON.stringify({
                  action: 'uploadFilePicker', docId: capaId, username: currentUserName(),
                  fileName: fileRes.fileName || f.fileName || 'drill-photo.jpg',
                  mimeType: fileRes.mimeType || f.mimeType || 'image/jpeg',
                  b64: fileRes.dataBase64,
                  caption: f.revNote || '', capturedAt: f.date || f.uploadedDate || '',
                }),
              }).then(function (r) { return r.json(); })
                .then(function (upRes) {
                  console.log('carryOverDrillPhotos: uploadFilePicker result for ' + f.fileId, upRes);
                  // Fix (2026-12-24) — the upload itself was always
                  // succeeding (confirmed live: ok:true, a real
                  // webViewLink, filed correctly under the new
                  // capaId), but nothing ever showed it anywhere on the
                  // Action. carryOverObservationPhoto/
                  // carryOverChecklistPhotos (the two proven-working
                  // precedents right above) don't stop at the raw
                  // upload either — they (1) push the link into
                  // state.initialEvidenceUrls, the array the Action's
                  // own "Evidence" section actually renders from, and
                  // (2) write a capa_log row so it also shows as a
                  // Progress Update entry with its photo attached. This
                  // was missing both steps, so the photo was filed on
                  // the server with nowhere for the UI to find it.
                  if (!upRes || !upRes.ok || !upRes.webViewLink) return;
                  state.initialEvidenceUrls.push(upRes.webViewLink);
                  var logRow = {
                    'Log ID': 'LOG-' + capaId + '-' + Date.now() + '-' + f.fileId,
                    'CAPA ID': capaId,
                    'Date': new Date().toISOString().split('T')[0],
                    'Note': 'Photo automatically carried over from source Mock Drill ' + sourceDrillId + '.',
                    'Photo URL': upRes.webViewLink,
                    'Logged By': currentUserName(),
                    'Status Change': '',
                  };
                  return fetch(SHEETS_URL + '?action=write&tab=' + LOG_TAB, { method: 'POST', body: JSON.stringify([logRow]) })
                    .catch(function (err) { console.warn('carryOverDrillPhotos: capa_log write failed for fileId=' + f.fileId, err); });
                })
                .catch(function (err) { console.warn('carryOverDrillPhotos: uploadFilePicker POST failed for fileId=' + f.fileId, err); })
                .then(oneDone, oneDone);
            })
            .catch(function (err) { console.warn('carryOverDrillPhotos: getPtwAttachmentFile request failed for fileId=' + f.fileId, err); oneDone(); });
        });
      })
      .catch(function (err) { console.warn('carryOverDrillPhotos: listFiles request failed for docId=' + sourceDrillId, err); done(); });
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
          /* Rev.270 (Issam, voice, 2026-12-31) — "why automatically the
             form is closed" after logging: there was no reason to kick
             the Owner back out to the list on every single update —
             logging progress is normally a repeated, in-and-out-of-the-
             same-CAPA action. Both paths below now clear the note/file
             fields and refresh this same panel in place (new entry
             visible in the feed immediately) instead of calling
             closeWizard(). For the status-change path, row's own cached
             Status is patched locally first so the refreshed panel
             reflects the new status (e.g. the F-04 section appearing
             once status is Completed) without a full reopen. */
          function clearProgressFormFields_() {
            var noteEl = document.getElementById('impl-note'); if (noteEl) noteEl.value = '';
            var fileEl = document.getElementById('impl-photo'); if (fileEl) fileEl.value = '';
            var photoNameEl = document.getElementById('impl-photo-name'); if (photoNameEl) photoNameEl.textContent = '';
          }
          /* Rev.271 (Issam, voice, 2026-12-31) — "once I add any progress
             text, status in progress will be [automatically]": a plain
             "Log Update Only" (no explicit statusChange from the advance
             button) now ALSO flips Open -> In Progress by itself, the
             first time any update is logged. Once status is already In
             Progress (or beyond), a plain log entry no longer changes
             status — only the explicit advance button (now always
             labeled "...Mark Completed", see nextAction above) does. */
          var statusIdx = headers.indexOf('Status');
          var currentStatus = statusIdx >= 0 ? (row[statusIdx] || 'Open') : 'Open';
          var effectiveStatusChange = statusChange || (currentStatus === 'Open' ? 'In Progress' : null);
          if (effectiveStatusChange) {
            fetch(SHEETS_URL + '?action=update&tab=capa&idCol=' + encodeURIComponent('CAPA ID') + '&id=' + encodeURIComponent(capaId), {
              method: 'POST', body: JSON.stringify({ 'Status': effectiveStatusChange }),
            })
              .then(function (r) { return r.json(); })
              .then(function () {
                implSaving = false;
                setImplButtonsSaving(false);
                if (effectiveStatusChange === 'Completed') notifyCapaCompleted(capaId, headers, row, entries, evidenceLink);
                if (statusIdx >= 0) row[statusIdx] = effectiveStatusChange; /* keep the in-memory row in sync so the refreshed panel shows the new status */
                alert(statusChange ? (capaId + ' marked ' + statusChange + '.') : ('Progress logged — ' + capaId + ' moved to In Progress.'));
                clearProgressFormFields_();
                if (global.reloadLive) reloadLive();
                loadLog(capaId, function (freshEntries) { renderImplBody(capaId, headers, row, freshEntries); });
              })
              .catch(function (err) { implSaving = false; setImplButtonsSaving(false); alert('Log saved, but status update failed to reach the live sheet: ' + err); });
          } else {
            implSaving = false;
            setImplButtonsSaving(false);
            alert('Progress logged.');
            clearProgressFormFields_();
            loadLog(capaId, function (freshEntries) { renderImplBody(capaId, headers, row, freshEntries); });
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

  /* ── Rev.170 (Issam, voice, 2026-12-24) — closed-Action lock ──────
     Mirrors submitReopen() above exactly, but for the ACT lane (a
     plain Action, never a full 4-step CAPA): same written-reason
     requirement, same progress-log entry, same reset back to
     'In Progress' — just a different role gate (canReopenAction_(),
     Safety Manager/Super Admin, not IMS Manager/Super Admin) and a
     different saving-lock flag (actProgressSaving, the one the ACT
     lane's own progress buttons already use). */
  function actionReopenBlockHTML_() {
    return '<div class="cw-sev-banner minor" style="background:#e8f5e9;border-color:#a5d6a7;color:#1B5E20;margin-top:16px" id="cw-act-reopen-block">'
      + 'Closed — read-only. '
      + (canReopenAction_()
        ? 'You can reopen this Action below (Safety Manager / Super Admin only).'
        : 'Reopening a closed Action is restricted to the Safety Manager or Super Admin.')
      + '</div>'
      + (canReopenAction_()
        ? '<div style="margin-top:12px;padding-top:12px;border-top:1px solid #eef1f6" id="cw-act-reopen-form">'
          + '<div class="cw-field"><label>Reason for reopening</label>'
          + '<textarea id="cw-act-reopen-reason" placeholder="e.g. follow-up wasn\'t actually done — logged automatically"></textarea></div>'
          + '<button class="cw-btn ghost" id="cw-act-reopen-btn">↩ Reopen (back to In Progress)</button>'
          + '</div>'
        : '');
  }
  /* Disables every input/select/textarea/button that belongs to the
     Action form or footer — everything EXCEPT the reopen block
     (#cw-act-reopen-block/#cw-act-reopen-form, excluded by not being
     inside #capa-wiz-box's form/footer selectors below) and the
     shell's own Cancel/Close (#cw-cancel, left alone so the modal can
     still be dismissed). Runs once, right after the closed-locked
     markup is in the DOM — nothing here needs to run again until the
     next render() (e.g. after a reopen, when closedLocked is false and
     this is never called). */
  function lockActionFormUI_() {
    var box = document.getElementById('capa-wiz-box');
    if (!box) return;
    box.querySelectorAll('.cw-body input, .cw-body select, .cw-body textarea, .cw-footer button').forEach(function (el) {
      if (el.closest('#cw-act-reopen-block') || el.closest('#cw-act-reopen-form')) return;
      if (el.id === 'cw-cancel') return;
      el.disabled = true;
    });
  }
  var actReopenSaving = false;
  function submitReopenAction(capaId) {
    if (actProgressSaving || actReopenSaving) return;
    if (!canReopenAction_()) { alert('Reopening a closed Action is restricted to the Safety Manager or Super Admin.'); return; }
    var reasonEl = document.getElementById('cw-act-reopen-reason');
    var reason = reasonEl ? reasonEl.value.trim() : '';
    if (!reason) { alert('Add a reason before reopening — this is written to the progress log automatically.'); return; }

    actReopenSaving = true;
    var btn = document.getElementById('cw-act-reopen-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Reopening…'; }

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
          actReopenSaving = false;
          if (btn) { btn.disabled = false; btn.textContent = '↩ Reopen (back to In Progress)'; }
          alert('Could not log the reopen: ' + JSON.stringify(result));
          return;
        }
        fetch(SHEETS_URL + '?action=update&tab=capa&idCol=' + encodeURIComponent('CAPA ID') + '&id=' + encodeURIComponent(capaId), {
          method: 'POST', body: JSON.stringify({ 'Status': 'In Progress' }),
        })
          .then(function (r) { return r.json(); })
          .then(function () {
            actReopenSaving = false;
            state.status = 'In Progress';
            notifyActionReopened_(reason);
            alert(capaId + ' reopened — back to In Progress.');
            render();
            if (global.reloadLive) reloadLive();
          })
          .catch(function (err) { actReopenSaving = false; if (btn) { btn.disabled = false; btn.textContent = '↩ Reopen (back to In Progress)'; } alert('Log saved, but reopening failed to reach the live sheet: ' + err); });
      })
      .catch(function (err) { actReopenSaving = false; if (btn) { btn.disabled = false; btn.textContent = '↩ Reopen (back to In Progress)'; } alert('Could not reach the live sheet: ' + err); });
  }

  /* Rev.292 (Issam, voice, 2027-01-01) — "the email of reopen an
     action once the action already closed... to show that the action
     is reopened, CC to the issuer, and CC to the owner... and CC to
     the HSE manager": submitReopenAction() above never emailed anyone
     at all before this. To: the Owner (they're the one who has to act
     on it again); CC: whoever raised the Action + the HSEEM — same
     "To owner, CC the rest" shape as notifyActionReturnedToOwner_().
     Rev.293 (Issam, voice, 2027-01-01) — "to the owner, CC to the
     issuer, and the approver with the HSE manager" — same formula
     just applied to notifyActionClosed_(), now here too: also CC the
     named Closure Approver (state.closureApproverEmail — the person
     named on the record, not necessarily whoever reopens it, since
     reopening is its own separate Safety-Manager/Super-Admin gate,
     canReopenAction_()). */
  function notifyActionReopened_(reason) {
    if (!state.caOwnerEmail) return;
    fetch(SHEETS_URL, {
      method: 'POST',
      body: JSON.stringify({
        action: 'notifyActionReopened',
        actionId: state.capaId,
        ownerEmail: state.caOwnerEmail,
        ownerName: state.caOwner,
        creatorEmail: state.createdByEmail,
        approverEmail: state.closureApproverEmail,
        reopenedByName: currentUserName(),
        description: state.caAction || state.description,
        reason: reason,
      }),
    })
      .then(function (r) { return r.json(); })
      .then(function (result) {
        if (!(result && result.status === 'ok')) {
          alert('Reopened successfully, but the reopen email did NOT send:\n\n' + ((result && result.message) || JSON.stringify(result)));
        }
      })
      .catch(function (err) {
        alert('Reopened successfully, but could not reach the server to send the reopen email:\n\n' + err);
      });
  }

  function submitVerification(capaId, headers, row) {
    if (implSaving) return;
    function col(name) { var i = headers.indexOf(name); return i >= 0 ? String(row[i] || '') : ''; }
    var method = val('impl-verif-method');
    var evidence = val('impl-verif-evidence');
    var result = val('impl-verif-result');
    if (!method || !evidence) { alert('Verification method and evidence are required before submitting.'); return; }

    var sourceIncidentId = col('Source Incident ID');
    var startScore = Number(col('Risk Score')) || 0;
    var residual = null;
    /* Point (2026-12-20) — same hard gate as the lightweight Action
       lane, now for EVERY CAPA, not only incident-linked ones: closing
       (result='Yes') requires a residual Risk Rating re-pick. A 'No'
       result reopens rather than closes, so it's never gated. */
    if (result === 'Yes') {
      residual = readResidual_('impl', startScore);
      if (residual === false) return;
    }

    /* Rev.233 (Issam, voice, 2026-12-29) — "approve this is not in this
       time, this is after executing the CAPA... the closure approval
       only": a CAPA whose verification just passed (result='Yes')
       does NOT close here — it goes to 'Pending Closure Confirmation'
       (same field/concept the Critical-Action lane already uses) and
       waits for the named Closure Approver (closureApproverFieldHTML(),
       Step 4) to confirm it, via confirmCapaClosure_() below. Every
       'No' (reopen) result is unaffected — that still reopens
       immediately, never needs approval.
       Rev.265 (Issam, voice, 2026-12-31) — "whatever CAPA, for all
       process CAPA, it should be closed by the approver": originally
       this only applied to Critical/Major (Minor closed immediately on
       a 'Yes' verification, no separate approver sign-off at all). Now
       every severity goes through the same named-approver confirmation
       — see stepCAPlan()'s needsApproval, now always true. */
    var severity = col('Severity');
    var needsClosureApproval = result === 'Yes';
    var closureApproverEmail = col('Closure Approver Email');
    var alreadyRequested = col('Closure Approval Requested') === 'Yes';

    implSaving = true;
    setImplButtonsSaving(true, 'impl-verify-submit');

    var updates = {
      'Effectiveness Method': method,
      'Effectiveness Evidence': evidence,
      'Effectiveness Result': result,
      'Verified By': currentUserName(),
      'Verification Date': new Date().toISOString().split('T')[0],
      'Status': needsClosureApproval ? 'Completed' : (result === 'Yes' ? 'Closed' : 'In Progress'),
      'Verified': result === 'Yes' ? 'Yes' : 'No',
    };
    if (needsClosureApproval) {
      updates['Pending Closure Confirmation'] = 'Yes';
      if (!alreadyRequested) updates['Closure Approval Requested'] = 'Yes';
    }
    if (residual) {
      updates['RA Residual Level'] = residual.level;
      updates['RA Residual Comment'] = residual.comment;
      updates['RA Residual Likelihood'] = residual.likelihood;
      updates['RA Residual Consequence'] = residual.consequence;
    }

    fetch(SHEETS_URL + '?action=update&tab=capa&idCol=' + encodeURIComponent('CAPA ID') + '&id=' + encodeURIComponent(capaId), {
      method: 'POST', body: JSON.stringify(updates),
    })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        implSaving = false;
        if (res && res.status === 'ok') {
          /* Point 1 (Issam, 2026-10-08) — same principle as
             notifyIncidentActionCompleted() for the ACT lane: the
             incident's Status only becomes CLOSED once this CAPA is
             genuinely, finally Closed — for a Critical/Major CAPA
             that's now at confirmCapaClosure_() below, not here. */
          if (result === 'Yes' && !needsClosureApproval && sourceIncidentId && residual) {
            fetch(SHEETS_URL + '?action=update&tab=incidents&idCol=' + encodeURIComponent('Incident ID') + '&id=' + encodeURIComponent(sourceIncidentId), {
              method: 'POST',
              body: JSON.stringify({ 'RA Residual Level': residual.level, 'RA Residual Comment': residual.comment, 'Status': 'CLOSED' }),
            }).catch(function () { /* fire-and-forget, same reasoning as notifyIncidentResidual() */ });
          }
          if (needsClosureApproval && !alreadyRequested) {
            notifyClosureReadyForApproval_(capaId, closureApproverEmail, col('Closure Approver'), col('Owner'), col('Description'), severity, col('Due Date'), col('Owner Email'), col('Created By Email'));
          }
          if (needsClosureApproval) {
            alert(capaId + ' verified effective — waiting for ' + (col('Closure Approver') || 'the named closure approver') + ' to confirm closure.');
          } else {
            alert(result === 'Yes' ? capaId + ' verified effective and Closed.' : capaId + ' verification failed — reopened to In Progress.');
          }
          closeWizard();
          if (global.reloadLive) reloadLive();
        } else {
          setImplButtonsSaving(false);
          alert('Verification did not confirm success: ' + JSON.stringify(res));
        }
      })
      .catch(function (err) { implSaving = false; setImplButtonsSaving(false); alert('Could not reach the live sheet: ' + err); });
  }

  /* Rev.233 (Issam, voice, 2026-12-29) — the Closure Approver's own
     confirmation step, gated by isClosureApprover_() (that specific
     person, matched by email — or superadmin), not a fixed role. No
     new evidence/residual pick here; those were already captured at
     verification — this only confirms them and flips Status to
     Closed. Rev.275 brought the ACT lane's own confirmActionClosure()
     in line with this same pattern, the one difference being that the
     ACT lane's residual risk is picked AT this confirm step, not
     earlier — see that function's own comment for why. */
  function confirmCapaClosure_(capaId, headers, row) {
    if (implSaving) return;
    function col(name) { var i = headers.indexOf(name); return i >= 0 ? String(row[i] || '') : ''; }
    var approverEmail = col('Closure Approver Email');
    if (!isClosureApprover_(approverEmail)) { alert('Only ' + (col('Closure Approver') || 'the named closure approver') + ' or a Super Admin can confirm this closure.'); return; }
    implSaving = true;
    var btn = document.getElementById('cw-confirm-closure-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Confirming…'; }
    var sourceIncidentId = col('Source Incident ID');
    var residualLevel = col('RA Residual Level');
    var residualComment = col('RA Residual Comment');
    var logRow = {
      'Log ID': 'LOG-' + capaId + '-' + Date.now(),
      'CAPA ID': capaId,
      'Date': new Date().toISOString().split('T')[0],
      'Note': 'Closure confirmed by ' + currentUserName() + '.',
      'Photo URL': '',
      'Logged By': currentUserName(),
      'Status Change': '→ Closed',
    };
    fetch(SHEETS_URL + '?action=write&tab=' + LOG_TAB, { method: 'POST', body: JSON.stringify([logRow]) })
      .then(function (r) { return r.json(); })
      .then(function () {
        return fetch(SHEETS_URL + '?action=update&tab=capa&idCol=' + encodeURIComponent('CAPA ID') + '&id=' + encodeURIComponent(capaId), {
          method: 'POST', body: JSON.stringify({ 'Status': 'Closed', 'Pending Closure Confirmation': '' }),
        });
      })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        implSaving = false;
        if (res && res.status === 'ok') {
          if (sourceIncidentId && residualLevel) {
            fetch(SHEETS_URL + '?action=update&tab=incidents&idCol=' + encodeURIComponent('Incident ID') + '&id=' + encodeURIComponent(sourceIncidentId), {
              method: 'POST',
              body: JSON.stringify({ 'RA Residual Level': residualLevel, 'RA Residual Comment': residualComment, 'Status': 'CLOSED' }),
            }).catch(function () { /* fire-and-forget, same reasoning as notifyIncidentResidual() */ });
          }
          notifyCapaClosed_(capaId, headers, row);
          alert(capaId + ' closure confirmed — Closed.');
          closeWizard();
          if (global.reloadLive) reloadLive();
        } else {
          if (btn) { btn.disabled = false; btn.textContent = 'Confirm Closure'; }
          alert('Could not confirm closure: ' + JSON.stringify(res));
        }
      })
      .catch(function (err) {
        implSaving = false;
        if (btn) { btn.disabled = false; btn.textContent = 'Confirm Closure'; }
        alert('Could not reach the live sheet: ' + err);
      });
  }

  /* Rev.297 (Issam, voice, 2027-01-01) — "the CAPA closure email...
     is not received... perhaps you did the query for action, not for
     CAPA": confirmed — confirmActionClosure() (the lightweight Action
     lane) and confirmCapaClosure_() just above (the full-CAPA lane)
     are two entirely separate functions, and only the Action one ever
     had a closure email wired up (Rev.290). This is that same email,
     built for the CAPA lane. Same fire-and-forget, alert-on-failure
     pattern as notifyActionClosed_(). */
  function notifyCapaClosed_(capaId, headers, row) {
    function col(name) { var i = headers.indexOf(name); return i >= 0 ? String(row[i] || '') : ''; }
    var ownerEmail = col('Owner Email'), createdByEmail = col('Created By Email');
    if (!ownerEmail && !createdByEmail) return; /* nobody to tell */
    fetch(SHEETS_URL, {
      method: 'POST',
      body: JSON.stringify({
        action: 'notifyCapaClosed',
        capaId: capaId,
        ownerEmail: ownerEmail,
        ownerName: col('Owner'),
        creatorEmail: createdByEmail,
        approverEmail: currentUserEmail(),
        approverName: currentUserName(),
        description: col('Description'),
      }),
    })
      .then(function (r) { return r.json(); })
      .then(function (result) {
        if (!(result && result.status === 'ok')) {
          alert('Closure confirmed successfully, but the closure email did NOT send:\n\n' + ((result && result.message) || JSON.stringify(result)));
        }
      })
      .catch(function (err) {
        alert('Closure confirmed successfully, but could not reach the server to send the closure email:\n\n' + err);
      });
  }

  /* Tells the named Closure Approver (not a fixed Safety Manager role
     — see isClosureApprover_()) that this Critical/Major CAPA has been
     verified effective and is waiting for their confirmation before it
     can close. Fires once per CAPA — see alreadyRequested/'Closure
     Approval Requested' in submitVerification() above. CC: every
     Safety Controller, server-side (notifyCapaReadyForApproval in
     google-apps-script.js), for awareness regardless of the CAPA's
     actual topic. */
  /* Rev.295 (Issam, voice, 2027-01-01) — "apply the same list to every
     CAPA email... owner as main [CC], with the issuer, approver,
     safety manager and Safety Controllers copied": now also passes
     ownerEmail/creatorEmail so the server can CC them (plus the
     existing Safety Controllers + HSEEM) the same way the Action-lane
     ready-for-closure email already does. */
  function notifyClosureReadyForApproval_(capaId, approverEmail, approverName, ownerName, description, severityKey, dueDate, ownerEmail, creatorEmail) {
    if (!approverEmail) return; /* shouldn't happen — required at Step 4 for every CAPA (Rev.265) — but never let a missing email break the save itself */
    fetch(SHEETS_URL, {
      method: 'POST',
      body: JSON.stringify({
        action: 'notifyCapaReadyForApproval',
        capaId: capaId,
        approverEmail: approverEmail,
        approverName: approverName,
        ownerEmail: ownerEmail,
        ownerName: ownerName,
        creatorEmail: creatorEmail,
        description: description,
        severity: severityKey ? displaySeverityLabel_(severityKey) : '',
        dueDate: dueDate,
      }),
    })
      .then(function (r) { return r.json(); })
      .then(function (result) {
        if (!(result && result.status === 'ok')) {
          alert('Verification was saved successfully, but the closure-approval notification did NOT send:\n\n' + ((result && result.message) || JSON.stringify(result)));
        }
      })
      .catch(function (err) {
        alert('Verification was saved successfully, but could not reach the server to notify the closure approver:\n\n' + err);
      });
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

  /* Rev.278 (Issam, voice, 2027-01-01) — "I don't see the name of the
     super admin... why I don't see it?" Root cause of Rev.277 not
     actually working: the User Register sheet has Role and Job Title
     as two SEPARATE columns (confirmed headers: User ID, Full Name,
     Username, Role, Job Title, Department, Email, Account Status,
     Can Add, Can Edit, Can Upload Files, Can Manage Users, Notes,
     Password Hash — roles are superadmin/admin/editor/contributor/
     viewer). Issam's own Job Title is "IMS Coordinator" — it was never
     going to contain the word "admin" no matter how the regex was
     worded, because Super Admin is his Role, not his Job Title, and
     loadUserDirectory() below never even read the Role column into
     liveUserDirectory in the first place. Fixed properly this time:
     read Role here, and closureApproverFieldHTML() now matches on
     actual Role (admin/superadmin) OR Job Title containing "manager",
     instead of guessing "admin" out of a job-title string. */
  function loadUserDirectory(cb) {
    if (liveUserDirectory) { cb(); return; }
    fetch(SHEETS_URL + '?tab=users&action=read')
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var headers = data.headers || [];
        var nameIdx = headers.indexOf('Full Name'), titleIdx = headers.indexOf('Job Title');
        var emailIdx = headers.indexOf('Email'), statusIdx = headers.indexOf('Account Status');
        var roleIdx = headers.indexOf('Role');
        liveUserDirectory = (data.rows || [])
          .filter(function (r) { return statusIdx < 0 || String(r[statusIdx]).toLowerCase() === 'active'; })
          .map(function (r) {
            return {
              name: r[nameIdx] || '',
              title: titleIdx >= 0 ? (r[titleIdx] || '') : '',
              email: emailIdx >= 0 ? (r[emailIdx] || '') : '',
              role: roleIdx >= 0 ? (r[roleIdx] || '') : '',
            };
          })
          .filter(function (u) { return u.name && u.email; });
        /* Live sheet not populated yet — fall back to this browser's local
           directory rather than leave the picker empty, so nothing regresses
           before the sheet is filled in. */
        if (!liveUserDirectory.length && global.IMS_AUTH && IMS_AUTH.getUsers) {
          liveUserDirectory = IMS_AUTH.getUsers()
            .filter(function (u) { return u.status === 'Active' && u.email; })
            .map(function (u) { return { name: u.name, title: u.title, email: u.email, role: u.role || '' }; });
        }
        cb();
      })
      .catch(function () {
        liveUserDirectory = (global.IMS_AUTH && IMS_AUTH.getUsers)
          ? IMS_AUTH.getUsers().filter(function (u) { return u.status === 'Active' && u.email; }).map(function (u) { return { name: u.name, title: u.title, email: u.email, role: u.role || '' }; })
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
    /* Rev.212 (Issam, voice, 2026-12-25) — "the risk rating showed
       empty" raising an Action from an Incident. state.score above was
       always set correctly, but it's never what the form actually
       shows or saves: the ACT lane's own Risk Rating block
       (ratingFieldHTML/wireActionRating_/onSaveAction) is driven
       entirely by state.likelihood/state.consequence — it recomputes
       score from THOSE, with no fallback to a pre-set state.score — and
       openFromIncident never populated them, so the Likelihood/
       Consequence selects rendered blank (and locked, per
       actionRatingLocked_, since this came from an Incident) with
       nothing to show. Carrying these through the same way raScore
       already is means the dropdowns open pre-set to the incident's
       real values and the live score display matches immediately. */
    state.likelihood = ctx.likelihood || '';
    state.consequence = ctx.consequence || '';
    if (state.lane === 'CAPA') {
      state.lockedFromIncident = true;
      state.severity = classify(state.score);
      /* Point (Issam, voice, 2026-12-22) — "could we pre-fill that
         one" (the CAPA's Root Cause) from the incident's own quick
         Root Cause note, so nobody re-types it. This is a STARTING
         POINT only — the incident's note is a short first-look guess,
         the CAPA's own Root Cause Analysis step is where the safety
         team does the real, formal RCA, and they can freely overwrite
         this. Direct Cause/Total Cost/Corrective Action were not asked
         for and are left as the CAPA's own separate fields, untouched. */
      state.rcaDetail = ctx.rootCause || '';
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

  /* Point 2 — Observation/High-Risk Observation Register hand-off.
     Originally Medium/Low-risk cases forwarding straight to the ACT
     lane only; Rev.261/262 (Issam, voice, 2026-12-31) also let a
     High/Critical case on the High-Risk Observations page raise a real
     CAPA, not just an Action — see state.lane and ctx.sourceRegister
     below. Records provenance in sourceObservationCaseId instead of
     sourceIncidentId, and tags Source as 'Observation' or 'High-Risk
     Observation' (never 'Incident Investigation') so both which
     register raised it, and that it didn't come via an Incident, are
     visible on the record itself. */
  function openFromObservation(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceObservationCaseId = ctx.caseId || '';
    /* Rev.261 (Issam, voice, 2026-12-31) — "whether forward to CAPA or
       forward to Action Register, you get my idea" — the High-Risk
       Observations page's Decide step now offers Raise CAPA and Raise
       Action as two separate buttons (mirroring openFromIncident()'s
       own ctx.lane handling just above). Before this fix, this
       function hardcoded 'ACT' no matter what the caller asked for, so
       there was no way to raise a full CAPA straight from an
       Observation at all — every single Forward silently became the
       lightweight Action lane. Default stays 'ACT' for any older
       link/context carrying no lane at all (back-compat). */
    state.lane = ctx.lane === 'CAPA' ? 'CAPA' : 'ACT';
    state.description = ctx.description || '';
    /* Rev.262 (Issam, voice, 2026-12-31) — "please define the source as
       coming from Observation or from High-Risk Observation" —
       ctx.sourceRegister distinguishes the Reporting Register's own
       direct hand-off (no sourceRegister sent; defaults to the
       original 'Observation' label, unchanged) from the High-Risk
       Observations page's Decide step (sends sourceRegister:
       'High-Risk Observation' — see its own escalate()). Locked here
       exactly like the Incident hand-off's Source field above: this is
       a CAPA fact the system already knows, not something the person
       re-types. */
    state.source = ctx.sourceRegister || 'Observation';
    state.lockedFromObservation = true;
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    /* Point (Issam, voice, 2026-12-22) — "the two dropdowns come up
       empty, even though the case was already scored." Likelihood and
       Consequence are the actual numbers the safety department picked
       in the Observation Register's Accept form (ctx.likelihood/
       ctx.severity, carried in obs_review — see observations-
       register.html's escalate()), not re-derived from the combined
       score (a score like 16 could be 4x4 or several other pairs, so
       it can't be split back apart). These also drive
       actionRatingLocked_() above, via sourceObservationCaseId. ctx.
       rawRiskScore is kept only as a fallback for a case decided
       before this field existed, or through the old AppSheet app
       directly — reviewInfo would be absent there, so Likelihood/
       Severity were never captured at all. */
    state.likelihood = (ctx.likelihood !== undefined && ctx.likelihood !== null) ? String(ctx.likelihood) : '';
    state.consequence = (ctx.severity !== undefined && ctx.severity !== null) ? String(ctx.severity) : '';
    if (state.likelihood && state.consequence) {
      state.score = Number(state.likelihood) * Number(state.consequence);
    } else {
      /* Carries the Observation's Raw Risk Score through to the saved
         Action row (buildActionRow()'s 'Risk Score' field below) — same
         column name the full CAPA lane already uses for this value, so
         it reads the same whether a record arrived via Incident or
         straight from an Observation. Fallback-only path: see the doc
         comment above. */
      state.score = (ctx.rawRiskScore !== undefined && ctx.rawRiskScore !== null) ? ctx.rawRiskScore : '';
    }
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

  /* Point (Issam, voice, 2026-12-22/23) — PPE Issuance (Department/
     Bulk) hand-off (ppe-issuance.html's "⚡ Escalate to Action" button
     on a selected bulk-distribution row — a shortage, a wrong item
     issued, etc., per Rev.78, 2026-11-19). Same lightweight-Action
     shape as openFromDrill above — no RCA/approval ceremony, no risk-
     score gating. */
  function openFromPpeDept(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourcePpeDeptRecordId = ctx.recordId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'PPE Issuance (Department/Bulk)';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }

  /* Point (Issam, voice, 2026-12-22/23) — PPE Shoes Stock low-stock
     hand-off (ppe-issuance.html's new "⚡ Escalate to Action" button,
     shown only on a Shoes Stock row at or below its Minimum Stock
     Level). Deliberately on the stock row, not an issuance record —
     Issam's own point: "nothing is wrong with a pair of shoes that
     was handed out... on the shoes stock it makes real sense, when
     the remaining quantity is low you raise an Action to procure
     more." Same lightweight-Action shape as openFromDrill above — no
     RCA/approval ceremony, no risk-score gating. The description
     (built by ppe-issuance.html's escalateStockSelected(), not here)
     states plainly: item, remaining, minimum, and the quantity to
     order — exactly as Issam specified. */
  function openFromPpeStock(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourcePpeStockItemCode = ctx.itemCode || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'PPE Shoes Stock (Low Stock)';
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
    loadUserDirectory(render);
  }

  /* Rev.171 (Issam, voice, 2026-12-18) — Vehicle Gate Pass hand-off —
     action-register.html?fromVehicleGatePass=GP-2026-0XXX&lane=ACT,
     opened by vehicle-gate-pass.html's "⚡ Escalate to Action" button.
     Same sessionStorage-plus-URL-verification pattern as every
     hand-off above, context key 'incomingVehicleGatePassContext'. */
  function openFromVehicleGatePass(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceVehicleGatePassId = ctx.passId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Vehicle Gate Pass';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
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
    loadUserDirectory(render);
  }

  /* Rev.118 (Issam, voice, 2026-12-16) — the 4 routine checklists'
     own "Save and Escalate to Action" button on checklist-mobile.html
     (doEscalateRoutine_()) — action-register.html?fromFireProtection=
     FPS-2026-0XXX&lane=ACT (and the matching fromEyewashShower/
     fromMachineSafeguard/fromCompressedGas params) — had no matching
     code anywhere in this file, so the page just showed the plain
     register with no wizard. ctx here is { recordId, description,
     date }, exactly what doEscalateRoutine_() builds (not { entryId,
     ... } like most other hand-offs above). Same sessionStorage-
     plus-URL-verification pattern otherwise. */
  function openFromFireProtection(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceFireProtectionId = ctx.recordId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Fire Protection Systems Testing';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }
  function openFromEyewashShower(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceEyewashShowerId = ctx.recordId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Eyewash & Shower Flush Testing';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }
  function openFromMachineSafeguard(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceMachineSafeguardId = ctx.recordId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Machine Safeguarding Inspection';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }
  function openFromCompressedGas(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceCompressedGasId = ctx.recordId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Compressed Gas Inspection';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }
  function openFromEmergencyReadiness(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceEmergencyReadinessId = ctx.recordId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Emergency Preparedness Monthly Readiness Check';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }
  // Rev.119 — fire-pump-mobile.html builds its own ctx (it's standalone,
  // not on the shared checklist engine) using {entryId, ...}, matching
  // First Aid Kit's own convention exactly, not {recordId, ...} like the
  // 5 correctiveAction types above. Named ...FirePumpMobile throughout
  // (function, state field, URL param, sessionStorage key) because
  // Rev.09 already has an openFromFirePump()/fromFirePump/
  // incomingFirePumpContext hand-off for the older, separate "⚡
  // Escalate to Action" button on desktop fire-pump.html — see
  // sourceFirePumpLogId above; reusing those names would have silently
  // replaced that function with this one.
  function openFromFirePumpMobile(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceFirePumpMobileId = ctx.entryId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Fire Pump Test Log';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }
  // Rev.119 — area-inspection-mobile.html's own escalate button (also
  // standalone, same {entryId, ...} ctx shape).
  function openFromAreaInspection(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceAreaInspectionId = ctx.entryId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Shift Area Safety Inspection';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
    loadUserDirectory(render);
  }
  // Rev.119 — vehicle-preuse-inspection.html's ctx uses {inspectionId,
  // ...}, not {entryId, ...} — its own existing escalateToAction()
  // (Rev.68) already built it that way, kept as-is rather than
  // changed to match the others.
  function openFromVehiclePreuse(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceVehiclePreuseId = ctx.inspectionId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Vehicle & Mobile Equipment Pre-Use Inspection';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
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
    loadUserDirectory(render);
  }
  // Rev.123 (Issam, voice, 2026-12-17) — Electrical Work Checklist's new
  // optional "Escalate to Action" button on checklist-mobile.html.
  // Unlike the Rev.18-23 group above (LOTO Job/Harness/Hot
  // Work/Painting/Civil Work/Pipeline), electrical never had a desktop
  // page of its own with an existing Escalate button to match — this
  // handler and its hand-off (sourceElectricalId / 'Source Electrical
  // Checklist ID' / notifySourceElectrical() above) are new, built to
  // the exact same shape as Painting/Civil Work/Pipeline (same 'Checklist
  // ID' keying), so a mobile-raised escalation looks identical to theirs.
  function openFromElectrical(ctx) {
    injectStyles();
    resetState();
    currentStep = 1;
    state.sourceElectricalId = ctx.checklistId || '';
    state.lane = 'ACT';
    state.description = ctx.description || '';
    state.source = 'Electrical Work Checklist';
    state.dateRaised = ctx.date || new Date().toISOString().slice(0, 10);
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

    /* Rev.171 (Issam, voice, 2026-12-18) — Vehicle Gate Pass hand-off —
       action-register.html?fromVehicleGatePass=GP-2026-0XXX&lane=ACT,
       opened by vehicle-gate-pass.html's "⚡ Escalate to Action" button.
       Same sessionStorage-plus-URL-verification pattern as every
       hand-off above. */
    var fromVehicleGatePass = params.get('fromVehicleGatePass');
    if (fromVehicleGatePass) {
      showLoadingWizard();
      var vgpCtx = null;
      try { vgpCtx = JSON.parse(sessionStorage.getItem('incomingVehicleGatePassContext') || 'null'); } catch (e) { vgpCtx = null; }
      if (vgpCtx && String(vgpCtx.passId) === String(fromVehicleGatePass)) {
        loadUserDirectory(function () { openFromVehicleGatePass(vgpCtx); });
      } else {
        loadUserDirectory(function () { openFromVehicleGatePass({ passId: fromVehicleGatePass }); });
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

    /* Rev.118 (Issam, voice, 2026-12-16) — the 4 routine checklists'
       own hand-offs from checklist-mobile.html's doEscalateRoutine_():
       action-register.html?fromFireProtection=FPS-2026-0XXX&lane=ACT
       (and fromEyewashShower/fromMachineSafeguard/fromCompressedGas).
       ctx is { recordId, description, date } — matches ESCALATE_CFG's
       own key/param naming in checklist-mobile.html exactly. Same
       sessionStorage-plus-URL-verification pattern as every hand-off
       above; the fallback ctx on a verification mismatch uses
       recordId (not entryId/inspectionId) to match what openFromX()
       reads. */
    var fromFireProtection = params.get('fromFireProtection');
    if (fromFireProtection) {
      showLoadingWizard();
      var fpCtx = null;
      try { fpCtx = JSON.parse(sessionStorage.getItem('incomingFireProtectionContext') || 'null'); } catch (e) { fpCtx = null; }
      if (fpCtx && String(fpCtx.recordId) === String(fromFireProtection)) {
        loadUserDirectory(function () { openFromFireProtection(fpCtx); });
      } else {
        loadUserDirectory(function () { openFromFireProtection({ recordId: fromFireProtection }); });
      }
    }
    var fromEyewashShower = params.get('fromEyewashShower');
    if (fromEyewashShower) {
      showLoadingWizard();
      var ewsCtx = null;
      try { ewsCtx = JSON.parse(sessionStorage.getItem('incomingEyewashShowerContext') || 'null'); } catch (e) { ewsCtx = null; }
      if (ewsCtx && String(ewsCtx.recordId) === String(fromEyewashShower)) {
        loadUserDirectory(function () { openFromEyewashShower(ewsCtx); });
      } else {
        loadUserDirectory(function () { openFromEyewashShower({ recordId: fromEyewashShower }); });
      }
    }
    var fromMachineSafeguard = params.get('fromMachineSafeguard');
    if (fromMachineSafeguard) {
      showLoadingWizard();
      var msCtx = null;
      try { msCtx = JSON.parse(sessionStorage.getItem('incomingMachineSafeguardContext') || 'null'); } catch (e) { msCtx = null; }
      if (msCtx && String(msCtx.recordId) === String(fromMachineSafeguard)) {
        loadUserDirectory(function () { openFromMachineSafeguard(msCtx); });
      } else {
        loadUserDirectory(function () { openFromMachineSafeguard({ recordId: fromMachineSafeguard }); });
      }
    }
    var fromCompressedGas = params.get('fromCompressedGas');
    if (fromCompressedGas) {
      showLoadingWizard();
      var cgCtx = null;
      try { cgCtx = JSON.parse(sessionStorage.getItem('incomingCompressedGasContext') || 'null'); } catch (e) { cgCtx = null; }
      if (cgCtx && String(cgCtx.recordId) === String(fromCompressedGas)) {
        loadUserDirectory(function () { openFromCompressedGas(cgCtx); });
      } else {
        loadUserDirectory(function () { openFromCompressedGas({ recordId: fromCompressedGas }); });
      }
    }
    var fromEmergencyReadiness = params.get('fromEmergencyReadiness');
    if (fromEmergencyReadiness) {
      showLoadingWizard();
      var ercCtx = null;
      try { ercCtx = JSON.parse(sessionStorage.getItem('incomingEmergencyReadinessContext') || 'null'); } catch (e) { ercCtx = null; }
      if (ercCtx && String(ercCtx.recordId) === String(fromEmergencyReadiness)) {
        loadUserDirectory(function () { openFromEmergencyReadiness(ercCtx); });
      } else {
        loadUserDirectory(function () { openFromEmergencyReadiness({ recordId: fromEmergencyReadiness }); });
      }
    }
    // Rev.119 — fire-pump-mobile.html's own hand-off. Param is
    // fromFirePumpMobile, NOT fromFirePump (Rev.09, above, already
    // owns that name for the older desktop escalate button).
    var fromFirePumpMobile = params.get('fromFirePumpMobile');
    if (fromFirePumpMobile) {
      showLoadingWizard();
      var fpmCtx = null;
      try { fpmCtx = JSON.parse(sessionStorage.getItem('incomingFirePumpMobileContext') || 'null'); } catch (e) { fpmCtx = null; }
      if (fpmCtx && String(fpmCtx.entryId) === String(fromFirePumpMobile)) {
        loadUserDirectory(function () { openFromFirePumpMobile(fpmCtx); });
      } else {
        loadUserDirectory(function () { openFromFirePumpMobile({ entryId: fromFirePumpMobile }); });
      }
    }
    // Rev.119 — area-inspection-mobile.html's own hand-off.
    var fromAreaInspection = params.get('fromAreaInspection');
    if (fromAreaInspection) {
      showLoadingWizard();
      var aiCtx = null;
      try { aiCtx = JSON.parse(sessionStorage.getItem('incomingAreaInspectionContext') || 'null'); } catch (e) { aiCtx = null; }
      if (aiCtx && String(aiCtx.entryId) === String(fromAreaInspection)) {
        loadUserDirectory(function () { openFromAreaInspection(aiCtx); });
      } else {
        loadUserDirectory(function () { openFromAreaInspection({ entryId: fromAreaInspection }); });
      }
    }
    // Rev.119 — vehicle-preuse-inspection.html's hand-off (its own
    // ctx key is inspectionId, not entryId).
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
    var fromElectrical = params.get('fromElectrical');
    if (fromElectrical) {
      showLoadingWizard();
      var elcCtx = null;
      try { elcCtx = JSON.parse(sessionStorage.getItem('incomingElectricalContext') || 'null'); } catch (e) { elcCtx = null; }
      if (elcCtx && String(elcCtx.checklistId) === String(fromElectrical)) {
        loadUserDirectory(function () { openFromElectrical(elcCtx); });
      } else {
        loadUserDirectory(function () { openFromElectrical({ checklistId: fromElectrical }); });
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

    /* Point (Issam, voice, 2026-12-22/23) — "once you enter to action
       register, the pop-up of the action CAPA wizard is not showed
       directly": ppe-issuance.html's escalateDeptSelected() has
       written incomingPpeDeptContext and opened
       action-register.html?fromPpeDept=... since Rev.78
       (2026-11-19) — but this hand-off chain never had a fromPpeDept
       branch to read it, so the wizard genuinely never opened, on any
       load, with or without a refresh (unlike the Incident Register's
       hand-off bug, this wasn't a timing race — the receiving code
       simply didn't exist yet). Same sessionStorage-plus-URL-
       verification pattern as every hand-off above. */
    var fromPpeDept = params.get('fromPpeDept');
    if (fromPpeDept) {
      showLoadingWizard();
      var ppeDeptCtx = null;
      try { ppeDeptCtx = JSON.parse(sessionStorage.getItem('incomingPpeDeptContext') || 'null'); } catch (e) { ppeDeptCtx = null; }
      if (ppeDeptCtx && String(ppeDeptCtx.recordId) === String(fromPpeDept)) {
        loadUserDirectory(function () { openFromPpeDept(ppeDeptCtx); });
      } else {
        loadUserDirectory(function () { openFromPpeDept({ recordId: fromPpeDept }); });
      }
      return;
    }

    /* Point (Issam, voice, 2026-12-22/23) — PPE Shoes Stock low-stock
       hand-off — action-register.html?fromPpeStock=<Item Code>&lane=ACT,
       opened by ppe-issuance.html's new Escalate to Action button on a
       low-stock Shoes Stock row (replacing the old, removed Escalate
       button on Individual Issuance, which Issam confirmed made no
       sense — nothing is wrong with a pair of shoes that was already
       handed out; a stock shortage is the thing worth an Action). Same
       sessionStorage-plus-URL-verification pattern as every hand-off
       above. */
    var fromPpeStock = params.get('fromPpeStock');
    if (fromPpeStock) {
      showLoadingWizard();
      var ppeStockCtx = null;
      try { ppeStockCtx = JSON.parse(sessionStorage.getItem('incomingPpeStockContext') || 'null'); } catch (e) { ppeStockCtx = null; }
      if (ppeStockCtx && String(ppeStockCtx.itemCode) === String(fromPpeStock)) {
        loadUserDirectory(function () { openFromPpeStock(ppeStockCtx); });
      } else {
        loadUserDirectory(function () { openFromPpeStock({ itemCode: fromPpeStock }); });
      }
      return;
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
