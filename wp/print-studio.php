<?php
/**
 * Your Magazine — Admin-Only Web-to-Print Magazine Studio.
 *
 * Takes all articles assigned to a print issue, formats and paginates them into
 * a press-ready US Letter (8.5" x 11") magazine, and provides interactive arrangement
 * controls plus a standalone clean Print / Save-as-PDF Press Sheet view.
 */

if (!defined('ABSPATH')) {
    exit;
}

function tovdesk_mag_can_access(): bool {
    if (!is_user_logged_in() || !current_user_can('manage_options')) {
        return false;
    }
    if (function_exists('tovdesk_get_effective_tier') && tovdesk_get_effective_tier() !== 'admin') {
        return false;
    }
    return true;
}

/**
 * Resolve image URLs cleanly from WordPress admin origin (:8081 / cms.example.com),
 * keeping /wp-content/uploads/ origin-relative and routing legacy /content/images/ via frontend_url.
 */
function tovdesk_mag_resolve_image_url(?string $url): ?string {
    if ($url === null) {
        return null;
    }
    $trimmed = trim($url);
    if ($trimmed === '') {
        return null;
    }

    $uploads_pos = strpos($trimmed, '/wp-content/uploads/');
    if ($uploads_pos !== false) {
        return substr($trimmed, $uploads_pos);
    }

    $legacy_pos = strpos($trimmed, '/content/images/');
    if ($legacy_pos !== false) {
        $frontend = rtrim((string) (tovdesk_desk_config()['frontend_url'] ?? ''), '/');
        $rel = substr($trimmed, $legacy_pos);
        return $frontend !== '' ? ($frontend . $rel) : $rel;
    }

    return $trimmed;
}

function tovdesk_mag_resolve_body_html(string $html): string {
    $frontend = rtrim((string) (tovdesk_desk_config()['frontend_url'] ?? ''), '/');
    $html = preg_replace(
        '#https?://(?:localhost|127\.0\.0\.1|tovdesk_wp)(?::\d+)?/wp-content/uploads/#i',
        '/wp-content/uploads/',
        $html
    ) ?? $html;
    $html = preg_replace(
        '#https?://cms\.example\.com/wp-content/uploads/#i',
        '/wp-content/uploads/',
        $html
    ) ?? $html;

    if ($frontend !== '') {
        $html = preg_replace(
            '#(["\'])/content/images/#i',
            '$1' . $frontend . '/content/images/',
            $html
        ) ?? $html;
    }

    return $html;
}

function tovdesk_mag_format_issue_label(string $code): string {
    if (preg_match('/^(\d{4})-(\d{2})$/', $code, $m)) {
        $ts = mktime(0, 0, 0, (int) $m[2], 1, (int) $m[1]);
        if ($ts !== false) {
            return 'Issue ' . $code . ' (' . wp_date('M Y', $ts) . ')';
        }
    }
    return 'Issue ' . $code;
}

function tovdesk_mag_format_issue_title(string $code): string {
    if (preg_match('/^(\d{4})-(\d{2})$/', $code, $m)) {
        $ts = mktime(0, 0, 0, (int) $m[2], 1, (int) $m[1]);
        if ($ts !== false) {
            return wp_date('F Y', $ts);
        }
    }
    return strtoupper($code);
}

function tovdesk_mag_layout_option_key(string $issue_code): string {
    $clean = strtolower(preg_replace('/[^a-zA-Z0-9_-]/', '-', trim($issue_code)) ?: 'default');
    return 'tovdesk_mag_layout_' . $clean;
}

function tovdesk_mag_list_issues(): array {
    global $wpdb;

    $codes = [];

    $terms = get_terms([
        'taxonomy'   => 'print_issue',
        'hide_empty' => false,
    ]);
    if (!is_wp_error($terms) && is_array($terms)) {
        foreach ($terms as $t) {
            $slug = trim((string) $t->slug);
            if ($slug !== '') {
                $codes[$slug] = (int) $t->count;
            }
        }
    }

    $meta_rows = $wpdb->get_results(
        "SELECT pm_issue.meta_value AS code, COUNT(DISTINCT p.ID) AS cnt
         FROM {$wpdb->posts} p
         INNER JOIN {$wpdb->postmeta} pm_issue
           ON p.ID = pm_issue.post_id AND pm_issue.meta_key = 'tovdesk_mag_issue'
         INNER JOIN {$wpdb->postmeta} pm_flag
           ON p.ID = pm_flag.post_id AND pm_flag.meta_key = 'tovdesk_mag_is_print_edition' AND pm_flag.meta_value = '1'
         WHERE p.post_type = 'post'
           AND p.post_status IN ('publish', 'draft', 'pending', 'future')
           AND pm_issue.meta_value != ''
         GROUP BY pm_issue.meta_value"
    );
    if (is_array($meta_rows)) {
        foreach ($meta_rows as $row) {
            $c = trim((string) $row->code);
            if ($c !== '' && !isset($codes[$c])) {
                $codes[$c] = (int) $row->cnt;
            }
        }
    }

    $opt_names = $wpdb->get_col(
        "SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE 'tovdesk_mag_layout_%'"
    );
    if (is_array($opt_names)) {
        foreach ($opt_names as $opt_name) {
            $c = substr($opt_name, strlen('tovdesk_mag_layout_'));
            if ($c !== '' && !isset($codes[$c])) {
                $codes[$c] = 0;
            }
        }
    }

    if (empty($codes)) {
        $codes[wp_date('Y-m')] = 0;
    }

    krsort($codes, SORT_STRING);

    $out = [];
    foreach ($codes as $code => $count) {
        $out[] = [
            'code'  => (string) $code,
            'label' => tovdesk_mag_format_issue_label((string) $code),
            'count' => (int) $count,
        ];
    }

    return $out;
}

function tovdesk_mag_build_article_payload(WP_Post $post): array {
    $hl = function_exists('tovdesk_mag_build_post_data')
        ? tovdesk_mag_build_post_data((int) $post->ID, $post)
        : [];

    $raw_html = apply_filters('the_content', $post->post_content);
    $clean_html = tovdesk_mag_resolve_body_html((string) $raw_html);

    $plain = trim(wp_strip_all_tags($post->post_content));
    $word_count = $plain !== '' ? str_word_count($plain) : 0;

    $categories = isset($hl['categories']) && is_array($hl['categories']) ? $hl['categories'] : [];
    $primary_cat = $categories[0] ?? ['name' => 'Local News', 'slug' => 'local-news'];

    $lead_image = tovdesk_mag_resolve_image_url($hl['lead_image'] ?? null);
    $subtitle = trim((string) ($hl['subtitle'] ?? ''));

    return [
        'id'                 => (int) $post->ID,
        'title'              => html_entity_decode(get_the_title($post), ENT_QUOTES | ENT_HTML5, 'UTF-8'),
        'slug'               => (string) $post->post_name,
        'status'             => (string) $post->post_status,
        'subtitle'           => $subtitle,
        'html'               => $clean_html,
        'lead_image'         => $lead_image,
        'lead_image_caption' => $hl['lead_image_caption'] ?? null,
        'category'           => [
            'name' => html_entity_decode((string) ($primary_cat['name'] ?? 'Local News'), ENT_QUOTES | ENT_HTML5, 'UTF-8'),
            'slug' => (string) ($primary_cat['slug'] ?? 'local-news'),
        ],
        'author_name'        => (string) ($hl['author_name'] ?? 'Staff Reporter'),
        'author_role'        => (string) ($hl['author_role'] ?? 'Editorial Desk'),
        'author_bio'         => (string) ($hl['author_bio'] ?? ''),
        'published_at'       => (string) ($post->post_date ?: current_time('mysql')),
        'published_label'    => wp_date('F j, Y', strtotime($post->post_date ?: 'now')),
        'reading_time'       => (int) ($hl['reading_time'] ?? max(1, (int) ceil($word_count / 200))),
        'word_count'         => $word_count,
        'is_print_edition'   => (bool) ($hl['is_print_edition'] ?? false),
        'print_issue'        => (string) ($hl['print_issue'] ?? ''),
        'edit_url'           => get_edit_post_link($post->ID, 'raw'),
    ];
}

