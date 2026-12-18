# Draems Inventory for Windows

The Windows checks use the four public 2.2.2 scanner releases. All records, mailbox messages and permission responses in these checks are fictional. Use a clean checkout and a new test directory.

## Complete assessment in Edge

[Windows assessment in Edge](../.github/workflows/windows-journey.yml) runs after changes to the portable package and can also be started in Actions. It uses Python 3.12, Node 24, Microsoft Edge and the locked browser driver.

1. Reconstruct the desktop edition using the [pinned releases](releases.json), [runtime](runtime.json), public questionnaire and [desktop build recipe](edge/desktop.json). Verify the desktop HTML, engine, file manifest and entire Windows ZIP against the release build before launching anything.
2. Extract **Draems Assessment for Windows.zip** to a new path containing spaces and an accented character. Run **Start Draems.cmd** with `--no-open` so headless Edge receives the private link instead of the default browser. The service and scanner are unchanged. The link stays in memory.
3. Restore a generated General draft. In the native setup window, confirm the test permissions, enter two generated folder paths and answer the mailbox question. Review the measurements and save one scanner ZIP. This tests the form's paste option for paths. It leaves the Windows folder picker untested.
4. Import that ZIP through the questionnaire, correct two intentional differences and finish with local checks. The eight files total 421 bytes. One file duplicates another source and one ZIP contains a member.
5. The seven-day artifact contains only **report.zip** and **journey.json**. Staff can open the report on another system and verify the corrections, matching measurements and regenerated documents. A successful upload alone does not establish staff acceptance.

To repeat locally in PowerShell from the repository root, set `DRAEMS_EDGE` to the full path of the installed `msedge.exe`.

```powershell
$work = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
npm ci --prefix portable/edge --ignore-scripts --no-audit --no-fund
python -I -B portable/edge/package.py --build "$work" "$env:TEMP/draems-inputs"
python -I -B portable/edge/run.py "$work"
.\portable\sign-windows.ps1 -Kit "$work" -Rehearse
```

The signing rehearsal checks an unsigned temporary file catalog against both the exact ZIP and a deliberately changed copy. It requires no certificate and does not sign or publish a file.

## Maintaining the build

The desktop and offline pages share most of their bytes. The build recipe contains literal UTF-8 fragments and byte ranges of the versioned public questionnaire. Reconstruction uses verified bytes and checks the final page against the recorded digest. To update the recipe, first update the release pins and build the desktop bundle from the same commit, then run the following with the three reviewed inputs.

```powershell
python -I -B portable/edge/package.py --record "Draems-assessment-2.2.2.html" "assessment.html" "Build.json"
```

The separate command `python -I -B portable/verify.py` tests all four scanners and the Windows service with a small substitute page and no browser. It exercises permissions, cancellation, cross-folder copies, local lookup and totals. The full Edge journey uses the actual packaged page.
