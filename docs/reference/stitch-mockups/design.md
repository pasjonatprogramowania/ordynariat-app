# DESIGN.md
## Overview
The website for the Ordynariat Polowy (Military Ordinariate) serves as an official information portal. The design is professional, austere, and functional, reflecting its institutional nature. The visual language is characterized by a dark, muted color palette and a rigid, grid-based layout [detected].
## Source Structure
The site is organized around institutional news, pastoral materials, and administrative links.
- **Key Sections:** Aktualności (News), Video, Benemerenti awards, and Duszpasterstwo (Pastoral care) [detected].
- **Navigation:** Includes links to social media (YouTube, Facebook, Twitter), site map, and language versions (EN) [detected].
- **Content Hierarchy:** Primarily driven by news feeds and categorized pastoral resources [inferred].
## Colors
The color palette is strictly professional and low-contrast, focusing on dark tones and neutral backgrounds.
- **Primary:** `#35444C` (Main branding and action elements) [detected]
- **Secondary:** `#1A1A00` (Secondary elements) [detected]
- **Background:** `#E6E6E6` (Page background) [detected]
- **Text Primary:** `#000000` (Body text) [detected]
## Typography
The site utilizes a clean, sans-serif typeface for all text elements to ensure readability across institutional content.
- **Font Family:** Poppins, sans-serif [detected]
- **Usage:** Applied consistently to both headings and body text [detected].
## Layout
- **Grid:** The layout follows a structured, block-based approach typical of institutional CMS portals [inferred].
- **Density:** Content is presented in a dense, information-heavy format [inferred].
- **Color Scheme:** Light mode is the default and primary interface [detected].
## Spacing/Shape/Depth
- **Border Radius:** `0px` (Sharp, rectangular edges are used throughout the UI, reinforcing an institutional aesthetic) [detected].
- **Depth:** Minimal use of shadows or depth; the design relies on flat blocks and clear section separators [inferred].
## Components
- **Buttons:** Primary buttons use a `#35444C` background with white text and a `0px` border radius [detected].
## Evidence Review
- **Color/Typography:** Branding tokens were successfully extracted and normalized [detected].
- **CTA Hierarchy:** No specific CTA labels were identified; navigation is primarily informational [needs review].
- **Component Patterns:** Basic button styles were identified [detected].
- **Screenshot:** Visual evidence confirms the layout and color usage [detected].
## Do's And Don'ts
- **Do:** Use the `0px` border radius to maintain the institutional look.
- **Do:** Prioritize the primary color `#35444C` for branding and interactive elements.
- **Don't:** Use rounded corners or soft, organic shapes.
- **Don't:** Copy protected logos, images, or proprietary assets from the original site.
## Limitations
- The design is based on an institutional portal; avoid wholesale cloning of proprietary content or specific CMS-generated layouts.
- Some metadata (e.g., `msapplication-config`) was discarded as noise during semantic cleanup [detected].
## Agent Usage Notes
- When implementing, use the provided CSS variables for consistency:
  - `--utd-color-primary: #35444C;`
  - `--utd-color-secondary: #1A1A00;`
  - `--utd-color-background: #E6E6E6;`
  - `--utd-color-textprimary: #000000;`
- Focus on a clean, grid-based layout that prioritizes text readability and clear section headers [inferred].