function tovdesk_mag_get_issue_posts(string $issue_code, bool $include_drafts = false): array {
    $statuses = $include_drafts
        ? ['publish', 'draft', 'pending', 'future']
        : ['publish'];

    $clean_code = sanitize_text_field($issue_code);
    if ($clean_code === '') {
        return [];
    }

    $post_ids = [];

    // 1. Match print_issue taxonomy term
    $term = get_term_by('slug', sanitize_title($clean_code), 'print_issue');
    if (!$term) {
        $term = get_term_by('name', $clean_code, 'print_issue');
    }
    if ($term && !is_wp_error($term)) {
        $tax_ids = get_posts([
            'post_type'      => 'post',
            'post_status'    => $statuses,
            'posts_per_page' => 100,
            'fields'         => 'ids',
            'orderby'        => 'date',
            'order'          => 'DESC',
            'tax_query'      => [[
                'taxonomy' => 'print_issue',
                'field'    => 'term_id',
                'terms'    => [(int) $term->term_id],
            ]],
        ]);
        foreach ($tax_ids as $pid) {
            $post_ids[(int) $pid] = true;
        }
    }

    // 2. Also match tovdesk_mag_issue meta + tovdesk_mag_is_print_edition = 1
    $meta_ids = get_posts([
        'post_type'      => 'post',
        'post_status'    => $statuses,
        'posts_per_page' => 100,
        'fields'         => 'ids',
        'orderby'        => 'date',
        'order'          => 'DESC',
        'meta_query'     => [
            'relation' => 'AND',
            [
                'key'   => 'tovdesk_mag_is_print_edition',
                'value' => '1',
            ],
            [
                'key'   => 'tovdesk_mag_issue',
                'value' => $clean_code,
            ],
        ],
    ]);
    foreach ($meta_ids as $pid) {
        $post_ids[(int) $pid] = true;
    }

    if (empty($post_ids)) {
        return [];
    }

    $posts = get_posts([
        'post_type'      => 'post',
        'post_status'    => $statuses,
        'post__in'       => array_keys($post_ids),
        'posts_per_page' => 100,
        'orderby'        => 'date',
        'order'          => 'DESC',
    ]);

    $articles = [];
    foreach ($posts as $p) {
        if ($p instanceof WP_Post) {
            $articles[] = tovdesk_mag_build_article_payload($p);
        }
    }

    return $articles;
}

function tovdesk_mag_get_candidate_posts(string $issue_code, array $assigned_ids): array {
    $posts = get_posts([
        'post_type'      => 'post',
        'post_status'    => ['publish', 'draft', 'pending', 'future'],
        'posts_per_page' => 60,
        'orderby'        => 'date',
        'order'          => 'DESC',
    ]);

    $assigned_lookup = array_flip(array_map('intval', $assigned_ids));
    $out = [];
    foreach ($posts as $p) {
        if (!$p instanceof WP_Post || isset($assigned_lookup[(int) $p->ID])) {
            continue;
        }
        $hl = function_exists('tovdesk_mag_build_post_data')
            ? tovdesk_mag_build_post_data((int) $p->ID, $p)
            : [];
        $cats = isset($hl['categories']) && is_array($hl['categories']) ? $hl['categories'] : [];
        $plain = trim(wp_strip_all_tags($p->post_content));
        $out[] = [
            'id'               => (int) $p->ID,
            'title'            => html_entity_decode(get_the_title($p), ENT_QUOTES | ENT_HTML5, 'UTF-8'),
            'status'           => (string) $p->post_status,
            'category'         => html_entity_decode((string) ($cats[0]['name'] ?? 'Local News'), ENT_QUOTES | ENT_HTML5, 'UTF-8'),
            'author_name'      => (string) ($hl['author_name'] ?? 'Staff Reporter'),
            'word_count'       => $plain !== '' ? str_word_count($plain) : 0,
            'is_print_edition' => (bool) ($hl['is_print_edition'] ?? false),
            'print_issue'      => (string) ($hl['print_issue'] ?? ''),
            'published_label'  => wp_date('M j, Y', strtotime($p->post_date ?: 'now')),
        ];
    }

    return $out;
}

function tovdesk_mag_brand_assets(): array {
    $badge_ver = @filemtime(__DIR__ . '/assets/edition-badge.svg') ?: '1';
    $seal_ver = @filemtime(__DIR__ . '/assets/publisher-seal.svg') ?: '1';
    return [
        'floridaBadgeUrl'     => tovdesk_mag_local_asset_url('assets/edition-badge.svg') . '?ver=' . $badge_ver,
        'publicationsSealUrl' => tovdesk_mag_local_asset_url('assets/publisher-seal.svg') . '?ver=' . $seal_ver,
    ];
}

function tovdesk_mag_get_staff_profiles(): array {
    $users = get_users([
        'role__in' => ['administrator', 'editor', 'author'],
        'orderby'  => 'ID',
        'order'    => 'ASC',
        'number'   => 12,
    ]);

    $out = [];
    foreach ($users as $u) {
        if (!$u instanceof WP_User) {
            continue;
        }
        $profile = function_exists('tovdesk_mag_format_user_profile')
            ? tovdesk_mag_format_user_profile($u)
            : [
                'name'       => $u->display_name ?: $u->user_login,
                'role'       => user_can($u, 'edit_others_posts') ? 'Editor' : 'Writer',
                'avatar_url' => get_avatar_url($u->ID, ['size' => 160]) ?: '',
            ];
        $avatar = tovdesk_mag_resolve_image_url($profile['avatar_url'] ?? null) ?: ($profile['avatar_url'] ?? '');
        $out[] = [
            'id'     => (int) $u->ID,
            'name'   => (string) ($profile['name'] ?? ''),
            'role'   => (string) ($profile['role'] ?? 'Writer'),
            'avatar' => $avatar,
        ];
    }
    return $out;
}

