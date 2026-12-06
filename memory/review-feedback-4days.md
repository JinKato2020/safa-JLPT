# Review and feedback cycle — 2026-11-01

## Latest correction: after learning only

User changed the trigger after build 3041 was dispatched: keep the four-day interval, but only offer rating and email feedback after completing content. ReviewFeedbackCard is now mounted in shared AfterStudyReward (nonempty completed session) and MockScreen's result branch (non-preview, answered session). It has no Home or AppState activation listener; each result instance checks once after 700ms. Home no longer mounts the card. Core eligibility requires studyCompleted=true. Feedback appears in the lesson results (inline for common sessions, overlay for mock results). Tests 4/4 and final TypeScript check passed. User requested immediate rebuild: timing correction committed/pushed as f5adfd2, v1.2.4 (3042). Both iOS/Android dispatched via standard build script; tests 78 total, 73 passed, 5 skipped, 0 failed; tsc clean. Run https://github.com/JinKato2020/safa-JLPT/actions/runs/41267626178 . NoWatch; build completion not claimed. iOS workflow submits to TestFlight.

The following describes the preceding implementation/build history:


- Latest user request: ask for an app rating about once every four days, and offer an email request entry at the same opportunity. Mail recipient confirmed by user: contact@safa-lang.com. Earlier interrupted free-Pro proposal is outside this change.
- Implemented: native StoreReview API attempt at first eligible home visit/foreground return after install+96h; subsequent attempts at least 96h apart using the existing AsyncStorage review_ask_last_v1. Removed app-side lifetime-three-request cap. OS retains its own display quota, so actual native dialogs cannot be guaranteed every four days.
- Same cycle exposes a dismissible feedback card on Home, opening a mailto draft with localized subject. No automatic email sending, satisfaction screening, star-count requirement or incentive. Mail launch failure shows the recipient address.
- Automatic result-screen requests removed to avoid duplicate triggers. WeeklyLetter retains growth/referral messages, no automatic rating service; waits while new cycle/card is active. Developer rating preview retained.
- All 12 current locales translated (including hi). Core interval/encoding + i18n tests 25/25 passed. TypeScript final check also passed.
- Files: src/pro/reviewPrompt{,Core,Core.test}.ts; src/home/ReviewFeedbackCard.tsx; HomeScreen, WeeklyLetter, AfterStudyReward, MockScreen, src/i18n/*.json, package.json.
- User subsequently requested build: committed/pushed adbb57a, v1.2.3 (3041), both platforms, immersive. Standard preflight: 78 tests / 73 pass / 5 skipped / 0 fail; tsc clean. Dispatched https://github.com/JinKato2020/safa-JLPT/actions/runs/41258984061 with -NoWatch -Approved. iOS workflow includes TestFlight submission. Completion not monitored or claimed.
