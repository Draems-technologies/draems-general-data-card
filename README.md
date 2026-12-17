# Draems General Business Data Card

Measure how many rows, documents and messages are available. For a workflow estimate, choose one business process and identify the exports needed to follow an individual case.

[Download the offline edition](https://github.com/Draems-technologies/draems-general-data-card/releases/latest/download/draems-general.zip) · [Partner guide](docs/draems-general-data-card-for-data-partners.md) · [Releases and checksums](https://github.com/Draems-technologies/draems-general-data-card/releases)

## Run the scanner

Use the [local scanner guide](skills/draems-general-data-card/references/measurements.md) for an approved folder. The scanner produces a PDF, `profile.json` and `spec.json`. Review the coverage and open the specification in the matching reader. The industry tools can also examine the original selection separately.

## Use the offline reader

Extract the ZIP and open **index.html**. Once you open the page, the reader works offline. You can answer the questions directly or select an approved copy of a folder. Review the scope and measurements before exporting a card.

## Install the skill

Download the versioned `.tar.gz` and `SHA256SUMS` from the same release. Verify the archive and extract it under your agent’s skills directory. From a checkout, the complete installable folder is [skills/draems-general-data-card](skills/draems-general-data-card). See [SKILL.md](skills/draems-general-data-card/SKILL.md) and the [measurement guide](skills/draems-general-data-card/references/measurements.md).

## Build and test

Use Node.js 24, Python 3.12 and Git 2.40 or later. A local 7-Zip installation enables additional archive formats. From the repository root run the following.

```sh
./scripts/check.sh
./scripts/build_release.sh
```

The check installs pinned dependencies in a local environment, rebuilds the reader, runs the scanner suite and opens a synthetic report in the industry reader. Set `DRAEMS_PYTHON` to an absolute interpreter path to reuse an environment with these requirements. The release script packages the committed skill, offline ZIP and `SHA256SUMS` under `dist/`. Both packages contain the same scanner and test suite.

## Security

[Security and privacy](SECURITY.md) · [Component terms](LICENSE) · [Provenance and changes](skills/draems-general-data-card/NOTICE.txt)