function tovdesk_mag_default_layout(string $issue_code, array $articles = []): array {
    $first_id = !empty($articles) ? (int) $articles[0]['id'] : 0;
    $teasers = [];
    foreach (array_slice($articles, 1, 4) as $a) {
        $teasers[] = (int) $a['id'];
    }

    $vol_num = 13;
    if (preg_match('/^(\d{4})-(\d{2})$/', $issue_code, $m)) {
        $vol_num = max(1, (((int) $m[1] - 2025) * 12) + (int) $m[2] - 10);
    }
    $issue_title = tovdesk_mag_format_issue_title($issue_code);

    return [
        'issueCode'                 => $issue_code,
        'issueTitle'                => $issue_title,
        'volumeLabel'               => $issue_title . ' • Issue #' . $vol_num,
        'priceLabel'                => 'Complimentary copy - Take one!',
        'coverStyle'                => 'classic', // 'classic' | 'feature' | 'eddm'
        'coverTagline'              => 'Honor our veterans • Shop local • Celebrate the season',
        'coverInsideLabel'          => 'INSIDE: OUR NEIGHBORS • OUR COMMUNITY • OUR STORIES',
        'coverStoryId'              => $first_id,
        'coverHeadline'             => '',
        'coverSubhead'              => '',
        'coverImage'                => '',
        'coverTeasers'              => $teasers,
        'eddmReturnAddress'         => "YOUR PUBLICATION\n123 Main Street, Anytown, USA 00000",
        'eddmPermitBox'             => "PRSRT STD\nU.S. POSTAGE PAID\nVictorville, CA\nPERMIT #187",
        'page2Mode'                 => 'editor_staff', // 'editor_staff' | 'toc' | 'both'
        'tocHeading'                => 'Inside This Issue',
        'editorsNoteTitle'          => 'From the Editor',
        'editorsNoteHeadline'       => $issue_title . ', Together',
        'editorsNoteHeadlineAccent' => 'This Month',
        'editorsNoteAuthor'         => 'By Managing Editor | Your Magazine',
        'editorsNoteSignature'      => 'Staff Member',
        'editorsNote'               => "Thank you for reading this month's print edition. Replace this editor's note in Print Studio with your own welcome message for readers and community sponsors.",
        'mastheadCredits'           => "EDITOR NAME\nManaging Editor\n(555) 010-0100\neditor@example.com\n\n123 Main Street • Anytown, USA 00000\n\nPUBLISHER NAME · Publisher\nAD SALES · (555) 010-0199",
        'showStaffStrip'            => true,
        'backCoverTitle'            => 'Read Daily Dispatches & Support Local Journalism',
        'backCoverBody'             => 'Visit example.com for digital stories, back issues, and upcoming events. Send tips or announcements to editor@example.com.',
        'backCoverImage'            => '',
        'backCoverFooter'           => 'Printed This Month by Your Printer • example.com',
        'printSettings'             => [
            'pageSize'           => 'letter',
            'bleedMarks'         => false,
            'padToMultipleOf4'   => true,
            'showToc'            => true,
            'showAds'            => true,
            'showRunningHeaders' => true,
            'showPageNumbers'    => true,
            'dropCaps'           => false,
            'baseFontSizePt'     => 10,
        ],
        'excludedAdIds'             => [],
        'items'                     => [],
    ];
}

function tovdesk_mag_get_advertisers(): array {
    if (function_exists('tovdesk_mag_advertisers_enabled') && !tovdesk_mag_advertisers_enabled()) {
        return [];
    }
    $raw = get_option('tovdesk_mag_advertisers', []);
    if (!is_array($raw)) {
        return [];
    }

    $out = [];
    foreach ($raw as $row) {
        if (!is_array($row) || empty($row['id'])) {
            continue;
        }
        $img = isset($row['imageUrl']) ? tovdesk_mag_resolve_image_url((string) $row['imageUrl']) : null;
        $out[] = [
            'id'            => sanitize_key((string) $row['id']),
            'customerName'  => (string) ($row['customerName'] ?? 'Advertiser'),
            'contactInfo'   => (string) ($row['contactInfo'] ?? ''),
            'paymentStatus' => ($row['paymentStatus'] ?? 'active') === 'paused' ? 'paused' : 'active',
            'adSize'        => in_array($row['adSize'] ?? 'quarter', ['full', 'half', 'quarter', 'banner'], true) ? (string) $row['adSize'] : 'quarter',
            'placementPref' => in_array($row['placementPref'] ?? 'auto', ['auto', 'ad_pages', 'inside_front', 'after_articles', 'back_cover'], true) ? (string) $row['placementPref'] : 'auto',
            'imageUrl'      => $img ?: '',
            'headline'      => (string) ($row['headline'] ?? ''),
            'bodyText'      => (string) ($row['bodyText'] ?? ''),
            'ctaLine'       => (string) ($row['ctaLine'] ?? ''),
            'updatedAt'     => (string) ($row['updatedAt'] ?? ''),
        ];
    }
    return $out;
}

function tovdesk_mag_sanitize_advertiser(array $raw, ?string $id = null): array {
    $clean_id = $id ? sanitize_key($id) : '';
    if ($clean_id === '') {
        $clean_id = 'ad_' . wp_generate_password(8, false, false);
    }

    $status = ($raw['paymentStatus'] ?? 'active') === 'paused' ? 'paused' : 'active';
    $size = in_array($raw['adSize'] ?? 'quarter', ['full', 'half', 'quarter', 'banner'], true)
        ? (string) $raw['adSize']
        : 'quarter';
    $placement = in_array($raw['placementPref'] ?? 'auto', ['auto', 'ad_pages', 'inside_front', 'after_articles', 'back_cover'], true)
        ? (string) $raw['placementPref']
        : 'auto';

    return [
        'id'            => $clean_id,
        'customerName'  => sanitize_text_field((string) ($raw['customerName'] ?? '')),
        'contactInfo'   => sanitize_text_field((string) ($raw['contactInfo'] ?? '')),
        'paymentStatus' => $status,
        'adSize'        => $size,
        'placementPref' => $placement,
        'imageUrl'      => esc_url_raw((string) ($raw['imageUrl'] ?? '')),
        'headline'      => sanitize_text_field((string) ($raw['headline'] ?? '')),
        'bodyText'      => sanitize_textarea_field((string) ($raw['bodyText'] ?? '')),
        'ctaLine'       => sanitize_text_field((string) ($raw['ctaLine'] ?? '')),
        'updatedAt'     => current_time('Y-m-d H:i'),
    ];
}

