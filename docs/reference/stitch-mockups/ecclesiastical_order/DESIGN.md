---
name: Ecclesiastical Order
colors:
  surface: '#f9f9f9'
  surface-dim: '#dadada'
  surface-bright: '#f9f9f9'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f4f3f3'
  surface-container: '#eeeeee'
  surface-container-high: '#e8e8e8'
  surface-container-highest: '#e2e2e2'
  on-surface: '#1a1c1c'
  on-surface-variant: '#43474a'
  inverse-surface: '#2f3131'
  inverse-on-surface: '#f1f1f1'
  outline: '#73787b'
  outline-variant: '#c3c7ca'
  surface-tint: '#516169'
  primary: '#1f2e35'
  on-primary: '#ffffff'
  primary-container: '#35444c'
  on-primary-container: '#a1b1ba'
  inverse-primary: '#b9c9d3'
  secondary: '#61603a'
  on-secondary: '#ffffff'
  secondary-container: '#e4e2b2'
  on-secondary-container: '#65653e'
  tertiary: '#3a281a'
  on-tertiary: '#ffffff'
  tertiary-container: '#523e2e'
  on-tertiary-container: '#c5a995'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#d5e5ef'
  primary-fixed-dim: '#b9c9d3'
  on-primary-fixed: '#0e1d25'
  on-primary-fixed-variant: '#3a4951'
  secondary-fixed: '#e7e5b5'
  secondary-fixed-dim: '#cac99a'
  on-secondary-fixed: '#1d1d01'
  on-secondary-fixed-variant: '#494825'
  tertiary-fixed: '#fcddc6'
  tertiary-fixed-dim: '#dec1ac'
  on-tertiary-fixed: '#28180b'
  on-tertiary-fixed-variant: '#574332'
  background: '#f9f9f9'
  on-background: '#1a1c1c'
  surface-variant: '#e2e2e2'
  text-primary: '#000000'
  surface-dark: '#2A363D'
  liturgical-olive: '#1A1A00'
typography:
  headline-lg:
    fontFamily: Poppins
    fontSize: 32px
    fontWeight: '700'
    lineHeight: 40px
    letterSpacing: -0.02em
  headline-md:
    fontFamily: Poppins
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
  headline-sm:
    fontFamily: Poppins
    fontSize: 20px
    fontWeight: '600'
    lineHeight: 28px
  body-lg:
    fontFamily: Poppins
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
  body-md:
    fontFamily: Poppins
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  label-lg:
    fontFamily: Poppins
    fontSize: 14px
    fontWeight: '600'
    lineHeight: 20px
  label-sm:
    fontFamily: Poppins
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
spacing:
  unit: 4px
  gutter: 16px
  margin: 16px
  stack-sm: 8px
  stack-md: 16px
  stack-lg: 24px
---

## Brand & Style

The design system is rooted in an **Institutional / Modern** aesthetic, designed for a pilgrim application that balances liturgical tradition with modern utility. The personality is austere, disciplined, and reverent, utilizing a "Brutalist-Light" approach where sharp edges and high-density information reflect the structure of a religious order.

The visual narrative rejects soft, organic trends in favor of architectural rigidity. It evokes a sense of permanence and solemnity, suitable for an institutional portal. The UI is characterized by:
- **Sharp Geometry:** No rounded corners; every element is a precise rectangle.
- **High-Density Information:** Prioritizing utility and pastoral resource navigation over decorative whitespace.
- **Low-Contrast Palette:** A muted, dark-mode-first approach that reduces eye strain during evening prayers or study.

## Colors

The palette is strictly professional and low-contrast, drawing inspiration from institutional military and ecclesiastical uniforms. 

- **Primary (#35444C):** A desaturated slate blue used for branding, primary action buttons, and top-level navigation headers.
- **Secondary (#1A1A00):** A deep, near-black olive used for secondary grouping and subtle pastoral accents.
- **Background (#E6E6E6):** A cold, neutral light gray that provides a clean, paper-like canvas for readability.
- **Text Primary (#000000):** Absolute black for body copy to ensure maximum legibility for religious texts and news feeds.

## Typography

This design system uses **Poppins** exclusively to maintain a clean, sans-serif clarity across all institutional content. The typeface is used with varied weights to create a clear hierarchy without needing multiple font families.

- **Headlines:** Use Bold and Semi-Bold weights to anchor news sections and pastoral titles.
- **Body Text:** Standard 400 weight with generous line height (1.5x) for comfortable reading of liturgical materials.
- **Labels:** Uppercase styling for section headers and categories to reinforce the institutional, block-based structure.

## Layout & Spacing

The layout follows a **fixed grid model** for mobile, emphasizing verticality and block-based content delivery. 

- **Grid Model:** A simple single-column stack for mobile content, expanding to a 12-column grid for tablet/desktop views.
- **Density:** High. Margins are kept tight (16px) to maximize the screen area for text.
- **Rhythm:** An 8px base unit drives all spacing. Elements are grouped into rectangular containers that occupy the full width of the grid, separated by subtle 1px dividers or strict vertical stacking.
- **Reflow:** On wider screens, content blocks (News, Pastoral Resources) should form side-by-side tiles rather than stretching full-width.

## Elevation & Depth

The design system utilizes **Bold Borders and Flat Layers** instead of shadows. Depth is achieved through color-blocking and strict structural alignment.

- **Tonal Layering:** Interactive elements like cards or news items use a slightly different background tone (or a 1px solid border in `#35444C`) to differentiate from the global background.
- **No Shadows:** Shadows are strictly prohibited. The "Ecclesiastical" look is maintained by flat, heavy surfaces that appear "set" into the interface.
- **Dividers:** Horizontal and vertical 1px lines in the primary color serve as the primary method of separation between distinct content areas.

## Shapes

The shape language is defined by absolute **Zero Roundedness (0px)**. 

Every UI element—buttons, input fields, images, and card containers—must have sharp, right-angled corners. This choice reflects the austere and institutional nature of the Military Ordinariate, suggesting discipline, tradition, and clarity.

## Components

### Buttons
- **Primary:** Full-width rectangles with `#35444C` background, white text, and 0px border radius.
- **Secondary:** Transparent background with a 2px solid `#35444C` border.

### Cards
- **News/Pastoral Cards:** Flat containers with 1px border or a slight tonal shift. Images within cards must be cropped to 0px radius.
- **Content:** Title (Headline-sm) followed by a short excerpt (Body-md) and a date/category label.

### Input Fields
- Underlined or fully boxed with a 1px border. Backgrounds should be white or a light gray (`#F5F5F5`) to contrast against the neutral page background.

### Navigation
- **Bottom Bar (Mobile):** Simple icons with labels using `label-sm`. The active state is indicated by a top-bar indicator in `#35444C` or a change in icon fill.
- **Top Bar:** Large centered title with an institutional logo or a "hamburger" menu for administrative links.

### Lists & Dividers
- Content-heavy lists use 1px solid dividers. Avoid "ghost" spacing; every section transition should be marked by a clear horizontal line or a header block.