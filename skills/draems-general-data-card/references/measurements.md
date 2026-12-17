# General business measurements

Measure how many rows, documents and messages are available. For a workflow estimate, choose one business process and identify the exports needed to follow an individual case.

Choose Support cases, Orders and fulfilment, Sales opportunities or Custom workflow in Full analysis. Use stable transaction references across exports. Keep ambiguous matches separate. Check for a dated activity, required stages, outcome and sufficient systems before describing a case as complete. A complete case can have a failed outcome. Counts by system pair can overlap.

## Local inventory

Open the offline reader in [assets/index.html](../assets/index.html) to answer questions without providing files. For directory analysis from the command line, run the following from the skill folder with Node.js 24. Dependency installation may need network access. The inventory runs locally.

```sh
npm ci --ignore-scripts
node scripts/inventory.mjs general /path/to/approved-copy /path/to/separate/inventory.json
```

Choose an existing output directory and a new filename. The default counts files and sizes. Add `--hash` to read file bytes for exact duplicate counts or `--full` for supported archive and document analysis. Use either option only when content access is approved.

Open the inventory under **Inspect files** in the offline reader. Check the selection scope, skipped and unreadable files, partial reads, and the difference between archive members and files on disk. A missing measurement stays unknown. Review the card and save `spec.json` separately from the input folder.

## Synthetic test

The synthetic order table has two business rows. A row count alone cannot establish case completion. The [fixture](../assets/examples/files.synthetic.json) maps names to synthetic contents. Byte arrays represent binary markers.

## Large business exports

Run the following command from the skill folder with Node.js 24 and the locked dependencies installed. This option reads file contents. Use a new report directory outside the source.

```sh
node scripts/general.mjs --source /path/to/approved-export --output /path/to/report --rules /path/to/rules.json --workers 2
```

[Support rules](../assets/examples/Support%20rules.json) and the [synthetic example](../assets/examples/Example.zip) show the expected inputs. Check that the selected rules match the export. The same report directory can resume processing. Keep the private cache and rule mappings local. Review the resulting PDF, profile and specification before sharing.
