# Tov-Desk-Magazine

Web-to-print magazine studio plugin for **Tov-Desk**, including:
- `print_issue` taxonomy, `tovdesk_mag_*` post meta, and `tovdesk_magazine` REST field
- Interactive Print Studio pagination, layout, and saddle-stitch press-export UI (`admin.php?page=tovdesk-print-studio`)
- Astro `/print-archive` route (`astro/pages/print-archive.astro`)
- Bundled **`tovdesk-magazine-advertisers`** sub-plugin (`subplugins/advertisers/`) for recurring paid advertiser slots, toggleable inside **Tov-Desk → Plugins**

> Extracted from the last committed baseline without site-specific branding or assets. Uses a generic `tovdesk_mag_post_classifier` WordPress filter hook so companion plugins can classify special columns cleanly.

## Install
Clone or symlink into `Tov-Desk/plugins/Tov-Desk-Magazine/`, then enable **Tov-Desk Magazine** (and optionally **Recurring Print Advertisers**) under **WP Admin → Plugins**. Rebuild the Astro frontend to mount `/print-archive`.

## License
GNU General Public License v2.0 or later (`GPL-2.0-or-later`). See [LICENSE](LICENSE).
