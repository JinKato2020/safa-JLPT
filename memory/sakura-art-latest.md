# Sakura artwork status — 2026-10-30

- Girl Sakura: ten 302×500 transparent hair PNGs in 画像/キャラクター/アバター/桜/*_少女版.png; installed in assets/home/hair. Reference is 01桜_正面_L_少女版.png. Contact sheet 桜_少女版_髪型一覧.png.
- Eight long-haired girl costumes: 画像/キャラクター/民族衣装/*_少女版.png; installed in assets/shop/costume. Contact sheet 少女桜_民族衣装一覧.png. Myanmar revised to photo's burgundy blouse and patterned longyi; Korea revised to ivory/lavender hanbok with floral hem. Both preserve cheerful smile and transparent background.
- All costume and hair images use visible-height normalization in src/home/charNorm.ts and HomeCoach.tsx. Korea hfrac=0.9360; Myanmar=0.9600. Philippines=0.9600 (size corrected: visible character height 395px → 480px, larger head proportion matching standard Sakura). TypeScript check passes.
- Walking sheets: 桜_少女版_8方向_立ち.png, 桜_少女版_8方向_右足前.png, 桜_少女版_8方向_左足前.png in avatar folder; 1448×1086, green opaque background intentionally retained for later transparency. Not cut into sprites or installed in town yet. Existing town assets retained.
- User authorized old images and original copies to be deleted. 58 old project files removed (~93MiB), plus temporary copies from final two costume refinements. Generated masters remain at default .codex/generated_images paths; generation prompts/manifests in _audit_work and artwork folders.
- No build, commit, or push requested/performed for this girl-art task. Opening adult Sakura artwork is separate; do not replace it with girl artwork.
