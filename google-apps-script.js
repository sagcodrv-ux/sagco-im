/* ═══════════════════════════════════════════════════════════════

   SAGCO IMS — Google Apps Script

   google-apps-script.js  |  Rev.20  |  02 July 2026

   CHANGES IN Rev.20:
   - writeRows()        — Excel import writes to any register
   - scanAlerts()       — proactive alert engine (all 62 sheets)
   - searchRows()       — row-level content search
   - callClaude()       — proxies Anthropic API (key in Script Properties)
   - doGet/doPost       — new routing for all 4 functions

   SETUP FOR callClaude() (Rev.115 — Gemini key moved out of source):
   Apps Script editor → Project Settings → Script Properties
   Add:  ANTHROPIC_API_KEY  =  sk-ant-api03-...your key...   (unused by
         the current Gemini-backed implementation — kept here in case
         callClaude is ever switched back to Anthropic directly)
   Add:  GEMINI_API_KEY     =  AIza...your Gemini key...     (required —
         callClaude() reads this one; it errors with a clear message
         if it's missing instead of silently failing)

   DEPLOYMENT INSTRUCTIONS:

   1. Open Google Sheet → Extensions → Apps Script
   2. Delete all existing code → paste this entire file
   3. Click Save
   4. Run testAllTabs() to verify all sheet names match
   5. Run testNewFunctions() to verify Rev.20 additions
   6. Deploy → New deployment → Web App
      - Execute as: Me
      - Who has access: Anyone
   7. Copy Web App URL → paste into SHEETS_URL in data.js
      and into SHEETS_URL in copilot_v2.html
   8. Upload updated files to GitHub

   CRITICAL: Never run doGet() from the editor Run button.
   Always use testAllTabs() or testNewFunctions() for testing.

═══════════════════════════════════════════════════════════════ */

/* ── Google Drive folder for IMS attachments ────────────────── */
var DRIVE_FOLDER_ID = '1PZQ2VLPg8548BIgbrfqg4mcojKE7J7lU';

/* Rev.112 (Issam, live phone test, 2026-12-02) — SAGCO's real business
   timezone, used everywhere this script turns a Date object into a
   date/time STRING (readSheet() below, and every "now" timestamp such
   as Submitted Date / Approved Date). This script's own Apps Script
   project "Time Zone" setting turned out to be something other than
   Asia/Riyadh (that mismatch is exactly what made the new Reinstatement-
   vs-Verification safety gate misfire on live data: Verification Date /
   Time came back from the server as "2026-12-03 04:23" for a value
   that was actually typed as 17:23 on Dec 2 — an 11-hour skew). Using
   Utilities.formatDate() with THIS explicit zone, instead of the plain
   Date.getHours()/getDate() accessors (which follow the ambiguous
   project Time Zone setting) or TZ, makes
   every date string this script emits correct regardless of what the
   project's own Time Zone setting is or ever gets changed to. */
var TZ = 'Asia/Riyadh';

/* ── Observations (AppSheet) — external spreadsheet ─────────────
   This is a SEPARATE Google Sheet, owned by the same Google account
   this script runs under but not the IMS sheet itself — it's the
   live backend behind the shop-floor QR-code observation system
   (AppSheet). We read it directly with SpreadsheetApp.openById()
   rather than getActiveSpreadsheet(), since it's a different file.
   Read-only from this script — nothing here ever writes back to it,
   so the AppSheet app's own intake flow is never touched.

   Unlike the IMS sheet (title rows 1-2, headers row 3), this is a
   plain AppSheet export: headers are in ROW 1, data starts ROW 2.
   See readExternalSheet() below, which uses that row offset instead
   of readSheet()'s row-3 offset. */
var OBS_SPREADSHEET_ID = '1fw-fmS2qQJuHaNSaXRoKRjwirpORKrP5i3TbbKnVW-4';
var OBS_TABS = {
  'obs_main':       'Main',             /* 390+ case rows — the core observation log */
  'obs_qr':         'QR Codes',         /* qr_code_id -> location text */
  'obs_acceptance': 'Acceptance',       /* case_ids that have been reviewed & accepted */
  'obs_rejection':  'Rejection',        /* case_ids that have been reviewed & rejected */
  'obs_risk':       'Risk Assessment',  /* case_id -> recurrence flag + risk levels */
  'obs_photo':      'photo',            /* case_id -> Drive path of the worker's submitted photo */
};

/* ── Overdue-CAPA notification config ────────────────────────
   auth.js's user directory (names/emails/roles) lives only in each
   person's own browser localStorage — this server-side script has
   no access to it. So: (a) an NCR owner's email must be captured
   directly on the CAPA row (see the wizard's new "Owner Email"
   field), not looked up from a name, and (b) the IMS Manager
   recipient list is a plain, manually-edited array here. Add every
   real IMS Manager's email who should get the weekly overdue digest. */
var IMS_MANAGER_EMAILS = ['imsmanager@sagco.com.sa']; /* TODO: confirm/replace with the real address(es) */

/* ── Sheet name map ─────────────────────────────────────────── */
var TABS = {

  /* Rev.248 (Issam, voice, 2026-12-30) — report-case.html's Location
     question is being split into Unit then Location (two dropdowns
     instead of one free-text box). This tab is the shared source for
     both: QR Code ID, Unit, Location (125 rows, one per site QR
     sticker). Read generically via ?action=read&tab=locations, same
     as any other TABS entry — no special-case endpoint needed. */
  'locations':       'locations',

  /* Document Management + Admin */
  'documents':       'Document Register',
  'users':           'User Register',
  'audit_log':       'Access & Audit Log',

  /* Clause 4 */
  'context':         'Context',
  'pestle':          'PESTLE-SWOT',

  /* Clause 5 */
  'policies':        ' Policies',
  'worker_part':     ' Worker Part.',
  'policy_ack':      '✍ Policy Ack',
  'gemba_walks':     ' Gemba Walks',
  'steering_team':   ' ST Minutes',
  'enms_champion':   '⚡ EnMS Champion',
  'ceo_records':     ' CEO Records',
  'comms_matrix':    ' Comms Matrix',

  /* Clause 6 */
  'risks':           '⚠ Risk Register',
  'compliance':      '⚖ Compliance',
  'methodology':     ' Methodology',
  'objectives':      ' Objectives',
  'moc':             ' MOC',
  'energy':          '⚡ Energy',
  'hira':            '⚠ HIRA',
  'sea':             ' SEA Register',
  'bribery_risk':    ' Bribery Risk',
  'ghg_inventory':   ' GHG Inventory',
  'scope3':          ' Scope 3',
  /* Rev (Issam, voice, 2026-12-10) — the new GHG Inventory build.
     'ghg_factors' is the single editable settings list (one row per
     factor: Factor Key, Category, Label, Unit, Value, Source, Year,
     To Be Confirmed, Record Status) that ghg-inventory.html's
     calculation reads — change one number here and every Scope 1/2/3
     total on that page updates, per Issam's explicit "no programmer
     needed" requirement. 'ghg_travel' is the small optional CEO
     business-travel table (Scope 3 Cat. 6): Record ID, Date,
     Passenger, From, To, Class, Distance (km), Remarks, Record
     Status. ⚠ Neither tab exists yet in the live Google Sheet —
     create both (header rows as above) before these tabKeys work. */
  'ghg_factors':     'GHG Factors',
  'ghg_travel':      'GHG Travel',

  /* Clause 7 */
  'competency':      ' Competency',
  'training':        ' Training',
  'training_attend': '✅ Train Attend',
  'induction':       ' Induction',
  'documentation':   ' Documentation',
  'calibration':     ' Calibration',

  /* Clause 8 */
  'ptw_register':    'ptw_register',
  'ptw_authorized_issuers': 'ptw_authorized_issuers',
  /* Rev.19 (Issam, voice, 2026-11-08) — PTW approval chain, step 2.
     ptw_area_managers: one row per Area, with that area's manager name
     and email — looked up by the permit's own Area when it's
     submitted. ptw_controllers: a shared list, name + email + Record
     Status; every active controller is emailed, and whichever one acts
     first takes the approval. Same literal-tab-name convention as the
     other ptw_* tabs above, not the "54d – description" pattern used
     elsewhere in this map. */
  'ptw_area_managers': 'ptw_area_managers',
  'ptw_controllers':   'ptw_controllers',
  // Rev.107 (Issam, voice, 2026-12-02) — PDF attachments (method
  // statement / risk assessment / JSA, etc.) linked to a permit.
  // One metadata row per file; the file bytes themselves live in
  // Drive (see uploadPtwAttachmentFile_ / getPtwAttachmentFile_
  // below), since a real PDF doesn't fit in a sheet cell.
  'ptw_attachments':   'ptw_attachments',
  // CONFIRMED root cause (Issam voice walkthrough, PTW-0791,
  // 2026-12-02): the Toolbox Talk table in the Permit Pack showed
  // First/Family name merged into one cell and ID/Signature/Signed-At
  // all blank. 'toolbox_talk_attendees' (the attendee list) is
  // read/written by both ptw-register.html and ptw-mobile.html
  // identically — First Name/Family Name/Attendee ID/Signature/Signed
  // At all match on both sides, so this was never a field-name bug.
  // It had no entry in this TABS map in the script you pasted, so
  // every write to it failed server-side ("Sheet not found" /
  // "Unknown tabKey") and was swallowed by the front end's silent
  // .catch() — the attendee rows were never actually saved, only the
  // joined-names summary kept on the permit record itself. The Pack's
  // fallback path for a permit with no attendee rows on file is
  // exactly what you saw: names squeezed into one merged cell, with
  // no ID/signature/time to show because none was ever persisted.
  // This TABS line fixes it going forward — but the matching Google
  // Sheet tab named exactly toolbox_talk_attendees must also exist
  // (see the delivered toolbox_talk_attendees_tab.xlsx template);
  // writeRows()/readSheet() do not auto-create a missing tab. Toolbox
  // Talks already recorded before both the tab and this line exist
  // cannot be recovered — their per-attendee detail was never stored
  // anywhere to recover from.
  'toolbox_talk_attendees': 'toolbox_talk_attendees',
  // Rev.111 (Issam, voice walkthrough, 2026-12-02): the Electrical Work
  // Checklist (electrical-checklist.html / checklist-mobile.html's
  // 'electrical' config) uses the key 'electrical_checklist', but no
  // TABS entry and no sheet tab existed for it — same class of bug as
  // toolbox_talk_attendees above, confirmed before any data was lost.
  // User confirmed no existing tab under another name: this is a new
  // tab (see the delivered electrical_checklist_tab.xlsx template,
  // headers matching electrical-checklist.html's own REQUIRED_COLUMNS
  // exactly: Checklist ID, PTW Number, Date, Checked By, the 8 item
  // columns verbatim, Result, Remarks, Action Reference, Record Status).
  'electrical_checklist': 'electrical_checklist',
  'location_zones':  'Locations - Zones (Tier 1)',
  'emergency':       '34b – Emergency Response',
  'contractor':      '35 – Contractor Register',
  /* Rev.12 (Issam, 2026-10-15) — new tab, sub-numbered off the
     existing Contractor Register (same "34b" convention as
     'emergency' above). One row per contractor compliance review:
     CR / Civil Defense-municipal license / insurance / HSE induction
     expiry, each watched by its own DATE_RULES entry below with its
     own independent warning threshold (30/30/30/7 days) rather than
     one shared threshold for all four. */
  'contractor_compliance': '35b – Contractor Compliance Log',
  'loto_register':   '37 – LOTO Register',
  'loto_auth':       '70 – LOTO Authorised Persons',
  'loto_devices':    '71 – LOTO Device Register',
  'loto_station_audit': '72 – LOTO Station Audit Log',
  /* 'confined_space': '38 – Confined Space Log' — SUPERSEDED single-table plan, no longer
     used by confined-space.html (which now reads cs_register + cs_entry below). Left here
     only so nothing else that may reference 'confined_space' breaks; Sheet 38 can be
     repurposed or retired once confirmed unused elsewhere. */
  'confined_space':  '38 – Confined Space Log',
  'cs_register':     '73 – CS Site Register',
  'cs_entry':        '74 – CS Pre-Entry Atmos Test',
  'heat_stress':     '39 – Heat Stress WBGT Log',
  /* 'scaffold' below is the OLD generic placeholder tab (plain ID/
     Description/Date/Status/Owner/Reference columns, no real HSE-FRM-09
     checklist fields) — left untouched so nothing else that may still
     reference it breaks, same reasoning as 'confined_space' above.
     scaffold-inspection.html's real bilingual HSE-FRM-09 register reads
     'scaffold_inspection' instead, pointed at its own tab. */
  'scaffold_inspection': 'Scaffold Inspection',
  /* 'fire_pump' below is the OLD generic placeholder tab (no real
     HSE-FRM-11/HSE-FRM-12 checklist fields) — left untouched so
     nothing else that may still reference it breaks, same reasoning
     as 'confined_space' and 'scaffold' above. fire-pump.html's real
     four-scenario register (Diesel/Electrical × Daily/Monthly) reads
     'fire_pump_log' instead, pointed at its own tab — dropping
     numbered-sheet naming for the same reason as 'scaffold_inspection'. */
  'fire_pump_log':    'Fire Pump Log',
  // Rev.38 (Issam, voice, 2026-11-15) — two new standalone inspection
  // registers, both regular/periodic rather than PTW-triggered (see
  // machine-safeguarding.html and compressed-gas-inspection.html):
  // machine guarding is fixed equipment checked on a schedule, and
  // compressed-gas storage is likewise a routine log — Hot Work's own
  // checklist already covers cylinders actually in use for welding,
  // so this is specifically about ongoing storage/handling, not a
  // second PTW checklist.
  'machine_safeguarding':      'Machine Safeguarding Inspection',
  'compressed_gas_inspection': 'Compressed Gas Inspection',
  // Rev.118 (Issam, voice, 2026-12-16) — Emergency Preparedness Monthly
  // Readiness Check: routine-checklist-mobile.html's hub has always
  // linked to this (key 'emerg', type 'emergencyreadiness'), but no
  // matching sheet, TABS entry, or checklist-mobile.html CFG block
  // ever existed — tapping it just showed "Unknown checklist type".
  // See ensureEmergencyReadinessSheet() below, which creates this
  // sheet with the right header row the first time it's run.
  'emergency_readiness':       'Emergency Readiness Checklist',
  // Rev.41 (Issam, voice, 2026-11-16) — two more standalone periodic
  // registers, picked from the CAMP01 gap list as genuine shop-floor
  // checks rather than office paperwork.
  'harness_fall_protection':   'Harness Fall Protection Inspection',
  'fire_protection_systems':   'Fire Protection Systems Testing',
  // Rev.44 (Issam, voice, 2026-11-16) — last three shop-floor registers
  // from this gap-review pass: security rounds, the eyewash/shower
  // flush (weekly default per ANSI Z358.1, flagged on the page itself
  // as unconfirmed against SAGCO's own MODON 3.6.1 text), and a
  // pre-use check for vehicles/mobile equipment other than forklifts
  // and cranes, which already have their own checks.
  'security_patrol':           'Security Patrol',
  // Rev.1 (Issam, voice, 2026-11-24) — NEW tab, holding the patrol
  // guard's own freeform observations (as many per round as he adds),
  // each with optional photos/a document and an Urgent flag. Lives on
  // the MAIN IMS sheet (not the external AppSheet Observations source
  // obs_main reads from) — observations-register.html reads this
  // alongside obs_main so Safety reviews everything in one place; see
  // that file's own loadAll() for the merge.
  //
  // Rev.243 (Issam, voice, 2026-12-29) — CORRECTION, found by reading
  // the actual exported live sheet (SAGCO_IMS_Google_Sheets_Database
  // Rev18.xlsx) after Issam said this tab "doesn't exist": it DOES
  // exist, already with exactly the right 11-column header row — but
  // under the plain name 'Security Patrol Observation', not 'Security
  // Patrol Observation Register' as this entry had it (one word off:
  // no trailing "Register"). findSheet()'s fuzzy match (see that
  // function, near the bottom of this file) only strips punctuation
  // and collapses whitespace/case — it does NOT ignore an extra word,
  // so 'Security Patrol Observation Register' never matched the real
  // tab, neither by exact name nor by the fuzzy fallback. Every write
  // to this tab (security-hub.html's own Patrol "Add Observation" flow)
  // was therefore hitting writeRows()'s "Sheet not found" error branch
  // silently — security-hub.html never checks the response and just
  // moves on as if it had saved — so Patrol's observations had every
  // appearance of saving while actually going nowhere. This is now
  // corrected to the real, exact live tab name; no new tab is needed,
  // and no header-row change is needed either, since the live one
  // already matches what every reader of this tab expects.
  'obs_patrol':                'Security Patrol Observation',
  // Rev.236 (Issam, voice, 2026-12-29) — NEW tab, holding observations
  // submitted through the new general reporting questionnaire
  // (report-case.html's "Observation" branch) — anyone on site logging
  // a hazard/near-miss straight from the portal, not just a patrol
  // guard or the external AppSheet QR system. SAME shape as obs_patrol
  // immediately above on purpose: observations-register.html's existing
  // buildPatrolRecords_() is reused unmodified for this tab too (see
  // that file's own loadLive()/buildRecords()) — one function, two
  // sources, no new merge logic needed. Lives on the MAIN IMS sheet.
  // Does not exist yet on the live Google Sheet — needs creating,
  // header row 3 (identical to obs_patrol's, PLUS one extra column —
  // see Rev.241 below): Case ID, Date Reported, Location, Category,
  // Description, Reported By, Patrol Reference, Urgent, Photo Links,
  // Document Link, Record Status. ('Patrol Reference' is simply left
  // blank on every row written from here — keeping the exact same
  // header row means one shared tab schema, no per-source
  // special-casing anywhere that reads it.)
  // Rev.241 (Issam, voice, 2026-12-29) — report-case.html (the
  // public reporting page) now also asks for an optional Employee ID
  // and lets more than one photo be attached. The extra photos need
  // no schema change — each is its own uploadFileToDrive Attachments
  // record under the same Case ID, same as obs_patrol already does,
  // and 'Photo Links' here just holds every resulting link joined
  // with ', '. The Employee ID DOES need one more column: add
  // 'Reported By Employee ID' to this header row (12th column,
  // after 'Reported By').
  // Rev.249 (Issam, voice, 2026-12-30) — this entry named the sheet
  // 'General Observation Reports' (the name originally specced), but
  // the tab the user actually created on the live Google Sheet is
  // literally named 'obs_general' — confirmed directly from the live
  // workbook earlier in this session (its header row was read from a
  // tab by that exact name). findSheet() only matches a sheet name
  // exactly (after normalizing punctuation/case), never by substring,
  // so with the old value here it was silently never finding the real
  // tab at all — every read/write to 'obs_general' (including every
  // report submitted through report-case.html) was failing against a
  // sheet name that doesn't exist, which is why a submitted case (e.g.
  // GEN0001) wasn't showing up anywhere. Corrected to the real, exact
  // live tab name — same fix already applied to obs_patrol above for
  // the identical reason.
  'obs_general':               'obs_general',
  // Rev.249 (Issam, voice, 2026-12-30) — NEW tab, holding the two
  // investigation fields Issam asked for on high-risk-observations.html
  // ("just perhaps the root cause factor, the corrective action, yes —
  // no more than, no need for investigated by/verified by/reviewed
  // by/further investigation"), editable there by the Safety Manager
  // (or Super Admin) only — see high-risk-observations.html's own
  // isSafetyManagerOrAdmin_(). Keyed by Case ID, same
  // upsert:'1'/idCol pattern obs_review/obs_escalations already use —
  // this is a genuine write tab on the MAIN IMS sheet, not the
  // read-only AppSheet Observations spreadsheet. Does not exist yet on
  // the live Google Sheet — needs creating, header row 3: Case ID,
  // Root Cause Factors, Corrective Action, Logged By, Logged Date.
  // ('Logged By'/'Logged Date' are written automatically on every
  // save for an audit trail, even though Issam didn't ask for them as
  // visible fields — they're the same courtesy every other
  // write-tab in this file already gets, e.g. obs_review's 'Decided
  // By'/'Decided Date'.)
  'obs_investigation':         'obs_investigation',
  // Rev.171 (Issam, voice, 2026-12-07/08) — new Vehicle Gate Pass
  // register for the Security Pack (vehicle-gate-pass.html): one row
  // per truck movement, covering request, manager/deputy approval, QR
  //
  // Rev (Issam, 2026-12-19): a later session had rebuilt
  // vehicle-gate-pass.html from scratch without finding this exact
  // comment, using its own reconstructed (and DIFFERENT) column names,
  // and had added a second, duplicate 'gate_pass' TABS entry right
  // after 'fire_pump_log' with that wrong schema. That duplicate entry
  // has been removed and vehicle-gate-pass.html corrected to match
  // THIS header row — the one actually below — exactly. This is now
  // the single source of truth for this tab.
  // code, gate-in, weighbridge in/out with a tolerance check, gate-out,
  // and the security inspection checks. This is a BRAND NEW tab — it
  // does not exist on the live sheet yet. Please create it (any name
  // is fine, update the value on the right to match) with this exact
  // header row 3 (readSheet()/writeRows() match columns by header text,
  // so the spelling must be exact): Pass ID, Direction, Movement Type,
  // Load Type, Pre-Approved, Valid Until, Material Description,
  // Quantity, Unit, Smart Tracker Reference, Delivery Note / PO Number,
  // Truck Plate Number, Driver Name, Transport Company, Created By,
  // Created At, Approval Required, Approval Status, Approved By,
  // Approved At, Approved As Deputy, QR Token, Stage, Gate In At,
  // Gate In Guard, Weighed In At, Weight In (kg), Weighed In By,
  // Weigh In Photo, Weighed Out At, Weight Out (kg), Weighed Out By,
  // Weigh Out Photo, Net Weight (kg), Weight Tolerance %, Weight Check
  // Result, Weight Override By, Weight Override Reason, Gate Out At,
  // Gate Out Guard, Cargo Matches Paperwork, Seals Intact, No
  // Unauthorized Items, Remarks, Action Reference, Record Status.
  'gate_pass':                 'Vehicle Gate Pass',
  // Rev (Issam, voice, 2026-12-25) — Delivery Orders: a supplier
  // sending many trucks against one PO gets one shared link instead of
  // one pass at a time; each driver who opens it creates his own trip
  // on the 'gate_pass' tab above (tagged back here via Order ID). This
  // is a BRAND NEW tab, created on the live sheet exactly as instructed
  // — named "gate_pass_orders" itself (no separate display name), so
  // the TABS value below is the same literal string as the key. If the
  // tab was actually named something else, change the value on the
  // right to match it exactly. Header row 3: Order ID, Material
  // Description, Delivery Note / PO Number, Total PO Quantity, Unit,
  // Transport Company, Max Trucks, Order Link Token, Order Link
  // Expires At, Created By, Created At, Record Status.
  'gate_pass_orders':          'gate_pass_orders',
  'eyewash_shower_testing':    'Eyewash Shower Flush Testing',
  'vehicle_preuse_inspection': 'Vehicle Pre-Use Inspection',
  // Rev.141 (Issam, voice, 2026-12-05) — new vehicle register so the
  // Plate/Equipment ID field on Vehicle Pre-Use Inspection can filter
  // its suggestions by the chosen Vehicle/Equipment Type from day one,
  // instead of growing only from past-inspection history. This is a
  // BRAND NEW tab — it does not exist on the live sheet yet. Please
  // create it (any name is fine, update the value on the right to
  // match) with these three columns on row 3, same header-row
  // convention as every other tab:
  //   Vehicle / Equipment Type | Vehicle / Equipment ID / Plate No. | Record Status
  // It fills itself in automatically the first time each vehicle is
  // inspected (vehicle-preuse-mobile.html upserts a row on save), so it
  // does not need to be pre-populated — though you can add known
  // vehicles to it directly any time.
  'vehicle_register': 'Vehicle Register',
  // Rev.138 fix (Claude, 2026-12-05) — emergency-readiness-check.html
  // (Rev.133, "Emergency Preparedness — Monthly Readiness Check") and
  // its capa-wizard.js escalate hand-off (sourceEmergencyReadinessId /
  // notifySourceEmergencyReadiness, writing 'Action Reference' to tab
  // emergency_readiness_check idCol 'Check ID') were both built and
  // delivered, but this TABS entry was never added — every save/update
  // against this tabKey was failing with 'Unknown tabKey:
  // emergency_readiness_check', silently swallowed by the front end's
  // .catch(). Exact same bug class as toolbox_talk_attendees and
  // electrical_checklist above. Sheet name guessed as the literal
  // tabKey per that same precedent — CONFIRM with Issam that the live
  // Google Sheet tab is actually named this, or update the value below
  // to match its real tab name.
  'emergency_readiness_check': 'emergency_readiness_check',
  'fe_master':        'FE Master Inventory',
  // Rev.110 (Issam, voice, 2026-12-01) — both logs below need new
  // columns added for the OK/Not OK checklist + round/escalation
  // feature. fe_inspection_log: Finding Status, Anti-Tamper Seal Note,
  // Pin Note, Hose Note, Pressure Note, Body Note, Handle Note.
  // fe_service_log: Finding Status, Pre-Service Pin Note, Pre-Service
  // Hose Note, Pre-Service Pressure Note, Pre-Service Body Note, and
  // Supplier Finding Note (set by fire-extinguisher-supplier-
  // portal.html's "Issue Found" toggle on return — kept separate from
  // the Pre-Service-* notes, which describe the unit's condition on
  // the way OUT, not what the supplier found on return). Finding
  // Status is one of: blank (OK), 'Open' (needs a Close Round
  // decision), 'Dismissed' (fixed on the spot, no escalation),
  // 'Escalated' (included in a Round's Action — see 'fe_rounds' tab
  // below). Existing columns (Round ID / Batch ID) are unchanged —
  // this feature just stamps a round's ID into them automatically.
  //
  // Rev.114 (Issam, voice, 2026-12-01) — fe_inspection_log needs two
  // more columns: Entry Method ('Scanned' or 'Manual' — set by
  // fire-extinguisher-mobile.html depending on whether the inspector
  // reached the form by scanning the unit's own QR label or by typing/
  // searching instead) and Damaged Label Photo (a Drive link, written
  // only when Entry Method is 'Manual' — required proof the label was
  // actually damaged/unreadable, uploaded through the same
  // 'uploadFilePicker' Drive endpoint already used by violation-
  // register.html and capa-wizard.js's evidence attachments).
  'fe_inspection_log': 'FE Monthly Inspection Log',
  'fe_service_log':    'FE Annual Service Log',
  /* Rev.104 (Issam, voice, 2026-11-30) — single authoritative location
     list backing fire-extinguisher-mobile.html's Relocate/Assign to
     Location/Replacement location picker (validated against this list,
     typed location must match exactly or the save is refused). Title
     rows 1-2, header row 3 like the rest of this workbook: Location,
     Location Code, Plant, Unit. Live on the sheet since 2026-11-30.
     Rev.108 (Issam, voice, 2026-12-01) — needs a 5th header, "Record
     Status", added to row 3 (existing 274 rows can be left blank —
     blank reads the same as "Active" everywhere else on this portal).
     This backs the new Locations tab on fire-extinguisher-log.html,
     whose Remove button sets it to "Removed" the same way every other
     table on that page already works; the Add Location button on the
     mobile page is unaffected, it just leaves this column blank. */
  'fe_locations':      'FE Locations Register',
  /* Rev.107 (Issam, voice, 2026-12-01) — one time-limited link per
     group of units sent for third-party annual service, so the
     contractor can record their own results without an IMS login.
     Title rows 1-2, header row 3: Token, Service IDs, Supplier Name,
     Created Date, Expiry Date, Status. "Service IDs" is a comma-
     separated list of fe_service_log's own Service ID values — Rev.109
     (2026-12-01) replaced the original "Batch ID" column with this,
     once Annual Service stopped being batch-grouped: the coordinator
     now ticks individual open units when generating a link, instead
     of picking one pre-existing batch. Written by
     fire-extinguisher-log.html's "Generate Supplier Link" (Service
     tab), read by fire-extinguisher-supplier-portal.html. If Issam
     already created this tab with a "Batch ID" header, rename that
     one header to "Service IDs" — nothing else changes. */
  'fe_service_links':  'FE Service Links',
  /* Rev.110 (Issam, voice, 2026-12-01) — one row per Monthly Inspection
     or Annual Service ROUND: the inspector/coordinator taps "Start
     Round" (writes this row, Status 'In Progress'), inspects/services
     units one at a time as before (each saved record is quietly
     stamped with this Round ID in its own existing Round ID / Batch
     ID column), then taps "Close Round". Close Round fills Closed
     Date and the three counts below; if any unit in the round had a
     finding (Finding Status 'Open' on its row), it opens one Action
     Register record for the whole round (see capa-wizard.js's
     "fromFireExtinguisherRound" hand-off) and this row's Status
     becomes 'Escalated' until that Action reaches Closed, at which
     point capa-wizard.js writes 'Closed' back here itself. A round
     with zero findings is marked 'Closed' directly by Close Round,
     with no Action created. Needs creating on the sheet — title rows
     1-2, header row 3: Round ID, Register, Status, Started By,
     Started Date, Closed Date, Units Checked, Units OK, Units
     Defective, Action Reference. Register is 'Inspection' or
     'Service' so the two logs' rounds never mix. */
  'fe_rounds':         'FE Rounds',
  'fire_pump':       '41 – Fire Pump Test Log',
  /* Rev.13 (Issam, 2026-10-15) — 'oh_surveillance' below is now the
     round-by-round SURVEILLANCE LOG for oh-surveillance.html (one row
     per round per programme line, carrying the "Next Due" field the
     DATE_RULES entry below already watches — unchanged, since that
     reminder was already correctly pointed at this exact tab before
     this register existed). 'oh_programme' is new: the hazard-to-test
     matrix (one row per OHS-0x line — who's tested for what, how
     often), dropping numbered-sheet naming for the same reason as
     'crane_checklist' / 'fak_inspection' / 'contractor_compliance'.
     Both tabs hold COUNTS and DATES only — no names, employee IDs, or
     individual medical results (Saudi PDPL — health data is
     sensitive); see oh-surveillance.html's own privacy banner. */
  'oh_surveillance': '42 – OH Surveillance Register',
  'oh_programme':    '42b – OH Surveillance Programme',
  'scaffold':        ' Scaffold',
  'ndt_permits':     '☢ NDT Permits',
  /* Rev.14 (Issam, 2026-10-17) — 'chemical_inv' below replaces the
     unbuilt placeholder sheet name with the real one now that
     chemical-inventory.html exists: the Stores master list, scoped to
     EXACTLY the 40 items on Issam's OL_100126 stock sheet (no batch-
     house raw materials or decorative coatings added). 'chemical_sds_log'
     is new: one row per SDS review event, dropping numbered-sheet
     naming for the same reason as 'oh_programme' / 'contractor_compliance'. */
  'chemical_inv':    '44 – Chemical Inventory Register',
  'chemical_sds_log':'44b – SDS Review Log',
  /* Rev.17 (Issam, 2026-10-18) — 'chemical_stock_monthly' is new: one
     row per CALENDAR MONTH (not per item), holding a full JSON snapshot
     of every chemical item's quantity at that point in time in an
     'Items JSON' column. This avoids needing a new sheet column every
     time an item is added to chemical_inv — the item list inside each
     month's JSON payload is whatever was current in Chemical Inventory
     when that month's record was created or last edited. Past months
     are never rewritten when new items are added later. */
  'chemical_stock_monthly':'44c – Monthly Stock Count',
  'crane_lifting':   ' Crane Lifting',
  /* Rev.10 (Issam, 2026-10-14) — 'crane_lifting' above is now the
     EQUIPMENT MASTER list for crane-lifting.html (one row per crane/
     lifting item, carrying the 3rd-party certificate's "Next
     Inspection Due" that DATE_RULES below already watches).
     'crane_checklist' is new: one row per HSE-FRM-18 pre-use
     inspection event, dropping numbered-sheet naming for the same
     reason as 'scaffold_inspection' / 'fire_pump_log'.
     Rev.20 (Issam, 2026-11-10) — crane-inspection.html now exists and
     reads this tab; it was reserved here on Rev.10 but no page read it
     until now. Links to the PTW Register by Permit ID, same pattern
     as Confined Space / LOTO. */
  'crane_checklist': 'Crane Inspection Checklist',
  /* Rev.11 (Issam, 2026-10-14) — First Aid Kit Register (master list
     of physical kit/box locations, one row per kit, carrying "Next
     Inspection Due" for the monthly reminder below) + First Aid Kit
     Inspection Log (one row per kit per monthly round, digitising
     HSE-FRM-14). Dropping numbered-sheet naming, same reason as
     'scaffold_inspection' / 'fire_pump_log' / 'crane_checklist'. */
  'fak_register':    'First Aid Kit Register',
  'fak_inspection':  'First Aid Kit Inspection Log',
  /* Rev.12 (Issam, 2026-10-15) — the 14 supply items' minimum required
     quantities were originally hardcoded in first-aid-kit.html from
     HSE-FRM-14's printed column, with no way to adjust them without a
     code change. Per Issam's request, this tab makes the minimum a
     single global, user-editable standard (same minimum for every
     kit — not per-kit) via the page's own "Edit Minimum Standards"
     control; the hardcoded form values remain as the fallback default
     whenever this tab is empty or missing a given item's row. */
  'fak_standards':   'First Aid Kit Item Standards',
  'waste_mgmt':      '45b – Waste Management',
  'chemical_store':  '46 – Chemical Storage',
  'furnace_monitor': '47 – Furnace Monitoring Logs',
  'meps':            '48 – MEPS Compliance Register',
  'product_release': '49 – Product Release Records',
  'nonconforming':   '50 – Nonconforming Products',
  'incoming_insp':   '51 – Incoming Inspection',
  'customer_reg':    '52 – Customer Register',
  'inprocess_insp':  '53 – In-Process Inspection Log',

  /* Clause 9 */
  'kpi_dashboard':   ' KPI Dashboard',
  'compliance_eval': '⚖ Comp. Eval.',
  'audit_programme': ' Audit Prog.',
  'mgmt_review':     ' Mgmt Review',

  /* Clause 10 */
  'capa':            ' CAPA Register',
  'capa_log':        'CAPA Progress Log', /* NEW — must be created as a real tab on the live sheet; row 3 headers: Log ID, CAPA ID, Date, Note, Photo URL, Logged By, Status Change */
  'notifications':  'Notifications', /* NEW — must be created as a real tab; row 3 headers: Notification ID, Recipient Email, CAPA ID, Message, Date Created, Read */
  'incidents':       ' Incidents',
  // Rev.213 (Issam, voice, 2026-12-25) — "could not save, unknown
  // error" on the Nurse Clinic Log. Root cause: clinic-log.html
  // (Rev.194) was built against a 'clinic_cases' tab that was never
  // added here to TABS, so every readSheet/writeRows('clinic_cases',
  // ...) call hit the "Unknown tabKey" guard and failed — even after
  // Issam created the real sheet tab, since this map is what resolves
  // a tabKey to an actual sheet name, and the sheet existing on its
  // own was never enough. Row 3 headers: Case ID, Date, Time, Employee
  // Name, Card No., Employee ID, Department, Reason for Visit,
  // Diagnosis/Treatment Given, Nurse Name, Follow-up Required,
  // Remarks, Record Status.
  'clinic_cases':    'clinic_cases',

  /* ESG */
  'supplier_esg':    ' Supplier ESG',
  'coi':             ' CoI Register',
  'gifts':           ' Gifts',
  'diversity':       ' Diversity',
  'tpdd':            ' TPDD',
  'water_waste':     ' Water & Waste',
  'supplier_scoc':   ' Supplier SCoC',
  'mock_drill': 'mock drill',

  /* New Safety & ESG Programmes — Rev.19 */
  'ppe_register':      '54 – PPE Register',
  /* Rev.18 (Issam, 2026-10-19) — 'ppe_register' above is the PPE
     Requirements per Work Area compliance log (unchanged). These three
     are new, migrated from the real HSE_Department.xlsm / PPE
     Issuance Log.xlsx: general PPE (gloves, ear plugs, etc.) is
     already managed for quantity in the ERP, so the portal does NOT
     duplicate a general-PPE stock count — it only logs issuance
     events, matching the dropped 'inventory redundancy' Issam
     specifically ruled out. Safety Shoes are the one exception: the
     ERP store count is carried in here as a BASELINE the portal then
     works forward from (baseline qty + baseline date, remaining =
     baseline minus every issuance dated after it), the same
     baseline-and-deduct pattern as 'chemical_stock_monthly' above,
     because shoes need a running remaining balance the way general
     PPE does not. */
  'ppe_issuance_dept':   '54b – PPE Issuance (Dept)',
  'ppe_issuance_indiv':  '54c – PPE Issuance (Individual)',
  'ppe_shoes_stock':     '54d – Safety Shoes Stock',
  /* Rev.19 (Issam, 2026-11-07) — Safety Shoes material reception log,
     the fourth tab on ppe-issuance.html. Descriptive name with NO sheet
     number, per the convention adopted after the Scaffold Inspection
     sheet-number collision (see CP-107). Columns: Record ID, Date,
     Item Code, Qty Received, Delivery Ref, Received By, Record Status. */
  'ppe_shoes_received':  'Safety Shoes Received',
  /* Rev.19 (Issam, 2026-10-20) — Shift Area Safety Inspection
     (HSE-FRM-06). Tab name deliberately has NO sheet number, per the
     convention adopted after the Scaffold Inspection sheet-number
     collision (see CP-107): descriptive tab names only for any new
     register going forward, to avoid a repeat collision with an
     existing numbered sheet. One flat table, one row per inspection
     event (3 checklist sections + accident/PPE-violation/other-
     observation free text) — see area-inspection.html for the full
     29-column schema and the printable Area Inspection Slip / Summary
     Report built on top of this same data, no extra tab needed. */
  'area_inspection':   'Area Inspection',
  /* Rev.21 (Issam, 2026-10-20) — Waste Management Register
     (HSE-FRM-07 General Waste + Food Waste contractor invoices). Same
     no-number tab-name convention as Area Inspection above. One flat
     table across both live streams (General Waste, Food Waste) plus 6
     proposed-but-not-yet-tracked streams listed on the page for
     Issam's review (Cullet/Glass Scrap, Hazardous/Chemical, Scrap
     Metal, Wood/Packaging, Used Oil, E-Waste). FLAGGED: this register
     sits under OC-01 here per direct instruction, but the project's
     own IMS taxonomy places "Waste Management Register" under OC-02
     Environment & Energy (Sheet 45b) — see waste-management.html's
     on-page flag text for the doc-code discrepancy this needs
     resolving (L4-ENV-PR-03-RC-01 vs the L3-ENV-PR-05 family). */
  'waste_management':  '45b – Waste Management', // Rev.23 (Issam, 2026-10-29): corrected to match the REAL existing live-sheet tab name (confirmed by screenshot) — was wrongly assumed to be the no-number "Waste Management" per the Area Inspection/Scrap Sales convention. The tab also confirms doc code L4-ENV-PR-03-RC-01, resolving the earlier two-code ambiguity.
  /* Rev.22 (Issam, 2026-10-20) — Scrap Sales Register
     (SCRAP_SALES-2026.xlsx). Same no-number tab-name convention. One
     flat table, one row per (gate-pass, material) line — a single
     gate-pass can carry more than one material, so 626 migrated
     lines cover fewer actual gate-passes. Same OC-01/OC-02
     classification flag as Waste Management above — see
     scrap-sales.html's on-page flag text. */
  'scrap_sales':       'Scrap Sales',
  /* Rev.29 (Issam, 2026-11-01, voice) — Customer and Material master
     lists for scrap-sales.html's Monthly Entry Form, replacing the old
     per-browser localStorage custom-column list. ⚠ Neither tab exists
     yet in the live Google Sheet — create both (header rows matching
     scrap-sales.html's CUSTOMERS_TAB/MATERIALS_TAB field names exactly)
     before "👥 Customers" / "📦 Materials" or the monthly form's
     dropdowns will have anything to show. See SAGCO_Scrap_Sales_Reference.xlsx
     for the pre-filled starting lists (from the same 626 historical lines). */
  'scrap_customers':   'Scrap Customers',
  'scrap_materials':   'Scrap Materials',
  /* Rev.24 (Issam, 2026-10-29) — Fuel Delivery (Diesel/HFO) Spill
     Prevention Checklist (HSE-FRM-XX, proposed L4-ENV-PR-05-CL-02),
     OC-02 Environment & Energy — a web version of the paper checklist
     drafted this session. ⚠ This tab does NOT exist yet in the live
     Google Sheet — create a tab named exactly as below, with a header
     row matching the fields the page writes (see
     fuel-delivery-spill.html), before this tabKey will work. */
  'fuel_delivery_spill': 'Fuel Delivery Spill Prevention',
  /* OC-02 Chemical Storage & Spills — added as two new sections on the
     existing chemical-inventory.html page (not a standalone page).
     ⚠ Neither tab exists yet in the live Google Sheet — create both
     (header rows matching the fields each section writes — see
     chemical-inventory.html) before these two tabKeys will work. */
  'chemical_storage_conditions': 'Chemical Storage Conditions',
  'chemical_spill_records':      'Chemical Spill Records',
  /* OC-01 HSE Violation Register (HSE-FRM-05, L3-HSE-PR-16-F-03) —
     ⚠ tab does not exist yet in the live Google Sheet — create it
     (header row matching the fields violation-register.html writes)
     before this tabKey will work. Contains named-employee disciplinary
     data — restrict sheet sharing accordingly. */
  'hse_violations': 'HSE Violations',
  'wah_register':      '55 – WAH Register',
  /* 'hot_work' below is the OLD generic placeholder tab (no real
     checklist fields) — left untouched so nothing else that may still
     reference it breaks, same reasoning as 'confined_space' /
     'scaffold' / 'fire_pump' above. hot-work.html's real single-day
     Pre/Execution/Post/Closure checklist (SAGCO Hot Work Checklist,
     Rev.00, 24-Nov-2025) reads 'hot_work_checklist' instead, pointed
     at its own tab, dropping numbered-sheet naming for the same
     reason as 'scaffold_inspection' / 'fire_pump_log' / 'crane_checklist'.
     Rev.20 (Issam, 2026-11-10) — links to the PTW Register by Permit
     ID, same pattern as Confined Space / LOTO / crane_checklist. */
  'hot_work':          '56 – Hot Work Log',
  'hot_work_checklist': 'Hot Work Checklist',
  // Rev.108 (Issam, voice, 2026-12-02) — checklist-mobile.html's own
  // Hot Work config uses the tab key 'hotwork_checklist' (no
  // underscore between 'hot' and 'work'), a different literal key
  // than 'hot_work_checklist' above — that mismatch is exactly why
  // saving the Hot Work checklist from the phone failed with
  // "Unknown tabKey: hotwork_checklist". Both keys now point at the
  // same real sheet tab; nothing new needs creating.
  'hotwork_checklist': 'Hot Work Checklist',
  // Rev.111 (Issam, voice walkthrough, 2026-12-02) — the Hot Work
  // checklist rework added 5 new columns this tab now writes to:
  // 'Authorized Personnel Signature', 'Authorized Personnel Signed At',
  // 'Work Completed Time', 'Inspector Signature', 'Inspector Signed At'.
  // Same silent-drop risk as every other new-column change this
  // session — add these 5 exact header names to row 3 of the live
  // 'Hot Work Checklist' sheet tab, or anything saved to them is lost
  // with no error shown. hot-work.html's own checkRequiredColumns()
  // now warns on the page itself if they're still missing.
  // Rev.27 (Issam, voice, 2026-11-12) — three new short checklists,
  // each linked to the PTW Register by Permit ID, same pattern as
  // crane_checklist / hot_work_checklist / scaffold_inspection above.
  // No numbered-sheet naming, for the same reason those three already
  // dropped it. Add each tab with this exact name on the live sheet.
  'painting_checklist':   'Painting Checklist',
  'civil_work_checklist': 'Civil Work Checklist',
  'pipeline_checklist':   'Pipeline Checklist',
  'electrical_safety': '57 – Electrical Safety Log',
  'furnace_leakage':   '58 – Furnace Leakage Log',
  'first_aid':         '59 – First Aid Records',
  'forklift_log':      '60 – Forklift Log',
  'visitor_register':  '61 – Visitor Register',
  'speak_up':          '62 – Speak-Up Register',
  'obs_escalations':   '63 – Observation Escalations', /* row 3 headers: Case ID, Outcome, Incident Reference, Action Reference, Close Reason, Decided By, Decided Date, Forwarded To HRO, Forwarded By, Forwarded Date. Durable record of what happened to each Observation Register case (Forwarded to Incident Register / Forwarded to Action Tracker / Closed - No Escalation) — on the MAIN IMS sheet (read/write via the standard readSheet/writeRows/updateRowById), NOT the separate read-only AppSheet Observations spreadsheet. Observation Register, Incident Register, and the CAPA wizard all read/write this tab by Case ID.
     Rev.255 (Issam, voice, 2026-12-31) adds the last 3 columns — this
     tab already exists on the live sheet, so these 3 need adding to
     its existing row-3 header (not a new tab). 'Forwarded To HRO'
     ('Yes'/blank) is written once by observations-register.html's
     forwardToHighRisk() and never touched again by anything
     downstream (unlike 'Outcome', which DOES get overwritten later
     when a CAPA is raised) — it's the one durable, never-overwritten
     gate high-risk-observations.html's own isHighRisk_() needs so a
     High/Critical Observation only ever appears on that page after an
     explicit Forward click, never automatically by risk score alone. */
  /* Point (Issam, voice, 2026-12-22) — "could not save: unknown tab
     obs_review." observations-register.html has been reading/writing
     a tab called obs_review since 2026-10-09 (its own Accept/Reject +
     Likelihood/Severity evaluation wizard, see openReviewDecision /
     submitReviewDecision there) via the standard action=read/update —
     same MAIN IMS sheet pattern as obs_escalations directly above —
     but this tabKey was never added here, so every save has been
     silently failing since the feature was built. NEW — must be
     created as a real tab on the live sheet named exactly obs_review;
     row 3 headers: Case ID, Decision, Decision Comments, Likelihood,
     Likelihood Label, Severity, Severity Label, Raw Risk Score, Raw
     Risk Level, Decided By, Decided Date (see the delivered
     SAGCO_obs_review_Tab_To_Add.xlsx template). One row per Case ID,
     upserted — the portal treats this as the authoritative source for
     Accepted/Rejected/Raw Risk Score/Raw Risk Level once a case has a
     row here. */
  'obs_review':        'obs_review',
  /* Rev.30 (Issam, 2026-11-01, voice) — Furnace Energy Consumption
     (OC-02 Environment & Energy), separate from 'furnace_monitor'
     (Sh.47, temperatures/process readings) — this tab is fuel-to-
     output only: monthly HFO consumption vs. melted glass per
     furnace. Same no-number tab-name convention as Area Inspection /
     Scrap Sales / Waste Management. One flat table, one row per
     FURNACE-MONTH (not per day) — daily figures, when the furnace
     team chooses to enter them, are kept inside that one row as a
     JSON array in the "Daily Entries (JSON)" column, so a month can
     be filled in day-by-day or in one bulk entry without changing
     the record structure. See furnace-energy.html for the full
     column schema. ⚠ This tab does NOT exist yet in the live Google
     Sheet — create it (header row matching the fields
     furnace-energy.html writes) before this tabKey will work. */
  'furnace_energy':    'Furnace Energy Consumption',
  /* Rev (Issam, voice, 2026-12-10, updated 2026-12-11) — Batch Plant
     Consumption (raw materials actually melted, per furnace per
     month), feeding the GHG Inventory's light Scope 3 Category 1
     (purchased goods). Same furnace+month key as 'furnace_energy'
     above, one row per furnace-month, columns: Record ID, Furnace,
     Month, Silica Sand, Soda Ash, Limestone, Cullet, Other Materials
     (JSON), Remarks, Record Status.
     'Other Materials (JSON)' (renamed 2026-12-11, was two separate
     columns 'Other Materials (t)' + 'Other Materials Name') holds a
     JSON array, one entry per extra material: [{"name":"Dolomite",
     "tonnes":5,"factor":12}, ...] — tonnes consumed AND its own
     emission factor (kgCO2e/t), since there's no central published
     factor for an arbitrary material; the user supplies it, always
     tagged estimated. If a 'batch_plant' tab was already created with
     the old two-column header, rename/replace those two columns with
     this single 'Other Materials (JSON)' column — no data existed yet,
     so nothing is lost. ⚠ If this tab does not exist at all yet in the
     live Google Sheet, create it (header row matching
     furnace-energy.html's Batch Plant Consumption section) before this
     tabKey will work. */
  'batch_plant':       'Batch Plant Consumption',
  /* Rev.31 (Issam, 2026-11-01, voice; Water section added 2026-11-02)
     — Energy Invoices (OC-02 Environment & Energy). Collects every
     energy AND water invoice — Electricity, LPG, Diesel, Fuel Oil
     (HFO), and Water — entered by Finance. Same one-record-per-MONTH
     pattern as 'furnace_energy', but with FIVE sections inside one
     monthly row (one per type) instead of one. Each of the first four
     sections independently holds either typed totals (quantity +
     amount) or a JSON array of individual invoice lines (invoice no.,
     date, supplier, account/feeder for Electricity and LPG, quantity,
     amount) that the page sums automatically — Finance can use
     whichever level of detail they have for a given month. The Water
     section is deliberately simpler, at Issam's explicit request: just
     a typed total quantity (m³) and total amount (SAR) per month, no
     source/tanker/network field and no invoice-line breakdown beyond
     that (it still gets the same Lines/Attachments JSON columns as
     the other four for schema consistency, but Lines stays an empty
     array in normal use). Scanned invoice files go through the SAME
     'uploadFilePicker' Drive endpoint already used by violation-
     register.html / loto-register.html / chemical-inventory.html (no
     script changes needed) — multiple files per type per month, filed
     under a subfolder per Record-ID+type; their Drive links are kept
     in a JSON array per section, e.g. "Water Attachments (JSON)". See
     energy-invoices.html for the full column schema. ⚠ This tab does
     NOT exist yet in the live Google Sheet — create it (header row
     matching the fields energy-invoices.html writes, now including
     the Water Lines/Total Quantity/Total Amount/Attachments columns)
     before this tabKey will work. */
  'energy_invoices':   'Energy Invoices',
  /* Rev.33 (Issam, 2026-11-02, voice) — Visitor & Contractor Induction
     / Gate Clearance (OC-01 Safety & Emergency). SIMPLIFIED from the
     original Rev.32 four-tab design down to TWO tables, per Issam:
     - vc_persons: ONE ROW PER PERSON — now holds their own details
       AND their latest gate visit in the same row (no separate visit-
       history table: "once he got the induction and got his PPE,
       what's the use to see historical data"). A returning visitor's
       row is updated in place, not re-created. Induction state (Not
       Inducted / Inducted, date, method, by whom) uses the same
       1-year computed-client-side validity as before. PPE is now a
       plain "PPE Confirmed" Yes/No plus "PPE Confirmed Date" — no
       department PPE-items list in the system at all; the security
       guard judges what's needed from a PRINTED guide kept in the
       security room. A PPE Confirmed Date other than today is treated
       as not-yet-confirmed, so it can never silently carry over from
       a past visit.
     - vc_spotchecks: ONE ROW PER IN-PLANT SPOT CHECK — kept as its
       own table (the only place visit-by-visit history now lives),
       because this is where PPE trends and violation escalation
       actually need it. A failed spot check can be escalated with one
       click to the existing HSE Violation Register
       (violation-register.html) — opened with the essentials in the
       URL query string; Issam already has that page and its own form
       for the violation record itself, so no new violation-handling
       logic was added here, and nothing in violation-register.html
       reads these params yet (small separate follow-up if wanted).
     The 'vc_visits' and 'vc_ppe_config' tabs from Rev.32 are NO
     LONGER USED — do not create them (or ignore/delete if already
     created). QR codes are generated client-side (cdnjs qrcodejs)
     encoding the Person ID only; scanning uses cdnjs jsQR against the
     device camera. See visitor-induction.html for the full column
     schema of both tabs. ⚠ Neither tab exists yet in the live Google
     Sheet — create both (header rows matching the fields
     visitor-induction.html writes) before this feature will work. */
  'vc_persons':        'VC Persons',
  'vc_spotchecks':     'VC Spot Checks',
  /* Rev.34 (Issam, 2026-11-02, voice) — Water Quality Lab Register
     (OC-02 Environment & Energy). Built as the WATER half of the
     planned "Water & Waste Data" scope item (Sh.30); Air Emissions is
     still a separate, unbuilt part of that same item. ONE ROW PER LAB
     TEST (Issam: "for each lab test, we should have only one
     record"), entered by the Environmental team (exact members TBD).
     Specification limits (pH, conductivity, TDS, turbidity, residual
     chlorine, total hardness, total iron, nitrate, nitrite, and the
     three microbiological results) are Kindasa Laboratory's own
     min/max, taken directly off their Potable Water Analysis Customer
     report. The in/out-of-spec status is NEVER stored as a column —
     it is computed live in the browser from whatever is currently in
     the sheet (Issam: "it should be live based on the data entry...
     based on the value existing on the Google data sheet"), so
     correcting a value updates the flag automatically on next load.
     See water-quality.html for the full column schema. ⚠ This tab
     does not exist yet in the live Google Sheet — create it (header
     row matching the fields water-quality.html writes) before this
     feature will work. */
  'water_quality':     'Water Quality Lab Register',
  /* Rev.174 (Issam, text chat, 2026-12-08) — the two REDA-derived
     Water Quality registers built alongside the Attachment feature.
     Tab names below match Issam's own live Google Sheet tabs exactly
     (same sheet names as the two delivered xlsx seed files), header
     row in row 3 same as every other tab, data from row 4 down. */
  'cooling_process_water':  'Cooling_Process_Water_Log',
  'drinking_water_reda':    'Drinking_Water_REDA_ALS',
  /* Rev.176 (Issam, voice, 2026-12-09) — spec-limit overrides for the
     two REDA-derived Water Quality registers above. REDA/ALS's own
     reports print no min/max, so water-quality.html ships international/
     industry-practice defaults in its own code and only writes HERE when
     an Admin+ user changes one via "⚙ Spec Limits" — an override row
     always wins over the code default from then on, for every user.
     ⚠ This tab does not exist yet in the live Google Sheet — create it
     (header row in row 3) with these columns before any limit is
     changed: Record ID | Register | Parameter | Min | Max | Source |
     Updated By | Updated Date | Record Status. Record ID is
     "<register>::<parameter>", e.g. "cpw::pH @ 25 C" — this tab starts
     EMPTY; a row only appears once someone actually edits that
     parameter's limit. */
  'water_quality_specs':    'Water_Quality_Spec_Limits',
  /* Rev.35 (Issam, 2026-11-02) — Forklift Inspection Register (OC-01
     Safety & Emergency). Built from scaffold-inspection.html's own
     template — same one-table, one-record-per-inspection design and
     Escalate-to-Action mechanism — digitising the source Monthly
     Forklift Inspection Checklist (HSE Department): one record per
     forklift per month, entered and reviewed entirely by HSE, with a
     flat 13-item Ok/No checklist (Fork, Tire, Propane Cylinder,
     Controller & Brake, Mirror & Alarm, Hydraulic Device, Lamp,
     Counter Weight, Lift System, 3rd-Party Certification, Operator
     Competency, Fire Extinguisher, Others). GREEN tag = all items Ok;
     RED tag = one or more No. A flagged inspection escalates to the
     Action Register exactly like Scaffold Inspection does (Rev.16 in
     capa-wizard.js, the 13th escalation source). ⚠ The source
     checklist is bilingual (EN/AR); no Arabic OCR was available to
     verify the scanned original's Arabic wording, so the printable
     checklist this page generates is English-only — see the note on
     the print form itself. See forklift-inspection.html for the full
     column schema. ⚠ This tab does NOT exist yet in the live Google
     Sheet — create it (header row matching the fields
     forklift-inspection.html writes) before this feature will work. */
  'forklift_inspection': 'Forklift Inspection',
  /* Rev.36 (Issam, 2026-11-02) — Air Emissions Monitoring (OC-02
     Environment & Energy), the Air half of Sh.30's originally-planned
     "Water & Waste Data" item (the Water half is Water Quality Lab
     Register, above). Three separate annual-campaign tabs, one page
     (air-emissions.html):
       - stack_emissions: one record per stack per campaign. Only
         Particulate Matter (PM) is ever reported at the chimney (US
         EPA Method 3A/5) — confirmed against two real EMCO campaigns
         covering all 5 furnace stacks (Dec-2024 and Apr-2026).
       - boundary_air_quality: one record per campaign per location
         (Unit 1,2,3,4 / Furnace 5 / ACL) — the 6 NCEC ambient
         parameters (NO2, CO, SO2, O3, PM2.5, PM10), checked against
         the same national limits regardless of where the station
         sits.
       - noise_monitoring: one record per boundary measurement point
         per campaign — Day/Night LAeq against NCEC's 70/65 dB(A).
     All three are live-computed exactly like Water Quality (status
     never stored, only the entered numbers are), with a reading at
     80% of its limit or higher flagged as a Warning even though it
     still technically passes. No CAPA/Action Register escalation on
     any of the three, matching Water Quality's own design — these are
     monitoring records, not an inspection-finding workflow. ⚠ None of
     these three tabs exist yet in the live Google Sheet — create all
     three (headers matching air-emissions.html's field lists) before
     this feature will work. */
  'stack_emissions':      'Stack Emissions',
  'boundary_air_quality': 'Boundary Air Quality',
  'noise_monitoring':     'Noise Monitoring',
  // Rev (Issam, voice, 2026-12-28) — Vehicle Handover register
  // (security-vehicle-handover.html / security-vehicle-handover-mobile.html).
  // Same class of bug as 'toolbox_talk_attendees' and 'electrical_checklist'
  // above: both pages have been reading/writing the tabKey
  // 'security_vehicle_handover' for this entire build, but it had NO entry
  // in this TABS map — every save was hitting "Unknown tabKey" server-side,
  // which is why the save only failed visibly now, on Issam's first real
  // save attempt, rather than at build time. This line fixes it going
  // forward. The matching Google Sheet tab must exist with exactly this
  // name (or change the value on the right to match whatever Issam actually
  // named it) and header row 3 matching the headers in
  // security_vehicle_handover_headers.xlsx. Nothing saved before this line
  // was added was ever persisted — there is nothing to recover.
  'security_vehicle_handover': 'security_vehicle_handover',
};

/* ══════════════════════════════════════════════════════════════
   MAIN ROUTER — doGet
══════════════════════════════════════════════════════════════ */
function doGet(e) {

  var action = e.parameter.action || 'read';

  /* ── File picker HTML ─────────────────────────────────────── */
  if (action === 'picker') {
    var docId    = e.parameter.docId    || '';
    var username = e.parameter.username || 'unknown';
    var html     = buildPickerHtml(docId, username);
    return HtmlService.createHtmlOutput(html)
      .setTitle('SAGCO IMS — Upload File')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  }

  /* ── Standard JSON API ────────────────────────────────────── */
  var output = ContentService.createTextOutput();
  output.setMimeType(ContentService.MimeType.JSON);

  try {
    var result;

    switch (action) {

      /* ── Rev.20 new routes ──────────────────────────────── */
      case 'scanAlerts':
        result = scanAlerts();
        break;

      case 'search':
        result = searchRows(e.parameter.tab, e.parameter.q || '');
        break;

      /* ── Existing routes ────────────────────────────────── */
      case 'read':
        if (e.parameter.tab === 'dms_docs' || e.parameter.tab === 'all') {
          result = readAllDocumentsForWidget();
        } else {
          result = readSheet(e.parameter.tab);
        }
        break;

      /* Observations (AppSheet) — separate spreadsheet, read-only.
         e.g. ?action=readObs&tab=obs_main */
      case 'readObs':
        result = readExternalSheet(e.parameter.tab);
        break;

      /* Rev.244 (Issam, voice, 2026-12-29) — one-time (re-runnable) copy
         of the Observations (AppSheet) spreadsheet's data onto this, the
         main IMS sheet. See migrateObsDataToMainSheet() below for the
         full explanation. Hit once from a browser: ?action=migrateObsData */
      case 'migrateObsData':
        result = migrateObsDataToMainSheet();
        break;

      /* Observations photo — fetches the worker-submitted photo(s) for
         one case_id from the shared AppSheet images folder, inline as
         a base64 data URI (see getObsPhotos() for why).
         e.g. ?action=getObsPhotos&caseId=CASE-20251124-9bf10002 */
      case 'getObsPhotos':
        result = getObsPhotos(e.parameter.caseId);
        break;

      // Rev.107 (Issam, voice, 2026-12-02) — reads an attached PDF's
      // bytes back from Drive, base64-encoded. Used only by the Permit
      // Pack's Annexes section (ptw-register.html), which rasterizes
      // the pages client-side with pdf.js. Routed through this script
      // (rather than a direct Drive link) so the browser never hits a
      // cross-origin/sharing wall — this reads the file with the
      // script's own access regardless of its sharing setting.
      case 'getPtwAttachmentFile':
        result = getPtwAttachmentFile_(e.parameter.fileId);
        break;

      case 'readDoc':          result = readDocument(e.parameter.docId);          break;
      case 'listFiles':        result = listDocumentFiles(e.parameter.docId);     break;
      case 'listVersions':     result = listVersions(e.parameter.docId);          break;
      case 'listAllVersions':  result = listAllVersions();                        break;
      case 'saveVersion':      result = saveVersion(e.parameter);                 break;
      case 'saveDocumentRecord': result = saveDocumentRecord(e.parameter);        break;
      case 'writeDoc':         result = writeDocument(e.parameter);               break;

      case 'deleteAttachment':
        result = deleteAttachmentFromSheet(e.parameter.fileId, e.parameter.docId);
        break;

      // Rev.2026-12-23 (Issam, voice) — lets an already-uploaded
      // photo's caption/date be corrected after the fact (e.g. the
      // Safety Manager fixing a typo, or the person who logged the
      // drill adjusting a time) instead of only ever being set once at
      // upload. Called the same GET-style way as deleteAttachment
      // above (mock-drill-register.html's editPhotoEntry()).
      case 'updateAttachment':
        result = updateAttachmentInSheet(e.parameter.fileId, e.parameter.docId,
                                          e.parameter.caption, e.parameter.capturedAt);
        break;

      case 'uploadFilePicker':
        result = uploadFileFromPicker(
          e.parameter.docId, e.parameter.fileName,
          e.parameter.mimeType, e.parameter.b64, e.parameter.username
        );
        break;

      // Rev (Issam, voice, 2026-12-27) — "I'm not comfortable with
      // this" (the Google-account sign-in wall on a photo/delivery-note
      // link). uploadFileFromPicker() already shares every file
      // ANYONE_WITH_LINK/VIEW, but SAGCO's Workspace very likely blocks
      // external link sharing org-wide, which silently overrides a
      // single file's own sharing setting and forces a sign-in wall for
      // anyone without an active Google session (e.g. a guard's phone,
      // or any private/incognito window). The fix used here is the
      // same one getObsPhotos() already relies on elsewhere in this
      // file: read the file's bytes server-side (this script's account
      // owns the file, so it always has access regardless of Workspace
      // sharing policy) and hand them back as a data URL, so the
      // viewing browser never talks to Google Drive or Google sign-in
      // at all. GET ?action=getAttachmentBytes&fileId=<id>
      case 'getAttachmentBytes':
        result = getAttachmentBytes(e.parameter.fileId);
        break;

      case 'logAudit':
        result = appendAuditLog(e.parameter.action2, e.parameter.detail,
                                e.parameter.userId, e.parameter.username);
        break;

      default:
        result = { error: 'Unknown action: ' + action };
    }

    output.setContent(JSON.stringify(result));

  } catch (err) {
    output.setContent(JSON.stringify({ error: err.message }));
  }

  return output;
}

/* ══════════════════════════════════════════════════════════════
   doPost — handles write, file upload, and Claude proxy
══════════════════════════════════════════════════════════════ */
function doPost(e) {

  /* ── Rev.20: Claude proxy ───────────────────────────────── */
  try {
    var pAction = e && e.parameter ? (e.parameter.action || '') : '';

    if (pAction === 'claude') {
      var claudeBody = JSON.parse(e.postData ? e.postData.contents : '{}');
      return ContentService
        .createTextOutput(callClaude(claudeBody.system, claudeBody.messages, claudeBody.max_tokens))
        .setMimeType(ContentService.MimeType.JSON);
    }

    /* ── Rev.21: write / create (both accepted) ──────────────── */
    if (pAction === 'write' || pAction === 'create') {
      var wTab  = e.parameter.tab || '';
      var wRows = JSON.parse(e.postData ? e.postData.contents : '[]');
      // Accept both a single object and an array of objects
      if (!Array.isArray(wRows)) wRows = [wRows];
      return ContentService
        .createTextOutput(writeRows(wTab, wRows))
        .setMimeType(ContentService.MimeType.JSON);
    }

    if (pAction === 'update') {
      var uTab     = e.parameter.tab   || '';
      var uIdCol   = e.parameter.idCol || 'Person ID';  // default changed for VC; CAPA still works when idCol is passed
      var uId      = e.parameter.id    || '';
      var uUpsert  = e.parameter.upsert === '1' || e.parameter.upsert === 'true';
      var uUpdates = JSON.parse(e.postData ? e.postData.contents : '{}');
      return ContentService
        .createTextOutput(updateRowById(uTab, uIdCol, uId, uUpdates, uUpsert))
        .setMimeType(ContentService.MimeType.JSON);
    }

    /* ── Rev.21: Visitor / Contractor workflow ─────────────── */
    if (pAction === 'submitVisitorRegistration') {
      var bodySub = JSON.parse(e.postData ? e.postData.contents : '{}');
      return ContentService
        .createTextOutput(JSON.stringify(submitVisitorRegistration(bodySub)))
        .setMimeType(ContentService.MimeType.JSON);
    }

    if (pAction === 'approveVisitorAndSendCard') {
      var bodyAppr = JSON.parse(e.postData ? e.postData.contents : '{}');
      return ContentService
        .createTextOutput(JSON.stringify(approveVisitorAndSendCard(bodyAppr)))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // Rev.30 (Issam, voice, 2026-11-12) — HSE Violation approval
    // chain: Safety Controller raises → Supervisor confirms (picks
    // the Manager) → Manager gives final approval, each step
    // notifying the next person by email. violation-register.html
    // calls this once per step, right after it saves that step's
    // own fields with the ordinary 'update' action — this call only
    // sends the email, it never changes the sheet itself.
    if (pAction === 'sendViolationStageEmail') {
      var bodyViol = JSON.parse(e.postData ? e.postData.contents : '{}');
      return ContentService
        .createTextOutput(JSON.stringify(sendViolationStageEmail(bodyViol)))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // Rev.29 (Issam, voice, 2026-11-15) — PTW two-step approval chain:
    // once every required checklist is complete, the Area Manager is
    // emailed first; once they approve, the Controller is emailed
    // next. ptw-register.html calls this right after it saves that
    // step's own Status change with the ordinary 'update' action —
    // this call only sends the email.
    if (pAction === 'sendPtwStageEmail') {
      var bodyPtw = JSON.parse(e.postData ? e.postData.contents : '{}');
      return ContentService
        .createTextOutput(JSON.stringify(sendPtwStageEmail(bodyPtw)))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // Rev.191 (Issam, voice, 2026-12-24) — "for each step, please send
    // an email, not only to notify through the page — I need to send
    // emails." Incident Register's injury sign-off chain (nurse → SUI
    // acknowledges/investigates → Unit Manager verifies → HSE reviews):
    // incident-register.html / injury-mobile.html both call this right
    // after they save that step's own Workflow Stage change with the
    // ordinary 'update' (or 'write', for a brand-new report) action —
    // this call only sends the email. Same shape as sendPtwStageEmail
    // above.
    if (pAction === 'sendIncidentStageEmail') {
      var bodyInc = JSON.parse(e.postData ? e.postData.contents : '{}');
      return ContentService
        .createTextOutput(JSON.stringify(sendIncidentStageEmail(bodyInc)))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // Rev.31 (Issam, voice, 2026-11-24) — Security Operations Hub: a
    // patrol more than 2 hours overdue. security-hub.html calls this
    // once it has already computed the overdue state client-side —
    // this call only sends the email.
    if (pAction === 'sendOverduePatrolAlert') {
      var bodyPatrol = JSON.parse(e.postData ? e.postData.contents : '{}');
      return ContentService
        .createTextOutput(JSON.stringify(sendOverduePatrolAlert(bodyPatrol)))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // Rev.121 (Issam, voice+text, 2026-12-04/05) — capa-wizard.js's ACT
    // lane calls this right after a Critical-rated Action already
    // saved successfully — this call only sends the email.
    if (pAction === 'sendCriticalActionAlert') {
      var bodyCrit = JSON.parse(e.postData ? e.postData.contents : '{}');
      return ContentService
        .createTextOutput(JSON.stringify(sendCriticalActionAlert(bodyCrit)))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // Rev.1 (Issam, voice, 2026-11-24) — Security Patrol observations:
    // an "Urgent" flag on one observation emails Safety Controllers +
    // the manager immediately, instead of waiting for the normal
    // Observation Register review queue. English only, by request.
    if (pAction === 'sendUrgentObservationAlert') {
      var bodyUrgObs = JSON.parse(e.postData ? e.postData.contents : '{}');
      return ContentService
        .createTextOutput(JSON.stringify(sendUrgentObservationAlert(bodyUrgObs)))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // Rev.1 (Issam, voice, 2026-11-24) — generic Drive upload reachable
    // over plain HTTP POST (fetch), for pages like security-hub.html
    // that are static GitHub Pages files and can't use google.script.run
    // the way the existing file-upload picker UI (served BY Apps
    // Script) does. Wraps the same uploadFileToDrive() the picker UI
    // already calls — same Drive folder, same ' Attachments' sheet log.
    if (pAction === 'uploadFileToDrive') {
      var bodyUpload = JSON.parse(e.postData ? e.postData.contents : '{}');
      return ContentService
        .createTextOutput(JSON.stringify(uploadFileToDrive(bodyUpload)))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // Rev.107 (Issam, voice, 2026-12-02) — PDF attachments on a permit
    // (method statement / risk assessment / JSA). Stores the file in
    // Drive and returns its id/link; ptw-register.html and
    // ptw-mobile.html then write the metadata row themselves via the
    // ordinary 'write' action above, into the new ptw_attachments tab.
    if (pAction === 'uploadPtwAttachmentFile') {
      var bodyPtwAtt = JSON.parse(e.postData ? e.postData.contents : '{}');
      return ContentService
        .createTextOutput(JSON.stringify(uploadPtwAttachmentFile_(bodyPtwAtt)))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // Rev.30 (Issam, voice, 2026-11-15) — called by each individual
    // checklist page (confined-space.html, loto-register.html,
    // crane-inspection.html, hot-work.html, scaffold-inspection.html,
    // painting/civil-work/pipeline-checklist.html) right after IT
    // saves a passing/Closed result, so a Waiting permit can move on
    // to Awaiting Area Manager the moment its LAST outstanding
    // checklist clears — not only the next time someone happens to
    // open the PTW Register (ptw-register.html's own
    // promoteReadyPermits() still runs on every load, as a backstop).
    if (pAction === 'checkAndPromotePtwPermit') {
      var bodyPromote = JSON.parse(e.postData ? e.postData.contents : '{}');
      return ContentService
        .createTextOutput(JSON.stringify(checkAndPromotePtwPermit(bodyPromote.permitId)))
        .setMimeType(ContentService.MimeType.JSON);
    }
  } catch(routeErr) {
    // Rev.22 (Issam, voice, 2026-11-12) — this used to swallow routeErr
    // completely and fall through, so a failure here (e.g. malformed
    // JSON in the request body, before submitVisitorRegistration's own
    // try/catch is even reached) left no trace anywhere. Now logged,
    // so Executions shows it even though the request still falls
    // through to the existing doPost below, same as before.
    Logger.log('doPost: new-route handling threw before reaching its own try/catch — ' + routeErr);
  }

  /* ── Existing doPost ────────────────────────────────────── */
  var output = ContentService.createTextOutput();
  output.setMimeType(ContentService.MimeType.JSON);

  try {
    var body   = e.postData ? e.postData.contents : '{}';
    var params = {};
    try { params = JSON.parse(body); } catch(pe) { params = { error: 'parse failed' }; }

    var action = params.action || '';
    var result;

    if (action === 'uploadFilePicker') {
      // Rev.2026-12-23 (Issam, voice) — caption + capturedAt added so
      // each uploaded photo can carry its own comment and an editable
      // date/time, instead of mock-drill-register.html's old approach
      // of a separate free-text log matched to files by upload order.
      // Both optional/undefined for every other existing caller of
      // this same action (violation register, PTW, Document Register,
      // etc.) — uploadFileFromPicker() below defaults them harmlessly.
      result = uploadFileFromPicker(
        params.docId, params.fileName, params.mimeType, params.b64, params.username,
        params.caption, params.capturedAt);
    } else if (action === 'login') {
      result = serverLogin(params.username, params.password);
    } else if (action === 'setUser') {
      result = serverSetUser(params);
    } else if (action === 'notifyNewCapa') {
      result = notifyNewCapaOwner(params);
    } else if (action === 'notifyCapaReadyForApproval') {
      // Rev.231 (Issam, voice, 2026-12-29) — the owner has filled in the
      // corrective action plan (Step 4) for a Critical/Major CAPA and
      // saved via Save & Continue Later with the approval box still
      // unchecked; this tells the Safety Manager it's ready for their
      // sign-off, same moment the register's own "Awaiting Safety
      // Manager Approval" badge switches on. Fired once per CAPA by
      // capa-wizard.js (not on every later save) — see
      // notifyCapaReadyForApproval_() there.
      result = notifyCapaReadyForApproval(params);
    } else if (action === 'notifyCapaCompleted') {
      // Rev.276 (Issam, voice, 2027-01-01) — found missing entirely
      // while auditing, on request, whether every CAPA-lifecycle email
      // actually has a server-side handler: capa-wizard.js's
      // notifyCapaCompleted() (fired from submitProgress() the moment
      // the Owner's progress log first takes a CAPA to Status =
      // 'Completed') has been POSTing this action since that function
      // was written, but nothing here ever recognized it — every call
      // silently fell through to the generic "Unknown POST action"
      // else-branch below, so the person who raised the CAPA was never
      // actually told the owner finished the work, and the fire-and-
      // forget client call never surfaced that failure either. Added
      // now; see notifyCapaCompleted() (the function, just below) for
      // what it actually sends.
      result = notifyCapaCompleted(params);
    } else if (action === 'notifyNewAction') {
      // Rev.122 (Issam, voice, 2026-12-17) — plain Actions never
      // emailed their owner at all, unlike a full CAPA
      // (notifyNewCapaOwner above, fires since this CAPA wizard was
      // first built). capa-wizard.js's notifyNewActionOwner_() calls
      // this the moment a genuine (non-auto-switched) Action is first
      // saved. Body-parsed, same as notifyNewCapa just above — not in
      // the pAction/query-string chain further up this function.
      result = notifyNewActionOwner(params);
    } else if (action === 'deleteFile') {
      result = deleteFileFromDrive(params.fileId);
    } else if (action === 'saveDocumentRecord' || action === 'saveDocument') {
      result = saveDocumentRecord(params);
    } else if (action === 'saveVersion') {
      result = saveVersion(params);
    } else {
      result = { error: 'Unknown POST action: ' + action };
    }

    output.setContent(JSON.stringify(result));
  } catch(err) {
    output.setContent(JSON.stringify({ error: err.message }));
  }

  return output;
}

/* ══════════════════════════════════════════════════════════════
   Rev.20 NEW FUNCTIONS
══════════════════════════════════════════════════════════════ */

/* -- callClaude -----------------------------------------------
   Proxies Google Gemini 1.5 Flash (free tier, no billing required).
   Rev.115 (Issam, voice, 2026-12-03) — the Gemini key used to be
   hardcoded in plain text right here, in a file that gets copied to
   GitHub and shared around. Moved to Script Properties, the same
   place ANTHROPIC_API_KEY already lives, so the real key never sits
   in source again.
   Setup (one-time, per Apps Script project):
     Project Settings (gear icon) → Script Properties → Add property
       Property: GEMINI_API_KEY
       Value:    <your actual Gemini API key>
   ------------------------------------------------------------- */
function callClaude(system, messages, maxTokens) {
  try {
    var GEMINI_KEY = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
    if (!GEMINI_KEY) {
      return JSON.stringify({ error: 'GEMINI_API_KEY is not set in Script Properties. Project Settings → Script Properties → add GEMINI_API_KEY with your Gemini key.' });
    }
    var url = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=' + GEMINI_KEY;

    /* Convert message history to Gemini format */
    var contents = [];

    /* Add system prompt as first user turn */
    if (system) {
      contents.push({ role: 'user', parts: [{ text: 'SYSTEM INSTRUCTIONS:\n' + system }] });
      contents.push({ role: 'model', parts: [{ text: 'Understood. I will follow these instructions.' }] });
    }

    /* Add conversation history */
    (messages || []).forEach(function(msg) {
      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: msg.content || '' }]
      });
    });

    var payload = {
      contents: contents,
      generationConfig: {
        maxOutputTokens: maxTokens || 800,
        temperature: 0.7,
      }
    };

    var options = {
      method:             'post',
      contentType:        'application/json',
      payload:            JSON.stringify(payload),
      muteHttpExceptions: true,
    };

    var response     = UrlFetchApp.fetch(url, options);
    var responseData = JSON.parse(response.getContentText());

    /* Convert Gemini response format to Claude-compatible format */
    if (responseData.candidates && responseData.candidates[0]) {
      var text = responseData.candidates[0].content.parts[0].text;
      return JSON.stringify({
        content: [{ type: 'text', text: text }],
        model: 'gemini-1.5-flash',
        stop_reason: 'end_turn'
      });
    } else if (responseData.error) {
      return JSON.stringify({ error: responseData.error.message || 'Gemini API error' });
    } else {
      return JSON.stringify({ error: 'Unexpected Gemini response format' });
    }

  } catch (err) {
    return JSON.stringify({ error: err.toString() });
  }
}

/* -- writeRows ------------------------------------------------
   Writes rows from the Excel import pipeline into any register.
   Called by copilot_v2.html applyUpdate() via POST action=write.
   ------------------------------------------------------------- */
// Rev.123 (Issam, live phone test, 2026-12-04/05) — PTW-800's Work
// Completed Time stamp, round-tripped through the sheet, came back
// shifted by +11 hours (23:13 Dec 4 -> 10:13 Dec 5) even after the
// read-side TZ fix (Rev.112). Root cause, traced from the live
// numbers: every datetime this app ever stamps (Work Completed Time,
// signature timestamps, etc.) is sent to writeRows()/updateRowById()
// as a plain string with NO timezone marker — "2026-12-04T23:13", the
// device's own local wall-clock (Riyadh, since that's where the
// device is) with nothing saying so. setValues()/appendRow() then
// hand that plain string straight to Google Sheets, which auto-
// detects it as a date/time and interprets those clock numbers using
// the SPREADSHEET's own configured Time zone (File > Settings > Time
// zone) — a setting this script never reads or controls, and
// evidently NOT Asia/Riyadh (the TZ constant above only ever affected
// Utilities.formatDate() on the READ side; it has no bearing on how
// Sheets' own auto-parsing treats an incoming string on the WRITE
// side). The +11h gap matches exactly what you get if the
// spreadsheet's Time zone is set to Pacific Time (UTC-8): 23:13 "as
// Pacific" = 07:13 UTC the next day = 10:13 Riyadh — so a value typed
// as 23:13 Riyadh time is silently reinterpreted as 23:13 Pacific
// time purely because of the file's own Settings, with no warning.
// Fix: convert any such plain datetime-looking string into a REAL
// JS Date object, built explicitly as Asia/Riyadh wall-clock, before
// it ever reaches setValues()/appendRow(). A genuine Date object
// carries its own absolute, unambiguous instant — Sheets stores that
// instant directly and Apps Script reads the SAME instant back
// (via Utilities.formatDate(c, 'Asia/Riyadh', ...), Rev.112) no
// matter what the spreadsheet's own Time zone setting is or is ever
// changed to, because Sheets' locale-dependent auto-parsing of a bare
// string is never invoked at all. A pure "yyyy-MM-dd" date (no time
// component — every plain Date column) is untouched; this only
// touches a string that also carries a time of day.
var RIYADH_OFFSET_MIN_ = 3 * 60; // Asia/Riyadh is a fixed UTC+3, no DST
function riyadhLocalStringToDate_(s) {
  var m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?\s*$/);
  if (!m) return null;
  var utcMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] || 0));
  return new Date(utcMs - RIYADH_OFFSET_MIN_ * 60000);
}
function riyadhifyValues_(obj) {
  var out = {};
  Object.keys(obj).forEach(function(k) {
    var v = obj[k];
    var d = (typeof v === 'string') ? riyadhLocalStringToDate_(v) : null;
    out[k] = d || v;
  });
  return out;
}

/* -- repairOneTimezoneValue_ (Rev.123, one-off) ------------------
   The fix above only protects WRITES FROM NOW ON. Any record already
   stamped before this deploy (e.g. PTW-800 / HW-800's "Work Completed
   Time") is already sitting in the sheet as the WRONG absolute instant
   (silently reinterpreted using the spreadsheet's own Time zone
   setting at the moment it was first saved). Re-uploading the HTML
   files, or even redeploying this script, does not touch data already
   on the sheet — it only changes how FUTURE saves are written.
   Run this once, by hand, from the Apps Script editor (select this
   function in the toolbar dropdown, then Run) to correct one single
   field on one single record. It reuses the exact same
   riyadhLocalStringToDate_ conversion as the real fix, so the
   corrected value is guaranteed consistent with it.
   Example for the PTW-800 / HW-800 case:
     repairOneTimezoneValue_('hot_work_checklist', 'Record ID', 'HW-800',
                              'Work Completed Time', '2026-12-04 23:13');
   (Either 'hot_work_checklist' or 'hotwork_checklist' works — both
   tab keys point at the same real 'Hot Work Checklist' sheet.)
   ------------------------------------------------------------- */
function repairOneTimezoneValue_(tabKey, idColumnHeader, idValue, fieldName, correctRiyadhLocalValue) {
  var updates = {};
  updates[fieldName] = correctRiyadhLocalValue; // riyadhifyValues_ inside updateRowById converts this correctly
  var result = updateRowById(tabKey, idColumnHeader, idValue, updates, false);
  Logger.log(result);
  return result;
}

/* -- ensureCreatorColumns -----------------------------------------
   Rev.115 (Issam, voice, 2026-12-15) — ONE-TIME SETUP, paste this
   in and run once from the Apps Script editor's Run menu (select
   ensureCreatorColumns in the function dropdown, then Run), the
   same way repairOneTimezoneValue_ above is used for one-off fixes.

   checklist-mobile.html's new "records list → read-only slip → Edit"
   flow gates its Edit button to admins, superadmins, and whoever
   created that specific record. To check "whoever created it" it
   needs a 'Created By ID' column (plus 'Created By' for a readable
   name) on every checklist sheet — writeRows() in this file only
   ever writes a value into a column that's ALREADY a header on row 3
   of the target sheet; anything else sent from the client is quietly
   dropped, no error. Without this column added here first, every
   record's "Created By ID" would silently stay blank forever, and
   the Edit button would then only ever show for admins/superadmins
   — never wrong, just more restrictive than intended.

   This only ADDS the two header cells where missing; it never
   touches existing data, and it never tries to backfill who created
   a record that already exists (there's no way to know that for a
   record saved before this column existed — those stay "admin/
   superadmin only" to edit, which is the safe default). Safe to run
   more than once: a tab that already has both columns is left alone
   and logged as "already present".
   ------------------------------------------------------------------- */
function ensureCreatorColumns() {
  var tabKeys = [
    'hotwork_checklist', 'electrical_checklist', 'painting_checklist',
    'civil_work_checklist', 'pipeline_checklist', 'crane_checklist',
    'scaffold_inspection', 'harness_fall_protection', 'loto_register',
    'cs_entry', 'fire_protection_systems', 'eyewash_shower_testing',
    'machine_safeguarding', 'compressed_gas_inspection',
    'forklift_inspection', 'fak_inspection', 'hse_violations',
    'emergency_readiness' // Rev.118 — new sheet already gets these at creation (ensureEmergencyReadinessSheet()); listed here too so this function stays the single source of truth and running it again is a no-op either way.
  ];
  var wantCols = ['Created By ID', 'Created By'];
  var summary = [];
  tabKeys.forEach(function (tabKey) {
    var sheetName = TABS[tabKey];
    if (!sheetName) { summary.push(tabKey + ': unknown tabKey (not in TABS)'); return; }
    var sheet = findSheet(sheetName);
    if (!sheet) { summary.push(tabKey + ' (' + sheetName + '): sheet not found'); return; }
    var lastCol = sheet.getLastColumn();
    var headerRow = lastCol > 0 ? sheet.getRange(3, 1, 1, lastCol).getValues()[0] : [];
    var headerStrings = headerRow.map(function (h) { return String(h).trim(); });
    var added = [];
    wantCols.forEach(function (col) {
      if (headerStrings.indexOf(col) === -1) {
        sheet.getRange(3, sheet.getLastColumn() + 1).setValue(col);
        added.push(col);
      }
    });
    if (added.length) {
      summary.push(tabKey + ' (' + sheetName + '): added ' + added.join(', '));
    } else {
      summary.push(tabKey + ' (' + sheetName + '): already present');
    }
  });
  var report = summary.join('\n');
  Logger.log(report);
  return report;
}

/* -------------------------------------------------------------------
   ensureFireProtectionTestCategoryColumn() — Rev.118 (Issam, voice,
   2026-12-16): paste in and run ONCE from the Apps Script editor's Run
   menu, same as ensureCreatorColumns() above and for the exact same
   reason — writeRows() only keeps columns that already exist as a
   header on the sheet (row 3), so the new "Test Category"
   (Internal/Third Party) field on Fire Protection Systems Testing
   would otherwise be silently dropped on every save, mobile or
   desktop, until this column exists.

   Only ADDS the header cell if missing; never touches existing data,
   and never backfills Test Category for a record saved before this
   column existed (both checklist-mobile.html and
   fire-protection-systems-log.html already infer Internal/Third Party
   from the old Test Type wording on the fly when such a record is
   opened for editing, so nothing is lost — it just isn't written back
   to the sheet until the record is next saved). Safe to run more than
   once.
   ------------------------------------------------------------------- */
function ensureFireProtectionTestCategoryColumn() {
  var sheetName = TABS['fire_protection_systems'];
  if (!sheetName) { Logger.log('fire_protection_systems: unknown tabKey (not in TABS)'); return 'fire_protection_systems: unknown tabKey (not in TABS)'; }
  var sheet = findSheet(sheetName);
  if (!sheet) { Logger.log(sheetName + ': sheet not found'); return sheetName + ': sheet not found'; }
  var lastCol = sheet.getLastColumn();
  var headerRow = lastCol > 0 ? sheet.getRange(3, 1, 1, lastCol).getValues()[0] : [];
  var headerStrings = headerRow.map(function (h) { return String(h).trim(); });
  var report;
  if (headerStrings.indexOf('Test Category') === -1) {
    sheet.getRange(3, sheet.getLastColumn() + 1).setValue('Test Category');
    report = sheetName + ': added Test Category';
  } else {
    report = sheetName + ': already present';
  }
  Logger.log(report);
  return report;
}

/* -------------------------------------------------------------------
   ensureElectricalAndLotoColumns() — Rev.123 (Issam, voice,
   2026-12-17): paste in and run ONCE, same reason as every ensureX
   function above — writeRows() only keeps columns that already exist
   as a header on the sheet (row 3). Two unrelated additions bundled
   into one run since both came out of the same session:
     - electrical_checklist: 'Action Reference' — written by
       notifySourceElectrical() in capa-wizard.js once this checklist's
       new optional Escalate button is used (every other permit-linked
       type that already had an Escalate button has this column).
     - loto_register: 'Pre-Task Result' — the LOTO Job's own computed
       Cleared/Issues Noted result (Issam: "there is no that banner...
       it should be even for the LOTO job"), same autoResult pattern
       every other permit-linked checklist already uses.
   Safe to run more than once.
   ------------------------------------------------------------------- */
function ensureElectricalAndLotoColumns() {
  var jobs = [
    { tabKey: 'electrical_checklist', col: 'Action Reference' },
    { tabKey: 'loto_register', col: 'Pre-Task Result' }
  ];
  var summary = [];
  jobs.forEach(function (job) {
    var sheetName = TABS[job.tabKey];
    if (!sheetName) { summary.push(job.tabKey + ': unknown tabKey (not in TABS)'); return; }
    var sheet = findSheet(sheetName);
    if (!sheet) { summary.push(job.tabKey + ' (' + sheetName + '): sheet not found'); return; }
    var lastCol = sheet.getLastColumn();
    var headerRow = lastCol > 0 ? sheet.getRange(3, 1, 1, lastCol).getValues()[0] : [];
    var headerStrings = headerRow.map(function (h) { return String(h).trim(); });
    if (headerStrings.indexOf(job.col) === -1) {
      sheet.getRange(3, sheet.getLastColumn() + 1).setValue(job.col);
      summary.push(job.tabKey + ' (' + sheetName + '): added ' + job.col);
    } else {
      summary.push(job.tabKey + ' (' + sheetName + '): already present');
    }
  });
  var report = summary.join('\n');
  Logger.log(report);
  return report;
}

/* Rev.124 (Issam, voice, 2026-12-18) note: an earlier pass here added
   a new ensurePtwRedoColumns() for the Redo PTW feature's cross-link
   fields. That was unnecessary and has been removed — ptw-register.html's
   own pre-existing "Renew Permit" feature (Rev.73) already writes
   'Renewed From' / 'Renewed To' on ptw_register in production, so
   those columns already exist. ptw-mobile.html's new PM.redoPermit()
   was corrected to reuse those same two field names instead of
   inventing new ones — no column-add step needed for this feature. */

/* -------------------------------------------------------------------
   ensurePhotoEvidenceColumn() — Rev.118 (Issam, voice, 2026-12-16):
   paste in and run ONCE, same reason as the two functions above. Adds
   a "Photo Evidence" header (a compressed JPEG as a base64 data URL,
   written by checklist-mobile.html's new optional photo-attach field)
   to all 7 routine-checklist sheets, where missing. Safe to run more
   than once.

   Note for whoever maintains this sheet later: a data URL can run to
   tens of thousands of characters in one cell. Google Sheets' own
   per-cell limit is 50,000 characters — the client already compresses
   the photo before sending it to stay well under that, but a cell
   that somehow still exceeds it will simply fail to save that one
   write (writeRows()/appendRow() throws), not corrupt the sheet.
   ------------------------------------------------------------------- */
function ensurePhotoEvidenceColumn() {
  var tabKeys = [
    'fire_protection_systems', 'eyewash_shower_testing', 'machine_safeguarding',
    'compressed_gas_inspection', 'forklift_inspection', 'fak_inspection', 'hse_violations',
    // Rev.123 (Issam, voice, 2026-12-17) — "make sure that all the
    // checklist has the possibility to enclose photos": checklist-
    // mobile.html's optional photo block is no longer limited to the 7
    // routine types above — it now shows on every type's last step,
    // these 10 permit-linked ones included. hotwork_checklist and
    // loto_register are shared with their own continue-mode stages
    // (Execution/Post/Closure, Reinstatement), so adding the column
    // here covers those too — no separate tabKey needed for them.
    'hotwork_checklist', 'electrical_checklist', 'painting_checklist',
    'civil_work_checklist', 'pipeline_checklist', 'crane_checklist',
    'scaffold_inspection', 'harness_fall_protection', 'loto_register', 'cs_entry'
  ];
  var summary = [];
  tabKeys.forEach(function (tabKey) {
    var sheetName = TABS[tabKey];
    if (!sheetName) { summary.push(tabKey + ': unknown tabKey (not in TABS)'); return; }
    var sheet = findSheet(sheetName);
    if (!sheet) { summary.push(tabKey + ' (' + sheetName + '): sheet not found'); return; }
    var lastCol = sheet.getLastColumn();
    var headerRow = lastCol > 0 ? sheet.getRange(3, 1, 1, lastCol).getValues()[0] : [];
    var headerStrings = headerRow.map(function (h) { return String(h).trim(); });
    if (headerStrings.indexOf('Photo Evidence') === -1) {
      sheet.getRange(3, sheet.getLastColumn() + 1).setValue('Photo Evidence');
      summary.push(tabKey + ' (' + sheetName + '): added Photo Evidence');
      headerStrings.push('Photo Evidence');
    } else {
      summary.push(tabKey + ' (' + sheetName + '): already present');
    }
    // Rev.118 (cont.) — fak_inspection is the one tab of the 7 that
    // never had a "Remarks" column at all (the other 6 have had it
    // since their own original design). checklist-mobile.html's
    // firstaidkit type now has a Remarks field too (brings mobile's
    // First Aid Kit inspection in line with the other 6, and with
    // first-aid-kit.html's own desktop Remarks field added this same
    // round) — without this column writeRows() would silently drop it.
    if (tabKey === 'fak_inspection' && headerStrings.indexOf('Remarks') === -1) {
      sheet.getRange(3, sheet.getLastColumn() + 1).setValue('Remarks');
      summary.push(tabKey + ' (' + sheetName + '): added Remarks');
    }
  });
  var report = summary.join('\n');
  Logger.log(report);
  return report;
}

/* -------------------------------------------------------------------
   ensureCapaRoutineChecklistSourceColumns() — Rev.118 (Issam, voice,
   2026-12-16): paste in and run ONCE, same reason as the functions
   above. The "Save and Escalate to Action" button on checklist-
   mobile.html's 4 routine checklists with an ESCALATE_CFG entry (Fire
   Protection Systems Testing, Eyewash & Shower Flush Testing, Machine
   Safeguarding Inspection, Compressed Gas Inspection) now opens
   action-register.html's wizard pre-filled (capa-wizard.js was
   missing the hand-off entirely — that's why it was only ever
   showing the plain register page with no wizard). The wizard writes
   a "Source <Type> ID" column onto the CAPA/Action sheet so a
   closed-loop Action can later write "Action Reference" back to the
   checklist record that raised it — four new columns, one per type,
   same as every other escalation source already on this sheet.

   Only ADDS the header cells where missing; never touches existing
   data. Safe to run more than once.
   ------------------------------------------------------------------- */
function ensureCapaRoutineChecklistSourceColumns() {
  var sheetName = TABS['capa'];
  if (!sheetName) { Logger.log("capa: unknown tabKey (not in TABS)"); return "capa: unknown tabKey (not in TABS)"; }
  var sheet = findSheet(sheetName);
  if (!sheet) { Logger.log(sheetName + ': sheet not found'); return sheetName + ': sheet not found'; }
  var wantCols = [
    'Source Fire Protection ID', 'Source Eyewash Shower ID',
    'Source Machine Safeguard ID', 'Source Compressed Gas ID',
    'Source Emergency Readiness ID', 'Source Fire Pump Mobile ID',
    'Source Area Inspection ID', 'Source Vehicle Preuse ID',
    // Rev.123 (Issam, voice, 2026-12-17) — Electrical Work Checklist's
    // new optional "Escalate to Action" button (checklist-mobile.html),
    // the one permit-linked checklist type that never had a matching
    // "Source ... ID" column on this register, since it never had an
    // Escalate button at all before now.
    'Source Electrical Checklist ID'
  ];
  var lastCol = sheet.getLastColumn();
  var headerRow = lastCol > 0 ? sheet.getRange(3, 1, 1, lastCol).getValues()[0] : [];
  var headerStrings = headerRow.map(function (h) { return String(h).trim(); });
  var added = [];
  wantCols.forEach(function (col) {
    if (headerStrings.indexOf(col) === -1) {
      sheet.getRange(3, sheet.getLastColumn() + 1).setValue(col);
      added.push(col);
    }
  });
  var report = added.length ? (sheetName + ': added ' + added.join(', ')) : (sheetName + ': already present');
  Logger.log(report);
  return report;
}

/* -------------------------------------------------------------------
   ensureEmergencyReadinessSheet() — Rev.118 (Issam, voice,
   2026-12-16): paste in and run ONCE. Unlike every ensureX function
   above, this one doesn't just add a column to an existing sheet — the
   "Emergency Readiness Checklist" tab (TABS['emergency_readiness'])
   never existed at all, which is the actual root cause of the
   routine-checklist hub's "Unknown checklist type" error for this
   item (checklist-mobile.html's new emergencyreadiness CFG block
   has nowhere to read from or write to until this runs). Creates the
   sheet with the title/note/header-row convention saveVersion() uses
   for ' Versions', with a header row matching that new CFG block
   exactly (6 checklist items, auto-computed Overall Result/Status,
   Remarks, Photo Evidence, Action Reference for the escalate-to-
   Action hand-off). Safe to run more than once — does nothing if the
   sheet already exists.
   ------------------------------------------------------------------- */
function ensureEmergencyReadinessSheet() {
  var sheetName = TABS['emergency_readiness'];
  if (!sheetName) { Logger.log("emergency_readiness: unknown tabKey (not in TABS)"); return "emergency_readiness: unknown tabKey (not in TABS)"; }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(sheetName);
  if (sheet) {
    var report = sheetName + ': already exists — no change made';
    Logger.log(report);
    return report;
  }
  sheet = ss.insertSheet(sheetName);
  // Rev.119 (Issam, voice, 2026-12-16) — "Monthly" dropped from the
  // title (this check isn't always monthly); Frequency added as its
  // own required column right after Inspection ID, matching
  // checklist-mobile.html's own emergencyreadiness CFG field order.
  sheet.getRange('A1').setValue('SAGCO IMS — Emergency Preparedness Readiness Check');
  sheet.getRange('A2').setValue('Auto-maintained by Apps Script — do not edit manually');
  sheet.getRange('A3:R3').setValues([[
    'Inspection ID', 'Frequency', 'Date', 'Location / Area', 'Inspected By',
    'Fire Alarm Call Points Accessible and Unobstructed',
    'Emergency / Escape Lighting Functional',
    'Exit Signs Illuminated and Clearly Visible',
    'Assembly Point Signage Clear and Unobstructed',
    'Spill Kits Fully Stocked and Accessible',
    'Emergency Contact List Posted and Current',
    'Overall Result', 'Status', 'Remarks', 'Photo Evidence', 'Action Reference',
    'Created By ID', 'Created By'
  ]]);
  var report = sheetName + ': created with header row';
  Logger.log(report);
  return report;
}

/* -------------------------------------------------------------------
   ensureEmergencyReadinessFrequencyColumn() — Rev.119 (Issam, voice,
   2026-12-16): paste in and run ONCE, but only needed if
   ensureEmergencyReadinessSheet() above was already run before this
   update (i.e. the sheet already exists without a Frequency column).
   If the sheet was never created at all, the updated
   ensureEmergencyReadinessSheet() above already includes Frequency,
   so just run that one instead. Safe to run more than once either way.
   ------------------------------------------------------------------- */
function ensureEmergencyReadinessFrequencyColumn() {
  var sheetName = TABS['emergency_readiness'];
  if (!sheetName) { Logger.log("emergency_readiness: unknown tabKey (not in TABS)"); return "emergency_readiness: unknown tabKey (not in TABS)"; }
  var sheet = findSheet(sheetName);
  if (!sheet) { Logger.log(sheetName + ': sheet not found — run ensureEmergencyReadinessSheet() instead'); return sheetName + ': sheet not found — run ensureEmergencyReadinessSheet() instead'; }
  var lastCol = sheet.getLastColumn();
  var headerRow = lastCol > 0 ? sheet.getRange(3, 1, 1, lastCol).getValues()[0] : [];
  var headerStrings = headerRow.map(function (h) { return String(h).trim(); });
  var report;
  if (headerStrings.indexOf('Frequency') === -1) {
    sheet.getRange(3, sheet.getLastColumn() + 1).setValue('Frequency');
    report = sheetName + ': added Frequency';
  } else {
    report = sheetName + ': already present';
  }
  sheet.getRange('A1').setValue('SAGCO IMS — Emergency Preparedness Readiness Check');
  Logger.log(report);
  return report;
}

/* -------------------------------------------------------------------
   ensureFirePumpColumns() — Rev.119 (Issam, voice, 2026-12-16): paste
   in and run ONCE. fire-pump-mobile.html was rebuilt this round with
   the same live issue banner / Remarks-required-on-issue / optional
   photo / Save-and-Escalate mechanism as the shared checklist engine
   (it's a standalone page, so it was built by hand rather than
   through checklist-mobile.html's CFG). Adds the 3 new top-level
   columns it now writes — 'Remarks' (also duplicated inside the
   existing Checklist Data (JSON) blob's signoff.comments, for
   backward compatibility with however the desktop register already
   reads that blob), 'Photo Evidence', and 'Action Reference' (written
   back by capa-wizard.js's new notifySourceFirePump() once an escalated
   Action closes) — to the fire_pump_log sheet, where missing. Safe to
   run more than once.
   ------------------------------------------------------------------- */
function ensureFirePumpColumns() {
  var sheetName = TABS['fire_pump_log'];
  if (!sheetName) { Logger.log("fire_pump_log: unknown tabKey (not in TABS)"); return "fire_pump_log: unknown tabKey (not in TABS)"; }
  var sheet = findSheet(sheetName);
  if (!sheet) { Logger.log(sheetName + ': sheet not found'); return sheetName + ': sheet not found'; }
  var wantCols = ['Remarks', 'Photo Evidence', 'Action Reference'];
  var lastCol = sheet.getLastColumn();
  var headerRow = lastCol > 0 ? sheet.getRange(3, 1, 1, lastCol).getValues()[0] : [];
  var headerStrings = headerRow.map(function (h) { return String(h).trim(); });
  var added = [];
  wantCols.forEach(function (col) {
    if (headerStrings.indexOf(col) === -1) {
      sheet.getRange(3, sheet.getLastColumn() + 1).setValue(col);
      added.push(col);
    }
  });
  var report = added.length ? (sheetName + ': added ' + added.join(', ')) : (sheetName + ': already present');
  Logger.log(report);
  return report;
}

/* -------------------------------------------------------------------
   ensureAreaInspectionColumns() — Rev.119 (Issam, voice, 2026-12-16):
   paste in and run ONCE. area-inspection-mobile.html was given the
   same live issue banner / escalate-only-when-failed mechanism as the
   shared checklist engine this round. Adds 'Deficiency Count' and
   'Action Reference' to the area_inspection sheet, where missing, so
   an escalated Action can write back to this sheet like every other
   checklist. Safe to run more than once.
   ------------------------------------------------------------------- */
function ensureAreaInspectionColumns() {
  var sheetName = TABS['area_inspection'];
  if (!sheetName) { Logger.log("area_inspection: unknown tabKey (not in TABS)"); return "area_inspection: unknown tabKey (not in TABS)"; }
  var sheet = findSheet(sheetName);
  if (!sheet) { Logger.log(sheetName + ': sheet not found'); return sheetName + ': sheet not found'; }
  var wantCols = ['Deficiency Count', 'Action Reference'];
  var lastCol = sheet.getLastColumn();
  var headerRow = lastCol > 0 ? sheet.getRange(3, 1, 1, lastCol).getValues()[0] : [];
  var headerStrings = headerRow.map(function (h) { return String(h).trim(); });
  var added = [];
  wantCols.forEach(function (col) {
    if (headerStrings.indexOf(col) === -1) {
      sheet.getRange(3, sheet.getLastColumn() + 1).setValue(col);
      added.push(col);
    }
  });
  var report = added.length ? (sheetName + ': added ' + added.join(', ')) : (sheetName + ': already present');
  Logger.log(report);
  return report;
}

/* -------------------------------------------------------------------
   ensureVehiclePreuseColumn() — Rev.119 (Issam, voice, 2026-12-16):
   paste in and run ONCE. The toolbar's manual "⚡ Escalate to Action"
   button on vehicle-preuse-inspection.html already expects an 'Action
   Reference' column, and the page's Save button now writes to it
   automatically too — adds it where missing. Safe to run more than
   once.
   ------------------------------------------------------------------- */
function ensureVehiclePreuseColumn() {
  var sheetName = TABS['vehicle_preuse_inspection'];
  if (!sheetName) { Logger.log("vehicle_preuse_inspection: unknown tabKey (not in TABS)"); return "vehicle_preuse_inspection: unknown tabKey (not in TABS)"; }
  var sheet = findSheet(sheetName);
  if (!sheet) { Logger.log(sheetName + ': sheet not found'); return sheetName + ': sheet not found'; }
  var lastCol = sheet.getLastColumn();
  var headerRow = lastCol > 0 ? sheet.getRange(3, 1, 1, lastCol).getValues()[0] : [];
  var headerStrings = headerRow.map(function (h) { return String(h).trim(); });
  var report;
  if (headerStrings.indexOf('Action Reference') === -1) {
    sheet.getRange(3, sheet.getLastColumn() + 1).setValue('Action Reference');
    report = sheetName + ': added Action Reference';
  } else {
    report = sheetName + ': already present';
  }
  Logger.log(report);
  return report;
}

/* -------------------------------------------------------------------
   ensureViolationCategoryOtherColumn() — Rev.119 (Issam, voice,
   2026-12-16): paste in and run ONCE. writeRows()/updateRow() only
   ever write columns that already exist in the sheet's row-3 header
   (any other key in the payload is silently dropped), so the new
   "Violation Category Other" field needs this column added before
   violation-register.html's save() can actually write it. Safe to
   run more than once.
   ------------------------------------------------------------------- */
function ensureViolationCategoryOtherColumn() {
  var sheetName = TABS['hse_violations'];
  if (!sheetName) { Logger.log("hse_violations: unknown tabKey (not in TABS)"); return "hse_violations: unknown tabKey (not in TABS)"; }
  var sheet = findSheet(sheetName);
  if (!sheet) { Logger.log(sheetName + ': sheet not found'); return sheetName + ': sheet not found'; }
  var lastCol = sheet.getLastColumn();
  var headerRow = lastCol > 0 ? sheet.getRange(3, 1, 1, lastCol).getValues()[0] : [];
  var headerStrings = headerRow.map(function (h) { return String(h).trim(); });
  var report;
  if (headerStrings.indexOf('Violation Category Other') === -1) {
    sheet.getRange(3, sheet.getLastColumn() + 1).setValue('Violation Category Other');
    report = sheetName + ': added Violation Category Other';
  } else {
    report = sheetName + ': already present';
  }
  Logger.log(report);
  return report;
}

/* -------------------------------------------------------------------
   ensureAutoCapaColumns() — Rev.122 (Issam, voice, 2026-12-17): paste
   in and run ONCE. Covers two sets of columns on the ' CAPA Register'
   tab that writeRows()/updateRowById() need before they can save:
   - 'Likelihood'/'Consequence' — Rev.121's mandatory Risk Rating on
     every ACT-lane Action, documented as REQUIRED back on 2026-12-04/
     05 but never actually given its own ensureX function until now
     (a gap only just noticed while wiring up Rev.122).
   - 'Auto-Escalated From Action', 'Downgraded From CAPA', 'Downgrade
     Reason', 'Downgraded By', 'Downgrade Date' — Rev.122's own new
     auto-switch-to-CAPA / downgrade-to-Action feature (capa-wizard.js).
   - 'Owner Email' — Rev.267 (Issam, voice, 2026-12-31): capa-wizard.js
     has sent this on every CAPA save for a long time (see the comment
     on IMS_MANAGER_EMAILS above), but this column itself was never
     actually added to the live ' CAPA Register' tab, so writeRows()
     silently had nothing to write it into — the Owner's email was
     dropped on every CAPA, not just one. This is what broke the
     Owner-only Step 2-4 lock and progress-log gating (isOwnerOrAdmin_()
     has nothing to compare the logged-in email against). Run this
     once to add the column going forward; it does NOT backfill the
     Owner Email on CAPAs already raised before this ran — those rows
     need that cell filled in by hand (or just re-raise a fresh CAPA
     to confirm the fix).
   Safe to run more than once — only adds what's missing.
   ------------------------------------------------------------------- */
function ensureAutoCapaColumns() {
  var sheetName = TABS['capa'];
  if (!sheetName) { Logger.log("capa: unknown tabKey (not in TABS)"); return "capa: unknown tabKey (not in TABS)"; }
  var sheet = findSheet(sheetName);
  if (!sheet) { Logger.log(sheetName + ': sheet not found'); return sheetName + ': sheet not found'; }
  var wantCols = [
    'Likelihood', 'Consequence',
    'Auto-Escalated From Action',
    'Downgraded From CAPA', 'Downgrade Reason', 'Downgraded By', 'Downgrade Date',
    'Owner Email'
  ];
  var lastCol = sheet.getLastColumn();
  var headerRow = lastCol > 0 ? sheet.getRange(3, 1, 1, lastCol).getValues()[0] : [];
  var headerStrings = headerRow.map(function (h) { return String(h).trim(); });
  var added = [];
  wantCols.forEach(function (col) {
    if (headerStrings.indexOf(col) === -1) {
      sheet.getRange(3, sheet.getLastColumn() + 1).setValue(col);
      added.push(col);
    }
  });
  var report = added.length ? (sheetName + ': added ' + added.join(', ')) : (sheetName + ': already present');
  Logger.log(report);
  return report;
}

function writeRows(tabKey, rows) {
  /* Rev.178 (2026-12-09) — LockService added. The Spec Limits editor's
     Save button fires one concurrent request PER PARAMETER (14 for
     CPW via Promise.all), and this function's sheet.appendRow() reads
     the sheet's current last row internally to decide where to write.
     With no lock, two near-simultaneous calls can both read the same
     "last row" before either write lands, so one appends over the
     other's row — silently losing it. Issam hit exactly this: only 7
     of 14 CPW parameter rows landed on the first concurrent save.
     A script-wide lock serializes these so every row gets its own
     slot no matter how many requests land at once. */
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (lockErr) {
    return JSON.stringify({ status: 'error', message: 'Could not get write lock (busy): ' + lockErr.toString() });
  }
  try {
    var sheetName = TABS[tabKey];
    if (!sheetName) return JSON.stringify({ status: 'error', message: 'Unknown tabKey: ' + tabKey });

    var sheet = findSheet(sheetName);
    if (!sheet) return JSON.stringify({ status: 'error', message: 'Sheet not found: ' + sheetName });

    var headerRow = sheet.getRange(3, 1, 1, sheet.getLastColumn()).getValues()[0];
    var written   = 0;

    rows.forEach(function(rowObj) {
      rowObj = riyadhifyValues_(rowObj); // Rev.123 — see note above writeRows()
      var newRow = headerRow.map(function(header) {
        return rowObj[header] !== undefined ? rowObj[header] : '';
      });
      sheet.appendRow(newRow);
      written++;
    });

    appendAuditLog(
      'MASSI_WRITE',
      'writeRows: ' + written + ' rows written to ' + sheetName + ' (' + tabKey + ')',
      'massi',
      'MASSI AI Copilot'
    );

    return JSON.stringify({ status: 'ok', written: written, sheet: sheetName });
  } catch (err) {
    return JSON.stringify({ status: 'error', message: err.toString() });
  } finally {
    lock.releaseLock();
  }
}

/* -- updateRowById ----------------------------------------------
   Finds one row in a tab by matching idColumnHeader's value, and
   overwrites only the fields present in `updates` (partial patch —
   fields not included are left as they were). Added so the CAPA
   wizard can save partial progress (e.g. NC raised, containment
   and corrective action still pending) and resume later without
   writeRows()'s append-only behaviour creating a duplicate row for
   the same CAPA ID.
   Called via POST action=update.
   ------------------------------------------------------------- */
/* upsert (Issam, 2026-10-08) — opt-in, defaults to false so every
   EXISTING caller keeps today's strict "must already exist, error
   otherwise" behavior (right for editing a known incident/CAPA/etc.,
   where silently creating a row on a typo'd ID would be dangerous).
   obs_escalations is the one tab where the row genuinely does NOT
   exist yet the very first time a case is escalated — this function
   was silently failing with notFound on every first-time escalation,
   which meant the durable "this case has already been escalated"
   record was NEVER actually written, letting a second Incident or
   Action get raised for the very same Observation case. With
   upsert=true, a missing row is appended instead of erroring, built
   from `updates` for the columns given and blank for the rest, with
   the ID column itself set from idValue. */
function updateRowById(tabKey, idColumnHeader, idValue, updates, upsert) {
  /* Rev.178 (2026-12-09) — LockService added for the same reason as
     writeRows() above: the upsert branch below computes newRowIdx from
     getLastRow() with no protection, so concurrent calls (e.g. the
     Spec Limits editor's per-parameter Save requests) can race onto
     the same row just like appendRow() does in writeRows(). */
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (lockErr) {
    return JSON.stringify({ status: 'error', message: 'Could not get write lock (busy): ' + lockErr.toString() });
  }
  try {
    updates = riyadhifyValues_(updates); // Rev.123 — see note above writeRows()
    var sheetName = TABS[tabKey];
    if (!sheetName) return JSON.stringify({ status: 'error', message: 'Unknown tabKey: ' + tabKey });

    var sheet = findSheet(sheetName);
    if (!sheet) return JSON.stringify({ status: 'error', message: 'Sheet not found: ' + sheetName });

    var headerRow = sheet.getRange(3, 1, 1, sheet.getLastColumn()).getValues()[0];
    var idColIdx  = headerRow.indexOf(idColumnHeader);
    if (idColIdx < 0) return JSON.stringify({ status: 'error', message: 'ID column not found: ' + idColumnHeader });

    var lastRow = sheet.getLastRow();
    var targetRow = -1;

    if (lastRow >= 4) {
      var idValues = sheet.getRange(4, idColIdx + 1, lastRow - 3, 1).getValues();
      // Rev.179 (2026-12-13) — BUG FIX found live: the supplier portal's
      // Master Inventory update silently failed for one FE Code (058)
      // out of a whole batch, with no error — because this match was a
      // strict exact-string comparison. A single invisible stray space
      // in the sheet's own FE Code cell (easy to pick up from a copy-
      // paste, impossible to see by eye) made every update by that ID
      // match zero rows, and every caller here already treats
      // 'No row found' as a silent, best-effort failure. Trimming both
      // sides fixes exactly that class of mistake and changes nothing
      // for any pair of values that were already equal.
      var idValueTrimmed = String(idValue).trim();

      // Rev.162 (2026-12-08, re-merged here 2026-12-15 — this revision
      // had been dropped from the file this Rev.179 fix was built on
      // top of) — when this sheet tracks a 'Record Status' column,
      // a Removed row sharing the same ID as a newer Active row must
      // never win the match: Issam hit exactly this with duplicate
      // Supplier No. C1587 rows on the Contractor Register, where the
      // old Removed row (physically above) silently absorbed every
      // edit meant for the visible Active one. Scan every matching
      // row; prefer the first non-Removed match; fall back to the
      // very first match only if every row sharing this ID is
      // Removed. A tab with no Record Status column keeps the exact
      // first-match-wins behavior from before either fix.
      var statusColIdx = headerRow.indexOf('Record Status');
      var statusValues = statusColIdx >= 0 ? sheet.getRange(4, statusColIdx + 1, lastRow - 3, 1).getValues() : null;
      var firstMatchRow = -1;
      for (var i = 0; i < idValues.length; i++) {
        if (String(idValues[i][0]).trim() === idValueTrimmed) {
          if (firstMatchRow < 0) firstMatchRow = i + 4;
          if (!statusValues) { targetRow = i + 4; break; }
          var rowStatus = String(statusValues[i][0] || '').trim();
          if (rowStatus !== 'Removed') { targetRow = i + 4; break; }
        }
      }
      if (targetRow < 0 && firstMatchRow >= 0) targetRow = firstMatchRow; // every match was Removed
    }

    if (targetRow < 0) {
      if (!upsert) {
        return JSON.stringify({ status: 'error', message: 'No row found with ' + idColumnHeader + ' = ' + idValue, notFound: true });
      }
      /* Append a brand-new row: every column defaults to '', the ID
         column gets idValue, and anything present in `updates`
         overrides that default — same column-by-header mapping the
         existing-row branch below uses, just with no prior row to
         carry forward values from. */
      var insertRow = headerRow.map(function(header, idx){
        if (idx === idColIdx) return idValue;
        return updates[header] !== undefined ? updates[header] : '';
      });
      var newRowIdx = Math.max(lastRow, 3) + 1;
      sheet.getRange(newRowIdx, 1, 1, headerRow.length).setValues([insertRow]);

      appendAuditLog(
        'CAPA_UPDATE',
        'updateRowById: row ' + newRowIdx + ' in ' + sheetName + ' created via upsert (' + idColumnHeader + '=' + idValue + ')',
        'wizard', 'CAPA Wizard'
      );

      return JSON.stringify({ status: 'ok', row: newRowIdx, sheet: sheetName, created: true });
    }

    var existingRow = sheet.getRange(targetRow, 1, 1, headerRow.length).getValues()[0];
    var newRow = headerRow.map(function(header, idx) {
      return updates[header] !== undefined ? updates[header] : existingRow[idx];
    });
    sheet.getRange(targetRow, 1, 1, headerRow.length).setValues([newRow]);

    appendAuditLog(
      'CAPA_UPDATE',
      'updateRowById: row ' + targetRow + ' in ' + sheetName + ' updated (' + idColumnHeader + '=' + idValue + ')',
      'wizard', 'CAPA Wizard'
    );

    return JSON.stringify({ status: 'ok', row: targetRow, sheet: sheetName });
  } catch (err) {
    return JSON.stringify({ status: 'error', message: err.toString() });
  } finally {
    lock.releaseLock();
  }
}

/* ── Server-side login (full version) ─────────────────────────
   Person's requirement: a user added anywhere should be able to log
   in from ANY computer immediately, not just the one that created
   them. Passwords are never stored in plaintext on the sheet — only
   a SHA-256 hash, so anyone with view access to the spreadsheet
   still can't read actual passwords directly.

   REQUIRES a new column on the 'User Register' sheet, row 3 header:
   "Password Hash". This is separate from, and in addition to, the
   existing directory columns (User ID, Full Name, Username, Role,
   Job Title, Department, Email, Account Status) already in use. ── */

function hashPassword_(pw) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(pw), Utilities.Charset.UTF_8);
  return bytes.map(function (b) {
    var v = (b < 0 ? b + 256 : b);
    return (v < 16 ? '0' : '') + v.toString(16);
  }).join('');
}

function serverLogin(username, password) {
  var sheet = findSheet(TABS['users']);
  if (!sheet) return { status: 'error', message: 'User Register sheet not found on the server.' };

  var lastRow = sheet.getLastRow();
  if (lastRow < 4) return { status: 'error', message: 'No users found in the sheet.' };

  var headers = sheet.getRange(3, 1, 1, sheet.getLastColumn()).getValues()[0];
  var unIdx = headers.indexOf('Username'), pwIdx = headers.indexOf('Password Hash');
  var statusIdx = headers.indexOf('Account Status'), idIdx = headers.indexOf('User ID');
  var nameIdx = headers.indexOf('Full Name'), roleIdx = headers.indexOf('Role');
  var titleIdx = headers.indexOf('Job Title'), deptIdx = headers.indexOf('Department'), emailIdx = headers.indexOf('Email');

  if (unIdx < 0 || pwIdx < 0) {
    return { status: 'error', message: 'Sheet is missing the Username or Password Hash column — add "Password Hash" to row 3 first.' };
  }

  var data = sheet.getRange(4, 1, lastRow - 3, headers.length).getValues();
  var hash = hashPassword_(password);

  for (var i = 0; i < data.length; i++) {
    if (String(data[i][unIdx]).toLowerCase() === String(username).toLowerCase()) {
      if (statusIdx >= 0 && String(data[i][statusIdx]) !== 'Active') {
        return { status: 'error', message: 'This account is inactive. Contact the IMS Administrator.' };
      }
      if (String(data[i][pwIdx]) !== hash) {
        return { status: 'error', message: 'Incorrect password. Please try again.' };
      }
      return {
        status: 'ok',
        user: {
          id: data[i][idIdx], name: data[i][nameIdx], username: data[i][unIdx], role: data[i][roleIdx],
          title: titleIdx >= 0 ? data[i][titleIdx] : '', department: deptIdx >= 0 ? data[i][deptIdx] : '',
          email: emailIdx >= 0 ? data[i][emailIdx] : '',
        },
      };
    }
  }
  return { status: 'error', message: 'Username not found. Check spelling and try again.' };
}

/* Creates a new row or updates an existing one (matched by User ID)
   in one atomic step — payload.password is optional; when present
   it's hashed and written, when absent the existing hash (if any) is
   left untouched so an edit that doesn't touch the password doesn't
   accidentally wipe it. */
function serverSetUser(payload) {
  var sheet = findSheet(TABS['users']);
  if (!sheet) return { status: 'error', message: 'User Register sheet not found on the server.' };

  var headers = sheet.getRange(3, 1, 1, sheet.getLastColumn()).getValues()[0];
  var idIdx = headers.indexOf('User ID');
  if (idIdx < 0) return { status: 'error', message: 'Sheet is missing the User ID column.' };

  var lastRow = sheet.getLastRow();
  var targetRow = -1;
  if (lastRow >= 4) {
    var ids = sheet.getRange(4, idIdx + 1, lastRow - 3, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(payload.id)) { targetRow = i + 4; break; }
    }
  }

  var rowObj = {
    'User ID': payload.id, 'Full Name': payload.name, 'Username': payload.username, 'Role': payload.role,
    'Job Title': payload.title || '', 'Department': payload.department || '', 'Email': payload.email || '',
    'Account Status': payload.status || 'Active',
  };
  if (payload.password) rowObj['Password Hash'] = hashPassword_(payload.password);

  if (targetRow > 0) {
    var existingRow = sheet.getRange(targetRow, 1, 1, headers.length).getValues()[0];
    var newRow = headers.map(function (h, idx) { return rowObj[h] !== undefined ? rowObj[h] : existingRow[idx]; });
    sheet.getRange(targetRow, 1, 1, headers.length).setValues([newRow]);
  } else {
    if (!payload.password) return { status: 'error', message: 'A password is required when creating a brand-new user.' };
    var newRow2 = headers.map(function (h) { return rowObj[h] !== undefined ? rowObj[h] : ''; });
    sheet.appendRow(newRow2);
  }
  return { status: 'ok' };
}

/* ── Overdue CAPA notifications ───────────────────────────────
   Person's requirement: the NCR owner gets email + in-portal system
   notifications + reminders every day the CAPA stays overdue, until
   Status reaches Closed — reaching Completed alone does NOT stop the
   reminders, since a Completed-but-not-yet-verified CAPA past its due
   date is still considered overdue. The IMS Manager(s) get one weekly
   digest email of everything currently overdue, for monitoring.

   Two time-driven triggers call the two entry points below —
   scanAndNotifyOwners() daily, sendWeeklyOverdueReport() weekly.
   Neither runs on its own; call installTriggers() ONCE from the
   Apps Script editor (select it in the function dropdown, then Run)
   to actually schedule them. Re-running installTriggers() safely
   clears and recreates them rather than stacking duplicates.
   ------------------------------------------------------------- */

/* Point (Issam, voice, 2026-12-22) — "Major shows as High, Minor shows
   as Medium" everywhere a person actually reads a risk level: this is
   the server-side twin of capa-wizard.js's own displaySeverityLabel_()
   (option 1, confirmed: display-only). The sheet's stored 'Severity'
   column, and every internal comparison against the literal 'Major'/
   'Minor' strings elsewhere in this file (deadline math, filtering,
   sorting), are left exactly as they are — this is called ONLY at the
   point a severity is written into text a person reads (an email body,
   subject or table cell). */
function severityDisplayLabel_(key) {
  if (key === 'Major') return 'High';
  if (key === 'Minor') return 'Medium';
  return key;
}

function getOverdueCapaRows_() {
  var sheetName = TABS['capa'];
  var sheet = findSheet(sheetName);
  if (!sheet) return { headers: [], rows: [] };

  var lastRow = sheet.getLastRow();
  if (lastRow < 4) return { headers: [], rows: [] };

  var headers = sheet.getRange(3, 1, 1, sheet.getLastColumn()).getValues()[0];
  var data = sheet.getRange(4, 1, lastRow - 3, headers.length).getValues();

  var idIdx     = headers.indexOf('CAPA ID');
  var typeIdx   = headers.indexOf('Type');
  var statusIdx = headers.indexOf('Status');
  var dueIdx    = headers.indexOf('Due Date');
  var descIdx   = headers.indexOf('Description');
  var ownerIdx  = headers.indexOf('Owner');
  var emailIdx  = headers.indexOf('Owner Email');
  var sevIdx    = headers.indexOf('Severity');

  var overdue = [];

  data.forEach(function(row) {
    // Rev.122 (Issam, voice, 2026-12-17) — BUG FIX: this tab holds both
    // lanes (CAPA + plain Action), but this scan never excluded Action
    // rows, so an overdue Action was already being swept up here and
    // emailed as "CAPA ACT-2026-0XX is N days overdue" — wrong label.
    // Actions now get their OWN dedicated daily reminder
    // (scanAndNotifyOverdueActionOwners(), below) with correct wording
    // and the 14-day Safety-Manager CC Issam asked for, so they're
    // excluded here to avoid a second, mislabeled email for the same
    // record.
    if (typeIdx >= 0 && String(row[typeIdx]).trim() === 'Action') return;
    var status = String(row[statusIdx] || '').trim().toLowerCase();
    if (status === 'closed') return; /* reminders continue even once Completed — only stop at Closed, per the requirement */
    var dueCell = row[dueIdx];
    if (!dueCell) return;
    var due = new Date(dueCell);
    if (isNaN(due.getTime())) return;
    var daysOverdue = Math.floor((new Date() - due) / 86400000);
    if (daysOverdue < 0) return;

    overdue.push({
      id: row[idIdx], status: row[statusIdx], due: due, daysOverdue: daysOverdue,
      description: descIdx >= 0 ? row[descIdx] : '', owner: ownerIdx >= 0 ? row[ownerIdx] : '',
      ownerEmail: emailIdx >= 0 ? row[emailIdx] : '', severity: sevIdx >= 0 ? row[sevIdx] : '',
    });
  });

  return { headers: headers, rows: overdue };
}

/* Dedupe key so the same CAPA doesn't get double-notified if this
   function is accidentally run twice in one day. */
function alreadyNotifiedToday_(capaId, dateStr) {
  var sheetName = TABS['notifications'];
  var sheet = findSheet(sheetName);
  if (!sheet) return false; /* Notifications tab not created yet — don't block email sending on that */
  var lastRow = sheet.getLastRow();
  if (lastRow < 4) return false;
  var headers = sheet.getRange(3, 1, 1, sheet.getLastColumn()).getValues()[0];
  var capaIdx = headers.indexOf('CAPA ID');
  var dateIdx = headers.indexOf('Date Created');
  if (capaIdx < 0 || dateIdx < 0) return false;
  var data = sheet.getRange(4, 1, lastRow - 3, headers.length).getValues();
  for (var i = 0; i < data.length; i++) {
    if (String(data[i][capaIdx]) === String(capaId) && String(data[i][dateIdx]) === dateStr) return true;
  }
  return false;
}

/* Fires ONCE, right when a CAPA is first raised — tells the owner
   they're now responsible for it, rather than them finding out only
   once it's overdue. Separate from scanAndNotifyOwners() (which is
   the recurring daily overdue reminder) — this is a single, immediate
   heads-up at creation time. */
function notifyNewCapaOwner(p) {
  var capaId = p.capaId, ownerEmail = p.ownerEmail, ownerName = p.ownerName || '';
  if (!ownerEmail) return { status: 'error', message: 'No owner email provided.' };

  // Rev.122 (Issam, voice, 2026-12-17) — BUG FIX found while building
  // the new daily/weekly summary emails: capa-register.html was
  // renamed to action-register.html a while ago (its own deep-link
  // reader only checks ?capa=, confirmed in capa-wizard.js), so this
  // link has been 404ing since the rename — nobody noticed because the
  // owner email's wording still reads fine even with a dead link.
  var capaLink = 'https://sagcodrv-ux.github.io/sagco-im/action-register.html?capa=' + encodeURIComponent(capaId);
  var evidenceUrls = p.evidenceUrls || [];

  var message = 'You have been assigned as the owner of a new CAPA: ' + capaId
    + ' (' + (p.severity || 'severity not set') + ')'
    + (p.dueDate ? ' — due ' + p.dueDate : '')
    + '. "' + (p.description || '') + '"';

  writeNotification_(ownerEmail, capaId, message);

  /* Plain-text fallback, for mail clients that don't render HTML. */
  var evidenceLinesPlain = evidenceUrls.length
    ? '\n\nEvidence attached:\n' + evidenceUrls.map(function (u, i) { return (i + 1) + '. ' + u; }).join('\n')
    : '';
  var plainBody = 'Hi ' + ownerName + ',\n\nA new CAPA has been raised in the SAGCO IMS Portal, and you have been assigned as its owner.\n\n'
    + message + evidenceLinesPlain + '\n\nOpen it directly here: ' + capaLink + '\n\n— SAGCO IMS Portal';

  /* HTML version — a real clickable button for the CAPA link, and
     compact icon buttons for evidence, matching the same visual style
     already used in the wizard itself. Kept to inline styles only,
     since email clients don't reliably support external/embedded CSS. */
  var evidenceHtml = evidenceUrls.length
    ? '<p style="margin:16px 0 6px;font-size:13px;color:#1B2A4A"><strong>Evidence attached:</strong></p><p style="margin:0 0 16px">'
      + evidenceUrls.map(function (u, i) {
          return '<a href="' + u + '" title="Evidence ' + (i + 1) + '" style="display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;background:#EBF3FB;color:#1565C0;border:1px solid #B5D4F4;border-radius:5px;text-decoration:none;font-size:16px;margin:0 6px 6px 0">📎</a>';
        }).join('')
      + '</p>'
    : '';

  var htmlBody = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#1B2A4A;max-width:520px">'
    + '<p>Hi ' + ownerName + ',</p>'
    + '<p>A new CAPA has been raised in the SAGCO IMS Portal, and you have been assigned as its owner.</p>'
    + '<p style="background:#f9fafb;border-left:3px solid #C9A84C;padding:10px 14px;margin:16px 0">' + message + '</p>'
    + evidenceHtml
    + '<p><a href="' + capaLink + '" style="display:inline-block;background:#1B2A4A;color:#fff;text-decoration:none;font-weight:700;padding:10px 20px;border-radius:6px;font-size:13px">📂 Open CAPA in Portal</a></p>'
    + '<p style="font-size:11px;color:#7a869a;margin-top:24px">— SAGCO IMS Portal</p>'
    + '</div>';

  // Point (Issam, voice, 2026-12-20) — "the first email... CC even to
  // the safety manager": every Safety Manager found on the live Users
  // roster (same lookup as the existing overdue CC, getPatrolManagerEmails_)
  // is now CC'd on this first assignment email too.
  var ccEmails1 = getPatrolManagerEmails_(readSheet('users')).map(function (p) { return p.email; });

  try {
    var mailOpts1 = {
      to: ownerEmail,
      subject: 'New CAPA Assigned to You: ' + capaId,
      body: plainBody,
      htmlBody: htmlBody,
    };
    if (ccEmails1.length) mailOpts1.cc = ccEmails1.join(',');
    MailApp.sendEmail(mailOpts1);
  } catch (err) {
    Logger.log('Failed to email new-CAPA notification to ' + ownerEmail + ' for ' + capaId + ': ' + err);
    return { status: 'error', message: 'Notification written but email failed: ' + err };
  }

  return { status: 'ok' };
}

/* Rev.210 (Issam, voice, 2026-12-25), already established in
   injury-mobile.html's hseManagerEmail_() — matching on Job Title/Role
   TEXT ("HSE Manager", "Safety Manager", "IMS Manager", etc.) turned
   out unreliable because real titles vary, so Issam settled on one
   fixed tag, "HSEEM", typed literally into that person's Job Title (or
   Role) field — whoever carries that exact word, however the rest of
   their title reads, is the one found. Checked as a whole word
   (case-insensitive) so it doesn't accidentally match inside another
   word. This is the server-side twin of that same lookup, for the
   emails Apps Script itself sends (injury-mobile.html's version runs
   client-side against an already-loaded user list). */
function getHseemEmail_(usersData) {
  var headers = usersData.headers;
  var titleIdx = headers.indexOf('Job Title'), roleIdx = headers.indexOf('Role'),
      nameIdx = headers.indexOf('Full Name'); if (nameIdx < 0) nameIdx = headers.indexOf('Name');
  var statusIdx = headers.indexOf('Account Status'), emailIdx = headers.indexOf('Email');
  var tag = /\bHSEEM\b/i;
  for (var i = 0; i < usersData.rows.length; i++) {
    var r = usersData.rows[i];
    if (statusIdx >= 0) {
      var st = String(r[statusIdx] || 'active').trim().toLowerCase();
      if (st && st !== 'active') continue;
    }
    var title = titleIdx >= 0 ? String(r[titleIdx] || '') : '';
    var role = roleIdx >= 0 ? String(r[roleIdx] || '') : '';
    if (tag.test(title) || tag.test(role)) {
      var email = emailIdx >= 0 ? String(r[emailIdx] || '').trim() : '';
      if (email) return { name: nameIdx >= 0 ? String(r[nameIdx] || '').trim() : '', email: email };
    }
  }
  return null;
}

/* Rev.233 (Issam, voice, 2026-12-29) — reverted Rev.231/232's plan-
   stage version of this ("approve this is not in this time... this is
   after executing the CAPA... the closure approval only"). Fires once,
   when a Critical/Major CAPA's F-04 effectiveness verification passes
   (result='Yes') and the CAPA is waiting for someone to confirm its
   actual closure — see capa-wizard.js's submitVerification()/
   notifyClosureReadyForApproval_() for the one-time gate (keyed off
   'Closure Approval Requested'). To: the specific manager the OWNER
   picked for this CAPA at Step 4 (closureApproverFieldHTML(), passed
   in as approverEmail/approverName) — not a fixed Safety Manager/HSEEM
   role, since "if there is anything related to CAPA, related to
   something else, let's say environmental... it should be from
   another person." CC: every Safety Controller
   (getSafetyControllerEmails_()), for awareness regardless of topic.
   getHseemEmail_() (added Rev.232, kept defined above) is no longer
   called from this flow, but left in place in case another feature
   wants that same HSEEM lookup later. */
function notifyCapaReadyForApproval(p) {
  var capaId = p.capaId, description = p.description || '', ownerName = p.ownerName || '', dueDate = p.dueDate || '';
  var approverEmail = p.approverEmail, approverName = p.approverName || '';
  if (!approverEmail) return { status: 'error', message: 'No Closure Approver email was supplied — nobody notified.' };
  var usersData = readSheet('users');
  var toList = [approverEmail];
  var ccList = getSafetyControllerEmails_(usersData).map(function (c) { return c.email; }).filter(function (e) { return toList.indexOf(e) === -1; });

  var capaLink = 'https://sagcodrv-ux.github.io/sagco-im/action-register.html?capa=' + encodeURIComponent(capaId);
  /* Rev.276 (Issam, voice, 2027-01-01) — this action is now also fired
     by the lightweight ACT lane (capa-wizard.js's own
     notifyActionReadyForApproval_()), which has no effectiveness-
     verification step at all — "verified effective" would be wrong to
     say about a plain Action, which only ever gets logged as done.
     Branch purely on the ID's own prefix (ACT- vs CAPA-/the rest) —
     nothing else about this function needs to differ between the two. */
  var isAction = /^ACT-/.test(String(capaId));
  var kind = isAction ? 'Action' : 'CAPA';
  var message = kind + ' ' + capaId + ' (' + (p.severity || 'severity not set') + ') has been '
    + (isAction ? 'logged as done' : 'verified effective') + ' by its owner, ' + ownerName + ', and is waiting for your confirmation to close it.'
    + (dueDate ? ' Closure target: ' + dueDate + '.' : '')
    + ' "' + description + '"';

  toList.forEach(function (email) { writeNotification_(email, capaId, message); });

  var greeting = 'Hi' + (approverName ? ' ' + approverName : '') + ',';
  var plainBody = greeting + '\n\n' + message + '\n\nOpen it directly here: ' + capaLink + '\n\n— SAGCO IMS Portal';
  var htmlBody = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#1B2A4A;max-width:520px">'
    + '<p>' + greeting + '</p>'
    + '<p style="background:#f9fafb;border-left:3px solid #C9A84C;padding:10px 14px;margin:16px 0">' + message + '</p>'
    + '<p><a href="' + capaLink + '" style="display:inline-block;background:#1B2A4A;color:#fff;text-decoration:none;font-weight:700;padding:10px 20px;border-radius:6px;font-size:13px">📂 Review &amp; Confirm Closure in Portal</a></p>'
    + '<p style="font-size:11px;color:#7a869a;margin-top:24px">— SAGCO IMS Portal</p>'
    + '</div>';

  try {
    var mailOpts = {
      to: toList.join(','),
      subject: kind + ' Ready for Closure Approval: ' + capaId,
      body: plainBody,
      htmlBody: htmlBody,
    };
    if (ccList.length) mailOpts.cc = ccList.join(',');
    MailApp.sendEmail(mailOpts);
  } catch (err) {
    Logger.log('Failed to email closure-ready-for-approval notification for ' + capaId + ': ' + err);
    return { status: 'error', message: 'Notification written but email failed: ' + err };
  }

  return { status: 'ok' };
}

// Rev.276 (Issam, voice, 2027-01-01) — "verify on the CAPA whether we
// have this email that it should be sent after the complete of the
// task from the owner." This is that email: fires from
// capa-wizard.js's notifyCapaCompleted() (nested in submitProgress())
// the moment the Owner's progress log first takes a CAPA's Status to
// 'Completed' — tells whoever RAISED the CAPA (Created By Email, not
// the Closure Approver — that's a separate, later email, sent only
// once Verification passes, by notifyCapaReadyForApproval() just
// above) that the owner has finished the work, with every evidence
// link gathered so far (initial + every progress-log photo). Until
// this function existed, the action this fires ('notifyCapaCompleted')
// had no matching case at all in doPost()'s dispatch, so every call
// silently fell through to the generic 'Unknown POST action' response
// — nothing was ever sent, and nothing told anyone it had failed,
// since capa-wizard.js's own call is deliberately fire-and-forget.
function notifyCapaCompleted(p) {
  var capaId = p.capaId, ownerName = p.ownerName || '', description = p.description || '';
  var creatorEmail = p.creatorEmail;
  if (!creatorEmail) return { status: 'error', message: 'No creator (Created By Email) was supplied — nobody notified.' };
  var initialEvidenceUrls = p.initialEvidenceUrls || [];
  var progressEvidenceUrls = p.progressEvidenceUrls || [];
  var allEvidenceUrls = initialEvidenceUrls.concat(progressEvidenceUrls);

  var capaLink = 'https://sagcodrv-ux.github.io/sagco-im/action-register.html?capa=' + encodeURIComponent(capaId);
  var message = 'CAPA ' + capaId + ' (' + (p.severity || 'severity not set') + ') has been marked Completed by its owner, ' + (ownerName || 'the assigned owner') + '. "' + description + '"';

  writeNotification_(creatorEmail, capaId, message);

  var evidenceLinesPlain = allEvidenceUrls.length
    ? '\n\nEvidence (initial + every progress update):\n' + allEvidenceUrls.map(function (u, i) { return (i + 1) + '. ' + u; }).join('\n')
    : '';
  var plainBody = 'Hi,\n\n' + message + evidenceLinesPlain + '\n\nOpen it directly here: ' + capaLink + '\n\n— SAGCO IMS Portal';

  var evidenceHtml = allEvidenceUrls.length
    ? '<p style="margin:16px 0 6px;font-size:13px;color:#1B2A4A"><strong>Evidence (initial + every progress update):</strong></p><p style="margin:0 0 16px">'
      + allEvidenceUrls.map(function (u, i) {
          return '<a href="' + u + '" title="Evidence ' + (i + 1) + '" style="display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;background:#EBF3FB;color:#1565C0;border:1px solid #B5D4F4;border-radius:5px;text-decoration:none;font-size:16px;margin:0 6px 6px 0">📎</a>';
        }).join('')
      + '</p>'
    : '';
  var htmlBody = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#1B2A4A;max-width:520px">'
    + '<p>Hi,</p>'
    + '<p style="background:#f9fafb;border-left:3px solid #C9A84C;padding:10px 14px;margin:16px 0">' + message + '</p>'
    + evidenceHtml
    + '<p><a href="' + capaLink + '" style="display:inline-block;background:#1B2A4A;color:#fff;text-decoration:none;font-weight:700;padding:10px 20px;border-radius:6px;font-size:13px">📂 Open CAPA in Portal</a></p>'
    + '<p style="font-size:11px;color:#7a869a;margin-top:24px">— SAGCO IMS Portal</p>'
    + '</div>';

  try {
    MailApp.sendEmail({
      to: creatorEmail,
      subject: 'CAPA Marked Completed — Awaiting Verification: ' + capaId,
      body: plainBody,
      htmlBody: htmlBody,
    });
  } catch (err) {
    Logger.log('Failed to email CAPA-completed notification for ' + capaId + ': ' + err);
    return { status: 'error', message: 'Notification written but email failed: ' + err };
  }

  return { status: 'ok' };
}

// Rev.122 (Issam, voice, 2026-12-17) — "once you specify the owner and
// confirm the action... should be sent to the concerned person": the
// plain-Action equivalent of notifyNewCapaOwner() above. A full CAPA
// has always emailed its owner on first save; a lightweight Action
// never did until now. Called from capa-wizard.js's
// notifyNewActionOwner_(), once, the moment a genuine (non-auto-
// switched-to-CAPA) Action is first saved.
// Rev.2026-12-22 (Issam, voice) — "apply the same concept, the same
// structure done for CAPA" to this email too: the risk level folded
// into the message line, and an evidence-attached block with
// clickable icons, same as notifyNewCapaOwner() just above. The
// Open-in-Portal button and footer were already the same.
function notifyNewActionOwner(p) {
  var actionId = p.actionId, ownerEmail = p.ownerEmail, ownerName = p.ownerName || '';
  if (!ownerEmail) return { status: 'error', message: 'No owner email provided.' };

  var actionLink = 'https://sagcodrv-ux.github.io/sagco-im/action-register.html?capa=' + encodeURIComponent(actionId);
  var evidenceUrls = p.evidenceUrls || [];

  var message = 'You have been assigned as the owner of a new Action: ' + actionId
    + (p.sourceRef ? ' (raised from ' + p.sourceRef + ')' : '')
    + ' (' + (p.severity || 'severity not set') + ')'
    + (p.dueDate ? ' — due ' + p.dueDate : '')
    + '. "' + (p.description || '') + '"';

  writeNotification_(ownerEmail, actionId, message);

  var evidenceLinesPlain = evidenceUrls.length
    ? '\n\nEvidence attached:\n' + evidenceUrls.map(function (u, i) { return (i + 1) + '. ' + u; }).join('\n')
    : '';
  var plainBody = 'Hi ' + ownerName + ',\n\nA new Action has been raised in the SAGCO IMS Portal, and you have been assigned as its owner.\n\n'
    + message + evidenceLinesPlain + '\n\nOpen it directly here: ' + actionLink + '\n\n— SAGCO IMS Portal';

  var evidenceHtml = evidenceUrls.length
    ? '<p style="margin:16px 0 6px;font-size:13px;color:#1B2A4A"><strong>Evidence attached:</strong></p><p style="margin:0 0 16px">'
      + evidenceUrls.map(function (u, i) {
          return '<a href="' + u + '" title="Evidence ' + (i + 1) + '" style="display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;background:#EBF3FB;color:#1565C0;border:1px solid #B5D4F4;border-radius:5px;text-decoration:none;font-size:16px;margin:0 6px 6px 0">📎</a>';
        }).join('')
      + '</p>'
    : '';

  var htmlBody = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#1B2A4A;max-width:520px">'
    + '<p>Hi ' + ownerName + ',</p>'
    + '<p>A new Action has been raised in the SAGCO IMS Portal, and you have been assigned as its owner.</p>'
    + '<p style="background:#f9fafb;border-left:3px solid #C9A84C;padding:10px 14px;margin:16px 0">' + message + '</p>'
    + evidenceHtml
    + '<p><a href="' + actionLink + '" style="display:inline-block;background:#1B2A4A;color:#fff;text-decoration:none;font-weight:700;padding:10px 20px;border-radius:6px;font-size:13px">📂 Open Action in Portal</a></p>'
    + '<p style="font-size:11px;color:#7a869a;margin-top:24px">— SAGCO IMS Portal</p>'
    + '</div>';

  // Point (Issam, voice, 2026-12-20) — same Safety Manager CC as
  // notifyNewCapaOwner() above, for the Action lane's own first email.
  var ccEmails2 = getPatrolManagerEmails_(readSheet('users')).map(function (p) { return p.email; });

  try {
    var mailOpts2 = {
      to: ownerEmail,
      subject: 'New Action Assigned to You: ' + actionId,
      body: plainBody,
      htmlBody: htmlBody,
      name: IMS_FROM_NAME,
    };
    if (ccEmails2.length) mailOpts2.cc = ccEmails2.join(',');
    MailApp.sendEmail(mailOpts2);
  } catch (err) {
    Logger.log('Failed to email new-Action notification to ' + ownerEmail + ' for ' + actionId + ': ' + err);
    return { status: 'error', message: 'Notification written but email failed: ' + err };
  }

  return { status: 'ok' };
}

function writeNotification_(recipientEmail, capaId, message) {
  var sheetName = TABS['notifications'];
  var sheet = findSheet(sheetName);
  if (!sheet) return; /* silently skip in-portal notification if the tab doesn't exist yet; email still sends independently */
  sheet.appendRow([
    'NOTIF-' + capaId + '-' + Date.now(),
    recipientEmail || '',
    capaId,
    message,
    new Date().toISOString().split('T')[0],
    'No',
  ]);
}

/* Daily entry point: email + in-portal notification to each overdue
   CAPA's owner, once per CAPA per day. */
function scanAndNotifyOwners() {
  var result = getOverdueCapaRows_();
  var today = new Date().toISOString().split('T')[0];
  // Point (Issam, voice, 2026-12-20) — "after overdue date email...CC
  // even to the safety manager": looked up once, lazily, only if there
  // turns out to be at least one overdue CAPA to email about.
  var safetyManagerCcCapa = null;

  result.rows.forEach(function(item) {
    if (alreadyNotifiedToday_(item.id, today)) return;

    var message = 'CAPA ' + item.id + ' (' + (severityDisplayLabel_(item.severity) || 'severity not set') + ') is ' + item.daysOverdue
      + ' day' + (item.daysOverdue === 1 ? '' : 's') + ' overdue. Due date was ' + item.due.toISOString().split('T')[0]
      + '. "' + (item.description || '') + '"';

    writeNotification_(item.ownerEmail, item.id, message);

    if (item.ownerEmail) {
      if (safetyManagerCcCapa === null) {
        safetyManagerCcCapa = getPatrolManagerEmails_(readSheet('users')).map(function (p) { return p.email; });
      }
      try {
        var mailOptsOverdueCapa = {
          to: item.ownerEmail,
          subject: 'OVERDUE — CAPA ' + item.id + ' (' + item.daysOverdue + ' day' + (item.daysOverdue === 1 ? '' : 's') + ' overdue)',
          body: 'This is an automatic reminder from the SAGCO IMS Portal.\n\n' + message
            + '\n\nThis reminder will repeat daily until the CAPA is marked Closed.\n\n— SAGCO IMS Portal',
        };
        if (safetyManagerCcCapa.length) mailOptsOverdueCapa.cc = safetyManagerCcCapa.join(',');
        MailApp.sendEmail(mailOptsOverdueCapa);
      } catch (err) {
        Logger.log('Failed to email ' + item.ownerEmail + ' for ' + item.id + ': ' + err);
      }
    } else {
      Logger.log('CAPA ' + item.id + ' is overdue but has no Owner Email on file — email skipped, in-portal notification still written.');
    }
  });

  scanAndNotifyMissingContainment(); /* separate, faster-cadence check — containment deadlines are days, not weeks */
  scanAndNotifyCreatorsPendingVerification(); /* once the owner marks Completed, the CREATOR gets chased daily to follow up until Closed or reverted */

  return { status: 'ok', overdueCount: result.rows.length };
}

// Rev.122 (Issam, voice, 2026-12-17) — "if there is any action that
// overpass... without any action, without closure, that specific
// action should come to that owner as a reminder every day": the
// plain-Action equivalent of scanAndNotifyOwners() above (which, as of
// this same revision, now excludes Action rows — see
// getOverdueCapaRows_()'s own Rev.122 note).
// Rev.2026-12-22 (Issam, voice) — "I think that is better to just only
// one summary overdue actions for each owner without having a specific
// overdue email for each action... otherwise it will be a lot of
// emails for nothing" + "even for that owner email, we can state what
// is overdue and what is... pending action which is not overdue":
// rebuilt from one email PER OVERDUE ACTION into one DIGEST per owner,
// listing every open (non-Closed) Action that owner holds — an
// Overdue section (most overdue first), then an Open/Pending section
// for Actions not yet due (soonest due first). Closed Actions never
// appear, same as before. Counted from the Action's own Due Date
// (Issam's earlier explicit choice over "2 weeks from raised"). The
// Safety Manager stays CC'd on every owner's digest (Issam, voice,
// 2026-12-20), and the one-time 14-day "stuck" heads-up to the Safety
// Manager is unchanged in spirit, just now driven off the same single
// pass over the sheet.
function scanAndNotifyOverdueActionOwners() {
  var sheet = findSheet(TABS['capa']);
  if (!sheet) return { status: 'error', message: 'capa tab not found' };
  var lastRow = sheet.getLastRow();
  if (lastRow < 4) return { status: 'ok', ownersNotified: 0 };

  var headers = sheet.getRange(3, 1, 1, sheet.getLastColumn()).getValues()[0];
  var data = sheet.getRange(4, 1, lastRow - 3, headers.length).getValues();

  var idIdx = headers.indexOf('CAPA ID'), typeIdx = headers.indexOf('Type'),
      statusIdx = headers.indexOf('Status'), dueIdx = headers.indexOf('Due Date'),
      descIdx = headers.indexOf('Description'), ownerIdx = headers.indexOf('Owner'),
      emailIdx = headers.indexOf('Owner Email'), sevIdx = headers.indexOf('Severity');

  var today = new Date().toISOString().split('T')[0];
  var now = new Date();
  var tz = Session.getScriptTimeZone() || 'Asia/Riyadh';
  var byOwner = {}; // ownerEmail (lowercased) -> { owner, email, items: [] }
  var fourteenDayHits = []; // Actions crossing exactly 14 days overdue today — feeds the one-time Safety-Manager heads-up below

  data.forEach(function(row) {
    if (typeIdx < 0 || String(row[typeIdx]).trim() !== 'Action') return;
    var status = String(row[statusIdx] || '').trim().toLowerCase();
    if (status === 'closed') return; // Closed Actions never appear — Issam's explicit confirmation

    var ownerEmail = emailIdx >= 0 ? String(row[emailIdx] || '').trim() : '';
    if (!ownerEmail) {
      Logger.log('Action ' + (idIdx >= 0 ? row[idIdx] : '?') + ' is open but has no Owner Email on file — skipped from the owner digest.');
      return;
    }

    var due = null, daysOverdue = null;
    if (dueIdx >= 0 && row[dueIdx]) {
      var d = new Date(row[dueIdx]);
      if (!isNaN(d.getTime())) { due = d; daysOverdue = Math.floor((now - d) / 86400000); }
    }

    var entry = {
      id: idIdx >= 0 ? row[idIdx] : '', description: descIdx >= 0 ? row[descIdx] : '',
      owner: ownerIdx >= 0 ? row[ownerIdx] : '', due: due, daysOverdue: daysOverdue,
      severity: sevIdx >= 0 ? String(row[sevIdx] || '').trim() : '',
    };

    var key = ownerEmail.toLowerCase();
    if (!byOwner[key]) byOwner[key] = { owner: entry.owner, email: ownerEmail, items: [] };
    byOwner[key].items.push(entry);

    if (daysOverdue === 14) fourteenDayHits.push(entry);
  });

  var safetyManagerCc = null; // looked up lazily, only once there's at least one owner digest to send
  var ownersNotified = 0;

  function fmtDue(it) {
    if (!it.due) return 'no due date set';
    var dueStr = Utilities.formatDate(it.due, tz, 'yyyy-MM-dd');
    if (it.daysOverdue === null) return 'due ' + dueStr;
    if (it.daysOverdue >= 0) return 'due ' + dueStr + ' — ' + it.daysOverdue + ' day' + (it.daysOverdue === 1 ? '' : 's') + ' overdue';
    return 'due ' + dueStr + ' — ' + Math.abs(it.daysOverdue) + ' day' + (Math.abs(it.daysOverdue) === 1 ? '' : 's') + ' left';
  }
  function lineFor(it) {
    return '• ' + it.id + ' [' + (severityDisplayLabel_(it.severity) || '—') + '] — "' + (it.description || '') + '" — ' + fmtDue(it);
  }

  Object.keys(byOwner).forEach(function(key) {
    var bucket = byOwner[key];
    var ownerEmail = bucket.email;
    var dedupeKey = 'owner-digest-' + key;
    if (alreadyNotifiedToday_(dedupeKey, today)) return;

    var overdueItems = bucket.items.filter(function(it){ return it.daysOverdue !== null && it.daysOverdue >= 0; })
      .sort(function(a, b){ return b.daysOverdue - a.daysOverdue; }); // most overdue first
    var pendingItems = bucket.items.filter(function(it){ return it.daysOverdue === null || it.daysOverdue < 0; })
      .sort(function(a, b){
        var da = (a.daysOverdue === null) ? -Infinity : a.daysOverdue;
        var db = (b.daysOverdue === null) ? -Infinity : b.daysOverdue;
        return db - da; // soonest due first; no-due-date items trail
      });

    if (safetyManagerCc === null) safetyManagerCc = getPatrolManagerEmails_(readSheet('users')).map(function(p){ return p.email; });

    var message = 'OVERDUE (' + overdueItems.length + '):\n' + (overdueItems.length ? overdueItems.map(lineFor).join('\n') : 'None.')
      + '\n\nOPEN — not yet due (' + pendingItems.length + '):\n' + (pendingItems.length ? pendingItems.map(lineFor).join('\n') : 'None.');

    writeNotification_(ownerEmail, dedupeKey, 'Daily Open Actions digest: ' + overdueItems.length + ' overdue, ' + pendingItems.length + ' pending.');

    try {
      var mailOptsOwnerDigest = {
        to: ownerEmail,
        subject: 'Your Open Actions — ' + overdueItems.length + ' overdue, ' + pendingItems.length + ' pending',
        body: 'Hi ' + (bucket.owner || '') + ',\n\nThis is your automatic daily Open Actions digest from the SAGCO IMS Portal — every Action assigned to you that is not yet Closed.\n\n'
          + message + '\n\nThis reminder repeats daily until each Action is marked Closed.\n\n— SAGCO IMS Portal',
        name: IMS_FROM_NAME,
      };
      if (safetyManagerCc.length) mailOptsOwnerDigest.cc = safetyManagerCc.join(',');
      MailApp.sendEmail(mailOptsOwnerDigest);
      ownersNotified++;
    } catch (err) {
      Logger.log('Failed to email Action digest to ' + ownerEmail + ': ' + err);
    }
  });

  // One-time Safety-Manager heads-up, exactly at the 14-day mark per
  // Action (unchanged in spirit from before — alreadyNotifiedToday_
  // below stops a repeat the same day, and daysOverdue only equals 14
  // on one calendar day per Action, so no separate dedup is needed).
  if (fourteenDayHits.length) {
    if (safetyManagerCc === null) safetyManagerCc = getPatrolManagerEmails_(readSheet('users')).map(function(p){ return p.email; });
    fourteenDayHits.forEach(function(entry) {
      var dedupeKey14 = entry.id + '-14day';
      if (alreadyNotifiedToday_(dedupeKey14, today)) return;
      writeNotification_('', dedupeKey14, 'Action ' + entry.id + ' reached 14 days overdue.');
      safetyManagerCc.forEach(function(email) {
        try {
          MailApp.sendEmail({
            to: email,
            subject: 'Action stuck 14+ days overdue — ' + entry.id,
            body: 'Action ' + entry.id + ' has reached 14 days overdue with no closure.\n\n' + lineFor(entry)
              + '\n\nOwner: ' + (entry.owner || '(no owner recorded)')
              + '\n\nThis is a one-time heads-up — the owner continues to receive a daily digest until it is Closed.\n\n— SAGCO IMS Portal',
            name: IMS_FROM_NAME,
          });
        } catch (err) {
          Logger.log('Failed to CC Safety Manager ' + email + ' for ' + entry.id + ': ' + err);
        }
      });
    });
  }

  return { status: 'ok', ownersNotified: ownersNotified };
}

/* ── Creator reminder: pending verification ────────────────────
   Person's requirement: once the Owner marks a CAPA Completed, the
   CREATOR (not the Owner — different person, usually) gets a daily
   nudge to chase the verifier, until the CAPA is either Closed or
   bounced back to In Progress. Neither of those states matches
   'completed' below, so the reminder naturally stops either way. */
function scanAndNotifyCreatorsPendingVerification() {
  var sheet = findSheet(TABS['capa']);
  if (!sheet) return;
  var lastRow = sheet.getLastRow();
  if (lastRow < 4) return;

  var headers = sheet.getRange(3, 1, 1, sheet.getLastColumn()).getValues()[0];
  var data = sheet.getRange(4, 1, lastRow - 3, headers.length).getValues();

  var idIdx = headers.indexOf('CAPA ID'), statusIdx = headers.indexOf('Status');
  var creatorEmailIdx = headers.indexOf('Created By Email'), creatorNameIdx = headers.indexOf('Created By Name');
  var descIdx = headers.indexOf('Description'), sevIdx = headers.indexOf('Severity');

  var today = new Date().toISOString().split('T')[0];

  data.forEach(function(row) {
    var status = String(row[statusIdx] || '').trim().toLowerCase();
    if (status !== 'completed') return; /* only while sitting in Completed — moves out once Closed or reverted to In Progress */

    var capaId = row[idIdx];
    var creatorEmail = creatorEmailIdx >= 0 ? row[creatorEmailIdx] : '';
    if (!creatorEmail) {
      Logger.log('CAPA ' + capaId + ' is Completed and awaiting verification, but has no Created By Email on file — reminder skipped.');
      return;
    }

    var dedupeKey = capaId + '-pendingverify'; /* distinct from the other two reminder types' dedupe keys */
    if (alreadyNotifiedToday_(dedupeKey, today)) return;

    var creatorName = creatorNameIdx >= 0 ? row[creatorNameIdx] : '';
    var message = 'CAPA ' + capaId + ' (' + (sevIdx >= 0 ? row[sevIdx] : '') + ') was marked Completed by its owner and is still awaiting'
      + ' Effectiveness Verification before it can be Closed. "' + (descIdx >= 0 ? row[descIdx] : '') + '"';

    writeNotification_(creatorEmail, dedupeKey, message);

    try {
      MailApp.sendEmail({
        to: creatorEmail,
        subject: 'AWAITING VERIFICATION — CAPA ' + capaId,
        body: 'Hi ' + creatorName + ',\n\nThis is an automatic reminder from the SAGCO IMS Portal.\n\n' + message
          + '\n\nAs the person who raised this CAPA, please follow up with the verifier (Admin/IMS Manager) to get it closed.'
          + '\n\nThis reminder will repeat daily until it\'s Closed, or sent back to In Progress.\n\n— SAGCO IMS Portal',
      });
    } catch (err) {
      Logger.log('Failed to email pending-verification reminder to ' + creatorEmail + ' for ' + capaId + ': ' + err);
    }
  });
}

/* ── Containment-overdue reminders ─────────────────────────────
   Separate from the main overdue-CAPA reminder above: containment
   has its own, much tighter deadline (proc-c10.html §5 — Critical:
   same shift, Major: 5 working days, Minor: 14 working days) measured
   from Date Raised, not from the CAPA's overall Due Date. Without
   this, a CAPA with no containment logged at all would go unnoticed
   until the much later overall due date, weeks or months out.

   "Working days" here means Sunday–Thursday (Saudi's actual work
   week), not the Western Monday–Friday — worth confirming this
   assumption is correct for SAGCO specifically. */

function addWorkingDays_(startDate, days) {
  var d = new Date(startDate);
  var added = 0;
  while (added < days) {
    d.setDate(d.getDate() + 1);
    var dow = d.getDay(); /* 0=Sun ... 6=Sat; Saudi weekend is Fri(5)/Sat(6) */
    if (dow !== 5 && dow !== 6) added++;
  }
  return d;
}

function getMissingContainmentRows_() {
  var sheet = findSheet(TABS['capa']);
  if (!sheet) return [];
  var lastRow = sheet.getLastRow();
  if (lastRow < 4) return [];

  var headers = sheet.getRange(3, 1, 1, sheet.getLastColumn()).getValues()[0];
  var data = sheet.getRange(4, 1, lastRow - 3, headers.length).getValues();

  var idIdx = headers.indexOf('CAPA ID'), statusIdx = headers.indexOf('Status');
  var dateRaisedIdx = headers.indexOf('Date Raised'), sevIdx = headers.indexOf('Severity');
  var containIdx = headers.indexOf('Immediate Action'), emailIdx = headers.indexOf('Owner Email');
  var descIdx = headers.indexOf('Description');

  var today = new Date();
  var results = [];

  data.forEach(function(row) {
    var status = String(row[statusIdx] || '').trim().toLowerCase();
    if (status === 'completed' || status === 'closed') return; /* containment is moot once work is done or closed */

    var containment = String(row[containIdx] || '').trim();
    if (containment) return; /* already filled in — nothing to remind about */

    var raisedCell = row[dateRaisedIdx];
    if (!raisedCell) return;
    var raised = new Date(raisedCell);
    if (isNaN(raised.getTime())) return;

    var severity = String(row[sevIdx] || '');
    var deadline;
    if (severity === 'Critical') deadline = raised; /* same shift — effectively same day */
    else if (severity === 'Major') deadline = addWorkingDays_(raised, 5);
    else if (severity === 'Minor') deadline = addWorkingDays_(raised, 14);
    else return; /* severity not set — can't compute a deadline */

    if (today <= deadline) return; /* not overdue yet */

    var daysLate = Math.floor((today - deadline) / 86400000);
    results.push({
      id: row[idIdx], severity: severity, daysLate: daysLate,
      ownerEmail: emailIdx >= 0 ? row[emailIdx] : '', description: descIdx >= 0 ? row[descIdx] : '',
    });
  });

  return results;
}

function scanAndNotifyMissingContainment() {
  var rows = getMissingContainmentRows_();
  var today = new Date().toISOString().split('T')[0];

  rows.forEach(function(item) {
    var dedupeKey = item.id + '-containment'; /* distinct from the general overdue dedupe key, so both can fire the same day without colliding */
    if (alreadyNotifiedToday_(dedupeKey, today)) return;

    var message = 'CAPA ' + item.id + ' (' + severityDisplayLabel_(item.severity) + ') has NO containment action logged, and its containment deadline passed '
      + item.daysLate + ' day' + (item.daysLate === 1 ? '' : 's') + ' ago. "' + (item.description || '') + '"';

    writeNotification_(item.ownerEmail, dedupeKey, message);

    if (item.ownerEmail) {
      try {
        MailApp.sendEmail({
          to: item.ownerEmail,
          subject: 'CONTAINMENT OVERDUE — CAPA ' + item.id,
          body: 'This is an automatic reminder from the SAGCO IMS Portal.\n\n' + message
            + '\n\nContainment is the fastest-required step in the CAPA process — please log it as soon as possible.'
            + '\n\nThis reminder will repeat daily until containment is recorded.\n\n— SAGCO IMS Portal',
        });
      } catch (err) {
        Logger.log('Failed to email containment reminder to ' + item.ownerEmail + ' for ' + item.id + ': ' + err);
      }
    } else {
      Logger.log('CAPA ' + item.id + ' is missing containment past deadline but has no Owner Email on file.');
    }
  });
}

/* Weekly entry point: one digest email to IMS_MANAGER_EMAILS listing
   everything currently overdue. */
function sendWeeklyOverdueReport() {
  var result = getOverdueCapaRows_();
  if (!IMS_MANAGER_EMAILS.length) { Logger.log('IMS_MANAGER_EMAILS is empty — no weekly report sent.'); return; }

  var lines = result.rows.length
    ? result.rows.map(function(item) {
        return '• ' + item.id + ' — ' + (item.severity || '—') + ' — ' + item.daysOverdue + ' day(s) overdue — Owner: '
          + (item.owner || '(no owner recorded)') + ' — "' + (item.description || '') + '"';
      }).join('\n')
    : 'No overdue CAPAs this week.';

  var body = 'Weekly Overdue CAPA Report — SAGCO IMS Portal\n' + new Date().toISOString().split('T')[0]
    + '\n\n' + result.rows.length + ' CAPA(s) currently overdue:\n\n' + lines
    + '\n\nThis is generated automatically every week for monitoring and follow-up.';

  IMS_MANAGER_EMAILS.forEach(function(email) {
    try {
      MailApp.sendEmail({ to: email, subject: 'Weekly Overdue CAPA Report — ' + result.rows.length + ' overdue', body: body });
    } catch (err) {
      Logger.log('Failed to email weekly report to ' + email + ': ' + err);
    }
  });

  return { status: 'ok', overdueCount: result.rows.length, sentTo: IMS_MANAGER_EMAILS };
}

// Rev.122 (Issam, voice, 2026-12-17) — "for the daily action [summary],
// that one it should be only for super admin, for safety... safety
// controller, or even safety manager": reuses the EXACT recipient
// lookup already deployed for the Rev.121 Critical-Action alert chain
// (getSafetyControllerEmails_ already folds in admin/superadmin;
// getPatrolManagerEmails_ is "the Safety Manager" pattern this whole
// codebase already uses) rather than inventing new Job-Title strings.
function getDailyActionsSummaryEmails_(usersData) {
  var out = [], seen = {};
  getSafetyControllerEmails_(usersData).concat(getPatrolManagerEmails_(usersData)).forEach(function(p) {
    if (!p.email || seen[p.email.toLowerCase()]) return;
    seen[p.email.toLowerCase()] = true;
    out.push(p);
  });
  return out;
}

// Rev.122 — "for the weekly [CAPA summary], it should be sent to all
// managers levels, all modifiers... Admins... and Safety": broader
// than the daily list above — every Job Title containing "manager"
// (any department, not just Safety/HSE/SHEE — getPatrolManagerEmails_
// is scoped too narrowly for this one), every Role = Editor ("modifiers
// is editor", confirmed), every Role = Admin/Superadmin, plus the same
// Safety-side union the daily summary uses (covers a Safety Controller
// who may hold neither an Editor role nor a "Manager" title).
function getWeeklyCapaDigestEmails_(usersData) {
  var headers = usersData.headers;
  var nameIdx = headers.indexOf('Full Name'); if (nameIdx < 0) nameIdx = headers.indexOf('Name');
  var roleIdx = headers.indexOf('Role'), titleIdx = headers.indexOf('Job Title'),
      statusIdx = headers.indexOf('Account Status'), emailIdx = headers.indexOf('Email');
  var out = [], seen = {};
  function add(name, email) {
    if (!email || seen[email.toLowerCase()]) return;
    seen[email.toLowerCase()] = true;
    out.push({ name: name, email: email });
  }
  usersData.rows.forEach(function(r) {
    if (statusIdx >= 0) {
      var st = String(r[statusIdx] || 'active').trim().toLowerCase();
      if (st && st !== 'active') return;
    }
    var role = roleIdx >= 0 ? String(r[roleIdx] || '').trim() : '';
    var title = titleIdx >= 0 ? String(r[titleIdx] || '').trim() : '';
    if (!(/editor/i.test(role) || /admin|superadmin/i.test(role) || /manager/i.test(title))) return;
    var name = nameIdx >= 0 ? String(r[nameIdx] || '').trim() : '';
    var email = emailIdx >= 0 ? String(r[emailIdx] || '').trim() : '';
    add(name, email);
  });
  getDailyActionsSummaryEmails_(usersData).forEach(function(p) { add(p.name, p.email); });
  return out;
}

// Rev.122 (Issam, voice, 2026-12-17) — "the open action summary...
// should be sent daily": plain Actions never had any daily digest
// (only scanAndNotifyOwners(), which is per-CAPA-owner, and only for
// CAPAs). Lists every open (not Closed) Action — ACT-lane Type ===
// 'Action' rows on the ' CAPA Register' tab — same overdue test as
// getOverdueCapaRows_() but scoped to Type === 'Action' only (a CAPA,
// including an auto-escalated one, stays on the existing CAPA-owner/
// weekly-CAPA emails instead).
// Rev.2026-12-22 (Issam, voice) — "make it a format of a slip report...
// official report... a clear table, all details, and the possibility
// to have the hyperlink to check the photos": the old plain New/
// Overdue bullet-list body was confirmed hard to read on a phone, and
// never showed due date, risk level or evidence per row at all.
// Rebuilt as one HTML table — every open Action, Critical severity
// first, then most-overdue-first (both confirmed explicitly) — with a
// report-style header/footer, and two small icon-button links per row
// (one to the first carried photo, one to the Action's own Portal
// page) styled exactly like the evidence icons already used in
// notifyNewCapaOwner()/notifyNewActionOwner() above, per Issam's two
// explicit follow-ups: the photo link must show "as one picture...
// showed on the email... discussed recently" (i.e. the same icon
// style, not a bare text link), and "even for the link to action
// register should be showed as a picture icon also."
function sendDailyActionsSummary() {
  var data = readSheet('capa');
  if (data.error) { Logger.log('sendDailyActionsSummary: ' + data.error); return { status: 'error', message: data.error }; }

  var h = data.headers;
  var typeIdx = h.indexOf('Type'), idIdx = h.indexOf('CAPA ID'), statusIdx = h.indexOf('Status'),
      dueIdx = h.indexOf('Due Date'), createdIdx = h.indexOf('Date Created'),
      descIdx = h.indexOf('Description'), ownerIdx = h.indexOf('Owner'),
      sevIdx = h.indexOf('Severity'), evidIdx = h.indexOf('Initial Evidence');

  var now = new Date();
  var tz = Session.getScriptTimeZone() || 'Asia/Riyadh';
  var items = [];

  data.rows.forEach(function(r) {
    if (typeIdx < 0 || String(r[typeIdx]).trim() !== 'Action') return;
    var status = String(statusIdx >= 0 ? r[statusIdx] : '').trim().toLowerCase();
    if (status === 'closed') return;

    var due = null, daysOverdue = null;
    if (dueIdx >= 0 && r[dueIdx]) {
      var d = new Date(r[dueIdx]);
      if (!isNaN(d.getTime())) { due = d; daysOverdue = Math.floor((now - d) / 86400000); }
    }
    /* Only the FIRST carried photo is linked — Issam confirmed "one
       link for the picture", not one per photo (that fuller, one-icon-
       per-photo treatment is what the owner emails already do at
       first-save time; this daily report links the single photo so
       the row stays compact on a phone). */
    var evidenceRaw = evidIdx >= 0 ? String(r[evidIdx] || '') : '';
    var firstPhoto = evidenceRaw.split('\n').map(function(s){ return s.trim(); }).filter(Boolean)[0] || '';

    items.push({
      id: idIdx >= 0 ? r[idIdx] : '', description: descIdx >= 0 ? r[descIdx] : '',
      owner: ownerIdx >= 0 ? r[ownerIdx] : '', due: due, daysOverdue: daysOverdue,
      severity: sevIdx >= 0 ? String(r[sevIdx] || '').trim() : '', photo: firstPhoto,
    });
  });

  var usersData = readSheet('users');
  var recipients = getDailyActionsSummaryEmails_(usersData);
  if (!recipients.length) { Logger.log('sendDailyActionsSummary: no recipients found — nothing sent.'); return { status: 'error', message: 'No recipients found.' }; }

  /* Critical first, then most-overdue-first within a tier (Issam,
     voice, 2026-12-22, confirmed against Claude's proposed column/
     order plan). A record with no due date at all has nothing to
     rank it against, so it sorts to the very end of its tier. */
  var SEV_RANK = { 'Critical': 0, 'Major': 1, 'Minor': 2 };
  function rank(it) { return SEV_RANK.hasOwnProperty(it.severity) ? SEV_RANK[it.severity] : 3; }
  items.sort(function(a, b) {
    var ra = rank(a), rb = rank(b);
    if (ra !== rb) return ra - rb;
    var da = (a.daysOverdue === null) ? -Infinity : a.daysOverdue;
    var db = (b.daysOverdue === null) ? -Infinity : b.daysOverdue;
    return db - da;
  });

  var dateStr = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  var overdueCount = items.filter(function(it){ return it.daysOverdue !== null && it.daysOverdue >= 0; }).length;
  var criticalCount = items.filter(function(it){ return it.severity === 'Critical'; }).length;

  function sevColor(sev) {
    if (sev === 'Critical') return '#F0685C';
    if (sev === 'Major') return '#E8A33D';
    if (sev === 'Minor') return '#4FCB9E';
    return '#9aa5b8';
  }
  function dueText(it) {
    if (!it.due) return '—';
    var dueStr = Utilities.formatDate(it.due, tz, 'yyyy-MM-dd');
    if (it.daysOverdue === null) return dueStr;
    if (it.daysOverdue > 0) return dueStr + ' (' + it.daysOverdue + 'd overdue)';
    if (it.daysOverdue === 0) return dueStr + ' (due today)';
    return dueStr + ' (in ' + Math.abs(it.daysOverdue) + 'd)';
  }
  var actionLinkBase = 'https://sagcodrv-ux.github.io/sagco-im/action-register.html?capa=';

  /* Point (Issam, voice, 2026-12-22) — "make it a standard report...
     one professional report... showing the first two phrases, and
     once you make the mouse nearby the description, you can see the
     full remaining text": a long Description was the one column that
     could blow the table wide on a phone, so it's shortened to its
     first few words here with the full text moved onto a title=""
     tooltip (shows on hover in every desktop mail client; a phone has
     no hover, so it just reads the short version, which is the point).
     esc_() guards that attribute — a stray quote in someone's typed
     description would otherwise break the tag outright. */
  function esc_(s) {
    return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }
  function firstPhrase_(s, maxLen) {
    var text = String(s == null ? '' : s).trim();
    if (text.length <= maxLen) return text;
    var cut = text.slice(0, maxLen);
    var lastSpace = cut.lastIndexOf(' ');
    if (lastSpace > maxLen * 0.6) cut = cut.slice(0, lastSpace);
    return cut + '…';
  }

  /* Same compact icon-button style as the evidence block in
     notifyNewCapaOwner()/notifyNewActionOwner() above — kept
     consistent on purpose, per Issam's own "as well as what is showed
     on the email... discussed recently." Used for BOTH the photo link
     and the open-in-Portal link (Issam's explicit follow-up: "even for
     the link to action register should be showed as a picture icon
     also"), so every link in this report reads the same way. */
  function iconLink(url, glyph, title) {
    if (!url) return '<span style="color:#c7ccd6;font-size:13px">—</span>';
    return '<a href="' + url + '" title="' + title + '" style="display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;background:#EBF3FB;color:#1565C0;border:1px solid #B5D4F4;border-radius:5px;text-decoration:none;font-size:14px">' + glyph + '</a>';
  }

  var rowsHtml = items.map(function(it, rowIdx) {
    var openUrl = it.id ? (actionLinkBase + encodeURIComponent(it.id)) : '';
    var fullDesc = esc_(it.description || '');
    var shortDesc = esc_(firstPhrase_(it.description, 38));
    var rowBg = (rowIdx % 2) ? ' background:#fafbfc;' : '';
    return '<tr style="border-bottom:1px solid #eef0f4;' + rowBg + '">'
      + '<td style="padding:7px 8px;font-size:12px;font-weight:700;color:#1B2A4A;white-space:nowrap">' + (it.id || '—') + '</td>'
      + '<td style="padding:7px 8px;font-size:12px;color:#1B2A4A" title="' + fullDesc + '">' + shortDesc + '</td>'
      + '<td style="padding:7px 8px;font-size:12px;color:#1B2A4A;white-space:nowrap">' + esc_(it.owner || '(no owner)') + '</td>'
      + '<td style="padding:7px 8px;font-size:11px;color:#5a6679;white-space:nowrap">' + dueText(it) + '</td>'
      + '<td style="padding:7px 8px;text-align:center"><span style="display:inline-block;padding:2px 8px;border-radius:10px;background:' + sevColor(it.severity) + ';color:#fff;font-size:10px;font-weight:700">' + (severityDisplayLabel_(it.severity) || '—') + '</span></td>'
      + '<td style="padding:7px 8px;text-align:center">' + iconLink(it.photo, '📷', 'View evidence photo') + '</td>'
      + '<td style="padding:7px 8px;text-align:center">' + iconLink(openUrl, '📂', 'Open in Portal') + '</td>'
      + '</tr>';
  }).join('');

  /* Point (Issam, voice, 2026-12-22) — "no need to extend the width...
     make it a standard report with the standard layout, a professional
     report": narrowed from an earlier wider draft to 580px (a normal
     printed-report measure, not a wide dashboard table), with a plain
     letterhead — company line, report title, a thin gold rule (the
     same accent color, #C9A84C, already used across the Portal's other
     report/login screens) — rather than the bold navy banner block
     used for the one-off owner-assignment emails above; this one reads
     as a recurring report, not a single alert. */
  var htmlBody = '<div style="font-family:Arial,sans-serif;max-width:580px;margin:0 auto;color:#1B2A4A">'
    + '<div style="padding:4px 2px 14px;border-bottom:2px solid #C9A84C">'
    + '<div style="font-size:11px;letter-spacing:.04em;color:#7a869a;text-transform:uppercase">Saudi Arabian Glass Co. — SAGCO IMS Portal</div>'
    + '<div style="font-size:17px;font-weight:700;margin-top:4px">Daily Open Actions Report</div>'
    + '<div style="font-size:12px;color:#5a6679;margin-top:2px">' + dateStr + ' &nbsp;·&nbsp; ' + items.length + ' open &nbsp;·&nbsp; ' + overdueCount + ' overdue &nbsp;·&nbsp; ' + criticalCount + ' Critical</div>'
    + '</div>'
    + '<div style="padding:14px 2px;overflow-x:auto">'
    + '<table style="border-collapse:collapse;width:100%;font-family:Arial,sans-serif">'
    + '<thead><tr style="border-bottom:1px solid #1B2A4A">'
    + '<th style="padding:5px 8px;text-align:left;font-size:10px;letter-spacing:.03em;text-transform:uppercase;color:#5a6679">Action</th>'
    + '<th style="padding:5px 8px;text-align:left;font-size:10px;letter-spacing:.03em;text-transform:uppercase;color:#5a6679">Subject</th>'
    + '<th style="padding:5px 8px;text-align:left;font-size:10px;letter-spacing:.03em;text-transform:uppercase;color:#5a6679">Owner</th>'
    + '<th style="padding:5px 8px;text-align:left;font-size:10px;letter-spacing:.03em;text-transform:uppercase;color:#5a6679">Due</th>'
    + '<th style="padding:5px 8px;text-align:center;font-size:10px;letter-spacing:.03em;text-transform:uppercase;color:#5a6679">Risk</th>'
    + '<th style="padding:5px 8px;text-align:center;font-size:10px;letter-spacing:.03em;text-transform:uppercase;color:#5a6679">Photo</th>'
    + '<th style="padding:5px 8px;text-align:center;font-size:10px;letter-spacing:.03em;text-transform:uppercase;color:#5a6679">Open</th>'
    + '</tr></thead><tbody>'
    + (rowsHtml || '<tr><td colspan="7" style="padding:14px;text-align:center;color:#7a869a;font-size:12px">No open Actions.</td></tr>')
    + '</tbody></table></div>'
    + '<div style="border-top:1px solid #e5e9f0;padding:10px 2px 2px;font-size:11px;color:#7a869a">'
    + 'Generated automatically every day for Safety follow-up. — SAGCO IMS Portal'
    + '</div></div>';

  /* Plain-text fallback, same reasoning as every other HTML email in
     this file — some mail clients don't render HTML. */
  var plainBody = 'SAGCO IMS Portal — Daily Open Actions Report\n' + dateStr
    + '\n' + items.length + ' open, ' + overdueCount + ' overdue, ' + criticalCount + ' Critical\n\n'
    + (items.length
        ? items.map(function(it) {
            var openUrl = it.id ? (actionLinkBase + encodeURIComponent(it.id)) : '';
            return it.id + ' [' + (severityDisplayLabel_(it.severity) || '—') + '] — ' + (it.description || '') + ' — Owner: ' + (it.owner || '(no owner)') + ' — Due: ' + dueText(it)
              + (it.photo ? '\n  Photo: ' + it.photo : '')
              + (openUrl ? '\n  Open: ' + openUrl : '');
          }).join('\n\n')
        : 'No open Actions.')
    + '\n\nGenerated automatically every day for Safety follow-up.\n— SAGCO IMS Portal';

  var subject = 'Daily Open Actions Report — ' + items.length + ' open, ' + overdueCount + ' overdue' + (criticalCount ? ', ' + criticalCount + ' Critical' : '');
  recipients.forEach(function(p) {
    try {
      MailApp.sendEmail({ to: p.email, subject: subject, body: plainBody, htmlBody: htmlBody, name: IMS_FROM_NAME });
    } catch (err) {
      Logger.log('Failed to email daily Actions report to ' + p.email + ': ' + err);
    }
  });

  return { status: 'ok', openCount: items.length, overdueCount: overdueCount, criticalCount: criticalCount, sentTo: recipients.map(function(p){ return p.email; }) };
}

// Rev.122 (Issam, voice, 2026-12-17) — "the weekly [CAPA summary]...
// showing exactly what is the list of the pending CAPA, and if there
// is any CAPA solved within the last 7 days": a NEW function, not a
// patch to sendWeeklyOverdueReport() above (which only covers overdue
// CAPAs, emails a narrow hardcoded list, and has no "solved" section —
// left defined-but-unused rather than deleted, same convention as the
// old Crane Lifting fields). "Pending" here means every non-Closed
// CAPA (Type !== 'Action', i.e. the full CAPA lane, auto-escalated
// ones included), not just overdue ones — the weekly digest is meant
// to show the whole open pipeline, not only what's late.
function sendWeeklyCapaSummary() {
  var data = readSheet('capa');
  if (data.error) { Logger.log('sendWeeklyCapaSummary: ' + data.error); return { status: 'error', message: data.error }; }

  var h = data.headers;
  var typeIdx = h.indexOf('Type'), idIdx = h.indexOf('CAPA ID'), statusIdx = h.indexOf('Status'),
      dueIdx = h.indexOf('Due Date'), sevIdx = h.indexOf('Severity'), descIdx = h.indexOf('Description'),
      ownerIdx = h.indexOf('Owner');

  var now = new Date();
  var pending = [];
  var byId = {}; // Rev.122 — so the "solved" pass below can look a CAPA's details back up by ID

  data.rows.forEach(function(r) {
    if (typeIdx >= 0 && String(r[typeIdx]).trim() === 'Action') return; // Rev.122 — plain Actions have their own daily summary
    var status = String(statusIdx >= 0 ? r[statusIdx] : '').trim().toLowerCase();
    var entry = {
      id: idIdx >= 0 ? r[idIdx] : '', severity: sevIdx >= 0 ? r[sevIdx] : '',
      owner: ownerIdx >= 0 ? r[ownerIdx] : '', description: descIdx >= 0 ? r[descIdx] : '',
    };
    if (entry.id) byId[String(entry.id)] = entry;

    if (status !== 'closed') {
      var dueStr = '';
      if (dueIdx >= 0 && r[dueIdx]) {
        var due = new Date(r[dueIdx]);
        if (!isNaN(due.getTime())) dueStr = ' — due ' + Utilities.formatDate(due, Session.getScriptTimeZone() || 'Asia/Riyadh', 'yyyy-MM-dd');
      }
      pending.push({ id: entry.id, severity: entry.severity, owner: entry.owner, description: entry.description, dueStr: dueStr });
    }
  });

  // Rev.122 — there is no "Date Closed" column on the CAPA Register
  // itself (Status just flips to 'Closed'); the only timestamped record
  // of a closure is a '→ Closed' row on the CAPA Progress Log tab
  // (capa-wizard.js's closeWithNote()), so that log — not the main
  // sheet — is what "solved in the last 7 days" has to be read from.
  var solvedLast7Days = [];
  var logData = readSheet('capa_log');
  if (!logData.error) {
    var lh = logData.headers;
    var logIdIdx = lh.indexOf('CAPA ID'), logDateIdx = lh.indexOf('Date'), logChangeIdx = lh.indexOf('Status Change');
    var seenId = {};
    logData.rows.forEach(function(r) {
      if (logChangeIdx < 0 || String(r[logChangeIdx] || '').indexOf('Closed') === -1) return;
      var capaId = logIdIdx >= 0 ? String(r[logIdIdx] || '') : '';
      if (!capaId || seenId[capaId]) return;
      var logDate = logDateIdx >= 0 ? new Date(r[logDateIdx]) : null;
      if (!logDate || isNaN(logDate.getTime()) || (now - logDate) / 86400000 > 7) return;
      var entry = byId[capaId];
      if (!entry) return; // not a CAPA-lane record (e.g. a plain Action's own closing note), or not found — skip
      seenId[capaId] = true;
      solvedLast7Days.push(entry);
    });
  } else {
    Logger.log('sendWeeklyCapaSummary: capa_log tab not readable (' + logData.error + ') — "solved in last 7 days" section will be empty.');
  }

  var usersData = readSheet('users');
  var recipients = getWeeklyCapaDigestEmails_(usersData);
  if (!recipients.length) { Logger.log('sendWeeklyCapaSummary: no recipients found — nothing sent.'); return { status: 'error', message: 'No recipients found.' }; }

  var pendingLines = pending.length
    ? pending.map(function(it) {
        return '• ' + it.id + ' — ' + (severityDisplayLabel_(it.severity) || '—') + it.dueStr + ' — Owner: ' + (it.owner || '(no owner recorded)') + ' — "' + (it.description || '') + '"';
      }).join('\n')
    : 'None.';
  var solvedLines = solvedLast7Days.length
    ? solvedLast7Days.map(function(it) {
        return '• ' + it.id + ' — ' + (severityDisplayLabel_(it.severity) || '—') + ' — Owner: ' + (it.owner || '(no owner recorded)') + ' — "' + (it.description || '') + '"';
      }).join('\n')
    : 'None.';

  var dateStr = Utilities.formatDate(now, Session.getScriptTimeZone() || 'Asia/Riyadh', 'yyyy-MM-dd');
  var body = 'Weekly CAPA Summary — SAGCO IMS Portal\n' + dateStr
    + '\n\nPending CAPAs (' + pending.length + '):\n' + pendingLines
    + '\n\nCAPAs solved in the last 7 days (' + solvedLast7Days.length + '):\n' + solvedLines
    + '\n\nThis is generated automatically every Sunday for review.';

  var subject = 'Weekly CAPA Summary — ' + pending.length + ' pending, ' + solvedLast7Days.length + ' solved this week';
  recipients.forEach(function(p) {
    try {
      MailApp.sendEmail({ to: p.email, subject: subject, body: body, name: IMS_FROM_NAME });
    } catch (err) {
      Logger.log('Failed to email weekly CAPA summary to ' + p.email + ': ' + err);
    }
  });

  return { status: 'ok', pendingCount: pending.length, solvedCount: solvedLast7Days.length, sentTo: recipients.map(function(p){ return p.email; }) };
}

/* Run this ONCE from the Apps Script editor (function dropdown →
   installTriggers → Run) to schedule the functions above. Safe
   to re-run — it clears any triggers on these functions first,
   so it never creates duplicates. */
function installTriggers() {
  var triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function(t) {
    var fn = t.getHandlerFunction();
    if (fn === 'scanAndNotifyOwners' || fn === 'sendWeeklyOverdueReport' || fn === 'scanAndNotifyOverduePatrol'
        || fn === 'sendDailyActionsSummary' || fn === 'sendWeeklyCapaSummary'
        || fn === 'scanAndNotifyOverdueActionOwners') ScriptApp.deleteTrigger(t);
  });

  ScriptApp.newTrigger('scanAndNotifyOwners').timeBased().everyDays(1).atHour(8).create();
  // Rev.122 (Issam, voice, 2026-12-17) — plain Actions never had their
  // own per-owner overdue reminder (scanAndNotifyOwners above, as of
  // this same revision, now excludes them) — this new one picks up
  // exactly that gap, same daily cadence.
  ScriptApp.newTrigger('scanAndNotifyOverdueActionOwners').timeBased().everyDays(1).atHour(8).create();
  // Rev.122 — sendWeeklyOverdueReport's own trigger retired here
  // (function itself left defined-but-unused, per this project's
  // convention) — replaced by the new, broader sendWeeklyCapaSummary,
  // and moved to Sunday as Issam confirmed ("you can keep even Sunday,
  // no issues") — CP-101 had already recorded Sunday as the intent, but
  // the trigger itself was still firing Monday until this change.
  ScriptApp.newTrigger('sendDailyActionsSummary').timeBased().everyDays(1).atHour(8).create();
  ScriptApp.newTrigger('sendWeeklyCapaSummary').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(8).create();
  // Rev.1 (Issam, voice, 2026-11-24) — Security Patrol overdue chain;
  // every 30 min so a 2-hour threshold is never missed by more than
  // half an hour. See scanAndNotifyOverduePatrol()'s own header comment
  // for the full stage/recipient design.
  ScriptApp.newTrigger('scanAndNotifyOverduePatrol').timeBased().everyMinutes(30).create();

  Logger.log('Triggers installed: scanAndNotifyOwners daily at ~08:00, scanAndNotifyOverdueActionOwners daily at ~08:00, sendDailyActionsSummary daily at ~08:00, sendWeeklyCapaSummary every Sunday at ~08:00, scanAndNotifyOverduePatrol every 30 min.');
  return { status: 'ok' };
}

/* -- scanAlerts -----------------------------------------------
   Scans date-bearing registers for overdue / upcoming items.
   Called by massi.html and copilot_v2.html on session open.
   ------------------------------------------------------------- */
function scanAlerts() {
  var today  = new Date();
  var alerts = [];


  var DATE_RULES = [
    { tab: 'calibration',    dateField: 'Next Due',            warnDays: 30, label: 'Calibration',     page: 'calibration-register.html'  },
    { tab: 'training',       dateField: 'Next Due',            warnDays: 30, label: 'Training',         page: 'training.html'              },
    { tab: 'ppe_register',   dateField: 'Next Inspection Due', warnDays: 30, label: 'PPE Inspection',   page: 'ppe-register.html'          },
    { tab: 'fe_service_log', dateField: 'Expire Date',         warnDays: 14, label: 'Fire Extinguisher',page: 'fire-extinguisher-log.html' },
    { tab: 'capa',           dateField: 'Due Date',            warnDays:  7, label: 'CAPA',             page: 'action-register.html'       }, // Rev.122 — was capa-register.html, renamed a while ago; this reference was never updated
    { tab: 'ptw_register',   dateField: 'Expiry Date',         warnDays:  3, label: 'PTW',              page: 'ptw-register.html'          },
    { tab: 'oh_surveillance',dateField: 'Next Due',            warnDays: 30, label: 'OH Surveillance',  page: 'oh-surveillance.html'       },
    { tab: 'scaffold',       dateField: 'Next Inspection Date',warnDays:  7, label: 'Scaffold',         page: 'scaffold-inspection.html'   },
    { tab: 'crane_lifting',  dateField: 'Next Inspection Due', warnDays: 14, label: 'Crane & Lifting',  page: 'crane-lifting.html'         },
    { tab: 'fak_register',   dateField: 'Next Inspection Due', warnDays:  7, label: 'First Aid Kit',    page: 'first-aid-kit.html'         },
    { tab: 'loto_register',  dateField: 'Last Verified',       warnDays: 90, label: 'LOTO',             page: 'loto-register.html'         },
    { tab: 'cs_entry',       dateField: 'Instrument Calibration Due Date', warnDays: 14, label: 'Confined Space Gas Detector Calib', page: 'confined-space.html' },
    /* Rev.12 (Issam, 2026-10-15) — Contractor Compliance Log: four
       independent entries on the same tab, one per document type,
       each with its own warning window as Issam specified (CR and
       License both 30 days, Insurance 30 days, Induction 7 days) —
       not one shared threshold for all four. Column names are chosen
       so no two headers on this tab share a keyword substring (see
       contractor-register.html's own comments on this), since the
       matcher below finds the first header containing the rule's
       first word. */
    { tab: 'contractor_compliance', dateField: 'CR Expiry Date',        warnDays: 30, label: 'Contractor CR',         page: 'contractor-register.html' },
    { tab: 'contractor_compliance', dateField: 'License Expiry Date',   warnDays: 30, label: 'Contractor License',    page: 'contractor-register.html' },
    { tab: 'contractor_compliance', dateField: 'Insurance Expiry Date', warnDays: 30, label: 'Contractor Insurance',  page: 'contractor-register.html' },
    { tab: 'contractor_compliance', dateField: 'Induction Valid Until', warnDays:  7, label: 'Contractor Induction',  page: 'contractor-register.html' },
  ];

  DATE_RULES.forEach(function(rule) {
    try {
      var sheetName = TABS[rule.tab];
      if (!sheetName) return;
      var sheet = findSheet(sheetName);
      if (!sheet) return;

      var lastRow = sheet.getLastRow();
      if (lastRow < 4) {
        alerts.push({ sev: 'med', text: rule.label + ' register — no data entered yet', page: rule.page, id: 'empty-' + rule.tab });
        return;
      }

      var headers = sheet.getRange(3, 1, 1, sheet.getLastColumn()).getValues()[0];
      var dateIdx = -1;
      var dfLower = rule.dateField.toLowerCase().split(' ')[0];
      for (var j = 0; j < headers.length; j++) {
        if (String(headers[j]).toLowerCase().indexOf(dfLower) >= 0) { dateIdx = j; break; }
      }
      if (dateIdx < 0) return;

      var data = sheet.getRange(4, 1, lastRow - 3, sheet.getLastColumn()).getValues();
      var overdueCount = 0; var warnCount = 0;

      /* CAPA-specific: a Completed/Closed CAPA past its old due date is
         not actually overdue anymore — without this check every closed
         CAPA would permanently and incorrectly count as overdue here. */
      var statusIdx = -1;
      if (rule.tab === 'capa') {
        for (var k = 0; k < headers.length; k++) {
          if (String(headers[k]).toLowerCase().indexOf('status') >= 0) { statusIdx = k; break; }
        }
      }

      data.forEach(function(row) {
        if (statusIdx >= 0) {
          var st = String(row[statusIdx] || '').trim().toLowerCase();
          if (st === 'closed') return; /* only Closed stops counting as overdue now, matching the reminder cutoff */
        }
        var cell = row[dateIdx];
        if (!cell) return;
        var d = new Date(cell);
        if (isNaN(d.getTime())) return;
        var daysLeft = Math.floor((d - today) / 86400000);
        if (daysLeft < 0) overdueCount++;
        else if (daysLeft < rule.warnDays) warnCount++;
      });

      if (overdueCount > 0) {
        alerts.push({ sev: overdueCount > 3 ? 'crit' : 'high',
          text: rule.label + ': ' + overdueCount + ' item' + (overdueCount > 1 ? 's' : '') + ' OVERDUE',
          page: rule.page, id: 'overdue-' + rule.tab, count: overdueCount });
      } else if (warnCount > 0) {
        alerts.push({ sev: 'high',
          text: rule.label + ': ' + warnCount + ' due within ' + rule.warnDays + ' days',
          page: rule.page, id: 'warn-' + rule.tab, count: warnCount });
      }
    } catch(e) { /* silent — skip failed sheets */ }
  });

  /* KPI below target */
  try {
    var kpiSheets = SpreadsheetApp.getActiveSpreadsheet().getSheets().filter(function(s) {
      return s.getName().toLowerCase().indexOf('kpi') >= 0;
    });
    if (kpiSheets.length) {
      var kpiSheet = kpiSheets[0];
      if (kpiSheet.getLastRow() >= 4) {
        var kpiHeaders = kpiSheet.getRange(3, 1, 1, kpiSheet.getLastColumn()).getValues()[0];
        var statusIdx  = kpiHeaders.indexOf('Status');
        var nameIdx    = kpiHeaders.indexOf('KPI Name');
        if (statusIdx >= 0 && nameIdx >= 0) {
          var kpiData = kpiSheet.getRange(4, 1, kpiSheet.getLastRow() - 3, kpiSheet.getLastColumn()).getValues();
          var atRisk  = kpiData.filter(function(r) {
            return /at.risk|behind/i.test(String(r[statusIdx] || ''));
          }).map(function(r) { return r[nameIdx]; });
          if (atRisk.length > 0) {
            alerts.push({ sev: 'high',
              text: atRisk.length + ' KPI' + (atRisk.length > 1 ? 's' : '') + ' AT RISK: ' + atRisk.slice(0, 3).join(', '),
              page: 'kpi-dashboard.html', id: 'kpi-at-risk' });
          }
        }
      }
    }
  } catch(e) { /* silent */ }

  var order = { crit: 0, high: 1, med: 2 };
  alerts.sort(function(a, b) { return (order[a.sev] || 9) - (order[b.sev] || 9); });

  return JSON.stringify({ status: 'ok', alerts: alerts, scanned: today.toISOString() });
}

/* -- searchRows -----------------------------------------------
   Row-level text search across any register.
   GET ?action=search&tab=calibration&q=temperature
   ------------------------------------------------------------- */
function searchRows(tabKey, query) {
  try {
    var sheetName = TABS[tabKey];
    if (!sheetName) return JSON.stringify({ status: 'error', message: 'Unknown tabKey' });

    var sheet = findSheet(sheetName);
    if (!sheet || sheet.getLastRow() < 4) {
      return JSON.stringify({ status: 'ok', headers: [], rows: [], rowCount: 0 });
    }

    var headers = sheet.getRange(3, 1, 1, sheet.getLastColumn()).getValues()[0];
    var data    = sheet.getRange(4, 1, sheet.getLastRow() - 3, sheet.getLastColumn()).getValues();
    var qLower  = String(query).toLowerCase();

    var matches = data.filter(function(row) {
      return row.map(function(c) { return String(c || ''); }).join(' ').toLowerCase().indexOf(qLower) >= 0;
    });

    return JSON.stringify({
      status: 'ok', headers: headers, rows: matches.slice(0, 20),
      rowCount: matches.length, query: query, sheet: sheetName, tab: tabKey
    });
  } catch(err) {
    return JSON.stringify({ status: 'error', message: err.toString() });
  }
}

/* -- findSheet ------------------------------------------------
   Fuzzy sheet lookup — strips emojis, case-insensitive.
   ------------------------------------------------------------- */
function findSheet(sheetName) {
  return findSheetIn(SpreadsheetApp.getActiveSpreadsheet(), sheetName);
}

/* Same fuzzy lookup as findSheet(), but against any spreadsheet object
   passed in — not just the active one. Lets readExternalSheet() reuse
   the identical matching logic against the Observations spreadsheet. */
function findSheetIn(ss, sheetName) {
  var sheet = ss.getSheetByName(sheetName);
  if (sheet) return sheet;

  function normalize(s) {
    /* Collapse every dash-like character (en dash –, em dash —, minus
       sign −) down to a plain ASCII hyphen FIRST, before the character
       filter below. Without this, a TABS entry written with an en dash
       (e.g. '70 – LOTO Authorised Persons', copy-pasted from a template)
       would silently fail to match a live sheet tab typed by hand with
       an ordinary hyphen ('70 - LOTO Authorised Persons') — the filter
       keeps a plain '-' but strips '–' entirely, so the two normalized
       strings came out different and findSheet() returned null even
       though the sheet clearly existed with matching text otherwise. */
    return String(s)
      .replace(/[\u2010-\u2015\u2212]/g, '-')
      .replace(/[^\w\s\-&\.]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }
  var target = normalize(sheetName);
  var all    = ss.getSheets();
  for (var i = 0; i < all.length; i++) {
    if (normalize(all[i].getName()) === target) return all[i];
  }
  return null;
}

/* -- testNewFunctions -----------------------------------------
   Run from Apps Script editor to verify Rev.20 additions.
   ------------------------------------------------------------- */
function testNewFunctions() {
  Logger.log('=== Testing Rev.20 new functions ===');

  /* Test scanAlerts */
  var alertResult = JSON.parse(scanAlerts());
  Logger.log('scanAlerts: ' + alertResult.alerts.length + ' alerts found');
  alertResult.alerts.slice(0, 3).forEach(function(a) {
    Logger.log('  [' + a.sev + '] ' + a.text);
  });

  /* Test searchRows */
  var searchResult = JSON.parse(searchRows('calibration', 'meter'));
  Logger.log('searchRows calibration "meter": ' + searchResult.rowCount + ' matches');

  /* Test callClaude (requires GEMINI_API_KEY in Script Properties) */
  Logger.log('callClaude (Gemini): testing...');
  var testResult = JSON.parse(callClaude('You are a test assistant.', [{role:'user',content:'Say OK in one word'}], 50));
  if (testResult.content) Logger.log('Gemini OK: ' + testResult.content[0].text);
  else Logger.log('Gemini error: ' + JSON.stringify(testResult));

  /* Test writeRows (logs only — does NOT write) */
  Logger.log('writeRows: function defined — OK');
  Logger.log('=== Rev.20 test complete ===');
}

/* ══════════════════════════════════════════════════════════════
   FILE PICKER HTML (unchanged from Rev.19)
══════════════════════════════════════════════════════════════ */
function buildPickerHtml(docId, username) {
  var scriptUrl = ScriptApp.getService().getUrl();
  return '<!DOCTYPE html><html><head>'
    + '<meta charset="UTF-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>SAGCO IMS — Upload File</title>'
    + '<style>'
    + '*{box-sizing:border-box;margin:0;padding:0}'
    + 'body{font-family:Arial,sans-serif;background:#f0f3f9;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px}'
    + '.box{background:#fff;border-radius:12px;box-shadow:0 8px 32px rgba(0,0,0,.18);width:100%;max-width:500px;overflow:hidden}'
    + '.hdr{background:#1B2A4A;color:#fff;padding:16px 22px}'
    + '.hdr h2{font-size:14px;font-weight:700;margin-bottom:3px;display:flex;align-items:center;gap:8px}'
    + '.hdr p{font-size:10px;opacity:.65}'
    + '.body{padding:22px}'
    + '.zone{border:2px dashed #c8d4e8;border-radius:8px;padding:28px 20px;text-align:center;cursor:pointer;transition:all .15s;background:#f8fafc}'
    + '.zone:hover,.zone.over{border-color:#C9A84C;background:#fef9ed}'
    + '.zone .ico{font-size:32px;margin-bottom:8px}'
    + '.zone strong{display:block;color:#1B2A4A;font-size:13px;margin-bottom:4px}'
    + '.zone small{font-size:10px;color:#5A6478}'
    + 'input[type=file]{display:none}'
    + '.prog{margin-top:16px;display:none}'
    + '.prog-label{font-size:11px;color:#5A6478;margin-bottom:6px;display:flex;justify-content:space-between}'
    + '.prog-track{height:8px;background:#e8ecf3;border-radius:4px;overflow:hidden}'
    + '.prog-fill{height:100%;background:#C9A84C;border-radius:4px;width:0;transition:width .4s ease}'
    + '.prog-fill.done{background:#2E7D32}'
    + '.prog-fill.fail{background:#B71C1C}'
    + '.result{margin-top:14px;padding:11px 14px;border-radius:6px;font-size:12px;line-height:1.5;display:none}'
    + '.result.ok{background:#e8f5e9;border-left:4px solid #2E7D32;color:#1b5e20}'
    + '.result.err{background:#fdecea;border-left:4px solid #B71C1C;color:#7f1111}'
    + '.finfo{margin-top:12px;padding:10px 12px;background:#f0f3f9;border-radius:6px;font-size:11px;color:#1B2A4A;display:none}'
    + '.finfo strong{display:block;margin-bottom:2px}'
    + '.note{font-size:10px;color:#8899aa;text-align:center;margin-top:14px;line-height:1.5}'
    + '.btn-close{display:none;width:100%;margin-top:12px;background:#1B2A4A;color:#fff;border:none;border-radius:6px;padding:10px;font-size:12px;font-weight:700;cursor:pointer}'
    + '</style></head><body>'
    + '<div class="box">'
    +   '<div class="hdr"><h2>Upload Supporting Document</h2>'
    +     '<p>SAGCO IMS · Doc: ' + docId + ' · User: ' + username + '</p></div>'
    +   '<div class="body">'
    +     '<div class="zone" id="zone">'
    +       '<input type="file" id="fi">'
    +       '<div class="ico"></div>'
    +       '<strong>Click to select a file or drag &amp; drop</strong>'
    +       '<small>PDF · DOCX · XLSX · JPG · PNG · any format · max 25 MB</small>'
    +     '</div>'
    +     '<div class="finfo" id="finfo"><strong id="fname"></strong><span id="fsize"></span></div>'
    +     '<div class="prog" id="prog">'
    +       '<div class="prog-label"><span id="prog-txt">Uploading…</span><span id="prog-pct">0%</span></div>'
    +       '<div class="prog-track"><div class="prog-fill" id="prog-fill"></div></div>'
    +     '</div>'
    +     '<div class="result" id="result"></div>'
    +     '<button class="btn-close" id="btn-close" onclick="window.close()">Close this window</button>'
    +     '<p class="note">Files are saved to the SAGCO IMS Google Drive folder<br>and accessible to all users on all devices.</p>'
    +   '</div>'
    + '</div>'
    + '<script>'
    + 'var SCRIPT_URL=' + JSON.stringify(scriptUrl) + ';\n'
    + 'var DOC_ID='     + JSON.stringify(docId)     + ';\n'
    + 'var USERNAME='   + JSON.stringify(username)  + ';\n'
    + 'var uploading=false;\n'
    + 'var simTimer=null;\n'
    + 'var zone=document.getElementById("zone");\n'
    + 'var fi=document.getElementById("fi");\n'
    + 'var prog=document.getElementById("prog");\n'
    + 'var progFill=document.getElementById("prog-fill");\n'
    + 'var progTxt=document.getElementById("prog-txt");\n'
    + 'var progPct=document.getElementById("prog-pct");\n'
    + 'var result=document.getElementById("result");\n'
    + 'var finfo=document.getElementById("finfo");\n'
    + 'var btnClose=document.getElementById("btn-close");\n'
    + 'zone.addEventListener("click",function(e){if(!uploading&&e.target!==fi)fi.click();});\n'
    + 'zone.addEventListener("dragover",function(e){e.preventDefault();zone.classList.add("over");});\n'
    + 'zone.addEventListener("dragleave",function(){zone.classList.remove("over");});\n'
    + 'zone.addEventListener("drop",function(e){e.preventDefault();zone.classList.remove("over");if(!uploading&&e.dataTransfer.files[0])go(e.dataTransfer.files[0]);});\n'
    + 'fi.addEventListener("change",function(){if(!uploading&&fi.files[0])go(fi.files[0]);});\n'
    + 'window.addEventListener("beforeunload",function(e){if(uploading){e.preventDefault();e.returnValue="";}});\n'
    + 'function startSim(from,to,label,ms){clearInterval(simTimer);var cur=from,step=(to-from)/(ms/80);setP(cur,label);simTimer=setInterval(function(){cur=Math.min(cur+step,to);setP(Math.round(cur),label);if(cur>=to)clearInterval(simTimer);},80);}\n'
    + 'function setP(pct,label,cls){progFill.style.width=pct+"%";if(cls)progFill.className="prog-fill "+cls;if(label){progTxt.textContent=label;}progPct.textContent=pct+"%";}\n'
    + 'function go(file){'
    + 'if(file.size>26214400){showErr("File too large — max 25 MB.");return;}'
    + 'uploading=true;zone.style.opacity="0.3";zone.style.pointerEvents="none";'
    + 'finfo.style.display="block";document.getElementById("fname").textContent=file.name;'
    + 'document.getElementById("fsize").textContent=file.size>1048576?(file.size/1048576).toFixed(1)+" MB":Math.round(file.size/1024)+" KB";'
    + 'prog.style.display="block";result.style.display="none";setP(2,"Reading file…");'
    + 'var reader=new FileReader();reader.onerror=function(){showErr("Could not read the file.");};'
    + 'reader.onload=function(ev){startSim(25,75,"☁ Uploading to Google Drive…",4000);var b64=ev.target.result.split(",")[1];'
    + 'google.script.run.withSuccessHandler(function(res){clearInterval(simTimer);if(res&&res.ok){setP(100,"✅ Done!","done");showOk(res);}else{showErr((res&&res.error)||"Upload failed.");}}).withFailureHandler(function(err){clearInterval(simTimer);showErr(err.message||"Server error.");}).uploadFileFromPicker(DOC_ID,file.name,file.type||"application/octet-stream",b64,USERNAME);};'
    + 'startSim(2,25,"Reading file…",600);reader.readAsDataURL(file);}\n'
    + 'function showOk(res){result.style.display="block";result.className="result ok";result.innerHTML="✅ <strong>"+res.fileName+"</strong> saved to Google Drive.<br><small>You can now close this window.</small>";btnClose.style.display="block";uploading=false;if(window.opener){try{window.opener.postMessage({type:"IMS_FILE_UPLOADED",file:res},"*");}catch(e){}}setTimeout(function(){try{window.close();}catch(e){}try{window.location.replace("about:blank");}catch(e){}},3000);}\n'
    + 'function showErr(msg){clearInterval(simTimer);setP(100,"❌ Failed","fail");result.style.display="block";result.className="result err";result.innerHTML="❌ "+msg+"<br><small>Please try again.</small>";btnClose.style.display="block";zone.style.opacity="";zone.style.pointerEvents="";uploading=false;}\n'
    + 'btnClose.addEventListener("click",function(){try{window.close();}catch(e){}try{window.location.replace("about:blank");}catch(e){}});\n'
    + '</script></body></html>';
}

/* ══════════════════════════════════════════════════════════════
   FILE UPLOAD TO GOOGLE DRIVE
══════════════════════════════════════════════════════════════ */
function uploadFileFromPicker(docId, fileName, mimeType, base64Data, uploadedBy, caption, capturedAt) {
  try {
    var folder        = getImsFolder();
    var subFolderName = docId || 'general';
    var subFolder;
    var subFolders = folder.getFoldersByName(subFolderName);
    if (subFolders.hasNext()) { subFolder = subFolders.next(); }
    else { subFolder = folder.createFolder(subFolderName); }

    var decoded  = Utilities.base64Decode(base64Data);
    var blob     = Utilities.newBlob(decoded, mimeType || 'application/octet-stream', fileName);
    var file     = subFolder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

    var fileId       = file.getId();
    var webViewLink  = 'https://drive.google.com/file/d/' + fileId + '/view';
    var downloadLink = 'https://drive.google.com/uc?export=download&id=' + fileId;

    // Rev.2026-12-23 (Issam, voice) — caption now lands in the
    // 'Revision Note' column (previously always written '' here),
    // and capturedAt — the user-editable, pre-filled date/time from
    // the upload form — now overrides the server's own now-stamp when
    // supplied, so the recorded date/time is the one the user actually
    // set for this photo, not necessarily the instant it uploaded.
    recordAttachmentInSheet(docId, fileId, fileName, mimeType,
                            webViewLink, downloadLink, uploadedBy || 'unknown',
                            caption || '', 'attachment', capturedAt || '');

    return { ok: true, fileId: fileId, fileName: fileName, docId: docId,
             webViewLink: webViewLink, downloadLink: downloadLink,
             previewLink: 'https://drive.google.com/file/d/' + fileId + '/preview',
             source: 'drive', date: capturedAt || new Date().toISOString().split('T')[0] };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function getAttachmentBytes(fileId) {
  if (!fileId) return { ok: false, error: 'Missing fileId' };
  try {
    var file = DriveApp.getFileById(fileId);
    var blob = file.getBlob();
    var mime = blob.getContentType() || 'application/octet-stream';
    var b64  = Utilities.base64Encode(blob.getBytes());
    return { ok: true, fileId: fileId, mimeType: mime, fileName: file.getName(),
             dataUrl: 'data:' + mime + ';base64,' + b64 };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function uploadFileToDrive(params) {
  var folder = getImsFolder();
  var subFolderName = 'DOC-' + (params.docId || 'general');
  var subFolder;
  var subFolders = folder.getFoldersByName(subFolderName);
  if (subFolders.hasNext()) { subFolder = subFolders.next(); }
  else { subFolder = folder.createFolder(subFolderName); }

  var base64   = params.base64Data;
  var commaIdx = base64.indexOf(',');
  if (commaIdx >= 0) base64 = base64.substring(commaIdx + 1);

  var decoded  = Utilities.base64Decode(base64);
  var blob     = Utilities.newBlob(decoded, params.mimeType || 'application/octet-stream', params.fileName);
  var file     = subFolder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  var fileId       = file.getId();
  var webViewLink  = 'https://drive.google.com/file/d/' + fileId + '/view';
  var downloadLink = 'https://drive.google.com/uc?export=download&id=' + fileId;
  var previewLink  = 'https://drive.google.com/file/d/' + fileId + '/preview';

  recordAttachmentInSheet(params.docId, fileId, params.fileName, params.mimeType || '',
    webViewLink, downloadLink, params.uploadedBy || 'unknown',
    params.revisionNote || '', params.attachmentType || 'attachment');

  return { ok: true, fileId: fileId, fileName: params.fileName,
           webViewLink: webViewLink, downloadLink: downloadLink,
           previewLink: previewLink, folderId: subFolder.getId() };
}

/* -- uploadPtwAttachmentFile_ / getPtwAttachmentFile_ -----------
   Rev.107 (Issam, voice, 2026-12-02) — the file-storage half of the
   PTW PDF-attachment feature (method statement / risk assessment /
   JSA, enclosed in the Permit Pack as a trailing annex). Modeled
   directly on uploadFileToDrive() above: same getImsFolder(), same
   base64-with-optional-data-URL-prefix handling, same sharing
   setting. The metadata row itself (File Name, Uploaded By, etc.)
   is written by the front end via the existing generic 'write'
   action into the new ptw_attachments tab — these two functions only
   ever touch Drive, never the sheet.
   ------------------------------------------------------------- */
function uploadPtwAttachmentFile_(body) {
  try {
    var folder = getImsFolder();
    var subFolderName = 'PTW-' + (body.permitId || 'general');
    var subFolder;
    var subFolders = folder.getFoldersByName(subFolderName);
    if (subFolders.hasNext()) { subFolder = subFolders.next(); }
    else { subFolder = folder.createFolder(subFolderName); }

    var base64 = String(body.dataBase64 || '');
    var commaIdx = base64.indexOf(',');
    if (commaIdx >= 0) base64 = base64.substring(commaIdx + 1);

    var decoded = Utilities.base64Decode(base64);
    var blob = Utilities.newBlob(decoded, body.mimeType || 'application/pdf', body.fileName || 'attachment.pdf');
    var file = subFolder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

    return {
      status: 'ok',
      fileId: file.getId(),
      viewUrl: 'https://drive.google.com/file/d/' + file.getId() + '/view'
    };
  } catch (err) {
    return { status: 'error', message: err.toString() };
  }
}

function getPtwAttachmentFile_(fileId) {
  try {
    var file = DriveApp.getFileById(fileId);
    var blob = file.getBlob();
    return {
      status: 'ok',
      dataBase64: Utilities.base64Encode(blob.getBytes()),
      mimeType: blob.getContentType(),
      fileName: file.getName()
    };
  } catch (err) {
    return { status: 'error', message: err.toString() };
  }
}

function deleteAttachmentFromSheet(fileId, docId) {
  try {
    var ss    = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(' Attachments');
    if (!sheet) return { ok: false, error: 'Attachments sheet not found' };
    var data = sheet.getDataRange().getValues();
    for (var i = data.length - 1; i >= 3; i--) {
      if (String(data[i][1]) === fileId) {
        sheet.deleteRow(i + 1);
        updateAttachmentCount(docId);
        return { ok: true, fileId: fileId, rowDeleted: i + 1 };
      }
    }
    return { ok: false, error: 'File not found: ' + fileId };
  } catch(err) { return { ok: false, error: err.message }; }
}

// Rev.2026-12-23 (Issam, voice) — edits an existing attachment row's
// own caption ('Revision Note') and/or date ('Upload Date') in place,
// matched the same way deleteAttachmentFromSheet() finds its row (by
// File ID in column B). docId isn't strictly needed to locate the row
// (fileId alone is unique) but is still required and checked against
// column A, same defensive match every other per-doc attachment call
// on this sheet makes, so a fileId can't be edited against the wrong
// drill/document by mistake. Either caption or capturedAt can be
// passed alone — only the column actually supplied is overwritten,
// so clearing a field intentionally takes an explicit empty string,
// never happens from simply omitting the other.
function updateAttachmentInSheet(fileId, docId, caption, capturedAt) {
  try {
    var ss    = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(' Attachments');
    if (!sheet) return { ok: false, error: 'Attachments sheet not found' };
    var data = sheet.getDataRange().getValues();
    for (var i = 3; i < data.length; i++) {
      if (String(data[i][1]) === fileId && String(data[i][0]) === String(docId)) {
        if (caption !== undefined && caption !== null) sheet.getRange(i + 1, 10).setValue(caption);
        if (capturedAt !== undefined && capturedAt !== null && capturedAt !== '') sheet.getRange(i + 1, 5).setValue(capturedAt);
        return { ok: true, fileId: fileId };
      }
    }
    return { ok: false, error: 'File not found: ' + fileId };
  } catch(err) { return { ok: false, error: err.message }; }
}

function saveDocumentRecord(params) {
  try {
    var ss    = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName('Document Register');
    if (!sheet) {
      var sheets = ss.getSheets();
      for (var i = 0; i < sheets.length; i++) {
        if (sheets[i].getName().toLowerCase().replace(/[^\w]/g,'').indexOf('documentregister') >= 0) {
          sheet = sheets[i]; break;
        }
      }
    }
    if (!sheet) return { ok: false, error: 'Document Register sheet not found' };

    var data    = sheet.getDataRange().getValues();
    var headers = data[2] || [];

    function findCol(names) {
      for (var n = 0; n < names.length; n++) {
        for (var c = 0; c < headers.length; c++)
          if (String(headers[c]) === names[n]) return c;
        for (var c2 = 0; c2 < headers.length; c2++)
          if (String(headers[c2]).toLowerCase().replace(/[\s\._]/g,'') ===
              names[n].toLowerCase().replace(/[\s\._]/g,'')) return c2;
      }
      return -1;
    }

    var cols = {
      id: findCol(['Doc ID']), number: findCol(['Document Number']),
      title: findCol(['Document Title']), rev: findCol(['Current Rev.']),
      type: findCol(['Document Type']), status: findCol(['Status']),
      issued: findCol(['Date of Issue']), reviewDue: findCol(['Review Due Date']),
      owner: findCol(['Document Owner']), deleted: findCol(['Deleted']),
      deletedAt: findCol(['Deleted At']), approvalStatus: findCol(['Approval Status']),
      pages: findCol(['Pages','Linked Pages']),
    };

    var existingRow = -1;
    for (var r = 3; r < data.length; r++) {
      if (cols.id >= 0 && String(data[r][cols.id]) === String(params.docId)) {
        existingRow = r + 1; break;
      }
    }

    var rowData = headers.map(function(h, c) {
      var key = Object.keys(cols).find(function(k){ return cols[k] === c; });
      if (!key) return existingRow > 0 ? (data[existingRow - 1][c] || '') : '';
      var map = { id:'docId', number:'docNumber', title:'title', rev:'rev',
                  type:'type', status:'status', issued:'issued',
                  reviewDue:'reviewDue', owner:'owner', deleted:'deleted',
                  deletedAt:'deletedAt', approvalStatus:'approvalStatus', pages:'pages' };
      return params[map[key]] || '';
    });

    if (existingRow > 0) {
      sheet.getRange(existingRow, 1, 1, rowData.length).setValues([rowData]);
    } else {
      sheet.getRange(sheet.getLastRow() + 1, 1, 1, rowData.length).setValues([rowData]);
    }
    return { ok: true, docId: params.docId, action: existingRow > 0 ? 'updated' : 'added' };
  } catch(err) { return { ok: false, error: err.message }; }
}

function listAllVersions() {
  var ss    = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(' Versions');
  if (!sheet) return { versions: [] };
  var data = sheet.getDataRange().getValues();
  var versions = [];
  for (var i = 3; i < data.length; i++) {
    if (data[i][0] && data[i][1]) versions.push({ docId: String(data[i][0]), rev: String(data[i][1]) });
  }
  return { versions: versions };
}

function listVersions(docId) {
  var ss    = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(' Versions');
  if (!sheet) return { versions: [] };
  var data = sheet.getDataRange().getValues();
  var versions = [];
  for (var i = 3; i < data.length; i++) {
    var row = data[i];
    if (String(row[0]) === docId && row[1]) {
      versions.push({ docId: String(row[0]), rev: String(row[1]), ts: String(row[2]),
                      note: String(row[3]), user: String(row[4]), fileName: String(row[5] || ''),
                      webViewLink: String(row[6] || ''), downloadLink: String(row[7] || '') });
    }
  }
  versions.sort(function(a, b) {
    return String(b.rev).localeCompare(String(a.rev), undefined, {numeric: true});
  });
  return { versions: versions, docId: docId };
}

function saveVersion(params) {
  var ss    = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(' Versions');
  if (!sheet) {
    sheet = ss.insertSheet(' Versions');
    sheet.getRange('A1').setValue('SAGCO IMS — Document Version History');
    sheet.getRange('A2').setValue('Auto-maintained by Apps Script — do not edit manually');
    sheet.getRange('A3:H3').setValues([['Doc ID','Revision','Date','Change Description',
      'Updated By','File Name','View Link','Download Link']]);
  }
  sheet.getRange(sheet.getLastRow() + 1, 1, 1, 8).setValues([[
    params.docId || '', params.rev || '',
    params.ts    || new Date().toISOString().split('T')[0],
    params.note  || '', params.user || '',
    params.fileName || '', params.webViewLink || '', params.downloadLink || '',
  ]]);
  updateDocumentRev(params.docId, params.rev);
  return { ok: true, docId: params.docId, rev: params.rev };
}

function updateDocumentRev(docId, rev) {
  try {
    var ss    = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName('Document Register') || ss.getSheetByName(' Document Register');
    if (!sheet) return;
    var data    = sheet.getDataRange().getValues();
    var headers = data[2] || [];
    var idCol = -1; var revCol = -1;
    for (var c = 0; c < headers.length; c++) {
      if (String(headers[c]) === 'Doc ID') idCol = c;
      if (String(headers[c]) === 'Current Rev.') revCol = c;
    }
    if (idCol < 0 || revCol < 0) return;
    for (var r = 3; r < data.length; r++) {
      if (String(data[r][idCol]) === String(docId)) {
        sheet.getRange(r + 1, revCol + 1).setValue(rev); return;
      }
    }
  } catch(e) { Logger.log('updateDocumentRev error: ' + e.message); }
}

function deleteFileFromDrive(fileId) {
  try { DriveApp.getFileById(fileId).setTrashed(true); return { ok: true, fileId: fileId }; }
  catch (err) { return { ok: false, error: err.message }; }
}

/* ══════════════════════════════════════════════════════════════
   DOCUMENT REGISTER — READ
══════════════════════════════════════════════════════════════ */
function readAllDocuments() {
  var ss    = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(' Document Register');
  if (!sheet) return { error: 'Document Register sheet not found', docs: [] };
  var data    = sheet.getDataRange().getValues();
  if (data.length < 4) return { docs: [] };
  var headers = data[2];
  var docs    = [];
  for (var i = 3; i < data.length; i++) {
    var row = data[i];
    if (!row[0]) continue;
    var doc = {};
    headers.forEach(function(h, idx) { doc[h] = String(row[idx] || ''); });
    doc._attachments = getAttachmentsForDoc(doc['Doc ID'] || doc[headers[0]]);
    docs.push(doc);
  }
  return { docs: docs, count: docs.length };
}

function readDocument(docId) {
  var all = readAllDocuments();
  if (all.error) return all;
  var doc = all.docs.find(function(d) { return d['Doc ID'] === docId; });
  if (!doc) return { error: 'Document not found: ' + docId };
  doc._attachments = getAttachmentsForDoc(docId);
  return { doc: doc };
}

function listDocumentFiles(docId) {
  return { files: getAttachmentsForDoc(docId), docId: docId };
}

function getAttachmentsForDoc(docId) {
  var ss    = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(' Attachments');
  if (!sheet) return [];
  var data = sheet.getDataRange().getValues();
  if (data.length < 4) return [];
  var files = [];
  for (var i = 3; i < data.length; i++) {
    var row = data[i];
    if (String(row[0]) === docId && row[1]) {
      files.push({ docId: String(row[0]), fileId: String(row[1]), fileName: String(row[2]),
                   mimeType: String(row[3]), uploadedDate: String(row[4]), uploadedBy: String(row[5]),
                   webViewLink: String(row[6]), downloadLink: String(row[7]),
                   attachType: String(row[8] || 'attachment'), revNote: String(row[9] || ''),
                   size: String(row[10] || '') });
    }
  }
  return files;
}

function recordAttachmentInSheet(docId, fileId, fileName, mimeType,
                                  webViewLink, downloadLink, uploadedBy, revNote, attachType, capturedAt) {
  var ss    = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(' Attachments');
  if (!sheet) {
    sheet = ss.insertSheet(' Attachments');
    sheet.getRange('A1').setValue('SAGCO IMS — Attachments Register');
    sheet.getRange('A2').setValue('Auto-maintained by Apps Script — do not edit manually');
    sheet.getRange('A3:K3').setValues([['Doc ID','File ID','File Name','MIME Type','Upload Date',
      'Uploaded By','View Link','Download Link','Type','Revision Note','Size']]);
  }
  // Rev.2026-12-23 (Issam, voice) — capturedAt (an editable date/time
  // the UPLOAD FORM pre-fills to "now" but lets the user change) wins
  // over the server's own timestamp when a caller supplies one; every
  // existing caller that doesn't pass it keeps the old behavior
  // exactly (today's date, server-stamped).
  sheet.getRange(sheet.getLastRow() + 1, 1, 1, 11).setValues([[
    docId, fileId, fileName, mimeType,
    capturedAt || new Date().toISOString().split('T')[0],
    uploadedBy, webViewLink, downloadLink, attachType, revNote, ''
  ]]);
  updateAttachmentCount(docId);
}

function updateAttachmentCount(docId) {
  var files    = getAttachmentsForDoc(docId);
  var attCount = files.filter(function(f){ return f.attachType === 'attachment'; }).length;
  var verCount = files.filter(function(f){ return f.attachType === 'version'; }).length;
  var ss    = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(' Document Register');
  if (!sheet) return;
  var data = sheet.getDataRange().getValues();
  for (var i = 3; i < data.length; i++) {
    if (String(data[i][0]) === docId) {
      sheet.getRange(i + 1, 12).setValue(attCount + ' file' + (attCount !== 1 ? 's' : ''));
      sheet.getRange(i + 1, 13).setValue(verCount + ' version' + (verCount !== 1 ? 's' : ''));
      break;
    }
  }
}

/* ══════════════════════════════════════════════════════════════
   AUDIT LOG
══════════════════════════════════════════════════════════════ */
function appendAuditLog(action, detail, userId, username) {
  var ss    = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(' Access & Audit Log');
  if (!sheet) return { error: 'Audit log sheet not found' };
  sheet.getRange(sheet.getLastRow() + 1, 1, 1, 8).setValues([[
    new Date().toISOString(), action || '', username || '',
    userId || '', detail || '', '', 'OK', 'System'
  ]]);
  return { ok: true };
}

/* ══════════════════════════════════════════════════════════════
   STANDARD READ
══════════════════════════════════════════════════════════════ */
function readSheet(tabKey) {
  var sheetName = TABS[tabKey];
  if (!sheetName) return { error: 'Unknown tab: ' + tabKey, headers: [], rows: [], rowCount: 0 };

  var sheet = findSheet(sheetName);
  if (!sheet) return { error: 'Sheet not found: ' + sheetName, headers: [], rows: [], rowCount: 0 };

  var data     = sheet.getDataRange().getValues();
  var headers  = data[2] || [];
  var rows     = data.slice(3);
  var nonEmpty = rows.filter(function(r){ return r.some(function(c){ return c !== ''; }); });

  return {
    headers:  headers.map(String),
    rows:     nonEmpty.map(function(r){
      return r.map(function(c){
        if (c === '' || c === null || c === undefined) return '';
        if (c instanceof Date) {
          if (isNaN(c.getTime())) return '';
          // Rev.112 (Issam, live phone test, 2026-12-02) — this used to
          // read the year/month/day/hour/minute off the Date object with
          // its plain .getFullYear()/.getHours()/etc accessors. Those
          // follow this Apps Script PROJECT's own "Time Zone" setting,
          // not the business's real timezone — and the two turned out to
          // differ, by exactly the kind of several-hour skew that made
          // the new Reinstatement-vs-Verification safety gate misfire on
          // live data (a value typed as 17:23 on Dec 2 came back from
          // the server as "2026-12-03 04:23"). Utilities.formatDate()
          // with an explicit zone sidesteps the project's Time Zone
          // setting entirely, so this is correct no matter what that
          // setting is or is ever changed to.
          var y = Number(Utilities.formatDate(c, TZ, 'yyyy'));
          // Sheets stores a cell typed as a bare time (e.g. '08:00')
          // internally as this Date's own epoch — year 1899 or 1900
          // depending on timezone — with no real calendar date of its
          // own. Those cells mean "time of day", so render HH:mm
          // instead of the meaningless epoch date.
          if (y < 1901) {
            return Utilities.formatDate(c, TZ, 'HH:mm');
          }
          var dateStr = Utilities.formatDate(c, TZ, 'yyyy-MM-dd');
          // This used to return the date part ONLY, unconditionally, for
          // every full-calendar-date cell — silently dropping the time
          // of day off every genuine datetime column (Verification Date
          // / Time, Reinstatement Date / Time, Signed At, Approval Date,
          // etc.). A cell whose time is exactly midnight is still
          // treated as a pure date (matches every real "Date"-only
          // column, which is always saved at midnight), so this changes
          // nothing for those; only a cell that genuinely carries a
          // time-of-day now keeps it, in the same 'yyyy-MM-dd HH:mm'
          // format this file already writes those fields in.
          var timeStr = Utilities.formatDate(c, TZ, 'HH:mm:ss');
          if (timeStr !== '00:00:00') {
            return dateStr+' '+Utilities.formatDate(c, TZ, 'HH:mm');
          }
          return dateStr;
        }
        return String(c);
      });
    }),
    rowCount: nonEmpty.length,
    sheet:    sheet.getName(),
    tab:      tabKey,
  };
}

/* -- readExternalSheet ------------------------------------------
   Same job as readSheet(), but for a tab living in the separate
   Observations (AppSheet) spreadsheet rather than this IMS sheet —
   opened with SpreadsheetApp.openById(OBS_SPREADSHEET_ID), read-only.

   Row layout differs from the IMS sheets: this is a plain AppSheet
   export, so headers are ROW 1 and data starts ROW 2 (not row 3/4
   like the IMS tabs), and column names are the AppSheet field names
   (e.g. case_id, qr_code_id) rather than IMS's "Title Case" headers.
   GET ?action=readObs&tab=obs_main
   ------------------------------------------------------------- */
function readExternalSheet(tabKey) {
  var sheetName = OBS_TABS[tabKey];
  if (!sheetName) return { error: 'Unknown Observations tab: ' + tabKey, headers: [], rows: [], rowCount: 0 };

  var ss;
  try {
    ss = SpreadsheetApp.openById(OBS_SPREADSHEET_ID);
  } catch (err) {
    return { error: 'Could not open Observations spreadsheet (check OBS_SPREADSHEET_ID and sharing): ' + err.message, headers: [], rows: [], rowCount: 0 };
  }

  var sheet = findSheetIn(ss, sheetName);
  if (!sheet) return { error: 'Sheet not found in Observations spreadsheet: ' + sheetName, headers: [], rows: [], rowCount: 0 };

  var data     = sheet.getDataRange().getValues();
  var headers  = data[0] || [];
  var rows     = data.slice(1);
  var nonEmpty = rows.filter(function(r){ return r.some(function(c){ return c !== ''; }); });

  return {
    headers:  headers.map(String),
    rows:     nonEmpty.map(function(r){
      return r.map(function(c){
        if (c === '' || c === null || c === undefined) return '';
        if (c instanceof Date) {
          if (isNaN(c.getTime())) return '';
          // Rev.112 — same fix as readSheet(): explicit TZ instead of
          // the project's own Time Zone setting (see the comment there).
          var dateStr = Utilities.formatDate(c, TZ, 'yyyy-MM-dd');
          var timeStr = Utilities.formatDate(c, TZ, 'HH:mm');
          /* Main sheet's datetime_of_case carries a time-of-day that
             matters for sorting/display — unlike the IMS date-only
             fields, so this keeps HH:MM rather than truncating it. */
          return dateStr+' '+timeStr;
        }
        return String(c);
      });
    }),
    rowCount: nonEmpty.length,
    sheet:    sheet.getName(),
    tab:      tabKey,
  };
}

/* -- migrateObsDataToMainSheet --------------------------------------
   Rev.245 (Issam, voice, 2026-12-29) — Issam has decided to retire the
   AppSheet/QR-code system entirely: new reports already save to THIS
   sheet (obs_general — no change needed there), and this migrates the
   full EXISTING history over too, so nothing is lost once the AppSheet
   account is no longer relied on. This still does not touch or disable
   the external spreadsheet or the QR intake itself — that is a second,
   separate step (changing/retiring whatever the QR codes point at),
   not done here. This only copies data out of it.

   Copies each of the 6 Observations tabs (Main, QR Codes, Acceptance,
   Rejection, Risk Assessment, photo) onto a matching "Obs Import -
   <name>" tab on this sheet, headers in row 1 same as the source
   (plain data copies, not tabs any page reads/writes live — unlike
   obs_general/obs_patrol/obs_review).

   Rev.245 addition — the photo tab is handled specially, since Issam
   flagged the photos themselves as important, not just their path
   text: for every row, this now also COPIES THE ACTUAL IMAGE FILE
   (via DriveApp, same Viewer-shared access getObsPhotos() already
   uses to read bytes) into this account's own Drive, under the IMS
   attachments folder / "Observations Import" subfolder, and sets it
   shareable the same way uploadFileFromPicker() does for every other
   IMS attachment. Three columns are appended to "Obs Import - photo"
   for this: Copied File ID, Copied View Link, Copy Status. Once this
   has run, those links work even if the AppSheet account's sharing is
   ever revoked — the files live independently under this account now.

   Safe to re-run: re-running REPLACES each tab's data with a fresh
   copy, and for photos it looks for an already-copied file (by name,
   in that same subfolder) before copying again, so repeat runs don't
   pile up duplicate files — they just catch up on anything new.

   Photo copying is the slow part (one Drive read + one Drive write
   per photo) and Apps Script has a hard execution-time ceiling, so a
   very large photo backlog can need more than one run to finish; each
   run picks up wherever the last one left off (already-copied files
   are detected and skipped), so just run it again if it stops partway
   — check the returned/logged counts to see whether anything is left.

   Run it either from the Apps Script editor (select this function in
   the dropdown, click Run) or by visiting, once, in a browser:
   <web app URL>?action=migrateObsData
   ------------------------------------------------------------- */
function migrateObsDataToMainSheet() {
  var destSS = SpreadsheetApp.getActiveSpreadsheet();
  var srcSS;
  try {
    srcSS = SpreadsheetApp.openById(OBS_SPREADSHEET_ID);
  } catch (err) {
    return { error: 'Could not open Observations spreadsheet (check OBS_SPREADSHEET_ID and sharing): ' + err.message };
  }

  // Rev.247 — the photo tab alone can have 600+ rows, each needing a slow
  // Drive lookup + copy, which is what hit Apps Script's hard execution-time
  // ceiling. budgetMs leaves a safety margin before that ceiling so the loop
  // below can stop cleanly, save what it has, and let a re-run pick up where
  // it left off — instead of the whole run being killed mid-write with
  // nothing saved, which is what "Exceeded maximum execution time" meant.
  var startedAt = Date.now();
  var budgetMs = 4.5 * 60 * 1000;
  function timeIsShort() { return (Date.now() - startedAt) > budgetMs; }

  var results = [];
  Object.keys(OBS_TABS).forEach(function(tabKey) {
    var sheetName = OBS_TABS[tabKey];
    try {
    var srcSheet = findSheetIn(srcSS, sheetName);
    if (!srcSheet) {
      results.push({ tab: tabKey, sheet: sheetName, error: 'Sheet not found in Observations spreadsheet' });
      return;
    }

    // Rev.246 — getDataRange() can include a huge trailing block of blank
    // rows/columns left over from old formatting (we saw exactly this in
    // the "Main" tab's own Excel export: data padded out to row 876 when
    // only 392 rows were real). Writing that whole bloated range in one
    // setValues() call is almost certainly what was throwing the generic
    // "Service error: Spreadsheet" — trim trailing blank rows/columns first.
    var data = trimTrailingBlank_(srcSheet.getDataRange().getValues());

    var destName = 'Obs Import - ' + sheetName;
    var destSheet = destSS.getSheetByName(destName);
    if (destSheet) {
      destSheet.clear();
    } else {
      destSheet = destSS.insertSheet(destName);
    }

    if (!data.length || !data[0].length) {
      results.push({ tab: tabKey, sourceSheet: sheetName, destSheet: destName, rowsCopied: 0 });
      return;
    }

    if (tabKey !== 'obs_photo') {
      destSheet.getRange(1, 1, data.length, data[0].length).setValues(data);
      destSheet.setFrozenRows(1);
      results.push({
        tab: tabKey,
        sourceSheet: sheetName,
        destSheet: destName,
        rowsCopied: Math.max(0, data.length - 1),
      });
      return;
    }

    // -- photo tab: append 3 columns and actually copy each image file --
    var headers   = data[0];
    var pathCol   = headers.indexOf('photo');
    var outHeaders = headers.concat(['Copied File ID', 'Copied View Link', 'Copy Status']);

    var photoFolder = getObsImportPhotoFolder_();

    // Rev.247 — one Drive listing up front instead of one lookup PER photo
    // already copied: on a re-run, most photos are already done, and this
    // turns re-checking each of them from a slow API call into a free
    // lookup in memory, so repeat runs converge much faster.
    var existingByName_ = {};
    var existingIter = photoFolder.getFiles();
    while (existingIter.hasNext()) {
      var ef = existingIter.next();
      existingByName_[ef.getName()] = ef.getId();
    }

    destSheet.getRange(1, 1, 1, outHeaders.length).setValues([outHeaders]);
    destSheet.setFrozenRows(1);

    var copied = 0, reused = 0, failed = 0, processedCount = 0, stoppedEarly = false;
    var srcDataRows = data.slice(1);

    for (var ri = 0; ri < srcDataRows.length; ri++) {
      if (timeIsShort()) { stoppedEarly = true; break; }

      var row = srcDataRows[ri];
      var path = pathCol > -1 ? (row[pathCol] || '') : '';
      var fileName = String(path).split('/').pop();
      var copyResult = fileName
        ? copyExternalPhotoToOwnDrive_(fileName, photoFolder, existingByName_)
        : { ok: false, error: 'Empty photo path on this row' };

      if (copyResult.ok && copyResult.reused) reused++;
      else if (copyResult.ok) copied++;
      else failed++;
      processedCount++;

      var outRow = row.concat([
        copyResult.ok ? copyResult.fileId : '',
        copyResult.ok ? copyResult.webViewLink : '',
        copyResult.ok ? (copyResult.reused ? 'already copied' : 'copied') : ('FAILED: ' + copyResult.error),
      ]);
      // Written one row at a time (not batched at the end) so that if this
      // run times out, everything processed so far is already saved to the
      // sheet — a re-run continues instead of losing all visible progress.
      destSheet.getRange(ri + 2, 1, 1, outHeaders.length).setValues([outRow]);
    }

    results.push({
      tab: tabKey,
      sourceSheet: sheetName,
      destSheet: destName,
      rowsCopied: processedCount,
      rowsRemaining: srcDataRows.length - processedCount,
      stoppedEarly: stoppedEarly,
      photosCopiedNow: copied,
      photosAlreadyCopied: reused,
      photosFailed: failed,
    });
    } catch (err) {
      // Rev.246 — one bad tab no longer kills the whole run: record exactly
      // which tab failed and why, and keep going with the rest.
      results.push({ tab: tabKey, sheet: sheetName, error: 'EXCEPTION: ' + err.message });
    }
  });

  var anyStoppedEarly = results.some(function(r) { return r.stoppedEarly; });
  var summary = {
    status: anyStoppedEarly ? 'partial - run again to continue' : 'done',
    importedAt: Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'),
    results: results,
  };
  // Running this manually from the editor shows the Execution log, not a
  // function's return value, so log the summary too or it's invisible.
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

/* Drops trailing rows AND trailing columns that are entirely blank
   ('' or null in every remaining cell) from a 2-D getValues() array.
   getDataRange() can report far more rows/columns than actually have
   data when a sheet has old formatting applied beyond its real content
   (confirmed in the AppSheet "Main" tab's own export: padded to row 876
   when only 392 rows were real) — writing that whole bloated range in
   one setValues() call is the most likely cause of a generic
   "Service error: Spreadsheet" exception. */
function trimTrailingBlank_(data) {
  if (!data.length) return data;

  var isBlank = function(v) { return v === '' || v === null || v === undefined; };

  var lastRow = data.length - 1;
  while (lastRow >= 0 && data[lastRow].every(isBlank)) lastRow--;
  var trimmed = data.slice(0, lastRow + 1);
  if (!trimmed.length) return trimmed;

  var maxCols = trimmed[0].length;
  var lastCol = maxCols - 1;
  while (lastCol >= 0 && trimmed.every(function(row) { return isBlank(row[lastCol]); })) lastCol--;
  if (lastCol === maxCols - 1) return trimmed;

  return trimmed.map(function(row) { return row.slice(0, lastCol + 1); });
}

/* Finds (or creates) the Drive folder this account's own copies of the
   AppSheet photos live in: <IMS attachments folder>/Observations Import. */
function getObsImportPhotoFolder_() {
  var imsFolder = getImsFolder();
  var subName = 'Observations Import';
  var subs = imsFolder.getFoldersByName(subName);
  if (subs.hasNext()) return subs.next();
  return imsFolder.createFolder(subName);
}

/* Copies one AppSheet-sourced photo (matched by file NAME, same
   Viewer-shared-access approach as getObsPhotos()) into this account's
   own "Observations Import" folder, with the same ANYONE_WITH_LINK/VIEW
   sharing uploadFileFromPicker() sets for every other IMS attachment.
   If a file of that name was already copied into that folder by an
   earlier run, reuses it instead of making a second copy. */
function copyExternalPhotoToOwnDrive_(fileName, destFolder, existingByName_) {
  try {
    // Rev.247 — existingByName_ is one Drive listing built once per run
    // (see migrateObsDataToMainSheet), not a fresh lookup per photo.
    var existingId = existingByName_ ? existingByName_[fileName] : null;
    if (existingId) {
      return { ok: true, reused: true, fileId: existingId,
               webViewLink: 'https://drive.google.com/file/d/' + existingId + '/view' };
    }

    var sourceFiles = DriveApp.getFilesByName(fileName);
    if (!sourceFiles.hasNext()) {
      return { ok: false, error: 'Original file not found (check the AppSheet images folder is still shared with this script\'s account)' };
    }
    var sourceFile = sourceFiles.next();
    var newFile = sourceFile.makeCopy(fileName, destFolder);
    newFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    var newId = newFile.getId();
    return { ok: true, reused: false, fileId: newId,
             webViewLink: 'https://drive.google.com/file/d/' + newId + '/view' };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/* -- getObsPhotos -------------------------------------------------
   Looks up every photo attached to one Observations case_id. The
   "photo" tab in the external AppSheet spreadsheet stores a Drive
   PATH, not a file ID — something like "Shared drives/SAGCO_IMS/
   AppSheet Images/photo_Images/PID-....jpg" — and that folder is
   owned by the separate business-account AppSheet app, now shared
   Viewer-only with this script's account.

   Because this account only has Viewer rights there (not edit/owner),
   it can't call setSharing() to mint a public link the way
   uploadFileFromPicker() does for the IMS's own attachments. Instead
   this fetches the file's bytes server-side — which Viewer access is
   enough for — and returns them inline as a base64 data URI, so the
   page can drop the result straight into <img src="..."> with no
   Drive permissions needed in the browser at all.

   Matches by file NAME (DriveApp.getFilesByName), not the full path,
   since Apps Script's DriveApp doesn't walk Shared-Drive folder paths
   the way a normal filesystem does; getFilesByName searches every
   Drive the account can see (My Drive + any shared folders/drives
   it's a member of), which is sufficient as long as these generated
   filenames stay unique.
   GET ?action=getObsPhotos&caseId=CASE-20251124-9bf10002
   ------------------------------------------------------------- */
function getObsPhotos(caseId) {
  if (!caseId) return { error: 'Missing caseId', caseId: caseId, photos: [] };

  var photoSheetData;
  try {
    photoSheetData = readExternalSheet('obs_photo');
  } catch (err) {
    return { error: 'Could not read photo tab: ' + err.message, caseId: caseId, photos: [] };
  }
  if (photoSheetData.error) {
    return { error: photoSheetData.error, caseId: caseId, photos: [] };
  }

  var headers   = photoSheetData.headers;
  var caseIdCol = headers.indexOf('case_id');
  var pathCol   = headers.indexOf('photo');
  if (caseIdCol === -1 || pathCol === -1) {
    return { error: 'photo tab is missing a case_id or photo column', caseId: caseId, photos: [] };
  }

  var matches = photoSheetData.rows.filter(function(r){ return r[caseIdCol] === caseId; });
  if (!matches.length) return { caseId: caseId, photos: [] };

  var photos = matches.map(function(r){
    var path     = r[pathCol] || '';
    var fileName = path.split('/').pop();
    if (!fileName) return { fileName: '', error: 'Empty photo path on this row', dataUrl: null };

    try {
      var files = DriveApp.getFilesByName(fileName);
      if (!files.hasNext()) {
        return { fileName: fileName, error: 'File not found — check the AppSheet images folder is shared with this script\'s account', dataUrl: null };
      }
      var file = files.next();
      var blob = file.getBlob();
      var b64  = Utilities.base64Encode(blob.getBytes());
      var mime = blob.getContentType() || 'image/jpeg';
      return { fileName: fileName, dataUrl: 'data:' + mime + ';base64,' + b64 };
    } catch (err) {
      return { fileName: fileName, error: err.message, dataUrl: null };
    }
  });

  return { caseId: caseId, photos: photos };
}

/* ══════════════════════════════════════════════════════════════
   DRIVE FOLDER HELPERS
══════════════════════════════════════════════════════════════ */
function getImsFolder() {
  if (DRIVE_FOLDER_ID && DRIVE_FOLDER_ID !== 'PASTE_FOLDER_ID_HERE_AFTER_RUNNING_initDriveFolder') {
    try { return DriveApp.getFolderById(DRIVE_FOLDER_ID); } catch(e) {}
  }
  var folders = DriveApp.getFoldersByName('SAGCO IMS Attachments');
  if (folders.hasNext()) return folders.next();
  var f = DriveApp.createFolder('SAGCO IMS Attachments');
  Logger.log('Created folder. Copy this ID into DRIVE_FOLDER_ID: ' + f.getId());
  return f;
}

function initDriveFolder() {
  var folders = DriveApp.getFoldersByName('SAGCO IMS Attachments');
  var folder;
  if (folders.hasNext()) { folder = folders.next(); Logger.log('Folder already exists.'); }
  else { folder = DriveApp.createFolder('SAGCO IMS Attachments'); Logger.log('Folder created.'); }
  Logger.log('FOLDER ID: ' + folder.getId());
  Logger.log('Paste this into DRIVE_FOLDER_ID at the top of this script.');
  var ss    = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(' Attachments');
  if (!sheet) {
    sheet = ss.insertSheet(' Attachments');
    sheet.getRange('A1').setValue('SAGCO IMS — Attachments Register');
    sheet.getRange('A2').setValue('Auto-maintained by Apps Script — do not edit manually');
    sheet.getRange('A3:K3').setValues([['Doc ID','File ID','File Name','MIME Type','Upload Date',
      'Uploaded By','View Link','Download Link','Type','Revision Note','Size']]);
    Logger.log('Created  Attachments sheet.');
  } else { Logger.log(' Attachments sheet already exists.'); }
  return { folderId: folder.getId(), folderName: folder.getName() };
}

function testAllTabs() {
  var ss      = SpreadsheetApp.getActiveSpreadsheet();
  var results = [];
  Object.keys(TABS).forEach(function(key) {
    var name  = TABS[key];
    var sheet = ss.getSheetByName(name);
    results.push(key + ' → ' + name + ' : ' + (sheet ? '✅ FOUND' : '❌ NOT FOUND'));
  });
  [' Attachments'].forEach(function(n){
    var s = ss.getSheetByName(n);
    results.push(n + ' : ' + (s ? '✅ FOUND' : '❌ NOT FOUND (run initDriveFolder)'));
  });
  Logger.log(results.join('\n'));
  return results;
}

/* ══════════════════════════════════════════════════════════════
   APPROVAL WORKFLOW FUNCTIONS (unchanged from Rev.19)
══════════════════════════════════════════════════════════════ */
function getOrCreateApprovalsSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName('Approvals');
  if (!sh) {
    sh = ss.insertSheet('Approvals');
    var hdr = ['Approval ID','Doc ID','Rev','Approver','Approver Role',
               'Status','Comments','Submitted By','Submitted At','Timestamp'];
    sh.getRange(1, 1, 1, hdr.length).setValues([hdr]);
    sh.getRange(1, 1, 1, hdr.length).setBackground('#1a2340').setFontColor('#ffffff').setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function saveApprovalRecord(p) {
  try {
    var sh   = getOrCreateApprovalsSheet();
    var data = sh.getDataRange().getValues();
    var hdr  = data[0];
    function col(name) { var i = hdr.indexOf(name); return i >= 0 ? i : -1; }
    var existingRow = -1;
    for (var r = 1; r < data.length; r++) {
      if (String(data[r][col('Approval ID')]) === String(p.approvalId || '')) { existingRow = r + 1; break; }
    }
    var rowData = new Array(hdr.length).fill('');
    rowData[col('Approval ID')]   = p.approvalId   || '';
    rowData[col('Doc ID')]        = p.docId        || '';
    rowData[col('Rev')]           = p.rev          || '';
    rowData[col('Approver')]      = p.approver     || '';
    rowData[col('Approver Role')] = p.approverRole || '';
    rowData[col('Status')]        = p.status       || 'Pending';
    rowData[col('Comments')]      = p.comments     || '';
    rowData[col('Submitted By')]  = p.submittedBy  || '';
    rowData[col('Submitted At')]  = p.submittedAt  || '';
    rowData[col('Timestamp')]     = p.timestamp    || new Date().toISOString().split('T')[0];
    if (existingRow > 0) { sh.getRange(existingRow, 1, 1, hdr.length).setValues([rowData]); }
    else { sh.appendRow(rowData); }
    updateDocApprovalStatus(p.docId, p.rev, 'Pending');
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  } catch (e) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: e.message })).setMimeType(ContentService.MimeType.JSON);
  }
}

function updateApprovalRecord(p) {
  try {
    var sh   = getOrCreateApprovalsSheet();
    var data = sh.getDataRange().getValues();
    var hdr  = data[0];
    function col(name) { return hdr.indexOf(name); }
    var found = false;
    for (var r = 1; r < data.length; r++) {
      if (String(data[r][col('Approval ID')]) === String(p.approvalId || '')) {
        sh.getRange(r+1, col('Status')+1).setValue(p.status || '');
        sh.getRange(r+1, col('Comments')+1).setValue(p.comments || '');
        sh.getRange(r+1, col('Timestamp')+1).setValue(p.timestamp || new Date().toISOString().split('T')[0]);
        found = true; break;
      }
    }
    if (found) {
      var allRecords = sh.getDataRange().getValues();
      var allHdr = allRecords[0];
      function c(n) { return allHdr.indexOf(n); }
      var docRecs = allRecords.slice(1).filter(function(row) {
        return String(row[c('Doc ID')]) === String(p.docId) && String(row[c('Rev')]) === String(p.rev);
      });
      var statuses   = docRecs.map(function(row) { return String(row[c('Status')]); });
      var hasReject  = statuses.some(function(s) { return s === 'Rejected'; });
      var hasPend    = statuses.some(function(s) { return s === 'Pending'; });
      var allApprove = statuses.length > 0 && statuses.every(function(s) { return s === 'Approved'; });
      var overall    = hasReject ? 'Rejected' : hasPend ? 'Pending' : allApprove ? 'Approved' : 'Pending';
      updateDocApprovalStatus(p.docId, p.rev, overall);
      if (allApprove) setDocumentStatusActive(p.docId);
      if (hasReject)  setDocumentStatusDraft(p.docId);
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true, found: found })).setMimeType(ContentService.MimeType.JSON);
  } catch (e) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: e.message })).setMimeType(ContentService.MimeType.JSON);
  }
}

function updateDocApprovalStatus(docId, rev, approvalStatus) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName('Document Register');
    if (!sh) return;
    var data = sh.getDataRange().getValues();
    var hdr  = data[2];
    var idCol = hdr.indexOf('Doc ID'); var apCol = hdr.indexOf('Approval Status');
    if (idCol < 0 || apCol < 0) return;
    for (var r = 3; r < data.length; r++) {
      if (String(data[r][idCol]) === String(docId)) { sh.getRange(r+1, apCol+1).setValue(approvalStatus); break; }
    }
  } catch (e) { /* silent */ }
}

function setDocumentStatusActive(docId) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName('Document Register');
    if (!sh) return;
    var data = sh.getDataRange().getValues(); var hdr = data[2];
    var idCol = hdr.indexOf('Doc ID'); var stCol = hdr.indexOf('Status');
    if (idCol < 0 || stCol < 0) return;
    for (var r = 3; r < data.length; r++) {
      if (String(data[r][idCol]) === String(docId)) { sh.getRange(r+1, stCol+1).setValue('Active'); break; }
    }
  } catch (e) { /* silent */ }
}

function setDocumentStatusDraft(docId) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName('Document Register');
    if (!sh) return;
    var data = sh.getDataRange().getValues(); var hdr = data[2];
    var idCol = hdr.indexOf('Doc ID'); var stCol = hdr.indexOf('Status');
    if (idCol < 0 || stCol < 0) return;
    for (var r = 3; r < data.length; r++) {
      if (String(data[r][idCol]) === String(docId)) { sh.getRange(r+1, stCol+1).setValue('Draft'); break; }
    }
  } catch (e) { /* silent */ }
}

/* ══════════════════════════════════════════════════════════════
   VISITOR & CONTRACTOR – EMAIL + WORKFLOW (Rev.21)
   Added 2026-11-11
══════════════════════════════════════════════════════════════ */

/* Configurable addresses – CHANGE THESE to your real emails */
// SAFETY_CONTROLLER_EMAIL removed – selection is now compulsory on the invitation form
// var SAFETY_CONTROLLER_EMAIL = 'safety@sagco.com.sa';
var IMS_FROM_NAME           = 'SAGCO IMS – Visitor Gate';
// Rev.33 (Issam, voice, 2026-11-12) — the real GitHub Pages address of
// visitor-induction.html, confirmed by Issam, used to build the
// direct "Review and Approve" link in the submission-notification
// email below.
var VC_PORTAL_URL = 'https://sagcodrv-ux.github.io/sagco-im/visitor-induction.html';

/**
 * Called by the public registration page after the visitor submits the form.
 * 1. Updates the vc_persons row (status → Submitted + personal data)
 * 2. Sends email notification to the person who created the invitation
 */
// Rev.22 (Issam, voice, 2026-11-12) — step-by-step logging added, so
// the Executions screen shows exactly where this stopped instead of
// just "Completed" (which Apps Script shows even when this function
// returned an error internally — it only means the script didn't
// crash, not that the email actually sent). Every meaningful step now
// has its own Logger.log line, and sendVisitorSubmittedEmail's own
// MailApp call is now wrapped so a send failure is LOGGED and
// reported back in the response, instead of throwing silently or
// being swallowed by doPost's outer catch.
// Rev.24 (Issam, voice, 2026-11-12) — GROUP SUBMISSIONS. One
// invitation link can now carry more than one person: the external
// person who opens the public link (the requester) may be coming
// alone or bringing a group from the same company, and fills in one
// row per person plus their OWN email once (new 'Requester Email'
// column — distinct from 'Registered By Email', which is the SAGCO
// colleague who created the invitation link itself). The Invitation
// Token is the group key: every person submitted together shares it,
// the same way they already shared it as a single row before this.
//
// Backward compatible: if the request body has no `people` array
// (an older cached copy of visitor-register.html, or a direct API
// call), this still works exactly as before — data.firstName etc. at
// the top level is treated as a single-person group of one, and
// data.email (not data.requesterEmail) is used for both that
// person's own Email and, since there is no separate requester in
// that case, is also treated as the requester's email for the group
// email at approval time.
function submitVisitorRegistration(data) {
  try {
    Logger.log('submitVisitorRegistration: started, token=' + (data && data.token));

    if (!data || !data.token) {
      Logger.log('submitVisitorRegistration: FAILED — missing token in request body');
      return { status: 'error', message: 'Missing invitation token' };
    }

    var token = String(data.token).trim();
    var sheetName = TABS['vc_persons'];
    var sheet = findSheet(sheetName);
    if (!sheet) {
      Logger.log('submitVisitorRegistration: FAILED — VC Persons sheet not found (looked for "' + sheetName + '")');
      return { status: 'error', message: 'VC Persons sheet not found' };
    }

    var headerRow = sheet.getRange(3, 1, 1, sheet.getLastColumn()).getValues()[0];
    var tokenCol  = headerRow.indexOf('Invitation Token');
    if (tokenCol < 0) {
      Logger.log('submitVisitorRegistration: FAILED — Invitation Token column missing from row 3');
      return { status: 'error', message: 'Invitation Token column missing' };
    }

    var lastRow = sheet.getLastRow();
    var targetRow = -1;
    if (lastRow >= 4) {
      var tokens = sheet.getRange(4, tokenCol + 1, lastRow - 3, 1).getValues();
      for (var i = 0; i < tokens.length; i++) {
        if (String(tokens[i][0]) === token) { targetRow = i + 4; break; }
      }
    }
    if (targetRow < 0) {
      Logger.log('submitVisitorRegistration: FAILED — no row found with Invitation Token = ' + token);
      return { status: 'error', message: 'Invalid or expired invitation token' };
    }
    Logger.log('submitVisitorRegistration: matched invitation at row ' + targetRow);

    // Normalize to an array of people, old-flat-fields style falls
    // back to a single-person array of one.
    var people = Array.isArray(data.people) && data.people.length ? data.people : [{
      firstName: data.firstName || '', familyName: data.familyName || '',
      idNumber: data.idNumber || '', phone: data.phone || '',
      email: data.email || '', company: data.company || ''
    }];
    var requesterEmail = String(data.requesterEmail || data.email || '').trim();
    Logger.log('submitVisitorRegistration: ' + people.length + ' person(s) in this submission, requesterEmail=' + requesterEmail);

    var submittedDate = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    var requesterEmailColIdx = headerRow.indexOf('Requester Email');

    // First person updates the EXISTING invitation row (same as
    // before this change) — this keeps every other part of the sheet
    // (the row created at invitation time, its Person ID) working
    // exactly as it always has for a single-person submission.
    var firstUpdates = {
      'First Name':          people[0].firstName || '',
      'Family Name':         people[0].familyName || '',
      'ID Number':           people[0].idNumber || '',
      'Phone':               people[0].phone || '',
      'Email':               people[0].email || '',
      'Company':             people[0].company || '',
      'Registration Status': 'Submitted',
      'Submitted Date':      submittedDate
    };
    if (requesterEmailColIdx >= 0) firstUpdates['Requester Email'] = requesterEmail;

    var existingRow = sheet.getRange(targetRow, 1, 1, headerRow.length).getValues()[0];
    var newRow = headerRow.map(function(header, idx) {
      return firstUpdates[header] !== undefined ? firstUpdates[header] : existingRow[idx];
    });
    sheet.getRange(targetRow, 1, 1, headerRow.length).setValues([newRow]);
    Logger.log('submitVisitorRegistration: row ' + targetRow + ' (person 1 of ' + people.length + ') updated to Registration Status = Submitted');

    var primaryPerson = {};
    headerRow.forEach(function(h, idx) { primaryPerson[h] = newRow[idx]; });
    var personIds = [primaryPerson['Person ID']];

    // Any ADDITIONAL people in the group get brand-new rows, sharing
    // the same Invitation Token, Destination/Host/Type (copied from
    // the primary row), and Requester Email, so every member of the
    // group is still a real, individually-trackable row for Induction
    // and PPE — this is a group SUBMISSION, not a group PERSON.
    if (people.length > 1){
      var personIdColIdx = headerRow.indexOf('Person ID');
      var carryFields = ['Invitation Token','Type','Destination Department','Host Name','Host Department',
        'Registered By','Registered By Email','Registered Date','Record Status','Safety Controllers','Notes'];
      for (var p = 1; p < people.length; p++){
        var personRow = headerRow.map(function(header){
          if (header === 'First Name') return people[p].firstName || '';
          if (header === 'Family Name') return people[p].familyName || '';
          if (header === 'ID Number') return people[p].idNumber || '';
          if (header === 'Phone') return people[p].phone || '';
          if (header === 'Email') return people[p].email || '';
          if (header === 'Company') return people[p].company || '';
          if (header === 'Registration Status') return 'Submitted';
          if (header === 'Submitted Date') return submittedDate;
          if (header === 'Requester Email') return requesterEmail;
          if (header === 'Induction Status') return 'Not Inducted';
          if (header === 'PPE Status') return 'Not Issued';
          if (header === 'Person ID') return nextVcPersonId_(sheet, headerRow, personIdColIdx);
          if (carryFields.indexOf(header) >= 0) return primaryPerson[header] || '';
          return '';
        });
        sheet.appendRow(personRow);
        var addedId = personIdColIdx >= 0 ? personRow[personIdColIdx] : '';
        personIds.push(addedId);
        Logger.log('submitVisitorRegistration: appended row for person ' + (p+1) + ' of ' + people.length + ', Person ID=' + addedId);
      }
    }

    // Send notification to invitation owner (the SAGCO colleague who
    // created the link) — unchanged from before, still one email,
    // now mentioning the group size.
    var ownerEmail = primaryPerson['Registered By Email'] || primaryPerson['Creator Email'] || '';
    var emailSource = ownerEmail ? 'Registered By Email / Creator Email column' : '';
    if (!ownerEmail && primaryPerson['Registered By']) {
      ownerEmail = lookupUserEmailByName(primaryPerson['Registered By']);
      if (ownerEmail) emailSource = 'name lookup in User Register for "' + primaryPerson['Registered By'] + '"';
    }
    Logger.log('submitVisitorRegistration: owner email resolved to "' + ownerEmail + '" (source: ' + (emailSource || 'none found') + ')');

    var mailStatus = 'not attempted — no owner email found';
    if (ownerEmail) {
      try {
        sendVisitorSubmittedEmail(primaryPerson, ownerEmail, people.length, personIds);
        mailStatus = 'sent';
        Logger.log('submitVisitorRegistration: MailApp.sendEmail succeeded, to=' + ownerEmail);
      } catch (mailErr) {
        mailStatus = 'FAILED: ' + mailErr;
        Logger.log('submitVisitorRegistration: MailApp.sendEmail THREW — ' + mailErr);
      }
    }

    // Rev.23 (Issam, voice, 2026-11-12) — writes the mail outcome onto
    // the PRIMARY row, in two columns: 'Notification Status' and
    // 'Notification Time'. One write per submission (not per person
    // in the group) — it's the submission-to-creator email, not a
    // per-person thing.
    var notifyColIdx = headerRow.indexOf('Notification Status');
    var notifyTimeColIdx = headerRow.indexOf('Notification Time');
    if (notifyColIdx >= 0) sheet.getRange(targetRow, notifyColIdx + 1).setValue(mailStatus);
    if (notifyTimeColIdx >= 0) sheet.getRange(targetRow, notifyTimeColIdx + 1).setValue(
      Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm')
    );
    if (notifyColIdx < 0 && notifyTimeColIdx < 0) {
      Logger.log('submitVisitorRegistration: "Notification Status"/"Notification Time" columns not found on VC Persons — mail status not written to sheet (log only).');
    }

    appendAuditLog('VC_SUBMIT', 'Group of ' + people.length + ' submitted via token ' + token + ' — notification email: ' + mailStatus, 'public', 'Public Registration');
    Logger.log('submitVisitorRegistration: finished, mailStatus=' + mailStatus);

    return {
      status: 'ok',
      message: people.length > 1
        ? 'Registration submitted for ' + people.length + ' people. The invitation owner has been notified.'
        : 'Registration submitted successfully. The invitation owner has been notified.',
      personId: primaryPerson['Person ID'],
      personIds: personIds,
      mailStatus: mailStatus,
      ownerEmail: ownerEmail
    };

  } catch (err) {
    Logger.log('submitVisitorRegistration: THREW — ' + err);
    return { status: 'error', message: err.toString() };
  }
}

// Rev.31 (Issam, voice, 2026-11-12) — one email to the single Safety
// approver the Safety Controller picked when raising the violation
// (replaces the earlier Supervisor-then-Manager chain — Issam's own
// reasoning was that an area/line manager reviewing a violation
// involving their own people isn't independent, where a Safety
// person is). Links straight back to violation-register.html with
// ?ref=<Violation Ref>, which the page's own init reads to auto-open
// that exact record — the approver doesn't need to search for it.
function sendViolationStageEmail(data) {
  try {
    if (!data || !data.toEmail || !data.ref) {
      return { status: 'error', message: 'Missing toEmail or ref' };
    }
    var subject = 'SAGCO IMS – HSE Violation ' + vEscPlain_(data.ref) + ' Awaiting Your Approval';
    var link = (data.pageUrl || 'violation-register.html') + '?ref=' + encodeURIComponent(data.ref);
    var body = ''
      + 'Dear ' + (data.toName || 'Colleague') + ',\n\n'
      + 'An HSE violation has been raised and needs your review.\n\n'
      + 'Violation Ref   : ' + (data.ref || '') + '\n'
      + 'Employee        : ' + (data.employeeName || '') + '\n'
      + 'Department      : ' + (data.department || '') + '\n'
      + 'Category        : ' + (data.category || '') + '\n'
      + 'Date            : ' + (data.date || '') + '\n'
      + '\nOpen the Violation Register and review this record:\n' + link + '\n\n'
      + 'SAGCO IMS – HSE Violation Register';

    MailApp.sendEmail({ to: data.toEmail, subject: subject, body: body, name: IMS_FROM_NAME });
    return { status: 'ok', message: 'Notification sent to ' + data.toEmail };
  } catch (err) {
    Logger.log('sendViolationStageEmail: THREW — ' + err);
    return { status: 'error', message: err.toString() };
  }
}
function vEscPlain_(v){ return String(v==null?'':v); }

// Rev.121 (Issam, voice+text, 2026-12-04/05) — capa-wizard.js's ACT
// lane now requires a Likelihood x Consequence Risk Rating on every
// Action before it can be saved; when that rating classifies as
// Critical, this fires one email to every Safety Controller AND
// every Safety Manager found on the live Users roster. Deliberately
// reuses getSafetyControllerEmails_()/getPatrolManagerEmails_()
// below (same two-tier split, same Job-Title/role regex) rather than
// inventing new matching rules — those two functions are already
// live in production for the Security Patrol overdue-alert chain, so
// "Safety Controller" and "Safety Manager" here mean exactly what
// they already mean there. Reads the Users tab itself via readSheet()
// (getSafetyControllerEmails_/getPatrolManagerEmails_ both just take
// a plain {headers, rows} object) rather than the undefined
// getUsersData() those two functions' own existing caller
// (scanAndNotifyOverduePatrol, further below) calls — that appears to
// be a latent bug predating this change, left untouched here since
// fixing it is outside this feature's scope; flagged to Issam
// separately.
function sendCriticalActionAlert(data) {
  try {
    if (!data || !data.actionId) {
      return { status: 'error', message: 'Missing actionId' };
    }
    var usersData = readSheet('users');
    var controllers = getSafetyControllerEmails_(usersData);
    var managers = getPatrolManagerEmails_(usersData);
    var seen = {};
    var toList = [];
    controllers.concat(managers).forEach(function(u) {
      if (!u.email || seen[u.email.toLowerCase()]) return;
      seen[u.email.toLowerCase()] = true;
      toList.push(u.email);
    });
    if (!toList.length) {
      Logger.log('sendCriticalActionAlert: no Safety Controller/Manager recipients found on the Users roster for ' + data.actionId);
      return { status: 'error', message: 'No Safety Controller or Safety Manager found on the Users roster — nobody notified.' };
    }
    var subject = 'SAGCO IMS – CRITICAL Action ' + vEscPlain_(data.actionId) + ' Raised';
    // Rev.122 — BUG FIX: action-register.html's own deep-link reader
    // only ever checks ?capa= (confirmed in capa-wizard.js's
    // initWizardPage()), never ?id= — this link has been dead on
    // arrival since the day it was written; nobody noticed because the
    // email's own wording still read fine with a non-functional link.
    var link = (data.pageUrl || 'action-register.html') + '?capa=' + encodeURIComponent(data.actionId);
    var body = ''
      + 'A CRITICAL-severity action has just been raised and needs immediate attention.\n\n'
      + 'Action ID       : ' + (data.actionId || '') + '\n'
      + 'Raised From     : ' + (data.sourceRef || '') + '\n'
      + 'Description     : ' + (data.description || '') + '\n'
      + 'Likelihood      : ' + (data.likelihood || '') + '\n'
      + 'Consequence     : ' + (data.consequence || '') + '\n'
      + 'Risk Score      : ' + (data.score != null ? data.score : '') + '\n'
      + 'Severity        : Critical\n'
      + 'Owner           : ' + (data.owner || '') + '\n'
      + 'Due Date        : ' + (data.dueDate || '') + '\n'
      + '\nOpen the Action Register and review this record:\n' + link + '\n\n'
      + 'SAGCO IMS – Action Register';

    MailApp.sendEmail({ to: toList.join(','), subject: subject, body: body, name: IMS_FROM_NAME });
    return { status: 'ok', message: 'Critical alert sent to ' + toList.join(', ') };
  } catch (err) {
    Logger.log('sendCriticalActionAlert: THREW — ' + err);
    return { status: 'error', message: err.toString() };
  }
}

// Rev.31 (Issam, voice, 2026-11-24) — Security Operations Hub patrol
// tour: once a round is more than PATROL_INTERVAL_HOURS overdue,
// security-hub.html calls this to alert every Safety Controller it
// found on the Users roster (isSafety() there — role/department/title
// matching "safety", "hse" or "controller", same test ptw-mobile.html
// already uses). One email, every controller in the "to" line, same
// shape as sendViolationStageEmail/sendPtwStageEmail above — this only
// sends the email, it changes nothing on the sheet.
// Rev.32 (Issam, voice, 2026-11-24) — SUPERSEDED as of today for the
// patrol-overdue flow: security-hub.html no longer calls this action
// (see scanAndNotifyOverduePatrol() further below, run on a 30-minute
// schedule instead). Left in place/untouched in case anything else
// ever calls this exact doPost action; it is otherwise dead code now.
function sendOverduePatrolAlert(data) {
  try {
    var toList = (data && data.toEmails) || [];
    if (typeof toList === 'string') toList = toList.split(',').map(function(s){ return s.trim(); }).filter(Boolean);
    if (!data || !toList.length) {
      return { status: 'error', message: 'Missing toEmails' };
    }
    var subject = 'SAGCO IMS – Security Patrol Overdue';
    var link = data.pageUrl || 'security-hub.html';
    var body = ''
      + 'Dear Safety Controller,\n\n'
      + 'The next security patrol tour is overdue.\n\n'
      + 'Last round         : ' + (data.lastPatrolTime || '—') + ' on ' + (data.lastPatrolDate || '—') + '\n'
      + 'Overdue by         : ' + (data.overdueHours || '—') + ' hour(s)\n'
      + 'Area / Route (last): ' + (data.area || '') + '\n'
      + '\nOpen the Security Operations Hub:\n' + link + '\n\n'
      + 'SAGCO IMS – Security Operations Hub';

    MailApp.sendEmail({ to: toList.join(','), subject: subject, body: body, name: IMS_FROM_NAME });
    return { status: 'ok', message: 'Alert sent to ' + toList.join(', ') };
  } catch (err) {
    Logger.log('sendOverduePatrolAlert: THREW — ' + err);
    return { status: 'error', message: err.toString() };
  }
}

/* ── Scheduled overdue-patrol alerts (replaces the browser-triggered
   call above) ────────────────────────────────────────────────────
   Issam, voice, 2026-11-24 — the earlier design (security-hub.html
   emailing on page load, de-duped via sessionStorage) had a real
   flaw: a second person opening the hub in a different browser had
   no way to know an email had already gone out, so could re-send it.
   He also didn't want a reminder every 2 hours forever ("it will
   annoy the people") — the agreed design is a SHORT, capped chain:

     Hours since last patrol > PATROL_INTERVAL_HOURS (2)   → 1st alert
     > 2×PATROL_INTERVAL_HOURS (4)                          → reminder
     > 3×PATROL_INTERVAL_HOURS (6)                          → final alert
                                                                + manager
                                                                copied,
                                                                then stops

   Recipients: Safety Controllers (same roster this file's
   getSafetyControllerEmails_ below reads) on all three; the manager
   is added ONLY on the final one (getPatrolManagerEmails_ below) —
   "just the safety controller and manager", per Issam.

   State lives in PropertiesService (survives between trigger runs,
   unlike the old sessionStorage approach) and resets the moment a
   newer patrol is logged, so a fixed round auto-stops the chain —
   no email ever goes out once the next round has been recorded.

   Install the trigger ONCE via installTriggers() below (adds this
   alongside the existing CAPA ones, every 30 minutes, so a 2-hour
   threshold is never missed by more than half an hour). */
var PATROL_INTERVAL_HOURS = 2;
// Rev.2 (Issam, voice, 2026-11-24) — "the reminder should be based on
// the area… we have three buildings: Unit 1&4, Unit 5&6, and the ACL
// area". MUST match PATROL_AREAS in security-hub.html exactly, string
// for string — this is how patrol rows are matched to an area here.
var PATROL_AREAS = ['Unit 1&4', 'Unit 5&6', 'ACL Area'];
// Rev.2 — one baseline/stage PAIR per area now, not one for the whole
// site, so a round in one area never resets or silences another's
// chain. Keyed by a sanitized version of the area name (Properties
// keys can't safely hold "&" / spaces as freely).
function patrolAreaSlug_(area){ return String(area).replace(/[^A-Za-z0-9]+/g, '_'); }
function patrolAlertBaselineKey_(area){ return 'patrolAlertBaseline_' + patrolAreaSlug_(area); }
function patrolAlertStageKey_(area){ return 'patrolAlertStage_' + patrolAreaSlug_(area); }

// Mirrors security-hub.html's own isSafety() test (role/department/title
// matching safety|hse|controller, or an admin/superadmin role) — same
// User Register sheet, read directly here rather than from the
// browser, since Apps Script can read it server-side just fine.
//
// One deliberate difference from the client's isSafety(): titles
// matching /manager|head/i are excluded here, even if they also
// contain "safety" or "hse" (e.g. "Safety Manager" would otherwise
// match both this AND getPatrolManagerEmails_ below). Issam's design
// is two clean tiers — Controllers on every alert, the manager added
// only on the final one — so a Safety Manager is treated as "the
// manager" here, not double-counted as a Controller too.
function getSafetyControllerEmails_(usersData) {
  var headers = usersData.headers;
  var nameIdx = headers.indexOf('Full Name'); if (nameIdx < 0) nameIdx = headers.indexOf('Name');
  var roleIdx = headers.indexOf('Role'), titleIdx = headers.indexOf('Job Title'),
      statusIdx = headers.indexOf('Account Status'), emailIdx = headers.indexOf('Email');
  var out = [], seen = {};
  usersData.rows.forEach(function(r) {
    if (statusIdx >= 0) {
      var st = String(r[statusIdx] || 'active').trim().toLowerCase();
      if (st && st !== 'active') return;
    }
    var role = roleIdx >= 0 ? String(r[roleIdx] || '').trim() : '';
    var title = titleIdx >= 0 ? String(r[titleIdx] || '').trim() : '';
    if (/manager|head/i.test(title)) return;
    if (!(/safety|hse/i.test(role) || /safety|hse|controller/i.test(title) || /superadmin|admin/i.test(role))) return;
    var name = nameIdx >= 0 ? String(r[nameIdx] || '').trim() : '';
    var email = emailIdx >= 0 ? String(r[emailIdx] || '').trim() : '';
    if (!email || seen[email.toLowerCase()]) return;
    seen[email.toLowerCase()] = true;
    out.push({ name: name, email: email });
  });
  return out;
}

// "the manager" for the final-reminder copy — nobody on the Users
// roster is explicitly flagged as such, so this reuses the same
// job-title/department pattern the Operations Hub access rule
// already uses to recognise a Safety-side manager (title containing
// "manager", department/role/title touching Safety/HSE/SHEE). If
// SAGCO has one specific person who should always get this instead,
// tell me and I'll point this at their email directly.
function getPatrolManagerEmails_(usersData) {
  var headers = usersData.headers;
  var nameIdx = headers.indexOf('Full Name'); if (nameIdx < 0) nameIdx = headers.indexOf('Name');
  var roleIdx = headers.indexOf('Role'), titleIdx = headers.indexOf('Job Title'),
      deptIdx = headers.indexOf('Department'), statusIdx = headers.indexOf('Account Status'),
      emailIdx = headers.indexOf('Email');
  var out = [], seen = {};
  usersData.rows.forEach(function(r) {
    if (statusIdx >= 0) {
      var st = String(r[statusIdx] || 'active').trim().toLowerCase();
      if (st && st !== 'active') return;
    }
    var title = titleIdx >= 0 ? String(r[titleIdx] || '').trim() : '';
    var dept = deptIdx >= 0 ? String(r[deptIdx] || '').trim() : '';
    var role = roleIdx >= 0 ? String(r[roleIdx] || '').trim() : '';
    if (!/manager/i.test(title)) return;
    if (!(/safety|hse|shee/i.test(dept) || /safety|hse/i.test(role) || /safety|hse|shee/i.test(title))) return;
    var name = nameIdx >= 0 ? String(r[nameIdx] || '').trim() : '';
    var email = emailIdx >= 0 ? String(r[emailIdx] || '').trim() : '';
    if (!email || seen[email.toLowerCase()]) return;
    seen[email.toLowerCase()] = true;
    out.push({ name: name, email: email });
  });
  return out;
}

// Rev.2 (Issam, voice, 2026-11-24) — English only, by explicit
// request ("let's keep the overdue email by English"); the Arabic
// stays only in the hub screens the guards actually use.
function buildOverduePatrolEmail_(stage, data) {
  var link = data.pageUrl || 'security-hub.html';
  var area = data.area || '';
  var subject = (stage === 3
    ? 'SAGCO IMS – Security Patrol Overdue (Final Notice) — '
    : stage === 2 ? 'SAGCO IMS – Security Patrol Overdue (Reminder) — '
    : 'SAGCO IMS – Security Patrol Overdue — ') + area;
  var body = ''
    + 'Dear Safety Controller' + (stage === 3 ? ' / Manager' : '') + ',\n\n'
    + (stage === 1 ? 'The next security patrol tour for ' + area + ' is overdue.\n\n'
      : stage === 2 ? 'The security patrol tour for ' + area + ' is STILL overdue (reminder).\n\n'
      : 'The security patrol tour for ' + area + ' remains overdue — this is the final automatic notice for this area; no further reminders will follow until a new round is logged there.\n\n')
    + 'Area               : ' + area + '\n'
    + 'Last round         : ' + (data.lastPatrolTime || '—') + ' on ' + (data.lastPatrolDate || '—') + '\n'
    + 'Overdue by         : ' + (data.overdueHours || '—') + ' hour(s)\n'
    + '\nOpen the Security Operations Hub:\n' + link + '\n\n'
    + 'SAGCO IMS – Security Operations Hub';
  return { subject: subject, body: body };
}

// Gmail's practical cap on one message (body + attachments, after
// base64 encoding overhead) is ~25 MB. This stays well under that —
// 18 MB of actual file bytes before encoding — leaving headroom for
// the encoding overhead itself (~37%) and the message body/headers,
// since MailApp gives no way to check the final encoded size before
// sending, only to fail outright if it's over.
var URGENT_OBS_ATTACH_LIMIT_BYTES = 18 * 1024 * 1024;

// base64's encoded length is always 4/3 the original byte count
// (rounding for padding), so this recovers the original size without
// actually decoding the string — cheap enough to call per file.
function base64ByteSize_(b64) {
  if (!b64) return 0;
  var len = b64.length;
  var padding = (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
  return Math.floor((len * 3) / 4) - padding;
}

// Rev.2 (Issam, voice, 2026-11-24) — "whatever's enclosed [photos/
// document] should be even enclosed on the email… not only on the
// Observation Register" — the Safety Controllers and manager should
// see the evidence by just opening the email, phone or otherwise, not
// have to follow a link first. data.photos / data.document carry the
// SAME compressed file data security-hub.html already built for the
// Drive upload (see saveObservations_ there) — sent a second time
// here so this function can attach real blobs without re-fetching
// from Drive. Falls back to the Drive LINKS (already in data.photoLinks/
// data.documentLink) for anything left out for size, so nothing is
// ever silently dropped — it's just a click away instead of inline.
function sendUrgentObservationAlert(data) {
  try {
    var usersData = readSheet('users');
    var toList = getSafetyControllerEmails_(usersData).map(function(c){ return c.email; });
    getPatrolManagerEmails_(usersData).forEach(function(m){ if (toList.indexOf(m.email) < 0) toList.push(m.email); });
    if (!toList.length) return { status: 'error', message: 'No Safety Controller or manager email found on the Users roster.' };

    var photos = Array.isArray(data.photos) ? data.photos : [];
    var doc = data.document || null;
    var photoLinks = Array.isArray(data.photoLinks) ? data.photoLinks : [];
    var docLink = data.documentLink || '';

    // Fit as much as possible under the limit: photos first (what a
    // guard actually saw matters most), document only if it still fits
    // alongside them. Anything that doesn't fit falls back to its link.
    var attachments = [];
    var usedBytes = 0;
    var photosAttached = 0, photosLinkedOnly = 0;
    photos.forEach(function(p) {
      var size = base64ByteSize_(p.base64Data);
      if (usedBytes + size > URGENT_OBS_ATTACH_LIMIT_BYTES) { photosLinkedOnly++; return; }
      try {
        attachments.push(Utilities.newBlob(Utilities.base64Decode(p.base64Data), p.mimeType || 'image/jpeg', p.fileName || ('photo' + (attachments.length+1) + '.jpg')));
        usedBytes += size;
        photosAttached++;
      } catch (e) { photosLinkedOnly++; }
    });
    var docAttached = false;
    if (doc) {
      var docSize = base64ByteSize_(doc.base64Data);
      if (usedBytes + docSize <= URGENT_OBS_ATTACH_LIMIT_BYTES) {
        try {
          attachments.push(Utilities.newBlob(Utilities.base64Decode(doc.base64Data), doc.mimeType || 'application/octet-stream', doc.fileName || 'document'));
          usedBytes += docSize;
          docAttached = true;
        } catch (e) { /* falls through to link below */ }
      }
    }

    var link = data.pageUrl || 'observations-register.html';
    var subject = 'SAGCO IMS – URGENT Security Observation (' + (data.caseId || '') + ')';
    var body = ''
      + 'Dear Safety Controller / Manager,\n\n'
      + 'A security patrol guard has flagged an observation as URGENT — please review now, do not wait for the normal review cycle.\n\n'
      + 'Case ID    : ' + (data.caseId || '') + '\n'
      + 'Reported by: ' + (data.reportedBy || '') + '\n'
      + 'Area       : ' + (data.area || '') + '\n'
      + 'Date/Time  : ' + (data.date || '') + ' ' + (data.time || '') + '\n'
      + 'Description: ' + (data.description || '') + '\n'
      + (photosAttached ? '\n' + photosAttached + ' photo(s) attached to this email.\n' : '')
      + (photosLinkedOnly ? (photosLinkedOnly + ' photo(s) too large to attach alongside the rest — view them in the Observation Register.\n') : '')
      + (docAttached ? 'Document attached to this email.\n' : (doc ? 'Document too large to attach — view it in the Observation Register.\n' : ''))
      + (!photosAttached && photoLinks.length ? 'Photo(s) — view in the Observation Register.\n' : '')
      + (!docAttached && !doc && docLink ? 'Document — view in the Observation Register.\n' : '')
      + '\nOpen the Observation Register:\n' + link + '\n\n'
      + 'SAGCO IMS – Security Operations Hub';

    var mailOpts = { to: toList.join(','), subject: subject, body: body, name: IMS_FROM_NAME };
    if (attachments.length) mailOpts.attachments = attachments;
    MailApp.sendEmail(mailOpts);
    return { status: 'ok', message: 'Urgent alert sent to ' + toList.join(', ') + ' with ' + attachments.length + ' attachment(s)' };
  } catch (err) {
    Logger.log('sendUrgentObservationAlert: THREW — ' + err);
    return { status: 'error', message: err.toString() };
  }
}

/* Called every 30 minutes by the trigger installTriggers() creates.
   Rev.2 (Issam, voice, 2026-11-24) — runs this whole check ONCE PER
   FIXED AREA now ("sometimes one location is covered properly and the
   other not… the reminder should be based on the area"), each with
   its own baseline/stage pair, so a good round in Unit 5&6 never
   masks ACL Area going unchecked, and vice versa. Everything else is
   unchanged per area: 2h → first alert, 4h → reminder, 6h → final
   notice + manager, then quiet until that area's own next round. An
   area with no round logged yet at all is skipped (nothing to judge
   "overdue" against), same as the whole-site version used to do. */
function scanAndNotifyOverduePatrol() {
  try {
    var patrolData = readSheet('security_patrol');
    if (!patrolData || !patrolData.headers || !patrolData.headers.length) return;
    var headers = patrolData.headers;
    var dateIdx = headers.indexOf('Date'), timeIdx = headers.indexOf('Patrol Time'),
        idIdx = headers.indexOf('Patrol ID'), areaIdx = headers.indexOf('Area / Route Covered'),
        statusIdx = headers.indexOf('Record Status');
    if (areaIdx < 0) return;
    var allRows = (patrolData.rows || []).filter(function(r) {
      return statusIdx < 0 || String(r[statusIdx] || '').trim().toLowerCase() !== 'removed';
    });
    if (!allRows.length) return;

    var usersData = null; // fetched lazily, only once, only if some area actually needs an email
    PATROL_AREAS.forEach(function(area) {
      scanAndNotifyOverduePatrolForArea_(area, allRows, { dateIdx: dateIdx, timeIdx: timeIdx, idIdx: idIdx, areaIdx: areaIdx }, function(){
        if (!usersData) usersData = readSheet('users');
        return usersData;
      });
    });
  } catch (err) {
    Logger.log('scanAndNotifyOverduePatrol: THREW — ' + err);
  }
}

function scanAndNotifyOverduePatrolForArea_(area, allRows, idx, getUsersData) {
  var rows = allRows.filter(function(r) { return String(r[idx.areaIdx] || '').trim() === area; });
  if (!rows.length) return; // this area has no rounds logged yet at all

  var latest = null, latestTs = null;
  rows.forEach(function(r) {
    var d = r[idx.dateIdx], tm = r[idx.timeIdx];
    if (!d) return;
    var tStr = (String(tm || '').length === 5) ? tm : '00:00';
    var ts = new Date(String(d).slice(0, 10) + 'T' + tStr + ':00');
    if (isNaN(ts.getTime())) return;
    if (!latestTs || ts > latestTs) { latestTs = ts; latest = r; }
  });
  if (!latest) return;

  var lastId = (idx.idIdx >= 0 && latest[idx.idIdx]) ? String(latest[idx.idIdx]) : (String(latest[idx.dateIdx]) + '-' + String(latest[idx.timeIdx]));
  var hoursSince = (Date.now() - latestTs.getTime()) / 3600000;

  var props = PropertiesService.getScriptProperties();
  var baselineKey = patrolAlertBaselineKey_(area), stageKey = patrolAlertStageKey_(area);
  var storedBaseline = props.getProperty(baselineKey);
  var storedStage = parseInt(props.getProperty(stageKey) || '0', 10);
  if (storedBaseline !== lastId) {
    storedBaseline = lastId; storedStage = 0;
    props.setProperty(baselineKey, storedBaseline);
    props.setProperty(stageKey, '0');
  }
  if (storedStage >= 3) return; // final notice already sent for this area's round — stay quiet

  var stageReached = Math.min(3, Math.floor(hoursSince / PATROL_INTERVAL_HOURS));
  if (stageReached <= storedStage) return; // not yet past the next threshold for this area

  var usersData = getUsersData();
  var controllers = getSafetyControllerEmails_(usersData);
  var toList = controllers.map(function(c) { return c.email; });
  if (stageReached === 3) {
    getPatrolManagerEmails_(usersData).forEach(function(m) {
      if (toList.indexOf(m.email) < 0) toList.push(m.email);
    });
  }
  if (!toList.length) {
    Logger.log('scanAndNotifyOverduePatrol [' + area + ']: no recipients found — skipping send but advancing stage to avoid re-checking every 30 min.');
    props.setProperty(stageKey, String(stageReached));
    return;
  }

  var emailData = {
    lastPatrolTime: (idx.timeIdx >= 0 ? latest[idx.timeIdx] : '') || '',
    lastPatrolDate: (idx.dateIdx >= 0 ? latest[idx.dateIdx] : '') || '',
    overdueHours: hoursSince.toFixed(1),
    area: area
  };
  var mail = buildOverduePatrolEmail_(stageReached, emailData);
  MailApp.sendEmail({ to: toList.join(','), subject: mail.subject, body: mail.body, name: IMS_FROM_NAME });
  props.setProperty(stageKey, String(stageReached));
  Logger.log('scanAndNotifyOverduePatrol [' + area + ']: stage ' + stageReached + ' sent to ' + toList.join(', '));
}

// Rev.29 (Issam, voice, 2026-11-15) — PTW two-step approval chain.
// Mirrors sendViolationStageEmail's shape: ptw-register.html has
// already written the Status change itself via the ordinary 'update'
// action before calling this — this only sends the email to whichever
// person is next in line (data.stage: 'areaManager' or 'controller').
function sendPtwStageEmail(data) {
  try {
    if (!data || !data.toEmail || !data.permitId) {
      return { status: 'error', message: 'Missing toEmail or permitId' };
    }
    // Rev.37 (Issam, voice, 2026-11-15) — closing a permit is now the
    // Safety Controller's call alone, not a second approval step for
    // the Area Manager — he's only kept aware it happened. 'closed'
    // gets its own wording (no "awaiting approval", nothing to
    // approve) rather than reusing the approval-stage subject/body.
    var isClosedNotice = data.stage === 'closed';
    // Rev.109 (confirmed live bug, Issam voice walkthrough, 2026-12-02):
    // every stage except 'closed' fell through to the same hardcoded
    // "Area Manager Approval" wording — including the Safety Officer's
    // OWN approval and closure-approval emails, which told a Safety
    // Officer their OWN stage "needs your Area Manager approval". This
    // map is the fix: one label per real stage the front end actually
    // sends ('areaManager', 'safetyOfficer', 'safetyOfficerClosure'),
    // with 'controller' kept only because an old queued/offline email
    // payload could still name it (the Permit Controller role itself
    // was removed, Rev.65) and a safe fallback for anything unexpected.
    var STAGE_LABELS_ = {
      controller: 'Controller Approval',
      areaManager: 'Area Manager Approval',
      safetyOfficer: 'Safety Officer Approval',
      safetyOfficerClosure: 'Safety Officer Closure Approval'
    };
    var stageLabel = STAGE_LABELS_[data.stage] || 'Approval';
    var subject = isClosedNotice
      ? 'SAGCO IMS – Permit ' + vEscPlain_(data.permitId) + ' Closed'
      : 'SAGCO IMS – Permit ' + vEscPlain_(data.permitId) + ' Awaiting Your ' + stageLabel;
    var link = (data.pageUrl || 'ptw-register.html') + '?permitId=' + encodeURIComponent(data.permitId);
    // Rev.33 (Issam, voice, 2026-11-15) — a second link straight to the
    // read-only Permit Pack (the permit plus every linked checklist,
    // real filled data, not just a "Completed" badge), so the approver
    // can actually review what they're signing off on before even
    // opening Edit.
    var packLink = link + '&pack=1';
    var body = isClosedNotice
      ? ''
        + 'Dear ' + (data.toName || 'Colleague') + ',\n\n'
        + 'This Permit to Work has been closed by the Safety Controller. No action is needed from you — this is for your awareness only.\n\n'
        + 'Permit ID       : ' + (data.permitId || '') + '\n'
        + 'Area            : ' + (data.area || '') + '\n'
        + 'Location        : ' + (data.location || '') + '\n'
        + 'Work Involved   : ' + (data.workInvolved || '') + '\n'
        + 'Date            : ' + (data.date || '') + '\n'
        + '\nView the closed permit:\n' + link + '\n\n'
        + 'SAGCO IMS – Permit to Work Register'
      : ''
        + 'Dear ' + (data.toName || 'Colleague') + ',\n\n'
        + 'A Permit to Work needs your ' + stageLabel + '.\n\n'
        + 'Permit ID       : ' + (data.permitId || '') + '\n'
        + 'Area            : ' + (data.area || '') + '\n'
        + 'Location        : ' + (data.location || '') + '\n'
        + 'Work Involved   : ' + (data.workInvolved || '') + '\n'
        + 'Date            : ' + (data.date || '') + '\n'
        + '\nOpen the PTW Register and review this permit:\n' + link + '\n'
        + '\nOr view the full Permit Pack — the permit plus every linked checklist already filled in:\n' + packLink + '\n\n'
        + 'SAGCO IMS – Permit to Work Register';

    MailApp.sendEmail({ to: data.toEmail, subject: subject, body: body, name: IMS_FROM_NAME });
    return { status: 'ok', message: 'Notification sent to ' + data.toEmail };
  } catch (err) {
    Logger.log('sendPtwStageEmail: THREW — ' + err);
    return { status: 'error', message: err.toString() };
  }
}

// Rev.191 (Issam, voice, 2026-12-24) — Incident Register's injury
// sign-off chain (nurse → SUI acknowledges → SUI investigates → Unit
// Manager verifies → HSE reviews). The front end (incident-register.html
// / injury-mobile.html) has already saved the real Workflow Stage change
// itself via the ordinary 'update'/'write' action before calling this —
// this only emails whoever is next in line. data.stage is one of:
// 'suiAck' (new report, nurse → SUI), 'managerVerify' (SUI's
// investigation done → Unit Manager), 'hseReview' (Manager verified →
// HSE). There is no email for the final HSE → Completed step — nobody
// is waiting on anything after that.
function sendIncidentStageEmail(data) {
  try {
    if (!data || !data.toEmail || !data.incidentId) {
      return { status: 'error', message: 'Missing toEmail or incidentId' };
    }
    var STAGE_LABELS_ = {
      suiAck: 'SUI Acknowledgment & Investigation',
      managerVerify: 'Unit Manager Verification',
      hseReview: 'HSE Review & Approval'
    };
    var stageLabel = STAGE_LABELS_[data.stage] || 'Sign-off';
    var subject = 'SAGCO IMS – Incident ' + vEscPlain_(data.incidentId) + ' Awaiting Your ' + stageLabel;
    var deskLink = 'incident-register.html?incidentId=' + encodeURIComponent(data.incidentId);
    var mobileLink = 'injury-mobile.html?incidentId=' + encodeURIComponent(data.incidentId);
    var body = ''
      + 'Dear ' + (data.toName || 'Colleague') + ',\n\n'
      + 'An injury/first aid incident report needs your ' + stageLabel + '.\n\n'
      + 'Incident ID     : ' + (data.incidentId || '') + '\n'
      + 'Location        : ' + (data.location || '') + '\n'
      + 'Date            : ' + (data.date || '') + '\n'
      + 'Injured Person  : ' + (data.injuredPerson || '') + '\n'
      + 'Nature of Injury: ' + (data.natureOfInjury || '') + '\n'
      + '\nOpen the Incident Register and review this report:\n' + deskLink + '\n'
      + '\nOr sign off from your phone:\n' + mobileLink + '\n\n'
      + 'SAGCO IMS – Incident Register';

    // Rev.204 (Issam, voice, 2026-12-25) — "always put the HSE manager on
    // CC" for the SUI, Unit/Area Manager and HSE Review notifications.
    // ccEmail is looked up client-side from the live User Register by
    // role, so it stays correct without a code change if that person
    // changes; only set when non-empty and different from the primary
    // recipient.
    var mailOpts = { to: data.toEmail, subject: subject, body: body, name: IMS_FROM_NAME };
    if (data.ccEmail && String(data.ccEmail).trim()) mailOpts.cc = String(data.ccEmail).trim();
    MailApp.sendEmail(mailOpts);
    return { status: 'ok', message: 'Notification sent to ' + data.toEmail + (mailOpts.cc ? ' (cc: ' + mailOpts.cc + ')' : '') };
  } catch (err) {
    Logger.log('sendIncidentStageEmail: THREW — ' + err);
    return { status: 'error', message: err.toString() };
  }
}

// Rev.30 (Issam, voice, 2026-11-15) — mirrors ptw-register.html's own
// getChecklistNeeds()/permitNeeds*() rules, server-side, since a
// single checklist page only has ITS OWN sheet loaded, not every
// linked tab the register itself caches. Only acts on a permit
// that's still "Waiting" — if it's already past that stage (or was
// promoted a moment ago by a different checklist finishing first),
// this is a no-op, so two checklists finishing close together can't
// double-promote or double-email.
function checkAndPromotePtwPermit(permitId) {
  try {
    if (!permitId) return { status: 'error', message: 'Missing permitId' };
    var regSheet = findSheet(TABS['ptw_register']);
    if (!regSheet) return { status: 'error', message: 'PTW Register sheet not found' };
    var regHeaders = regSheet.getRange(3, 1, 1, regSheet.getLastColumn()).getValues()[0];
    var idIdx = regHeaders.indexOf('Permit ID');
    var statusIdx = regHeaders.indexOf('Status');
    var workIdx = regHeaders.indexOf('Work Involved');
    var hamIdx = regHeaders.indexOf('Height Access Method');
    var siIdx = regHeaders.indexOf('Service Isolation');
    var umIdx = regHeaders.indexOf('Unit Manager');
    var umEmailIdx = regHeaders.indexOf('Unit Manager Email');
    var areaIdx = regHeaders.indexOf('Area');
    var locIdx = regHeaders.indexOf('Location');
    var dateIdx = regHeaders.indexOf('Date');
    if (idIdx < 0 || statusIdx < 0) return { status: 'error', message: 'PTW Register missing Permit ID / Status column' };

    var lastRow = regSheet.getLastRow();
    if (lastRow < 4) return { status: 'ok', promoted: false };
    var allRows = regSheet.getRange(4, 1, lastRow - 3, regHeaders.length).getValues();
    var rowOffset = -1, rowVals = null;
    for (var i = 0; i < allRows.length; i++) {
      if (String(allRows[i][idIdx]) === String(permitId)) { rowOffset = i; rowVals = allRows[i]; break; }
    }
    if (rowOffset < 0) return { status: 'ok', promoted: false, message: 'Permit not found' };
    if (String(rowVals[statusIdx]||'').trim().toLowerCase() !== 'waiting') {
      return { status: 'ok', promoted: false, message: 'Permit is not Waiting' };
    }

    var work = (workIdx >= 0 ? String(rowVals[workIdx]||'') : '');
    var height = (hamIdx >= 0 ? String(rowVals[hamIdx]||'').trim() : '');
    var serviceIso = (siIdx >= 0 ? String(rowVals[siIdx]||'').trim() : '');
    var wl = work.toLowerCase();

    // Same families/rules as permitNeeds*() in ptw-register.html.
    var needed = [];
    // Rev.32 (Issam, voice, 2026-11-15) — "safe to enter" counts, not
    // just Closed — see ptwChecklistIsReady_'s 'confinedSpace' mode.
    if (/confined/.test(wl)) needed.push({ tab: 'cs_entry', idCol: 'PTW Number', mode: 'confinedSpace' });
    // Rev.31 (Issam, voice, 2026-11-15) — an Open LOTO job (with its
    // pre-task isolation checks confirmed) is enough, not just a
    // Closed one — see ptwChecklistIsReady_'s 'loto' mode below.
    if (serviceIso || /electrical/.test(wl)) needed.push({ tab: 'loto_register', idCol: 'PTW Number', mode: 'loto' });
    if (/lifting/.test(wl) || (/height/.test(wl) && height === 'Crane')) needed.push({ tab: 'crane_checklist', idCol: 'PTW Number', mode: 'result', resultCol: 'Inspection Result', passVal: 'Accept Crane' });
    // Rev.36 (Issam, voice, 2026-11-15) — the permit only needs Pre
    // Hot Work confirmed, not the whole job Closed — see
    // ptwChecklistIsReady_'s 'hotWorkPre' mode.
    if (/hot work/.test(wl)) needed.push({ tab: 'hot_work_checklist', idCol: 'PTW Number', mode: 'hotWorkPre' });
    // Rev.32 (Issam, voice, 2026-11-15) — a green tag counts, not
    // just Closed — see ptwChecklistIsReady_'s 'scaffold' mode.
    if (/height/.test(wl) && height === 'Scaffolding') needed.push({ tab: 'scaffold_inspection', idCol: 'Permit Number', mode: 'scaffold' });
    // Rev.46, simplified Rev.57 (Issam, voice, 2026-11-17) — needed
    // for ANY height permit regardless of Height Access Method (unlike
    // Crane/Scaffold just above, which split on it) — fall protection
    // applies whether the crew gets up by crane basket or by scaffold.
    // The crew-count comparison (Rev.46/Rev.53) is gone: one
    // Satisfactory checklist now covers the whole crew, same generic
    // 'result' mode as Painting/Civil Work/Pipeline below.
    if (/height/.test(wl)) needed.push({ tab: 'harness_fall_protection', idCol: 'PTW Number', mode: 'result', resultCol: 'Overall Result', passVal: 'Satisfactory' });
    if (/paint/.test(wl)) needed.push({ tab: 'painting_checklist', idCol: 'PTW Number', mode: 'result', resultCol: 'Result', passVal: 'Cleared' });
    if (/civil/.test(wl)) needed.push({ tab: 'civil_work_checklist', idCol: 'PTW Number', mode: 'result', resultCol: 'Result', passVal: 'Cleared' });
    if (/pipeline/.test(wl)) needed.push({ tab: 'pipeline_checklist', idCol: 'PTW Number', mode: 'result', resultCol: 'Result', passVal: 'Cleared' });

    if (!needed.length) return { status: 'ok', promoted: false, message: 'Permit needs no checklist' };

    var allReady = needed.every(function(n){ return ptwChecklistIsReady_(n, permitId); });
    if (!allReady) return { status: 'ok', promoted: false, message: 'Still waiting on other checklists' };

    // Every required checklist is complete — promote and notify.
    regSheet.getRange(4 + rowOffset, statusIdx + 1).setValue('Awaiting Area Manager');

    var toEmail = umEmailIdx >= 0 ? String(rowVals[umEmailIdx]||'') : '';
    var toName  = umIdx >= 0 ? String(rowVals[umIdx]||'') : '';
    if (toEmail) {
      sendPtwStageEmail({
        permitId: permitId, stage: 'areaManager', toEmail: toEmail, toName: toName,
        area: areaIdx >= 0 ? rowVals[areaIdx] : '', location: locIdx >= 0 ? rowVals[locIdx] : '',
        workInvolved: work, date: dateIdx >= 0 ? rowVals[dateIdx] : ''
      });
    }
    return { status: 'ok', promoted: true, emailed: !!toEmail };
  } catch (err) {
    Logger.log('checkAndPromotePtwPermit: THREW — ' + err);
    return { status: 'error', message: err.toString() };
  }
}

// Checks whether ONE required checklist already has a passing/Closed
// record for this permit — most-recent matching non-removed row wins,
// same convention as ptw-register.html's own findLinkedRecord() /
// findCraneOrHotWorkRecord().
function ptwChecklistIsReady_(need, permitId) {
  // Rev.57 (Issam, voice, 2026-11-17) — the harnessCount mode (Rev.46,
  // revised Rev.53) is removed: harness/fall-protection is now a
  // single-record check like every other mode below, one Satisfactory
  // checklist tied to the permit covers the whole crew. It falls
  // through to the generic resultCol/passVal check at the bottom of
  // this function, same as Painting/Civil Work/Pipeline.
  var sheet = findSheet(TABS[need.tab]);
  if (!sheet) return false;
  var lastRow = sheet.getLastRow();
  if (lastRow < 4) return false;
  var headers = sheet.getRange(3, 1, 1, sheet.getLastColumn()).getValues()[0];
  var idIdx = headers.indexOf(need.idCol);
  var recStatusIdx = headers.indexOf('Record Status');
  if (idIdx < 0) return false;
  var rows = sheet.getRange(4, 1, lastRow - 3, headers.length).getValues();
  var found = null;
  for (var i = 0; i < rows.length; i++) {
    if (recStatusIdx >= 0 && String(rows[i][recStatusIdx]||'').trim().toLowerCase() === 'removed') continue;
    if (String(rows[i][idIdx]) === String(permitId)) found = rows[i];
  }
  if (!found) return false;
  // Rev.31 (Issam, voice, 2026-11-15) — LOTO's own rule: Open or
  // Closed both count, but only once every pre-task isolation check
  // is actually Yes — a job that merely exists isn't isolation.
  // Mirrors lotoJobIsReady_ in ptw-register.html; keep both in step.
  if (need.mode === 'loto') {
    var lotoStatusIdx = headers.indexOf('Status');
    var lotoStatus = lotoStatusIdx >= 0 ? String(found[lotoStatusIdx]||'').trim().toLowerCase() : '';
    if (lotoStatus !== 'open' && lotoStatus !== 'closed') return false;
    var preTaskChecks = ['Equipment Shutdown Safely','All Energy Sources Isolated','Locks and Tags Applied',
      'Stored Energy Released or Restrained','Zero-Energy Condition Verified',
      'Absence-of-Voltage Test Completed','Work Area Confirmed Safe and PTW Conditions Satisfied'];
    return preTaskChecks.every(function(f){
      var ci = headers.indexOf(f);
      return ci >= 0 && String(found[ci]||'').trim() === 'Yes';
    });
  }
  // Rev.32 (Issam, voice, 2026-11-15) — Scaffold counts once its Tag
  // Status reads green, Open or Closed. Mirrors scaffoldIsReady_ in
  // ptw-register.html; keep both in step.
  if (need.mode === 'scaffold') {
    var tagIdx = headers.indexOf('Tag Status');
    var tagVal = tagIdx >= 0 ? String(found[tagIdx]||'').trim() : '';
    return /green/i.test(tagVal);
  }
  // Confined Space counts once its own atmospheric test says safe,
  // Open or Closed. Mirrors confinedSpaceIsReady_ in
  // ptw-register.html; keep both in step.
  if (need.mode === 'confinedSpace') {
    var safeIdx = headers.indexOf('All Safe to Enter (Y/N)');
    return safeIdx >= 0 && String(found[safeIdx]||'').trim() === 'Yes';
  }
  // Rev.36 (Issam, voice, 2026-11-15) — Hot Work counts once Pre Hot
  // Work is confirmed (every item Yes or N/A), not once the whole job
  // is Closed with a Cleared result — Execution and Post Hot Work
  // only matter later, when the PERMIT is being closed (see
  // checkAndPromotePtwPermit's caller for that separate gate).
  // Mirrors hotWorkPreTaskIsReady_ in ptw-register.html and
  // PRE_HOT_WORK_ITEMS in hot-work.html; keep all three in step.
  if (need.mode === 'hotWorkPre') {
    var preItems = ['Job Site Inspected For Flammables (Y/N/NA)','Work Area Free Of Explosive Atmospheres (Y/N/NA)','Hazardous Gas Assessment Conducted (Y/N/NA)',
      'Fire Extinguishers Available (Y/N/NA)','Firewatch Assigned And Equipped (Y/N/NA)','Sprinkler Systems Operational (Y/N/NA)','Fixed Fire Suppression Not Impaired (Y/N/NA)',
      'Combustibles Removed Or Shielded (Y/N/NA)','Fire-Resistant Blankets Or Shields Used (Y/N/NA)','Floor And Wall Openings Covered (Y/N/NA)','Work Area Within 35ft Cleared (Y/N/NA)','Flammable Containers Moved To Safe Distance (Y/N/NA)','Area Adequately Ventilated (Y/N/NA)',
      'Workers Trained In Hot Work Procedures (Y/N/NA)','Workers Provided Proper PPE (Y/N/NA)','Hearing Protection Available (Y/N/NA)','Respirators Provided If Needed (Y/N/NA)'];
    return preItems.every(function(f){
      var fi = headers.indexOf(f);
      var v = fi >= 0 ? String(found[fi]||'').trim() : '';
      return v === 'Yes' || v === 'N/A';
    });
  }
  if (need.mode === 'status') {
    var statusIdx = headers.indexOf('Status');
    return statusIdx >= 0 && String(found[statusIdx]||'').trim() === 'Closed';
  }
  var resIdx = headers.indexOf(need.resultCol);
  return resIdx >= 0 && String(found[resIdx]||'').trim() === need.passVal;
}

// Shared Person ID generator for additional group members appended
// within submitVisitorRegistration — same VC-NNNNN sequence the page
// uses for the primary row, scanning headerRow + this sheet's actual
// current rows (including any already appended earlier in the same
// loop, via getLastRow() re-read each call) so two people in one
// group never collide.
function nextVcPersonId_(sheet, headerRow, personIdColIdx){
  if (personIdColIdx < 0) return '';
  var lastRow = sheet.getLastRow();
  var maxN = 0;
  if (lastRow >= 4){
    var ids = sheet.getRange(4, personIdColIdx + 1, lastRow - 3, 1).getValues();
    ids.forEach(function(r){
      var m = /^VC-(\d+)$/.exec(String(r[0]||'').trim());
      if (m) { var n = parseInt(m[1], 10); if (n > maxN) maxN = n; }
    });
  }
  var numStr = String(maxN + 1);
  while (numStr.length < 5) numStr = '0' + numStr;
  return 'VC-' + numStr;
}

/**
 * Called from the main management page when the invitation owner clicks Approve.
 * 1. Sets Registration Status = Approved
 * 2. Sends confirmation email to the visitor (CC Host + Safety Controller)
 *    containing the QR access information
 */
// Rev.24 (Issam, voice, 2026-11-12) — GROUP APPROVAL. Approving now
// covers every row in the same Invitation Token group that is still
// Registration Status = Submitted (a person already individually
// Rejected is left alone — rejectPerson() already marks that row
// Rejected, and this skips it rather than silently re-approving it).
// Called with data.token (preferred) or the older data.personId
// (looked up to find its own token) — both still work, so an older
// cached page calling this with just a personId keeps functioning
// exactly as before for a lone registration.
//
// Email design agreed with Issam: the REQUESTER (whoever filled the
// public page — 'Requester Email' on the group's rows) always
// receives one email with the full table, every person in the group,
// every QR code — whether the group is one person or several. Any
// individual guest who also gave their OWN email additionally gets a
// personal copy of just their own QR. A guest with no email gets
// nothing directly; their QR still appears in the requester's table.
function approveVisitorAndSendCard(data) {
  try {
    if (!data || (!data.token && !data.personId)) {
      return { status: 'error', message: 'Missing token or Person ID' };
    }
    var approvedBy = data.approvedBy || 'Safety';

    var sheetName = TABS['vc_persons'];
    var sheet = findSheet(sheetName);
    if (!sheet) return { status: 'error', message: 'VC Persons sheet not found' };
    var headerRow = sheet.getRange(3, 1, 1, sheet.getLastColumn()).getValues()[0];
    var tokenColIdx = headerRow.indexOf('Invitation Token');
    var idColIdx = headerRow.indexOf('Person ID');
    var statusColIdx = headerRow.indexOf('Registration Status');
    if (tokenColIdx < 0 || idColIdx < 0 || statusColIdx < 0) {
      return { status: 'error', message: 'VC Persons sheet is missing Invitation Token, Person ID or Registration Status' };
    }

    var lastRow = sheet.getLastRow();
    if (lastRow < 4) return { status: 'error', message: 'No registrations found' };
    var allRows = sheet.getRange(4, 1, lastRow - 3, headerRow.length).getValues();

    // Resolve the group's token: either given directly, or looked up
    // from the one personId's own row (backward-compat path).
    var token = data.token ? String(data.token).trim() : '';
    if (!token && data.personId) {
      var pid = String(data.personId).trim();
      for (var i = 0; i < allRows.length; i++) {
        if (String(allRows[i][idColIdx]) === pid) { token = String(allRows[i][tokenColIdx]); break; }
      }
      if (!token) return { status: 'error', message: 'Person not found: ' + pid };
    }

    var approvedDate = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    var approvedPersons = [];
    for (var r = 0; r < allRows.length; r++) {
      if (String(allRows[r][tokenColIdx]) !== token) continue;
      if (String(allRows[r][statusColIdx]).trim() !== 'Submitted') continue; // leave Rejected / already-Approved rows untouched
      var rowNum = r + 4;
      var updates = { 'Registration Status': 'Approved', 'Approved By': approvedBy, 'Approved Date': approvedDate, 'Record Status': 'Active' };
      var newRow = headerRow.map(function(header, idx){ return updates[header] !== undefined ? updates[header] : allRows[r][idx]; });
      sheet.getRange(rowNum, 1, 1, headerRow.length).setValues([newRow]);
      var personObj = {};
      headerRow.forEach(function(h, idx){ personObj[h] = newRow[idx]; });
      approvedPersons.push(personObj);
    }

    if (!approvedPersons.length) {
      return { status: 'error', message: 'No pending (Submitted) registrations found for this invitation' };
    }
    Logger.log('approveVisitorAndSendCard: approved ' + approvedPersons.length + ' person(s) for token ' + token);

    var requesterEmail = String(approvedPersons[0]['Requester Email'] || approvedPersons[0]['Email'] || '').trim();
    var hostEmail = lookupUserEmailByName(approvedPersons[0]['Host Name']) || '';
    var ccList = [];
    if (hostEmail) ccList.push(hostEmail);
    var safetyRaw = String(approvedPersons[0]['Safety Controllers'] || '').trim();
    if (safetyRaw) {
      safetyRaw.split(';').forEach(function(part) {
        var m = part.match(/<([^>]+)>/);
        var em = m && m[1] ? m[1].trim() : (part.trim().indexOf('@') > 0 ? part.trim() : '');
        if (em && ccList.indexOf(em) < 0) ccList.push(em);
      });
    }

    var groupMailStatus = 'not attempted — no requester email found';
    if (requesterEmail) {
      try {
        sendVisitorGroupApprovedEmail_(approvedPersons, requesterEmail, hostEmail, ccList);
        groupMailStatus = 'sent';
      } catch (mailErr) {
        groupMailStatus = 'FAILED: ' + mailErr;
        Logger.log('approveVisitorAndSendCard: group email THREW — ' + mailErr);
      }
    }

    // Personal copy to each guest who gave their OWN email, distinct
    // from the requester's email (no point double-sending if a solo
    // visitor's own email and requester email are the same address).
    approvedPersons.forEach(function(p){
      var guestEmail = String(p['Email'] || '').trim();
      if (guestEmail && guestEmail.toLowerCase() !== requesterEmail.toLowerCase()) {
        try { sendVisitorGuestOwnCopyEmail_(p); }
        catch (guestMailErr) { Logger.log('approveVisitorAndSendCard: guest copy to ' + guestEmail + ' THREW — ' + guestMailErr); }
      }
    });

    appendAuditLog('VC_APPROVE', 'Group of ' + approvedPersons.length + ' approved for token ' + token + ' — requester email: ' + groupMailStatus, approvedBy, approvedBy);

    return {
      status: 'ok',
      message: approvedPersons.length > 1
        ? approvedPersons.length + ' people approved and the requester has been emailed the full group.'
        : 'Visitor approved and confirmation email sent.',
      personIds: approvedPersons.map(function(p){ return p['Person ID']; }),
      mailStatus: groupMailStatus,
      requesterEmail: requesterEmail
    };

  } catch (err) {
    Logger.log('approveVisitorAndSendCard: THREW — ' + err);
    return { status: 'error', message: err.toString() };
  }
}

/* ── Helper: get full person record by Person ID ─────────────── */
function getPersonById(personId) {
  var data = readSheet('vc_persons');
  if (!data || !data.headers || !data.rows) return null;
  var idIdx = data.headers.indexOf('Person ID');
  if (idIdx < 0) return null;
  for (var i = 0; i < data.rows.length; i++) {
    if (String(data.rows[i][idIdx]) === String(personId)) {
      var p = {};
      data.headers.forEach(function(h, idx) { p[h] = data.rows[i][idx]; });
      return p;
    }
  }
  return null;
}

/* ── Helper: lookup email from User Register by name ─────────── */
function lookupUserEmailByName(name) {
  if (!name) return '';
  try {
    var data = readSheet('users');
    if (!data || !data.headers) return '';
    var nameIdx  = data.headers.indexOf('Full Name');
    var emailIdx = data.headers.indexOf('Email');
    if (nameIdx < 0 || emailIdx < 0) return '';
    var target = String(name).trim().toLowerCase();
    for (var i = 0; i < data.rows.length; i++) {
      if (String(data.rows[i][nameIdx] || '').trim().toLowerCase() === target) {
        return String(data.rows[i][emailIdx] || '').trim();
      }
    }
  } catch (e) {}
  return '';
}

/* ── Email: Visitor has submitted the registration form ──────── */
// Rev.24 — groupSize mentioned when more than one person was
// submitted together, so the creator knows at a glance this isn't
// a single visitor.
// Rev.33 (Issam, voice, 2026-11-12) — the notification to the host now
// carries a direct "Review and Approve" button, linking straight to
// Pending Approvals on visitor-induction.html, already open on this
// exact group (?tab=approvals&token=...) — not just a general
// instruction to go find the tab and the row themselves. The button
// only opens that screen; approving still takes a real click there,
// and the host still needs to be logged in to the portal first.
// Rev.35 (Issam, voice, 2026-11-12) — the VC code is now highlighted,
// bold and gold, not just a plain line among the other details, and
// for a group every person's code is listed up front (not just the
// first person's) — personIds is the full list submitVisitorRegistration
// already builds while creating each row.
function sendVisitorSubmittedEmail(person, ownerEmail, groupSize, personIds) {
  var isGroup = groupSize && groupSize > 1;
  var codes = (personIds && personIds.length ? personIds : [person['Person ID']]).filter(function(x){ return x; });
  var codesStr = codes.join(', ');
  var subject = isGroup
    ? 'SAGCO IMS – New Visitor Group Registration (' + groupSize + ' people, ' + codesStr + ') Submitted for Review'
    : 'SAGCO IMS – New Visitor Registration ' + codesStr + ' Submitted for Review';
  var reviewLink = VC_PORTAL_URL + '?tab=approvals&token=' + encodeURIComponent(person['Invitation Token'] || '');
  var intro = isGroup
    ? 'A group of ' + groupSize + ' visitors/contractors has completed the online registration form. First person in the group:'
    : 'A visitor/contractor has completed the online registration form.';
  var detailsText = ''
    + 'Person ID      : ' + (person['Person ID'] || '') + '\n'
    + 'Name           : ' + (person['First Name'] || '') + ' ' + (person['Family Name'] || '') + '\n'
    + 'Company        : ' + (person['Company'] || '') + '\n'
    + 'Type           : ' + (person['Type'] || '') + '\n'
    + 'Destination    : ' + (person['Destination Department'] || '') + '\n'
    + 'Host           : ' + (person['Host Name'] || '') + '\n'
    + 'ID Number      : ' + (person['ID Number'] || '') + '\n'
    + 'Phone          : ' + (person['Phone'] || '') + '\n'
    + 'Email          : ' + (person['Email'] || '') + '\n';
  var body = 'Dear Colleague,\n\n' + intro + '\n\n'
    + '*** VC CODE' + (codes.length>1?'S':'') + ': ' + codesStr + ' ***\n\n'
    + detailsText
    + '\nReview and approve here: ' + reviewLink + '\n\n'
    + 'SAGCO IMS – Visitor Gate System';
  var htmlBody = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#1B2A4A;max-width:560px">'
    + '<p>Dear Colleague,</p>'
    + '<p>' + intro + '</p>'
    + '<p style="font-size:20px;font-weight:800;color:#C9A84C;background:#1B2A4A;display:inline-block;padding:8px 18px;border-radius:8px;letter-spacing:.5px">' + vEscPlain_(codesStr) + '</p>'
    + '<pre style="font-family:Arial,sans-serif;font-size:13px;white-space:pre-wrap;background:#F4F6F9;padding:10px 14px;border-radius:8px">' + detailsText.replace(/</g,'&lt;') + '</pre>'
    + '<p style="margin-top:16px"><a href="' + reviewLink + '" style="background:#1B2A4A;color:#C9A84C;padding:10px 20px;border-radius:6px;text-decoration:none;font-weight:bold;display:inline-block">Review and Approve</a></p>'
    + '<p style="font-size:11px;color:#7a869a;margin-top:20px">— SAGCO IMS Visitor Gate System</p>'
    + '</div>';

  MailApp.sendEmail({
    to: ownerEmail,
    subject: subject,
    body: body,
    htmlBody: htmlBody,
    name: IMS_FROM_NAME
  });
}

// Rev.24 (Issam, voice, 2026-11-12) — generates a real, scannable QR
// image for one person, fetched server-side from a public QR image
// API (no key needed) and returned as a Blob so MailApp can embed it
// inline in an HTML email via inlineImages — a plain cid: reference
// in an <img> tag, which is the only reliable way to show an image
// inside an email body (most mail clients block remote images loaded
// from a URL, which is why the old text-only "QR Code content: ..."
// line was never actually usable at the gate).
function buildVisitorQrBlob_(personId) {
  var text = 'SAGCO-VC:' + personId;
  var url = 'https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=' + encodeURIComponent(text);
  var response = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  return response.getBlob().setName('qr_' + personId + '.png');
}

// Builds the HTML table of guests (name, ID number, company, QR
// image) shared by both the requester's full-group email and reused
// as a single-row table for one guest's own copy — same markup
// either way, just a different subset of rows.
// Rev.35 (Issam, voice, 2026-11-12) — added a VC Code column, bold
// and gold like the rest of the portal, so this table doubles as the
// quick reference for matching a QR back to a sheet row or a Gate
// scan result — the name and ID number alone didn't give that.
function buildVisitorQrTableHtml_(persons, cidPrefix) {
  var rows = persons.map(function(p, i){
    var cid = cidPrefix + i;
    return '<tr>'
      + '<td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;font-weight:800;color:#C9A84C">' + (p['Person ID']||'') + '</td>'
      + '<td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:13px">' + (p['First Name']||'') + ' ' + (p['Family Name']||'') + '</td>'
      + '<td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:13px">' + (p['ID Number']||'') + '</td>'
      + '<td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:13px">' + (p['Company']||'') + '</td>'
      + '<td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;text-align:center"><img src="cid:' + cid + '" width="110" height="110" alt="QR code"></td>'
      + '</tr>';
  }).join('');
  return '<table style="border-collapse:collapse;width:100%;max-width:560px;margin:14px 0">'
    + '<thead><tr>'
      + '<th style="text-align:left;padding:8px 12px;font-size:11px;text-transform:uppercase;color:#7a869a;border-bottom:2px solid #1B2A4A">VC Code</th>'
      + '<th style="text-align:left;padding:8px 12px;font-size:11px;text-transform:uppercase;color:#7a869a;border-bottom:2px solid #1B2A4A">Name</th>'
      + '<th style="text-align:left;padding:8px 12px;font-size:11px;text-transform:uppercase;color:#7a869a;border-bottom:2px solid #1B2A4A">ID Number</th>'
      + '<th style="text-align:left;padding:8px 12px;font-size:11px;text-transform:uppercase;color:#7a869a;border-bottom:2px solid #1B2A4A">Company</th>'
      + '<th style="text-align:center;padding:8px 12px;font-size:11px;text-transform:uppercase;color:#7a869a;border-bottom:2px solid #1B2A4A">QR Code</th>'
    + '</tr></thead><tbody>' + rows + '</tbody></table>';
}

/* ── Email: group approved — full table to the requester, plus a
   personal copy to each guest who gave their own email ─────────
   Rev.24 (Issam, voice, 2026-11-12) — replaces the old single-person
   sendVisitorApprovedEmail with the agreed design: the person who
   filled the public page ALWAYS gets one email with the full table
   (every guest, every QR), whether they registered alone or brought
   a group. Any guest who also gave their own email additionally gets
   a personal copy with just their own QR. A guest with no email gets
   nothing directly — their QR is still in the requester's table. */
function sendVisitorGroupApprovedEmail_(persons, requesterEmail, hostEmail, ccList) {
  var isGroup = persons.length > 1;
  var subject = isGroup
    ? 'SAGCO IMS – Your Group Visit Access Cards (' + persons.length + ' QR Codes)'
    : 'SAGCO IMS – Your Visit Access Card (QR Code)';

  var inlineImages = {};
  persons.forEach(function(p, i){ inlineImages['grp' + i] = buildVisitorQrBlob_(p['Person ID']); });
  var tableHtml = buildVisitorQrTableHtml_(persons, 'grp');

  var first = persons[0];
  var htmlBody = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#1B2A4A;max-width:600px">'
    + '<p>Dear ' + (first['First Name'] || 'Visitor') + ',</p>'
    + '<p>Your registration has been approved by SAGCO Safety / Management.'
    + (isGroup ? ' Below is the access card for each person in your group.' : '') + '</p>'
    + '<p><strong>Destination:</strong> ' + (first['Destination Department']||'') + ' &nbsp; <strong>Host:</strong> ' + (first['Host Name']||'') + '</p>'
    + tableHtml
    + '<p style="margin-top:16px"><strong>Important:</strong></p>'
    + '<ul style="margin:4px 0 0;padding-left:18px">'
      + '<li>Present each person\'s own QR code at the main gate.</li>'
      + '<li>Each person must complete Safety Induction and receive PPE before entering operational areas.</li>'
      + '<li>Keep this email with you during the visit.</li>'
    + '</ul>'
    + '<p style="margin-top:18px">Welcome to SAGCO.</p>'
    + '<p style="font-size:11px;color:#7a869a;margin-top:24px">— SAGCO IMS Visitor Gate System</p>'
    + '</div>';

  var plainLines = persons.map(function(p){ return '• ' + (p['First Name']||'') + ' ' + (p['Family Name']||'') + ' (' + (p['ID Number']||'') + ') — QR Code content: SAGCO-VC:' + (p['Person ID']||''); });
  var plainBody = 'Dear ' + (first['First Name'] || 'Visitor') + ',\n\nYour registration has been approved.\n\n'
    + plainLines.join('\n') + '\n\nPresent each QR code at the main gate. Safety Induction and PPE are required before entering operational areas.\n\nSAGCO IMS – Visitor Gate System';

  var options = { to: requesterEmail, subject: subject, htmlBody: htmlBody, body: plainBody, inlineImages: inlineImages, name: IMS_FROM_NAME };
  if (ccList && ccList.length) options.cc = ccList.join(',');
  MailApp.sendEmail(options);
}

/* Personal copy to one guest who gave their own email — one-row
   version of the same table, their own QR only. */
function sendVisitorGuestOwnCopyEmail_(person) {
  var guestEmail = String(person['Email'] || '').trim();
  if (!guestEmail) return;
  var inlineImages = { own0: buildVisitorQrBlob_(person['Person ID']) };
  var tableHtml = buildVisitorQrTableHtml_([person], 'own');
  var htmlBody = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#1B2A4A;max-width:600px">'
    + '<p>Dear ' + (person['First Name'] || 'Visitor') + ',</p>'
    + '<p>Your registration has been approved by SAGCO Safety / Management.</p>'
    + '<p><strong>Destination:</strong> ' + (person['Destination Department']||'') + ' &nbsp; <strong>Host:</strong> ' + (person['Host Name']||'') + '</p>'
    + tableHtml
    + '<p style="margin-top:16px"><strong>Important:</strong></p>'
    + '<ul style="margin:4px 0 0;padding-left:18px">'
      + '<li>Present this QR code at the main gate.</li>'
      + '<li>You must complete Safety Induction and receive PPE before entering operational areas.</li>'
      + '<li>Keep this email with you during the visit.</li>'
    + '</ul>'
    + '<p style="margin-top:18px">Welcome to SAGCO.</p>'
    + '<p style="font-size:11px;color:#7a869a;margin-top:24px">— SAGCO IMS Visitor Gate System</p>'
    + '</div>';
  MailApp.sendEmail({
    to: guestEmail,
    subject: 'SAGCO IMS – Your Visit Access Card (QR Code)',
    htmlBody: htmlBody,
    body: 'Dear ' + (person['First Name']||'Visitor') + ',\n\nYour registration has been approved. QR Code content: SAGCO-VC:' + (person['Person ID']||'') + '\n\nSAGCO IMS – Visitor Gate System',
    inlineImages: inlineImages,
    name: IMS_FROM_NAME
  });
}