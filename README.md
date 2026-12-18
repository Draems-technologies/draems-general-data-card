# Draems General Business Data Card

Measure how many rows, documents and messages are available. For a workflow estimate, choose one business process and identify the exports needed to follow an individual case.

## Start the assessment

**[Download the Draems questionnaire 3.0.0](https://github.com/Draems-technologies/draems-general-data-card/releases/download/draems-general-data-card-v3.0.0/Draems-assessment-3.0.0.html)**

Open the saved HTML in a current desktop version of Safari, Firefox, Chrome or Edge and choose **General**. No GitHub account is needed. The questionnaire works offline. Scanner setup needs Python 3.12 and internet access.

1. Complete every section, including email, old systems, backups and any holdings outside the selection. Save a private draft if you will close the tab.
2. Select **Copy scan prompt** for a coding assistant that can run local commands, or **Save Python starter**. Both use the matching release and verify its checksum.
3. In the [local scanner](inventory/README.md), confirm permission, exclusions and mailbox roles. Match the source codes to approved folders. Check the totals and save one return ZIP containing JSON and JSON Lines records.
4. In step 3 of the same questionnaire, select **Choose return ZIP** and pick the original ZIP saved by the scanner. Do not unzip or re-compress it. Browse the inventory locally and follow the links to correct differences. Only share a review preview with an approved model. Confirm the result. The questionnaire builds your Excel inventory and PDF locally and includes the original scan records in the final ZIP.

Keep answers and reports private. The provider runs the scan. Measurements are not authenticated. Check volumes against the delivery before relying on them. The return ZIP contains measurements and declarations. The source files stay on your computer. Check the questionnaire digest in the [release notes](https://github.com/Draems-technologies/draems-general-data-card/releases/tag/draems-general-data-card-v3.0.0).

## Scanner files

[Download the full scanner repository](https://github.com/Draems-technologies/draems-general-data-card/releases/latest/download/draems-general-inventory.zip) · [Verify the release](https://github.com/Draems-technologies/draems-general-data-card/releases/latest/download/SHA256SUMS)

## Standalone tools

[Download the offline edition](https://github.com/Draems-technologies/draems-general-data-card/releases/latest/download/draems-general.zip) · [Partner guide](docs/draems-general-data-card-for-data-partners.md) · [Releases and checksums](https://github.com/Draems-technologies/draems-general-data-card/releases)

### Run the standalone scanner

Use the [local scanner guide](skills/draems-general-data-card/references/measurements.md) for an approved folder. The scanner produces a PDF, `profile.json` and `spec.json`. Review the coverage and open the specification in the matching reader. The industry tools can also examine the original selection separately.

### Use the offline reader

Extract the ZIP and open **index.html**. Once you open the page, the reader works offline. You can answer the questions directly or select an approved copy of a folder. Review the scope and measurements before exporting a card.

### Install the skill

Download the versioned `.tar.gz` and `SHA256SUMS` from the same release. Verify the archive and extract it under your agent’s skills directory. From a checkout, the complete installable folder is [skills/draems-general-data-card](skills/draems-general-data-card). See [SKILL.md](skills/draems-general-data-card/SKILL.md) and the [measurement guide](skills/draems-general-data-card/references/measurements.md).

## Build and test

Use Node.js 24, Python 3.12 and Git 2.40 or later. A local 7-Zip installation enables additional archive formats. From the repository root run the following.

```sh
./scripts/check.sh
./scripts/build_release.sh
```

The check installs pinned dependencies in a local environment, rebuilds the reader, runs the scanner suite and opens a synthetic report in the industry reader. Set `DRAEMS_PYTHON` to an absolute interpreter path to reuse an environment with these requirements. The release script packages the committed skill, offline ZIP and `SHA256SUMS` under `dist/`. The full repository archive also includes the guided scanner and its tests.

## Security

[Security and privacy](SECURITY.md) · [Component terms](LICENSE) · [Provenance and changes](skills/draems-general-data-card/NOTICE.txt)
