# Called It! MMA Picks · C!T icon pack

Evergreen scoreboard edition: a rounded-square, double green frame with fine gold rims, a smoked-glass sweep, and three gold timing lights. It keeps the original silver C and T and gold exclamation lettering unchanged. There is no cage, mesh, promotion branding, fighter photography, or personal data. The lettering is outlined and the SVG has no external fonts or dependencies.

| File | Size | Integration target |
| --- | --- | --- |
| `app-store-1024.png` | 1024×1024 | Native iOS `AppIcon.appiconset` universal image (currently `AppIcon-512@2x.png`); opaque square with no baked-in rounding. |
| `pwa-maskable-512.png` | 512×512 | Web manifest, `purpose: "maskable"`. |
| `pwa-maskable-192.png` | 192×192 | Web manifest, `purpose: "maskable"`. |
| `apple-touch-icon-180.png` | 180×180 | Web `apple-touch-icon` link for Add to Home Screen. |
| `launch-splash-2732.png` | 2732×2732 | iOS `Splash.imageset` artwork. Center the mark and match the surrounding deep green; review actual launch storyboard framing on the smallest and largest supported iPhones before shipping. |
| `crest.svg` | vector | Editable source. |

The maskable icons keep the entire crest inside the center 80% circle. Keep a separate `any` entry in the manifest if using alternate artwork. For web integration, give changed cached files versioned paths, update the Pages allowlist and service-worker precache together, and run the full verify suite. This branch is **art only**: it does not change the native catalog, launch storyboard, manifest, current icons, or deployment settings.

To regenerate the PNGs locally: `python render.py` (Inkscape and Pillow required).