function tovdesk_mag_merge_layout_defaults(string $issue_code, $saved, array $articles): array {
    $defaults = tovdesk_mag_default_layout($issue_code, $articles);
    $saved_arr = is_array($saved) ? $saved : [];

    $layout = array_merge($defaults, $saved_arr);
    $layout['issueCode'] = $issue_code;
    $layout['printSettings'] = array_merge(
        $defaults['printSettings'],
        isset($saved_arr['printSettings']) && is_array($saved_arr['printSettings']) ? $saved_arr['printSettings'] : []
    );

    if (!empty($layout['coverImage'])) {
        $layout['coverImage'] = tovdesk_mag_resolve_image_url((string) $layout['coverImage']) ?: '';
    }
    if (!empty($layout['backCoverImage'])) {
        $layout['backCoverImage'] = tovdesk_mag_resolve_image_url((string) $layout['backCoverImage']) ?: '';
    }

    $article_map = [];
    foreach ($articles as $a) {
        $article_map[(int) $a['id']] = $a;
    }

    $merged_items = [];
    $seen_ids = [];

    if (isset($saved_arr['items']) && is_array($saved_arr['items'])) {
        foreach ($saved_arr['items'] as $idx => $item) {
            if (!is_array($item) || empty($item['postId'])) {
                continue;
            }
            $pid = (int) $item['postId'];
            if (!isset($article_map[$pid]) || isset($seen_ids[$pid])) {
                continue;
            }
            $seen_ids[$pid] = true;
            $merged_items[] = [
                'postId'         => $pid,
                'included'       => array_key_exists('included', $item) ? (bool) $item['included'] : true,
                'columns'        => in_array((int) ($item['columns'] ?? 2), [1, 2, 3], true) ? (int) $item['columns'] : 2,
                'template'       => in_array($item['template'] ?? 'standard', ['feature', 'standard', 'brief'], true) ? $item['template'] : 'standard',
                'showLeadImage'  => array_key_exists('showLeadImage', $item) ? (bool) $item['showLeadImage'] : true,
                'showAuthorBio'  => array_key_exists('showAuthorBio', $item) ? (bool) $item['showAuthorBio'] : true,
                'startNewPage'   => array_key_exists('startNewPage', $item) ? (bool) $item['startNewPage'] : true,
                'pullQuote'      => (string) ($item['pullQuote'] ?? ''),
                'kickerOverride' => (string) ($item['kickerOverride'] ?? ''),
            ];
        }
    }

    // Append any newly assigned articles not yet in saved items
    foreach ($articles as $idx => $a) {
        $pid = (int) $a['id'];
        if (isset($seen_ids[$pid])) {
            continue;
        }
        $seen_ids[$pid] = true;
        $is_first = empty($merged_items);
        $is_short = ((int) ($a['word_count'] ?? 0)) > 0 && ((int) $a['word_count']) < 320;
        $merged_items[] = [
            'postId'         => $pid,
            'included'       => true,
            'columns'        => $is_first ? 2 : ($is_short ? 2 : 2),
            'template'       => $is_first ? 'feature' : ($is_short ? 'brief' : 'standard'),
            'showLeadImage'  => true,
            'showAuthorBio'  => true,
            'startNewPage'   => $is_short ? false : true,
            'pullQuote'      => '',
            'kickerOverride' => '',
        ];
    }

    $layout['items'] = $merged_items;

    // Ensure coverStoryId points to an existing article if possible
    $cover_id = (int) ($layout['coverStoryId'] ?? 0);
    if ($cover_id <= 0 || !isset($article_map[$cover_id])) {
        $layout['coverStoryId'] = !empty($merged_items) ? (int) $merged_items[0]['postId'] : 0;
    }

    $valid_teasers = [];
    if (is_array($layout['coverTeasers'])) {
        foreach ($layout['coverTeasers'] as $tid) {
            $tid = (int) $tid;
            if ($tid > 0 && isset($article_map[$tid]) && $tid !== (int) $layout['coverStoryId']) {
                $valid_teasers[] = $tid;
            }
        }
    }
    $layout['coverTeasers'] = array_values(array_slice(array_unique($valid_teasers), 0, 4));

    return $layout;
}

function tovdesk_mag_sanitize_layout(array $raw, string $issue_code): array {
    $ps = isset($raw['printSettings']) && is_array($raw['printSettings']) ? $raw['printSettings'] : [];
    $font_pt = (float) ($ps['baseFontSizePt'] ?? 10);
    if (!in_array($font_pt, [9.5, 10.0, 10.5, 11.0], true)) {
        $font_pt = 10.0;
    }

    $clean_items = [];
    if (isset($raw['items']) && is_array($raw['items'])) {
        foreach ($raw['items'] as $item) {
            if (!is_array($item) || empty($item['postId'])) {
                continue;
            }
            $cols = (int) ($item['columns'] ?? 2);
            if (!in_array($cols, [1, 2, 3], true)) {
                $cols = 2;
            }
            $tpl = (string) ($item['template'] ?? 'standard');
            if (!in_array($tpl, ['feature', 'standard', 'brief'], true)) {
                $tpl = 'standard';
            }
            $clean_items[] = [
                'postId'         => (int) $item['postId'],
                'included'       => !empty($item['included']),
                'columns'        => $cols,
                'template'       => $tpl,
                'showLeadImage'  => !empty($item['showLeadImage']),
                'showAuthorBio'  => !empty($item['showAuthorBio']),
                'startNewPage'   => !empty($item['startNewPage']),
                'pullQuote'      => sanitize_textarea_field((string) ($item['pullQuote'] ?? '')),
                'kickerOverride' => sanitize_text_field((string) ($item['kickerOverride'] ?? '')),
            ];
        }
    }

    $clean_teasers = [];
    if (isset($raw['coverTeasers']) && is_array($raw['coverTeasers'])) {
        foreach ($raw['coverTeasers'] as $tid) {
            $id = (int) $tid;
            if ($id > 0) {
                $clean_teasers[] = $id;
            }
        }
    }

    $raw_cover_style = (string) ($raw['coverStyle'] ?? 'classic');
    $cover_style = in_array($raw_cover_style, ['editorial', 'fullbleed', 'classic', 'feature', 'eddm'], true)
        ? $raw_cover_style
        : 'classic';

    $raw_page2_mode = (string) ($raw['page2Mode'] ?? 'editor_staff');
    $page2_mode = in_array($raw_page2_mode, ['editor_staff', 'toc', 'both'], true)
        ? $raw_page2_mode
        : 'editor_staff';

    return [
        'issueCode'                 => sanitize_text_field($issue_code),
        'issueTitle'                => sanitize_text_field((string) ($raw['issueTitle'] ?? '')),
        'volumeLabel'               => sanitize_text_field((string) ($raw['volumeLabel'] ?? '')),
        'priceLabel'                => sanitize_text_field((string) ($raw['priceLabel'] ?? '')),
        'coverStyle'                => $cover_style,
        'coverTagline'              => sanitize_text_field((string) ($raw['coverTagline'] ?? '')),
        'coverInsideLabel'          => sanitize_text_field((string) ($raw['coverInsideLabel'] ?? '')),
        'coverStoryId'              => (int) ($raw['coverStoryId'] ?? 0),
        'coverHeadline'             => sanitize_text_field((string) ($raw['coverHeadline'] ?? '')),
        'coverSubhead'              => sanitize_textarea_field((string) ($raw['coverSubhead'] ?? '')),
        'coverImage'                => esc_url_raw((string) ($raw['coverImage'] ?? '')),
        'coverTeasers'              => array_values(array_slice(array_unique($clean_teasers), 0, 4)),
        'eddmReturnAddress'         => sanitize_textarea_field((string) ($raw['eddmReturnAddress'] ?? '')),
        'eddmPermitBox'             => sanitize_textarea_field((string) ($raw['eddmPermitBox'] ?? '')),
        'page2Mode'                 => $page2_mode,
        'tocHeading'                => sanitize_text_field((string) ($raw['tocHeading'] ?? 'Inside This Issue')),
        'editorsNoteTitle'          => sanitize_text_field((string) ($raw['editorsNoteTitle'] ?? '')),
        'editorsNoteHeadline'       => sanitize_text_field((string) ($raw['editorsNoteHeadline'] ?? '')),
        'editorsNoteHeadlineAccent' => sanitize_text_field((string) ($raw['editorsNoteHeadlineAccent'] ?? '')),
        'editorsNoteAuthor'         => sanitize_text_field((string) ($raw['editorsNoteAuthor'] ?? '')),
        'editorsNoteSignature'      => sanitize_text_field((string) ($raw['editorsNoteSignature'] ?? '')),
        'editorsNote'               => sanitize_textarea_field((string) ($raw['editorsNote'] ?? '')),
        'mastheadCredits'           => sanitize_textarea_field((string) ($raw['mastheadCredits'] ?? '')),
        'showStaffStrip'            => array_key_exists('showStaffStrip', $raw) ? !empty($raw['showStaffStrip']) : true,
        'backCoverTitle'            => sanitize_text_field((string) ($raw['backCoverTitle'] ?? '')),
        'backCoverBody'             => sanitize_textarea_field((string) ($raw['backCoverBody'] ?? '')),
        'backCoverImage'            => esc_url_raw((string) ($raw['backCoverImage'] ?? '')),
        'backCoverFooter'           => sanitize_text_field((string) ($raw['backCoverFooter'] ?? '')),
        'printSettings'             => [
            'pageSize'           => 'letter',
            'bleedMarks'         => !empty($ps['bleedMarks']),
            'padToMultipleOf4'   => !empty($ps['padToMultipleOf4']),
            'showToc'            => !empty($ps['showToc']),
            'showAds'            => array_key_exists('showAds', $ps) ? !empty($ps['showAds']) : true,
            'showRunningHeaders' => !empty($ps['showRunningHeaders']),
            'showPageNumbers'    => !empty($ps['showPageNumbers']),
            'dropCaps'           => !empty($ps['dropCaps']),
            'baseFontSizePt'     => $font_pt,
        ],
        'excludedAdIds'             => isset($raw['excludedAdIds']) && is_array($raw['excludedAdIds'])
            ? array_values(array_unique(array_filter(array_map('sanitize_key', $raw['excludedAdIds']))))
            : [],
        'items'                     => $clean_items,
    ];
}

