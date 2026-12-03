# New hire onboarding

The page a new hire opens from the link HR sends, before they have a company account:
the link opens straight onto the form (the token in it is the only key), they fill in the
details asked, sign the documents in DocuSign on the page, review their answers, tick the
confirmation and submit.

This repository holds the page only — HTML, CSS, one JavaScript module and the logo. It
holds no data and no secret. Everything the page shows comes from the onboarding API, and
goes back there on submit.

| File | What it is |
|------|------------|
| `index.html` | The page: a content-security policy that allows nothing but this origin, the API and DocuSign's signing view and script, and the mount points the script fills. |
| `app.js` | The questions, the documents signed in DocuSign's Focused View, the review with its confirmation tick, the submit, the done screen with the signed copies to download. |
| `style.css` | The redesign handoff "Signing screens (Anduin 2026 brand)": a navy rail with the steps and buttons on the left, the step's work on a white stage framed with corner nodes to the right. |
| `assets/anduin-logo-white.png` | The white Anduin logo at the top of the navy rail. |
| `assets/fonts/` | Manrope 400/500/600 and IBM Plex Mono 400/500 (Latin, Latin Extended, Vietnamese), with their licences (OFL). |
| `assets/email/` | The images of the invitation and completed e-mails HiveFin sends; the e-mails load them from here, so they must be published before they go out. |
| `.nojekyll` | Tells GitHub Pages to serve the files as they are. |

The source of truth is `onboarding/site/` in the HiveFin repository; this repository is
published from it with `onboarding/site/publish.sh`, which takes the committed tree at HEAD (never
the working directory). Edit there, not here.
