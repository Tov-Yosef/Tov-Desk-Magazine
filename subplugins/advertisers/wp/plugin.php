<?php
/**
 * Bundled Sub-Plugin: Recurring Print Advertisers for Tov-Desk Magazine.
 */

if (!defined('ABSPATH')) {
    exit;
}

if (function_exists('tovdesk_register_plugin')) {
    tovdesk_register_plugin('tovdesk-magazine-advertisers', [
        'on_activate' => function () {
            if (get_option('tovdesk_mag_advertisers') === false) {
                add_option('tovdesk_mag_advertisers', [], '', false);
            }
        },
    ]);
}

function tovdesk_mag_advertisers_enabled(): bool {
    return function_exists('tovdesk_is_plugin_enabled') && tovdesk_is_plugin_enabled('tovdesk-magazine-advertisers');
}

function tovdesk_mag_get_advertisers_store(): array {
    $raw = get_option('tovdesk_mag_advertisers', []);
    return is_array($raw) ? array_values($raw) : [];
}

add_action('rest_api_init', function () {
    register_rest_route('tovdesk-magazine/v1', '/advertisers', [
        'methods'             => 'GET',
        'permission_callback' => fn() => current_user_can('edit_others_posts'),
        'callback'            => fn() => rest_ensure_response(['advertisers' => tovdesk_mag_get_advertisers_store()]),
    ]);
});