function tovdesk_mag_get_issue_bundle(string $issue_code, bool $include_drafts = false): array {
    $articles = tovdesk_mag_get_issue_posts($issue_code, $include_drafts);
    $hidden_draft_count = 0;
    if (!$include_drafts) {
        $all_with_drafts = tovdesk_mag_get_issue_posts($issue_code, true);
        $hidden_draft_count = max(0, count($all_with_drafts) - count($articles));
    }
    $assigned_ids = array_map(function ($a) {
        return (int) $a['id'];
    }, $articles);

    $saved = get_option(tovdesk_mag_layout_option_key($issue_code), []);
    $layout = tovdesk_mag_merge_layout_defaults($issue_code, $saved, $articles);
    $candidates = tovdesk_mag_get_candidate_posts($issue_code, $assigned_ids);

    return [
        'issueCode'        => $issue_code,
        'issueLabel'       => tovdesk_mag_format_issue_label($issue_code),
        'includeDrafts'    => $include_drafts,
        'hiddenDraftCount' => $hidden_draft_count,
        'articles'         => $articles,
        'candidates'       => $candidates,
        'advertisers'      => tovdesk_mag_get_advertisers(),
        'staff'            => tovdesk_mag_get_staff_profiles(),
        'brandAssets'      => tovdesk_mag_brand_assets(),
        'layout'           => $layout,
    ];
}

/**
 * 1. Register Admin-Only "Print Magazine" Menu Item & Screen Gate.
 */
add_action('admin_menu', function () {
    if (!tovdesk_mag_can_access()) {
        return;
    }
    add_menu_page(
        'Print Magazine Studio',
        'Print Magazine',
        'manage_options',
        'tovdesk-print-studio',
        'tovdesk_mag_render_print_studio_page',
        'dashicons-book-alt',
        4
    );
}, 20);

add_action('current_screen', function () {
    if (!is_admin()) {
        return;
    }
    $page = isset($_GET['page']) ? sanitize_key(wp_unslash($_GET['page'])) : '';
    if ($page === 'tovdesk-print-studio' && !tovdesk_mag_can_access()) {
        wp_safe_redirect(admin_url('index.php'));
        exit;
    }
});

/**
 * 2. Enqueue Studio Assets ONLY on the Print Magazine Studio Screen.
 */
add_action('admin_enqueue_scripts', function ($hook_suffix) {
    if ($hook_suffix !== 'toplevel_page_tovdesk-print-studio' || !tovdesk_mag_can_access()) {
        return;
    }

    wp_enqueue_media();

    wp_enqueue_style(
        'tovdesk_mag-print-fonts',
        'https://fonts.googleapis.com/css2?family=Dancing+Script:wght@600;700&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Lora:ital,wght@0,400;0,600;0,700;1,400&family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;0,6..72,700;1,6..72,400&family=Oswald:wght@600;700&family=Playfair+Display:ital,wght@0,700;0,900;1,700&display=swap',
        [],
        null
    );

    $mag_css_ver = @filemtime(__DIR__ . '/print-magazine.css') ?: '1.0.0';
    wp_enqueue_style(
        'tovdesk_mag-print-magazine',
        tovdesk_mag_local_asset_url('print-magazine.css'),
        ['tovdesk_mag-print-fonts'],
        (string) $mag_css_ver
    );

    $studio_css_ver = @filemtime(__DIR__ . '/print-studio.css') ?: '1.0.0';
    wp_enqueue_style(
        'tovdesk-print-studio',
        tovdesk_mag_local_asset_url('print-studio.css'),
        ['tovdesk_mag-print-magazine'],
        (string) $studio_css_ver
    );

    $engine_ver = @filemtime(__DIR__ . '/print-engine.js') ?: '1.0.0';
    wp_enqueue_script(
        'tovdesk_mag-print-engine',
        tovdesk_mag_local_asset_url('print-engine.js'),
        [],
        (string) $engine_ver,
        true
    );

    $studio_js_ver = @filemtime(__DIR__ . '/print-studio.js') ?: '1.0.0';
    wp_enqueue_script(
        'tovdesk-print-studio',
        tovdesk_mag_local_asset_url('print-studio.js'),
        ['jquery', 'tovdesk_mag-print-engine'],
        (string) $studio_js_ver,
        true
    );

    $issues = tovdesk_mag_list_issues();
    $requested_issue = isset($_GET['issue']) ? sanitize_text_field(wp_unslash($_GET['issue'])) : '';
    $default_issue = $issues[0]['code'] ?? wp_date('Y-m');
    foreach ($issues as $iss) {
        if (!empty($iss['count'])) {
            $default_issue = $iss['code'];
            break;
        }
    }
    $active_issue = $requested_issue !== '' ? $requested_issue : $default_issue;
    $include_drafts = !empty($_GET['drafts']);

    wp_localize_script('tovdesk-print-studio', 'TOVDESK_MAG_CTX', [
        'ajaxUrl'       => admin_url('admin-ajax.php'),
        'nonce'         => wp_create_nonce('tovdesk_mag_studio'),
        'pressUrl'      => admin_url('admin-post.php?action=tovdesk_mag_press'),
        'issues'        => $issues,
        'initialBundle' => tovdesk_mag_get_issue_bundle($active_issue, $include_drafts),
        'brand'         => [
            'publication' => tovdesk_desk_config()['client_site'] ?? 'Your Magazine',
            'frontendUrl' => tovdesk_desk_config()['frontend_url'] ?? 'https://example.com',
        ],
    ]);
});

