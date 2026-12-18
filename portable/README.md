# Draems Inventory for Windows

This branch tests the optional Windows x64 package for the four 2.1.0 scanner releases. Run the tests on Windows from a fresh checkout with Python 3.12.

    python -I -B portable/verify.py

The test downloads the four public inventory ZIPs, CPython 3.12.16 and the ten Windows reader packages. Download addresses and required SHA-256 values are in [the release list](releases.json) and [the runtime list](runtime.json). It verifies each input before extraction.

The test builds in a temporary directory, moves the package to a path containing a space and an accented character, starts the bundled command and exercises the local service. It runs each edition on two fictional folders, checks permissions, cancellation, cross-folder copies, local lookup, and manifest totals, then checks the installed files again. The test uses a small substitute for the welcome page. It does not open a browser or use an AI service.

The engine digest covers every installed file except the welcome page, its separate checksum and the manifest itself. The full distribution has its own ZIP and manifest digests. The public questionnaire download is a separate offline edition. A complete desktop build needs the desktop edition of the page.

This branch does not contain customer data or any generated inventories.
