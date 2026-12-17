import {extendedFormats} from './extended-formats.mjs'
import {readEvidence} from './evidence.mjs'
const U = 'Unknown';
const f = (key, label, options, hint) => ({ key, label, options: [...options, U], ...(hint && { hint }) });
const hasCode=a=>['Code and Git repositories','Code plus business records'].includes(a.orgRecordMix)
const codeChoice=(...args)=>({...f(...args),when:hasCode})
const sourceFormats='py js jsx ts tsx mjs cjs java kt kts scala c cpp cxx h hpp cs go rs rb php swift m mm vue svelte sql sh bash ps1 lua r jl dart clj ex exs erl fs f90 ipynb'.split(' ')

export const generalProfile = {
  id: 'general',readEvidence,
  branches: ['orgRecordMix'],
  title: 'General companies',
  sources: ['Shared drive', 'CRM', 'ERP', 'Accounting', 'Helpdesk', 'Email', 'Chat', 'Call archive', 'Database', 'GitHub','GitLab','Bitbucket','Git repository','Issue tracker','CI system','Other system'],
  sections:['Record links','History','Extraction'],
  highlights({metrics:m,digest:d,evidence},format){
    const items=[]
    const share=(n,all,label)=>{if(all)items.push([format(n||0)+' of '+format(all),label])}
    const cases=evidence?.cases
    if(cases&&!cases.overflow&&cases.cases){
      share(cases.complete,cases.cases,'Cases meeting all selected rules'+(cases.partial?' in the inspected portion':''))
      share(cases.crossSystem,cases.cases,'Cases linked across systems')
    }else share(m.traceRows,m.businessRows,'Business rows with an ID, activity date and result')
    share(m.matchedChains,m.distinctRequests,'Requests matched to an issue, a review and a CI result')
    if(!items.length)share(m.replies,m.messages,'Messages with reply references')
    if(!items.length)share(m.textPages,m.pdfChecked,'Inspected PDF pages with text')
    if(!items.length&&m.sourceFiles)items.push([format(m.sourceFiles),'Source files inspected'])
    share(d.duplicates,d.files,'Exact repeats among hashed files and archive members')
    return items
  },
  evidenceGroups:[
    ['Business records','businessRows withId withRelated withState withTime withOutcome traceRows','Counts use recognised CSV, TSV and JSON fields. A populated result can still be wrong or incomplete.'],
    ['Mail and correspondence','messages repeatedMessages replies attachments uniqueAttachments attachmentBytes savedAttachments savedBodies alternativeMailArchives partialMail unassignedMail calendarEvents','Messages are deduplicated within each mailbox. Decoded attachments are hashed locally. No attachment is run or written to disk.'],
    ['Source and build files','sourceFiles sourceLines testFiles dependencySources generatedSources notebooks codeCells ciFiles lockFiles licenceFiles','Source totals exclude likely dependencies and generated output by path. File names suggest tests, licences or build tools. Nothing is executed.'],
    ['Repository history','issues pullRequests merged linkedRequests commits reviews comments releases runs checks passedRuns failedRuns','These are records in the exports. Repeated records in different files can overlap.'],
    ['Links between records','distinctRequests matchedIssues matchedReviews matchedCI matchedChains joinLimits','Each request is counted once per repository or unlabelled export. CI matches require a success or failure for the same head commit. A match does not establish a release.']
  ],
  scanHint(a){
    if(hasCode(a))return 'Select the source tree and any exported issues, pull requests, reviews and CI results together. JSON files need a repository name or GitHub URL to match across files. The card skips .git internals. A source ZIP alone usually has no history.'
    if(a.orgRecordMix==='Mostly messages and calls')return 'Include approved EML or MBOX files for message counts and ICS for calendar events. Audio and Outlook databases contribute file counts only.'
    return 'For CRM and ERP exports, keep the header row in CSV or TSV files. Item IDs, dates and result fields help show how much of a workflow can be followed.'
  },
  metrics:{
   dataRows:'Data rows after headers',openDocuments:'OpenDocument files',legacyDocs:'Legacy Word and RTF files',partialText:'Text files sampled at the byte limit',
   repeatedMessages:'Repeated messages across exports',uniqueAttachments:'Distinct decoded attachments',attachmentBytes:'Distinct attachment bytes',savedAttachments:'Attachments also found as files',savedBodies:'Message bodies also found as files',alternativeMailArchives:'Archives matching exported mail contents',partialMail:'Unexamined or malformed messages',unassignedMail:'Files outside the mapped mailboxes',
   dependencySources:'Sources in likely dependency folders',generatedSources:'Likely generated or bundled sources',
   businessRows:'Rows with recognised business fields',withId:'Rows with an item ID',withRelated:'Rows with a related record ID',withState:'Rows with a status or stage',withTime:'Rows with an activity date',withOutcome:'Rows with a result field',traceRows:'Rows with ID, activity date and result',
   passedRuns:'Successful workflow or check results',failedRuns:'Failed workflow or check results',releases:'Release records',distinctRequests:'Distinct requests in the export scope',matchedIssues:'Requests matched to an exported issue',matchedReviews:'Requests matched to a submitted review',matchedCI:'Requests with a CI result for the head commit',matchedChains:'Requests with all three matches',joinLimits:'Reference matching reached a limit',
   messages:'Messages in EML and MBOX files',replies:'Messages with reply references',attachments:'Attachment declarations',calendarEvents:'Calendar events',htmlPages:'HTML documents',plainWords:'Words in text and Markdown',sourceFiles:'Source files',sourceLines:'Nonblank source lines',testFiles:'Likely test files by path',ciFiles:'CI configuration files',lockFiles:'Dependency lockfiles',licenceFiles:'Licence file candidates',notebooks:'Notebooks',codeCells:'Notebook code cells',commits:'Commit records',issues:'Issue records',pullRequests:'Pull or merge request records',merged:'Reported merged requests',linkedRequests:'Requests with issue references',reviews:'Review records',comments:'Issue or review comments',runs:'Workflow run records',checks:'Check run records'},
  intro: 'Describe company records, correspondence or software projects. You can also inspect local files and GitHub exports under Inspect files.',
  groups: [
    {
      title: 'What one item looks like',
      hint: 'A useful item is often several records about the same piece of work.',
      fields: [
        f('orgRecordMix', 'Where is most of the work recorded?',
          ['Office files only', 'Business systems only', 'Files and systems', 'Mostly messages and calls','Code and Git repositories','Code plus business records'],
          'Choose code plus business records if you can link software changes to customer cases, tickets or orders.'),
        f('orgUnit', 'What is the most useful single item?',
          ['Customer or support case', 'Deal or project', 'Order or transaction', 'Message thread or call', 'Standalone document','Reviewed code change','Issue to release', 'No clear item yet'],
          'Choose the smallest item that still makes sense on its own.'),
        f('orgLinking', 'How are the parts of an item linked?',
          ['Shared ID across sources', 'Shared ID in one system', 'Names or dates only', 'Folders only', 'Not linked'],
          'Use the most reliable link that staff can actually follow.'),
        {...f('orgFiles','How are documents organised?', ['Complete case folders','Partly organised','Loose documents','Mixed arrangements']),when:a=>['Office files only','Files and systems','Code plus business records'].includes(a.orgRecordMix)},
        {...f('orgSystems','How are records kept across systems?', ['One master system','Linked systems','Separate exports','Mixed sources']),when:a=>['Business systems only','Files and systems','Code plus business records'].includes(a.orgRecordMix)},
        {...f('orgThreads','Do conversations retain their context?', ['Full threads with responses','Partial threads','Messages or calls in isolation']),when:a=>a.orgRecordMix==='Mostly messages and calls'},
        codeChoice('orgHost','Where is the source maintained?',['GitHub','GitLab','Bitbucket','Self-hosted Git','Multiple providers','Other system']),
        codeChoice('orgRepo','What is available locally?',['Source snapshot','Git history','Source and tracker exports','History, reviews and CI results','Tracker export only'],'The scanner reads local snapshots or exported JSON. Git internals and remote accounts stay untouched.'),
        codeChoice('orgTrace','Which steps can you link for a change?',['Issue to release','Issue to pull request','Commit to review and tests','Commits only','No stable links']),
        {...f('orgBusinessLink','Can a customer case be traced to the change that fixed it?',['Case to issue to shipped change','Case to issue only','Manual matching','No link','No customer cases']),when:a=>a.orgRecordMix==='Code plus business records'},
        f('orgWorkflow', 'How much of the workflow can be followed?',
          ['Start to finish', 'Most steps', 'One step only', 'Varies by item'],
          'For example, from enquiry to invoice or from a reported bug to a tested fix.')
      ]
    },
    {
      title: 'Outcomes and history',
      hint: 'Results and past steps help explain why a record matters.',
      fields: [
        f('orgOutcome', 'Is the final result recorded?',
          ['For most items', 'For some items', 'In a separate source', 'Not recorded'],
          'Examples include paid, resolved, merged, reverted or released.'),
        f('orgHistory', 'Is earlier activity kept?',
          ['Dated change history', 'Some past versions', 'Latest state only']),
        codeChoice('orgTesting','Are outcomes and failures preserved?',['Passing and failing tests','Successful runs only','Review decisions only','No test results']),
        codeChoice('orgRebuild','Can past builds be reproduced?',['Verified with pinned dependencies','Setup recorded but untested','Missing parts','No build process'],'The card never builds or runs a repository.'),
        f('orgContext', 'Are reasons for decisions written down?',
          ['Usually', 'Sometimes', 'Rarely'],
          'Look for notes, comments, approvals or replies.')
      ]
    },
    {
      title: 'Source and extraction',
      hint: 'You can answer without preparing a sample.',
      fields: [
        f('orgRefresh','How often are new records created?',['Continuously','Daily','Weekly','Monthly','Quarterly','Annually','Irregularly','One-off collection']),
        f('orgUpdates','Can the company provide later exports?',['Tested incremental export','Full replacement only','Possible but untested','No further exports','Approval required']),
        f('orgSource', 'Which version would you work from?',
          ['Original system', 'Original files', 'Original files and systems', 'Earlier exports only'],
          'The source of truth is the version staff rely on.'),
        f('orgDuplicates', 'Have duplicate copies been checked?',
          ['Checked and separated', 'Known but still mixed in', 'Not checked'],
          'Common cases are repeat exports, forwarded emails and saved attachments.'),
        f('orgExport', 'Can the records be extracted?',
          ['Full export tested', 'Partial export tested', 'Available but untested', 'Screens or PDFs only', 'No known route'],
          'Copying original files counts as an export.'),
        f('orgPortable', 'What stays connected after export?',
          ['Links and attachments', 'Links only', 'Attachments only', 'Neither', 'Not tested'],
          'Links are IDs or references that join related records.'),
        codeChoice('orgCodeRights','Which code has been cleared for reuse?',['First-party work only','Third-party terms reviewed','Mixed or unresolved','External contributions excluded','No clearance'],'Review client work, contractors, third-party code and contributor permissions separately.'),
        codeChoice('orgSecrets','Have secrets and personal details been screened?',['History and snapshot reviewed','Snapshot only','Review pending','Findings still open'],'Exclude private keys, credentials, personal details and confidential issue text before scanning.')
      ]
    }
  ],
  units: ['Customer cases', 'Support tickets', 'Deals or opportunities', 'Projects', 'Quotes or proposals', 'Orders', 'Invoices', 'Contracts', 'Shipments', 'Stock movements', 'Service jobs', 'Email threads', 'Chat conversations', 'Recorded calls', 'Product records', 'Reports or procedures', 'Table rows', 'Repositories','Commits','Issues','Pull or merge requests','Reviews','CI runs','Releases','Other business records'],
  formats: {
    ...extendedFormats,
    'Office documents': ['doc', 'docx', 'docm', 'odt', 'rtf', 'txt', 'md', 'pdf', 'ppt', 'pptx', 'pptm', 'odp'],
    'Spreadsheets and tables': ['xls', 'xlsx', 'xlsm', 'ods', 'csv', 'tsv'],
    'Email and calendar': ['eml', 'msg', 'pst', 'ost', 'mbox', 'ics', 'vcf'],
    'CRM, ERP and accounting': ['qbo', 'qbw', 'qif', 'ofx', 'iif', 'xbrl', 'edi'],
    'Database and structured exports': ['json', 'jsonl', 'ndjson', 'xml', 'db', 'sqlite', 'mdb', 'accdb', 'parquet', 'bak'],
    'Source and notebooks':sourceFormats,
    'Build and configuration':['yaml','yml','toml','lock','ini','gradle','dockerfile'],
    'Web and helpdesk': ['html', 'htm', 'mhtml', 'warc', 'har', 'log'],
    'Audio': ['mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac'],
    'Images and scans': ['jpg', 'jpeg', 'png', 'tif', 'tiff', 'heic', 'webp', 'gif', 'bmp'],
    'Video': ['mp4', 'mov', 'avi', 'mkv', 'webm', 'm4v']
  }
};