/**
 * 3. Render the Interactive Print Magazine Studio Page.
 */
function tovdesk_mag_render_print_studio_page(): void {
    if (!tovdesk_mag_can_access()) {
        wp_die('Unauthorized', 403);
    }
    ?>
    <div id="hl-print-studio-app" class="hl-ps-shell">
        <header class="hl-ps-topbar">
            <div class="hl-ps-topbar-left">
                <div class="hl-ps-title-group">
                    <span class="hl-ps-kicker">WEB-TO-PRINT STUDIO</span>
                    <h1>Print Magazine Builder</h1>
                </div>

                <div class="hl-ps-issue-picker">
                    <label for="hl-ps-issue-select">Issue</label>
                    <select id="hl-ps-issue-select"></select>
                    <button type="button" id="hl-ps-new-issue-btn" class="hl-ps-btn hl-ps-btn-ghost" title="Create or open another issue code">+ New Issue</button>
                </div>

                <label class="hl-ps-check-pill" title="Include Draft, Pending, and Scheduled stories for pre-press proofing">
                    <input type="checkbox" id="hl-ps-include-drafts" />
                    <span>Include Drafts</span>
                </label>
            </div>

            <div class="hl-ps-topbar-right">
                <div id="hl-ps-preflight-pill" class="hl-ps-preflight">Calculating pages…</div>

                <div class="hl-ps-view-controls">
                    <div class="hl-ps-seg" role="group" aria-label="Page View Mode">
                        <button type="button" class="is-active" data-view-mode="single">Single</button>
                        <button type="button" data-view-mode="spread">2-Up Spread</button>
                    </div>
                    <select id="hl-ps-zoom-select" aria-label="Preview Zoom">
                        <option value="0.55">55%</option>
                        <option value="0.7" selected>70%</option>
                        <option value="0.85">85%</option>
                        <option value="1">100%</option>
                    </select>
                    <label class="hl-ps-check-pill" title="Show trim & safe margin overlay guides on screen">
                        <input type="checkbox" id="hl-ps-guides-toggle" />
                        <span>Safe Guides</span>
                    </label>
                </div>

                <div class="hl-ps-actions">
                    <span id="hl-ps-save-status" class="hl-ps-save-status">Saved</span>
                    <button type="button" id="hl-ps-save-btn" class="hl-ps-btn hl-ps-btn-secondary">Save Layout</button>
                    <button type="button" id="hl-ps-press-btn" class="hl-ps-btn hl-ps-btn-outline">Press Preview ↗</button>
                    <button type="button" id="hl-ps-print-btn" class="hl-ps-btn hl-ps-btn-primary">Print / Save PDF</button>
                </div>
            </div>
        </header>

        <div class="hl-ps-workspace">
            <aside class="hl-ps-sidebar">
                <nav class="hl-ps-tabs" role="tablist">
                    <button type="button" class="hl-ps-tab is-active" data-tab="articles">Articles</button>
                    <button type="button" class="hl-ps-tab" data-tab="ads">Ads</button>
                    <button type="button" class="hl-ps-tab" data-tab="cover">Cover</button>
                    <button type="button" class="hl-ps-tab" data-tab="frontback">Front/Back</button>
                    <button type="button" class="hl-ps-tab" data-tab="press">Specs</button>
                </nav>

                <div class="hl-ps-tab-body" id="hl-ps-sidebar-body">
                    <!-- Populated dynamically by print-studio.js -->
                </div>
            </aside>

            <main class="hl-ps-canvas-wrap">
                <div class="hl-ps-canvas-bar">
                    <div id="hl-ps-page-jumps" class="hl-ps-page-jumps"></div>
                    <div id="hl-ps-warnings" class="hl-ps-warnings"></div>
                </div>
                <div id="hl-ps-preview-viewport" class="hl-ps-preview-viewport">
                    <div id="hl-ps-pages-stage" class="hl-ps-pages-stage"></div>
                </div>
            </main>
        </div>
    </div>
    <?php
}

/**
 * 4. AJAX Handlers (Admin-Only).
 */
add_action('wp_ajax_tovdesk_mag_get_issue', function () {
    check_ajax_referer('tovdesk_mag_studio', 'nonce');
    if (!tovdesk_mag_can_access()) {
        wp_send_json_error(['message' => 'Admin access required.'], 403);
    }

    $issue_code = isset($_POST['issue']) ? sanitize_text_field(wp_unslash($_POST['issue'])) : '';
    if ($issue_code === '') {
        wp_send_json_error(['message' => 'Issue code is required.'], 400);
    }
    $include_drafts = !empty($_POST['include_drafts']) && $_POST['include_drafts'] !== '0';

    // Ensure newly created issue persists in issue selector if requested
    if (!empty($_POST['create_if_missing'])) {
        $opt_key = tovdesk_mag_layout_option_key($issue_code);
        if (get_option($opt_key, null) === null) {
            $bundle_seed = tovdesk_mag_default_layout($issue_code, []);
            update_option($opt_key, $bundle_seed, false);
        }
    }

    wp_send_json_success([
        'issues' => tovdesk_mag_list_issues(),
        'bundle' => tovdesk_mag_get_issue_bundle($issue_code, $include_drafts),
    ]);
});

