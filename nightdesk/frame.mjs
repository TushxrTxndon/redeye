import { html } from './text.mjs';

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; media-src 'self'; base-uri 'none'; form-action 'none'";

// Whoever shows a link to the page asks for its picture from outside, so that needs the full address.
const SITE = 'https://tushxrtxndon.github.io/redeye/';
export const SHARE = 'share.png';
const SHARE_TAGS = html`<meta property="og:image" content="${SITE}${SHARE}">
<meta name="twitter:card" content="summary_large_image">
`;

/** A page around `body`. `root` is the way from the page to the top of the site. */
export function frame({ title, headline, about, root, sample, scripts = [], isShared = false, skip = false, body }) {
  const banner = html`<p class="sample"><strong>Sample.</strong> These flights are invented. No real pull request was repaired.</p>`;
  const mark = sample && html`Sample: `;
  return `${html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="referrer" content="no-referrer">
<title>${mark}${title}</title>
<meta name="description" content="${mark}${about}">
<meta property="og:type" content="article">
<meta property="og:title" content="${mark}${headline}">
<meta property="og:description" content="${mark}${about}">
${isShared && SHARE_TAGS}<link rel="icon" type="image/svg+xml" href="${root}favicon.svg">
<link rel="stylesheet" href="${root}style.css">
${scripts.map((name) => html`<script type="module" src="${root}${name}"></script>\n`)}</head>
<body>
${skip}${sample && banner}
${body}
</body>
</html>
`}`;
}
