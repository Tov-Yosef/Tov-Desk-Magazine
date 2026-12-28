<?php
/**
 * Tov-Desk Magazine — Plugin Entry Point.
 */

if (!defined('ABSPATH')) {
    exit;
}

if (function_exists('tovdesk_register_plugin')) {
    tovdesk_register_plugin('tovdesk-magazine', [
        'on_activate' => function () {
            tovdesk_mag_register_taxonomy_and_meta();
            flush_rewrite_rules(false);
        },
        'on_deactivate' => function () {
            flush_rewrite_rules(false);
        },
    ]);
}

function tovdesk_mag_local_asset_url(string $filename): string {
    $url = content_url('tovdesk-plugins/Tov-Desk-Magazine/wp/' . ltrim($filename, '/'));
    if (getenv('TOVDESK_PLUGINS_URL')) {
        return rtrim((string) getenv('TOVDESK_PLUGINS_URL'), '/') . '/Tov-Desk-Magazine/wp/' . ltrim($filename, '/');
    }
    return site_url('/tovdesk-plugins/Tov-Desk-Magazine/wp/' . ltrim($filename, '/'));
}

function tovdesk_mag_register_taxonomy_and_meta(): void {
    register_taxonomy('print_issue', ['post'], [
        'labels' => [
            'name'          => 'Print Issues',
            'singular_name' => 'Print Issue',
        ],
        'hierarchical'      => false,
        'public'            => true,
        'show_ui'           => true,
        'show_admin_column' => true,
        'show_in_rest'      => true,
        'rest_base'         => 'print_issues',
        'rewrite'           => false,
    ]);

    foreach ([
        'tovdesk_mag_is_print_edition' => ['type' => 'boolean', 'default' => false],
        'tovdesk_mag_print_issue'      => ['type' => 'string',  'default' => ''],
        'tovdesk_mag_legacy_author'    => ['type' => 'string',  'default' => ''],
    ] as $key => $schema) {
        register_post_meta('post', $key, [
            'type'          => $schema['type'],
            'single'        => true,
            'default'       => $schema['default'],
            'show_in_rest'  => true,
            'auth_callback' => fn() => current_user_can('edit_posts'),
        ]);
    }
}
add_action('init', 'tovdesk_mag_register_taxonomy_and_meta', 15);

/**
 * Expose `tovdesk_magazine` REST field on posts for Astro archive and Print Studio.
 */
add_action('rest_api_init', function () {
    register_rest_field('post', 'tovdesk_magazine', [
        'get_callback' => function ($post_arr) {
            $post_id = (int) $post_arr['id'];
            return [
                'is_print_edition' => (bool) get_post_meta($post_id, 'tovdesk_mag_is_print_edition', true),
                'print_issue'      => (string) get_post_meta($post_id, 'tovdesk_mag_print_issue', true),
                'legacy_author'    => (string) get_post_meta($post_id, 'tovdesk_mag_legacy_author', true),
                'classifier'       => apply_filters('tovdesk_mag_post_classifier', 'standard', $post_id),
            ];
        },
        'schema' => null,
    ]);
});

require_once __DIR__ . '/print-studio.php';
