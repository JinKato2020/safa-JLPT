# Terno size correction OTA — 2026-10-30

- User explicitly requested OTA publication of the corrected Philippine terno Sakura.
- Commit pushed: 440a7586528a8d94163e359b6793eb873f65aa8e. Only terno bundled PNG, charNorm entry, OTA manifest and hashed OTA PNG included.
- Expected live key shop/costume/philippines.png; MD5 6a667c783af7dc4bdce9b427d570ef9f, 307664 bytes, 302×500, hfrac=0.96.
- Deployment run: https://github.com/JinKato2020/safa-JLPT/actions/runs/40987030242 (push; no native build dispatched).
- App-art tests: 4/4 pass. Pre-publish live catalog contained zero overrides.
- COMPLETE: production R2 catalog and referenced PNG fetched from https://jlpt.safa-lang.com/app-art/; MD5, 302×500 dimensions and hfrac=0.96 all matched. OTA is live. The workflow was still uploading the separate GitHub Pages mirror at verification time; native builds skipped. Supported app versions synchronize at startup/foreground, with a five-minute throttle.
