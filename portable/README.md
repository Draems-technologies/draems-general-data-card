# Draems Inventory for Windows

The Windows checks use the four public 3.0.0 scanner releases. The browser generates a single workbook and PDF from the structured return. All records, mailbox messages and permission responses in these checks are fictional. Use a clean checkout and a new test directory.

## Complete assessment in Edge

[Windows assessment in Edge](../.github/workflows/windows-journey.yml) runs after changes to the portable package and can also be started in Actions. It uses Python 3.12, Node 24, Microsoft Edge and the locked browser driver.

1. Reconstruct the desktop edition using the [pinned releases](releases.json), [runtime](runtime.json), public questionnaire and [desktop build recipe](edge/desktop.json). Verify the desktop HTML, engine, file manifest and entire Windows ZIP against the release build before launching anything.
2. Extract **Draems Assessment for Windows.zip** to a new path containing spaces and an accented character. Run **Start Draems.cmd** with `--no-open` so headless Edge receives the private link instead of the default browser. The service and scanner are unchanged. The link stays in memory.
3. Restore one synthetic draft per edition. Confirm all required permissions including the additional Bio declaration. Answer the mailbox question and enter two local source folders. Use typed paths for the first four runs.
4. Repeat with the native folder picker on a disposable Windows desktop. The driver clicks **Choose** and uses Windows accessibility and tree controls only on the launched scanner’s folder dialog. It selects a unique temporary folder, cancels a second attempt, then confirms the mail and output folders. Both the local response and the rendered field must match. The temporary folders are removed afterwards.
5. Import the original scanner ZIP, correct the two deliberate discrepancies and download the report with local checks. Compare against these fixed totals. Each case has a cross-source copy and one ZIP member.

| Case | Files | Bytes | Distinct contents | Required confirmations |
| --- | ---: | ---: | ---: | ---: |
| General | 8 | 421 | 7 | 3 |
| CAD | 12 | 455 | 11 | 3 |
| Bio | 8 | 441 | 7 | 4 |
| Gaming | 8 | 442 | 7 | 3 |

The seven-day artifact contains one **report.zip** and **journey.json** per completed case. Staff must check the actual reports on a separate system against the measurements, original claims and corrections. Check all eight cases before drawing a conclusion about the four editions and both selection methods.

The picker driver runs only on a disposable GitHub-hosted Windows runner. To repeat the typed-path tests locally in PowerShell from the repository root, set `DRAEMS_EDGE` to the full path of the installed `msedge.exe`.

```powershell
$work = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
npm ci --prefix portable/edge --ignore-scripts --no-audit --no-fund
python -I -B portable/edge/package.py --build "$work" "$env:TEMP/draems-inputs"
python -I -B portable/edge/run.py "$work" --method typed
.\portable\sign-windows.ps1 -Kit "$work" -Rehearse
```

The signing rehearsal checks an unsigned temporary file catalog against both the exact ZIP and a deliberately changed copy. It requires no certificate and does not sign or publish a file.

## Maintaining the build

The desktop and offline pages share most of their bytes. The build recipe contains literal UTF-8 fragments and byte ranges of the versioned public questionnaire. Reconstruction uses verified bytes and checks the final page against the recorded digest. To update the recipe, first update the release pins and build the desktop bundle from the same commit, then run the following with the three reviewed inputs.

```powershell
python -I -B portable/edge/package.py --record "Draems-assessment-3.0.0.html" "assessment.html" "Build.json"
```

The separate command `python -I -B portable/verify.py` tests all four scanners and the Windows service with a small substitute page and no browser. It exercises permissions, cancellation, cross-folder copies, local lookup and totals. The full Edge journey uses the actual packaged page.
