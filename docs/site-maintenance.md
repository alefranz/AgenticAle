# Documentation site maintenance

The public site is built from the authored Markdown under `docs/` with
VitePress, plus the two static presentation pages described below.
`docs/.vitepress/published-pages.mjs` is the explicit page allowlist;
navigation and sidebar groups live in `docs/.vitepress/config.mts`. Other
Markdown, including plans, reviews, handoffs, routing fixtures, and smoke-test
records, stays repository-only. Do not add a page without assigning its owner
and navigation location.

## Content ownership

| Page | Canonical content |
| --- | --- |
| `index.md`, `getting-started.md` | Site discovery and first steps |
| `setup.md` | Canonical installation by client |
| `guides/model-routing.md`, `guides/troubleshooting.md` | Focused help; legacy setup anchors link here |
| `skills/work/index.md`, `skills/review/index.md` | User-facing workflow explanations |
| `skills/autonomous/index.md` | OpenCode Autonomous agent guide under Guides, owned by `adapters/opencode/autonomous.md` contributors |
| `skills/source-code-lookup/index.md`, `skills/pull-request-description/index.md`, `skills/configure/index.md` | Supporting skill explanations |
| `architecture.md`, `runtime-compatibility.md` | Canonical architecture and runtime status |
| `site-maintenance.md` | This repository-only maintenance note; no longer published on the site |

Skill pages explain what users can expect; behavior remains authoritative in
the linked skill sources. Read those sources before changing explanations. If
workflow behavior changes, update the relevant skill page and links in this
ownership map as part of the same documentation change.

Prefer relative `.md` links between published docs pages so both the source
tree and VitePress resolve them. For a repository-only source, link to its
canonical GitHub URL. Keep a direct published page path working; the build
check validates output pages, internal links, fragments, assets, and the
`/AgenticAle/` base.

## Homepage artwork

The README and `docs/index.md` leads use the same compact Mermaid flow
(coordinator → fresh-context implementation → independent review →
targeted fix or evidence report), with equivalent prose beside it, so the
flow reads without an image. This is a fallback, not a placeholder: there is
no public image reference until a real asset exists.

Artwork provenance: on 27 December 2026 an image was requested with the
exact prompt below (16:9, temporary output). The generation tool returned
`Invalid credential` and produced no file, so no `docs/assets/reviewed-work.webp`
was committed. If the coordinator regenerates it, save the result as
`docs/assets/reviewed-work.webp`, inspect readability and directional flow
at GitHub README width, and optimize to WebP, preferably under 300 KB. Then
reference it with a relative Markdown path from each surface — `docs/assets/reviewed-work.webp`
from `README.md`, `./assets/reviewed-work.webp` from `docs/index.md` — with
meaningful alt text and nearby prose conveying the same flow. Intended
licensing: original generated artwork for this repository, released under
the repository's MIT License (`LICENSE`); record the generating tool and
date alongside the asset when it lands.

Ready-to-paste generation prompt:

```text
Create an original, clean 16:9 editorial vector-style infographic for an open-source developer tool. On the left one task card enters a coordinator hub; in the middle distinct implementation and independent inspection stations exchange a focused correction; on the right a finished change and evidence checklist emerge. Clear directional flow, restrained teal and amber accents, generous whitespace, light neutral background, crisp geometric forms. No text, logos, brand characters, or tiny details. Readable at GitHub README width.
```

## Static presentation pages

The repository-root `presentation/` directory is the canonical source for the
interactive presentation. `docs:build` runs a post-build step
(`scripts/copy-presentation.mjs`) that copies exactly
`presentation/index.html` and `presentation/speaker.html` into
`docs/.vitepress/dist/presentation/`, so the built dist — and therefore what
GitHub Pages deploys — contains those static HTML files alongside the
VitePress pages. A `Presentation` navigation entry links to
`/AgenticAle/presentation/` with `target: '_self'` so the click performs a
full-page navigation that is not intercepted by the VitePress SPA router (which
would otherwise render its not-found page for the static presentation); there
is no Markdown source and no sidebar item for it. The presentation README documents local (non-built) use, and its
source of truth stays the `presentation/` directory, not dist.

`docs:check` (via `scripts/check-docs.mjs`) requires both presentation files
in dist, rejects any other unexpected HTML file, and scans them like every
other dist HTML file for link, fragment, asset, and base correctness (their
Reveal.js references are CDN absolute URLs and are skipped).

## Local build and preview

Use Node.js 24 or later from a checkout:

```sh
npm ci
npm run docs:dev
npm run docs:check
npm run docs:preview
```

The development server serves source changes directly. `docs:check` builds the
site and checks the generated HTML. After changing source and running a new
build, restart an existing preview process so it reads the rebuilt output.
Build output remains under `docs/.vitepress/dist/` and is intentionally kept
available for local preview.

## GitHub Pages

The repository workflow builds and checks the site on pull requests and merge
groups. A successful push to `main` deploys the same built artifact. A manual
run can deploy only when started from `main`; pull request runs never publish.
The workflow uses the `github-pages` environment and grants deployment
permissions only to its deploy job.

One-time repository setup: open **Settings → Pages**, set **Build and
deployment → Source** to **GitHub Actions**, and save. A public update appears
only after its change is merged to `main` and the deployment workflow succeeds.
This repository change configures the workflow; it does not itself publish a
live site.