const GAPS = {
  orgRecordMix: 'Identify whether the work sits in files, systems, messages or a mix.',
  orgUnit: 'Choose one useful item so volumes can be counted the same way each time.',
  orgLinking: 'Find out how related records are joined.',
  orgWorkflow: 'Check how many steps of the workflow can be followed.',
  orgOutcome: 'Check whether final results are recorded.',
  orgHistory: 'Check whether earlier activity is kept or overwritten.',
  orgContext: 'Check whether reasons for decisions are written down.',
  orgSource: 'Identify which version staff treat as the source of truth.',
  orgDuplicates: 'Find out whether duplicate copies have been checked.',
  orgExport: 'Ask the system owner or supplier what can be extracted.',
  orgPortable: 'Check whether links and attachments survive an export.'
};

export function generalReview(a,volumes=[],inventory) {
  const v = a || {};
  const out = [];
  const is = (key, ...values) => values.includes(v[key]);
  const add = (test, text) => { if (test) out.push(text); };
  if(hasCode(v)){
    const scan=inventory?.inspection, m=scan?.metrics||{};
    if(scan?.mode==='full'){
      add(!m.commits&&!m.pullRequests&&!m.issues&&!m.reviews&&!m.runs&&!m.checks,'No recognisable change history was found in the inspected records. Check for separate issue, commit, review and CI exports.');
      add(m.linkedRequests&&!m.matchedIssues,'Issue references were found. Include the corresponding issues and repository identifiers to check the links.');
      add(m.pullRequests&&!m.matchedReviews,'No reviewed pull request could be matched in this selection. Check the review export and repository references.');
      add(m.pullRequests&&!m.matchedCI,'No pull request could be matched to a CI outcome. Check for run results with the same head commit.');
      add(m.testFiles&&!m.passedRuns&&!m.failedRuns,'Test files alone cannot establish whether the tests ran or passed.');
    }
    add(is('orgTrace','Commits only','No stable links'),'Check which issues, reviews and test results can be joined to each change.');
    add(is('orgBusinessLink','Manual matching','No link','Case to issue only'),'Keep customer outcomes separate until each case can be traced to a shipped change.');
    add(is('orgTesting','Successful runs only'),'The available test history omits failures. Keep this bias visible when selecting examples.');
    add(v.orgRepo==='Source snapshot','A code snapshot cannot establish commit history, review coverage or test outcomes.');
    add(v.orgSecrets!=='History and snapshot reviewed','Check credentials and contributor details in both current files and history.');
    add(v.orgCodeRights!=='Third-party terms reviewed','Keep unreviewed dependencies, contributions and client-owned code outside the proposed scope.');
    add(v.orgRebuild!=='Verified with pinned dependencies','Reproducibility remains unverified.');
  }

  for (const key of Object.keys(GAPS)) add(!v[key] || v[key] === U, GAPS[key]);

  const observed=inventory?.inspection?.metrics;
  const ev=inventory?.inspection?.evidence,c=ev?.cases;
  add(v.orgUpdates==='Possible but untested'||v.orgUpdates==='Approval required','Confirm the next delivery and check how later exports will avoid duplicate records.');
  add(c?.ambiguous,'Some secondary references connect different case IDs. These cases are excluded from the complete count.');
  add(c?.overflow,'Case matching reached its row limit. Complete and cross-system totals are withheld. Narrow the selection or raise the limit.');
  add(c?.partial&&!c.overflow,'Matching covers only the examined portion. Review unmapped rows, ambiguous fields and scan coverage.');
  add(c&&!c.cases,'No primary case IDs matched. Check the system keywords and key fields before drawing conclusions.');
  add(observed?.partialMail||ev?.mailboxes.some(b=>b.blocked),'Some messages or protected attachments could not be fully examined.');
  add(ev?.extra.orphanVolumes,'Some parts of a split archive were missing. Select the complete set.');
  add(ev?.extra.sampledOut,'Some supported documents were left out by the sampling limit. Their file sizes and hashes are still counted.');
  if(observed?.businessRows&&!observed.traceRows)out.push('No inspected business row had all three fields populated for ID, activity date and result. Check whether a separate export holds the missing fields.');
  if(observed?.joinLimits)out.push('The reference limit was reached. Split large repository exports into smaller collections for more complete matching.');

  // Gaps
  add(is('orgUnit', 'No clear item yet'), 'Agree what counts as one item before relying on volume figures.');
  add(is('orgLinking', 'Names or dates only'), 'Matching by names or dates may join the wrong records.');
  add(is('orgLinking', 'Not linked') && !is('orgUnit', 'Standalone document'), 'Related records are not linked, so each item may lack context.');
  add(is('orgWorkflow', 'One step only', 'Varies by item'), 'State which workflow steps are present and which are missing.');
  add(is('orgOutcome', 'Not recorded'), 'Final results are not recorded, so the records may show activity without its effect.');
  add(is('orgOutcome', 'For some items'), 'Count items with a recorded result separately from those without one.');
  add(is('orgOutcome', 'In a separate source'), 'Confirm that results in the separate source can be matched to each item.');
  add(is('orgHistory', 'Latest state only'), 'Only the latest state is kept, so earlier steps may be lost.');
  add(is('orgContext', 'Rarely'), 'Reasons for decisions are rarely written down, so note this limit.');
  add(is('orgSource', 'Earlier exports only'), 'Earlier exports may be incomplete or out of date compared with the original source.');
  add(is('orgDuplicates', 'Known but still mixed in', 'Not checked'), 'Volume figures may include duplicate copies.');
  add(is('orgExport', 'Partial export tested'), 'List what the partial export leaves out.');
  add(is('orgExport', 'Available but untested'), 'The export route is untested, so treat extraction as unconfirmed.');
  add(is('orgExport', 'Screens or PDFs only'), 'Screens or PDFs may lose fields, links and history.');
  add(is('orgExport', 'No known route'), 'There is no known way to extract the records yet.');
  add(is('orgPortable', 'Links only', 'Neither'), 'Attachments may be missing after export.');
  add(is('orgPortable', 'Attachments only', 'Neither'), 'Exported records may no longer be joined to each other.');
  add(is('orgPortable', 'Not tested'), 'It is not yet known whether links and attachments survive an export.');

  // Inconsistencies
  add(is('orgThreads','Messages or calls in isolation'), 'Separate isolated messages from conversations that include the response.');
  add(is('orgFiles','Loose documents'), 'Check which loose documents still have reliable case references.');
  add(is('orgSystems','Separate exports'), 'Check whether exports overlap before counting them together.');
  add(is('orgRecordMix', 'Office files only') && is('orgSource', 'Original system', 'Original files and systems'), 'The answers say office files only but name a system as a source.');
  add(is('orgRecordMix', 'Business systems only') && is('orgSource', 'Original files', 'Original files and systems'), 'The answers say systems only but name files as a source.');
  add(is('orgRecordMix', 'Business systems only') && is('orgLinking', 'Folders only'), 'The answers say systems only but rely on folders for linking.');
  add(is('orgRecordMix', 'Files and systems') && is('orgLinking', 'Shared ID in one system'), 'The shared ID covers one system, so check how files are matched to it.');
  add(is('orgRecordMix', 'Mostly messages and calls') && is('orgUnit', 'Standalone document'), 'Messages and calls are the main record, so check whether a standalone document is the right item.');
  add(is('orgWorkflow', 'Start to finish') && is('orgLinking', 'Not linked'), 'A start to finish workflow is hard to show when records are not linked.');
  add(is('orgWorkflow', 'Start to finish') && is('orgHistory', 'Latest state only'), 'Check how the full workflow is reconstructed when only the latest state remains.');
  add(is('orgWorkflow', 'Start to finish') && is('orgOutcome', 'Not recorded'), 'The workflow is described as complete but has no recorded result.');
  add(is('orgExport', 'No known route', 'Available but untested') && is('orgPortable', 'Links and attachments', 'Links only', 'Attachments only', 'Neither'), 'The answer about what stays connected needs a tested export to support it.');

  return out; // An empty array only means no points were raised from these answers.
}