add_action('wp_ajax_tovdesk_mag_save_layout', function () {
    check_ajax_referer('tovdesk_mag_studio', 'nonce');
    if (!tovdesk_mag_can_access()) {
        wp_send_json_error(['message' => 'Admin access required.'], 403);
    }

    $issue_code = isset($_POST['issue']) ? sanitize_text_field(wp_unslash($_POST['issue'])) : '';
    $layout_json = isset($_POST['layout']) ? wp_unslash($_POST['layout']) : '';
    if ($issue_code === '' || !is_string($layout_json) || $layout_json === '') {
        wp_send_json_error(['message' => 'Invalid layout payload.'], 400);
    }

    $decoded = json_decode($layout_json, true);
    if (!is_array($decoded)) {
        wp_send_json_error(['message' => 'Malformed layout JSON.'], 400);
    }

    $clean = tovdesk_mag_sanitize_layout($decoded, $issue_code);
    update_option(tovdesk_mag_layout_option_key($issue_code), $clean, false);

    wp_send_json_success([
        'savedAt' => current_time('H:i:s'),
        'layout'  => $clean,
        'issues'  => tovdesk_mag_list_issues(),
    ]);
});

add_action('wp_ajax_tovdesk_mag_toggle_article', function () {
    check_ajax_referer('tovdesk_mag_studio', 'nonce');
    if (!tovdesk_mag_can_access()) {
        wp_send_json_error(['message' => 'Admin access required.'], 403);
    }

    $post_id = isset($_POST['post_id']) ? (int) $_POST['post_id'] : 0;
    $issue_code = isset($_POST['issue']) ? sanitize_text_field(wp_unslash($_POST['issue'])) : '';
    $assign = !empty($_POST['assign']) && $_POST['assign'] !== '0';
    $include_drafts = !empty($_POST['include_drafts']) && $_POST['include_drafts'] !== '0';

    if ($post_id <= 0 || $issue_code === '' || !get_post($post_id)) {
        wp_send_json_error(['message' => 'Invalid article or issue.'], 400);
    }

    if (function_exists('tovdesk_mag_set_print_status')) {
        tovdesk_mag_set_print_status($post_id, $assign, $assign ? $issue_code : '');
    }

    wp_send_json_success([
        'issues' => tovdesk_mag_list_issues(),
        'bundle' => tovdesk_mag_get_issue_bundle($issue_code, $include_drafts),
    ]);
});

add_action('wp_ajax_tovdesk_mag_save_advertiser', function () {
    check_ajax_referer('tovdesk_mag_studio', 'nonce');
    if (!tovdesk_mag_can_access()) {
        wp_send_json_error(['message' => 'Admin access required.'], 403);
    }

    $raw_json = isset($_POST['advertiser']) ? wp_unslash($_POST['advertiser']) : '';
    $decoded = is_string($raw_json) ? json_decode($raw_json, true) : null;
    if (!is_array($decoded) || trim((string) ($decoded['customerName'] ?? '')) === '') {
        wp_send_json_error(['message' => 'Customer name is required.'], 400);
    }

    $list = tovdesk_mag_get_advertisers();
    $target_id = !empty($decoded['id']) ? sanitize_key((string) $decoded['id']) : '';
    $clean = tovdesk_mag_sanitize_advertiser($decoded, $target_id !== '' ? $target_id : null);

    $updated = false;
    foreach ($list as $idx => $existing) {
        if ($existing['id'] === $clean['id']) {
            $list[$idx] = $clean;
            $updated = true;
            break;
        }
    }
    if (!$updated) {
        $list[] = $clean;
    }

    update_option('tovdesk_mag_advertisers', array_values($list), false);

    wp_send_json_success([
        'advertiser'  => $clean,
        'advertisers' => tovdesk_mag_get_advertisers(),
    ]);
});

add_action('wp_ajax_tovdesk_mag_delete_advertiser', function () {
    check_ajax_referer('tovdesk_mag_studio', 'nonce');
    if (!tovdesk_mag_can_access()) {
        wp_send_json_error(['message' => 'Admin access required.'], 403);
    }

    $ad_id = isset($_POST['ad_id']) ? sanitize_key(wp_unslash($_POST['ad_id'])) : '';
    if ($ad_id === '') {
        wp_send_json_error(['message' => 'Advertiser ID is required.'], 400);
    }

    $list = array_values(array_filter(tovdesk_mag_get_advertisers(), function ($row) use ($ad_id) {
        return $row['id'] !== $ad_id;
    }));
    update_option('tovdesk_mag_advertisers', $list, false);

    wp_send_json_success([
        'advertisers' => tovdesk_mag_get_advertisers(),
    ]);
});

add_action('wp_ajax_tovdesk_mag_reorder_advertisers', function () {
    check_ajax_referer('tovdesk_mag_studio', 'nonce');
    if (!tovdesk_mag_can_access()) {
        wp_send_json_error(['message' => 'Admin access required.'], 403);
    }

    $ids_json = isset($_POST['ordered_ids']) ? wp_unslash($_POST['ordered_ids']) : '';
    $ordered = is_string($ids_json) ? json_decode($ids_json, true) : null;
    if (!is_array($ordered)) {
        wp_send_json_error(['message' => 'Invalid order payload.'], 400);
    }

    $list = tovdesk_mag_get_advertisers();
    $by_id = [];
    foreach ($list as $row) {
        $by_id[$row['id']] = $row;
    }

    $reordered = [];
    $seen = [];
    foreach ($ordered as $id) {
        $cid = sanitize_key((string) $id);
        if (isset($by_id[$cid]) && !isset($seen[$cid])) {
            $reordered[] = $by_id[$cid];
            $seen[$cid] = true;
        }
    }
    foreach ($list as $row) {
        if (!isset($seen[$row['id']])) {
            $reordered[] = $row;
        }
    }

    update_option('tovdesk_mag_advertisers', $reordered, false);

    wp_send_json_success([
        'advertisers' => tovdesk_mag_get_advertisers(),
    ]);
});

/**
 * 5. Standalone Clean Print-Ready Press Sheet View (/ty-admin/admin-post.php?action=tovdesk_mag_press).
 */
