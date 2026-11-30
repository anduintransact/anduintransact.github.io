# New hire onboarding

The page a new hire opens from the link HR sends, before they have a company account:
they confirm the e-mail the link was sent to, fill in the details asked, sign the
documents in DocuSign on the page, sign the declaration of their answers, and submit.

This repository holds the page only — HTML, CSS, one JavaScript module and the signature
fonts. It holds no data and no secret. Everything the page shows comes, after the
e-mail matched, from the onboarding API, and goes back there on submit.

| File | What it is |
|------|------------|
| `index.html` | The page: a content-security policy that allows nothing but this origin, the API and DocuSign's signing view and script, and the mount points the script fills. |
| `app.js` | The gate (with the sign-in page's aurora), the questions, the documents signed in DocuSign's Focused View, the declaration's signature dialog, the submit, the done screen. |
| `style.css` | The design handoff "onboarding portal (2a)": Anduin tokens, top bar with step progress, document canvas and action panel. |
| `assets/anduin-logo.png` | The Anduin logo in the header, a copy of `hivefin-app/public/anduin-padded-logo.png`. |
| `vendor/fonts/` | Qwigley, Kristi, Caveat, Zeyada (SIL Open Font License, `OFL.txt`) and Homemade Apple (Apache 2.0, `LICENSE-HomemadeApple.txt`): the styles offered for a typed signature. |
| `.nojekyll` | Tells GitHub Pages to serve the files as they are. |

The source of truth is `onboarding/site/` in the HiveFin repository; this repository is
published from it with `onboarding/site/publish.sh`, which takes the committed tree at HEAD (never
the working directory). Edit there, not here.
