# Languages design

**Goal:** the app speaks English, Brazilian Portuguese and Spanish, so players can use it in their own language.

**Behaviour**
- First start follows the Windows language, otherwise English. A choice in Settings → Language is remembered.
- Changing the language reloads the window.
- Translated: all app text, drum names and common errors. Not translated: names the user typed, device names, kit names and credits, technical details from the audio engine, messages from Chromium.

**Approaches considered**
- Small built-in translator, one file per language (picked): typed, no dependency, fits about 250 short texts.
- i18next or similar: plural rules and translation tooling the app does not need.
- Live switching without a reload: every screen would need to redraw its text, for something people do once.

**Design**
- `src/shared/language.ts` lists the languages and picks one. The main process answers the preload synchronously, so the language is known before the page builds any text.
- `src/renderer/i18n/` holds the catalogs. The English text is the key; `t()` only accepts known texts, so a missing translation fails the type check.
- Static page text is marked with `data-i18n`.
