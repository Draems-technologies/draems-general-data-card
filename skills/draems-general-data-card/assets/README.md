<!-- Modified by Draems. See NOTICE.txt for origin and licence. -->
# Renderer assets

The Draems vector mark in the PDF follows [halo.svg](brand/halo.svg). The offline reader uses Inter and Newsreader. The bundled typefaces retain their own notices under [brand](brand/).

The unchanged static font files are:

- Outfit Light/Regular/Medium, version 1.100. Copyright 2021 The Outfit Project Authors. Official license: https://github.com/google/fonts/blob/main/ofl/outfit/OFL.txt
- JetBrains Mono Regular, version 2.211. Copyright 2020 The JetBrains Mono Project Authors. Official license: https://github.com/JetBrains/JetBrainsMono/blob/master/OFL.txt

Each font family includes its complete original SIL Open Font License 1.1 in `fonts/Outfit/OFL.txt` or `fonts/JetBrainsMono/OFL.txt`. Both fonts include the tested German and Polish accented characters. Report text outside the font character set is rejected before replacing the output, with a request for an English or Latin-script summary. Scanner language classification is independent of this report-font restriction. Control characters are displayed as explicit Unicode code-point labels instead of being silently lost.
