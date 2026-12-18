# Draems Inventory

Use the scan prompt issued by your Draems questionnaire. Choose the same collection in the questionnaire and in the scanner. No GitHub account is required for public downloads.

## On the computer with the files

1. Choose **Start local scanner** when available. Otherwise, let your local assistant download the exact release and compare its SHA-256 with the value in your prompt. Stop on any mismatch.
2. Check that the source codes match your questionnaire. When launched directly, the assessment can pass source names and expected amounts to its paired window on this computer. If needed, use **Show my source names** to open your saved draft there. The draft stays in the browser. Confirm each folder and every permission yourself.
3. Confirm permission. Exclude protected health information and regulated payment card data before scanning. For Bio, use only approved, de-identified material. If a mailbox is missing, update Email in the questionnaire and get a new prompt.
4. Choose one disjoint local directory per listed source. Use additional source rows for separate folders. Map an export already under another folder as included. Explain what you exported, what was left out and which mailbox roles are represented. Choose a separate folder for the result.
5. Check each source against its file count, byte count and dates. Correct a swapped folder before saving. In step 3 of the same questionnaire, choose the original ZIP saved by the scanner. Do not unzip or re-compress it.

If you opened a copy to inspect the files, select the original ZIP from the output folder. The final report ZIP is for handover after review. Keep both files private.

For private spot checks, opt into the temporary file lookup before selecting folders. After scanning, use the source code and file ID in the local window. The relative path is held in memory and omitted from reports. Clear the lookup when finished. It expires after 15 minutes. Protected filenames remain unavailable.

## Manual setup

Use the complete repository ZIP for your edition. Verify its digest before extracting it into a new folder. From that folder, replace REQUEST with the request string in the Draems prompt. Do not copy any paths or answers into a chat.

```sh
python3.12 -I -B inventory/start.py --request REQUEST
```

On Windows use `py -3.12` in place of `python3.12`. Setup uses standard CPython 3.12 with pip and venv, a disposable environment and hash-checked binary wheels from PyPI. It needs network access during setup. The temporary server then listens only on this computer. Your browser may have its own history, extensions or sync policy. Keep the one-time address private. Use `--no-browser` only in a private local terminal. Keep the terminal and local browser window open until the report is saved.

For a managed offline environment, prepare a virtual environment using `inventory/requirements.lock` and approved matching wheels. Use `python -I -B inventory/scanner.py --request REQUEST --start` in that environment. To inspect the technical questions without accessing data, use `--questions` in place of `--start`. For a manually reviewed response file, fill in the declaration format locally. Each confirmation starts false. After approval, pass `--answers FILE --output NEW_ZIP` to the scanner. Use a new absolute output path outside the inputs. Do not store answer files in the scanned directories or in a checkout.

## What the ZIP contains

| Item | Purpose |
| --- | --- |
| `manifest.json` | Request identity, scan time, combined checks and SHA-256 for each part |
| `answers.json` | Technical answers with local selection paths omitted |
| `content.json` | On-disk counts and bytes by source, format and category. Separate first occurrences, copies within a source, matches across sources and unchecked files. |
| `inventory.jsonl` | One row per file with its local ID, folder ID, format, role, bytes, UTC time and check result |
| `folders.jsonl` | Folder hierarchy, listing status, direct counts, recursive counts and design totals |
| `spec.json` | Detailed measurement specification |
| `profile.json` | Sampled extraction profile and context questions |
| `Format overview.json` | Counts by category and format, with access and comparison evidence |

Each source has five data files. The questionnaire reads them locally and generates the consolidated Excel workbook and assessment PDF after review. Keep the original ZIP and matching draft together in private storage. A specification alone contains too little information to rebuild the detailed inventory.

Each JSON Lines file starts with a schema, a reference to the scan, request, collection, source and answer digest, and the column names. Subsequent lines contain arrays in that order. Unavailable folder counts are null. A modification time can be null. Byte counts are integers. The source and file ID together identify a row. The scanner omits the original paths, raw file fingerprints and unregistered extensions.

For each assessment allow up to 512 MiB compressed and 650 MiB expanded, with 384 MiB per row file and 24 MiB per JSON file (1 MiB for the receipt). Large reports also need enough free memory in the browser.

The five source files are grouped by source code. Each code has its own file IDs. Use both columns when matching rows. The receipt detects missing or altered parts. It cannot certify who created a report or who owns the material.

The first checked occurrence in scan order receives credit for each distinct content. A subsequent source can contribute one cross-source match and additional copies within that source. This convention does not identify the original file. File names, raw content hashes and private lookup paths stay off the return package.

## Limits

The provider runs the scan. Measurements are not authenticated. File checksums can reveal mixed or damaged files. Confirm the volumes separately against the delivered data.

Email messages and files have separate counts. Readable EML files and mbox messages count as message occurrences, including repeats. A mailbox without a filename suffix can be recognised by an mbox envelope and a date or message header. Each PST, OST or OLM store counts as one file. Messages inside these stores and inside archives are outside the measured message total. Incomplete readings are marked separately. Compare message totals only for the same export boundary.

The scanner reads file data for checksums and supported measurements. It may temporarily expand archives and use a local temporary database. It excludes links and protected folders, and reports access problems and unchecked files it can observe. Keep temporary storage local and allow sufficient disk space. A system or cloud client may independently hydrate files, sync data or record access. Folder scans cannot count content held only in online applications or accounts you did not export.

The second listing checks for observed changes. Silent omissions remain possible. A missing checksum is never evidence that two files differ. On-disk counts exclude expanded archive members. Distinct content totals exclude unchecked files. Modifications are not business dates. Amounts in the source system may use different units, deduplication, versions or compression.

The reader does not send reports to Draems. The inventory can still reveal sensitive patterns through dates, volume, folder structure or text you entered. Inspect the results and confirm permission before sharing. Leave source material and your local draft outside any public repository.

## Verification

Run `python -I -B inventory/check.py` with the scanner dependencies installed. This test generates its own data and checks unanswered permissions, nested selections, mailbox handling, unknown formats, archive members, repeated content, output integrity and overwrite prevention.