add_action('admin_post_tovdesk_mag_press', function () {
    if (!tovdesk_mag_can_access()) {
        wp_die('Unauthorized — Studio Admin access required.', 403);
    }

    $issues = tovdesk_mag_list_issues();
    $issue_code = isset($_GET['issue']) ? sanitize_text_field(wp_unslash($_GET['issue'])) : ($issues[0]['code'] ?? wp_date('Y-m'));
    $include_drafts = !empty($_GET['drafts']);
    $autoprint = !empty($_GET['autoprint']);

    $bundle = tovdesk_mag_get_issue_bundle($issue_code, $include_drafts);
    $mag_css_ver = @filemtime(__DIR__ . '/print-magazine.css') ?: '1.0.0';
    $engine_ver = @filemtime(__DIR__ . '/print-engine.js') ?: '1.0.0';
    $mag_css_url = tovdesk_mag_local_asset_url('print-magazine.css') . '?ver=' . $mag_css_ver;
    $engine_js_url = tovdesk_mag_local_asset_url('print-engine.js') . '?ver=' . $engine_ver;
    $studio_url = admin_url('admin.php?page=tovdesk-print-studio&issue=' . rawurlencode($issue_code) . ($include_drafts ? '&drafts=1' : ''));

    header('Content-Type: text/html; charset=utf-8');
    ?>
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title><?php echo esc_html('Press Sheet — ' . $bundle['issueLabel'] . ' — Your Magazine'); ?></title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Dancing+Script:wght@600;700&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Lora:ital,wght@0,400;0,600;0,700;1,400&family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;0,6..72,700;1,6..72,400&family=Oswald:wght@600;700&family=Playfair+Display:ital,wght@0,700;0,900;1,700&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="<?php echo esc_url($mag_css_url); ?>" />
  <style id="hl-print-page-rule">
    @page { size: 8.5in 11in; margin: 0; }
  </style>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #141c27;
      font-family: 'Inter', system-ui, sans-serif;
      color: #f2f6fa;
    }
    .press-toolbar {
      position: sticky;
      top: 0;
      z-index: 1000;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 20px;
      background: rgba(6, 11, 19, 0.96);
      border-bottom: 1px solid #1d334a;
      backdrop-filter: blur(10px);
    }
    .press-toolbar-group {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
    }
    .press-badge {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #38bdf8;
      background: rgba(56, 189, 248, 0.12);
      border: 1px solid rgba(56, 189, 248, 0.35);
      padding: 4px 8px;
      border-radius: 4px;
    }
    .press-title {
      font-size: 14px;
      font-weight: 700;
      color: #f8fafc;
    }
    .press-meta {
      font-family: 'JetBrains Mono', monospace;
      font-size: 12px;
      color: #9eb2c7;
    }
    .press-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 7px 14px;
      font-size: 12.5px;
      font-weight: 600;
      border-radius: 6px;
      border: 1px solid #2b4562;
      background: #0b1523;
      color: #e2e8f0;
      text-decoration: none;
      cursor: pointer;
    }
    .press-btn:hover { background: #14253a; }
    .press-btn-primary {
      background: #22e58b;
      border-color: #22e58b;
      color: #04130b;
      font-weight: 700;
    }
    .press-btn-primary:hover { background: #3df09c; }
    .press-check {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      color: #cbd5e1;
      cursor: pointer;
    }
    .press-select {
      background: #0b1523;
      color: #f1f5f9;
      border: 1px solid #2b4562;
      border-radius: 6px;
      padding: 5px 8px;
      font-size: 12px;
    }
    .press-stage-wrap {
      padding: 28px 20px 60px;
      display: flex;
      justify-content: center;
      overflow-x: auto;
    }
    .press-stage {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 24px;
      transform-origin: top center;
    }
    .press-stage.is-spread {
      display: grid;
      grid-template-columns: repeat(2, auto);
      gap: 18px 8px;
      align-items: start;
      justify-content: center;
    }
    .press-stage.is-spread > .mag-sheet:first-child {
      grid-column: 2;
    }
    @media print {
      html, body {
        background: #ffffff !important;
        margin: 0 !important;
        padding: 0 !important;
      }
      .press-toolbar {
        display: none !important;
      }
      .press-stage-wrap {
        padding: 0 !important;
        margin: 0 !important;
        display: block !important;
        overflow: visible !important;
      }
      .press-stage,
      .press-stage.is-spread {
        display: block !important;
        transform: none !important;
        gap: 0 !important;
      }
    }
  </style>
</head>
<body>
  <div class="press-toolbar">
    <div class="press-toolbar-group">
      <a class="press-btn" href="<?php echo esc_url($studio_url); ?>">← Back to Print Studio</a>
      <span class="press-badge">US Letter 8.5" × 11"</span>
      <span class="press-title"><?php echo esc_html($bundle['issueLabel']); ?></span>
      <span id="hl-press-meta" class="press-meta">Rendering magazine…</span>
    </div>
    <div class="press-toolbar-group">
      <label class="press-check">
        <input type="checkbox" id="hl-press-bleed" />
        <span>0.125" Bleed &amp; Crop Marks</span>
      </label>
      <label class="press-check">
        <input type="checkbox" id="hl-press-guides" />
        <span>Safe Guides</span>
      </label>
      <label class="press-check">
        <input type="checkbox" id="hl-press-spread" />
        <span>2-Up Spread</span>
      </label>
      <select id="hl-press-zoom" class="press-select" aria-label="Zoom">
        <option value="0.65">65%</option>
        <option value="0.8">80%</option>
        <option value="1" selected>100%</option>
      </select>
      <button type="button" id="hl-press-print-btn" class="press-btn press-btn-primary">Print / Save as PDF</button>
    </div>
  </div>

  <div class="press-stage-wrap">
    <div id="hl-press-stage" class="press-stage"></div>
  </div>

  <script src="<?php echo esc_url($engine_js_url); ?>"></script>
  <script>
    (function () {
      var bundle = <?php echo wp_json_encode($bundle); ?>;
      var autoprint = <?php echo $autoprint ? 'true' : 'false'; ?>;
      var stage = document.getElementById('hl-press-stage');
      var metaEl = document.getElementById('hl-press-meta');
      var bleedCb = document.getElementById('hl-press-bleed');
      var guidesCb = document.getElementById('hl-press-guides');
      var spreadCb = document.getElementById('hl-press-spread');
      var zoomSel = document.getElementById('hl-press-zoom');
      var pageRule = document.getElementById('hl-print-page-rule');
      var printBtn = document.getElementById('hl-press-print-btn');

      bleedCb.checked = !!(bundle.layout && bundle.layout.printSettings && bundle.layout.printSettings.bleedMarks);

      function syncPageRule(bleed) {
        pageRule.textContent = bleed
          ? '@page { size: 8.75in 11.25in; margin: 0; }'
          : '@page { size: 8.5in 11in; margin: 0; }';
      }

      function applyViewFlags() {
        stage.classList.toggle('is-spread', spreadCb.checked);
        stage.classList.toggle('show-safe-guides', guidesCb.checked);
        var z = parseFloat(zoomSel.value || '1');
        stage.style.zoom = String(z);
      }

      async function renderPress() {
        if (document.fonts && document.fonts.ready) {
          try { await document.fonts.ready; } catch (e) {}
        }
        bundle.layout.printSettings.bleedMarks = bleedCb.checked;
        syncPageRule(bleedCb.checked);

        var result = await window.MagazinePrintEngine.render(stage, bundle);
        var sheets = Math.ceil(result.totalPages / 4);
        var padNote = result.isMultipleOf4 ? 'Saddle-stitch ready ✓' : ('Add ' + ((4 - (result.totalPages % 4)) % 4) + ' pad pg for saddle-stitch');
        metaEl.textContent = result.totalPages + ' pages (' + sheets + ' sheets) · ' + padNote;
        applyViewFlags();

        if (autoprint) {
          autoprint = false;
          setTimeout(function () { window.print(); }, 350);
        }
      }

      bleedCb.addEventListener('change', renderPress);
      guidesCb.addEventListener('change', applyViewFlags);
      spreadCb.addEventListener('change', applyViewFlags);
      zoomSel.addEventListener('change', applyViewFlags);
      printBtn.addEventListener('click', function () { window.print(); });

      renderPress();
    })();
  </script>
</body>
</html>
    <?php
    exit;
});
